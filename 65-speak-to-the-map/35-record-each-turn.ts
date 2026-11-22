// One record for each line said to the map (or typed), sent to the API when the turn ends (POST /api/voice/log,
// 40-vote-on-proposals/54-keep-the-voice-log.py), so that "voice did not work for this" can be looked up afterwards:
// what the phone heard, what the decision endpoint and the voice index made of it, what the map did or the line it
// showed instead, how long each step took, and which build ran on which kind of device. Only where the build turns it
// on (`voiceLogIsOn`: Riverside, staging and production). There it is everyone's use of the
// microphone, and the page says so where the microphone is first tapped (NOTICE). Never the audio (the page has none),
// never an address, never where the visitor is: only whether the page had their location.
//
// A record the API did not take (no connection, a busy API) waits in localStorage and goes on the next load. A turn
// that asked for a tap (a vote, a new proposal) is sent when it asks and again, under the same id, when the tap, the
// cancel or the lapse settles it, so it stays one row.
import { fetchWithin } from "@vote-on-proposals/40-store-through-the-api";
import type { VoiceAction } from "./10-list-the-actions";
import type { Decided, FoundPlace } from "./20-ask-for-a-decision";

/** Whether this build keeps a voice log: only one built with VITE_VOICE_LOG=on (Riverside, staging and production,
 *  70-deploy-the-prototype/10-build-the-client.sh). Anywhere else the page makes no log: nothing is posted, and the
 *  microphone shows no sentence. */
export function voiceLogIsOn(flag: string | undefined = import.meta.env.VITE_VOICE_LOG as string | undefined): boolean {
  return flag === "on";
}

/** The page's one sentence about the log, shown where the microphone is first tapped. */
export const NOTICE = "What you say to the map is kept as text so we can fix what it gets wrong. No audio is kept.";
/** Set once the sentence has been shown on this device. */
export const TOLD_KEY = "exit12n.voiceTold";
const DEVICE_KEY = "exit12n.voiceDevice";
const LABEL_KEY = "exit12n.voiceLabel";
const QUEUE_KEY = "exit12n.voiceLog";
/** Where the records wait for one API. Every environment's page is on the one site and shares its storage, so each
 *  queue is named by the API it belongs to: a record that waited for Riverside's is never sent to staging's. */
export const queueFor = (apiBase: string): string => `${QUEUE_KEY}:${apiBase}`;

/** The caps the API enforces (54-keep-the-voice-log.py), applied here first so a record is never refused for its size. */
export const CAPS = { heard: 500, interim: 200, interims: 5, line: 200, ua: 300, build: 80, id: 80, name: 120, target: 120, error: 60, runnersUp: 5,
  bodyBytes: 8192, queue: 40 } as const;

export type Confirmed = "pending" | "confirmed" | "cancelled" | "lapsed" | "failed";
export type Did = "done" | "asked" | "not-understood" | "needs-open" | "refused" | "error" | "superseded";
/** Where a new proposal's place came from (never the coordinates): gps, the edge of the map (he stood just outside it), the
 *  middle of the view, a place the voice index found, or beside that place. */
export type Source = "gps" | "edge" | "view" | "place" | "beside";
export type Input = "speech" | "typed" | "injected";

/** Who and where a record ran: the same for every turn of a page load. */
export interface Context {
  /** Random, one per page load. */
  session: string;
  /** Random, one per browser, kept in localStorage; not the voter id and not a fingerprint. */
  device: string;
  /** The name the device gave itself (`?device=eric-iphone`), so its records can be told from a visitor's. */
  label: string | null;
  area: string;
  clientBuild: string;
  ua: string;
  viewport: { w: number; h: number; dpr: number };
  /** Opened from the home screen. */
  standalone: boolean | null;
  /** Whether the page had the visitor's location; never the location. */
  locationOn: boolean | null;
}

