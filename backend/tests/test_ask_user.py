"""An agent's question reaches the user's chat with its options as buttons, and the answer goes back to the agent:
Vellum's own ask_user tool, Claude Code's AskUserQuestion and Codex's request_user_input."""
from __future__ import annotations

import asyncio
import json
import threading
import time

import pytest


@pytest.fixture()
def live_harness(tmp_path, monkeypatch):
    from agent import harness as harness_module

    monkeypatch.setenv("VELLUM_HARNESS_DIR", str(tmp_path / "harness"))
    harness_module.reset_harness()
    yield harness_module.get_harness()
    harness_module.reset_harness()


def _answer_when_asked(harness, answer: str | None, seen: list) -> threading.Thread:
    """Answers the first question that shows up, as the user clicking a button (None: Skip)."""
    def run():
        for _ in range(400):
            pending = harness.pending_approvals()
            if pending:
                seen.append(pending[0])
                harness.resolve_approval(pending[0]["id"], answer is not None, answer)
                return
            time.sleep(0.01)
    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    return worker


def test_question_returns_the_pick_and_none_when_skipped(live_harness):
    from agent.tools.ask_user import ask_question

    seen: list = []
    _answer_when_asked(live_harness, "Full freedom", seen)
    assert ask_question("Which permission model?", ["Confirm outward", {"label": "Full freedom", "description": "No asking"}],
                        "Permissions", thread_id="t1") == "Full freedom"
    details = seen[0]["details"]
    assert details["kind"] == "question" and details["thread_id"] == "t1" and details["header"] == "Permissions"
    assert [o["label"] for o in details["options"]] == ["Confirm outward", "Full freedom"]

    _answer_when_asked(live_harness, None, seen)
    assert ask_question("Again?", ["Yes", "No"]) is None


def test_stopping_the_reply_withdraws_the_question(live_harness):
    stop = threading.Event()
    stop.set()
    assert live_harness.ask_question({"question": "Still there?"}, stop=stop) is None
    assert live_harness.pending_approvals() == []


def test_ask_user_tool_reports_the_answer(live_harness):
    from agent.tools.ask_user import ask_user

    _answer_when_asked(live_harness, "Option B", [])
    result = json.loads(ask_user.invoke({"question": "A or B?", "options": ["Option A", "Option B"]}))
    assert result == {"status": "answered", "answer": "Option B"}


def test_ask_user_is_a_visible_tool_for_every_model():
    from agent.graph.agent import _all_runtime_tools

    tools, deferred = _all_runtime_tools()
    assert "ask_user" in {tool.name for tool in tools} and "ask_user" not in deferred


def _turn(answers: list[str | None]):
    from agent.cli_engines.protocols import App, Turn

    asked: list[dict] = []

    async def question(details):
        asked.append(details)
        return answers.pop(0)

    async def never(title, details):
        raise AssertionError("a question is not an approval")

    turn = Turn(app=App(command=["x"], env={}, cwd="."), model="", prompt=lambda resumed: "", ask=never, question=question)
    return turn, asked


def test_claude_code_questions_come_back_as_its_answers():
    from agent.cli_engines.protocols import _claude_permission

    turn, asked = _turn(["Postgres", "Yes"])
    given = {"questions": [
        {"question": "Which database?", "header": "Database", "options": [{"label": "Postgres", "description": "Relational"}, {"label": "SQLite"}]},
        {"question": "Add tests?", "options": [{"label": "Yes"}, {"label": "No"}]}]}
    reply = asyncio.run(_claude_permission(turn, {"tool_name": "AskUserQuestion", "input": given}))
    assert reply["behavior"] == "allow"
    assert reply["updatedInput"]["answers"] == {"Which database?": "Postgres", "Add tests?": "Yes"}
    assert asked[0]["options"][0] == {"label": "Postgres", "description": "Relational"}

    turn, _ = _turn([None])
    assert asyncio.run(_claude_permission(turn, {"tool_name": "AskUserQuestion", "input": given}))["behavior"] == "deny"


