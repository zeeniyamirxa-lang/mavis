"""Pluggable User Emotion Detector adapter (supports Colab FastAPI & free HF Gradio Space)."""

import asyncio
import json
import os
import aiohttp

from backend.adapters.llm import load_env


async def _call_gradio(session: aiohttp.ClientSession, base_url: str, text: str) -> dict | None:
    """Call Gradio 5+ REST API (/gradio_api/call/predict)."""
    timeout = aiohttp.ClientTimeout(total=5.0)
    async with session.post(
        f"{base_url}/gradio_api/call/predict",
        json={"data": [text[:300]]},
        timeout=timeout,
    ) as resp:
        if resp.status >= 400:
            return None
        info = await resp.json(content_type=None)
        event_id = info.get("event_id")
        if not event_id:
            return None

    async with session.get(f"{base_url}/gradio_api/call/predict/{event_id}", timeout=timeout) as resp:
        if resp.status >= 400:
            return None
        body = await resp.text()
        for line in body.splitlines():
            if line.startswith("data:"):
                payload = json.loads(line[5:].strip())
                if isinstance(payload, list) and payload and isinstance(payload[0], dict):
                    return payload[0]
    return None


async def detect_emotion(text: str) -> dict | None:
    """Return {'emotion': str, 'confidence': float} from Colab/HF Space, or None if slow/offline."""
    load_env()
    base_url = (os.getenv("COLAB_EMOTION_URL") or "").strip().rstrip("/")
    if not base_url:
        return None
    try:
        async with aiohttp.ClientSession() as session:
            if ".hf.space" in base_url:
                # Tight 0.9s cap so HF Space never slows down fast chat replies
                data = await asyncio.wait_for(_call_gradio(session, base_url, text), timeout=0.9)
            else:
                async with session.post(
                    f"{base_url}/emotion",
                    json={"text": text[:300]},
                    timeout=aiohttp.ClientTimeout(total=0.9),
                ) as resp:
                    if resp.status >= 400:
                        return None
                    data = await resp.json(content_type=None)

            if data and "emotion" in data and float(data.get("confidence", 0.0)) >= 0.70:
                return {
                    "emotion": str(data["emotion"]),
                    "confidence": float(data.get("confidence", 0.0)),
                }
    except Exception:
        return None
    return None
