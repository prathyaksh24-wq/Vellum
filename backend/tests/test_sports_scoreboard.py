"""Sports updates read checked scoreboard data, for the right league days."""

from datetime import datetime, timezone

from agent.agents.sports import SportsAgent
from agent.tools.sports_scoreboard import LEAGUES, scoreboard_digest


def _team(name, abbr, score, home_away, leaders=()):
    return {
        "homeAway": home_away,
        "score": str(score) if score is not None else None,
        "team": {"displayName": name, "abbreviation": abbr},
        "leaders": [
            {"name": stat, "abbreviation": stat[:3].upper(),
             "leaders": [{"displayValue": value, "athlete": {"displayName": who}}]}
            for stat, value, who in leaders
        ] + [{"name": "rating", "leaders": [{"displayValue": "x", "athlete": {"displayName": "dup"}}]}],
    }


def _event(start, state, detail, away, home, headline=""):
    return {"competitions": [{
        "date": start,
        "status": {"type": {"state": state, "shortDetail": detail}},
        "competitors": [away, home],
        "headlines": [{"description": headline}] if headline else [],
    }]}


DAYS = {
    # US Wednesday Dec 2: finished during the Indian morning of Dec 3.
    "20261202": {"events": [
        _event("2026-12-03T00:00Z", "post", "Final",
               _team("Memphis Grizzlies", "MEM", 89, "away", [("points", "17", "Ty Jerome")]),
               _team("Detroit Pistons", "DET", 97, "home", [("points", "24", "Daniss Jenkins")]),
               "Daniss Jenkins scored 17 straight in the fourth."),
        _event("2026-12-03T03:30Z", "in", "2:41 - 2nd",
               _team("Minnesota Timberwolves", "MIN", 45, "away"), _team("LA Clippers", "LAC", 63, "home")),
    ]},
    # US Thursday Dec 3: tonight, i.e. early on Dec 4 in India.
    "20261203": {"events": [
        _event("2026-12-04T00:30Z", "pre", "Thu, December 3rd at 7:30 PM EST",
               _team("Boston Celtics", "BOS", 0, "away"), _team("Miami Heat", "MIA", 0, "home")),
    ]},
    # A two-day-old game is no longer "latest".
    "20261201": {"events": [
        _event("2026-12-01T03:00Z", "post", "Final",
               _team("Golden State Warriors", "GS", 110, "away"), _team("Utah Jazz", "UTAH", 114, "home")),
    ]},
}
NOW = datetime(2026, 12, 3, 4, 45, tzinfo=timezone.utc)  # 10:15 AM in India


def fetcher(league, day):
    assert league is LEAGUES["NBA"]
    return DAYS.get(day, {"events": []})


def test_digest_reports_last_nights_games_live_and_tonight_in_user_time() -> None:
    digest = scoreboard_digest("NBA", now=NOW, user_zone="Asia/Kolkata", fetcher=fetcher)

    assert digest["ok"] and (digest["finished"], digest["live"], digest["upcoming"]) == (1, 1, 1)
    text = digest["text"]
    assert "Final results, Wednesday 2 December" in text
    assert ("Detroit Pistons beat Memphis Grizzlies 97-89 (home win; Memphis Grizzlies at Detroit Pistons) "
            "(Final; started Thu 3 Dec, 5:30 AM IST)") in text
    assert "Memphis Grizzlies (MEM): Ty Jerome 17 poi" in text and "Detroit Pistons (DET): Daniss Jenkins 24 poi" in text
    assert "Recap: Daniss Jenkins scored 17 straight in the fourth." in text
    assert "In progress (1)" in text and "Timberwolves 45 at LA Clippers 63 (2:41 - 2nd" in text
    assert "Fri 4 Dec, 6:00 AM IST: Boston Celtics at Miami Heat" in text
    assert "Warriors" not in text  # older than the recent window
    assert "dup" not in text  # the rating summary line is skipped
    assert "do not add games" in text


def test_digest_says_so_when_the_scoreboard_cannot_be_read() -> None:
    def broken(league, day):
        raise OSError("offline")

    digest = scoreboard_digest("NBA", now=NOW, fetcher=broken)
    assert digest == {"ok": False, "league": "NBA", "text": "The NBA scoreboard could not be reached, so no scores were confirmed."}
    assert scoreboard_digest("Formula-One", now=NOW, fetcher=broken) is None


def test_sports_agent_answers_game_updates_from_the_scoreboard_not_web_fragments() -> None:
    searched = []
    agent = SportsAgent(
        web_searcher=lambda query: searched.append(query) or {"text": "Grizzlies 89 97", "sources": []},
        scoreboard=lambda league: scoreboard_digest(league, now=NOW, user_zone="Asia/Kolkata", fetcher=fetcher),
    )

    response = agent.answer("Provide a daily update on NBA games including latest scores and player box scores")

    assert response.status == "answered"
    assert "**Detroit Pistons 97, Memphis Grizzlies 89** · Final" in response.summary
    assert response.sources[0].path_or_url == "https://www.espn.com/nba/scoreboard"
    assert response.structured_payload == {"final_answer": True}
    assert searched == []


def test_unreachable_scoreboard_falls_back_to_web_with_a_warning() -> None:
    agent = SportsAgent(
        web_searcher=lambda query: {"text": "Pistons beat Grizzlies", "sources": [
            {"url": "https://www.nba.com/news/recap", "title": "Pistons beat Grizzlies 97-89", "snippet": "Pistons beat Grizzlies 97-89"}]},
        scoreboard=lambda league: {"ok": False, "league": "NBA", "text": "The NBA scoreboard could not be reached, so no scores were confirmed."},
    )

    response = agent.answer("latest NBA scores")

    assert response.status == "answered"
    assert response.summary.startswith("The NBA scoreboard could not be reached")
    assert "unchecked web excerpts" in response.summary


