"""A coding agent on this computer (Claude Code, Codex, an ACP agent) taking over a hand-off.

The local model's turn continues in the agent's own app, with Vellum's tools over MCP (minus private memory and
``hand_off``), and the agent's answer becomes the turn's answer. To the graph it looks like a chat model that
answers without tool calls: its own tool calls are shown as activity and kept in the reply's metadata, so the
learned skill can name them. An error, a sign-out or an empty reply raises, and the next model takes over.
"""

from __future__ import annotations

import asyncio
import contextvars
import threading
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, AIMessageChunk
from langchain_core.outputs import ChatGeneration, ChatGenerationChunk, ChatResult

TURN_SECONDS = 600
HISTORY_TURNS = 10

PERSONA = ("You are working for Vellum, the user's assistant on their computer. Vellum's local model ({local}) could not "
           "finish the user's request and handed it to you. The vellum MCP tools are the same tools Vellum's own model has: "
           "the user's apps and connected services (such as Notion, Calendar, Gmail, Slack, Linear and GitHub), their chats, "
           "schedule and settings, computer use and Vellum's skills. Find any tool with the vellum tool_search tool and run it "
           "with tool_call. Use them instead of guessing or saying you can't, and follow any confirmation they ask for. "
           "Your reply is shown in Vellum's chat as the answer, so answer the user directly.")


def _run(coroutine) -> Any:
    """Run a coroutine from sync code, also from a thread that already has a running loop."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coroutine)
    box: dict[str, Any] = {}

    def worker() -> None:
        try:
            box["value"] = asyncio.run(coroutine)
        except BaseException as exc:  # noqa: BLE001 - re-raised in the caller
            box["error"] = exc
    thread = threading.Thread(target=worker, daemon=True)
    thread.start()
    thread.join()
    if "error" in box:
        raise box["error"]
    return box.get("value")


def _text(message: Any) -> str:
    content = getattr(message, "content", "")
    if isinstance(content, list):
        content = " ".join(str(part.get("text") or "") for part in content if isinstance(part, dict))
    return str(content or "").strip()


def split(messages: list[Any]) -> tuple[list[tuple[str, str]], str]:
    """(earlier chat as (role, text) pairs, a brief of this turn: the request and what the local model tried)."""
    from agent import handoffs

    items = list(messages or [])
    human = next((index for index in range(len(items) - 1, -1, -1) if getattr(items[index], "type", "") == "human"), None)
    if human is None:
        return [], handoffs.transcript(items)
    history = [("user" if getattr(m, "type", "") == "human" else "assistant", _text(m)) for m in items[:human]
               if getattr(m, "type", "") in {"human", "ai"} and _text(m) and not getattr(m, "tool_calls", None)]
    return history[-HISTORY_TURNS * 2:], handoffs.transcript(items[human:])


def brief(turn: str, local: str) -> str:
    return (f"{turn}\n\n---\nAbove is the user's request and what {local} tried before handing it to you (its tool calls "
            "and their results). Finish the request from where it stands, then answer the user.")


async def _turn(model: str, prompt: str, thread_id: str, *, history: list[tuple[str, str]], persona: str, tools: bool) -> AIMessage:
    from agent.cli_engines import turns
    from agent.cli_engines.vellum_tools import tools_session
    from agent.observability.activity import emit_activity

    answer: list[str] = []
    steps: list[dict[str, Any]] = []
    running: dict[str, dict[str, Any]] = {}
    problem = ""

    async def consume(mcp: dict[str, str] | None) -> None:
        nonlocal problem
        events = turns.stream_turn(model, prompt, thread_id, history=history, persona=persona, mcp=mcp, asked=prompt[:200])
        async for event in events:
            if event.kind == "text":
                answer.append(event.text)
            elif event.kind == "error":
                problem = event.text
            elif event.kind == "tool":
                tool_id = str(event.tool.get("id") or len(running))
                if tool_id not in running:
                    name = str(event.tool.get("name") or "tool")
                    running[tool_id] = {"name": name, "input": event.tool.get("input") or ""}
                    emit_activity("tool_call_started", name, item_id=f"agent-{tool_id}", label=f"Using {name}",
                                  input=running[tool_id]["input"])
                status = event.tool.get("status")
                if status in {"completed", "failed"}:
                    known = running[tool_id]
                    failed = status == "failed"
                    emit_activity("tool_call_completed", known["name"], item_id=f"agent-{tool_id}",
                                  label=f"{known['name']} failed" if failed else f"Used {known['name']}",
                                  status="failed" if failed else "completed", input=known["input"], output=event.tool.get("output") or "")
                    steps.append({"name": known["name"], "input": str(known["input"])[:500], "arguments": known["input"] if isinstance(known["input"], dict) else {},
                                  "output": str(event.tool.get("output") or "")[:300], "failed": failed})

    try:
        async with asyncio.timeout(TURN_SECONDS):
            if tools:
                with tools_session(thread_id, model) as mcp:
                    await consume(mcp)
            else:
                await consume(None)
    finally:
        await asyncio.to_thread(turns.release, model, thread_id)  # no app kept open after a hand-off
    text = "".join(answer).strip()
    if not text:
        raise RuntimeError(problem or "It returned no answer.")
    return AIMessage(content=text, response_metadata={"vellum_agent_steps": steps[:40]})


async def run_handoff(model: str, messages: list[Any], config: dict[str, Any] | None) -> AIMessage:
    """The rest of this turn, done by a coding agent with Vellum's tools."""
    from agent import handoffs
    from agent.cli_engines.vellum_tools import disclose

    thread_id = str(((config or {}).get("configurable") or {}).get("thread_id") or "handoff")
    history, turn = split(messages)
    local = handoffs.local_label()
    prompt = brief(turn, local)
    await asyncio.to_thread(disclose, [prompt], model, thread_id)  # DisclosureBlocked: the next model takes over
    if history:
        try:
            await asyncio.to_thread(disclose, ["\n\n".join(text for _, text in history)], model, thread_id)
        except Exception:  # noqa: BLE001 - earlier chat that may not leave stays behind; the brief is enough
            history = []
    return await _turn(model, prompt, thread_id, history=history, persona=PERSONA.format(local=local), tools=True)


