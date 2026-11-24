// Read a line that asks for something new into its parts, without the DOM: the thing ("add a bike rack"), where it is
// wanted ("here", or a place: "to the tennis courts on the north end") and how close to it ("near", "by", "next to":
// beside it, not on it), and the note, the words that said more than the type's name ("a drinking fountain with a
// bottle filler"). The decision endpoint is asked about the thing alone, the voice index about the place alone, so a place
// phrase after the object cannot defeat the one or be mistaken for the other.

/** Words that ask for something new; without one, a type's name that is also a place's ("the skate park") is the place. */
export const ADDING = /\b(add|put|new|build|place|plant|install|want|need|more|another|could use|should have|wish|i(?:'|’)?d like|would like)\b/i;

/** Politeness after the place is not part of its name ("by the river please" is by the river). */
const POLITE = /[\s,]+(?:please|thanks|thank you)[\s.!]*$/i;

export interface Split {
  /** The line without its place: what the decision endpoint is asked. The whole line when there is none. */
  thing: string;
  /** "here": where he stands; "place": the words in `place`; null: no place said. */
  where: "here" | "place" | null;
  /** The words naming the place, as said ("the tennis courts on the north end"). */
  place: string | null;
  /** The joining word says beside ("near", "by", "next to", "to") rather than on or at the place. */
  beside: boolean;
  /** Why it is wanted, said after the place ("to stop people from reaching the road", "so that people can sit"): cut
   *  from the place, kept for the note. Absent when none was said. */
  purpose?: string;
}

/** Where a reason begins: "to stop / keep / prevent ...", "so that", "so people ...", "because", "that stops ...".
 *  A place's own "to" ("the path to the river") is followed by a place, never by one of these verbs. */
const PURPOSE_VERBS = "prevent|stop|keep|protect|block|bar|discourage|deter|separate|shield|guard|let|help|give|make|allow|provide|reduce|slow|calm|"
  + "improve|encourage|mark|show|guide|catch|collect|absorb|cool|create|offer|hide|screen|connect|support|attract|invite|warn|enjoy|watch|see";
const PURPOSE_SUBJECTS = "people|kids|children|cars|bikes|cyclists|runners|drivers|visitors|families|dogs|we|you|they|nobody|no one|everyone|it";
const PURPOSE = new RegExp(`[\\s,;]+(?:(?:in order |so as )?to\\s+(?:${PURPOSE_VERBS})\\b|so\\s+that\\b|so\\s+(?:${PURPOSE_SUBJECTS})\\b|because\\b|since\\b|`
  + `(?:that|which)\\s+(?:would\\s+|will\\s+|could\\s+)?(?:stops?|keeps?|prevents?|blocks?|protects?|lets?|helps?|separates?)\\b)`, "i");

/** A text cut where its reason begins: [the text before, the reason or null]. */
export function cutThePurpose(text: string): [string, string | null] {
  const m = PURPOSE.exec(text);
  if (!m || m.index === 0) return [text, null];
  return [tidy(text.slice(0, m.index)), tidy(text.slice(m.index))];
}

/** Where he stands, said: "here", "right here", "where I'm at / standing / am / stand", "at my location", "near me" and their kin. */
const HERE = new RegExp(
  "(?:\\b(?:at|near|by|next to|beside|close to|around)\\s+)?(?:" + [
    "\\bwhere\\s+i(?:\\s*(?:'|’)?\\s*m|\\s+am|\\s+stand)(?:\\s+(?:at|standing|right now|now|sitting|located|here))?",
    "\\b(?:right|over|just)\\s+here",
    "\\bmy\\s+(?:current\\s+)?(?:location|position|spot)",
    "\\b(?:at|near|by|next to|beside|close to|around)\\s+me",
    "\\bhere",
  ].join("|") + ")\\b", "i");

/** What joins a thing to its place, longest first; `beside` says the thing goes next to the place, not on it. */
const JOINS: { re: string; beside: boolean }[] = [
  { re: "next to", beside: true }, { re: "in front of", beside: true }, { re: "close to", beside: true }, { re: "adjacent to", beside: true },
  { re: "across from", beside: true }, { re: "alongside", beside: true }, { re: "beside", beside: true }, { re: "behind", beside: true },
  { re: "outside", beside: true }, { re: "opposite", beside: true }, { re: "around", beside: true }, { re: "near", beside: true }, { re: "by", beside: true },
  { re: "inside", beside: false }, { re: "within", beside: false }, { re: "at", beside: false }, { re: "in", beside: false }, { re: "on", beside: false },
  { re: "to", beside: true },
];
const JOIN = new RegExp(`\\b(${JOINS.map((j) => j.re).join("|")})\\s+(?=(?:the|a|an|my|this|that|our|these|those|\\d|w\\s|e\\s|west|east|saint|st\\.?\\s|[A-Z]))`, "g");
// "to" and "in" and "on" also join the words of a thing ("a place to sit"): they split only before a place's own opening
const NEEDS_DETERMINER = new Set(["to"]);

const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,.;:]+|[\s,.;:]+$/g, "");

