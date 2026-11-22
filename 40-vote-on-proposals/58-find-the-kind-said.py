"""Find the kind of object or path a line names: the voice index of kinds.

`58-voice-kinds.json` holds a hierarchy over the real type catalogue (families, then kinds, each with the everyday phrasings
people say aloud: "bike path", "a place to sit", "hoops", "close the road"). `resolve(words)` gives the kinds the words name,
best first, each with a score and its path from the root (family, kind); `outline()` is the compact text the decision model
reads to traverse the same hierarchy. No import of the decide route, the store or fastapi: the decision model is wired to this
module, not the other way round.

The lookup, not the data, takes care of plurals ("courts", "bikes"), articles ("a", "the", "some") and hyphens ("ping-pong").
A phrase never names two kinds unless the file's `ambiguous` says so (then every kind it names comes back, at one score, with
the question to ask); the file is checked when it loads, and the test checks it against the catalogue, so a kind the catalogue
gains and the index lacks fails the build.

Removals and moves of what is here today (`remove-road`, `move-tree`) are found by a change verb and a noun ("close the road",
"take out that tree"), or by their own whole phrasing ("no cars", "pedestrianize"). A change verb with a noun that has no
change kind ("remove the bench") comes back as the thing's own kind with `change` set: the caller must not add it.
"""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Collection, Literal

HERE = Path(__file__).resolve().parent
DATA = HERE / "58-voice-kinds.json"
AREAS = HERE.parent / "10-fetch-the-ground" / "areas"
CUSTOM = "create-your-own"

# Words that are the command, not the thing: dropped from what a line leaves over. (A preposition stays: "near", "to", "of"
# are the caller's, for the place.)
COMMAND_WORDS = frozenset({
    "add", "put", "place", "build", "make", "create", "install", "i", "we", "want", "wants", "would", "like", "need", "needs", "please", "lets",
    "let", "should", "can", "could", "us", "just", "maybe", "also", "okay", "ok", "hey", "go", "ahead", "give", "bring", "get", "have",
})
# Words that carry no weight in how much of a line a name covers: the command and the little words round it.
LITTLE_WORDS = COMMAND_WORDS | frozenset({"to", "for", "of", "in", "on", "at", "it", "that", "this", "is", "be", "my", "our", "your", "with", "and", "new", "more", "another", "so"})
ARTICLES = frozenset({"a", "an", "the", "some", "any"})
# The word before a name that says the name is where the thing goes, not the thing ("a bench near the tennis courts").
LOCATIVE = frozenset({"near", "by", "beside", "at", "on", "in", "from", "between", "along", "behind", "around", "across", "toward", "towards",
                      "opposite", "past", "under", "inside", "outside", "off", "to", "of", "next", "onto", "into", "beyond"})
PLACE_FACTOR = 0.6  # a name after one of them keeps this share of its score
IRREGULAR = {"buses": "bus", "children": "child", "people": "person", "feet": "foot", "geese": "goose", "men": "man", "women": "woman"}
WEIGHT = {"label": 1.0, "say": 0.9, "noun": 0.9}
LIKELY_EDGE = 0.01  # the likely kind of an ambiguous phrase sits this far above its others


def slug(label: str) -> str:
    return re.sub(r"^-|-$", "", re.sub(r"[^a-z0-9]+", "-", label.lower()))


def stem(word: str) -> str:
    """A word's singular, by rule: courts -> court, hoops -> hoop, canopies -> canopy, benches -> bench, buses -> bus."""
    if word in IRREGULAR:
        return IRREGULAR[word]
    if len(word) > 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if len(word) > 4 and word.endswith(("ches", "shes", "xes", "sses")):
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
        return word[:-1]
    return word


def words_of(text: str) -> list[str]:
    """The line's words, lower-cased: apostrophes dropped ("farmers' market"), hyphens and other marks as spaces."""
    text = "".join(c for c in unicodedata.normalize("NFKD", text.lower()) if not unicodedata.combining(c)).replace("&", " and ")
    text = re.sub(r"['’`]", "", text)
    return re.findall(r"[a-z0-9]+", text)


def normalise(text: str) -> str:
    """The text as the lookup reads it: lower-case, no articles, each word singular, single-spaced."""
    return " ".join(stem(w) for w in words_of(text) if w not in ARTICLES)


def phrase_key(text: str) -> tuple[str, ...]:
    return tuple(stem(w) for w in words_of(text) if w not in ARTICLES)