def test_codex_request_user_input_gets_answers_by_question_id():
    from agent.cli_engines.protocols import _codex_request

    turn, asked = _turn(["Fast"])
    replies: list = []

    class Peer:
        async def reply(self, ident, result):
            replies.append((ident, result))

        async def refuse(self, ident, message):
            raise AssertionError(message)

    params = {"threadId": "t", "turnId": "u", "itemId": "i", "isBlocking": True,
              "questions": [{"id": "speed", "header": "Speed", "question": "Fast or thorough?",
                             "options": [{"label": "Fast", "description": ""}, {"label": "Thorough", "description": ""}]}]}
    asyncio.run(_codex_request(Peer(), turn, 7, "item/tool/requestUserInput", params))
    assert replies == [(7, {"answers": {"speed": {"answers": ["Fast"]}}})]
    assert asked[0]["question"] == "Fast or thorough?"


def test_claude_code_may_ask_its_own_questions():
    import inspect

    from agent.cli_engines.protocols import _claude_spawn

    assert "AskUserQuestion" not in inspect.getsource(_claude_spawn)


def test_acp_steps_are_named_like_every_other_agent():
    from agent.cli_engines.protocols import _acp_tool

    seen: set[str] = set()
    run = _acp_tool({"toolCallId": "1", "kind": "execute", "title": "npm test", "rawInput": {"command": "npm test"}, "status": "pending"}, seen)
    assert run["name"] == "command" and json.loads(run["input"]) == {"command": "npm test"}
    read = _acp_tool({"toolCallId": "2", "kind": "read", "title": "Read README", "rawInput": {}}, seen)
    assert read["name"] == "Read" and json.loads(read["input"]) == {"description": "Read README"}
    other = _acp_tool({"toolCallId": "3", "kind": "other", "title": "slack: send_message", "rawInput": {"text": "hi"}}, seen)
    assert other["name"] == "slack: send_message"


def test_every_model_is_told_the_same_way_of_working(monkeypatch):
    from agent import api
    from agent.graph.agent import VELLUM_SYSTEM_PROMPT, WORKING_IN_THE_OPEN

    assert WORKING_IN_THE_OPEN in VELLUM_SYSTEM_PROMPT
    persona = api._account_persona()
    assert "Keep the user posted in your reply text" in persona and "ask_user" in persona
    assert "update_plan tool with a short task list" in persona


def test_account_usage_reaches_the_context_meter():
    import asyncio
    from agent import api
    from agent.contracts.ai_providers import TurnEvent

    async def events():
        yield TurnEvent(kind="usage", tool={"window": 200000, "used": 50000})

    async def collect():
        reply = api._AccountReply([])
        return [frame async for frame in api._account_reply_frames(events(), reply, response_id="r", item_id="i", item={}, thread_id="t")]

    frames = "".join(asyncio.run(collect()))
    assert "context_ready" in frames and '"window": 200000' in frames and '"used": 50000' in frames


def test_any_agents_update_plan_call_is_the_task_list():
    import asyncio
    from agent import api
    from agent.contracts.ai_providers import TurnEvent

    given = json.dumps({"intro": "Building the game", "steps": [{"content": "Write game.js", "status": "in_progress"},
                                                                {"content": "Check the files", "status": "pending"}]})

    async def events():
        yield TurnEvent(kind="tool", tool={"id": "p1", "name": "mcp__vellum__update_plan", "input": given})
        yield TurnEvent(kind="tool", tool={"id": "p1", "status": "completed", "output": "{}"})

    async def collect():
        return [frame async for frame in api._account_reply_frames(events(), api._AccountReply([]), response_id="r", item_id="i", item={}, thread_id="t")]

    frames = "".join(asyncio.run(collect()))
    assert "task_plan" in frames and "Write game.js" in frames and "tool_call_started" not in frames
    assert api._is_plan_tool("vellum.update_plan") and api._is_plan_tool("update_plan") and not api._is_plan_tool("update_planner")


def test_agents_are_offered_update_plan():
    from agent.cli_engines.vellum_tools import APP_OWN

    assert "update_plan" not in APP_OWN


