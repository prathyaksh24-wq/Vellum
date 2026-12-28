---
name: skill-installer
description: Find, inspect, install or update Vellum skills from GitHub or a skill
  marketplace.
author: OpenAI; Vellum runtime adaptation
license: Apache-2.0
metadata:
  hermes:
    category: system
  vellum:
    trigger_only: true
    trigger:
    - install a skill
    - install skills
    - add a skill
    - add skills
    - find skills
    - browse skills
    - update skills
    - skill-installer
  provenance:
    source: openai-system-adapted
    repository_url: https://github.com/openai/skills
    source_ref: 49f948faa9258a0c61caceaf225e179651397431
    source_path: skills/.system/skill-installer
---

# Skill Installer for Vellum

Install real Hermes skill packages into Vellum through its existing SkillHub and mutation coordinator.

## Procedure
1. To install one skill the user asked for, call `skill_hub(action="install_now", name="<skill name>")`, or pass its GitHub, skills.sh or ClawHub link as `identifier`. One call finds the package, runs the security and privacy checks, and installs a safe package. Report the returned status and stop. Do not search the web, open the browser, run `npx` or write the skill with `skill_manage`.
2. If `install_now` returns `needs_choice`, show the choices and let the user pick. If it returns `pending`, say the skill is waiting for the user's review in Skills. If it fails, give the error; do not retry the same install.
3. To browse without installing, use `skill_hub(action="search", query=..., limit=10)`. To look at a package first, use `skill_hub(action="inspect", identifier=...)`.
4. When the user wants to review before installing, call `skill_hub(action="install", identifier=..., category=...)`. This stages the inspected package for approval. Never force dangerous packages or silently accept changed upstream contents.
5. Codex-only tools, `$CODEX_HOME`, `.codex-plugin` files, shell commands and credentials are not automatically available in Vellum. Mention that when it matters. The packaged OpenAI system skills already belong to `openai-system-skills`; do not reinstall their originals under the same names.
6. For updates use `skill_hub(action="check", name=...)` then `skill_hub(action="update", name=...)`. For removal use the canonical uninstall/archive review. Preserve agent-owned dependencies and unrelated packages.

## Marketplace
Use `app_action` to inspect `plugin.marketplace.add` for a requested GitHub marketplace. Adding a tap makes its packages discoverable; it does not install every skill. Avoid copying the upstream installer scripts into a shell command: they default to Codex's global directory and bypass Vellum's coordinator.

## Completion
Name each requested skill and its real lifecycle state, source, compatibility gaps and pending review. Retrieve source text only with existing tools; never collect credentials in chat or modify machine-wide Codex skills.
