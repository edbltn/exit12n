// Which build of the page this is, and where its files are. The build's name is its commit's time and hash (the
// deploy names it, 70-deploy-the-prototype/05-name-the-build.sh); a page run from source says "dev". In a published
// page the loader (03-load-the-build.ts) has chosen the build and left what it chose on `__exit12nBoot`: where the
// build's files are (the site's own folder, or the fast lane's builds service), the integrity of its scripts, and the
// release that named it. The More menu shows the name small and every voice record carries it, so "which version did
// my phone have" always has an answer.
import type { Boot } from "../03-load-the-build";

/** The loader's word on the build this very script belongs to. When a first source's script was slow and the loader
 *  went on to the next, both scripts may arrive: each finds its own build by its own address among the ones the loader
 *  tried, and only the first to run starts the app (05-start-the-app.ts). */
export function bootOf(address: string, w: { __exit12nBoot?: Boot; __exit12nBoots?: Boot[] }): Boot | undefined {
  return w.__exit12nBoots?.find((b) => b.root + b.info.entry === address) ?? w.__exit12nBoot;
}

/** What the loader chose; undefined in the dev server, in a test and in a worker. */
export const BOOT: Boot | undefined = bootOf(import.meta.url, globalThis as { __exit12nBoot?: Boot; __exit12nBoots?: Boot[] });

/** This build's name. The script itself does not carry it (so two commits with the same page make the same script, and a
 *  release that changed only the API does not reload anyone): the loader says it. */
export const BUILD_ID: string = BOOT?.info.build ?? "dev";

/** Where this build's files are, ending in a slash: every data file and worker is fetched from under it. */
export const BUILD_ROOT: string = BOOT?.root ?? import.meta.env.BASE_URL;

/** Where this build's data is (the ground, the structures): a root named by the data's own content when the fast lane's
 *  pointer gives one, so a release that changed only the page leaves every data file at the address the browser already
 *  has; else the build's root. Taken only when it is under the builds service's own address. */
const dataRoot = (BOOT?.info as { dataRoot?: unknown } | undefined)?.dataRoot;
export const DATA_ROOT: string = typeof dataRoot === "string" && !!BOOT?.config.pointer && dataRoot.startsWith(BOOT.config.pointer.root) && /^data-[0-9a-f]{32}\/$/.test(dataRoot.slice(BOOT.config.pointer.root.length))
  ? dataRoot : BUILD_ROOT;

/** The release this page is level with: the one that named its build, then each later one whose page is the same,
 *  file for file (16-take-a-new-build.ts moves it on). `seq` is null when the site's own copy loaded. */
const level: { build: string; seq: number | null } = { build: BUILD_ID, seq: BOOT?.pointer?.seq ?? null };

/** A later release names a page that is this one, file for file: the page is level with it without reloading. */
export function levelWith(build: string, seq: number | null): void {
  level.build = build;
  level.seq = seq;
}

/** The build as a person reads it: "20261116T143210Z-abc1234", with "release 12" when the fast lane named it. */
export function buildLine(): string {
  return `${level.build}${level.seq === null ? "" : `, release ${level.seq}`}`;
}

/** What the page keeps about the copies of the app that were loaded into it. */
export interface Starts { __exit12nStarted?: boolean; __exit12nBoot?: Boot; __exit12nWaiting?: (() => void)[] }

/** Start the app if this is the first copy of it to run in the page (and leave the build that is actually running on
 *  `__exit12nBoot`, for the checks and anyone reading the page); a later copy waits, and starts only if the first
 *  gives way. Whether this copy started. */
export function startOnce(w: Starts, start: () => void, boot: Boot | undefined = BOOT): boolean {
  if (w.__exit12nStarted) {
    (w.__exit12nWaiting ??= []).push(() => { startOnce(w, start, boot); });
    return false;
  }
  w.__exit12nStarted = true;
  if (boot) w.__exit12nBoot = boot;
  start();
  return true;
}

/** The copy that started could not show the ground (its data never came) and has put nothing of the map in the page:
 *  the next copy that was loaded starts in its place, or the next that comes. Whether one was waiting. */
export function giveWay(w: Starts): boolean {
  w.__exit12nStarted = false;
  const next = w.__exit12nWaiting?.shift();
  next?.();
  return !!next;
}

/** The page wears the stylesheet of the build that runs. The loader cannot settle it: when a slow build was given up
 *  and the next one tried, either script may be the first to run. So the app, as it starts, takes out the stylesheets
 *  the loader kept for builds it gave up that are not this one's, and asks for its own if the page has none of it. */
export function wearItsOwnStyle(boot: Boot | undefined, doc: Pick<Document, "querySelectorAll" | "createElement" | "head"> = document,
  w: { __exit12nSheets?: HTMLElement[] } = globalThis as { __exit12nSheets?: HTMLElement[] }): void {
  if (!boot) return;
  const mine = new Set(boot.info.css.map((css) => boot.root + css));
  for (const kept of (w.__exit12nSheets ?? []).splice(0)) if (!mine.has((kept as HTMLLinkElement).href)) kept.remove();
  const there = new Set(Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).map((l) => (l as HTMLLinkElement).href));
  for (const css of boot.info.css) {
    if (there.has(boot.root + css)) continue;
    const link = doc.createElement("link");
    link.rel = "stylesheet";
    link.href = boot.root + css;
    const integrity = boot.info.integrity[css];
    if (integrity) { link.setAttribute("integrity", integrity); link.setAttribute("crossorigin", "anonymous"); }
    doc.head.append(link);
  }
}