export function splitTheLine(said: string): Split {
  const whole: Split = { thing: said, where: null, place: null, beside: false };
  if (!ADDING.test(said)) return whole;
  const h = HERE.exec(said);
  if (h) return { thing: tidy(said.slice(0, h.index) + " " + said.slice(h.index + h[0].length)), where: "here", place: null, beside: false };
  JOIN.lastIndex = 0;
  for (let m = JOIN.exec(said); m; m = JOIN.exec(said)) {
    const word = m[1]!.toLowerCase();
    const after = said.slice(m.index + m[0].length);
    if (NEEDS_DETERMINER.has(word) && !/^(?:the|a|an|my|this|that|our|these|those|\d|w\s|e\s|west|east|saint|st\.?\s)/i.test(after) && !/^[A-Z]/.test(after)) continue;
    const thing = tidy(said.slice(0, m.index));
    const [place, purpose] = cutThePurpose(tidy(after.replace(POLITE, "")));
    if (!thing || !place) continue;
    return { thing, where: "place", place, beside: JOINS.find((j) => j.re === word)!.beside, ...(purpose ? { purpose } : {}) };
  }
  return whole;
}

/** A route keeps two endpoint descriptions for one contextual lookup. Missing ends are empty strings. */
export interface SplitRoute { thing: string; from: string; to: string;
  /** Why the path is wanted, cut from before its ends or after them ("so kids can ride safely"): its note. Absent when none. */
  purpose?: string }
/** "The whole length (of the ramp)", "the full stretch", "end to end", with the verb that runs it ("running", "that runs",
 *  "along", "down"): the road's two ends, said once (Eric, 11/22: "a bike path running the whole length"). */
const WHOLE = /\s*\b(?:(?:(?:that|which)\s+)?(?:running|runs|run|going|goes|go|along|down|up|over|across|for|covering|spanning)\s+)?(?:(?:the|its)\s+)?(?:(?:whole|full|entire)\s+(?:length|way|stretch)|length)(?:\s+of\s+(.+))?$|\s*\b(?:(?:running|going|all the way)\s+)?(?:from\s+)?end\s+to\s+end\b(.*)$/i;
/** The words that start a command, not a request for something new ("show me the whole length of the ramp"). */
export const COMMAND_START = /^(?:please\s+)?(?:show|find|where|go|take|hide|what|turn|fly|zoom|open|vote)\b/i;

/** A line asking for a path along a road's whole length, as two ends the route lookup reads: "the whole length of X"
 *  and "the whole length". The verb for adding is not needed: "a bike path running the whole length" asks for one. */
export function splitWholeLength(said: string): SplitRoute | null {
  if (COMMAND_START.test(said)) return null;
  const clean = tidy(said.replace(POLITE, ""));
  const m = WHOLE.exec(clean);
  if (!m) return null;
  if (!/whole|full|entire|end\s+to\s+end/i.test(m[0]) && !/\blength\s+of\b/i.test(m[0])) return null;
  const of = tidy(m[1] ?? m[2] ?? "").replace(/^(?:of|along)\s+/i, "");
  return { thing: tidy(clean.slice(0, m.index)), from: of ? `the whole length of ${of}` : "the whole length", to: "the whole length" };
}

export function splitRouteLine(said: string): SplitRoute | null {
  if (COMMAND_START.test(said)) return null;
  const whole = splitWholeLength(said);
  if (whole) return whole;
  const clean = tidy(said.replace(POLITE, ""));
  const reason = PURPOSE.exec(clean);
  const joins = /\b(from|between)\s+/gi;
  for (let join = joins.exec(clean); join; join = joins.exec(clean)) {
    if (/\bacross\s+$/i.test(clean.slice(0, join.index))) return null;
    const ends = clean.slice(join.index + join[0].length);
    // a "from" before a verb ("from crossing") is no start; a capitalised name ending in -ing ("Sterling Place") is (log, 11/22)
    if (/^[a-z]+ing\b/.test(ends)) continue;
    const delimiter = join[1]!.toLowerCase() === "between" ? /\s+and(?:\s+|$)/i : /\s+to(?:\s+|$)/i;
    const d = delimiter.exec(ends);
    // a reason said before the ends ("so kids can ride safely from ... to ..."): cut out, kept as the purpose; a "from"
    // inside the reason with no far end after it ("to keep kids from the road") is part of the reason, never a start
    const before = reason && reason.index < join.index ? reason.index : join.index;
    if (before < join.index && !d) continue;
    // the ends need a thing before them ("a bike path from ... to ..."); ends alone are a later turn's (30 joins them)
    if (!ADDING.test(said) && !clean.slice(0, before).trim()) return null;
    const thing = tidy(clean.slice(0, before));
    const [from, fromWhy] = cutThePurpose(tidy(d ? ends.slice(0, d.index) : ends));
    const [to, toWhy] = cutThePurpose(tidy(d ? ends.slice(d.index + d[0].length) : ""));
    const purpose = [before < join.index ? tidy(clean.slice(before, join.index)) : null, fromWhy, toWhy].filter(Boolean).join(" ");
    return { thing, from, to, ...(purpose ? { purpose } : {}) };
  }
  return null;
}

