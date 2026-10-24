"""The templated summary under a Tales turn prompt: what people have voted for
on a proposal's blocks and what already stands there.

PRD: docs/prds/0013-tales-prompt-place-stats.md. Pure: no Flask, no database,
no graph. `proposal_descriptions.Integration.place_summary` gathers the numbers;
this module only turns them into text, so the Exit 12N hotspots can feed it the
same shape from their own data.

    Suggest a detailed description for this proposal.
    23 people voted on this (19 for, 4 against) on 7 of 9 blocks, as of Oct 19, 2026.
    Other votes on these blocks: Protected bike lane (12 people), Daylighting (5 people), and 3 more types.
    Already on these blocks: a bike lane on 3 of 9 blocks, 14 trees, 2 benches.

Every list that is shortened says how many it left out ("and 3 more types"),
whether it was shortened for reading or to fit Tales' prompt cap. Nothing is
dropped without a count.
"""

from __future__ import annotations

import datetime as dt
import unicodedata
from dataclasses import dataclass
from typing import Optional, Sequence

# Tales' prompt cap (backend/spaces.py PROMPT_MAX), in code points.
PROMPT_MAX = 4000
# A label longer than this is cut, with a visible ellipsis.
LABEL_MAX = 60
# How many items a line names before "and N more", for reading.
OTHER_TYPES_SHOWN = 3
ALREADY_SHOWN = 6

# Same wording as the selection panel's "Already here" table
# (client-react/src/components/SelectionPanel/BlockAssets.tsx LABELS and
# BlockLanes.tsx LABELS), lower-cased for use inside a sentence. Keep in step.
ASSET_NOUNS: dict[str, tuple[str, str]] = {
    "tree": ("tree", "trees"),
    "bus_stop": ("bus stop", "bus stops"),
    "bus_shelter": ("bus shelter", "bus shelters"),
    "subway_entrance": ("subway entrance", "subway entrances"),
    "bike_rack": ("bike rack", "bike racks"),
    "bike_share_station": ("bike share station", "bike share stations"),
    "bench": ("bench", "benches"),
    "street_light": ("street light", "street lights"),
    "parking_meter": ("parking meter", "parking meters"),
    "speed_hump": ("speed hump", "speed humps"),
    "newsstand": ("newsstand", "newsstands"),
    "fire_hydrant": ("fire hydrant", "fire hydrants"),
    "traffic_signal": ("traffic signal", "traffic signals"),
    "crossing": ("marked crossing", "marked crossings"),
    "litter_basket": ("litter basket", "litter baskets"),
}
LANE_NAMES: dict[str, str] = {
    "bike:protected": "protected bike lane",
    "bike:lane": "bike lane",
    "bike:shared": "shared bike route",
    "bus:busway": "busway",
    "bus:center": "center bus lane",
    "bus:offset": "offset bus lane",
    "bus:curbside": "curbside bus lane",
    "bus:bus": "bus lane",
}
# block_lanes.TYPE_ORDER: separated first, then paint, then signage.
LANE_ORDER = list(LANE_NAMES)


@dataclass(frozen=True)
class PlaceSummary:
    """Everything the summary says, already counted.

    voters        distinct people who voted on the proposal (PRD 0002 distinct_all)
    support       of those, people whose votes here are all "for"
    oppose        people whose votes here are all "against"
    both          people with "for" on some blocks and "against" on others
                  (anyone left over voted with no direction and is named too)
    blocks_total  blocks the proposal covers; None when the map has no blocks
    blocks_voted  of those, blocks with at least one vote on the proposal
    other_types   (label, distinct people) for every OTHER vote type on the blocks
    assets        (category key, count) worth showing; None = no data for the city
    lanes         (lane type "kind:class", blocks it runs along); None = no data
    """

    as_of: dt.date
    voters: int
    support: int = 0
    oppose: int = 0
    both: int = 0
    blocks_total: Optional[int] = None
    blocks_voted: Optional[int] = None
    other_types: Sequence[tuple[str, int]] = ()
    assets: Optional[Sequence[tuple[str, int]]] = None
    lanes: Optional[Sequence[tuple[str, int]]] = None


def _clean(label) -> str:
    """One line of printable text: whitespace runs collapse to a space and
    control characters go, so a label can never add a line to the prompt."""
    text = "".join(ch for ch in str(label or "")
                   if unicodedata.category(ch) not in ("Cc", "Cs") or ch in " \t\n\r")
    text = " ".join(text.split())
    if len(text) > LABEL_MAX:
        text = text[:LABEL_MAX - 1].rstrip() + "…"
    return text


def _n(count: int) -> str:
    return f"{int(count):,}"


def _people(count: int) -> str:
    return f"{_n(count)} {'person' if count == 1 else 'people'}"


def _date(day: dt.date) -> str:
    return f"{day:%b} {day.day}, {day.year}"


def _where(s: PlaceSummary) -> str:
    if s.blocks_total is None:
        return "here"
    return "on this block" if s.blocks_total <= 1 else "on these blocks"


