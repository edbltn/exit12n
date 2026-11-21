// Take a new build while the page is open. The page goes on asking which build is live (the fast lane's signed pointer
// every ten seconds while it is on screen, and at once when it comes back to the front; the site's build.json once a
// minute where there is no fast lane). A release that changed only the API needs nothing from the page: one quiet line
// says it arrived. One with a new page reloads at a safe moment (nothing being drawn or typed, the voice idle, no finger
// down, nothing unsaved, no tool armed, no card being edited, no suggestion waiting for a decision: `nothingInProgress`),
// and never more than once a minute (MIN_GAP_MS, counted across the reload); until then the release waits and is taken
// at the next quiet moment. What the tab was doing (the camera, the undo stacks, the offer) is put back by 20/06's session.
// It says the same line after. A page
// never reloads twice for one release: if the build after the reload is still not the one it went for, it says so with
// both names and stops.
import { readThePointer, readTheSiteCopy, siteIsLater, type Boot, type LoaderDeps } from "../03-load-the-build";
import { BOOT, BUILD_ID, buildLine, levelWith } from "./13-know-the-build";

/** The newest release there is: what tells it apart, the page build it names, and how to say it. */
export interface Latest {
  key: string;
  clientBuild: string;
  label: string;
  /** One hash over the page's files, when the release says it: the same hash is the same page, whatever its name. */
  content?: string;
  seq?: number | null;
}

const TRIED_KEY = "exit12n.update.tried";
/** When this tab last reloaded itself for a release (ms): the next one waits a minute from it, across the reload. */
const AT_KEY = "exit12n.update.at";
/** The least time between two reloads this page makes by itself (Eric, 2026-11-21), so a run of releases (a fix on a fix)
 *  never keeps the visitor in a loop of reloads, and whatever they are doing meanwhile finishes in peace. */
export const MIN_GAP_MS = 60_000;
type Session = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type Checked = "nothing" | "same" | "said" | "waiting" | "reloading" | "stuck";

export class NewBuilds {
  /** The last release this page has dealt with (what it runs, then each it has said a line about). */
  private lastKey: string | null;
  private pending: Latest | null = null;

  constructor(private readonly deps: {
    /** What this page runs: its page build, and the release that named it (null: the site's copy loaded). */
    running: { clientBuild: string; key: string | null; label: string; content?: string };
    /** A later release names this same page: the page is level with it now (its name and number are shown and logged). */
    level?(latest: Latest): void;
    /** The newest release, verified; null or a rejection when there is no word. */
    latest(): Promise<Latest | null>;
    /** Whether the page can be reloaded now without losing anything or interrupting anyone. */
    safe(): boolean;
    /** Just before a reload: keep what should be put back (the camera, the open proposal). */
    keep(): void;
    reload(): void;
    say(line: string): void;
    /** The time, in ms (the clock; given in tests). */
    now?(): number;
    /** What the browser keeps for this tab between loads, when it keeps anything (`usableStorage`); null when it does not. */
    session: Session | null;
  }) {
    this.lastKey = deps.running.key;
  }

  /** Whether a minute has gone since this tab last reloaded itself (a time that is not a time, or is ahead of the clock, holds nothing). */
  private restedLongEnough(): boolean {
    let at = NaN;
    try { at = Number(this.deps.session?.getItem(AT_KEY)); } catch { return true; }
    const now = (this.deps.now ?? Date.now)();
    return !Number.isFinite(at) || at > now || now - at >= MIN_GAP_MS;
  }
  private tried(): string | null { try { return this.deps.session?.getItem(TRIED_KEY) ?? null; } catch { return null; } }

  /** Once, when the page has started: if it was reloaded for a release and now runs it, say so. */
  started(): void {
    const tried = this.tried();
    if (tried && tried === this.deps.running.key) {
      try { this.deps.session?.removeItem(TRIED_KEY); } catch { /* storage off */ }
      this.deps.say(`Updated: build ${this.deps.running.label}`);
    }
  }

