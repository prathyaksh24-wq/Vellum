"""HTTP for Settings, Providers, and the MCP endpoint an account's app calls Vellum's tools on. Changes are App Actions (agent/app_actions/ai_accounts.py); the one write here
is a sensitive variable's value, which must not pass through an action receipt."""
from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from agent.cli_engines import accounts, acp_registry, vellum_tools
from agent.contracts.ai_providers import AccountInstance, ProvidersView, RegistryView

router = APIRouter(prefix="/ai-providers", tags=["ai-providers"])


@router.get("", response_model=ProvidersView)
async def providers() -> ProvidersView:
    return await asyncio.to_thread(accounts.view)


@router.get("/registry", response_model=RegistryView)
async def registry(fresh: bool = Query(default=False)) -> RegistryView:
    def read() -> RegistryView:
        added = {str((r.get("agent") or {}).get("id") or "") for r in accounts.records().values()} - {""}
        rows, error = acp_registry.listing(added, fresh=fresh)
        return RegistryView(agents=rows, source=acp_registry.URL, error=error)
    return await asyncio.to_thread(read)


class SecretValue(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80)
    value: str = Field(max_length=8000)


@router.post("/{instance_id}/secret", response_model=AccountInstance)
async def secret(instance_id: str, payload: SecretValue) -> AccountInstance:
    try:
        return await asyncio.to_thread(accounts.set_secret, instance_id, payload.name, payload.value)
    except accounts.AccountError as exc:
        raise HTTPException(status_code=400, detail={"code": "PROVIDER_FAILED", "message": str(exc)}) from exc


@router.post("/tools")
async def tools(request: Request, authorization: str | None = Header(default=None)) -> Response:
    """MCP (streamable HTTP, plain JSON answers). The token is the one made for the reply being written."""
    session = vellum_tools.session_for(authorization)
    if session is None:
        raise HTTPException(status_code=401, detail="Unknown token.")
    try:
        message: Any = await request.json()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Not JSON.") from exc
    if not isinstance(message, dict):
        raise HTTPException(status_code=400, detail="One message at a time.")
    from fastapi.responses import JSONResponse
    answer = await vellum_tools.handle(session, message)
    return Response(status_code=202) if answer is None else JSONResponse(answer)


@router.get("/tools")
async def tools_stream() -> Response:
    return Response(status_code=405)  # Vellum pushes nothing to the app between calls
