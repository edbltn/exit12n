// What happens after a line is heard, without the DOM: the line is shown, decided, and either done at once (a move, a
// list, a layer) or said back with one tap to confirm (a vote, a new proposal). Nothing is ever written from speech
// alone, and a line the endpoint is not sure of is said to be not understood and does nothing.
// Each line is also looked up in the area's voice index (POST /api/decide/place) at the same time: a place it names
// (the bench by the 96th Street steps) is where the camera goes, or where a new proposal said with it is put.
import { ADDABLE_TYPES, listTheActions, namesOf, placesFor, sayBack, writes, type LayerSwitch, type VoiceAction } from "./10-list-the-actions";
import type { Decided, FoundPlace, FoundRoute, Spot } from "./20-ask-for-a-decision";
import { ADDING, COMMAND_START, noteOf, splitTheLine, splitRouteLine, splitWholeLength, startsWithType, thingSaid, type SplitRoute } from "./22-split-the-line";
import { sayHere, type Here } from "./24-find-where-here-is";
import type { DecideChoice } from "./10-list-the-actions";
import { CUSTOM_TYPE_ID, TYPES_BY_ID, MENU_IS_LIMITED, HAS_PATHS, PATH_PRESETS, typesOfKind } from "@vote-on-proposals/10-define-proposal-types";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { Input, Source, Turn } from "./35-record-each-turn";

export { ADDING };

/** A thing the area's Add menu has no kind for, asked for outright ("add a gate by the tunnel"): a create-your-own
 *  under the name said, where the menu offers create-your-own. Null when the words name no thing (log, 11/22). */
export function customOf(said: string): Extract<VoiceAction, { kind: "add" }> | null {
  if (COMMAND_START.test(said) || !ADDABLE_TYPES.some((t) => t.id === CUSTOM_TYPE_ID)) return null;
  const name = thingSaid(said);
  if (!name) return null;
  // a kind the menu has ("a bench made of sleepers") that the model was unsure of is not understood, never a create-your-own (review, 11/23)
  if (ADDABLE_TYPES.some((t) => t.id !== CUSTOM_TYPE_ID && startsWithType(name, namesOf(t.id)))) return null;
  // the name as said in the confirm line ("a Little Free Library" keeps its capitals); the label starts with a capital
  return { kind: "add", typeId: CUSTOM_TYPE_ID, name, label: name.charAt(0).toUpperCase() + name.slice(1) };
}

/** The names a new proposal's words are told apart from its note by: a create-your-own's own name, else its kind's. */
const namesFor = (a: Extract<VoiceAction, { kind: "add" }>): string[] => (a.label ? [a.name] : namesOf(a.typeId));

const describesPath = (thing: string): boolean => typesOfKind("line").some((t) => startsWithType(thing, namesOf(t.id)));

/** The one kind of path the words name outright ("I want a bike path", "make a cycle path", "a protected bike lane"):
 *  the type whose longest spoken name the words start with; null when none, or two tie. The words said outright stand
 *  over an unsure model (Eric, 11/22: "bike path" got 0.124 from the model and the page refused a path it had read). */
export function pathTypeSaid(thing: string): string | null {
  const named = typesOfKind("line").map((t) => ({ id: t.id, len: Math.max(0, ...namesOf(t.id).filter((n) => startsWithType(thing, [n])).map((n) => n.length)) }))
    .filter((t) => t.len > 0).sort((a, b) => b.len - a.len);
  return named.length && (named.length === 1 || named[0]!.len > named[1]!.len) ? named[0]!.id : null;
}

/** The recent voice conversation the model hears, and a later line may finish (Eric, 11/22: "a bike path" in one turn,
 *  "the whole length" in the next): at most this many turns, none older than this, cleared once a write is confirmed. */
export const CONVERSATION_TURNS = 4;
export const CONVERSATION_MS = 180_000;
/** One turn of it: what was decided (a joined line's whole words), what the map answered, and whether it asked for more. */
interface SaidTurn { said: string; at: number; answer: string; open: boolean }

