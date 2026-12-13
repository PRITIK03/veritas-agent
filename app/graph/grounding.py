from app.graph.state import GraphState
from app.utils.cache import cached_llm_invoke
from app.utils.cost import count_tokens

GROUNDING_PROMPT = """You are a strict fact-checker. Given the CONTEXT and the ANSWER,
determine if the ANSWER is fully supported by the CONTEXT.

Respond in exactly this format:
VERDICT: <GROUNDED or NOT_GROUNDED>
REASON: <one short sentence>

Context:
{context}

Answer:
{answer}
"""

def grounding_node(state: GraphState) -> GraphState:
    if not state.get("context"):
        # A truthful no-answer is still not a verified answer. Keep the verdict
        # fail-closed so the UI and grounding-rate metric do not call it verified.
        print("⚠️ grounding node: empty context — leaving the answer unverified.")
        state["grounded"] = False
        state["failure_reason"] = state.get("failure_reason") or "No sources were available for verification."
        return state

    context_text = "\n\n".join(state.get("context", []))
    prompt = GROUNDING_PROMPT.format(context=context_text, answer=state["answer"])
    try:
        result = cached_llm_invoke(prompt)
    except TimeoutError:
        print("⏱️ Grounding LLM call timed out — marking as not grounded.")
        state["grounded"] = False
        state["failure_reason"] = "Verification timed out"
        state["input_tokens"] = state.get("input_tokens", 0) + count_tokens(prompt)
        return state

    verdicts = []
    reason = ""
    for line in result.splitlines():
        normalized = line.strip()
        if normalized.upper().startswith("VERDICT:"):
            value = normalized.split(":", 1)[-1].strip().upper()
            if value in {"GROUNDED", "NOT_GROUNDED"}:
                verdicts.append(value)
        elif normalized.upper().startswith("REASON:"):
            reason = normalized.split(":", 1)[-1].strip()[:500]

    verdict = verdicts[0] if len(verdicts) == 1 else None
    grounded = verdict == "GROUNDED"
    if verdict is None:
        reason = "The verifier returned an invalid response; this answer was not verified."
    state["grounded"] = grounded
    state["failure_reason"] = None if grounded else reason or "The answer was not supported by the retrieved sources."
    state["input_tokens"] = state.get("input_tokens", 0) + count_tokens(prompt)
    state["output_tokens"] = state.get("output_tokens", 0) + count_tokens(result)
    return state
