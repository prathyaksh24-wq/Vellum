"""ask_user: the agent asks the user a question in their chat, with choices as buttons, and waits for the answer.

The question shows at the bottom of the reply that asked it (design/Velllum/uploads/components/agent-response.js
QuestionPrompt), or in the approval box when that chat is not open. The same tool reaches Claude Code, Codex and
ACP agents through Vellum's own tool server (agent.cli_engines.vellum_tools)."""
from __future__ import annotations

import json
from typing import Any

from langchain_core.tools import tool

MAX_OPTIONS = 6


def _options(options: list[Any] | None) -> list[dict[str, str]]:
    found: list[dict[str, str]] = []
    for option in options or []:
        if isinstance(option, dict):
            label, description = str(option.get("label") or "").strip(), str(option.get("description") or "").strip()
        else:
            label, description = str(option or "").strip(), ""
        if label and all(o["label"] != label for o in found):
            found.append({"label": label[:80], "description": description[:200]})
    return found[:MAX_OPTIONS]


def _lines(rows: list[Any] | None) -> list[str]:
    """Short lines for the card's Done and Next sections."""
    found = [" ".join(str(row or "").split())[:240] for row in (rows or [])]
    return [row for row in found if row][:10]


def ask_question(question: str, options: list[Any] | None = None, header: str = "", *, thread_id: str = "", stop=None,
                 done: list[Any] | None = None, next_steps: list[Any] | None = None) -> str | None:
    """The user's answer (the choice they picked or what they typed), or None when they skipped it or it expired."""
    from agent.harness import get_harness

    details = {"kind": "question", "question": question.strip()[:600], "header": header.strip()[:60],
               "options": _options(options), "thread_id": thread_id, "done": _lines(done), "next": _lines(next_steps)}
    return get_harness().ask_question(details, stop=stop)


@tool
def ask_user(question: str, options: list[str] | None = None, header: str = "", done: list[str] | None = None,
             next: list[str] | None = None) -> str:  # noqa: A002 - the name the agent sees
    """Ask the user to choose before you go on; their chat shows each option as a button. Give 2 to 4 short
    options, your recommendation first. One decision per call; not for what you can settle yourself.
    At the end of a stage, `done` lists what you finished and `next` what the next step would do (short lines)."""
    from agent.app_actions.terminal_commands import command_runs
    from agent.tools.app_actions import _SESSION

    session = _SESSION.get()
    conversation_id = str(getattr(getattr(session, "context", None), "invocation_conversation_id", "") or "")
    with command_runs().track(conversation_id) as stop:  # the user stopping the reply withdraws the question
        answer = ask_question(question, options, header, thread_id=conversation_id, stop=stop, done=done, next_steps=next)
    if answer is None:
        return json.dumps({"status": "no_answer", "message": "The user skipped the question or did not answer in time. "
                           "Go on with your best judgment and say which way you went, or stop and ask in plain text."})
    return json.dumps({"status": "answered", "answer": answer}, ensure_ascii=False)