/** A line that carries on an unfinished request rather than making a new one: the whole length, or ends and places
 *  that begin with their joining word ("to the top", "from the bottom of the ramp", "by the tennis courts"). */
export function carriesOn(said: string): boolean {
  if (ADDING.test(said) || COMMAND_START.test(said)) return false;
  return !!splitWholeLength(said) || /^(?:and\s+)?(?:from|between|to|along|across|down|up|near|by|next to|beside|behind|in front of|at|on|in|around|through|over)\b/i.test(said.trim());
}

/** What the map does for voice; 05-start-the-app.ts fills it from the steps. */
export interface VoiceActions {
  submissions(): readonly Submission[];
  /** The proposal whose card is open, for a vote. */
  openProposal(): { id: string; name: string } | null;
  goToProposal(id: string): void;
  goToPlace(view: string): void;
  openTop(): void;
  firstView(): void;
  /** Vote on the proposal `id` (the one that was open when the vote was said back). */
  vote(dir: 1 | -1, id: string): Promise<void>;
  setLayer(layer: Exclude<LayerSwitch, "both">, on: boolean): void | Promise<void>;
  /** Arm the type and put it down at `at` (local metres), else the middle of the view, as the Add menu and a tap would;
   *  `note` is what was said beyond the type's name, kept as the new proposal's note. */
  startAdding(typeId: string, at?: [number, number], note?: string | null, label?: string): Promise<void>;
  /** Draw one routed line after confirmation, through the same tools as a hand-drawn path. */
  startPath?(typeId: string, from: [number, number], to: [number, number], note: string | null): Promise<void>;
  /** Where "here" is: the spot the blue figure stands on (the view's focus), whether the editable board holds it; no
   *  location is asked. Absent, "here" is not available. */
  whereTheFigureStands?(): Promise<Here>;
  /** A point beside a place (local metres), a few metres off what stands there on ground that can hold it; null when there is none. */
  besideThe?(centre: [number, number]): Promise<[number, number] | null>;
  /** Fly the camera to a point (local metres) at a distance, keeping its heading. Without it, places are not looked up. */
  goToSpot?(x: number, y: number, distance: number): void;
  /** Where the camera looks now (local metres), to tell apart places that share a name. */
  focus?(): [number, number];
  /** The area's named views, or null for Exit 12N (whose views are the places of 10's PLACES). */
  areaViews?: readonly string[] | null;
}

/** How far the camera stands from what it flies to: a place's tile, a street, a band of five streets. */
export const SPOT_DISTANCE = { place: 140, street: 320, band: 700 } as const;
/** A place found below this confidence is not flown to. */
export const MIN_PLACE_CONFIDENCE = 0.3;

type Target = { spot: Spot; at: [number, number]; distance: number };

function targetOf(f: FoundPlace): Target | null {
  if (f.confidence < MIN_PLACE_CONFIDENCE) return null;
  if (f.status === "place" && f.place) return { spot: f.place, at: f.place.centre ?? [f.place.x, f.place.y], distance: SPOT_DISTANCE.place };
  if (f.status === "partial" && f.node) return { spot: f.node, at: [f.node.x, f.node.y], distance: f.node.kind === "band" ? SPOT_DISTANCE.band : SPOT_DISTANCE.street };
  return null;
}

export type VoiceState = "idle" | "listening" | "thinking" | "said" | "confirm";
export interface VoiceView { state: VoiceState; heard: string; line: string }

/** Below this the endpoint's answer is treated as not understood (its local guesses without a model sit at 0.5 and under). */
export const MIN_ACT_CONFIDENCE = 0.3;
/** A confirmation not tapped in this long goes away and nothing is written. */
export const CONFIRM_MS = 10_000;

export type Outcome =
  | { did: "done" | "asked"; action: VoiceAction; by: Decided["by"]; place?: string }
  | { did: "not-understood" | "needs-open" | "refused"; action: VoiceAction | null; by: Decided["by"] };

