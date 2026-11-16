// Start one of the app's workers. A page cannot make a worker from a script on another origin, and a published build's
// files may be on the fast lane's builds service; and every script that runs must be one the loader's source named. So
// a published page starts each worker from a small script of its own origin (a blob) that fetches the worker's file
// with the integrity the loader was given for it, and runs it only if the bytes match. Messages posted before the
// worker's code is up wait and are handed on. The dev server and the tests make the worker directly.
import { BOOT, BUILD_ROOT } from "./13-know-the-build";

/** The script the blob worker runs: fetch `url` with `integrity`, run it as a module, hand on what was posted meanwhile. */
export function bootstrapFor(url: string, integrity: string): string {
  return `const waiting = [];
const hold = (e) => waiting.push(e);
self.addEventListener("message", hold);
fetch(${JSON.stringify(url)}, { integrity: ${JSON.stringify(integrity)}, mode: "cors", credentials: "omit" })
  .then((r) => { if (!r.ok) throw new Error("the worker's file answered " + r.status); return r.blob(); })
  .then((b) => import(URL.createObjectURL(new Blob([b], { type: "text/javascript" }))))
  .then(() => { self.removeEventListener("message", hold); for (const e of waiting) self.dispatchEvent(new MessageEvent("message", { data: e.data })); })
  .catch((e) => { setTimeout(() => { throw e; }); });
`;
}

/** The integrity the loader was given for a file of this build, by its address; undefined when there is no loader. */
export function integrityFor(url: string, boot = BOOT, root = BUILD_ROOT): string | undefined {
  if (!boot) return undefined;
  const absolute = new URL(url, new URL(root, typeof location === "undefined" ? "http://localhost/" : location.href)).href;
  const base = new URL(root, typeof location === "undefined" ? "http://localhost/" : location.href).href;
  return absolute.startsWith(base) ? boot.info.integrity[absolute.slice(base.length)] : undefined;
}

/** A module worker from the file at `url` (what `import x from "./file.ts?worker&url"` gives). */
export function startAWorker(url: string): Worker {
  if (!BOOT) return new Worker(url, { type: "module" });
  const integrity = integrityFor(url);
  if (!integrity) throw new Error(`No integrity for the worker ${url}: it is not one of this build's scripts`);
  const absolute = new URL(url, location.href).href;
  const blob = URL.createObjectURL(new Blob([bootstrapFor(absolute, integrity)], { type: "text/javascript" }));
  const worker = new Worker(blob, { type: "module" });
  setTimeout(() => URL.revokeObjectURL(blob), 30_000);
  return worker;
}
