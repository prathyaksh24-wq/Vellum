"""Repair the argument shapes models commonly send, before a tool runs.

Smaller and free models often wrap a tool's real arguments one level deeper
(``{"action": "create", "parameters": {"instructions": ...}}``) or repeat the
tool's own name as an argument. The tool then sees empty fields and fails the
same way on every retry. This flattens those envelopes against the tool's own
schema, so it only moves keys the schema does not already declare.
"""

from __future__ import annotations

from typing import Any

ENVELOPE_KEYS = ("parameters", "params", "arguments", "args", "input", "kwargs", "payload", "fields", "data")
TOOL_NAME_KEYS = ("tool_name", "tool", "function", "function_name")


def _schema_fields(tool: Any) -> set[str]:
    try:
        fields = getattr(tool, "args", None)
        if isinstance(fields, dict):
            return set(fields)
    except Exception:
        pass
    return set()


def repair_tool_args(tool: Any, arguments: Any, *, depth: int = 0) -> Any:
    """Return ``arguments`` with wrapper envelopes flattened for ``tool``."""
    if not isinstance(arguments, dict) or tool is None or depth > 3:
        return arguments
    fields = _schema_fields(tool)
    if not fields:
        return arguments
    tool_name = str(getattr(tool, "name", "") or "")
    outer = dict(arguments)
    nested: dict[str, Any] = {}
    for key in ENVELOPE_KEYS:
        value = outer.get(key)
        if key not in fields and isinstance(value, dict):
            nested.update(outer.pop(key))
    for key in TOOL_NAME_KEYS:
        if key not in fields and outer.get(key) == tool_name:
            outer.pop(key)
    if not nested:
        return outer
    if outer.get("name") == tool_name and "name" in nested:
        outer.pop("name")
    elif outer.get("name") == tool_name and "name" in fields:
        # The model put the tool's own name in a real ``name`` field.
        outer.pop("name")
    merged = {**outer, **nested}
    return repair_tool_args(tool, merged, depth=depth + 1)


_EMPTY_STRINGS = {"none", "null", "undefined", "nil"}


def _accepts(spec: Any, kind: str) -> bool:
    if not isinstance(spec, dict):
        return False
    if spec.get("type") == kind:
        return True
    return any(_accepts(option, kind) for option in spec.get("anyOf", []) or spec.get("oneOf", []) or [])


def coerce_tool_args(tool: Any, arguments: Any) -> Any:
    """Fix value types models get wrong: ``"None"`` for an omitted field, a string for a list.

    Runs after :func:`repair_tool_args`. Only touches fields the tool declares.
    """
    if not isinstance(arguments, dict) or tool is None:
        return arguments
    try:
        specs = getattr(tool, "args", None)
    except Exception:
        specs = None
    if not isinstance(specs, dict):
        return arguments
    fixed = dict(arguments)
    for key, value in arguments.items():
        spec = specs.get(key)
        if spec is None:
            continue
        if isinstance(value, str) and value.strip().casefold() in _EMPTY_STRINGS and not _accepts(spec, "string"):
            fixed.pop(key)
            continue
        if isinstance(value, str) and _accepts(spec, "array") and not _accepts(spec, "string"):
            text = value.strip()
            if text.casefold() in _EMPTY_STRINGS or not text:
                fixed.pop(key)
                continue
            parsed = None
            if text.startswith("["):
                try:
                    import json

                    parsed = json.loads(text)
                except ValueError:
                    parsed = None
            fixed[key] = parsed if isinstance(parsed, list) else [text]
        elif isinstance(value, list) and _accepts(spec, "array"):
            fixed[key] = [item for item in value
                          if not (isinstance(item, str) and item.strip().casefold() in _EMPTY_STRINGS)]
    return fixed
