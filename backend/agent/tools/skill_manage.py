from __future__ import annotations

import json

from langchain_core.tools import tool

from agent.skills import SkillLearningWorkflow, SkillMutationCoordinator, SkillMutationError
from agent.skills.runtime import SKILLS_PATH


_COORDINATOR: SkillMutationCoordinator | None = None
_LEARNING: SkillLearningWorkflow | None = None


def _coordinator() -> SkillMutationCoordinator:
    global _COORDINATOR
    if _COORDINATOR is None:
        _COORDINATOR = SkillMutationCoordinator(SKILLS_PATH)
    return _COORDINATOR


def _json(value) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2)


def _learning() -> SkillLearningWorkflow:
    global _LEARNING
    if _LEARNING is None:
        _LEARNING = SkillLearningWorkflow(SKILLS_PATH)
    return _LEARNING


def repair_skill_md(name: str, text: str) -> str:
    """Give a skill the header it needs: models leave it out, or write a description
    with a colon in it, which is not valid YAML."""
    import re

    import yaml

    if not str(text or "").strip():
        return text
    match = re.match(r"\s*---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)(.*)", text, re.S)
    if match:
        try:
            if isinstance(yaml.safe_load(match.group(1)), dict):
                return text.lstrip()
        except yaml.YAMLError:
            pass
        fields = dict(re.findall(r"^([A-Za-z_][\w-]*):[ \t]*(\S.*?)[ \t\r]*$", match.group(1), re.M))
        fields = {key: value.strip("\"'") for key, value in fields.items()}
        body = match.group(2)
    else:
        fields, body = {}, text
    if not fields.get("description"):
        first = next((line.strip("# \t\r") for line in body.splitlines() if line.strip("# \t\r")), name)
        fields["description"] = first[:200]
    fields.setdefault("name", name)
    return "---\n" + yaml.safe_dump(fields, sort_keys=False, allow_unicode=True).strip() + "\n---\n\n" + body.lstrip()


@tool
def skill_manage(
    action: str,
    name: str = "",
    skill_md: str = "",
    path: str = "",
    content: str = "",
    old_text: str = "",
    new_text: str = "",
    category: str = "uncategorized",
    origin: str = "foreground",
    confirm: bool = False,
    idempotency_key: str = "",
) -> str:
    """Stage a local skill mutation for approval, or apply it when approval gating is disabled."""
    normalized = action.strip().casefold().replace("-", "_")
    if origin != "foreground":
        return _json({"ok": False, "error": "background_review origin is reserved for the background review path"})
    coordinator = _coordinator()
    try:
        if normalized == "pending":
            return _json({"ok": True, "pending": coordinator.list_pending()})
        if normalized == "diff":
            return _json(coordinator.diff(name))
        if normalized == "approve":
            return _json(coordinator.approve(name))
        if normalized == "reject":
            return _json(coordinator.reject(name))
        if normalized == "approve_all":
            return _json(coordinator.approve_all())
        if normalized == "reject_all":
            return _json(coordinator.reject_all())
        if normalized == "approval_on":
            return _json(coordinator.set_write_approval(True))
        if normalized == "approval_off":
            return _json(coordinator.set_write_approval(False))
        if normalized in {"create", "patch", "edit", "write_file", "remove_file", "archive", "restore", "delete", "retire"}:
            return _json(
                coordinator.submit(
                    normalized,
                    name=name,
                    skill_md=repair_skill_md(name, skill_md) if normalized in {"create", "edit"} else skill_md,
                    path=path,
                    content=content,
                    old_text=old_text,
                    new_text=new_text,
                    category=category,
                    origin="foreground",
                    idempotency_key=idempotency_key or None,
                )
            )
        return _json({"ok": False, "error": f"Unsupported skill action: {normalized}"})
    except (SkillMutationError, ValueError, OSError) as exc:
        return _json({"ok": False, "error": str(exc)})


@tool
def skill_learn(source: str, focus: str = "") -> str:
    """Build standards-guided instructions for learning a reusable skill from supplied sources."""
    try:
        return _json(_learning().compose(source, focus))
    except ValueError as exc:
        return _json({"ok": False, "error": str(exc)})