  /** Ask which release is live and act on it. */
  async check(): Promise<Checked> {
    let latest: Latest | null = null;
    try { latest = await this.deps.latest(); } catch { return "nothing"; }
    if (!latest) return "nothing";
    const { running } = this.deps;
    const samePage = latest.content && running.content ? latest.content === running.content : latest.clientBuild === running.clientBuild;
    if (samePage) {
      this.pending = null;
      if (latest.key === this.lastKey) return "same";
      // the same page, another release: the API changed (or the page loaded from the site's copy of this very build)
      const first = this.lastKey === null;
      this.lastKey = latest.key;
      this.deps.level?.(latest);
      if (first) return "same";
      this.deps.say(`Updated: build ${latest.label}`);
      return "said";
    }
    if (!this.deps.session) {
      // Nothing is kept between loads here (storage blocked), so the page could not know afterwards that it had reloaded
      // for this release, and would reload again on every load: it never reloads itself, and says so once.
      if (this.lastKey !== latest.key) this.deps.say(`Build ${latest.label} is out. Reload the page to take it.`);
      this.lastKey = latest.key;
      this.pending = null;
      return "stuck";
    }
    if (this.tried() === latest.key) { // reloaded for it once already, and this is still not it
      if (this.lastKey !== latest.key) this.deps.say(`Build ${latest.label} is out, but this page still runs ${running.label}. Close it and open it again to take the new one.`);
      this.lastKey = latest.key;
      this.pending = null;
      return "stuck";
    }
    this.pending = latest;
    return this.settle();
  }

  /** Reload for the release that is waiting, if this is a safe moment. */
  settle(): Checked {
    const latest = this.pending;
    if (!latest) return "same";
    if (!this.deps.session) return "same";
    if (!this.deps.safe() || !this.restedLongEnough()) return "waiting";
    // remembered before the reload, and the reload only happens if it was: a page that cannot remember does not reload
    try { this.deps.session.setItem(TRIED_KEY, latest.key); this.deps.session.setItem(AT_KEY, String((this.deps.now ?? Date.now)())); } catch { return "waiting"; }
    if (this.tried() !== latest.key) return "waiting";
    this.pending = null;
    this.lastKey = latest.key;
    this.deps.keep();
    this.deps.reload();
    return "reloading";
  }

  get waiting(): Latest | null { return this.pending; }
}

/** The newest release for a page the loader started: the fast lane's pointer (verified, never older than one already
 *  accepted here) where the environment has one, else the site's build.json. Where the Actions publish the environment
 *  too, the site's copy is the newest when it was published after the pointer was signed, as the loader itself chooses
 *  (`siteIsLater`). With no word from the pointer there is no word at all, but for a site's copy that cannot take the
 *  page back: the page runs no release (Exit 12N before its first fast ship has no pointer to read, and its pages must
 *  still hear of the Actions' deploys), or the copy was published after the release the page runs was signed. */
export function latestFor(boot: Boot, deps: LoaderDeps): () => Promise<Latest | null> {
  if (boot.config.pointer) {
    const siteToo = boot.config.pointer.site === "newer";
    const theSite = (s: { build: string; content?: string }): Latest => ({ key: s.build, clientBuild: s.build, label: s.build, content: s.content, seq: null });
    return async () => {
      const site = siteToo ? readTheSiteCopy(deps, 6000).catch(() => null) : Promise.resolve(null);
      let p;
      try { p = await readThePointer(boot.config, deps, 6000); } catch (e) {
        const s = await site;
        if (s && (!boot.pointer || siteIsLater(s, boot.pointer, deps.now()))) return theSite(s);
        throw e;
      }
      const s = await site;
      if (s && siteIsLater(s, p, deps.now())) return theSite(s);
      return { key: `r${p.seq}`, clientBuild: p.client.build, label: `${p.client.build}, release ${p.seq}`, content: p.client.content, seq: p.seq };
    };
  }
  return async () => { const b = await readTheSiteCopy(deps, 6000); return { key: b.build, clientBuild: b.build, label: b.build, content: b.content }; };
}

/** What tells the running page apart for `NewBuilds`: the release that named it; its build's name where the site's copy
 *  loaded and the site's copy can itself be the newest (no fast lane, or the Actions publish too), so a reload for a
 *  build the Actions deployed is known to have landed; null where the site's copy loaded under a pointer that alone
 *  says what is newest (Riverside): the page is then level with whichever release names it. */
export function runningKey(boot: Boot, buildId: string): string | null {
  if (boot.pointer) return `r${boot.pointer.seq}`;
  return boot.config.pointer && boot.config.pointer.site !== "newer" ? null : buildId;
}

