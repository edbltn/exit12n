"""A dev-only FAKE Tales room for the Exit 12N hotspots (never production).

    TALES_NAMESPACE=exit12n:local .venv/bin/python 60-describe-hotspots/20-fake-a-tales-room.py

In the spirit of City Edit's server/tales_fake.py: a separate process that
verifies the signed open-link exactly as Tales does (tales_link.verify with
the fixture key), serves a minimal HTML room (name, the prompt with its stats
lines, a textarea, Finish), and on Finish posts the description back to the
app's API (/api/hotspots/closed). In-memory only; refuses to start unless the
namespace is exit12n:local.
"""
from __future__ import annotations

import html
import os
import sys
from urllib.parse import parse_qsl

import httpx
import uvicorn
from fastapi import FastAPI, Form, Request
from fastapi.responses import HTMLResponse, JSONResponse

import tales_link

if os.environ.get("TALES_NAMESPACE") != "exit12n:local":
    sys.exit("refusing to start: TALES_NAMESPACE must be exit12n:local")

PORT = int(os.environ.get("TALES_FAKE_PORT", "5151"))
APP_API = os.environ.get("EXIT12N_API_URL", "http://127.0.0.1:5112").rstrip("/")
KEYS = {os.environ.get("TALES_LINK_KEY_ID", "fixture-cityedit-20260916"):
        bytes.fromhex(os.environ.get("TALES_LINK_KEY_HEX", "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"))}

app = FastAPI(title="fake Tales room (exit12n local)", docs_url=None, redoc_url=None)
rooms: dict[str, dict] = {}


def room_html(room: dict, done: str | None = None) -> str:
    lines = "".join(f"<p class='prompt-line'>{html.escape(l)}</p>" for l in room["prompt"].split("\n"))
    body = (f"<p class='done'>Thanks. The description is saved: <q>{html.escape(done)}</q></p>" if done else
            f"<form method='post' action='/room/{room['id']}/finish'><textarea name='description' rows='6' required placeholder='Describe what this place needs…'></textarea><br><button>Finish</button></form>")
    return f"""<!doctype html><meta charset='utf-8'><title>{html.escape(room['name'])} · fake Tales</title>
<style>body{{font:16px/1.5 system-ui;max-width:640px;margin:40px auto;padding:0 16px;color:#222}} .badge{{background:#fde68a;padding:2px 8px;border-radius:6px;font-size:12px}} .prompt{{background:#f3f4f6;padding:12px 16px;border-radius:8px}} .prompt-line{{margin:4px 0}} textarea{{width:100%;font:inherit}} .done{{background:#dcfce7;padding:12px;border-radius:8px}}</style>
<span class='badge'>FAKE TALES · exit12n:local · ext {html.escape(room['ext'])} · turn {room['turn']} · {room['voters']} voters, {room['threads']} threads</span>
<h1>{html.escape(room['name'])}</h1>
<div class='prompt' id='prompt'>{lines}</div>
{body}"""


@app.get(tales_link.LINK_PATH, response_class=HTMLResponse, response_model=None)
def open_link(request: Request) -> HTMLResponse | JSONResponse:
    params = dict(parse_qsl(str(request.url.query), keep_blank_values=True))
    ok, reason = tales_link.verify(KEYS, params)
    if not ok:
        return JSONResponse({"error": reason}, status_code=403)
    rid = f"{params['ext']}#{params['turn']}"
    room = rooms.setdefault(rid, {"id": len(rooms) + 1, "ext": params["ext"], "turn": int(params["turn"]), "name": params["name"],
                                  "prompt": params["prompt"], "voters": params["voters"], "threads": params["threads"], "description": None})
    return HTMLResponse(room_html(room, room["description"]))


@app.post("/room/{rid}/finish", response_class=HTMLResponse, response_model=None)
def finish(rid: int, description: str = Form(...)) -> HTMLResponse | JSONResponse:
    room = next((r for r in rooms.values() if r["id"] == rid), None)
    if not room:
        return JSONResponse({"error": "no such room"}, status_code=404)
    room["description"] = description.strip()
    r = httpx.post(f"{APP_API}/api/hotspots/closed", json={"ext": room["ext"], "turn": room["turn"], "description": room["description"]}, timeout=10)
    if r.status_code >= 300:
        return JSONResponse({"error": "app refused the closure", "status": r.status_code, "body": r.text[:200]}, status_code=502)
    return HTMLResponse(room_html(room, room["description"]))


@app.get("/_fake/state")
def state() -> dict:
    return rooms


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=PORT, log_level="warning")
