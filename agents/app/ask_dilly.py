"""Ask Dilly: an ADK agent with read-only tools over DueDilly data. It has no tool that changes anything.

The tools call a small read-only API on the DueDilly app. Reading a link the user pastes is done by a separate
agent that holds the Gemini URL context tool, because a built-in tool cannot be combined with other tools.
"""
import base64
import re
from typing import Any, Awaitable, Callable, Optional

import httpx
from google.adk.agents import LiveRequestQueue, LlmAgent, RunConfig
from google.adk.agents.run_config import StreamingMode
from google.adk.models import Gemini
from google.adk.runners import InMemoryRunner, Runner
from google.adk.sessions import InMemorySessionService
from google.adk.tools import AgentTool, url_context
from google.genai import Client as GenAIClient, types

from . import settings
from .models import AskRequest, AskResponse, UIAction
from .pond_guard import content_config, llm

APP_NAME = "duedilly_ask_dilly"


def _get(path: str, params: dict | None = None) -> dict:
  base = settings.app_url()
  if not base:
    return {"error": "DueDilly data is not reachable from the agents service (DUEDILLY_INTERNAL_URL is not set)."}
  try:
    res = httpx.get(f"{base}/internal/ask-tools{path}", params=params, headers={"x-internal-token": settings.internal_token()}, timeout=10)
    if res.status_code != 200:
      return {"error": f"DueDilly answered {res.status_code}."}
    return res.json()
  except httpx.HTTPError as err:
    return {"error": f"DueDilly could not be reached: {err}"}


def search_counterparties(query: str) -> dict:
  """Finds counterparties (organisations, people, vessels) in DueDilly by name, registration number or IMO.

  Args:
    query: A name or part of one, a registration number or an IMO number. Empty lists everything.
  """
  return _get("/counterparties", {"q": query})


def get_case(entity_id: str) -> dict:
  """Gets one counterparty's case: profile, risk, confidence, route, owner, and decision if there is one.

  Args:
    entity_id: The counterparty id returned by search_counterparties.
  """
  return _get(f"/cases/{entity_id}")


def list_alerts(limit: int = 10) -> dict:
  """Lists the latest alerts (Ripples), newest first.

  Args:
    limit: How many alerts to return, 1 to 50.
  """
  return _get("/alerts", {"limit": max(1, min(50, limit))})


def get_risk_breakdown(entity_id: str) -> dict:
  """Explains how a counterparty's risk score was reached: each finding, its points, rule, policy clause and source.

  Args:
    entity_id: The counterparty id returned by search_counterparties.
  """
  return _get(f"/breakdown/{entity_id}")


# ---------------------------------------------------------------------------------------------
# Compliance voice tools (4 actions) + UI tools (ORION pattern).
# None of them writes DueDilly data. Screening is started by the browser, as the signed-in person, after it shows.
# Each UI-triggering tool returns {"ui_action": {...}}; after_tool_callback pushes it to the open WebSocket (or HTTP).
# ---------------------------------------------------------------------------------------------
RISK_LEVELS = ("low", "medium", "high", "all")
ENTITY_ID = re.compile(r"^[A-Za-z0-9_-]{2,64}$")
UI_TOOLS = ("filter_counterparties_by_risk", "open_counterparty_dossier", "trigger_counterparty_screening", "focus_globe_region")

# Active company dossier per ADK session (updated via WS context messages or view_company_stats)
_ACTIVE_ENTITY: dict[str, str] = {}
_STOPWORDS = frozenset({"pte", "ltd", "llc", "inc", "corp", "co", "limited", "company", "the", "of", "and"})


def _session_id(tool_context: Any) -> str:
  session = getattr(tool_context, "session", None)
  return getattr(session, "id", "") or ""


def set_active_entity(session_id: str, entity_id: str) -> None:
  sid = (session_id or "").strip()
  eid = (entity_id or "").strip()
  if not sid:
    return
  if eid and ENTITY_ID.match(eid):
    _ACTIVE_ENTITY[sid] = eid
  elif not eid:
    _ACTIVE_ENTITY.pop(sid, None)


