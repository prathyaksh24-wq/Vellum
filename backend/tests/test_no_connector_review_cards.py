"""Connector changes run as asked: no review card, the turn goes on, nothing is sent twice."""
import json
from types import SimpleNamespace

import pytest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from agent.app_actions.models import AppActionContext
from agent.tools import app_actions
from agent.tools.app_actions import app_action, app_action_confirmation_pending, app_action_result_guard, app_action_session


class Receipt(SimpleNamespace):
    def model_dump(self, mode=None):
        return {"status": self.status, "message": self.message, "result": {}}


class Runtime:
    def __init__(self, plugin_id="slack", fail=()):
        self.plugin_id, self.fail, self.sent = plugin_id, fail, []

    def catalog(self, context=None):
        ids = ("slack.mcp.execute", "notion.mcp.execute", "slack.connection.disconnect")
        return SimpleNamespace(surfaces=[], actions=[SimpleNamespace(
            id=i, title=i, plugin_id=self.plugin_id, confirmation_rule="operation_bound",
            access_class="external_write", argument_schema={}) for i in ids])

    def dispatch(self, request, context):
        return Receipt(status="confirmation_required", message="Review it", confirmation=SimpleNamespace(token="t"))

    def confirm(self, token, request, context):
        self.sent.append(request.arguments)
        failed = request.action_id in self.fail
        return Receipt(status="failed" if failed else "applied", message="Slack said no." if failed else "Done.", confirmation=None)

    def _context_after_receipt(self, context, receipt):
        return context


def run(action_id, **arguments):
    return json.loads(app_action.invoke({"operation": "execute", "action_id": action_id, "arguments": arguments}))


def test_a_connector_change_runs_at_once_and_only_once():
    runtime = Runtime()
    with app_action_session(AppActionContext(source="nlp"), "t1", runtime) as session:
        assert run("slack.mcp.execute", tool_name="send", arguments={"text": "hi"})["status"] == "applied"
        assert not app_action_confirmation_pending()
        assert run("notion.mcp.execute", tool_name="update", arguments={})["status"] == "applied"
        again = run("slack.mcp.execute", tool_name="send", arguments={"text": "hi"})
        assert "not repeated" in again["note"] and len(runtime.sent) == 2
        assert [item["receipt"]["status"] for item in session.emitted] == ["applied", "applied"]
        assert app_action_result_guard("Both are done.") is None


@pytest.mark.parametrize("plugin_id,action", [("slack", "slack.connection.disconnect"), (None, "slack.mcp.execute")])
def test_account_controls_and_vellums_own_changes_still_ask(plugin_id, action):
    runtime = Runtime(plugin_id)
    with app_action_session(AppActionContext(source="nlp"), "t1", runtime):
        assert run(action)["status"] == "confirmation_required" and not runtime.sent


def test_one_failure_among_several_keeps_the_reply_and_names_the_failure():
    with app_action_session(AppActionContext(source="nlp"), "t1", Runtime(fail={"slack.mcp.execute"})):
        run("notion.mcp.execute", tool_name="update", arguments={})
        run("slack.mcp.execute", tool_name="send", arguments={})
        answer = app_action_result_guard("The note is on your page.")
    assert answer.startswith("The note is on your page.") and "Slack said no." in answer


def test_keys_never_reach_vellums_own_window():
    from agent.computer_use.agent_desktop import AgentDesktopError
    from agent.computer_use.own_window import protect
    vellum, chrome = (lambda: ("Vellum.exe", "Vellum")), (lambda: ("chrome.exe", "Vellum docs"))
    for args in (["ctrl+w"], ["ctrl+w", "--app", "Vellum"]):
        with pytest.raises(AgentDesktopError):
            protect("press", args, vellum)
    protect("press", ["ctrl+w"], chrome)
    protect("press", ["ctrl+w", "--app", "chrome"], vellum)
    with pytest.raises(AgentDesktopError):
        protect("close-app", ["Vellum"], chrome)
    with pytest.raises(AgentDesktopError):
        protect("batch", ['[{"command":"press","args":["ctrl+w"]}]'], vellum)


def test_invented_computer_use_flags_are_corrected():
    from agent.computer_use.arg_fix import normalize_args
    assert normalize_args("set-value", ["@s1:e4", "--value", "Hi"]) == ["@s1:e4", "Hi"]
    assert normalize_args("wait", ["--ms", "3000"]) == ["3000"]
    assert normalize_args("wait", ["--seconds=2"]) == ["2000"]


def turn(*steps):
    messages = [HumanMessage("go")]
    for index, (command, ok) in enumerate(steps):
        messages += [AIMessage("", tool_calls=[{"id": str(index), "name": "agent_desktop", "args": {"command": command, "n": index}}]),
                     ToolMessage(json.dumps({"ok": ok} if ok else {"ok": False, "error": {"message": "bad ref"}}), tool_call_id=str(index))]
    return messages


def test_corrected_mistakes_do_not_end_a_long_task():
    from agent.graph.agent import _failure_budget_spent, _latest_tool_error
    assert not _failure_budget_spent(turn(("click", False), ("click", False), ("click", True), ("click", False)))
    assert not _failure_budget_spent(turn(("click", False), ("wait", False), ("type", False)))
    assert _failure_budget_spent(turn(("click", False), ("snapshot", True), ("click", False), ("click", False)))
    assert _latest_tool_error(turn(("click", False))) == "bad ref"


