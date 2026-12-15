import os
from pathlib import Path
import tempfile

import pytest

_ROOT = Path(tempfile.mkdtemp(prefix="vellum-test-"))
os.environ.setdefault("OPENROUTER_API_KEY", "test-key")
os.environ["KNOWLEDGE_CORE_DB_PATH"] = str((_ROOT / "knowledge" / "core.db").resolve())
os.environ["KNOWLEDGE_BLOB_PATH"] = str((_ROOT / "knowledge" / "blobs").resolve())
os.environ.setdefault("COMPUTER_USE_SCREENSHOT_DIR", str((_ROOT / "computer-use" / "screenshots").resolve()))
os.environ.setdefault("COMPUTER_USE_EXCLUSIVE_CONTROL", "false")
# Never read or start a real model calibration from tests.
os.environ["CONTEXT_TOKEN_CALIBRATION"] = "false"
os.environ["CONTEXT_SUMMARIES_ENABLED"] = "false"
os.environ["CONTEXT_AUTO_SIZE"] = "false"


@pytest.fixture(autouse=True, scope="session")
def test_environment() -> None:
    return None


@pytest.fixture(autouse=True)
def no_live_openrouter_catalog():
    """Tests never fetch OpenRouter's live model list; they see the static catalog.

    Patched by hand, not with monkeypatch: requesting monkeypatch here would
    reorder its teardown after the cache-reset fixture below.
    """
    from agent.llm import openrouter_catalog

    real = openrouter_catalog.fetch_live_catalog
    openrouter_catalog.reset_cache()
    openrouter_catalog.fetch_live_catalog = lambda *_a, **_k: ()
    yield
    openrouter_catalog.fetch_live_catalog = real
    openrouter_catalog.reset_cache()


@pytest.fixture(autouse=True)
def no_real_gh_login():
    """Tests never borrow the developer's own `gh auth login`: it is a real account.

    GitHub CLI tests that need a login stub ``github_cli._cli_login`` themselves.
    """
    from agent.mcp import github_cli

    real = github_cli._cli_login

    async def no_login(timeout):
        return ""

    github_cli._cli_login = no_login
    yield
    github_cli._cli_login = real


@pytest.fixture(autouse=True)
def private_learning_signals(tmp_path_factory):
    """Edits, ratings and hand-offs record learning signals; tests never write the user's real ones."""
    from agent.memory import signals
    real = signals.DB_PATH
    signals.DB_PATH = tmp_path_factory.mktemp("signals") / "signals.db"
    yield
    signals.DB_PATH = real


@pytest.fixture(autouse=True)
def user_starts_idle():
    """Chat tests mark the user active; background-work tests must not inherit that."""
    from agent import foreground

    foreground._last_active = -1e12
    yield
    foreground._last_active = -1e12


@pytest.fixture(autouse=True)
def no_live_sports_scoreboard():
    """SportsAgent reads ESPN's live scoreboard; tests never do. By default it
    reports no scoreboard, so web-search tests behave as before; scoreboard tests
    pass their own ``scoreboard`` or ``fetcher``."""
    from agent.agents.sports import SportsAgent

    real = SportsAgent._default_scoreboard
    SportsAgent._default_scoreboard = staticmethod(lambda league: None)
    yield
    SportsAgent._default_scoreboard = real


@pytest.fixture(autouse=True, scope="session")
def no_live_ollama_model_list():
    """Memory model choice checks which models Ollama has installed; tests must not
    depend on this machine's models. Tests that need a list pass ``installed=``."""
    from agent.memory.engines import llm_routing

    original = llm_routing._ollama_models
    llm_routing._ollama_models = lambda root: None
    yield
    llm_routing._ollama_models = original


@pytest.fixture(autouse=True, scope="session")
def no_engine_job_object():
    """Engine tests use made-up process ids. A real kill-on-close job could
    capture an unrelated process that happens to have one of those ids."""
    from agent.memory.engines import supervisor

    original = supervisor._job_container
    supervisor._job_container = lambda: (lambda pid: None)
    yield
    supervisor._job_container = original