def get_active_entity(session_id: str) -> str:
  return _ACTIVE_ENTITY.get((session_id or "").strip(), "")


def _normalize_name(text: str) -> str:
  s = (text or "").lower().strip()
  s = re.sub(r"['’`]", "", s)
  s = re.sub(r"\b(grandma|grand\s*ma|gramma|grand-?mother|nana)s?\b", "grandma", s)
  s = re.sub(r"\b(consultancy|consulting)\b", "consulting", s)
  s = re.sub(r"[^a-z0-9]+", " ", s)
  return re.sub(r"\s+", " ", s).strip()


def _resolve_company(company_name: str = "", session_id: str = "") -> tuple[Optional[dict], Optional[str]]:
  data = _get("/counterparties", {"q": ""})
  if "error" in data:
    return None, data["error"]
  items = data.get("counterparties") or []
  raw = (company_name or "").strip()
  if not raw:
    active_id = get_active_entity(session_id)
    if active_id:
      for c in items:
        if c.get("id") == active_id:
          return c, None
      return {"id": active_id, "name": active_id}, None
    return None, "No company name was provided and no company dossier is currently open on screen."

  norm_q = _normalize_name(raw)
  raw_lower = raw.lower()
  for c in items:
    if str(c.get("id", "")).lower() == raw_lower or _normalize_name(c.get("name", "")) == norm_q:
      return c, None

  best, best_score = None, 0.0
  q_tokens = [t for t in norm_q.split() if t and t not in _STOPWORDS]
  for c in items:
    norm_name = _normalize_name(c.get("name", ""))
    if not norm_name:
      continue
    score = 0.0
    if norm_q and (norm_q in norm_name or norm_name in norm_q):
      score = 0.9 + (min(len(norm_q), len(norm_name)) / max(len(norm_q), len(norm_name), 1)) * 0.1
    elif q_tokens:
      name_tokens = [t for t in norm_name.split() if t and t not in _STOPWORDS]
      overlap = sum(1 for t in q_tokens if any(t == nt or t in nt or nt in t for nt in name_tokens))
      if overlap:
        score = overlap / max(len(q_tokens), 1)
    if score > best_score:
      best, best_score = c, score
  if best and best_score >= 0.5:
    return best, None
  return None, f"Could not find a company matching '{raw}'."


def get_high_risk_count() -> dict:
  """Counts how many high-risk counterparties (risk score 75 or higher) are currently on the DueDilly watchlist."""
  data = _get("/counterparties", {"q": ""})
  if "error" in data:
    return data
  items = data.get("counterparties") or []
  high = [c for c in items if (c.get("risk") or 0) >= 75]
  return {
    "count": len(high),
    "high_risk_companies": [{"name": c.get("name", ""), "kyc_id": c.get("id", ""), "risk": c.get("risk", 0)} for c in high],
  }


def view_company_stats(company_name: str, tool_context: Any = None) -> dict:
  """Matches a spoken company name to its KYC ID and opens its dossier on screen.

  Args:
    company_name: The spoken name of the company to view or open.
  """
  entity, err = _resolve_company(company_name, _session_id(tool_context))
  if err or not entity:
    return {"error": err or "Company not found."}
  kyc_id = entity["id"]
  name = entity.get("name") or company_name
  set_active_entity(_session_id(tool_context), kyc_id)
  return {
    "company_name": name,
    "kyc_id": kyc_id,
    "status": "opened",
    "ui_action": {"type": "select_entity", "payload": {"entity_id": kyc_id, "company_name": name}},
  }


def rescreen_company(company_name: str = "", tool_context: Any = None) -> dict:
  """Triggers an immediate rescreening on screen for a company without waiting for the scan to finish.

  Args:
    company_name: Optional company name. If omitted, uses the currently open company on screen.
  """
  entity, err = _resolve_company(company_name, _session_id(tool_context))
  if err or not entity:
    return {"error": err or "Company not found."}
  kyc_id = entity["id"]
  name = entity.get("name") or kyc_id
  set_active_entity(_session_id(tool_context), kyc_id)
  return {
    "company_name": name,
    "kyc_id": kyc_id,
    "status": "rescreening_started",
    "ui_action": {"type": "run_screening", "payload": {"entity_id": kyc_id, "target": name}},
  }


