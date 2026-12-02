"""Models that wrap a tool's arguments one level deeper still reach the tool."""

import json

from agent.graph.tool_args import repair_tool_args
from agent.tools.cronjob import cronjob
from agent.tools.tool_search import build_tool_call_bridge


def test_nested_parameters_reach_the_tool():
    args = {"action": "create", "name": "cronjob", "parameters": {
        "instructions": "Summarize F1 races.", "name": "F1 Schedule", "schedule": "0 14 * * 3 @ Asia/Kolkata"}}
    fixed = repair_tool_args(cronjob, args)
    assert fixed["instructions"] == "Summarize F1 races."
    assert fixed["name"] == "F1 Schedule"
    assert fixed["action"] == "create"


def test_flat_arguments_are_left_alone():
    args = {"action": "list"}
    assert repair_tool_args(cronjob, args) == args


def test_bridge_repairs_before_invoking(monkeypatch):
    from agent.tools import cronjob as module

    created = {}
    monkeypatch.setattr(module, "_create", lambda payload: created.update(payload) or {"ok": True})
    bridge = build_tool_call_bridge({"cronjob": cronjob})
    out = json.loads(bridge.invoke({"name": "cronjob", "arguments": {"action": "create", "name": "cronjob",
        "parameters": {"instructions": "Do it", "name": "Task", "schedule": "every 2h"}}}))
    assert out["name"] == "cronjob"
    assert created["instructions"] == "Do it" and created["name"] == "Task"
