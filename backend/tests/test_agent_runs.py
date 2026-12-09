"""Replies that run on the server (as in T3 Code): numbered events a page can pick up again, Stop, and Claude Code
answering again by itself once work it left running in the background has finished."""
import asyncio
import contextlib
import sys

from agent.cli_engines import process, protocols, runs
from agent.cli_engines.protocols import App, Turn


def _frames(texts):
    async def events():
        for text in texts:
            await asyncio.sleep(0)
            yield text
    return events()


def _collect(stream):
    async def collect():
        return [text async for text in stream if not text.startswith(":")]
    return collect()


def test_a_reply_runs_without_a_listener_and_replays_after_the_last_event_seen():
    async def scenario():
        registry = runs.RunRegistry()
        run = registry.start("t1", _frames([runs.frame("response.output_text.delta", {"delta": "Hel"}),
                                            runs.frame("response.output_text.delta", {"delta": "lo"})]))
        await registry.wait(run)  # nobody listened: it ran to the end anyway
        everything = await _collect(registry.subscribe("t1", run_id=run.id))
        later = await _collect(registry.subscribe("t1", run_id=run.id, after=2))
        return run, everything, later, registry.status("t1")

    run, everything, later, status = asyncio.run(scenario())
    assert run.status == "completed"
    assert [text.split("\n")[0] for text in everything] == ["id: 1", "id: 2", "id: 3", "id: 4"]
    assert "event: run.started" in everything[0] and "event: run.ended" in everything[-1]
    assert later[0].startswith("id: 3\n") and '"lo"' in later[0]
    assert status["active"] is None and status["seq"] == 4


def test_stop_ends_the_reply_and_says_so():
    async def scenario():
        registry = runs.RunRegistry()

        async def forever():
            yield runs.frame("response.output_text.delta", {"delta": "a"})
            await asyncio.sleep(60)
            yield "never"

        run = registry.start("t2", forever())
        await asyncio.sleep(0.05)
        stopped = await registry.stop("t2")
        return run, stopped, await _collect(registry.subscribe("t2", run_id=run.id))

    run, stopped, frames = asyncio.run(scenario())
    assert stopped and run.status == "cancelled"
    assert any("event: run.cancelled" in text for text in frames)


def test_a_page_waiting_on_background_work_hears_the_reply_the_app_begins_by_itself():
    async def scenario():
        registry = runs.RunRegistry()
        registry.set_waiting("t3", ["Run the test suite"])
        waiting = await registry.next_run("t3", 0, 0.05)
        listener = asyncio.ensure_future(registry.next_run("t3", 0, 5))
        await asyncio.sleep(0.05)
        run = registry.start("t3", _frames([runs.frame("response.output_text.delta", {"delta": "All green."})]), kind="wake")
        started = await listener
        unclaimed = registry.status("t3")["unclaimed"]
        registry.claim("t3", run.id)
        return waiting, started, unclaimed, registry.status("t3")["unclaimed"]

    waiting, started, unclaimed, after_claim = asyncio.run(scenario())
    assert waiting["status"] == "waiting" and waiting["waiting"] == ["Run the test suite"]
    assert started["status"] == "started" and started["kind"] == "wake"
    assert len(unclaimed) == 1 and after_claim == []


# Claude Code: the reply backgrounds a command and ends; later the same process speaks again by itself.
BACKGROUND = """
import json, sys, time
def send(**m): print(json.dumps(m), flush=True)
def take(): return json.loads(sys.stdin.readline())
take(); take()
send(type="system", subtype="init", session_id="s1")
send(type="assistant", message={"content": [{"type": "tool_use", "id": "t1", "name": "Bash", "input": {"command": "pytest", "description": "Run the test suite", "run_in_background": True}}]})
send(type="user", message={"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "Command running in background with ID: bg42"}]})
send(type="stream_event", event={"type": "content_block_start"})
send(type="stream_event", event={"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Tests are running."}})
send(type="result", subtype="success", session_id="s1")
time.sleep(0.3)
send(type="system", subtype="task_notification", task_id="bg42", summary="pytest finished: 12 passed")
send(type="system", subtype="init", session_id="s1")
send(type="stream_event", event={"type": "content_block_start"})
send(type="stream_event", event={"type": "content_block_delta", "delta": {"type": "text_delta", "text": "All 12 passed."}})
send(type="result", subtype="success", session_id="s1")
time.sleep(30)
"""


