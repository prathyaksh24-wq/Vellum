"""GitHub connection and write controls owned by canonical App Actions."""
from agent.app_actions.models import AppActionDefinition
from agent.contracts import github_workspace as c
from agent.contracts.github_connection import GitHubConnectionRequest, GitHubMcpOperation
from agent.plugins.contributions import PluginActionContribution, PluginContribution, PluginContributionActionError
from agent.plugins.github_connection import github_service


def github_contribution(*, service=None):
    def execute(payload, operation):
        current = service or github_service()
        try:
            args = payload.get("arguments") or {}
            if operation == "oauth.start":
                return {"changed": True, **current.start(GitHubConnectionRequest.model_validate(args)).model_dump()}
            if operation == "oauth.cancel":
                if set(args) != {"flow_id"} or not isinstance(args["flow_id"], str):
                    raise ValueError("Choose the current GitHub sign-in flow.")
                return current.cancel(args["flow_id"])
            if operation == "mcp":
                from agent.plugins.github_mcp import GitHubMcpAdapter
                return GitHubMcpAdapter(service=current).execute(GitHubMcpOperation.model_validate(args),
                    binding=payload.get("confirmation_binding"), confirmed=payload.get("confirmed") is True)
            if args:
                raise ValueError("This GitHub connection control does not accept arguments.")
            if operation == "disconnect":
                if payload.get("confirmed") is not True:
                    raise ValueError("Confirm GitHub disconnection first.")
                status = current.disconnect()
            else:
                status = current.verify()
            return {"changed": operation == "disconnect", "connection": status.model_dump(), "_message": status.message}
        except (ValueError, RuntimeError):
            raise PluginContributionActionError("GITHUB_OPERATION_FAILED", "GitHub did not complete this action. Check the connection and permissions; inspect GitHub before retrying a change.") from None

    actions = []
    for operation, title, access, confirmation in (
        ("oauth.start", "Sign in with GitHub", "external_write", "oauth_consent"),
        ("oauth.cancel", "Cancel GitHub sign-in", "write", "none"),
        ("verify", "Verify GitHub connection", "read", "none"),
        ("disconnect", "Disconnect GitHub", "destructive", "operation_bound"),
        ("mcp", "Apply a GitHub change", "external_write", "operation_bound"),
    ):
        identifier = "github.mcp.execute" if operation == "mcp" else "github.connection." + operation
        schema = GitHubMcpOperation.model_json_schema() if operation == "mcp" else GitHubConnectionRequest.model_json_schema() if operation == "oauth.start" else {"type": "object", "additionalProperties": False}
        if operation == "oauth.cancel":
            schema = {"type": "object", "properties": {"flow_id": {"type": "string"}}, "required": ["flow_id"], "additionalProperties": False}
        actions.append(PluginActionContribution(definition=AppActionDefinition(id=identifier, version="1", owner="github", plugin_id="github",
            title=title, description=title + ".", scope="user", access_class=access, confirmation_rule=confirmation,
            executor_location="server", supports_undo=False, idempotent=False, ui_reference="github.connection", audit_label=identifier,
            argument_schema=schema, result_schema={"type": "object"}, required_permissions=[identifier]),
            adapter=lambda payload, op=operation: execute(payload, op),
            allowed_agents=frozenset({"VellumAgent", "VellumUI"}) if operation == "mcp" else frozenset({"VellumUI"})))
    actions.extend(_workspace_actions())
    return PluginContribution(owner="github", actions=tuple(actions))


def prepare_workspace_change(action_id, arguments):
    """What a confirmation says, or why the change can't be made."""
    if action_id == "github.worktree.remove":
        from agent.plugins.git_worktrees import worktrees
        return worktrees().describe_removal(c.WorktreeRemove.model_validate(arguments))
    if action_id == "github.item.update":
        args = c.ItemUpdate.model_validate(arguments)
        said = {"comment": "Post this comment on {}?", "approve": "Approve {}?", "request_changes": "Request changes on {}?", "ready": "Mark {} ready for review?", "draft": "Change {} to a draft?",
                "close": "Close {}?", "reopen": "Reopen {}?", "update_branch": "Update the branch of {}?", "rerun_checks": "Run the failed checks of {} again?"}
        return said[args.change].format(f"{args.repo}#{args.number}")
    if action_id == "github.repository.publish":
        args = c.RepositoryPublish.model_validate(arguments)
        return f"Publish {args.name} on GitHub as a {'private' if args.private else 'public'} repository?"
    if action_id == "github.changes.publish":
        from agent.plugins.git_worktrees import git, worktrees
        args = c.ChangesPublish.model_validate(arguments)
        branch = args.branch or ("a new branch" if args.new_branch else git(worktrees().find(args.path)[1]["path"], "branch", "--show-current").strip())
        steps = [word for word, on in (("commit", args.commit), ("push", args.push), ("open a pull request", args.pull_request)) if on]
        return " and ".join(filter(None, (", ".join(steps[:-1]), *steps[-1:]))).capitalize() + f" on {branch}?"
    args = c.PullMerge.model_validate(arguments)
    from agent.plugins.github_workspace import github_workspace
    pull = github_workspace().pull(args.repo, args.number)
    if pull.head_sha != args.head_sha:
        raise ValueError("New commits were pushed since you looked. Refresh and check them first.")
    failing = sum(row.state == "failing" for row in pull.check_list)
    warn = f" {failing} check{'s are' if failing != 1 else ' is'} failing." if failing else ""
    return f"Merge {args.repo}#{args.number} into {pull.base}?{warn}"


