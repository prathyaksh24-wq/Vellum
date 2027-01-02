"""AI accounts Vellum can answer with through their own apps on this computer (Claude, Codex, ACP agents).
Sign-in tokens and secret values never enter this contract."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class DeviceInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str
    kind: Literal["laptop", "desktop", "server"] = "desktop"
    platform: str = ""


class EffortOption(BaseModel):
    id: str
    label: str


class AccountModel(BaseModel):
    """One model as the settings page lists it. ``slug`` is the provider's own name for it."""
    id: str
    slug: str
    name: str
    description: str = ""
    efforts: list[EffortOption] = Field(default_factory=list)
    default_effort: str = ""
    is_default: bool = False
    legacy: bool = False
    custom: bool = False
    hidden: bool = False
    favorite: bool = False


class AccountAuth(BaseModel):
    status: Literal["authenticated", "unauthenticated", "unknown"] = "unknown"
    email: str = ""
    label: str = ""


class AccountEnvVar(BaseModel):
    """``value`` is empty for a sensitive variable: it stays in the system's credential store."""
    name: str
    value: str = ""
    sensitive: bool = False


class ConfigField(BaseModel):
    key: str
    label: str
    help: str = ""
    placeholder: str = ""
    options: list[EffortOption] = Field(default_factory=list)


class AccountInstance(BaseModel):
    id: str
    driver: str
    driver_name: str
    name: str
    icon: str = ""
    accent: str = ""
    enabled: bool = True
    default: bool = False
    installed: bool = False
    version: str = ""
    latest: str = ""
    update_available: bool = False
    status: Literal["ready", "warning", "error", "disabled", "checking"] = "checking"
    message: str = ""
    auth: AccountAuth = Field(default_factory=AccountAuth)
    can_sign_in: bool = False
    can_sign_out: bool = False
    can_install: bool = False
    install_state: Literal["", "downloading", "verifying", "failed"] = ""
    install_progress: int | None = None
    install_downloaded_mb: float | None = None
    install_total_mb: float | None = None
    install_message: str = ""
    auth_url: str = ""
    install_command: str = ""
    docs: str = ""
    usage_access: bool = True
    vellum_tools: bool = True
    config: dict[str, str] = Field(default_factory=dict)
    fields: list[ConfigField] = Field(default_factory=list)
    env: list[AccountEnvVar] = Field(default_factory=list)
    models: list[AccountModel] = Field(default_factory=list)
    checked_at: float = 0


class DriverInfo(BaseModel):
    id: str
    name: str
    icon: str = ""
    badge: str = ""
    more: bool = False
    fields: list[ConfigField] = Field(default_factory=list)
    next_id: str = ""


class ProvidersView(BaseModel):
    device: DeviceInfo
    instances: list[AccountInstance]
    drivers: list[DriverInfo]
    health_interval: int = 300
    checked_at: float = 0


class RegistryAgent(BaseModel):
    id: str
    name: str
    description: str = ""
    version: str = ""
    icon: str = ""
    link: str = ""
    install: Literal["npx", "uvx", "download"] = "npx"
    added: bool = False


class RegistryView(BaseModel):
    agents: list[RegistryAgent]
    source: str = ""
    error: str = ""


class TurnEvent(BaseModel):
    """What an account's app reports during one reply."""
    kind: Literal["text", "thought", "tool", "plan", "note", "notice", "usage", "status", "steer", "changes", "error"]  # steer: a message the user sent mid-reply, now read; status: what the app is doing before its first word; notice: background work the app reported finished; usage: its context window and fill
    text: str = ""
    tool: dict[str, Any] = Field(default_factory=dict)
