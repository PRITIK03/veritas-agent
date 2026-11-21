# Troubleshooting

If the service refuses to start, compare local settings with `.env.example`. Production mode requires a workspace key, a model key, a PostgreSQL password, and required TLS settings.

If document search reports an unavailable knowledge base, add plain-text files under `data/docs/`, run `python -m scripts.build_index`, and restart the service.