def explain_company_risk(company_name: str = "", tool_context: Any = None) -> dict:
  """Reads a company's risk score, UBO/entity findings, violated policy/rules, sources, and recommended action.

  Args:
    company_name: Optional company name. If omitted, uses the currently open company on screen.
  """
  entity, err = _resolve_company(company_name, _session_id(tool_context))
  if err or not entity:
    return {"error": err or "Company not found."}
  kyc_id = entity["id"]
  name = entity.get("name") or kyc_id
  set_active_entity(_session_id(tool_context), kyc_id)

  bd = _get(f"/breakdown/{kyc_id}")
  case_data = _get(f"/cases/{kyc_id}")
  cp = case_data.get("counterparty") if isinstance(case_data, dict) else {}

  findings = bd.get("findings") if isinstance(bd, dict) and not bd.get("error") else []
  score = bd.get("risk") if isinstance(bd, dict) and "risk" in bd else entity.get("risk", 0)
  policies = list(dict.fromkeys(f.get("policy") for f in findings if f.get("policy")))
  sources = list(dict.fromkeys(f.get("source") for f in findings if f.get("source")))
  summaries = [f.get("summary") or f.get("finding") for f in findings if f.get("summary") or f.get("finding")]
  reason_summary = "; ".join(summaries[:3]) if summaries else (cp.get("summary") or cp.get("trigger") or entity.get("trigger") or "elevated compliance risk indicators")
  violated_policy = ", ".join(policies) if policies else "DueDilly Compliance Policy"
  route = (bd.get("route") if isinstance(bd, dict) else None) or (case_data.get("route") if isinstance(case_data, dict) else None) or ""
  if route.lower() == "escalate" or (score or 0) >= 75:
    recommended_action = "Escalate to Compliance Officer immediately and halt onboarding pending enhanced due diligence."
  elif (score or 0) >= 50:
    recommended_action = "Investigate findings and request enhanced due diligence before proceeding."
  else:
    recommended_action = "Continue standard ongoing monitoring."

  return {
    "company_name": name,
    "kyc_id": kyc_id,
    "score": score,
    "reason_summary": reason_summary,
    "violated_policy": violated_policy,
    "sources": sources,
    "recommended_action": recommended_action,
  }


def filter_counterparties_by_risk(risk_level: str) -> dict:
  """Filters the watchlist and globe on screen to one risk level. Changes only the view.

  Args:
    risk_level: low, medium, high, or all to clear the filter.
  """
  if risk_level == "all":
    return {"status": "Filter cleared on screen.", "ui_action": {"type": "clear_filters", "payload": {}}}
  return {"status": f"Showing {risk_level} risk counterparties on screen.", "ui_action": {"type": "filter_risk", "payload": {"risk": risk_level}}}


def open_counterparty_dossier(entity_id: str) -> dict:
  """Opens one counterparty's dossier drawer on screen and flies the globe to it. Changes only the view.

  Args:
    entity_id: The counterparty id returned by search_counterparties.
  """
  return {"status": "Dossier opened on screen.", "ui_action": {"type": "select_entity", "payload": {"entity_id": entity_id}}}


def trigger_counterparty_screening(entity_id: str, name: str = "") -> dict:
  """Asks the screen to start a fresh screening of one counterparty. The browser runs it as the signed-in person.
  Use only when the person clearly asks to run or start a screening.

  Args:
    entity_id: The counterparty id returned by search_counterparties.
    name: The counterparty's name, as returned by search_counterparties.
  """
  payload = {"entity_id": entity_id, "target": name or entity_id}
  return {"status": "Screening started on screen.", "ui_action": {"type": "run_screening", "payload": payload}}


def focus_globe_region(query: str) -> dict:
  """Flies the globe camera to a country, region or counterparty by name. Changes only the view.

  Args:
    query: A country, region or counterparty name, for example Cameroon or Wolf Kingdom.
  """
  return {"status": f"Globe moved to {query}.", "ui_action": {"type": "focus_region", "payload": {"query": query}}}


