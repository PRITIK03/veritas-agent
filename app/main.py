import hashlib
import hmac
import logging
import os
import time
import threading
from contextlib import asynccontextmanager
from typing import Dict, List, Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from app.config import settings, validate_settings
from app.db import DatabaseUnavailable, get_analytics_summary, get_cost_and_grounding_trend, get_recent_queries, log_query
from app.graph.pipeline import pipeline
from app.rag.retriever import index_status, warmup as warmup_rag_index
from app.utils.cost import estimate_cost
from app.utils.llm import verify_model_available

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger(__name__)

STATIC_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "static")
SESSION_COOKIE = "veritas_session"
SESSION_SALT = b"veritas-agent-session-v1"
_query_count = 0
_query_count_lock = threading.Lock()
_query_slots = threading.BoundedSemaphore(settings.MAX_CONCURRENT_QUERIES)


def _session_signature(expires_at: str) -> str:
    key = (settings.VERITAS_API_KEY or "").encode("utf-8")
    message = SESSION_SALT + b":" + expires_at.encode("ascii")
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def _new_session_token() -> str:
    expires_at = str(int(time.time()) + settings.SESSION_TTL_SECONDS)
    return f"{expires_at}.{_session_signature(expires_at)}"


def _valid_session_token(token: Optional[str]) -> bool:
    if not token or not settings.VERITAS_API_KEY:
        return False
    try:
        expires_at, supplied_signature = token.split(".", 1)
        expiry = int(expires_at)
    except (ValueError, TypeError):
        return False
    now = int(time.time())
    if expiry <= now or expiry > now + settings.SESSION_TTL_SECONDS + 60:
        return False
    return hmac.compare_digest(supplied_signature, _session_signature(expires_at))


def require_api_key(
    request: Request,
    x_api_key: Optional[str] = Header(default=None),
) -> None:
    expected = settings.VERITAS_API_KEY
    if not expected:
        if settings.IS_PRODUCTION:
            raise HTTPException(status_code=503, detail="Authentication is not configured.")
        return
    if x_api_key and hmac.compare_digest(x_api_key, expected):
        return
    if _valid_session_token(request.cookies.get(SESSION_COOKIE)):
        return
    raise HTTPException(status_code=401, detail="Authentication required.")


@asynccontextmanager
async def lifespan(app: FastAPI):
    validate_settings()
    if settings.VERIFY_MODEL_ON_STARTUP:
        # Verify provider configuration at boot. Quota exhaustion is transient
        # and should not stop a deployment from serving its health endpoint.
        try:
            verify_model_available()
        except RuntimeError as exc:
            cause_text = f"{exc} {getattr(exc, '__cause__', '')}".lower()
            transient_markers = ("429", "resource_exhausted", "quota", "rate limit", "timeout", "timed out")
            if any(marker in cause_text for marker in transient_markers):
                logger.warning("Startup model check was transiently unavailable; continuing without a successful probe.")
            else:
                raise
    else:
        logger.info("Startup model verification is disabled.")

    try:
        warmup_rag_index()
    except Exception:
        logger.exception("RAG warmup failed; requests will retry lazy loading.")
    yield


app = FastAPI(
    title="Veritas Agent",
    docs_url=None if settings.IS_PRODUCTION else "/docs",
    redoc_url=None if settings.IS_PRODUCTION else "/redoc",
    openapi_url=None if settings.IS_PRODUCTION else "/openapi.json",
    lifespan=lifespan,
)

if os.path.isdir(STATIC_DIR):
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

if settings.CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.CORS_ORIGINS),
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["Content-Type", "X-API-Key"],
        allow_credentials=True,
    )


@app.middleware("http")
async def security_headers(request: Request, call_next):
    content_length = request.headers.get("content-length")
    if request.url.path in {"/query", "/api/session"} and content_length:
        try:
            if int(content_length) > 16_384:
                return JSONResponse(status_code=413, content={"detail": "Request body is too large."})
        except ValueError:
            return JSONResponse(status_code=400, content={"detail": "Invalid content length."})

    response = await call_next(request)
    if request.url.path == "/query" or request.url.path == "/api/session" or request.url.path.startswith("/analytics"):
        response.headers.setdefault("Cache-Control", "no-store")
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; "
        "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    )
    if settings.IS_PRODUCTION and request.url.scheme == "https":
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response


class SessionRequest(BaseModel):
    api_key: str = Field(min_length=1, max_length=512)


class QueryRequest(BaseModel):
    query: str = Field(min_length=1, max_length=settings.MAX_QUERY_LENGTH)
    scope: Literal["auto", "rag", "web_search"] = "auto"

    @field_validator("query", mode="before")
    @classmethod
    def trim_query(cls, value):
        if isinstance(value, str):
            value = value.strip()
        return value


class QueryResponse(BaseModel):
    answer: str
    route: str
    grounded: bool
    failure_reason: Optional[str]
    sources: List[Dict]
    latency_ms: int
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: float
    retry_count: int


