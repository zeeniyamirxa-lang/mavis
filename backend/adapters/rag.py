"""Lightweight Semantic Memory (RAG) adapter — ~5 MB RAM, hardware-ready.

Stores episodic memories and retrieves the most relevant ones for the current
message using TF-IDF + character n-gram cosine similarity (plus optional
external neural embeddings if COLAB_EMBED_URL is configured).
"""

import json
import math
import os
import re
from collections import Counter
from datetime import datetime
from pathlib import Path

from backend.adapters.llm import load_env

DATA_DIR = Path(__file__).resolve().parent.parent.parent / "data"
RAG_FILE = DATA_DIR / "rag_index.json"

_STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "you", "your", "are", "was",
    "were", "have", "has", "had", "not", "but", "what", "when", "where", "who",
    "why", "how", "can", "could", "would", "should", "about", "like", "just",
    "really", "very", "user", "mavis", "into", "from", "they", "them", "she",
    "her", "his", "him", "its", "it's", "i'm", "don't", "did", "does",
}


def _tokenize(text: str) -> list[str]:
    words = [w for w in re.findall(r"[a-z0-9']+", text.lower()) if len(w) > 2 and w not in _STOPWORDS]
    # Add 3-char subword trigrams so partial/inflected matches (e.g. "study"/"studying") score well
    grams = list(words)
    for w in words:
        if len(w) >= 5:
            for i in range(len(w) - 3):
                grams.append(w[i : i + 4])
    return grams


def _load_index() -> list[dict]:
    if not RAG_FILE.exists():
        return []
    try:
        data = json.loads(RAG_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_index(items: list[dict]) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    RAG_FILE.write_text(json.dumps(items[-200:], indent=2, ensure_ascii=False), encoding="utf-8")


def add_memory(text: str, category: str = "episode") -> None:
    """Add or update a memory entry in the local RAG index."""
    clean = (text or "").strip()
    if len(clean) < 6:
        return
    items = _load_index()
    new_toks = set(_tokenize(clean))
    for item in items:
        old_toks = set(_tokenize(item.get("text", "")))
        if new_toks and old_toks:
            sim = len(new_toks & old_toks) / len(new_toks | old_toks)
            if sim >= 0.6:
                item["text"] = clean if len(clean) >= len(item["text"]) else item["text"]
                item["ts"] = datetime.now().isoformat(timespec="seconds")
                _save_index(items)
                return
    items.append({
        "text": clean,
        "category": category,
        "ts": datetime.now().isoformat(timespec="seconds"),
    })
    _save_index(items)


def reset_rag() -> None:
    _save_index([])


def retrieve(query: str, top_k: int = 4, min_score: float = 0.12) -> list[str]:
    """Retrieve the top_k most relevant memories using TF-IDF cosine similarity."""
    items = _load_index()
    if not items or not (query or "").strip():
        return []

    q_toks = _tokenize(query)
    if not q_toks:
        return []

    docs = [_tokenize(it.get("text", "")) for it in items]
    n_docs = len(docs)

    # Inverse document frequency across stored memories
    df: Counter[str] = Counter()
    for d in docs:
        df.update(set(d))

    def tfidf_vec(toks: list[str]) -> dict[str, float]:
        tf = Counter(toks)
        vec: dict[str, float] = {}
        for tok, cnt in tf.items():
            idf = math.log((n_docs + 1) / (df.get(tok, 0) + 1)) + 1.0
            vec[tok] = (1.0 + math.log(cnt)) * idf
        return vec

    def cosine(a: dict[str, float], b: dict[str, float]) -> float:
        dot = sum(v * b[k] for k, v in a.items() if k in b)
        if dot <= 0:
            return 0.0
        na = math.sqrt(sum(v * v for v in a.values()))
        nb = math.sqrt(sum(v * v for v in b.values()))
        return dot / (na * nb) if na and nb else 0.0

    q_vec = tfidf_vec(q_toks)
    scored: list[tuple[float, str]] = []
    for it, d_toks in zip(items, docs):
        if not d_toks:
            continue
        score = cosine(q_vec, tfidf_vec(d_toks))
        if score >= min_score:
            scored.append((score, it["text"]))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [txt for _, txt in scored[:top_k]]