const RESUME_KEY = "exit12n.update.resume";
export interface Resume { x: number; y: number; headingDeg: number; distance: number; selected: string | null }

/** What was kept just before a reload for a new build, once. */
export function takeTheResume(session: Session | null): Resume | null {
  try {
    const raw = session?.getItem(RESUME_KEY);
    if (!raw) return null;
    session?.removeItem(RESUME_KEY);
    const r = JSON.parse(raw) as Resume;
    return [r.x, r.y, r.headingDeg, r.distance].every((n) => typeof n === "number" && Number.isFinite(n)) ? r : null;
  } catch { return null; }
}

const TEXT_TYPES = new Set(["", "text", "search", "email", "url", "tel", "number", "password"]);
/** Whether an element is one words are typed into (a tick box or a slider keeps the focus without anyone typing). */
function takesWords(el: Element | null): boolean {
  const e = el as (HTMLElement & { type?: string; isContentEditable?: boolean }) | null;
  if (!e) return false;
  return e.tagName === "TEXTAREA" || !!e.isContentEditable || (e.tagName === "INPUT" && TEXT_TYPES.has((e.getAttribute("type") ?? "").toLowerCase()));
}

/** Whether a text field has the cursor in it, or holds words that were typed and not yet sent or saved. */
export function typingSomewhere(doc: Document = document): boolean {
  if (takesWords(doc.activeElement)) return true;
  for (const f of doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
    if (takesWords(f) && f.value !== f.defaultValue && f.offsetParent !== null) return true;
  }
  return false;
}

/** The browser's storage, if it really keeps what it is given: Safari with cookies blocked throws on the way in, a
 *  private window may take a value and not give it back. Anything less than that counts as none. */
export function usableStorage(get: () => Session): Session | null {
  try {
    const s = get();
    const probe = "exit12n.probe";
    s.setItem(probe, "1");
    const kept = s.getItem(probe) === "1";
    s.removeItem(probe);
    return kept ? s : null;
  } catch { return null; }
}

/** What the app is doing that a reload must not interrupt (Eric, 2026-11-21): the voice in any state but idle, a tool in
 *  hand (Add armed), a path or a move or a reshape under way, a handle being dragged, a save or a photo on its way or
 *  waiting to go again, the camera moving, and a suggestion that asks for a decision (the nearby proposal's offer).
 *  While any is so, the new build waits and is taken at the next quiet moment. */
export function nothingInProgress(s: { voice: string; mode: string; drawing: boolean; dragging: boolean; writes: number; unsaved: number; photos: number; moving: boolean; asking: boolean }): boolean {
  return s.voice === "idle" && s.mode === "select" && !s.drawing && !s.dragging && s.writes === 0 && s.unsaved === 0 && s.photos === 0 && !s.moving && !s.asking;
}

/** Whether a field of the open card (or its shape popup) has the focus: its note, its size, its type are being edited.
 *  A slider or a menu counts here, though `typingSomewhere` lets a tick box or a slider go. */
export function editingACard(doc: Document = document): boolean {
  const a = doc.activeElement;
  return !!a && !!a.closest("#draw-card, #shape-popup") && a.matches("input, textarea, select");
}

/** How long after the last touch or key, and after the page came back to the front, a reload waits. */
export const QUIET_MS = 3000;

/** Whether the page may be reloaded now without taking anything from the visitor. A hidden page never is: they may be
 *  in the camera or the photo picker the page itself opened, and what they bring back must find the page it left. */
export function safeToReload(s: { atRest: boolean; typing: boolean; fingerDown: boolean; msSinceTouch: number; hidden: boolean; msSinceShown: number; pickerOpen: boolean }): boolean {
  return !s.hidden && s.atRest && !s.typing && !s.fingerDown && !s.pickerOpen && s.msSinceTouch > QUIET_MS && s.msSinceShown > QUIET_MS;
}

/** How long a file or camera picker is taken to be open when nothing says it closed (the picker's own events are not
 *  sent by every browser). */
const PICKER_MS = 120_000;

/** How often the pointer is asked while the page is on screen, and the site's build.json where there is no fast lane. */
export const ASK_EVERY_MS = { lane: 10_000, site: 60_000 } as const;

