"""Local product telemetry status. Events stay on this device."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class TelemetryEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    timestamp: str
    event: str
    level: Literal["minimal", "full"]
    fields: dict[str, Any] = Field(default_factory=dict)


class TelemetryStatus(BaseModel):
    model_config = ConfigDict(extra="forbid")

    level: Literal["off", "minimal", "full"]
    locked: bool = False
    stored_on_device: bool = True
    sent_off_device: bool = False
    event_count: int = 0
    events: list[TelemetryEvent] = Field(default_factory=list)
