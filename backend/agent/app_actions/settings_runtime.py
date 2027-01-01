"""App Actions over Vellum's canonical settings and LLM runtime owners."""

from __future__ import annotations

from collections.abc import Callable
import re
from typing import Any
from pydantic import ValidationError

from agent.app_actions.models import (
    GENERAL_NAV_ENTRIES,
    AppActionContext,
    AppActionDefinition,
    DeviceAppearanceSettings,
    DeviceGeneralSettings,
    DevicePersonalizationSettings,
    DeviceSettingsSnapshot,
    DeviceStreamingSettings,
)
from agent.llm.providers import canonical_model_id, PROVIDER_KEY_ENV
from agent.llm.routing.models import CredentialStrategy, FallbackTarget, ProviderRoutingPolicy
from agent.tools.registry import CapabilityAccess


DEFAULT_MODEL_SET_ACTION_ID = "settings.default_model.set"
DEVICE_SETTINGS_UPDATE_ACTION_ID = "settings.device.update"
DEVICE_SETTINGS_INSPECT_ACTION_ID = "settings.device.inspect"
BACKGROUND_IDS = (
    "galaxy", "liquid-metal", "drifting-clouds", "god-rays", "grain-pastel",
    "pattern-waves", "particles", "rocket-blast",
    "nimbus", "daybreak", "eclipse", "dusk", "meadow", "stratosphere",
    "cloudline", "grotto", "evergreen", "sunset-ridge", "orbit-ascii",
    "twilight", "riptide", "seascape", "bokeh",
    "ember-clouds", "teal-horizon", "serenox-home",
    "cloudbreaker", "cloudbreaker-bright",
)
# Labels and descriptions shown in Settings > Appearance, so a spoken name
# ("clouds", "gold rays", "the forest one") resolves to a registered background.
BACKGROUND_CATALOG = {
    "galaxy": ("Galaxy", "Interactive stars with a quiet cursor response. space night"),
    "liquid-metal": ("Liquid Metal", "Layered domain warping over a flowing chrome surface."),
    "drifting-clouds": ("Drifting Clouds", "Soft warped clouds rolling across a clear blue sky."),
    "god-rays": ("Gold Rays", "Warm volumetric rays streaming from a glowing core. god light"),
    "grain-pastel": ("Grain Pastel", "A softly animated pastel grain-gradient field."),
    "pattern-waves": ("Pattern Waves", "Fine dots flowing over a softly lit silk surface."),
    "particles": ("Particles", "Warm luminous particles drifting through a deep, quiet field."),
    "rocket-blast": ("Rocket Blast", "ASCII rocket exhaust rendered from the original animation."),
    "nimbus": ("Nimbus", "Wind-swept golden clouds over a deep blue sky."),
    "daybreak": ("Daybreak", "A warm sunrise with the original breathing glow and heat shimmer."),
    "eclipse": ("Eclipse", "A mint-lit eclipse with the original drift and film grain."),
    "dusk": ("Dusk", "The original flowing amber and blue dusk."),
    "meadow": ("Meadow", "A flower-filled meadow with depth parallax and drifting petals."),
    "stratosphere": ("Stratosphere", "The original glowing horizon with sparse twinkling stars."),
    "cloudline": ("Cloudline", "The original volumetric cloud sea at dawn."),
    "grotto": ("Grotto", "The original animated grotto cave with depth parallax."),
    "evergreen": ("Evergreen", "The original evergreen forest and drifting light."),
    "sunset-ridge": ("Sunset Ridge", "The original sunset ridge with its clean sky plate."),
    "orbit-ascii": ("Orbit ASCII", "The original ringed planet rendered with its glyph atlas."),
    "twilight": ("Twilight", "The original twilight scene and motion."),
    "riptide": ("Riptide", "The original flowing riptide ocean scene."),
    "seascape": ("Seascape", "The original procedural sea and sunlit horizon."),
    "bokeh": ("Bokeh", "The original glowing bokeh scene and motion."),
    "ember-clouds": ("Ember Clouds", "Painterly clouds glowing in deep blue and ember light."),
    "teal-horizon": ("Teal Horizon", "An abstract teal world swept by molten gold currents."),
    "serenox-home": ("Serenox Home", "A quiet hillside home in rose-gold evening light."),
    "cloudbreaker": ("Cloudbreaker", "A dark mountain ridge under an evening sky."),
    "cloudbreaker-bright": ("Cloudbreaker Bright", "A bright mountain ridge under a lighter sky."),
}
_BACKGROUND_STOPWORDS = {"the", "a", "an", "one", "bg", "background", "wallpaper", "theme", "with", "of",
                         "some", "something", "please", "to", "in", "and", "like", "my", "that", "this",
                         "different", "another", "other", "new"}


def _stem(word: str) -> str:
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


def resolve_background(value: str, current: str = "") -> tuple[str | None, list[str]]:
    """Resolve a requested background to a registered id.

    Returns (id, candidates). An exact id or label wins. Otherwise each catalog
    entry is scored on the words of its id and label first, then its
    description, and the best match that is not the current background is
    chosen, so asking for "clouds" again moves to the other cloud background.
    """
    text = str(value or "").strip().casefold()
    slug = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    if slug in BACKGROUND_IDS:
        return slug, [slug]
    for background_id, (label, _) in BACKGROUND_CATALOG.items():
        if slug == re.sub(r"[^a-z0-9]+", "-", label.casefold()).strip("-"):
            return background_id, [background_id]
    words = [_stem(word) for word in re.findall(r"[a-z0-9]+", text) if word not in _BACKGROUND_STOPWORDS]
    if not words:
        return None, []
    scored: list[tuple[float, str]] = []
    for index, background_id in enumerate(BACKGROUND_IDS):
        label, description = BACKGROUND_CATALOG.get(background_id, (background_id, ""))
        name_words = {_stem(word) for word in re.findall(r"[a-z0-9]+", f"{background_id} {label}".casefold())}
        description_words = {_stem(word) for word in re.findall(r"[a-z0-9]+", description.casefold())}
        score = 0.0
        for word in words:
            if word in name_words:
                score += 3
            elif any(name.startswith(word) or word.startswith(name) for name in name_words if len(name) > 3 and len(word) > 3):
                score += 2
            elif word in description_words:
                score += 1
        if score:
            scored.append((score, background_id))
    if not scored:
        return None, []
    best = max(score for score, _ in scored)
    # Name matches first (Drifting Clouds, Ember Clouds, Cloudline), then
    # description-only matches (Nimbus) as further alternatives.
    candidates = [background_id for score, background_id in sorted(scored, key=lambda item: -item[0])]
    top = [background_id for score, background_id in scored if score == best]
    choice = next((background_id for background_id in top if background_id != current), None)
    if choice is None:
        choice = next((background_id for background_id in candidates if background_id != current), top[0])
    return choice, candidates


MEMORY_SETTINGS_UPDATE_ACTION_ID = "memory.settings.update"
MEMORY_ENTRY_CREATE_ACTION_ID = "memory.entry.create"
MEMORY_ENTRY_UPDATE_ACTION_ID = "memory.entry.update"
MEMORY_ENTRY_PIN_ACTION_ID = "memory.entry.pin"
MEMORY_ENTRY_ARCHIVE_ACTION_ID = "memory.entry.archive"
MEMORY_ENTRY_DELETE_ACTION_ID = "memory.entry.delete"
MEMORY_DREAMING_RUN_ACTION_ID = "memory.dreaming.run"
MEMORY_CONVERSATIONS_IMPORT_ACTION_ID = "memory.conversations.import"
MEMORY_ENTRY_SUPPRESS_ACTION_ID = "memory.entry.suppress"
MEMORY_ENTRY_FEEDBACK_ACTION_ID = "memory.entry.feedback"
MEMORY_CORRECTION_CREATE_ACTION_ID = "memory.correction.create"
MEMORY_IMPORT_APPLY_ACTION_ID = "memory.import.apply"
MEMORY_CLEANUP_PREVIEW_ACTION_ID = "memory.cleanup.preview"
MEMORY_CLEANUP_RUN_ACTION_ID = "memory.cleanup.run"
LEARNED_SKILL_UPDATE_ACTION_ID = "skills.learned.update"
LEARNED_SKILL_FEEDBACK_ACTION_ID = "skills.learned.feedback"
PROVIDER_CREDENTIAL_CONFIGURE_ACTION_ID = "provider.credential.configure"
ROUTING_POLICY_SET_ACTION_ID = "llm.routing.policy.set"
ROUTING_MODEL_POLICY_SET_ACTION_ID = "llm.routing.model_policy.set"
ROUTING_MODEL_POLICY_REMOVE_ACTION_ID = "llm.routing.model_policy.remove"
ROUTING_FALLBACKS_SET_ACTION_ID = "llm.routing.fallbacks.set"
ROUTING_CREDENTIAL_ADD_ACTION_ID = "llm.routing.credential.add"
ROUTING_CREDENTIAL_REMOVE_ACTION_ID = "llm.routing.credential.remove"
ROUTING_CREDENTIAL_STRATEGY_SET_ACTION_ID = "llm.routing.credential_strategy.set"
ROUTING_POOL_RESET_ACTION_ID = "llm.routing.pool.reset"

DICTATION_SETTINGS_ACTION_ID = "dictation.settings.update"
DICTATION_DELETE_ACTION_ID = "dictation.history.delete"
WEB_SEARCH_SET_ACTION_ID = 'settings.web_search.set'
CONTEXT_WINDOW_SET_ACTION_ID = 'settings.context_window.set'

SPEECH_CONSENT_ACTION_ID = 'speech.consent'
SPEECH_REMOVE_ACTION_ID = 'speech.model.remove'
READ_ALOUD_REMOVE_ACTION_ID = 'speech.read_aloud.remove'
SPEECH_ACTION_IDS = frozenset({
    'speech.model.download', 'speech.model.select', 'speech.model.cancel', SPEECH_REMOVE_ACTION_ID,
    'speech.model.link', 'speech.model.unload', SPEECH_CONSENT_ACTION_ID, 'speech.sign_in.status', 'speech.sign_in.finish',
    'speech.read_aloud.download', 'speech.read_aloud.cancel', READ_ALOUD_REMOVE_ACTION_ID, 'speech.read_aloud.link',
})


def speech_confirmation(action_id: str, arguments: dict[str, Any]) -> str:
    from agent.contracts.speech import PROVIDER_NAMES
    if action_id in (SPEECH_REMOVE_ACTION_ID, READ_ALOUD_REMOVE_ACTION_ID):
        return 'Confirm removing this speech model. A linked file stays where it is.'
    reader = PROVIDER_NAMES.get(str(arguments.get('read_aloud') or ''))
    if reader:
        return f'Send the replies you play to {reader} to be read aloud? {reader} bills your API key.'
    name = PROVIDER_NAMES.get(str(arguments.get('provider') or ''))
    if name:
        return (f'Send your dictation audio and dictionary words to {name}? Recordings leave this computer as spoken '
                f'and cannot be masked first. {name} bills your API key.')
    return ('Turn on transcript cleanup? Each transcript and the nearby draft go to the cleanup model. '
            'A cloud model receives them with personal details masked.')