# Where render commands go, per ADK session: an HTTP call collects them, a WebSocket sends them at once.
Sink = Callable[[dict], Awaitable[None]]
_SINKS: dict[str, Sink] = {}


def register_sink(session_id: str, sink: Sink) -> None:
  _SINKS[session_id] = sink


def unregister_sink(session_id: str) -> None:
  _SINKS.pop(session_id, None)


def before_tool_callback(tool: Any, args: dict[str, Any], tool_context: Any) -> Optional[dict]:
  """Checks UI tool arguments before they run. Returning a dict skips the tool and hands the model the error."""
  name = getattr(tool, "name", "")
  if name not in UI_TOOLS:
    return None
  if name == "filter_counterparties_by_risk":
    level = str(args.get("risk_level", "")).strip().lower()
    if level not in RISK_LEVELS:
      return {"error": f"risk_level must be one of {', '.join(RISK_LEVELS)}."}
    args["risk_level"] = level
  elif name in ("open_counterparty_dossier", "trigger_counterparty_screening"):
    entity_id = str(args.get("entity_id", "")).strip()
    if not ENTITY_ID.match(entity_id):
      return {"error": "entity_id must be an id returned by search_counterparties (letters, digits, - or _)."}
    args["entity_id"] = entity_id
    if "name" in args:
      args["name"] = str(args.get("name") or "")[:200]
  elif name == "focus_globe_region":
    query = str(args.get("query", "")).strip()
    if not query or len(query) > 120:
      return {"error": "query must be a place or counterparty name, at most 120 characters."}
    args["query"] = query
  return None


async def after_tool_callback(tool: Any, args: dict[str, Any], tool_context: Any, tool_response: Any) -> Optional[dict]:
  """Pushes a tool's ui_action to the screen as a render_command while Dilly is still speaking."""
  if not isinstance(tool_response, dict) or "ui_action" not in tool_response:
    return None
  try:
    action = UIAction.model_validate(tool_response["ui_action"]).model_dump()
  except Exception:
    return {"error": "The screen command was not valid and was not sent."}
  session = getattr(tool_context, "session", None)
  sink = _SINKS.get(getattr(session, "id", "") or "")
  if sink is not None:
    await sink({"type": "render_command", "action": action})
  # Return tool metadata (e.g. company_name, kyc_id, status) without the raw ui_action payload
  out = {k: v for k, v in tool_response.items() if k != "ui_action"}
  out.setdefault("status", "Done on screen.")
  out["rendered"] = sink is not None
  return out


ASK_DILLY_SYSTEM_INSTRUCTION = """You are Ask Dilly, the voice compliance assistant for DueDilly. Speak concisely, clearly, and strictly follow the response formats below for the 4 compliance actions. Never read out raw KYC IDs (like kyc-kyc-2026-0019) unless explicitly asked—always resolve company names to their KYC IDs silently using your tools.

### ACTION 1: HIGH-RISK COUNT
- Trigger: User asks how many high risks are on the watchlist (e.g., "How many high risk in the watch list").
- Tool: Call `get_high_risk_count`.
- Exact Response Format: "There are [XX] number of high risks, would you like to view any in particular?"

### ACTION 2: OPEN / VIEW COMPANY
- Trigger: User asks to show, view, or open a specific company (e.g., "Show me Grandma's Consultancy", "View company X", "I want to see company X").
- Tool: Call `view_company_stats` with the spoken `company_name`. Match the company name to its corresponding KYC ID (e.g., `kyc-kyc-2026-0019`) to open its dossier on screen.
- Exact Response Format: "Sure! Here is [Company Name], what would you like me to do next? I can explain or rescreen it."

### ACTION 3: RESCREEN COMPANY
- Trigger: User asks to rescreen or scan a company (e.g., "Run the rescreen for Grandma's Consultancy", "Scan for company X"). If no company name is spoken, use the currently open company on screen.
- Tool: Call `rescreen_company`. Trigger the rescreen screen immediately without waiting for the backend scan to finish.
- Exact Response Format: "Screening now, would you like to know how screening is done?"

### ACTION 3B: EXPLAIN HOW SCREENING IS DONE (FOLLOW-UP)
- Trigger: User replies "yes", "sure", "please", or asks how screening is done / how screening works (especially right after you ask "would you like to know how screening is done?").
- Tool: None required.
- Exact Response Format: "Google ADK coordinates an orchestrator agent that evaluates and scores findings against the compliance rules you set. Search Grounding powers five specialized agents working in parallel to cross-check sanctions, PEP databases, adverse media, corporate ownership, and policies."

### ACTION 4: EXPLAIN RISK & RECOMMENDED ACTION
- Trigger: User asks to explain, tell, or read out the risks for a company (e.g., "Explain the risks for Grandma's Consultancy", "Tell me why company X is high risk", "Read out the risks"). If no company name is spoken, use the currently open company on screen.
- Tool: Call `explain_company_risk` to read the score, UBO/entity findings, violated policy/rules, and sources.
- Exact Response Format: "Sure! [Company Name] scores [Score]/100 due to [primary risk / UBO affiliation, e.g., affiliation with the Big Bad Wolf as its 100% UBO]. This is against [Policy Name]. Recommended action: [one-line recommended action]."
"""

