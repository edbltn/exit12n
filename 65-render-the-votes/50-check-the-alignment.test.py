import numpy as np
from check_the_alignment import crop_shown, crop_to_frame, drift, homography
from PIL import Image, ImageFilter


def texture(W=1258, H=839, seed=1):
    rng = np.random.default_rng(seed)
    a = rng.integers(0, 255, (H // 8, W // 8, 3), dtype=np.uint8)
    return Image.fromarray(a).resize((W, H), Image.NEAREST).filter(ImageFilter.GaussianBlur(1.2))


def test_a_wide_capture_is_cut_to_three_by_two_about_its_centre():
    cap = Image.new("RGB", (1492, 812), (0, 0, 0))
    cap.paste((255, 255, 255), (137, 0, 1355, 812))
    f = crop_to_frame(cap)
    assert f.size == (1258, 839)
    a = np.asarray(f.convert("L"))
    assert a[:, 3].mean() > 250 and a[:, -4].mean() > 250


def test_an_image_shown_on_black_is_cut_out():
    im = texture(600, 400)
    cap = Image.new("RGB", (1000, 700))
    cap.paste(im, (200, 150))
    out = crop_shown(cap, 600, 400)
    assert np.abs(np.asarray(out, float) - np.asarray(im, float)).mean() < 12


def test_drift_is_zero_for_the_same_picture_and_finds_a_shift():
    a = texture(640, 420)
    m, inl, n = homography(a, a)
    assert inl > 50 and drift(m, 640, 420)[0] < 0.5
    b = Image.new("RGB", a.size)
    b.paste(a, (6, -4))
    m2, _, _ = homography(a, b)
    med, _ = drift(m2, 640, 420)
    assert abs(med - np.hypot(6, 4)) < 0.7
