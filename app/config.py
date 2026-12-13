import os
from datetime import date, datetime, timezone
from urllib.parse import urlsplit
from dotenv import load_dotenv

load_dotenv()


def _csv(name: str) -> tuple[str, ...]:
    return tuple(value.strip() for value in os.getenv(name, "").split(",") if value.strip())


_current_utc_date = datetime.now(timezone.utc).date()
_gemini_input_default = 0.75 if _current_utc_date < date(2027, 1, 1) else 1.50
_gemini_output_default = 3.75 if _current_utc_date < date(2027, 1, 1) else 7.50


class Settings:
    APP_ENV = os.getenv("APP_ENV", "development").strip().lower()
    IS_PRODUCTION = APP_ENV in {"prod", "production"}

    GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
    OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY")
    TAVILY_API_KEY = os.getenv("TAVILY_API_KEY")
    VERITAS_API_KEY = os.getenv("VERITAS_API_KEY")
    SESSION_TTL_SECONDS = int(os.getenv("SESSION_TTL_SECONDS", "28800"))
    CORS_ORIGINS = _csv("CORS_ORIGINS")
    VERIFY_MODEL_ON_STARTUP = os.getenv(
        "VERIFY_MODEL_ON_STARTUP", "true" if IS_PRODUCTION else "false"
    ).strip().lower() in {"1", "true", "yes", "on"}

    POSTGRES_HOST = os.getenv("POSTGRES_HOST", "localhost")
    POSTGRES_PORT = os.getenv("POSTGRES_PORT", "5432")
    POSTGRES_DB = os.getenv("POSTGRES_DB", "veritas_agent")
    POSTGRES_USER = os.getenv("POSTGRES_USER", "postgres")
    POSTGRES_PASSWORD = os.getenv("POSTGRES_PASSWORD")
    POSTGRES_SSLMODE = os.getenv("POSTGRES_SSLMODE", "require" if IS_PRODUCTION else "prefer")

    # Model and retrieval configuration. Keep the model ID and price inputs
    # configurable so deployments can track provider changes without code edits.
    GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.6-flash")
    OPENROUTER_FALLBACK_MODEL = os.getenv("OPENROUTER_FALLBACK_MODEL", "google/gemini-2.5-flash-lite:free")
    EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "all-MiniLM-L6-v2")
    EMBEDDING_MODEL_PATH = os.getenv("EMBEDDING_MODEL_PATH") or EMBEDDING_MODEL
    MAX_QUERY_LENGTH = int(os.getenv("MAX_QUERY_LENGTH", "2000"))
    LLM_TIMEOUT_SECONDS = float(os.getenv("LLM_TIMEOUT_SECONDS", "20"))
    WEB_SEARCH_TIMEOUT_SECONDS = float(os.getenv("WEB_SEARCH_TIMEOUT_SECONDS", "12"))
    MAX_CONCURRENT_QUERIES = int(os.getenv("MAX_CONCURRENT_QUERIES", "8"))
    LLM_INPUT_COST_PER_M = float(os.getenv("LLM_INPUT_COST_PER_M", str(_gemini_input_default)))
    LLM_OUTPUT_COST_PER_M = float(os.getenv("LLM_OUTPUT_COST_PER_M", str(_gemini_output_default)))

    # Prompt/response caching contains user queries and retrieved document text.
    # It is opt-in and must remain disabled in production.
    LLM_CACHE_ENABLED = os.getenv("LLM_CACHE_ENABLED", "false").strip().lower() in {"1", "true", "yes", "on"}


settings = Settings()


def validate_settings() -> None:
    if not 1 <= settings.MAX_QUERY_LENGTH <= 10_000:
        raise RuntimeError("MAX_QUERY_LENGTH must be between 1 and 10000 characters.")
    if not 60 <= settings.SESSION_TTL_SECONDS <= 43_200:
        raise RuntimeError("SESSION_TTL_SECONDS must be between 60 seconds and 12 hours.")
    if not 1 <= settings.MAX_CONCURRENT_QUERIES <= 128:
        raise RuntimeError("MAX_CONCURRENT_QUERIES must be between 1 and 128.")
    if not 1 <= settings.LLM_TIMEOUT_SECONDS <= 60:
        raise RuntimeError("LLM_TIMEOUT_SECONDS must be between 1 and 60.")
    if not 1 <= settings.WEB_SEARCH_TIMEOUT_SECONDS <= 60:
        raise RuntimeError("WEB_SEARCH_TIMEOUT_SECONDS must be between 1 and 60.")
    if settings.LLM_INPUT_COST_PER_M < 0 or settings.LLM_OUTPUT_COST_PER_M < 0:
        raise RuntimeError("LLM cost rates cannot be negative.")
    if "*" in settings.CORS_ORIGINS:
        raise RuntimeError("CORS_ORIGINS cannot contain '*'. Specify trusted origins explicitly.")
    for origin in settings.CORS_ORIGINS:
        parsed = urlsplit(origin)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.path or parsed.query or parsed.fragment:
            raise RuntimeError("Each CORS_ORIGINS entry must be an origin such as https://app.example.com.")

    if settings.IS_PRODUCTION:
        key = settings.VERITAS_API_KEY or ""
        if len(key) < 32 or key.lower() in {"your_api_key_here", "change-me", "changeme"}:
            raise RuntimeError("Production requires VERITAS_API_KEY with at least 32 characters.")
        gemini_key = settings.GEMINI_API_KEY or ""
        if not gemini_key or gemini_key.lower() in {"your_gemini_key_here", "change-me", "changeme"}:
            raise RuntimeError("Production requires a configured GEMINI_API_KEY for answer generation.")
        database_password = settings.POSTGRES_PASSWORD or ""
        if not database_password or database_password.lower() in {"your_pg_password", "change-me", "changeme"}:
            raise RuntimeError("Production requires a configured POSTGRES_PASSWORD for query history and analytics.")
        if settings.LLM_CACHE_ENABLED:
            raise RuntimeError("LLM_CACHE_ENABLED must be false in production because the cache stores prompts and responses.")
        if settings.POSTGRES_SSLMODE not in {"require", "verify-ca", "verify-full"}:
            raise RuntimeError("Production requires POSTGRES_SSLMODE=require, verify-ca or verify-full.")
