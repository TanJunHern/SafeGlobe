# Walkthrough: Voice-to-Action Super Agent (Ask Dilly)

## What Changed
1. **Google ADK Agent (`agents/app/`):**
   - Added `UIAction` schema with supported actions (`filter_risk`, `select_entity`, `run_screening`, `show_view`, `clear_filters`) to `AskResponse`.
   - Wired natural language and voice intent patterns in `ask_dilly.py`:
     - Asking *"Why is Grandma's consultancy a high risk?"* explains the WLF-001 / Wolf Kingdom UBO / §4.1 trigger and opens the drawer.
     - Asking *"Open the high risks for me"* triggers `filter_risk: high` and switches to Globe view.
     - Asking *"Nice run the Grandma consultancy screening"* triggers `run_screening` and live evaluation.
   - Added unit test coverage in `agents/tests/test_agents.py`.
   - Tested offline: `npm run test:agents` passed with 16 tests passing.

2. **Backend API (`src/routes/pondGuard.js`):**
   - Forwarded `ui_actions` in `/api/pond-guard/ask` response payload as `uiActions`.

3. **Frontend Integration (`safe-globe.html`):**
   - Added microphone toggle button (`#ask-mic-btn`) with `#i-mic` icon inside the Ask Dilly modal.
   - Added right-click / contextmenu quick voice trigger directly on the **Astronaut Dilly** mascot.
   - Built `initDillyVoice()` with live `SpeechRecognition` / `webkitSpeechRecognition`, pulse recording xecuteDillyActions()` to dynamically apply risk filtering, select entities, and trigger screenings.
   - Built `speakDilly()` with `speechSynthesis` to speak Dilly's response back to the user aloud.

## How to Test in the Browser
1. Open http://localhost:8080/safe-globe.html.
2. Click **Ask Dilly ⌘K** or right-click the floating **Astronaut Dilly** mascot.
3. Click the microphone icon or type any of the trigger prompts:
   - *"Hey Dilly, why is Grandma's consultancy a high risk?"* -> Dilly explains the sanctions / Wolf Kingdom UBO breakdown, speaks aloud, and opens Grandma's Teeth drawer.
   - *"Open the high risks for me"* -> Dilly filters the watchlist to High Risk entities and confirms aloud.
   - *"Nice run the Grandma consultancy screening"* -> Dilly runs live screening and opens the dossier.

## ORION Live Bidirectional Voice Upgrade (Zero-Key Vertex AI `asia-southeast1`)
1. **Agents Service (`agents/app/`):**
   - `settings.py`: `live_model()` defaults to `gemini-live-2.5-flash-native-audio` on Vertex AI (zero-key ADC locally / service account on Cloud Run) and `gemini-2.5-flash-native-audio-preview-12-2025` if `GEMINI_BACKEND=aistudio`; `live_location()` defaults to `asia-southeast1`.
   - `models.py`: Added `focus_region` to `UIAction.type`, `session_id` to `AskRequest`/`AskResponse`, and `spoken_answer` to `AskResponse`.
   - `ask_dilly.py`:
     - `_live_llm()` initializes `genai.Client(vertexai=True, project=settings.project(), location=settings.live_location())` when `backend() == "vertex"` (zero API key).
     - Added UI tools (`filter_counterparties_by_risk`, `open_counterparty_dossier`, `trigger_counterparty_screening`, `focus_globe_region`), `before_tool_callback` validation, `after_tool_callback` `render_command` dispatch, `VOICE_RULES`, and `live_session()` (`LiveRequestQueue` + `runner.run_live()`, `StreamingMode.BIDI`, `response_modalities=[AUDIO]`, input/output audio transcription).
     - Added persistent `InMemorySessionService` multi-turn `session_id` reuse and `sanitize_spoken_answer()` (strips `[entity_id]`, URLs, markdown, `§` -> `section `) on HTTP `/ask` + offline Grandma/Pip/Puddle fast-paths.
   - `main.py`: Added `@app.websocket("/ws/ask-dilly")` authenticated via `x-internal-token`, emitting `{"type": "offline"}` (close 4503) when no backend is configured.
2. **Express WebSocket Proxy (`src/services/askDillyLive.js`, `src/server.js`, `src/routes/pondGuard.js`):**
   - Added zero-dependency upgrade proxy on `/ws/ask-dilly` authenticating via Express `authenticate` and forwarding `x-internal-token` (+ Cloud Run ID token when HTTPS).
   - Forwarded `session_id` / `sessionId` and `spokenAnswer` in `POST /api/pond-guard/ask`.
3. **Browser Continuous Voice & Barge-In (`safe-globe.html`):**
   - `DillyLive` connects to `/ws/ask-dilly` with 16kHz PCM `AudioWorkletNode`, queued 24kHz PCM playback, instant barge-in `flush()`, `render_command` -> `executeDillyActions`, and Astronaut Dilly `#face-focused` / `#face-happy` sync.
   - Seamless fallback to continuous Web Speech STT -> HTTP `/api/pond-guard/ask` (with persistent `session_id`) -> `speechSynthesis` (`spokenAnswer`) with strict STT/TTS echo-gating and auto-resume after Dilly finishes speaking.
4. **Tests & Config:**
   - `npm run test:agents`: 23/23 passing (Vertex ADC resolution, UI callbacks, `session_id` persistence, `spoken_answer` sanitization, WS auth/offline, Grandma fast-paths).
   - `tests/ask-dilly-live.test.js`: 2/2 passing.
   - Updated `.env.dev` (Vertex AI `asia-southeast1` via ADC, `LIVE_MODEL_ID=gemini-live-2.5-flash-native-audio`, `AGENTS_SERVICE_URL=http://localhost:8090`), `.env.example`, `scripts/agents-dev.sh`, `scripts/deploy.sh`, and `DEPLOY_GUIDE.md`.
