"""Typed App Action requests, contexts, catalogs, and receipts."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field


ActionSource = Literal["nlp", "ui"]
ActionStatus = Literal[
    "applied",
    "confirmation_required",
    "unavailable",
    "failed",
    "undone",
    "cancelled",
]
PersistenceMode = Literal["device", "session"]


class SurfacePresentation(BaseModel):
    visible: bool = True
    location: str = ""
    properties: dict[str, Any] = Field(default_factory=dict)


class WorkspaceContentTab(BaseModel):
    """Presentation references only; content stays with its existing owner."""
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=160, pattern=r"^[A-Za-z0-9:_-]+$")
    kind: Literal["launcher", "chat", "files", "terminal", "directory", "integration", "github"]
    reference_id: str = Field(default="", max_length=200)
    title: str = Field(min_length=1, max_length=100)


def _default_surfaces() -> dict[str, SurfacePresentation]:
    return {
        "workspace": SurfacePresentation(visible=True, location="application", properties={"theme": "dark"}),
        "sidebar": SurfacePresentation(visible=True, location="left"),
        "plugin-sidebar": SurfacePresentation(visible=True, location="left"),
        "settings": SurfacePresentation(visible=False, location="overlay"),
        "right-panel": SurfacePresentation(visible=False, location="right"),
        "chat-details": SurfacePresentation(visible=False, location="right", properties={"pinned": False}),
        "navigation-rail": SurfacePresentation(visible=True, location="left", properties={"hidden_items": []}),
        "composer": SurfacePresentation(
            visible=True,
            location="bottom",
            properties={"size": "comfortable"},
        ),
        "composer.send": SurfacePresentation(
            visible=True,
            location="composer-action",
            properties={"label": "Send", "size": "medium"},
        ),
    }


AdaptiveScope = Literal["global", "device", "agent", "project", "window"]


class AdaptiveUIRule(BaseModel):
    id: str
    signature: str
    arguments: dict[str, Any]
    scope: AdaptiveScope
    scope_id: str = ""
    origin: Literal["explicit", "inferred"]
    evidence_count: int = Field(default=1, ge=1)
    enabled: bool = True
    suppressed: bool = False
    explained: bool = False


class AdaptiveUISignal(BaseModel):
    signature: str
    arguments: dict[str, Any]
    scope: AdaptiveScope
    scope_id: str = ""
    count: int = Field(default=1, ge=1)


class AdaptiveUIState(BaseModel):
    revision: int = Field(default=0, ge=0)
    rules: list[AdaptiveUIRule] = Field(default_factory=list)
    signals: list[AdaptiveUISignal] = Field(default_factory=list)
    suppressions: list[str] = Field(default_factory=list)
    last_rule_id: str = ""


class WorkspaceLayoutSnapshot(BaseModel):
    version: int = Field(default=1, ge=1)
    revision: int = Field(default=0, ge=0)
    surfaces: dict[str, SurfacePresentation] = Field(default_factory=_default_surfaces)
    adaptive_ui: AdaptiveUIState = Field(default_factory=AdaptiveUIState)


class DevicePersonalizationSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    custom: str = ""
    nickname: str = ""
    occupation: str = ""
    about: str = ""
    fastAnswers: bool = False
    recordHist: bool = False
    webSearch: bool = False
    canvas: bool = False
    voice: bool = False
    advVoice: bool = False
    connector: bool = False
    baseStyle: Literal["default", "professional", "friendly", "candid", "quirky", "efficient", "cynical"] = "default"
    warm: Literal["default", "more", "less"] = "default"
    enthusiastic: Literal["default", "more", "less"] = "default"
    headers: Literal["default", "more", "less"] = "default"
    emoji: Literal["default", "more", "less"] = "default"


class DeviceStreamingSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    style: Literal['classic','ink'] = 'ink'
    loading: Literal['cascade','swap','scramble'] = 'cascade'
    speed: int = Field(default=12,ge=2,le=24)
    pencil: bool = True
    thinking: bool = True
    # Thinking models (Gemma 4, Qwen 3...) think before every reply, not only
    # in the reasoning modes. Slower answers; the thinking streams live.
    think_always: bool = False
    # What Vellum shows while it works, besides the answer.
    memory_steps: bool = True
    work_steps: bool = True
    citations: Literal['auto','always','hidden'] = 'auto'


AppThemeId = Literal[
    "default", "matrix-green", "zen-linen", "catppuccin", "twitter",
    "vintage-paper", "quantum-rose", "cosmic-night", "sage-garden",
    "sage-mist", "cyberpunk-neon",
    # OpenMausBot skins (components/app-theme-skins.js)
    "midnight", "daylight", "atelier", "foundry", "lagoon", "graphite", "linen", "dusk",
    "meadow", "pop", "halloween", "diwali", "aurora",
]


class DeviceAppearanceSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    light_theme: AppThemeId = "default"
    dark_theme: AppThemeId = "default"
    background_opacity: float = Field(default=0.4, ge=0, le=1, allow_inf_nan=False)
    droplets: bool = Field(default=False, strict=True)


GENERAL_NAV_ENTRIES = ("pulls", "issues", "usage", "projects", "yourlibrary")


def _default_general_nav_entries() -> list[str]:
    return list(GENERAL_NAV_ENTRIES)


class DeviceGeneralSettings(BaseModel):
    """Device-local General settings, matching T3 Code's General page."""

    model_config = ConfigDict(extra="forbid")

    notification_mode: Literal["off", "notifications", "sound", "notifications-and-sound"] = "off"
    notifications_only_when_needed: bool = Field(default=False, strict=True)
    in_app_notifications: bool = Field(default=False, strict=True)
    connect_join_notifications: bool = Field(default=True, strict=True)
    nav_entries: list[str] = Field(default_factory=_default_general_nav_entries)
    project_grouping: bool = Field(default=True, strict=True)
    project_order: Literal["updated_at", "created_at", "manual"] = "updated_at"
    working_section: bool = Field(default=True, strict=True)
    confirm_unpin: bool = Field(default=False, strict=True)
    confirm_archive: bool = Field(default=False, strict=True)
    confirm_delete: bool = Field(default=True, strict=True)
    confirm_terminal_close: bool = Field(default=True, strict=True)
    quit_shortcut: Literal["hold", "double-click", "direct"] = "hold"
    usage_limits_show_used: bool = Field(default=False, strict=True)
    language: str = Field(default="en", min_length=2, max_length=16)
    time_format: Literal["locale", "12-hour", "24-hour"] = "locale"
    telemetry_level: Literal["off", "minimal", "full"] = "off"