def test_a_closing_question_carries_what_is_done_and_what_comes_next(monkeypatch):
    from agent.tools import ask_user as module

    seen = {}

    class Harness:
        def ask_question(self, details, stop=None):
            seen.update(details)
            return "Start phase 2"

    monkeypatch.setattr("agent.harness.get_harness", lambda: Harness())
    answer = module.ask_question("Start phase 2?", ["Start phase 2", "Not now"], "Phase 2",
                                 done=["Wrote index.html", " "], next_steps=["Add game.js"])
    assert answer == "Start phase 2" and seen["done"] == ["Wrote index.html"] and seen["next"] == ["Add game.js"]


def test_a_long_file_write_shows_its_file_as_soon_as_the_path_streams():
    from agent.cli_engines.protocols import _early_file

    draft = {"id": "w1", "name": "Write", "json": '{"file_path": "C:\\\\game\\\\ga'}
    assert _early_file(draft) is None
    draft["json"] += 'me.js", "content": "const a'
    event = _early_file(draft)
    assert event[0] == "tool" and json.loads(event[1]["input"]) == {"file_path": "C:\\game\\game.js"}
    assert _early_file(draft) is None  # once per call


def test_any_agent_ends_finished_work_with_a_next_step_not_a_step(monkeypatch):
    import asyncio
    from agent import api
    from agent.contracts.ai_providers import TurnEvent
    from agent.tools.next_step import next_step_from

    given = json.dumps({"ask": "Commit and release this?", "actions": ["Commit and release", "Not yet", "Maybe"]})

    async def events():
        yield TurnEvent(kind="tool", tool={"id": "n1", "name": "mcp__vellum__next_step", "input": '{"ask": "Comm'})  # still streaming
        yield TurnEvent(kind="tool", tool={"id": "n1", "name": "mcp__vellum__next_step", "input": given})
        yield TurnEvent(kind="tool", tool={"id": "n1", "status": "completed", "output": "{}"})
        yield TurnEvent(kind="text", text="Done.")

    async def collect():
        return [frame async for frame in api._account_reply_frames(events(), api._AccountReply([]), response_id="r", item_id="i", item={}, thread_id="t")]

    frames = "".join(asyncio.run(collect()))
    assert frames.count('"next_step"') >= 1 and "Commit and release" in frames and "tool_call_started" not in frames
    assert next_step_from(given)["actions"] == ["Commit and release", "Not yet"]  # two buttons at most
    assert next_step_from({"ask": "Ship it?", "actions": []}) is None
    assert api._is_next_step_tool("vellum.next_step") and not api._is_next_step_tool("next_steps")


def test_a_browser_step_by_any_agent_shows_the_page_after_it(monkeypatch):
    import asyncio
    from agent import api
    from agent.contracts.ai_providers import TurnEvent

    seen = []

    async def preview(name):
        seen.append(name)
        return {"id": "x", "url": "https://example.com", "title": "Example", "image": "/api/browser/step-previews/" + "a" * 32 + ".jpg"}

    monkeypatch.setattr(api, "_browser_step_preview", preview)

    async def events():
        yield TurnEvent(kind="tool", tool={"id": "b1", "name": "tool_call", "input": {"name": "browser_action", "arguments": {"action": "click"}}})
        yield TurnEvent(kind="tool", tool={"id": "b1", "status": "completed", "output": "ok"})
        yield TurnEvent(kind="text", text="Clicked.")

    async def collect():
        return [frame async for frame in api._account_reply_frames(events(), api._AccountReply([]), response_id="r", item_id="i", item={}, thread_id="t")]

    frames = "".join(asyncio.run(collect()))
    assert seen == ["browser_action"] and "step-previews" in frames
    assert api._vellum_tool_name("mcp__vellum__browser_navigate", {}) == "browser_navigate"
    assert api._browser_step_name("tool_call", {"name": "agent_desktop", "arguments": {}}) == "browser_action"
    assert api._browser_step_name("delegate_to_agent", {"agent": "BrowserAgent"}) == "browser_action"
    assert api._browser_step_name("web_search", {}) == "web_search"