SETTINGS_RUNTIME_ACTION_IDS = frozenset({
    *SPEECH_ACTION_IDS,
    WEB_SEARCH_SET_ACTION_ID,
    CONTEXT_WINDOW_SET_ACTION_ID,
    DICTATION_SETTINGS_ACTION_ID,
    DICTATION_DELETE_ACTION_ID,
    DEVICE_SETTINGS_INSPECT_ACTION_ID,
    DEFAULT_MODEL_SET_ACTION_ID,
    DEVICE_SETTINGS_UPDATE_ACTION_ID,
    MEMORY_SETTINGS_UPDATE_ACTION_ID,
    MEMORY_ENTRY_CREATE_ACTION_ID,
    MEMORY_ENTRY_UPDATE_ACTION_ID,
    MEMORY_ENTRY_PIN_ACTION_ID,
    MEMORY_ENTRY_ARCHIVE_ACTION_ID,
    MEMORY_ENTRY_DELETE_ACTION_ID,
    MEMORY_DREAMING_RUN_ACTION_ID,
    MEMORY_CONVERSATIONS_IMPORT_ACTION_ID,
    MEMORY_ENTRY_SUPPRESS_ACTION_ID,
    MEMORY_ENTRY_FEEDBACK_ACTION_ID,
    MEMORY_CORRECTION_CREATE_ACTION_ID,
    MEMORY_IMPORT_APPLY_ACTION_ID,
    MEMORY_CLEANUP_PREVIEW_ACTION_ID,
    MEMORY_CLEANUP_RUN_ACTION_ID,
    LEARNED_SKILL_UPDATE_ACTION_ID,
    LEARNED_SKILL_FEEDBACK_ACTION_ID,
    PROVIDER_CREDENTIAL_CONFIGURE_ACTION_ID,
    ROUTING_POLICY_SET_ACTION_ID,
    ROUTING_MODEL_POLICY_SET_ACTION_ID,
    ROUTING_MODEL_POLICY_REMOVE_ACTION_ID,
    ROUTING_FALLBACKS_SET_ACTION_ID,
    ROUTING_CREDENTIAL_ADD_ACTION_ID,
    ROUTING_CREDENTIAL_REMOVE_ACTION_ID,
    ROUTING_CREDENTIAL_STRATEGY_SET_ACTION_ID,
    ROUTING_POOL_RESET_ACTION_ID,
})

CONFIRMED_SETTINGS_RUNTIME_ACTION_IDS = frozenset({
    SPEECH_CONSENT_ACTION_ID,
    SPEECH_REMOVE_ACTION_ID,
    READ_ALOUD_REMOVE_ACTION_ID,
    WEB_SEARCH_SET_ACTION_ID,
    DICTATION_DELETE_ACTION_ID,
    MEMORY_SETTINGS_UPDATE_ACTION_ID,
    PROVIDER_CREDENTIAL_CONFIGURE_ACTION_ID,
    MEMORY_ENTRY_DELETE_ACTION_ID,
    MEMORY_DREAMING_RUN_ACTION_ID,
    MEMORY_CONVERSATIONS_IMPORT_ACTION_ID,
    MEMORY_IMPORT_APPLY_ACTION_ID,
    MEMORY_CLEANUP_RUN_ACTION_ID,
    ROUTING_MODEL_POLICY_REMOVE_ACTION_ID,
    ROUTING_CREDENTIAL_ADD_ACTION_ID,
    ROUTING_CREDENTIAL_REMOVE_ACTION_ID,
})

_MEMORY_TEXT_SETTING_KEYS = frozenset({"handoff_model"})


def _valid_handoff_model(value: Any) -> bool:
    """"" (Automatic) or one of the hand-off choices Settings lists."""
    if not isinstance(value, str) or len(value) > 200:
        return False
    if not value.strip():
        return True
    try:
        from agent import handoffs

        return any(row["value"] == value.strip() for row in handoffs.options()["options"] if row.get("group") != "missing")
    except Exception:  # noqa: BLE001 - choices unreadable: refuse rather than store junk
        return False


_MEMORY_SETTING_KEYS = frozenset({
    "memory_enabled",
    "dreaming_enabled",
    "reference_history_enabled",
    "save_new_memories",
    "auto_archive_enabled",
    "use_archived_memories",
    "include_sensitive",
    "cloud_brain_private",
    "handoff_enabled",
    "learn_from_handoffs",
    "handoff_model",
    "archive_after_days",
    "delete_after_days",
})
_MEMORY_NUMERIC_SETTING_KEYS = frozenset({"archive_after_days", "delete_after_days"})
def _credential_providers() -> frozenset[str]:
    from agent.llm.service_keys import credential_env
    return frozenset(credential_env())


_CREDENTIAL_PROVIDERS = _credential_providers()
_ROUTING_PROVIDERS = frozenset({"openrouter", "openai"})
_DEVICE_SETTING_KEYS = frozenset({
    'streaming',
    "background",
    "accent",
    "appearance",
    "face_color",
    "dock_position",
    "number_shortcuts",
    "follow_up_mode",
    "suggest_next_prompt",
    "dock_locked",
    "preview_rail_position",
    "preview_rail_visibility",
    "computer_use_preview",
    "personalization",
    'profile',
    'general',
})
_PERSONALIZATION_TEXT_KEYS = frozenset({"custom", "nickname", "occupation", "about"})
_PERSONALIZATION_TOGGLE_KEYS = frozenset({
    "fastAnswers",
    "recordHist",
    "webSearch",
    "canvas",
    "voice",
    "advVoice",
    "connector",
})
_PERSONALIZATION_CHOICE_KEYS = frozenset({"baseStyle", "warm", "enthusiastic", "headers", "emoji"})


