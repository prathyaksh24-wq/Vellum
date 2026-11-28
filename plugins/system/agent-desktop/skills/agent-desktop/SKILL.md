---
name: agent-desktop
description: Use when a task needs the user's computer outside Vellum, such as opening, reading or operating a desktop app or window, filling a form in an app, clicking a button or menu, the taskbar, Start menu or system tray, reading or acting on notifications, the clipboard, launching, closing, moving or resizing apps and windows, or the user says "computer use" or "on my laptop". Websites go to BrowserAgent unless the user means the desktop browser window itself.
metadata:
  hermes:
    category: system
  vellum:
    trigger_only: true
---

# Computer use with agent-desktop

Vellum operates the desktop through one tool, `agent_desktop`, which mirrors the
agent-desktop CLI: `command` is the CLI command and `args` its arguments and flags,
one list item each. There is no shell, so refs such as `@s8f3k2p9:e4` are passed as
they are, with no PowerShell quoting.

## First, read the real guide

agent-desktop's own guide is compiled into the installed binary and always matches its
version. Before the first desktop action in a chat, read it through the tool:

1. `command: "skills", args: ["get", "desktop"]` for the snapshot and ref loop, refs,
   delivery and retry rules.
2. `command: "skills", args: ["get", "platform"]` for what differs on this computer's OS
   (on Windows: `type`, `focus`, `right-click` and closed-Action-Center notifications
   need `headed: true`; `launch` takes an executable name such as `notepad`).
3. A reference only when you need it, for example
   `args: ["get", "desktop", "workflows"]`, and `args: ["--help"]` with any command for
   its flags.

Follow that guide exactly. Its PowerShell notes do not apply here.

## What Vellum adds

- **Session and trace.** Each chat gets its own agent-desktop session, so refs from one
  chat never resolve in another. Do not pass `--session`, `--agent-id`, `--trace`,
  `--screenshot` or `--debug`; Vellum sets them and refuses them in `args`.
- **Headed input.** Do not pass `--headed`. Set the tool's `headed: true` for the one
  call that needs the real mouse or keyboard, and only when the guide says the action
  needs it. Never switch to headed to recover from a headless failure.
- **Private text.** For a password or other private text, put it in `stdin` and pass the
  command's `--stdin` flag, for example `command: "set-value", args: ["@s1:e3", "--stdin"]`.
  Vellum's activity log never stores typed text.
- **Screenshots** are saved to a file and the result gives its path. Prefer `snapshot`
  and `find`; they read the screen as text.
- **Permission.** Reading (`snapshot`, `find`, `get`, `is`, `list-*`, `clipboard-get`,
  `wait`, `status`, `skills`) always runs. The first action in a chat asks the user to let
  Vellum use the computer; `close-app`, notification actions and dismissals,
  `clipboard-set`, `clipboard-clear` and `press --force` ask each time. With full access
  on in Settings > Computer use nothing asks. Never ask the user in chat for permission
  the tool will ask for itself; just call it.

## Results

Every result is agent-desktop's JSON envelope (`ok`, `data` or `error`). Branch on
`error.code` and `error.disposition.retry` as the guide says. Vellum's own refusals carry
`"source": "vellum"`:

- `APPROVAL_DENIED` or `APPROVAL_EXPIRED`: nothing ran. Tell the user; do not retry
  unless they ask.
- `STOPPED_BY_USER`: the user stood computer use down. Stop all desktop work and say what
  was left undone.
- `PAUSED`: the user paused computer use. Tell them.
- `NOT_INSTALLED`: agent-desktop is missing. Tell the user to update Vellum.
- `INVALID_ARGS`: fix the arguments from the message and call again.

When the task is done, verify the final state with a fresh read and tell the user what
changed on their computer.
