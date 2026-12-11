"""Bots mode departments, group chats and the Team map (agent.bots.org), after OpenMausBot."""
from __future__ import annotations

import asyncio

import pytest

from agent.bots.org import OrgError, OrgStore, group_name
from agent.bots.org.rooms import RoomRunner, is_pass, mentioned, read_route

BOTS = {
    "ivy": {"id": "ivy", "name": "Ivy", "job": "Research"},
    "otto": {"id": "otto", "name": "Otto", "job": "Writing"},
    "skye": {"id": "skye", "name": "Skye Rose", "job": "Design"},
}


def store(tmp_path) -> OrgStore:
    return OrgStore(tmp_path / "bots" / "org.json")


def test_group_names_follow_openmausbot():
    assert group_name(["Otto", "Juniper", "Pepper"], []) == "Otto, Juniper & Pepper"
    assert group_name(["Otto", "Juniper", "Pepper", "Ivy"], []) == "Otto, Juniper, Pepper +1"
    assert group_name(["Otto", "Ivy"], ["Otto & Ivy"]) == "Otto & Ivy 2"


def test_departments_rename_and_delete_carry_their_bots_and_groups(tmp_path):
    org = store(tmp_path)
    org.add_department("Research", ["ivy"], "Cite sources.")
    with pytest.raises(OrgError):
        org.add_department("research")
    group = org.add_group(["ivy", "otto"], section="Research", member_names=["Ivy", "Otto"])
    assert group["name"] == "Ivy & Otto" and group["defaultResponder"] == {"kind": "auto", "fallbackBotId": "ivy"}
    org.set_map(positions={"Research": {"x": 10, "y": 20}}, order={"Research": ["ivy"]})
    org.update_department("Research", new_name="Lab", instructions="Cite every source.")
    view = org.view()
    assert view["botDept"] == {"ivy": "Lab"} and view["groups"][0]["section"] == "Lab"
    assert view["mapPos"] == {"Lab": {"x": 10.0, "y": 20.0}} and view["departments"][0]["instructions"] == "Cite every source."
    org.delete_department("Lab")
    view = org.view()
    assert view["botDept"] == {} and view["groups"][0]["section"] == "" and view["departments"] == []


def test_a_deleted_bot_leaves_its_department_and_group_chats(tmp_path):
    org = store(tmp_path)
    org.add_department("Research", ["ivy", "otto"])
    group = org.add_group(["ivy", "otto"])
    org.update_group(group["id"], {"defaultResponder": {"kind": "member", "botId": "ivy"}})
    org.forget_bot("ivy")
    view = org.view()
    assert view["botDept"] == {"otto": "Research"}
    assert view["groups"][0]["memberIds"] == ["otto"] and view["groups"][0]["defaultResponder"] == {"kind": "member", "botId": "otto"}


def test_group_settings_are_checked(tmp_path):
    org = store(tmp_path)
    group = org.add_group(["ivy"])
    with pytest.raises(OrgError):
        org.update_group(group["id"], {"turnsPerMember": 6})
    with pytest.raises(OrgError):
        org.update_group(group["id"], {"defaultResponder": {"kind": "member", "botId": "otto"}})
    assert org.update_group(group["id"], {"turnsPerMember": 2, "bulletin": "Be brief."})["turnsPerMember"] == 2


def test_an_unreadable_org_file_is_kept_and_refused(tmp_path):
    org = store(tmp_path)
    org.path.parent.mkdir(parents=True)
    org.path.write_text("{oops", encoding="utf-8")
    with pytest.raises(OrgError) as error:
        org.add_department("Research")
    assert error.value.status == 503
    assert org.path.read_text(encoding="utf-8") == "{oops"
    assert list(org.path.parent.glob("org.json.unreadable-*"))


def test_mentions_read_names_departments_and_everyone():
    members = list(BOTS.values())
    dept = {"ivy": "Research", "skye": "Research"}.get
    bots, everyone, named = mentioned("@Skye Rose and @otto, thoughts?", members, dept)
    assert [b["id"] for b in bots] == ["otto", "skye"] and not everyone and set(named) == {"skye", "otto"}
    assert [b["id"] for b in mentioned("ask @Research", members, dept)[0]] == ["ivy", "skye"]
    assert mentioned("@everyone hi", members, dept)[1] is True
    assert mentioned("email ivy@example.com", members, dept)[0] == []
    assert is_pass("(pass)") and is_pass("  ") and is_pass("Pass.") and not is_pass("Passing it to @Otto")


