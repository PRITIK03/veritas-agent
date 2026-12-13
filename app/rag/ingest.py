import json
import os

import faiss
from sentence_transformers import SentenceTransformer

from app.config import settings

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DOCS_DIR = os.path.join(ROOT_DIR, "data", "docs")
INDEX_DIR = os.path.join(ROOT_DIR, "data", "faiss_index")
INDEX_PATH = os.path.join(INDEX_DIR, "index.faiss")
META_PATH = os.path.join(INDEX_DIR, "meta.json")
CHUNK_SIZE = 500
CHUNK_OVERLAP = 50
MAX_DOCUMENT_BYTES = 5_000_000


def chunk_text(text, chunk_size=CHUNK_SIZE, overlap=CHUNK_OVERLAP):
    if chunk_size <= 0 or overlap < 0 or overlap >= chunk_size:
        raise ValueError("chunk_size must be positive and overlap must be between 0 and chunk_size.")
    chunks = []
    start = 0
    while start < len(text):
        end = start + chunk_size
        chunk = text[start:end]
        if chunk.strip():
            chunks.append(chunk)
        if end >= len(text):
            break
        start = end - overlap
    return chunks


def build_index():
    os.makedirs(INDEX_DIR, exist_ok=True)
    model = SentenceTransformer(settings.EMBEDDING_MODEL_PATH)

    all_chunks, all_sources = [], []
    indexed_files = 0
    for filename in sorted(os.listdir(DOCS_DIR)):
        path = os.path.join(DOCS_DIR, filename)
        if not filename.lower().endswith(".txt") or os.path.islink(path) or not os.path.isfile(path):
            continue
        if os.path.getsize(path) > MAX_DOCUMENT_BYTES:
            raise ValueError(f"Document exceeds the {MAX_DOCUMENT_BYTES // 1_000_000} MB limit: {filename}")
        with open(path, "r", encoding="utf-8") as file:
            chunks = chunk_text(file.read())
        if not chunks:
            print(f"⚠️ {filename} produced zero chunks (empty or whitespace only) — skipped.")
            continue
        indexed_files += 1
        for chunk_id, chunk in enumerate(chunks):
            all_chunks.append(chunk)
            all_sources.append({"file": filename, "chunk_id": chunk_id})

    if not all_chunks:
        raise ValueError(f"No usable .txt content found in {DOCS_DIR}. Add some docs first.")

    embeddings = model.encode(all_chunks, show_progress_bar=True, normalize_embeddings=True)
    index = faiss.IndexFlatIP(embeddings.shape[1])
    index.add(embeddings)

    index_tmp = INDEX_PATH + ".tmp"
    meta_tmp = META_PATH + ".tmp"
    try:
        faiss.write_index(index, index_tmp)
        with open(meta_tmp, "w", encoding="utf-8") as file:
            json.dump({"chunks": all_chunks, "sources": all_sources}, file, ensure_ascii=False)
        os.replace(index_tmp, INDEX_PATH)
        os.replace(meta_tmp, META_PATH)
    finally:
        for temporary in (index_tmp, meta_tmp):
            if os.path.exists(temporary):
                os.remove(temporary)

    print(f"✅ Indexed {len(all_chunks)} chunks from {indexed_files} files in {DOCS_DIR}")


if __name__ == "__main__":
    build_index()
