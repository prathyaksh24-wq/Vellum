"""Argument errors a model can fix in one step, and harmless slips fixed for it.

"Arguments do not match the published schema" left a small local model
retrying the same empty call until the turn stopped. The error now says what is
missing, what each field takes, and shows a call to copy. Slips with only one
possible meaning ("5" for 5, an object sent as JSON text) are corrected first.
"""
from __future__ import annotations

from copy import deepcopy
import json
import re
from typing import Any

from jsonschema import Draft202012Validator

MAX_FIELDS = 14


def _resolve(node: Any, root: dict) -> dict:
    """Follow local references and "this or null" wrappers."""
    for _ in range(8):
        if not isinstance(node, dict):
            return {}
        ref = node.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/"):
            target: Any = root
            for part in ref[2:].split("/"):
                target = target.get(part, {}) if isinstance(target, dict) else {}
            node = {**(target if isinstance(target, dict) else {}), **{k: v for k, v in node.items() if k != "$ref"}}
            continue
        options = [item for key in ("anyOf", "oneOf") for item in node.get(key) or []
                   if isinstance(item, dict) and (item.get("type") or item.get("$ref")) and item.get("type") != "null"]
        if not node.get("type") and len(options) == 1:
            node = {**options[0], **{k: v for k, v in node.items() if k not in {"anyOf", "oneOf"}}}
            continue
        break
    return node


def _kind(node: dict, root: dict, depth: int = 0) -> str:
    node = _resolve(node, root)
    if node.get("enum"):
        return "one of " + ", ".join(json.dumps(value) for value in node["enum"][:8])
    kind = node.get("type")
    if isinstance(kind, list):
        kind = "/".join(str(value) for value in kind if value != "null")
    if kind == "array":
        return "list of " + (_kind(node.get("items") or {}, root, depth + 1) or "values")
    if kind == "object" and node.get("properties") and depth < 3:
        required = node.get("required") or []
        inner = [f"{name}: {_kind(value, root, depth + 1)}" + ("" if name in required else ", optional")
                 for name, value in list(node["properties"].items())[:8]]
        return "object {" + "; ".join(inner) + "}"
    return str(kind or "value")


def _sample(node: dict, root: dict, name: str, depth: int = 0) -> Any:
    node = _resolve(node, root)
    if node.get("enum"):
        return node["enum"][0]
    kind = node.get("type")
    kind = next((value for value in kind if value != "null"), None) if isinstance(kind, list) else kind
    if kind == "object":
        if depth > 3:
            return {}
        return {key: _sample((node.get("properties") or {}).get(key) or {}, root, key, depth + 1)
                for key in node.get("required") or []}
    if kind == "array":
        return [_sample(node.get("items") or {}, root, name, depth + 1)]
    if kind in {"number", "integer"}:
        return f"<{name} as a number>"
    if kind == "boolean":
        return True
    return f"<{name}>"


def alternatives(schema: dict) -> list[list[str]]:
    """Groups of fields of which one group must be given ("addressId", or both coordinates)."""
    return [list(item["required"]) for key in ("anyOf", "oneOf") for item in schema.get(key) or []
            if isinstance(item, dict) and item.get("required")]


def call_help(schema: dict[str, Any] | None) -> str:
    """The fields of one tool, short enough to read and complete enough to call it."""
    schema = schema or {}
    properties, required = schema.get("properties") or {}, list(schema.get("required") or [])
    groups = alternatives(schema)
    first = list(dict.fromkeys([*required, *(name for group in groups for name in group)]))
    lines = []
    for name in [*first, *(name for name in properties if name not in first)][:MAX_FIELDS]:
        node = _resolve(properties.get(name) or {}, schema)
        about = " ".join(str(node.get("description") or "").split())[:220 if name in first else 80]
        lines.append(f"{name} ({'REQUIRED, ' if name in required else ''}{_kind(node, schema)})" + (f": {about}" if about else ""))
    text = " Fields: " + " | ".join(lines) + "." if lines else " It takes no fields."
    if groups:
        text += " Also REQUIRED, one of: " + " OR ".join(" + ".join(group) for group in groups) + "."
    if "latitude" in text and "longitude" in text:
        text += (" For latitude and longitude, work out the approximate coordinates of the place yourself; "
                 "never ask the user for numbers.")
    sample = {name: _sample(properties.get(name) or {}, schema, name)
              for name in dict.fromkeys([*required, *(groups[0] if groups else [])])}
    return text + " Example arguments: " + json.dumps(sample, ensure_ascii=False)[:700] + "."