def test_routing_answers_are_read_carefully():
    members = list(BOTS.values())
    assert read_route('{"choice": "otto", "probability": 0.9}', members) == {"choice": "otto", "probability": 0.9}
    assert read_route('sure: {"choice": "Ivy", "probability": 0.7}', members)["choice"] == "ivy"
    assert read_route('{"choice": "nobody", "probability": 0.9}', members) is None
    assert read_route("no json", members) is None


class FakeTurns:
    def __init__(self, replies):
        self.replies = replies
        self.calls = []

    async def __call__(self, bot, prompt, thread_id):
        self.calls.append((bot["id"], prompt, thread_id))
        reply = self.replies.get(bot["id"], "ok")
        if isinstance(reply, list):
            return reply.pop(0) if reply else "(pass)"
        if isinstance(reply, Exception):
            raise reply
        return reply


def runner(org, turns, decide=None):
    return RoomRunner(org, bot=lambda i: dict(BOTS[i]) if i in BOTS else None, run_turn=turns, decide=decide)


def say(room, group_id, text):
    async def go():
        room.send(group_id, text)
        await room.wait(group_id)
    asyncio.run(go())


def test_a_plain_message_goes_to_the_default_bot_and_mentions_hand_off(tmp_path):
    org = store(tmp_path)
    group = org.add_group(["ivy", "otto"])
    org.update_group(group["id"], {"defaultResponder": {"kind": "member", "botId": "ivy"}, "bulletin": "Be brief."})
    turns = FakeTurns({"ivy": "Over to @Otto for the draft.", "otto": "Draft done."})
    room = runner(org, turns)
    say(room, group["id"], "Write me a tagline")
    messages = org.messages(group["id"])
    assert [(m["role"], m.get("botId")) for m in messages] == [("user", None), ("bot", "ivy"), ("bot", "otto")]
    assert messages[2]["hop"] == 1
    ivy_prompt, otto_prompt = turns.calls[0][1], turns.calls[1][1]
    assert "Be brief." in ivy_prompt and "The user: Write me a tagline" in ivy_prompt and "(pass)" in ivy_prompt
    assert "Ivy: Over to @Otto" in otto_prompt and "Ivy mentioned you (hop 1)" in otto_prompt
    assert turns.calls[0][2] == f"room-{group['id']}-ivy"
    # Next time Ivy is shown only what was said since her last turn.
    say(room, group["id"], "@Ivy thanks")
    third = turns.calls[2][1]
    assert "since your last turn" in third and third.index("Write me a tagline") < third.index("since your last turn") < third.index("@Ivy thanks")


def test_pass_posts_nothing_and_hops_stop_at_three(tmp_path):
    org = store(tmp_path)
    group = org.add_group(["ivy", "otto", "skye"])
    org.update_group(group["id"], {"defaultResponder": {"kind": "everyone"}})
    turns = FakeTurns({"ivy": "(pass)", "otto": "(pass)", "skye": "(pass)"})
    room = runner(org, turns)
    say(room, group["id"], "Anyone?")
    assert [m["role"] for m in org.messages(group["id"])] == ["user"] and len(turns.calls) == 3
    # Ping-pong by name: each named again answers, but the chain stops after three hops.
    turns.replies = {"ivy": "@Otto?", "otto": "@Ivy?", "skye": "(pass)"}
    turns.calls.clear()
    say(room, group["id"], "@Ivy start")
    hops = [m.get("hop", 0) for m in org.messages(group["id"]) if m["role"] == "bot"]
    assert hops == [0, 1, 2, 3]


def test_mentions_only_rooms_answer_nobody_without_a_mention(tmp_path):
    org = store(tmp_path)
    group = org.add_group(["ivy", "otto"])
    org.update_group(group["id"], {"defaultResponder": {"kind": "mentions"}})
    turns = FakeTurns({})
    say(runner(org, turns), group["id"], "hello")
    assert not turns.calls and org.messages(group["id"])[-1]["role"] == "note"


