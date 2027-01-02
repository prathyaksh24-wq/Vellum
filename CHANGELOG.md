# Changelog

All notable changes to Vellum will be documented in this file.

The project follows Semantic Versioning once tagged releases begin. Vellum is currently in alpha development and has no tagged release history yet.

## [Unreleased]

- Fixed: enabling Antigravity in Settings › Providers no longer blocks or fails while downloading the Antigravity ACP runtime. Adding Antigravity creates the instance immediately, streams the runtime download in the background with live progress and a Retry/Install button, uses the `agy`/`antigravity` `acp` command with an isolated `GEMINI_HOME` profile, supports choosing Authentication mode (Google account, Gemini Enterprise, Gemini API key, or Agent Platform) with GCP project/region fields, authenticates eagerly over ACP, detects unauthenticated probes without opening surprise browser windows, shows a clickable sign-in link with a redirect URL/code paste-back box during Google OAuth, and reads Antigravity plan usage limits under Usage access.
- Fixed per-session browser isolation: tabs opened in a chat (by the agent or by the user) now bind strictly to that chat's session ID, native Electron tab updates no longer leak another chat's tabs into the active tab strip, and switching to a different session always hides the previous session's floating browser preview and parks its browser panel.
- Sidebar sessions now dynamically surface under **Needs Input** (when waiting for permission or user input) and **Running** (with an animated 2×2 dot-square indicator) above `Pinned`, `Sections`, `Folders`, and `Recents`, moving back to their home group automatically when idle without disturbing existing organization. In-app notification toasts and sounds are now suppressed for the exact session the user is already viewing in focus.
- Added an Antigravity-style 4-option permission card (`Yes, allow this time`, session-scoped `always allow '<prefix>'`, persistent `always allow '<prefix>'`, and `No` with inline guidance to the agent, plus keyboard shortcuts `1`–`4`, `Enter`, and `Esc`). Fixed the floating corner browser preview in the desktop app to capture live native Electron tab previews instead of stalling on `"Loading page…"`, and fixed the Chat options dropdown so it stays anchored to `⋯` inside the chat column and dismisses cleanly on leave, `Esc`, blur, or re-click.
- Chat activity disclosures (`Worked for`, step groups, thought rows, shell output, and the task list) now open and close with Vellum's critically damped spring (`VellumMotion`, zero bounce, momentum-preserving reversal, and a proportional bottom feather edge while moving). Streaming reply and thinking text now reveals smoothly on `requestAnimationFrame` with clean opacity fades instead of 12fps stepping or blur/glimmer flicker, and short streaming tokens after tool calls are no longer dropped by snapshot deduplication. While a reply is running, the task list stays below the activity stream and narration text above the composer. Consecutive interleaved thought and tool-step runs without narration between them fold into one summary row (with thoughts inspectable inside while keeping any actively streaming thought visible), and the main agent runtime contract asks for brief plain-text updates between phases on multi-step tool runs.

- The main navigation sidebar, feature sidebars (Scheduled, Library, Bots, Music and Plugins) and workspace/browser side panel now open and close with a critically damped spring that keeps content width fixed, preserves momentum when reversed mid-animation, and cross-fades instead of sliding when reduced motion is requested.
- Fixed: the context meter in a chat header now opens the context-window dropdown instead of returning to Home when a chat has more than one history turn.
- Fixed: branch pickers open at once with the last known branches and refresh quietly behind them; New worktree sits at the top of a chat's branch menu; the main git button in chat details opens its actions menu; and Chat options stays inside the chat column instead of covering an open side panel.
- Settings › Voice has a Read aloud section. Choose system voices, a downloadable local model, Grok TTS, OpenRouter or ElevenLabs, then set the voice, speed and whether to skip code blocks, and play a preview. A button beside Copy on each reply plays, pauses and stops it. It is off by default, and cloud providers need confirmation. New routes live under `/api/voice/read-aloud/`.
- Voice settings show provider logos and this computer's name, keep Language as a dropdown for every model, and use a Record button with a level meter and playback for the microphone test. Dropdowns now open above the rows below them, so OpenRouter and ElevenLabs can be clicked.
- Settings › Voice now follows T3 Code. Transcribe with offers this computer, OpenAI, Grok Voice Transcribe (xAI), OpenRouter and ElevenLabs. Local speech models are recommended for your language and hardware and can be downloaded, tested, linked from an existing file or deleted. The page also has microphone priority, shortcut modes, dictionary aliases, silence filtering, filler-word removal, translation, streaming, hardware choice, model unloading and optional transcript cleanup. Cloud transcription and cleanup need confirmation, and cloud use follows the privacy setting. Raw audio is shown but unavailable.
- Dictation writes words sooner. Streaming models such as Parakeet run through transcribe.cpp, start loading when you point at the microphone and stay loaded for 15 minutes by default. Pressing the microphone before a model is installed downloads the suggested one and shows "Downloading model N%" above it. New routes live under `/api/voice/speech/` and new actions under `speech.*`.

