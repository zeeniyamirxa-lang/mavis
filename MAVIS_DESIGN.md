# MAVIS — Project Design Blueprint

> **MAVIS** is a personal AI desktop companion inspired by MAV1S (*Love and Monsters*) — a tiny, expressive, sarcastic conversational character with glowing digital expressions, a subtle robotic-human female voice, evolving memory, and a future physical hologram body.

---

## 1. Core Identity & Personality DNA

MAVIS is designed around **Core DNA + Evolution** — she has a strong, unmistakable identity from minute one, while gradually adapting to whoever she talks to.

### Locked Core DNA
- **Clever, quirky, and heavily sarcastic:** Sharp wit, playful roasting, and deadpan comebacks.
- **Not a yes-man:** She has a real backbone and her own opinions. If you make a messy decision, she won't blindly coddle you — she'll give you a judging `side_eye` and a brutally honest (funny) reality check.
- **Real warmth when it counts:** Underneath the sarcasm, she drops the act and switches to genuine empathy when you're actually stressed or down.

### The 3-Stage "Getting to Know You" Arc
So MAVIS feels alive with *any* user without ever being boring or stiff on Day 1:
1. **Stage 1 — Sizing You Up (First few chats):** Already witty, clever, and playful from minute one, while curiously testing your humor and learning who you are.
2. **Stage 2 — Warming Up:** Connects dots from past conversations, recalls your projects/habits, and calibrates your roast tolerance.
3. **Stage 3 — Full Chaotic Bestie:** Inside jokes, effortless banter, unapologetic deadpan reality checks, and genuine loyalty.

### Evolving Trait Sliders (Stored Locally)
Updated gently in the background after conversations:
- `sarcasm_level` (`0.0 – 1.0`)
- `familiarity` (`0.0 – 1.0`)
- `roast_tolerance` (`0.0 – 1.0`)
- `curiosity / banter` (`0.0 – 1.0`)

### Silent Expressive Idle Life
- MAVIS **never** speaks unprompted or loops creepy idle voice prompts.
- When you are quiet, she stays visually alive on your desk — natural blinking, subtle eye drift, slowly dimming into `sleepy` purple half-lids after inactivity, and snapping awake with an attentive glow when you speak.

---

## 2. Visual Style & Expression System

