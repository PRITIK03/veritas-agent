# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Existing product: Python 3.11, FastAPI, plain HTML/CSS/JavaScript, LangGraph, FAISS and PostgreSQL. The app is also packaged for local Docker use. The static preview is a separate, synthetic, browser-only mode; it does not contain provider or database credentials.

## Users

The repository documents a private knowledge workspace for people asking questions across a team's indexed documents and the live web. Specific user roles are not established in the repository and remain open.

## Product Purpose

Veritas routes a question to an internal knowledge index or live web search, drafts an answer from retrieved passages, and asks a verifier to check the draft against those passages. Success means the answer is useful, its supporting sources are visible, and unsupported answers remain clearly unverified.

## Positioning

The application only reports a grounded answer when the verifier returns an explicit `GROUNDED` verdict. It exposes the route, verification result, source list, latency and estimated cost for each run.

## Operating Context

The real workspace runs as a same-origin web application backed by FastAPI. It uses a configured local document index, optional live web search, a shared workspace access key exchanged for a short-lived session, and PostgreSQL for query history and analytics. Local configuration and credentials are held in `.env` and are never part of the static preview.

## Capabilities and Constraints

- Ask questions across the indexed documents and live web; Auto selects the source, and the user can choose Documents or Web explicitly.
- Retry retrieval once after a failed verification; missing sources and malformed or failed verifier output remain unverified.
- View sources, execution route, verdict, failure reason, estimated cost, latency and token estimates; inspect saved history and aggregate analytics.
- Production use requires provider credentials, a PostgreSQL service, HTTPS, and `VERITAS_API_KEY`; these are not available to a static preview.
- The public preview uses synthetic, visibly labeled interaction and analytics data. It must never claim that a real model, document index, web search, or verifier was used.
- Query text, answers and source details are saved to the configured workspace database. Users should not submit passwords or access tokens.

## Brand Commitments

The product name is Veritas. Its language should be direct and evidence-first. The user requested an abstract, animated 3D presentation for this redesign; that is a direction for this pass, not a claim about backend capability.

## Evidence on Hand

- Product behavior and local setup: `README.md`.
- API, session and security behavior: `app/main.py` and `app/config.py`.
- Indexed source materials: `data/docs/`.
- There are no user-supplied public customer claims, testimonials or performance benchmarks to reproduce.

## Product Principles

1. Show where an answer came from.
2. Never present a failed or missing verification as grounded.
3. Keep user questions and credentials out of public preview content.
4. Label estimates and synthetic examples honestly.

## Accessibility & Inclusion

Keep the existing keyboard interaction model, visible focus, responsive layouts and `prefers-reduced-motion` support. Motion must not carry information that is unavailable in text.
