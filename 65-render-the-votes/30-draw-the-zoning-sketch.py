"""Draw the zoning sketch: each item's solid projected into the Street View frame through a depth buffer, so a nearer
item hides a farther one and the ground hides what stands behind a slope or below an embankment edge; and a top-down
map of the same items on the orthophoto, with the camera and its view.

The ground's depth comes from marching each pixel's ray over the DEM (at a quarter of the frame's resolution); an
item's pixel shows where it is nearer than the ground (with a tolerance of 0.3 m plus 2 % of the distance, since
both are 1 m data). Items are filled translucent in their colour, floors stronger than walls, and outlined where
their faces or their visible edge change; the hidden part of an item is traced thin, so the sketch says it is
there but out of sight. Removed roadbed is hatched grey and white like the app's removal hatch; things to keep are
traced in dashed yellow. Labels sit on each item's largest visible part.
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from aim_the_camera import Cam, clip_line, densify
from PIL import Image, ImageDraw, ImageFont
from read_the_site import ortho, latlon
from shape_the_items import FLOOR, LID, WALL, Solid

NEAR = 0.5
FONT = "/System/Library/Fonts/Helvetica.ttc"
KEEP_COLOR = (255, 210, 0)


def font(n: int):
    try:
        return ImageFont.truetype(FONT, n)
    except OSError:
        return ImageFont.load_default()


def terrain_depth(cam: Cam, dem, scale: int = 4, max_dist: float = 450.0) -> np.ndarray:
    """Depth along the view axis to the first ground hit for every pixel (inf where the ray meets no ground)."""
    W, H = cam.W // scale, cam.H // scale
    d = cam.rays(W, H).reshape(-1, 3)
    o = cam.origin
    t = 0.3
    hit = np.full(len(d), np.inf)
    alive = np.ones(len(d), bool)
    while t < max_dist and alive.any():
        idx = np.nonzero(alive)[0]
        p = o + d[idx] * t
        g = dem.at(p[:, 0], p[:, 1])
        under = p[:, 2] <= g
        if under.any():
            hit[idx[under]] = t
            alive[idx[under]] = False
        t += max(0.25, 0.01 * t)
    depth = (hit * (d @ cam.R[2])).reshape(H, W)
    big = np.repeat(np.repeat(depth, scale, 0), scale, 1)
    out = np.full((cam.H, cam.W), np.inf)
    out[: big.shape[0], : big.shape[1]] = big[: cam.H, : cam.W]
    if big.shape[0] < cam.H:
        out[big.shape[0]:] = out[big.shape[0] - 1]
    if big.shape[1] < cam.W:
        out[:, big.shape[1]:] = out[:, big.shape[1] - 1: big.shape[1]]
    return out


def _clip_tri(t: np.ndarray) -> list[np.ndarray]:
    """A camera-space triangle cut to z > NEAR: none, one or two triangles."""
    poly = []
    for i in range(3):
        a, b = t[i], t[(i + 1) % 3]
        if a[2] > NEAR:
            poly.append(a)
        if (a[2] > NEAR) != (b[2] > NEAR):
            poly.append(a + (b - a) * (NEAR - a[2]) / (b[2] - a[2]))
    return [np.array([poly[0], poly[i], poly[i + 1]]) for i in range(1, len(poly) - 1)]


@dataclass
class Layer:
    """One solid's own raster: its nearest depth, face kind and face id per pixel (inf, -1, -1 where it is absent)."""
    depth: np.ndarray
    kind: np.ndarray
    face: np.ndarray


@dataclass
class Buffers:
    depth: np.ndarray       # nearest item depth per pixel
    sid: np.ndarray         # which solid is nearest (−1 none)
    kind: np.ndarray        # FLOOR | WALL | LID of that solid's face
    face: np.ndarray        # its face id: floor 0, lid 1, a wall 2 + its compass direction in 15° steps
    layers: list[Layer]     # each solid's opaque part: floors, lids, and the walls of a mass
    veils: list[Layer | None]   # each solid's see-through part: a fence or guard, which hides nothing behind it


