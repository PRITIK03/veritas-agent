import json
import logging

import psycopg2

from app.config import settings

logger = logging.getLogger(__name__)


class DatabaseUnavailable(RuntimeError):
    """A database failure that callers can report without exposing internals."""


def get_connection():
    return psycopg2.connect(
        host=settings.POSTGRES_HOST,
        port=settings.POSTGRES_PORT,
        dbname=settings.POSTGRES_DB,
        user=settings.POSTGRES_USER,
        password=settings.POSTGRES_PASSWORD,
        sslmode=settings.POSTGRES_SSLMODE,
        connect_timeout=5,
        application_name="veritas-agent",
    )


def _run_query(sql, params=None):
    """Open a connection, run a parameterized read, and always close it."""
    conn = None
    try:
        conn = get_connection()
        with conn.cursor() as cur:
            cur.execute(sql, params or ())
            columns = [description[0] for description in cur.description] if cur.description else []
            rows = cur.fetchall() if cur.description else []
        return columns, rows
    except Exception as exc:
        logger.warning("Database read failed (%s).", type(exc).__name__)
        raise DatabaseUnavailable("Analytics data is temporarily unavailable.") from exc
    finally:
        if conn is not None:
            conn.close()


def log_query(query, route, answer, sources, grounded, failure_reason,
              latency_ms, input_tokens, output_tokens, estimated_cost_usd):
    conn = None
    try:
        conn = get_connection()
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO query_logs
                (query, route, answer, sources, grounded, failure_reason,
                 latency_ms, input_tokens, output_tokens, estimated_cost_usd)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (query, route, answer, json.dumps(sources), grounded,
                 failure_reason, latency_ms, input_tokens, output_tokens,
                 estimated_cost_usd),
            )
        conn.commit()
    except Exception as exc:
        logger.warning("Failed to persist query analytics (%s).", type(exc).__name__)
        if conn is not None:
            conn.rollback()
    finally:
        if conn is not None:
            conn.close()


def get_analytics_summary():
    """Single-query aggregate summary over query_logs."""
    columns, rows = _run_query(
        """
        SELECT
            COUNT(*) AS total_queries,
            COALESCE(
                ROUND(
                    100.0 * COUNT(*) FILTER (WHERE grounded = TRUE)
                    / NULLIF(COUNT(*), 0),
                    2
                ),
                0
            ) AS grounding_success_rate_pct,
            COALESCE(AVG(latency_ms), 0) AS avg_latency_ms,
            COALESCE(AVG(estimated_cost_usd), 0) AS avg_estimated_cost_usd,
            COALESCE(SUM(estimated_cost_usd), 0) AS total_estimated_cost_usd,
            COUNT(*) FILTER (WHERE route = 'rag') AS rag_count,
            COUNT(*) FILTER (WHERE route = 'web_search') AS web_search_count
        FROM query_logs
        """
    )
    row = rows[0] if rows else (0, 0, 0, 0, 0, 0, 0)
    total, grounding_rate, latency, average_cost, total_cost, rag, web = row
    return {
        "total_queries": int(total),
        "grounding_success_rate_pct": float(grounding_rate),
        "avg_latency_ms": float(latency),
        "avg_estimated_cost_usd": float(average_cost),
        "total_estimated_cost_usd": float(total_cost),
        "route_counts": {"rag": int(rag), "web_search": int(web)},
    }


def get_recent_queries(limit: int = 20):
    """Most recent N queries, newest first, for the history panel."""
    columns, rows = _run_query(
        """
        SELECT query, route, grounded, failure_reason,
               latency_ms, estimated_cost_usd, created_at
        FROM query_logs
        ORDER BY created_at DESC, id DESC
        LIMIT %s
        """,
        (max(1, min(int(limit), 100)),),
    )
    result = []
    for row in rows:
        item = dict(zip(columns, row))
        if item.get("estimated_cost_usd") is not None:
            item["estimated_cost_usd"] = float(item["estimated_cost_usd"])
        result.append(item)
    return result


def get_cost_and_grounding_trend(limit: int = 30):
    """Last N queries (chronological) with estimated cost and verdict."""
    columns, rows = _run_query(
        """
        SELECT created_at, estimated_cost_usd, grounded
        FROM (
            SELECT id, created_at, estimated_cost_usd, grounded
            FROM query_logs
            ORDER BY created_at DESC, id DESC
            LIMIT %s
        ) recent
        ORDER BY created_at ASC, id ASC
        """,
        (max(1, min(int(limit), 100)),),
    )
    result = []
    for row in rows:
        item = dict(zip(columns, row))
        item["estimated_cost_usd"] = float(item["estimated_cost_usd"] or 0)
        item["grounded"] = bool(item["grounded"])
        result.append(item)
    return result


def get_recent_logs(limit: int = 20):
    """Fetch recent records for internal maintenance and diagnostics."""
    columns, rows = _run_query(
        """
        SELECT id, created_at, query, route, grounded, failure_reason,
               latency_ms, input_tokens, output_tokens, estimated_cost_usd,
               answer, sources
        FROM query_logs
        ORDER BY created_at DESC, id DESC
        LIMIT %s
        """,
        (max(1, min(int(limit), 100)),),
    )
    return [dict(zip(columns, row)) for row in rows]


def get_grounding_trend(limit: int = 30):
    """Return the last N rows as (created_at, grounded) for internal charts."""
    _, rows = _run_query(
        """
        SELECT created_at, grounded
        FROM (
            SELECT id, created_at, grounded
            FROM query_logs
            ORDER BY created_at DESC, id DESC
            LIMIT %s
        ) recent
        ORDER BY created_at ASC, id ASC
        """,
        (max(1, min(int(limit), 100)),),
    )
    return rows


def get_cost_per_verified_answer():
    """Average estimated token cost among grounded answers."""
    _, rows = _run_query(
        """
        SELECT COALESCE(
            SUM(estimated_cost_usd) FILTER (WHERE grounded = TRUE)
            / NULLIF(COUNT(*) FILTER (WHERE grounded = TRUE), 0),
            0
        ) AS cost_per_verified
        FROM query_logs
        """
    )
    return float(rows[0][0]) if rows else 0.0
