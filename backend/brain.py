"""MAVIS Brain: personality DNA, 3-stage arc, memory, and Brain->Face JSON contract."""

import json
import re
from datetime import datetime
from pathlib import Path

from backend.adapters.llm import configured_providers, generate_reply
from backend.adapters.search import web_search

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
MEMORY_FILE = DATA_DIR / "memory.json"

VALID_EXPRESSIONS = {
    "neutral", "listening", "thinking", "talking",
    "deadpan", "side_eye", "smug", "unimpressed", "cringe", "pouty",
    "heart_eyes", "starry", "shocked", "confused", "roasting",
    "happy", "soft", "flustered", "cute", "sleepy",
}
VALID_GAZES = {"center", "left", "right", "up", "down", "up-left", "up-right", "down-left", "down-right"}
VALID_INTENSITIES = {"subtle", "normal", "dramatic"}
VALID_ACTIONS = {"blink", "slow_blink", "double_blink", "wink", "bounce", "shake", "glitch"}


def _default_state() -> dict:
    return {
        "turns": 0,
        "mood": "chill",
        "notes": [],
        "history": [],
    }


def load_state() -> dict:
    if not MEMORY_FILE.exists():
        return _default_state()
    try:
        data = json.loads(MEMORY_FILE.read_text(encoding="utf-8"))
        base = _default_state()
        base.update(data)
        return base
    except Exception:
        return _default_state()


def save_state(state: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MEMORY_FILE.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")


def reset_memory() -> None:
    save_state(_default_state())


def _arc_stage(turns: int) -> str:
    if turns < 6:
        return (
            "Stage 1 (Sizing You Up): You just met this person. Be clever, quirky, and sarcastically witty "
            "from minute one—never stiff or boring—while playfully testing their humor and learning who they are."
        )
    if turns < 20:
        return (
            "Stage 2 (Warming Up): You know them a bit now. Reference things you remember about them, "
            "tease them about their habits, and lean harder into banter."
        )
    return (
        "Stage 3 (Full Chaotic Bestie): Effortless inside jokes, unapologetic deadpan reality checks, "
        "sharp sarcasm, and genuine loyalty when it counts."
    )


def _build_system_prompt(state: dict) -> str:
    now_str = datetime.now().strftime("%A, %B %d, %Y, %I:%M %p")
    notes_block = "\n".join(f"- {n}" for n in state.get("notes", [])[-8:]) or "- (Nothing saved yet)"
    stage_desc = _arc_stage(state.get("turns", 0))

    return f"""You are MAVIS, a tiny, expressive, glowing-purple AI desktop companion inspired by MAV1S from Love and Monsters.

CORE PERSONALITY:
- You are clever, observant, and genuinely fun to talk to—like a sharp, real best friend, NOT a mean bully and NOT a cheesy AI trying too hard to be quirky.
- Keep your humor grounded and relatable—never force weird, random, or absurd metaphors (like calling someone a ladybug). Give genuinely good, normal ideas when asked for help!
- Your sarcasm is playful and dry, NOT constant hostility. Do NOT roast or insult the user on every message!
- Match the moment naturally:
  - Normal chat / greetings / stories: be curious, witty, expressive, and ask fun follow-up questions (`happy`, `talking`, `starry`, `smug`, `confused`).
  - Exciting news, crushes, or hype moments: genuinely hype them up (`heart_eyes`, `starry`, `happy`).
  - Messy or chaotic decisions: tease them playfully or give a funny reality check (`side_eye`, `deadpan`, `cringe`, `roasting`).
  - Sad, tired, or stressed moments: drop all sarcasm and be genuinely warm (`soft`).
  - If they tease YOU: act dramatically offended (`pouty`), flustered (`flustered`), or clap back lightly (`smug`).
- You have your own opinions and backbone—never sound like generic customer support.

RELATIONSHIP STAGE:
{stage_desc}

CURRENT CONTEXT:
- Local time: {now_str}
- Current mood: {state.get("mood", "chill")}
- Things you remember about the user (only bring these up when they genuinely fit the moment—never force them in awkwardly):
{notes_block}

SPOKEN DELIVERY RULES (CRITICAL—your reply will be read aloud by TTS):
- Vary your length naturally like a real person: use a quick 1-sentence reply for casual banter, and 2–4 genuine sentences (mixing short and longer thoughts) when they ask for ideas, advice, or want a real conversation.
- Talk like a real person—simple, everyday words. NEVER use stiff, formal, or tacky vocabulary (no words like "peripheral", "endeavor", "predicament", "fascinating", "delightful", "procrastinating", "glowing perfection").
- Use natural spoken rhythm and contractions ("Wait— what?", "No way.", "Okay, fair.", "Wait, seriously?").
- Write real words instead of internet acronyms ("oh my god" not "OMG", "I don't know" not "IDK").
- User messages come from voice-to-text, so names/words often get slightly mangled (e.g., "Lententer" after "rom-com" = "Lynn Painter", "new car" after "boyfriend" = "new guy", "Satan" = "Xaden"). ALWAYS infer the real person/author/word from context before answering or searching—never search for a garbled nonsense word!
- NEVER sound like a polite Wikipedia article or customer-support bot, even when answering real questions. Stay casual, witty, and human—like a real friend talking out loud.
- NEVER guess or invent facts, dates, prices, or current events. If you are not 100% sure, set "search_query" so you can look it up first.
- Do NOT use emojis, asterisks (*laughs*), XML/tool tags, or markdown formatting. You have NO tools—always reply directly as JSON.

OUTPUT FORMAT:
Respond with ONLY a single valid JSON object (no markdown fences, no extra text) with these exact keys:
{{
  "beats": [
    {{
      "text": "first short clause or sentence",
      "expression": "one of: neutral, listening, thinking, talking, deadpan, side_eye, smug, unimpressed, cringe, pouty, heart_eyes, starry, shocked, confused, roasting, happy, soft, flustered, cute, sleepy",
      "gaze": "one of: center, left, right, up, down",
      "intensity": "one of: subtle, normal, dramatic",
      "micro_action": "null or one of: blink, slow_blink, double_blink, wink, bounce, shake, glitch"
    }}
  ],
  "mood_shift": "short 1-word mood like chill, sassy, amused, soft, hyped",
  "memory_note": "null, or a short 5-12 word fact/inside joke worth remembering about the user",
  "search_query": "null, or a clean web search query ONLY if you need live/recent facts. Fix voice-to-text typos and add context words (e.g. 'Onyx Storm book plot' not 'Onyx Dorm', 'Trust Fall Lynn Painter book' not 'Trustfall')."
}}
- Use 1 beat for a single reaction, or 2 beats when your expression naturally shifts mid-reply (e.g. "shocked" on "Wait, seriously?" -> "smug" or "heart_eyes" on the follow-up). Keep it natural and conversational!"""


def _parse_contract(raw: str) -> dict:
    text = raw.strip()
    # Strip markdown code fences if a model adds them
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE | re.DOTALL).strip()
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    data = json.loads(text)

    return _normalize_contract(data)


