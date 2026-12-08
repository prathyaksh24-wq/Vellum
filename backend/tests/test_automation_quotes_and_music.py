"""Quote of the day and music picks (2026-12-08): real words, real listening, any model."""
from __future__ import annotations

import asyncio
import json
import random
from types import SimpleNamespace

import pytest

from agent.automations import book_quotes, runner
from agent.tools import spotify_listening as listening

QUOTE_TASK = {"id": "automation-q", "instructions": "Give me a quote from my books every morning", "model_profile": {}}
MUSIC_TASK = "Analyze the user's Spotify listening history and local music library and identify 5 new artists"


class FakeLibrary:
    user_id = "default"

    def __init__(self, books):
        self.books = books
        self.core = SimpleNamespace(store=SimpleNamespace(
            list_book_library_imports=lambda **_kwargs: (list(books), len(books))))

    def book(self, book_id):
        return {"title": f"{book_id} (z-library.sk)", "authors": ["Aurelius, Marcus"], "can_read": True}

    def reader_paragraphs(self, book_id):
        return self.books[book_id]


def _books(count=3):
    return {f"Book {n}": [("Unknown", [
        f"Wisdom number {n} means that people who master their own fear never need power over the life of another."
        , f"Success number {n} comes to people who love the work itself and never wait for the world to notice their effort."])]
        for n in range(count)}


def _reply(*_args, **_kwargs):
    return json.dumps({"choice": 1, "meaning": "Rule yourself first.", "try": "Pause before replying."})


def test_quotes_rotate_books_and_never_repeat(tmp_path):
    store, books = SimpleNamespace(root=tmp_path), _books()
    library = FakeLibrary(books)
    source = [text for sections in books.values() for _title, rows in sections for text in rows]
    results = [book_quotes.book_quote(QUOTE_TASK, store, rng=random.Random(n), complete=_reply, library=library)
               for n in range(6)]
    quotes = [text.split("“")[1].split("”")[0] for text in results]
    assert len(set(quotes)) == 6 and all(quote in source for quote in quotes)
    assert {text.split("*")[1] for text in results[:3]} == set(books)
    assert "Marcus Aurelius" in results[0] and "Unknown" not in results[0]
    assert "**What it means**" in results[0] and "**Try it today**" in results[0]
    assert quotes[0] not in (tmp_path / "book-quotes.json").read_text(encoding="utf-8")


def test_a_quote_is_delivered_when_the_local_model_is_down(tmp_path):
    from agent.memory.local_llm import LocalLLMError

    def down(*_args, **_kwargs):
        raise LocalLLMError("offline")

    text = book_quotes.book_quote(QUOTE_TASK, SimpleNamespace(root=tmp_path), complete=down, library=FakeLibrary(_books(1)))
    assert text.startswith("> “") and "What it means" not in text


@pytest.mark.parametrize("text, expected", [
    ("Give me a quote from my books", True),
    ("Email me a quote from my books", False),
    ("Summarize the books I read", False),
])
def test_only_book_quote_tasks_take_this_path(text, expected):
    assert book_quotes.is_quote_task({"instructions": text}) is expected


def test_computer_use_note_follows_the_users_words(monkeypatch):
    from agent import api
    from agent.agents.base import user_query_text

    monkeypatch.setattr(api.computer_use_runtime, "status", lambda: {"enabled": True, "paused": False})
    sent = api._agent_message_for_runtime_mode("expand more on this")
    assert sent.startswith("expand more on this\n\n[Vellum note")
    assert user_query_text(sent) == "expand more on this"


class FakeSpotify:
    def get_profile(self):
        return {"id": "me-account-id"}

    def request(self, _method, path, params=None):
        track = lambda title, artist: {"name": title, "artists": [{"name": artist}]}  # noqa: E731
        if path == "/me/player/recently-played":
            return {"items": [{"track": track("Nights", "Frank Ocean")}]}
        if path == "/me/tracks":
            raise RuntimeError("unreachable")
        if path == "/me/playlists":
            return {"items": [{"id": "mine", "owner": {"id": "me-account-id"}}, {"id": "other", "owner": {"id": "x"}}]}
        assert path == "/playlists/mine/items"
        return {"items": [{"item": track("Redbone", "Childish Gambino")}], "next": None}


def test_listening_profile_survives_a_failing_part_and_names_no_account():
    text = listening.listening_profile(FakeSpotify(), entries=[SimpleNamespace(artist="Calvin Harris - Topic")])
    assert "Frank Ocean (1)" in text and "Childish Gambino (1)" in text and "Calvin Harris (1)" in text
    assert "Nights by Frank Ocean" in text
    assert "Could not be read: liked Spotify songs" in text
    assert "me-account-id" not in text and "Topic" not in text


def test_listening_profile_without_spotify_says_so(monkeypatch):
    monkeypatch.setattr(listening, "_client", lambda: None)
    text = listening.listening_profile(entries=[])
    assert "No listening data" in text and "not connected" in text


def test_only_tasks_about_the_users_listening_get_it(monkeypatch):
    monkeypatch.setattr(listening, "listening_profile", lambda: "DATA")
    assert listening.listening_block(MUSIC_TASK).endswith("DATA")
    assert listening.listening_block("Summarize my unread email") == ""
    assert listening.listening_block("Find new AI research papers") == ""


@pytest.mark.parametrize("model", ["ollama/gemma", "openrouter/some-model"])
def test_music_task_hands_listening_data_to_local_and_cloud_models(monkeypatch, model):
    from agent import api

    sent = {}

    class Agent:
        async def ainvoke(self, payload, **kwargs):
            sent.update(text=payload["messages"][0]["content"], model=kwargs["model"])
            return {"messages": [SimpleNamespace(content="Try Steve Lacy", type="ai")]}

    monkeypatch.setattr(api, "agent", Agent())
    monkeypatch.setattr(listening, "listening_profile", lambda: "Frank Ocean (9)")
    answer = asyncio.run(runner._execute_reasoning_turn(
        {"id": "a", "name": "Music", "instructions": MUSIC_TASK, "model_profile": {"model": model}}))
    assert answer == "Try Steve Lacy" and sent["model"] == model and "Frank Ocean (9)" in sent["text"]


def test_main_agent_has_the_listening_tool():
    from agent.graph.agent import core_tools

    assert "spotify_listening" in {tool.name for tool in core_tools()}
