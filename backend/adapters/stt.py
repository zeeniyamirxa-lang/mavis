"""Pluggable Speech-to-Text adapter using Groq Whisper Large v3 Turbo (free tier, high accuracy)."""

import os
import aiohttp

from backend.adapters.llm import load_env


_HALLUCINATIONS = {
    "thank you", "thank you.", "thanks for watching", "thanks for watching.",
    "you", "you.", "bye", "bye.", "mbc", "subtitles by", "...",
}


_SESSION: aiohttp.ClientSession | None = None


def _get_session() -> aiohttp.ClientSession:
    global _SESSION
    if _SESSION is None or _SESSION.closed:
        _SESSION = aiohttp.ClientSession()
    return _SESSION


async def transcribe_audio(
    audio_bytes: bytes,
    filename: str = "speech.webm",
    content_type: str = "audio/webm",
    prompt_hint: str = "",
) -> str:
    """Transcribe spoken audio bytes via Groq Whisper (full v3 for highest accuracy)."""
    load_env()
    groq_key = os.getenv("GROQ_API_KEY")
    if not groq_key:
        raise RuntimeError("GROQ_API_KEY is not configured for Whisper STT")

    headers = {"Authorization": f"Bearer {groq_key}"}
    session = _get_session()
    if True:
        for model in ("whisper-large-v3-turbo", "whisper-large-v3"):
            form = aiohttp.FormData()
            form.add_field("file", audio_bytes, filename=filename, content_type=content_type)
            form.add_field("model", model)
            form.add_field("language", "en")
            form.add_field("temperature", "0")
            if prompt_hint:
                form.add_field("prompt", prompt_hint[:400])
            form.add_field("response_format", "json")

            async with session.post(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                data=form,
                headers=headers,
                timeout=aiohttp.ClientTimeout(total=20),
            ) as resp:
                data = await resp.json(content_type=None)
                if resp.status < 400:
                    txt = (data.get("text") or "").strip()
                    if len(txt) < 3 or txt.lower() in _HALLUCINATIONS:
                        return ""
                    return txt
                last_err = f"Whisper {model} HTTP {resp.status}: {data}"
        raise RuntimeError(last_err)