class SettingsRuntimeActionError(ValueError):
    def __init__(self, code: str, message: str, *, unavailable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.unavailable = unavailable


class SettingsRuntimeActionService:
    """Translate settings actions without becoming a second state owner."""

    def __init__(
        self,
        *,
        memory_store_provider: Callable[[], Any],
        memory_creator: Callable[..., dict[str, Any]],
        provider_registry_provider: Callable[[], Any],
        routing_runtime_provider: Callable[[], Any],
        credential_writer: Callable[[str, str], None],
        memory_dreaming_runner: Callable[[], dict[str, Any]],
        conversation_memory_importer: Callable[[int | None], dict[str, int]],
        memory_cleaner: Callable[[str], dict[str, Any]] | None = None,
        memory_dream_undoer: Callable[[], dict[str, Any]] | None = None,
        provider_selection_resumer: Callable[[str, AppActionContext], dict[str, Any]] | None = None,
        dictation_store_provider: Callable[[], Any] | None = None,
        config_writer: Callable[[str, str], None] | None = None,
        speech_service_provider: Callable[[], Any] | None = None,
    ) -> None:
        self._speech_service_provider = speech_service_provider
        self._memory_store_provider = memory_store_provider
        self._memory_creator = memory_creator
        self._provider_registry_provider = provider_registry_provider
        self._routing_runtime_provider = routing_runtime_provider
        self._credential_writer = credential_writer
        self._memory_dreaming_runner = memory_dreaming_runner
        self._conversation_memory_importer = conversation_memory_importer
        self._memory_cleaner = memory_cleaner
        self._memory_dream_undoer = memory_dream_undoer
        self._provider_selection_resumer = provider_selection_resumer
        self._dictation_store_provider = dictation_store_provider
        self._config_writer = config_writer

    def execute(
        self,
        action_id: str,
        arguments: dict[str, Any],
        _context: AppActionContext,
        *,
        confirmed: bool = False,
    ) -> dict[str, Any]:
        if action_id == CONTEXT_WINDOW_SET_ACTION_ID:
            return _set_context_window(arguments)
        if action_id == WEB_SEARCH_SET_ACTION_ID:
            from agent.contracts.web_search import WebSearchSelection
            try:
                selection = WebSearchSelection.model_validate(arguments)
                if self._config_writer is None:
                    raise ValueError()
                self._config_writer('WEB_SEARCH_BACKEND', selection.provider)
                return {'changed': True, 'provider': selection.provider, '_target_kind': 'web_search',
                    '_target_id': 'local', '_message': 'Web search provider saved: ' + selection.provider + '.'}
            except (ValueError, OSError):
                raise SettingsRuntimeActionError('WEB_SEARCH_SETTINGS_FAILED', 'Choose a supported provider and check local configuration access.') from None
        if action_id in {DICTATION_SETTINGS_ACTION_ID,DICTATION_DELETE_ACTION_ID}:
            if self._dictation_store_provider is None:
                raise SettingsRuntimeActionError('DICTATION_UNAVAILABLE','Dictation history is unavailable.',unavailable=True)
            store=self._dictation_store_provider()
            try:
                if action_id==DICTATION_SETTINGS_ACTION_ID:
                    patch=arguments.get('patch') or {}
                    speech=self._speech_service_provider() if self._speech_service_provider else None
                    if speech is not None and isinstance(patch,dict):
                        from agent.voice.speech_models import SpeechError
                        try:
                            speech.check_patch(patch)
                        except SpeechError as exc:
                            raise SettingsRuntimeActionError('SPEECH_CONFIRMATION_REQUIRED',str(exc)) from exc
                    settings=store.update_preferences(patch)
                    if speech is not None:
                        speech.preferences_changed(settings)
                    return {'changed':True,'dictation_settings':settings.model_dump(),'_target_kind':'dictation_settings',
                        '_target_id':'local','_message':'Dictation settings saved.'}
                self._require_confirmation(confirmed)
                from agent.contracts.voice import DictationHistoryDelete
                command=DictationHistoryDelete.model_validate(arguments)
                count=store.delete(**command.model_dump())
                return {'changed':bool(count),'deleted_count':count,'_target_kind':'dictation_history',
                    '_target_id':command.entry_id or 'all','_message':f'Deleted {count} dictation'+('s.' if count!=1 else '.')}
            except ValueError as exc:
                message='Choose valid dictation settings or a history entry.'
                if isinstance(exc,ValidationError):
                    # Pydantic's full string includes private dictionary inputs.
                    message=exc.errors(include_input=False)[0]['msg'].removeprefix('Value error, ')
                raise SettingsRuntimeActionError('INVALID_ACTION_ARGUMENTS',message) from exc
        if action_id in SPEECH_ACTION_IDS:
            return self._speech_action(action_id, arguments, confirmed)
        if action_id == DEFAULT_MODEL_SET_ACTION_ID:
            return self._set_default_model(arguments)
        if action_id == DEVICE_SETTINGS_UPDATE_ACTION_ID:
            return self._update_device_settings(arguments, _context)
        if action_id == DEVICE_SETTINGS_INSPECT_ACTION_ID:
            values = DeviceSettingsSnapshot.model_validate(_context.device_settings).values
            previous = values.previous_background
            current = values.background or 'galaxy'
            return {
                'changed':False, 'background':current, 'previous_background':previous,
                'device_settings':values.model_dump(exclude_none=True, exclude_unset=True),
                '_target_kind':'device_setting', '_target_id':_context.device_id,
                '_message':f"The current background is {current.replace('-', ' ').title()}. " + (f"Before that it was {previous.replace('-', ' ').title()}." if previous else 'No previous background has been saved yet.'),
            }
        if action_id == MEMORY_SETTINGS_UPDATE_ACTION_ID:
            self._require_confirmation(confirmed)
            return self._update_memory_settings(arguments)
        if action_id == MEMORY_ENTRY_CREATE_ACTION_ID:
            if arguments.get('scope') == 'agent:MusicAgent':
                arguments = {**arguments, 'source_thread_id':_context.invocation_conversation_id}
            return self._create_memory(arguments)
        if action_id == MEMORY_ENTRY_UPDATE_ACTION_ID:
            return self._update_memory(arguments)
        if action_id == MEMORY_ENTRY_PIN_ACTION_ID:
            return self._pin_memory(arguments)
        if action_id == MEMORY_ENTRY_ARCHIVE_ACTION_ID:
            return self._archive_memory(arguments)
        if action_id == MEMORY_ENTRY_DELETE_ACTION_ID:
            self._require_confirmation(confirmed)
            return self._delete_memory(arguments)
        if action_id == MEMORY_DREAMING_RUN_ACTION_ID:
            self._require_confirmation(confirmed)
            if arguments.get("undo") is True:
                return self._undo_memory_dream()
            return self._run_memory_dreaming()
        if action_id == MEMORY_CONVERSATIONS_IMPORT_ACTION_ID:
            self._require_confirmation(confirmed)
            return self._import_conversation_memories(arguments)
        if action_id == MEMORY_CLEANUP_PREVIEW_ACTION_ID:
            return self._clean_up_memory("preview")
        if action_id == LEARNED_SKILL_UPDATE_ACTION_ID:
            return _update_learned_skill(arguments)
        if action_id == LEARNED_SKILL_FEEDBACK_ACTION_ID:
            return _learned_skill_feedback(arguments)
        if action_id == MEMORY_CLEANUP_RUN_ACTION_ID:
            self._require_confirmation(confirmed)
            return self._clean_up_memory("undo" if arguments.get("undo") is True else "apply")
        if action_id == MEMORY_ENTRY_SUPPRESS_ACTION_ID:
            return self._suppress_memory(arguments)
        if action_id == MEMORY_ENTRY_FEEDBACK_ACTION_ID:
            return self._memory_feedback(arguments)
        if action_id == MEMORY_CORRECTION_CREATE_ACTION_ID:
            return self._create_correction(arguments)
        if action_id == MEMORY_IMPORT_APPLY_ACTION_ID:
            self._require_confirmation(confirmed)
            return self._apply_memory_import(arguments)
        if action_id == PROVIDER_CREDENTIAL_CONFIGURE_ACTION_ID:
            return self._configure_provider_credential(arguments, confirmed=confirmed, context=_context)
        if action_id == ROUTING_POLICY_SET_ACTION_ID:
            return self._set_routing_policy(arguments)
        if action_id == ROUTING_MODEL_POLICY_SET_ACTION_ID:
            return self._set_model_routing_policy(arguments)
        if action_id == ROUTING_MODEL_POLICY_REMOVE_ACTION_ID:
            self._require_confirmation(confirmed)
            return self._remove_model_routing_policy(arguments)
        if action_id == ROUTING_FALLBACKS_SET_ACTION_ID:
            return self._set_fallbacks(arguments)
        if action_id == ROUTING_CREDENTIAL_ADD_ACTION_ID:
            self._require_confirmation(confirmed)
            return self._add_routing_credential(arguments)
        if action_id == ROUTING_CREDENTIAL_REMOVE_ACTION_ID:
            self._require_confirmation(confirmed)
            return self._remove_routing_credential(arguments)
        if action_id == ROUTING_CREDENTIAL_STRATEGY_SET_ACTION_ID:
            return self._set_credential_strategy(arguments)
        if action_id == ROUTING_POOL_RESET_ACTION_ID:
            return self._reset_credential_pool(arguments)
        raise SettingsRuntimeActionError(
            "ACTION_UNAVAILABLE",
            f"{action_id} is unavailable.",
            unavailable=True,
        )

    @staticmethod
    def _require_confirmation(confirmed: bool) -> None:
        if not confirmed:
            raise SettingsRuntimeActionError(
                "CONFIRMATION_REQUIRED",
                "Confirm this settings change before it is applied.",
            )

    def _set_default_model(self, arguments: dict[str, Any]) -> dict[str, Any]:
        requested = str(arguments.get("model_id") or arguments.get("model") or "").strip()
        provider = str(arguments.get('provider') or '').strip().casefold()
        if not requested and not provider:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "model is required")
        registry = self._provider_registry_provider()
        registry.refresh_local_models(force=True)
        previous = registry.current_model()
        previous_provider = registry.picker_provider() if callable(getattr(registry, 'picker_provider', None)) else previous.provider
        try:
            selected = registry.select_picker_provider(provider) if provider else registry.set_active(requested)
            if provider and self._config_writer:
                self._config_writer('MODEL_PICKER_PROVIDER', provider)
                registry = self._provider_registry_provider()
                selected = registry.select_picker_provider(provider)
        except ValueError as exc:
            raise SettingsRuntimeActionError("MODEL_UNAVAILABLE", str(exc), unavailable=True) from exc
        except (OSError, RuntimeError) as exc:
            raise SettingsRuntimeActionError('PROVIDER_SETTINGS_SAVE_FAILED', 'The model provider could not be saved.') from exc
        return {
            "changed": previous.id != selected.id or bool(provider and provider != previous_provider),
            "model": self._public_model(selected),
            "model_provider": registry.picker_provider() if callable(getattr(registry, 'picker_provider', None)) else selected.provider,
            "previous_model_id": previous.id,
            "_target_kind": "application_setting",
            "_target_id": "default-model",
            "_message": f"Default model set to {selected.label}.",
        }

    def _update_device_settings(
        self,
        arguments: dict[str, Any],
        context: AppActionContext,
    ) -> dict[str, Any]:
        raw_patch = arguments.get("patch")
        patch = dict(raw_patch) if isinstance(raw_patch, dict) else dict(arguments)
        if not patch:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "At least one device setting is required.")
        unknown = set(patch) - _DEVICE_SETTING_KEYS
        if unknown:
            raise SettingsRuntimeActionError(
                "INVALID_ACTION_ARGUMENTS",
                "Unknown device setting: " + ", ".join(sorted(unknown)),
            )
        snapshot = DeviceSettingsSnapshot.model_validate(context.device_settings).model_dump(
            exclude_none=True,
            exclude_defaults=True,
        )
        version = int(snapshot.get("version") or 1)
        revision = int(snapshot.get("revision") or 0)
        current = dict(snapshot.get("values") or {})
        if str(patch.get('background') or '').casefold() == 'previous':
            previous = current.get('previous_background')
            if previous not in BACKGROUND_IDS:
                raise SettingsRuntimeActionError('PREVIOUS_BACKGROUND_UNAVAILABLE', 'There is no previous background saved on this device yet.', unavailable=True)
            patch['background'] = previous
        if str(patch.get("background") or "").casefold() in {"next", "another", "different", "random", "new", "other"}:
            previous = current.get("background", "galaxy")
            index = BACKGROUND_IDS.index(previous) if previous in BACKGROUND_IDS else -1
            patch["background"] = BACKGROUND_IDS[(index + 1) % len(BACKGROUND_IDS)]
        elif "background" in patch:
            requested = str(patch.get("background") or "")
            resolved, candidates = resolve_background(requested, str(current.get("background", "galaxy")))
            if resolved is None:
                raise SettingsRuntimeActionError(
                    "INVALID_ACTION_ARGUMENTS",
                    f"No background matches \"{requested}\". Choose one of: "
                    + ", ".join(label for label, _ in BACKGROUND_CATALOG.values()) + ".",
                )
            patch["background"] = resolved
        normalized = self._validate_device_patch(patch)
        appearance_patch = normalized.get('appearance', {})
        selected = appearance_patch.get('dark_theme', appearance_patch.get('light_theme'))
        if 'background' in normalized:
            previous_appearance = current.get('appearance') or {}
            if selected is not None or any(previous_appearance.get(key, 'default') != 'default' for key in ('light_theme', 'dark_theme')):
                normalized['appearance'] = {**appearance_patch, 'light_theme': 'default', 'dark_theme': 'default'}
        elif selected is not None:
            if len({appearance_patch[key] for key in ('light_theme', 'dark_theme') if key in appearance_patch}) > 1:
                raise SettingsRuntimeActionError('INVALID_ACTION_ARGUMENTS', 'Choose one app theme; Light and Dark use its matching variants.')
            normalized['appearance'] = {**appearance_patch, 'light_theme': selected, 'dark_theme': selected}
        next_values = dict(current)
        for key, value in normalized.items():
            if key == 'general':
                next_values[key] = {
                    **DeviceGeneralSettings().model_dump(),
                    **dict(current.get(key) or {}),
                    **value,
                }
            elif key in {"personalization", 'profile', 'streaming', 'appearance'}:
                next_values[key] = {**dict(current.get(key) or {}), **value}
            else:
                next_values[key] = value
        if 'background' in normalized and normalized['background'] != current.get('background', 'galaxy'):
            next_values['previous_background'] = current.get('background', 'galaxy')
        changed = next_values != current
        next_revision = revision + (1 if changed else 0)
        changed_values = {
            key: next_values[key]
            for key in normalized
            if key not in {"personalization", "general"} and current.get(key) != next_values[key]
        }
        if next_values.get('previous_background') != current.get('previous_background'):
            changed_values['previous_background'] = next_values['previous_background']
        if "personalization" in normalized:
            changed_personalization = {
                key: value
                for key, value in normalized["personalization"].items()
                if dict(current.get("personalization") or {}).get(key) != value
            }
            if changed_personalization:
                changed_values["personalization"] = changed_personalization
        if "general" in normalized:
            previous_general = {
                **DeviceGeneralSettings().model_dump(),
                **dict(current.get("general") or {}),
            }
            changed_general = {
                key: value
                for key, value in normalized["general"].items()
                if previous_general.get(key) != value
            }
            if changed_general:
                changed_values["general"] = changed_general
        if "general" in normalized and "telemetry_level" in normalized["general"]:
            from agent.telemetry.product import set_level
            set_level(str((next_values.get("general") or {}).get("telemetry_level") or "off"))
        return {
            "changed": changed,
            "device_settings_patch": {
                "version": version,
                "base_revision": revision,
                "revision": next_revision,
                "values": changed_values,
            },
            "_target_kind": "device_setting",
            "_target_id": context.device_id,
            "_message": (f"Background changed to {BACKGROUND_CATALOG.get(str(next_values['background']), (str(next_values['background']).replace('-', ' ').title(),))[0]}." if changed and 'background' in normalized else "Device settings updated." if changed else "Device settings were already set."),
        }

    @staticmethod
    def _validate_device_patch(patch: dict[str, Any]) -> dict[str, Any]:
        normalized: dict[str, Any] = {}
        for key, value in patch.items():
            if key == 'appearance':
                try:
                    if not isinstance(value, dict) or not value:
                        raise ValueError('Expected appearance preferences.')
                    normalized[key] = DeviceAppearanceSettings.model_validate(value).model_dump(exclude_unset=True)
                except ValueError as exc:
                    raise SettingsRuntimeActionError('INVALID_ACTION_ARGUMENTS', 'Choose a registered app theme and background visibility between 0 and 1.') from exc
            elif key == 'general':
                try:
                    if not isinstance(value, dict) or not value:
                        raise ValueError('Expected general preferences.')
                    parsed = DeviceGeneralSettings.model_validate(value).model_dump(exclude_unset=True)
                    if 'nav_entries' in parsed:
                        unknown_entries = [entry for entry in parsed['nav_entries'] if entry not in GENERAL_NAV_ENTRIES]
                        if unknown_entries:
                            raise ValueError('Unknown navigation entry.')
                        parsed['nav_entries'] = [entry for entry in GENERAL_NAV_ENTRIES if entry in parsed['nav_entries']]
                    if 'language' in parsed:
                        language = str(parsed['language'] or '').strip()
                        if language != 'system' and not re.fullmatch(r'[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?', language):
                            raise ValueError('Unsupported language.')
                        parsed['language'] = language
                    normalized[key] = parsed
                except ValueError as exc:
                    raise SettingsRuntimeActionError(
                        'INVALID_ACTION_ARGUMENTS',
                        'Choose supported General settings for notifications, sidebar, confirmations and display.',
                    ) from exc
            elif key == 'streaming':
                try:
                    if not isinstance(value,dict) or not value:
                        raise ValueError('Expected streaming preferences.')
                    normalized[key] = DeviceStreamingSettings.model_validate(value).model_dump(exclude_unset=True)
                except ValueError as exc:
                    raise SettingsRuntimeActionError('INVALID_ACTION_ARGUMENTS','Choose a supported streaming style, loading animation, citation mode and speed.') from exc
            elif key in {"dock_locked", "computer_use_preview", "suggest_next_prompt"}:
                if not isinstance(value, bool):
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", f"{key} must be true or false")
                normalized[key] = value
            elif key == "follow_up_mode":
                mode = str(value or "").strip().casefold()
                if mode not in {"queue", "steer"}:
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Choose queue or steer for follow-up behavior.")
                normalized[key] = mode
            elif key == "number_shortcuts":
                if not isinstance(value, str) or value not in {"tabs", "chats"}:
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Choose tabs or chats for number shortcuts.")
                normalized[key] = value
            elif key == "dock_position":
                position = str(value or "").strip().casefold()
                if position not in {"auto", "top", "right", "bottom", "left"}:
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Unsupported dock position.")
                normalized[key] = position
            elif key == "preview_rail_position":
                if value not in ("left", "right"):
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Choose the left or right edge for the preview rail.")
                normalized[key] = value
            elif key == "preview_rail_visibility":
                if value not in ("visible", "hover", "hidden"):
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Choose when the preview rail appears.")
                normalized[key] = value
            elif key == "face_color":
                if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Choose a six-digit hex face color, such as #06a3ff.")
                normalized[key] = value.lower()
            elif key == "accent":
                accent = str(value or "").strip().casefold()
                if accent not in {
                    "default", "blue-eclipse", "winter-chill", "autumn-leaves", "eucalyptus",
                    "frozen-lake", "siltstone", "moonlight", "quiet-luxury", "neon-noir",
                    "cool-revival", "matrix",
                }:
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Unsupported accent palette.")
                normalized[key] = accent
            elif key == "background":
                background = str(value or "").strip().casefold()
                if background not in BACKGROUND_IDS:
                    raise SettingsRuntimeActionError(
                        "INVALID_ACTION_ARGUMENTS",
                        "Unsupported background. Choose one of: "
                        + ", ".join(label for label, _ in BACKGROUND_CATALOG.values()) + ".",
                    )
                normalized[key] = background
            elif key == 'profile':
                from agent.contracts.profile import ProfileDetails
                try:
                    if not isinstance(value, dict) or not value:
                        raise ValueError("Enter profile details.")
                    normalized[key] = ProfileDetails.model_validate(value).model_dump(exclude_unset=True)
                except ValueError as exc:
                    raise SettingsRuntimeActionError(
                        'INVALID_ACTION_ARGUMENTS',
                        'Check your profile name, contact email, and website. Website addresses must begin with https:// or http://.',
                    ) from exc
            elif key == "personalization":
                if not isinstance(value, dict) or not value:
                    raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "personalization must be a non-empty object")
                allowed = _PERSONALIZATION_TEXT_KEYS | _PERSONALIZATION_TOGGLE_KEYS | _PERSONALIZATION_CHOICE_KEYS
                unknown = set(value) - allowed
                if unknown:
                    raise SettingsRuntimeActionError(
                        "INVALID_ACTION_ARGUMENTS",
                        "Unknown personalization setting: " + ", ".join(sorted(unknown)),
                    )
                personal: dict[str, Any] = {}
                for personal_key, personal_value in value.items():
                    if personal_key in _PERSONALIZATION_CHOICE_KEYS and isinstance(personal_value, str):
                        aliases = {'high':'more','low':'less','normal':'default','standard':'default'}
                        if personal_key == 'emoji':
                            aliases.update({'none':'less','off':'less','never':'less','no':'less'})
                        personal_value = aliases.get(personal_value.casefold(), personal_value)
                    if personal_key in _PERSONALIZATION_TOGGLE_KEYS:
                        if personal_key in {'canvas', 'advVoice'} and personal_value is True:
                            feature = 'Canvas editing' if personal_key == 'canvas' else 'Advanced voice'
                            raise SettingsRuntimeActionError('FEATURE_UNAVAILABLE', f'{feature} is not available in this build.', unavailable=True)
                        if not isinstance(personal_value, bool):
                            raise SettingsRuntimeActionError(
                                "INVALID_ACTION_ARGUMENTS",
                                f"{personal_key} must be true or false",
                            )
                        personal[personal_key] = personal_value
                    else:
                        text = str(personal_value or "").strip() if personal_key not in _PERSONALIZATION_TEXT_KEYS else str(personal_value or "")
                        if personal_key == "baseStyle" and text not in {
                            "default", "professional", "friendly", "candid", "quirky", "efficient", "cynical",
                        }:
                            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Unsupported base style.")
                        if personal_key in {"warm", "enthusiastic", "headers", "emoji"} and text not in {
                            "more", "default", "less",
                        }:
                            raise SettingsRuntimeActionError(
                                "INVALID_ACTION_ARGUMENTS",
                                f"{personal_key} must be more, default, or less",
                            )
                        limit = 4000 if personal_key == "custom" else 500
                        if len(text) > limit:
                            raise SettingsRuntimeActionError(
                                "INVALID_ACTION_ARGUMENTS",
                                f"{personal_key} is too long",
                            )
                        personal[personal_key] = text
                normalized[key] = personal
        return normalized

    def _update_memory_settings(self, arguments: dict[str, Any]) -> dict[str, Any]:
        raw_patch = arguments.get("patch")
        patch = dict(raw_patch) if isinstance(raw_patch, dict) else {
            key: value for key, value in arguments.items() if key in _MEMORY_SETTING_KEYS
        }
        if not patch:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "At least one memory setting is required.")
        unknown = set(patch) - _MEMORY_SETTING_KEYS
        if unknown:
            raise SettingsRuntimeActionError(
                "INVALID_ACTION_ARGUMENTS",
                "Unknown memory setting: " + ", ".join(sorted(unknown)),
            )
        invalid = [
            key for key, value in patch.items()
            if (key in _MEMORY_NUMERIC_SETTING_KEYS and (isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 3650))
            or (key in _MEMORY_TEXT_SETTING_KEYS and not _valid_handoff_model(value))
            or (key not in _MEMORY_NUMERIC_SETTING_KEYS | _MEMORY_TEXT_SETTING_KEYS and not isinstance(value, bool))
        ]
        if invalid:
            raise SettingsRuntimeActionError(
                "INVALID_ACTION_ARGUMENTS",
                "Memory toggles must be true or false, retention days a whole number from 1 to 3650, and the "
                "hand-off model \"\" (Automatic) or a model listed under Hand-off model: "
                + ", ".join(sorted(invalid)),
            )
        store = self._memory_store_provider()
        if store is None:
            raise SettingsRuntimeActionError(
                "MEMORY_SETTINGS_UNAVAILABLE",
                "Memory settings are unavailable.",
                unavailable=True,
            )
        previous = dict(store.get_settings())
        changed_patch = {key: value for key, value in patch.items() if previous.get(key) != value}
        settings = dict(store.update_settings(changed_patch)) if changed_patch else previous
        if "handoff_model" in changed_patch:
            from agent import handoffs

            handoffs.forget_choices()
        return {
            "changed": bool(changed_patch),
            "settings": settings,
            "changed_keys": sorted(changed_patch),
            "_target_kind": "user_setting",
            "_target_id": "memory",
            "_message": "Memory settings updated." if changed_patch else "Memory settings were already set.",
        }

    def _memory_store(self) -> Any:
        store = self._memory_store_provider()
        if store is None:
            raise SettingsRuntimeActionError(
                "MEMORY_UNAVAILABLE",
                "Memory is unavailable.",
                unavailable=True,
            )
        return store

    def _create_memory(self, arguments: dict[str, Any]) -> dict[str, Any]:
        text = str(arguments.get("text") or "").strip()
        if not text:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "memory text is required")
        if arguments.get('scope') == 'agent:MusicAgent' and not self._memory_store().get_settings().get('memory_enabled', True):
            raise SettingsRuntimeActionError('MEMORY_DISABLED', 'Memory is off. Your music preference was not saved.')
        memory = self._memory_creator(
            kind=str(arguments.get("kind") or "manual").strip() or "manual",
            text=text,
            source_thread_id=str(arguments.get("source_thread_id") or "manual").strip() or "manual",
            confidence=float(arguments.get("confidence", 1.0)),
            scope=str(arguments.get("scope") or "global").strip() or "global",
        )
        return {
            "changed": True,
            "memory": memory,
            "_target_kind": "memory_entry",
            "_target_id": str(memory["id"]),
            "_message": "Memory saved.",
        }

    def _suppress_memory(self, arguments: dict[str, Any]) -> dict[str, Any]:
        memory_id = self._memory_id(arguments)
        suppressed = bool(arguments.get("suppressed", True))
        try:
            memory = self._memory_store().set_suppressed(memory_id, suppressed)
        except KeyError as exc:
            raise SettingsRuntimeActionError("MEMORY_NOT_FOUND", "Memory not found.", unavailable=True) from exc
        return {
            "changed": True,
            "memory": memory,
            "_target_kind": "memory_entry",
            "_target_id": str(memory_id),
            "_message": "Vellum won't mention this again." if suppressed else "Vellum can use this memory again.",
        }

    def _memory_feedback(self, arguments: dict[str, Any]) -> dict[str, Any]:
        memory_id = self._memory_id(arguments)
        relevant = arguments.get("relevant")
        if not isinstance(relevant, bool):
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "relevant must be true or false")
        try:
            memory = self._memory_store().adjust_feedback(memory_id, 1 if relevant else -1)
        except KeyError as exc:
            raise SettingsRuntimeActionError("MEMORY_NOT_FOUND", "Memory not found.", unavailable=True) from exc
        return {
            "changed": True,
            "memory": memory,
            "_target_kind": "memory_entry",
            "_target_id": str(memory_id),
            "_message": "Thanks. Vellum will use this more." if relevant else "Thanks. Vellum will use this less.",
        }

    def _create_correction(self, arguments: dict[str, Any]) -> dict[str, Any]:
        correction = str(arguments.get("correction") or "").strip()
        selection = str(arguments.get("selection") or "").strip()
        if not correction:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "correction text is required")
        text = correction if not selection else f"{correction.rstrip('.')}. (Corrects: \"{selection[:200]}\")"
        memory = self._memory_creator(
            kind="correction",
            text=text,
            source_thread_id="memory-summary",
            confidence=1.0,
            scope="user_profile",
            origin="stated",
        )
        return {
            "changed": True,
            "memory": memory,
            "_target_kind": "memory_entry",
            "_target_id": str(memory["id"]),
            "_message": "Correction saved. The summary will update.",
        }

    def _apply_memory_import(self, arguments: dict[str, Any]) -> dict[str, Any]:
        items = arguments.get("items")
        if not isinstance(items, list) or not items:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "items from an import plan are required")
        existing = {
            " ".join(str(item.get("text") or "").casefold().split())
            for item in self._memory_store().list_saved()
        }
        saved: list[int] = []
        for item in items[:500]:
            if not isinstance(item, dict):
                continue
            text = str(item.get("text") or "").strip()
            if not text or " ".join(text.casefold().split()) in existing:
                continue
            kind = str(item.get("kind") or "fact")
            memory = self._memory_creator(
                kind=kind if kind in {"fact", "preference", "project", "correction"} else "fact",
                text=text,
                source_thread_id="import",
                confidence=0.9,
                scope="user_profile" if kind in {"preference", "correction"} else "global",
                origin="imported",
                topic=str(item.get("topic") or ""),
            )
            existing.add(" ".join(text.casefold().split()))
            saved.append(int(memory["id"]))
        return {
            "changed": bool(saved),
            "saved": len(saved),
            "memory_ids": saved,
            "_target_kind": "memory_import",
            "_target_id": str(len(saved)),
            "_message": f"Imported {len(saved)} {'memory' if len(saved) == 1 else 'memories'}.",
        }

    def _update_memory(self, arguments: dict[str, Any]) -> dict[str, Any]:
        memory_id = self._memory_id(arguments)
        text = arguments.get("text")
        kind = arguments.get("kind")
        scope = arguments.get("scope")
        sensitivity = arguments.get("sensitivity")
        if text is None and kind is None and scope is None and sensitivity is None:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "text, kind, scope or sensitivity is required")
        try:
            store = self._memory_store()
            if text is not None or kind is not None:
                store.update(
                    memory_id,
                    text=str(text).strip() if text is not None else None,
                    kind=str(kind).strip() if kind is not None else None,
                )
            memory = store.set_labels(
                memory_id,
                scope=str(scope).strip() if scope else None,
                sensitivity=str(sensitivity).strip() if sensitivity is not None else None,
            )
        except KeyError as exc:
            raise SettingsRuntimeActionError("MEMORY_NOT_FOUND", "Memory not found.", unavailable=True) from exc
        except ValueError as exc:
            raise SettingsRuntimeActionError("MEMORY_UPDATE_CONFLICT", str(exc)) from exc
        return {
            "changed": True,
            "memory": memory,
            "_target_kind": "memory_entry",
            "_target_id": str(memory_id),
            "_message": "Memory updated.",
        }

    def _pin_memory(self, arguments: dict[str, Any]) -> dict[str, Any]:
        memory_id = self._memory_id(arguments)
        pinned = arguments.get("pinned")
        if not isinstance(pinned, bool):
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "pinned must be true or false")
        try:
            memory = self._memory_store().pin(memory_id, pinned)
        except KeyError as exc:
            raise SettingsRuntimeActionError("MEMORY_NOT_FOUND", "Memory not found.", unavailable=True) from exc
        return {
            "changed": True,
            "memory": memory,
            "_target_kind": "memory_entry",
            "_target_id": str(memory_id),
            "_message": "Memory pinned." if pinned else "Memory unpinned.",
        }

    def _archive_memory(self, arguments: dict[str, Any]) -> dict[str, Any]:
        memory_id = self._memory_id(arguments)
        try:
            memory = self._memory_store().archive(memory_id)
        except KeyError as exc:
            raise SettingsRuntimeActionError("MEMORY_NOT_FOUND", "Memory not found.", unavailable=True) from exc
        return {
            "changed": True,
            "memory": memory,
            "_target_kind": "memory_entry",
            "_target_id": str(memory_id),
            "_message": "Memory archived.",
        }

    def _delete_memory(self, arguments: dict[str, Any]) -> dict[str, Any]:
        memory_id = self._memory_id(arguments)
        try:
            self._memory_store().delete(memory_id)
        except KeyError as exc:
            raise SettingsRuntimeActionError("MEMORY_NOT_FOUND", "Memory not found.", unavailable=True) from exc
        except ValueError as exc:
            raise SettingsRuntimeActionError("MEMORY_DELETE_CONFLICT", str(exc)) from exc
        return {
            "changed": True,
            "deleted": True,
            "memory_id": memory_id,
            "_target_kind": "memory_entry",
            "_target_id": str(memory_id),
            "_message": "Memory deleted.",
        }

    def _run_memory_dreaming(self) -> dict[str, Any]:
        try:
            result = dict(self._memory_dreaming_runner() or {})
        except (OSError, RuntimeError, ValueError) as exc:
            raise SettingsRuntimeActionError("MEMORY_DREAMING_FAILED", "Memory dreaming failed.") from exc
        counts = {
            key: len(result.get(key) or [])
            for key in ("new_memories", "updated_memories", "archived_memories", "contradictions")
        }
        imported = dict(result.get("conversation_import") or {})
        if imported:
            counts["imported_conversation_turns"] = int(imported.get("indexed_turns") or 0)
        return {
            "changed": any(counts.values()),
            "counts": counts,
            "completed": True,
            "_target_kind": "memory_runtime",
            "_target_id": "dreaming",
            "_message": "Memory dreaming completed.",
        }

    def _undo_memory_dream(self) -> dict[str, Any]:
        """Undo the latest dream: what it archived comes back, the lessons it added are archived."""
        if self._memory_dream_undoer is None:
            raise SettingsRuntimeActionError("MEMORY_UNAVAILABLE", "Memory is unavailable.", unavailable=True)
        result = dict(self._memory_dream_undoer() or {})
        restored, lessons = int(result.get("restored") or 0), int(result.get("lessons_archived") or 0)
        return {"changed": bool(restored or lessons), "restored": restored, "lessons_archived": lessons,
                "_target_kind": "memory_runtime", "_target_id": "dreaming",
                "_message": "The last dream was undone." if restored or lessons else "Nothing to undo."}

    def _clean_up_memory(self, mode: str) -> dict[str, Any]:
        """Count, archive, or restore memories that are prompt scaffolding or one-off requests."""
        if self._memory_cleaner is None:
            raise SettingsRuntimeActionError("MEMORY_UNAVAILABLE", "Memory is unavailable.", unavailable=True)
        result = dict(self._memory_cleaner(mode) or {})
        if mode == "undo":
            restored = int(result.get("restored") or 0)
            return {"changed": restored > 0, "restored": restored, "_target_kind": "memory_runtime",
                    "_target_id": "cleanup", "_message": f"Restored {restored} cleaned-up memories."}
        archived = int(result.get("archived") or 0)
        counts = {"archived": archived, "by_reason": dict(result.get("by_reason") or {}),
                  "topics_filled": int(result.get("topics_filled") or 0)}
        if mode == "preview":
            return {"changed": False, **counts, "_target_kind": "memory_runtime", "_target_id": "cleanup",
                    "_message": f"{archived} memories look like prompt text or one-off requests."}
        return {"changed": bool(archived or counts["topics_filled"]), **counts, "_target_kind": "memory_runtime",
                "_target_id": "cleanup",
                "_message": f"Archived {archived} memories that were prompt text or one-off requests. "
                            "Run the cleanup with undo to restore them."}

    def _import_conversation_memories(self, arguments: dict[str, Any]) -> dict[str, Any]:
        raw_limit = arguments.get("limit")
        limit = None
        if raw_limit is not None:
            try:
                limit = int(raw_limit)
            except (TypeError, ValueError) as exc:
                raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "limit must be an integer") from exc
            if limit < 1 or limit > 100_000:
                raise SettingsRuntimeActionError(
                    "INVALID_ACTION_ARGUMENTS",
                    "limit must be between 1 and 100000",
                )
        try:
            result = dict(self._conversation_memory_importer(limit) or {})
        except (OSError, RuntimeError, ValueError) as exc:
            raise SettingsRuntimeActionError("MEMORY_IMPORT_FAILED", "Conversation import failed.") from exc
        counts = {
            key: int(result.get(key) or 0)
            for key in ("indexed_turns", "skipped_turns", "scanned_turns")
        }
        return {
            "changed": counts["indexed_turns"] > 0,
            "counts": counts,
            "_target_kind": "memory_runtime",
            "_target_id": "conversation-import",
            "_message": "Conversation memories imported.",
        }

    @staticmethod
    def _memory_id(arguments: dict[str, Any]) -> int:
        raw = arguments.get("memory_id", arguments.get("id"))
        try:
            memory_id = int(raw)
        except (TypeError, ValueError) as exc:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "memory_id must be an integer") from exc
        if memory_id < 1:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "memory_id must be positive")
        return memory_id

    def _speech_action(self, action_id: str, arguments: dict[str, Any], confirmed: bool) -> dict[str, Any]:
        if self._speech_service_provider is None:
            raise SettingsRuntimeActionError('SPEECH_UNAVAILABLE', 'Voice settings are unavailable.', unavailable=True)
        from agent.contracts import speech as contract
        from agent.voice.speech_models import SpeechError
        service = self._speech_service_provider()
        done = lambda message, target='local', **extra: {'changed': True, **extra, '_target_kind': 'speech',
                                                         '_target_id': target, '_message': message}
        try:
            if action_id == SPEECH_CONSENT_ACTION_ID:
                command = contract.ConsentCommand.model_validate(arguments)
                if command.provider or command.read_aloud or command.cleanup is not False:
                    self._require_confirmation(confirmed)
                settings = (service.consent(command.provider, command.cleanup, command.read_aloud) if command.read_aloud
                            else service.consent(command.provider, command.cleanup))
                return done('Voice settings saved.', dictation_settings=settings.model_dump())
            if action_id == 'speech.sign_in.status':
                return {**done('Sign-in status.', status=service.cloud.sign_in_status(str(arguments.get('state') or ''))), 'changed': False}
            if action_id == 'speech.sign_in.finish':
                command = contract.SignInCommand.model_validate(arguments)
                service.cloud.finish_sign_in(command.state, command.code, self._credential_writer)
                return done('OpenRouter is connected.', 'openrouter', status='signed-in')
            if action_id.startswith('speech.read_aloud.'):
                reader = service.read_aloud
                if action_id == 'speech.read_aloud.link':
                    reader.link(contract.LinkCommand.model_validate(arguments).path)
                    return done('Existing read-aloud model added.')
                if action_id == 'speech.read_aloud.download':
                    command = contract.DownloadCommand.model_validate(arguments)
                    reader.download(command.model_id, command.select)
                    return done('Read-aloud model download started.', command.model_id)
                model_id = contract.ModelCommand.model_validate(arguments).model_id
                if action_id == READ_ALOUD_REMOVE_ACTION_ID:
                    self._require_confirmation(confirmed)
                    reader.remove(model_id)
                    return done('Read-aloud model removed.', model_id)
                reader.cancel(model_id)
                return done('Read-aloud model download cancelled.', model_id)
            if action_id == 'speech.model.unload':
                service.unload()
                return done('Speech model unloaded.')
            if action_id == 'speech.model.link':
                service.link(contract.LinkCommand.model_validate(arguments).path)
                return done('Existing speech model added.')
            if action_id == 'speech.model.download':
                command = contract.DownloadCommand.model_validate(arguments)
                service.download(command.model_id, command.select)
                return done('Speech model download started.', command.model_id)
            model_id = contract.ModelCommand.model_validate(arguments).model_id
            if action_id == SPEECH_REMOVE_ACTION_ID:
                self._require_confirmation(confirmed)
                service.remove(model_id)
                return done('Speech model removed.', model_id)
            if action_id == 'speech.model.cancel':
                service.cancel(model_id)
                return done('Speech model download cancelled.', model_id)
            service.select(model_id)
            return done('Speech model selected.', model_id)
        except SpeechError as exc:
            raise SettingsRuntimeActionError('SPEECH_ACTION_FAILED', str(exc)) from exc
        except ValidationError as exc:
            raise SettingsRuntimeActionError('INVALID_ACTION_ARGUMENTS', 'Choose a valid voice setting.') from exc

    def _configure_provider_credential(
        self,
        arguments: dict[str, Any],
        *,
        confirmed: bool,
        context: AppActionContext,
    ) -> dict[str, Any]:
        provider = self._credential_provider(arguments)
        secret = str(arguments.get("secret") or arguments.get("api_key") or "").strip()
        if arguments.get("clear") is True:
            self._require_confirmation(confirmed)
            try:
                self._credential_writer(provider, "")
            except (OSError, RuntimeError, ValueError) as exc:
                raise SettingsRuntimeActionError(
                    "PROVIDER_CREDENTIAL_SAVE_FAILED",
                    "The provider credential could not be cleared.",
                ) from exc
            return {
                "changed": True,
                "provider": provider,
                "configured": False,
                "_target_kind": "application_credential",
                "_target_id": f"provider-credential:{provider}",
                "_message": f"{provider} credential cleared.",
            }
        if not secret:
            return {
                "changed": False,
                "provider": provider,
                "configured": False,
                "client_effect": {
                    "type": "settings.open",
                    "tab": "configuration",
                    "focus": f"provider-key-{provider}",
                },
                "_target_kind": "application_setting",
                "_target_id": f"provider-credential:{provider}",
                "_message": f"Open Settings to enter the {provider} key securely.",
            }
        self._require_confirmation(confirmed)
        try:
            self._credential_writer(provider, secret)
        except (OSError, RuntimeError, ValueError) as exc:
            raise SettingsRuntimeActionError(
                "PROVIDER_CREDENTIAL_SAVE_FAILED",
                "The provider credential could not be saved.",
            ) from exc
        selection = {}
        keep_model = arguments.get('keep_chat_model') is True
        if provider in {'openai', 'openrouter'} and not keep_model:
            registry = self._provider_registry_provider()
            if callable(getattr(registry, 'select_picker_provider', None)):
                try:
                    selected = registry.select_picker_provider(provider)
                    if self._config_writer:
                        self._config_writer('MODEL_PICKER_PROVIDER', provider)
                        registry = self._provider_registry_provider()
                        selected = registry.select_picker_provider(provider)
                    selection = {'model_provider':provider, 'model':self._public_model(selected)}
                except (ValueError, OSError, RuntimeError):
                    pass
        resumed = {}
        if self._provider_selection_resumer and not keep_model:
            try:
                resumed = self._provider_selection_resumer(provider, context)
            except (RuntimeError, ValueError, OSError):
                resumed = {'message':'The key was saved, but the pending provider switch could not be completed yet. Retry selecting the provider.'}
        return {
            **selection,
            **resumed,
            "changed": True,
            "provider": provider,
            "configured": True,
            "_target_kind": "application_credential",
            "_target_id": f"provider-credential:{provider}",
            "_message": f"{provider} credential configured." + (f" {resumed['message']}" if resumed.get('message') else ''),
        }

    def _set_routing_policy(self, arguments: dict[str, Any]) -> dict[str, Any]:
        runtime = self._routing_runtime_provider()
        current = runtime.store.get_global_policy()
        values = current.model_dump()
        allowed = {"sort", "only", "ignore", "order", "require_parameters", "allow_fallbacks"}
        patch = arguments.get("patch") if isinstance(arguments.get("patch"), dict) else arguments
        unknown = set(patch) - allowed
        if unknown:
            raise SettingsRuntimeActionError(
                "INVALID_ACTION_ARGUMENTS",
                "Unknown routing setting: " + ", ".join(sorted(unknown)),
            )
        values.update({key: value for key, value in patch.items() if key in allowed})
        values["data_collection"] = "deny"
        values["zdr"] = True
        try:
            policy = ProviderRoutingPolicy.model_validate(values)
        except ValueError as exc:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", str(exc)) from exc
        changed = policy != current
        if changed:
            runtime.store.set_global_policy(policy)
        return {
            "changed": changed,
            "global_policy": policy.model_dump(mode="json"),
            "_target_kind": "llm_routing",
            "_target_id": "global-policy",
            "_message": "Provider routing updated." if changed else "Provider routing was already set.",
        }

    def _set_model_routing_policy(self, arguments: dict[str, Any]) -> dict[str, Any]:
        model_id = canonical_model_id(str(arguments.get("model_id") or "").strip())
        if not model_id:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "model_id is required")
        raw_policy = arguments.get("policy") if isinstance(arguments.get("policy"), dict) else {
            key: value for key, value in arguments.items() if key != "model_id"
        }
        values = dict(raw_policy)
        values["data_collection"] = "deny"
        values["zdr"] = True
        try:
            policy = ProviderRoutingPolicy.model_validate(values)
        except ValueError as exc:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", str(exc)) from exc
        runtime = self._routing_runtime_provider()
        previous = runtime.store.get_model_policy(model_id)
        changed = previous != policy
        if changed:
            runtime.store.set_model_policy(model_id, policy)
        return {
            "changed": changed,
            "model_id": model_id,
            "policy": policy.model_dump(mode="json"),
            "_target_kind": "llm_routing",
            "_target_id": f"model-policy:{model_id}",
            "_message": "Model routing policy updated." if changed else "Model routing policy was already set.",
        }

    def _remove_model_routing_policy(self, arguments: dict[str, Any]) -> dict[str, Any]:
        model_id = canonical_model_id(str(arguments.get("model_id") or "").strip())
        if not model_id:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "model_id is required")
        removed = bool(self._routing_runtime_provider().store.delete_model_policy(model_id))
        if not removed:
            raise SettingsRuntimeActionError("ROUTING_POLICY_NOT_FOUND", "Model routing policy not found.", unavailable=True)
        return {
            "changed": True,
            "removed": True,
            "model_id": model_id,
            "_target_kind": "llm_routing",
            "_target_id": f"model-policy:{model_id}",
            "_message": "Model routing policy removed.",
        }

    def _set_fallbacks(self, arguments: dict[str, Any]) -> dict[str, Any]:
        raw_models = arguments.get("models")
        if not isinstance(raw_models, list):
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "models must be a list")
        models = [canonical_model_id(str(model).strip()) for model in raw_models if str(model).strip()]
        if len(models) != len(set(model.casefold() for model in models)):
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "Fallback models must be unique.")
        runtime = self._routing_runtime_provider()
        previous = runtime.store.list_fallbacks()
        targets = [FallbackTarget(provider="openrouter", model=model) for model in models]
        changed = [item.identity for item in previous] != [item.identity for item in targets]
        if changed:
            runtime.store.replace_fallbacks(targets)
        return {
            "changed": changed,
            "fallbacks": [item.model_dump(mode="json") for item in runtime.store.list_fallbacks()],
            "_target_kind": "llm_routing",
            "_target_id": "fallbacks",
            "_message": "Model fallbacks updated." if changed else "Model fallbacks were already set.",
        }

    def _add_routing_credential(self, arguments: dict[str, Any]) -> dict[str, Any]:
        provider = self._routing_provider(arguments)
        label = str(arguments.get("label") or "").strip()
        secret = str(arguments.get("secret") or "").strip()
        if not label or not secret:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "label and secret are required")
        try:
            record = self._routing_runtime_provider().secrets.add_manual(provider, label, secret)
        except (OSError, RuntimeError, ValueError) as exc:
            raise SettingsRuntimeActionError("CREDENTIAL_SAVE_FAILED", "Credential could not be stored.") from exc
        public = record.model_dump(mode="json")
        public["fingerprint"] = str(public.get("fingerprint") or "")[-16:]
        public.pop("secret", None)
        return {
            "changed": True,
            "credential": public,
            "_target_kind": "llm_credential",
            "_target_id": str(record.id),
            "_message": f"{provider} credential added.",
        }

    def _remove_routing_credential(self, arguments: dict[str, Any]) -> dict[str, Any]:
        credential_id = str(arguments.get("credential_id") or "").strip()
        if not credential_id:
            raise SettingsRuntimeActionError("INVALID_ACTION_ARGUMENTS", "credential_id is required")
        try:
            self._routing_runtime_provider().secrets.remove_manual(credential_id)
        except KeyError as exc:
            raise SettingsRuntimeActionError("CREDENTIAL_NOT_FOUND", "Credential not found.", unavailable=True) from exc
        except (ValueError, RuntimeError) as exc:
            raise SettingsRuntimeActionError("CREDENTIAL_REMOVE_CONFLICT", str(exc)) from exc
        return {
            "changed": True,
            "removed": True,
            "credential_id": credential_id,
            "_target_kind": "llm_credential",
            "_target_id": credential_id,
            "_message": "Credential removed.",
        }

    def _set_credential_strategy(self, arguments: dict[str, Any]) -> dict[str, Any]:
        provider = self._routing_provider(arguments)
        raw_strategy = str(arguments.get("strategy") or "").strip().casefold().replace("-", "_").replace(" ", "_")
        try:
            strategy = CredentialStrategy(raw_strategy)
        except ValueError as exc:
            raise SettingsRuntimeActionError(
                "INVALID_ACTION_ARGUMENTS",
                "strategy must be fill_first, round_robin, least_used, or random",
            ) from exc
        runtime = self._routing_runtime_provider()
        previous = runtime.store.get_pool_state(provider)[0]
        changed = previous != strategy
        if changed:
            runtime.pool.set_strategy(provider, strategy)
        return {
            "changed": changed,
            "provider": provider,
            "strategy": strategy.value,
            "_target_kind": "llm_routing",
            "_target_id": f"credential-strategy:{provider}",
            "_message": f"{provider} credential strategy set to {strategy.value}.",
        }

    def _reset_credential_pool(self, arguments: dict[str, Any]) -> dict[str, Any]:
        provider = self._routing_provider(arguments)
        reset_count = int(self._routing_runtime_provider().pool.reset_provider(provider) or 0)
        return {
            "changed": reset_count > 0,
            "provider": provider,
            "reset": reset_count > 0,
            "reset_count": reset_count,
            "_target_kind": "llm_routing",
            "_target_id": f"credential-pool:{provider}",
            "_message": (
                f"{provider} credential pool reset."
                if reset_count
                else f"{provider} credential pool was already healthy."
            ),
        }

    @staticmethod
    def _public_model(entry: Any) -> dict[str, Any]:
        return {
            "id": entry.id,
            "label": entry.label,
            "provider": entry.provider,
            "open_weights": bool(entry.open_weights),
            "capabilities": list(getattr(entry, "capabilities", ())),
            "tool_calling_compatibility": getattr(entry, "tool_calling_compatibility", "unknown"),
        }

    @staticmethod
    def _credential_provider(arguments: dict[str, Any]) -> str:
        provider = str(arguments.get("provider") or "").strip().casefold().replace("-", "_")
        if provider not in _CREDENTIAL_PROVIDERS:
            raise SettingsRuntimeActionError(
                "PROVIDER_UNAVAILABLE",
                f"{provider or 'That provider'} is not supported for credential configuration.",
                unavailable=True,
            )
        return provider

    @staticmethod
    def _routing_provider(arguments: dict[str, Any]) -> str:
        provider = str(arguments.get("provider") or "openrouter").strip().casefold()
        if provider not in _ROUTING_PROVIDERS:
            raise SettingsRuntimeActionError(
                "PROVIDER_UNAVAILABLE",
                f"{provider or 'That provider'} does not have a credential pool.",
                unavailable=True,
            )
        return provider


