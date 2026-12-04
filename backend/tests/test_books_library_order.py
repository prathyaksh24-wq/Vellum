"""Library questions answer from the Library itself, newest first, by name."""
from __future__ import annotations

import pytest

from agent.agents.books import BooksAgent, _library_order, _synthesis_failure
from agent.agents import books_synthesis


BOOKS = [
    {"title": "Meditations", "date_added": "2026-09-30T08:00:00+00:00", "skill_status": "compiled"},
    {"title": "Zero to One", "date_added": "2026-11-28T07:12:24+00:00", "skill_status": "compiled"},
    {"title": "The Daily Stoic", "date_added": "2026-10-29T02:53:56+00:00", "skill_status": "pending"},
] + [{"title": f"Book {n}", "date_added": f"2026-10-0{n}T00:00:00+00:00"} for n in range(1, 10)]
BOOKS.append({"title": "Ikigai", "date_added": "2026-10-28T00:00:00+00:00", "skill_status": "compiled"})


class LibraryRegistry:
    def invoke(self, name, arguments, agent_name=None):
        assert name == "books.skill_lookup"
        return {"books": list(BOOKS), "skills": []}


def answer(question):
    return BooksAgent(tool_registry=LibraryRegistry()).answer(question).summary


@pytest.mark.parametrize("question", [
    "what is the latest book I added to my library",
    "what is the laetest book i added",
    "which book did I add most recently?",
    "what was the last book I imported",
])
def test_latest_book_is_named_not_listed(question):
    summary = answer(question)
    assert summary.startswith("The book you added most recently is Zero to One, added 28 Nov 2026.")
    assert "Before that: The Daily Stoic" in summary
    assert "Meditations" not in summary


def test_first_book_added():
    assert answer("which book did i add first?").startswith("The book you added first is Meditations, added 30 Sep 2026.")


def test_last_n_books_are_listed_newest_first():
    lines = answer("what were the last 3 books I imported?").splitlines()
    assert lines[0] == "The 3 books you added most recently:"
    assert [line.split(" (added")[0] for line in lines[1:]] == ["- Zero to One", "- The Daily Stoic", "- Ikigai"]


def test_full_library_is_newest_first_with_dates_and_a_count():
    lines = answer("what books are in my library?").splitlines()
    assert lines[0] == "Your Library has 13 books, newest first:"
    assert lines[1] == "- Zero to One (added 28 Nov 2026): Book skill ready."
    assert lines[-1] == "...and 1 more in the Library."


def test_content_questions_are_not_ordering_questions():
    assert _library_order("what does Zero to One say about monopolies?") == ""
    assert not BooksAgent._inventory_kind("what does the first chapter of Meditations say?")


def test_summary_failures_say_why():
    from agent.llm.routing.models import RoutingTerminalError
    assert "three minutes" in _synthesis_failure(TimeoutError())
    assert _synthesis_failure(ValueError("bad claim")) == "the model's answer did not pass Vellum's citation checks."
    error = RoutingTerminalError.__new__(RoutingTerminalError)
    Exception.__init__(error, "LLM routing failed (route-1): This model is not available right now. Pick another model")
    assert _synthesis_failure(error) == "this model is not available right now."


def test_synthesis_sends_trimmed_passages_with_a_long_deadline():
    seen = {}

    class Model:
        def invoke(self, messages, **kwargs):
            seen.update(kwargs, prompt=messages[1].content)
            return '{"answer":"x","answer_claim_ids":[],"claims":[],"status":"abstained"}'

    synthesize = books_synthesis.RoutedBooksSynthesizer(model_id="local/test", model_factory=lambda *a, **k: Model())
    synthesize("q", [{"evidence_id": "e1", "text": "word " * 2000, "citations": []}])
    assert seen["request_timeout"] >= 180
    assert len(seen["prompt"]) < 3500


def test_a_long_caller_deadline_reaches_the_openrouter_attempt():
    from types import SimpleNamespace
    from agent.llm.routing.adapters import OpenRouterAdapter

    adapter = OpenRouterAdapter(base_url="https://openrouter.ai/api/v1", reviewed_providers=(), request_timeout=30.0)
    target = SimpleNamespace(model="liquid/lfm-3-1.7b:free", provider="openrouter")
    slow = adapter.build_model(target=target, secret="k", temperature=0.2, policy=None, attempt_timeout=180.0)
    quick = adapter.build_model(target=target, secret="k", temperature=0.2, policy=None)
    assert slow.request_timeout == 180.0 and quick.request_timeout == 30.0
