"""Pluggable $0 web search adapter using DuckDuckGo (no API key required)."""

import asyncio
from ddgs import DDGS


def _sync_search(query: str, max_results: int = 5) -> str:
    last_err = None
    for _ in range(2):
        try:
            results = list(DDGS().text(query, region="us-en", max_results=max_results))
            if results:
                lines = []
                for r in results:
                    title = (r.get("title") or "").strip()
                    body = (r.get("body") or "").strip()
                    if title or body:
                        lines.append(f"- {title}: {body}")
                if lines:
                    return "\n".join(lines)
        except Exception as exc:
            last_err = exc
    return f"No results ({last_err})" if last_err else "No search results found."


async def web_search(query: str, max_results: int = 5) -> str:
    """Run DuckDuckGo web search in a background thread."""
    clean = (query or "").strip()
    if not clean:
        return ""
    try:
        return await asyncio.to_thread(_sync_search, clean, max_results)
    except Exception as exc:
        return f"Search failed: {exc}"