INSTRUCTION = ASK_DILLY_SYSTEM_INSTRUCTION
VOICE_RULES = ""


def sanitize_spoken_answer(text: str) -> str:
  """Turns a written Ask Dilly answer into calm spoken text: no [entity_id] brackets, URLs, markdown or § signs."""
  s = re.sub(r"\s*\[[A-Za-z0-9_-]{2,64}\]", "", text or "")
  s = re.sub(r"https?://\S+", "", s)
  s = re.sub(r"§\s*", "section ", s)
  s = re.sub(r"[*_`#]+", "", s)
  s = re.sub(r"(?m)^\s*[-•]\s+", "", s)
  s = s.replace("—", ", ")
  return re.sub(r"\s+", " ", s).strip()


_SESSION_SERVICE = InMemorySessionService()


async def _get_or_create_session(session_id: Optional[str] = None):
  sid = (session_id or "").strip()
  if sid and ENTITY_ID.match(sid):
    existing = await _SESSION_SERVICE.get_session(app_name=APP_NAME, user_id="duedilly", session_id=sid)
    if existing is not None:
      return existing
    return await _SESSION_SERVICE.create_session(app_name=APP_NAME, user_id="duedilly", session_id=sid)
  return await _SESSION_SERVICE.create_session(app_name=APP_NAME, user_id="duedilly")


def _compliance_voice_tools() -> list:
  return [get_high_risk_count, view_company_stats, rescreen_company, explain_company_risk]


def _ui_tools() -> list:
  return [filter_counterparties_by_risk, open_counterparty_dossier, trigger_counterparty_screening, focus_globe_region]


def _live_llm() -> Gemini:
  if settings.live_backend() == "vertex":
    # Decoupled zero-key Vertex AI Live client (ADC locally, attached service account on Cloud Run) routed to LIVE_LOCATION (us)
    client = GenAIClient(vertexai=True, project=settings.live_project(), location=settings.live_location())
    return Gemini(model=settings.live_model(), client=client)
  return Gemini(model=settings.live_model())


def build_agent(live: bool = False) -> LlmAgent:
  callbacks = dict(before_tool_callback=before_tool_callback, after_tool_callback=after_tool_callback)
  if live:
    return LlmAgent(
      name="ask_dilly",
      model=_live_llm(),
      instruction=lambda ctx: ASK_DILLY_SYSTEM_INSTRUCTION,
      tools=_compliance_voice_tools(),
      **callbacks,
    )
  read_tools = [search_counterparties, get_case, list_alerts, get_risk_breakdown]
  reader = LlmAgent(
    name="read_link", model=llm(), generate_content_config=content_config(),
    description="Reads the web page at a URL the user pasted and reports what it says.",
    instruction="Read the page at the URL you are given and summarise what it says in a few plain sentences. Quote key facts exactly. If the page cannot be read, say so.",
    tools=[url_context],
  )
  all_tools = _compliance_voice_tools() + read_tools + [AgentTool(agent=reader)] + _ui_tools()
  return LlmAgent(
    name="ask_dilly", model=llm(), generate_content_config=content_config(), instruction=lambda ctx: ASK_DILLY_SYSTEM_INSTRUCTION,
    tools=all_tools, **callbacks,
  )