@dataclass(frozen=True)
class Kind:
    id: str
    label: str
    kind: Literal["point", "line"]
    family: str
    say: tuple[str, ...]
    change: Literal["remove", "move"] | None = None
    change_noun: str | None = None


@dataclass(frozen=True)
class Family:
    id: str
    label: str
    kinds: tuple[str, ...]


@dataclass(frozen=True)
class Match:
    id: str
    label: str
    path: list[str]
    kind: Literal["point", "line"]
    score: float
    said: str
    leftover: str
    ambiguous: bool = False
    ask: str | None = None
    others: list[str] = field(default_factory=list)
    change: Literal["remove", "move"] | None = None
    in_place: bool = False


# ── the catalogue, read from the same files the client and the type resolver read ───────────────────
def catalogue_labels() -> dict[str, str]:
    """id -> label of every kind the catalogue holds: City Edit's NYC list, Exit 12N's presets, the changes to what is here
    today (`remove-*`, `move-*`) and the types the areas offer of their own (10-fetch-the-ground/areas/*.json)."""
    here = HERE
    nyc = json.loads((here / "nyc-proposal-types.json").read_text())["root"]
    fam = json.loads((here / "proposal-families.json").read_text())
    raw = [*[v for g in nyc.get("children") or [] for v in g["vote_types"]], *(nyc.get("vote_types") or []), *fam["presets"]]
    out = {slug(v["label"]): v["label"] for v in raw}
    for f in fam["families"]:
        for tid in f["types"]:
            out.setdefault(tid, tid.replace("-", " ").capitalize())
    if AREAS.is_dir():
        for p in sorted(AREAS.glob("*.json")):
            for t in json.loads(p.read_text()).get("types", []):
                out.setdefault(t["id"], t["label"])
    return out


def catalogue_ids() -> set[str]:
    return set(catalogue_labels())


# ── the index ────────────────────────────────────────────────────────────────────────────────────────
def label_phrases(label: str) -> list[str]:
    """A label as said whole, and without its leading "add" ("Add bench" -> "bench"); never a "fix", which is the point of its kind."""
    out = [label]
    w = label.split()
    if len(w) > 1 and w[0].lower() == "add":
        out.append(" ".join(w[1:]))
    return out


class VoiceIndexError(ValueError):
    """The data file is not sound: a phrase that names two kinds without saying so, a kind twice, ..."""


def load(path: Path = DATA, labels: dict[str, str] | None = None) -> "VoiceIndex":
    return VoiceIndex(json.loads(path.read_text()), labels if labels is not None else catalogue_labels())


