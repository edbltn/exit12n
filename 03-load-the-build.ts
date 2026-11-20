// The first thing the page runs: find out which build of the app is live, and load it. This is what index.html carries
// instead of a script tag (00-set-up/40-put-in-the-loader.ts puts it there, with its settings), so that the page on the
// site never has to change for a fix to arrive, and a page cached for ten minutes still loads today's build.
//
// Where the build is looked for, in order:
//   1. the fast lane's signed pointer (an area published through 70-deploy-the-prototype/80-ship-a-fix.sh): asked of
//      the builds service, never cached, taken only if the release key signed it and its sequence number is not below
//      one this browser has already accepted (an old pointer played back is ignored). Where the Actions publish the
//      environment too (Exit 12N's staging and production), the site's copy is taken ahead of it when that copy was
//      published after the pointer was signed: the Actions cannot sign a pointer, so their deploy shows by its time;
//   2. build.json beside the page (what the last ordinary publish put on the site), asked past every cache;
//   3. the build this very page was published with, written into it.
// Each step that fails falls to the next, so with the service down, slow or wrong the app still loads as it always did.
// The page keeps a stylesheet tag for the build it was published with, so its bar is styled at once; the loader adds a
// stylesheet only for another build.
// The script and the stylesheet are loaded with Subresource Integrity from the hashes the source named, and the app's
// workers are started from the same hashes (20-show-the-ground/14-start-a-worker.ts): no code runs that was not named
// by a signed pointer or by the site itself. What was chosen is left on `window.__exit12nBoot` (and every build tried, on
// `__exit12nBoots`) for the app
// (20-show-the-ground/13-know-the-build.ts), which goes on asking for a newer one (16-take-a-new-build.ts).

/** A build as the page needs it: its name, its entry script and stylesheets (paths under its root), and the integrity
 *  of every script and stylesheet in it. */
export interface BuildInfo {
  build: string;
  entry: string;
  css: string[];
  integrity: Record<string, string>;
  /** One hash over every file of the build (the fast lane's pointer carries it): two builds with the same one are the
   *  same page, file for file, whatever their names. */
  content?: string;
  /** When an ordinary publish put this build on the site (70-deploy-the-prototype/30-publish-the-site.sh writes it
   *  into the site's build.json; the fast lane's own site copies carry none): against a pointer's `signedAt` it tells
   *  which of the two was published later. */
  publishedAt?: string;
  /** The votes API for a build served to a check (never in a published build, which carries its API's address). */
  api?: string;
}

/** The fast lane's pointer, as signed (70-deploy-the-prototype/75-keep-the-releases.mjs). */
export interface Pointer {
  v: number;
  kind: "pointer";
  env: string;
  seq: number;
  signedAt: string;
  commit: string;
  build: string;
  client: BuildInfo & { root: string };
  api: { build: string; revision: string; bundle: string } | null;
  back?: number;
}

export interface LoaderConfig {
  /** production, staging or riverside. */
  env: string;
  /** The build this page was published with. */
  baked: BuildInfo;
  /** The fast lane, for an environment that has one: where the pointer is, the address every build's root must start
   *  with, and the release key (SPKI, base64). `site: "newer"`: the Actions publish this environment too, so the
   *  site's copy is taken when it was published after the pointer was signed (`siteIsLater`). */
  pointer: { url: string; root: string; key: string; site?: "newer" } | null;
  /** How long a first load waits for the pointer before it takes the site's copy. */
  waitMs: number;
}

/** What the loader chose, for the app. */
export interface Boot {
  source: "service" | "pages" | "baked";
  /** Where the build's files are, ending in a slash. */
  root: string;
  info: BuildInfo;
  /** The pointer that named it, when the fast lane did. */
  pointer: Pointer | null;
  /** The site's copy was taken ahead of a pointer that verified, as the later publish. */
  later?: true;
  config: LoaderConfig;
  /** Why an earlier source was passed over. */
  notes: string[];
  /** The loader went on to the next build because this one's script was slow to come. It may yet come, and its copy
   *  of the app then waits for the build the loader went on to (20-show-the-ground/13-know-the-build.ts). */
  givenUp?: boolean;
}