/** What waits for the one tap: a vote or a new proposal, where it goes (none: the middle of the view), what was said
 *  beyond its type (its note), where that place came from (for the voice log) and what is said once it is down. */
interface Pending { route?: { from: [number, number]; to: [number, number] }; action: VoiceAction; at?: [number, number]; note: string | null; source: Source | null; after: string | null }

export class VoiceFlow {
  private pending: Pending | null = null;
  private recent: SaidTurn[] = [];
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  /** The record of the turn that is waiting for its tap (35): the tap, the cancel or the lapse settles it. */
  private pendingTurn: Turn | null = null;
  /** Each line heard takes the next number; an answer that comes back after a newer line was heard is dropped. */
  private latest = 0;
  view: VoiceView = { state: "idle", heard: "", line: "" };

  constructor(private readonly deps: {
    actions: VoiceActions;
    /** `context`: the recent conversation, oldest first, for the model (empty when there is none). */
    decide(question: string, choices: readonly DecideChoice[], context?: string): Promise<Decided>;
    /** The place the words describe, in the area's voice index; `walk` false: the free local steps only. Absent, no
     *  place is looked up. */
    findPlace?(question: string, near: [number, number] | null, walk: boolean): Promise<FoundPlace>;
    findRoute?(from: string, to: string, near: [number, number] | null): Promise<FoundRoute>;
    show(v: VoiceView): void;
    /** The voice log (35): a record for each line heard. Absent, nothing is recorded. */
    turns?: { begin(input: Input): Turn };
    /** The clock for the conversation's bound (tests). */
    now?: () => number;
  }) {}

  /** The recent conversation as it stands: within its bound of turns and time. */
  private conversation(): SaidTurn[] {
    const t = (this.deps.now ?? Date.now)();
    this.recent = this.recent.filter((r) => t - r.at <= CONVERSATION_MS).slice(-CONVERSATION_TURNS);
    return [...this.recent];
  }

  /** The words of this turn sent with each decision: the earlier turns, never the line itself. */
  private context = "";

  /** Keep a turn for the conversation: open when it asked for more of a new proposal or path (a question, a missing end). */
  private remember(said: string, o: Outcome): void {
    const open = (o.did === "refused" || o.did === "asked" || o.did === "not-understood") && (o.action?.kind === "add" || !!pathTypeSaid(splitRouteLine(said)?.thing ?? said));
    this.recent.push({ said, at: (this.deps.now ?? Date.now)(), answer: o.did === "done" ? "" : this.view.line, open });
    this.conversation();
  }

  private set(v: Partial<VoiceView>): void {
    this.view = { ...this.view, ...v };
    this.deps.show(this.view);
  }

  /** A line carried out with its result in plain sight says nothing about it: the map went there, the thing stands
   *  there, the layer changed. Only what failed, what did nothing visible and what needs him gets a line (`set`). */
  private done(): void {
    this.set({ state: "idle", heard: "", line: "" });
  }

  listening(interim = ""): void {
    this.cancel(false);
    this.set({ state: "listening", heard: interim, line: interim ? `“${interim}”` : "Listening…" });
  }

  /** Recognition ended with nothing or with an error: one quiet line. */
  failed(line: string): void {
    this.cancel(false);
    this.set({ state: "said", heard: "", line });
  }

  idle(): void {
    this.cancel(false);
    this.set({ state: "idle", heard: "", line: "" });
  }

