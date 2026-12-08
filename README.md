# MAVIS

An expressive, sarcastic personal AI desktop companion inspired by MAV1S (*Love and Monsters*) — built to run smoothly on a 4 GB RAM laptop today and transfer cleanly onto small physical hardware (Raspberry Pi / acrylic hologram display) with zero rewrites.

See [MAVIS_DESIGN.md](MAVIS_DESIGN.md) for the full design blueprint.

---

## Features

- **20 Custom Glowing Expressions (`frontend/face.js`):** Pure HTML5 Canvas glowing OLED-style face on pitch black (`#000000`), including `heart_eyes`, `starry`, `roasting`, `side_eye`, `deadpan`, `smug`, `pouty`, `soft`, `cute` (with pink bow), and `sleepy` idle mode — with smooth morphing, natural blinking, cursor tracking, and **mid-reply multi-beat expression shifts**.
- **Voice & Vocal Shades (`frontend/voice.js`, `backend/adapters/tts.py`):** Expressive female neural TTS (`Edge-TTS`) passed through a real-time Web Audio API filter (40% robotic/holographic sheen + expression-linked warmth/crispness EQ + real-time mouth sync).
- **Hands-Free Listening + Barge-In (`frontend/playground.js`, `backend/adapters/vad.py`, `backend/adapters/stt.py`):**
  - Local **Silero VAD** (`~1.8 MB` ONNX) filters out background room noise before transcription.
  - **Groq Whisper** (`whisper-large-v3-turbo` / `v3`) for fast, accurate speech-to-text.
  - Voice barge-in lets you cut her off mid-sentence, and once idle/asleep she wakes on **`"Hey Mavis"`**.
- **\$0 Multi-Provider Brain (`backend/brain.py`, `backend/adapters/llm.py`):**
  - Automatic fallback across **Groq** (`qwen3.8-27b`, `gpt-oss-120b`, `gpt-oss-20b`), **OpenRouter (`:free`)**, **Google Gemini (`gemini-3.5-flash-lite`)**, and custom **Colab** endpoints.
  - Evolving personality sliders (`sarcasm`, `warmth`, `roast_tolerance`), 3-stage relationship arc, and time-of-day / session-gap awareness.
- **Local Semantic Memory / RAG (`backend/adapters/rag.py`):** Deduplicated structured memory (`people`, `preferences`, `inside_jokes`) with TF-IDF + subword cosine-similarity retrieval.
- **Live Web Search (`backend/adapters/search.py`):** Free DuckDuckGo search triggered automatically for live facts & release dates.
- **Hosted Emotion ML (`backend/adapters/emotion.py`, `hf_emotion_space/`, `colab/`):** Non-blocking integration with a Hugging Face ZeroGPU Space (`j-hartmann/emotion-english-distilroberta-base`) plus Colab notebooks for emotion classification and custom `"Hey Mavis"` PyTorch CNN wake-word training.

---

## Quick Start

1. **Install dependencies:**
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
   ```
2. **Add a free API key** (no credit card required) in `.env` or `api_keys.txt`:
   - `GROQ_API_KEY=...` (https://console.groq.com/keys)
   - Optional backup: `GEMINI_API_KEY=...` (https://aistudio.google.com/apikey)
3. **Run MAVIS:**
   ```powershell
   .\.venv\Scripts\python.exe -m uvicorn backend.server:app --host 0.0.0.0 --port 8000
   ```
4. Open **http://127.0.0.1:8000** in Chrome or Edge.

---

## Controls

| Key / Control | Action |
| --- | --- |
| **`Ctrl + S`** / **`H`** / **⚙️** | Toggle settings & expression panel |
| **`F`** | Fullscreen |
| **`1`–`9`**, **`Q`–`P`**, **`0`** | Preview all 20 expressions |
| **Arrow keys** / **`C`** | Gaze direction / back to auto |
| **`B` / `K` / `J` / `G`** | Blink / wink / bounce / glitch |
| **`D`** | Demo mode (random moods) |

---

## Project Structure

- `frontend/` — Pure HTML5/CSS/Canvas/JS face, Web Audio voice engine, and UI (`face.js`, `voice.js`, `playground.js`, `index.html`, `style.css`).
- `backend/` — FastAPI server (`server.py`), personality & memory engine (`brain.py`), and pluggable adapters (`adapters/llm.py`, `stt.py`, `tts.py`, `vad.py`, `rag.py`, `search.py`, `emotion.py`, `wakeword.py`).
- `colab/` — Training & experimentation notebooks (`01_emotion_classifier.ipynb`, `03_hey_mavis_wakeword.ipynb`).
- `hf_emotion_space/` — Ready-to-deploy Hugging Face Gradio Space for the emotion classifier.
