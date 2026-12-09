"""The MCP SDK entry points Vellum's connectors use, loaded on first call.

Importing ``mcp`` pulls in about 85 modules (pydantic models, jsonschema,
sse-starlette) and costs most of a second at backend start. No connector
talks to a server while the backend boots, so each name here imports the SDK
only when a connector first opens a session. Modules keep binding these names
at import time, so tests can still replace ``module.stdio_client`` and friends.
"""
from __future__ import annotations

from typing import Any


def ClientSession(*args: Any, **kwargs: Any):  # noqa: N802 - mirrors the SDK class name
    from mcp import ClientSession as session_class

    return session_class(*args, **kwargs)


def StdioServerParameters(*args: Any, **kwargs: Any):  # noqa: N802 - mirrors the SDK class name
    from mcp import StdioServerParameters as parameters_class

    return parameters_class(*args, **kwargs)


def stdio_client(*args: Any, **kwargs: Any):
    from mcp.client.stdio import stdio_client as client

    return client(*args, **kwargs)


def streamablehttp_client(*args: Any, **kwargs: Any):
    from mcp.client.streamable_http import streamablehttp_client as client

    return client(*args, **kwargs)