  /** Decide a line and act on it. `turn` is its record when the microphone began one (40); a line handed in without
   *  one (the check's, the debug handle's) gets its own. */
  async heard(text: string, turn: Turn | null = this.deps.turns?.begin("injected") ?? null): Promise<Outcome> {
    const said = text.trim();
    if (turn && !turn.record.heard) turn.final(said);
    const earlier = this.conversation();
    this.context = earlier.map((t) => `“${t.said.slice(0, 200)}” → ${t.answer.slice(0, 160) || "done"}`).join("\n");
    if (this.context) this.context = "Earlier in this voice conversation, oldest first:\n" + this.context;
    // a line that finishes an unfinished request is decided with it: "add a bike path", then "the whole length"
    const open = [...earlier].reverse().find((t) => t.open) ?? null;
    let line = open && carriesOn(said) ? `${open.said} ${said}` : said;
    let got: Awaited<ReturnType<VoiceFlow["decideAndAct"]>>;
    /** This line's own count (decideAndAct sets it): a newer line or a cancel moves `latest` past it. */
    const mine = { n: 0 };
    try {
      got = await this.decideAndAct(line, turn, true, mine);
      if (open && line === said && got.outcome.did === "not-understood" && !got.superseded && !COMMAND_START.test(said)) {
        line = `${open.said} ${said}`; // not understood alone: it may still finish what was asked before
        const again = await this.decideAndAct(line, turn, true, mine);
        if (again.outcome.did !== "not-understood") got = again; else line = said;
      }
    } catch (e) {
      // what the map was to do threw: the turn still leaves its record, and he is asked to say it again (log, 11/22);
      // when a newer line took over meanwhile, the view is that line's, and this one ends as superseded (review, 11/23)
      console.warn("Voice", e);
      const error = `flow: ${e instanceof Error ? e.message : String(e)}`;
      if (mine.n !== this.latest) {
        void turn?.end({ did: "superseded", action: null, line: "", error });
        return { did: "not-understood", action: null, by: "local" };
      }
      this.set({ state: "said", line: "That did not work. Please say it again." });
      void turn?.end({ did: "error", action: null, line: this.view.line, error });
      return { did: "not-understood", action: null, by: "local" };
    }
    if (line !== said && open) open.open = false; // carried on: the joined line is the request now
    const o = got.outcome;
    if (!got.superseded) this.remember(line, o);
    const asked = o.did === "asked";
    if (asked) this.pendingTurn = turn;
    // a line a newer one overtook did nothing and showed nothing of its own
    void turn?.end({ did: got.superseded ? "superseded" : o.did, action: got.recorded ?? o.action, line: got.superseded ? "" : this.view.line, at: got.at ?? null,
      source: got.source ?? null, noted: got.noted ?? false });
    return o;
  }

