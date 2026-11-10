from plan_the_views import View
from read_the_site import FlatDEM
from shape_the_items import pad
from write_the_prompts import after, before


def view():
    return View("v3", "test", "XG0f8HYGO8ivUyxoGUWU4g", 25, 50,
                [pad([(0, 0), (10, 0), (10, 10), (0, 10)], FlatDEM(), "1 basketball court", (1, 2, 3))], [], [], "")


def test_the_after_carries_the_zones_the_plan_the_rules_and_the_style_but_not_why_the_look_was_chosen():
    a = after(view(), "drawing")
    assert "- 1 basketball court" in a
    assert "amphitheatre" in a                                  # the view's own site plan
    assert "Only the exit off-ramp changes" in a and "World's Fair bench" in a
    assert "restrained architectural rendering" in a
    assert "Chosen on" not in a and "Format:" not in a
    assert a.rstrip().endswith("There is no text, lettering, logo or watermark anywhere.")


def test_the_before_changes_nothing_and_shares_the_after_style():
    b = before(view(), "drawing")
    assert "Do not add, remove, move or straighten anything" in b and "The style, which the after picture will share" in b
    assert "The style, which" not in before(view(), "photo")