def _face_ids(s: Solid) -> np.ndarray:
    d = s.tris[:, 1, :2] - s.tris[:, 0, :2]
    ang = np.nan_to_num((np.degrees(np.arctan2(d[:, 1], d[:, 0])) % 180) // 15)   # a wall and its back face share a direction
    return np.where(s.kinds == WALL, 2 + ang, np.where(s.kinds == LID, 1, 0)).astype(np.int16)


def rasterize_one(cam: Cam, s: Solid, which: np.ndarray | None = None) -> Layer:
    """One solid's raster; which: a mask of the triangles to draw (all by default)."""
    W, H = cam.W, cam.H
    depth = np.full((H, W), np.inf, np.float32)
    kind = np.full((H, W), -1, np.int8)
    face = np.full((H, W), -1, np.int16)
    C = ((s.tris.reshape(-1, 3) - cam.origin) @ cam.R.T).reshape(-1, 3, 3)
    zs = C[..., 2]
    fids = _face_ids(s)
    use = zs.max(1) > NEAR
    if which is not None:
        use &= which
    for ti in np.nonzero(use)[0]:
        parts = [C[ti]] if zs[ti].min() > NEAR else _clip_tri(C[ti])
        for t in parts:
            u = W / 2 + cam.f * t[:, 0] / t[:, 2]
            v = H / 2 - cam.f * t[:, 1] / t[:, 2]
            x0, x1 = max(int(np.floor(u.min())), 0), min(int(np.ceil(u.max())), W - 1)
            y0, y1 = max(int(np.floor(v.min())), 0), min(int(np.ceil(v.max())), H - 1)
            if x0 > x1 or y0 > y1:
                continue
            area = (u[1] - u[0]) * (v[2] - v[0]) - (u[2] - u[0]) * (v[1] - v[0])
            if abs(area) < 1e-9:
                continue
            X, Y = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            w0 = ((u[1] - X) * (v[2] - Y) - (u[2] - X) * (v[1] - Y)) / area
            w1 = ((u[2] - X) * (v[0] - Y) - (u[0] - X) * (v[2] - Y)) / area
            w2 = 1 - w0 - w1
            inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
            if not inside.any():
                continue
            z = 1 / (w0 / t[0, 2] + w1 / t[1, 2] + w2 / t[2, 2])     # perspective-correct depth
            sub = depth[y0:y1 + 1, x0:x1 + 1]
            win = inside & (z < sub)
            sub[win] = z[win]
            kind[y0:y1 + 1, x0:x1 + 1][win] = s.kinds[ti]
            face[y0:y1 + 1, x0:x1 + 1][win] = fids[ti]
    return Layer(depth, kind, face)


def rasterize(cam: Cam, solids: list[Solid]) -> Buffers:
    layers, veils = [], []
    for s in solids:
        fence = (s.kinds == WALL) & s.see_through
        layers.append(rasterize_one(cam, s, ~fence))
        veils.append(rasterize_one(cam, s, fence) if fence.any() else None)
    H, W = cam.H, cam.W
    if not layers:
        return Buffers(np.full((H, W), np.inf), np.full((H, W), -1), np.full((H, W), -1), np.full((H, W), -1), [], [])
    D = np.stack([l.depth for l in layers])
    sid = np.argmin(D, 0)
    depth = np.take_along_axis(D, sid[None], 0)[0]
    sid = np.where(np.isfinite(depth), sid, -1)
    pick = lambda a: np.where(sid >= 0, np.take_along_axis(np.stack(a), np.maximum(sid, 0)[None], 0)[0], -1)
    return Buffers(depth, sid, pick([l.kind for l in layers]), pick([l.face for l in layers]), layers, veils)


def tolerance(ground: np.ndarray) -> np.ndarray:
    return 0.3 + 0.02 * np.minimum(ground, 1e6)


def visible_mask(b: Buffers, ground: np.ndarray) -> np.ndarray:
    return (b.sid >= 0) & (b.depth <= ground + tolerance(ground))


def ground_visible(uv: np.ndarray, dd: np.ndarray, ground: np.ndarray) -> np.ndarray:
    """Which projected points are in front of the camera and not behind the ground (points off the frame count as seen)."""
    H, W = ground.shape
    ok = dd > NEAR
    u = np.clip(np.nan_to_num(uv[:, 0]).astype(int), 0, W - 1)
    v = np.clip(np.nan_to_num(uv[:, 1]).astype(int), 0, H - 1)
    inside = (uv[:, 0] >= 0) & (uv[:, 0] < W) & (uv[:, 1] >= 0) & (uv[:, 1] < H)
    g = ground[v, u]
    return ok & (~inside | (dd <= g + tolerance(g)))


def _edges(a: np.ndarray) -> np.ndarray:
    e = np.zeros(a.shape, bool)
    e[:, 1:] |= a[:, 1:] != a[:, :-1]
    e[1:, :] |= a[1:, :] != a[:-1, :]
    return e


def _hatch(H: int, W: int, period: int = 14) -> np.ndarray:
    yy, xx = np.mgrid[0:H, 0:W]
    return ((xx + yy) // (period // 2)) % 2 == 0


@dataclass
class Sketch:
    image: Image.Image
    report: list[dict]


def draw_sketch(cam: Cam, solids: list[Solid], frame: Image.Image | None = None, keep: list[dict] = (), removed: list[Solid] = (),
                ground: np.ndarray | None = None, dim: float = 0.12, labels: bool = True, show_hidden: bool = True) -> Sketch:
    """The zoning sketch over a frame. keep: [{'ring', 'label'}] traced dashed yellow; removed: solids hatched grey."""
    W, H = cam.W, cam.H
    if frame is None:
        base = Image.new("RGB", (W, H), (128, 128, 128))
    else:
        base = frame.convert("RGB").resize((W, H))
        if dim:
            base = Image.blend(base, Image.new("RGB", base.size, (255, 255, 255)), dim)
    if ground is None:
        ground = terrain_depth(cam, cam.dem)
    allsol = list(removed) + list(solids)
    nrem = len(removed)
    b = rasterize(cam, allsol)
    vis = visible_mask(b, ground)
    ground_ok = lambda dep: dep <= ground + tolerance(ground)
    rgb = np.asarray(base, float)
    alpha = np.zeros((H, W))
    col = np.zeros((H, W, 3))
    hatch = _hatch(H, W)
    for si, s in enumerate(allsol):
        m = vis & (b.sid == si)
        if not m.any():
            continue
        if si < nrem:
            c = np.where(hatch[..., None], np.array([235, 235, 235.0]), np.array([110, 110, 110.0]))
            col[m] = c[m]
            alpha[m] = 0.5
        else:
            col[m] = s.color
            a = np.select([b.kind == FLOOR, b.kind == WALL, b.kind == LID], [0.5, 0.3, 0.42], 0.4)
            alpha[m] = a[m]
    out = rgb * (1 - alpha[..., None]) + col * alpha[..., None]
    # fences and guards: a light veil where they stand in front of whatever is there, edged at their top and ends
    for si, s in enumerate(allsol):
        v = b.veils[si]
        if v is None:
            continue
        m = np.isfinite(v.depth) & (v.depth < b.depth) & (v.depth <= ground + tolerance(ground))
        out[m] = out[m] * 0.78 + np.array(s.color, float) * 0.22
        e = _edges(np.where(m, v.face, -1)) & (m | np.roll(m, 1, 0) | np.roll(m, 1, 1))
        out[e] = s.color
    # silhouettes and creases: where the visible solid or its face changes
    key = np.where(vis, b.sid * 64 + b.face, -1)
    edge = _edges(key)
    for si, s in enumerate(allsol):
        mine = vis & (b.sid == si)
        near = edge & (mine | np.roll(mine, 1, 0) | np.roll(mine, 1, 1))
        near |= np.roll(near, 1, 1)
        out[near & (mine | np.roll(mine, 1, 1) | np.roll(mine, -1, 1) | np.roll(mine, 1, 0) | np.roll(mine, -1, 0))] = (90, 90, 90) if si < nrem else s.color
    report = []
    shown_masks = []
    for si, s in enumerate(allsol):
        dep = b.layers[si].depth if b.veils[si] is None else np.minimum(b.layers[si].depth, b.veils[si].depth)
        own = np.isfinite(dep)
        in_front = own & ground_ok(dep)
        shown = (vis & (b.sid == si))
        if b.veils[si] is not None:
            shown |= in_front & (b.veils[si].depth < b.depth)
        shown_masks.append(shown)
        report.append({"label": s.label, "in_frame_px": int(own.sum()), "visible_px": int(shown.sum()),
                       "behind_ground_px": int((own & ~in_front).sum()), "behind_items_px": int((in_front & ~shown).sum()),
                       "nearest_m": float(dep[own].min()) if own.any() else None})
        if show_hidden and si >= nrem:
            hid = own & ~shown
            he = _edges(hid) & (hid | np.roll(hid, 1, 0) | np.roll(hid, 1, 1))
            out[he] = out[he] * 0.35 + np.array(s.color) * 0.65
    im = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
    d = ImageDraw.Draw(im)
    fnt = font(max(14, int(H / 42)))
    placed: list[tuple[float, float]] = []
    # keep outlines, dashed, only where that ground is in view; their labels first so item labels make room
    for k in keep:
        P = cam.ground(densify(k["ring"], 0.5), 0.1)
        uv, dd = cam.project(P)
        seen = ground_visible(uv, dd, ground)
        for i in range(0, len(P) - 1, 2):
            if seen[i] and seen[i + 1]:
                seg = [tuple(uv[i]), tuple(uv[i + 1])]
                d.line(seg, fill=(255, 255, 255), width=4)
                d.line(seg, fill=k.get("color", KEEP_COLOR), width=2)
        ok = seen & (uv[:, 0] > 40) & (uv[:, 0] < W - 40) & (uv[:, 1] > 0) & (uv[:, 1] < H)
        if k.get("label") and ok.any():
            u, v = np.median(uv[ok], 0)
            ty = min(v + 26, H - 30)
            placed.append((u, ty))
            d.text((u, ty), k["label"], fill=(255, 255, 255), font=fnt, anchor="mt", stroke_width=3, stroke_fill=(120, 90, 0))
    if labels:
        for si, s in enumerate(allsol):
            m = shown_masks[si]
            if si < nrem or m.sum() < 40:
                continue
            ys, xs = np.nonzero(m)
            mu, mv = np.median(xs), np.median(ys)              # the visible pixel nearest the middle of the visible part
            k = np.argmin((xs - mu) ** 2 + (ys - mv) ** 2)
            u, v = float(xs[k]), float(ys[k])
            ty = max(24.0, v - 36)
            while any(abs(ty - py) < 26 and abs(u - px) < 170 for px, py in placed):
                ty -= 26
            ty = max(ty, 22.0)
            placed.append((u, ty))
            d.line([(u, v), (u, ty + 4)], fill=(255, 255, 255), width=2)
            d.text((u, ty), s.label, fill=(255, 255, 255), font=fnt, anchor="mb", stroke_width=3,
                   stroke_fill=s.color if sum(s.color) < 520 else (40, 40, 40))
    return Sketch(im, report)


def map_base(xmin: float, xmax: float, ymin: float, ymax: float, ppm: float):
    im, (west, south, east, north) = ortho()
    W, H = im.size
    la0, lo0 = latlon(xmin, ymax)
    la1, lo1 = latlon(xmax, ymin)
    box = ((lo0 - west) / (east - west) * W, (north - la0) / (north - south) * H, (lo1 - west) / (east - west) * W, (north - la1) / (north - south) * H)
    out = im.transform((int((xmax - xmin) * ppm), int((ymax - ymin) * ppm)), Image.EXTENT, box, Image.BICUBIC)
    return out, (lambda x, y: ((x - xmin) * ppm, (ymax - y) * ppm))


def draw_map(cam: Cam, solids: list[Solid], keep: list[dict] = (), removed: list[Solid] = (), pad: float = 25, width_px: int = 1100,
             extent: tuple[float, float, float, float] | None = None) -> Image.Image:
    if extent is None:
        xs, ys = [cam.x], [cam.y]
        for s in solids:
            o = s.outline
            if np.ptp(o[:, 0]) + np.ptp(o[:, 1]) < 160:
                xs += list(o[:, 0]); ys += list(o[:, 1])
        for k in keep:
            xs += [p[0] for p in k["ring"]]; ys += [p[1] for p in k["ring"]]
        extent = (min(xs) - pad, max(xs) + pad, min(ys) - pad, max(ys) + pad)
    xmin, xmax, ymin, ymax = extent
    span = max(xmax - xmin, ymax - ymin)
    ppm = width_px / span
    im, P = map_base(xmin, xmax, ymin, ymax, ppm)
    im = Image.blend(im, Image.new("RGB", im.size, (255, 255, 255)), 0.25)
    d = ImageDraw.Draw(im, "RGBA")
    for s in removed:
        poly = [P(x, y) for x, y in s.outline]
        d.polygon(poly, fill=(120, 120, 120, 120), outline=(70, 70, 70, 255))
    cx, cy = P(cam.x, cam.y)
    L = span * ppm * 1.5
    for a in (cam.heading - cam.hfov / 2, cam.heading + cam.hfov / 2):
        d.line([cx, cy, cx + L * math.sin(math.radians(a)), cy - L * math.cos(math.radians(a))], fill=(255, 255, 255, 230), width=3)
    for s in solids:
        poly = [P(x, y) for x, y in s.outline]
        d.polygon(poly, fill=tuple(s.color) + (110,), outline=tuple(s.color) + (255,))
    for k in keep:
        poly = [P(x, y) for x, y in k["ring"]]
        d.line(poly + [poly[0]], fill=k.get("color", KEEP_COLOR) + (255,), width=4)
    d.ellipse([cx - 8, cy - 8, cx + 8, cy + 8], fill=(255, 255, 255, 255), outline=(0, 0, 0, 255), width=2)
    fnt = font(18)
    d.text((cx + 12, cy), "camera", fill=(255, 255, 255), font=fnt, stroke_width=3, stroke_fill=(0, 0, 0))
    for s in solids:
        o = s.outline
        c = o.mean(0) if s.anchor is None else s.anchor[:2]
        x, y = P(*c)
        if 0 <= x < im.width and 0 <= y < im.height:
            d.text((x, y), s.label, fill=(255, 255, 255), font=fnt, anchor="mm", stroke_width=3, stroke_fill=(0, 0, 0))
    for k in keep:
        if k.get("label"):
            c = np.asarray(k["ring"], float).mean(0)
            d.text(P(*c), k["label"], fill=(255, 255, 255), font=fnt, anchor="mm", stroke_width=3, stroke_fill=(120, 90, 0))
    d.text((im.width - 40, 20), "N", fill=(255, 255, 255), font=font(24), stroke_width=3, stroke_fill=(0, 0, 0))
    d.line([im.width - 32, 50, im.width - 32, 90], fill=(255, 255, 255), width=4)
    d.line([20, im.height - 30, 20 + 20 * ppm, im.height - 30], fill=(255, 255, 255), width=6)
    d.text((20, im.height - 60), "20 m", fill=(255, 255, 255), font=fnt, stroke_width=3, stroke_fill=(0, 0, 0))
    return im
