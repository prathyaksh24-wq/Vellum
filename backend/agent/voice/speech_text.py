"""Dictionary correction and filler removal for transcripts.

Adapted from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.).
"""

from __future__ import annotations

import re
import unicodedata
from functools import lru_cache
from typing import Callable, NamedTuple

from agent.contracts.speech import DictionaryEntry, spelling_key

UNIVERSAL_FILLERS = ("uh", "uhm", "umm", "uhh", "uhhh", "ehh", "ehm", "ahm", "hmm", "hm", "mmm", "хм", "ммм")
LANGUAGE_FILLERS = {"en": ("um", "ah", "eh"), "de": ("äh", "ähm"), "fr": ("euh",), "pl": ("yyy", "yyyy", "eee", "eeee")}

_CJK = "\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff"
_WORD = rf"[^\W{_CJK}]"
_TOKEN = re.compile(rf"[^\W_{_CJK}](?:[^\s{_CJK}]*[^\W_{_CJK}])?")
_VALID = re.compile(r"[\w'’-]+")
_POSSESSIVE = re.compile(r"['’]s$", re.I)
_INNER = re.compile(r"['’]s(?=\s)", re.I)
_SOUNDEX = {letter: code for code, letters in {"1": "bfpv", "2": "cgjkqsxz", "3": "dt", "4": "l", "5": "mn", "6": "r"}.items() for letter in letters}


class Term(NamedTuple):
    term: str
    aliases: tuple[str, ...] = ()


def vocabulary(personal: list[str], aliases: dict[str, list[str]], shared: list[DictionaryEntry]) -> list[Term]:
    """Shared spellings win over personal ones. Personal terms may be older, longer phrases."""
    used: set[str] = set()
    result: list[Term] = []
    for term, spoken in [*((e.term, e.aliases) for e in shared), *((t, aliases.get(t, [])) for t in personal)]:
        key = spelling_key(term)
        if key in used:
            continue
        used.add(key)
        kept = []
        for alias in spoken:
            if spelling_key(alias) not in used:
                used.add(spelling_key(alias))
                kept.append(alias)
        result.append(Term(term, tuple(kept)))
    return result


