from make_the_boards import board, contact_sheet
from PIL import Image


def test_a_board_sets_the_pair_side_by_side_under_its_caption():
    b, a = Image.new("RGB", (300, 200), (200, 0, 0)), Image.new("RGB", (300, 200), (0, 0, 200))
    out = board(b, a, "View 1", "A caption.", "Source.", W=300, H=200)
    assert out.size == (48 * 2 + 300 * 2 + 24, 48 + 170 + 200 + 48)
    assert out.getpixel((48 + 150, 48 + 170 + 100)) == (200, 0, 0)
    assert out.getpixel((48 + 300 + 24 + 150, 48 + 170 + 100)) == (0, 0, 200)
    sheet = contact_sheet([("View 1", b, a), ("View 2", b, a)], w=150)
    assert sheet.size[1] > 2 * 100
