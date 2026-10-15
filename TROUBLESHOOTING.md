# Troubleshooting

If the service refuses to start, compare local settings with `.env.example`. Production mode requires a workspace key, a model key, a PostgreSQL password, and required TLS settings.

If document search reports an unavailable knowledge base, add plain-text files under `data/docs/`, run `python -m scripts.build_index`, and restart the service.

If query history fails, run `python -m scripts.test_db` against the configured database. Apply `sql/schema.sql` if the query history table or indexes are missing.

If workspace unlock fails, check the configured `VERITAS_API_KEY` and retry with that key. Local development can leave it blank, while production requires a long key.

If Analytics has no live results, run a query in the authenticated workspace first. History and analytics are populated from stored query logs.

If Web retrieval fails, confirm `TAVILY_API_KEY` is configured. Web questions still use the model to draft and verify their answers.

## Quick checks

- **Page appears unstyled.** Check that `/static/style.css` loads with a CSS content type, then reload the page.
- **A style change is missing after deployment.** Check the CSS version in `static/index.html`, then refresh the page to fetch the updated asset.
- **Service seems offline.** Open `/health` and confirm it returns `{"status":"ok"}`.
- **Document answers are unavailable.** Open `/api/status` to inspect `index_ready`, `document_count`, and `chunk_count`.
- **Preview answers look generic.** `?preview=1` uses sample interactions. Remove that parameter to use the configured workspace.
- **The API explorer is missing.** `/docs` is available in development and disabled in production.
- **A question uses the wrong source.** Select Documents or Web explicitly to keep retrieval on that source.
- **Costs differ from a provider invoice.** Token counts and cost values are estimates; check the configured per-million-token rates.
- **A separate frontend is blocked by the browser.** Set `CORS_ORIGINS` to its exact trusted origin; the same-origin UI needs no CORS entry.
- **A production browser session does not persist.** Serve the app over HTTPS so the `Secure` session cookie can be sent.
