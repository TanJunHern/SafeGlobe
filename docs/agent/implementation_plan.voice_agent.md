# Implementation Plan: Voice-to-Action Super Agent (Ask Dilly)

## Goal
Implement hands-free voice-to-action on **Ask Dilly**:
1. Speak to Dilly (Web Speech API STT) with live transcription and visual mic state.
2. Natural language understanding and action dispatch in the Google ADK agent (`ask_dilly.py`):
   - Asking why an entity is high risk returns structured explanations.
   - Asking to "open high risks" or filter returns UI actions to filter the list/globe.
   - Asking to "run Grandma consultancy screening" or open a counterparty triggers the action in the UI.
3. Voice synthesis response (browser SpeechSynthesis with Dilly personality) accompanied by Astronaut Dilly expression reactions (`#face-focused`, `#face-happy`).
4. Full backward-compatibility with existing text queries and offline fallbacks.

## User Review Required
> [!IMPORTANT]
> - **Input mechanism:** Web Speech API (`SpeechRecognition`/`webkitSpeechRecognition`) handles instant voice transcription client-side with zero latency or cloud credential overhead, with fallback to text input.
> - **Output voice:** Web Speech Synthesis (`speechSynthesis`) with audio feedback and speech cancel on click.
> - **Action Execution:** The Google ADK `AskResponse` model in `agents/app/models.py` is augmented with optional `ui_actions: list[UIAction]`, parsed and executed in `safe-globe.html`.

## Proposed Changes

### 1. `agents/app/models.py`
- Add `UIAction` model:
  ```python
  class UIAction(BaseModel):
      type: Literal["filter_risk", "select_entity", "run_screening", "show_view", "clear_filters"]
      payload: dict = Field(default_factory=dict)
  ```
- Extend `AskResponse`:
  ```python
  ui_actions: list[UIAction] = Field(default_factory=list)
  ```

### 2. `agents/app/ask_dilly.py`
- Add UI Action Tools to `ask_dilly` agent:
  - `filter_counterparties_by_risk(risk_level: str)`
  - `open_counterparty_dossier(entity_id: str)`
  - `trigger_counterparty_screening(entity_id: str)`
- Update offline demo pattern for Grandma's Teeth and action phrases (e.g., "open the high risks", "run grandma consultancy screening").

### 3. `safe-globe.html`
- **Voice UI Button:** Add a microphone toggle button on the Astronaut Dilly mascot tooltip / topbar `Ask Dilly` input.
- **Voice Handler (`initDillyVoice`):**
  - Continuous/one-shot speech recognition.
  - Active audio pulse indicator on Astronaut Dilly.
  - Automatic query submission on speech end.
  - Dilly voice response readback via `speechSynthesis`.
- **UI Action Executor (`executeDillyActions`):**
  - `filter_risk`: changes filter to low / medium / high or quadrant.
  - `select_entity`: opens drawer and flies camera to coordinates.
  - `run_screening`: triggers screening / Intake check on target entity.

### 4. Tests
- Add unit tests in `agents/tests/test_agents.py` testing `ui_actions` output and new action tools.
- Verify with `npm run test:agents`.

## Verification Plan
1. Run `npm run test:agents` to verify all agent schemas and tools pass offline testing.
2. Test queries:
   - "Why is Grandma's consultancy a high risk?" -> Expect risk explanation citing Watchlist WLF-001 / Wolf Kingdom UBO + Dilly happy state.
   - "Open the high risks for me" -> Expect `filter_risk` action dispatched and entities filtered to High Risk.
   - "Run Grandma consultancy screening" -> Expect `run_screening` action opening Grandma's Teeth and running live evaluation.
   - Voice trigger via mic button test.
