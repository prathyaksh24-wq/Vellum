from functools import lru_cache
import os
from pathlib import Path
from typing import Any, Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


# Installed code is immutable; the selected workspace owns settings and data.
# Source checkouts keep the same defaults as before.
from agent.desktop_runtime import SOURCE_ROOT, workspace_root

REPO_ROOT = workspace_root()
os.environ.setdefault("HF_HOME", str(REPO_ROOT / "data" / "cache" / "huggingface"))
os.environ.setdefault("TRANSFORMERS_CACHE", str(REPO_ROOT / "data" / "cache" / "huggingface" / "transformers"))


def _resolve_against_repo(p: Path) -> Path:
    """Resolve a path. If absolute, normalize. If relative, anchor to REPO_ROOT."""
    p = Path(p)
    if p.is_absolute():
        return p.resolve()
    return (REPO_ROOT / p).resolve()


class Settings(BaseSettings):
    # Anchor the .env file lookup to REPO_ROOT, not CWD. Otherwise starting
    # uvicorn from backend/ silently fails to load OPENROUTER_API_KEY etc.
    model_config = SettingsConfigDict(
        env_file=str(REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Vellum identity only; separate registrations from Calendar/YouTube connectors.
    account_google_client_id: str = Field(default="", alias="VELLUM_ACCOUNT_GOOGLE_CLIENT_ID")
    account_google_client_secret: str = Field(default="", alias="VELLUM_ACCOUNT_GOOGLE_CLIENT_SECRET", repr=False)
    account_github_client_id: str = Field(default="", alias="VELLUM_ACCOUNT_GITHUB_CLIENT_ID")
    account_github_client_secret: str = Field(default="", alias="VELLUM_ACCOUNT_GITHUB_CLIENT_SECRET", repr=False)
    account_supabase_url: str = Field(default="", alias="VELLUM_ACCOUNT_SUPABASE_URL")
    account_supabase_publishable_key: str = Field(default="", alias="VELLUM_ACCOUNT_SUPABASE_PUBLISHABLE_KEY", repr=False)

    # OpenRouter
    openrouter_api_key: str | None = Field(default=None, alias="OPENROUTER_API_KEY")
    openrouter_base_url: str = Field(
        default="https://openrouter.ai/api/v1",
        alias="OPENROUTER_BASE_URL",
    )

    # Direct provider keys (optional). When set, openai/* models bypass
    # OpenRouter and hit api.openai.com directly. Privacy contract differs:
    # the vendor's own data-retention policy applies, not OpenRouter's ZDR.
    openai_api_key: str | None = Field(default=None, alias="OPENAI_API_KEY")
    anthropic_api_key: str | None = Field(default=None, alias='ANTHROPIC_API_KEY', repr=False)
    kimi_api_key: str | None = Field(default=None, alias='KIMI_API_KEY', repr=False)
    xai_api_key: str | None = Field(default=None, alias='XAI_API_KEY', repr=False)
    opencode_api_key: str | None = Field(default=None, alias='OPENCODE_API_KEY', repr=False)
    meta_api_key: str | None = Field(default=None, alias='MODEL_API_KEY', repr=False)
    openai_base_url: str = Field(
        default="https://api.openai.com/v1",
        alias="OPENAI_BASE_URL",
    )
    # Local Ollama is the default brain. Cloud routes remain optional.
    ollama_base_url: str = Field(
        default="http://127.0.0.1:11434",
        alias="OLLAMA_BASE_URL",
    )
    ollama_request_timeout_seconds: float = Field(
        default=300.0,
        alias="OLLAMA_REQUEST_TIMEOUT_SECONDS",
    )
    # How long Ollama keeps the local model loaded after a request: its prompt
    # cache lives only while the model is loaded, like a cloud cache's TTL
    # (Anthropic 5 min / 1 h, OpenAI up to 24 h). Ollama's own default of 5 min
    # made a reply after a short pause reload the model and re-read the prompt.
    ollama_keep_alive: str = Field(default="1h", alias="OLLAMA_KEEP_ALIVE")
    # Transport ceiling; role budgets below choose the actual request window.
    ollama_context_length: int = Field(default=32768, ge=4096, le=262144, alias="OLLAMA_CONTEXT_LENGTH")
    # Unset: the main agent's window follows the chosen model's own limit.
    main_context_length: int | None = Field(default=None, ge=4096, le=2_000_000, alias="MAIN_CONTEXT_LENGTH")
    # Optional cost cap for hosted (non-Ollama) models; unset uses their full limit.
    cloud_context_length: int | None = Field(default=None, ge=4096, le=2_000_000, alias="CLOUD_CONTEXT_LENGTH")
    specialist_context_length: int = Field(default=16384, ge=4096, le=262144, alias="SPECIALIST_CONTEXT_LENGTH")
    context_summary_enabled: bool = Field(default=True, alias="CONTEXT_SUMMARY_ENABLED")
    context_summary_timeout_seconds: float = Field(default=20.0, ge=1, le=120, alias="CONTEXT_SUMMARY_TIMEOUT_SECONDS")
    context_compaction_enabled: bool = Field(default=True, alias="CONTEXT_COMPACTION_ENABLED")
    context_compaction_trigger_ratio: float = Field(default=.80, ge=.5, le=.95, alias="CONTEXT_COMPACTION_TRIGGER_RATIO")
    context_compaction_target_ratio: float = Field(default=.55, ge=.2, le=.8, alias="CONTEXT_COMPACTION_TARGET_RATIO")
    context_recent_turns: int = Field(default=4, ge=1, le=20, alias="CONTEXT_RECENT_TURNS")
    # Measure local models' real token counts once and scale estimates by them.
    context_token_calibration: bool = Field(default=True, alias="CONTEXT_TOKEN_CALIBRATION")
    # Summarize compacted ranges and keep a working state with the local model, after each turn.
    context_summaries_enabled: bool = Field(default=True, alias="CONTEXT_SUMMARIES_ENABLED")
    # Measure each local model's largest GPU-resident window once, after a reply.
    context_auto_size: bool = Field(default=True, alias="CONTEXT_AUTO_SIZE")
    ollama_batch_size: int = Field(default=1024, ge=32, le=2048, alias="OLLAMA_BATCH_SIZE")
    primary_model: str = Field(default="ollama/qwen3.5:9b", alias="PRIMARY_MODEL")
    model_picker_provider: Literal['ollama', 'openrouter', 'openai'] | None = Field(default=None, alias='MODEL_PICKER_PROVIDER')

    @field_validator('model_picker_provider', mode='before')
    @classmethod
    def _known_picker_provider(cls, value: Any) -> Any:
        # A source this build does not offer (one removed in an update) falls back to the
        # default instead of stopping the backend from starting.
        text = str(value or '').strip().casefold()
        return text if text in {'ollama', 'openrouter', 'openai'} else None
    fallback_model: str = Field(default="qwen/qwen3.5-35b-a3b", alias="FALLBACK_MODEL")
    # Empty: quick background work runs on the user's active chat model.
    fast_model: str = Field(default="", alias="FAST_MODEL")
    llm_routing_db_path: Path = Field(
        default=Path("data/llm-routing/routing.db"),
        alias="LLM_ROUTING_DB_PATH",
    )
    llm_routing_keyring_service: str = Field(
        default="vellum.llm",
        alias="LLM_ROUTING_KEYRING_SERVICE",
    )
    llm_routing_max_targets: int = Field(default=4, alias="LLM_ROUTING_MAX_TARGETS")
    llm_routing_max_transient_retries: int = Field(
        default=2,
        alias="LLM_ROUTING_MAX_TRANSIENT_RETRIES",
    )

    # Personal Intelligence / canonical Knowledge Core
    knowledge_core_enabled: bool = Field(default=True, alias="KNOWLEDGE_CORE_ENABLED")
    knowledge_shadow_write: bool = Field(default=True, alias="KNOWLEDGE_SHADOW_WRITE")
    knowledge_read_enabled: bool = Field(default=False, alias="KNOWLEDGE_READ_ENABLED")
    knowledge_tool_observation_learning: bool = Field(
        default=False,
        alias="KNOWLEDGE_TOOL_OBSERVATION_LEARNING",
    )
    knowledge_core_db_path: Path = Field(
        default=Path("data/knowledge/core.db"),
        alias="KNOWLEDGE_CORE_DB_PATH",
    )
    knowledge_blob_path: Path = Field(
        default=Path("data/knowledge/blobs"),
        alias="KNOWLEDGE_BLOB_PATH",
    )

    # One local embedding runtime; each model generation gets a fresh index.
    embedding_backend: Literal["ollama", "llama_server", "sentence_transformers"] = Field(default="ollama", alias="EMBEDDING_BACKEND")
    embedding_model: str = Field(default="embeddinggemma-2:270m-q8_0-text", alias="EMBEDDING_MODEL")
    embedding_model_revision: str = Field(default="c21dd30c1e38444d3b4faa091407b6fa97221447b4965d74931d43d7f09bbbfd", alias="EMBEDDING_MODEL_REVISION")
    embedding_dimensions: int = Field(default=768, ge=1, le=4096, alias="EMBEDDING_DIMENSIONS")
    embedding_batch_size: int = Field(default=16, ge=1, le=128, alias="EMBEDDING_BATCH_SIZE")
    embedding_timeout_seconds: float = Field(default=90, ge=1, le=300, alias="EMBEDDING_TIMEOUT_SECONDS")
    # Preserve data/embeddings/chroma for legacy rollback.
    chroma_path: Path | None = Field(default=Path("data/embeddings/chroma-embeddinggemma2-v1"), alias="CHROMA_PATH")

    # Privacy
    enable_pii_scrubbing: bool = Field(default=True, alias="ENABLE_PII_SCRUBBING")
    zdr_only: bool = Field(default=True, alias="ZDR_ONLY")
    privacy_mode: Literal[
        "local_only",
        "ask_before_sharing",
        "protect_for_me",
        "full_context",
    ] = Field(default="protect_for_me", alias="PRIVACY_MODE")
    privacy_receipt_path: Path = Field(
        default=Path("data/privacy/privacy-receipts.jsonl"), alias="PRIVACY_RECEIPT_PATH"
    )
    openrouter_provider_allowlist: str = Field(
        default="Fireworks,Together,DeepInfra,Azure,Amazon Bedrock,CoreWeave,DigitalOcean", alias="OPENROUTER_PROVIDER_ALLOWLIST"
    )
    openrouter_model_allowlist: str = Field(
        default=(
            "google/gemma-4-26b-a4b-it,google/gemma-4-31b-it,"
            "google/gemma-3-12b-it,qwen/qwen3.5-35b-a3b,minimax/minimax-m2.7,"
            "anthropic/claude-opus-5,anthropic/claude-opus-5-fast,"
            "anthropic/claude-opus-4.7,anthropic/claude-opus-4.6,"
            "anthropic/claude-sonnet-4.5,openai/gpt-5.6-sol-pro,"
            "openai/gpt-5.6-sol,openai/gpt-5.6-terra-pro,"
            "openai/gpt-5.6-terra,openai/gpt-5.6-luna-pro,"
            "openai/gpt-5.6-luna,openai/gpt-5.5,"
            "deepseek/deepseek-v4-pro,deepseek/deepseek-v4-flash-0731,"
            "deepseek/deepseek-v4-flash,"
            "google/gemini-3-flash-preview,google/gemini-2.5-pro,"
            "moonshotai/kimi-k3,moonshotai/kimi-k2.6"
        ),
        alias="OPENROUTER_MODEL_ALLOWLIST",
    )
    min_retrieval_score: float = Field(default=0.65, alias="MIN_RETRIEVAL_SCORE")
    max_context_chunks: int = Field(default=5, alias="MAX_CONTEXT_CHUNKS")
    max_context_tokens: int = Field(default=3000, alias="MAX_CONTEXT_TOKENS")
    enable_vector_search: bool = Field(default=False, alias="ENABLE_VECTOR_SEARCH")
    enable_cross_encoder_rerank: bool = Field(default=False, alias="ENABLE_CROSS_ENCODER_RERANK")
    enable_query_vector_storage: bool = Field(default=False, alias="ENABLE_QUERY_VECTOR_STORAGE")

    # MCP
    apify_mcp_url: str = Field(default="https://mcp.apify.com", alias="APIFY_MCP_URL")
    apify_api_token: str = Field(default="", alias="APIFY_API_TOKEN")
    apify_amazon_actor: str = Field(default="scrapeai/amazon-product-scraper", alias="APIFY_AMAZON_ACTOR")
    apify_youtube_actor: str = Field(default="majdijm/youtube-channel-scraper", alias="APIFY_YOUTUBE_ACTOR")
    serpapi_api_key: str = Field(default="", alias="SERPAPI_API_KEY")
    serpapi_base_url: str = Field(default="https://serpapi.com/search.json", alias="SERPAPI_BASE_URL")
    serpapi_log_path: Path = Field(default=Path("data/logs/serpapi-searches.jsonl"), alias="SERPAPI_LOG_PATH")
    exa_api_key: str = Field(default="", alias="EXA_API_KEY")
    exa_base_url: str = Field(default="https://api.exa.ai/search", alias="EXA_BASE_URL")
    exa_log_path: Path = Field(default=Path("data/logs/exa-searches.jsonl"), alias="EXA_LOG_PATH")
    brave_api_key: str = Field(default="", alias="BRAVE_API_KEY")
    brave_base_url: str = Field(default="https://api.search.brave.com/res/v1/web/search", alias="BRAVE_BASE_URL")
    brave_log_path: Path = Field(default=Path("data/logs/brave-searches.jsonl"), alias="BRAVE_LOG_PATH")
    tavily_api_key: str = Field(default="", alias="TAVILY_API_KEY")
    tavily_mcp_url: str = Field(default="https://mcp.tavily.com/mcp/", alias="TAVILY_MCP_URL")
    firecrawl_api_key: str = Field(default="", alias="FIRECRAWL_API_KEY")
    firecrawl_mcp_command: str = Field(default="npx", alias="FIRECRAWL_MCP_COMMAND")
    firecrawl_mcp_args: str = Field(default="-y firecrawl-mcp", alias="FIRECRAWL_MCP_ARGS")
    playwright_mcp_command: str = Field(default="npx", alias="PLAYWRIGHT_MCP_COMMAND")
    playwright_mcp_args: str = Field(default="-y @playwright/mcp@latest --isolated", alias="PLAYWRIGHT_MCP_ARGS")
    playwright_mcp_allow_mutations: bool = Field(default=False, alias="PLAYWRIGHT_MCP_ALLOW_MUTATIONS")
    browser_inactivity_timeout: int = Field(default=120, alias="BROWSER_INACTIVITY_TIMEOUT")
    browser_cleanup_interval: int = Field(default=30, alias="BROWSER_CLEANUP_INTERVAL")
    browser_headed: bool = Field(default=False, alias="BROWSER_HEADED")
    browser_snapshot_budget: int = Field(default=15000, alias="BROWSER_SNAPSHOT_BUDGET")
    browser_cache_dir: Path = Field(default=Path("data/browser-cache"), alias="BROWSER_CACHE_DIR")
    browser_executable_path: str = Field(default="", alias="BROWSER_EXECUTABLE_PATH")
    browser_cdp_url: str = Field(default="", alias="BROWSER_CDP_URL")
    browser_dialog_policy: Literal["must_respond", "auto_dismiss", "auto_accept"] = Field(
        default="must_respond",
        alias="BROWSER_DIALOG_POLICY",
    )
    browser_dialog_timeout_s: int = Field(default=300, alias="BROWSER_DIALOG_TIMEOUT_S")
    github_mcp_url: str = Field(default="https://api.githubcopilot.com/mcp/", alias="GITHUB_MCP_URL")
    github_mcp_token: str = Field(default="", alias="GITHUB_MCP_TOKEN")
    github_pat: str = Field(default="", alias="GITHUB_PAT")
    github_mcp_allow_writes: bool = Field(default=False, alias="GITHUB_MCP_ALLOW_WRITES")
    github_mcp_allow_destructive: bool = Field(default=False, alias="GITHUB_MCP_ALLOW_DESTRUCTIVE")
    git_tool_allow_writes: bool = Field(default=False, alias="GIT_TOOL_ALLOW_WRITES")
    x_tool_allow_private_reads: bool = Field(default=False, alias="X_TOOL_ALLOW_PRIVATE_READS")
    x_tool_allow_xai_fallback: bool = Field(default=False, alias="X_TOOL_ALLOW_XAI_FALLBACK")
    x_tool_allow_posts: bool = Field(default=False, alias="X_TOOL_ALLOW_POSTS")
    x_api_client_id: str = Field(default="", alias="X_API_CLIENT_ID")
    x_api_client_secret: str = Field(default="", alias="X_API_CLIENT_SECRET")
    youtube_oauth_client_id: str = Field(default="", alias="YOUTUBE_OAUTH_CLIENT_ID")
    youtube_oauth_client_secret: str = Field(default="", alias="YOUTUBE_OAUTH_CLIENT_SECRET")
    youtube_oauth_keyring_service: str = Field(
        default="vellum.youtube",
        alias="YOUTUBE_OAUTH_KEYRING_SERVICE",
    )
    youtube_oauth_account_label: str = Field(default="primary", alias="YOUTUBE_OAUTH_ACCOUNT_LABEL")
    youtube_push_callback_base: str = Field(default="", alias="YOUTUBE_PUSH_CALLBACK_BASE")
    youtube_push_relay_base: str = Field(default="", alias="YOUTUBE_PUSH_RELAY_BASE")
    youtube_push_relay_token: SecretStr = Field(default=SecretStr(""), alias="YOUTUBE_PUSH_RELAY_TOKEN")
    google_workspace_oauth_client_id: str = Field(default="", alias="GOOGLE_WORKSPACE_OAUTH_CLIENT_ID")
    google_workspace_oauth_client_secret: str = Field(default="", alias="GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET", repr=False)
    google_calendar_oauth_client_id: str = Field(default="", alias="GOOGLE_CALENDAR_OAUTH_CLIENT_ID")
    google_calendar_oauth_client_secret: str = Field(default="", alias="GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET")
    google_calendar_oauth_keyring_service: str = Field(
        default="vellum.google-calendar",
        alias="GOOGLE_CALENDAR_OAUTH_KEYRING_SERVICE",
    )
    google_calendar_oauth_account_label: str = Field(
        default="primary",
        alias="GOOGLE_CALENDAR_OAUTH_ACCOUNT_LABEL",
    )
    discord_application_id: str = Field(default="", alias="DISCORD_APPLICATION_ID")
    discord_bot_token: str = Field(default="", alias="DISCORD_BOT_TOKEN")
    discord_allowed_guild_ids: str = Field(default="", alias="DISCORD_ALLOWED_GUILD_IDS")
    discord_allowed_channel_ids: str = Field(default="", alias="DISCORD_ALLOWED_CHANNEL_IDS")
    discord_intelligence_sync_enabled: bool = Field(default=True, alias="DISCORD_INTELLIGENCE_SYNC_ENABLED")
    obsidian_api_key: str = Field(default="", alias="OBSIDIAN_API_KEY")
    obsidian_mcp_url: str = Field(default="https://127.0.0.1:27124/mcp/", alias="OBSIDIAN_MCP_URL")
    obsidian_mcp_use_stream: bool = Field(default=False, alias="OBSIDIAN_MCP_USE_STREAM")
    obsidian_mcp_verify_ssl: bool = Field(default=False, alias="OBSIDIAN_MCP_VERIFY_SSL")
    obsidian_mcp_allow_writes: bool = Field(default=False, alias="OBSIDIAN_MCP_ALLOW_WRITES")
    obsidian_mcp_allow_destructive: bool = Field(default=False, alias="OBSIDIAN_MCP_ALLOW_DESTRUCTIVE")
    obsidian_mcp_allow_commands: bool = Field(default=False, alias="OBSIDIAN_MCP_ALLOW_COMMANDS")
    context7_mcp_url: str = Field(default="https://mcp.context7.com/mcp", alias="CONTEXT7_MCP_URL")
    context7_api_key: str = Field(default="", alias="CONTEXT7_API_KEY")
    gitmcp_mcp_url: str = Field(default="https://gitmcp.io/docs", alias="GITMCP_MCP_URL")
    context_mode_mcp_command: str = Field(default="npx", alias="CONTEXT_MODE_MCP_COMMAND")
    context_mode_mcp_args: str = Field(default="-y context-mode", alias="CONTEXT_MODE_MCP_ARGS")
    mcp_timeout_seconds: int = Field(default=300, alias="MCP_TIMEOUT_SECONDS")

    # Web provider registry (Hermes-style backend selection)
    web_backend: str = Field(default="", alias="WEB_BACKEND")
    web_search_backend: str = Field(default="", alias="WEB_SEARCH_BACKEND")
    web_extract_backend: str = Field(default="", alias="WEB_EXTRACT_BACKEND")
    tavily_base_url: str = Field(default="https://api.tavily.com", alias="TAVILY_BASE_URL")
    firecrawl_base_url: str = Field(default="https://api.firecrawl.dev", alias="FIRECRAWL_BASE_URL")
    exa_contents_url: str = Field(default="https://api.exa.ai/contents", alias="EXA_CONTENTS_URL")
    web_extract_char_limit: int = Field(default=15000, alias="WEB_EXTRACT_CHAR_LIMIT")
    web_extract_cache_dir: Path = Field(default=Path("data/web-cache"), alias="WEB_EXTRACT_CACHE_DIR")

    # Tool search (progressive tool disclosure)
    tool_search_enabled: str = Field(default="auto", alias="TOOL_SEARCH_ENABLED")
    tool_search_threshold_ratio: float = Field(default=0.005, alias="TOOL_SEARCH_THRESHOLD_RATIO")
    tool_search_listing_max_tokens: int = Field(default=512, alias="TOOL_SEARCH_LISTING_MAX_TOKENS")
    tool_search_context_length: int = Field(default=0, alias="TOOL_SEARCH_CONTEXT_LENGTH")

    # Agent
    thread_id: str = Field(default="default", alias="THREAD_ID")
    cloud_escalation_model: str = Field(default="google/gemini-2.5-pro", alias="CLOUD_ESCALATION_MODEL")
    cloud_escalation_enabled: bool = Field(default=True, alias="CLOUD_ESCALATION_ENABLED")
    llm_request_timeout_seconds: float = Field(default=30.0, alias="LLM_REQUEST_TIMEOUT_SECONDS")
    llm_stream_timeout_seconds: float = Field(default=90.0, alias="LLM_STREAM_TIMEOUT_SECONDS")
    # A local model emits a tool call only once it is fully written, so a long
    # argument (a whole SKILL.md or plugin file) is silent for minutes.
    llm_local_stream_timeout_seconds: float = Field(default=600.0, alias="LLM_LOCAL_STREAM_TIMEOUT_SECONDS")
    honcho_base_url: str = Field(default="http://localhost:8001", alias="HONCHO_BASE_URL")
    honcho_app_id: str = Field(default="vellum", alias="HONCHO_APP_ID")
    honcho_user_id: str = Field(default="default", alias="HONCHO_USER_ID")
    memory_extension_providers: str = Field(default="", alias="MEMORY_EXTENSION_PROVIDERS")
    hindsight_memory_enabled: bool = Field(default=False, alias="HINDSIGHT_MEMORY_ENABLED")
    hindsight_api_key: SecretStr = Field(default=SecretStr(""), alias="HINDSIGHT_API_KEY", repr=False)
    hindsight_api_url: str = Field(default="http://localhost:8888", alias="HINDSIGHT_API_URL")
    hindsight_bank_id: str = Field(default="vellum", alias="HINDSIGHT_BANK_ID")
    hindsight_budget: str = Field(default="mid", alias="HINDSIGHT_BUDGET")
    # Local model for memory work: picking relevant memories, writing the
    # About-you summary, planning memory edits and parsing imports.
    memory_llm_model: str = Field(default="gemma4:12b", alias="MEMORY_LLM_MODEL")
    # Embedded memory engines (no Docker). Provider/model default to the user's
    # own model source; see agent.memory.engines.llm_routing.
    memory_engines_enabled: bool = Field(default=True, alias="MEMORY_ENGINES_ENABLED")
    memory_engine_provider: str = Field(default="", alias="MEMORY_ENGINE_PROVIDER")
    memory_engine_model: str = Field(default="", alias="MEMORY_ENGINE_MODEL")
    memory_recall_timeout_seconds: float = Field(default=3.0, ge=0.5, le=60, alias="MEMORY_RECALL_TIMEOUT_SECONDS")
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = Field(
        default="INFO",
        alias="LOG_LEVEL",
    )
    enable_nightly_digest: bool = Field(default=True, alias="ENABLE_NIGHTLY_DIGEST")
    voice_enabled: bool = Field(default=True, alias="VOICE_ENABLED")
    voice_stt_engine: str = Field(default="moonshine", alias="VOICE_STT_ENGINE")
    voice_stt_model: str = Field(default="tiny", alias="VOICE_STT_MODEL")
    voice_tts_engine: str = Field(default="kokoro", alias="VOICE_TTS_ENGINE")
    voice_tts_voice: str = Field(default="af_heart", alias="VOICE_TTS_VOICE")
    voice_tts_speed: float = Field(default=1.0, alias="VOICE_TTS_SPEED")
    voice_model_dir: Path = Field(default=Path("data/models/voice"), alias="VOICE_MODEL_DIR")

    voice_startup_timeout_seconds: float = Field(default=300.0, alias="VOICE_STARTUP_TIMEOUT_SECONDS")
    voice_turn_timeout_seconds: float = Field(default=180.0, alias="VOICE_TURN_TIMEOUT_SECONDS")
    voice_max_input_seconds: float = Field(default=90.0, alias="VOICE_MAX_INPUT_SECONDS")
    voice_max_upload_bytes: int = Field(default=10 * 1024 * 1024, alias="VOICE_MAX_UPLOAD_BYTES")
    voice_max_output_tokens: int = Field(default=512, alias="VOICE_MAX_OUTPUT_TOKENS")
    voice_max_sessions: int = Field(default=4, alias="VOICE_MAX_SESSIONS")
    dictation_enabled: bool = Field(default=True, alias="DICTATION_ENABLED")
    dictation_model_dir: Path = Field(default=Path("data/models/whisper-large-v3-turbo"), alias="DICTATION_MODEL_DIR")
    dictation_device: Literal["auto", "cpu", "cuda"] = Field(default="auto", alias="DICTATION_DEVICE")

    # Computer use
    computer_use_allow_desktop: bool = Field(default=False, alias="COMPUTER_USE_ALLOW_DESKTOP")
    computer_use_screenshot_dir: Path = Field(
        default=Path("data/computer-use/screenshots"),
        alias="COMPUTER_USE_SCREENSHOT_DIR",
    )
    computer_use_activity_overlay: bool = Field(default=True, alias="COMPUTER_USE_ACTIVITY_OVERLAY")
    computer_use_exclusive_control: bool = Field(default=True, alias="COMPUTER_USE_EXCLUSIVE_CONTROL")
    computer_use_guard_watchdog_seconds: float = Field(default=20.0, alias="COMPUTER_USE_GUARD_WATCHDOG_SECONDS")

    @field_validator(
        "chroma_path",
        "knowledge_core_db_path",
        "knowledge_blob_path",
        "voice_model_dir",
        "dictation_model_dir",
        "computer_use_screenshot_dir",
        "llm_routing_db_path",
        "privacy_receipt_path",
        "web_extract_cache_dir",
        mode="before",
    )
    @classmethod
    def expand_path(cls, value: str | Path | None) -> Path | None:
        if value in (None, ""):
            return None
        return Path(str(value)).expanduser()

    @model_validator(mode="after")
    def validate_paths_and_privacy(self) -> "Settings":
        if self.context_compaction_target_ratio >= self.context_compaction_trigger_ratio:
            raise ValueError("CONTEXT_COMPACTION_TARGET_RATIO must be below CONTEXT_COMPACTION_TRIGGER_RATIO.")
        # Resolve relative paths against the REPO ROOT, not CWD. Embedded Chroma
        # uses the path as its storage location, so a CWD-dependent path would
        # produce split-brain databases (one when started from Vellum/, another
        # from Vellum/backend/).
        if self.chroma_path is not None:
            self.chroma_path = _resolve_against_repo(self.chroma_path)
        self.knowledge_core_db_path = _resolve_against_repo(self.knowledge_core_db_path)
        self.knowledge_blob_path = _resolve_against_repo(self.knowledge_blob_path)
        self.voice_model_dir = _resolve_against_repo(self.voice_model_dir)
        self.dictation_model_dir = _resolve_against_repo(self.dictation_model_dir)
        self.computer_use_screenshot_dir = _resolve_against_repo(self.computer_use_screenshot_dir)
        self.llm_routing_db_path = _resolve_against_repo(self.llm_routing_db_path)
        self.privacy_receipt_path = _resolve_against_repo(self.privacy_receipt_path)
        self.web_extract_cache_dir = _resolve_against_repo(self.web_extract_cache_dir)

        if not self.enable_pii_scrubbing:
            raise ValueError("ENABLE_PII_SCRUBBING must remain true for cloud-capable modes.")
        if not self.reviewed_openrouter_providers:
            raise ValueError("OPENROUTER_PROVIDER_ALLOWLIST cannot be empty.")
        if not self.reviewed_openrouter_models:
            raise ValueError("OPENROUTER_MODEL_ALLOWLIST cannot be empty.")
        if not self.zdr_only:
            raise ValueError("ZDR_ONLY must remain true for this privacy-first agent.")
        if not 0 <= self.min_retrieval_score <= 1:
            raise ValueError("MIN_RETRIEVAL_SCORE must be between 0 and 1.")
        if self.max_context_chunks < 1:
            raise ValueError("MAX_CONTEXT_CHUNKS must be at least 1.")
        if self.max_context_tokens < 1:
            raise ValueError("MAX_CONTEXT_TOKENS must be at least 1.")
        if self.llm_routing_max_targets < 1:
            raise ValueError("LLM_ROUTING_MAX_TARGETS must be at least 1.")
        if self.llm_routing_max_transient_retries < 0:
            raise ValueError("LLM_ROUTING_MAX_TRANSIENT_RETRIES cannot be negative.")
        if self.mcp_timeout_seconds < 1:
            raise ValueError("MCP_TIMEOUT_SECONDS must be at least 1.")
        if self.llm_request_timeout_seconds <= 0:
            raise ValueError("LLM_REQUEST_TIMEOUT_SECONDS must be greater than 0.")
        if self.llm_stream_timeout_seconds <= 0:
            raise ValueError("LLM_STREAM_TIMEOUT_SECONDS must be greater than 0.")
        if self.ollama_request_timeout_seconds <= 0:
            raise ValueError("OLLAMA_REQUEST_TIMEOUT_SECONDS must be greater than 0.")
        if not self.ollama_base_url.startswith(("https://", "http://")):
            raise ValueError("OLLAMA_BASE_URL must be an HTTP(S) URL.")
        if self.voice_stt_engine not in {"moonshine"}:
            raise ValueError("VOICE_STT_ENGINE must be moonshine.")
        if self.voice_tts_engine not in {"kokoro"}:
            raise ValueError("VOICE_TTS_ENGINE must be kokoro.")
        if self.voice_tts_speed <= 0:
            raise ValueError("VOICE_TTS_SPEED must be greater than 0.")
        if self.voice_startup_timeout_seconds <= 0:
            raise ValueError("VOICE_STARTUP_TIMEOUT_SECONDS must be greater than 0.")
        if self.voice_turn_timeout_seconds <= 0:
            raise ValueError("VOICE_TURN_TIMEOUT_SECONDS must be greater than 0.")
        if self.voice_max_input_seconds <= 0:
            raise ValueError("VOICE_MAX_INPUT_SECONDS must be greater than 0.")
        if self.voice_max_upload_bytes < 44:
            raise ValueError("VOICE_MAX_UPLOAD_BYTES must fit a WAV header.")
        if self.voice_max_output_tokens < 1:
            raise ValueError("VOICE_MAX_OUTPUT_TOKENS must be at least 1.")
        if self.voice_max_sessions < 1:
            raise ValueError("VOICE_MAX_SESSIONS must be at least 1.")
        if not self.apify_mcp_url.startswith(("https://", "http://")):
            raise ValueError("APIFY_MCP_URL must be an HTTP(S) URL.")
        if not self.serpapi_base_url.startswith(("https://", "http://")):
            raise ValueError("SERPAPI_BASE_URL must be an HTTP(S) URL.")
        if not self.exa_base_url.startswith(("https://", "http://")):
            raise ValueError("EXA_BASE_URL must be an HTTP(S) URL.")
        if not self.brave_base_url.startswith(("https://", "http://")):
            raise ValueError("BRAVE_BASE_URL must be an HTTP(S) URL.")
        if not self.tavily_mcp_url.startswith(("https://", "http://")):
            raise ValueError("TAVILY_MCP_URL must be an HTTP(S) URL.")
        if not self.tavily_base_url.startswith(("https://", "http://")):
            raise ValueError("TAVILY_BASE_URL must be an HTTP(S) URL.")
        if not self.firecrawl_base_url.startswith(("https://", "http://")):
            raise ValueError("FIRECRAWL_BASE_URL must be an HTTP(S) URL.")
        if not self.exa_contents_url.startswith(("https://", "http://")):
            raise ValueError("EXA_CONTENTS_URL must be an HTTP(S) URL.")
        if not self.github_mcp_url.startswith(("https://", "http://")):
            raise ValueError("GITHUB_MCP_URL must be an HTTP(S) URL.")
        if not self.obsidian_mcp_url.startswith(("https://", "http://")):
            raise ValueError("OBSIDIAN_MCP_URL must be an HTTP(S) URL.")
        if not self.context7_mcp_url.startswith(("https://", "http://")):
            raise ValueError("CONTEXT7_MCP_URL must be an HTTP(S) URL.")
        if not self.gitmcp_mcp_url.startswith(("https://", "http://")):
            raise ValueError("GITMCP_MCP_URL must be an HTTP(S) URL.")

        return self

    @property
    def reviewed_openrouter_providers(self) -> tuple[str, ...]:
        return tuple(
            value
            for raw in self.openrouter_provider_allowlist.split(",")
            if (value := raw.strip())
        )

    @property
    def reviewed_openrouter_models(self) -> tuple[str, ...]:
        return tuple(
            value
            for raw in self.openrouter_model_allowlist.split(",")
            if (value := raw.strip())
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    settings = Settings()
    from agent.rag.embedding_profile import apply_pinned

    apply_pinned(settings, REPO_ROOT)  # this install's pinned embedding model, unless set explicitly
    return settings


settings = get_settings()