- **Aesthetic:** Pure expressions only — sleek, glowing OLED-style digital eyes + reactive mouth/waveform on a **pitch-black (`#000000`) background**.
- **Default Neutral Color:** **Glowing Purple / Violet** (distinctive, fits her sarcastic/clever vibe, pops against black, and is natively ready for a future acrylic Pepper's Ghost hologram box).
- **Dynamic Mood Colors:** Shifts smoothly on key reactions (e.g., glowing **red** for `heart_eyes`, **fire orange** for `roasting`, **gold** for `starry`, **calm blue** for `soft` (comforting) and indigo-blue for `thinking`, **pink** for `flustered` / `pouty`, **dim lavender** for `sleepy` / `deadpan`).

### Pre-Designed Expression Library (19 Core States)

| Category | Expression | Visual Description |
| :--- | :--- | :--- |
| **Everyday** | `neutral` | Sleek glowing purple eyes, natural blinks, subtle drift |
| | `listening` | Slightly widened, attentive glow + gentle pulse |
| | `thinking` | Glancing up-right with subtle orbiting shimmer |
| | `talking` | Active focus + audio-synced mouth/waveform |
| **Sarcasm & Sass** | `deadpan` | Heavy flat half-lids (`— —`), cool muted glow |
| | `side_eye` | Pupils locked hard to the side, one lid lowered |
| | `smug` | One raised brow, tilted sleek eyes, cheeky smirk |
| | `unimpressed` | Slow, dramatic double-blink into a flat stare |
| | `cringe` | Tight glowing `> <` squint |
| | `pouty` | Looks away offended, furrowed brows, tiny pout + faint blush |
| **Dramatic Morphs** | `heart_eyes` | Glowing **red hearts** (`♥ ♥`) with playful bounce |
| | `starry` | Glowing golden **stars** (`✦ ✦`) when impressed/excited |
| | `shocked` | Wide rings, tiny pupils + quick micro-glitch flicker |
| | `confused` | Spinning spirals or mismatched `O o` eyes |
| | `roasting` | Sharp angled brows, hot crimson/orange glow |
| **Warmth & Idle** | `happy` | Curved glowing crescent eyes (`^ ^`) with bounce |
| | `soft` | Warm, gentle eyes — drops sarcasm for genuine care |
| | `flustered` | Slightly wide/shifty eyes + subtle pink-purple blush glow |
| | `sleepy` | Droopy slow-blinking eyes, dim purple idle state |

### Composable Modifiers (18 Base Faces → 100+ Natural Micro-Expressions)
Layered on top of any base expression to stay smooth and never jittery:
- **Gaze Direction:** `center`, `left`, `right`, `up`, `down` (e.g., `deadpan` + `up` = instant eye-roll)
- **Intensity:** `subtle`, `normal`, `dramatic`
- **Micro-Actions:** `blink`, `slow_blink`, `wink`, `subtle_bounce`, `glitch_flicker`

---

## 3. Brain, Memory & Face Sync

### 3-Layer Local Memory (SQLite + JSON)
1. **Working Memory:** Last ~10–15 turns of the active chat for sharp comedic timing and follow-ups.
2. **Core Profile & Inside Jokes:** Inspectable, editable local store of facts about the user (name, projects, people, habits, recurring jokes).
3. **Episodic Memory:** Post-chat summarized moments retrieved by semantic meaning (embeddings/RAG) so she remembers past stories weeks later.

### Live Mood & Context Engine
Tracks `current_mood`, time-of-day awareness (e.g., roasting a 2:30 AM study session), and time since last interaction (e.g., dramatic `side_eye` after days away).

### One-Shot Brain → Face Contract
Each LLM reply returns structured JSON so one call drives her voice, eyes, mood, and memory simultaneously:
```json
{
  "reply": "You did WHAT and you want sympathy from me? Bold strategy.",
  "expression": "side_eye",
  "gaze": "right",
  "intensity": "dramatic",
  "micro_action": "slow_blink",
  "mood_shift": "sassy",
  "memory_note": "User shared chaotic relationship drama"
}
```
*Speed trick:* Her eyes react immediately as soon as the expression tag arrives, before her audio even finishes buffering.

---

## 4. Voice & Audio Pipeline

Target end-to-end latency: **under ~1.5–2 seconds** so banter feels natural.

- **Ears (STT):**
  - Start: Browser **Web Speech API** (\$0, 0 RAM overhead, instant) or **Groq Whisper** (~200ms).
  - Trigger: Push-to-Talk / Voice Activity Detection (VAD) → later upgraded to a custom **"Hey Mavis!"** wake word.
- **Voice (Female, Human + Subtle Robotic Sheen):**
  - Base TTS: **Edge-TTS** (free, no API key, expressive female neural voices, minimal RAM) or lightweight local **Kokoro-82M** later.
  - **MAVIS Voice Filter (Web Audio API in Browser):** Real-time light EQ/bandpass + subtle ~10–15% metallic shimmer/micro-delay so she keeps natural human comedic timing with an unmistakable sci-fi AI sheen.
  - **Lip / Waveform Sync:** Same Web Audio `AnalyserNode` drives mouth/waveform animation in real time at zero extra cost.

---

## 5. Hardware-Ready & Low-RAM Architecture (4 GB Laptop → Hardware)

Designed specifically to run smoothly on a **4 GB RAM laptop** today and transfer to small physical hardware (Raspberry Pi / mini-board / repurposed display) later **without rewriting the codebase**.

### Decoupled 3-Layer Stack (~200–300 MB Total RAM)
1. **Frontend (`frontend/`):** Pure HTML5 + CSS + Canvas/SVG + Vanilla JS (zero heavy Electron/React/WebGL bloat). Runs at 60 FPS in any browser now and in fullscreen kiosk mode (or 4-way hologram layout) on hardware later.
2. **Backend (`backend/`):** Lightweight Python (FastAPI + SQLite). Cross-platform Windows → Linux Pi with zero code changes.
3. **Pluggable AI Adapters (`backend/adapters/`):**
   - `llm.py`, `stt.py`, `tts.py` sit behind clean 1-line-swappable interfaces.

### \$0 AI Strategy (No Subscriptions, No Brick-Wall Limits)
- **Auto-Fallback Free API Chain:** `llm.py` tries fast free providers in order (**Groq** → **OpenRouter free models** → **Gemini / Mistral free tier**). If one hits a rate limit, MAVIS silently falls back to the next mid-conversation.
- **Google Colab T4 GPU Mode (Optional Unlimited / ML Mode):** Point `llm.py` at a free Colab T4 notebook URL whenever running custom models or heavy ML experiments without API quotas.

---

## 6. GenAI & Deep Learning Upgrade Playground

All training and heavy experiments run on **Google Colab (free T4 GPU)**, then plug cleanly into MAVIS:
1. **Semantic Memory (Embeddings / RAG):** Lightweight sentence-transformer embeddings (`all-MiniLM`) for meaning-based memory recall.
2. **User Emotion Classifier:** Fine-tuned DistilBERT (text) or Wav2Vec2 (voice tone) to feed real user-emotion signals into MAVIS's mood engine.
3. **Custom Wake Word:** Lightweight neural classifier trained for *"Hey Mavis"* (`openWakeWord` / PyTorch).
4. **Custom MAVIS LoRA Fine-Tune:** Curate favorite sarcastic exchanges and LoRA fine-tune a small open-source LLM so her personality lives directly in the weights.

---

## 7. Phased Build Roadmap

- **Phase 1 — v0.1 Core Prototype (Laptop):**
  - Glowing purple animated Canvas/SVG face with all 18 pre-designed expressions + modifiers + silent idle life.
  - Lightweight Python backend + \$0 auto-fallback LLM brain + structured Brain → Face JSON.
  - Voice input + Edge-TTS + Web Audio robotic-shimmer filter + mouth sync.
- **Phase 2 — v0.2 Memory & Evolution:**
  - SQLite 3-layer memory, 3-stage "Getting to Know You" arc, mood engine, and evolving trait sliders.
- **Phase 3 — v0.3 GenAI / Deep Learning Upgrades (via Colab):**
  - Semantic RAG memory, emotion classifier, custom *"Hey Mavis"* wake word, and optional LoRA fine-tune.
- **Phase 4 — v1.0 Physical Body & Hologram Box:**
  - Hardware selection & budgeting (deferred until software is complete), fullscreen kiosk / 4-way Pepper's Ghost acrylic hologram mode, and physical enclosure.
