"""Check the camera against the frame, and fit it: project what the city has surveyed (the roadbed, sidewalk and median
edges of the planimetrics, the existing Pollinator Meadow's fence, tree trunks) into a Street View frame, and find the
small shift of the pano's position (and of the eye height) that lays those edges on the frame's own edges.

A Google car pano's GPS fix can be off by a metre or two across the road: in round 2 the ramp's roadbed landed about
1.5 m right of the pavement in view 2, so everything placed from the map was off by as much. The fit scores a pose by
the image gradient under the projected road edges within 80 m (strong where pavement meets curb or verge) and tries
offsets on a 0.25 m grid across and along the view and eye heights from 2.0 to 3.0 m; the best is saved per pano in
panos.json as dx, dy (metres east and north) and eye, with the overlay before and after as the evidence.
"""
from __future__ import annotations

import math

import numpy as np
from aim_the_camera import Cam, clip_line, densify
from PIL import Image, ImageDraw, ImageFilter
from read_the_site import existing_meadow, planimetrics, site

EDGE_COLORS = {"roadbed": (255, 0, 0), "sidewalk": (0, 255, 255), "median": (255, 160, 0)}


def surveyed_edges(cam: Cam, maxdist: float = 80.0, kinds=("roadbed",)) -> list[np.ndarray]:
    """Ground polylines (x, y) of the planimetric edges near the camera, densified to 0.5 m."""
    out = []
    for poly in planimetrics() or []:
        if poly["kind"] not in kinds:
            continue
        for ring in poly["rings"]:
            r = np.asarray(ring, float)
            if np.min(np.hypot(r[:, 0] - cam.x, r[:, 1] - cam.y)) > maxdist:
                continue
            pts = densify(r, 0.5)
            keep = np.hypot(pts[:, 0] - cam.x, pts[:, 1] - cam.y) < maxdist
            # split where the ring leaves the radius
            idx = np.nonzero(keep)[0]
            if len(idx) < 2:
                continue
            breaks = np.nonzero(np.diff(idx) > 1)[0]
            for part in np.split(idx, breaks + 1):
                if len(part) > 3:
                    out.append(pts[part])
    return out


def gradient(frame: Image.Image, W: int, H: int) -> np.ndarray:
    g = np.asarray(frame.convert("L").resize((W, H)).filter(ImageFilter.GaussianBlur(1.5)), float)
    gx = np.zeros_like(g); gy = np.zeros_like(g)
    gx[:, 1:-1] = g[:, 2:] - g[:, :-2]
    gy[1:-1] = g[2:] - g[:-2]
    m = np.hypot(gx, gy)
    return np.asarray(Image.fromarray(np.clip(m * 4, 0, 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5)), float)


def score(cam: Cam, edges: list[np.ndarray], grad: np.ndarray) -> float:
    H, W = grad.shape
    vals = []
    for e in edges:
        P = cam.ground(e, 0.0)
        uv, d = cam.project(P)
        ok = (d > 3) & (uv[:, 0] >= 0) & (uv[:, 0] < W) & (uv[:, 1] >= 0) & (uv[:, 1] < H)
        if ok.sum() < 3:
            continue
        u = uv[ok, 0].astype(int); v = uv[ok, 1].astype(int)
        w = 1 / np.sqrt(d[ok])          # near edges are long on screen; do not let them swamp the far ones
        vals.append((grad[v, u] * w, w))
    if not vals:
        return 0.0
    num = sum(a.sum() for a, _ in vals); den = sum(b.sum() for _, b in vals)
    return float(num / den)


def fit_pose(views: list[tuple[Cam, Image.Image]], span: float = 3.0, step: float = 0.25, eyes=(2.0, 2.25, 2.5, 2.75, 3.0),
             edges: list[list[np.ndarray]] | None = None) -> dict:
    """The offset (dx, dy: metres east, north) and eye height that best lay the surveyed road edges on the frames' edges,
    for one pano seen in one or more frames (each frame pins the offset across its own view; two headings pin both)."""
    edges = edges or [surveyed_edges(c) for c, _ in views]
    grads = [gradient(f, c.W, c.H) for c, f in views]
    starts = [(c.x, c.y, c.z) for c, _ in views]
    eye0 = starts[0][2] - float(views[0][0].dem.at(starts[0][0], starts[0][1]))

    def total(dx: float, dy: float, eye: float) -> float:
        out = 0.0
        for (c, _), (x0, y0, _z), e, g in zip(views, starts, edges, grads):
            c.x, c.y = x0 + dx, y0 + dy
            c.z = float(c.dem.at(c.x, c.y)) + eye
            out += score(c, e, g)
        return out / len(views)

    base = total(0.0, 0.0, eye0)
    best = (base, 0.0, 0.0, eye0)
    offs = np.arange(-span, span + 1e-9, step)
    for eye in eyes:
        for dx in offs:
            for dy in offs:
                s = total(dx, dy, eye)
                if s > best[0] + 1e-9:
                    best = (s, float(dx), float(dy), eye)
    for (c, _), (x0, y0, z0) in zip(views, starts):
        c.x, c.y, c.z = x0, y0, z0
    s, dx, dy, eye = best
    return {"dx": round(dx, 2), "dy": round(dy, 2), "eye": eye, "score": round(s, 2), "score_before": round(base, 2),
            "edges": sum(len(e) for e in edges)}


def overlay(cam: Cam, frame: Image.Image, maxdist: float = 150.0) -> Image.Image:
    """The frame with the surveyed edges, the existing meadow's fence and the tree trunks drawn where this camera puts them."""
    im = frame.convert("RGB").resize((cam.W, cam.H))
    d = ImageDraw.Draw(im, "RGBA")
    for kind in ("roadbed", "sidewalk", "median"):
        for e in surveyed_edges(cam, maxdist, (kind,)):
            for seg in clip_line(cam, cam.ground(e)):
                d.line(seg, fill=EDGE_COLORS[kind] + (220,), width=2)
    for seg in clip_line(cam, cam.ground(densify(existing_meadow(), 0.5))):
        d.line(seg, fill=(255, 255, 0, 255), width=3)
    for t in site()["trees"]:
        if math.hypot(t[0] - cam.x, t[1] - cam.y) > maxdist * 0.6:
            continue
        g = float(cam.dem.at(t[0], t[1]))
        uv, dd = cam.project([[t[0], t[1], g], [t[0], t[1], g + min(t[2], 8)]])
        if min(dd) > 1:
            d.line([tuple(uv[0]), tuple(uv[1])], fill=(0, 255, 0, 200), width=2)
    d.line([(cam.W / 2, 0), (cam.W / 2, cam.H)], fill=(255, 255, 255, 70))
    d.line([(0, cam.H / 2), (cam.W, cam.H / 2)], fill=(255, 255, 255, 70))
    return im