export interface LoaderDeps {
  fetch: typeof fetch;
  subtle: SubtleCrypto;
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  now(): number;
  /** The page's own address, for the site's copy. */
  base: string;
}

const SEQ_KEY = (env: string) => `exit12n.release.${env}`;
const SRI = /^sha(256|384|512)-[A-Za-z0-9+/]+=*$/;
const PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

const bytesOf = (b64: string): Uint8Array<ArrayBuffer> => { const s = atob(b64); const out = new Uint8Array(new ArrayBuffer(s.length)); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };

/** A build's description, checked: paths that stay under its root, and an integrity for the entry and every stylesheet. */
export function checkedInfo(v: unknown): BuildInfo {
  const b = v as Partial<BuildInfo> | null;
  if (!b || typeof b.build !== "string" || typeof b.entry !== "string" || !Array.isArray(b.css) || !b.integrity || typeof b.integrity !== "object") throw new Error("not a build");
  for (const p of [b.entry, ...b.css, ...Object.keys(b.integrity)]) if (typeof p !== "string" || !PATH.test(p)) throw new Error(`not a path under the build: ${String(p)}`);
  for (const p of [b.entry, ...b.css]) if (!SRI.test(String(b.integrity[p] ?? ""))) throw new Error(`no integrity for ${p}`);
  for (const h of Object.values(b.integrity)) if (typeof h !== "string" || !SRI.test(h)) throw new Error("not an integrity");
  if (b.api !== undefined && typeof b.api !== "string") throw new Error("not an API address");
  if (b.content !== undefined && (typeof b.content !== "string" || !/^[0-9a-f]{64}$/.test(b.content))) throw new Error("not a content hash");
  // what this loader does not know is handed on as it came (the source is the signed pointer or the site itself), so a
  // field a later build adds reaches the app without the page on the site having to change first
  return { ...(b as BuildInfo), build: b.build, entry: b.entry, css: b.css as string[], integrity: b.integrity as Record<string, string> };
}

/** A signed pointer's payload, if the release key signed exactly this text and it is this environment's. */
export async function verifiedPointer(signed: unknown, config: LoaderConfig, subtle: SubtleCrypto): Promise<Pointer> {
  const s = signed as { payload?: unknown; sig?: unknown } | null;
  if (!config.pointer || !s || typeof s.payload !== "string" || typeof s.sig !== "string") throw new Error("not a signed pointer");
  const key = await subtle.importKey("spki", bytesOf(config.pointer.key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const good = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, bytesOf(s.sig), new TextEncoder().encode(s.payload));
  if (!good) throw new Error("the pointer's signature is not the release key's");
  const p = JSON.parse(s.payload) as Pointer & { kind?: unknown; files?: unknown };
  // a pointer and nothing else: the release key also signs manifests, and one of those must never pass for a pointer
  if (p.kind !== "pointer" || p.files !== undefined) throw new Error("signed, but not a pointer");
  if (p.v !== 1 || p.env !== config.env || !Number.isInteger(p.seq) || p.seq < 1 || typeof p.signedAt !== "string") throw new Error("not this environment's pointer");
  const { api: _never, ...client } = checkedInfo(p.client); // a pointer never says where the API is: only a check's build.json may
  const root = String(p.client?.root ?? "");
  if (!root.startsWith(config.pointer.root) || !root.endsWith("/") || !PATH.test(root.slice(config.pointer.root.length, -1))) throw new Error("the pointer names a build somewhere else");
  return { ...p, client: { ...client, root } };
}

async function within<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run(ctl.signal), new Promise<never>((_, reject) => { timer = setTimeout(() => { ctl.abort(); reject(new Error(`no answer in ${ms} ms`)); }, ms); })]);
  } finally { clearTimeout(timer); }
}

