from __future__ import annotations

from dataclasses import dataclass
import re
from urllib.parse import unquote, urlparse


@dataclass(frozen=True)
class SkillIntakeTarget:
    kind: str
    value: str
    source: str | None = None


def resolve_skill_intake(value: str) -> SkillIntakeTarget:
    clean = value.strip()
    if not clean:
        raise ValueError("learn source is required")
    if clean.startswith(("skills-sh/", "skills.sh/")):
        return SkillIntakeTarget("marketplace", "skills-sh/" + clean.split("/", 1)[1].strip("/"), "skills-sh")
    if clean.startswith(("skillsmp/", "clawhub/", "official/")):
        return SkillIntakeTarget("marketplace", clean, clean.split("/", 1)[0])
    parsed = urlparse(clean)
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return SkillIntakeTarget("author", clean)
    host = parsed.hostname.casefold().removeprefix("www.")
    parts = [unquote(part) for part in parsed.path.split("/") if part]
    if host == "skills.sh" and len(parts) >= 3:
        return SkillIntakeTarget("marketplace", "skills-sh/" + "/".join(parts[:3]), "skills-sh")
    if host in {"clawhub.ai", "www.clawhub.ai"} and parts:
        slug = parts[-1]
        return SkillIntakeTarget("marketplace", f"clawhub/{slug}", "clawhub")
    return SkillIntakeTarget("author", clean)


def validate_skill_learn_input(value: str) -> str:
    """Reject malformed source values while retaining explicit procedure learning."""
    clean = value.strip()
    if clean.startswith(("skills-sh/", "skills.sh/", "skillsmp/", "clawhub/", "official/")):
        return clean
    parsed = urlparse(clean)
    if parsed.scheme or "://" in clean:
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or any(character.isspace() for character in clean)
        ):
            raise ValueError("Enter a valid public HTTP(S) skill URL")
        return clean
    if len(clean) < 12 or not any(character.isspace() for character in clean):
        raise ValueError("Enter a valid public skill URL or a meaningful procedure")
    return clean


_HUB_PREFIXES = ("github/", "skills-sh/", "skills.sh/", "skillsmp/", "clawhub/", "official/",
                 "claude-marketplace/", "lobehub/", "browse-sh/", "well-known:")
_REPO_PART = re.compile(r"^[A-Za-z0-9_.-]+$")


def normalize_hub_identifier(value: str) -> str:
    """Turn a pasted skill link or install command into the identifier the hub resolves.

    A GitHub repository without a skill path becomes ``github/owner/repo``; the
    installer then finds the skill inside that repository.
    """
    clean = str(value or "").strip().strip("`'\"").rstrip(".,;)")
    if not clean:
        return clean
    if clean.startswith("skills.sh/"):
        return "skills-sh/" + clean.split("/", 1)[1]
    if clean.startswith(_HUB_PREFIXES):
        return clean
    if " " in clean:
        from agent.app_actions.skill_install_commands import SkillInstallCommandError, skill_install_identifier
        try:
            found = skill_install_identifier(clean)
        except SkillInstallCommandError:
            found = None
        return found or clean
    parsed = urlparse(clean)
    if parsed.scheme in {"http", "https"} and parsed.hostname:
        host = parsed.hostname.casefold().removeprefix("www.")
        parts = [unquote(part) for part in parsed.path.split("/") if part]
        if host == "github.com" and len(parts) >= 2:
            owner, repo = parts[0], parts[1].removesuffix(".git")
            rest = parts[4:] if len(parts) >= 4 and parts[2] in {"tree", "blob"} else []
            if rest and rest[-1].casefold() == "skill.md":
                rest = rest[:-1]
            return "/".join(["github", owner, repo, *rest])
        if host == "raw.githubusercontent.com" and len(parts) >= 4 and parts[-1].casefold() == "skill.md":
            rest = parts[3:-1]
            if rest[:2] == ["refs", "heads"] or rest[:2] == ["refs", "tags"]:
                rest = rest[2:]
            return "/".join(["github", parts[0], parts[1], *rest])
        if host == "skills.sh" and len(parts) >= 3:
            return "skills-sh/" + "/".join(parts[:3])
        if host == "skills.sh" and len(parts) == 2:
            return "github/" + "/".join(parts)
        if host == "clawhub.ai" and parts:
            return f"clawhub/{parts[-1]}"
        return clean
    pieces = clean.split("/")
    if len(pieces) == 3 and all(_REPO_PART.match(piece) for piece in pieces):
        return "skills-sh/" + clean
    if len(pieces) == 2 and "@" in pieces[1]:
        repo, skill = pieces[1].split("@", 1)
        if all(_REPO_PART.match(piece) for piece in (pieces[0], repo, skill)):
            return f"skills-sh/{pieces[0]}/{repo}/{skill}"
    if len(pieces) == 2 and all(_REPO_PART.match(piece) for piece in pieces):
        return "github/" + clean
    return clean