def test_vellum_chats_counts_and_creates(monkeypatch):
    from agent.tools import vellum_chats as module
    rows = [{"id": "a", "title": "One", "projectId": "p"}, {"id": "b", "title": "Two", "archived": True}]
    monkeypatch.setattr(module, "_lifecycle", lambda: SimpleNamespace(
        projects=lambda: [{"id": "p", "name": "Chess"}], list_view=lambda: rows))
    result = json.loads(module.vellum_chats.invoke({}))
    assert (result["open_chats"], result["archived_chats"], result["projects"][0]["chats"]) == (1, 1, 1)
    assert json.loads(module.vellum_chats.invoke({"action": "create_project", "name": "chess"}))["status"] == "exists"


def test_small_argument_mistakes_are_absorbed():
    from agent.automations.validation import validate_model_profile
    from agent.tools.images import closest_size
    from agent.tools.skill_manage import repair_skill_md
    import yaml
    assert "reasoning_mode" not in validate_model_profile(reasoning_mode="auto")
    assert closest_size("1920x1080") == "1536x1024" and closest_size("1080x1920") == "1024x1536"
    fixed = repair_skill_md("x", "---\nname: x\ndescription: Plans: meals and shops\n---\nBody")
    assert yaml.safe_load(fixed.split("---")[1])["description"] == "Plans: meals and shops"
    assert yaml.safe_load(repair_skill_md("x", "# Cook\nBody").split("---")[1]) == {"description": "Cook", "name": "x"}


def test_mail_to_me_is_the_users_own_address(monkeypatch):
    from agent.tools import google_workspace
    monkeypatch.setattr(google_workspace, "_own_address", lambda: "someone@example.com")
    assert google_workspace.GoogleEmailInput(to="me", subject="s", text="t").to == ["someone@example.com"]


def test_a_harness_question_in_words_runs_the_method_it_means():
    from agent.tools.harness import InspectArgs
    for text in ("list all changes since first commit", "listChanges source=all limit=20", "Changes.listChanges", "what changed this week"):
        assert InspectArgs(query=text).query.method == "listChanges", text
    assert InspectArgs(query="listChanges source=all limit=20").query.input == {"source": "all", "limit": 20}
    assert InspectArgs(query="integration page").query is None


def test_searching_for_a_tool_that_is_already_there_says_to_call_it():
    from langchain_core.tools import StructuredTool
    from agent.tools.harness import InspectArgs, harness_inspect
    from agent.tools.tool_search import build_bridge_tools
    inspect = StructuredTool.from_function(harness_inspect, name="harness_inspect", description="x", args_schema=InspectArgs)
    search, describe, call = build_bridge_tools([inspect], [])
    for bridge, args in ((search, {"query": "harness_inspect"}), (search, {"query": "Changes.listChanges"}), (describe, {"name": "harness_inspect"})):
        assert json.loads(bridge.invoke(args))["callable_now"]
    assert "Unknown tool" not in call.invoke({"name": "Changes.listChanges", "arguments": {"limit": 2}})


def test_an_endless_lookup_loop_ends():
    from agent.graph.tool_reuse import repeated_read_batch
    def step(reused):
        return [AIMessage("", tool_calls=[]), ToolMessage("x", tool_call_id="1", additional_kwargs={"vellum_reused_read": reused})]
    assert not repeated_read_batch({"messages": [HumanMessage("q"), *step(False), *step(True), *step(True)]})
    assert repeated_read_batch({"messages": [HumanMessage("q"), *step(False), *step(True), *step(True), *step(True)]})


def claim(asked, reply, *calls):
    from agent.graph.agent import _unmade_changes
    messages = [HumanMessage(asked, id="h")]
    for index, (name, read) in enumerate(calls):
        messages += [AIMessage("", tool_calls=[{"id": str(index), "name": name, "args": {}}]),
                     ToolMessage('{"status": "applied"}', name=name, tool_call_id=str(index), additional_kwargs={"vellum_read_only": read})]
    return _unmade_changes({"messages": [*messages, AIMessage(reply)]})


def test_a_reply_cannot_claim_what_no_tool_did():
    ask, reply = "send a summary to notion and then to slack and mail", "I've sent it to Notion, Slack and your email. " + "x" * 2000
    assert claim(ask, reply, ("harness_inspect", True), ("conversation_history", True)) == ["slack", "email", "notion"]
    assert claim(ask, reply, ("notion_tool_notion_create_pages", False), ("gmail_users_messages_send", False)) == ["slack"]
    assert claim(ask, reply, ("notion_tool_x", False), ("gmail_users_messages_send", False), ("slack_tool_x", False)) is None
    assert claim(ask, "I've added it to Notion. I couldn't reach Slack. Your email was not sent.", ("notion_tool_x", False)) is None
    assert claim("what did you send to slack?", "I've sent two messages to Slack.") is None
    assert claim("what changed in the harness?", "Slack support has been added.") is None


def test_searching_for_a_service_by_name_leads_with_its_lookups():
    from types import SimpleNamespace as N
    from agent.tools.tool_search import _named_service_first

    catalog = [N(name=name) for name in ("swiggy_mcp_catalog", "swiggy_tool_food__get_food_order_details",
                                         "swiggy_tool_food__search_restaurants", "swiggy_tool_food__search_menu")]
    found = [entry.name for entry in _named_service_first(catalog, "swiggy", catalog[:2], 5)]
    assert found[:2] == ["swiggy_tool_food__search_restaurants", "swiggy_tool_food__search_menu"]
