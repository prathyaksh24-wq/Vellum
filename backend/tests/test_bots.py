import json
import random

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from agent.bots import BotError, BotStore, bot_instructions, bot_scope, public_roles
from agent.bots import store as store_module
from agent.bots.store import NAMES, RESERVED_IDS


@pytest.fixture
def store(tmp_path):
    return BotStore(tmp_path / "bots.json", clock=lambda: 1000.0, rng=random.Random(1))


def test_a_new_bot_names_itself_gets_a_face_and_the_first_one_is_chief(store):
    first = store.create()
    assert first["name"] in NAMES
    assert first["face"]["shape"] in range(6) and first["face"]["color"].startswith("#")
    assert first["chief"] is True
    second = store.create()
    assert second["name"] != first["name"]
    assert second["chief"] is False
    assert store.list()["chief"] == first["id"]


def test_ids_never_take_a_built_in_agents_id_and_stay_fixed_on_rename(store):
    bot = store.create(name="Books")
    assert bot["id"] not in RESERVED_IDS
    renamed = store.update(bot["id"], {"name": "Reader"})
    assert renamed["id"] == bot["id"] and renamed["name"] == "Reader"


def test_a_role_fills_job_and_instructions(store):
    bot = store.create(role="inbox", chief=False)
    assert bot["role"] == "inbox" and "Never send" in bot["instructions"] and bot["job"]
    assert bot["chief"] is False
    with pytest.raises(BotError) as exc:
        store.create(role="nope")
    assert exc.value.code == "UNKNOWN_ROLE"


def test_picking_a_starting_point_fills_only_empty_fields(store):
    bot = store.create(name="Wren")
    picked = store.update(bot["id"], {"role": "research", "greeted": True})
    assert picked["role"] == "research" and picked["greeted"] is True and picked["job"] and picked["instructions"]
    other = store.create(name="Otto", instructions="Be brief.")
    assert store.update(other["id"], {"role": "inbox"})["instructions"] == "Be brief."


def test_updates_are_validated(store):
    bot = store.create(name="Wren")
    other = store.create(name="Otto")
    with pytest.raises(BotError) as taken:
        store.update(other["id"], {"name": "wren"})
    assert taken.value.code == "NAME_TAKEN"
    with pytest.raises(BotError):
        store.update(bot["id"], {"works_on": "moon"})
    with pytest.raises(BotError):
        store.update(bot["id"], {"face": {"shape": 9, "color": "#ffffff"}})
    with pytest.raises(BotError):
        store.update(bot["id"], {"id": "hack"})
    updated = store.update(bot["id"], {"job": "Inbox", "works_on": "vm", "paused": True, "face": {"shape": 2, "color": "#ABCDEF"}})
    assert updated["works_on"] == "vm" and updated["paused"] is True and updated["face"] == {"shape": 2, "color": "#abcdef"}


def test_chief_can_move_clear_and_deleting_the_chief_leaves_it_empty(store):
    a, b = store.create(), store.create()
    store.set_chief(b["id"])
    assert store.get(b["id"])["chief"] and not store.get(a["id"])["chief"]
    result = store.delete(b["id"])
    assert result == {"deleted": b["id"], "was_chief": True}
    assert store.list()["chief"] is None
    assert store.get(b["id"]) is None
    store.set_chief(None)
    with pytest.raises(BotError):
        store.set_chief("missing")
    with pytest.raises(BotError):
        store.delete("missing")


def test_pause_all_and_persistence(store, tmp_path):
    store.create(), store.create()
    assert store.pause_all() == 2
    again = BotStore(tmp_path / "bots.json")
    assert all(bot["paused"] for bot in again.list()["bots"])


def test_a_damaged_file_is_never_overwritten(tmp_path):
    path = tmp_path / "bots.json"
    path.write_text("{not json", encoding="utf-8")
    store = BotStore(path)
    with pytest.raises(BotError) as exc:
        store.create()
    assert exc.value.code == "UNREADABLE"
    assert path.read_text(encoding="utf-8") == "{not json"


def test_persona_section_only_inside_a_bot_scope(store):
    bot = store.create(name="Wren", role="inbox")
    assert bot_instructions() == ""
    with bot_scope(bot):
        text = bot_instructions()
    assert "Your name is Wren" in text and "Chief of Staff" in text and "Check with the user" in text
    assert json.dumps(bot["instructions"]) in text
    assert bot_instructions() == ""


def test_roles_include_starting_points_and_built_in_agents():
    roles = {role["id"]: role for role in public_roles()}
    assert roles["research"]["starting_point"] == "Research and digging into topics"
    assert roles["books"]["group"] == "built-in"
    assert "instructions" not in roles["books"]


def _temp_routines(tmp_path, monkeypatch):
    """Deleting a bot deletes its routines: keep those in the test's own folder."""
    from agent.bots.routines import store as routines_module
    monkeypatch.setattr(routines_module, "_instance", routines_module.RoutineStore(tmp_path / "routines.json"))
    # ...and its place in departments and group chats.
    from agent.bots import org as org_package
    from agent.bots.org import store as org_module
    org = org_module.OrgStore(tmp_path / "bots" / "org.json")
    monkeypatch.setattr(org_module, "_instance", org)
    monkeypatch.setattr(org_package, "org_store", lambda: org)


