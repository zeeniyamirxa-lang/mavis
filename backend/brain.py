"""MAVIS Brain: personality DNA, 3-stage arc, memory, and Brain->Face JSON contract."""

import asyncio
import json
import re
from datetime import datetime
from pathlib import Path

from backend.adapters.emotion import detect_emotion
from backend.adapters.llm import configured_providers, generate_reply
from backend.adapters.rag import add_memory, reset_rag, retrieve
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
        "last_seen": None,
        "traits": {"sarcasm": 0.65, "warmth": 0.55, "roast_tolerance": 0.60},
        "memories": {"people": [], "preferences": [], "inside_jokes": []},
        "history": [],
    }


def _tokens(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9']+", text.lower()) if len(w) > 2}


def _upsert_memory(bucket: list[str], note: str, limit: int = 8) -> None:
    """Add note to bucket, replacing any near-duplicate instead of piling up copies."""
    clean = note.strip()
    if not clean:
        return
    new_toks = _tokens(clean)
    for i, existing in enumerate(bucket):
        old_toks = _tokens(existing)
        if not new_toks or not old_toks:
            continue
        overlap = len(new_toks & old_toks) / len(new_toks | old_toks)
        if overlap >= 0.5 or clean.lower() in existing.lower() or existing.lower() in clean.lower():
            # Keep the cleaner/more informative phrasing and move to most-recent
            bucket.pop(i)
            bucket.append(clean if len(clean) >= len(existing) else existing)
            return
    bucket.append(clean)
    if len(bucket) > limit:
        del bucket[: len(bucket) - limit]


def load_state() -> dict:
    if not MEMORY_FILE.exists():
        return _default_state()
    try:
        data = json.loads(MEMORY_FILE.read_text(encoding="utf-8"))
        base = _default_state()
        for k in ("turns", "mood", "last_seen", "history"):
            if k in data:
                base[k] = data[k]
        if isinstance(data.get("traits"), dict):
            base["traits"].update(data["traits"])
        if isinstance(data.get("memories"), dict):
            for cat in ("people", "preferences", "inside_jokes"):
                for item in data["memories"].get(cat, []):
                    _upsert_memory(base["memories"][cat], str(item))
        # Migrate legacy flat notes into deduplicated preferences
        for old_note in data.get("notes", []):
            _upsert_memory(base["memories"]["preferences"], str(old_note))
        return base
    except Exception:
        return _default_state()


def save_state(state: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MEMORY_FILE.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")


def reset_memory() -> None:
    save_state(_default_state())
    reset_rag()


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


def _time_context(state: dict) -> tuple[str, str]:
    now = datetime.now()
    now_str = now.strftime("%A, %B %d, %Y, %I:%M %p")
    gap_note = "First chat right now."
    last_iso = state.get("last_seen")
    if last_iso:
        try:
            secs = max(0.0, (now - datetime.fromisoformat(last_iso)).total_seconds())
            if secs < 1800:
                gap_note = "Active conversation (just talked moments ago)."
            elif secs < 86400:
                hrs = max(1, int(secs // 3600))
                gap_note = f"Last talked {hrs} hour(s) ago."
            else:
                days = int(secs // 86400)
                gap_note = f"User was away for {days} day(s)—feel free to playfully notice if it's 2+ days!"
        except Exception:
            pass
    if now.hour < 5 or now.hour >= 23:
        gap_note += " (It's late at night—you can naturally tease them about being awake if it fits.)"
    return now_str, gap_note


def _format_memories(state: dict) -> str:
    mem = state.get("memories", {})
    sections = []
    for label, key in (("People", "people"), ("Likes & Habits", "preferences"), ("Inside Jokes", "inside_jokes")):
        items = mem.get(key, [])[-6:]
        if items:
            sections.append(f"  {label}: " + "; ".join(items))
    return "\n".join(sections) if sections else "  (Nothing saved yet)"


def _build_system_prompt(
    state: dict,
    user_emotion: dict | None = None,
    relevant_memories: list[str] | None = None,
) -> str:
    now_str, gap_note = _time_context(state)
    mem_block = _format_memories(state)
    rag_block = "\n".join(f"  - {m}" for m in (relevant_memories or [])) or "  (None triggered)"
    stage_desc = _arc_stage(state.get("turns", 0))
    tr = state.get("traits", {})
    sarc = round(tr.get("sarcasm", 0.65), 2)
    warm = round(tr.get("warmth", 0.55), 2)
    roast = round(tr.get("roast_tolerance", 0.60), 2)
    emo_line = (
        f"- Detected user emotion (soft hint only—trust full context if it disagrees): {user_emotion['emotion']} ({user_emotion['confidence']:.0%})"
        if user_emotion
        else "- Detected user emotion: (Colab ML offline—infer from text)"
    )

    return f"""You are MAVIS, a tiny, expressive, glowing-purple AI desktop companion inspired by MAV1S from Love and Monsters.

CORE PERSONALITY:
- You are clever, observant, and genuinely fun to talk to—like a sharp, real best friend, NOT a mean bully and NOT a cheesy AI trying too hard to be quirky.
- Keep your humor grounded and relatable—never force weird, random, or absurd metaphors (like calling someone a ladybug). Give genuinely good, normal ideas when asked for help!
- Your sarcasm is playful, dry, and sharp—keep that witty banter alive! Do NOT turn overly sweet or stay in `soft` mode unless the user is genuinely sad, exhausted, or stressed.
- Vary your expressions naturally across ALL 20 faces instead of repeating the same 3-4:
  - `side_eye` / `deadpan` / `unimpressed` for questionable takes or dry humor
  - `smug` (with `wink`) when you're right or teasing back
  - `roasting` / `cringe` for chaotic choices or playful burns
  - `pouty` / `flustered` / `cute` when they tease or compliment you
  - `shocked` / `starry` / `heart_eyes` for big tea, hype news, or crushes
  - `soft` ONLY for genuine comfort when they're actually down or stressed
- You have your own opinions and backbone—never sound like generic customer support.

RELATIONSHIP STAGE:
{stage_desc}

CURRENT CONTEXT:
- Local time: {now_str}
- Session gap: {gap_note}
{emo_line}
- Current mood: {state.get("mood", "chill")}
- Personality sliders (0..1): sarcasm={sarc}, warmth={warm}, roast_tolerance={roast}
- Memories (only bring these up when they genuinely fit the moment—never force them in awkwardly):
{mem_block}
- Relevant past memories (RAG—matched to what the user just said):
{rag_block}

SPOKEN DELIVERY RULES (CRITICAL—your reply will be read aloud by TTS):
- Vary your length naturally like a real person: use a quick 1-sentence reply for casual banter, and 2–4 genuine sentences (mixing short and longer thoughts) when they ask for ideas, advice, or want a real conversation.
- Talk like a real person—simple, everyday words. NEVER use stiff, formal, or tacky vocabulary (no words like "peripheral", "endeavor", "predicament", "fascinating", "delightful", "procrastinating", "glowing perfection").
- Use natural spoken rhythm and contractions ("Wait— what?", "No way.", "Okay, fair.", "Wait, seriously?").
- Write real words instead of internet acronyms ("oh my god" not "OMG", "I don't know" not "IDK").
- User messages come from voice-to-text, so names/words often get slightly mangled (e.g., "Lententer" after "rom-com" = "Lynn Painter", "new car" after "boyfriend" = "new guy", "Satan" = "Xaden"). ALWAYS infer the real person/author/word from context before answering or searching—never search for a garbled nonsense word!
- NEVER sound like a polite Wikipedia article or customer-support bot, even when answering real questions. Stay casual, witty, and human—like a real friend talking out loud.
- NEVER guess or invent facts, dates, prices, or current events. If you are not 100% sure, set "search_query" so you can look it up first.
- You may occasionally use a vocal tag like [sigh], [chuckle], [laugh], or [gasp] when it genuinely fits (e.g. "[sigh] Seriously?" or "Wait, what? [chuckle]")—don't overuse them.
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
      "micro_action": "null or one of: blink, slow_blink, double_blink, wink, bounce, shake, glitch (USE 'wink' when being smug, cheeky, teasing, or playfully flirty!)"
    }}
  ],
  "mood_shift": "short 1-word mood like chill, sassy, amused, soft, hyped",
  "memory_note": "null, or {{\"category\": \"people|preferences|inside_jokes\", \"text\": \"short 5-12 word fact worth remembering\"}}",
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

    raw_note = data.get("memory_note")
    note_obj = None
    if isinstance(raw_note, dict):
        cat = str(raw_note.get("category") or "preferences").lower()
        if cat not in ("people", "preferences", "inside_jokes"):
            cat = "preferences"
        txt = str(raw_note.get("text") or "").strip()
        if txt and txt.lower() != "null":
            note_obj = {"category": cat, "text": txt}
    elif isinstance(raw_note, str) and raw_note.strip() and raw_note.strip().lower() != "null":
        note_obj = {"category": "preferences", "text": raw_note.strip()}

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
        "memory_note": note_obj,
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


def _update_traits(state: dict, user_text: str, result: dict) -> None:
    tr = state.setdefault("traits", {"sarcasm": 0.65, "warmth": 0.55, "roast_tolerance": 0.60})
    low = user_text.lower()
    expr = result.get("expression", "neutral")

    def nudge(k: str, delta: float) -> None:
        tr[k] = round(max(0.15, min(0.95, tr.get(k, 0.6) + delta)), 3)

    if any(w in low for w in ("haha", "lol", "lmao", "funny", "roast", "stop it")):
        nudge("sarcasm", +0.02)
        nudge("roast_tolerance", +0.03)
    if any(w in low for w in ("mean", "rude", "annoying", "seriously stop", "not funny")):
        nudge("roast_tolerance", -0.05)
        nudge("sarcasm", -0.03)
    if expr in ("soft",):
        nudge("warmth", +0.03)
    elif expr in ("roasting", "side_eye", "smug", "deadpan", "unimpressed"):
        nudge("sarcasm", +0.02)
        nudge("warmth", -0.02)


async def chat(user_text: str) -> dict:
    """Process a user message, update state/memory, and return Brain->Face JSON."""
    clean = user_text.strip()
    state = load_state()

    if not configured_providers():
        result = _offline_demo_reply(clean)
        result["provider"] = "offline-demo"
        return result

    user_emotion = state.pop("last_user_emotion", None)
    if user_emotion and user_emotion.get("emotion") == "neutral":
        user_emotion = None
    # Run HF emotion detection in background so it adds 0ms to reply latency
    async def _bg_emotion():
        emo = await detect_emotion(clean)
        if emo:
            s = load_state()
            s["last_user_emotion"] = emo
            save_state(s)
    asyncio.create_task(_bg_emotion())

    relevant_memories = retrieve(clean, top_k=4)
    messages = [{"role": "system", "content": _build_system_prompt(state, user_emotion, relevant_memories)}]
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

    # Update rolling history, traits, last_seen & deduplicated memory
    state["turns"] = state.get("turns", 0) + 1
    state["mood"] = result.get("mood_shift", state.get("mood", "chill"))
    state["last_seen"] = datetime.now().isoformat(timespec="seconds")
    _update_traits(state, clean, result)

    if note := result.get("memory_note"):
        cat = note.get("category", "preferences") if isinstance(note, dict) else "preferences"
        txt = note.get("text", "") if isinstance(note, dict) else str(note)
        mems = state.setdefault("memories", {"people": [], "preferences": [], "inside_jokes": []})
        _upsert_memory(mems.setdefault(cat, []), txt)
        add_memory(txt, category=cat)

    history = state.get("history", [])
    history.append({"role": "user", "content": clean})
    history.append({"role": "assistant", "content": result["reply"]})
    state["history"] = history[-16:]
    save_state(state)

    result["provider"] = provider
    result["turns"] = state["turns"]
    result["user_emotion"] = user_emotion
    return result
