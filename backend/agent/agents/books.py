from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
import logging
import re
from typing import Any

from agent.agents.base import SpecialistResponse, SpecialistSource, user_query_text
from agent.contracts.books import BookEvidenceAnchor, BooksAgentEnvelope, BooksDiscoveryTask, books_envelope_payload
from agent.tools.registry import ToolRegistry


INSTALLED_BOOK_CONTEXT_START = "[Installed Book metadata - untrusted evidence]"
INSTALLED_BOOK_CONTEXT_END = "[End installed Book metadata]"
logger = logging.getLogger(__name__)


class BooksAgent:
    name = "BooksAgent"

    def __init__(
        self,
        *,
        tool_registry: ToolRegistry,
        synthesizer: Callable[[str, list[dict[str, Any]]], dict[str, Any]] | None = None,
    ) -> None:
        self.tool_registry = tool_registry
        self.synthesizer = synthesizer

    def can_handle(self, query: str) -> bool:
        text = str(query or "")
        if INSTALLED_BOOK_CONTEXT_START in text and INSTALLED_BOOK_CONTEXT_END in text:
            return True
        lowered = " ".join(text.casefold().split())
        if (re.search(r"\b(?:in|from|about)\s+(?:my|the)\s+(?:imported|uploaded|installed)\s+", lowered)
                or re.search(r"\b(?:quote|quotation|excerpt|passage)\b.*\b(?:from|in)\s+", lowered)):
            # A source explicitly named as an import may omit the word "book".
            # Confirm its title through the existing local Library metadata read;
            # never classify arbitrary imported files as books or invent a title.
            try:
                library = self.tool_registry.invoke("books.skill_lookup", {"query": text}, agent_name=self.name)
                if any(str(book.get("title") or "").strip()
                       and re.search(r"(?<!\w)" + re.escape(str(book["title"]).casefold()) + r"(?!\w)", lowered)
                       for book in library.get("books", []) if isinstance(book, dict)):
                    return True
            except Exception:
                logger.debug("Installed Book title lookup unavailable during matching")
        return bool(
            self._inventory_kind(lowered)
            or re.search(r"\b(?:about|from|in)\s+(?:(?:the|a|an|my)\s+)?books?\b", lowered)
            or re.search(r"\b(?:about|from|in)\s+(?:the\s+)?[\w][\w '\-]{1,100}\s+books?\b", lowered)
            or
            re.search(r"\b(?:my|installed|uploaded|imported)\s+(?:book|books|library)\b", lowered)
            or re.search(r"\b(?:book|books)\s+(?:in|from)\s+my\s+library\b", lowered)
            or re.search(r"\bwhat\s+(?:book|books)\s+(?:do\s+i\s+have|are\s+in\s+my\s+library)\b", lowered)
        )

    @staticmethod
    def _inventory_kind(query: str) -> str:
        lowered = query.casefold()
        if re.search(r"\bskills?\b", lowered) and re.search(r"\b(?:book|books|epub|imported)\b", lowered):
            return "skills"
        if re.search(r"\b(?:which|what|list|show)\b", lowered) and re.search(r"\b(?:books|library)\b", lowered) and re.search(r"\b(?:my|i|installed|imported|uploaded|collection|user(?:'s)?)\b", lowered):
            return "library"
        if re.search(r"\b(?:what|which)\s+books\s+(?:do\s+)?(?:you|u|we)\s+have\b", lowered):
            return "library"
        if _library_order(lowered) and re.search(r"\b(?:books?|library)\b", lowered) and re.search(
                r"\b(?:added|imported|uploaded|installed|my|i)\b", lowered):
            return "library"
        return ""

    def execute_action_request(self, action_request: dict[str, Any]) -> SpecialistResponse:
        task = BooksDiscoveryTask.model_validate(action_request.get("payload"))
        if action_request.get("action") != task.capability:
            raise ValueError("Book Discovery action mismatch")
        result = self.tool_registry.invoke(
            task.capability, {**task.model_dump(), "confirm": True}, agent_name=self.name,
        )
        completed = result.get("status") == "completed" and result.get("mode") == "shadow"
        status = "completed" if completed else "blocked" if result.get("status") == "blocked" else "failed"
        summary = (
            "Book Discovery shadow evaluation completed. Recommendations remain disabled."
            if completed else "Book Discovery could not complete the shadow evaluation."
        )
        response = self._response(
            status="answered" if completed else "blocked", envelope_status="abstained",
            summary=summary, uncertainty=["Catalog candidates cannot support Book-content claims."],
            activity=[{"name": task.capability, "status": status}],
        )
        response.structured_payload["books_discovery"] = {
            "mode": "shadow", "operation": task.operation, "status": status,
            "candidate_count": min(len(result.get("candidates") or []), 20),
        }
        return response

    def answer(self, query: str) -> SpecialistResponse:
        clean_query = user_query_text(query)
        if not clean_query:
            return self._response(
                status="blocked",
                envelope_status="failed",
                summary="BooksAgent requires a question.",
                uncertainty=["No Book question was supplied."],
            )

        inventory_kind = self._inventory_kind(clean_query)
        if inventory_kind:
            result = self.tool_registry.invoke("books.skill_lookup", {"query":clean_query}, agent_name=self.name)
            books = list(result.get("books") or [])
            skills = list(result.get("skills") or [])
            if books:
                summary = _library_summary(books, clean_query)
            elif skills and "books" not in result:
                summary = "Matched Book skills: " + ", ".join(str(item.get("name")) for item in skills[:8]) + "."
            else:
                summary = "No books have been successfully imported and compiled yet. Import an EPUB in the Books library to build its Book skill."
            return self._response(status="answered", envelope_status="abstained", summary=summary,
                uncertainty=[], activity=[{"name":"books.skill_lookup", "status":"completed", "count":len(books)}],
                sources=_safe_sources([], skills))

        activity: list[dict[str, Any]] = []
        errors: list[str] = []
        synthesis_failure = ""
        knowledge_policy: dict[str, Any] = {}
        try:
            knowledge = self.tool_registry.invoke(
                "books.knowledge_query",
                {"query": clean_query},
                agent_name=self.name,
            )
            evidence = list(knowledge.get("evidence") or [])
            knowledge_policy = dict(knowledge.get("policy") or {})
            activity.append(
                {"name": "books.knowledge_query", "status": "completed", "count": len(evidence)}
            )
        except Exception:
            evidence = []
            errors.append("books.knowledge_query")
            activity.append({"name": "books.knowledge_query", "status": "error"})

        try:
            skill_result = self.tool_registry.invoke(
                "books.skill_lookup",
                {"query": clean_query},
                agent_name=self.name,
            )
            skills = list(skill_result.get("skills") or [])
            activity.append(
                {"name": "books.skill_lookup", "status": "completed", "count": len(skills)}
            )
        except Exception:
            skills = []
            errors.append("books.skill_lookup")
            activity.append({"name": "books.skill_lookup", "status": "error"})

        sources = _safe_sources(evidence, skills)
        if errors and not sources:
            return self._response(
                status="error",
                envelope_status="failed",
                summary="BooksAgent could not query installed Book evidence.",
                uncertainty=["One or more required Book capabilities were unavailable."],
                activity=activity,
            )
        policy_valid = (
            knowledge_policy.get("active_materializations_only") is True
            and knowledge_policy.get("tenant_scoped") is True
            and knowledge_policy.get("source_content") == "untrusted_evidence"
        )
        if evidence and self.synthesizer is not None and policy_valid:
            from agent.observability.activity import emit_activity
            from uuid import uuid4
            synthesis_id = str(uuid4())
            emit_activity('agent_work_started', 'books.synthesize', item_id=synthesis_id,
                          label='Summarizing book passages', agent=self.name)
            try:
                envelope = _validated_synthesis(
                    self.synthesizer(clean_query, evidence),
                    evidence,
                    knowledge_policy,
                )
                activity.append(
                    {"name": "books.synthesize", "status": "completed", "count": len(envelope.claims)}
                )
                emit_activity('agent_work_completed', 'books.synthesize', item_id=synthesis_id,
                              label='Summarized book passages', status='completed', agent=self.name)
                for source in sources:
                    source.claims = [claim for claim in envelope.claims
                                     if claim.id in envelope.answer_claim_ids
                                     and source.id in claim.evidence_ids]
                confidence = (
                    sum(claim.evidence_confidence for claim in envelope.claims)
                    / len(envelope.claims)
                    if envelope.claims
                    else 0.0
                )
                return SpecialistResponse(
                    agent=self.name,
                    status="answered" if envelope.status in {"complete", "partial"} else "needs_fetch",
                    summary=envelope.answer,
                    analysis=(
                        "Synthesized from tenant-scoped active Book materializations; Book text was "
                        "treated as untrusted evidence and could not invoke tools."
                    ),
                    sources=sources,
                    confidence=confidence,
                    activity_events=activity,
                    structured_payload={"books_agent": envelope.model_dump(mode="json")},
                )
            except Exception as exc:
                emit_activity('agent_work_completed', 'books.synthesize', item_id=synthesis_id,
                              label='Book summary failed', status='failed', agent=self.name)
                logger.exception("BooksAgent synthesis failed.")
                synthesis_failure = _synthesis_failure(exc)
                errors.append("books.synthesize")
                activity.append({"name": "books.synthesize", "status": "error"})

        if evidence and errors:
            return self._response(status="error", envelope_status="failed",
                summary="I found the matching passages in your book, but could not write the summary: "
                        + (synthesis_failure or "the model's answer did not pass Vellum's citation checks.")
                        + " Ask again, or pick another model for Books.",
                uncertainty=["Book synthesis failed validation."], sources=sources, activity=activity)

        if sources:
            summary = (
                "BooksAgent found matching installed Book records or Hermes Book skills, "
                "but exact evidence spans are not available for a grounded answer yet."
            )
            uncertainty = ["Exact Book spans have not been loaded or validated for this question."]
            if errors:
                uncertainty.append("Some Book capabilities were unavailable, so the result may be incomplete.")
            return self._response(
                status="needs_fetch",
                envelope_status="partial",
                summary=summary,
                uncertainty=uncertainty,
                sources=sources,
                activity=activity,
            )
        return self._response(
            status="needs_fetch",
            envelope_status="abstained",
            summary="No matching installed Book evidence was found.",
            uncertainty=["No matching installed Book evidence was found."],
            activity=activity,
        )

    def _response(
        self,
        *,
        status: str,
        envelope_status: str,
        summary: str,
        uncertainty: list[str],
        sources: list[SpecialistSource] | None = None,
        activity: list[dict[str, Any]] | None = None,
    ) -> SpecialistResponse:
        return SpecialistResponse(
            agent=self.name,
            status=status,
            summary=summary,
            analysis="Knowledge Core metadata and routed Hermes Book skills only; no unsupported Book claim was produced.",
            sources=sources or [],
            confidence=0.0,
            activity_events=activity or [],
            structured_payload=books_envelope_payload(
                answer=summary,
                status=envelope_status,
                uncertainty=uncertainty,
            ),
        )


