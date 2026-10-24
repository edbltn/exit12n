"""A Tales description room per hotspot.

The client posts the hotspot's summary (plain numbers from 50-find-hotspots);
this module turns it into the templated prompt (place_summary, PRD 0013), signs
a City Edit style open-link (tales_link), remembers the turn, and later takes
the finished description back from the room. Rooms are only ever opened on a
LOCAL Tales (TALES_BASE_URL) or on 20-fake-a-tales-room.py; without TALES_BASE_URL
(production) the step is off: /api/hotspots/tales says so and no room is opened.
The signing key is the published fixture key unless TALES_LINK_KEY_HEX overrides it.
"""
from __future__ import annotations

import datetime as dt
import os
import time

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

import place_summary
import tales_link

TALES_BASE_URL = os.environ.get("TALES_BASE_URL", "").rstrip("/")
KEY_ID = os.environ.get("TALES_LINK_KEY_ID", "fixture-cityedit-20260916")
KEY = bytes.fromhex(os.environ.get("TALES_LINK_KEY_HEX", "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"))
ENV = os.environ.get("EXIT12N_ENV", "local")
FIRST_TURN = "Suggest a detailed description for this hotspot."
REWRITE_TURN = "Suggest a rewrite of the description for this hotspot."

router = APIRouter(prefix="/api/hotspots")


class DescriptionOut(BaseModel):
    """A hotspot's description row (00-describe-hotspots.ts parses it with zod)."""
    hotspot_id: str
    turn: int
    room_url: str
    prompt: str
    name: str
    description: str | None
    opened_at: int
    closed_at: int | None


class TypeRow(BaseModel):
    typeId: str
    label: str
    submissions: int = 0
    people: int = 0
    support: int = 0
    oppose: int = 0


class HotspotSummaryIn(BaseModel):
    hotspotId: str = Field(min_length=4, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    kind: str
    rank: int
    people: int = Field(ge=0)
    support: int = Field(ge=0)
    oppose: int = Field(ge=0)
    both: int = Field(default=0, ge=0)   # people with some for and some against; support + oppose + both = people
    submissionsHere: int = Field(ge=0)
    submissionsInArea: int = Field(ge=0)
    types: list[TypeRow]
    otherTypes: list[tuple[str, int]] | None = None  # (label, people) after the leading type; built from types[1:] when absent
    placeName: str = Field(default="", max_length=120)


def summary_for(s: HotspotSummaryIn) -> place_summary.PlaceSummary:
    """The hotspot's numbers in place_summary's shape, one-to-one (50-find-hotspots README, "For the lead").
    People, never vote sums; support + oppose + both = people, so nobody is "neither"."""
    if s.support + s.oppose + s.both > s.people:
        raise HTTPException(422, "support + oppose + both exceeds people")
    others = s.otherTypes if s.otherTypes is not None else [(t.label, t.people) for t in s.types[1:] if t.people > 0]
    return place_summary.PlaceSummary(
        as_of=dt.date.today(), voters=s.people, support=s.support, oppose=s.oppose, both=s.both,
        blocks_total=None, blocks_voted=None, other_types=others, assets=None, lanes=None)


def room_name(s: HotspotSummaryIn) -> str:
    """Rank first, then the leading type, then the place: Tales caps names at NAME_MAX (60)."""
    head = s.types[0].label if s.types else ("Line" if s.kind == "line" else "Point")
    where = f" near {s.placeName}" if s.placeName else ""
    return f"#{s.rank} {head}{where}"[:tales_link.NAME_MAX].strip()


def prompt_for(s: HotspotSummaryIn, turn: int, has_description: bool = False) -> str:
    """A rewrite is only asked for once a description exists; a stale, never-finished room gets the first ask again."""
    ask = REWRITE_TURN if (turn > 1 and has_description) else FIRST_TURN
    lines = [ask] + place_summary.summary_lines(summary_for(s))
    lines.append(f"{s.submissionsHere} of {s.submissionsInArea} drawings in this area belong to this hotspot.")
    text = "\n".join(lines)
    if len(text) > tales_link.PROMPT_MAX:
        raise HTTPException(422, "prompt too long")
    return text


def tales_enabled() -> bool:
    return bool(TALES_BASE_URL)


@router.get("/tales")
def tales() -> dict:
    """Whether this API opens Tales rooms (the browser hides the description link when it does not)."""
    return {"enabled": tales_enabled()}


@router.post("/{hotspot_id}/describe", response_model=DescriptionOut)
def open_description(hotspot_id: str, s: HotspotSummaryIn, request: Request) -> dict:
    if not tales_enabled():
        raise HTTPException(404, "Tales is off here")
    if s.hotspotId != hotspot_id:
        raise HTTPException(400, "hotspot id mismatch")
    store = request.app.state.store
    row = store.description(hotspot_id)
    if row and row["closed_at"] is None and time.time() * 1000 - row["opened_at"] < tales_link.LINK_MAX_AGE_SECONDS * 1000:
        return row  # the open turn's link: a fresh snapshot per turn, never changed during one
    turn = (row["turn"] + 1) if row else 1
    prompt = prompt_for(s, turn, has_description=bool(row and row["description"]))
    name = room_name(s)
    # `after` (the previous room's id) stays empty: the fake room has no ids and a real Tales
    # chains turns by ext + turn on its own.
    url, params = tales_link.build_link(
        origin=TALES_BASE_URL, key=KEY, key_id=KEY_ID, ext=tales_link.external_id(f"exit12n-{ENV}", hotspot_id),
        turn=turn, prompt=prompt, name=name, votes=max(1, s.people))
    return store.save_description({"hotspot_id": hotspot_id, "turn": turn, "room_url": url, "prompt": prompt, "name": params["name"],
                                   "description": row["description"] if row else None, "opened_at": int(time.time() * 1000)})


@router.get("/{hotspot_id}/description", response_model=DescriptionOut)
def get_description(hotspot_id: str, request: Request) -> Response | dict:
    row = request.app.state.store.description(hotspot_id)
    if not row:
        return Response(status_code=204)  # nothing yet: not an error, so the browser console stays clean
    return row


class ClosedIn(BaseModel):
    ext: str
    turn: int
    description: str = Field(min_length=1, max_length=4000)


@router.post("/closed")
def turn_closed(c: ClosedIn, request: Request) -> dict:
    """The room's winner comes back (tales_fake_room posts it; a real Tales would sign a turn.closed event)."""
    prefix = f"city-edit:exit12n-{ENV}:"
    if not c.ext.startswith(prefix):
        raise HTTPException(400, "not our ext")
    hotspot_id = c.ext[len(prefix):].split(".g")[0]
    store = request.app.state.store
    row = store.description(hotspot_id)
    if not row:
        raise HTTPException(404, "unknown hotspot")
    if row["turn"] != c.turn:
        raise HTTPException(409, "turn mismatch")
    store.close_description(hotspot_id, c.turn, c.description.strip(), int(time.time() * 1000))
    return {"hotspotId": hotspot_id, "turn": c.turn, "description": c.description.strip()}