/** Wire it to the page: `page` says what the app is doing and puts things back. Shows the build small in the More menu. */
export function takeNewBuilds(page: {
  say(line: string): void;
  /** Whether the app itself is at rest: nothing being drawn, nothing unsaved, the voice idle, the camera still. */
  atRest(): boolean;
  camera(): { x: number; y: number; headingDeg: number; distance: number };
  selected(): string | null;
}): NewBuilds | null {
  const foot = document.getElementById("layers");
  if (foot && !document.getElementById("build-id")) {
    const line = Object.assign(document.createElement("p"), { id: "build-id", className: "build-id", textContent: `build ${buildLine()}` });
    foot.append(line);
  }
  const boot = BOOT;
  if (!boot) return null; // run from source: nothing to take
  const session = usableStorage(() => window.sessionStorage), storage = usableStorage(() => window.localStorage);
  const deps: LoaderDeps = { fetch: window.fetch.bind(window), subtle: window.crypto?.subtle, storage, now: () => Date.now(), base: document.baseURI };
  let lastTouch = 0, down = false, shownAt = document.hidden ? Infinity : 0, pickerUntil = 0;
  for (const ev of ["pointerdown", "touchstart"]) window.addEventListener(ev, () => { down = true; lastTouch = Date.now(); }, { capture: true, passive: true });
  for (const ev of ["pointerup", "pointercancel", "touchend", "touchcancel"]) window.addEventListener(ev, () => { down = false; lastTouch = Date.now(); }, { capture: true, passive: true });
  window.addEventListener("keydown", () => { lastTouch = Date.now(); }, { capture: true, passive: true });
  // a file or camera picker: open from the tap on a file input until the input says a file was chosen or the picking was
  // called off (and for PICKER_MS when it says neither); what was chosen is then the page's to send (its own busy state)
  const isPicker = (t: EventTarget | null): boolean => (t as HTMLInputElement | null)?.tagName === "INPUT" && (t as HTMLInputElement).type === "file";
  document.addEventListener("click", (e) => { if (isPicker(e.target)) pickerUntil = Date.now() + PICKER_MS; }, { capture: true });
  for (const ev of ["change", "cancel"]) document.addEventListener(ev, (e) => { if (isPicker(e.target)) { pickerUntil = 0; lastTouch = Date.now(); } }, { capture: true });
  const builds = new NewBuilds({
    running: { clientBuild: BUILD_ID, key: runningKey(boot, BUILD_ID), label: buildLine(), content: boot.info.content },
    level: (latest) => { levelWith(latest.clientBuild, latest.seq ?? null); const shown = document.getElementById("build-id"); if (shown) shown.textContent = `build ${buildLine()}`; },
    latest: latestFor(boot, deps),
    safe: () => safeToReload({ atRest: page.atRest(), typing: typingSomewhere() || editingACard(), fingerDown: down, msSinceTouch: Date.now() - lastTouch, hidden: document.hidden,
      msSinceShown: Date.now() - shownAt, pickerOpen: Date.now() < pickerUntil }),
    keep: () => { try { session?.setItem(RESUME_KEY, JSON.stringify({ ...page.camera(), selected: page.selected() } satisfies Resume)); } catch { /* storage off */ } },
    reload: () => location.reload(),
    say: page.say,
    session,
  });
  builds.started();
  const every = boot.config.pointer ? ASK_EVERY_MS.lane : ASK_EVERY_MS.site;
  let asking = false;
  const ask = async () => {
    if (asking || document.hidden) return;
    asking = true;
    try { await builds.check(); } finally { asking = false; }
  };
  setInterval(() => { void ask(); }, every);
  setInterval(() => { if (builds.waiting) builds.settle(); }, 1500); // a release that waits for a safe moment
  // coming back to the front is a moment to ask, never a moment to reload: the visitor has only just returned
  document.addEventListener("visibilitychange", () => { if (document.hidden) shownAt = Infinity; else { shownAt = Date.now(); void ask(); } });
  for (const ev of ["online", "pageshow", "focus"]) window.addEventListener(ev, () => { void ask(); });
  setTimeout(() => { void ask(); }, 2500); // soon after the start: a page that loaded the site's copy takes the pointer's build
  return builds;
}
