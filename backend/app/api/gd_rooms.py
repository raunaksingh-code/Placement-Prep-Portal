"""Shared Group Discussion rooms.

A signed-in user creates a room and shares its link; friends open it on their
own devices and join. Everyone sees and hears each other over WebRTC (this
server only relays the connection set-up messages), while the server keeps
the one shared transcript, runs the clock, and decides when the AI panel
(Aisha, Rohan, Kabir) speaks so every device hears the same discussion.

Rooms live in memory. That suits the single free Render instance this app
runs on; a restart simply closes any open rooms.
"""

import asyncio
import re
import secrets
import time
import uuid
from dataclasses import dataclass, field

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from app.api.ai import GD_AI_FALLBACK, GD_NAMES, _call_gemini, build_gd_turn_prompt
from app.api.deps import get_current_user
from app.core.rate_limit import limit_by_user
from app.core.security import decode_access_token
from app.db.session import SessionLocal
from app.models.user import User

router = APIRouter(prefix="/api/gd-rooms", tags=["gd-rooms"])

MAX_HUMANS = 6
ROOM_TTL_SECONDS = 4 * 60 * 60
POINT_REPLY_DELAY = 2.5  # pause after a human point, in case someone else jumps in
SPEECH_WORDS_PER_SECOND = 2.6  # rough text-to-speech pace, to avoid talking over the AI

SPEAKER_LINE = re.compile(r"^[*_\s]*(" + "|".join(GD_NAMES) + r")[*_\s]*:[*_\s]*(.*)$", re.I)


@dataclass
class Peer:
    id: str
    user_id: int
    name: str
    ws: WebSocket


@dataclass
class Room:
    id: str
    topic: str
    duration_minutes: int
    host_user_id: int
    created_at: float = field(default_factory=time.time)
    status: str = "lobby"  # lobby | live | ended
    started_at: float | None = None
    messages: list[dict] = field(default_factory=list)
    peers: dict[str, Peer] = field(default_factory=dict)
    host_peer_id: str | None = None
    speaking: set[str] = field(default_factory=set)
    ai_task: asyncio.Task | None = None
    ai_generating: bool = False
    ai_rerun: bool = False
    ai_busy_until: float = 0.0
    end_task: asyncio.Task | None = None

    def elapsed(self) -> int:
        return int(time.time() - self.started_at) if self.started_at else 0

    def state(self) -> dict:
        return {
            "id": self.id,
            "topic": self.topic,
            "duration_minutes": self.duration_minutes,
            "status": self.status,
            "started_at": int(self.started_at * 1000) if self.started_at else None,
            "server_now": int(time.time() * 1000),
            "host_peer_id": self.host_peer_id,
            "messages": self.messages,
            "peers": [{"id": p.id, "name": p.name, "user_id": p.user_id} for p in self.peers.values()],
        }


rooms: dict[str, Room] = {}


def _cleanup() -> None:
    now = time.time()
    for rid in [rid for rid, r in rooms.items() if now - r.created_at > ROOM_TTL_SECONDS and not r.peers]:
        rooms.pop(rid, None)


def _display_name(user: User, room: Room) -> str:
    full = (user.full_name or "Participant").strip() or "Participant"
    first = full.split()[0]
    taken = {p.name.lower() for p in room.peers.values() if p.user_id != user.id}
    # A friend called "Rohan" must not be confused with the AI Rohan.
    if first.lower() in {n.lower() for n in GD_NAMES} or first.lower() in taken:
        name = full
        if name.lower() in taken or name.lower() in {n.lower() for n in GD_NAMES}:
            name = f"{first} {len(room.peers) + 1}"
        return name
    return first


def _normalise_ai_reply(text: str) -> str:
    out: list[list[str]] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        m = SPEAKER_LINE.match(line)
        if m:
            out.append([m.group(1).capitalize(), m.group(2)])
        elif out:
            out[-1][1] += " " + line
        # Lines before any AI name (or written for a human) are dropped.
    return "\n".join(f"{n}: {re.sub(r'[*_#]', '', t).strip()}" for n, t in out if t.strip())


async def _send(peer: Peer, payload: dict) -> None:
    try:
        await peer.ws.send_json(payload)
    except Exception:
        pass


async def _broadcast(room: Room, payload: dict, exclude: str | None = None) -> None:
    await asyncio.gather(*(_send(p, payload) for p in list(room.peers.values()) if p.id != exclude))


