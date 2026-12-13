from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class ConversationOrganizationPatch(BaseModel):
    assignment: Literal["automatic", "manual"] = "manual"
    space_id: str | None = None
    space_label: str | None = None
    topic_id: str | None = None
    topic_label: str | None = None

    @field_validator("space_id", "space_label", "topic_id", "topic_label")
    @classmethod
    def clean_label(cls, value: str | None) -> str | None:
        if value is None:
            return None
        clean = " ".join(value.split()).strip()
        if not clean:
            return None
        if len(clean) > 80:
            raise ValueError("Organization labels must be 80 characters or fewer.")
        return clean


PROJECT_INSTRUCTIONS_LIMIT = 16_000
PROJECT_GOAL_LIMIT = 2_000
PROJECT_ICONS = ('Folder', 'Feather', 'Book', 'Code', 'Rocket', 'Lightbulb', 'Chart', 'Globe', 'Music', 'Camera', 'Heart', 'Star')


class ProjectNotifications(BaseModel):
    """When Vellum tells you about a project (mirrors Claude's project Notifications tab).
    enabled: notify me about this project at all; needs_attention: a thread needs your input
    or failed; main_chat: Vellum replied in the project's main chat; thread_done: Vellum
    replied in a thread."""
    enabled: bool = True
    needs_attention: bool = True
    main_chat: bool = True
    thread_done: bool = False
    sound: bool = False


class ProjectEnvironment(BaseModel):
    """Where a project's threads run. ``local``: in the default folder on this computer."""
    mode: Literal['none', 'local'] = 'none'
    folder: str = Field(default='', max_length=1024)
    worktrees: bool = False


class ConversationProject(BaseModel):
    """A project: one home chat plus many threads that share these instructions, context and memory."""
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=80)
    icon: str = Field(default='Folder', max_length=40)
    goal: str = Field(default='', max_length=PROJECT_GOAL_LIMIT)
    instructions: str = Field(default='', max_length=PROJECT_INSTRUCTIONS_LIMIT)
    pinned: bool = False
    memory: Literal['default', 'project-only'] = 'default'
    auto_memory: bool = True
    # Context: files kept with the project, linked folders and repositories (metadata only;
    # file bytes live under data/projects/<id>/files).
    sources: list[dict[str, Any]] = Field(default_factory=list)
    thread_model: str = Field(default='', max_length=200)
    thread_effort: Literal['', 'low', 'medium', 'high'] = ''
    auto_continue: bool = True
    notifications: ProjectNotifications = Field(default_factory=ProjectNotifications)
    environment: ProjectEnvironment = Field(default_factory=ProjectEnvironment)
    paused: bool = False
    archived: bool = False
    revision: int = Field(default=0, ge=0)
    created_at: str = ''
    updated_at: str = ''

    @field_validator('icon')
    @classmethod
    def known_icon(cls, value: str) -> str:
        return value if value in PROJECT_ICONS else 'Folder'


class ConversationLibraryResponse(BaseModel):
    generated_at: str
    projects: list[ConversationProject] = Field(default_factory=list)
    # Sidebar sections, saved folders and other machines the user keeps.
    sidebar: dict[str, Any] = Field(default_factory=dict)
    spaces: list[dict[str, Any]] = Field(default_factory=list)
    smart_views: list[dict[str, Any]] = Field(default_factory=list)
    conversations: list[dict[str, Any]] = Field(default_factory=list)


class ConversationSearchResponse(BaseModel):
    query: str
    filters: dict[str, Any] = Field(default_factory=dict)
    hits: list[dict[str, Any]] = Field(default_factory=list)


class ConversationOrganizationResponse(BaseModel):
    conversation: dict[str, Any]
    memory_index: dict[str, Any] = Field(default_factory=dict)


# What project.create / project.update may set. Everything else is owned by the store.
PROJECT_SETTABLE_KEYS = (
    'name', 'icon', 'goal', 'instructions', 'pinned', 'memory', 'auto_memory', 'sources',
    'thread_model', 'thread_effort', 'auto_continue', 'notifications', 'environment', 'paused', 'archived',
)
