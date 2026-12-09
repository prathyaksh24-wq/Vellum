import json

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from agent.computer_use.arg_fix import normalize_args
from agent.graph.agent import _failure_budget_spent
from agent.graph.tool_args import coerce_tool_args


def _turn(results, name="agent_desktop"):
    messages = [HumanMessage(content="open chatgpt")]
    for index, result in enumerate(results):
        call_id = f"c{index}"
        messages.append(AIMessage(content="", tool_calls=[{"id": call_id, "name": name,
                                                          "args": {"command": "click", "args": [f"@s{index}:e1"]}}]))
        messages.append(ToolMessage(content=json.dumps(result), tool_call_id=call_id))
    return messages


def test_three_failures_with_different_args_stop_the_turn():
    fail = {"ok": False, "error": {"code": "STALE_REF", "message": "stale"}}
    assert not _failure_budget_spent(_turn([fail, {"ok": True}, fail]))
    assert not _failure_budget_spent(_turn([fail, {"ok": True}, fail, fail]))  # progress in between
    assert _failure_budget_spent(_turn([{"ok": True}, fail, fail, fail]))


def test_user_decisions_and_new_turns_do_not_count():
    denied = {"ok": False, "error": {"code": "APPROVAL_DENIED", "message": "no"}}
    fail = {"ok": False, "error": {"code": "ACTION_FAILED", "message": "x"}}
    assert not _failure_budget_spent(_turn([denied, denied, denied]))
    messages = _turn([fail, fail]) + [HumanMessage(content="try again")] + _turn([fail])[1:]
    assert not _failure_budget_spent(messages)


def test_a_spent_earlier_turn_does_not_stop_later_turns():
    # A chat where GitHub failed three times once must still finish later turns.
    fail = {"ok": False, "error": "GitHub did not complete the request"}
    earlier = _turn([fail, fail, fail], name="github_read")
    later = _turn([{"total_count": 1, "items": []}], name="github_read")
    assert _failure_budget_spent(earlier)
    assert not _failure_budget_spent(earlier + later)


def test_agent_desktop_args_are_rewritten_to_cli_syntax():
    assert normalize_args("click", ["--ref", "@s1:e4"]) == ["@s1:e4"]
    assert normalize_args("focus-window", ["ChatGPT"]) == ["--title", "ChatGPT"]
    assert normalize_args("find", ["New chat", "--app", "ChatGPT"]) == ["--name", "New chat", "--app", "ChatGPT"]
    assert normalize_args("press", ["--key", "ctrl+n"]) == ["ctrl+n"]
    assert normalize_args("snapshot", ["None"]) == []
    assert normalize_args("snapshot", ["--app ChatGPT"]) == ["--app", "ChatGPT"]


def test_none_strings_and_string_lists_are_coerced():
    from agent.tools.agent_desktop import _schema

    class Tool:
        args = _schema(("click", "snapshot")).model_json_schema()["properties"]

    assert coerce_tool_args(Tool, {"command": "snapshot", "args": "None"}) == {"command": "snapshot"}
    assert coerce_tool_args(Tool, {"command": "click", "args": '["@s1:e2"]'})["args"] == ["@s1:e2"]
    assert coerce_tool_args(Tool, {"command": "click", "args": ["@s1:e2", "null"]})["args"] == ["@s1:e2"]


def test_local_only_specialist_runs_on_local_model_when_chat_is_cloud():
    from types import SimpleNamespace

    from agent.master.runtime import _failure_summary, _profile_model_id
    from agent.privacy.disclosure import DisclosureBlocked
    from agent.profiles.models import builtin_profiles

    profiles = builtin_profiles()
    assert profiles["SportsAgent"].source_egress == "external"
    registry = SimpleNamespace(
        current_model=lambda: SimpleNamespace(id="nvidia/nemotron-3.5-lightning:free"),
        list_models=lambda: [SimpleNamespace(id="ollama/qwen3.5:9b", provider="ollama")])
    assert _profile_model_id(profiles["SportsAgent"], registry) == "nvidia/nemotron-3.5-lightning:free"
    assert _profile_model_id(profiles["MusicAgent"], registry) == "ollama/qwen3.5:9b"
    assert "needs a local model" in _failure_summary("MusicAgent", DisclosureBlocked("local only"))
    assert "timed out" in _failure_summary("SportsAgent", TimeoutError())
