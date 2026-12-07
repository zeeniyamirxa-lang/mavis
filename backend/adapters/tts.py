"""Pluggable Text-to-Speech adapter using Edge-TTS (free, lightweight, expressive)."""

import re
import edge_tts

VOICES = {
    "aria": {"id": "en-US-AriaNeural", "label": "Aria (US · expressive)"},
    "ava": {"id": "en-US-AvaNeural", "label": "Ava (US · warm & crisp)"},
    "jenny": {"id": "en-US-JennyNeural", "label": "Jenny (US · bright)"},
    "sonia": {"id": "en-GB-SoniaNeural", "label": "Sonia (UK · dry wit)"},
}

DEFAULT_VOICE = "aria"

# Natural Aria speed (0% baseline = no artificial stretching), keeping pitch tight for one consistent voice.
EXPRESSION_PROSODY: dict[str, tuple[str, str]] = {
    "neutral":     ("+0%", "+1Hz"),
    "listening":   ("+0%", "+1Hz"),
    "thinking":    ("-3%", "+0Hz"),
    "talking":     ("+0%", "+1Hz"),
    "deadpan":     ("-4%", "-2Hz"),
    "side_eye":    ("-2%", "+0Hz"),
    "smug":        ("-1%", "+2Hz"),
    "unimpressed": ("-4%", "-2Hz"),
    "cringe":      ("+2%", "+2Hz"),
    "pouty":       ("+0%", "+3Hz"),
    "heart_eyes":  ("+2%", "+4Hz"),
    "starry":      ("+3%", "+4Hz"),
    "shocked":     ("+4%", "+5Hz"),
    "confused":    ("-2%", "+3Hz"),
    "roasting":    ("+2%", "-1Hz"),
    "happy":       ("+2%", "+3Hz"),
    "soft":        ("-4%", "+0Hz"),
    "flustered":   ("+3%", "+4Hz"),
    "cute":        ("+1%", "+4Hz"),
    "sleepy":      ("-8%", "-3Hz"),
}

_SLANG_MAP = {
    r"\bomg\b": "oh my god",
    r"\bwtf\b": "what the heck",
    r"\bidk\b": "I don't know",
    r"\btbh\b": "to be honest",
    r"\bngl\b": "not gonna lie",
    r"\bimo\b": "in my opinion",
    r"\bbtw\b": "by the way",
    r"\birl\b": "in real life",
    r"\bfr\b": "for real",
    r"\baf\b": "as hell",
    r"\bsmh\b": "shaking my head",
}


def normalize_for_speech(text: str) -> str:
    """Make chat text sound natural when read by TTS (expand slang, fix ALL-CAPS)."""
    out = text.strip()
    for pattern, repl in _SLANG_MAP.items():
        out = re.sub(pattern, repl, out, flags=re.IGNORECASE)

    # Edge-TTS often spells or flattens ALL-CAPS words like "WHAT" or "STOP".
    # Convert 2+ letter all-caps words (except "I" or "AI") to Title/lower with punch.
    def _uncaps(m: re.Match) -> str:
        w = m.group(0)
        if w in {"I", "AI", "TV", "OK"}:
            return w
        return w.capitalize()

    out = re.sub(r"\b[A-Z]{2,}\b", _uncaps, out)
    # Turn em-dashes into real spoken pauses for comedic timing
    out = out.replace("—", ", ... ").replace(" - ", ", ")
    # Give single-word exclamations a tiny breathing pause / punch
    if out.lower() in {"oh my god", "what", "really", "seriously", "no way"}:
        out += "!"
    return out


def resolve_voice(voice_key: str | None) -> str:
    if not voice_key:
        return VOICES[DEFAULT_VOICE]["id"]
    if voice_key in VOICES:
        return VOICES[voice_key]["id"]
    return voice_key


async def synthesize_mp3(
    text: str,
    voice: str | None = None,
    rate: str | None = None,
    pitch: str | None = None,
    expression: str | None = None,
) -> bytes:
    """Synthesize speech to MP3 bytes in memory."""
    voice_id = resolve_voice(voice)
    default_rate, default_pitch = EXPRESSION_PROSODY.get(expression or "neutral", ("+4%", "+2Hz"))
    final_rate = rate or default_rate
    final_pitch = pitch or default_pitch
    spoken = normalize_for_speech(text)

    communicate = edge_tts.Communicate(
        text=spoken,
        voice=voice_id,
        rate=final_rate,
        pitch=final_pitch,
    )
    chunks: list[bytes] = []
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            chunks.append(chunk["data"])
    return b"".join(chunks)