class DeviceSettingsValues(BaseModel):
    model_config = ConfigDict(extra="forbid")

    background: str | None = None
    previous_background: str | None = None
    profile: dict[str, str] = Field(default_factory=dict)
    accent: str | None = None
    appearance: DeviceAppearanceSettings = Field(default_factory=DeviceAppearanceSettings)
    face_color: str = Field(default="#06a3ff", pattern=r"^#[0-9a-fA-F]{6}$")
    dock_position: str | None = None
    dock_locked: bool | None = None
    preview_rail_position: Literal["left", "right"] = "left"
    preview_rail_visibility: Literal["visible", "hover", "hidden"] = "visible"
    number_shortcuts: Literal["tabs", "chats"] = "tabs"
    follow_up_mode: Literal["queue", "steer"] = "steer"
    suggest_next_prompt: bool = False
    computer_use_preview: bool | None = None
    streaming: DeviceStreamingSettings = Field(default_factory=DeviceStreamingSettings)
    personalization: DevicePersonalizationSettings = Field(default_factory=DevicePersonalizationSettings)
    general: DeviceGeneralSettings = Field(default_factory=DeviceGeneralSettings)


class DeviceSettingsSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(default=1, ge=1)
    revision: int = Field(default=0, ge=0)
    values: DeviceSettingsValues = Field(default_factory=DeviceSettingsValues)