- Dictation in the composer starts and ends more smoothly. The microphone opens right away, the message box eases open and closed, and the recording controls fade in over the toolbar. "Connecting microphone…" and "Transcribing…" are no longer shown, though screen readers still hear the status. A silent recording simply returns to the normal message box, and real failures such as blocked microphone access line up with the text.
- Dictation now shows your words in the message box while you speak, with an animated mound of characters under them. The same local Whisper model previews the recording through the new `POST /api/voice/dictation/partial` route, which saves no history; finishing still runs the full-quality pass and replaces the preview. Cancel removes the preview.
- Settings › Threads › Text generation › Suggest next prompt shows a predicted next message in the empty composer after a reply. Tab accepts it on web and desktop (Space on mobile) and Escape dismisses it. Each suggestion is an extra cached request on your plan, and open threads may need a restart to pick up a change. It is off by default, saves as the `suggest_next_prompt` device setting, and uses `POST /api/conversations/next-prompt`.
- Fixed: choosing Notifications with sound (or Sound only) in Settings › General now plays a short notification chime on web and desktop; system notifications stay silent so the sound is never doubled, and project notices set to quiet stay quiet.
- Every row in the composer's slash menu now has an icon, and apps and plugins show their own logos.
- Fixed: the rail Search button opens the same command palette as Ctrl+K, and the duplicate Search row in the sidebar tray is gone. A hidden sidebar stays hidden across YouTube, Music, Scheduled, refresh, and startup until you show it again. Collapsed Scheduled groups stay collapsed when the sidebar is reopened. Shift+Enter continues a numbered list. Cloudbreaker and Cloudbreaker Bright are back in Appearance. The model picker no longer shows the OpenAI API logo.
- Settings › General now matches T3 Code: thread notifications (including Only when a thread needs you and Connect join requests), sidebar navigation, grouping, order and Working, confirmations, Show usage consumed, language and time format. Those choices save on this device through `settings.device.update` and apply to notifications, the sidebar, confirmations, usage bars and clocks. Choosing Español, Français, Deutsch, हिन्दी or 日本語 translates the Vellum interface from hash-keyed catalogs shared with T3 Code's gt-react setup. Time format changes the clocks. In-app notifications can appear while Vellum has focus. Privacy & telemetry is a real Off, Minimal, or Full choice: Off records nothing, Minimal and Full keep usage events on this device, and the General page lists the events that were recorded.
- Fixed: asking Vellum in chat to install a skill could loop for many minutes and never install it. A plain request such as "install the frontend-design skill" now goes straight to the skill hub, which finds, scans and installs the skill in one step. Skills the scan flags wait for review, and the skill-installer skill now uses the same one-step install.
- Fixed: CI failed after the Python dependency-audit exceptions expired, parse5 7.3.0 and desktop es-toolkit 1.52.0 picked up high advisories, Pillow 13.0.0 picked up CVE-2026-137940 before 13.1.0 reached PyPI, and the memory-dreaming tests used a conversation date that fell outside the seven-day lesson window. Exceptions were rechecked, parse5 is 8.1.1, es-toolkit is overridden to 1.53.1 or later, and those tests now use recent dates. Pull requests that do not target main now run the same CI jobs.
- Fixed: with the side panel open, Toggle chat details opened over the side panel. The chat details dropdown now stays in the chat column, as in ChatGPT.
- Fixed: a finished reply stayed inside “Continued for …” or “Worked for …”; some free OpenRouter models resent the whole answer on every chunk and the reply looped; `/compact` refused a chat whose last reply had only leftover end-of-turn cleanup; the context meter reused an older fill against a smaller model window and stayed at 100%; switching chats carried or dropped the unsent draft; opening a finished thread that had used the browser showed the corner preview again.
- The main chat sidebar no longer shows a bright scrollbar; the chat and project list still scrolls normally.
- The Diff tab works like T3 Code's: pick Latest turn or any earlier turn to see what that reply changed, even in a chat with no project or after the work was committed and pushed, or pick Uncommitted changes or Commits (each commit's own diff) for a chat's folder. Codex replies made before this, or any Vellum missed, are read from Codex's own log of the chat, so an earlier chat's turns show too.
- The Projects "+" in the sidebar opens T3 Code's project menu: search, Add project (the Ctrl+K add flow), All projects, No project and each project, with pin and settings on hover; choosing one scopes the sidebar to it. Adding a GitHub repository is quicker (your repositories are kept between openings and typing searches GitHub too), asks which branch to check out, and has a Back button to the Ctrl+K menu. A new thread in a project without a folder (like a project made in Vellum) now shows that project and its "What should we build in …?" screen instead of No project. On the welcome page, Set up for Vellum chooses its model in place instead of opening the old guided setup, and Start leads to "What should we work on?"; Ctrl+K "Show the first screen" shows it again.
- First run after T3 Code: a welcome page shows which agents on this computer are ready (Claude, Codex and others, with Set up or Turn on, and more from the ACP Registry), finds your projects from your Claude Code and Codex history (only each session's folder is read), and has a placeholder for the coming phone app; Vellum's own model is set up from there through the guided setup. Ctrl+K "Show the welcome screen" opens it again. With no projects and no chats, Vellum opens on "What should we work on?" with Add project and Start without a project. Settings › Threads is laid out like T3 Code (cards, switches, dropdowns) and adds the default model and effort, a fallback model for when the default's account is out of usage, Permissions, Workspace, Snooze options and Snooze until limits reset; a thread's menu has Snooze (it leaves the sidebar until then, listed under Settled › Snoozed). Settings › Responses is removed. Projects cloned as owner--repo are named by the repository. Fixed: the "vellum" wordmark was invisible on a new chat under some app themes.
- More of T3 Code in threads: New chat in the sidebar opens a centred Projects picker (No project with Ctrl+Alt+N, each project with its folder and Ctrl+1…9), and the pencil beside a project starts a thread in it at once. Under the composer, Current checkout lines up with the message box, and the branch opens a searchable list to switch or create a branch (or pick the base of a new worktree). Skills now come up with `$` and commands with `/`, in a slimmer one-line menu. Ctrl+K gains Triage an issue (a read-only triage of an open issue in a new thread), Link pull request to thread and Show linked items, and opens from inside the message box. Settings › Threads adds Resume after usage limits (a thread stopped by a Claude or Codex usage limit resumes when it resets, with Resume now and Cancel), the model that names threads (memory model, local model only, or key words) with your own title instructions, and Show finished paragraphs instead of live streaming. Fixed: with the sidebar hidden, the project name was drawn under the header icons.
- Projects and threads after T3 Code: Ctrl+K lists actions first (New thread in a project, New thread in…, New thread without a project, Add project, Find, Copy thread, Thread details, Show diff and pull request), then projects and threads, with Backspace to go back. New chat in the sidebar asks which project; a chat in a project opens on "What should we build in …?" with Current checkout or New worktree and the branch under the composer, and the header reads "Project / Chat" (or No project). Ctrl+N starts the next chat in the same project; Ctrl+Alt+N starts one without. The right panel has Diff and Pull request tabs for the chat beside it. Pull request and issue Filters open as rows (State, Involvement, Author, Labels, Draft, Review, Checks, Project) with their choices beside them. A chat's details show at once. Settings › Threads sets where new projects go, cloning into github.com/owner folders, and when sidebar chats settle into Settled (merged pull request, or no activity for a chosen time).
- GitHub in Vellum, after T3 Code and Claude Code: Pull requests and Issues at the bottom of the sidebar (or a GitHub tab beside a chat). They start empty; you add a project as a new folder, a local folder, a Git URL or a GitHub repository, and then list only your projects, with search, sort, filters and saved views. A pull request shows its changes (stacked or split), checks with their logs, review comments and timeline, and can be reviewed, commented on, approved and merged. Fix, Resolve and Address hand failing checks, conflicts and review comments to a chat that works in its own git worktree; Auto-fix keeps doing so while Vellum is open. Merging, pushing and removing a worktree ask first. A chat's details card shows its project and branch: open the folder, run project scripts, switch branch or worktree, see the changes, and commit, push and open a pull request. A bar above the message box appears only when the chat's pull request needs something, and the sidebar shows an icon beside each chat that has one (open, draft, merged or closed) with its title and size on hover.
- Multi-step work shows a checklist in the reply: Vellum lists the steps, works through them and ticks each one. Claude, Codex and ACP agents' own task lists show the same way.
- Use your own AI subscriptions in Vellum's chat, as in T3 Code: Claude, ChatGPT through Codex, and agents that speak the Agent Client Protocol (from the ACP Registry or a command). Vellum runs each provider's own app, signed in with your account, and never reads its tokens. Their models are in the model picker (`cli/<instance>/<model>`) with their own effort levels, can use Vellum's tools, and ask before running commands under the composer's approval setting. Settings › Providers lists and sets them up, names this computer, and adds more (`/api/ai-providers`, `providers.*` App Actions). Chats they answer show the computer's name in the sidebar.
- Browser: pages load straight from the address bar, links and sign-in windows open where they should, and signing in happens on the page instead of in Brave. New tab opens one tab, Files lists the workspace, and the menu gains Stop, Copy address, Save screenshot and Keep cookies. The desktop debugging port is now a random numbered port on loopback.
- Browser tabs open, switch and close in the desktop window itself instead of waiting for the backend. New tabs stay in the strip when you leave them, Ctrl+T keeps the full view, and opening a page from the homepage no longer flashes. When Google refuses sign-in inside the app, Vellum offers to sign in through an installed Brave, Chrome or Edge and copies that Google session across.
- Removed Take over from the browser: you and Vellum can use it at the same time, each on your own tab. Vellum's automation connects only while it is working, and the browser identifies itself plainly instead of hiding that it is Electron.
- Fixed: closing a browser tab while it was loading could crash the desktop app.
- Browser new tab redesigned after T3 Code: a plain "Recently used" list replaces the search-engine wallpaper, centre search and engine picker (the engine is still chosen in Browser settings). The toolbar is one slim row with a screenshot button and the menu. "+" opens a menu (Browser with Default or Incognito, Terminal, Files, Side chat) and an empty panel lists the same as "Open a surface", with letter keys.
- Added Incognito browser tabs: a separate in-memory session that never reaches history, Vellum's agent or the backend, cleared when the last one closes.
- Fixed: searching or opening a link showed two tabs before the page, "+" sometimes did nothing, and Ctrl+T showed the search-engine homepage before the new tab. New tabs are now created by the desktop window directly and show the address they are loading.
- Browser settings are one page (Browser control, General, Downloads, Permissions) with Manage pages for history, downloads, profiles and sites, and a Clear browsing data dialog.
- Vellum can start local development servers from chat (`dev_server`), open them in its browser and show a screenshot in the reply.

- Fixed: choosing a model, or switching between Local, OpenRouter and OpenAI, in one chat changed every other chat and the home page. Each chat keeps its own model; the home page keeps its own choice; the app default changes only in Settings. `/api/models` lists every source's models (`sources`, `source_defaults`).
- Music: a Spotify playlist that Spotify refuses to play as a whole plays its songs instead, Liked Songs is a card at the start of Playlists, and the remove button in your own playlists sits beside the song length and shows on hover.
- Renaming a chat no longer highlights its name; the cursor starts at the end.

- Run now on a schedule that fires once a day counts as that day's run: the next run moves to the following day and today's slot is skipped (a failed manual run leaves it in place). Run dates read Today, Tomorrow or Yesterday.
- Sidebar: drag chats and projects to reorder them, and drag chats between Recents, projects and Pinned. Double-click a chat, or click its name in the header, to rename it in place.
- Memory page: the whole page scrolls, Dive deeper questions are answered on the page (`/api/memory/ask` with `answer_only`, which never edits memory), and text and the Ask bar match the theme over wallpapers in light mode. The title bar matches the rail in light mode.

- Vellum runs terminal commands inside a reply and shows their output as it arrives; stopping the reply stops the command. In ask mode the run waits on a dialog (Don't run, Always allow, Run) and then continues.
- Vellum can archive or delete many chats at once, for example everything unused for two months (`vellum_chats`, `conversation.bulk.archive`, `conversation.bulk.delete`). Pinned chats and the current chat are left out. Confirmations open as a dialog in the middle of the window instead of a small bar at the bottom.
- Fixed: Run now on one automation blocked Run now on the others. Runs start at once and go in parallel.
- Quote tasks copy a passage word for word from the user's own books, change book every run and never repeat one; the local model picks and explains it. Recurring tasks see their last results so they bring something new. Fixed: with computer use on, short follow-ups such as "expand on this" were answered about Vellum's own note.
- Music tasks read the user's listening (Spotify recently played, liked songs and playlists, and the local library) before running, on local and cloud models, and chat gains `spotify_listening`.
- Fixed: Create plugin and Try plugin did nothing, because the composer bundle did not export `commandReference`.

- Memory answers and growth. "What do you know about me?" is answered by the model instead of a fixed list. Questions about memory get what is known, how it grew and what changed this week, in chat and in the Memory page's Ask bar. The About you summary shows "New this week", covers every topic, and is rewritten only when a memory changes; Refresh first learns from recent chats. The learner no longer records rewordings that change nothing, merges duplicates, and retires wishes that Vellum's change history shows are done. Retired memories are no longer recalled from the archive.

- Fixed: every cloud model failed with "The request could not finish. Your partial answer is preserved" on a chat the privacy guard held back: its explanation was longer than `ProviderFailure.summary`'s 240-character limit, so a validation error replaced it (limit now 1200). The guard also flagged code such as `token = self._alias(...)`, `password = get_password()` and `secret = os.environ[...]` as secrets; attribute, call and subscript values are code, not credentials. Generic stream failures now name the error, and timeouts say how long Vellum waited.
- Local Ollama models that report the `thinking` capability think lightly by default, so their reasoning streams into the Thinking dropdown.
- Previous-chat recall folds short forms and plurals (PRs → pull requests, repo → repository), and the prompt says to check earlier chats before re-fetching something the user asks whether Vellum already has.

- Fixed: specialist delegations in parallel crashed with "Lock is bound to a different event loop": the routing credential pool used one `asyncio.Lock` while every synchronous specialist model call runs its own event loop; it is now a thread lock. Parallel `delegate_to_agent` calls are gated (two at a time, one screen-using specialist at a time; nested delegations never wait), and the chat stream's 90-second idle limit no longer applies while a tool is running (900 seconds instead).
- Fixed: connector writes (Slack, Notion, Airtable, GitHub, web MCP actions) were refused as "protected data" whenever the text contained a name such as "Vellum Integration". Only hard secrets are withheld now, with the kind named. Approval messages say the review card is in the Vellum chat.

- Vellum's git history ships with the app: `backend/agent/harness/change_history.json` (every main-line commit and merged PR, with the areas each touched) is rebuilt by the backend release build (`python -m agent.harness.history --write`). `harness_inspect` Changes.listChanges gains `source: history`, `until`, `query` and `pullRequestsOnly`, and says all sources are the user's own work, so "what did I change last month" covers commits and releases, not only runtime plugin changes. The release ledger gained entries for the earlier eras (TUI, web app, Tauri, Qdrant, Obsidian, Kokoro and Moonshine).
- Web links in chat open in the default browser without the "Open link" dialog; local addresses and URLs with embedded credentials are still never opened.
- GitHub list and search results through the CLI are trimmed to readable fields (a 5-PR list went from 745k to 4k characters), `github_read` takes `per_page` and `state`, and `sort`/`direction` on lists no longer force the MCP fallback.

- Fixed: after one turn hit the three-failures limit, every later turn in that chat stopped right after its first tool result with "The tool calls kept failing, so I stopped retrying", even when the tool succeeded. The check returned on the first spent turn in the whole history instead of counting only the current turn.
- Chat text is selectable again (the selection allowlist named a `msg-body` class that no longer exists), and bare `https://` addresses in replies render as links for every model.
- The in-app terminal starts in the user's home folder.
- GitHub: the prompt names the connected account's login, and `github_read` fills a missing owner with it; `repo_docs` explains finding a project's repository with GitHub search before reading it through GitMCP.

- Books: "what is the latest book I added" names that book and when it was added (also first added, last N added; typos like "laetest" work) instead of listing the whole Library, and the Library list is newest first with dates and a count. Book summaries no longer fail on free OpenRouter models: they sent about 40k characters of passages under a 60-second limit; passages are now trimmed to the matched part, the limit is three minutes, and a caller's longer deadline now also lifts OpenRouter's 30-second per-attempt cut. A failed summary says why (model unavailable, too slow, or failed citation checks).
- GitHub reads use the GitHub CLI first: the user's own `gh auth login`, then Vellum's connected token, then the GitHub MCP server. A definite answer from GitHub (404, invalid query) is reported instead of retried over MCP. Writes only ever use the reviewed token. New read actions: `search_pull_requests`, `search_issues`, `search_users`, `get_me`, `list_notifications`.
- The privacy guard explains a hard block: which message (yours or a Vellum reply N messages back), what it looked like, that the whole chat is held back, and how to continue. It no longer treats theme tokens like `token: "--light"` as secrets or timestamps as card numbers (card numbers must match a real issuer prefix).
- Streaming status lines (Working, Gathering context, Reviewing results) each stay up at least 1.4 seconds.

- Vellum knows its own interface and what changed in it. `harness_inspect` gains a client `Interface.describe` (the live navigation rail, view, modes, More destinations, Settings sections, fonts, Petdex) and a host `Changes.listChanges` that merges the released change history in `backend/agent/harness/interface_changes.yml` with a journal of every runtime harness change (`data/harness/profile/changes.jsonl`: plugins installed, turned on or off, removed, configs edited, full access switched).
- Petdex is a built-in harness entry, `ui-petdex`. "Remove Petdex from Vellum" turns it off with `plugin_manager set_plugin`, hiding the floating pet and Settings > Petdex; turning it on restores both.
- Streaming: the model's thinking shows as text inside the one work dropdown instead of a nested Thinking/Thought dropdown; finished replies read "Thought for Ns" when thinking was shown. Hovering or scrolling up pauses auto-follow, and the wheel scrolls the chat past the dropdown instead of being trapped.

- Gemini is a model source in the picker; saving a Google AI Studio key switches the picker to it. Gemini models come from the key's live list and are labelled "Google may train on and review these chats", because Google's free tier may use and review them; their disclosure receipts record `training_accepted`.
- Groq is removed: it is no longer a chat source, a memory-engine provider, an onboarding option or a Settings connection. Its free tier (8,000 tokens a minute) cannot fit one Vellum turn. A provider's tokens-per-minute rejection now says so instead of "provider rejected the request".
- Computer use snapshots that would be too large now return agent-desktop's skeleton map of the same window (shallower until it fits) instead of a truncated tree, so every returned ref stays usable and the model drills in with `--root`.

- Computer use now runs on agent-desktop (vercel-labs/agent-desktop 1.3.1, bundled with the app). The new `agent_desktop` tool mirrors the whole CLI (snapshot, find, click, type, set-value, launch, windows, Start menu, taskbar, tray, notifications, clipboard, wait, batch and the rest), so Vellum reads apps through the Windows accessibility tree instead of screenshots and acts without moving your mouse unless an action needs it. Each chat gets its own traced agent-desktop session. The `agent-desktop` skill points the model at agent-desktop's own version-matched guide. Reading the screen never asks; the first action in a chat asks once ("Let Vellum use your computer"), and closing apps, notification actions and clipboard writes ask each time.
- Settings → Computer use is real: Enable, Stand down and a user-only **Full access** switch (`GET`/`PUT /api/computer-use/permissions`). With full access on, computer use acts without approval cards. Stand down stops it until your next message, even with full access on. The approval card's "Always allow" on a computer-use request turns on full access.
- Removed the old screenshot-based Windows driver (`computer_use/native_windows`, `windows_driver`, `operator`, `router`), the exclusive input lock that blocked your own mouse and keyboard while computer use was on, the desktop overlay, the `computer_use_route` keyword router and the chat shortcut that answered "enable computer use" without the model. `computer_use` keeps its workspace and browser modes; desktop apps go through `agent_desktop`.

- Chat no longer fails with "The request could not finish" after an automation's Run now. Run now (from the Scheduled page or from chat through `cronjob`) executed the agent in a throwaway event loop, which left the shared chat runtime (its checkpoint lock) bound to that loop. Every later chat turn and scheduled run then failed with "… is bound to a different event loop", so replies were not saved (the agent repeated its last answer and could not finish creating a task). Runs now always execute on the server's own loop, and the agent rebuilds a runtime that was built on another loop instead of reusing it.
- Automation chats live only in the Scheduled sidebar. With the "New chat" destination each run gets its own chat ("Task · Nov 25, 13:49"), nested under its task in the Scheduled sidebar; failed runs get one too, showing the error. "Existing chat" appends to the chosen chat as before. The main sidebar no longer lists task chats or run chats. Notifications show the start of the result and an Open chat button, and a run chat's header has a "Scheduled tasks / Task" breadcrumb back to the Scheduled page.
- The Scheduled page is redesigned: "Scheduled tasks" with Yours (task cards with search, filter and sort) and Templates (suggested ideas) tabs, a New task menu (Create with Vellum, Set up manually), and a task page with details, instructions, run history, Edit, Delete and Run now. Settings → Automations now lists your tasks and the built-in background jobs with on/off switches, plus the command approval setting.
- Automation runs finish the task without asking questions. Every run, Run now included, is told nobody will answer during the run; without "Act without asking" it still may not take steps that need your approval.
- Built-in tasks (YouTube history refresh, Skill curator, Discord sync, digest, memory jobs) now record what each run did in Previous runs and in their chat. Background runs that changed nothing since the last run are not posted again; YouTube history reports counts only.
- Suggested task ideas hide ideas an existing task already covers and ideas you already opened a setup chat for (for a week).
- Installing a skill (Skills page Install, Plugins → Add skill) installs it. Before, the click only staged the package as pending and waited for a second approval in a hidden Review tab, so it never appeared in your skills.
- The Skills directory clamps long descriptions to two lines instead of overflowing the page, and "See N more" expands the list in place instead of opening Settings.
- Vellum no longer hangs on "Opening Vellum…" after a backend gets stuck while shutting down. The backend now gives open streams 10 seconds to close and exits after 30 seconds at most, and records its PID beside the workspace lock. A new launch that finds the lock held by a Vellum backend that doesn't answer stops that backend instead of retrying forever.
- The composer has a command approval picker (Ask for approval, Approve for me, Full access), set with the new `terminal.approval.set` App Action, which only the UI can dispatch, and read with `GET /api/terminal/approval`. Approve for me runs known read-only commands at once and asks for anything else; Full access runs commands without asking. The default stays Ask for approval.
- Pasted skill install commands (`npx skills add owner/repo --skill name`, GitHub or skills.sh links, `clawhub install slug`) install the skill with Vellum's own installer into Vellum's skills folder (`.skills/packages/`) instead of running a shell command that would install it for another agent.
- Vellum can run terminal commands. New `terminal.command.run` App Action and `run_command` agent tool: the agent proposes a command, you see the exact command, folder and shell and click Run command, and the output is posted in the chat. The agent reads that output on its next turn without running the command again. Nothing runs without your confirmation; each confirmation is single use and bound to the exact command.

- Scheduled tasks now run on their schedule. Previously a task only got a scheduler job when "full access" was on, so tasks made from chat or the New task form (where it is off by default) never ran unless you pressed Run now. Every active task is now scheduled. Without the opt-in (now labeled "Act without asking"), a scheduled run is ask-first: the agent is told nobody is watching, does the research and drafting, and lists anything that needs your approval as a suggested next step instead of doing it.
- A task with no model of its own now runs on the model chat uses (the active model in the picker). Before, it fell back to `PRIMARY_MODEL`, and a run failed with "model route is unavailable" whenever that model wasn't installed.
- Runs missed while Vellum was closed catch up once at startup (about 45 seconds after launch, staggered by 30 seconds). This covers the latest due time within the last 8 days for schedules that run hourly or less often, plus one-time tasks that never ran. Frequent schedules simply wait for their next fire.
- Choosing a suggested task on the Scheduled page opens its setup chat inside the Scheduled page again. Before, the chat was sent but the page showed "Setup chat could not open". Chats opened from Scheduled (a task's chat, a run result, a setup chat) stay in the Scheduled page with its sidebar.
- The Scheduled page suggests tasks learned from you instead of a fixed list. New `GET /api/automations/suggestions` asks the memory engines' model (local, or the cloud provider's cheap model) once for ideas grounded in your saved memories, recent chat titles and existing tasks. Inputs are scrubbed locally first, and items with secrets or identifiers are dropped. Results are cached in `data/automation-suggestions.json` and refreshed in the background. The request is kept small (30 memories, 15 chat titles) because the local model handles one request at a time, so ideas can take longer while chat or memory learning is using it. Starter ideas show until something is learned or when no model is available (including local-only privacy without a local model). A "Refresh ideas" button asks again.
- New chats are named after what they are about. After the first reply, Vellum titles the chat from your message and its reply together (for example "Scheduled Job Matches") through new `POST /api/conversations/title-suggestion` and the existing `conversation.rename` action. If you rename the chat first, your name wins. Without a model, the title falls back to the key words of your message.

- Local models now run at the largest context window this computer's GPU can hold, measured once per model by loading it and asking Ollama where it placed it (an RTX 5070 Ti with 12 GB holds Gemma 4 12B at 131,072 tokens instead of 32,768). Onboarding shows each model's context window for your hardware, an estimate on the model cards and the measured size once the download finishes. Settings → Configuration has a Context window control for local models (Automatic or a fixed size) and a cost cap for hosted ones; you can also ask in chat, for example "set the context to 64k", which changes the window for the model in use. An explicit `OLLAMA_CONTEXT_LENGTH` still wins; `CONTEXT_AUTO_SIZE=false` turns measuring off.
- Sign-in is required: "Continue without an account" is shown only when no sign-in method is available, so nobody is locked out of their own device. Log out is always available in Settings → Account, including for guest sessions.
- The context window now follows the chosen model. Hosted models use their full limit (Claude Opus 1,000,000; GPT-5.6 1,050,000; DeepSeek 1,048,576) instead of being held at 32,768, so long chats with them compact far later. Local Ollama models stay under `OLLAMA_CONTEXT_LENGTH` (32,768 by default; raise it when your GPU allows). New optional `CLOUD_CONTEXT_LENGTH` caps hosted windows to bound cost; `MAIN_CONTEXT_LENGTH` is now an optional cap for every model rather than a fixed 32,768. Specialists keep their 16,384 cap. Summaries, working state and evidence are window-independent, so switching models keeps continuity.
- Long chats keep their thread after compaction. Compacted turns are kept as blocks; after each reply the local model summarizes them in the background and maintains a working state (goal, decisions, constraints, open items, key facts) that every later prompt carries, with older summaries merged as they accumulate. The summary budget scales with the context window, so raising it later keeps continuity. Vellum now has four context tools: `context_status`, `search_context`, `decompress` and `compress`. Automatic compaction shows in the chat as "Compacting context", completing as "Compacted context · N earlier messages summarized". Everything stays local and is deleted with the chat; `CONTEXT_SUMMARIES_ENABLED=false` turns summaries off.
- Tool results that leave the prompt can be read back instead of being lost. Connector (MCP) results keep their full original alongside the trimmed summary, the agent's tool step saves substantial results and bounds any over 16,000 characters to a preview, and compaction lists removed results by `evidence_id`. The agent pages them with `conversation_history(evidence_id=..., page=...)` or finds passages with `query`. Evidence stays on this device in `data/memory/evidence.db`, is readable only from its own chat, is deleted with the chat and expires after 90 days. On 54 recorded threads, removed tool evidence that could not be recovered went from 63% to 0%.
- Long sessions with local models compact far less and no longer fail when a reasoning mode is on. Vellum measures each local Ollama model's real token counts once (prose and JSON separately, plus a 10% safety margin, stored in `data/llm-routing/token-calibration.json`; `CONTEXT_TOKEN_CALIBRATION=false` turns it off) instead of over-counting gemma4 by about a third. When protected content still does not fit, the turn compacts harder and then gives back only the extra reasoning reserve (never the standard answer budget) before rejecting; the context report records `recovery` and the reduced `output_reserved`, and generation is capped at it. Specialists' completed read rounds can now be compacted like the main agent's. On 54 recorded threads, overflowing calls with an 8k reasoning reserve went from 5.4% to 0% and compacting calls from 73% to 11% (`scripts/context_replay.py`).
- Analytics is its own page (sidebar, Settings → Analytics, or `analytics.open`) with Overview, Runs, Context and Usage tabs, built only from local records: turn latency (median and p95 first token), outcomes, privacy-gate classes, where inference ran, model usage against the previous period, tools turns reached for, and a trace waterfall per run with nested sub-agent and tool spans. The mock "Ledger" cost view is removed. New read-only routes `GET /api/observability/runs/{response_id}/trace` and `GET /api/observability/context?thread_id=`; the summary gains `turns` and `context` (schema 2).
- Each chat shows how full its context window is in the chat toolbar (also `/context` in the composer): instructions, tools, memory, past chats, earlier summary, conversation, reply reserve and free space, with per-turn fill and compactions. Only token counts are stored, never content; events now also record millisecond timing for traces.
- Memory → Growth shows a day-by-day series rebuilt from when each memory was learned (with what you told Vellum, what it picked up and what was imported), what it knows by topic, the most recalled memories, and a ledger of memory changes. Deleted memories never reappear in the ledger.
- Connector sign-ins stay connected across restarts and days. Each connector's published MCP tool catalog is saved in `data/plugins/tool-catalogs/<plugin>.json` (public tool schemas plus a SHA-256 of the connection revision; credentials stay in the OS credential store) and restored at startup, so connectors no longer fail with "catalog changed, refresh the connection" after a restart. Saved authorizations no longer drop to "Verify" (or, for GitHub, "not connected") 24 hours after their last check; they show as reconnect-required only when a refresh is rejected or the provider revokes access.
- Never reload or relaunch the Vellum window on its own. New development UI builds are used on the next manual reload (Ctrl+R) or launch, and desktop host edits apply on the next start. Backend health supervision ignores sleep, screen lock and idle throttling (a 60-second grace after resume/unlock) and only restarts a backend that keeps failing for about 30 seconds while the computer is awake.
- Fade chat messages out before they scroll under the floating chat title, instead of drawing them over it.
- Workspace "+" (new tab) buttons act on the first press.
- The Scheduled sidebar follows the main sidebar's pin setting, so it hides on mouse-out in hover mode like the other sidebars.
- Archive has "Delete all", with a second confirming press, which permanently deletes every archived chat.
- External and plugin-provided skills can be switched on and off. Vellum records the switch in `.skills/external-disabled.json` without touching the skill's files; a switched-off skill is not loaded by the agent. Removing such skills is still unavailable.

- Store chat history per conversation. `data/ui/conversations.json` is now a small index (about 0.5 MB) and each chat's messages live in `data/ui/conversations/<id>.json`; saving a message rewrites only that chat (about 2 s → 0.16 s for a 56 MB history). The backend converts an existing single-file history at startup and keeps it as `conversations.v1-backup.json`.
- Restore the Books shelf and Knowledge Core API (`/api/knowledge/core/...`), which were unmounted together with the retired Knowledge Wiki.
- Development reloads and backend restarts wait until no reply is streaming and no agent turn is running, and backend-only edits no longer reload the window, so a chat is never cut off mid-answer. Sidebar "working" spinners for several chats now turn in sync.
- The backend logs startup phase timings and reuses the desktop host's build id instead of re-hashing the source tree.

- Open the desktop app instantly and keep its backend alive. The window and workspace render in under a second without waiting for the backend; chats, plugins, skills, models, automations, music, accounts and the App Action catalog show their last known copy at once and refresh when the backend answers. Requests made while the backend starts or restarts wait for it instead of failing. The separate "Opening Vellum" / "Building the development UI" windows are gone; development launches open on the last good UI build and rebuild in the background. The desktop host restarts a backend that crashes or stops answering, force-stops one that cannot finish shutting down, serializes every restart, and replaces a hung or outdated backend of the same workspace. A backend watchdog writes every thread's stack to `.api-runtime/backend-stall.log` if its event loop stalls.
- Fix the backend freezes behind "App actions are unreachable": the deep health check no longer imports the sentence-transformers/scikit-learn/scipy stack (whose DLL loading blocked new threads on Windows), and the backend starts its worker threads before serving.
- Make chats and music fast: opening a chat copies only that chat instead of the whole 56 MB history (0.5–0.8 s → ~20 ms), the chat list and search use read-only rows (2.3 s → 0.25 s), history is read in the background at startup, and opening a chat no longer reloads the library. Switching chats no longer flashes the new-chat landing page, and scheduled-task chats load their messages. Plugin manifests are cached by file identity (plugin checks 150–400 ms → ~20 ms), so local music player reads and controls drop from 200–300 ms to ~30 ms; play, pause, seek and volume apply to the audio immediately, and the library poll no longer re-renders unchanged songs.

- Retire the Obsidian vault as Vellum's knowledge base. Remove vault tools (`search_my_notes`, `create_note`/`append_to_note`, vault file writes), the vault watcher and indexer, Markdown conversation copies, attached vault/wiki chat context, the Knowledge Wiki (view, API, tool and App Actions), vault retention, `/project` commands, the Obsidian memory import and the vault-based X, YouTube and sports ingestion scripts. `OBSIDIAN_VAULT_PATH` is no longer required. Memory cards come from canonical saved memories, the nightly digest no longer writes notes, the agent's file tools only read saved browser pages, and the stored Vault retention job is removed at startup. Existing `Vault/` files are left untouched. Obsidian returns as an optional, off-by-default Plugins connector for a user's own vault through the Local REST API.

- Load the main agent's instructions from `docs/main.md` (runtime contract), `docs/SOUL.md` (new identity) and `docs/PERSONALITY.md` (communication style). The hard-coded prompt now carries only Vellum-specific routing, personal-evidence, privacy and tool rules. Edits to these files restart the development backend and change the desktop backend identity.

- Fix desktop development startup: copy static UI scripts and assets (including pets) into the actual build output, restore the missing sidebar visibility state that left the window blank, accept the saved number-shortcut preference, and drop retired saved settings so App Actions are no longer rejected.

- Add the supplied animated Vellum cloud face beside the landing wordmark and in navigation. Appearance settings preview any hex face color, offer Glow Orange and Reset to blue, and save through the existing device settings action. Desktop windows and packaging use the supplied rounded Glow Blue icon.

- Use live background refraction for desktop Droplets by enabling CanvasDrawElement only in trusted workspace windows. Remove the gray overlay fallback when native capture is unavailable.

- Add an independent Droplets appearance toggle over the selected live or static background, using the original Canvas UI renderer and supplied preset. Preserve the effect when switching backgrounds.

- Start refreshed windows without stale temporary workspace tabs while retaining split and sidebar preferences.

- Open Scheduled task action menus to the right of their three-dot trigger, keeping the existing viewport bounds.

- Send image bytes once through the canonical attachment data field, accept previously saved image-preview aliases without the short URL limit, and identify attachment validation failures in chat.

- Keep conversation preview markers clear of the chat header, bound and fade overflowing long-session rails, and increase the chat title size and contrast. Marker navigation scrolls only its rail.

- Replace the fork control under user requests with hover/focus Copy and Edit controls and the recorded local sent day/time. Save inline edits through the revisioned conversation writer without changing the original sent timestamp.

- Close the selected workspace tab immediately, capture Ctrl+W before terminal input, keep side-chat drafts editable during setup, and preserve the landing background in browser split view. Remove browser Resume, Expand, and download toolbar buttons.

- Keep the workspace add-tab control visible when tabs overflow and show local content previews on tab hover or keyboard focus.

- Show workspace panes while their existing owners finish setup, allow separate terminal views, label empty side chats, and shorten dock auto-hide without pinning mouse focus.

- Preserve the original brightness and colors of static and live backgrounds in Light and Dark. Remove the full-page visibility limiter, its slider, Galaxy inversion, and ambient tint layers; keep text and controls on their existing local surfaces.

- Add ten app-wide community themes with one theme chooser and Light/Dark variants. Show named themes on a plain surface; selecting a static or live background replaces the app theme. Keep background text readable, save appearance through the existing device settings action, and update open terminals when colors change.

- Add Profile to Settings with the supplied Flat/Skyline activity heat map, recorded response details, and a session photo shared with the sidebar. Group editable local Name, Username, and Email details on Account.

- Give Scheduled an independent sidebar with search, filters, resize, and drag-to-collapse. Open saved tasks in chat and use the task menu to review runs or delete a custom schedule.
- Show a single focus ring in Settings and plugin search. Keep task ideas on the Scheduled landing page, and remove the Accent palette picker from Appearance.

- Open a prefilled chat with the installed Plugin Creator skill from plugin discovery and Settings. Share the styled marketplace, archive upload, and custom MCP dialogs across both Add menus. Use the shared moving highlight on plugin sidebar rows.

- Let chat pick a playable local song, list saved Local Music playlists, and recognize their names in playback requests. Keep the Dynamic Island on the paused provider and ignore stale local track-end commands.

- Keep Local Music playback responsive during library and artwork reads, show imported playlist covers in the sidebar, and start the local player from chat commands. Ctrl+[ and Ctrl+] now share the title bar’s history and step through Music pages.

- Keep the sidebar shortcut from overriding text editing in the embedded browser and align CI fixtures with the shared command, file-preview, notification, and OAuth owners.

- Move conversation previews to the left by default and add position and visibility settings. Put the default search engine at the top of Browser settings, remove Plugins and MCPs from the new-tab page, and show the summary shortcut once.

- Keep the side chat composer at the bottom over the shared workspace background. Remove the conversation picker and extra controls, place the new-tab button beside the tabs, and discard temporary side chats when closed. Show pet actions only from a visible, loaded companion.

- Add task summaries, workspace file previews, and browser controls for find, zoom, print, and download progress.

- Download three local songs concurrently, show artwork and progress before playlist import, add linked-playlist refresh, and organize Local Music into a playlist library and dedicated song view. Closing the desktop workspace now quits the app and its owned download workers.
- Convert pasted music links and automatically add finished MP3s to the library. Read public YouTube Music playlists through ytmusicapi, reject shortened personalized-mix downloads, add public catalog adapters, and normalize additional local audio formats. YouTube account sign-in opens in the system browser and returns focus to Vellum.
- Fix YouTube downloads incorrectly failing after audio was saved, stack the MP3 link form within its card, remove the download checkbox, and add local playlist and song removal controls.
- Reload the desktop development app after source edits. Rebuild the workspace UI in the background and restart the desktop-owned API when backend code changes. Keep Music and its selected provider open after a page reload.
- Rename Local Music and add an in-app MP3 download queue for Spotify, Apple Music, and YouTube Music links. Show per-song progress, retain playlist names, and import completed audio on confirmation.

- Remove the Obsidian connector from the plugin and MCP catalogs. Use Vellum's configured Agent-Reach runtime for plugin availability and load the existing Hindsight settings from the selected workspace.
- Show reconnect controls for saved plugin accounts and launch desktop OAuth directly in the default browser. Plugin switches show pending changes immediately and release after the save receipt while the catalog refreshes in the background.
- Keep plugin references inline in the composer, prioritize explicitly selected tools over unrelated specialist routing, and reduce context pressure from tool schemas and completed reads. Switch chats from the local view while the backend records navigation.
- Add four OpenAI system skills adapted to Vellum (excluding openai-docs), on-demand skill discovery and tracked activation. Connect optional image generation/editing to the existing OpenAI key through an operation-bound review.

- Start with workspace panes hidden, restore split view from full view, and close only the selected workspace tab from browser controls or shortcuts. Open side-chat drafts through the existing conversation owner and reuse the main composer, connector, model and voice controls. Send launcher searches directly to the selected engine's results URL. Add user-directed local-drive folder browsing and bounded text/image previews through the trusted desktop bridge; keep chat attachments available separately.

- Keep the Dynamic Island dock within the chat pane while the browser is open. Remove its broad edge-hover strip in browser view, follow split resizing, and hide it when the browser takes the full workspace so tab controls remain reachable.

- Replace the workspace dropdown with a New tab content pane containing address/search and real Files/previews, Side chat, Terminal and Browser tools. Retain a shared content-tab strip in split view and include the current chat in full view. Keep chat options, the supplied summary glyph and New tab in the chat interface, remove the extra header band, animate panel entrances, and retain music controls while browsing. Extend the existing terminal owner with raw interactive input and native macOS/Linux PTYs and shell discovery; retain Windows PowerShell/CMD/available shells. Restore pointer interaction on overlay-header controls after removing the dropdown styling.

- Prevent repeated project creation while a submission is pending, including rapid Enter presses and repeated callbacks. Give sidebar chat/project hover cards one shared owner, stable pointer traversal, keyboard dismissal and drag cleanup; prevent overlapping cards even when a chat appears in multiple sections. Restyle project details with name/pin, chat count and Edit project controls. Make project-name clicks toggle their chat list, place Options before creation controls, hide header shortcuts until a conversation has started with the sidebar hidden, and select Home/Library hover navigation by destination.

- Reveal temporary conversation, Plugins and Music sidebars from their rail destinations instead of the left edge; keep pinned widths unchanged and render More above the workspace. Add independent section disclosure and organization menus, separate project controls, project hover details, and drag-and-drop chat assignment. Persist folders through the existing conversation writer and typed App Actions; preserve membership during message autosaves and keep chats when a confirmed folder removal completes. Project New chat uses the ordinary composer, with a folder icon and hover name in its header.
- Bundle SN Pro upright/italic variable fonts for the entire Vellum interface, including chat, composer, Settings, Music, Plugins, Library and desktop menus. Keep code monospace and reader-selected fonts separate; remove remote UI-font requests and preserve theme colors.

- Show bundled vendor logos for slash-menu plugin, app and MCP references and insert them into the input on Tab, Enter or selection instead of opening Plugins. Preserve package/component identity, return scoped pickers to their category list on Escape, and align connector text with the adjacent caret.

- Share one context-aware command registry between web, desktop menus and the native browser. Add command/chat/project search, an accurate shortcut reference, configurable tab/chat number keys, closed-tab recovery, browser Find and cache-bypassing reload while retaining existing aliases and editor keys. Route browser controls through the existing session action and number preferences through device settings; disclose unsupported features.
- Restore hidden-sidebar hover reveal on landing and chat, make Home return to the landing page, remove outer workspace and feature frames, use shared moving highlights in the rail More menu and Library dropdowns, and add morphing rail/shortcut tooltips. Label the Plugins destination correctly and use a nodes icon for Knowledge graph.

- Show Pin/Unpin and Archive quick actions on conversation-row hover or keyboard focus. Reuse canonical conversation actions, keep title geometry stable, and retain the Options menu.

- Coordinate the destination rail and contextual conversation, Library, Music and Customize sidebars. Use one sidebar command in the desktop title bar or web rail, retain a disabled Coding “Coming soon” mode, and add real chat status/hover details with shared icons and measured reduced-motion-aware title movement. Anchor notifications beside the bell, make menus opaque, and remove nested feature frames.
- Redesign Library with responsive grid/list browsing, search/source filters, project folders, selection and file previews. Project existing chat attachments without changing their owner; disclose the existing session limit for uploads, Favorites and reversible Trash organization.

- Move browser access from navigation to a context-aware workspace header with new tabs, retained Show/Hide tabs, and split/full presentation inside the app. Keep browser commands on the existing session owner, register independent responsive chat details with pinning, and guard delayed focus against route/tab/layout changes. Replace matching interface glyphs across chat, Settings, Music, Plugins, dropdowns and desktop navigation with locally bundled, MIT-licensed OpenAI public icons; retain provider artwork.



- Removed the legacy standalone Coding mode, its workspace pages, session API/runtime, provider adapters, session-bound PR actions and SDK dependencies. Existing user data and worktrees remain on disk; future coding harness integration is separate work.

### Added
- Pane-based browser workspace with a New tab tool chooser, shared split/full tabs,
  file previews, independent side conversations, summary controls and embedded
  native local terminals. Workspace references use typed layout actions; shell
  sessions retain the existing dedicated terminal transport.

### Fixed
- Restore pointer input on workspace header controls, retain music controls while
  browser panes are open, and animate pane transitions with reduced-motion support.


- Parse and serialize desktop build HTML when removing runtime compilers and extracting JSX, preventing malformed-tag bypasses and script recreation. Keep smoke-run profile paths and raw reports out of console output.

- Restore the shared icon renderer and licensed sprite required by the Electron browser and Plugins UI, including production asset copying. Align composer contract checks with the shared ProseMirror picker and update Electron to 44.10.1 for the compromised-certificate mitigation.

- Removed the legacy standalone Coding mode, including its workspace pages, session API/runtime, provider adapters, session-bound PR actions and SDK dependency. Vellum uses its main chat/workspace interface; existing user data and worktrees remain on disk. Future coding harness integration is separate work.

- Organize composer commands and context references into category sections with scoped browsing, connector/skill icons and coordinated menu corners. Project package/app/MCP/skill ownership and declared provenance from the existing plugin registry, preserve those links through archive import, and use the same classification in the existing Plugins settings tabs. Keep connection state separate from installation and enablement; omit a Sites category.

- Replace composer autocomplete with a ProseMirror caret-token controller and portal menus for commands and structured references. Match menu width to the input, retain keyboard selection across catalog refreshes, keep trackpad scrolling independent, and reuse the shared moving row background. Show borderless connector logos/colours and skill icons inline; remove the memory toggle from the input toolbar. Preserve attachment, dictation and disclosure paths.

- Add a draggable, saved 200–400px main sidebar that keeps its width when the browser opens. Measure the workspace region beside navigation to size the chat/browser split. Preserve the saved proportion while clamping usable widths, switch to a drawer when space is insufficient, coalesce divider input, and keep native browser content mounted while resizing with serialized bounds updates.

- Repair desktop workspace spacing, opaque Settings placement, sidebar/title overlap and Plugins width while preserving the web layout. Remove the extra desktop frame and title-bar separator, normalize native menu alignment/colors, pause covered backgrounds, and add session-only Back/Forward navigation between chats, Music and Settings.

- Prepare standalone Windows Electron startup with an explicitly selected existing workspace, bundled Python backend build, backend identity/lease checks, a separate packaged UI port, startup logs, and tray-backed background tasks. Installation and installed-app acceptance remain deferred; existing development services are never forcibly stopped.
- Compile desktop JSX and React locally, open its window while the backend initializes, gate workspace data on backend readiness, and move protected-audio setup off the window-opening path. Record startup phases for later cold/warm timing verification.



- Handle structured tool status metadata without crashing; preserve YouTube account-link filtering and restore bounded cloud-escalation instructions. Align component fixtures and contracts with provider-scoped catalogs, live progress and off-canvas navigation.

- Refine Vellum's response streaming and live tool/source trace; bound duplicate reads and SerpAPI search attempts, preserve useful provider failures, load conversation summaries on startup, and follow newly sent messages.
- Add source-scoped model selection and provider key management, real vendor marks, shared composer/dropdown motion, and selective themed tooltips. Move Archive and Analytics into Settings and Skills management into Plugins.
- Align inset off-canvas sidebars, Music navigation and shared interface styling; retain landing text animation and the curved glowing input, and dismiss hover-owned profile menus with the sidebar.

### Music workspace and dictation

- Load Spotify public metadata through the canonical portable-plugin runtime, parse Apple metadata with HTMLParser, and tokenize local commands without whitespace backtracking.
- Replace the Music workspace with the supplied layout, Vellum background contrast, provider dropdown, independent sidebar, live search suggestions and individual recent songs.
- Add a local audio library and persistent playback, embedded artwork, playlist metadata imports, and local transport in the Dynamic Island. Keep Apple Music streaming deferred.
- Preserve exact Spotify playlist references and source positions, with bounded public metadata/artwork fallback when the API denies playlist items.
- Reuse one plugin manifest snapshot per action catalog response to avoid repeated discovery while Music loads.
- Handle truncated WAV input as invalid audio, and decouple Whisper worker cleanup and optional CUDA lookup from the conversational voice installation.

### Fixed

- Include the typed notification change-event contract with its SSE endpoint so backend imports and test collection succeed. Pin the YouTube relay tooling's transitive Undici dependency to the patched 7.30.1 release without disabling dependency review.
- Keep explicit YouTube feed requests out of X's generic feed routing. Align retained-import regression fixtures with explicit snapshot requests and migration assertions with Knowledge Core's current schema while preserving their data-retention checks.

- Remove display-only Codex app references and unreviewed host-only plugin imports from Vellum's default catalog, retaining Matt Pocock and OpenAI instruction bundles. Add an explicit, recoverable legacy-skill cleanup command that protects every configured agent's skill dependencies.
- Add working Brave Search and Context7 key setup through the existing OS credential store, App Actions and deferred MCP runtime. Native search/documentation tools share the managed credential and respect disable/disconnect state.
- Fix Linear popup opening, continuation, exact-flow cancellation and return-to-app behavior; restore stored OAuth expiration, preserve rotated credentials during verification, and use bounded Windows credential records with a clear reconnect state.

- Add 15 original DVK Lab motion backgrounds to Appearance, with locally bundled shaders/assets, device-local selection, source-faithful procedural and ASCII rendering, and canvas/GPU lifecycle cleanup.

### Added

- Integrate the supplied plugin directory and plugin settings design inside Vellum, with real catalog/skill data, canonical CRM and functional categories, reviewed persistent plugin installation choices, and independent sidebar visibility. Plugin pages, dialogs, Settings, and Music follow the selected Vellum appearance.
- Connect the existing GitMCP entry to its public MCP catalog, real upstream identity and source, deferred repository-documentation tool, and installation/enablement controls. No OAuth or API key is required.
- Add local Swiggy Food and Instamart OAuth, separate service controls, real logos and deferred tools with reviewed order handling.

### Added
- Connect Supabase, Vercel, ClickUp and HubSpot to their official remote MCP servers, with user-owned OAuth, real logos, deferred tool discovery and readable operation reviews. Support confidential app credentials, provider-specific callback/resource requirements, ClickUp’s long-lived grants and truthful provisioning/deployment status.
- Connect Airtable, Notion, Firecrawl, Apify, SerpAPI, Exa and Tavily through their official hosted MCP servers, with real logos, user-owned connections, complete selected tool catalogs, deferred schemas and readable operation reviews. Share bounded credential storage and OAuth lifecycle without introducing another tool runtime.
- Add a styled web-search provider selector. Automatic prefers SerpAPI; an explicit choice is exclusive and persists as `WEB_SEARCH_BACKEND`. Existing search and extraction adapters reuse managed connections.

### Fixed
- Keep Swiggy, District and Zomato catalog status available when the OS credential store is locked. Restore Discord's backend-owned bot install and lazy workspace in the plugin design, expose included MCP server details, and align CI fixtures and Action Parity metadata with the served components and canonical categories.
- Request Tavily's exact `/mcp` OAuth resource so sign-in opens correctly; distinguish provider request rejection from declined consent. Keep keys out of Tavily MCP URLs, preserve failed replacement grants, and prevent disconnect from reviving older configured keys.

- Save Slack authorization across bounded OS credential entries to avoid Windows'
  per-entry size limit; preserve the previous record until the new one is stored,
  and distinguish credential persistence failures from MCP access failures.
- Add Slack's official MCP connection with a desktop PKCE app manifest, OS-owned
  authorization and refresh tokens, verified account/workspace identity, on-demand
  tool discovery, Slack logos and exact-input operation reviews. Reuse the isolated
  desktop authorization window and return focus to the original workspace.
- Keep GitHub OAuth completion values in escaped HTML data instead of executable
  script source, register its reviewed UI controls, and make clock regression
  fixtures deterministic across winter, summer and the daylight-saving transition.
- Keep the desktop composer and sidebar footer inside the window by sizing the
  workspace to its root's available height after the native title bar.
- Connect GitHub through Vellum OAuth with OS-owned authorization, CLI-first
  operations, the complete connected official MCP catalog discovered on demand,
  readable operation-bound reviews and disconnect controls. Close the OAuth window
  after verification and focus the original app; keep the full workspace out of
  authentication popups, including the isolated desktop sign-in window.
- Bind provider operation reviews to credentials with secret-salted PBKDF2,
  and restrict Google schema loading to explicit bundled service files.
- Redesign full-page Settings, Plugins and Skills management with consistent
  provider logos, source details, Add/marketplace/MCP flows and readable reviews.
- Connect Product Hunt through OS-stored credentials, Linear through its official
  OAuth MCP server, and Gmail/Drive/Calendar/Contacts through a shared Google grant.
- Discover service schemas on demand in the main agent and specialists; prefer
  GitHub CLI with a guarded MCP fallback. Paginate mail across the requested
  interval, stop repeated tool loops and verify Calendar booking claims/targets.

- Fix Book evidence selection with smaller whole-source chunks, semantic/BM25 rank fusion, named-book scoping, and separation of source questions from presentation instructions. Rebuild derived Book knowledge with compiler `vellum.3` while preserving exact source spans and validation. Keep historical conversation questions with chat recall, prevent accidental browser actions, and stop enabling local thinking solely because a model supports it; explicit reasoning modes retain thinking.

- Replace local BGE embeddings with pinned Google EmbeddingGemma 2 text embeddings through Ollama. Use separate query/document prefixes, identify index generations by model revision, and invalidate stale skill-vector caches. Add offline book/vault and atomic two-table Honcho migrations with retained backups; existing Honcho volumes switch models only after migration. See `docs/architecture/local-embeddings.md`.

- Add pinned multilingual Whisper Large v3 Turbo dictation with an isolated offline worker, GPU startup verification and CPU fallback. Keep Small as an explicit setup option for other installations. Route conversational music requests such as “Okay play a song from my liked song playlist” through MusicAgent; preserve full spoken preambles for typed interpretation.
- Remember trusted-workspace microphone approval in the local Electron profile, avoiding repeated prompts across dictations, new chat windows and app restarts. Keep camera and embedded-site permissions separate and retain the microphone choice through desktop profile migration.
- Integrate dictation into the existing composer toolbar with a full-width waveform and small icon controls, without a separate divider or recorder row. Keep the text field, placeholder, image attachments and paste/drop available during recording. The square Stop control shows a centered transcription state before adding recognized text to the draft.
- Keep every completed dictation and its original recording locally until deletion. Settings → Voice → Dictation provides date/time and language metadata, exact-text copy, download, confirmed deletion, dictionary phrases, saved language preference and configurable app-focused shortcuts. Dictation supports pause/resume, cancellation and a five-minute limit, and inserts editable text without sending it.

- Integrate Windows workspace menus into a themed, draggable title bar while preserving native caption buttons and existing menu actions. Show the active Vellum identity first in Accounts and the profile picker, with separate labels for inactive saved identities and guest access.
- Update Vite to the patched 7.3.7 release and retain explicit EPUB scan-consent validation when FastAPI interprets omitted boolean form fields as unchecked checkboxes.

- Enable local desktop startup to use a provisioned production-signed Castlabs runtime for Spotify audio, wait for Widevine installation, and keep SDK activation/state reads from blocking connection heartbeats. Detect unavailable DRM before claiming a player and retain verified browser-device recovery. Restrict protected-media permissions to the trusted workspace and Spotify frames. Show one official Spotify playlist view when the Web API denies its songs, without duplicate headers or an empty native table. Retain UI data during the profile cutover and require final Windows package VMP signing/verification. The signed local runtime passed live audio and transport checks; installed-path runtime verification and long-session playback remain release gates.

- Keep Electron smoke failure logs limited to process status; retain detailed results locally without printing environment-derived profile paths or arbitrary exception payloads.

- Make browser CI fixtures independent of installed Ollama models and exercise duplicate-tab startup on both Windows and POSIX. Update CodeQL's configured languages after removing the Tauri/Rust desktop runtime.

- Browser searches visibly type into page controls and use observed suggestions/results instead of guessed destination URLs. Recognize site-search commands without a browser keyword and retain interactive follow-ups in browser chats. Reuse an already-open address, avoid accidental duplicate tabs, and stop classifying ordinary Google search controls as uploads. Give native tabs an initial usable viewport and keep a decoded page still beneath split resizing. Reduce Galaxy's rendering cost and animate Appearance previews only on hover or focus.

- Replace the Tauri desktop host with Electron, preserving the shared workspace, detached conversations, guarded computer-use overlay, and independent Python backend. Embed Chromium pages directly through WebContentsView without desktop browser streaming, retaining canonical BrowserAgent control, isolated profiles, permissions, downloads, and visible cursors. Add guarded native bridges, Windows packaging, and desktop smoke tests; see `docs/desktop.md`.

- Add Google/GitHub sign-in, hosted email/password signup through Supabase Auth, and Continue as guest. Return completed browser sign-in to Vellum and replace the dummy profile with saved-account add/switch/remove controls and persistent Log out. Keep identity metadata in the OS credential store and workspace data local. Publisher OAuth/Supabase settings are required; public email signup still needs custom SMTP.

- Add `/compact` and focused manual compaction through chat and the composer slash menu. Assemble protected instructions, personal memory, a source-attributed task digest, retrieved originals and exact recent messages in a fixed order. Add optional bounded local summaries with extractive fallback and a read-only original-history tool; keep deleted/temporary history and generated memory exports from resurfacing as new evidence. MemoryAgent now reads its approved canonical memory packet without waiting for vault-card export.

- Add 32k main-agent and 16k specialist context budgets, output/tool-schema accounting, and local extractive conversation compaction persisted in the existing graph checkpoint. Preserve saved chat history and complete current tool exchanges, guard oversized requests, and report compaction through the existing frontend activity stream.
### Changed
- Validate personalization choices at request boundaries, and parse clock follow-ups and protected command values without repeated regex backtracking on long input.
- Natural-language settings understand common typos and background shorthand, retain current/previous scenes and chat action messages, and continue provider selection after confirmed secure key entry. Saved personalization and profile preferences drive prompts and tool policy; failed receipts cannot become success claims.
- Routine navigation and layout changes stay quiet, and Appearance focuses on theme, backgrounds, dock and accent. Location-aware clock answers use natural time-first wording; calendar shorthand such as "tom at 3" previews tomorrow at 3 PM with confirmation.

### Added
- Pattern Waves and Particles animated backgrounds, with picker previews, persistent selection, reduced-motion still frames, graphics fallbacks and GPU cleanup.


- Add Settings → Browser with named sign-in profiles, browsing activity, download management, link destinations, site permissions and operation-bound data clearing.
- Add cursor presets and local PNG cursor settings, a resizable chat/browser divider, fresh-homepage reopening and automatic control handoff for explicit browser tasks.
- Route natural website requests and same-chat retries to BrowserAgent; publish actual cursor movement, observe search input state, and recover safely from changing controls and page navigation.
- Read and change the selected search engine through chat. Recover silent preview streams, avoid repeated planning after viewport resizing, and distinguish chat connection, HTTP and display errors.
- Retry temporary Windows conversation-file replacement locks while preserving the previous file on persistent failure.

- Compact music controls live inside the navigation dock, with an inward-opening player panel, keyboard/outside-click dismissal and focus-aware auto-hide. Dock visibility and Music-page navigation retain the same Spotify playback controller.
- Browser stays hidden when Vellum opens or restarts, including older saved layouts. Sidebar clicks and fresh chat browser requests explicitly open it. New tabs focus the address field without showing suggestions until typing; engine selection focuses the homepage search field and preserves the draft.
- Chat and browser panes share a single divider with aligned chat insets when the sidebar opens or closes. The address bar completes local URLs and offers tabs, history, known websites and selected-engine search completions, with an external-suggestions switch. Browser opens straight to the themed homepage; new tabs display it and focus the address field immediately. Manual navigation and title reads no longer block tab status. The panel × and closing the last tab dismiss the panel and close its owned Brave session through canonical actions; local dismissal also works with an offline API.
- Notifications stay out of the browser's way: the floating bell and upload toasts hide while browsing, with sidebar access to the inbox. Recent shows unread updates from the last 24 hours; dated, searchable History retains older/read items with pagination. Mark recent read preserves older read state, and quiet transitions honor reduced motion. Saved creator upload evidence remains separate from the bounded notification list.

- YouTube creator monitoring can require verified uploads longer than three minutes. Duration metadata is batched, cached and budgeted; unknown durations remain quiet. Related channels are selected from recent topic trends and prior viewing, with weak search hints and optional direct conversational preferences. Saved creator/day upload questions use the local outbox instead of public search, including clearly named raw/live variants when the exact channel has no records. Rejected Google grants show a reconnect action and preserve saved history and creator choices.

- Creator uploads default to persistent in-app notification pings with unread state and video links, without creating chats. Scheduled task details expose Run now directly; History shows each retained run's local date, start and finish times, duration, output, and errors.

- Playlist edit commands use a token scan to avoid slow regex backtracking on malformed requests while preserving names, emoji and descriptions. ChromaDB dependency audit exceptions were rechecked against upstream advisories and embedded-only usage, with the next review due October 25, 2026.
- Music collections and song lists have display sorting that preserves playback positions. Owned playlists expose name, description and song editing; followed playlists can be removed from the library. UI and typed playlist changes use one confirmed App Action, bind the account and playlist revision, verify Spotify results, and refresh the collection after saving.

- Spotify playback preserves healthy audio through transient heartbeat failures, releases transport controls before queue refreshes, and keeps pending controls visually stable. Playlist permission failures expose an exact-context Play fallback; explicit linked playlists join the same paginated collection used by the Music page and MusicAgent.

- Music collections open into paginated song lists with a collection Play button and exact-position song selection. Liked Songs remains a playlist-style collection item without a separate tab. Collection grid/list views use smaller complete square covers, and the vinyl player is circular and more compact.

- Add the dedicated Music page with live Spotify search, paginated saved playlists/albums and Liked Songs, exact collection selection and an expandable selectable upcoming queue. The page retains the existing playback controller across chat navigation, displays measured controls and current artwork, and freezes/resumes a pixelated vinyl label with playback. Chat quick access is smaller, translucent and hidden during browser work; other music services show their actual unconnected state.

- YouTube creator tracking chooses channels from repeated recent saved activity and explicit long-term, seasonal, current, former, and excluded relationships. Public Atom polling has response and request limits, backoff, quiet first-run baselines, persistent video deduplication, and retryable delivery through the existing Automation and Conversation owners. Creator assessments are local and account scoped; searches and recommendations do not endorse creators.

- Music-request parsing consumes repeated whitespace and polite prefixes without regex backtracking, preserving provider selection, quoted titles, history artist filters and playlist/album commands. CodeQL's reported slow-regex paths now use single-pass delimiters or non-overlapping normalized matches.

- Browser new tabs now show the five approved local wallpaper homepages, with Google, Brave, DuckDuckGo, Startpage and SearXNG selection beside the title. Search preferences, SearXNG instance and custom shortcuts persist through the existing browser App Action. Native homepage input avoids streamed-frame latency; new tabs do not wait for a remote homepage. Compact controls and workspace expansion leave more room for the page and restore the previous split without losing tabs.

- Browser engine menus fit within the homepage even during instance setup, with scrolling when space is limited. SearXNG stays centered when selected and opens configuration on request instead of moving the homepage upward.

- MusicAgent understands random saved-playlist requests, short collection follow-ups, small control typos and casual/formal music wording. Skip receipts retain scoped navigation so `go back` requests the previous track. Artist-only song requests verify Spotify credits; `69` means 6ix9ine while explicit numeric playlists retain their names. YT Music aliases preserve the selected provider. Automatic Vellum playback activation covers polite and casual requests; absolute volume percentages remain absolute when followed by `please`.

- Album shorthand such as `latest album from J Cole` delegates directly to MusicAgent. Typed `can u play` requests activate Vellum audio before sending chat, including albums. Artist punctuation matching preserves non-Latin names and ambiguous identities; playlist-count wording with `is have` reads the saved library instead of reaching a model-generated count.

- MusicAgent reads playlist counts/retrieval directly for saved-playlist wording and selects random playback only from the saved collection, including common playlist typos. Song/album artist corrections survive trailing player controls and attached chat context; expired targets clarify without model timeouts. Credited `(with Artist)` suffixes no longer hide the original song. Title-before-`album` requests retain album identity, offer catalog artist choices and acknowledge actual credits instead of playing a track. Recent legacy album targets recover without a data migration; incorrect collaborator searches get one title-only retry before offering verified album credits.

- Song requests without an artist prefer an earlier studio recording over labelled covers/remixes and later recordings. Explicit artists and version titles remain authoritative; tied or incomplete catalog evidence asks for clarification. MusicAgent retains preflighted unfinished compound actions in its existing thread context, so an artist reply finishes the volume/shuffle steps without repeating completed actions. Cancellation, replacement, expiry, errors and pending approvals preserve their boundaries; normal and streaming chat route active clarifications despite attached old chat context.

- MusicAgent executes up to eight combined typed music actions in order, returning a receipt for each. Current-song edits bind to measured playback before an `and` request changes songs; `then` resolves the new song only after playback read-back. Displayed charts survive intervening library/player controls, including named-country follow-ups and the `sogns` typo. Invalid arguments are checked before writes; failures or confirmation previews stop remaining actions without replaying uncertain writes, and new explicit compound library edits clear older pending targets.

- MusicAgent understands possessive country names and global/regional chart playback wording. Chart and album discovery stay in its existing conversation context for “play it” and album-name follow-ups, even when another specialist is selected. Live artist/album questions use measured playback metadata; duplicate Spotify artist names are corroborated with Kworb identity. Chart playback requires read-back before acknowledging success, retains its exact track list for an explicit retry and never retries uncertain writes automatically.

- MusicAgent reads Kworb directly for monthly listeners, artist rankings, song streams and daily/weekly country charts, retaining source links and snapshot dates. Reads use a bounded six-hour public-page cache without a search-provider request. Album discovery verifies Spotify release dates; explicit chart playback uses the listed track IDs through the existing Spotify integration. Unavailable monthly-listener evidence retains the main agent's public-web fallback.

- Windows browser sessions use Brave's normal renderer behind the in-app preview, restoring YouTube captions and playback beyond the reproduced 42-second cutoff. Only the owned browser's windows are hidden; exact child-announced CDP endpoints, retained last tabs and bounded cleanup preserve session ownership and reopening.

- MusicAgent directly handles mute/unmute, restarting the current song and current-artist questions. Unmute restores the measured pre-mute volume on the same device; repeat undo restores the verified preceding mode in the same chat. Unverified or unavailable controls do not claim success. Artist monthly-listener questions use the main agent's canonical public-web search and official-profile reader, preserving source links and lookup dates.

- Shuffle on/off commands and maximum-volume requests now use direct MusicAgent controls, including a contextual `max*` correction after a truncated volume request. Fresh local SDK volume remains available when paused playback has no track snapshot; expired readings and other devices retain their boundaries.

- MusicAgent directly handles absolute and relative volume wording, saved-playlist count/list questions and common playlist typos. It preserves the last successful seek distance for “go back the same amount,” and exact emoji playlist choices select the saved identity without public search.

- Accepted music suggestions retain a distinct continuation queue, and playlist suggestions reuse the last selected playlist or a verified saved Daily Mix. Personal playlist lookup asks about emoji-only choices, recognizes Telugu spelling variants, and never substitutes public playlists. Vellum's leased SDK reports fresh song and volume state; local volume changes require measured acknowledgement and the player preserves fresh SDK state against delayed HTTP responses.
- Continuous YouTube history refresh uses quiet temporary tabs and the existing opt-in automation. Knowledge Core retains deduplicated video/day evidence across refreshes, isolates browser accounts, and preserves saved history on failures. Fresh page counts stay separate from accumulated coverage; exact watch times and repeat plays remain unavailable.
- Refresh the frontend lockfile to patched Vitest and source-map-js versions after CI dependency-audit findings.

- Every built-in specialist has a complete hybrid profile: task-local instructions, pinned model/reasoning, own Hermes skills, scoped memory and an allowlisted reasoning/tool loop. Exact action handlers preserve confirmation and verified receipts.
- Specialists can request bounded, attributed memory packets through the existing memory owner. Both profiles' sharing permissions, approved scopes, current thread/user, relevance, expiry and local processing are checked; packets cannot authorize actions or mutate shared memory.
- MusicAgent recalls available dated Spotify history using local-day boundaries and verified artist credits instead of model guesses. User-stated music preferences persist in its existing private memory scope; bounded conversation-based suggestions preview a real song and require one-time acceptance before playback. Spotify results are excluded from background AI memory learning.
- Add local YouTube History reads through the existing browser, with day-level evidence, account binding, explicit freshness/failure status, and opt-in scheduled refresh.


- Clear MusicAgent song additions and removals execute without a second confirmation, with captured targets, single writes and membership read-back. Liked playlist aliases, misspelled saved-song titles, version selections and destination-preserving corrections stay in the music workflow.
- Mixed confirmations such as “NBA news and yes” separate the exact pending action from the independent specialist question and stream each result on completion. A single yes cannot authorize queued changes.
- Album requests use typed MusicAgent plans; the latest album comes from the artist’s paginated Spotify catalog and release dates, with context playback verification instead of a song search.
- Skill curator backups reserve unique, ordered folders when Windows clock timestamps tie, preserving backup retention and rollback checks.
- Knowledge Core ingestion jobs retain newest-first order when creation timestamps tie, so a later failure remains visible in connector health.

- Music requests activate Vellum's existing Spotify player before playback; an explicit stop releases it after Spotify confirms it is paused. Pause leaves the player ready to resume, and connection or audio-policy failures remain visible.
- Relative seeking, volume changes, repeat and shuffle use direct typed MusicAgent plans with bounded Spotify calls and state read-back before reporting success. Current or named songs can be checked, added or removed from Liked Songs and playlists with exact targets.
- Curated playlist creation handles Spotify's public-playlist contents restriction by previewing real catalog songs with an explicit source/ranking limitation; requested names and song counts are preserved.
- Agent Reach publication has a shared write/read-back deadline including command-lock waits. Uncertain writes are never repeated automatically; explicit X targets and confirmed-action follow-ups stay with XAgent.
- Credential registration order remains stable when creation timestamps tie, avoiding random key selection in provider pools on Windows.

- Independent specialist tasks run concurrently through the shared delegation runtime and appear in chat as each finishes. Dependent tasks stay ordered; partial failures and operation-bound confirmations retain their own results and targets.
- Personal YouTube summaries use bounded local synthesis with readable evidence-based fallback. Creator watch queries filter the full imported history, preserve channel renames, and support follow-ups without substituting public search results.
- X posting intent recognizes omitted pronouns, shorthand, and corrections; self-introduction drafts identify Vellum and stay short. Music deduplicates song suggestions, accepts a clear single-choice yes, seeks within current audio, reads live podcast/song state, and verifies playlist names and songs before reporting success.

### Fixed
- YouTube Agent reads recent watch history from the account signed into Vellum’s Browser, with a Refresh history button in overview and chat. Reads run in a temporary background tab without opening the panel or changing the visible page. Account-scoped local snapshots preserve visible day labels and video links; failed or changed-account reads never substitute older imports or public searches.
- Sources and Activity explicitly select their own right-panel view instead of reopening the last-used Browser view. The dedicated browser session stays open in the background.
- Browser Escape exits a remote video's fullscreen without hiding the panel. New tabs focus the address bar immediately and load independently; background tabs and child-frame navigation no longer restart the visible page feed. First clicks combine takeover and input in one checked action. Alt+L/T/W and Alt+1–9 provide panel shortcuts while the host browser retains its reserved Ctrl shortcuts.
- Windows closes Vellum's dedicated Brave process when the backend abruptly exits, preventing an orphaned browser from locking its profile and breaking launches from both the sidebar and chat.
- Blank browser sessions and user-created tabs open Google's homepage. Recognized website names open directly instead of taking an unnecessary Google Search detour that can encounter a CAPTCHA before reaching the destination.
- Personal YouTube reads honor the requested entity, quantity, creator filter, and format through validated local-model plans. Follow-up links use the actual displayed list; missing context and read failures explain the limitation instead of returning unrelated public results.
- YouTube liked-video replies display every fetched video in a numbered list with clickable titles. Subscription-count questions return the full connected-account channel count, including common wording and typos; imported counts remain labeled as snapshots.
- The Brave panel follows its available page size without gray letterbox bands. Live frames replace one-second screenshot polling, page clicks take control automatically, and rapid typing and scrolling use ordered batches without a status refresh for every input.
- Personal liked-video requests, including “liked vidoes” and “what videos have I liked?”, read the connected YouTube account instead of searching public tutorials.
- The browser address field searches ordinary words and accepts website addresses and local development URLs without turning search text into an invalid hostname.
- Opening the UI server's base address now redirects to Vellum instead of returning 404; entry redirects retain view and conversation query parameters.
- Interrupted or overlapping browser cleanup finishes closing the owned Brave process before reopening, preventing a stranded process from locking Vellum's browser profile.
- The Browser sidebar entry reads current readiness before opening, so a first click during startup launches the dedicated session instead of leaving it closed. Launch failures use the existing toast helper to show the error without crashing the handler.
- Browser worker shutdown clears dedicated transport ownership before restart; closing the in-app session keeps its ownership until shutdown. Browser delegation prompt contracts retain the compact prompt budget and specialist-only browser capabilities.
- Automation approvals compare the reviewed record's content, so changes made within the same timestamp cannot reuse an old confirmation.
- Music follow-ups retain the requested song across current-track questions, distinguish original-version selection from a new title, and prioritize fresh Liked Songs requests over failed searches. Spotify title matching accepts featured-artist credits while preserving version qualifiers.
- Personal YouTube data questions use local Takeout evidence instead of public how-to search results; broad questions no longer accidentally filter out the imported history.
- X publication requires a valid receipt and Agent Reach read-back before reporting success. Unconfirmed writes retain a check-before-retry warning and are never automatically reposted.
- Local book and music synthesis request JSON output with bounded model-call deadlines. Book synthesis uses exact short source labels mapped back to canonical evidence, with strict claim validation and refreshed Book/YouTube cache versions.
- Backend CI contracts cover empty or populated Ollama discovery, specialist answer passthrough and stream alignment, the podcast tool catalog and Markdown renderer; book UI paths and mocked Windows scan timeouts run independently of runner platform.
- Editable backend installs include the pinned Agent Reach and X CLI dependencies, matching the launcher requirements and allowing clean CI runners to import the X provider.
- Reconciled settings, Adaptive UI and action-parity changes with local model discovery, Calendar and Spotify workflows; connection upgrades retain saved public client IDs and plugin contributions expose both connection and playback actions.
- Chat recall and playback-control matching avoid regex backtracking on long punctuation or whitespace inputs; clock follow-ups retain normalized whitespace handling. Calendar OAuth forwarding tests check the exact authorization URL.
- Broad Discover requests read imported YouTube interests. Operational X commands are excluded from durable profile facts; Honcho portraits use extant canonical chats and exclude explicit temporary demonstrations.
- X confirmations execute the original pending payload rather than republishing its preview. Read requests retain their read intent. Natural follow-ups retain real targets; newest posts are ordered by identity and private failures require Agent Reach reconnection.
- Book queries follow EPUB chapter boundaries across separate title/body files. UI annotations no longer trigger unrelated memory/inventory requests; invalid optional personal observations do not discard a validated answer.
- Spotify chat retains playback-control commands and acknowledgements in both main and specialist views. Liked playlist aliases and numbered songs use saved tracks; emoji names retain identity; saved playlist lookup paginates fully and accepts Spotify links. Missing personalized mixes request a link, public matches require selection, and podcast requests resolve shows/episodes without falling back to songs. Player callbacks handle episode artwork/show metadata safely.
- Music playback now recognizes next/skip phrases before song search, resolves named playlists such as Kannada bangers, plays Liked Songs from saved tracks, and asks for an artist when song titles are ambiguous. Artist corrections use bounded context in the existing conversation state. Playback-only chat turns retain their acknowledgements; the player refreshes upcoming tracks and removes repeated queue rows.

- Calendar reads include synced calendars such as F1; contextual deletion keeps real event/calendar IDs and accepts one confirmation or an explicit retry of the same failed action.

### Added
- BrowserAgent delegation to a separate local Brave session, with an in-app live view, tabs, navigation, downloads, pause/resume and manual takeover. Browser interactions use existing confirmation and App Action owners; the sidebar keeps secondary destinations under More.
- Local Takeout libraries for YouTube Music songs, subscriptions, Watch Later, playlists and channel metadata through the existing Knowledge Core, with idempotent replay and explicit snapshot freshness.
- Local Windows EPUB OCR with image provenance and uncertainty labels, versioned parser upgrades and compatible citation maps; canonical Book-to-Skill retains local embeddings and grounded Gemma synthesis.
- Agent Reach reply reads and bounded X follow-up context, with operation-bound confirmation and no automatic retry of uncertain writes.

- Spotify playback inside Vellum through the Web Playback SDK, with device ownership, expiring-token refresh, reconnection, and an explicit audio activation control. Native webview audio support still requires live validation.
- Typed Spotify play/pause/skip actions shared by chat and player buttons, overlapping-click protection, song-title resolution, and bounded playback health diagnostics. Continuous audio remains a live browser validation gate.
- MusicAgent in the existing specialist catalog, with an exclusive Spotify skill/tool boundary, provider-neutral music plans and adapters, local intent parsing, song-title playback, and named playlist shuffle. Actual playback results pass through to chat without a second model rewrite or cached side effects.
- MusicAgent previews new playlists with resolved song names and artists, then creates private playlists only through the shared pending-action confirmation path. Spotify creation uses the current-user playlist endpoint; uncertain writes are never automatically replayed.

- Google Calendar plugin connection status, disable controls, event search, and collision-aware scheduling with confirmed alternative times.

- Windows AMSI Book scanning with the installed antivirus provider and explicit OCR-required import status.
- Native Ollama streaming with a configurable 16K context window and local attachment conversion.
- Configurable local inference batch size, matching the local Honcho transport to avoid repeated model reloads.
- Local synthesis of fetched Discord messages for summary requests, retaining message provenance.
- Typed, privacy-aware specialist delegation from natural-language intent, with compact profile discovery and profile-scoped skills.
- Ollama capability and context discovery so local models expose their native tool-call support accurately.
- Local Ollama inference through the existing routed chat runtime, with Qwen 3.5 9B as the default primary model.
- Live Ollama model discovery for the model picker, including automatic replacement when the selected local model is removed.
- Action Parity inventory and served-JSX contract gate for visual controls, with explicit non-state exemptions, deferrals, and disposable browser validation.
- Adaptive UI rules for reversible presentation preferences, with three-signal learning, context scoping, explanations, Undo suppression, and local rule controls.
- Capability-discovery contract for the frontend/backend boundary through `/api/capabilities`.
- Stable API adapter pattern for the Vellum web UI.
- Memory Orchestrator surfaces for summaries, saved memories, archived memories, settings, dreaming runs, and conversation imports.
- Maintained Obsidian Knowledge Wiki under `Vault/Knowledge` with explicit trust, provenance, history, linting, and source-aware ingestion.
- Idempotent Obsidian conversation export and retention workflows.
- Profile-based specialist delegation runtime with isolated task packets.
- Profile-scoped specialist response cache with freshness classes and stale fallback behavior.
- Profile-only LLM specialist support with declarative YAML profiles.
- Delegation audit records without raw prompts or private context.
- OpenRouter routing resilience with credential pools, provider policy, fallback chains, health state, cooldowns, and settings UI support.
- Direct provider handling for configured OpenAI routes.
- Hermes-compatible `SKILL.md` package system for procedural memory.
- Approval-gated skill mutation coordinator with package validation, locking, snapshots, catalog updates, and audit records.
- Privacy-safe `/learn` and `skill_learn` workflows.
- Background skill signal detection and proposal flow.
- Canonical skill catalog with duplicate detection and usage intelligence.
- Recoverable skill curator maintenance.
- Secure multi-source Skills Hub and marketplace adapters, including bundle quarantine and security scans.
- Skills Hub UI surface and tests.
- Spotify plugin status, OAuth, playback, player action, and recovery support.
- Agent/tool capability services for memory, MCP, X, YouTube, and shared tool registry surfaces.
- Live X topic synthesis over Agent-Reach results using the active Vellum model, plus direct account-post retrieval through `x.user_posts`.
- Voice STT/TTS modules and API coverage.
- Computer-use routing, guarded sessions, native Windows driver components, and overlay/runtime tests.
- Coding session service and Codex/Claude adapter coverage.
- Telemetry and usage ledger support for provider/tool usage.

### Changed

- Keep specialist model selection request scoped and persist specialist exchanges in the existing chat checkpoint for follow-up questions.
- Coalesce background user-model refreshes after an idle interval and bound local Honcho inference budgets; keep terse clarifications tied to the current substantive request.
- Batch local Honcho derivation before inference so short conversations do not trigger a GPU job after every exchange.
- Preserve active chat navigation during delayed New Chat receipts and startup hydration.
- Render answer Markdown safely, bound skill summaries, use authenticated X authorship for own-post requests, and show the next sports event with IST first when its source date and timezone are available.
- Expanded the provider-neutral runtime instructions with evidence-based personal intelligence, user-correction precedence, task-dependent context balance, and bounded self-improvement through existing memory, skill, and profile policies.
- Migrated remaining settings, memory, Spotify connection, and LLM-routing mutations to typed App Actions with catalog-aware UI dispatch and compatibility adapters.
- Unified explicit memory creation with the canonical FTS-backed memory writer and made credential-pool reset receipts report actual state changes.
- Consolidated chat history ownership around `data/ui/conversations.json` and `/api/conversations`, with Obsidian conversation notes as projections.
- Clarified that Knowledge Wiki pages are maintained synthesis and raw Library material requires explicit approved ingestion.
- Shifted procedural memory from legacy JSON skill records toward Hermes-compatible `SKILL.md` packages.
- Moved frontend integration toward capability-driven feature discovery instead of hardcoded endpoint assumptions.
- Updated memory/retrieval flows to keep current conversation context above older memory when conflicts exist.
- Updated Docker services so Honcho and PostgreSQL are the local service dependencies while vector storage is configured through embedded ChromaDB.
- Refined routing behavior so visible streamed output is not replayed through an automatic model switch.

### Fixed

- Keep the API responsive during slow Spotify playback/device actions, refresh expiring credentials before requests, coalesce concurrent expired-token recovery, and distinguish empty command acknowledgements from inactive playback.
- Isolate invalid plugin connectors during valid tool lookup while preserving plugin path validation.
- Preserve official Formula 1 calendar excerpts and attribute unverified X news claims to their authors.
- Natural follow-up recall now answers exact current-chat and previous-chat questions from canonical conversation history.
- Relative time follow-ups now scan prior event answers and convert US game times to the configured user timezone (Asia/Kolkata by default).
- In-progress turns survive conversation refreshes and persist the submitted user message before streaming starts.
- Visible answers now omit raw Markdown heading markers and inline reference dumps while retaining structured source chips.
- Natural X requests now distinguish publishing, bookmark ordinals and summaries, latest liked posts, latest account posts, and broad topic summaries; singular requests return one result and links remain in structured Sources.
- X retrieval no longer falls back to generic web search; Agent-Reach remains primary and the separately configured xAI/SuperGrok path remains optional.
- Agent-Reach commands no longer depend on a network status preflight that could time out even when authenticated X reads were working.
- Creative posting requests such as “tweet something funny” now draft the post with the active Vellum model and present it for confirmation; “tweet this” can reuse the preceding assistant message.
- Terse retry and explanation follow-ups such as `??` and “why?” now stay attached to the failed X request instead of recalling an unrelated previous chat.
- Completed X specialist results take precedence over stale main-model text from an earlier topic in the same chat.
- Agent-Reach accepts the published `twitter-cli` 0.8.5 release instead of requiring a nonexistent 0.8.6 package.
- Completed specialist results survive local-model greetings, deferred answers, duplicate delegation loops, and graph recursion limits.
- Restored the served Vellum interface by importing React's `useMemo` hook used during startup.
- Knowledge health checks now use the App Actions boundary, source imports require maintained synthesis, and local YouTube intelligence rebuilds remain available without OAuth.
- Spotify playback recovery on inactive devices.
- Provider routing and 404 handling.
- Routing settings control polish.
- Frontend/backend contract regressions covered by tests.
- Knowledge Wiki and conversation projection edge cases covered by regression tests.

### Security

- Added confirmation-bound, redacted credential and destructive-setting changes with rollback-safe provider-key persistence.
- Enforced zero-data-retention OpenRouter routing controls.
- Added privacy scrubbing for skill authoring and learning flows.
- Added security checks for remote skill packages and marketplace sources.
- Kept skill deletion recoverable and approval-gated.

## Release History

No version has been tagged yet. The first release should move the verified entries above into a dated version section and create a fresh `[Unreleased]` section.

## Books library, YouTube delivery and notification updates

- Replace the Books prototype with the supplied shelf and upload components, Vellum theme integration, real covers and a full-book reader.
- Accept standard EPUB metadata/XML, resolve source anchors, keep the import responsive while compilation continues, and detect books already on the shelf. Desktop imports skip the malware scanner and repeated consent prompts, recording the skipped policy truthfully.
- Add reader progress and confirmed shelf removal with Keep/Esc/inactivity cancellation; rebuild the shelf without freezing its canvas. Remove obsolete Books details/settings controls.
- Add optional YouTube push/hosted-relay delivery, account authorization recovery and grant deadlines, creator rotation/preferences, saved-upload queries and date-aware browser-history follow-ups.
- Keep notification previews in the navigation bell, retain searchable history and deliver change events without replaying retained notifications on startup.
