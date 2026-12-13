import json
import logging
import os
import threading

import faiss
from sentence_transformers import SentenceTransformer

from app.config import settings

logger = logging.getLogger(__name__)

# Resolve paths from the project root so the service works from any cwd.
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
INDEX_PATH = os.path.join(ROOT_DIR, "data", "faiss_index", "index.faiss")
META_PATH = os.path.join(ROOT_DIR, "data", "faiss_index", "meta.json")

_model = _index = _meta = None
_load_lock = threading.Lock()
_warmed_up = False


def _load():
    global _model, _index, _meta
    if _model is not None and _index is not None and _meta is not None:
        return
    with _load_lock:
        if _model is None:
            _model = SentenceTransformer(settings.EMBEDDING_MODEL_PATH)
        if _index is None:
            _index = faiss.read_index(INDEX_PATH)
        if _meta is None:
            with open(META_PATH, "r", encoding="utf-8") as file:
                _meta = json.load(file)
        chunks = _meta.get("chunks") if isinstance(_meta, dict) else None
        sources = _meta.get("sources") if isinstance(_meta, dict) else None
        if not isinstance(chunks, list) or not isinstance(sources, list):
            raise RuntimeError("FAISS metadata is invalid. Rebuild the knowledge base index.")
        if len(chunks) != len(sources) or len(chunks) != _index.ntotal:
            raise RuntimeError("FAISS index and metadata do not match. Rebuild the knowledge base index.")
        if any(not isinstance(text, str) for text in chunks) or any(not isinstance(source, dict) for source in sources):
            raise RuntimeError("FAISS metadata contains invalid entries. Rebuild the knowledge base index.")


def warmup():
    """Load and validate the local index before serving the first request."""
    global _warmed_up
    if _warmed_up:
        return
    _load()
    _model.encode(["warmup"], normalize_embeddings=True)
    _warmed_up = True
    logger.info("RAG index warmed up (%s vectors, model=%s).", _index.ntotal, settings.EMBEDDING_MODEL)


def index_status():
    """Return non-sensitive index readiness details for the workspace indicator."""
    if _meta is None or _index is None:
        return {"ready": False, "document_count": 0, "chunk_count": 0}
    sources = _meta.get("sources", [])
    documents = {source.get("file") for source in sources if isinstance(source, dict) and source.get("file")}
    return {
        "ready": _warmed_up,
        "document_count": len(documents),
        "chunk_count": int(_index.ntotal),
    }


def retrieve(query: str, k: int = 3):
    _load()
    if not isinstance(query, str) or not query.strip():
        return []
    if k < 1:
        return []
    query_vec = _model.encode([query], normalize_embeddings=True)
    distances, indices = _index.search(query_vec, min(k, _index.ntotal))
    results = []
    for idx, similarity in zip(indices[0], distances[0]):
        if idx == -1:
            continue
        results.append({
            "text": _meta["chunks"][idx],
            "source": _meta["sources"][idx],
            "similarity": float(similarity),
        })
    return results