@dataclass(frozen=True)
class SkillInstallRequest:
    """An explicit request to install one skill into Vellum."""
    name: str = ""
    identifier: str = ""
    loose: str = ""


_GREETINGS = {"please", "pls", "plz", "ok", "okay", "so", "now", "hey", "hi", "yo", "vellum", "just", "quickly"}
_LEADS = sorted((lead.split() for lead in [
    *(f"{modal} {you}" for modal in ("can", "could", "would", "will") for you in ("you", "u")),
    *(f"i {want} {you} to" for want in ("need", "want") for you in ("you", "u")),
    "i want to", "i need to", "i would like to", "i'd like to", "id like to", "i'd like you to", "id like you to",
    "help me to", "help me", "let's", "lets", "go ahead and", "try to", "please", "just",
]), key=len, reverse=True)
_FIND_FIRST = [lead.split() for lead in ("find and", "search and", "search for and", "look up and", "get and",
                                         "fetch and", "download and")]
_COMMAND_WORDS = {"please", "can", "could", "you", "run", "execute", "install", "add", "this", "the", "skill",
                  "for", "in", "into", "on", "to", "vellum", "me", "command"}
def _mask_hyphenated(text: str) -> str:
    """Replace hyphenated names such as frontend-design, so their parts are not read as words."""
    masked = []
    for token in text.split(" "):
        core = token.strip("()[]{}<>,.;:!?\"'`")
        parts = core.split("-")
        hyphenated = len(parts) > 1 and all(part and all(ch.isalnum() or ch == "_" for ch in part) for part in parts)
        masked.append("x" if hyphenated else token)
    return " ".join(masked)


def _install_lead(body: str) -> tuple[str, str] | None:
    """(verb, rest) of a request that opens by asking to install or add something."""
    words = body.split(" ")
    folded = [word.casefold() for word in words]
    index = 0
    while index < len(words) and folded[index].rstrip(",.!") in _GREETINGS:
        index += 1
    while index < len(words):
        lead = next((lead for lead in _LEADS if folded[index:index + len(lead)] == lead), None)
        if lead is None:
            break
        index += len(lead)
    first = next((lead for lead in _FIND_FIRST if folded[index:index + len(lead)] == lead), None)
    if first:
        index += len(first)
    if index + 1 >= len(words) or folded[index] not in {"install", "add"}:
        return None
    return folded[index], " ".join(words[index + 1:])
_URL = re.compile(r"https?://[^\s<>\"'`)\]]+", re.IGNORECASE)
_INSTALL_COMMAND = re.compile(r"(?:npx|bunx|pnpx|pnpm dlx|yarn dlx)\s+(?:-y\s+|--yes\s+)?(?:skills|clawhub)(?:@\S+)?\s+(?:add|install)\s+[^`\n]+", re.IGNORECASE)
_HUB_ID = re.compile(r"(?<![\w/])(?:github|skills-sh|skillsmp|clawhub)/[\w.@/-]+", re.IGNORECASE)
_DESTINATION = re.compile(
    r"\b(?:for|in|into|inside|on|to|within) (?:my |the |this )?(?:vellum|here|yourself|you|app|skills(?: folder| library)?)"
    r"(?: app)?\b| \b(?:please|now|for me|right now|here|asap|quickly)\b",
    re.IGNORECASE,
)
_NOT_DIRECT = re.compile(
    r"\b(?:approv\w*|confirm\w*|for review|to review|don'?t|do not|never|without|unless|if|whether|then|also|after|"
    r"before|uninstall|remove|delete|explain|how|why|what|"
    r"claude(?: code)?|codex|cursor|opencode|gemini cli|copilot|windsurf|plugin|plugins|marketplace|bundle|"
    r"and|or|but|that|which|for|to|in|into|on|inside|using|with|about|like|is|are|was)\b|[;,\n]",
    re.IGNORECASE,
)
_VAGUE = {"a", "an", "the", "this", "that", "it", "one", "new", "some", "any", "my", "your", "me", "another",
          "these", "those", "them", "all", "more", "same", "following", "above", "below", "first", "second",
          "last", "other", "next", "best", "good", "custom", "agent", "vellum", "skill", "skills", "named", "called"}


def _user_request_text(text: str) -> str:
    from agent.memory.quality import user_words
    raw = re.split(r"\n\n\[Vellum note, not written by the user", str(text or ""), maxsplit=1)[0]
    return user_words(raw)


def wants_skill_install(text: str) -> bool:
    """Whether a message is about installing a skill, however it is phrased."""
    clean = _user_request_text(text)
    if _INSTALL_COMMAND.search(clean):
        return True
    return bool(re.search(r"\b(?:install|add|import|get|find)\b", clean, re.I) and re.search(r"\bskills?\b", clean, re.I))


