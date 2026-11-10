"""Check that a picture still lines up with its frame: crop a browser capture to the 3:2 frame the camera model uses,
crop an image shown full screen out of its black surround, and measure how far a regenerated picture has drifted
from the Street View frame (SIFT matches and a RANSAC homography, scikit-image, at half resolution).

The pipeline's placements hold only while the model's before stays on the frame's geometry: round 2's befores drifted
a median 0.8 to 2.2 px. A capture from any browser window works, since the pano link's y is the vertical field of
view whatever the window's shape (a 2504 × 1363 window and the 1456 × 839 one of round 2 matched at scale 0.9998).
"""
from __future__ import annotations

import numpy as np
from PIL import Image
from skimage.feature import SIFT, match_descriptors
from skimage.measure import ransac
from skimage.transform import ProjectiveTransform

FRAME_W, FRAME_H = 1258, 839


def crop_to_frame(capture: Image.Image, W: int = FRAME_W, H: int = FRAME_H) -> Image.Image:
    """The centre of a browser capture at the frame's 3:2, scaled to W × H."""
    cw, ch = capture.size
    w = min(cw, round(ch * W / H))
    x0 = (cw - w) // 2
    return capture.convert("RGB").crop((x0, 0, x0 + w, ch)).resize((W, H), Image.LANCZOS)


def crop_shown(capture: Image.Image, W: int = FRAME_W, H: int = FRAME_H, dark: float = 8.0) -> Image.Image:
    """An image shown centred on black (the overlay a chat image is captured through), cut out and scaled to W × H."""
    a = np.asarray(capture.convert("L"), float)
    cols = np.nonzero(a.mean(0) > dark)[0]
    rows = np.nonzero(a.mean(1) > dark)[0]
    return capture.convert("RGB").crop((cols[0], rows[0], cols[-1] + 1, rows[-1] + 1)).resize((W, H), Image.LANCZOS)


def _features(im: Image.Image, scale: float = 0.5):
    g = np.asarray(im.convert("L").resize((int(im.width * scale), int(im.height * scale))), float) / 255
    s = SIFT()
    s.detect_and_extract(g)
    return s.keypoints[:, ::-1] / scale, s.descriptors        # (x, y) in full-resolution pixels


def homography(src: Image.Image, dst: Image.Image) -> tuple[ProjectiveTransform, int, int]:
    """src -> dst pixel homography, its inlier count and its match count."""
    ka, da = _features(src)
    kb, db = _features(dst)
    m = match_descriptors(da, db, max_ratio=0.75, cross_check=True)
    model, inl = ransac((ka[m[:, 0]], kb[m[:, 1]]), ProjectiveTransform, min_samples=4, residual_threshold=4.0, max_trials=3000,
                        rng=0)
    return model, int(inl.sum()), len(m)


def drift(model: ProjectiveTransform, W: int = FRAME_W, H: int = FRAME_H) -> tuple[float, float]:
    """Median and largest displacement (px) the homography gives a 9 × 7 grid over the frame."""
    xs, ys = np.meshgrid(np.linspace(0, W, 9), np.linspace(0, H, 7))
    p = np.column_stack([xs.ravel(), ys.ravel()])
    d = np.hypot(*(model(p) - p).T)
    return float(np.median(d)), float(d.max())
