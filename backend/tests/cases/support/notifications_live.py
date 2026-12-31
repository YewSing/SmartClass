import asyncio

import json


from urllib.parse import urlencode






from app.core.security import create_access_token


from app.main import app





QUIET = 0.3  # how long "nothing arrives" is waited for


class Closed(Exception):
    def __init__(self, code: int):
        super().__init__(code)
        self.code = code


class WSClient:
    """A minimal ASGI websocket client for one connection to the app."""

    def __init__(self, token: str | None):
        self.query = urlencode({"token": token}) if token is not None else ""
        self._in: asyncio.Queue = asyncio.Queue()
        self._out: asyncio.Queue = asyncio.Queue()
        self._task: asyncio.Task | None = None

    async def __aenter__(self) -> "WSClient":
        scope = {
            "type": "websocket",
            "asgi": {"version": "3.0"},
            "scheme": "ws",
            "http_version": "1.1",
            "path": "/notifications/ws",
            "raw_path": b"/notifications/ws",
            "root_path": "",
            "query_string": self.query.encode(),
            "headers": [(b"host", b"test")],
            "client": ("127.0.0.1", 50000),
            "server": ("test", 80),
            "subprotocols": [],
        }
        self._task = asyncio.create_task(app(scope, self._in.get, self._out.put))
        await self._in.put({"type": "websocket.connect"})
        first = await asyncio.wait_for(self._out.get(), 5)
        assert first["type"] == "websocket.accept", first
        return self

    async def recv(self, timeout: float = 5) -> dict:
        msg = await asyncio.wait_for(self._out.get(), timeout)
        if msg["type"] == "websocket.close":
            raise Closed(msg.get("code", 1000))
        assert msg["type"] == "websocket.send", msg
        return json.loads(msg["text"])

    async def nothing(self) -> bool:
        """True if no message arrives within QUIET seconds."""
        try:
            await asyncio.wait_for(self._out.get(), QUIET)
        except asyncio.TimeoutError:
            return True
        return False

    async def __aexit__(self, *exc) -> None:
        await self._in.put({"type": "websocket.disconnect", "code": 1000})
        await asyncio.wait_for(self._task, 5)


def ws(user_id: int, role: str) -> WSClient:
    return WSClient(create_access_token(user_id, role))


async def connected(c: WSClient) -> int:
    msg = await c.recv()
    assert msg["type"] == "connected"
    return msg["unread_count"]
