<div align="center">

# Vellum

**Your AI. Your tools. Your agents. Your workspace.**

[![CI](https://github.com/prathyaksh24-wq/Vellum/actions/workflows/ci.yml/badge.svg)](https://github.com/prathyaksh24-wq/Vellum/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/platform-Windows%2011-0078D4)
![Status](https://img.shields.io/badge/status-alpha-orange)
![License](https://img.shields.io/badge/license-proprietary-blue)

<img src="docs/images/readme/home.png" alt="Vellum home screen" width="900">

</div>

Vellum is a local-first AI agent desktop app built with Electron and its own agent harness. It brings AI models, autonomous agents, subagents, coding, tools, memory and external integrations together in one workspace.

Inspired by the agent experiences of Codex, Claude, DeepSeek and Grok, Vellum goes beyond conversational AI. Its main agent reasons through tasks, uses tools, delegates work to specialist agents, works with your desktop, writes code, remembers your preferences and adapts to the way you work.

Run local models, connect cloud providers with your own API keys, and build an AI workspace that grows with you.

> [!WARNING]
> **Vellum is in alpha.** Some capabilities are experimental, need a cloud model or an account sign-in, or are still being built. See [Feature status](#feature-status) and [Known issues](#known-issues).

---

## Table of contents

- [What Vellum can do](#what-vellum-can-do)
- [Built-in specialist agents](#built-in-specialist-agents)
- [Models and providers](#models-and-providers)
- [Skills, MCP and plugins](#skills-mcp-and-plugins)
- [Feature status](#feature-status)
- [What's new](#whats-new)
- [Removed and retired](#removed-and-retired)
- [Known issues](#known-issues)
- [What's in development](#whats-in-development)
- [The long-term vision](#the-long-term-vision)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Architecture](#architecture)
- [Privacy and data](#privacy-and-data)
- [Development](#development)
- [Platform support](#platform-support)
- [Acknowledgements](#acknowledgements)
- [License](#license)

---

## What Vellum can do

### 🤖 Agent orchestration

One main agent is the centre of everything you do in Vellum.

- Understands natural-language instructions and carries out multi-step tasks.
- Delegates work to specialist agents when they're needed. The model decides; there are no keyword routers in front of it.
- Coordinates tools, connected apps and agents, and uses their results to keep working.
- Lets you steer a running task by sending a follow-up mid-turn.
- Shows one live status line while it works (Loading model, Gathering context, Thinking, Asking an agent, Writing answer), with the steps and the model's thinking folded into a single dropdown.
- When something fails, says what failed and why. If the same tool fails three times, it stops and explains instead of looping.
- Keeps long chats on track with automatic compaction, a running record of goals and decisions, and tool results that can be read back later.

### 🧩 Bots mode

<img src="docs/images/readme/bots.png" alt="Bots mode with departments, bots and a bot chat" width="900">

Bots mode gives Vellum's agents their own space, inspired by Grok's bots, with a layout that follows [OpenMausBot](https://github.com/milind-soni/OpenMausBot). Instead of being invisible background processes, your agents become a team you can see, talk to and organise.

- Create your own bots or start from ready-made roles. Your first bot becomes **Chief of Staff**.
- A new bot greets you and suggests starting points chosen for you.
- Organise bots into departments and group chats, and drag them to reorder.
- **Inbox** for approvals and automation results.
- Run a bot on Vellum's own agent, or on **Claude Code** or **Codex** if they're installed.
- **Bot computers:** each bot can get its own private Linux desktop with a browser, running in Vellum's own WSL2 system with Podman (no Docker Desktop). It can't see your files and stops when idle.
- Simple and Advanced modes, plus Bots Settings for AI providers and keys.

**Status:** bots, chats, Inbox, Settings and engines work. Bot computers work locally in beta. The Automations page, routines, Team map and Published apps are built as designs and still need their backend. Cloud-hosted, always-on bots are in development.

### 💻 Coding and development

- Work on code through natural-language instructions in a normal chat.
- Built-in terminal: Vellum proposes a command, you see exactly what will run and where, and choose **Ask for approval**, **Approve for me** (safe read-only commands run straight away) or **Full access**.
- GitHub through your own `gh` login first, then Vellum's connected account, then the GitHub MCP server. Search pull requests, issues and users, and review writes before they happen.
- Delegate development tasks to bots running on Claude Code or Codex.
- Use external coding skills and MCP servers.

### 🖥️ Computer use and browser

Vellum works with your desktop through Vercel's [agent-desktop](https://github.com/vercel-labs/agent-desktop), bundled with the app.

- Reads apps through the Windows accessibility tree instead of screenshots.
- Clicks, types, navigates and runs multi-step workflows without taking over your mouse unless it has to.
- Opens apps by their Start-menu name.
- Built-in Chromium browser with tabs, split view, find, zoom and downloads.
- Settings → Computer use: **Enable**, **Stand down** (stops until your next message) and a **Full access** switch. Without full access, the first action in a chat asks once, and risky actions (closing apps, clipboard writes) ask every time.

Computer use needs a capable model. When a chat uses a local model, Vellum hands computer use to a free cloud model for that turn.

### 🛠️ Creator mode

Vellum can change its own harness from plain instructions. Inspired by DeepSeek Harness, you describe what you want instead of hunting through settings:

- "Change the background to something darker."
- "Remove Petdex from Vellum."
- "Move Analytics into the sidebar."

Everything in the harness is a plugin entry that Vellum can install, switch on or off, and remove. Creator mode runs in the background instead of a separate screen; Settings → Self-changes has a full-access switch so it doesn't ask every time.

Vellum also knows its own interface and every change made to it, including the full development history shipped with the app, so you can ask "what changed last month?" or "where did Books go?".

**Note:** Creator mode works most reliably with capable cloud models.

### 🧠 Memory and personalization

<img src="docs/images/readme/memory-growth.png" alt="Memory Growth view showing what Vellum has learned over time" width="900">

Vellum is built to remember, learn and adapt. Its memory runs entirely on your machine and combines:

- **Hindsight:** memory retrieval, reflection and learning.
- **Honcho:** a model of you built from your conversations.
- **SQLite / FTS5:** local storage and full-text search across past chats.

Both engines are bundled with the app, so there's no Docker Desktop or separate service to set up.

Vellum can:
- Keep useful information across conversations and recall earlier chats before fetching something again.
- Learn your preferences and working patterns, and take corrections on board.
- Show what it has learned: by topic, day by day in the **Growth** view, and in a ledger of every memory change.
- Let you delete any memory; deleted memories never come back.

**Retention:** chat history and unconfirmed guesses are archived after 30 days and distilled, then deleted, after 90. Explicit preferences and corrections stay until you change them.

### 📊 Analytics and context

- An Analytics page built only from local records: response times, outcomes, model usage, and a step-by-step trace of each run.
- A per-chat context meter (`/context`) showing what fills the context window.
- Context windows sized to the model: local models are measured on your GPU (Gemma 4 12B reaches 131k tokens on a 12 GB card), and cloud models use their full window.

### ⚡ Native App Actions

Vellum can operate its own interface. Every button in the UI is backed by an **App Action** that the agent can also call, so anything you can click, you can ask for:

- "Switch to my local Gemma model."
- "Hide the sidebar."
- "Set the context to 64k."
- "Open Analytics."

### ⏰ Scheduled automations

<img src="docs/images/readme/scheduled.png" alt="Scheduled tasks page" width="900">

- Create tasks in plain language or by hand: instructions, schedule (cron, interval or one-time), where results go (a new chat, an existing chat or a notification), and which model to use.
- Runs finish without stopping to ask questions. Anything that needs your approval is listed as a next step unless "Act without asking" is on.
- Runs missed while Vellum was closed catch up shortly after you open it.
- Task ideas are suggested from your own memories and chats.
- Every run gets its own chat and history; built-in background jobs have on/off switches.
- Unattended runs use a free cloud model by default, shown by name.

### 📚 Library, music and more

<img src="docs/images/readme/books.png" alt="Library Books shelf" width="900">

- **Library → Books:** import EPUBs (scanned for malware with Windows AMSI), ask questions with citations, get summaries, and ask "what's the latest book I added?".
- **Dictation** with local Whisper models (Small, Large v3 Turbo).
- **Notifications** in the style of Claude Code's desktop app: cards in the app, native Windows notifications when Vellum is in the background.
- **Desktop app** that installs like a normal Windows program and updates itself ("Update available" on the navigation rail).
- Ten app themes in light and dark, live backgrounds, and Petdex, an optional floating pet companion.

---

## Built-in specialist agents

The main agent can hand work to these specialists. Integrations are optional and may need accounts, sign-ins, subscriptions or third-party services; how well they work depends on those providers.

| Agent | What it does |
| --- | --- |
| **YouTube** | Tracks uploads from channels you choose and notifies you, explores your watch history and viewing patterns, and answers questions about videos you've watched. YouTube's public API doesn't expose watch history, so Vellum reads it through your signed-in in-app browser. |
| **Music** | **Streaming:** search, playlists and playback control through Spotify (some playback needs Premium). **Local:** your own music library and player, playlists, and MP3 downloads from Spotify, Apple Music and YouTube Music links (subject to source availability and platform rules). |
| **X** | Works with X content and supported account actions. Depends on X sign-in and API access; free access may work but isn't guaranteed. |
| **Sports** | Scores and schedules straight from ESPN's public scoreboard (NBA, WNBA, NFL, NHL, MLB, MLS and major football leagues), shown exactly as returned so no model can invent stats. F1, cricket, tennis and UFC use web search and are marked unchecked. |
| **Books** | Answers from the books in your Library, with citations. |
| **Browser** | Browses and reads pages in the built-in browser. |
| **Calendar** | Reads and plans around your Google Calendar. |
| **Discord** | Works with your connected Discord data. |
| **Memory** | Looks up, saves and corrects what Vellum knows about you. |

---

## Models and providers

Vellum doesn't lock you into one AI provider.

**Local models**
- Run models on your own hardware with **Ollama**; installed models are discovered automatically.
- Onboarding suggests models that fit your GPU and RAM, from Hugging Face's GGUF models, at the best quality your machine can hold.
- On a 12 GB GPU, **Gemma 4 12B** is the recommended model. It was benchmarked against Inkling 2 Mini and Bonsai 2 27B on the developer's laptop and stayed the fastest and most consistent. Smaller machines get smaller models; see [System requirements](#system-requirements).
- Context windows are measured for your GPU, and token counts are calibrated per model.

**Cloud models (bring your own key)**
- **OpenRouter** with its live model list. Free models are labelled **Free** and never fall back to paid ones.
- **OpenAI**, **Anthropic** and **DeepSeek** directly.
- Switch provider and model at any time from the composer, from Settings, or by asking.

**Coding engines for bots**
- **Claude Code** and **Codex** are detected on your machine, with version, usage and updates shown in Settings.

Cloud models handle demanding work best: complex coding, Creator mode and computer use. Local models are there if you prefer local inference and have the hardware. Every feature is meant to work the same on either.

---

## Skills, MCP and plugins

Extend what your agents can do with connectors, MCP servers and skills.

**32 connectors**, including GitHub, Gmail, Google Calendar, Google Drive, Google Contacts, Google Workspace, Slack, Notion, Linear, Asana, ClickUp, Airtable, HubSpot, Supabase, Vercel, Discord, YouTube, Spotify, Local Music, Brave, Exa, Tavily, SerpAPI, Firecrawl, Apify, Context7, GitMCP, Agent Reach, Product Hunt, Swiggy, Zomato and District, plus custom MCP servers.

- Sign-ins persist across restarts, with credentials stored in the Windows credential store.
- Writes to connected apps (Slack, Notion, GitHub and others) go through a review card in chat.
- **Obsidian** is an optional connector for your own vault. It isn't Vellum's knowledge base.

### Skills management

Vellum uses Hermes-compatible `SKILL.md` packages.

- Discover and install skills from the Skills page, or paste `npx skills add …`, a skills.sh link or `clawhub install …`.
- Create your own skills with the built-in Plugin Creator.
- Switch any skill on or off, including external and plugin-provided skills.
- A skill curator keeps your skill packages organised.

---

## Feature status

| Area | Status | Notes |
| --- | --- | --- |
| Chat, streaming, compaction | ✅ Working | |
| Local models (Ollama) | ✅ Working | Too weak for computer use and unattended runs, which use a free cloud model instead |
| OpenRouter, OpenAI, Anthropic, DeepSeek | ✅ Working | OpenRouter free models are not zero-data-retention |
| Memory (Hindsight + Honcho, local) | ✅ Working | Learned observations can lag behind chat |
| Scheduled automations | ✅ Working | |
| Connectors and MCP | ✅ Working | Each needs its own sign-in or key |
| Skills, Creator mode, App Actions | ✅ Working | Most reliable on cloud models |
| Books, Music, specialist agents | ✅ Working | Depend on each provider |
| Computer use (agent-desktop) | 🟡 Beta | Windows only |
| Desktop installer and in-app updates | 🟡 Beta | Windows only |
| Bots mode: bots, chats, Inbox, Settings, engines | 🟡 Beta | |
| Bot computers (WSL2 + Podman) | 🟡 Beta | One-time setup of about 5 minutes |
| Bots mode: Automations, routines, Team map, Published apps | 🎨 Design only | UI built; backend next |
| Always-on cloud bots | 🔨 In development | |
| Voice conversation | 🔨 In development | Only dictation is in the app today |
| Proactive suggestions | ⏸️ Planned | After memory and learning are fully reliable |

---

## What's new

Highlights from the last few weeks:

- **Bots mode:** your own bots, Chief of Staff, departments, Inbox, Bots Settings, and a private Linux computer per bot.
- **Claude Code and Codex** as engines for bots.
- **Computer use rebuilt on agent-desktop**, using the accessibility tree instead of screenshots.
- **Desktop installer with in-app updates.**
- **OpenRouter free models**, labelled Free, with a free-only fallback.
- **Redesigned streaming:** one live phase line, thinking inline, "Thought for Ns".
- **Scheduled tasks** that run on time, catch up after downtime, get their own run chats and suggest ideas from your memory.
- **Memory Growth** view, with Hindsight and Honcho running locally without Docker.
- **Context engine:** GPU-measured context windows, compaction with a running working state, recoverable tool results.
- **Self-aware harness:** Vellum knows its own interface and its full change history.
- **ESPN scoreboard** for sports, **Analytics** page, context meter, automatic chat titles, Claude Code-style notifications, in-app terminal, Books moved into Library.

The full list is in [CHANGELOG.md](CHANGELOG.md).

---

## Removed and retired

| Removed | When | Replaced by |
| --- | --- | --- |
| Privacy name aliasing and `<QUERY>`/`<PROTECTED>` tags | Dec 2026 | Hard-secret blocking only (aliasing garbled names for every cloud model) |
| Books as its own rail destination | Dec 2026 | Library → Books |
| Gemini and Groq as model sources | Nov 2026 | OpenRouter free models |
| Screenshot-based computer-use driver, input lock, desktop overlay | Nov 2026 | agent-desktop |
| Keyword routers in front of the model | Nov 2026 | The model delegates on its own |
| Obsidian vault as the knowledge base, Knowledge Wiki | Nov 2026 | Memory Orchestrator and Knowledge Core; Obsidian is now an optional connector |
| Separate Coding mode | Nov 2026 | Coding from a normal chat |
| Docker requirement for memory | Nov 2026 | Hindsight and Honcho bundled with the app |
| Kokoro TTS and Moonshine STT | Oct 2026 | Local Whisper dictation |
| Tauri desktop app | Oct 2026 | Electron with built-in Chromium |
| Qdrant | Jun 2026 | Embedded ChromaDB |
| Textual terminal UI | May 2026 | Desktop and web UI |

---

## Known issues

- **CI on `main` is failing:**
  - 2 of about 4,100 backend tests fail (`test_thinking_capability_does_not_force_reasoning_on_standard_turns`, `test_history_file_is_rebuilt_from_git`).
  - 3 frontend tests fail (Books view wiring and two action-parity checks).
  - `npm audit` fails for the frontend and the desktop app.
- **Bots mode is partly design-only.** Automations, routines, Team map, Published apps and built-in bot pin/pause are stored in the browser, not the backend. Editing a bot message creates versions in the UI only.
- **Local models aren't reliable enough** for computer use and unattended automations, so those use a free cloud model. A chat set to "Local only" can't use them.
- **OpenRouter free models have no zero-data-retention option**; the provider may log prompts or use them for training.
- **One backend per workspace:** the installed app and a development backend (or a full test run) can't use the same workspace at once.
- **Memory learning lags** behind chat and shares the GPU with it.
- **External skills** can be switched off but not uninstalled from the app.
- **Windows only.** Bot computers need WSL2.
- **Release automation** (release-please) is manual until the repository token is set up.
- **Some docs are out of date**, including `CLAUDE.md`, `DESIGN.md` and parts of `docs/ARCHITECTURE.md`.

---

## What's in development

### Right now

- **Bots mode, phase 4:** backends for the Automations page and routines, Team map and Published apps, plus a command palette, keyboard shortcuts and a first-launch flow.
- **Agent reliability:** clearer failure messages, fewer false alarms from the privacy guard, and Vellum answering correctly about itself.
- **Getting CI back to green.**

### Independent bots

- A computer for every bot, so agents can work on their own in isolated environments.
- Connecting the rest of Bots mode to its backend.

### Always-on cloud agents

- Host bots in the cloud so they keep working when Vellum is closed.
- Persistent environments where agents work independently and report back when needed.

### Voice and presence

- Full-duplex, audio-to-audio conversation and better local voice models.
- A persistent, voice-first assistant. Whisper Turbo handles dictation today.

### Proactive intelligence

- Spot useful moments to help, based on what Vellum has learned, without being intrusive.
- Richer understanding of context and mood: for example, recognising a song you're humming and offering to play it.

### More integrations

- **WhatsApp:** messaging workflows in plain language.
- **Native YouTube player:** discover and watch videos inside Vellum, next to your YouTube history and insights.
- **Channels:** reach your bots from messaging apps.

---

## The long-term vision

Vellum starts as a desktop app, but the goal is a **personal AI operating system**: not a chat window or a collection of apps, but an intelligent layer that understands your context, remembers how you work, coordinates agents, operates your tools and helps you get things done.

- **Always available:** AI that keeps working even when your desktop is off.
- **Local-first:** as much as possible on your own hardware.
- **Personalized:** an assistant that evolves with your preferences.
- **Agentic:** specialist agents working together.
- **Proactive:** help that doesn't always need an explicit request.
- **Cross-platform:** Windows, macOS, Linux, iOS and Android.

**An AI that works with you, understands how you work, and grows alongside you.**

---

## Getting started

### Download

> [!NOTE]
> **A Windows download is coming soon.** Until then, you can build Vellum from source (below).

### System requirements

Vellum works on very different hardware because you choose where the AI runs. When you first open Vellum, onboarding **detects your GPU and RAM and suggests local models that fit**, or you can skip local models and use a cloud provider.

| Your laptop | What to expect |
| --- | --- |
| **No dedicated GPU, 8 GB RAM** | Use a cloud model (OpenRouter has free ones). Small local models (Gemma 4 4B, Phi-4 mini, Qwen 3.5 4B) run on the CPU, but slowly. |
| **GPU with 6–8 GB VRAM** | Small and mid-size local models (4B–9B, such as Qwen 3.5 9B or Llama 3.1 8B) run well for chat. Use a cloud model for computer use and heavy tasks. |
| **GPU with 12 GB+ VRAM** | Gemma 4 12B runs fully on the GPU with a long context window. This is the setup Vellum is developed on. |

Some features need a capable model whatever your hardware: computer use, Creator mode and unattended automations work best on a cloud model, and Vellum switches to a free cloud model for them automatically.

> [!IMPORTANT]
> **Developer's setup, for reference.** Vellum is built and tested on one laptop: Windows 11, NVIDIA RTX 5070 Ti laptop GPU with 12 GB VRAM, 15 GB RAM, Gemma 4 12B in Ollama. Numbers in this README (context sizes, speeds, model choices) come from that machine. Your laptop will be different, and smaller setups haven't been tested much yet. Please [open an issue](https://github.com/prathyaksh24-wq/Vellum/issues) if Vellum doesn't run well on yours.

Software:

| | |
| --- | --- |
| OS | Windows 11, 64-bit (Windows 10 is untested) |
| Ollama | Only for local models |
| WSL2 | Only for bot computers |
| Optional | Claude Code or Codex CLI for bot engines; `gh` CLI for GitHub |
| To build from source | Python 3.11+ (CI uses 3.13), Node.js 22.12+ |

### Build and install from source

```powershell
git clone https://github.com/prathyaksh24-wq/Vellum.git
cd Vellum
python -m venv .venv
.\.venv\Scripts\pip install -r backend\requirements.txt
npm --prefix frontend install
cd desktop
npm install
npm run install-app
```

This builds the UI, backend and memory engines, packages the app and installs it with Start-menu and desktop shortcuts. On first launch, onboarding walks you through sign-in, choosing a local or cloud model, and connecting providers.

### Run in development mode

After the setup steps above, run the app straight from the source code instead of installing it:

```powershell
.\scripts\start-desktop.ps1
```

Web UI only (backend plus Vite on port 5173):

```powershell
.\scripts\start.ps1
```

---

## Configuration

Most settings live in the app (Settings → Configuration, AI, Computer use, Automations). Optional environment variables go in `.env` at the repository root:

| Variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | OpenRouter models |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY` | Direct providers (can also be added in Settings) |
| `OLLAMA_CONTEXT_LENGTH` | Fix the local context window instead of measuring it |
| `CONTEXT_AUTO_SIZE=false` | Turn off GPU context measuring |
| `CLOUD_CONTEXT_LENGTH`, `MAIN_CONTEXT_LENGTH` | Optional context caps, to bound cost |
| `VELLUM_COMPUTER_USE_MODEL` | Model for computer use when the chat is local |
| `VELLUM_AUTOMATION_MODEL` | Default model for unattended automation runs |
| Connector keys | Per connector; see [`docs/`](docs) |

---

## Architecture

```text
desktop/                      Electron host: windows, built-in browser, updater, backend supervisor
frontend/                     Web UI and the App Action runtime
backend/agent/
  api.py                      FastAPI app, HTTP and streaming routes
  graph/                      Main LangGraph agent
  master/  agents/            Specialist runtime and the specialist agents
  llm/                        Providers, OpenRouter catalog, context sizing
  memory/                     Memory Orchestrator, Hindsight and Honcho engines, FTS5, retention
  knowledge/                  Knowledge Core, books, provenance
  bots/  inbox/               Bots mode and Inbox
  bot_computers/              Per-bot Linux computers (WSL2 + Podman)
  cli_engines/                Claude Code and Codex detection, usage and runner
  computer_use/               agent-desktop integration
  automations/  scheduler/    Scheduled tasks and built-in jobs
  harness/                    Creator mode, interface and change history
  skills/  plugins/  mcp/     Skills, connectors, MCP clients
  tools/  privacy/  voice/    Agent tools, secret blocking, Whisper dictation
plugins/                      Connector, memory and system plugin packages
vendor/                       agent-desktop, WSL assets
data/                         Your local data (never committed)
```

The UI discovers backend features through `GET /api/capabilities` and acts through App Actions, the same actions the agent can call. See [Architecture](docs/ARCHITECTURE.md) and [Frontend/Backend contracts](docs/architecture/frontend-backend-contracts.md).

---

## Privacy and data

Vellum is local-first, but local-first doesn't mean every operation stays on your device.

- **Stays local:** chats, memory, books, skills, settings, analytics and audit records are stored on your PC under `data/`. Audit records store metadata, not prompt or response content.
- **Local models** process requests without sending anything to a cloud model provider. A **Local only** setting keeps personal data on local models.
- **Cloud models** receive the context the task needs. Paid OpenRouter models use zero-data-retention routing; free models can't, and are labelled.
- **Connected apps** necessarily talk to their own providers.
- **Always blocked:** passwords, API keys, card numbers and ID numbers are never sent to a cloud model; Vellum tells you what it found and how to continue.
- **Bot computers** are isolated containers that can't see your files.

Connecting a cloud provider means trusting its data policies. Cloud privacy boundaries are still being refined, and the longer-term goal is to give you more control over what Vellum accesses, remembers and shares.

---

## Development

```powershell
# Backend tests
cd backend
..\.venv\Scripts\python.exe -m pytest -p no:cacheprovider

# Frontend
npm --prefix frontend run build
npm --prefix frontend test

# Desktop host
npm --prefix desktop test
```

Every pull request runs [CI](.github/workflows/ci.yml): backend tests (Python 3.13), frontend build and tests, desktop host tests, gitleaks secret scanning, pip-audit, npm audit, dependency review and CodeQL.

Conventions:

- Any change a user can see adds an entry to [`interface_changes.yml`](backend/agent/harness/interface_changes.yml) in the same commit, so Vellum can describe its own interface.
- New UI controls are recorded in `frontend/ui/action-parity.inventory.json`.
- Behaviour changes add a line to [`CHANGELOG.md`](CHANGELOG.md) under `[Unreleased]`.
- No keyword routing in front of the model; improve tool descriptions or skills instead.

More: [Roadmap](ROADMAP.md) · [Glossary](CONTEXT.md) · [Agent architecture](docs/AGENT_ARCHITECTURE.md) · [Memory and knowledge](docs/memory-knowledge-architecture.md) · [Skills system](docs/SKILLS_SYSTEM.md) · [Desktop](docs/desktop.md) · [Decision records](docs/adr)

---

## Platform support

| Platform | Status |
| --- | --- |
| Windows | ✅ Current desktop platform |
| macOS | Planned |
| Linux | Planned |
| iOS | Future |
| Android | Future |

---

## Acknowledgements

- Bots mode layout follows [OpenMausBot](https://github.com/milind-soni/OpenMausBot) (Apache-2.0).
- Computer use runs on [agent-desktop](https://github.com/vercel-labs/agent-desktop).
- Memory engines: [Hindsight](https://github.com/vectorize-io/hindsight) and [Honcho](https://github.com/plastic-labs/honcho).
- Built with [LangGraph](https://github.com/langchain-ai/langgraph), [FastAPI](https://fastapi.tiangolo.com), [Electron](https://www.electronjs.org) and [Ollama](https://ollama.com).

## License

Proprietary. All rights reserved. Third-party components keep their own licenses.