  private async decideAndAct(said: string, turn: Turn | null, allowRoute = true, token: { n: number } = { n: 0 }): Promise<{ outcome: Outcome; at?: [number, number]; superseded?: boolean; recorded?: VoiceAction; source?: Source; noted?: boolean }> {
    this.cancel(false);
    const mine = ++this.latest;
    token.n = mine;
    this.set({ state: "thinking", heard: said, line: `“${said}”` });
    const acts = this.deps.actions;
    const list = listTheActions(acts.submissions(), placesFor(acts.areaViews ?? null));
    // a line that asks for something new holds a thing and, often, a place ("add a bike rack to the tennis courts on the
    // north end", "place a fountain here"): the endpoint is asked about the thing, the voice index about the place
    const route = allowRoute ? splitRouteLine(said) : null;
    const pathThing = route?.thing ?? splitTheLine(said).thing;
    if (MENU_IS_LIMITED && ADDING.test(said) && describesPath(pathThing)) {
      const named = pathTypeSaid(pathThing);
      if (!HAS_PATHS || (named && !PATH_PRESETS.some((t) => t.id === named))) {
        this.set({ state: "said", line: HAS_PATHS ? "That kind of path is not available on this map." : "Paths are not available on this map." });
        return { outcome: { did: "refused", action: null, by: "local" } };
      }
    }
    if (route) return this.askForPath(route, list, turn, mine, said, token);
    const split = splitTheLine(said);
    const thingText = split.where ? split.thing : said;
    const placeText = split.where === "place" ? split.place! : said;
    // the place's free local steps alongside the action; the model's walk only afterwards, and only when a place is wanted
    // (nothing else understood, a move, or a new proposal), so a vote or a layer never waits for it or spends on it
    const near = acts.focus?.() ?? null;
    const find = acts.goToSpot && split.where !== "here" ? this.deps.findPlace : undefined;
    const timed = async <T>(p: Promise<T>): Promise<[T, number]> => { const t = performance.now(); const v = await p; return [v, performance.now() - t]; };
    // where "here" is is asked only once the line has turned out to add something there (below): the words that split a
    // line ("want", "need", "more" with "here") sit in questions too, and a question that holds "here" is not a placing.
    const standing = (): Promise<Here> | null => (acts.whereTheFigureStands ? acts.whereTheFigureStands().catch((): Here => ({ kind: "off", why: "unavailable" })) : null);
    const looking = async (): Promise<FoundPlace | null> => {
      if (!find) return null;
      const f = await find(placeText, near, false);
      // the place words found nothing: the whole line may still be a name ("the bench by the 96th Street steps")
      return f.status === "none" && placeText !== said ? await find(said, near, false) : f;
    };
    let [[d, decideMs], looked] = await Promise.all([timed(this.deps.decide(thingText, list.choices, this.context)), find ? timed(looking()) : Promise.resolve(null)]);
    let action = d.action ? list.actionOf(d.action) ?? null : null;
    if (action && d.confidence < MIN_ACT_CONFIDENCE) action = null;
    const pathNamed = action ? null : pathTypeSaid(thingText); // "build a bike path": a path said outright, the endpoint unsure
    if (pathNamed) action = list.actionOf(`add:${pathNamed}`) ?? null;
    // a thing asked for outright that no kind is (a gate, a little free library): a create-your-own of that name
    const unlisted = customOf(said);
    // a word match (the fallback without the model, or the local match on a word of the place: "... and the playground")
    // is no reason to override the thing named: when the words name an unlisted thing (customOf already refuses a kind the menu has), that guess gives way (page check, 11/24)
    if (action?.kind === "add" && (d.by === "fallback" || d.by === "local") && unlisted && !pathNamed) action = null;
    if (split.where && action?.kind !== "add") { // the thing alone was not an addition: the whole line may be something else
      const [again, againMs] = await timed(this.deps.decide(said, list.choices, this.context));
      const other = again.action ? list.actionOf(again.action) ?? null : null;
      if (other && again.confidence >= MIN_ACT_CONFIDENCE && !(other.kind === "add" && (again.by === "fallback" || again.by === "local") && unlisted)) { d = again; decideMs = againMs; action = other; }
    }
    // a line that starts with a verb for building and names an unlisted thing asks for a new one, never to go to a namesake
    // already proposed ("add a gate" with a Gate on the map: another gate) (page check, 11/24)
    if (unlisted && action && action.kind !== "add") action = null;
    if (!action && unlisted) action = unlisted;
    const quick: FoundPlace | null = looked ? looked[0] : null;
    turn?.decided(d, decideMs);
    if (looked && quick) turn?.placed(quick, looked[1], false);
    if (mine !== this.latest) return { outcome: { did: "not-understood", action: null, by: d.by }, superseded: true }; // a newer line was heard meanwhile
    // "the skate park" names the one already there, not a new one: a new proposal needs a word for adding
    // Exit 12N's Saint Clair Place contains the verb "place": an explicit move still means navigation, on every area.
    if (action?.kind === "add" && quick?.how === "named" && (!ADDING.test(said)
      || (/^(?:please\s+)?(?:go to|take me to|show me)\b/i.test(said)))) action = null;
    let found = quick;
    const wantsPlace = !action || action.kind === "add" || ((action.kind === "go-place" || action.kind === "go-proposal") && d.by !== "local");
    if (find && found?.status === "none" && wantsPlace) {
      const [walked, walkMs] = await timed(find(placeText, near, true));
      found = walked;
      turn?.placed(walked, walkMs, true);
      if (mine !== this.latest) return { outcome: { did: "not-understood", action: null, by: d.by }, superseded: true };
    }
    // A path without two endpoint descriptions can never fall through to point placement.
    if (action?.kind === "add" && TYPES_BY_ID.get(action.typeId)?.kind === "line") {
      this.set({ state: "said", line: `Where should the ${action.name} run? Say from one place to another, or the whole length.` });
      return { outcome: { did: "refused", action, by: d.by } };
    }
    const target = found ? targetOf(found) : null;
    if (target && (!action || placeWins(action, d, found!))) {
      acts.goToSpot!(target.at[0], target.at[1], target.distance);
      this.done(); // the camera is there: nothing to say about it
      return { outcome: { did: "done", action: { kind: "go-place", view: target.spot.id, name: target.spot.label }, by: found!.by, place: target.spot.id }, at: target.at };
    }
    if (action?.kind === "add") {
      const note = noteOf(said, namesFor(action));
      if (split.where === "here") return this.askToAddHere(action, d, note, await standing(), mine);
      if (split.where === "place" && !(target && found?.status === "place")) {
        // a place was said and the index has none like it ("by the moon", "in a shady spot"): say so, and offer the middle of the view
        this.arm({ action, note, source: "view", after: null });
        this.set({ state: "confirm", line: `Could not find “${split.place}”. Put a new ${action.name} in the middle of the view?` });
        return { outcome: { did: "asked", action, by: d.by }, source: "view", noted: !!note };
      }
      if (target && found?.status === "place") { // a new proposal goes on one place, never an area's middle
        // at a named place (or beside it): show the place first, then wait for the tap
        acts.goToSpot!(target.at[0], target.at[1], target.distance);
        let at = target.at, source: Source = "place";
        if (split.beside && acts.besideThe) {
          const spot = found.place!;
          const off = await acts.besideThe([spot.x, spot.y]);
          if (mine !== this.latest) return { outcome: { did: "not-understood", action: null, by: d.by }, superseded: true };
          if (off) { at = off; source = "beside"; }
        }
        this.arm({ action, at, note, source, after: null });
        // asked to go beside and no ground there can hold it: it is put on the place, and the line says so
        const wanted = split.beside && !!acts.besideThe && source !== "beside";
        this.set({ state: "confirm", line: wanted ? `No clear ground beside ${target.spot.label}. Put a new ${action.name} on it?` : `Put a new ${action.name} ${source === "beside" ? "beside" : "at"} ${target.spot.label}?` });
        return { outcome: { did: "asked", action, by: d.by, place: target.spot.id }, at, source, noted: !!note };
      }
    }
    if (!action) {
      this.set({ state: "said", line: `“${said}”: not sure what to do with that` });
      return { outcome: { did: "not-understood", action: null, by: d.by } };
    }
    const open = this.deps.actions.openProposal();
    if (action.kind === "vote" && !open) {
      this.set({ state: "said", line: sayBack(action, null) });
      return { outcome: { did: "needs-open", action, by: d.by } };
    }
    if (writes(action)) {
      const note = action.kind === "add" ? noteOf(said, namesFor(action)) : null;
      this.arm({ action: action.kind === "vote" ? { ...action, id: open!.id } : action, note, source: action.kind === "add" ? "view" : null, after: null }); // the vote stays with the proposal it named
      this.set({ state: "confirm", line: sayBack(action, open?.name ?? null) });
      // the record names the proposal the vote is on; a new proposal "here" has no place in it (the middle of the view
      // may be where the visitor stands, and the log keeps no position)
      return { outcome: { did: "asked", action, by: d.by }, recorded: this.pending!.action, source: this.pending!.source ?? undefined, noted: !!note };
    }
    await this.run(action);
    this.done();
    return { outcome: { did: "done", action, by: d.by } };
  }

