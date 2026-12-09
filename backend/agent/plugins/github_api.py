"""Local GitHub management API. Provider callbacks reuse account OAuth routing."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from fastapi.responses import HTMLResponse, RedirectResponse

from agent.account_api import trusted_view, local_client, AccountRoute
from agent.contracts import github_workspace as workspace
from agent.contracts.github_connection import GitHubConnectionStatus, GitHubFlowStatus, GitHubMcpCatalog, GitHubMcpOperation, GitHubMcpResult
from agent.plugins.github_connection import GitHubConnectionError, github_service

router = APIRouter(prefix="/plugins/github", tags=["github"], route_class=AccountRoute, dependencies=[Depends(trusted_view)])
oauth_router = APIRouter(prefix="/plugins/github", dependencies=[Depends(local_client)])


@router.get("/status", response_model=GitHubConnectionStatus)
def status():
    return github_service().status()


@router.get("/oauth/status", response_model=GitHubFlowStatus)
def oauth_status(flow_id: str):
    try:
        return github_service().flow_status(flow_id)
    except GitHubConnectionError as exc:
        raise HTTPException(400, str(exc)) from None


@router.get("/mcp/tools", response_model=GitHubMcpCatalog)
def tools(refresh: bool = False):
    try:
        return GitHubMcpCatalog(tools=github_service().catalog(refresh=refresh))
    except Exception:
        raise HTTPException(400, "GitHub's official catalog is unavailable. Verify the connection and organization access.") from None


@router.post("/mcp/read", response_model=GitHubMcpResult)
def read(operation: GitHubMcpOperation):
    from agent.plugins.github_mcp import GitHubMcpAdapter
    try:
        return GitHubMcpResult(tool_name=operation.tool_name, result=GitHubMcpAdapter().read(operation))
    except GitHubConnectionError as exc:
        raise HTTPException(400, str(exc)) from None
    except Exception:
        raise HTTPException(400, "GitHub could not complete this read. Verify the connection and tool arguments.") from None


def _workspace(call):
    from agent.plugins.github_workspace import GitHubWorkspaceError
    try:
        return call()
    except GitHubWorkspaceError as exc:
        raise HTTPException(400, str(exc)) from None


@router.get("/workspace/items", response_model=workspace.GitHubItemList)
def workspace_items(kind: Literal["pull", "issue"] = "pull", scope: Literal["involved", "mine", "review", "assigned", "mentioned", "all"] = "all",
                    state: Literal["open", "closed", "merged", "all"] = "open", repo: str = "", q: str = "", cursor: str = "",
                    sort: Literal["updated", "created", "oldest"] = "updated", draft: Literal["", "only", "hide"] = "",
                    review: Literal["", "approved", "changes", "required", "none"] = "", checks: Literal["", "passing", "failing", "pending"] = ""):
    """Pull requests or issues of the user's own projects."""
    from agent.plugins.git_projects import projects
    from agent.plugins.github_workspace import github_workspace

    def read():
        repos = [repo] if repo else projects().repos()[:40]
        if not repos:
            return workspace.GitHubItemList()
        return github_workspace().items(kind, scope=scope, state=state, repos=repos, q=q, sort=sort, draft=draft, review=review, checks=checks, cursor=cursor)
    return _workspace(read)


@router.get("/workspace/projects", response_model=workspace.ProjectList)
def workspace_projects():
    from agent.plugins.git_projects import projects
    return _workspace(projects().all)


@router.get("/workspace/found-projects", response_model=workspace.FoundProjects)
def workspace_found_projects():
    """Find my projects (first-run setup): folders from the user's Claude Code and Codex session history."""
    from agent.plugins.git_projects import projects
    return _workspace(projects().found)


@router.get("/workspace/folders", response_model=workspace.FolderList)
def workspace_folders(path: str = ""):
    from agent.plugins.git_projects import projects
    return _workspace(lambda: projects().folders(path))


@router.get("/workspace/details", response_model=workspace.ChatDetails)
def workspace_details(conversation_id: str):
    from agent.plugins.git_projects import projects
    return _workspace(lambda: projects().details(conversation_id))


@router.get("/workspace/instructions")
def workspace_instructions(conversation_id: str = "", model: str = ""):
    """The instruction files the app answering this chat reads, for the Activity panel."""
    from agent.plugins import chat_instructions
    return chat_instructions.instructions(conversation_id, model)


class InstructionsSave(BaseModel):
    conversation_id: str = ""
    model: str = ""
    scope: Literal["project", "local", "personal"]
    text: str = ""