export interface TurnRecord extends Context {
  id: string;
  clientAt: number;
  input: Input;
  recognizer: { lang: string; final: string; interim: string[]; confidence: number | null; error: string | null } | null;
  heard: string;
  decide: { action: string | null; confidence: number; by: Decided["by"]; cached: boolean; ms: number | null; serverMs: number | null; error: string | null } | null;
  place: { status: FoundPlace["status"]; id: string | null; label: string | null; how: NonNullable<FoundPlace["how"]> | null; by: FoundPlace["by"]; confidence: number;
    score: number | null; runnersUp: { id: string; label: string; score: number }[]; ms: number | null; serverMs: number | null; walked: boolean; walkMs: number | null } | null;
  outcome: { did: Did; kind: string | null; target: string | null; name: string | null; at: [number, number] | null; line: string; confirm: Confirmed | null;
    /** A new proposal's place came from (added 2026-11-16); null for anything else. */
    source: Source | null;
    /** Whether the words said more than the type, and the rest became its note (the words themselves are in `heard`). */
    noted: boolean };
  error: string | null;
  ms: { listen: number | null; decide: number | null; place: number | null; walk: number | null; act: number | null; total: number | null };
}

/** What became of a record sent: kept by the API, worth another go later, or refused for good. */
export type Sent = "kept" | "retry" | "drop";

const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);
const whole = (n: number): number => Math.round(n);

function targetOf(a: VoiceAction): string | null {
  switch (a.kind) {
    case "go-proposal": return a.id;
    case "go-place": return a.view;
    case "add": return a.typeId;
    case "vote": return `${a.dir > 0 ? "+" : "-"} ${a.id ?? "the open proposal"}`;
    case "layer": return `${a.layer} ${a.on ? "on" : "off"}`;
    default: return null;
  }
}

/** One line heard, from the tap to what the map did. The microphone (40) and the flow (30) fill it in as they go. */
export class Turn {
  private readonly r: TurnRecord;
  private readonly began: number;
  private heardAt: number | null = null;
  private decidedAt: number | null = null;
  private ended = false;

  constructor(private readonly log: TurnLog, id: string, input: Input, lang: string | null) {
    this.began = log.clock();
    this.r = {
      id, clientAt: log.now(), ...log.context(), input,
      recognizer: input === "speech" ? { lang: cut(lang ?? "", 35), final: "", interim: [], confidence: null, error: null } : null,
      heard: "", decide: null, place: null,
      outcome: { did: "error", kind: null, target: null, name: null, at: null, line: "", confirm: null, source: null, noted: false },
      error: null, ms: { listen: null, decide: null, place: null, walk: null, act: null, total: null },
    };
    this.r.ua = cut(this.r.ua, CAPS.ua);
    this.r.clientBuild = cut(this.r.clientBuild, CAPS.build);
  }

  get record(): TurnRecord { return this.r; }

  /** Words the recognizer is still changing; the last few are kept. */
  interim(text: string): void {
    const list = this.r.recognizer?.interim;
    if (!list || !text || list.at(-1) === cut(text, CAPS.interim)) return;
    list.push(cut(text, CAPS.interim));
    if (list.length > CAPS.interims) list.shift();
  }

  /** The words that are decided: the recognizer's final transcript with its confidence, or the line typed. */
  final(text: string, confidence: number | null = null): void {
    const said = cut(text.trim(), CAPS.heard);
    this.r.heard = said;
    if (this.heardAt === null) this.heardAt = this.log.clock();
    if (this.r.recognizer) {
      this.r.recognizer.final = said;
      this.r.recognizer.confidence = typeof confidence === "number" && Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null;
      this.r.ms.listen = whole(this.heardAt - this.began);
    }
  }

  /** POST /api/decide's answer and its round trip. */
  decided(d: Decided, ms: number): void {
    this.r.decide = { action: d.action === null ? null : cut(d.action, CAPS.name), confidence: d.confidence, by: d.by, cached: d.cached, ms: whole(ms),
      serverMs: d.ms ?? null, error: d.error ? cut(d.error, CAPS.error) : null };
    this.r.ms.decide = whole(ms);
    this.decidedAt = this.log.clock();
  }