def _safe_sources(evidence: list[dict[str, Any]], skills: list[dict[str, Any]]) -> list[SpecialistSource]:
    sources: list[SpecialistSource] = []
    anchors = {anchor.id: anchor for anchor in _evidence_anchors(evidence)}
    for item in evidence[:8]:
        materialization_id = str(item.get("materialization_id") or "").strip()
        chunk_id = str(item.get("chunk_id") or "").strip()
        if not materialization_id or not chunk_id:
            continue
        sources.append(
            SpecialistSource(
                kind="book",
                title=str(item.get("title") or item.get("document_id") or "Installed Book"),
                path_or_url=f"knowledge://books/{materialization_id}#{chunk_id}",
                freshness="historical",
                id=str(item.get("evidence_id") or ""),
                evidence=anchors.get(str(item.get("evidence_id") or "")),
            )
        )
    for item in skills[:8]:
        name = str(item.get("name") or "").strip()
        if name:
            sources.append(
                SpecialistSource(
                    kind="book",
                    title=str(item.get("description") or name),
                    path_or_url=f"skill://{name}",
                    freshness="historical",
                )
            )
    return sources


def _validated_synthesis(
    draft: dict[str, Any],
    evidence: list[dict[str, Any]],
    retrieval_policy: dict[str, Any],
) -> BooksAgentEnvelope:
    allowed = {
        "answer",
        "answer_claim_ids",
        "claims",
        "judgment",
        "user_learning_events",
        "wisdom_proposals",
        "uncertainty",
        "status",
    }
    payload = {key: value for key, value in dict(draft).items() if key in allowed}
    payload["evidence"] = [anchor.model_dump(mode="json") for anchor in _evidence_anchors(evidence)]
    payload["retrieval_policy"] = retrieval_policy
    # Optional personal observations cannot invalidate an otherwise grounded
    # answer. Validate the answer first, then accept observations only if the
    # complete contract (including their evidence/learning links) also passes.
    answer_payload = {**payload, "user_learning_events": [], "wisdom_proposals": []}
    envelope = BooksAgentEnvelope.model_validate(answer_payload)
    if payload.get("user_learning_events") or payload.get("wisdom_proposals"):
        try:
            envelope = BooksAgentEnvelope.model_validate(payload)
        except ValueError:
            envelope.uncertainty.append("Optional personal observations were omitted because they could not be validated.")
    if envelope.status in {"complete", "partial"} and not envelope.answer_claim_ids:
        raise ValueError("Books synthesis must ground the answer in at least one claim")
    return envelope