class AppActionContext(BaseModel):
    source: ActionSource
    adaptive_learning_signal: bool = False
    invocation_conversation_id: str = ""
    device_id: str = "local-device"
    project_id: str = ""
    window_id: str = ""
    workspace_layout: WorkspaceLayoutSnapshot = Field(default_factory=WorkspaceLayoutSnapshot)
    focused_ui_reference: str = ""
    selected_ui_reference: str = ""
    music_collection_uri: str = Field(default="", max_length=160, pattern=r'^(?:spotify:(?:playlist|album):[A-Za-z0-9]+)?$')
    visible_ui_references: list[str] = Field(default_factory=list)
    attachment_digests: list[str] = Field(default_factory=list)
    active_agent: str = ""
    selected_model: str = ""
    reasoning_mode: str = ""
    store_to_memory: bool = True
    petdex: dict[str, Any] = Field(default_factory=dict)
    device_settings: DeviceSettingsSnapshot = Field(default_factory=DeviceSettingsSnapshot)


class AppActionRequest(BaseModel):
    request_id: str = Field(default_factory=lambda: f"action_{uuid4().hex}")
    action_id: str = Field(min_length=1)
    action_version: str = "1"
    arguments: dict[str, Any] = Field(default_factory=dict)


class ActionAuthorization(BaseModel):
    decision: Literal["allowed", "denied"]
    access_class: str
    confirmation_required: bool = False
    agent_name: str


class ActionTarget(BaseModel):
    kind: str
    id: str
    revision: int | None = None


class ActionUndo(BaseModel):
    token: str
    action_id: str
    arguments: dict[str, Any]
    expires_at: datetime
    target_revision: int


class ActionConfirmation(BaseModel):
    token: str
    expires_at: datetime
    target_revision: int


class ActionReceipt(BaseModel):
    receipt_id: str
    request_id: str
    action_id: str
    action_version: str
    source: ActionSource
    status: ActionStatus
    authorization: ActionAuthorization
    target: ActionTarget
    result: dict[str, Any] = Field(default_factory=dict)
    undo: ActionUndo | None = None
    confirmation: ActionConfirmation | None = None
    message: str = ""
    error_code: str = ""
    audit_label: str = ""
    created_at: datetime


class AppActionDefinition(BaseModel):
    id: str
    version: str
    owner: str
    title: str
    description: str
    scope: str
    access_class: str
    confirmation_rule: str
    executor_location: str
    supports_undo: bool
    idempotent: bool
    argument_schema: dict[str, Any]
    result_schema: dict[str, Any]
    ui_reference: str
    audit_label: str
    plugin_id: str = ""
    required_permissions: list[str] = Field(default_factory=list)


class UISurfaceDefinition(BaseModel):
    reference: str
    owner: str
    title: str
    aliases: list[str] = Field(default_factory=list)
    default_presentation: SurfacePresentation
    supported_locations: list[str]
    configurable_properties: dict[str, dict[str, Any]] = Field(default_factory=dict)
    control_kernel: bool = False
    plugin_id: str = ""
    required_permissions: list[str] = Field(default_factory=list)


class AppActionCatalog(BaseModel):
    version: int = 1
    actions: list[AppActionDefinition]
    surfaces: list[UISurfaceDefinition] = Field(default_factory=list)


class AppActionDispatchEnvelope(BaseModel):
    request: AppActionRequest
    context: AppActionContext


class AppActionUndoEnvelope(BaseModel):
    token: str = Field(min_length=1)
    context: AppActionContext


class AppActionConfirmEnvelope(BaseModel):
    token: str = Field(min_length=1)
    request: AppActionRequest
    context: AppActionContext


class AppActionCancelEnvelope(BaseModel):
    token: str = Field(min_length=1)
    context: AppActionContext