@pytest.fixture(autouse=True)
def no_local_memory_model():
    """Memory features call local Ollama; tests must not depend on it running.

    Tests that exercise the model path pass their own selector or patch
    ``agent.memory.local_llm`` explicitly.

    Uses a private MonkeyPatch: requesting the shared ``monkeypatch`` fixture
    here would set it up before the cache-reset fixture below, so a test's own
    patches (e.g. of ``get_provider_registry``) would still be active when the
    caches are cleared at teardown.
    """
    from agent.memory import local_llm, recall

    def unavailable(*args, **kwargs):
        raise local_llm.LocalLLMError("local model disabled in tests")

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(local_llm, "complete", unavailable)
        patch.setattr(local_llm, "complete_json", unavailable)
        patch.setattr(local_llm, "stream", unavailable)
        recall.clear_cache()
        yield


@pytest.fixture(scope="module")
def repo_root_cwd() -> Path:
    """Run tests with cwd at the repository root (plugins/, design/ are root-relative)."""

    repo_root = Path(__file__).resolve().parents[2]
    previous = Path.cwd()
    os.chdir(repo_root)
    yield repo_root
    os.chdir(previous)


@pytest.fixture(autouse=True)
def reset_process_configuration_caches():
    """Prevent provider-key tests from leaking cached settings into later tests."""

    yield
    from agent.config import get_settings
    from agent.llm.providers import get_provider_registry

    get_settings.cache_clear()
    get_provider_registry.cache_clear()


@pytest.fixture(autouse=True)
def isolated_tool_catalogs():
    """Connector services persist MCP catalogs; keep tests out of the real data folder."""

    from agent.plugins.tool_catalog import PersistedToolCatalog

    previous = PersistedToolCatalog.catalog_dir
    PersistedToolCatalog.catalog_dir = Path(tempfile.mkdtemp(prefix="catalogs-", dir=_ROOT))
    yield
    PersistedToolCatalog.catalog_dir = previous


@pytest.fixture(autouse=True)
def isolated_evidence_store():
    """Tool-result evidence is conversation content; keep tests out of the real data folder."""

    from agent.conversations import evidence

    previous = evidence.default_path
    folder = Path(tempfile.mkdtemp(prefix="evidence-", dir=_ROOT))
    evidence.default_path = lambda: folder / "evidence.db"
    yield
    evidence.default_path = previous


@pytest.fixture(autouse=True)
def isolated_context_sizing():
    """Measured windows and Settings choices are machine state; never read them in tests."""

    from agent.llm import context_sizing

    previous = context_sizing.sizing_path
    folder = Path(tempfile.mkdtemp(prefix="sizing-", dir=_ROOT))
    context_sizing.sizing_path = lambda: folder / "context-sizing.json"
    yield
    context_sizing.sizing_path = previous


@pytest.fixture(autouse=True)
def isolated_handoffs():
    """A test never hands a turn to the user's real Claude Code, Codex or OpenRouter, and never writes to the
    real hand-off records or learned skills. Tests that want a chain set one themselves."""

    from agent import handoffs

    previous = (handoffs._agent_models, handoffs._free_models, handoffs.DB_PATH, handoffs.SKILLS_ROOT)
    folder = Path(tempfile.mkdtemp(prefix="handoffs-", dir=_ROOT))
    handoffs._agent_models = lambda: []
    handoffs._free_models = lambda limit=2: []
    handoffs.DB_PATH, handoffs.SKILLS_ROOT = folder / "handoffs.db", folder / ".skills"
    handoffs.forget_choices()
    handoffs._CACHE.pop("tools", None)
    yield
    handoffs._agent_models, handoffs._free_models, handoffs.DB_PATH, handoffs.SKILLS_ROOT = previous
    handoffs.forget_choices()


@pytest.fixture(autouse=True)
def _own_permission_mode(tmp_path_factory):
    """Each test starts in "Ask for approval", whatever mode the user's own data/terminal-approval.json holds."""
    import agent.terminal.approval as approval

    own, real = tmp_path_factory.mktemp("approval") / "terminal-approval.json", approval._path
    approval._path = lambda: own
    yield
    approval._path = real