@router.post("/workspace/instructions")
def workspace_instructions_save(body: InstructionsSave):
    from agent.plugins import chat_instructions
    try:
        return chat_instructions.save(body.conversation_id, body.model, body.scope, body.text)
    except (chat_instructions.InstructionsError, OSError) as exc:
        raise HTTPException(400, str(exc) if isinstance(exc, chat_instructions.InstructionsError) else "Couldn't save the instructions.") from None


@router.post("/workspace/instructions/draft")
def workspace_instructions_draft(body: InstructionsSave):
    """A first draft of an instruction file, written by Vellum's model from the project (or, for personal, from memory)."""
    from agent.plugins import chat_instructions
    try:
        return {"text": chat_instructions.draft(body.conversation_id, body.model, body.scope)}
    except chat_instructions.InstructionsError as exc:
        raise HTTPException(400, str(exc)) from None
    except Exception:  # noqa: BLE001 - the model being unreachable is said in one word, as elsewhere
        raise HTTPException(503, "Unreachable.") from None


@router.get("/workspace/changed", response_model=workspace.ChangedFiles)
def workspace_changed(path: str):
    from agent.plugins.git_projects import projects
    return _workspace(lambda: projects().changed(path))


@router.get("/workspace/branches", response_model=workspace.BranchMenu)
def workspace_branch_menu(path: str):
    from agent.plugins.git_projects import projects
    return _workspace(lambda: projects().branches(path))


@router.get("/workspace/repositories", response_model=workspace.GitHubRepositories)
def workspace_repositories(q: str = ""):
    from agent.plugins.github_workspace import github_workspace
    return _workspace(lambda: workspace.GitHubRepositories(repositories=github_workspace().repositories(q)))


@router.get("/workspace/repo-branches", response_model=workspace.GitHubBranches)
def workspace_repo_branches(repo: str):
    from agent.plugins.github_workspace import github_workspace
    return _workspace(lambda: github_workspace().branches_of(repo))


@router.get("/workspace/pulls/{owner}/{name}/{number}", response_model=workspace.GitHubDetail)
def workspace_pull(owner: str, name: str, number: int):
    from agent.plugins.github_workspace import github_workspace
    return _workspace(lambda: github_workspace().pull(f"{owner}/{name}", number))


@router.get("/workspace/pulls/{owner}/{name}/{number}/files", response_model=workspace.GitHubFiles)
def workspace_files(owner: str, name: str, number: int):
    from agent.plugins.github_workspace import github_workspace
    return _workspace(lambda: github_workspace().files(f"{owner}/{name}", number))


@router.get("/workspace/issues/{owner}/{name}/{number}", response_model=workspace.GitHubDetail)
def workspace_issue(owner: str, name: str, number: int):
    from agent.plugins.github_workspace import github_workspace
    return _workspace(lambda: github_workspace().issue(f"{owner}/{name}", number))


@router.get("/workspace/logs/{owner}/{name}/{job_id}", response_model=workspace.GitHubLog)
def workspace_log(owner: str, name: str, job_id: int):
    from agent.plugins.github_workspace import github_workspace
    return _workspace(lambda: github_workspace().log(f"{owner}/{name}", job_id))


@router.get("/workspace/prompt", response_model=workspace.PromptText)
def workspace_prompt(kind: workspace.PromptKind, repo: str = "", number: int = 0, conversation_id: str = ""):
    from agent.plugins.github_autofix import chat_pulls
    return _workspace(lambda: workspace.PromptText(prompt=chat_pulls.prompt(kind, repo, number, conversation_id)))


@router.get("/workspace/links", response_model=workspace.ChatLinks)
def workspace_links():
    from agent.plugins.github_autofix import chat_pulls
    return _workspace(chat_pulls.links)


@router.get("/workspace/chat-pulls", response_model=workspace.ChatPullList)
def workspace_chat_pulls():
    from agent.plugins.github_autofix import chat_pulls
    return _workspace(chat_pulls.pulls)


@router.get("/workspace/chat", response_model=workspace.ChatStatus)
def workspace_chat(conversation_id: str, repo: str = "", number: int = 0):
    from agent.plugins.github_autofix import chat_pulls
    return _workspace(lambda: chat_pulls.status(conversation_id, repo, number))


@router.post("/workspace/auto-fix/claim", response_model=workspace.AutoFixEvents)
def workspace_claim(request: workspace.ClaimRequest):
    """Hands each new problem to the app once, so two windows never both act on it."""
    from agent.plugins.github_autofix import chat_pulls
    return _workspace(lambda: chat_pulls.claim(request.busy))


@router.get("/workspace/worktrees", response_model=workspace.WorktreeList)
def workspace_worktrees():
    from agent.plugins.git_worktrees import worktrees
    return _workspace(worktrees().all)


@router.get("/workspace/worktrees/found", response_model=workspace.FoundRepositories)
def workspace_found():
    from agent.plugins.git_worktrees import worktrees
    return _workspace(lambda: workspace.FoundRepositories(found=worktrees().found()))