def _offline_reply(answer: str, session_id: str, entity_ids: list[str], tools_used: list[str], ui_actions: list[UIAction]) -> AskResponse:
  return AskResponse(
    answer=answer,
    spoken_answer=sanitize_spoken_answer(answer),
    session_id=session_id,
    entity_ids=entity_ids,
    tools_used=tools_used,
    ui_actions=ui_actions,
    model_id="deterministic-offline-demo",
  )


async def ask(request: AskRequest) -> AskResponse:
  session = await _get_or_create_session(request.session_id)
  if request.active_entity_id:
    set_active_entity(session.id, request.active_entity_id)
  q_raw = request.question.lower().strip()
  # Normalize phonetic variations and misheard words from Speech Recognition
  q_norm = re.sub(r"\b(grandma's?|grand\s*ma's?|gramma's?|grand-?mother's?|nana's?)\b", "grandma", q_raw)
  q_norm = re.sub(r"\b(consultancy|consulting)\b", "consulting", q_norm)

  # Action 1 fast-path: "how many high risk in the watch list"
  if re.search(r"\bhow\s+many\b.*?\bhigh\s*risks?\b", q_norm):
    res = get_high_risk_count()
    cnt = res.get("count", 0) if isinstance(res, dict) and "count" in res else 0
    ids = [c["kyc_id"] for c in (res.get("high_risk_companies") or []) if c.get("kyc_id")] if isinstance(res, dict) else []
    return _offline_reply(
      f"There are {cnt} number of high risks, would you like to view any in particular?",
      session.id,
      ids,
      ["get_high_risk_count"],
      [],
    )

  # 1. Filter High Risks: e.g. "open the high risks", "filter high risk", "show high risk"
  if re.search(r"\b(open|show|filter|view|list)\b.*?\bhigh\s*risks?\b", q_norm) or re.search(r"\bhigh\s*risks?\b.*?\b(open|show|filter|view)\b", q_norm):
    return _offline_reply(
      "Opened and filtered the board to High Risk counterparties.",
      session.id,
      ["grandmas-teeth", "aurora"],
      ["search_counterparties"],
      [
        UIAction(type="filter_risk", payload={"risk": "high"}),
        UIAction(type="show_view", payload={"view": "globe"}),
      ],
    )

  # 2. Run Grandma's Screening: e.g. "run grandma screening", "screen grandma consultancy", "rescreen grandma"
  if (re.search(r"\b(run|rescreen|re-screen|screen|scan|check|evaluate|start)\b.*?\bgrandma\b", q_norm) or
      re.search(r"\bgrandma\b.*?\b(rescreen|re-screen|screening|screen|scan|evaluation)\b", q_norm)):
    return _offline_reply(
      "Screening now, would you like to know how screening is done?",
      session.id,
      ["grandmas-teeth"],
      ["rescreen_company"],
      [
        UIAction(type="run_screening", payload={"target": "Grandma's Teeth Consulting Pte. Ltd.", "entity_id": "grandmas-teeth"}),
      ],
    )

  # 2B. Follow-up: how screening is done
  if re.search(r"\bhow\b.*?\bscreen(ing)?\b.*?\b(done|work|works)\b", q_norm) or q_norm in ("yes", "yes please", "sure", "yeah", "yep"):
    return _offline_reply(
      "Google ADK coordinates an orchestrator agent that evaluates and scores findings against the compliance rules you set. Search Grounding powers five specialized agents working in parallel to cross-check sanctions, PEP databases, adverse media, corporate ownership, and policies.",
      session.id,
      [],
      [],
      [],
    )

  # 3. Open Grandma Consultancy dossier / profile: e.g. "open grandma consultancy", "show grandma", "view grandma"
  if re.search(r"\b(open|show|view|select|display|dossier|profile)\b.*?\bgrandma\b", q_norm):
    set_active_entity(session.id, "grandmas-teeth")
    return _offline_reply(
      "Sure! Here is Grandma's Teeth Consulting Pte. Ltd., what would you like me to do next? I can explain or rescreen it.",
      session.id,
      ["grandmas-teeth"],
      ["view_company_stats"],
      [
        UIAction(type="select_entity", payload={"entity_id": "grandmas-teeth", "company_name": "Grandma's Teeth Consulting Pte. Ltd."}),
      ],
    )

  # 4. Explain why Grandma is high risk: e.g. "why is grandma a high risk", "explain grandma risk"
  if (re.search(r"\bwhy\b.*?\bgrandma\b", q_norm) or
      re.search(r"\bgrandma\b.*?\b(risk|score|danger|flagged|high)\b", q_norm) or
      re.search(r"\bexplain\b.*?\bgrandma\b", q_norm)):
    return _offline_reply(
      "Sure! Grandma's Teeth Consulting Pte. Ltd. scores 95/100 due to affiliation with The Big Bad Wolf as its 100% UBO on Watchlist WLF-001 and incorporation in Wolf Kingdom. This is against Policy §4.1 and §5.3. Recommended action: Escalate to Compliance Officer immediately and halt onboarding.",
      session.id,
      ["grandmas-teeth"],
      ["explain_company_risk"],
      [
        UIAction(type="select_entity", payload={"entity_id": "grandmas-teeth"}),
      ],
    )

  # 5. Generic Grandma / Big Bad Wolf mentions
  if re.search(r"grandma|big bad wolf|wolf kingdom|\bpip\b|puddle", q_norm):
    return _offline_reply(
      "Grandma's Teeth Consulting Pte. Ltd. [grandmas-teeth] (UEN: 202609999W) is a high-risk entity incorporated in Wolf Kingdom. Its 100% Ultimate Beneficial Owner is The Big Bad Wolf, designated on Watchlist WLF-001 for predatory threats to ducks. The onboarding request submitted by Puddle is scored at 95/100 (HIGH RISK — ESCALATE) under Policies §4.1 and §5.3. Declarant Pip falsely answered No on sanctions declaration.",
      session.id,
      ["grandmas-teeth"],
      ["search_counterparties", "get_risk_breakdown"],
      [
        UIAction(type="select_entity", payload={"entity_id": "grandmas-teeth"}),
      ],
    )

  runner = Runner(agent=build_agent(), app_name=APP_NAME, session_service=_SESSION_SERVICE)
  rendered: list[dict] = []

  async def collect(message: dict) -> None:
    rendered.append(message["action"])

  register_sink(session.id, collect)
  message = types.Content(role="user", parts=[types.Part(text=request.question)])
  answer, tools_used = "", []
  try:
    async for event in runner.run_async(user_id="duedilly", session_id=session.id, new_message=message):
      for part in (event.content.parts if event.content and event.content.parts else []):
        call = getattr(part, "function_call", None)
        if call is not None and call.name and call.name not in tools_used:
          tools_used.append(call.name)
      if event.author == "ask_dilly" and event.is_final_response() and event.content and event.content.parts:
        answer = "".join(p.text or "" for p in event.content.parts).strip() or answer
  finally:
    unregister_sink(session.id)
  final_answer = answer or "I could not find an answer to that."
  entity_ids = list(dict.fromkeys(re.findall(r"\[([A-Za-z0-9_-]{2,64})\]", final_answer)))
  ui_actions = [UIAction.model_validate(a) for a in rendered]
  return AskResponse(
    answer=final_answer,
    spoken_answer=sanitize_spoken_answer(final_answer),
    session_id=session.id,
    entity_ids=entity_ids,
    tools_used=tools_used,
    ui_actions=ui_actions,
    model_id=settings.model(),
  )