def settings_runtime_action_definitions() -> list[AppActionDefinition]:
    personalization_schema = DevicePersonalizationSettings.model_json_schema()
    personalization_schema['description'] = 'Patch only the requested preferences. Omitted fields remain unchanged.'
    personalization_schema['properties']['baseStyle']['enum'] = ['default','professional','friendly','candid','quirky','efficient','cynical']
    for name in ('warm','enthusiastic','headers','emoji'):
        personalization_schema['properties'][name]['enum'] = ['more','default','less']
    device_properties = {
        'appearance': DeviceAppearanceSettings.model_json_schema(),
        'streaming': DeviceStreamingSettings.model_json_schema(),
        'general': DeviceGeneralSettings.model_json_schema(),
        'background':{'type':'string','enum':[*BACKGROUND_IDS,'next','previous'],
            'description':'Background id. next picks another one; previous restores the last one. Labels: '
                + '; '.join(f'{key} = {label}: {description}' for key, (label, description) in BACKGROUND_CATALOG.items())},
        'accent':{'type':'string'},
        'face_color':{'type':'string','pattern':'^#[0-9a-fA-F]{6}$'},
        'dock_position':{'type':'string','enum':['auto','top','right','bottom','left']},
        'preview_rail_position':{'type':'string','enum':['left','right']},
        'preview_rail_visibility':{'type':'string','enum':['visible','hover','hidden']},
        'number_shortcuts':{'type':'string','enum':['tabs','chats']},
        'follow_up_mode':{'type':'string','enum':['queue','steer'],
            'description':'What a message sent while a reply runs does: steer adds it to the running reply without interrupting it; queue sends it after the reply ends.'},
        'suggest_next_prompt':{'type':'boolean',
            'description':'After a turn, show a predicted next message in the empty composer for providers that support it. Tab uses it on web and desktop, Space on mobile. Each suggestion is an extra cached request on your plan. Open threads may need a restart to pick up a change.'},
        'dock_locked':{'type':'boolean'}, 'computer_use_preview':{'type':'boolean'},
        'personalization':personalization_schema,
        'profile':{'type':'object','additionalProperties':False,'minProperties':1,'properties':{'displayName':{'type':'string','minLength':1,'maxLength':120},'username':{'type':'string','maxLength':120},'email':{'type':'string','maxLength':254},'website':{'type':'string','maxLength':2048},'accountId':{'type':'string','maxLength':200}}},
    }
    from agent.llm.context_sizing import CHOICES, CLOUD_CHOICES
    specs = [
        (CONTEXT_WINDOW_SET_ACTION_ID, 'Set context window',
            'Set how much conversation the model keeps in view. When the user just asks to set, increase or '
            'reduce "the context" to a size, use window: it changes only the current model\'s kind (local or '
            'hosted). Use local or cloud only when the user names that kind. local: "auto" sizes each local '
            'model to this computer\'s GPU, or a fixed number of tokens. cloud: "full" uses a hosted model\'s '
            'whole limit, or a cost cap in tokens. 16k means 16384, 32k 32768, 64k 65536, 128k 131072. '
            'Applies from the next message.',
            'process', 'none',
            {'window': {'oneOf': [{'type': 'string', 'enum': ['auto', 'full']},
                                  {'type': 'integer', 'enum': sorted(set(CHOICES) | set(CLOUD_CHOICES))}]},
             'local': {'oneOf': [{'type': 'string', 'enum': ['auto']}, {'type': 'integer', 'enum': list(CHOICES)}]},
             'cloud': {'oneOf': [{'type': 'string', 'enum': ['full']}, {'type': 'integer', 'enum': list(CLOUD_CHOICES)}]}},
            'settings-context-window'),
        (WEB_SEARCH_SET_ACTION_ID, 'Choose web search provider', 'Use this provider exclusively for public web searches, or choose automatic fallback. No credentials are changed.', 'process', 'none',
            {'provider': {'type': 'string', 'enum': ['auto', 'serpapi', 'exa', 'tavily', 'brave', 'ddgs']}}, 'settings-web-search'),
        (DICTATION_SETTINGS_ACTION_ID,'Update dictation settings','Set dictation language, recognition, hardware, unload timing, dictionary, shortcuts and whether completed transcripts are saved.','device','none',
            {'patch':{'type':'object','additionalProperties':False,'minProperties':1,'properties':{'language':{'type':'string'},'save_history':{'type':'boolean'},'dictionary':{'type':'array','items':{'type':'string'},'maxItems':100},'hold_shortcut':{'type':'string'},'toggle_shortcut':{'type':'string'},
                'provider':{'type':'string','enum':['off','local','openai','xai','openrouter','elevenlabs']},
                'cloud_model':{'type':'string'},'acceleration':{'type':'string'},
                'unload_timeout':{'type':'string','enum':['never','immediately','min_2','min_5','min_10','min_15','hour_1']},
                'shortcut_mode':{'type':'string','enum':['auto','hold','toggle']},
                **{key:{'type':'boolean'} for key in ('translate_to_english','silence_filtering','remove_filler_words','streaming','cleanup_enabled','read_aloud_skip_code')},
                'read_aloud_provider':{'type':'string','enum':['off','system','local','xai','openrouter','elevenlabs']},
                'read_aloud_model':{'type':'string'},'read_aloud_voice':{'type':'string'},
                'read_aloud_speed':{'type':'number','minimum':0.7,'maximum':1.5},
                'microphones':{'type':'array','maxItems':32,'items':{'type':'object'}},
                'dictionary_aliases':{'type':'object'},'shared_dictionary':{'type':'array','maxItems':100,'items':{'type':'object'}},
                'cleanup_mode':{'type':'string','enum':['default','custom']},
                **{key:{'type':'string'} for key in ('cleanup_instructions','cleanup_model','correction_cue')}}}},'settings-dictation'),
        ('speech.model.download','Download speech model','Download a catalog speech model to this computer. select uses it once it is ready.','device','none',
            {'model_id':{'type':'string'},'select':{'type':'boolean'}},'settings-dictation'),
        ('speech.model.select','Use speech model','Transcribe dictation with this installed speech model.','device','none',{'model_id':{'type':'string'}},'settings-dictation'),
        ('speech.model.cancel','Cancel speech model download','Stop a speech model download.','device','none',{'model_id':{'type':'string'}},'settings-dictation'),
        (SPEECH_REMOVE_ACTION_ID,'Remove speech model','Delete a downloaded speech model, or stop using a linked one.','device','operation_bound',{'model_id':{'type':'string'}},'settings-dictation'),
        ('speech.model.link','Use an existing speech model file','Link catalog speech models already on this computer from a file or folder.','device','none',{'path':{'type':'string'}},'settings-dictation'),
        ('speech.model.unload','Unload speech model','Free the memory the loaded speech model uses.','device','none',{},'settings-dictation'),
        ('speech.read_aloud.download','Download read-aloud model','Download a local read-aloud model to this computer. select uses it once it is ready.','device','none',
            {'model_id':{'type':'string'},'select':{'type':'boolean'}},'settings-dictation'),
        ('speech.read_aloud.cancel','Cancel read-aloud model download','Stop a read-aloud model download.','device','none',{'model_id':{'type':'string'}},'settings-dictation'),
        (READ_ALOUD_REMOVE_ACTION_ID,'Remove read-aloud model','Delete a downloaded read-aloud model, or stop using a linked one.','device','operation_bound',{'model_id':{'type':'string'}},'settings-dictation'),
        ('speech.read_aloud.link','Use an existing read-aloud model file','Link read-aloud models already on this computer from a file or folder.','device','none',{'path':{'type':'string'}},'settings-dictation'),
        (SPEECH_CONSENT_ACTION_ID,'Allow cloud transcription, read aloud or cleanup','Send dictation audio or replies to read aloud to a cloud provider, or turn transcript cleanup on or off.','device','operation_bound',
            {'provider':{'type':'string','enum':['openai','xai','openrouter','elevenlabs']},'cleanup':{'type':'boolean'},
             'read_aloud':{'type':'string','enum':['xai','openrouter','elevenlabs']}},'settings-dictation'),
        ('speech.sign_in.status','Check OpenRouter sign-in','Report whether an OpenRouter sign-in has finished.','device','none',{'state':{'type':'string'}},'settings-dictation'),
        ('speech.sign_in.finish','Finish OpenRouter sign-in','Finish an OpenRouter sign-in started in Voice settings.','device','none',
            {'state':{'type':'string'},'code':{'type':'string','writeOnly':True}},'settings-dictation'),
        (DICTATION_DELETE_ACTION_ID,'Delete dictation history','Permanently delete one saved dictation, or explicitly clear all saved dictations. This does not delete sent chat messages.','device','operation_bound',
            {'entry_id':{'type':'string','pattern':'^[a-f0-9]{32}$'},'all':{'type':'boolean'}},'settings-dictation'),
        (DEVICE_SETTINGS_INSPECT_ACTION_ID, 'Inspect device settings', 'Read current device settings, profile, personalization and previous background.', 'device', 'none', {}, 'settings-device'),
        (
            DEVICE_SETTINGS_UPDATE_ACTION_ID,
            "Update device settings",
            "Update device-local appearance, profile, personalization, General, or preview controls. Use background='next' to choose another background.",
            "device",
            "none",
            {
                "patch": {"type": "object", 'additionalProperties':False, 'minProperties':1, 'properties':device_properties},
                "background": {"type": "string", "enum": [*BACKGROUND_IDS, "next", "previous"]},
                "accent": {"type": "string"},
                "appearance": device_properties['appearance'],
                "face_color": device_properties['face_color'],
                "dock_position": {"type": "string"},
                "number_shortcuts": {"type":"string", "enum":["tabs","chats"]},
                "follow_up_mode": device_properties['follow_up_mode'],
                "suggest_next_prompt": device_properties['suggest_next_prompt'],
                "dock_locked": {"type": "boolean"},
                "preview_rail_position": device_properties['preview_rail_position'],
                "preview_rail_visibility": device_properties['preview_rail_visibility'],
                "computer_use_preview": {"type": "boolean"},
                "personalization": personalization_schema,
                'profile': device_properties['profile'],
                'streaming': device_properties['streaming'],
                'general': device_properties['general'],
            },
            "settings-device",
        ),
        (
            DEFAULT_MODEL_SET_ACTION_ID,
            "Set the default model",
            "Set the process default model without changing an existing chat override.",
            "process",
            "none",
            {"model": {"type": "string"}, "model_id": {"type": "string"}, "provider": {"type":"string", "enum":["ollama","openrouter","openai"]}},
            "settings-model",
        ),
        (
            MEMORY_SETTINGS_UPDATE_ACTION_ID,
            "Update memory privacy settings",
            "Update user-wide memory, history, dreaming, saving, and archive behavior.",
            "user",
            "operation_bound",
            {
                "patch": {"type": "object"},
                **{key: ({"type": "integer", "minimum": 1, "maximum": 3650} if key in _MEMORY_NUMERIC_SETTING_KEYS
                         else {"type": "string", "description": "\"\" for Automatic, or a model id from GET /api/handoffs/models"}
                         if key in _MEMORY_TEXT_SETTING_KEYS else {"type": "boolean"})
                   for key in sorted(_MEMORY_SETTING_KEYS)},
            },
            "settings-memory",
        ),
        (
            MEMORY_ENTRY_CREATE_ACTION_ID,
            "Save a memory",
            "Save an explicit user memory through the canonical memory store.",
            "user",
            "none",
            {"text": {"type": "string"}, "kind": {"type": "string"}, "scope": {"type": "string"}, "source_thread_id": {"type": "string"}, "confidence": {"type": "number"}},
            "settings-memory",
        ),
        (
            MEMORY_ENTRY_UPDATE_ACTION_ID,
            "Update a memory",
            "Update the text or kind of a saved memory, move it to personal memory or a project (scope), or mark it private or shareable (sensitivity).",
            "user",
            "none",
            {"memory_id": {"type": "integer"}, "text": {"type": "string"}, "kind": {"type": "string"},
             "scope": {"type": "string"}, "sensitivity": {"type": "string", "enum": ["private", "shareable"]}},
            "settings-memory",
        ),
        (
            MEMORY_ENTRY_PIN_ACTION_ID,
            "Pin a memory",
            "Pin or unpin a saved memory.",
            "user",
            "none",
            {"memory_id": {"type": "integer"}, "pinned": {"type": "boolean"}},
            "settings-memory",
        ),
        (
            MEMORY_ENTRY_ARCHIVE_ACTION_ID,
            "Archive a memory",
            "Move a saved memory to the memory archive.",
            "user",
            "none",
            {"memory_id": {"type": "integer"}},
            "settings-memory",
        ),
        (
            MEMORY_ENTRY_DELETE_ACTION_ID,
            "Delete a memory",
            "Permanently delete a saved or archived memory after confirmation.",
            "user",
            "operation_bound",
            {"memory_id": {"type": "integer"}},
            "settings-memory",
        ),
        (
            MEMORY_DREAMING_RUN_ACTION_ID,
            "Run memory dreaming",
            "Consolidate recent conversations into durable memories without returning memory content; "
            "the memory model then merges duplicates, learns lessons and writes a journal entry in the "
            "background. With undo, take back the latest dream.",
            "user",
            "operation_bound",
            {"undo": {"type": "boolean"}},
            "memory-dreaming",
        ),
        (
            LEARNED_SKILL_UPDATE_ACTION_ID,
            "Change a learned skill",
            "Stop using, use again, delete, or mark private or shareable a skill Vellum learned from a hand-off "
            "(Skills > Learned by Vellum). Private skills are never given to coding agents.",
            "user",
            "none",
            {"name": {"type": "string"}, "change": {"type": "string", "enum": ["stop", "resume", "delete", "private", "shareable"]}},
            "skills-learned",
        ),
        (
            LEARNED_SKILL_FEEDBACK_ACTION_ID,
            "Rate a learned skill use",
            "Say whether a learned skill worked when it was used in a chat. Three wins and the local model "
            "handles the task on its own; repeated failures retire the skill so the task is handed off again.",
            "user",
            "none",
            {"use_id": {"type": "string"}, "worked": {"type": "boolean"}},
            "skills-learned",
        ),
        (
            MEMORY_CLEANUP_PREVIEW_ACTION_ID,
            "Preview memory cleanup",
            "Count saved memories that are prompt text or one-off requests, without changing anything.",
            "user",
            "none",
            {},
            "settings-memory",
        ),
        (
            MEMORY_CLEANUP_RUN_ACTION_ID,
            "Clean up memory",
            "Archive saved memories that are prompt text or one-off requests, or restore them with undo.",
            "user",
            "operation_bound",
            {"undo": {"type": "boolean"}},
            "settings-memory",
        ),
        (
            MEMORY_CONVERSATIONS_IMPORT_ACTION_ID,
            "Import conversation memories",
            "Index existing local conversation turns into memory without returning their content.",
            "user",
            "operation_bound",
            {"limit": {"type": "integer", "minimum": 1, "maximum": 100000}},
            "memory-import",
        ),
        (
            MEMORY_ENTRY_SUPPRESS_ACTION_ID,
            "Stop using a memory",
            "Keep a memory but stop Vellum from mentioning or using it, or allow it again.",
            "user",
            "none",
            {"memory_id": {"type": "integer"}, "suppressed": {"type": "boolean"}},
            "settings-memory",
        ),
        (
            MEMORY_ENTRY_FEEDBACK_ACTION_ID,
            "Rate a recalled memory",
            "Mark a memory Vellum recalled as relevant or not relevant to tune future recall.",
            "user",
            "none",
            {"memory_id": {"type": "integer"}, "relevant": {"type": "boolean"}},
            "settings-memory",
        ),
        (
            MEMORY_CORRECTION_CREATE_ACTION_ID,
            "Correct the memory summary",
            "Save the user's correction to something in the memory summary as a stated correction.",
            "user",
            "none",
            {"correction": {"type": "string"}, "selection": {"type": "string"}},
            "settings-memory",
        ),
        (
            MEMORY_IMPORT_APPLY_ACTION_ID,
            "Import memories",
            "Save the reviewed items from a memory import plan. Additive only.",
            "user",
            "operation_bound",
            {"items": {"type": "array"}},
            "memory-import",
        ),
        (
            PROVIDER_CREDENTIAL_CONFIGURE_ACTION_ID,
            "Configure a provider credential",
            "Open the secure credential control, save a credential entered there, or clear it. Secrets are never returned.",
            "device",
            "operation_bound",
            {
                "provider": {"type": "string"},
                "secret": {"type": "string", "writeOnly": True},
                "api_key": {"type": "string", "writeOnly": True},
                "clear": {"type": "boolean"},
                "keep_chat_model": {"type": "boolean"},
            },
            "settings-provider-credentials",
        ),
        (
            ROUTING_POLICY_SET_ACTION_ID,
            "Set provider routing",
            "Update the global provider routing policy while preserving Vellum's privacy floor.",
            "process",
            "none",
            {
                "sort": {"enum": ["price", "latency", "throughput", None]},
                "only": {"type": ["array", "null"], "items": {"type": "string"}},
                "ignore": {"type": ["array", "null"], "items": {"type": "string"}},
                "order": {"type": ["array", "null"], "items": {"type": "string"}},
                "require_parameters": {"type": ["boolean", "null"]},
                "allow_fallbacks": {"type": ["boolean", "null"]},
            },
            "settings-routing",
        ),
        (
            ROUTING_MODEL_POLICY_SET_ACTION_ID,
            "Set model routing policy",
            "Set a model-specific provider routing policy while preserving Vellum's privacy floor.",
            "process",
            "none",
            {
                "model_id": {"type": "string", "minLength": 1},
                "policy": {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": {
                        "sort": {"enum": ["price", "latency", "throughput", None]},
                        "only": {"type": ["array", "null"], "items": {"type": "string"}},
                        "ignore": {"type": ["array", "null"], "items": {"type": "string"}},
                        "order": {"type": ["array", "null"], "items": {"type": "string"}},
                        "require_parameters": {"type": ["boolean", "null"]},
                        "allow_fallbacks": {"type": ["boolean", "null"]},
                    },
                },
            },
            "settings-routing",
        ),
        (
            ROUTING_MODEL_POLICY_REMOVE_ACTION_ID,
            "Remove model routing policy",
            "Remove a model-specific provider routing override after confirmation.",
            "process",
            "operation_bound",
            {"model_id": {"type": "string", "minLength": 1}},
            "settings-routing",
        ),
        (
            ROUTING_FALLBACKS_SET_ACTION_ID,
            "Set model fallbacks",
            "Replace the ordered OpenRouter model fallback chain.",
            "process",
            "none",
            {"models": {"type": "array", "items": {"type": "string"}}},
            "settings-routing",
        ),
        (
            ROUTING_CREDENTIAL_ADD_ACTION_ID,
            "Add routing credential",
            "Add a credential to the canonical provider pool after confirmation.",
            "device",
            "operation_bound",
            {
                "provider": {"enum": sorted(_ROUTING_PROVIDERS)},
                "label": {"type": "string", "minLength": 1, "maxLength": 120},
                "secret": {"type": "string", "minLength": 1, "writeOnly": True},
            },
            "settings-routing-credentials",
        ),
        (
            ROUTING_CREDENTIAL_REMOVE_ACTION_ID,
            "Remove routing credential",
            "Remove a credential from the canonical provider pool after confirmation.",
            "device",
            "operation_bound",
            {"credential_id": {"type": "string", "minLength": 1}},
            "settings-routing-credentials",
        ),
        (
            ROUTING_CREDENTIAL_STRATEGY_SET_ACTION_ID,
            "Set credential strategy",
            "Set how a provider credential pool chooses credentials.",
            "process",
            "none",
            {
                "provider": {"enum": sorted(_ROUTING_PROVIDERS)},
                "strategy": {"enum": [item.value for item in CredentialStrategy]},
            },
            "settings-routing",
        ),
        (
            ROUTING_POOL_RESET_ACTION_ID,
            "Reset a credential pool",
            "Clear transient health and cooldown state for a provider credential pool.",
            "process",
            "none",
            {"provider": {"enum": sorted(_ROUTING_PROVIDERS)}},
            "settings-routing",
        ),
    ]
    return [
        AppActionDefinition(
            id=action_id,
            version="1",
            owner="settings-runtime",
            title=title,
            description=description,
            scope=scope,
            access_class=CapabilityAccess.READ.value if action_id in {DEVICE_SETTINGS_INSPECT_ACTION_ID, MEMORY_CLEANUP_PREVIEW_ACTION_ID, 'speech.sign_in.status'} else CapabilityAccess.WRITE.value,
            confirmation_rule=confirmation,
            executor_location="server_and_client" if action_id == PROVIDER_CREDENTIAL_CONFIGURE_ACTION_ID else "server",
            supports_undo=False,
            idempotent=action_id != ROUTING_POOL_RESET_ACTION_ID,
            argument_schema={
                "type": "object",
                "additionalProperties": False,
                "properties": properties,
            },
            result_schema={
                "type": "object",
                "additionalProperties": True,
                "required": ["changed"],
                "properties": {"changed": {"type": "boolean"}},
            },
            ui_reference=ui_reference,
            audit_label=action_id,
        )
        for action_id, title, description, scope, confirmation, properties, ui_reference in specs
    ]


