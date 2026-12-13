import tiktoken
from app.config import settings

# Approximate — Gemini doesn't use tiktoken's exact tokenizer,
# this is a close-enough estimate for demo/logging purposes.
_encoder = tiktoken.get_encoding("cl100k_base")

# Standard Gemini 3.6 Flash rates through 2026-12-31, in USD per million
# tokens. Deployments can override these through environment variables. Counts
# are tokenizer estimates, not the provider's final billing records.
INPUT_COST_PER_M = settings.LLM_INPUT_COST_PER_M
OUTPUT_COST_PER_M = settings.LLM_OUTPUT_COST_PER_M

def count_tokens(text: str) -> int:
    return len(_encoder.encode(text or ""))

def estimate_cost(input_tokens: int, output_tokens: int) -> float:
    cost = (input_tokens / 1_000_000) * INPUT_COST_PER_M
    cost += (output_tokens / 1_000_000) * OUTPUT_COST_PER_M
    return round(cost, 6)