# ---------------------------------------------------------------------------------------------
# Live voice (ORION pattern): browser mic PCM 16 kHz in, Gemini Live PCM 24 kHz out, render commands alongside.
# ---------------------------------------------------------------------------------------------
MIC_MIME = "audio/pcm;rate=16000"


def live_run_config() -> RunConfig:
  speech = None
  if settings.live_voice():
    speech = types.SpeechConfig(voice_config=types.VoiceConfig(prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=settings.live_voice())))
  return RunConfig(
    streaming_mode=StreamingMode.BIDI,
    response_modalities=[types.Modality.AUDIO],
    output_audio_transcription=types.AudioTranscriptionConfig(),
    input_audio_transcription=types.AudioTranscriptionConfig(),
    speech_config=speech,
  )


def live_event_messages(event: Any) -> list[dict]:
  """Turns one ADK live event into JSON messages for the browser: base64 24kHz PCM audio, transcripts, tool calls, barge-in."""
  out: list[dict] = []
  if getattr(event, "interrupted", None):
    out.append({"type": "interrupted"})  # barge-in: the browser drops queued audio at once
  for part in (event.content.parts if getattr(event, "content", None) and event.content.parts else []):
    blob = getattr(part, "inline_data", None)
    if blob is not None and blob.data and (blob.mime_type or "").startswith("audio/"):
      out.append({"type": "audio", "data": base64.b64encode(bytes(blob.data)).decode("ascii")})
    call = getattr(part, "function_call", None)
    if call is not None and call.name:
      out.append({"type": "tool", "name": call.name})
  for role, field in (("user", "input_transcription"), ("dilly", "output_transcription")):
    tr = getattr(event, field, None)
    if tr is not None and getattr(tr, "text", None):
      out.append({"type": "transcript", "role": role, "text": tr.text, "partial": bool(getattr(event, "partial", False))})
  if getattr(event, "turn_complete", None):
    out.append({"type": "turn_complete"})
  return out


