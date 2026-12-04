"""Hard privacy blocks fire on real secrets only, and say what was found and where."""

from __future__ import annotations

from langchain_core.messages import AIMessage, HumanMessage

from agent.privacy.disclosure import HARD_BLOCKED_LABELS, _hard_block_explanation
from agent.privacy.scrubber import PrivacyScrubber


def _hard(text: str) -> set[str]:
    return {d.label for d in PrivacyScrubber().analyze(text)} & HARD_BLOCKED_LABELS


def test_talk_about_theme_tokens_is_not_a_secret():
    assert not _hard('Search for "light" token: "--light"? Not present. But theme tokens include --bg')
    assert not _hard("token: abc")
    assert not _hard("prompt token: 97598")
    assert not _hard('the "--glow" secret: "--accent2"')


def test_real_secrets_still_block():
    assert "SECRET" in _hard("api_key = sk-proj-A1b2C3d4E5f6G7h8I9j0K1l2M3n4")
    assert "SECRET" in _hard("token: 9f8e7d6c5b4a39281706f5e4d3c2b1a0")
    assert "SECRET" in _hard("Stoic token=secret-fixture")
    assert "SECRET" in _hard("Use api_key=super-secret-value")
    assert "SECRET" in _hard("password: hunter2!x")
    assert "SECRET" in _hard("here it is ghp_abcdefghijklmnopqrstuvwxyz0123456789")


def test_timestamps_and_ids_are_not_card_numbers():
    # 13-digit millisecond timestamps and ids that happen to pass Luhn.
    for value in ("1764812345673", "1733290000004", "8000000000000000006"):
        assert "CREDIT_CARD" not in _hard(f"at {value} ms")
    assert "CREDIT_CARD" in _hard("card 4111 1111 1111 1111 exp 12/29")


def test_block_explanation_names_the_kind_and_place_not_the_value():
    messages = [HumanMessage(content="hi"), AIMessage(content="my token is secret"),
                HumanMessage(content="remove petdex")]
    categories = [frozenset(), frozenset({"SECRET", "PERSON"}), frozenset()]
    text = _hard_block_explanation(messages, categories, "nvidia/nemotron-3-ultra-550b-a55b:free")
    assert "a Vellum reply 1 message back" in text
    assert "password, API key or access token" in text
    assert "Start a new chat" in text and "local model" in text
    assert "nemotron-3-ultra-550b-a55b:free" in text