# --- AI panel -----------------------------------------------------------------

def _transcript(room: Room) -> str:
    lines = []
    for m in room.messages:
        lines.append(m["text"] if m["kind"] == "ai" else f"{m['name']}: {m['text']}")
    return "\n".join(lines)


def _schedule_ai(room: Room, passed: bool, delay: float) -> None:
    if room.status != "live":
        return
    if room.ai_generating:
        # A reply is already being written; take this point into account next.
        room.ai_rerun = True
        return
    if room.ai_task and not room.ai_task.done():
        room.ai_task.cancel()
    room.ai_task = asyncio.create_task(_ai_turn(room, passed, delay))


async def _ai_turn(room: Room, passed: bool, delay: float) -> None:
    try:
        await asyncio.sleep(delay)
        # Don't talk over a human who is mid-sentence (max ~30s wait).
        for _ in range(60):
            if not room.speaking:
                break
            await asyncio.sleep(0.5)
        wait = room.ai_busy_until - time.time()
        if passed and wait > 0:
            await asyncio.sleep(wait)
        if room.status != "live":
            return
        room.ai_generating = True
        room.ai_rerun = False
        humans = sorted({p.name for p in room.peers.values()} | {m["name"] for m in room.messages if m["kind"] == "human"})
        prompt = build_gd_turn_prompt(
            room.topic,
            room.duration_minutes,
            room.elapsed(),
            _transcript(room) or None,
            candidate_passed=passed,
            human_names=humans or ["Participant"],
        )
        reply = await asyncio.to_thread(_call_gemini, prompt, GD_AI_FALLBACK)
        text = _normalise_ai_reply(reply)
        if room.status != "live" or not text:
            return
        msg = {"id": uuid.uuid4().hex[:10], "kind": "ai", "name": "panel", "text": text, "ts": int(time.time() * 1000)}
        room.messages.append(msg)
        room.ai_busy_until = time.time() + len(text.split()) / SPEECH_WORDS_PER_SECOND
        await _broadcast(room, {"type": "message", "message": msg})
    except asyncio.CancelledError:
        pass
    finally:
        was_generating = room.ai_generating
        room.ai_generating = False
        if was_generating and room.ai_rerun and room.status == "live":
            room.ai_rerun = False
            room.ai_task = asyncio.create_task(_ai_turn(room, False, POINT_REPLY_DELAY))


# --- Lifecycle ------------------------------------------------------------------

async def _end_room(room: Room) -> None:
    if room.status == "ended":
        return
    room.status = "ended"
    if room.ai_task and not room.ai_task.done():
        room.ai_task.cancel()
    if room.end_task and room.end_task is not asyncio.current_task() and not room.end_task.done():
        room.end_task.cancel()
    await _broadcast(room, {"type": "ended", "room": room.state()})


async def _end_after(room: Room, seconds: float) -> None:
    try:
        await asyncio.sleep(seconds)
        await _end_room(room)
    except asyncio.CancelledError:
        pass


async def _start_room(room: Room) -> None:
    if room.status != "lobby":
        return
    room.status = "live"
    room.started_at = time.time()
    room.end_task = asyncio.create_task(_end_after(room, room.duration_minutes * 60))
    await _broadcast(room, {"type": "state", "room": room.state()})
    _schedule_ai(room, passed=False, delay=0)


# --- HTTP -----------------------------------------------------------------------

class CreateRoomRequest(BaseModel):
    topic: str = Field(min_length=3, max_length=300)
    duration_minutes: int = Field(default=10, ge=1, le=60)


class RoomInfo(BaseModel):
    id: str
    topic: str
    duration_minutes: int
    status: str
    participants: int
    max_participants: int


def _info(room: Room) -> RoomInfo:
    return RoomInfo(
        id=room.id,
        topic=room.topic,
        duration_minutes=room.duration_minutes,
        status=room.status,
        participants=len(room.peers),
        max_participants=MAX_HUMANS,
    )


@router.post("", response_model=RoomInfo, dependencies=[Depends(limit_by_user("gd-room-create", 20, 3600))])
def create_room(body: CreateRoomRequest, current_user: User = Depends(get_current_user)):
    _cleanup()
    room_id = secrets.token_urlsafe(6).replace("-", "x").replace("_", "y")
    room = Room(id=room_id, topic=body.topic.strip(), duration_minutes=body.duration_minutes, host_user_id=current_user.id)
    rooms[room_id] = room
    return _info(room)


