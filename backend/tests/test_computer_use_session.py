from __future__ import annotations

from agent.computer_use.session import ComputerUseSession
from agent.computer_use_runtime import ComputerUseRuntime


def _runtime(tmp_path):
    return ComputerUseRuntime(state_path=tmp_path / "mode.json", event_log_path=tmp_path / "events.jsonl")


def test_session_start_enables_mode_without_locking_input(tmp_path):
    runtime = _runtime(tmp_path)
    state = ComputerUseSession(runtime=runtime).start(source="agent", thread_id="t1")

    assert state["enabled"] is True
    assert state["session_id"]
    assert "input_guard" not in state
    assert runtime.recent_events()[-1]["kind"] == "session_started"


def test_user_stand_down_holds_until_the_next_message(tmp_path):
    runtime = _runtime(tmp_path)
    session = ComputerUseSession(runtime=runtime)
    session.start(source="agent", thread_id="t1")

    stopped = session.stop(source="ui", reason="user")

    assert stopped["enabled"] is False
    assert runtime.stopped_by_user() is True
    runtime.note_user_turn()
    assert runtime.stopped_by_user() is False


def test_agent_stop_does_not_hold(tmp_path):
    runtime = _runtime(tmp_path)
    session = ComputerUseSession(runtime=runtime)
    session.start(source="agent")

    session.stop(source="agent")

    assert runtime.stopped_by_user() is False


def test_full_access_survives_on_and_off(tmp_path):
    runtime = _runtime(tmp_path)
    session = ComputerUseSession(runtime=runtime)
    runtime.set_full_access(True)

    session.start(source="agent")
    session.stop(source="ui")

    assert runtime.full_access is True
    assert session.status()["full_access"] is True


def test_pause_and_resume(tmp_path):
    runtime = _runtime(tmp_path)
    session = ComputerUseSession(runtime=runtime)
    session.start(source="ui")

    assert session.pause()["paused"] is True
    assert session.resume()["paused"] is False
