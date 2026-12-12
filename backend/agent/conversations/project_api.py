"""HTTP for a project's context files, memory and usage (/api/projects/...).

Settings changes (name, instructions, models, notifications...) go through the project.update
App Action like every other UI change; these routes carry what an App Action cannot: file bytes,
the MEMORY.md text and the usage roll-up.
"""
from __future__ import annotations

import asyncio
from typing import Any, Callable

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from agent.conversations.project_workspace import ProjectWorkspace, ProjectWorkspaceError


class LinkBody(BaseModel):
    kind: str = Field(pattern='^(folder|repository)$')
    value: str = Field(min_length=1, max_length=1024)
    name: str = Field(default='', max_length=120)


class MemoryBody(BaseModel):
    text: str = Field(default='', max_length=200_000)


class NoteBody(BaseModel):
    note: str = Field(min_length=1, max_length=2000)


def build_project_router(workspace: Callable[[], ProjectWorkspace]) -> APIRouter:
    router = APIRouter(prefix='/projects', tags=['projects'])

    async def run(fn, *args) -> Any:
        try:
            return await asyncio.to_thread(fn, *args)
        except ProjectWorkspaceError as exc:
            raise HTTPException(status_code=exc.status, detail=str(exc)) from exc

    @router.post('/{project_id}/context/files')
    async def add_files(project_id: str, files: list[UploadFile] = File(...)) -> dict[str, Any]:
        added, project = [], None
        for upload in files:
            data = await upload.read()
            result = await run(workspace().add_file, project_id, upload.filename or 'file', data)
            added.append(result['item'])
            project = result['project']
        return {'added': added, 'project': project}

    @router.post('/{project_id}/context/link')
    async def link(project_id: str, body: LinkBody) -> dict[str, Any]:
        return await run(workspace().link, project_id, body.kind, body.value, body.name)

    @router.delete('/{project_id}/context/{item_id}')
    async def remove(project_id: str, item_id: str) -> dict[str, Any]:
        return await run(workspace().remove, project_id, item_id)

    @router.get('/{project_id}/context/{item_id}/content')
    async def content(project_id: str, item_id: str) -> FileResponse:
        await run(workspace().project, project_id)
        path = workspace().file_path(project_id, item_id)
        if path is None:
            raise HTTPException(status_code=404, detail='File not found.')
        return FileResponse(path, filename=path.name.split('__', 1)[-1])

    @router.get('/{project_id}/memory')
    async def memory(project_id: str) -> dict[str, Any]:
        return await run(workspace().memory, project_id)

    @router.put('/{project_id}/memory')
    async def save_memory(project_id: str, body: MemoryBody) -> dict[str, Any]:
        return await run(workspace().save_memory, project_id, body.text)

    @router.post('/{project_id}/memory/notes')
    async def add_note(project_id: str, body: NoteBody) -> dict[str, Any]:
        return await run(workspace().append_memory, project_id, body.note)

    @router.get('/{project_id}/usage')
    async def usage(project_id: str) -> dict[str, Any]:
        return await run(workspace().usage, project_id)

    return router
