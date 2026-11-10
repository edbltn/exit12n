"""Render the votes, one step of a round at a time (the pictures themselves are made in ChatGPT by hand):

  python 65-render-the-votes/00-render-the-votes.py tally   [--votes F] [--save F]
  python 65-render-the-votes/00-render-the-votes.py fit     PANO HEADING,VFOV=FRAME [...] [--save]
  python 65-render-the-votes/00-render-the-votes.py sketch  VIEW BASE OUTDIR [--votes F]
  python 65-render-the-votes/00-render-the-votes.py prompts OUTDIR [--look photo|drawing] [--votes F]
  python 65-render-the-votes/00-render-the-votes.py align   FRAME PICTURE
  python 65-render-the-votes/00-render-the-votes.py check   VIEW PICTURE OUT [--votes F]

Votes come from the live API (read only) unless --votes names a saved copy. Street View frames and every picture made
from them stay outside git (Google's terms), so all paths here point outside the repo.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "10-fetch-the-ground")]   # run directly, without the start script's PYTHONPATH

from aim_the_camera import Cam
from check_the_after import outlines
from check_the_alignment import drift, homography
from check_the_camera import fit_pose, overlay
from draw_the_zoning_sketch import draw_map, draw_sketch
from PIL import Image
from plan_the_views import views
from read_the_site import DEM
from tally_the_votes import fetch_submissions, load_submissions, summary, tally
from write_the_prompts import LOOKS, after, before, paste_js


def subs(args) -> list[dict]:
    return load_submissions(args.votes) if args.votes else fetch_submissions()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sp = ap.add_subparsers(dest="cmd", required=True)
    for name in ("tally", "sketch", "prompts", "check"):
        p = sp.add_parser(name)
        p.add_argument("--votes")
        if name == "tally":
            p.add_argument("--save")
        if name == "sketch":
            p.add_argument("view"); p.add_argument("base"); p.add_argument("outdir")
        if name == "prompts":
            p.add_argument("outdir"); p.add_argument("--look", choices=sorted(LOOKS), default="drawing")
        if name == "check":
            p.add_argument("view"); p.add_argument("picture"); p.add_argument("out")
    p = sp.add_parser("fit"); p.add_argument("pano"); p.add_argument("frames", nargs="+"); p.add_argument("--save", action="store_true")
    p = sp.add_parser("align"); p.add_argument("frame"); p.add_argument("picture")
    a = ap.parse_args(argv)

    if a.cmd == "tally":
        s = subs(a)
        if a.save:
            Path(a.save).write_text(json.dumps(s))
        print(summary(tally(s)))
    elif a.cmd == "fit":
        dem = DEM()
        pairs = []
        for item in a.frames:
            view, frame = item.split("=", 1)
            h, y = (float(x) for x in view.split(","))
            pairs.append((Cam.at_pano(a.pano, h, y, dem=dem), Image.open(frame)))
        r = fit_pose(pairs)
        print(json.dumps(r))
        if a.save:
            p = HERE / "panos.json"
            panos = json.loads(p.read_text())
            panos[a.pano].update({k: r[k] for k in ("dx", "dy", "eye")})
            p.write_text(json.dumps(panos, indent=1))
    elif a.cmd in ("sketch", "prompts", "check"):
        dem = DEM()
        V = views(tally(subs(a)), dem)
        if a.cmd == "sketch":
            v = V[a.view]
            c = v.cam(dem)
            out = Path(a.outdir)
            out.mkdir(parents=True, exist_ok=True)
            sk = draw_sketch(c, v.zones, Image.open(a.base), keep=v.keep, removed=v.removed)
            sk.image.save(out / f"{a.view}-sketch.jpg", quality=92)
            draw_map(c, v.zones, v.keep, v.removed).save(out / f"{a.view}-map.jpg", quality=92)
            overlay(c, Image.open(a.base)).save(out / f"{a.view}-camera-check.jpg", quality=88)
            for r in sk.report:
                print(json.dumps(r))
        elif a.cmd == "prompts":
            out = Path(a.outdir)
            out.mkdir(parents=True, exist_ok=True)
            for n, v in V.items():
                for step, text in (("before", before(v, a.look)), ("after", after(v, a.look))):
                    (out / f"{n}-{a.look}-{step}.txt").write_text(text)
                    (out / f"{n}-{a.look}-{step}.js").write_text(paste_js(text))
            print(f"{len(V)} views written to {out}")
        else:
            v = V[a.view]
            outlines(v.cam(dem), v.zones, Image.open(a.picture), keep=v.keep).save(a.out, quality=92)
    elif a.cmd == "align":
        m, inl, n = homography(Image.open(a.frame).convert("RGB").resize((1258, 839)), Image.open(a.picture).convert("RGB").resize((1258, 839)))
        med, mx = drift(m)
        print(f"matches {n} inliers {inl} drift median {med:.1f} px max {mx:.1f} px")
    return 0


if __name__ == "__main__":
    sys.exit(main())
