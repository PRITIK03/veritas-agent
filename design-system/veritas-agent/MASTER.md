# Veritas Evidence Orbit Design System

**Product:** Evidence-first knowledge workspace

**Direction:** A living observatory for questions, sources, and verification. The 3D evidence field gives the product a distinct visual signature; the rest of the interface stays crisp, legible, and dependable.

## Visual language

Use a deep ink canvas with restrained nebula light, precise mono labels, luminous mint for supported evidence, violet for the model's route, and warm amber for review states. Surfaces should feel layered and atmospheric without hiding controls or content. The light theme keeps the same color meaning on cool, pale surfaces.

| Purpose | Dark | Light | Token |
|---|---|---|---|
| Page | `#080B14` | `#EEF3F8` | `--bg` |
| Surface | `#101522` | `#F8FAFD` | `--surface` |
| Raised surface | `#151D2C` | `#E9EFF7` | `--surface-2` |
| Primary text | `#F1F5FF` | `#111A2C` | `--text` |
| Secondary text | `#BAC5DA` | `#33435D` | `--text-secondary` |
| Muted text | `#91A0BA` | `#536681` | `--text-muted` |
| Grounded evidence | `#72F2D2` | `#087F70` | `--accent`, `--ok` |
| Needs review | `#FFC477` | `#9B5A05` | `--brass`, `--warn` |
| Web route | `#83CFFF` | `#176EAA` | `--river` |
| Error | `#FF859A` | `#B83052` | `--bad` |

Keep meaning stable between themes. Verdicts always include a text label and shape, not color alone. Body text and actions must remain readable over gradients and translucent surfaces.

## Typography and shape

- Interface and display: Space Grotesk with system sans-serif fallbacks.
- Measurements, routes, and small labels: DM Mono with system monospace fallbacks.
- Use sentence case for content and compact uppercase only for short trace labels.
- Use `--radius-sm`, `--radius`, and `--radius-lg` consistently for controls, cards, and larger stages.
- Preserve breathing room around the hero, then keep the question composer and evidence details compact and focused.

## Product structure

The Ask view introduces the evidence path and its live 3D orbit. The composer stays immediately below it. A run shows route, execution trace, verdict, answer, sources, and clearly labeled estimates. History and analytics remain available as keyboard-operable workspace tabs.

The orbit reflects the real run state, route, and source count. The WebGL scene is decorative and interactive; every useful state is also expressed in text. If WebGL is unavailable, the surrounding stage and its readout still communicate status. A static preview must remain visibly synthetic, avoid private data, and never claim that a real model, index, search, or verifier ran.

Never invent live document counts or activity. Read workspace status from the service. Only an explicit `GROUNDED` verifier verdict may appear grounded. Missing evidence, malformed verification, failures, and simulated responses stay clearly unverified. Token counts and cost are estimates unless provider usage metadata is available.

## Components

- **Primary action:** a clear verb, high contrast, visible keyboard focus, and restrained hover response.
- **Question input:** readable multi-line field; Enter submits and Shift+Enter inserts a line break.
- **Source row:** render untrusted source titles as text. Validate URL schemes and open external links with `noopener noreferrer`.
- **Execution trace:** router → retrieval → verifier → answer. Show retries explicitly and preserve failed states.
- **Verdict:** grounded and needs-review states have distinct labels, colors, and shapes. Errors must never resemble success.
- **History:** rows expand by click, Enter, or Space and expose state through `aria-expanded`.
- **Analytics:** show summary values, verification rate, route split, and one responsive trend chart. State when costs are estimates.
- **Authentication:** exchange the workspace key for a short-lived `HttpOnly`, `SameSite=Strict` session. Never place server keys in browser code or persistent page storage.

## Motion, 3D, and accessibility

The orbit may rotate slowly and respond gently to pointer movement. Keep animation lightweight, pause work when the page is hidden, and do not make motion carry information that the text readout omits. Honor `prefers-reduced-motion` by disabling scene motion and shortening transitions. Controls remain stable and usable without a pointer.

Provide correct tab and panel relationships, visible focus, accessible names, and keyboard operation. Keep the full layout useful at 320px and prevent horizontal overflow. Ensure the sticky header never covers focused controls. Check contrast against the actual rendered surfaces, including translucent and gradient backgrounds.

## Security and content

- Treat questions, retrieved passages, search results, and saved history as untrusted data.
- Use DOM text APIs for dynamic content. Do not insert untrusted content as HTML.
- Keep keys, private documents, and database records out of frontend assets and public previews.
- State near the composer that questions and answers are saved to workspace history.
- Return useful, generic errors without exposing stack traces, provider responses, or credentials.
