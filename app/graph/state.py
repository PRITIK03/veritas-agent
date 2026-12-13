from typing import List, Dict, Optional
from typing_extensions import NotRequired, TypedDict

class GraphState(TypedDict):
    query: str
    scope: NotRequired[str]
    route: str
    context: List[str]
    sources: List[Dict]
    answer: str
    grounded: bool
    failure_reason: Optional[str]
    input_tokens: int
    output_tokens: int
    retry_count: int
