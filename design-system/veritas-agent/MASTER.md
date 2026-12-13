# Veritas design system

Veritas puts the question, source selection and index status together. On wide screens, the interactive sculpture fills the right side. On phones, it moves above the composer. Use Instrument Serif for the page title and DM Sans for other interface text. Keep measurements in a system monospace face.

## Color

| Purpose | Dark | Light |
|---|---|---|
| Page | `#100f11` | `#f8f5ee` |
| Surface | `#1a191c` | `#fffefa` |
| Text | `#faf6f0` | `#201c1b` |
| Primary action | `#ff8867` | `#ba3b19` |
| Warning | `#ffcb7a` | `#804000` |
| Grounded | `#89dfbc` | `#156443` |

Use warning text on a solid surface and offer Retry when the index is unavailable. Keep the text readable when the status wraps. The warning hue can also mark a border or icon. A grounded verdict requires an explicit verifier result. The preview labels sample responses and keeps questions in memory.

## Source choice

Auto chooses a source. Documents and Web tell the backend to retrieve only from the selected source. The model still drafts and verifies the answer. Example questions fill the composer and wait for submission.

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

The WebGL sculpture responds to source selection and search activity. Support drag, pause, manual shape changes, reduced motion, and a 2D canvas fallback. Keep the evidence readable independently of the animation.

Provide correct tab and panel relationships, visible focus, accessible names, and keyboard operation. Keep the full layout useful at 320px and prevent horizontal overflow. Ensure the header never covers focused controls. Check contrast against the actual rendered surfaces, including translucent and gradient backgrounds.

## Security and content

- Treat questions, retrieved passages, search results, and saved history as untrusted data.
- Use DOM text APIs for dynamic content. Do not insert untrusted content as HTML.
- Keep keys, private documents, and database records out of frontend assets and public previews.
- State near the composer that questions and answers are saved to workspace history.
- Return useful, generic errors without exposing stack traces, provider responses, or credentials.