def test_auto_asks_the_model_and_falls_back_when_unsure(tmp_path):
    org = store(tmp_path)
    group = org.add_group(["ivy", "otto"])
    asked = []

    async def decide(group, members, recent, text):
        asked.append(text)
        return {"choice": "otto", "probability": 0.9} if "draft" in text else {"choice": "otto", "probability": 0.3}
    turns = FakeTurns({})
    room = runner(org, turns, decide)
    say(room, group["id"], "Please draft the post")
    say(room, group["id"], "hmm")
    assert [c[0] for c in turns.calls] == ["otto", "ivy"]
    assert org.messages(group["id"])[1]["routedBy"] == {"probability": 0.9}
    # The bot the person last named on its own keeps the thread, without asking the model.
    say(room, group["id"], "@Otto one more")
    say(room, group["id"], "and another")
    assert [c[0] for c in turns.calls][-2:] == ["otto", "otto"] and asked == ["Please draft the post", "hmm"]


def test_turns_per_member_and_failures(tmp_path):
    org = store(tmp_path)
    group = org.add_group(["ivy", "otto"])
    org.update_group(group["id"], {"defaultResponder": {"kind": "everyone"}, "turnsPerMember": 2})
    turns = FakeTurns({"ivy": "idea", "otto": RuntimeError("signed out")})
    say(runner(org, turns), group["id"], "Brainstorm")
    roles = [(m["role"], m.get("botId")) for m in org.messages(group["id"])]
    assert roles.count(("bot", "ivy")) == 2 and roles.count(("note", "otto")) == 2
    assert "final turn" in turns.calls[2][1] and "final turn" not in turns.calls[0][1]


def test_stop_ends_a_round(tmp_path):
    org = store(tmp_path)
    group = org.add_group(["ivy"])

    async def slow(bot, prompt, thread_id):
        await asyncio.sleep(10)
        return "late"

    async def go():
        room = runner(org, slow)
        room.send(group["id"], "go")
        await asyncio.sleep(0.05)
        assert room.state(group["id"])["working"]["botId"] == "ivy"
        assert room.stop(group["id"])
        await room.wait(group["id"])
    asyncio.run(go())
    assert [m["text"] for m in org.messages(group["id"])] == ["go", "Stopped."]


def test_department_instructions_reach_the_bot_persona(tmp_path, monkeypatch):
    from agent.bots import org as org_package
    from agent.bots.org import store as store_module
    from agent.bots.persona import bot_instructions, bot_scope
    org = store(tmp_path)
    org.add_department("Research", ["ivy"], "Always cite sources.")
    monkeypatch.setattr(store_module, "_instance", org)
    monkeypatch.setattr(org_package, "org_store", lambda: org)
    with bot_scope({"id": "ivy", "name": "Ivy"}):
        text = bot_instructions()
    assert "Research department" in text and "Always cite sources." in text
    with bot_scope({"id": "otto", "name": "Otto"}):
        assert "department" not in bot_instructions()


@pytest.fixture
def org_wired(tmp_path, monkeypatch):
    """A bot store, an org store and a room runner whose bots answer at once."""
    from agent.bots import org as org_package
    from agent.bots import store as bots_module
    from agent.bots.org import runtime as runtime_module
    from agent.bots.org import store as store_module
    from agent.bots.routines import RoutineStore
    from agent.bots.routines import store as routines_module
    bots = bots_module.BotStore(tmp_path / "bots.json")
    org = OrgStore(tmp_path / "bots" / "org.json")
    monkeypatch.setattr(bots_module, "_instance", bots)
    monkeypatch.setattr(store_module, "_instance", org)
    monkeypatch.setattr(org_package, "org_store", lambda: org)
    monkeypatch.setattr(routines_module, "_instance", RoutineStore(tmp_path / "routines.json"))

    async def run_turn(bot, prompt, thread_id):
        return f"{bot['name']} here"
    room = RoomRunner(org, bot=lambda i: bots.get(i), run_turn=run_turn)
    monkeypatch.setattr(runtime_module, "_runner", room)
    return bots, org, room


