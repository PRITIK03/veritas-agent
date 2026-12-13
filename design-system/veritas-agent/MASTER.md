# Veritas Agent Design System

**Product:** Evidence-first knowledge workspace
**Direction:** Editorial instrument — archival paper, a notary's seal, and a clear audit trail.

## Visual language

Veritas should feel considered and trustworthy without looking like a generic admin dashboard. Use warm paper, dark ink, restrained verde, and antique brass. Let Fraunces give the product its editorial voice; use Instrument Sans for controls and IBM Plex Mono for trace details and measurements.

| Purpose | Light | Dark | Token |
|---|---|---|---|
| Page | `#F3F2EC` | `#12140F` | `--bg` |
| Surface | `#FBF9F4` | `#1A1D17` | `--surface` |
| Raised surface | `#ECEADF` | `#161912` | `--surface-2` |
| Primary text | `#23211A` | `#EDECE3` | `--text` |
| Secondary text | `#5B574A` | `#C3C4B7` | `--text-secondary` |
| Muted text | `#837E6E` | `#909383` | `--text-muted` |
| Verified | `#1F6B4A` | `#7FC09C` | `--accent`, `--ok` |
| Review / retry | `#8A5A1D` | `#D9B36B` | `--brass`, `--warn` |
| Web route | `#35607A` | `#8CB4CF` | `--river` |
| Error | `#9C3A2E` | `#E39186` | `--bad` |
| Borders | `#E3E0D4` | `#2B2F26` | `--border` |

The meaning of each color stays stable in both themes. Verdicts use text and shape as well as color. Keep contrast strong enough for body text and controls.

## Type and shape

- Display: Fraunces, with a system serif fallback.
- Interface: Instrument Sans, with a system sans-serif fallback.
- Trace, metadata and numeric details: IBM Plex Mono, with a system monospace fallback.
- Use `--radius-sm`, `--radius`, and `--radius-lg` for controls, cards and focused panels.
- Prefer hairline borders, warm diffuse shadows and flat surfaces over nested panels.

## Product structure

The first view is the question composer. Its promise is plain: answers show their evidence. Keep the live index status, example questions and storage notice close to the composer. After a request, show the route, verification trace, verdict, answer, sources and estimated cost. History and analytics are secondary tabs.

The Ask hero maps the evidence path from source pages through a verification seal to an answer page. Keep it diagrammatic and restrained, with one short line-draw and seal animation that resolves immediately for reduced-motion users. Example prompts fill the composer and wait for an explicit submission.

Do not invent activity counts or document status. Read index readiness from the running service. A verifier response must explicitly say `GROUNDED` before the interface uses the verified state. Missing sources, invalid verifier output and failed checks stay unverified. Cost and token counts are estimates unless provider usage metadata is available.

## Components

- **Primary action:** verde button, clear verb, visible keyboard focus, restrained lift on hover.
- **Question input:** broad, readable field with visible focus treatment and a keyboard hint; Enter submits, Shift+Enter adds a line.
- **Source row:** show a human title or file name. External links open with `noopener noreferrer`; render titles as text.
- **Execution trace:** router → RAG or web search → verifier → answer. Retry is an explicit branch. Use active, complete and failed states.
- **Verdict:** verified uses verde; needs review uses brass. Never make an error look like a grounded answer.
- **History:** rows expand by click, Enter or Space and expose their state through `aria-expanded`.
- **Analytics:** use a flat summary strip, a prominent verification rate, a route bar and one responsive trend chart. Distinguish verdicts by shape and hue, and state that costs are estimates. Avoid redundant sparklines and progress rings.
- **Authentication:** production workspace key exchange produces a short lived HTTP-only session. Never place a server key in browser JavaScript or persistent browser storage.

## Motion and accessibility

Use short ease-out transitions for tab changes, answer entry, focus and small hover feedback. The execution trace may pulse while work is active; completed states remain static. Respect `prefers-reduced-motion` and render the final state immediately. Do not add parallax, auto-advancing content or motion that obscures a verdict.

Every control must work by keyboard and show focus. Give tab controls and panels correct relationships. Keep the layout useful from 320px through desktop widths, prevent horizontal overflow, and ensure sticky navigation never covers focused content.

## Security and content

- Treat user questions, retrieved passages, search results and stored history as untrusted content.
- Insert dynamic text with DOM text APIs; do not trust external source titles as HTML.
- Never put API keys in frontend assets.
- The app stores queries, answers and source metadata for history and analytics; make that visible near the composer.
- Keep error messages useful without exposing stack traces, provider responses or secrets.
