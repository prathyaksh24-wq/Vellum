"""Have the local model loaded, with Vellum's instructions already read, before the first message.

A local model's first reply otherwise pays for loading (about 12 s) and for
reading Vellum's ~20,000 tokens of instructions, tools and skills (about 15 s).
The opening of each chat's prompt is the same from turn to turn, so it is
saved when it changes and replayed at launch; the first message then only adds
its own words.
"""
from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime
from pathlib import Path
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

logger = logging.getLogger(__name__)
_DATE = re.compile(r"(Runtime current date: )\d{4}-\d{2}-\d{2}")
_lock = threading.Lock()
_saved: dict[Path, str] = {}


def _path() -> Path:
    from agent.graph.agent import CHECKPOINT_DB

    return Path(CHECKPOINT_DB).parent / "local_prompt_opening.json"


def remember_opening(model_id: str, messages: list[Any], tools: Any, *, path: Path | None = None) -> None:
    """Save the part of a local chat's prompt that comes before the conversation."""
    if not str(model_id).startswith("ollama/") or not messages or not isinstance(messages[0], SystemMessage):
        return
    try:
        path = path or _path()
        catalog = ""
        if len(messages) > 1 and messages[1].additional_kwargs.get("vellum_context_layer") == "skill_catalog":
            catalog = str(messages[1].content)
        text = json.dumps({"model": model_id, "system": messages[0].content, "catalog": catalog,
                           "tools": [tool for tool in tools or () if isinstance(tool, dict)]})
        with _lock:
            if _saved.get(path) == text:
                return
            temporary = path.with_suffix(".tmp")
            temporary.write_text(text, encoding="utf-8")
            temporary.replace(path)
            _saved[path] = text
    except Exception:  # noqa: BLE001 - a warm start is an enhancement, never a dependency
        logger.debug("Could not save the local prompt opening", exc_info=True)


def saved_opening(model_id: str, today: str, *, path: Path | None = None) -> tuple[list[Any], list[dict]] | None:
    try:
        saved = json.loads((path or _path()).read_text(encoding="utf-8"))
        if saved["model"] != model_id:
            return None
        messages: list[Any] = [SystemMessage(content=_DATE.sub(rf"\g<1>{today}", saved["system"]))]
        if saved["catalog"]:
            messages.append(HumanMessage(content=saved["catalog"]))
        return [*messages, HumanMessage(content="hi")], list(saved["tools"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


async def warm_local_model() -> None:
    """Load the selected local model and read the saved opening. Cloud models: nothing to do."""
    import asyncio
    import os
    from zoneinfo import ZoneInfo

    try:
        from agent.llm.providers import get_provider_registry

        registry = get_provider_registry()
        await asyncio.to_thread(registry.refresh_local_models)
        model_id = str(getattr(registry.current_model(), "id", "") or "")
        if not model_id.startswith("ollama/"):
            return
        today = datetime.now(ZoneInfo(os.getenv("VELLUM_USER_TIMEZONE", "Asia/Kolkata"))).date().isoformat()
        messages, tools = saved_opening(model_id, today) or ([HumanMessage(content="hi")], [])
        from agent.graph.agent import build_llm

        llm = build_llm(model_id)
        if tools:
            llm = llm.bind_tools(tools)
        stream = llm.astream(messages)
        try:
            async for _ in stream:  # the first token means the whole prompt was read
                break
        finally:
            await stream.aclose()
        logger.info("Local model ready: %s", model_id)
    except Exception as exc:  # noqa: BLE001 - the first message loads the model as before
        logger.info("Local model warm-up skipped: %s", type(exc).__name__)