/** The highest sequence number this browser has accepted for the environment (0: none, or no storage). */
export function acceptedSeq(env: string, storage: LoaderDeps["storage"]): number {
  try { return Number(storage?.getItem(SEQ_KEY(env)) ?? 0) || 0; } catch { return 0; }
}

/** The live pointer, verified and not older than one already accepted here; the newest accepted is remembered. */
export async function readThePointer(config: LoaderConfig, deps: LoaderDeps, waitMs = config.waitMs): Promise<Pointer> {
  if (!config.pointer) throw new Error("no fast lane here");
  const url = config.pointer.url;
  const signed: unknown = await within(waitMs, async (signal) => {
    const r = await deps.fetch(url, { cache: "no-store", signal, credentials: "omit" });
    if (!r.ok) throw new Error(`the pointer answered ${r.status}`);
    return r.json() as Promise<unknown>;
  });
  const p = await verifiedPointer(signed, config, deps.subtle);
  const had = acceptedSeq(config.env, deps.storage);
  if (p.seq < had) throw new Error(`the pointer is release ${p.seq}, older than ${had} already taken here`);
  try { if (p.seq > had) deps.storage?.setItem(SEQ_KEY(config.env), String(p.seq)); } catch { /* storage off */ }
  return p;
}

/** build.json beside the page: what the last ordinary publish put on the site, read past every cache. */
export async function readTheSiteCopy(deps: LoaderDeps, waitMs = 3000): Promise<BuildInfo> {
  const got: unknown = await within(waitMs, async (signal) => {
    const r = await deps.fetch(new URL(`build.json?t=${deps.now()}`, deps.base).href, { cache: "no-store", signal });
    if (!r.ok) throw new Error(`build.json answered ${r.status}`);
    return r.json() as Promise<unknown>;
  });
  return checkedInfo(got);
}

/** How far ahead of this browser's clock a publish may say it was made and still be believed. */
const CLOCKS_APART_MS = 10 * 60_000;

/** Whether a build was put on the site after a pointer was signed: the site's copy is then the later publish (a deploy
 *  by the Actions, which sign no pointer). The lane's own site copies say no time, so neither a ship's nor a
 *  rollback's is ever the later one; nor is a time that is not a time, or one that has not come yet by this browser's
 *  clock (a wrong clock where it was published must not outrank every later pointer, a rollback's among them). */
export function siteIsLater(site: Pick<BuildInfo, "publishedAt"> | null, pointer: Pick<Pointer, "signedAt">, now: number): boolean {
  const said: unknown = site?.publishedAt;
  if (typeof said !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(said)) return false;
  const published = Date.parse(said), signed = Date.parse(pointer.signedAt);
  return Number.isFinite(published) && Number.isFinite(signed) && published > signed && published <= now + CLOCKS_APART_MS;
}

/** The builds to try, best first: the pointer's, the site's copy, the one written into the page. `first` is ready as
 *  soon as the pointer is verified (the site's copy is not waited for then); `rest` are the ones behind it, asked for
 *  only if the first does not load. Without a pointer the site's copy is waited for: a page cached from before the last
 *  publish names files that are gone. Where the Actions publish too (`pointer.site`), the site's copy is waited for as
 *  well (3 s at most) and goes first when it is the later publish, with the pointer's build last behind it. */
