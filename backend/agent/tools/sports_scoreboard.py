"""Structured scoreboards for sports updates (ESPN's public scoreboard feed).

General web search returns page fragments: scores cut mid-number, teams split
from their opponents and no box score. A scheduled "daily NBA update" built on
those fragments invented games and missed the ones that had just ended. This
module reads the league's scoreboard as data instead: both teams, the score,
the game state, the start time, each team's game leaders and the recap
headline, for the game days around now.

"Recent" follows the league's own calendar: an NBA night is a US Eastern date,
so for a user in India "last night's games" end on the user's morning of the
next date. Everything is read for the league days around now, then split into
finished, live and upcoming by the games' own times, and shown in the user's
time zone.

The feed is public and keyless; requests carry only league and date.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import logging
import os
from typing import Any
from zoneinfo import ZoneInfo

logger = logging.getLogger(__name__)

SCOREBOARD_URL = "https://site.api.espn.com/apis/site/v2/sports/{sport}/{league}/scoreboard"
# Finished games from this far back still count as the latest results.
RECENT_WINDOW = timedelta(hours=36)
# Games starting within this window are listed as upcoming.
UPCOMING_WINDOW = timedelta(hours=36)


@dataclass(frozen=True)
class League:
    label: str
    sport: str
    league: str
    zone: str  # the time zone the league's game days follow
    page: str  # the league's public scoreboard page, cited as the source


LEAGUES: dict[str, League] = {
    "NBA": League("NBA", "basketball", "nba", "America/New_York", "https://www.espn.com/nba/scoreboard"),
    "NFL": League("NFL", "football", "nfl", "America/New_York", "https://www.espn.com/nfl/scoreboard"),
    "Premier-League": League("Premier League", "soccer", "eng.1", "Europe/London", "https://www.espn.com/soccer/scoreboard/_/league/eng.1"),
    "Champions-League": League("Champions League", "soccer", "uefa.champions", "Europe/London", "https://www.espn.com/soccer/scoreboard/_/league/uefa.champions"),
    "WNBA": League("WNBA", "basketball", "wnba", "America/New_York", "https://www.espn.com/wnba/scoreboard"),
    "NHL": League("NHL", "hockey", "nhl", "America/New_York", "https://www.espn.com/nhl/scoreboard"),
    "MLB": League("MLB", "baseball", "mlb", "America/New_York", "https://www.espn.com/mlb/scoreboard"),
    "Europa-League": League("Europa League", "soccer", "uefa.europa", "Europe/London", "https://www.espn.com/soccer/scoreboard/_/league/uefa.europa"),
    "La-Liga": League("La Liga", "soccer", "esp.1", "Europe/London", "https://www.espn.com/soccer/scoreboard/_/league/esp.1"),
    "Serie-A": League("Serie A", "soccer", "ita.1", "Europe/London", "https://www.espn.com/soccer/scoreboard/_/league/ita.1"),
    "Bundesliga": League("Bundesliga", "soccer", "ger.1", "Europe/London", "https://www.espn.com/soccer/scoreboard/_/league/ger.1"),
    "Ligue-1": League("Ligue 1", "soccer", "fra.1", "Europe/London", "https://www.espn.com/soccer/scoreboard/_/league/fra.1"),
    "MLS": League("MLS", "soccer", "usa.1", "America/New_York", "https://www.espn.com/soccer/scoreboard/_/league/usa.1"),
    "FIFA-World-Cup": League("FIFA World Cup", "soccer", "fifa.world", "Europe/London", "https://www.espn.com/soccer/scoreboard/_/league/fifa.world"),
}

Fetcher = Callable[[League, str], dict[str, Any]]


def fetch_scoreboard(league: League, day: str) -> dict[str, Any]:
    """One league day (YYYYMMDD) of the public scoreboard feed."""
    import httpx

    url = SCOREBOARD_URL.format(sport=league.sport, league=league.league)
    response = httpx.get(url, params={"dates": day}, timeout=12.0, headers={"User-Agent": "Vellum/1.0"})
    response.raise_for_status()
    return response.json()


def _date(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _team_name(competitor: dict[str, Any]) -> str:
    team = competitor.get("team") or {}
    return str(team.get("displayName") or team.get("name") or "Unknown team")


def _score(competitor: dict[str, Any]) -> float | None:
    try:
        return float(competitor.get("score"))
    except (TypeError, ValueError):
        return None


def _team_line(competitor: dict[str, Any]) -> str:
    score = competitor.get("score")
    return f"{_team_name(competitor)} {score}" if score not in (None, "") else _team_name(competitor)


def _leaders(competitor: dict[str, Any]) -> str:
    team = (competitor.get("team") or {}).get("abbreviation") or (competitor.get("team") or {}).get("shortDisplayName") or ""
    name = _team_name(competitor)
    parts: list[str] = []
    for leader in competitor.get("leaders") or []:
        if str(leader.get("name") or "").lower() == "rating":
            continue  # a summary line repeating the other leaders
        best = (leader.get("leaders") or [{}])[0]
        athlete = (best.get("athlete") or {}).get("displayName")
        value = best.get("displayValue")
        stat = str(leader.get("abbreviation") or leader.get("shortDisplayName") or leader.get("name") or "").lower()
        if athlete and value and stat:
            parts.append(f"{athlete} {value} {stat}")
    return f"{name} ({team}): " + ", ".join(parts) if parts else ""


@dataclass
class Game:
    start: datetime
    state: str  # "pre", "in" or "post"
    detail: str
    home: dict[str, Any]
    away: dict[str, Any]
    headline: str
    notes: str

    def describe(self, zone: ZoneInfo) -> str:
        local = self.start.astimezone(zone)
        when = local.strftime("%a %d %b, %I:%M %p").replace(" 0", " ") + f" {local.tzname() or ''}".rstrip()
        if self.state == "pre":
            # Not started: the feed's 0-0 is not a score.
            matchup = f"{_team_name(self.away)} at {_team_name(self.home)}"
            return f"- {when}: {matchup}" + (f" ({self.notes})" if self.notes else "")
        status = self.detail or ("Final" if self.state == "post" else "Live")
        away, home = _score(self.away), _score(self.home)
        if self.state == "post" and away is not None and home is not None and away != home:
            winner, loser = (self.away, self.home) if away > home else (self.home, self.away)
            venue = "away" if winner is self.away else "home"
            matchup = (f"{_team_name(winner)} beat {_team_name(loser)} {winner.get('score')}-{loser.get('score')} "
                       f"({venue} win; {_team_name(self.away)} at {_team_name(self.home)})")
        else:
            matchup = f"{_team_line(self.away)} at {_team_line(self.home)}"
        line = f"- {matchup} ({status}; started {when})"
        leaders = "; ".join(part for part in (_leaders(self.away), _leaders(self.home)) if part)
        if leaders:
            line += f"\n  Leaders: {leaders}"
        if self.headline:
            line += f"\n  Recap: {self.headline}"
        if self.notes:
            line += f"\n  Note: {self.notes}"
        return line

    def markdown(self, zone: ZoneInfo) -> str:
        """The same facts as ``describe``, written for the user to read."""
        local = self.start.astimezone(zone)
        when = local.strftime("%a %d %b, %I:%M %p").replace(" 0", " ") + f" {local.tzname() or ''}".rstrip()
        if self.state == "pre":
            line = f"- {when} — {_team_name(self.away)} at {_team_name(self.home)}"
            return line + (f" ({self.notes})" if self.notes else "")
        away, home = _score(self.away), _score(self.home)
        if self.state == "post" and away is not None and home is not None and away != home:
            winner, loser = (self.away, self.home) if away > home else (self.home, self.away)
            score = f"**{_team_name(winner)} {winner.get('score')}, {_team_name(loser)} {loser.get('score')}**"
        else:
            score = f"**{_team_line(self.away)} at {_team_line(self.home)}**"
        status = self.detail or ("Final" if self.state == "post" else "Live")
        line = f"- {score} · {status}"
        for competitor in (self.away, self.home):
            stats = _leaders(competitor).partition("): ")[2]
            if stats:
                line += f"\n  - {_team_name(competitor)}: {stats}"
        if self.headline:
            line += f"\n  - _{self.headline}_"
        if self.notes:
            line += f"\n  - {self.notes}"
        return line


def _games(payload: dict[str, Any]) -> list[Game]:
    games: list[Game] = []
    for event in payload.get("events") or []:
        competition = (event.get("competitions") or [{}])[0]
        start = _date(competition.get("date") or event.get("date"))
        competitors = competition.get("competitors") or []
        home = next((c for c in competitors if c.get("homeAway") == "home"), None)
        away = next((c for c in competitors if c.get("homeAway") == "away"), None)
        if start is None or home is None or away is None:
            continue
        status = (competition.get("status") or event.get("status") or {}).get("type") or {}
        headline = ""
        for item in competition.get("headlines") or []:
            headline = str(item.get("description") or item.get("shortLinkText") or "").strip().lstrip("— ").strip()
            if headline:
                break
        notes = "; ".join(str(note.get("headline") or "") for note in competition.get("notes") or [] if note.get("headline"))
        games.append(Game(start=start, state=str(status.get("state") or "pre"),
                          detail=str(status.get("shortDetail") or status.get("description") or ""),
                          home=home, away=away, headline=headline, notes=notes))
    return games


def _digest_markdown(league: League, zone: ZoneInfo, fetched: str, finished: list[Game],
                     live: list[Game], upcoming: list[Game], failures: list[str]) -> str:
    """The user-facing answer: every confirmed game, nothing added."""
    out = [f"## {league.label} scoreboard", f"_ESPN data, checked {fetched}. Times in {zone.key}._"]
    if finished:
        by_day: dict[str, list[Game]] = {}
        for game in finished:
            label = game.start.astimezone(ZoneInfo(league.zone)).strftime("%A %d %B").replace(" 0", " ")
            by_day.setdefault(label, []).append(game)
        for label, day_games in by_day.items():
            count = f"{len(day_games)} game" + ("" if len(day_games) == 1 else "s")
            out.append(f"\n### Final results: {label} ({count})")
            out.extend(game.markdown(zone) for game in day_games)
    else:
        out.append("\nNo games finished in the last 36 hours.")
    if live:
        out.append(f"\n### Live now ({len(live)})")
        out.extend(game.markdown(zone) for game in live)
    if upcoming:
        out.append(f"\n### Coming up ({len(upcoming)})")
        out.extend(game.markdown(zone) for game in upcoming)
    else:
        out.append("\nNo games scheduled in the next 36 hours.")
    if failures:
        out.append(f"\n_Some scoreboard days could not be read: {', '.join(failures)}._")
    out.append(f"\nSource: [{league.label} scoreboard on ESPN]({league.page})")
    return "\n".join(out)


def scoreboard_digest(
    league_key: str,
    *,
    now: datetime | None = None,
    user_zone: str | None = None,
    fetcher: Fetcher | None = None,
) -> dict[str, Any] | None:
    """Finished, live and upcoming games around now, as checked facts.

    Returns None for leagues this feed does not cover. On a fetch failure the
    result says so (``ok`` False) so the answer can admit it instead of guessing.
    """
    league = LEAGUES.get(league_key)
    if league is None:
        return None
    now = now or datetime.now(timezone.utc)
    zone = ZoneInfo(user_zone or os.getenv("VELLUM_USER_TIMEZONE", "Asia/Kolkata"))
    league_today = now.astimezone(ZoneInfo(league.zone)).date()
    days = [(league_today + timedelta(days=offset)).strftime("%Y%m%d") for offset in (-1, 0, 1)]
    fetch = fetcher or fetch_scoreboard
    games: dict[tuple[str, str, str], Game] = {}
    failures: list[str] = []
    for day in days:
        try:
            payload = fetch(league, day)
        except Exception as exc:  # noqa: BLE001 — network or feed errors are reported, not raised
            logger.warning("[SPORTS] %s scoreboard %s unavailable: %s", league.label, day, exc)
            failures.append(day)
            continue
        for game in _games(payload):
            key = (game.start.isoformat(), _team_line(game.home).rsplit(" ", 1)[0], _team_line(game.away).rsplit(" ", 1)[0])
            games[key] = game
    if failures and not games:
        return {"ok": False, "league": league.label, "text": f"The {league.label} scoreboard could not be reached, so no scores were confirmed."}

    ordered = sorted(games.values(), key=lambda game: game.start)
    finished = [g for g in ordered if g.state == "post" and now - g.start <= RECENT_WINDOW]
    live = [g for g in ordered if g.state == "in"]
    upcoming = [g for g in ordered if g.state == "pre" and timedelta(0) <= g.start - now <= UPCOMING_WINDOW]

    fetched = now.astimezone(zone).strftime("%a %d %b %Y, %I:%M %p %Z").replace(" 0", " ")
    lines = [
        f"{league.label} scoreboard (ESPN data, checked {fetched}). Times are in {zone.key}.",
        "These are the only confirmed games and numbers: report them as given, and do not add games, "
        "scores, stats or schedule entries that are not listed here.",
    ]
    if finished:
        by_day: dict[str, list[Game]] = {}
        for game in finished:
            label = game.start.astimezone(ZoneInfo(league.zone)).strftime("%A %d %B").replace(" 0", " ")
            by_day.setdefault(label, []).append(game)
        for label, day_games in by_day.items():
            lines.append(f"\nFinal results, {label} (US/league date; {len(day_games)} games):")
            lines.extend(game.describe(zone) for game in day_games)
    else:
        lines.append("\nNo games finished in the last 36 hours.")
    if live:
        lines.append(f"\nIn progress ({len(live)}):")
        lines.extend(game.describe(zone) for game in live)
    if upcoming:
        lines.append(f"\nUpcoming in the next 36 hours ({len(upcoming)}):")
        lines.extend(game.describe(zone) for game in upcoming)
    else:
        lines.append("\nNo games scheduled in the next 36 hours.")
    if failures:
        lines.append(f"\n(Some scoreboard days could not be read: {', '.join(failures)}.)")
    return {
        "ok": True,
        "league": league.label,
        "text": "\n".join(lines),
        "markdown": _digest_markdown(league, zone, fetched, finished, live, upcoming, failures),
        "finished": len(finished),
        "live": len(live),
        "upcoming": len(upcoming),
        "source_url": league.page,
    }
