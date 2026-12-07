---
name: vellum-harness
description: Use when a task needs facts about Vellum itself, such as what its interface shows now, what changed in it recently, or how a feature, setting, plugin, slot, tool, or the model provider of the running app works; and when the user asks to change Vellum's own interface or behavior, for example its background, sidebar, where a page or tab lives, a Settings section, the model provider, or to remove or restore a built-in feature such as Petdex, or to build, install, enable, disable, or debug a Vellum plugin or bundle. Not for adding text to a page or note the user names, even one called Vellum: that is Notion. Loading it grants no permission to change files or the profile.
metadata:
  hermes:
    category: system
  vellum:
    trigger_only: true
---

# Vellum harness

Answer questions about Vellum from the running harness, not from memory, and change Vellum through bundles installed in the current profile. Everything in Vellum is a plugin entry: a row with an `id`, a plugin `name`, an optional `config` and `disabled`. The running app is the composition of Vellum's shipped rows, each installed bundle's patch in order, and the profile's own patch.

Loading this skill does not authorize changes. Write bundle files, or run mutating `plugin_manager` actions such as installing, enabling, disabling, or removing, only when the user asks to change Vellum. For a question, design, or review, read-only lookups, including `list_plugins` and `list_bundles`, remain available; report findings and leave files and the profile unchanged. A request for an image, widget, or document that does not target Vellum itself is not a request for a Vellum plugin; deliver the ordinary result the task asks for.

## Use built-in controls first

Many changes to Vellum already have an App Action, which applies at once and needs no bundle: background, theme and accent, personalization, the default model, follow-up behavior (queue or steer), the sidebar, the composer, and the buttons on the navigation rail (hide Search chats, Notifications, Library, Music, Scheduled, Plugins or More with `ui.surface.configure`, `reference: navigation-rail`, `properties.hidden_items`). Look first with `app_action` (`operation: list` and a short query, then `inspect`, then `execute`). Author a bundle only for a change no App Action covers, and say which action you checked.

## Turn a built-in feature off or on

Shipped features are plugin entries too. `plugin_manager` `list_plugins` lists them with their ids; turn one off with `set_plugin` (`target`: the entry id, `enabled: false`) and back on with `enabled: true`. "Remove Petdex from Vellum" means the whole feature, the floating pet and Settings > Petdex: that is the entry `ui-petdex`. Removing, choosing or hiding one pet is the `petdex.*` App Action instead.

## Know your own interface and its changes

Never describe Vellum's interface from memory: it changes often (Books moved into Library, Coding mode was removed, Bots mode and the Geist Serif font were added, streaming was redesigned). Ask the running app:

- What is on screen now: `harness_inspect` with `{"platform": "client", "provider": "Interface", "method": "describe"}` (navigation rail, current view, modes, More destinations, Settings sections, fonts, Petdex, mounted UI entries).
- What changed and when: `{"platform": "host", "provider": "Changes", "method": "listChanges"}`. Three sources, newest first: `history` is every commit and merged pull request in Vellum's git repository since the first commit (8 May 2026), `shipped` is the curated release history of the interface and harness (including the eras before today's app: the Textual TUI, the web app, the Tauri desktop app, the Obsidian vault, Kokoro and Moonshine voice, Qdrant), and `runtime` is every plugin change made to this harness while it ran. Filter with `since` and `until` (dates), `query` (words that must all appear), `area`, and `pullRequestsOnly` for one line per merged feature batch.
- The user builds Vellum: every commit, release and runtime change is their own work. "What did I change last month" means all three sources for that month (`since` its 1st, `until` its last day), not only `runtime`. Summarize what was added, removed and fixed; when `historyTotal` exceeds `limit`, narrow the dates or use `pullRequestsOnly` instead of stopping at the first page.

## Undo a change

To undo or revert an earlier change, do not author a new bundle on top of it. Find the bundle that made it with `plugin_manager` `list_bundles` (its `rows` and `overrides` show what it changes), then turn it off with `set_bundle` and `enabled: false`, or uninstall it with `remove_bundle`. Either restores what the bundle overrode at once.

## Find facts in this order

1. Runtime inspection with `harness_inspect`: the live entry tree and each entry's Config schema and value (`Config`), the tools this agent can call (`Tools`), App Actions (`Actions`), models (`Models`), the change history (`Changes`), and the connected page's live interface, Slots and theme tokens (`Interface`, `Slots`, `Theme`).
2. The references below.
3. When an answer depends on something you can neither inspect nor read here, state what remains unverified.

## Read next

The files below are this skill's support files. Read one with `skill_view` (`name: vellum-harness`, `path:` the file below), write copies into the workspace with `workspace_files`, and verify a copy by reading it back. The table is the complete list.

| Task | File |
|---|---|
| Build, install, enable, or debug a plugin or bundle | `references/plugin-development.md` |
| Change a shipped plugin's configuration (for example where Analytics appears, or the model provider) | `references/configuration.md` |
| UI: client module format, slots, registration | `references/ui-plugin.md` |
| Choose extension points and stay consistent with Vellum's UI | `references/practices.md` |
| Verify a change in the running app | `references/verification.md` |
| Patch dialect and the shipped rows | `references/composition-reference.md` |
| UI plugin template | `templates/decoration/package.json`, `templates/decoration/harness.patch.yml`, `templates/decoration/client.js` |
| Configuration-only bundle template | `templates/config-override/package.json`, `templates/config-override/harness.patch.yml` |
