# Bots routines: how OpenMausBot and Grok Bot do it

Reference for building Vellum's Bots-mode routines backend. Bots stay separate from
Vellum's own Scheduled/automations: this follows OpenMausBot (Apache-2.0, Copyright 2026
Milind Soni and OpenMausBot contributors) and Grok Bot, not `backend/agent/automations/`.

Sources (read 2026-12-10):
- Installed OpenMausBot server bundle, `%LOCALAPPDATA%\Programs\openmausbot\resources\server\index.js`
  (REA static graph ran out of heap / hit its 300 s budget on the 8 MB bundle; routes and
  function names were read from the bundle text).
- OpenMausBot source at commit `ad8f542`: `packages/phone-protocol/src/routines.ts`,
  `server/routes/routines.ts`, `server/routines.ts`, `docs/routine-schedules.md`,
  `docs/proactive-routines.md`.
- Grok Bot help: https://grok.com/help/grok-bot/routines, https://grok.com/guides/bot.
- OpenMausBot's "Move from Grok Bot" importer (`grokExportDocument`), which shows Grok Bot's routine fields.

## Grok Bot (observed in its help pages)

- Routines live under a bot: **View conversation details → Routines**. Each has a name,
  an instruction, **When to run**, an **Active** toggle and **Run history**. The bot can also
  add, change, pause or delete a routine when asked in chat.
- When to run: Every hour, Every day, Weekdays, Every week, Every month, Interval, Advanced
  (cron), Custom. Uses the timezone from Settings › Bot › Timezone (Auto-detect or a chosen zone). Runs must be
  at least 5 minutes apart ("Enter a valid schedule"). Saving does not run it.
- Triggers besides time: a Slack listener (channel + optional "containing" phrase) and a
  webhook ("POST to" URL + bearer key; 200 = run started).
- **Test run** does real work. History keeps the newest 20 runs ("No runs yet").
  Up to 50 routines per bot. Deleting a bot deletes its routines.
- Export shape (from OpenMausBot's importer): `{name, instruction, trigger, schedule_cron,
  schedule_text, timezone, paused, skills, trigger_details}`.
- Not documented publicly: where results are posted, notifications, retries, and the app's
  home screen.

## OpenMausBot (observed in source and the shipped bundle)

### Storage
- `routines.json` holds routines **and** run rows (runs capped at 2,000; when the cap is reached it drops the oldest ended run of the
  routine with the most). Written via temp file + rename; an unreadable file is never
  overwritten (copied aside, retried each minute, changes refused).
- `routines.ledger.jsonl`: one record per scheduled occurrence (`ran|failed|missed|skipped|
  queued|running`), so an occurrence never starts twice. Optional for a first cut.

### Routine record (trimmed to what a single-user desktop needs)
`id, name, prompt, botId, enabled, schedule, timeoutMinutes?, overlap: skip|queue,
continuity?, sameConversation?, modelSelection?, runOnStartup?, resultsThreadId?,
sourceThreadId?, failureStreak?, weekRuns {ok,total}, nextRunAt, createdAt, updatedAt`.

Schedule union: `once {at}`, `daily {time, weekdays[]}`, `interval {everyMinutes, anchorAt,
weekdays?, window?, endsAt?}`, `cron {expression, timeZone}` (Croner; 5 fields, IANA zone
required, `L W #` allowed, no seconds), `limit-reset`.

### Run record
`id, routineId, routineName, botId, scheduledFor, status (queued|running|waiting|completed|
failed|cancelled|missed), manual, triggerSource (schedule|manual|webhook|startup|api),
threadId, resultsThreadId, startedAt, finishedAt, output, error, attention, retried,
report (quiet | pending | posted{threadId,messageId}), skipped {count,firstAt,lastAt}, seenAt`.

### HTTP surface
- `GET /api/routines` → `{routines, runs, occurrences?, runLimits}` (`?history=<id>` adds that routine's ledger).
- `POST /api/routines` (201), `PATCH /api/routines/{id}`, `DELETE /api/routines/{id}`.
- `POST /api/routines/{id}/run` (Run now → 201 `{run}`).
- `GET /api/routines/wake` → `{hold, reason?, at?}` (keep-awake for the hour before a due run).
- `POST /api/routine-runs/{id}/cancel`, `POST /api/routine-runs/{id}/seen`, `POST /api/routine-runs/seen-all`.
- Live frames `routine` and `routine.run` push changes to the UI.

### Run loop
- One in-app scheduler; no model polls the clock. The app must be running.
- Each run is an ordinary turn of the bot. Default: a new thread per run. With `sameConversation` the run reuses the previous run's thread.
  `continuity` prepends the previous run's report. The result is posted to
  `resultsThreadId`, or to the bot's main chat if that is not set. A run that found nothing is `quiet` and posts nothing.
- Catch-up after sleep/close: the newest missed occurrence runs late if ≤12 h old; older ones
  close as one **Missed** row with a count ("Missed 3 scheduled runs because…"). Late starts
  are staggered 15 s apart.
- Overlap: `skip` (default) counts skipped occurrences on one row; `queue` waits.
- Limits: 3 h of work per run by default (5 min–24 h per routine). Time spent waiting on approvals
  does not count. A run queued behind a busy bot for 60 min becomes Missed.
- Recovery: one automatic retry after a stall, a restart, a rate limit or a provider error (15 s, or 1 min after a rate limit),
  then "Failed after one automatic retry: …". If the account is signed out or out of credit, there is no retry and one notification per
  bot and cause. Failures never turn a routine off.
- A run that needs an approval or an answer is `waiting`, its `attention` says what for, and the
  approval notification names the routine.
- `check_back` (bot tool): a one-off "check again in 2 hours" in the same chat. It is not a routine.
  It is stored in `check-backs.json`, with up to 10 per conversation and 50 per bot.

### Notifications / Inbox
Failed or missed runs and runs waiting on you are "problem" runs: they show under To review
until seen (`seen` / `seen-all`). One notification per run that needs the person.

## Build plan for Vellum (codex/bots-backend)

1. **Store + API**: `backend/agent/bots/routines/` with `routines.json` (routines + runs),
   OMB's record shapes, and the HTTP surface above under `/api/bots/routines…`, plus
   `bots.routines.*` App Actions so a bot can add, change, pause or delete its routines from chat (as Grok Bot does).
   Deleting a bot deletes its routines and runs.
2. **Scheduler**: a loop in the backend's server lifecycle. Use croniter or Croner-equivalent
   semantics for cron, with the once, daily and interval schedules. Add catch-up with Missed rows, overlap skip, the run limit and one automatic retry.
3. **Runner**: each run is a turn of the bot through the bot's own path (Vellum harness or
   its engine via `_engine_turn_events`), in a new thread or the previous one. The report is posted to the bot's chat.
   Quiet runs post nothing.
4. **Inbox + UI**: problem runs and waiting runs become Inbox rows. Switch `bots-routines.jsx`
   from localStorage to the API (with a one-time import of existing local routines), and wire up Run now, the keep-awake hold and run history.
5. Later: webhook triggers, `check_back`, ledger, checks (calendar/mail) before the model.
