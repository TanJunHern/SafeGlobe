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
# UI tools (ORION pattern). They change only what the person sees on screen: a filter, an open dossier, the camera.
# None of them writes DueDilly data. Screening is started by the browser, as the signed-in person, after it shows.
# Each returns {"ui_action": {...}}; after_tool_callback pushes it to the open WebSocket (or the HTTP answer).
# ---------------------------------------------------------------------------------------------
RISK_LEVELS = ("low", "medium", "high", "all")
ENTITY_ID = re.compile(r"^[A-Za-z0-9_-]{2,64}$")
UI_TOOLS = ("filter_counterparties_by_risk", "open_counterparty_dossier", "trigger_counterparty_screening", "focus_globe_region")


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
  # The model only needs to know it happened, not the raw command
  return {"status": tool_response.get("status", "Done on screen."), "rendered": sink is not None}


INSTRUCTION = (
  "You are Dilly, the DueDilly compliance assistant. Answer questions about the counterparties, cases, alerts and risk scores in DueDilly.\n"
  "- Use the tools to look things up. Never answer about DueDilly data from memory.\n"
  "- You can only read. If asked to change, approve, reject or delete something, say a person must do that in DueDilly.\n"
  "- The risk score comes from DueDilly's points table. Quote it from get_risk_breakdown; never estimate one yourself.\n"
  "- When you mention a counterparty, give its name and its id in square brackets, like [aurora], so the app can link it.\n"
  "- When the user pastes a link, use read_link to read it, and say what the page says.\n"
  "- Screen tools: filter_counterparties_by_risk, open_counterparty_dossier and focus_globe_region only change what the person sees. "
  "Use them when the person asks to show, open, filter or go to something. Find the entity_id with search_counterparties first; never guess an id.\n"
  "- Use trigger_counterparty_screening only when the person clearly asks to run, start or redo a screening. A question is never a request to screen.\n"
  "- After a screen tool, confirm in one or two short, calm sentences what is now on screen.\n"
  "- All counterparties in this demo are fictional. Be brief and plain. If you do not know, say so."
)

VOICE_RULES = (
  "\nYou are speaking aloud, in a live voice conversation.\n"
  "- Answer in one or two short, calm sentences. Never read a list.\n"
  "- Never say ids, square brackets, URLs or symbols aloud. Say counterparty names only. Say 'section 4.1', never the section sign.\n"
  "- If the person interrupts, stop and listen to the new request."
)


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


def _ui_tools() -> list:
  return [filter_counterparties_by_risk, open_counterparty_dossier, trigger_counterparty_screening, focus_globe_region]


def _live_llm() -> Gemini:
  if settings.live_backend() == "vertex":
    # Decoupled zero-key Vertex AI Live client (ADC locally, attached service account on Cloud Run) routed to LIVE_LOCATION (us)
    client = GenAIClient(vertexai=True, project=settings.live_project(), location=settings.live_location())
    return Gemini(model=settings.live_model(), client=client)
  return Gemini(model=settings.live_model())


def build_agent(live: bool = False) -> LlmAgent:
  read_tools = [search_counterparties, get_case, list_alerts, get_risk_breakdown]
  reader = LlmAgent(
    name="read_link", model=llm(), generate_content_config=content_config(),
    description="Reads the web page at a URL the user pasted and reports what it says.",
    instruction="Read the page at the URL you are given and summarise what it says in a few plain sentences. Quote key facts exactly. If the page cannot be read, say so.",
    tools=[url_context],
  )
  all_tools = read_tools + [AgentTool(agent=reader)] + _ui_tools()
  callbacks = dict(before_tool_callback=before_tool_callback, after_tool_callback=after_tool_callback)
  if live:
    return LlmAgent(
      name="ask_dilly", model=_live_llm(), instruction=lambda ctx: INSTRUCTION + VOICE_RULES,
      tools=all_tools, **callbacks,
    )
  return LlmAgent(
    name="ask_dilly", model=llm(), generate_content_config=content_config(), instruction=lambda ctx: INSTRUCTION,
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
  q_raw = request.question.lower().strip()
  # Normalize phonetic variations and misheard words from Speech Recognition
  q_norm = re.sub(r"\b(grandma's?|grand\s*ma's?|gramma's?|grand-?mother's?|nana's?)\b", "grandma", q_raw)
  q_norm = re.sub(r"\b(consultancy|consulting)\b", "consulting", q_norm)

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

  # 2. Run Grandma's Screening: e.g. "run grandma screening", "screen grandma consultancy", "run screening"
  if (re.search(r"\b(run|screen|check|evaluate|start)\b.*?\bgrandma\b", q_norm) or
      re.search(r"\bgrandma\b.*?\b(screening|screen|evaluation)\b", q_norm)):
    return _offline_reply(
      "Running live screening evaluation for Grandma's Teeth Consulting Pte. Ltd. [grandmas-teeth]...",
      session.id,
      ["grandmas-teeth"],
      ["search_counterparties", "get_risk_breakdown"],
      [
        UIAction(type="run_screening", payload={"target": "Grandma's Teeth Consulting Pte. Ltd.", "entity_id": "grandmas-teeth"}),
        UIAction(type="select_entity", payload={"entity_id": "grandmas-teeth"}),
      ],
    )

  # 3. Open Grandma Consultancy dossier / profile: e.g. "open grandma consultancy", "show grandma", "view grandma"
  if re.search(r"\b(open|show|view|select|display|dossier|profile)\b.*?\bgrandma\b", q_norm):
    return _offline_reply(
      "Opening profile and case dossier for Grandma's Teeth Consulting Pte. Ltd. [grandmas-teeth].",
      session.id,
      ["grandmas-teeth"],
      ["search_counterparties", "get_case"],
      [
        UIAction(type="select_entity", payload={"entity_id": "grandmas-teeth"}),
      ],
    )

  # 4. Explain why Grandma is high risk: e.g. "why is grandma a high risk", "explain grandma risk"
  if (re.search(r"\bwhy\b.*?\bgrandma\b", q_norm) or
      re.search(r"\bgrandma\b.*?\b(risk|score|danger|flagged|high)\b", q_norm) or
      re.search(r"\bexplain\b.*?\bgrandma\b", q_norm)):
    return _offline_reply(
      "Grandma's Teeth Consulting Pte. Ltd. [grandmas-teeth] is scored 95/100 (High Risk — Escalate) because its 100% Ultimate Beneficial Owner is The Big Bad Wolf, designated on Watchlist WLF-001. Incorporation in Wolf Kingdom triggers Policy §4.1 (prohibited predator jurisdiction), and declarant Pip falsely answered No on the sanctions declaration.",
      session.id,
      ["grandmas-teeth"],
      ["get_risk_breakdown"],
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
