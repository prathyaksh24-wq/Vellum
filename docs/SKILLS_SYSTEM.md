# Vellum Skills System

Vellum stores procedural knowledge exclusively as Hermes-compatible `SKILL.md`
packages. The package tree is canonical; `data/skills/catalog.db` is a rebuildable
SQLite/FTS projection with WAL reads, versioned migrations, identity/hash uniqueness,
semantic fingerprints, duplicate decisions, provenance, and usage aggregates.

## Lifecycle and approvals

All mutations use one coordinator: stage, privacy check, package validation,
security scan, per-skill lock, immutable payload hash, approval, atomic publish,
catalog update, and audit record. Multi-skill operations lock normalized names in
sorted order. Repeated requests are safe through idempotency keys. Permanent delete
is never automatic and requires both a pre-delete snapshot and user approval.

The runtime surfaces `/skills pending|diff|approve|reject|approve all|reject all`,
`/skills approval on|off`, `/learn`, `skill_learn`, direct skill invocation, hub
operations, and curator controls through the same services used by the typed API
and Skills Hub.

## Privacy and learning

`SkillPrivacyGate` classifies locally, blocks RED input, applies Presidio plus
deterministic secret/path/handle scrubbing, enforces folder policy, emits only
allowlisted authoring fields, and rescans generated files. Raw task text never
enters audit logs, catalog metadata, usage history, or marketplace queries.

Explicit `/learn` requests may create a user-owned proposal immediately. Background
learning requires three consistent sanitized signals; similar workflows become
patch/merge reviews instead of duplicate packages. Only approved background-created
skills are curator-managed.

## Duplicate guarantees

Normalized metadata names and exact content hashes are unique at service and database
layers. BGE-M3 semantic candidates use the versioned projection of description,
`When to Use`, and procedure text. The initial 0.92 threshold is accepted only after
the 200-case corpus meets 95% precision and 85% recall. Semantic matches never merge
without a persisted user decision.

## Marketplace and provenance

Adapters support official sources, skills.sh, GitHub/taps, well-known endpoints,
direct URLs, ClawHub, claude-marketplace, LobeHub, browse.sh, and SkillsMP. Remote
packages are quarantined and scanned; SSRF, traversal, symlink escape, encoded
payload, prompt-injection, exfiltration, destructive-shell, and supply-chain checks
run before approval. The inspected bundle hash is pinned, so changed upstream content
invalidates approval. Skill details expose the actual `SKILL.md`, verified repository
URL, source ref, support files, and scan findings.

## Plugin ownership

`PluginRegistry` is the canonical owner for portable Vellum plugins, installed
OpenAI/Codex plugin bundles, the Matt Pocock engineering skill bundle, and
configured MCP connector records. A plugin catalog record contains its apps,
MCP connectors, tools, capabilities, and owned Hermes skills.

OpenAI/Codex cache directories and the Matt Pocock source directory are read-only
adapters. Their `SKILL.md` packages are loaded by the existing `SkillRegistry`;
they are not copied into a parallel store. Disabling a manageable plugin removes
its owned roots from skill discovery and its portable tools from the next agent
runtime build. Required system plugins cannot be disabled. Enablement state is
local metadata under `data/plugins/state.json` and never contains credentials.

The reasoning runtime accesses enabled plugin connectors through the generic
`plugin_mcp` tool. Connector manifests are catalog metadata until the agent asks
for their live tools; catalog responses do not start servers or claim a remote
connection is active. Stdio commands are constrained to their plugin root, HTTP
connectors use bounded MCP timeouts, and resolved credentials are never returned
by the API or tool. Mutating or unannotated MCP tools require an explicit
confirmation flag tied to the user's requested external action.

Both production HTML surfaces load the same plugin and skill catalogs for their
slash menus. Reasoning sessions rebuild their tool registry after a plugin state
change. Coding turns resolve matching skills from `SkillRegistry`; installed
Codex bundles remain available to the Codex coding provider through its own
runtime as well.

## Intentional Hermes divergences

- Write approval defaults on.
- Resolved external directories are application-enforced read-only.
- Hub install, update, and uninstall use the common pending approval queue.
  The exception is `skill_hub(action="install_now")` during a chat turn in which
  the user explicitly asked to install that skill: a package the security scan
  marks safe is applied at once through the same coordinator. Caution packages
  stay pending and dangerous ones are refused.
- `curator.prune_builtins` is false.
- SkillsMP is a Vellum-specific adapter with dedicated quota and adversarial controls.


## Composer and settings classification

The plugin catalog adds typed `relationships` and `provenance` projections.
Relationships identify the package, canonical app, other app IDs, remote plugin
identity and declared app/MCP/skill components. Each child retains its owning
plugin ID. A portable manifest's declared `connector` type also registers the
integration itself as an app; a standalone MCP configuration remains a server,
not an installable package. No component is classified by its display name.

Installation, enablement, configuration and connection remain separate. Unknown
connection state stays unknown. Relationship projection never resolves a
credential or starts a server. Provenance records the known source and optional
declared marketplace/source identifiers; these declarations do not establish
publisher trust. Portable manifests and read-only external-source adapters retain
these fields, and declarative archive import preserves only the bounded identity
fields through its existing validation and publication path.

The existing Plugins settings tabs use the same component projection as composer
providers. There is no new metadata panel. `/` groups registered operations and
prepared workflows; `@` browses context categories or searches available sources.
Canonical app relationships suppress equivalent package/server entries in the
default context search, while explicit category browsing can still select those
identities. Owned skills retain ownership and are not duplicated by the standalone
skill catalog. A marketplace is a discovery source, not a composer context kind.
No Sites category is added.
