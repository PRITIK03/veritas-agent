import logging
from urllib.parse import urlparse

import requests

from app.config import settings

logger = logging.getLogger(__name__)
TAVILY_SEARCH_URL = "https://api.tavily.com/search"
MAX_RESULT_CHARS = 12_000


def web_search(query: str, max_results: int = 3):
    """Fetch a bounded set of live web results with an explicit network timeout."""
    if not settings.TAVILY_API_KEY:
        logger.warning("TAVILY_API_KEY is not configured; live web search is unavailable.")
        return []
    if not isinstance(query, str) or not query.strip():
        return []

    count = max(1, min(int(max_results), 6))
    payload = {
        "api_key": settings.TAVILY_API_KEY,
        "query": query.strip(),
        "search_depth": "basic",
        "topic": "general",
        "max_results": count,
        "include_raw_content": False,
        "include_answer": False,
    }
    try:
        response = requests.post(
            TAVILY_SEARCH_URL,
            json=payload,
            timeout=settings.WEB_SEARCH_TIMEOUT_SECONDS,
        )
        response.raise_for_status()
        data = response.json()
    except (requests.RequestException, ValueError) as exc:
        logger.warning("Web search failed (%s); returning no results.", type(exc).__name__)
        return []

    if not isinstance(data, dict) or not isinstance(data.get("results", []), list):
        logger.warning("Web search returned an invalid response shape.")
        return []
    results = []
    for item in data.get("results", []):
        if not isinstance(item, dict):
            continue
        text = item.get("content")
        url = item.get("url")
        if not isinstance(text, str) or not text.strip() or not isinstance(url, str):
            continue
        parsed = urlparse(url)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or len(url) > 2048
        ):
            continue
        results.append({
            "text": text[:MAX_RESULT_CHARS],
            "source": {
                "url": url,
                "title": str(item.get("title") or parsed.netloc)[:500],
            },
        })
    return results
