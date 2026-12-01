# Task Checklist: Voice-to-Action Super Agent

- [x] Inspect existing test baseline and verify `npm run test:agents` <!-- id: 0 -->
- [x] Update `agents/app/models.py` with `UIAction` and `ui_actions` in `AskResponse` <!-- id: 1 -->
- [x] Add Action Tools in `agents/app/ask_dilly.py` for filtering, opening, and screening <!-- id: 2 -->
- [x] Add test cases in `agents/tests/test_agents.py` and run `npm run test:agents` <!-- id: 3 -->
- [x] Update `src/routes/pondGuard.js` to pass through `ui_actions` <!-- id: 4 -->
- [x] Implement Speech Recognition + Voice Synthesis + UI Action Execution in `safe-globe.html` <!-- id: 5 -->
- [x] Wire microphone button to Astronaut Dilly container <!-- id: 6 -->
- [x] Run test suite and document walkthrough <!-- id: 7 -->
- [x] Add `live_model()`, `live_voice()`, `live_ready()` in `agents/app/settings.py` <!-- id: 8 -->
- [x] Add UI tools + `before_tool_callback` / `after_tool_callback` + `live_session` in `agents/app/ask_dilly.py` <!-- id: 9 -->
- [x] Add `/ws/ask-dilly` WebSocket endpoint in `agents/app/main.py` and Express proxy `src/services/askDillyLive.js` <!-- id: 10 -->
- [x] Add AudioWorklet 16kHz PCM mic + 24kHz PCM playback + barge-in + `focus_region` in `safe-globe.html` <!-- id: 11 -->
- [x] Add unit tests (`agents/tests/test_agents.py`, `tests/ask-dilly-live.test.js`) and update `.env.example` / `DEPLOY_GUIDE.md` <!-- id: 12 -->
