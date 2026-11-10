"""Make the boards: each view's before and after side by side at full resolution under a plain caption strip (title,
what the votes ask for here, the source line), and one contact sheet of every pair. The text is set here, never by the
image model, so it is always legible and correct; one typeface, black on white.
"""
from __future__ import annotations

from PIL import Image, ImageDraw, ImageFont

FONT = "/System/Library/Fonts/Helvetica.ttc"
INK, GREY = (20, 20, 20), (110, 110, 110)


def font(n: int, bold: bool = False):
    try:
        return ImageFont.truetype(FONT, n, index=1 if bold else 0)
    except OSError:
        return ImageFont.load_default()


def board(before: Image.Image, after: Image.Image, title: str, caption: str, source: str, W: int = 1536, H: int = 1024) -> Image.Image:
    pad, gap = 48, 24
    strip = 170
    out = Image.new("RGB", (pad * 2 + W * 2 + gap, pad + strip + H + pad), "white")
    d = ImageDraw.Draw(out)
    d.text((pad, pad), title, fill=INK, font=font(40, True))
    d.text((pad, pad + 58), caption, fill=INK, font=font(26))
    d.text((pad, pad + 100), source, fill=GREY, font=font(22))
    y = pad + strip
    out.paste(before.convert("RGB").resize((W, H), Image.LANCZOS), (pad, y))
    out.paste(after.convert("RGB").resize((W, H), Image.LANCZOS), (pad + W + gap, y))
    d.text((pad, y + H + 10), "Today", fill=GREY, font=font(22))
    d.text((pad + W + gap, y + H + 10), "As voted", fill=GREY, font=font(22))
    return out


def contact_sheet(pairs: list[tuple[str, Image.Image, Image.Image]], w: int = 615) -> Image.Image:
    h = round(w * 2 / 3)
    pad, gap, label = 24, 12, 34
    out = Image.new("RGB", (pad * 2 + 2 * w + gap, pad + len(pairs) * (label + h + gap) + pad), "white")
    d = ImageDraw.Draw(out)
    y = pad
    for title, b, a in pairs:
        d.text((pad, y + 4), title, fill=INK, font=font(20, True))
        y += label
        out.paste(b.convert("RGB").resize((w, h), Image.LANCZOS), (pad, y))
        out.paste(a.convert("RGB").resize((w, h), Image.LANCZOS), (pad + w + gap, y))
        y += h + gap
    return out
