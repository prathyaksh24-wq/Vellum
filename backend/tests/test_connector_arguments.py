"""A small model gets its connector arguments right, and replies are not lost."""
import json

from jsonschema import Draft202012Validator
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from agent.mcp.schema_errors import repair_arguments, repair_call, schema_mismatch

MOVIES = {"type": "object", "required": ["location"], "properties": {
    "location": {"$ref": "#/$defs/Place", "description": "Where the user is"}},
    "$defs": {"Place": {"type": "object", "required": ["latitude", "longitude"], "properties": {
        "latitude": {"type": "number"}, "longitude": {"type": "number"},
        "city_name": {"anyOf": [{"type": "string"}, {"type": "null"}]}}}}}
FOOD = {"type": "object", "required": ["query"], "properties": {
    "query": {"type": "string"}, "addressId": {"type": "string", "description": "from get_addresses"},
    "latitude": {"type": "number"}, "longitude": {"type": "number"}, "limit": {"type": "integer"}},
    "anyOf": [{"required": ["addressId"]}, {"required": ["latitude", "longitude"]}]}


def explain(schema, arguments):
    return schema_mismatch("X", schema, next(Draft202012Validator(schema).iter_errors(arguments)))


def test_the_error_shows_nested_fields_and_an_example_call():
    text = explain(MOVIES, {})
    assert "location (REQUIRED, object {latitude: number; longitude: number; city_name: string, optional})" in text
    assert '{"location": {"latitude":' in text and "approximate coordinates" in text


def test_the_error_spells_out_a_choice_between_fields():
    text = explain(FOOD, {"query": "pizza"})
    assert "one of: addressId OR latitude + longitude" in text and "not valid under any" not in text


def test_unmistakable_slips_are_fixed_and_nothing_else():
    assert repair_arguments(MOVIES, {"location": '{"latitude": "12.9", "longitude": 77.6, "city_name": null}'}) == {
        "location": {"latitude": 12.9, "longitude": 77.6}}
    assert repair_arguments(FOOD, {"query": 5, "addressId": "a", "limit": "3"}) == {"query": "5", "addressId": "a", "limit": 3}
    assert repair_arguments(MOVIES, {"location": "Bengaluru"}) == {"location": "Bengaluru"}
    valid = {"query": "5", "addressId": "a"}
    assert repair_arguments(FOOD, valid) is valid
    assert repair_call([{"name": "f", "input_schema": FOOD}], "f", {"arguments": valid}) == valid


def entry(name, **fields):
    return {"type": "function", "function": {"name": name, "description": name,
                  "parameters": {"type": "object", "properties": fields}}}


def test_using_a_connector_bridge_shows_the_real_tool():
    from agent.tools.tool_search import _discovered_names
    by_name = {name: entry(name) for name in ("district_tool_search_movies", "notion_create_pages", "district_mcp_read")}
    by_name["district_tool_huge"] = {"x": "y" * 20000}

    def used(name, **args):
        return _discovered_names(AIMessage("", tool_calls=[{"name": name, "args": args, "id": "1"}]), by_name)

    assert "district_tool_search_movies" in used("district_mcp_read", tool_name="search_movies")
    assert "notion_create_pages" in used("notion_mcp_read", tool_name="notion-create-pages")
    assert "district_tool_huge" not in used("district_mcp_read", tool_name="huge")
    found = ToolMessage(json.dumps({"tools": [{"name": "search_movies"}]}), name="district_mcp_catalog", tool_call_id="1")
    assert _discovered_names(found, by_name) == ["district_tool_search_movies"]


def test_a_question_for_the_user_is_not_treated_as_unfinished_work():
    from agent.graph.agent import _announced_without_acting

    def nudged(text):
        return _announced_without_acting({"messages": [HumanMessage("movies?", id="h"), AIMessage(text)]})

    assert not nudged("Could you please let me know your city? Once I have that, I can look up the movies.")
    assert not nudged("Please tell me your area. I'll search as soon as you do.")
    assert not nudged("Those are this week's films. Let me know if you want showtimes.")
    assert nudged("I'll look that up for you now.")


def test_inspection_accepts_a_query_written_as_text():
    from agent.tools.harness import InspectArgs
    query = InspectArgs.model_validate({"query": "Changes.listChanges"}).query
    assert (query.provider, query.method) == ("Changes", "listChanges")
    assert InspectArgs.model_validate({"query": "what changed lately"}).query.method == "listChanges"
    assert InspectArgs.model_validate({"query": "hello there"}).query is None
