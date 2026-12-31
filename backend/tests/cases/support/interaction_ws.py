import asyncio

import json


from urllib.parse import urlencode






from app.core.security import create_access_token


from app.main import app






QUIET = 0.3  # how long "nothing (more) arrives" is waited for


class Closed(Exception):
    def __init__(self, code: int):
        super().__init__(code)
        self.code = code


class WSClient:
    """A minimal ASGI websocket client for one connection to the app."""

    def __init__(self, attendance_session_id: int, token: str | None):
        self.path = f"/interaction/{attendance_session_id}/ws"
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
            "path": self.path,
            "raw_path": self.path.encode(),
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

    async def drain(self) -> list[dict]:
        """Every message that arrives until nothing more comes for QUIET seconds."""
        out = []
        while True:
            try:
                msg = await asyncio.wait_for(self._out.get(), QUIET)
            except asyncio.TimeoutError:
                return out
            if msg["type"] == "websocket.close":
                out.append({"__closed__": msg.get("code", 1000)})
            else:
                out.append(json.loads(msg["text"]))

    async def __aexit__(self, *exc) -> None:
        await self._in.put({"type": "websocket.disconnect", "code": 1000})
        await asyncio.wait_for(self._task, 5)


def ws(c, user_id: int, role: str, session_id: int | None = None) -> WSClient:
    return WSClient(session_id or c.session_id, create_access_token(user_id, role))


async def hello(client: WSClient) -> dict:
    msg = await client.recv()
    assert msg["type"] == "connected", msg
    return msg
