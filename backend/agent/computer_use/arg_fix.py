"""Turn the agent-desktop argument mistakes models make into the CLI's real syntax.

Each fix maps an unambiguous wrong form onto the documented one, so the first
call works instead of failing with INVALID_ARGS and burning a retry:

* ``"--title ChatGPT"`` as one list item  -> ``["--title", "ChatGPT"]``
* ``click --ref @s1:e4``                  -> ``click @s1:e4`` (refs are positional)
* ``focus-window ChatGPT``                -> ``focus-window --title ChatGPT``
* ``find "New chat"``                     -> ``find --name "New chat"``
* ``press --key ctrl+n``                  -> ``press ctrl+n``
* ``set-value @e4 --value Hi``            -> ``set-value @e4 Hi`` (also ``type --text``)
* ``wait --ms 3000`` / ``--seconds 3``    -> ``wait 3000``
* ``"None"`` / ``"null"`` items           -> dropped
"""

from __future__ import annotations

import shlex

_EMPTY = {"none", "null", "undefined", "nil", ""}
# Commands that take no positional argument; a bare word names what to target.
_POSITIONAL_TO_FLAG = {"focus-window": "--title", "find": "--name", "list-windows": "--app"}
# Commands whose first positional is a ref or key combo that models wrap in a flag.
_FLAG_TO_POSITIONAL = {"--ref": None, "--element": None, "--target": None, "--key": "press",
                       "--keys": "press", "--combo": "press"}


def _split(item: str) -> list[str]:
    if item.startswith("-") and " " in item.strip():
        try:
            return shlex.split(item, posix=True)
        except ValueError:
            return item.split()
    return [item]


def _take(items: list[str], flags: set[str], taken: list[str]) -> list[str]:
    """Move the values of these invented flags into ``taken``."""
    rest, index = [], 0
    while index < len(items):
        flag, separator, inline = items[index].partition("=")
        if flag in flags and (separator or index + 1 < len(items)):
            taken.append(inline if separator else items[index + 1])
            index += 1 if separator else 2
            continue
        rest.append(items[index])
        index += 1
    return rest


def normalize_args(command: str, args) -> list[str]:
    if args is None:
        return []
    if isinstance(args, str):
        try:
            items = shlex.split(args, posix=True)
        except ValueError:
            items = args.split()
    else:
        items = []
        for item in args:
            items.extend(_split(str(item)))
    items = [item for item in items if item.strip().casefold() not in _EMPTY]

    trailing: list[str] = []
    if command in {"set-value", "type"}:
        items = _take(items, {"--value", "--text", "--content"}, trailing)
    elif command == "wait":
        items = _take(items, {"--ms", "--milliseconds", "--duration", "--time", "--delay"}, trailing)
        seconds: list[str] = []
        items = _take(items, {"--seconds", "--secs", "--s"}, seconds)
        try:
            trailing += [str(int(float(value) * 1000)) for value in seconds]
        except ValueError:
            trailing += seconds

    out: list[str] = []
    index = 0
    while index < len(items):
        item = items[index]
        flag, _, inline = item.partition("=")
        if flag in _FLAG_TO_POSITIONAL and (_FLAG_TO_POSITIONAL[flag] in (None, command)):
            value = inline if inline else (items[index + 1] if index + 1 < len(items) else "")
            index += 1 if inline else 2
            if value:
                out.insert(0, value)
            continue
        out.append(item)
        index += 1

    out += trailing
    flag = _POSITIONAL_TO_FLAG.get(command)
    if flag:
        words, rest, skip = [], [], False
        for item in out:
            if skip:
                rest.append(item)
                skip = False
            elif item.startswith("-"):
                rest.append(item)
                skip = "=" not in item and item not in {"-v", "--verbose", "--debug"}
            else:
                words.append(item)
        if words:
            out = [flag, " ".join(words), *rest]
    return out