def test_history_questions_skip_the_scoreboard() -> None:
    asked = []
    agent = SportsAgent(
        web_searcher=lambda query: {"text": "The Warriors won in 2015.", "sources": [
            {"url": "https://www.nba.com/history", "title": "NBA Finals history", "snippet": "The Warriors won in 2015."}]},
        scoreboard=lambda league: asked.append(league),
    )
    agent.answer("which team won the NBA finals in 2015 and who was finals MVP")
    assert asked == []


def test_sports_profile_policy_allows_the_scoreboard() -> None:
    """A delegated run executes under the SportsAgent profile's tool allow-list."""
    from agent.profiles import AgentCatalog, profile_policy

    binding = AgentCatalog.default().resolve("SportsAgent")
    assert {"sports.web_search", "sports.scoreboard"} <= set(binding.profile.tools.allow)
    agent = SportsAgent(
        web_searcher=lambda query: {"text": "", "sources": []},
        scoreboard=lambda league: scoreboard_digest(league, now=NOW, user_zone="Asia/Kolkata", fetcher=fetcher),
    )
    with profile_policy(profile_id="SportsAgent", allowed_tools=frozenset(binding.profile.tools.allow)):
        response = agent.answer("NBA scores from last night")
    assert response.status == "answered"
    assert "Detroit Pistons 97, Memphis Grizzlies 89" in response.summary


def test_more_team_sports_resolve_to_a_scoreboard_league() -> None:
    agent = SportsAgent()
    cases = {
        "NHL scores last night": "NHL",
        "bundesliga results today": "Bundesliga",
        "real madrid game today": "La-Liga",
        "MLB scores today": "MLB",
        "europa league results": "Europa-League",
    }
    for query, league in cases.items():
        assert agent.can_handle(query), query
        assert agent.resolve_league(query) == league, query
        assert league in LEAGUES
    # Sports without a scoreboard feed here keep using web search.
    assert agent.resolve_league("ipl score today") not in LEAGUES


def test_digest_markdown_is_the_user_ready_answer() -> None:
    markdown = scoreboard_digest("NBA", now=NOW, user_zone="Asia/Kolkata", fetcher=fetcher)["markdown"]

    assert markdown.startswith("## NBA scoreboard\n_ESPN data, checked Thu 3 Dec 2026, 10:15 AM IST. Times in Asia/Kolkata._")
    assert "### Final results: Wednesday 2 December (1 game)" in markdown
    assert "- **Detroit Pistons 97, Memphis Grizzlies 89** · Final" in markdown
    assert "  - Memphis Grizzlies: Ty Jerome 17 poi" in markdown
    assert "  - Detroit Pistons: Daniss Jenkins 24 poi" in markdown
    assert "  - _Daniss Jenkins scored 17 straight in the fourth._" in markdown
    assert "### Live now (1)" in markdown and "**Minnesota Timberwolves 45 at LA Clippers 63** · 2:41 - 2nd" in markdown
    assert "### Coming up (1)\n- Fri 4 Dec, 6:00 AM IST — Boston Celtics at Miami Heat" in markdown
    assert "Warriors" not in markdown and "dup" not in markdown
    assert "do not add" not in markdown  # model instructions never reach the user
    assert markdown.endswith("Source: [NBA scoreboard on ESPN](https://www.espn.com/nba/scoreboard)")


def _delegation_turn(*results):
    import json
    from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

    calls = [{"name": name, "args": {}, "id": f"call-{i}"} for i, (name, _) in enumerate(results)]
    return [HumanMessage(content="NBA update"), AIMessage(content="", tool_calls=calls)] + [
        ToolMessage(content=json.dumps(payload), name=name, tool_call_id=f"call-{i}")
        for i, (name, payload) in enumerate(results)
    ]


def test_checked_specialist_answer_ends_the_turn_as_written() -> None:
    """Whatever model is running, the scoreboard text is what the user gets."""
    from agent.graph.agent import _final_specialist_answers, _specialist_final_node

    board = {"agent": "SportsAgent", "status": "answered", "summary": "## NBA scoreboard\n- **A 1, B 0**",
             "structured_payload": {"final_answer": True}}
    messages = _delegation_turn(("delegate_to_agent", board))
    assert _final_specialist_answers(messages) == ["## NBA scoreboard\n- **A 1, B 0**"]
    assert _specialist_final_node({"messages": messages})["messages"][0].content == "## NBA scoreboard\n- **A 1, B 0**"

    nhl = {**board, "summary": "## NHL scoreboard"}
    both = _delegation_turn(("delegate_to_agent", board), ("delegate_to_agent", nhl))
    assert _final_specialist_answers(both) == ["## NBA scoreboard\n- **A 1, B 0**", "## NHL scoreboard"]

    # Web-search answers, failures and mixed batches still go back to the model.
    assert _final_specialist_answers(_delegation_turn(("delegate_to_agent", {**board, "structured_payload": {}}))) == []
    assert _final_specialist_answers(_delegation_turn(("delegate_to_agent", {**board, "status": "error"}))) == []
    assert _final_specialist_answers(_delegation_turn(("delegate_to_agent", board), ("web_search", {"ok": True}))) == []