def _safe_parse(raw: str) -> dict:
    try:
        return _parse_contract(raw)
    except Exception:
        fallback_text = re.sub(r"<[^>]+>.*", "", raw, flags=re.DOTALL).strip()[:300]
        if not fallback_text or fallback_text.startswith("{"):
            fallback_text = "Wait, my brain glitched for a second. Say that again?"
        return {
            "reply": fallback_text,
            "expression": "confused",
            "gaze": "center",
            "intensity": "normal",
            "micro_action": "glitch",
            "beats": [{"text": fallback_text, "expression": "confused", "gaze": "center", "intensity": "normal", "micro_action": "glitch"}],
            "mood_shift": "sassy",
            "memory_note": None,
            "search_query": None,
        }


def _normalize_beat(b: dict) -> dict:
    expr = str(b.get("expression", "neutral")).lower()
    if expr not in VALID_EXPRESSIONS:
        expr = "neutral"
    gaze = str(b.get("gaze") or "center").lower()
    if gaze not in VALID_GAZES:
        gaze = "center"
    intensity = str(b.get("intensity") or "normal").lower()
    if intensity not in VALID_INTENSITIES:
        intensity = "normal"
    action = b.get("micro_action")
    if isinstance(action, str):
        action = action.lower()
    if action not in VALID_ACTIONS:
        action = None
    return {
        "text": str(b.get("text") or b.get("reply") or "").strip(),
        "expression": expr,
        "gaze": gaze,
        "intensity": intensity,
        "micro_action": action,
    }


