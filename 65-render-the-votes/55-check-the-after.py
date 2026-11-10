"""Check an after picture against its plan: trace each zone's outline (floors and fence tops, through the same depth
buffer as the sketch, so only what the camera can see) and the things to keep over the generated picture, side by side
with the sketch, for the reviewer to judge placement and scale by eye.
"""
from __future__ import annotations

import numpy as np
from aim_the_camera import Cam
from draw_the_zoning_sketch import _edges, draw_sketch, rasterize, terrain_depth, visible_mask
from PIL import Image
from shape_the_items import Solid


def outlines(cam: Cam, zones: list[Solid], picture: Image.Image, keep=(), ground: np.ndarray | None = None) -> Image.Image:
    """The picture with each zone's visible outline in its colour (no fills), and the keep outlines dashed."""
    pic = picture.convert("RGB").resize((cam.W, cam.H))
    ground = terrain_depth(cam, cam.dem) if ground is None else ground
    b = rasterize(cam, zones)
    vis = visible_mask(b, ground)
    out = np.asarray(pic, float).copy()
    key = np.where(vis, b.sid * 64 + b.face, -1)
    e = _edges(key)
    e |= np.roll(e, 1, 1)
    for si, s in enumerate(zones):
        mine = vis & (b.sid == si)
        m = e & (mine | np.roll(mine, 1, 1) | np.roll(mine, 1, 0))
        out[m] = s.color
        v = b.veils[si]
        if v is not None:
            vm = np.isfinite(v.depth) & (v.depth < b.depth)
            ve = _edges(np.where(vm, v.face, -1))
            out[ve] = s.color
    im = Image.fromarray(out.astype(np.uint8))
    if keep:
        k = draw_sketch(cam, [], im, keep=keep, ground=ground, dim=0.0, labels=False)
        im = k.image
    return im


def compare(sketch: Image.Image, before: Image.Image, after: Image.Image, checked: Image.Image, w: int = 629) -> Image.Image:
    """Sketch, before, after and the checked after on one sheet."""
    h = round(w * 2 / 3)
    sheet = Image.new("RGB", (2 * w, 2 * h), "white")
    for i, im in enumerate([sketch, before, after, checked]):
        sheet.paste(im.convert("RGB").resize((w, h)), ((i % 2) * w, (i // 2) * h))
    return sheet
