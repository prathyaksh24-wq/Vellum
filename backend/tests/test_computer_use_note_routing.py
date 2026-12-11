"""Vellum's computer-use note rides along after the user's words; it must never count as the user naming a plugin."""
from contextlib import nullcontext
from types import SimpleNamespace

from langchain_core.messages import HumanMessage

from agent.tools import plugin_mcp

NOTE = ("\n\n[Vellum note, not written by the user and never what they mean by \"this\": Computer use mode is enabled. "
        "When the user's message asks for something on the computer, do it on screen with agent_desktop or browser tools.]")


def _registry(monkeypatch):
    plugins = [{"id": "computer-use", "name": "Computer Use", "enabled": True, "tools": []},
               {"id": "notion", "name": "Notion", "enabled": True, "tools": []}]
    monkeypatch.setattr(plugin_mcp, "get_plugin_registry",
                        lambda: SimpleNamespace(read_snapshot=nullcontext, catalog=lambda: plugins))


def test_the_computer_use_note_does_not_block_web_search(monkeypatch):
    _registry(monkeypatch)
    query = "find the top Hacker News story" + NOTE
    assert plugin_mcp.requested_plugins(query) == []
    call = {"name": "web_search", "args": {"query": "Hacker News top story"}}
    assert plugin_mcp.explicit_plugin_web_error(query, [HumanMessage(content=query)], call) is None


def test_a_plugin_the_user_names_still_keeps_web_search_out(monkeypatch):
    _registry(monkeypatch)
    query = "find my meeting notes in Notion" + NOTE
    assert [item["id"] for item in plugin_mcp.requested_plugins(query)] == ["notion"]
    call = {"name": "web_search", "args": {"query": "meeting notes"}}
    assert "explicitly selected Notion" in plugin_mcp.explicit_plugin_web_error(query, [HumanMessage(content=query)], call)
