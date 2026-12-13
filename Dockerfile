FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONIOENCODING=utf-8 \
    APP_ENV=production

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/
COPY scripts/ ./scripts/
COPY data/docs/ ./data/docs/
COPY sql/ ./sql/
COPY static/ ./static/

# Bake the FAISS index (and the embedding-model download) into the image
# so the container never depends on a local data/faiss_index/ at runtime.
RUN python scripts/build_index.py

RUN groupadd --system --gid 10001 veritas \
    && useradd --system --uid 10001 --gid veritas --home-dir /app --no-create-home veritas
USER 10001:10001

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=120s --retries=3 \
    CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.getenv('PORT','8080')+'/health',timeout=2)"

# Cloud Run injects $PORT (defaults to 8080) — never hardcode 8000 here.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
