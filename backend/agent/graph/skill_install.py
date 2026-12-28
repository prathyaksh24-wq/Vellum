"""Send a plain "install the X skill" request straight to the skill hub.

The turn makes one skill_hub call and ends with what that call did, so an
install never turns into a long search-and-retry loop.
"""
from __future__ import annotations

import json
from uuid import uuid4

from langchain_core.messages import AIMessage

from agent.skills.intake import SkillInstallRequest, install_consent, parse_skill_install_request

MARK = "vellum_skill_install"

SKILL_INSTALL_NOTE = (
    "## Installing a skill\n"
    "To install a skill into Vellum, call skill_hub once with action='install_now' and either name='<skill name>' "
    "or identifier='<link or hub identifier>'. It finds, scans and installs the skill itself. Do not use the browser, "
    "web search, run_command, npx or skill_manage for this. Report the status it returns; if it fails, say why "
    "instead of retrying."
)


def _text(message) -> str:
    content = getattr(message, "content", "")
    if isinstance(content, str):
        return content
    return "\n".join(str(part.get("text") or "") for part in content or []
                     if isinstance(part, dict) and part.get("type") in {"text", "input_text"})


def turn_install_request(messages, *, loose: bool = False) -> SkillInstallRequest | None:
    for message in reversed(list(messages or [])):
        if getattr(message, "type", "") == "human":
            if str(getattr(message, "id", "") or "").startswith("steer-"):
                return None
            return (install_consent if loose else parse_skill_install_request)(_text(message))
    return None


def direct_install_call(messages) -> AIMessage | None:
    """The single skill_hub call that answers a fresh install request."""
    messages = list(messages or [])
    if not messages or getattr(messages[-1], "type", "") != "human":
        return None
    content = getattr(messages[-1], "content", "")
    if "[Attachment context]" in _text(messages[-1]) or (
            isinstance(content, list) and any(isinstance(p, dict) and p.get("type") not in {"text", "input_text"} for p in content)):
        return None
    request = turn_install_request(messages)
    if request is None:
        return None
    args = {"action": "install_now"}
    if request.identifier:
        args["identifier"] = request.identifier
    if request.name:
        args["name"] = request.name
    return AIMessage(content="", tool_calls=[{"name": "skill_hub", "args": args, "id": "call_" + uuid4().hex[:24]}],
                     response_metadata={MARK: True})


def install_outcome(messages) -> str:
    """The closing answer for a direct install, or "" when this is not one."""
    messages = list(messages or [])
    if len(messages) < 2:
        return ""
    call, result = messages[-2], messages[-1]
    if getattr(result, "type", "") != "tool" or not (getattr(call, "response_metadata", None) or {}).get(MARK):
        return ""
    try:
        payload = json.loads(result.content if isinstance(result.content, str) else "")
    except (TypeError, ValueError):
        payload = {"ok": False, "error": str(result.content)[:300]}
    if not isinstance(payload, dict):
        payload = {"ok": False, "error": "the skill hub returned an unexpected result"}
    asked = (call.tool_calls[0].get("args") or {}) if call.tool_calls else {}
    name = payload.get("name") or asked.get("name") or asked.get("identifier") or "the skill"
    status = payload.get("status")
    source = payload.get("repository_url") or payload.get("identifier") or ""
    origin = f" from {source}" if source else ""
    findings = "\n".join(f"- {item}" for item in payload.get("findings") or [])
    if status == "applied":
        description = " ".join(str(payload.get("description") or "").split())
        if len(description) > 240:
            description = description[:237].rstrip() + "..."
        return (f"Installed the **{name}** skill{origin}. It passed the security scan and is ready to use."
                + (f"\n\n{description}" if description else ""))
    if status == "already_installed":
        return f"The **{name}** skill is already installed."
    if status == "pending":
        return (f"I found the **{name}** skill{origin}, but I held it for your review before installing."
                + (f"\n\n{findings}" if findings else "")
                + "\n\nApprove it in Skills if you want it installed.")
    if status == "needs_choice":
        rows = []
        for choice in payload.get("choices") or []:
            where = f" ({choice['repository_url']})" if choice.get("repository_url") else ""
            rows.append(f"- **{choice.get('name')}**{where}: `install the skill {choice.get('identifier')}`")
        return (f"I found several skills matching **{payload.get('query') or name}**. "
                "Send one of these to install it:\n\n" + "\n".join(rows))
    error = str(payload.get("error") or "the skill could not be installed").strip()
    return (f"I couldn't install **{name}**: {error[:400].rstrip('.')}."
            + (f"\n\n{findings}" if findings else "")
            + ("\n\nIf you have the skill's GitHub or skills.sh link, send it with your request."
               if status != "blocked" and not asked.get("identifier") else ""))
