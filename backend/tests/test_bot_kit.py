"""A bot works with its own tools, prompt and memory, not Vellum's; Vellum hands tasks to the bots."""
import asyncio
import json

import pytest
from langchain_core.messages import HumanMessage

from agent.bots import kit
from agent.bots import settings as settings_module
from agent.bots.memory import BotMemory, MemoryError_
from agent.bots.persona import bot_scope
from agent.bots.settings import BotSettingsStore, SettingsError


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("VELLUM_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setattr(settings_module, "_instance", BotSettingsStore(tmp_path / "data" / "bots" / "settings.json"))
    return tmp_path


NOVA = {"id": "nova", "name": "Nova", "job": "research", "approval": "ask", "works_on": "auto"}


def _names(plan):
    from agent.graph.agent import _tools_for
    return {tool.name for tool in _tools_for(plan)[0]}


def test_a_built_in_bot_has_only_its_specialist(workspace):
    bot = kit.builtin_bot("x")
    assert bot["specialist"] == "XAgent" and bot["builtIn"]
    assert _names(kit.toolset(bot)) == {"update_plan", "bot_memory", "x_tools"}


def test_a_users_bot_has_its_access_and_nothing_of_vellums(workspace):
    names = _names(kit.toolset(NOVA))
    assert names == {"update_plan", "bot_memory", "web_search", "web_extract", "web_extract_pages", "web_research",
                     "image_generate", "bot_computer"}
    settings_module.settings_store().patch("nova", {"browser": False, "toolsOff": ["images"], "memoryEnabled": False})
    assert _names(kit.toolset({**NOVA, "works_on": "off"})) == {"update_plan"}


def test_connected_apps_switch_and_email_group(workspace):
    settings_module.settings_store().patch("nova", {"apps": True})
    names = _names(kit.toolset(NOVA))
    assert "gmail_users_messages_send" in names and "linear_list_issues" in names
    assert not {"app_action", "skill_manage", "vellum_chats", "delegate_to_agent", "ask_bot"} & names
    settings_module.settings_store().patch("nova", {"toolsOff": ["email"]})
    names = _names(kit.toolset(NOVA))
    assert "linear_list_issues" in names and not any(n.startswith("gmail_") for n in names)


def test_vellum_keeps_its_tools_and_can_ask_bots(workspace):
    names = _names(None)
    assert {"ask_bot", "delegate_to_agent", "app_action"} <= names


def test_a_bots_prompt_is_its_own(workspace):
    from agent.graph.agent import HARNESS_IDENTITY, _assemble_vellum_prompt
    BotMemory("nova").write("MEMORY.md", "- The user's team ships on Fridays\n")
    with bot_scope(NOVA):
        messages = _assemble_vellum_prompt({"messages": [HumanMessage(content="hi")]}, {"configurable": {"thread_id": "t1"}})
    system = messages[0].content
    assert "Your name is Nova" in system and "ships on Fridays" in system and "bot_memory" in system
    assert HARNESS_IDENTITY not in system and "app_action" not in system


def test_memory_files_journal_and_undo(workspace):
    memory = BotMemory("nova")
    memory.update("append", "Prefers short answers")
    memory.write("clients.md", "Acme\n")
    view = memory.view()
    assert "Prefers short answers" in view["index"] and view["topics"][0]["name"] == "clients.md"
    memory.update("supersede", "Prefers detailed answers", old_text="Prefers short answers")
    assert "~~Prefers short answers~~" in memory.view()["index"]
    # An edit made outside Vellum (Claude Code in the folder) is journaled too, and can be undone.
    (memory.home / "MEMORY.md").write_text("rewritten\n", encoding="utf-8")
    entry = memory.view()["journal"][0]
    assert entry["author"] == "outside"
    assert "Prefers detailed answers" in memory.revert(entry["id"])["index"]
    with pytest.raises(MemoryError_):
        memory.write("../escape.md", "x")
    memory.log("Sent the weekly report")
    assert "MEMORY" not in memory.prompt_text(include_topics=True).split("### memory/clients.md")[1]


def test_settings_are_checked(workspace):
    store = settings_module.settings_store()
    with pytest.raises(SettingsError):
        store.patch("nova", {"evil": 1})
    with pytest.raises(SettingsError):
        store.patch("nova", {"toolsOff": ["everything"]})
    assert store.patch("nova", {"replyStyle": "conversational"}) == {"replyStyle": "conversational"}
    assert store.patch("nova", {"replyStyle": None}) == {}


def test_bots_dont_hand_work_to_each_other(workspace):
    tool = kit.ask_bot_tool()
    with bot_scope(NOVA):
        result = json.loads(asyncio.run(tool.coroutine(bot="quill", task="hi")))
    assert not result["ok"]