  private async askForPath(route: SplitRoute, list: ReturnType<typeof listTheActions>, turn: Turn | null, mine: number, said: string, token: { n: number } = { n: 0 }): Promise<{ outcome: Outcome; superseded?: boolean; source?: Source; noted?: boolean }> {
    const started = performance.now();
    const nothing: Decided = { action: null, confidence: 0, by: "local", cached: false };
    const [d, found] = await Promise.all([
      route.thing ? this.deps.decide(route.thing, list.choices, this.context) : Promise.resolve(nothing),
      route.thing && route.from && route.to && this.deps.findRoute ? this.deps.findRoute(route.from, route.to, this.deps.actions.focus?.() ?? null) : Promise.resolve(null),
    ]);
    let decided = d.action && d.confidence >= MIN_ACT_CONFIDENCE ? list.actionOf(d.action) ?? null : null;
    // a fallback's guess of another kind gives way to an unlisted thing named outright (as in decideAndAct, page check, 11/24)
    if (decided?.kind === "add" && (d.by === "fallback" || d.by === "local") && customOf(said)) decided = null;
    // the kind of path the words name outright goes before the endpoint's pick (the model's, when it was unsure)
    const named = pathTypeSaid(route.thing);
    const action = (named ? list.actionOf(`add:${named}`) : null) ?? decided;
    turn?.decided(d, performance.now() - started);
    if (mine !== this.latest) return { outcome: { did: "not-understood", action: null, by: d.by }, superseded: true };
    const refuse = (line: string) => {
      this.set({ state: "said", line });
      return { outcome: { did: "refused" as const, action, by: d.by } };
    };
    // A point can describe its material or a position between places. Its decoded kind,
    // rather than an ever-growing list of words before "from", selects the ordinary flow.
    if (action?.kind === "add" && TYPES_BY_ID.get(action.typeId)?.kind === "point" && !describesPath(route.thing)) return this.decideAndAct(said, turn, false, token);
    // no kind at all and no path named: its "from" or "between" was not a path's ends, and the ordinary flow decides it (log, 11/22)
    if (!action && !describesPath(route.thing)) return this.decideAndAct(said, turn, false, token);
    if (action?.kind !== "add" || TYPES_BY_ID.get(action.typeId)?.kind !== "line") return refuse(route.thing ? "Which kind of path should connect those places? Say bike lane, footpath, boardwalk ..." : "Which kind of path should run there? Say bike lane, footpath, boardwalk ...");
    if (!route.from || !route.to) return refuse(`From ${route.from || route.to || "where"} to where? Say the other end, or the whole length.`);
    if (!this.deps.actions.startPath) return refuse("Paths are not available on this map.");
    if (!found || found.status !== "route" || !found.from || !found.to || found.confidence < MIN_PLACE_CONFIDENCE) return refuse(found?.message ?? "Could not find both path ends. Please name the start and end.");
    const from: [number, number] = [found.from.x, found.from.y], to: [number, number] = [found.to.x, found.to.y];
    if (![...from, ...to].every(Number.isFinite) || Math.hypot(from[0] - to[0], from[1] - to[1]) < 0.5) return refuse("Please name two different path ends.");
    // what was said of the path beyond its kind, then why it is wanted (review, 11/23)
    const said1 = noteOf(route.thing, namesOf(action.typeId));
    const joined = [said1, route.purpose ?? null].filter(Boolean).join(" ");
    const note = joined ? (joined.charAt(0).toUpperCase() + joined.slice(1)).slice(0, 500) : null;
    this.arm({ action, route: { from, to }, note, source: "place", after: null });
    this.set({ state: "confirm", line: `Draw a new ${action.name} from ${found.from.label} to ${found.to.label}?` });
    return { outcome: { did: "asked", action, by: d.by }, source: "place", noted: !!note };
  }

