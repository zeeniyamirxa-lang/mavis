"""Lightweight Silero VAD neural speech filter (~1.8 MB ONNX, <2ms on CPU).

Filters out background noise, claps, fans, and distant chatter BEFORE
spending an API call on Groq Whisper.
"""

import io
from pathlib import Path
import numpy as np
import onnxruntime as ort
import soundfile as sf

MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "silero_vad.onnx"
_SESSION: ort.InferenceSession | None = None


def _get_session() -> ort.InferenceSession | None:
    global _SESSION
    if _SESSION is not None:
        return _SESSION
    if not MODEL_PATH.exists():
        return None
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 1
    opts.inter_op_num_threads = 1
    _SESSION = ort.InferenceSession(str(MODEL_PATH), sess_options=opts, providers=["CPUExecutionProvider"])
    return _SESSION


def has_speech(audio_bytes: bytes, threshold: float = 0.50, min_chunks: int = 3) -> tuple[bool, float]:
    """Return (is_real_speech, max_probability). Passes through if not WAV or model missing."""
    sess = _get_session()
    if sess is None:
        return True, 1.0
    try:
        samples, sr = sf.read(io.BytesIO(audio_bytes), dtype="float32", always_2d=False)
    except Exception:
        # Non-WAV formats (e.g. raw webm/mp3) fall through cleanly
        return True, 1.0

    if samples.ndim > 1:
        samples = samples.mean(axis=1)
    if sr != 16000 and len(samples) > 0:
        new_len = int(len(samples) * 16000 / sr)
        samples = np.interp(np.linspace(0, len(samples) - 1, new_len), np.arange(len(samples)), samples).astype(np.float32)

    # Ignore very faint distant room chatter; gently boost moderately quiet close speech (max 3x)
    peak = float(np.max(np.abs(samples))) if len(samples) else 0.0
    if peak < 0.055:
        return False, 0.0
    if peak < 0.4:
        gain = min(3.0, 0.45 / peak)
        samples = (samples * gain).astype(np.float32)

    chunk_size = 512
    ctx = np.zeros((1, 64), dtype=np.float32)
    state = np.zeros((2, 1, 128), dtype=np.float32)
    sr_arr = np.array(16000, dtype=np.int64)

    max_prob = 0.0
    speech_chunks = 0
    for i in range(0, len(samples) - chunk_size + 1, chunk_size):
        chunk = samples[i : i + chunk_size].reshape(1, chunk_size)
        inp = np.concatenate([ctx, chunk], axis=1)
        out, state = sess.run(None, {"input": inp, "state": state, "sr": sr_arr})
        ctx = chunk[:, -64:]
        prob = float(out[0][0])
        if prob > max_prob:
            max_prob = prob
        if prob >= threshold:
            speech_chunks += 1

    return (max_prob >= threshold and speech_chunks >= min_chunks), round(max_prob, 3)
