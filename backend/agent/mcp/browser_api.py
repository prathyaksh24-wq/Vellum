"""Read-only view of the canonical browser session; mutations are App Actions."""
import asyncio
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Query, Response, WebSocket, WebSocketDisconnect
from agent.contracts.browser import BrowserFrame, BrowserStatus, BrowserAddressSuggestions, BrowserSettingsView, BrowserDesktopConfiguration
from agent.mcp.browser_runtime import browser_session
from agent.mcp.browser_suggestions import search_completions

router = APIRouter(prefix="/browser", tags=["browser"])


@router.get('/desktop-config', response_model=BrowserDesktopConfiguration)
def desktop_configuration(response: Response):
    from pathlib import Path
    from agent.config import _resolve_against_repo
    response.headers['Cache-Control'] = 'no-store'
    return BrowserDesktopConfiguration(workspace_root=str(_resolve_against_repo(Path('.')).resolve()))


@router.get("/settings", response_model=BrowserSettingsView)
def settings(response: Response):
    response.headers["Cache-Control"] = "no-store"
    try:
        return browser_session("settings")
    except Exception:
        raise HTTPException(503, "Browser settings are unavailable. Retry shortly.") from None


@router.get("/suggestions", response_model=BrowserAddressSuggestions)
def suggestions(response: Response, q: str = Query(default="", max_length=256)):
    response.headers["Cache-Control"] = "no-store"
    try:
        result, preferences = browser_session("suggestions", {"query": q, "with_preferences":True})
        queries, status = search_completions(q, preferences)
        return result.model_copy(update={"queries":queries, "search_engine":preferences.search_engine, "suggestion_status":status})
    except Exception:
        return BrowserAddressSuggestions()


@router.get("/status", response_model=BrowserStatus)
def status(response: Response, chat: str = Query(default="", max_length=200)):
    response.headers["Cache-Control"] = "no-store"
    try:
        # chat: the chat the person has open. Its tabs (and the person's own) are listed, not other chats'.
        return browser_session("status", {"chat": chat} if chat else None)
    except Exception:
        raise HTTPException(503, "Browser status is unavailable. Retry shortly.") from None


@router.get("/step-previews/{name}")
def step_preview(name: str):
    """Pictures of pages after agent browser steps, shown on chat steps."""
    import re
    from pathlib import Path
    from fastapi.responses import FileResponse
    from agent.config import _resolve_against_repo
    if not re.fullmatch(r"[a-f0-9]{32}\.jpg", name):
        raise HTTPException(404, "Preview not found.")
    path = _resolve_against_repo(Path("data/browser-session/step-previews")) / name
    if not path.is_file():
        raise HTTPException(404, "Preview not found.")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/frame", response_model=BrowserFrame)
def frame(response: Response):
    response.headers["Cache-Control"] = "no-store"
    try:
        return browser_session("frame")
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from exc
    except Exception:
        raise HTTPException(503, "Browser view is unavailable. Refresh or reopen the session.") from None


def local_preview_origin(origin: str | None) -> bool:
    """A remote webpage must not read the user's local browser feed."""
    try:
        parsed = urlsplit(origin or "")
        return (parsed.scheme in {"http", "https"} and parsed.hostname in {"localhost", "127.0.0.1", "::1"}
                and not parsed.username and not parsed.password and parsed.path in {"", "/"}
                and not parsed.query and not parsed.fragment)
    except ValueError:
        return False


@router.websocket("/stream")
async def stream(socket: WebSocket):
    if not local_preview_origin(socket.headers.get("origin")):
        await socket.close(code=1008)
        return
    await socket.accept()
    async def publish():
        previous = None
        while True:
            try:
                next_frame = await asyncio.to_thread(browser_session, "frame")
                if next_frame != previous:
                    await socket.send_json(next_frame.model_dump())
                    previous = next_frame
            except ValueError as error:
                if 'rendered natively' in str(error):
                    await socket.close(code=1003,reason='This desktop browser has no stream.')
                    return
                previous = None
            except Exception:
                await socket.send_json({"error":"The live view disconnected. Reopen the browser session."})
                return
            await asyncio.sleep(.04)
    # Receive solely to observe disconnect promptly, even on an idle page.
    # All input/mutations still enter the canonical App Action path.
    async def disconnected():
        while True:
            await socket.receive_text()
    tasks = {asyncio.create_task(publish()), asyncio.create_task(disconnected())}
    try:
        done, _pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
