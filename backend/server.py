"""Lightweight FastAPI server for MAVIS (serves frontend + voice/brain APIs)."""

from pathlib import Path
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.adapters.llm import configured_providers
from backend.adapters.stt import transcribe_audio
from backend.adapters.tts import VOICES, DEFAULT_VOICE, synthesize_audio
from backend.adapters.vad import has_speech
from backend.adapters.wakeword import check_wakeword, has_local_onnx
from backend.brain import chat as brain_chat, load_state, reset_memory

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = ROOT_DIR / "frontend"

app = FastAPI(title="MAVIS Server", version="0.1.0")


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1500)
    voice: str = DEFAULT_VOICE
    expression: str | None = None
    rate: str | None = None
    pitch: str | None = None


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/voices")
def list_voices():
    return {"default": DEFAULT_VOICE, "voices": VOICES}


@app.get("/api/brain/status")
def brain_status():
    state = load_state()
    providers = configured_providers()
    turns = state.get("turns", 0)
    stage = "Sizing You Up" if turns < 6 else ("Warming Up" if turns < 20 else "Bestie")
    mems = state.get("memories", {})
    notes_count = sum(len(mems.get(k, [])) for k in ("people", "preferences", "inside_jokes"))
    return {
        "providers": providers,
        "mode": providers[0] if providers else "offline-demo",
        "turns": turns,
        "stage": stage,
        "mood": state.get("mood", "chill"),
        "traits": state.get("traits", {}),
        "notes_count": notes_count,
    }


@app.post("/api/brain/reset")
def brain_reset():
    reset_memory()
    return {"status": "reset"}


@app.post("/api/chat")
async def chat_endpoint(req: ChatRequest):
    msg = req.message.strip()
    if not msg:
        raise HTTPException(status_code=400, detail="Message cannot be empty")
    try:
        return await brain_chat(msg)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Brain error: {exc}") from exc


@app.post("/api/wakeword")
async def wakeword_endpoint(request: Request):
    audio_bytes = await request.body()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio")
    ct = (request.headers.get("content-type") or "audio/webm").split(";")[0].strip()
    ext = "wav" if "wav" in ct else ("ogg" if "ogg" in ct else ("mp4" if "mp4" in ct else "webm"))
    ok, _prob = has_speech(audio_bytes)
    if not ok:
        return {"woke": False, "transcript": "", "remainder": "", "engine": "silero-vad"}
    try:
        return await check_wakeword(audio_bytes=audio_bytes, filename=f"speech.{ext}", content_type=ct)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Wakeword error: {exc}") from exc


@app.post("/api/stt")
async def stt_endpoint(request: Request):
    audio_bytes = await request.body()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio")
    ct = (request.headers.get("content-type") or "audio/webm").split(";")[0].strip()
    ext = "wav" if "wav" in ct else ("ogg" if "ogg" in ct else ("mp4" if "mp4" in ct else "webm"))
    ok, prob = has_speech(audio_bytes)
    print(f"[STT] ct={ct} bytes={len(audio_bytes)} vad={ok} prob={prob}")
    if not ok:
        return {"text": "", "filtered": "silero-vad"}
    try:
        recent = load_state().get("history", [])[-4:]
        hint = " ".join(m.get("content", "") for m in recent).strip()
        text = await transcribe_audio(
            audio_bytes=audio_bytes,
            filename=f"speech.{ext}",
            content_type=ct,
            prompt_hint=hint,
        )
        return {"text": text}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"STT error: {exc}") from exc


@app.post("/api/tts")
async def tts_endpoint(req: TTSRequest):
    text = req.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text cannot be empty")
    try:
        audio, media_type = await synthesize_audio(
            text=text,
            voice=req.voice,
            rate=req.rate,
            pitch=req.pitch,
            expression=req.expression,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"TTS synthesis failed: {exc}") from exc
    if not audio:
        raise HTTPException(status_code=502, detail="TTS returned empty audio")
    return Response(content=audio, media_type=media_type)


app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
