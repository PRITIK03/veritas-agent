# Veritas Agent

Veritas is an evidence-first question workspace. It routes each question to a local knowledge base or live web search, drafts an answer from the retrieved passages, then asks a verifier to check that answer against those sources. It is built with FastAPI, LangGraph, Gemini, FAISS and PostgreSQL.

## How a query works

```text
Question → Router → [Knowledge base | Web search] → Verifier → Answer
```

The graph retries retrieval once after a failed verification. The API reports an answer as grounded only when the verifier returns an explicit `VERDICT: GROUNDED`. Empty sources, timeouts and malformed verifier output remain unverified.

Queries, answers, source metadata, verdicts, latency and estimated token costs are saved to PostgreSQL for history and analytics. Do not submit passwords, access tokens or other secrets.

## Project structure

```text
app/                FastAPI service, graph, retrieval, database and provider clients
data/docs/          Plain-text files used to build the local knowledge base
scripts/build_index.py
                    Builds normalized FAISS vectors and JSON metadata
sql/schema.sql      Query history table and analytics indexes
static/             Single-page Veritas workspace
design-system/      Current product and interface rules
Dockerfile          Production image; builds the index and runs as non-root
docker-compose.yml  Local app and PostgreSQL development stack
```

## Local setup

1. Create an environment and install the pinned dependencies:

   ```powershell
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```

2. Copy `.env.example` to `.env`. Add `GEMINI_API_KEY`, `TAVILY_API_KEY`, and local PostgreSQL credentials. Leave `VERITAS_API_KEY` blank for local development. `.env` is gitignored.

3. Create the database and table:

   ```powershell
   createdb veritas_agent
   psql -U postgres -d veritas_agent -f sql/schema.sql
   ```

   Re-run the schema command after updates; table and index creation is idempotent.

4. Add `.txt` files to `data/docs/` and build the index:

   ```powershell
   python -m scripts.build_index
   ```

   The index and its JSON metadata are written to `data/faiss_index/`, which is gitignored. If upgrading from an older checkout that has `meta.pkl`, rebuild the index; pickle metadata is no longer loaded.

5. Start the service and open `http://localhost:8000`:

   ```powershell
   uvicorn app.main:app --reload --port 8000
   ```

The local `/docs` API explorer is available in development. It is disabled when `APP_ENV=production`.

For a UI-only walkthrough with sample interactions and analytics, open `http://localhost:8000/?preview=1`. The preview is visibly marked synthetic and does not call the model, web search, document index, or history endpoints. Remove `?preview=1` to use the configured local workspace.

## Local Docker development

Copy `.env.example` to `.env`, set the provider keys and a PostgreSQL password, then run:

```powershell
docker compose up --build
```

The UI is exposed at `127.0.0.1:8000`; the container listens on 8080. The compose app explicitly runs in development mode and is bound to loopback.

## Production configuration

Set `APP_ENV=production` and configure secrets through the hosting platform, not a committed file. Production startup fails if the shared workspace key is missing or shorter than 32 characters, the Gemini key or PostgreSQL password is missing, disk response caching is enabled, or PostgreSQL TLS is not required.

```text
VERITAS_API_KEY=<at least 32 random characters>
GEMINI_API_KEY=<provider key>
TAVILY_API_KEY=<provider key>
POSTGRES_HOST=<database host>
POSTGRES_PASSWORD=<database password>
POSTGRES_SSLMODE=require
LLM_CACHE_ENABLED=false
```

Generate an access key with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

The browser exchanges the key for a short lived, `HttpOnly`, `SameSite=Strict` session cookie. The raw key is not stored in JavaScript or browser storage. Production cookies are marked `Secure`; serve the app behind HTTPS. External API clients may use `X-API-Key`. Same-origin UI deployments do not need CORS; configure `CORS_ORIGINS` only for a separate trusted frontend.

Production probes the configured model at startup by default. Local development skips this extra provider request; set `VERIFY_MODEL_ON_STARTUP=true` if you want to opt in.

The service caps concurrent model work, bounds provider network calls, uses a non-root container user and returns generic server errors. Configure platform-level request limits and monitoring as well for multi-instance deployments.

## API

| Endpoint | Method | Description | Access |
|---|---|---|---|
| `/api/config` | GET | Public UI configuration; no secrets | Public |
| `/api/session` | POST | Exchange workspace key for a browser session | Public |
| `/api/session` | GET | Check current browser session | Protected |
| `/api/session` | DELETE | Clear the browser session cookie | Public |
| `/query` | POST | Run the query graph | Protected |
| `/health` | GET | Liveness check | Public |
| `/api/status` | GET | Service and knowledge-base readiness counts | Public |
| `/analytics` | GET | Aggregate query and verification metrics | Protected |
| `/analytics/recent` | GET | Recent query history | Protected |
| `/analytics/trend` | GET | Chronological estimated cost and verification trend | Protected |
| `/docs` | GET | Interactive API docs in development only | Development |

Example request:

```json
{ "query": "What are the storage limits on the paid pricing tiers?", "scope": "rag" }
```

The optional `scope` defaults to `auto`. Choose `rag` to retrieve from documents or `web_search` to send the question to the search provider. Both choices skip automatic routing and keep retries on the selected source. Answer generation and verification still use the configured model provider.

`POST /query` returns the answer, route, verification verdict and reason, sources, latency, approximate token counts, estimated cost and retry count. Retrieved passages are passed to the model and omitted from the API response.

## Cost and cache notes

Token counts use `tiktoken` as an approximation of Gemini usage. The cost estimate uses configurable per-million-token rates and does not represent a provider invoice or free-tier spend. Defaults match Gemini 3.6 Flash standard paid rates, including Google's scheduled January 1, 2027 rate change. Override `LLM_INPUT_COST_PER_M` and `LLM_OUTPUT_COST_PER_M` if the model, billing tier or rates change. See [Google's Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing).

The JSON response cache is disabled by default. It stores full prompts and answers, which can contain user questions and retrieved text. For local development only, set `LLM_CACHE_ENABLED=true`; clear `data/llm_cache.json` when finished. Production startup rejects an enabled cache.

## Maintenance and checks

For common setup and runtime issues, see [Troubleshooting](TROUBLESHOOTING.md).

- After changing `data/docs/`, run `python -m scripts.build_index` again.
- After changing `sql/schema.sql`, apply it to existing databases with the `psql` command above.
- `python -m scripts.test_db` checks a configured PostgreSQL connection.
- `python -m scripts.test_pipeline` is an integration smoke script that calls the configured model and database; it can use provider quota and incur charges.

The interface provides Ask, History and Analytics views, a persisted theme choice, keyboard-accessible tabs, an animated execution trace, source links, copy actions and theme-aware SVG trend charts. Reduced-motion preferences are respected. The preview includes sample History rows and an interactive cost trend; its sample questions reset when the page reloads.