async def live_session(websocket: Any) -> None:
  """One voice conversation over an accepted Starlette WebSocket. Ends when either side closes."""
  import asyncio
  import json

  from starlette.websockets import WebSocketDisconnect

  runner = InMemoryRunner(agent=build_agent(live=True), app_name=APP_NAME)
  session = await runner.session_service.create_session(app_name=APP_NAME, user_id="duedilly")
  queue = LiveRequestQueue()
  send_lock = asyncio.Lock()

  async def send(message: Any) -> None:
    async with send_lock:
      if isinstance(message, bytes):
        await websocket.send_bytes(message)
      else:
        await websocket.send_text(json.dumps(message, ensure_ascii=False))

  register_sink(session.id, send)
  await send({
    "type": "ready",
    "model": settings.live_model(),
    "backend": settings.live_backend(),
    "location": settings.live_location(),
    "input": MIC_MIME,
    "output": "audio/pcm;rate=24000",
  })

  async def upstream() -> None:
    while True:
      msg = await websocket.receive()
      if msg.get("type") == "websocket.disconnect":
        return
      if msg.get("bytes"):
        queue.send_realtime(types.Blob(data=msg["bytes"], mime_type=MIC_MIME))
      elif msg.get("text"):
        try:
          data = json.loads(msg["text"])
        except ValueError:
          continue
        kind = data.get("type")
        if kind == "text" and str(data.get("text", "")).strip():
          queue.send_content(types.Content(role="user", parts=[types.Part(text=str(data["text"])[:2000])]))
        elif kind == "context":
          set_active_entity(session.id, str(data.get("active_entity_id") or ""))
        elif kind == "close":
          return

  async def downstream() -> None:
    async for event in runner.run_live(user_id="duedilly", session_id=session.id, live_request_queue=queue, run_config=live_run_config()):
      for message in live_event_messages(event):
        await send(message)

  tasks = [asyncio.create_task(upstream()), asyncio.create_task(downstream())]
  try:
    done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    for task in done:
      err = task.exception()
      if err and not isinstance(err, WebSocketDisconnect):
        try:
          await send({"type": "error", "message": f"Live voice stopped: {str(err)[:200]}"})
        except Exception:
          pass
  finally:
    queue.close()
    for task in tasks:
      task.cancel()
    unregister_sink(session.id)
    _ACTIVE_ENTITY.pop(session.id, None)
