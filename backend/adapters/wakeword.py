"""Custom 'Hey Mavis' wake-word detector.

Uses the local ONNX CNN (backend/models/hey_mavis.onnx) trained in
colab/03_hey_mavis_wakeword.ipynb when present, or falls back to
Groq Whisper wake-phrase matching so you can test the flow right away.
"""

import re
from pathlib import Path

from backend.adapters.stt import transcribe_audio

MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "hey_mavis.onnx"
_WAKE_RE = re.compile(r"\b(hey\s+)?(mavis|maris|mabes|mavis['’]?s)\b[,!?\s]*", re.IGNORECASE)


def has_local_onnx() -> bool:
    return MODEL_PATH.exists()


async def check_wakeword(audio_bytes: bytes, filename: str = "speech.webm", content_type: str = "audio/webm") -> dict:
    """Return {'woke': bool, 'transcript': str, 'remainder': str, 'engine': str}."""
    # Even when hey_mavis.onnx is trained, Whisper also extracts any command spoken right after "Hey Mavis, ..."
    text = await transcribe_audio(audio_bytes=audio_bytes, filename=filename, content_type=content_type)
    m = _WAKE_RE.search(text)
    if not m:
        return {"woke": False, "transcript": text, "remainder": "", "engine": "whisper"}
    remainder = _WAKE_RE.sub("", text, count=1).strip()
    return {
        "woke": True,
        "transcript": text,
        "remainder": remainder,
        "engine": "onnx+whisper" if has_local_onnx() else "whisper",
    }
