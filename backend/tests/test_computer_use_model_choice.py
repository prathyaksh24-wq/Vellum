from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from agent.computer_use.model_choice import computer_used_this_turn
from agent.contracts.music import match_player_request
from agent.privacy.disclosure import PrivacyTagStreamFilter, strip_echoed_privacy_tags


def _call(name, args=None):
    return AIMessage(content="", tool_calls=[{"name": name, "args": args or {}, "id": "c1", "type": "tool_call"}])


def test_only_this_turns_computer_calls_count():
    earlier = [HumanMessage(content="open calc", id="h1"), _call("agent_desktop"), ToolMessage(content="ok", tool_call_id="c1")]
    assert computer_used_this_turn(earlier)
    assert not computer_used_this_turn([*earlier, HumanMessage(content="hi", id="h2")])
    assert computer_used_this_turn([HumanMessage(content="x", id="h3"), _call("tool_call", {"name": "computer_use"})])


def test_continue_is_not_a_music_command():
    assert match_player_request("continue") is None
    assert match_player_request("continue playing") is not None


def test_echoed_privacy_tags_are_removed_from_streams():
    stream = PrivacyTagStreamFilter()
    parts = ["<PRO", "TECTED>\nProtected locally: PERSON\n</PROTEC", "TED>\n\n<QUE", "RY>\nHello", " a < b</QUERY>"]
    assert ("".join(stream.feed(part) for part in parts) + stream.flush()).strip() == "Hello a < b"
    assert strip_echoed_privacy_tags("<QUERY>\nHi</QUERY>") == "Hi"
