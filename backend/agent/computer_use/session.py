"""Computer-use mode lifecycle: on, off, paused.

agent-desktop acts through accessibility calls that do not take the mouse or keyboard,
so turning computer use on no longer locks the user's own input. The mode is the
permission for Vellum to act on the desktop; the model does the work through the
`agent_desktop` tool, which checks this state on every call.
"""

from __future__ import annotations

import threading
from typing import Any
from uuid import uuid4

from agent.computer_use_runtime import ComputerUseRuntime, computer_use_runtime


class ComputerUseSessionError(RuntimeError):
    pass


USER_SOURCES = frozenset({"ui", "electron", "tauri", "voice", "text"})


class ComputerUseSession:
    """Coordinates the explicit computer-use mode and its events."""

    def __init__(self, *, runtime: ComputerUseRuntime = computer_use_runtime) -> None:
        self.runtime = runtime
        self._lock = threading.RLock()

    def status(self) -> dict[str, Any]:
        state = self.runtime.status()
        state.setdefault("full_access", False)
        state.setdefault("stopped_by_user", False)
        return state

    def start(self, *, source: str = "ui", thread_id: str | None = None, task: str | None = None) -> dict[str, Any]:
        with self._lock:
            state = self.runtime.status()
            session_id = str(state.get("session_id") or uuid4().hex)
            state = self.runtime.enable(source=source, thread_id=thread_id, task=task)
            state["session_id"] = session_id
            self.runtime._save_state(state)
            self.runtime.record_event("session_started", "Computer-use session started.", tool="computer_use_session",
                                      data={"source": source, "thread_id": thread_id, "session_id": session_id},
                                      state=state)
            return state

    def stop(self, *, source: str = "ui", reason: str | None = None) -> dict[str, Any]:
        with self._lock:
            state = self.runtime.status()
            if not state.get("enabled") and not (source in USER_SOURCES):
                return state
            state = self.runtime.disable(source=source, reason=reason, by_user=source in USER_SOURCES)
            state["session_id"] = None
            self.runtime._save_state(state)
            self.runtime.record_event("session_stopped", "Computer-use session stopped.", tool="computer_use_session",
                                      data={"source": source, "reason": reason}, state=state)
            return state

    def pause(self, *, source: str = "ui") -> dict[str, Any]:
        return self.runtime.pause(source=source)

    def resume(self, *, source: str = "ui") -> dict[str, Any]:
        return self.runtime.resume(source=source)


computer_use_session = ComputerUseSession()