class RouteCounts(BaseModel):
    rag: int
    web_search: int


class AnalyticsResponse(BaseModel):
    total_queries: int
    grounding_success_rate_pct: float
    avg_latency_ms: float
    avg_estimated_cost_usd: float
    total_estimated_cost_usd: float
    route_counts: RouteCounts
    queries_this_session: int


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.exception("Unhandled request failure at %s", request.url.path)
    return JSONResponse(status_code=500, content={"detail": "An unexpected server error occurred."})


@app.get("/api/config")
def client_config():
    return {
        "auth_required": bool(settings.VERITAS_API_KEY),
        "max_query_length": settings.MAX_QUERY_LENGTH,
    }


@app.get("/api/session", dependencies=[Depends(require_api_key)])
def session_status():
    return {"authenticated": True}


@app.post("/api/session")
def create_session(payload: SessionRequest, response: Response):
    expected = settings.VERITAS_API_KEY
    if not expected:
        if settings.IS_PRODUCTION:
            raise HTTPException(status_code=503, detail="Authentication is not configured.")
        return {"authenticated": True, "auth_required": False}
    if not hmac.compare_digest(payload.api_key, expected):
        raise HTTPException(status_code=401, detail="The access key is incorrect.")
    response.set_cookie(
        SESSION_COOKIE,
        _new_session_token(),
        max_age=settings.SESSION_TTL_SECONDS,
        httponly=True,
        secure=settings.IS_PRODUCTION,
        samesite="strict",
        path="/",
    )
    return {"authenticated": True}


@app.delete("/api/session")
def delete_session(response: Response):
    response.delete_cookie(SESSION_COOKIE, path="/", httponly=True, secure=settings.IS_PRODUCTION, samesite="strict")
    return {"authenticated": False}


@app.post("/query", response_model=QueryResponse)
def query_endpoint(req: QueryRequest, _: None = Depends(require_api_key)):
    global _query_count
    if not _query_slots.acquire(blocking=False):
        raise HTTPException(status_code=429, detail="The answer service is busy. Please retry shortly.")

    with _query_count_lock:
        _query_count += 1
    start = time.perf_counter()
    initial_state = {
        "query": req.query, "scope": req.scope, "route": "", "context": [], "sources": [],
        "answer": "", "grounded": False, "failure_reason": None,
        "input_tokens": 0, "output_tokens": 0, "retry_count": 0,
    }
    try:
        result = pipeline.invoke(initial_state)
        latency_ms = int((time.perf_counter() - start) * 1000)
    except Exception as exc:
        logger.exception("Answer pipeline failed (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="The answer service could not complete this request. Please try again.",
        ) from None
    finally:
        _query_slots.release()

    cost = estimate_cost(result["input_tokens"], result["output_tokens"])
    log_query(
        query=req.query, route=result["route"], answer=result["answer"],
        sources=result["sources"], grounded=result["grounded"],
        failure_reason=result["failure_reason"], latency_ms=latency_ms,
        input_tokens=result["input_tokens"], output_tokens=result["output_tokens"],
        estimated_cost_usd=cost,
    )
    return QueryResponse(
        answer=result["answer"], route=result["route"], grounded=result["grounded"],
        failure_reason=result["failure_reason"], sources=result["sources"],
        latency_ms=latency_ms, input_tokens=result["input_tokens"],
        output_tokens=result["output_tokens"], estimated_cost_usd=cost,
        retry_count=result.get("retry_count", 0),
    )


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/analytics", response_model=AnalyticsResponse, dependencies=[Depends(require_api_key)])
def analytics_endpoint():
    try:
        summary = get_analytics_summary()
    except DatabaseUnavailable:
        raise HTTPException(status_code=503, detail="Analytics data is temporarily unavailable.") from None
    with _query_count_lock:
        summary["queries_this_session"] = _query_count
    return summary


@app.get("/analytics/recent", dependencies=[Depends(require_api_key)])
def analytics_recent_endpoint():
    try:
        return get_recent_queries()
    except DatabaseUnavailable:
        raise HTTPException(status_code=503, detail="Query history is temporarily unavailable.") from None


@app.get("/analytics/trend", dependencies=[Depends(require_api_key)])
def analytics_trend_endpoint():
    try:
        return get_cost_and_grounding_trend()
    except DatabaseUnavailable:
        raise HTTPException(status_code=503, detail="Analytics trend is temporarily unavailable.") from None


@app.get("/favicon.ico")
def favicon():
    return Response(status_code=204)


@app.get("/")
def root():
    index_path = os.path.join(STATIC_DIR, "index.html")
    if os.path.isfile(index_path):
        return FileResponse(index_path)
    return {"service": "Veritas Agent", "status": "running", "docs": "/docs" if not settings.IS_PRODUCTION else None}


@app.get("/api/status")
def api_status():
    index = index_status()
    return {
        "service": "Veritas Agent",
        "status": "running",
        "index_ready": index["ready"],
        "document_count": index["document_count"],
        "chunk_count": index["chunk_count"],
    }