  /** POST /api/decide/place's answer: the first, free look-up, then (`walked`) the model's walk when a place was wanted. */
  placed(f: FoundPlace, ms: number, walked: boolean): void {
    const spot = f.place ?? f.node;
    const before = this.r.place;
    this.r.place = { status: f.status, id: spot ? cut(spot.id, CAPS.id) : null, label: spot ? cut(spot.label, CAPS.name) : null, how: f.how ?? null, by: f.by, confidence: f.confidence,
      score: f.score ?? null, runnersUp: (f.runnersUp ?? []).slice(0, CAPS.runnersUp).map((c) => ({ id: cut(c.id, CAPS.id), label: cut(c.label, CAPS.name), score: c.score })),
      ms: walked ? before?.ms ?? null : whole(ms), serverMs: f.ms ?? null, walked, walkMs: walked ? whole(ms) : null };
    if (walked) this.r.ms.walk = whole(ms); else this.r.ms.place = whole(ms);
    this.decidedAt = this.log.clock();
  }

  /** The turn is over: what the map did (or the line it showed instead). Sent once; a later call changes nothing. */
  end(o: { did: Did; action: VoiceAction | null; line: string; at?: readonly [number, number] | null; error?: string | null; source?: Source | null; noted?: boolean }): Promise<void> {
    if (this.ended) return Promise.resolve();
    this.ended = true;
    const now = this.log.clock();
    const a = o.action;
    this.r.outcome = { did: o.did, kind: a?.kind ?? null, target: a ? (targetOf(a) === null ? null : cut(targetOf(a)!, CAPS.target)) : null,
      name: a && "name" in a ? cut(a.name, CAPS.name) : null, at: o.at ? [whole(o.at[0]), whole(o.at[1])] : null, line: cut(o.line, CAPS.line),
      confirm: o.did === "asked" ? "pending" : null, source: o.source ?? null, noted: o.noted ?? false };
    const why = o.error ?? (this.r.decide?.error ? `decide: ${this.r.decide.error}` : null);
    this.r.error = why ? cut(why, CAPS.error) : null;
    if (this.r.recognizer && o.did === "error" && o.error) this.r.recognizer.error = cut(o.error, 40);
    if (this.decidedAt !== null) this.r.ms.act = whole(now - this.decidedAt);
    this.r.ms.total = whole(now - this.began);
    return this.log.keep(this.r);
  }

  /** The tap, the cancel or the lapse that settled a turn which asked: the same record again, under the same id. */
  confirm(how: Exclude<Confirmed, "pending">, line?: string): Promise<void> {
    if (!this.ended || this.r.outcome.confirm !== "pending") return Promise.resolve();
    this.r.outcome.confirm = how;
    if (line !== undefined) this.r.outcome.line = cut(line, CAPS.line);
    return this.log.keep(this.r);
  }
}

type Kept = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The page's voice log: makes each turn, sends each record, and holds the ones the API did not take until it does. */
export class TurnLog {
  readonly now: () => number;
  readonly clock: () => number;
  readonly context: () => Context;
  private readonly newId: () => string;

  /** The name the records wait under. */
  private readonly queue: string;

  constructor(private readonly deps: { send(record: TurnRecord): Promise<Sent>; context(): Context; storage?: Kept | null; queue?: string; now?(): number; clock?(): number; newId?(): string }) {
    this.queue = deps.queue ?? QUEUE_KEY;
    this.now = deps.now ?? (() => Date.now());
    this.clock = deps.clock ?? (() => performance.now());
    this.context = deps.context;
    this.newId = deps.newId ?? randomId;
  }

  begin(input: Input, lang: string | null = null): Turn {
    return new Turn(this, this.newId(), input, lang);
  }

  /** Each turn's sends, counted: a send that comes back after a later one of the same turn began is out of date. */
  private readonly sends = new Map<string, number>();

  /** Send a record; one the API may yet take waits in storage. Never throws: the log must not break the voice. */
  async keep(record: TurnRecord): Promise<void> {
    const copy = fitted(record);
    const mine = (this.sends.get(copy.id) ?? 0) + 1;
    this.sends.set(copy.id, mine);
    let sent: Sent;
    try { sent = await this.deps.send(copy); } catch { sent = "retry"; }
    // the turn was sent again meanwhile (its Confirm settled): that later copy decides what waits, never this older one
    if (this.sends.get(copy.id) !== mine) return;
    const rest = this.queued().filter((r) => r.id !== copy.id);
    this.write(sent === "retry" ? [...rest, copy] : rest);
  }