def schema_mismatch(provider: str, schema: dict[str, Any] | None, error: Any) -> str:
    schema = schema or {}
    missing_group = getattr(error, "validator", "") in {"anyOf", "oneOf"} and not list(getattr(error, "absolute_path", ()))
    reason = "" if missing_group else " ".join(str(getattr(error, "message", "") or error or "").split())[:200]
    if missing_group:
        reason = "one required choice is missing"
    where = ".".join(str(part) for part in getattr(error, "absolute_path", ()) or ())
    return (f"Arguments do not match {provider}'s published schema" + (f": {where + ': ' if where else ''}{reason}" if reason else "")
            + "." + call_help(schema) +
            " Nothing ran. Call it again now with these fields filled in from the conversation and earlier results; "
            "ask the user only for something you cannot know.")


def where_ids_come_from(tools: list[dict[str, Any]], name: str, arguments: dict[str, Any]) -> str:
    """Name the read that supplies a missing ID ("addressId" comes from get_addresses)."""
    schema = next((item.get("input_schema") for item in tools if item.get("name") == name), None) or {}
    wanted = [*(schema.get("required") or []), *(field for group in alternatives(schema) for field in group)]
    prefix = name.split("__", 1)[0] + "__" if "__" in name else ""
    found = []
    for field in dict.fromkeys(wanted):
        if field in arguments or not re.search(r"(?:_id|Id|ID)$", field):
            continue
        stem = re.sub(r"(?:_id|Id|ID)$", "", field).casefold()[:6]
        source = next((item["name"] for item in tools if item.get("read_only") and item["name"].startswith(prefix)
                       and stem in item["name"].casefold() and re.search(r"get|list|search|find", item["name"])
                       and field not in ((item.get("input_schema") or {}).get("required") or [])), "")
        if source and source != name:
            found.append(f"{field} comes from {source}")
    return (" " + "; ".join(found) + ": call that first, then this again. When only looking, use its first or default "
            "result instead of asking the user.") if found else ""


def _repaired(value: Any, node: Any, root: dict) -> Any:
    node = _resolve(node, root)
    kinds = node.get("type")
    kinds = set(kinds if isinstance(kinds, list) else [kinds] if kinds else [])
    if isinstance(value, str) and kinds and "string" not in kinds:
        text = value.strip()
        try:
            parsed = json.loads(text)
        except ValueError:
            parsed = {"true": True, "false": False}.get(text.casefold(), value)
        # "5" may become 5 and '{"a":1}' an object, never anything unasked for.
        if ((isinstance(parsed, dict) and "object" in kinds) or (isinstance(parsed, list) and "array" in kinds)
                or (isinstance(parsed, bool) and "boolean" in kinds)
                or (isinstance(parsed, (int, float)) and not isinstance(parsed, bool) and kinds & {"number", "integer"})):
            value = parsed
    if isinstance(value, dict) and node.get("properties"):
        required = node.get("required") or []
        value = {key: _repaired(item, node["properties"][key], root) if key in node["properties"] else item
                 for key, item in value.items()
                 if not (item is None and key in node["properties"] and key not in required)}
    elif kinds == {"array"}:
        if not isinstance(value, list) and value is not None:
            value = [value]
        if isinstance(value, list):
            value = [_repaired(item, node.get("items") or {}, root) for item in value]
    elif (kinds == {"string"} and isinstance(value, (int, float)) and not isinstance(value, bool)):
        value = str(value)
    return value


def repair_arguments(schema: dict[str, Any] | None, arguments: dict[str, Any]) -> dict[str, Any]:
    """``arguments`` with unmistakable slips fixed; unchanged if already valid or
    if fixing does not make them valid."""
    try:
        check = Draft202012Validator(schema or {})
        if check.is_valid(arguments):
            return arguments
        fixed = _repaired(deepcopy(arguments), schema or {}, schema or {})
        return fixed if isinstance(fixed, dict) and check.is_valid(fixed) else arguments
    except Exception:  # noqa: BLE001 - an odd schema is reported by the normal check
        return arguments


def repair_call(tools: list[dict[str, Any]], name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    tool = next((item for item in tools if item.get("name") == name), None)
    inner = arguments.get("arguments") if len(arguments) == 1 else None
    if tool and isinstance(inner, dict) and "arguments" not in ((tool.get("input_schema") or {}).get("properties") or {}):
        arguments = inner
    arguments = _real_line_breaks(arguments)
    return repair_arguments(tool.get("input_schema"), arguments) if tool else arguments


_TEXT_FIELDS = {"content", "text", "message", "markdown", "body", "new_str", "description"}


def _real_line_breaks(value: Any, field: str = "") -> Any:
    """A small model types backslash-n for a new line, which then shows up on the page."""
    if isinstance(value, dict):
        return {key: _real_line_breaks(item, key) for key, item in value.items()}
    if isinstance(value, list):
        return [_real_line_breaks(item, field) for item in value]
    if isinstance(value, str) and field in _TEXT_FIELDS and "\n" not in value and re.search(
            r"^\\n|\\n(?:\\n|[-*#\s]|$)", value):
        return value.replace("\\n", "\n")
    return value