def test_claude_is_kept_open_for_background_work_and_its_own_reply_is_heard(tmp_path):
    path = tmp_path / "claude.py"
    path.write_text(BACKGROUND, encoding="utf-8")

    async def ask(title, details):
        return True

    app = App(command=[sys.executable, str(path)], env=process.child_env(), cwd=str(tmp_path))
    turn = Turn(app=app, model="m", prompt=lambda resumed: "fix CI", ask=ask, session="s1", hold="claude:t4")

    async def scenario():
        try:
            first = [event async for event in protocols.claude_turn(turn)]
            waiting = protocols.background("claude:t4")
            woke = await asyncio.wait_for(protocols.wait_wake("claude:t4"), 10)
            second = [event async for event in protocols.wake("claude:t4", ask)]
            return first, waiting, woke, second, protocols.background("claude:t4")
        finally:
            protocols.release("claude:t4")

    first, waiting, woke, second, after = asyncio.run(asyncio.wait_for(scenario(), 30))
    assert ("text", "Tests are running.") in first
    assert waiting == ["Run the test suite"]  # the process stayed open: its background work is still going
    assert woke
    assert ("notice", "pytest finished: 12 passed") in second and ("text", "All 12 passed.") in second
    assert after == []
    assert not protocols.held_open("claude:t4")


# Codex: the app-server stays open; an image still being made when the reply ends is background work, its being
# ready is a wake, and the next reply goes to the same process and thread (no second initialize).
CODEX = """
import json, sys, time
def send(**m): print(json.dumps(m), flush=True)
def take(): return json.loads(sys.stdin.readline())
def answer(m, **result): send(id=m["id"], result=result)
m = take(); assert m["method"] == "initialize"; answer(m)
assert take()["method"] == "initialized"
m = take(); assert m["method"] == "thread/start"; answer(m, thread={"id": "th1"})
m = take(); assert m["method"] == "turn/start"; answer(m)
send(method="turn/started", params={"threadId": "th1"})
send(method="item/started", params={"threadId": "th1", "item": {"type": "imageGeneration", "id": "ig1", "revisedPrompt": "a red bicycle"}})
send(method="item/agentMessage/delta", params={"threadId": "th1", "itemId": "a1", "delta": "Drawing it now."})
send(method="turn/completed", params={"threadId": "th1", "turn": {"status": "completed"}})
time.sleep(0.3)
send(method="account/rateLimits/updated", params={})
send(method="item/completed", params={"threadId": "th1", "item": {"type": "imageGeneration", "id": "ig1", "status": "completed"}})
m = take(); assert m["method"] == "turn/start" and m["params"]["threadId"] == "th1", m; answer(m)
send(method="turn/started", params={"threadId": "th1"})
send(method="item/agentMessage/delta", params={"threadId": "th1", "itemId": "a2", "delta": "Same process."})
send(method="turn/completed", params={"threadId": "th1", "turn": {"status": "completed"}})
time.sleep(30)
"""