class VoiceIndex:
    def __init__(self, data: dict, labels: dict[str, str]) -> None:
        self.kinds: dict[str, Kind] = {}
        self.families: dict[str, Family] = {}
        phrases: dict[tuple[str, ...], dict[str, str]] = {}   # phrase -> {kind id: where it came from}
        self.nouns: dict[tuple[str, ...], str] = {}           # a change noun's phrase -> its group ("road")
        self.noun_texts: dict[str, list[str]] = {}            # the group -> its nouns as written
        for fam in data["families"]:
            ids = []
            for k in fam["kinds"]:
                if k["id"] in self.kinds:
                    raise VoiceIndexError(f"kind {k['id']} is in the index twice")
                label = labels.get(k["id"]) or k["id"].replace("-", " ").capitalize()
                change = "remove" if k["id"].startswith("remove-") else "move" if k["id"].startswith("move-") else None
                self.kinds[k["id"]] = Kind(k["id"], label, k["kind"], fam["id"], tuple(k.get("say", [])), change, k.get("change_noun"))
                ids.append(k["id"])
                for p in label_phrases(label):
                    phrases.setdefault(phrase_key(p), {}).setdefault(k["id"], "label")
                for p in k.get("say", []):
                    phrases.setdefault(phrase_key(p), {}).setdefault(k["id"], "say")
                for p in k.get("noun", []):
                    group = k["id"].split("-", 1)[1]
                    self.nouns[phrase_key(p)] = group
                    texts = self.noun_texts.setdefault(group, [])
                    if p not in texts:
                        texts.append(p)
            self.families[fam["id"]] = Family(fam["id"], fam["label"], tuple(ids))
        self.ambiguous: dict[tuple[str, ...], dict] = {}
        for text, a in data.get("ambiguous", {}).items():
            key = phrase_key(text)
            for kid in a["kinds"]:
                if kid not in self.kinds:
                    raise VoiceIndexError(f"ambiguous phrase {text!r} names {kid}, which is no kind of the index")
                phrases.setdefault(key, {}).setdefault(kid, "say")
            self.ambiguous[key] = {"kinds": list(a["kinds"]), "likely": a.get("likely"), "ask": a.get("ask")}
        for key, who in phrases.items():
            if len(who) > 1:
                declared = self.ambiguous.get(key)
                if not declared or set(declared["kinds"]) != set(who):
                    raise VoiceIndexError(f"{' '.join(key)!r} names {sorted(who)}: list it under `ambiguous`, or take it off all but one")
        for key in self.ambiguous:
            if len(phrases.get(key, {})) < 2:
                raise VoiceIndexError(f"{' '.join(key)!r} is declared ambiguous but names one kind")
        self.phrases = phrases
        ch = data["changes"]
        self.verbs: dict[str, set[tuple[str, ...]]] = {m: {phrase_key(v) for v in ch[m]} for m in ("remove", "move")}
        self.not_before = {stem(w) for w in ch.get("not_before", [])}
        every = [*phrases, *self.nouns, *[v for vs in self.verbs.values() for v in vs]]
        self.longest = max((len(k) for k in every), default=1)
        self._order = {kid: i for i, kid in enumerate(self.kinds)}

    def family_of(self, kind_id: str) -> str:
        return self.kinds[kind_id].family

    def path_of(self, kind_id: str) -> list[str]:
        return [self.kinds[kind_id].family, kind_id]

    # ── resolve ──
    def resolve(self, words: str, *, kind: str | None = None, limit: int = 5, only: Collection[str] | None = None) -> list[Match]:
        raw = words_of(words)
        pos = [i for i, w in enumerate(raw) if w not in ARTICLES]  # the raw index of each word that is not an article
        seq = tuple(stem(raw[i]) for i in pos)
        # every stretch of the line that is a phrase, a change noun or a change verb
        cands: list[tuple[int, int, str, object]] = []
        for i in range(len(seq)):
            for n in range(1, min(self.longest, len(seq) - i) + 1):
                key = seq[i:i + n]
                if key in self.phrases:
                    cands.append((i, i + n, "phrase", key))
                if key in self.nouns:
                    cands.append((i, i + n, "noun", self.nouns[key]))
                for mode, vs in self.verbs.items():
                    if key in vs and not (key == ("close",) and i + 1 < len(seq) and seq[i + 1] in self.not_before):
                        cands.append((i, i + n, "verb", mode))
        # the longest stretch first (a phrase over a noun over a verb at one length), each word named once
        order = {"phrase": 0, "noun": 1, "verb": 2}
        cands.sort(key=lambda c: (-(c[1] - c[0]), order[c[2]], c[0]))
        taken = [False] * len(seq)
        picked = []
        for c in cands:
            if not any(taken[c[0]:c[1]]):
                picked.append(c)
                taken[c[0]:c[1]] = [True] * (c[1] - c[0])
        picked.sort(key=lambda c: c[0])
        mode = next((c[3] for c in picked if c[2] == "verb"), None)
        verb_spans = [(c[0], c[1]) for c in picked if c[2] == "verb"]
        in_verb = {j for a, b in verb_spans for j in range(a, b)}
        weighty = [j for j, w in enumerate(seq) if w not in LITTLE_WORDS and j not in in_verb]
        found: list[tuple[Match, int]] = []
        for start, end, typ, payload in picked:
            if typ == "verb" or (typ == "noun" and mode is None):
                continue
            if typ == "noun":
                kid = f"{mode}-{payload}"
                if kid not in self.kinds:
                    continue
                sources = {kid: "noun"}
            else:
                sources = self.phrases[payload]  # type: ignore[index]
            shown: dict[str, str] = {}
            for kid, src in sources.items():
                k = self.kinds[kid]
                target = f"{mode}-{k.change_noun}" if mode and k.change is None and k.change_noun else kid
                if target not in self.kinds:
                    target = kid  # no change kind for this thing: its own kind, the change still said
                shown.setdefault(target, src)
            covered = sum(1 for j in range(start, end) if seq[j] not in LITTLE_WORDS)
            coverage = covered / len(weighty) if covered and weighty else 1.0
            base = round(max(WEIGHT[s] for s in shown.values()) * (0.5 + 0.5 * min(coverage, 1.0)), 4)
            ambiguous = len(shown) > 1
            decl = self.ambiguous.get(payload) if typ == "phrase" and ambiguous else None  # type: ignore[arg-type]
            said = " ".join(raw[pos[start]:pos[end - 1] + 1])
            before = next((raw[i] for i in range(pos[start] - 1, -1, -1) if raw[i] not in ARTICLES), None)
            in_place = before in LOCATIVE
            leftover = self._leftover(raw, pos, start, end, verb_spans)
            for kid in shown:
                k = self.kinds[kid]
                score = base - (LIKELY_EDGE if decl and decl["likely"] and kid != decl["likely"] else 0.0)
                found.append((Match(kid, k.label, self.path_of(kid), k.kind, round(score * (PLACE_FACTOR if in_place else 1.0), 4), said, leftover,
                                    ambiguous, decl["ask"] if decl else None, [o for o in shown if o != kid] if ambiguous else [],
                                    k.change or mode, in_place), start))
        found = [(m, s) for m, s in found if (kind is None or m.kind == kind) and (only is None or m.id in only)]
        found.sort(key=lambda ms: (-ms[0].score, ms[1], self._order[ms[0].id]))
        seen: set[str] = set()
        out = []
        for m, _ in found:
            if m.id not in seen:
                seen.add(m.id)
                out.append(m)
        return out[:limit]

    @staticmethod
    def _leftover(raw: list[str], pos: list[int], start: int, end: int, verb_spans: list[tuple[int, int]]) -> str:
        """The line without the words that named the kind, the change verb and the command words; an article stands with
        the word it introduces, so it goes with it, and none is left first or last."""
        drop: set[int] = set()
        for a, b in [(start, end), *verb_spans]:
            drop.update(range(pos[a], pos[b - 1] + 1))
        drop.update(i for i, w in enumerate(raw) if w in COMMAND_WORDS)
        kept = [raw[i] for i in range(len(raw)) if i not in drop]
        while kept and kept[0] in ARTICLES:
            kept.pop(0)
        while kept and kept[-1] in ARTICLES:
            kept.pop()
        return " ".join(kept)

    # ── what the model is shown ──
    def _say_of(self, kid: str, phrasings: int) -> list[str]:
        k = self.kinds[kid]
        say = list(k.say[:phrasings])
        if k.change:
            verbs = {"remove": "remove / close / take out", "move": "move / relocate"}[k.change]
            nouns = self.noun_texts.get(kid.split("-", 1)[1], [])[:phrasings]
            if nouns:
                say = [f"{verbs} + {' / '.join(nouns)}", *say]
        elif not any(phrase_key(p) in {phrase_key(s) for s in k.say} for p in label_phrases(k.label)):
            say = [label_phrases(k.label)[-1].lower(), *say][:phrasings]
        return say

    def outline(self, *, kind: str | None = None, phrasings: int = 4, include_changes: bool = True, only: Collection[str] | None = None) -> str:
        lines: list[str] = []
        for f in self.families.values():
            rows = []
            for kid in f.kinds:
                k = self.kinds[kid]
                if (kind and k.kind != kind) or (only is not None and kid not in only) or (k.change and not include_changes):
                    continue
                rows.append(f"  {kid} ({k.kind}): " + ", ".join(self._say_of(kid, phrasings)))
            if rows:
                lines += [f"{f.id} — {f.label}", *rows]
        return "\n".join(lines)

    def shortlist(self, words: str, n: int = 6, *, kind: str | None = None) -> str:
        """The outline's format for the best n kinds the words hint at, with the kinds beside them in their families."""
        first = [m.id for m in self.resolve(words, kind=kind, limit=n)]
        ids = list(first)
        for kid in first:
            ids += [s for s in self.families[self.kinds[kid].family].kinds if s not in ids]
        return self.outline(kind=kind, only=set(ids[: n * 2]))


# ── the module's own index, read once ────────────────────────────────────────────────────────────────
INDEX = load()
KINDS: dict[str, Kind] = INDEX.kinds
FAMILIES: dict[str, Family] = INDEX.families


def resolve(words: str, *, kind: str | None = None, limit: int = 5, only: Collection[str] | None = None) -> list[Match]:
    """The kinds the words name, best first (see the module's docstring); [] when nothing in them names a kind."""
    return INDEX.resolve(words, kind=kind, limit=limit, only=only)


def outline(*, kind: str | None = None, phrasings: int = 4, include_changes: bool = True, only: Collection[str] | None = None) -> str:
    """The hierarchy as the compact text the decision model reads: families, then kinds with their everyday phrasings."""
    return INDEX.outline(kind=kind, phrasings=phrasings, include_changes=include_changes, only=only)


def shortlist(words: str, n: int = 6, *, kind: str | None = None) -> str:
    return INDEX.shortlist(words, n, kind=kind)


def family_of(kind_id: str) -> str:
    return INDEX.family_of(kind_id)
