"""Pluggable $0 LLM adapter with automatic fallback across free providers."""

import os
from pathlib import Path
import aiohttp

ROOT_DIR = Path(__file__).resolve().parent.parent.parent


def load_env() -> None:
    """Load key=value pairs from .env and api_keys.txt into os.environ without external deps."""
    for fname in (".env", "api_keys.txt"):
        env_path = ROOT_DIR / fname
        if not env_path.exists():
            continue
        for raw in env_path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and v and k not in os.environ:
                os.environ[k] = v


load_env()


def configured_providers() -> list[str]:
    load_env()
    out: list[str] = []
    if os.getenv("COLAB_LLM_URL"):
        out.append("colab")
    if os.getenv("GROQ_API_KEY"):
        out.append("groq")
    if os.getenv("OPENROUTER_API_KEY"):
        out.append("openrouter")
    if os.getenv("GEMINI_API_KEY"):
        out.append("gemini")
    return out


async def _call_openai_compat(
    session: aiohttp.ClientSession,
    url: str,
    api_key: str,
    model: str,
    messages: list[dict],
    extra_headers: dict | None = None,
    extra_body: dict | None = None,
) -> str:
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
    }
    if extra_headers:
        headers.update(extra_headers)
    payload = {
        "model": model,
        "messages": messages,
        "temperature": 0.75,
        "max_tokens": 1000,
    }
    if extra_body:
        payload.update(extra_body)
    async with session.post(url, json=payload, headers=headers, timeout=aiohttp.ClientTimeout(total=20)) as resp:
        data = await resp.json(content_type=None)
        if resp.status >= 400:
            raise RuntimeError(f"HTTP {resp.status}: {data}")
        text = (data["choices"][0]["message"].get("content") or "").strip()
        if not text or "<tool_call>" in text or "<function=" in text:
            raise RuntimeError("Model returned empty or tool-call output")
        return text


async def _call_gemini(
    session: aiohttp.ClientSession,
    api_key: str,
    messages: list[dict],
) -> str:
    system_parts = [m["content"] for m in messages if m["role"] == "system"]
    contents = []
    for m in messages:
        if m["role"] == "system":
            continue
        role = "model" if m["role"] == "assistant" else "user"
        contents.append({"role": role, "parts": [{"text": m["content"]}]})

    payload: dict = {
        "contents": contents,
        "generationConfig": {"temperature": 0.85, "maxOutputTokens": 300},
    }
    if system_parts:
        payload["systemInstruction"] = {"parts": [{"text": "\n\n".join(system_parts)}]}

    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={api_key}"
    async with session.post(url, json=payload, timeout=aiohttp.ClientTimeout(total=20)) as resp:
        data = await resp.json(content_type=None)
        if resp.status >= 400:
            raise RuntimeError(f"HTTP {resp.status}: {data}")
        return data["candidates"][0]["content"]["parts"][0]["text"]


_SESSION: aiohttp.ClientSession | None = None


def _get_session() -> aiohttp.ClientSession:
    global _SESSION
    if _SESSION is None or _SESSION.closed:
        _SESSION = aiohttp.ClientSession()
    return _SESSION


async def generate_reply(messages: list[dict]) -> tuple[str, str]:
    """Try configured free providers in order; return (raw_text, provider_name)."""
    load_env()
    errors: list[str] = []

    session = _get_session()
    if True:
        if colab_url := os.getenv("COLAB_LLM_URL"):
            try:
                endpoint = colab_url.rstrip("/") + "/chat/completions"
                model = os.getenv("COLAB_LLM_MODEL") or "default"
                text = await _call_openai_compat(session, endpoint, "colab", model, messages)
                return text, "colab"
            except Exception as exc:
                errors.append(f"colab: {exc}")

        if groq_key := os.getenv("GROQ_API_KEY"):
            for groq_model, extra in (
                ("qwen/qwen3.8-27b", {"reasoning_effort": "none"}),
                ("openai/gpt-oss-120b", {}),
                ("openai/gpt-oss-20b", {}),
            ):
                try:
                    text = await _call_openai_compat(
                        session,
                        "https://api.groq.com/openai/v1/chat/completions",
                        groq_key,
                        groq_model,
                        messages,
                        extra_body=extra,
                    )
                    return text, f"groq ({groq_model.split('/')[-1]})"
                except Exception as exc:
                    errors.append(f"groq/{groq_model}: {exc}")

        if or_key := os.getenv("OPENROUTER_API_KEY"):
            try:
                text = await _call_openai_compat(
                    session,
                    "https://openrouter.ai/api/v1/chat/completions",
                    or_key,
                    "meta-llama/llama-3.3-70b-instruct:free",
                    messages,
                    extra_headers={"HTTP-Referer": "http://localhost:8000", "X-Title": "MAVIS"},
                )
                return text, "openrouter"
            except Exception as exc:
                errors.append(f"openrouter: {exc}")

        if gem_key := os.getenv("GEMINI_API_KEY"):
            try:
                text = await _call_gemini(session, gem_key, messages)
                return text, "gemini"
            except Exception as exc:
                errors.append(f"gemini: {exc}")

    if not errors:
        raise RuntimeError("No API keys configured")
    raise RuntimeError("All providers failed: " + " | ".join(errors))