def test_org_api(org_wired):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from agent import api
    bots, org, room = org_wired
    ivy, otto = bots.create(name="Ivy"), bots.create(name="Otto")
    app = FastAPI()
    app.include_router(api.router)
    client = TestClient(app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 50000))

    assert client.post("/api/bots/org/departments", json={"name": "Research", "botIds": [ivy["id"]], "instructions": "Cite."}).status_code == 201
    assert client.post("/api/bots/org/departments", json={"name": "research"}).status_code == 409
    assert client.post("/api/bots/org/departments/update", json={"name": "Research", "newName": "R & D / Lab"}).status_code == 200
    assert client.post("/api/bots/org/move-bot", json={"botId": otto["id"], "department": "R & D / Lab"}).json()["botDept"][otto["id"]] == "R & D / Lab"
    assert client.post("/api/bots/org/map", json={"positions": {"R & D / Lab": {"x": 1, "y": 2}}}).json()["mapPos"]["R & D / Lab"] == {"x": 1.0, "y": 2.0}
    made = client.post("/api/bots/groups", json={"memberIds": [ivy["id"], otto["id"]], "section": "R & D / Lab"})
    assert made.status_code == 201 and made.json()["group"]["name"] == "Ivy & Otto"
    group_id = made.json()["group"]["id"]
    assert client.patch(f"/api/bots/groups/{group_id}", json={"turnsPerMember": 9}).status_code == 400
    assert client.patch(f"/api/bots/groups/{group_id}", json={"defaultResponder": {"kind": "everyone"}}).status_code == 200
    sent = client.post(f"/api/bots/groups/{group_id}/messages", json={"text": "Hello team"})
    assert sent.status_code == 201
    listing = client.get(f"/api/bots/groups/{group_id}/messages").json()
    assert listing["messages"][0]["text"] == "Hello team" and "working" in listing
    assert client.get("/api/bots/groups/nope/messages").status_code == 404
    view = client.get("/api/bots/org").json()
    assert view["departments"][0]["name"] == "R & D / Lab" and view["groups"][0]["section"] == "R & D / Lab"
    # Deleting a bot takes it out of its department and group chats.
    client.delete(f"/api/bots/{ivy['id']}")
    view = client.get("/api/bots/org").json()
    assert ivy["id"] not in view["botDept"] and view["groups"][0]["memberIds"] == [otto["id"]]
    assert client.delete(f"/api/bots/groups/{group_id}").status_code == 200
    assert client.post("/api/bots/org/departments/delete", json={"name": "R & D / Lab"}).status_code == 200
    assert client.get("/api/bots/org").json()["departments"] == []


def test_org_app_actions(org_wired):
    from agent.app_actions.models import AppActionContext, AppActionRequest
    from agent.app_actions.runtime import AppActionRuntime
    bots, org, room = org_wired
    bots.create(name="Ivy")
    bots.create(name="Otto")
    runtime = AppActionRuntime()
    context = AppActionContext(source="nlp", invocation_conversation_id="chat-1")
    act = (lambda action_id, **arguments: runtime.dispatch(AppActionRequest(action_id=action_id, arguments=arguments), context))

    assert act("bots.departments.create", name="Research", bots=["Ivy"], shared_instructions="Cite sources.").status == "applied"
    assert act("bots.departments.move_bot", bot_id="Otto", department="research").status == "applied"
    made = act("bots.groups.create", bots=["Ivy", "Otto"], department="Research")
    assert made.status == "applied", made
    assert act("bots.groups.update", group_id="Ivy & Otto", answers="Otto", turns_per_member=2).status == "applied"
    group = org.view()["groups"][0]
    assert group["defaultResponder"]["kind"] == "member" and group["turnsPerMember"] == 2
    listed = act("bots.org.list").result
    assert listed["departments"][0]["bots"] == ["Ivy", "Otto"] and listed["group_chats"][0]["answers"] == "Otto"
    assert act("bots.departments.update", department="Nope", new_name="x").status == "unavailable"
    assert act("bots.groups.delete", group_id="Ivy & Otto").status != "applied"  # asks the user first
    assert act("bots.departments.delete", department="Research").status == "applied"
    assert org.view()["botDept"] == {}


def test_group_chat_turns_skip_vellums_quick_answers():
    """A room prompt says "since your last turn" in a "group chat": that is not a question about the last chat."""
    from agent import api
    prompt = "Said in the group chat since your last turn:\nThe user: what was our last chat about?"
    assert api._direct_contextual_answer(prompt, "room-grp_1-ivy") is None