def install_consent(text: str) -> SkillInstallRequest | None:
    """What the user allowed to be installed in this turn, even when phrased loosely."""
    direct = parse_skill_install_request(text)
    if direct is not None:
        return direct
    clean = _user_request_text(text)
    if not clean or len(clean) > 600:
        return None
    if not re.search(r"\binstall\b", clean, re.I) or not re.search(r"\bskills?\b", clean, re.I):
        return None
    # Scheduled tasks, specialist hand-offs and other generated prompts are not the user asking.
    if clean.startswith("[") or "Latest user request:" in clean or clean.startswith("You are Vellum"):
        return None
    if re.search(r"\b(?:approv\w*|review and|for review|to review|confirm\w*|preview|don'?t|do not|never|not|no|"
                 r"without|unless|if|whether|should i|can i|how|what|why|which|where|when|uninstall|remove|delete|"
                 r"claude(?: code)?|codex|cursor|opencode|gemini cli|copilot|windsurf)\b",
                 _mask_hyphenated(_URL.sub(" ", clean)), re.I):
        return None
    return SkillInstallRequest(name="", identifier="", loose=clean)


def parse_skill_install_request(text: str) -> SkillInstallRequest | None:
    """The one skill a plain install request names, or None when the model should read it.

    Only a single, unconditional request with a named skill or a link qualifies.
    Questions about installing, reviews, compound requests and installs for other
    agents stay with the model.
    """
    clean = _user_request_text(text)
    if not clean or len(clean) > 400:
        return None
    command = _INSTALL_COMMAND.search(clean)
    if command:
        outside = (clean[:command.start()] + " " + clean[command.end():]).strip(" `:.!?,")
        if outside and not set(outside.casefold().replace(":", " ").split()) <= _COMMAND_WORDS:
            return None
        from agent.app_actions.skill_install_commands import SkillInstallCommandError, skill_install_identifier
        try:
            identifier = skill_install_identifier(command.group(0).strip().rstrip(".,;"))
        except SkillInstallCommandError:
            return None
        return SkillInstallRequest(identifier=identifier) if identifier else None

    body = clean.strip().rstrip(".!? ")
    lead = _install_lead(body)
    if lead is None:
        return None
    verb, rest = lead

    links = _URL.findall(rest) or _HUB_ID.findall(rest)
    if len(links) > 1:
        return None
    identifier = ""
    if links:
        link = links[0].rstrip(".,;")
        identifier = normalize_hub_identifier(link)
        if not identifier.startswith(_HUB_PREFIXES) and not urlparse(identifier).path.casefold().endswith("skill.md"):
            return None
        rest = " ".join(rest.replace(links[0], " ").split())
        rest = re.sub(r"\[[^\[\]]*\]\( ?\)", " ", rest)
        rest = " ".join(rest.split())
        rest = re.sub(r"\b(?:from|at|on|via|link|url|repo|repository|github)\b(?: ?:)?(?=$| (?:for|in|into|inside|on|to|please)\b)",
                      " ", rest, flags=re.I)
        rest = " ".join(rest.split())
    rest = " ".join(_DESTINATION.sub(" ", rest).split()).strip(" :,")
    if rest.casefold().endswith(" from"):
        rest = rest[:-5]
    if _NOT_DIRECT.search(_mask_hyphenated(rest)):
        return None
    if not re.search(r"(?<![\w-])skill(?![\w-])", rest, re.I):
        return None
    if re.search(r"(?<![\w-])skills(?![\w-])", rest, re.I):
        return None
    rest = re.sub(r" from (?:github|skills\.sh|clawhub|skillsmp|the marketplace|marketplace)$", "", rest, flags=re.I)
    # "REA (reverse-engineer-anything)": the spelled-out name in brackets is the one to search.
    alias = re.search(r"\( ?([A-Za-z0-9]+(?:-[A-Za-z0-9]+)+) ?\)", rest)
    if alias:
        rest = f"{alias.group(1)} skill"
    name = re.sub(r"(?<![\w-])(?:the|a|an|this|that|my|me|new|agent|skill|named|called|from|at)(?![\w-])", " ", rest, flags=re.I)
    name = " ".join(name.replace("`", " ").replace('"', " ").replace("'", " ").split()).strip(" :,-")
    words = name.split()
    if words and all(word.casefold() in _VAGUE for word in words):
        name, words = "", []
    if name and (len(words) > 4 or not re.fullmatch(r"[A-Za-z0-9][\w./@ -]*", name)):
        return None
    if name and "/" in name and not identifier:
        identifier, name = normalize_hub_identifier(name), ""
        if not identifier.startswith(_HUB_PREFIXES):
            return None
    if identifier:
        return SkillInstallRequest(name=name, identifier=identifier)
    if not name:
        return None
    # "add the x skill" is ambiguous unless it says where it goes.
    if verb == "add" and not re.search(r"\bvellum\b", body, re.I):
        return None
    return SkillInstallRequest(name=name)
