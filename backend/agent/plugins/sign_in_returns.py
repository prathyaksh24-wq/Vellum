"""Tell the desktop app which browser sign-ins have come back to Vellum.

A provider ends its sign-in in the system browser, on one of Vellum's loopback
callbacks. The desktop app knows the one-use ``state`` of the sign-in it opened, so it
asks whether that state has arrived and then brings its own window to the front.
Only hashes are kept, in memory, and only once the callback has been fully handled.
"""
from collections import OrderedDict
from hashlib import sha256
import re
from urllib.parse import parse_qs

from fastapi import APIRouter, Depends, Query

from agent.account_api import local_client

CALLBACK = re.compile(r"/|/api/accounts/callback/\w+|/api/voice/speech/sign-in/callback|/api/(?:plugins/[\w-]+|x)/oauth/callback(?:/\w+)?")
_returned: OrderedDict[str, None] = OrderedDict()


def mark_returned(state: str) -> None:
    if 20 <= len(state) <= 500:
        _returned[sha256(state.encode()).hexdigest()] = None
        while len(_returned) > 64:
            _returned.popitem(last=False)


class SignInReturnMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        state = ""
        if scope["type"] == "http" and scope["method"] == "GET" and scope.get("query_string") and CALLBACK.fullmatch(scope["path"]):
            state = parse_qs(scope["query_string"].decode("latin-1")).get("state", [""])[0]
        try:
            await self.app(scope, receive, send)
        finally:
            if state:
                mark_returned(state)


router = APIRouter(prefix="/plugins/sign-in", tags=["plugins"], dependencies=[Depends(local_client)])


@router.get("/returned")
def returned(key: str = Query(pattern=r"^[0-9a-f]{64}$")) -> dict[str, bool]:
    """``key`` is the SHA-256 of the sign-in's state, so the state itself stays out of URLs and logs."""
    return {"returned": key in _returned}