export async function chooseTheBuilds(config: LoaderConfig, deps: LoaderDeps): Promise<{ first: Boot; rest(): Promise<Boot[]> }> {
  const notes: string[] = [];
  const siteRoot = new URL("./", deps.base).href;
  const baked: Boot = { source: "baked", root: siteRoot, info: config.baked, pointer: null, config, notes };
  const siteInfo: Promise<BuildInfo | null> = readTheSiteCopy(deps).then((info) => info,
    (e: unknown) => { notes.push(`build.json: ${String((e as Error)?.message ?? e)}`); return null; });
  // the site's copy, when it is not the build written into this page
  const site: Promise<Boot | null> = siteInfo.then((info) => (info && (info.build !== config.baked.build || info.api) ? { source: "pages" as const, root: siteRoot, info, pointer: null, config, notes } : null));
  const behind = async (): Promise<Boot[]> => { const s = await site; return s ? [s, baked] : [baked]; };
  if (config.pointer) {
    try {
      const pointer = await readThePointer(config, deps);
      const service: Boot = { source: "service", root: pointer.client.root, info: pointer.client, pointer, config, notes };
      if (config.pointer.site === "newer") {
        const onSite = await siteInfo;
        if (onSite && siteIsLater(onSite, pointer, deps.now())) {
          notes.push(`pointer: release ${pointer.seq} was signed before the site's copy (${onSite.build}) was published: the site's is the later publish`);
          const [first, ...rest] = (await behind()).map((b): Boot => ({ ...b, later: true }));
          return { first: first!, rest: async () => [...rest, service] };
        }
      }
      return { first: service, rest: behind };
    } catch (e) { notes.push(`pointer: ${String((e as Error)?.message ?? e)}`); }
  }
  const [first, ...rest] = await behind();
  return { first: first!, rest: async () => rest };
}

/** How long a build's script is waited for before the next source is tried (never the last source's: there is nothing
 *  behind it). A phone on a slow connection takes a few seconds over 400 KB; a service that has stalled takes for ever. */
export const SCRIPT_WAIT_MS = 12_000;
/** How long after a stylesheet failed it is asked for once more. */
const STYLESHEET_AGAIN_MS = 2000;

/** Load `first`; if its script is not there, fails its integrity or has not come in SCRIPT_WAIT_MS, load the next of
 *  `rest`. A script that was put in the page runs when its bytes arrive, taken out again or not, so only a script that
 *  failed is known not to run. The app settles what the loader cannot (20-show-the-ground/13-know-the-build.ts): it
 *  starts once, a build given up for being slow (`givenUp`) lets the build the loader went on to start first, and each
 *  copy finds the build it belongs to among `__exit12nBoots` by its own address. A build given up only for being slow
 *  keeps its stylesheet in the page until another build's has loaded in its place: its script may yet be the one that
 *  runs, and must not find the page bare. A stylesheet that fails never changes the build: it is asked for once more,
 *  and then the page keeps the stylesheet it has. */