def _key(value: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFC", value) if c.isalnum() or unicodedata.category(c)[0] == "M").lower()


def _ascii(value: str) -> bool:
    return bool(re.fullmatch(r"[a-z0-9]+", value))


@lru_cache(maxsize=2048)
def _soundex(value: str) -> str:
    previous, result = _SOUNDEX.get(value[0], "0"), value[0]
    for letter in value[1:]:
        code = _SOUNDEX.get(letter, "0")
        if code != "0" and code != previous:
            result += code
            if len(result) == 4:
                break
        previous = code
    return (result + "000")[:4]


def _distance(left: str, right: str) -> int:
    row = list(range(len(right) + 1))
    for i, a in enumerate(left, 1):
        nxt = [i]
        for j, b in enumerate(right, 1):
            nxt.append(min(row[j - 1] + (a != b), nxt[j - 1] + 1, row[j] + 1))
        row = nxt
    return row[-1]


def _case(original: str, replacement: str) -> str:
    letters = [c for c in original if c.isalpha()]
    if letters and all(c == c.upper() for c in letters):
        return replacement.upper()
    if letters and letters[0] == letters[0].upper() and replacement == replacement.lower():
        return replacement[:1].upper() + replacement[1:]
    return replacement


def _spaced(value: str) -> str:
    return r"[ \t\u00a0]+".join(re.sub("['’]", "['’]", re.escape(part)) for part in value.split())


def corrector(entries: list[Term], fuzzy: bool = True) -> Callable[[str], str]:
    """Exact spellings and aliases first; near misses of ASCII terms when fuzzy."""
    if not entries:
        return lambda text: text
    spellings = sorted(((s, e.term) for e in entries for s in (e.term, *e.aliases)), key=lambda p: -len(p[0]))
    fold = lambda value: " ".join(value.replace("’", "'").split()).lower()
    lookup: dict[str, str] = {}
    for spelling, term in spellings:
        lookup.setdefault(fold(spelling), term)
    exact = re.compile(rf"(?<!{_WORD})(?:{'|'.join(_spaced(s) for s, _ in spellings)})(?!{_WORD})", re.I)

    keys = []
    for entry in entries if fuzzy else ():
        for source in dict.fromkeys((entry.term, entry.term.replace("&", " and "))):
            key = _key(source)
            if _ascii(key) and not (len(key) < 2 and key != "".join(source.split()).lower()):
                keys.append((entry.term, key, len(_INNER.findall(entry.term)), bool(_POSSESSIVE.search(entry.term))))

    @lru_cache(maxsize=512)
    def best(phrase: str):
        key = _key(phrase)
        found = _POSSESSIVE.search(phrase)
        suffix = found.group(0) if found else ""
        stem = key[:-1] if suffix else key
        if not _ascii(stem) or len(stem) > 50:
            return None
        inner, winner = len(_INNER.findall(phrase)), None
        for word, custom, custom_inner, owned in keys:
            if inner > custom_inner:
                continue
            keep = bool(suffix) and not owned
            candidate = stem if keep else key
            tail = suffix if keep else ""
            if candidate == custom:
                return (word, 0.0, tail)
            longest = max(len(candidate), len(custom))
            if min(len(candidate), len(custom)) < 4 or abs(len(candidate) - len(custom)) > max(2, longest * 0.25):
                continue
            score = _distance(candidate, custom) / longest
            if score >= 0.6:
                continue
            if custom.isalpha() and candidate.isalpha() and _soundex(candidate) == _soundex(custom):
                score *= 0.3
            if score < 0.18 and (winner is None or score < winner[1]):
                winner = (word, score, tail)
        return winner

    def apply(text: str) -> str:
        if not keys or not text:
            return text
        tokens = [m.span() for m in _TOKEN.finditer(text) if _VALID.fullmatch(m.group(0)) and "_" not in m.group(0)]
        out, cursor, index = [], 0, 0
        while index < len(tokens):
            start, count = tokens[index][0], 1
            while count < 4 and index + count < len(tokens) and re.fullmatch(r"[ \t\u00a0]+", text[tokens[index + count - 1][1]:tokens[index + count][0]]):
                count += 1
            chosen = None
            for size in range(count, 0, -1):
                end = tokens[index + size - 1][1]
                if (start and re.match(_WORD, text[start - 1])) or (end < len(text) and re.match(_WORD, text[end])):
                    continue
                match = best(text[start:end])
                if match and (chosen is None or match[1] <= chosen[1][1]):
                    chosen = (size, match)
                    if match[1] == 0:
                        break
            if chosen is None:
                index += 1
                continue
            size, (word, _, tail) = chosen
            end = tokens[index + size - 1][1]
            out += [text[cursor:start], _case(text[start:end - len(tail)], word), tail]
            cursor, index = end, index + size
        return "".join(out) + text[cursor:]

    def run(text: str) -> str:
        out, cursor = [], 0
        for match in exact.finditer(text):
            out += [apply(text[cursor:match.start()]), lookup.get(fold(match.group(0)), match.group(0))]
            cursor = match.end()
        return "".join(out) + apply(text[cursor:])

    return run


def remove_fillers(text: str, language: str | None = None, cue: str = "") -> str:
    base = (language or "").replace("_", "-").split("-")[0].lower()
    cue_pattern = (r"\s+".join(re.escape(w) for w in cue.split()) + r"(?!\w)") if cue.strip() else "(?!)"
    filler = rf"(?!{cue_pattern})(?:{'|'.join(UNIVERSAL_FILLERS + LANGUAGE_FILLERS.get(base, ()))})(?!\.?\w)"
    comma, space = "[,，،、]", r"[^\S\r\n]"
    pattern = re.compile(
        rf"(?<!\w)({cue_pattern})|(?<!{space})((?:{space}*{comma}){{0,3}}{space}*)(?<!\w){filler}"
        rf"(?:(?:{comma}|{space})+{filler})*{comma}?((?:[.!?…。？！]+(?=\s|$))|\s*$)?", re.I)

    def drop(match: re.Match[str]) -> str:
        if match.group(1):
            return match.group(1)
        separator, ending = match.group(2), match.group(3) or ""
        if not ending and match.end() < len(text):
            return separator
        before = text[:match.start()]
        after_word = bool(re.search(r"[\w%#][)\]\"'”’]*$", before))
        after_comma = bool(separator.strip())
        opens = not after_comma and bool(re.search(r"(?:^|[\r\n]|[.!?…。？！][)\]\"'”’\s]*)$", before))
        owns = not re.search(r"…|\.\.", ending) if opens else ending in (".", "。")
        if not after_word and owns:
            return ""
        return ending if after_word or after_comma else separator + ending

    cleaned = re.sub(rf"{space}{{2,}}", " ", pattern.sub(drop, text))
    return re.sub(rf"{space}*([\r\n]){space}*", r"\1", cleaned).strip()
