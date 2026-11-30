# 0010 — Computer use through agent-desktop

Status: accepted (2026-11-28)

## Context

Vellum's computer use was a home-grown Windows driver: screenshots, pixel coordinates, a Win32 input layer, an
exclusive input lock that blocked the user's own mouse and keyboard, a desktop overlay, and a keyword router
(`computer_use_route`, plus a chat shortcut for "enable computer use") in front of the model. vercel-labs released
agent-desktop: a Rust CLI that reads and operates desktop apps through the OS accessibility tree (UI Automation on
Windows), prints one JSON envelope per command, gives snapshot-qualified refs, reports whether a retry is safe, and
ships its agent guide compiled into the binary. It also offers an MCP server and a skills.sh skill.

## Decision

Vellum calls the agent-desktop CLI directly, through one tool that mirrors it.

- **One tool, `agent_desktop(command, args, stdin, headed)`.** `command` is an enum read from the installed binary's
  own `--help`, so every command is available and new ones appear on upgrade. Not the MCP server: it exposes about
  sixty tool schemas on every turn (too many for local models) and spawns this same CLI per call anyway. Not
  `npx skills add`: that targets coding agents with a shell and would bypass Vellum's permission checks.
- **The guide comes from the binary.** The `agent-desktop` system skill (`plugins/system/agent-desktop`) is short and
  tells the model to read `skills get desktop` and `skills get platform` through the tool, so the instructions always
  match the installed version.
- **Vellum owns the global flags.** Each chat gets one agent-desktop session (`session start --name vellum-<thread>`,
  which traces every command); the model may not pass `--session`, `--agent-id`, `--trace`, `--screenshot`,
  `--debug` or `--headed`. `headed` is a tool argument. Screenshots are written to Vellum's folder, never returned as
  base64. agent-desktop creates its own home folder (`data/computer-use/agent-desktop`) with private permissions;
  Vellum never creates those folders itself, because agent-desktop refuses trace files it did not create.
- **Permission tiers, decided server-side per call.** Read (snapshot, find, get, is, list-*, clipboard-get, wait,
  status, skills, session, trace) always runs. Act (ref actions, keys, mouse, launch, window management, surfaces,
  cursor overlay, and any `headed` call) needs computer use on; if it is off the call raises one approval card for
  the chat. Consequential (close-app, notification actions and dismissals, clipboard-set and -clear, sandbox,
  `press --force`, and any command Vellum does not know yet) asks on every call. A batch takes its highest step's tier.
  The user-only **Full access** switch (Settings → Computer use) skips every card. A stand-down from the app holds
  until the user's next message, even with full access. Approvals reuse the harness approval card
  (`details.kind: "computer_use"`).
- **No input lock.** Ref actions are headless accessibility calls, so the user keeps their mouse and keyboard. The old
  exclusive lock, overlay and driver are removed.
- **Pinned binary.** The desktop release bundles agent-desktop 1.3.1's Windows x64 binary, verified against a pinned
  sha256 (`scripts/fetch_agent_desktop.py`, called by `desktop/scripts/build-backend.py`). Development falls back to
  an npm install or PATH.

## Consequences

- Any model works the same way: the tool is plain JSON in and out, and refusals use agent-desktop's envelope shape
  with `"source": "vellum"`.
- Upgrading agent-desktop is a pin change (version and checksum) plus a check of the tier lists.
- Held-input commands (`key-down`, `key-up`, `mouse-down`, `mouse-up`) and `sandbox` exist but fail closed on Windows
  in 1.3.1, as agent-desktop documents.
