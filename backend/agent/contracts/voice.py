"""Public contracts for Vellum's local direct-audio voice transport."""

from __future__ import annotations

from typing import Literal
import re

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from agent.contracts.speech import (CLOUD_PROVIDERS, DEFAULT_CLEANUP_PROMPT, DEFAULT_OPENROUTER_MODEL, DictionaryEntry,
    MicrophoneEntry, ReadAloudProvider, ShortcutMode, SpeechProvider, UnloadTimeout, is_cloud_model, spelling_key)
from agent.voice.dictation_models import LANGUAGE_CODES, validate_language


class VoiceCapabilities(BaseModel):
    """What the active voice provider can actually do in this release."""

    provider: str = "lfm2.5-audio"
    model: str = "LiquidAI/LFM2.5-Audio-1.5B"
    mode: Literal["direct_audio"] = "direct_audio"
    available: bool = False
    local: bool = True
    pause_to_reply: bool = True
    continuous_duplex: bool = False
    barge_in: bool = False
    automatic_turn_detection: bool = True
    input_transcription: bool = True
    tools: bool = False
    memory: bool = False
    cloud_audio: bool = False
    input_format: Literal["audio/wav"] = "audio/wav"
    output_format: Literal["pcm_s16le"] = "pcm_s16le"
    sample_rate_hz: int = 24_000
    languages: list[str] = Field(default_factory=lambda: ["en"])
    notes: list[str] = Field(default_factory=list)


class VoiceStatus(BaseModel):
    enabled: bool
    ready: bool
    state: Literal["disabled", "unavailable", "cold", "starting", "ready", "busy", "error"]
    detail: str = ""
    capabilities: VoiceCapabilities


class DictationStatus(BaseModel):
    enabled: bool
    available: bool
    ready: bool
    state: Literal["disabled", "unavailable", "cold", "starting", "ready", "busy", "error"]
    detail: str = ""
    model: str = "openai/whisper-large-v3-turbo"
    local: Literal[True] = True
    device: str = "auto"
    max_input_seconds: int = 300


class DictationTranscript(BaseModel):
    text: str
    language: str | None = None
    duration_seconds: float
    model: str = "openai/whisper-large-v3-turbo"
    local: bool = True
    device: str
    requested_language: str = "auto"
    history_id: str | None = None
    history_error: str | None = None


class DictationPartial(BaseModel):
    """A provisional reading of audio still being recorded. Never saved."""

    status: Literal["ready", "busy", "failed"]
    text: str = ""
    language: str | None = None
    requested_language: str = "auto"
    local: Literal[True] = True


