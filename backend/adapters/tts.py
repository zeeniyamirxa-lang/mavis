"""Pluggable Text-to-Speech adapter: Orpheus expressive TTS (Groq) + Edge-TTS fallback."""

import os
import re
import aiohttp
import edge_tts

from backend.adapters.llm import load_env

VOICES = {
    "orpheus": {"id": "autumn", "label": "Orpheus (Expressive · sighs & laughs)"},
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

_VOCAL_TAG_RE = re.compile(r"[\[<]\s*(laugh|chuckle|sigh|gasp|groan|yawn)\s*[\]>]", re.IGNORECASE)


def normalize_for_speech(text: str, keep_vocal_tags: bool = False) -> str:
    """Make chat text sound natural when read by TTS (expand slang, fix ALL-CAPS)."""
    out = text.strip()
    if keep_vocal_tags:
        # Orpheus expects [sigh], [chuckle], [laugh], [gasp]
        out = _VOCAL_TAG_RE.sub(lambda m: f"[{m.group(1).lower()}]", out)
    else:
        out = _VOCAL_TAG_RE.sub("", out)

    for pattern, repl in _SLANG_MAP.items():
        out = re.sub(pattern, repl, out, flags=re.IGNORECASE)

    def _uncaps(m: re.Match) -> str:
        w = m.group(0)
        if w in {"I", "AI", "TV", "OK"}:
            return w
        return w.capitalize()

    out = re.sub(r"\b[A-Z]{2,}\b", _uncaps, out)
    out = out.replace("—", ", ... ").replace(" - ", ", ")
    out = re.sub(r"\s{2,}", " ", out).strip()
    if out.lower() in {"oh my god", "what", "really", "seriously", "no way"}:
        out += "!"
    return out


def resolve_voice(voice_key: str | None) -> str:
    if not voice_key or voice_key not in VOICES:
        return VOICES[DEFAULT_VOICE]["id"]
    return VOICES[voice_key]["id"]


async def _synthesize_orpheus_wav(text: str, voice_id: str = "autumn") -> bytes:
    load_env()
    groq_key = os.getenv("GROQ_API_KEY")
    if not groq_key:
        raise RuntimeError("GROQ_API_KEY not set")
    spoken = normalize_for_speech(text, keep_vocal_tags=True)
    if not spoken:
        raise RuntimeError("Empty text")
    headers = {"Authorization": f"Bearer {groq_key}", "Content-Type": "application/json"}
    payload = {
        "model": "canopylabs/orpheus-v1-english",
        "voice": voice_id,
        "input": spoken[:200],
        "response_format": "wav",
    }
    async with aiohttp.ClientSession() as session:
        async with session.post(
            "https://api.groq.com/openai/v1/audio/speech",
            json=payload,
            headers=headers,
            timeout=aiohttp.ClientTimeout(total=12),
        ) as resp:
            if resp.status >= 400:
                err = await resp.text()
                raise RuntimeError(f"Orpheus HTTP {resp.status}: {err}")
            return await resp.read()


async def synthesize_audio(
    text: str,
    voice: str | None = None,
    rate: str | None = None,
    pitch: str | None = None,
    expression: str | None = None,
) -> tuple[bytes, str]:
    """Synthesize speech, returning (audio_bytes, media_type). Falls back to Edge-TTS."""
    if voice == "orpheus":
        try:
            wav = await _synthesize_orpheus_wav(text, VOICES["orpheus"]["id"])
            if wav:
                return wav, "audio/wav"
        except Exception as exc:
            print(f"[MAVIS TTS] Orpheus unavailable ({exc}), falling back to Aria")

    voice_id = resolve_voice("aria" if voice == "orpheus" else voice)
    default_rate, default_pitch = EXPRESSION_PROSODY.get(expression or "neutral", ("+0%", "+1Hz"))
    final_rate = rate or default_rate
    final_pitch = pitch or default_pitch
    spoken = normalize_for_speech(text, keep_vocal_tags=False)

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
    return b"".join(chunks), "audio/mpeg"


async def synthesize_mp3(
    text: str,
    voice: str | None = None,
    rate: str | None = None,
    pitch: str | None = None,
    expression: str | None = None,
) -> bytes:
    audio, _ = await synthesize_audio(text=text, voice=voice, rate=rate, pitch=pitch, expression=expression)
    return audio
