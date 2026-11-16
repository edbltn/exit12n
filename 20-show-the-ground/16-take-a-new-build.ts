// Take a new build while the page is open. The page goes on asking which build is live (the fast lane's signed pointer
// every ten seconds while it is on screen, and at once when it comes back to the front; the site's build.json once a
// minute where there is no fast lane). A release that changed only the API needs nothing from the page: one quiet line
// says it arrived. One with a new page reloads at a safe moment (nothing being drawn or typed, the voice idle, no finger
// down, nothing unsaved), puts the camera and the open proposal back where they were, and says the same line. A page
// never reloads twice for one release: if the build after the reload is still not the one it went for, it says so with
// both names and stops.
import { readThePointer, readTheSiteCopy, type Boot, type LoaderDeps } from "../03-load-the-build";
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
    session: Session | null;
  }) {
    this.lastKey = deps.running.key;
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
    if (!this.deps.safe()) return "waiting";
    try { this.deps.session?.setItem(TRIED_KEY, latest.key); } catch { /* storage off: at worst one more reload per page */ }
    this.pending = null;
    this.lastKey = latest.key;
    this.deps.keep();
    this.deps.reload();
    return "reloading";
  }

  get waiting(): Latest | null { return this.pending; }
}

/** The newest release for a page the loader started: the fast lane's pointer (verified, never older than one already
 *  accepted here) where the environment has one, else the site's build.json. */
export function latestFor(boot: Boot, deps: LoaderDeps): () => Promise<Latest | null> {
  if (boot.config.pointer) {
    return async () => { const p = await readThePointer(boot.config, deps, 6000); return { key: `r${p.seq}`, clientBuild: p.client.build, label: `${p.client.build}, release ${p.seq}`, content: p.client.content, seq: p.seq }; };
  }
  return async () => { const b = await readTheSiteCopy(deps, 6000); return { key: b.build, clientBuild: b.build, label: b.build }; };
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
  let session: Storage | null = null, storage: Storage | null = null;
  try { session = window.sessionStorage; storage = window.localStorage; } catch { /* a private window */ }
  const deps: LoaderDeps = { fetch: window.fetch.bind(window), subtle: window.crypto?.subtle, storage, now: () => Date.now(), base: document.baseURI };
  let lastTouch = 0, down = false;
  for (const ev of ["pointerdown", "touchstart"]) window.addEventListener(ev, () => { down = true; lastTouch = Date.now(); }, { capture: true, passive: true });
  for (const ev of ["pointerup", "pointercancel", "touchend", "touchcancel"]) window.addEventListener(ev, () => { down = false; lastTouch = Date.now(); }, { capture: true, passive: true });
  window.addEventListener("keydown", () => { lastTouch = Date.now(); }, { capture: true, passive: true });
  const builds = new NewBuilds({
    running: { clientBuild: BUILD_ID, key: boot.pointer ? `r${boot.pointer.seq}` : boot.config.pointer ? null : BUILD_ID, label: buildLine(), content: boot.info.content },
    level: (latest) => { levelWith(latest.clientBuild, latest.seq ?? null); const shown = document.getElementById("build-id"); if (shown) shown.textContent = `build ${buildLine()}`; },
    latest: latestFor(boot, deps),
    // off screen is the best moment of all; on screen, a few seconds after the last touch or key
    safe: () => page.atRest() && !typingSomewhere() && !down && (document.hidden || Date.now() - lastTouch > 3000),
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
  document.addEventListener("visibilitychange", () => { if (document.hidden) { if (builds.waiting) builds.settle(); } else void ask(); });
  for (const ev of ["online", "pageshow", "focus"]) window.addEventListener(ev, () => { void ask(); });
  setTimeout(() => { void ask(); }, 2500); // soon after the start: a page that loaded the site's copy takes the pointer's build
  return builds;
}