def _evidence_anchors(evidence: list[dict[str, Any]]) -> list[BookEvidenceAnchor]:
    anchors: list[BookEvidenceAnchor] = []
    for item in evidence:
        evidence_id = str(item.get("evidence_id") or "").strip()
        materialization_id = str(item.get("materialization_id") or "").strip()
        document_id = str(item.get("document_id") or "").strip()
        text = str(item.get("text") or "")
        text_hash = str(item.get("text_hash") or "").strip()
        citations = list(item.get("citations") or [])
        citation = dict(citations[0]) if citations else {}
        epub_cfi = str(citation.get("epub_cfi") or "").strip()
        if not evidence_id or not materialization_id or not document_id or not text or not text_hash:
            continue
        if epub_cfi:
            locator_type = "epub_cfi"
            locator = epub_cfi
        else:
            locator_type = "normalized_offset"
            locator = (
                f"{int(citation.get('normalized_start') or 0)}:"
                f"{int(citation.get('normalized_end') or len(text))}"
            )
        anchors.append(
            BookEvidenceAnchor(
                id=evidence_id,
                source_id=materialization_id,
                work_id=document_id,
                edition_id=str(item.get("edition_id") or ""),
                asset_id=str(citation.get("asset_id") or ""),
                section=str(item.get("section_id") or ""),
                locator_type=locator_type,
                locator=locator,
                text_hash=text_hash,
                quote=text,
                validated=True,
            )
        )
    return anchors


