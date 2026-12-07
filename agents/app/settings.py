"""Environment of the agents service. Everything has an offline answer: with no backend the service says so and the app falls back."""
import os


DEFAULT_LIVE_MODEL = "gemini-3.8-live"
DEFAULT_LIVE_LOCATION = "us"


def backend() -> str:
  """vertex | aistudio | disabled for standard agents. The Google GenAI SDK reads the same variables."""
  if os.environ.get("GOOGLE_GENAI_USE_VERTEXAI", "").lower() in ("1", "true"):
    return "vertex" if os.environ.get("GOOGLE_CLOUD_PROJECT") and os.environ.get("GOOGLE_CLOUD_LOCATION") else "disabled"
  key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY") or ""
  return "aistudio" if len(key) > 20 and not key.upper().startswith("YOUR_") else "disabled"


def model() -> str:
  """Chosen from the models the project can use; there is no built-in default (AI build spec rule 6)."""
  return os.environ.get("AGENTS_MODEL", "").strip()


def thinking_level() -> str:
  """Optional: MINIMAL, LOW, MEDIUM or HIGH. Empty leaves the model's own default."""
  level = os.environ.get("AGENTS_THINKING_LEVEL", "").strip().upper()
  return level if level in ("MINIMAL", "LOW", "MEDIUM", "HIGH") else ""


def live_project() -> str:
  """Google Cloud project for Vertex AI Live (ADC locally, attached service account on Cloud Run)."""
  return (os.environ.get("LIVE_PROJECT_ID") or os.environ.get("GOOGLE_CLOUD_PROJECT") or os.environ.get("GCP_PROJECT_ID") or "").strip()


def live_model() -> str:
  """Gemini Live native-audio model for Ask Dilly voice. Defaults to gemini-3.8-live; override via LIVE_MODEL_ID."""
  return os.environ.get("LIVE_MODEL_ID", "").strip() or DEFAULT_LIVE_MODEL


def live_location() -> str:
  """Vertex AI region for Gemini Live (gemini-3.8-live requires us, eu, or us-central1). Defaults to us."""
  return os.environ.get("LIVE_LOCATION", "").strip() or DEFAULT_LIVE_LOCATION


def live_backend() -> str:
  """vertex | aistudio | disabled for the Live voice client only.
  Decoupled from normal AI so normal agents can stay on AI Studio while Live uses Vertex ADC in LIVE_LOCATION."""
  if os.environ.get("LIVE_BACKEND", "").strip().lower() == "aistudio":
    key = os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY") or ""
    return "aistudio" if len(key) > 20 and not key.upper().startswith("YOUR_") else "disabled"
  if live_project():
    return "vertex"
  return backend()


def live_voice() -> str:
  """Prebuilt voice name for Dilly's spoken answers. Defaults to Aoede (female); override via LIVE_VOICE_NAME."""
  return os.environ.get("LIVE_VOICE_NAME", "Aoede").strip()


def ready() -> bool:
  return backend() != "disabled" and bool(model())


def live_ready() -> bool:
  """Voice streaming needs a live backend (Vertex ADC or AI Studio); without one the browser falls back to Web Speech + /ask."""
  return live_backend() != "disabled" and bool(live_model())


def internal_token() -> str:
  return os.environ.get("AGENTS_INTERNAL_TOKEN", "")


def app_url() -> str:
  """Where Ask Dilly's read-only tools reach the DueDilly app."""
  return os.environ.get("DUEDILLY_INTERNAL_URL", "").rstrip("/")


PROMPT_VERSION = "pond-guard-2026-10-14a"
