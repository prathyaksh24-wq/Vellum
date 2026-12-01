"""Keys for AI providers and other services (Settings › AI › Other services), after OpenMausBot (Apache-2.0).

Keys are saved through the confirmation-bound ``provider.credential.configure`` App Action into the
workspace ``.env`` like every provider key. This module knows which keys exist, whether each is set, and
checks a saved key against its own provider (a read-only "who am I / list models" call). A key's value is
never returned, logged or stored anywhere else; only "set", "works", "rejected" or "unreachable" leave here.
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

_LOG = logging.getLogger(__name__)

# Keys Vellum didn't already know as model-provider keys (those live in providers.PROVIDER_KEY_ENV).
SERVICE_KEY_ENV: dict[str, str] = {
    "mistral": "MISTRAL_API_KEY", "cerebras": "CEREBRAS_API_KEY", "groq": "GROQ_API_KEY", "deepseek": "DEEPSEEK_API_KEY",
    "lm_studio": "LM_STUDIO_BASE_URL", "openai_compatible": "OPENAI_COMPATIBLE_BASE_URL",
    "elevenlabs": "ELEVENLABS_API_KEY", "fish_audio": "FISH_AUDIO_API_KEY", "gemini": "GEMINI_API_KEY",
    "onepassword": "OP_SERVICE_ACCOUNT_TOKEN", "composio": "COMPOSIO_API_KEY", "postiz": "POSTIZ_API_KEY",
    "openrouter_helper": "OPENROUTER_HELPER_API_KEY", "openai_images": "OPENAI_IMAGES_API_KEY",
}

# OpenMausBot's sections, in order: (id, title, purpose).
SECTIONS = [
    ("ai", "AI providers", "Keys for the models your bots run on."),
    ("servers", "Your own model servers", "LM Studio and servers that speak the OpenAI API."),
    ("voice", "Voice and calls", "Voices for spoken replies and live calls."),
    ("computers", "Computers and browser", "Cloud desktops, your own server and website logins."),
    ("apps", "Apps and tools", "Connected apps and research."),
    ("helpers", "Helpers and pictures", "Small models that sort things for your bots, and avatar pictures."),
]

_BEARER = "bearer"
# id, section, label, purpose, logo, kind ("key" | "url" | "none" | "elsewhere"), check: (url, auth) or None, where
CATALOG: list[dict[str, Any]] = [dict(zip(("id", "section", "label", "purpose", "logo", "kind", "check", "where"), row)) for row in [
    ("openai", "ai", "OpenAI API key", "OpenAI models, reply readout and live calls", "openai.svg", "key", ("https://api.openai.com/v1/models", _BEARER), None),
    ("anthropic", "ai", "Anthropic API key", "Claude models, billed per token", "claude-color.svg", "key", ("https://api.anthropic.com/v1/models", "anthropic"), None),
    ("xai", "ai", "xAI API key", "Grok models and xAI pictures", "grok.svg", "key", ("https://api.x.ai/v1/models", _BEARER), None),
    ("openrouter", "ai", "OpenRouter API key", "Hundreds of models through one key", "openrouter-color.svg", "key", ("https://openrouter.ai/api/v1/key", _BEARER), None),
    ("mistral", "ai", "Mistral API key", "Models served by Mistral AI", "mistral-color.svg", "key", ("https://api.mistral.ai/v1/models", _BEARER), None),
    ("cerebras", "ai", "Cerebras API key", "Open models on very fast chips", None, "key", ("https://api.cerebras.ai/v1/models", _BEARER), None),
    ("groq", "ai", "Groq API key", "Open models served fast by Groq", "groq-color.svg", "key", ("https://api.groq.com/openai/v1/models", _BEARER), None),
    ("deepseek", "ai", "DeepSeek API key", "DeepSeek Harness", "deepseek-color.svg", "key", ("https://api.deepseek.com/models", _BEARER), None),
    ("kimi", "ai", "Kimi API key", "Kimi models from Moonshot AI", "kimi-color.svg", "key", ("https://api.moonshot.ai/v1/models", _BEARER), None),
    ("opencode", "ai", "OpenCode API key", "OpenCode Zen and Go", "opencode.svg", "key", None, None),
    ("lm_studio", "servers", "LM Studio address", "Models from the LM Studio app", "lm-studio-color.svg", "url", ("{value}/v1/models", None), None),
    ("ollama", "servers", "Ollama", "Models you run with Ollama, on this computer or your network. No key needed.", "ollama-color.svg", "none", None, None),
    ("openai_compatible", "servers", "Server address", "Ollama, Together or any server that speaks the OpenAI API", None, "url", ("{value}/models", None), None),
    ("elevenlabs", "voice", "ElevenLabs API key", "Voices for spoken replies and calls", None, "key", ("https://api.elevenlabs.io/v1/user", "xi"), None),
    ("fish_audio", "voice", "Fish Audio API key", "Fish Audio voices for spoken replies and calls", None, "key", None, None),
    ("gemini", "voice", "Gemini API key", "Gemini voices for spoken replies, voice notes and calls; also Gemini pictures", "gemini-color.svg", "key",
     ("https://generativelanguage.googleapis.com/v1beta/models", "google"), None),
    ("desktops", "computers", "Cloud desktops", "Cloud desktops your bots can use", None, "elsewhere", None, "desktops"),
    ("server", "computers", "Your own server", "Your own Linux server, reached over SSH", None, "elsewhere", None, "devices"),
    ("onepassword", "computers", "1Password service account token", "Website logins your bots can use", None, "key", None, None),
    ("composio", "apps", "Composio project key", "Gmail, Slack, GitHub and more through your own Composio project", None, "key", None, None),
    ("postiz", "apps", "Postiz API key", "Draft, schedule and publish social posts", None, "key", None, None),
    ("openrouter_helper", "helpers", "OpenRouter key for decisions", "Fast decisions through OpenRouter", "openrouter-color.svg", "key", ("https://openrouter.ai/api/v1/key", _BEARER), None),
    ("openai_images", "helpers", "OpenAI key for pictures", "Pictures for your bots' avatars", "openai.svg", "key", ("https://api.openai.com/v1/models", _BEARER), None),
]]
_BY_ID = {entry["id"]: entry for entry in CATALOG}
_lock = threading.Lock()


def credential_env() -> dict[str, str]:
    """Every key the credential action may save: model-provider keys plus the service keys above."""
    from agent.llm.providers import PROVIDER_KEY_ENV
    return {**PROVIDER_KEY_ENV, **SERVICE_KEY_ENV}


def _workspace() -> Path:
    from agent.desktop_runtime import workspace_root
    return workspace_root()


def _env_file_values() -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        for line in (_workspace() / ".env").read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, _, value = line.partition("=")
                values[key.strip()] = value.strip().strip('"').strip("'")
    except OSError:
        pass
    return values


def _value(entry_id: str) -> str:
    env = credential_env().get(entry_id)
    if not env:
        return ""
    return (os.environ.get(env) or _env_file_values().get(env) or "").strip()


def _status_file() -> Path:
    return _workspace() / "data" / "llm" / "key_checks.json"


def _checks() -> dict[str, Any]:
    try:
        return json.loads(_status_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save_check(entry_id: str, result: dict[str, Any] | None) -> None:
    with _lock:
        data = _checks()
        if result is None:
            data.pop(entry_id, None)
        else:
            data[entry_id] = result
        _status_file().parent.mkdir(parents=True, exist_ok=True)
        _status_file().write_text(json.dumps(data, indent=2), encoding="utf-8")


def listing() -> dict[str, Any]:
    checks = _checks()
    rows = []
    for entry in CATALOG:
        configured = bool(_value(entry["id"])) if entry["kind"] in ("key", "url") else False
        check = checks.get(entry["id"]) if configured else None
        rows.append({k: entry[k] for k in ("id", "section", "label", "purpose", "logo", "kind", "where")} |
                    {"configured": configured, "checkable": bool(entry["check"]), "check": check})
    return {"sections": [{"id": s, "title": t, "purpose": p} for s, t, p in SECTIONS], "keys": rows}


def _request(url: str, headers: dict[str, str]) -> int:
    request = urllib.request.Request(url, headers={"User-Agent": "Vellum", **headers})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:  # noqa: S310 — each provider's own https API
            return response.status
    except urllib.error.HTTPError as exc:
        return exc.code


def check(entry_id: str, *, request: Callable[[str, dict[str, str]], int] = _request, now: Callable[[], float] = time.time) -> dict[str, Any]:
    """Check a saved key with a read-only call to its own provider."""
    entry = _BY_ID.get(entry_id)
    if not entry:
        raise KeyError(entry_id)
    value = _value(entry_id)
    if not value:
        _save_check(entry_id, None)
        return {"id": entry_id, "configured": False, "check": None}
    if not entry["check"]:
        result = {"state": "saved", "checked_at": now()}
    else:
        url, auth = entry["check"]
        url = url.replace("{value}", value.rstrip("/")) if "{value}" in url else url
        headers = {"bearer": {"Authorization": f"Bearer {value}"}, "anthropic": {"x-api-key": value, "anthropic-version": "2023-06-01"},
                   "xi": {"xi-api-key": value}, "google": {"x-goog-api-key": value}}.get(auth or "", {})
        try:
            code = request(url, headers)
            state = "works" if 200 <= code < 300 else "rejected" if code in (401, 403) else "unreachable"
        except (OSError, ValueError):
            state = "unreachable"
        result = {"state": state, "checked_at": now()}
        _LOG.info("Checked the %s key: %s", entry["label"], state)
    _save_check(entry_id, result)
    return {"id": entry_id, "configured": True, "check": result}
