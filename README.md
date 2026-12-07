# MAVIS

Personal AI desktop companion: sarcastic, expressive, and eventually holographic.
See [MAVIS_DESIGN.md](MAVIS_DESIGN.md) for the full blueprint.

## Quick Start (Face + Voice)

Start the local server (serves the face UI + Edge-TTS voice API):

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.server:app --host 127.0.0.1 --port 8000
```

Then open **http://127.0.0.1:8000** in Chrome or Edge.

## Controls

| Key | Action |
| --- | --- |
| `1`–`9`, `Q`–`P` | 19 expressions |
| Arrow keys / `C` | Gaze direction / back to auto |
| `Space` | Toggle talking mouth |
| `B` / `K` / `J` / `G` | Blink / wink / bounce / glitch |
| `D` | Demo mode (random moods) |
| `H` / `F` | Hide panel / fullscreen |

URL options (useful for kiosk mode later): `/?expr=heart_eyes&panel=0`

Dev console: `mavis.apply({ expression: 'smug', gaze: 'left', intensity: 'dramatic', micro_action: 'wink' })`

### Files
- `frontend/face.js`: the face engine (expressions, blinking, gaze, idle/sleep, mouth, glow).
- `frontend/voice.js`: Web Audio API voice engine (subtle robotic/holographic sheen + real-time mouth sync).
- `frontend/playground.js`: the control panel UI.
- `frontend/index.html`, `frontend/style.css`: page and styles.
- `backend/server.py`: lightweight FastAPI server.
- `backend/adapters/tts.py`: Edge-TTS adapter (4 female neural voices).