def _set_context_window(arguments: dict[str, Any]) -> dict[str, Any]:
    """Save the Settings / chat choice; the next budget uses it (context_sizing precedence)."""
    from agent.config import get_settings
    from agent.llm import context_sizing
    from agent.llm.providers import get_provider_registry
    local, cloud = arguments.get('local'), arguments.get('cloud')
    if arguments.get('window') is not None:
        # "Set the context to 64k": the window of the model in use, local or hosted.
        window = arguments['window']
        if get_provider_registry().current_model().id.startswith('ollama/'):
            local = 'auto' if window in {'auto', 'full'} else window
        else:
            cloud = 'full' if window in {'auto', 'full'} else window
    if local is None and cloud is None:
        raise SettingsRuntimeActionError('CONTEXT_WINDOW_INVALID', 'Choose a local window, a hosted-model cap, or both.')
    try:
        context_sizing.set_preferences(local=local, cloud=cloud)
    except (ValueError, OSError) as exc:
        raise SettingsRuntimeActionError('CONTEXT_WINDOW_INVALID', str(exc) or 'That window is not supported.') from None
    settings = get_settings()
    model_id = get_provider_registry().current_model().id
    state = context_sizing.describe(settings, model_id)
    pieces = []
    if local is not None:
        pieces.append('local models: ' + ('automatic' if local == 'auto' else f'{int(local):,} tokens'))
    if cloud is not None:
        pieces.append('hosted models: ' + ('full limit' if cloud == 'full' else f'up to {int(cloud):,} tokens'))
    note = ''
    if state['local_source'] == 'environment' and local is not None:
        note = ' OLLAMA_CONTEXT_LENGTH in .env still takes precedence for local models.'
    if state['cloud_source'] == 'environment' and cloud is not None:
        note += ' CLOUD_CONTEXT_LENGTH in .env still takes precedence for hosted models.'
    return {'changed': True, 'context_window': state, '_target_kind': 'context_window', '_target_id': 'local',
            '_message': 'Context window saved (' + '; '.join(pieces) + '). It applies from the next message.' + note}