  /** "Here" said with a thing to add: the new proposal waits for the one tap at the spot the blue figure stands on, which
   *  is already in view, so the camera stays. Where the figure is off the editable board, the line says what to do and
   *  nothing waits. */
  private async askToAddHere(action: Extract<VoiceAction, { kind: "add" }>, d: Decided, note: string | null, here: Here | null, mine: number): Promise<{ outcome: Outcome; at?: [number, number]; superseded?: boolean; source?: Source; noted?: boolean }> {
    if (mine !== this.latest) return { outcome: { did: "not-understood", action: null, by: d.by }, superseded: true };
    const h: Here = here ?? { kind: "off", why: "unavailable" };
    if (h.kind !== "figure") {
      this.set({ state: "said", line: sayHere(h)! });
      return { outcome: { did: "refused", action, by: d.by } };
    }
    this.arm({ action, at: h.at, note, source: "view", after: null }); // the figure stands at the view's focus: the record's "view"
    this.set({ state: "confirm", line: `Put a new ${action.name} here?` });
    return { outcome: { did: "asked", action, by: d.by }, source: "view", noted: !!note }; // the record keeps where it came from, never where
  }

  private arm(p: Pending): void {
    this.pending = p;
    this.pendingTimer = setTimeout(() => this.cancel(true, "lapsed"), CONFIRM_MS);
  }