class DictationPreferences(BaseModel):
    model_config = ConfigDict(extra="forbid")
    language: str = "auto"
    save_history: bool = Field(default=True,strict=True)
    dictionary: list[str] = Field(default_factory=list,max_length=100)
    hold_shortcut: str = Field(default='',max_length=50)
    toggle_shortcut: str = Field(default='Ctrl+Shift+D',max_length=50)
    provider: SpeechProvider = 'local'
    model_id: str = Field(default='',max_length=160)
    cloud_model: str = DEFAULT_OPENROUTER_MODEL
    translate_to_english: bool = Field(default=False,strict=True)
    silence_filtering: bool = Field(default=True,strict=True)
    remove_filler_words: bool = Field(default=True,strict=True)
    streaming: bool = Field(default=True,strict=True)
    acceleration: str = Field(default='auto',max_length=500,pattern=r'^(auto|cpu|gpu:.+)$')
    unload_timeout: UnloadTimeout = 'min_15'
    shortcut_mode: ShortcutMode = 'auto'
    microphones: list[MicrophoneEntry] = Field(default_factory=list,max_length=32)
    dictionary_aliases: dict[str,list[str]] = Field(default_factory=dict)
    shared_dictionary: list[DictionaryEntry] = Field(default_factory=list,max_length=100)
    cleanup_enabled: bool = Field(default=False,strict=True)
    cleanup_mode: Literal['default','custom'] = 'default'
    cleanup_instructions: str = Field(default='',max_length=10_000)
    cleanup_model: str = Field(default='',max_length=200)
    correction_cue: str = Field(default='',max_length=50)
    read_aloud_provider: ReadAloudProvider = 'off'
    read_aloud_model: str = Field(default='',max_length=160)
    read_aloud_voice: str = Field(default='',max_length=300)
    read_aloud_speed: float = Field(default=1.0,ge=0.7,le=1.5)
    read_aloud_skip_code: bool = Field(default=True,strict=True)

    @field_validator('cloud_model')
    @classmethod
    def cloud_model_id(cls,value):
        if not is_cloud_model(value):
            raise ValueError('Choose an OpenRouter transcription model.')
        return value

    @field_validator('correction_cue')
    @classmethod
    def cue(cls,value):
        return ' '.join(value.split())

    @field_validator('shared_dictionary')
    @classmethod
    def unique_shared(cls,value):
        keys=[spelling_key(item) for entry in value for item in (entry.term,*entry.aliases)]
        if len(keys)!=len(set(keys)):
            raise ValueError('Dictionary terms and aliases must be unique.')
        return value

    @model_validator(mode='after')
    def aliases_follow_terms(self):
        terms={spelling_key(term):term for term in self.dictionary}
        seen=set(terms)
        kept={}
        for term,aliases in self.dictionary_aliases.items():
            owner=terms.get(spelling_key(term))
            if owner is None or not aliases:
                continue  # the term was removed
            if len(aliases)>8:
                raise ValueError('A dictionary word can have up to 8 aliases.')
            clean=[' '.join(alias.split()) for alias in aliases]
            for alias in clean:
                key=spelling_key(alias)
                if not alias or len(alias)>50 or key in seen:
                    raise ValueError('Dictionary aliases must be unique and up to 50 characters.')
                seen.add(key)
            kept[owner]=clean
        self.dictionary_aliases=kept
        return self

    @property
    def cloud(self) -> bool:
        return self.provider in CLOUD_PROVIDERS

    @field_validator('dictionary')
    @classmethod
    def dictionary_phrases(cls,value):
        clean=[' '.join(phrase.split()) for phrase in value]
        if any(not phrase or len(phrase)>100 for phrase in clean):
            raise ValueError('Use up to 100 nonempty dictionary phrases, each up to 100 characters.')
        return list(dict((phrase.casefold(),phrase) for phrase in clean).values())

    @field_validator('hold_shortcut','toggle_shortcut')
    @classmethod
    def shortcut_chord(cls,value):
        if value and not re.fullmatch(r'(?:(?:Ctrl|Alt|Shift|Meta)\+)+(?:[A-Z0-9]|Space|F(?:[1-9]|1[0-2]))',value):
            raise ValueError('Use Ctrl, Alt or Meta plus a letter, number, Space or function key.')
        if value and not any(key+'+' in value for key in ('Ctrl','Alt','Meta')):
            raise ValueError('Include Ctrl, Alt or Meta in a dictation shortcut.')
        tokens=value.split('+')
        if len(tokens)!=len(set(tokens)):
            raise ValueError('Do not repeat a shortcut key.')
        if not value:
            return value
        value='+'.join([key for key in ('Ctrl','Alt','Shift','Meta') if key in tokens[:-1]]+[tokens[-1]])
        # Preserve editing, Vellum navigation, live voice and common OS commands.
        modifiers=set(tokens[:-1])
        key=tokens[-1]
        if (modifiers in ({'Ctrl'},{'Meta'}) and key in 'CVXAZSNWRFKU') or (modifiers in ({'Ctrl','Shift'},{'Meta','Shift'}) and key in 'VOHSILGKEMNFBPZ') or value in {'Alt+F4','Ctrl+Alt+Delete','Meta+L','Meta+D','Meta+E','Ctrl+Escape'}:
            raise ValueError('That shortcut is already used for another command.')
        return value

    @model_validator(mode='after')
    def distinct_shortcuts(self):
        if self.hold_shortcut and self.hold_shortcut==self.toggle_shortcut:
            raise ValueError('Choose different hold and single-tap shortcuts.')
        return self

    @field_validator("language")
    @classmethod
    def supported_language(cls, value: str) -> str:
        return validate_language(value)


class DictationPreferencesView(BaseModel):
    settings: DictationPreferences
    available_languages: list[str] = Field(default_factory=lambda:list(LANGUAGE_CODES))
    default_cleanup_instructions: str = DEFAULT_CLEANUP_PROMPT


class DictationHistoryEntry(BaseModel):
    id: str
    created_at: str
    text: str = Field(min_length=1, max_length=100_000)
    language: str | None = None
    requested_language: str = "auto"
    duration_seconds: float = Field(ge=0,le=300)
    model: str
    has_recording: bool = False


class DictationHistoryPage(DictationPreferencesView):
    items: list[DictationHistoryEntry] = Field(default_factory=list)
    total: int = 0
    offset: int = 0
    limit: int = 30
    language_counts: dict[str,int] = Field(default_factory=dict)


class DictationHistoryDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entry_id: str | None = Field(default=None,pattern=r"^[a-f0-9]{32}$")
    all: bool = Field(default=False,strict=True)

    @model_validator(mode="after")
    def exactly_one_target(self):
        if bool(self.entry_id) == self.all:
            raise ValueError("Choose one transcript or explicitly clear all history.")
        return self
