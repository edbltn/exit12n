import numpy as np
from aim_the_camera import Cam
from check_the_camera import fit_pose
from PIL import Image, ImageDraw
from read_the_site import FlatDEM

FLAT = FlatDEM()
# two kerbs of a 7 m road running north, and a cross street's kerb 40 m ahead
EDGES = [np.column_stack([np.full(120, x), np.linspace(-10, 110, 120)]) for x in (-3.5, 3.5)] + \
        [np.column_stack([np.linspace(-30, 30, 120), np.full(120, 40.0)])]


def frame_seen_from(cam: Cam) -> Image.Image:
    im = Image.new("L", (cam.W, cam.H), 90)
    d = ImageDraw.Draw(im)
    for e in EDGES:
        uv, dd = cam.project(cam.ground(e))
        pts = [tuple(p) for p, z in zip(uv, dd) if z > 1]
        d.line(pts, fill=230, width=3)
    return im.convert("RGB")


def test_the_fit_finds_a_gps_fix_that_is_off_by_a_metre_and_a_half():
    truth = Cam(1.5, -1.0, 10, 50, W=900, H=600, dem=FLAT, eye=2.5)
    frame = frame_seen_from(truth)
    c = Cam(0, 0, 10, 50, W=900, H=600, dem=FLAT, eye=2.5)
    r = fit_pose([(c, frame)], span=2.5, step=0.25, eyes=(2.25, 2.5, 2.75), edges=[EDGES])
    assert abs(r["dx"] - 1.5) <= 0.25 and abs(r["dy"] + 1.0) <= 0.5 and r["eye"] == 2.5
    assert r["score"] > r["score_before"]
    assert (c.x, c.y) == (0, 0)                      # the camera itself is left as it was