  /** The one tap that lets a vote or a new proposal through. */
  async confirm(): Promise<boolean> {
    const p = this.pending;
    const turn = this.pendingTurn;
    if (!p) return false;
    const a = p.action;
    this.cancel(false, null);
    try {
      if (a.kind === "add" && p.route) {
        if (!this.deps.actions.startPath) throw new Error("Paths are not available");
        await this.deps.actions.startPath(a.typeId, p.route.from, p.route.to, p.note);
      } else if (a.kind === "add") await this.deps.actions.startAdding(a.typeId, p.at, p.note, a.label);
      else await this.run(a);
    } catch (e) {
      console.warn("Voice", e);
      this.set({ state: "said", line: a.kind === "vote" ? "The vote did not go through" : p.route ? "Could not route this path. Please choose different ends or a narrower path." : "It could not be placed here" });
      void turn?.confirm("failed", this.view.line);
      return false;
    }
    this.recent = []; // the request is finished: what was said before it is no part of the next one
    // it is down, and the card or the object shows it: only what he could not see (the edge it was put at) is said
    if (p.after) this.set({ state: "said", line: p.after }); else this.done();
    void turn?.confirm("confirmed", this.view.line);
    return true;
  }

  /** Drop what waits for a tap. `how` is what its record says became of it (null: the caller says, as confirm does). */
  cancel(show = true, how: "cancelled" | "lapsed" | null = "cancelled"): void {
    ++this.latest; // invalidate any lookup still resolving, even before a confirmation exists
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    const had = this.pending;
    const turn = this.pendingTurn;
    this.pending = null;
    this.pendingTurn = null;
    if (had && how) void turn?.confirm(how);
    if (show && had) {
      // a confirmation nobody tapped is said to have lapsed: a placing that quietly vanished looked like one that never heard
      if (how === "lapsed") this.set({ state: "said", heard: "", line: `${had.action.kind === "vote" ? "Not voted" : "Not placed"}: no tap within ${CONFIRM_MS / 1000} seconds. Say it again, then tap Confirm` });
      else this.set({ state: "idle", heard: "", line: "" });
    }
  }

  private async run(a: VoiceAction): Promise<void> {
    const act = this.deps.actions;
    switch (a.kind) {
      case "go-proposal": act.goToProposal(a.id); return;
      case "go-place": act.goToPlace(a.view); return;
      case "top": act.openTop(); return;
      case "first-view": act.firstView(); return;
      case "vote": if (a.id) await act.vote(a.dir, a.id); return;
      case "add": await act.startAdding(a.typeId); return;
      case "layer":
        if (a.layer !== "buildings") await act.setLayer("trees", a.on);
        if (a.layer !== "trees") await act.setLayer("buildings", a.on);
        return;
    }
  }
}

/** Whether a found place goes before the action decided for the same words: a move to a named view or a proposal the
 *  words did not name outright (the model's pick) gives way to a whole place found;
 *  a vote, a list, a layer or a new proposal never does (a new proposal is put at the place instead). */
function placeWins(action: VoiceAction, d: Decided, found: FoundPlace): boolean {
  // a view the words named stands, unless they named a place outright ("north end of the ramp" is not "the ramp")
  if (action.kind === "go-place") return found.status === "place" && (d.by !== "local" || found.how === "named");
  // a proposal's name is a type ("bench"); a place named outright is one spot ("the bench by the 96th Street steps")
  if (action.kind === "go-proposal") return found.status === "place" && (found.how === "named" || (found.by === "local" && d.by !== "local"));
  return false;
}