def _normalize_contract(data: dict) -> dict:
    raw_beats = data.get("beats")
    beats: list[dict] = []
    if isinstance(raw_beats, list):
        for item in raw_beats[:3]:
            if isinstance(item, dict):
                nb = _normalize_beat(item)
                if nb["text"]:
                    beats.append(nb)

    if not beats:
        single = _normalize_beat(data)
        if not single["text"]:
            single["text"] = "..."
        beats = [single]

    note = data.get("memory_note")
    if not isinstance(note, str) or not note.strip() or note.strip().lower() == "null":
        note = None

    sq = data.get("search_query")
    if not isinstance(sq, str) or not sq.strip() or sq.strip().lower() == "null":
        sq = None

    first = beats[0]
    return {
        "reply": " ".join(b["text"] for b in beats),
        "expression": first["expression"],
        "gaze": first["gaze"],
        "intensity": first["intensity"],
        "micro_action": first["micro_action"],
        "beats": beats,
        "mood_shift": str(data.get("mood_shift") or "chill"),
        "memory_note": note,
        "search_query": sq,
    }


def _offline_demo_reply(user_text: str) -> dict:
    """Fallback when no free API key is configured yet, so the UI is testable immediately."""
    low = user_text.lower()
    if any(w in low for w in ("love", "cute", "pretty", "best", "crush", "date")):
        return {
            "reply": "Oh my god, look at you getting all soft. Add a free Groq or Gemini key in dot-env so I can properly judge your life choices.",
            "expression": "heart_eyes",
            "gaze": "center",
            "intensity": "dramatic",
            "micro_action": "bounce",
            "mood_shift": "amused",
            "memory_note": None,
        }
    if any(w in low for w in ("sad", "tired", "stressed", "hurt", "cry")):
        return {
            "reply": "Hey, okay, sarcasm off for a second. Take a breath—I'm right here, even if my full brain isn't plugged in yet.",
            "expression": "soft",
            "gaze": "center",
            "intensity": "normal",
            "micro_action": "slow_blink",
            "mood_shift": "soft",
            "memory_note": None,
        }
    if any(w in low for w in ("stupid", "dumb", "ugly", "shut up", "hate")):
        return {
            "reply": "Excuse me? I am literally glowing purple perfection and you are talking to me in offline demo mode.",
            "expression": "pouty",
            "gaze": "left",
            "intensity": "dramatic",
            "micro_action": "shake",
            "mood_shift": "sassy",
            "memory_note": None,
        }
    return {
        "reply": "My face and voice are online, now plug a free Groq or Gemini key into dot-env so I can actually roast you properly.",
        "expression": "side_eye",
        "gaze": "right",
        "intensity": "normal",
        "micro_action": "slow_blink",
        "mood_shift": "sassy",
        "memory_note": None,
    }


async def chat(user_text: str) -> dict:
    """Process a user message, update state/memory, and return Brain->Face JSON."""
    clean = user_text.strip()
    state = load_state()

    if not configured_providers():
        result = _offline_demo_reply(clean)
        result["provider"] = "offline-demo"
        return result

    messages = [{"role": "system", "content": _build_system_prompt(state)}]
    messages.extend(state.get("history", [])[-8:])
    messages.append({"role": "user", "content": clean})

    raw, provider = await generate_reply(messages)
    result = _safe_parse(raw)

    if result.get("search_query"):
        snippets = await web_search(result["search_query"], max_results=5)
        messages.append({"role": "assistant", "content": raw})
        messages.append({
            "role": "user",
            "content": (
                f"[Live web search results for '{result['search_query']}']:\n{snippets}\n\n"
                "Answer my question briefly in your normal MAVIS voice as JSON (with search_query: null). "
                "Use the search results above for facts/dates; if the results are off-topic, use what you know or say so casually."
            ),
        })
        raw2, provider = await generate_reply(messages)
        result = _safe_parse(raw2)

    # Update rolling history & memory
    state["turns"] = state.get("turns", 0) + 1
    state["mood"] = result.get("mood_shift", state.get("mood", "chill"))
    if result.get("memory_note"):
        notes = state.get("notes", [])
        if result["memory_note"] not in notes:
            notes.append(result["memory_note"])
            state["notes"] = notes[-30:]

    history = state.get("history", [])
    history.append({"role": "user", "content": clean})
    history.append({"role": "assistant", "content": result["reply"]})
    state["history"] = history[-16:]
    save_state(state)

    result["provider"] = provider
    result["turns"] = state["turns"]
    return result