def test_codex_is_kept_open_between_replies_and_reports_an_image_made_in_the_background(tmp_path):
    path = tmp_path / "codex.py"
    path.write_text(CODEX, encoding="utf-8")

    async def ask(title, details):
        return True

    app = App(command=[sys.executable, str(path)], env=process.child_env(), cwd=str(tmp_path))
    first_turn = Turn(app=app, model="m", prompt=lambda resumed: "draw a bicycle", ask=ask, hold="codex:t5")

    async def scenario():
        try:
            first = [event async for event in protocols.codex_turn(first_turn)]
            waiting = protocols.background("codex:t5")
            woke = await asyncio.wait_for(protocols.wait_wake("codex:t5"), 10)
            notice = [event async for event in protocols.wake("codex:t5", ask)]
            again = Turn(app=app, model="m", prompt=lambda resumed: "thanks", ask=ask, session="th1", hold="codex:t5")
            second = [event async for event in protocols.codex_turn(again)]
            return first, waiting, woke, notice, second, protocols.held_open("codex:t5")
        finally:
            protocols.release("codex:t5")

    first, waiting, woke, notice, second, still_open = asyncio.run(asyncio.wait_for(scenario(), 30))
    assert ("session", "th1") in first and ("text", "Drawing it now.") in first
    assert waiting == ["a red bicycle"]
    assert woke and notice == [("notice", "Finished making a red bicycle")]
    assert ("text", "Same process.") in second and still_open
    assert not protocols.held_open("codex:t5")


# Stop, as in T3 Code: the turn is interrupted and the app stays open for the next reply (no second initialize).
INTERRUPTED = """
import json, sys, time
def send(**m): print(json.dumps(m), flush=True)
def take(): return json.loads(sys.stdin.readline())
assert take()["request"]["subtype"] == "initialize"
assert take()["type"] == "user"
send(type="system", subtype="init", session_id="s9")
send(type="stream_event", event={"type": "content_block_start"})
send(type="stream_event", event={"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Working"}})
m = take(); assert m["type"] == "control_request" and m["request"]["subtype"] == "interrupt", m
send(type="control_response", response={"subtype": "success", "request_id": m["request_id"]})
send(type="result", subtype="error_during_execution", session_id="s9")
m = take(); assert m["type"] == "user", m
send(type="stream_event", event={"type": "content_block_start"})
send(type="stream_event", event={"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Again"}})
send(type="result", subtype="success", session_id="s9")
time.sleep(30)
"""


def test_stop_interrupts_the_turn_and_keeps_the_app_open(tmp_path):
    path = tmp_path / "claude.py"
    path.write_text(INTERRUPTED, encoding="utf-8")

    async def ask(title, details):
        return True

    app = App(command=[sys.executable, str(path)], env=process.child_env(), cwd=str(tmp_path))

    async def scenario():
        try:
            said = asyncio.Event()

            async def first():
                async for kind, value in protocols.claude_turn(Turn(app=app, model="m", prompt=lambda r: "go", ask=ask, session="s9", hold="claude:t6")):
                    if kind == "text":
                        said.set()

            running = asyncio.ensure_future(first())
            await asyncio.wait_for(said.wait(), 10)
            running.cancel()  # Stop
            with contextlib.suppress(asyncio.CancelledError):
                await running
            still_open = protocols.held_open("claude:t6")
            second = [e async for e in protocols.claude_turn(Turn(app=app, model="m", prompt=lambda r: "next", ask=ask, session="s9", hold="claude:t6"))]
            return still_open, second
        finally:
            protocols.release("claude:t6")

    still_open, second = asyncio.run(asyncio.wait_for(scenario(), 30))
    assert still_open
    assert ("text", "Again") in second


def test_background_work_that_ends_with_its_app_is_reported_once():
    class Gone:
        alive = True

        def close(self):
            pass

    turn = Turn(app=App(command=[], env={}, cwd="."), model="", prompt=lambda r: "", ask=None)
    held = protocols._Held(Gone(), (), contextlib.ExitStack(), turn, tasks={"bg1": "Run the test suite"})
    protocols._HELD["claude:t7"] = held
    protocols.release("claude:t7")
    assert protocols.take_lost("claude:t7") == ["Run the test suite"]
    assert protocols.take_lost("claude:t7") == []