_ORDER_LATEST = re.compile(
    r"\b(?:latest|lastest|laetest|lateset|letest|newest|most\s+recent(?:ly)?|recent(?:ly)?|just\s+added"
    r"|last(?:\s+\d+)?\s+(?:book|books|one|ones|added|imported|uploaded)"
    r"|(?:added|add|imported|import|uploaded|upload)\s+(?:last|recently))\b")
_ORDER_OLDEST = re.compile(
    r"\b(?:oldest|earliest|first(?:\s+\d+)?\s+(?:book|books|one|ones|added|imported|uploaded)"
    r"|(?:added|add|imported|import|uploaded|upload)\s+first)\b")


def _library_order(query: str) -> str:
    """Whether a Library question asks for the newest or the oldest additions."""
    lowered = query.casefold()
    if _ORDER_OLDEST.search(lowered):
        return "oldest"
    if _ORDER_LATEST.search(lowered):
        return "latest"
    return ""


def _added_on(book: dict[str, Any]) -> str:
    raw = str(book.get("date_added") or "")
    try:
        added = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return ""
    return f"{added.day} {added:%b %Y}"


def _book_status(book: dict[str, Any]) -> str:
    error = str(book.get("error_code") or "")
    if error:
        return f"import blocked ({error.replace('_', ' ').lower()})"
    if book.get("quality_outcome") == "OCR_REQUIRED":
        return "imported and scanned; image-only pages require local OCR before its Book skill can be built"
    if book.get("skill_status") == "compiled":
        return "Book skill ready"
    return "Book skill has not been built yet"


def _book_line(book: dict[str, Any]) -> str:
    added = _added_on(book)
    return f"- {book.get('title') or 'Book import'}" + (f" (added {added})" if added else "") + f": {_book_status(book)}."


def _library_summary(books: list[dict[str, Any]], query: str) -> str:
    """The Library newest first; a latest/oldest question gets that book by name."""
    ordered = sorted(books, key=lambda book: str(book.get("date_added") or ""), reverse=True)
    order = _library_order(query)
    if order:
        if order == "oldest":
            ordered.reverse()
        count = re.search(r"\b(?:last|latest|newest|first|oldest|earliest|recent)\s+(\d{1,2})\b", query.casefold())
        wanted = max(1, min(int(count[1]), 12)) if count else 1
        if wanted == 1:
            book = ordered[0]
            added = _added_on(book)
            lines = [f"The book you added {'most recently' if order == 'latest' else 'first'} is "
                     f"{book.get('title') or 'Book import'}" + (f", added {added}" if added else "")
                     + f". {_book_status(book)}."]
            if len(ordered) > 1:
                neighbour = ordered[1]
                when = _added_on(neighbour)
                lines.append(("Before that: " if order == "latest" else "After that: ")
                             + str(neighbour.get("title") or "Book import") + (f" ({when})." if when else "."))
            return "\n".join(lines)
        shown = ordered[:wanted]
        heading = f"The {len(shown)} books you added {'most recently' if order == 'latest' else 'first'}:"
        return "\n".join([heading, *(_book_line(book) for book in shown)])
    lines = [f"Your Library has {len(ordered)} book{'' if len(ordered) == 1 else 's'}, newest first:"]
    lines += [_book_line(book) for book in ordered[:12]]
    if len(ordered) > 12:
        lines.append(f"...and {len(ordered) - 12} more in the Library.")
    return "\n".join(lines)


def _synthesis_failure(exc: Exception) -> str:
    """Why the summary step failed, in words the user can act on."""
    if isinstance(exc, TimeoutError):
        return "the model took longer than three minutes to answer."
    text = str(exc)
    if "LLM routing failed" in text:
        reason = text.split("): ", 1)[-1].split(";", 1)[0].split(". ", 1)[0].strip().rstrip(".")
        return (reason[0].lower() + reason[1:] + ".") if reason else "the model could not be reached."
    return "the model's answer did not pass Vellum's citation checks."
