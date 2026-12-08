from __future__ import annotations

import re
from typing import Any, Literal, Protocol

from pydantic import BaseModel, Field
from agent.contracts.books import BookEvidenceAnchor, BookClaim


def user_query_text(message: str) -> str:
    """Read user intent without UI annotations being treated as user requests."""
    text = re.sub(r"^\[Vellum UI context:[^\n]*\]\s*", "", str(message or ""))
    return re.split(r"\n\n\[(?:Conversation source context|Attachment context|Conversation follow-up context|Current conversation follow-up)\]|\n\n\[Vellum note, not written by the user", text, maxsplit=1)[0].strip()

SpecialistStatus = Literal["answered", "needs_fetch", "stale", "blocked", "error"]
SourceKind = Literal["vault", "web", "api", "memory", "book"]
Freshness = Literal["live", "recent", "stale", "historical"]
MemoryScope = Literal["sports", "x", "youtube", "discord", "calendar", "memory", "mcp", "shared"]


class SpecialistSource(BaseModel):
    kind: SourceKind
    title: str
    path_or_url: str
    snippet: str = ""
    captured_at: str = ""
    freshness: Freshness = "historical"
    id: str = ""
    evidence: BookEvidenceAnchor | None = None
    claims: list[BookClaim] = Field(default_factory=list)


class MemoryProposal(BaseModel):
    scope: MemoryScope
    claim: str
    evidence: str
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)


class SpecialistResponse(BaseModel):
    agent: str
    status: SpecialistStatus
    summary: str
    analysis: str = ""
    sources: list[SpecialistSource] = Field(default_factory=list)
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    memory_proposals: list[MemoryProposal] = Field(default_factory=list)
    action_request: dict = Field(default_factory=dict)
    activity_events: list[dict] = Field(default_factory=list)
    structured_payload: dict[str, Any] = Field(default_factory=dict)


class SpecialistAgent(Protocol):
    name: str

    def can_handle(self, query: str) -> bool:
        ...

    def answer(self, query: str) -> SpecialistResponse:
        ...