@router.get("/workspace/worktrees/branches", response_model=workspace.BranchList)
def workspace_branches(path: str):
    from agent.plugins.git_worktrees import worktrees
    return _workspace(lambda: worktrees().branches(path))


@router.get("/workspace/worktrees/diff", response_model=workspace.GitHubFiles)
def workspace_diff(path: str, uncommitted: bool = False):
    from agent.plugins.git_worktrees import worktrees
    return _workspace(lambda: worktrees().diff(path, uncommitted))


@router.get("/workspace/worktrees/commits", response_model=workspace.FolderCommits)
def workspace_commits(path: str):
    from agent.plugins.git_worktrees import worktrees
    return _workspace(lambda: worktrees().commits(path))


@router.get("/workspace/worktrees/commit", response_model=workspace.GitHubFiles)
def workspace_commit(path: str, sha: str):
    from agent.plugins.git_worktrees import worktrees
    return _workspace(lambda: worktrees().commit_diff(path, sha))


@router.get("/workspace/chat-turns", response_model=workspace.ChatTurns)
def workspace_chat_turns(conversation_id: str):
    from agent.cli_engines import turn_changes
    return _workspace(lambda: turn_changes.turns(conversation_id))


@router.get("/workspace/chat-turn", response_model=workspace.GitHubFiles)
def workspace_chat_turn(conversation_id: str, number: int):
    from agent.cli_engines import turn_changes
    return _workspace(lambda: turn_changes.turn(conversation_id, number))


@oauth_router.get("/oauth/return")
def oauth_return(flow_id: str):
    from html import escape
    import secrets
    from urllib.parse import urlsplit
    headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"}
    try:
        service = github_service()
        with service.lock:
            flow = service.flow_status(flow_id)
            destination = service.return_url(flow_id)
            popup = service.flows[flow_id].get("popup", True)
    except GitHubConnectionError:
        return HTMLResponse("<h1>GitHub sign-in expired</h1><p>Return to Vellum and connect again.</p>", status_code=400, headers=headers)
    if flow.status != "pending":
        if not popup:
            return RedirectResponse(destination, status_code=303, headers=headers)
        nonce = secrets.token_urlsafe(24)
        origin = urlsplit(destination)
        target_origin = origin.scheme + "://" + origin.netloc
        # Keep request-derived values out of JavaScript source. HTML-escaped
        # attributes are inert data, read by this fixed script without evaluation.
        script = """(()=>{try{if(window.opener&&!window.opener.closed){
const data=document.body.dataset;
window.opener.postMessage({type:"vellum:github:oauth",flow_id:data.flowId},data.targetOrigin);
window.opener.focus();}}catch{}window.close();})();"""
        headers["Content-Security-Policy"] = f"default-src 'none'; script-src 'nonce-{nonce}'; frame-ancestors 'none'; base-uri 'none'"
        title = "GitHub connected" if flow.status == "connected" else "GitHub sign-in finished"
        return HTMLResponse('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
            f'<title>{title}</title><body data-flow-id="{escape(flow_id, quote=True)}" data-target-origin="{escape(target_origin, quote=True)}">'
            f'<h1>{title}</h1><p>{escape(flow.message)}</p>'
            '<p>This sign-in window can close. Continue in your original Vellum window.</p>'
            f'<p><a href="{escape(destination, quote=True)}" target="_blank" rel="noopener noreferrer">Open Vellum</a></p>'
            f'<script nonce="{nonce}">{script}</script></body></html>', headers=headers)
    headers["Refresh"] = "1"
    link_target = ' target="_blank" rel="noopener noreferrer"' if popup else ''
    return HTMLResponse('<!doctype html><meta name="viewport" content="width=device-width"><title>Connecting GitHub</title>'
        '<h1>Connecting GitHub to Vellum…</h1><p>Verifying the account and official MCP access.</p>'
        f'<p><a href="{escape(destination, quote=True)}"{link_target}>Return to Vellum</a></p>', headers=headers)


@oauth_router.get("/oauth/open")
def oauth_open(flow_id: str):
    """Navigate a desktop-owned auth window into an existing, validated flow."""
    headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
    try:
        service = github_service()
        with service.lock:
            flow = service.flow_status(flow_id)
            if flow.status != "pending":
                return RedirectResponse("/api/plugins/github/oauth/return?flow_id=" + flow_id, status_code=303, headers=headers)
            destination = service.flows[flow_id]["authorization_url"]
        return RedirectResponse(destination, status_code=303, headers=headers)
    except GitHubConnectionError:
        return HTMLResponse("<h1>GitHub sign-in expired</h1><p>Return to Vellum and connect again.</p>", status_code=400, headers=headers)