def test_bots_api(tmp_path, monkeypatch):
    from agent import api
    store = BotStore(tmp_path / "bots.json")
    monkeypatch.setattr(store_module, "_instance", store)
    _temp_routines(tmp_path, monkeypatch)
    app = FastAPI()
    app.include_router(api.router)
    client = TestClient(app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 50000))

    made = client.post("/api/bots", json={}).json()
    assert made["chief"] is True
    second = client.post("/api/bots", json={"name": "Otto", "role": "research", "chief": True}).json()
    listing = client.get("/api/bots").json()
    assert listing["chief"] == second["id"] and len(listing["bots"]) == 2 and listing["roles"]
    assert client.patch(f"/api/bots/{second['id']}", json={"name": made["name"]}).status_code == 409
    assert client.patch(f"/api/bots/{second['id']}", json={"job": "Digs"}).json()["job"] == "Digs"
    assert client.post("/api/bots/chief", json={"bot_id": made["id"]}).json() == {"chief": made["id"]}
    assert client.post("/api/bots/pause-all", json={"paused": True}).json() == {"count": 2}
    assert client.delete(f"/api/bots/{made['id']}").json()["was_chief"] is True
    assert client.delete("/api/bots/missing").status_code == 404
    assert client.post("/api/bots", json={"role": "nope"}).status_code == 400


def test_a_paused_bot_refuses_chat_and_a_bot_model_wins(tmp_path, monkeypatch):
    from fastapi import HTTPException

    from agent import api
    store = BotStore(tmp_path / "bots.json")
    monkeypatch.setattr(store_module, "_instance", store)
    bot = store.create(name="Wren")
    store.update(bot["id"], {"paused": True})
    with pytest.raises(HTTPException) as exc:
        api._user_bot(api.ChatRequest(message="hi", bot_id=bot["id"]))
    assert exc.value.status_code == 409
    store.update(bot["id"], {"paused": False, "model": "anthropic/claude-sonnet-5"})
    assert api._user_bot(api.ChatRequest(message="hi", bot_id=bot["id"]))["model"] == "anthropic/claude-sonnet-5"
    # A built-in bot is its specialist with that specialist's tools only; Vellum itself is no bot.
    assert api._user_bot(api.ChatRequest(message="hi", bot_id="books"))["specialist"] == "BooksAgent"
    assert api._user_bot(api.ChatRequest(message="hi", bot_id="vellum")) is None


def test_bot_app_actions_make_change_and_delete_after_confirming(tmp_path, monkeypatch):
    from agent.app_actions.models import AppActionContext, AppActionRequest
    from agent.app_actions.runtime import AppActionRuntime
    store = BotStore(tmp_path / "bots.json")
    monkeypatch.setattr(store_module, "_instance", store)
    _temp_routines(tmp_path, monkeypatch)
    runtime = AppActionRuntime()
    context = AppActionContext(source="nlp", invocation_conversation_id="chat-1")
    run = (lambda action_id, **arguments: runtime.dispatch(AppActionRequest(action_id=action_id, arguments=arguments), context))

    made = run("bots.create", role="inbox", name="Mailer")
    assert made.status == "applied" and made.result["bots_changed"] is True
    bot = store.get(made.result["bot"]["id"])
    assert bot["chief"] is True and bot["greeted"] is True and bot["role"] == "inbox"
    assert run("bots.update", bot_id="mailer", job="Sorts mail").status == "applied"
    assert store.get(bot["id"])["job"] == "Sorts mail"
    assert run("bots.update", bot_id="Nobody", job="x").status == "unavailable"
    assert run("bots.chief.set").status == "applied" and store.list()["chief"] is None
    assert run("bots.list").result["bots"][0]["name"] == "Mailer"

    request = AppActionRequest(action_id="bots.delete", arguments={"bot_id": "Mailer"})
    review = runtime.dispatch(request, context)
    assert review.status == "confirmation_required" and store.get(bot["id"])
    deleted = runtime.confirm(review.confirmation.token, request, context)
    assert deleted.status == "applied" and store.get(bot["id"]) is None


def test_starting_points_fit_the_user_and_fall_back_when_the_model_fails():
    from agent.bots.starting_points import default_options, suggest_starting_points
    bot = {"id": "wren", "name": "Wren"}
    others = [{"id": "otto", "name": "Otto", "job": "Email, calendar and messages"}]
    seen = {}

    def ask(system, prompt):
        seen["prompt"] = prompt
        return 'Sure: {"options":[{"label":"Track my running goals","role":null},{"label":"Research and digging into topics.","role":"research"},' \
               '{"label":"Plan weekend trips","role":"errands"},{"label":"Something else","role":null},{"label":"x","role":"hack"}]}'

    result = suggest_starting_points(bot, others, ask=ask)
    assert result["source"] == "model" and "Otto: Email, calendar and messages" in seen["prompt"]
    assert result["options"] == [{"label": "Track my running goals", "role": None},
                                 {"label": "Research and digging into topics", "role": "research"},
                                 {"label": "Plan weekend trips", "role": "errands"}]

    def broken(system, prompt):
        raise TimeoutError("slow")

    assert suggest_starting_points(bot, others, ask=broken) == {"options": default_options(), "source": "default"}
    assert suggest_starting_points(bot, others, ask=lambda s, p: "no json")["source"] == "default"


def test_a_bot_is_told_where_it_works():
    from agent.bots.persona import bot_instructions, bot_scope
    with bot_scope({"id": "rook", "name": "Rook", "works_on": "local"}):
        assert "take a screenshot" in bot_instructions()
    with bot_scope({"id": "rook", "name": "Rook", "works_on": "vm"}):
        assert "can't see the user's screen" in bot_instructions()