def ask_agent(model: str, prompt: str) -> str:
    """A one-off question to a coding agent, without tools (writing a learned skill)."""
    from uuid import uuid4

    reply = _run(_turn(model, prompt, f"handoff-learn-{uuid4().hex[:8]}", history=[], persona="Answer with what is asked, nothing else.",
                       tools=False))
    return _text(reply)


_CALL_CONFIG: contextvars.ContextVar[dict[str, Any] | None] = contextvars.ContextVar("vellum_handoff_config", default=None)


def _graph_config() -> dict[str, Any]:
    """The config of the call in progress (its thread id names the chat the agent works for)."""
    if _CALL_CONFIG.get():
        return _CALL_CONFIG.get() or {}
    try:
        from langgraph.config import get_config

        return get_config() or {}
    except Exception:  # noqa: BLE001 - called outside a graph run
        return {}


class _OneAnswerModel(BaseChatModel):
    """A real chat model to LangChain, so the chat streams its answer like any other model's (a plain object
    sends no stream events, and the chat showed "No response." while the answer sat in the history)."""

    def bind_tools(self, *_args, **_kwargs) -> "_OneAnswerModel":
        return self

    # LangChain does not hand the call's config to _generate: keep it for the length of the call.
    def invoke(self, input, config=None, **kwargs):
        token = _CALL_CONFIG.set(config)
        try:
            return super().invoke(input, config, **kwargs)
        finally:
            _CALL_CONFIG.reset(token)

    async def ainvoke(self, input, config=None, **kwargs):
        token = _CALL_CONFIG.set(config)
        try:
            return await super().ainvoke(input, config, **kwargs)
        finally:
            _CALL_CONFIG.reset(token)

    async def astream(self, input, config=None, **kwargs):
        token = _CALL_CONFIG.set(config)
        try:
            async for chunk in super().astream(input, config, **kwargs):
                yield chunk
        finally:
            _CALL_CONFIG.reset(token)

    async def _answer(self, messages: list[Any]) -> AIMessage:
        raise NotImplementedError

    def _generate(self, messages, stop=None, run_manager=None, **_kwargs) -> ChatResult:
        return ChatResult(generations=[ChatGeneration(message=_run(self._answer(messages)))])

    async def _agenerate(self, messages, stop=None, run_manager=None, **_kwargs) -> ChatResult:
        return ChatResult(generations=[ChatGeneration(message=await self._answer(messages))])

    async def _astream(self, messages, stop=None, run_manager=None, **_kwargs):
        message = await self._answer(messages)
        chunk = ChatGenerationChunk(message=AIMessageChunk(content=message.content, response_metadata=message.response_metadata))
        if run_manager is not None:
            await run_manager.on_llm_new_token(str(message.content), chunk=chunk)
        yield chunk


class CodingAgentModel(_OneAnswerModel):
    """One call runs the coding agent's whole turn and returns its answer."""

    model: str

    def __init__(self, model: str, **kwargs: Any) -> None:
        super().__init__(model=model, **kwargs)

    @property
    def _llm_type(self) -> str:
        return "vellum-coding-agent"

    async def _answer(self, messages: list[Any]) -> AIMessage:
        return await run_handoff(self.model, list(messages), _graph_config())


class GaveUpModel(_OneAnswerModel):
    """Every model in the chain failed: the turn ends with what was tried, instead of guessing."""

    tried: list[tuple[str, str]]
    local: str

    def __init__(self, tried: list[tuple[str, str]], local: str, **kwargs: Any) -> None:
        super().__init__(tried=list(tried), local=local, **kwargs)

    @property
    def _llm_type(self) -> str:
        return "vellum-gave-up"

    def answer(self) -> AIMessage:
        from agent import handoffs

        tried = "; ".join(f"{handoffs.label(model)} ({why})" for model, why in self.tried)
        text = (f"I couldn't finish this. {self.local} handed it off, and every model it could hand it to stopped: {tried}. "
                "Anything done before that is listed in the steps above. You can try again in a little while, or choose "
                "another hand-off model in Settings › Memory.")
        return AIMessage(content=text, response_metadata={"vellum_gave_up": True})

    async def _answer(self, messages: list[Any]) -> AIMessage:
        return self.answer()