@router.get("/{room_id}", response_model=RoomInfo)
def get_room(room_id: str, current_user: User = Depends(get_current_user)):
    room = rooms.get(room_id)
    if not room:
        raise HTTPException(status_code=404, detail="This GD room doesn't exist or has expired.")
    return _info(room)


# --- WebSocket ------------------------------------------------------------------

def _user_from_token(token: str) -> User | None:
    email = decode_access_token(token) if token else None
    if not email:
        return None
    with SessionLocal() as db:
        user = db.query(User).filter(User.email == email).first()
        if user:
            db.expunge(user)
        return user


@router.websocket("/{room_id}/ws")
async def room_socket(ws: WebSocket, room_id: str):
    await ws.accept()
    # The token comes as the first message rather than in the URL, so it
    # never ends up in proxy or access logs.
    try:
        first = await asyncio.wait_for(ws.receive_json(), timeout=15)
    except Exception:
        await ws.close(code=4401)
        return
    user = await asyncio.to_thread(_user_from_token, str(first.get("token", ""))) if first.get("type") == "auth" else None
    if not user:
        await ws.send_json({"type": "error", "code": "auth", "detail": "Please sign in to join this GD."})
        await ws.close(code=4401)
        return
    room = rooms.get(room_id)
    if not room:
        await ws.send_json({"type": "error", "code": "missing", "detail": "This GD room doesn't exist or has expired."})
        await ws.close(code=4404)
        return
    if room.status == "ended":
        await ws.send_json({"type": "error", "code": "ended", "detail": "This GD has already ended."})
        await ws.close(code=4410)
        return
    if len(room.peers) >= MAX_HUMANS:
        await ws.send_json({"type": "error", "code": "full", "detail": f"This GD room is full ({MAX_HUMANS} people)."})
        await ws.close(code=4429)
        return

    peer = Peer(id=uuid.uuid4().hex[:10], user_id=user.id, name=_display_name(user, room), ws=ws)
    room.peers[peer.id] = peer
    # The creator always gets host controls back when they (re)join; otherwise
    # the first person in an empty room hosts.
    if user.id == room.host_user_id or room.host_peer_id not in room.peers:
        room.host_peer_id = peer.id

    await _send(peer, {"type": "welcome", "peer_id": peer.id, "room": room.state()})
    await _broadcast(room, {"type": "peer-joined", "peer": {"id": peer.id, "name": peer.name, "user_id": peer.user_id}, "host_peer_id": room.host_peer_id}, exclude=peer.id)

    try:
        while True:
            data = await ws.receive_json()
            kind = data.get("type")
            is_host = room.host_peer_id == peer.id

            if kind == "signal":
                target = room.peers.get(str(data.get("to", "")))
                if target:
                    await _send(target, {"type": "signal", "from": peer.id, "data": data.get("data")})

            elif kind == "start" and is_host:
                await _start_room(room)

            elif kind == "point" and room.status == "live":
                text = str(data.get("text", "")).strip()[:1500]
                if text:
                    room.speaking.discard(peer.id)
                    msg = {
                        "id": uuid.uuid4().hex[:10],
                        "kind": "human",
                        "peer_id": peer.id,
                        "user_id": peer.user_id,
                        "name": peer.name,
                        "text": text,
                        "ts": int(time.time() * 1000),
                    }
                    room.messages.append(msg)
                    await _broadcast(room, {"type": "message", "message": msg})
                    _schedule_ai(room, passed=False, delay=POINT_REPLY_DELAY)

            elif kind == "pass" and room.status == "live":
                _schedule_ai(room, passed=True, delay=0.5)

            elif kind == "speaking":
                on = bool(data.get("on"))
                (room.speaking.add if on else room.speaking.discard)(peer.id)
                await _broadcast(room, {"type": "speaking", "peer_id": peer.id, "on": on}, exclude=peer.id)

            elif kind == "end" and is_host:
                await _end_room(room)

            # "ping" and anything unknown: ignore (keeps the socket alive through proxies).
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        room.peers.pop(peer.id, None)
        room.speaking.discard(peer.id)
        if room.host_peer_id == peer.id:
            room.host_peer_id = next(iter(room.peers), None)
        await _broadcast(room, {"type": "peer-left", "peer_id": peer.id, "host_peer_id": room.host_peer_id})
