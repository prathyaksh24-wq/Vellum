# 0012 — One list of folders; projects sit above folders

Status: accepted (2026-12-16)

## Context

Vellum's coding surfaces borrow from two apps that agree underneath. In Claude Code's app a session runs in a
folder, in an environment (this computer, SSH, the cloud), optionally in its own worktree, and may have one linked
pull request; instructions and memory belong to the folder. In T3 Code a "project" is that same folder (possibly
holding several repositories) and a thread is one task in it; pull requests and issues have their own pages.

Vellum grew four separate lists of "places", and each screen reads a different one:

- the sidebar's saved folders (`backend/agent/conversations/sidebar.py`), read by the sidebar and the new-chat folder
  menu;
- the git repositories list (`backend/agent/plugins/git_worktrees.py`), filled by the T3-style Add project dialog and
  read by the GitHub page, which calls its entries "Projects";
- Vellum Projects (`backend/agent/conversations/project_workspace.py`): goal, instructions, context files and
  memory, with links to folders and repositories;
- saved environments, kept only in the frontend.

A git folder is tied to a Vellum Project through yet another link, with a fallback that matches names. The visible
results: a project added through Add project does not appear in the sidebar until a chat runs in it; the new-chat
folder menu merges all the lists, keeps every clone and every "New folder" forever, and offers environments and
worktrees that other controls also offer; and "project", "folder", "repo" and "diff" mean different things on
different screens. A chat's pull request is linked only when the frontend spots a mention of it in the chat, because
the agent cannot link one itself.

## Decision

The vocabulary is the one in `CONTEXT.md` under "Projects, folders and source control".

- **The folder is the unit.** Claude Code's folder and T3 Code's project are one concept, called a folder. Vellum
  keeps one list of folders per environment. The sidebar, the new-chat folder menu, the Add folder dialog and the
  GitHub pages all read it. Adding a folder by any route (a local folder, a GitHub repository, a Git URL, a new empty
  folder) puts it on that list, and it shows in the sidebar before it has chats.
- **A repository is a property of a folder, not a list.** A folder with a GitHub remote shows `owner/repo`. The Pull
  requests and Issues pages stay as their own pages, as in T3 Code, and cover the repositories of the listed folders.
  Their folder list is called Repositories.
- **A project sits above folders, and is optional.** A Vellum Project keeps its goal, instructions, context files and
  memory, and lists the folders it includes, explicitly; names are never matched. A project may include several
  folders (T3 Code's multi-repository projects) or none (a project with no code). A chat in a project's folder reads
  both the project's instructions and memory and the folder's own instruction files (`AGENTS.md`, `CLAUDE.md`).
- **One control per choice.** The environment is chosen in its own control. Checkout or worktree, and the branch,
  are chosen in the bar under the message box. The folder menu holds only folders: search, the most recently used,
  Add folder, and No folder.
- **Changes come in four kinds**: turn changes, uncommitted changes, branch changes and a commit. A chat with no
  folder shows turn changes only, and says that the others need a folder.
- **The agent links its own pull request.** A chat's linked pull request is set when the agent, or Vellum's own
  commit-push-and-open step, opens one, through an action the agent may call. A pull request mentioned in the chat is
  only a fallback suggestion.
- **Nothing is added on the user's behalf.** Folders found in Claude Code or Codex history are suggestions inside Add
  folder. Scratch folders are never listed.

## Considered options

- **Call the folder a project, as T3 Code does.** Rejected: Vellum Projects already mean shared goal, instructions and
  memory, including for chats that have no code. Making every folder a project would give every clone its own
  project memory and break that meaning.
- **Keep a separate GitHub repositories list beside the sidebar's folders** (the current state). Rejected: it is the
  cause of folders missing from the sidebar and of the growing menu.
- **Fold folders into Vellum Projects only** (no folder without a project). Rejected: Claude Code and T3 Code both let
  you open a folder and start working at once, and the user expects that.

## Consequences

- The sidebar's saved folders and the git repositories list are merged into one stored list, once, keeping both
  lists' entries. Saved environments become folders on that list, since every folder records its environment.
- Existing name-matched project-to-folder pairs are turned into explicit links once; after that, names are never
  matched.
- The GitHub page's "Projects" wording, the folder menu's submenus, and the duplicate worktree control in the
  environment menu are removed.
- When cloud environments arrive, a cloud folder is a repository cloned there. That needs a credential GitHub grants
  to an installation (a GitHub App) rather than the user's own sign-in. It is the first point at which Vellum needs a
  GitHub App.