def _update_learned_skill(arguments: dict[str, Any]) -> dict[str, Any]:
    from agent import handoffs

    name, change = str(arguments.get("name") or "").strip(), str(arguments.get("change") or "")
    if not name or handoffs.learned_skill(name) is None:
        raise SettingsRuntimeActionError("LEARNED_SKILL_NOT_FOUND", "That learned skill was not found.", unavailable=True)
    if change == "delete":
        handoffs.delete(name)
        return {"changed": True, "deleted": True, "name": name, "_target_kind": "learned_skill", "_target_id": name,
                "_message": "Learned skill deleted."}
    if change in {"stop", "resume"}:
        skill = handoffs.set_stopped(name, change == "stop")
        message = "Vellum stopped using this skill." if change == "stop" else "Vellum uses this skill again."
    elif change in {"private", "shareable"}:
        skill = handoffs.set_sensitivity(name, change)
        message = "Only Vellum uses this skill." if change == "private" else "Coding agents may use this skill too."
    else:
        raise SettingsRuntimeActionError("LEARNED_SKILL_CHANGE_INVALID", "Choose stop, resume, delete, private or shareable.")
    return {"changed": True, "skill": skill, "_target_kind": "learned_skill", "_target_id": name, "_message": message}


def _learned_skill_feedback(arguments: dict[str, Any]) -> dict[str, Any]:
    from agent import handoffs

    if not isinstance(arguments.get("worked"), bool):
        raise SettingsRuntimeActionError("LEARNED_SKILL_FEEDBACK_INVALID", "Say whether the skill worked.")
    skill = handoffs.feedback(str(arguments.get("use_id") or ""), arguments["worked"])
    if skill is None:
        raise SettingsRuntimeActionError("LEARNED_SKILL_USE_NOT_FOUND", "That skill use was not found.", unavailable=True)
    return {"changed": True, "skill": skill, "_target_kind": "learned_skill", "_target_id": skill["name"],
            "_message": "Thanks: it counts toward handling this alone." if arguments["worked"]
            else "Noted: if it keeps failing, Vellum hands this off again."}