export function loadTheBuild(first: Boot, rest: () => Promise<Boot[]>, doc: Document = document, win: Window = window): void {
  const boot = first;
  const w = win as unknown as { __exit12nBoot?: Boot; __exit12nBoots?: Boot[]; __exit12nSheets?: HTMLElement[]; __exit12nNoMore?: boolean; __exit12nWaiting?: (() => void)[]; __exit12nStarted?: boolean };
  w.__exit12nBoot = boot;
  (w.__exit12nBoots ??= []).push(boot);
  const made: HTMLElement[] = [];
  const sheets: HTMLElement[] = []; // this build's stylesheets
  const inPage = (w.__exit12nSheets ??= []); // every stylesheet the loader put in the page that is still there
  const takeOut = (sheet: HTMLElement) => { sheet.remove(); const i = inPage.indexOf(sheet); if (i >= 0) inPage.splice(i, 1); };
  let over = false; // this build's script came, or it was given up
  const next = (why: string, willNeverRun: boolean) => {
    if (over) return;
    over = true;
    // An app is running (a slow build's copy that started after its wait, 13-know-the-build.ts): the loader's work is
    // done. Going on would download another build for nothing and name it as the one that runs.
    if (w.__exit12nStarted) return;
    for (const el of made) { if (!sheets.includes(el)) el.remove(); else if (willNeverRun) takeOut(el); }
    if (!willNeverRun) boot.givenUp = true;
    boot.notes.push(`${boot.source}: ${why}`);
    void rest().then((behind) => {
      const [then, ...after] = behind;
      if (!then) {
        console.error("exit12n: no build could be loaded", boot.notes);
        // a slow build's copy of the app that came meanwhile has nothing left to wait for
        w.__exit12nNoMore = true;
        for (const start of (w.__exit12nWaiting ?? []).splice(0)) start();
        return;
      }
      then.notes = boot.notes;
      loadTheBuild(then, async () => after, doc, win);
    });
  };
  const tag = <K extends "link" | "script">(name: K, at: string): HTMLElementTagNameMap[K] => {
    const el = doc.createElement(name);
    el.setAttribute("integrity", boot.info.integrity[at]!);
    el.setAttribute("crossorigin", "anonymous");
    made.push(el);
    return el;
  };
  // the stylesheet tag the page was published with (00-set-up/40-put-in-the-loader.ts marks it)
  const own = Array.from(doc.querySelectorAll?.("link[data-exit12n-own]") ?? []) as HTMLLinkElement[];
  const style = (css: string, again: boolean) => {
    const link = tag("link", css);
    sheets.push(link);
    inPage.push(link);
    link.rel = "stylesheet";
    link.href = boot.root + css;
    // the stylesheet of the build that is to run takes the place of the page's own, and of a slow build's, once it is
    // in: they never mix. (A build given up, whose stylesheet comes late, changes nothing: the app settles it.)
    link.addEventListener("load", () => {
      // not the build that is to run: it changes nothing, and once an app of another build runs it is taken out again
      if (w.__exit12nBoot !== boot) { if (w.__exit12nStarted) takeOut(link); return; }
      for (const l of own) l.remove();
      for (const l of inPage.filter((l) => !sheets.includes(l))) takeOut(l);
    });
    link.addEventListener("error", () => {
      takeOut(link);
      sheets.splice(sheets.indexOf(link), 1);
      if (over && w.__exit12nBoot !== boot) return; // the build was given up meanwhile
      if (again) setTimeout(() => { if (w.__exit12nBoot === boot) style(css, false); }, STYLESHEET_AGAIN_MS);
      else boot.notes.push(`${boot.source}: the stylesheet ${css} did not load, twice; the page keeps its own`);
    });
    doc.head.append(link);
  };
  for (const css of boot.info.css) {
    if (own.some((l) => l.href === boot.root + css)) continue; // the page's own tag already asked for it
    style(css, true);
  }
  const script = tag("script", boot.info.entry);
  script.type = "module";
  script.src = boot.root + boot.info.entry;
  let timer: ReturnType<typeof setTimeout> | undefined;
  script.addEventListener("load", () => { over = true; clearTimeout(timer); });
  script.addEventListener("error", () => { clearTimeout(timer); next(`${boot.info.entry} did not load`, true); }); // it will never run
  const put = () => {
    doc.head.append(script);
    // behind this build there may be another; behind the last there is nothing, so it is never given up
    void rest().then((behind) => { if (behind.length && !over) timer = setTimeout(() => next(`${boot.info.entry} had not loaded in ${SCRIPT_WAIT_MS / 1000} s`, false), SCRIPT_WAIT_MS); });
  };
  // the app looks for the page's own elements the moment it runs: not before the page has been read to its end
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", put, { once: true });
  else put();
}

/** What index.html runs. */
export async function start(config: LoaderConfig): Promise<void> {
  let storage: Storage | null = null;
  try { storage = window.localStorage; } catch { /* a private window */ }
  const deps: LoaderDeps = { fetch: window.fetch.bind(window), subtle: window.crypto?.subtle, storage, now: () => Date.now(), base: document.baseURI };
  try {
    const { first, rest } = await chooseTheBuilds(config, deps);
    loadTheBuild(first, rest);
  } catch (e) {
    loadTheBuild({ source: "baked", root: new URL("./", document.baseURI).href, info: config.baked, pointer: null, config, notes: [String(e)] }, async () => []);
  }
}