def _with_more(items: list[str], shown: int, noun: tuple[str, str] = ("", "")) -> str:
    """`a, b, c, and 4 more <nouns>`; zero shown is `4 <nouns>` on its own.
    `noun` is (singular, plural), agreeing with the number it follows."""
    def counted(n: int, prefix: str = "") -> str:
        word = noun[0] if n == 1 else noun[1]
        return f"{prefix}{_n(n)}{' more' if prefix else ''}{' ' + word if word else ''}"
    rest = len(items) - shown
    if shown <= 0:
        return counted(len(items))
    head = ", ".join(items[:shown])
    if rest <= 0:
        return head
    return counted(rest, prefix=f"{head}, and ")


def _votes_line(s: PlaceSummary) -> str:
    neither = s.voters - s.support - s.oppose - s.both
    if min(s.voters, s.support, s.oppose, s.both, neither) < 0:
        raise ValueError("vote tally does not add up")
    if s.voters == 0:
        return f"Nobody has voted on this yet, as of {_date(s.as_of)}."
    parts = [f"{_n(s.support)} for" if s.support else "",
             f"{_n(s.oppose)} against" if s.oppose else "",
             f"{_n(s.both)} for on some blocks and against on others" if s.both else "",
             f"{_n(neither)} neither for nor against" if neither else ""]
    # Counts first, date last: on a phone the Tales room clamps the prompt to
    # three lines and the instruction takes two, so only the head of this line
    # shows until the reader expands it.
    line = f"{_people(s.voters)} voted on this ({', '.join(p for p in parts if p)})"
    if s.blocks_total is not None and s.blocks_total >= 2 and s.blocks_voted is not None:
        line += f" on {_n(s.blocks_voted)} of {_n(s.blocks_total)} blocks"
    return f"{line}, as of {_date(s.as_of)}."


def _other_items(s: PlaceSummary) -> list[str]:
    ranked = sorted(((_clean(label), int(n)) for label, n in s.other_types if int(n) > 0),
                    key=lambda t: (-t[1], t[0].casefold(), t[0]))
    return [f"{label} ({_people(n)})" for label, n in ranked]


def _asset_phrase(category: str, count: int) -> str:
    pair = ASSET_NOUNS.get(category)
    if pair is None:
        word = _clean(str(category).replace("_", " "))
        pair = (word, f"{word}s")
    return f"{_n(count)} {pair[0] if count == 1 else pair[1]}"


def _lane_phrase(lane_type: str, blocks: int, blocks_total: Optional[int]) -> str:
    name = LANE_NAMES.get(lane_type)
    if name is None:
        kind, _, lane_class = str(lane_type).partition(":")
        name = _clean(" ".join(w for w in (lane_class, kind, "lane") if w).replace("_", " ")).lower()
    article = "an" if name[:1] in "aeiou" else "a"
    if blocks_total is not None and blocks_total >= 2:
        return f"{article} {name} on {_n(blocks)} of {_n(blocks_total)} blocks"
    return f"{article} {name}"


def _already_items(s: PlaceSummary) -> list[str]:
    assets = sorted(((c, int(n)) for c, n in (s.assets or ()) if int(n) > 0),
                    key=lambda t: (-t[1], str(t[0])))
    rank = {t: i for i, t in enumerate(LANE_ORDER)}
    lanes = sorted(((t, int(b)) for t, b in (s.lanes or ()) if int(b) > 0),
                   key=lambda t: (-t[1], rank.get(t[0], len(rank)), str(t[0])))
    # Lanes lead: they are few, and they are what a street proposal is about.
    # The panel lists them after the assets; six asset kinds here would push
    # a corridor's bike lane behind "and N more".
    return ([_lane_phrase(t, b, s.blocks_total) for t, b in lanes]
            + [_asset_phrase(c, n) for c, n in assets])


def _lines(s: PlaceSummary, other_shown: int, already_shown: int) -> list[str]:
    lines = [_votes_line(s)]
    others = _other_items(s)
    if others:
        lines.append(f"Other votes {_where(s)}: {_with_more(others, other_shown, ('type', 'types'))}.")
    already = _already_items(s)
    if already:
        noun = ("kind of thing", "kinds of things") if already_shown <= 0 else ("", "")
        lines.append(f"Already {_where(s)}: {_with_more(already, already_shown, noun)}.")
    return lines


def summary_lines(s: PlaceSummary) -> list[str]:
    """The summary at its reading length: three other types, six existing things."""
    return _lines(s, OTHER_TYPES_SHOWN, ALREADY_SHOWN)


def compose(instruction: str, summary: Optional[PlaceSummary], limit: int = PROMPT_MAX) -> str:
    """The instruction on the first line, the summary beneath it, under `limit`.

    Over the limit, the longer of the two lists names one item fewer at a time
    (each shortening is counted in its "and N more"), down to a bare count.
    If the prompt still does not fit, this raises rather than drop the votes
    line: the caller's existing prompt_too_long path handles it.
    """
    if summary is None:
        return instruction
    other_shown, already_shown = OTHER_TYPES_SHOWN, ALREADY_SHOWN
    n_other, n_already = len(_other_items(summary)), len(_already_items(summary))
    other_shown, already_shown = min(other_shown, n_other), min(already_shown, n_already)
    while True:
        prompt = "\n".join([instruction, *_lines(summary, other_shown, already_shown)])
        if len(prompt) <= limit:
            return prompt
        if already_shown <= 0 and other_shown <= 0:
            raise ValueError("prompt too long")
        if already_shown >= other_shown:
            already_shown -= 1
        else:
            other_shown -= 1