// what comes before the thing: "add", "put", "place" ... or "I want", "we need", "could you add", "I'd like" ... and "please"
const COMMAND = /^(?:(?:please|can you|could you|would you|i(?:'|’)d like to|i would like to|i want to|let(?:'|’)s|we should|we could)\s+)*(?:(?:add|put|place|build|install|plant|create|make)\s+|(?:i|we)\s+(?:want|need|would like|(?:'|’)d like|wish for|could use|should have)\s+|(?:i|we)(?:'|’)d like\s+|(?:there should be|we need|i need|i want|want|need|get)\s+)?/i;
const ARTICLES = /^(?:(?:a|an|the|another|new|one more|one|some|more)\s+)+/i;
const normal = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Whether the requested thing starts with a type's spoken name, allowing a following description. */
export function startsWithType(said: string, names: readonly string[]): boolean {
  const described = normal(tidy(said).replace(COMMAND, "")).replace(ARTICLES, "");
  return names.some((n) => {
    const name = normal(n).replace(ARTICLES, "");
    return !!name && (described === name || described.startsWith(name + " "));
  });
}

/** The note a line leaves: what was said beyond the type's own name, as heard, without the command ("add", "place",
 *  "put") and without the place ("here", "by the tennis courts"). Null when the line said nothing more than the type. */
export function noteOf(said: string, names: readonly string[]): string | null {
  const split = splitTheLine(said);
  const [thing, ownReason] = split.where ? [split.thing, null] : cutThePurpose(split.thing);
  const purpose = split.purpose ?? ownReason;
  const described = tidy(thing).replace(COMMAND, "").replace(/[\s,]+please$/i, "");
  const plain = normal(described).replace(ARTICLES, "");
  const plural = (w: string) => w.replace(/(?:es|s)$/, "");
  if (!purpose && (!plain || names.some((n) => normal(n) === plain || plural(normal(n)) === plural(plain)))) return null;
  const note = [described, purpose].filter(Boolean).join(" ");
  return (note.charAt(0).toUpperCase() + note.slice(1)).slice(0, 500);
}

/** What a thing the Add menu has no kind for is called, from the words that ask for it ("add a gate by the tunnel"
 *  is "Gate"): only after a word for adding and "a", "an", "some", "another" or "more", at most five words, without
 *  its place, its reason or what it is made of. Null when the words name nothing ("add it", "I want to go there"). The
 *  map offers it as a create-your-own of that name, as the Add menu's search offers what was typed (log, 11/22). */
export function thingNamed(said: string): string | null {
  const name = thingSaid(said);
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : null;
}

/** thingNamed's words as said, their casing kept ("gate", "Little Free Library"): a create-your-own's name in the confirm line. */
export function thingSaid(said: string): string | null {
  const split = splitTheLine(said);
  const asked = cutThePurpose(tidy(split.where ? split.thing : said))[0];
  // only the explicit verbs for building: "I need a better view" or "we want a closer look" asks for nothing to be built (review, 11/23)
  const m = /^(?:(?:please|can you|could you|would you|let(?:'|’)s|we should|we could|i(?:'|’)d like to|i want to|i would like to)\s+)*(?:add|put|place|build|install|create|make)\s+(?:(?:a|an|some|another|one more|more)\s+)(?:new\s+)?(.+)$/i.exec(asked);
  if (!m) return null;
  const words = m[1]!.split(/\s+(?:between|from|with|that|which|for|made of|so|to|here|there|please|by|near|at|in|on|beside)\b/i)[0]!.replace(/[^\p{L}\p{N}' -]+/gu, " ").trim().split(/\s+/);
  if (!words[0] || words.length > 5 || /^(?:thing|things|something|stuff|one|it|this|that|more|else)$/i.test(words.join(" "))) return null;
  if (words.some((w) => ABSTRACT.test(w))) return null;
  return words.join(" ").slice(0, 60);
}

/** Nouns no one builds: a line asking for one ("make a decision", "add a better view") names no thing. */
const ABSTRACT = /^(?:time|times|minute|minutes|moment|second|seconds|view|views|look|looks|idea|ideas|way|ways|chance|decision|choice|change|changes|difference|sense|feeling|break|rest|question|questions|answer|try|go|plan|thought|thoughts|point|reason|help)$/i;