  /** The records still waiting, oldest first. */
  queued(): TurnRecord[] { return this.read(this.queue); }

  private read(name: string): TurnRecord[] {
    try {
      const raw = this.deps.storage?.getItem(name);
      const list: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? (list as TurnRecord[]).filter((r) => r && typeof r.id === "string") : [];
    } catch { return []; }
  }

  private write(list: TurnRecord[], name: string = this.queue): void {
    try {
      if (!list.length) this.deps.storage?.removeItem(name);
      else this.deps.storage?.setItem(name, JSON.stringify(list.slice(-CAPS.queue)));
    } catch { /* storage full or off: the record is lost, the voice goes on */ }
  }

  /** Records that waited under the one name every environment used to share: this page's area's come into its own
   *  queue, ahead of what is there; the rest stay for the page they belong to. */
  private takeInTheOld(): void {
    if (this.queue === QUEUE_KEY) return;
    const old = this.read(QUEUE_KEY);
    const area = this.deps.context().area;
    const mine = old.filter((r) => r.area === area);
    if (!mine.length) return;
    this.write([...mine, ...this.queued()]);
    this.write(old.filter((r) => r.area !== area), QUEUE_KEY);
  }

  /** Send what waits, oldest first, stopping at the first the API still does not take; how many are left. */
  async flush(): Promise<number> {
    this.takeInTheOld();
    for (const record of this.queued()) {
      let sent: Sent;
      try { sent = await this.deps.send(record); } catch { sent = "retry"; }
      if (sent === "retry") break;
      this.write(this.queued().filter((r) => r.id !== record.id));
    }
    return this.queued().length;
  }
}

/** A copy of the record that fits the API's body cap: its runners-up and interim words give way first. */
function fitted(record: TurnRecord): TurnRecord {
  const copy = JSON.parse(JSON.stringify(record)) as TurnRecord;
  const size = () => new TextEncoder().encode(JSON.stringify(copy)).length;
  if (size() >= CAPS.bodyBytes && copy.place) copy.place.runnersUp = [];
  if (size() >= CAPS.bodyBytes && copy.recognizer) copy.recognizer.interim = [];
  return copy;
}

function randomId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return Array.from(c.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A send function for the votes API: kept on 2xx, another go on no answer, a 5xx or a 429, dropped on any other answer. */
export function sendToTheApi(base: string, fetchImpl?: typeof fetch): (record: TurnRecord) => Promise<Sent> {
  return async (record) => {
    const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(record), keepalive: true };
    try {
      const r = fetchImpl ? await fetchImpl(`${base}/voice/log`, init) : await fetchWithin(`${base}/voice/log`, init, "Keeping the voice record");
      if (r.ok) return "kept";
      return r.status >= 500 || r.status === 429 ? "retry" : "drop";
    } catch { return "retry"; }
  };
}

const LABEL = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** This browser's id for the voice log (random, made once, not the voter id) and the name it gave itself: opening the
 *  page once with `?device=eric-iphone` keeps that name, `?device=` takes it off. With storage off both last one load. */
export function deviceOf(storage: Kept | null, search: string): { device: string; label: string | null } {
  const asked = new URLSearchParams(search).get("device");
  let device: string | null = null, label: string | null = null;
  try {
    device = storage?.getItem(DEVICE_KEY) ?? null;
    label = storage?.getItem(LABEL_KEY) ?? null;
  } catch { /* storage off */ }
  if (!device || !/^[A-Za-z0-9][A-Za-z0-9_-]{11,63}$/.test(device)) {
    device = randomId();
    try { storage?.setItem(DEVICE_KEY, device); } catch { /* storage off */ }
  }
  if (asked !== null) {
    if (asked === "" || LABEL.test(asked)) {
      label = asked || null;
      try { if (label) storage?.setItem(LABEL_KEY, label); else storage?.removeItem(LABEL_KEY); } catch { /* storage off */ }
    }
  }
  return { device, label: label && LABEL.test(label) ? label : null };
}
