"""The live game's websocket (FR-610, NFR-44) — S48.

Every message is `{"type": "state", ...}`: the viewer's own state (`state.Snapshot`), once on connecting and
again after the commit of every change they can see. Everyone gets the changes of phase; a student's join or
answer goes to the lecturer and to that student only. Nothing has to be replayed: a state is complete, so a
client that lost its connection just connects again (NFR-56).

A state is read and sent inside its game's lock, so a socket never gets an older state after a newer one. A
socket that fails or stalls is closed, so its client reconnects. The hub lives in the API process (one
uvicorn worker, as for the other hubs).
"""
from __future__ import annotations

import asyncio
from collections.abc import Iterable
from dataclasses import dataclass, field

from fastapi import WebSocket, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal, after_commit
from app.services.game import state

SEND_TIMEOUT_SECONDS = 2.0


@dataclass(eq=False)
class Conn:
    ws: WebSocket
    student_id: int | None          # students.id; None = a lecturer of the course


@dataclass
class Room:
    conns: set[Conn] = field(default_factory=set)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


rooms: dict[int, Room] = {}         # by game id; only while someone is connected


def add(game_id: int, conn: Conn) -> None:
    rooms.setdefault(game_id, Room()).conns.add(conn)


def remove(game_id: int, conn: Conn) -> None:
    room = rooms.get(game_id)
    if room is not None:
        room.conns.discard(conn)
        if not room.conns:
            del rooms[game_id]


async def _drop(game_id: int, conn: Conn) -> None:
    remove(game_id, conn)
    try:
        await asyncio.wait_for(conn.ws.close(code=status.WS_1011_INTERNAL_ERROR), SEND_TIMEOUT_SECONDS)
    except Exception:       # it is gone already
        pass


async def _send(game_id: int, conn: Conn, snapshot: state.Snapshot) -> None:
    out = snapshot.lecturer() if conn.student_id is None else snapshot.student(conn.student_id)
    try:
        await asyncio.wait_for(conn.ws.send_json({"type": "state", **out.model_dump(mode="json")}),
                               SEND_TIMEOUT_SECONDS)
    except Exception:
        await _drop(game_id, conn)


async def send(game_id: int, *, student_ids: Iterable[int] | None = None, only: Conn | None = None) -> None:
    """Send the game's state now: to everyone, to the lecturers and these students, or to one socket."""
    room = rooms.get(game_id)
    if room is None:
        return
    async with room.lock:
        wanted = None if student_ids is None else {None, *student_ids}
        conns = [c for c in room.conns
                 if (c is only if only is not None else wanted is None or c.student_id in wanted)]
        if not conns:
            return
        async with AsyncSessionLocal() as db:
            snapshot = await state.load(db, game_id)
        if snapshot is not None:
            await asyncio.gather(*(_send(game_id, c, snapshot) for c in conns))


def changed(db: AsyncSession, game_id: int, student_id: int | None = None) -> None:
    """After `db` commits, send the game's state: to everyone, or (one student's join or answer) to the
    lecturers and that student."""
    async def _after() -> None:
        await send(game_id, student_ids=None if student_id is None else (student_id,))

    after_commit(db, _after)