def _workspace_actions():
    from agent.plugins.git_projects import projects
    from agent.plugins.git_worktrees import worktrees
    from agent.plugins.github_workspace import GitHubWorkspaceError, github_workspace

    def create(args, payload):
        if not args.conversation_id:
            args.conversation_id = str(getattr(payload.get("context"), "invocation_conversation_id", "") or "")
        pull = github_workspace().pull(args.repo, args.pull) if args.pull else None
        return worktrees().create(args, pull=pull)

    def save_instructions(args, _):
        from agent.plugins import chat_instructions
        try:
            return chat_instructions.save(args.conversation_id, args.model, args.scope, args.text).model_dump()
        except chat_instructions.InstructionsError as exc:
            raise GitHubWorkspaceError(str(exc)) from None
        except OSError:
            raise GitHubWorkspaceError("Couldn't save the instructions.") from None

    def own_chat(args, payload):
        """An agent acts for the chat it is answering in, whichever it names. The user, in the app, may name any chat."""
        context = payload.get("context")
        if getattr(context, "source", "ui") != "nlp":
            return args
        chat = str(getattr(context, "invocation_conversation_id", "") or "")
        if not chat:
            raise GitHubWorkspaceError("Only a chat can follow a pull request.")
        return args.model_copy(update={"conversation_id": chat})

    def link(args, payload):
        if args.auto_fix is not None and getattr(payload.get("context"), "source", "ui") == "nlp":
            raise GitHubWorkspaceError("Only the user turns Auto-fix on or off, in the chat's pull-request bar.")
        args = own_chat(args, payload)
        if not args.conversation_id:
            raise GitHubWorkspaceError("Choose a chat.")
        return worktrees().change_link(args)

    both, ui = frozenset({"VellumAgent", "VellumUI"}), frozenset({"VellumUI"})
    table = (
        ("github.pull.merge", "Merge a pull request", "external_write", "operation_bound", ui, c.PullMerge, lambda args, _: github_workspace().merge(args)),
        ("github.item.update", "Update a pull request or issue", "external_write", "operation_bound", ui, c.ItemUpdate, lambda args, _: github_workspace().update(args)),
        ("github.worktree.create", "Work in a git worktree", "write", "none", both, c.WorktreeCreate, create),
        ("github.worktree.attach", "Work in an existing git worktree", "write", "none", ui, c.WorktreeAttach, lambda args, _: worktrees().attach(args)),
        ("github.worktree.remove", "Remove a git worktree", "destructive", "operation_bound", both, c.WorktreeRemove, lambda args, _: worktrees().remove(args)),
        ("github.repository.add", "Add a project", "write", "none", ui, c.RepositoryAdd, lambda args, _: projects().add(args)),
        ("github.repository.publish", "Publish a project to GitHub", "external_write", "operation_bound", ui, c.RepositoryPublish, lambda args, _: projects().publish_repository(args)),
        ("github.project.link", "Give a project its folder", "write", "none", ui, c.ProjectLink, lambda args, _: projects().link_project(args)),
        ("github.folder.open", "Open a project's folder", "write", "none", ui, c.FolderOpen, lambda args, _: projects().open(args)),
        ("github.scripts.save", "Save a project's scripts", "write", "none", ui, c.ScriptsSave, lambda args, _: projects().save_scripts(args)),
        ("github.instructions.save", "Save a chat's instruction file", "write", "none", ui, c.InstructionsSave, save_instructions),
        ("github.branch.switch", "Switch branch", "write", "none", ui, c.BranchSwitch, lambda args, _: projects().switch(args)),
        ("github.changes.pull", "Pull a branch", "write", "none", ui, c.FolderTarget, lambda args, _: projects().update(args)),
        ("github.changes.publish", "Commit, push and open a pull request", "external_write", "operation_bound", both, c.ChangesPublish,
         lambda args, payload: projects().publish(own_chat(args, payload))),
        ("github.repository.forget", "Take a project off the list", "write", "none", ui, c.RepositoryForget, lambda args, _: worktrees().forget(args)),
        ("github.chat.link", "Follow a pull request in a chat", "write", "none", both, c.LinkChange, link),
    )
    described = {"github.worktree.create": "Give this chat its own git worktree: a separate folder and branch of one of the user's repositories, for a pull request or new work. "
                 "Commands then run there by default. Use it when the user asks to work in a worktree or on a branch without touching their own folder.",
                 "github.chat.link": "Link a pull request to this chat, so its sidebar icon, pull-request bar and Auto-fix follow it: "
                 "repo (owner/name) and number. Call it right after you open a pull request for this chat's work in any way other than "
                 "github.changes.publish, or when the user asks this chat to work on an existing one. unlink: true stops following it.",
                 "github.changes.publish": "Commit this chat's folder (path), push its branch and open a pull request, any of the three in that "
                 "order; the pull request is linked to this chat. The user reviews it before it runs. new_branch: true when the folder "
                 "is on its default branch. Vellum writes the commit message and pull-request title when they are empty."}

    def adapter(model, run):
        def call(payload):
            try:
                return run(model.model_validate(payload.get("arguments") or {}), payload)
            except GitHubWorkspaceError as exc:
                raise PluginContributionActionError("GITHUB_OPERATION_FAILED", str(exc)) from None
            except ValueError:
                raise PluginContributionActionError("GITHUB_OPERATION_FAILED", "GitHub could not use those details.") from None
        return call

    return [PluginActionContribution(definition=AppActionDefinition(id=identifier, version="1", owner="github", plugin_id="github", title=title,
                description=described.get(identifier, title + "."), scope="user", access_class=access, confirmation_rule=confirmation, executor_location="server", supports_undo=False,
                idempotent=False, ui_reference="github.workspace", audit_label=identifier, argument_schema=model.model_json_schema(), result_schema={"type": "object"},
                required_permissions=[identifier]), adapter=adapter(model, run), allowed_agents=agents)
            for identifier, title, access, confirmation, agents, model, run in table]
