// Put the loader in the page: after a production build, index.html's own script tag gives way to
// 03-load-the-build.ts (bundled small and written into the page, with its settings), and build.json is written beside
// it: the build's name, its entry script and stylesheets, and the integrity of every script and stylesheet. The page
// then loads whichever build is live (the fast lane's signed pointer, else build.json, else the build written into it),
// so index.html itself can be ten minutes stale, or untouched by a fix, and the visitor still gets today's build.
// The build must be one script (plus the workers, each one file): everything that runs is then covered by an integrity.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { build as bundle } from "esbuild";
import type { Plugin } from "vite";
import type { BuildInfo, LoaderConfig } from "../03-load-the-build";

const here = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));

/** How long a first load waits for the fast lane's pointer before it takes the site's copy (measured: see 70's README). */
export const POINTER_WAIT_MS = 3000;

export interface FastLane { serviceUrl: string; publicKeySpki: string; envs: Record<string, unknown> }

/** The loader's settings for an environment: the build just made, and the fast lane's pointer where the environment has one. */
export function loaderConfig(env: string, baked: BuildInfo, lane: FastLane | null): LoaderConfig {
  const entry = lane?.envs[env] as { site?: unknown } | undefined;
  // `site: "newer"` in the lane's settings: the Actions publish this environment too (Exit 12N), and the loader then
  // takes the site's copy when it was published after the pointer was signed
  const pointer = lane && entry ? { url: `${lane.serviceUrl}/${env}/current.json`, root: `${lane.serviceUrl}/${env}/`, key: lane.publicKeySpki, ...(entry.site === "newer" ? { site: "newer" as const } : {}) } : null;
  return { env, baked, pointer, waitMs: POINTER_WAIT_MS };
}

const integrityOf = (bytes: Uint8Array): string => `sha384-${createHash("sha384").update(bytes).digest("base64")}`;

/** The built page with the loader in place of its entry script (its stylesheet tag stays, with an integrity). Throws if the page is not the shape a
 *  one-script build leaves (so a change in the bundler shows here, not on a phone). */
export function withTheLoader(html: string, loaderJs: string, config: LoaderConfig): string {
  const scripts = [...html.matchAll(/<script type="module"[^>]*\ssrc="([^"]+)"[^>]*><\/script>\s*/g)];
  const styles = [...html.matchAll(/<link rel="stylesheet"[^>]*\shref="(\.\/assets\/[^"]+)"[^>]*>\s*/g)];
  if (scripts.length !== 1) throw new Error(`the built page has ${scripts.length} module scripts, not one`);
  if (/<link rel="modulepreload"/.test(html)) throw new Error("the build has more than one script chunk (a modulepreload link): the loader's integrity covers one");
  const entry = scripts[0]![1]!.replace(/^\.\//, "");
  const css = styles.map((m) => m[1]!.replace(/^\.\//, ""));
  if (entry !== config.baked.entry || JSON.stringify(css) !== JSON.stringify(config.baked.css)) throw new Error(`the built page names ${entry} and ${css.join(", ")}, not what was hashed`);
  let out = html.replace(scripts[0]![0], "");
  // the stylesheet tag stays, with its integrity: the page's bar is styled before the loader has heard from anyone
  for (const s of styles) out = out.replace(s[0], s[0].replace(/<link rel="stylesheet"/, () => `<link rel="stylesheet" data-exit12n-own integrity="${config.baked.integrity[s[1]!.replace(/^\.\//, "")]}"`));
  const settings = JSON.stringify(config).replace(/</g, "\\u003c");
  // Where a pointer may name another build, the service is warmed; where the page's own build is all there is (Exit
  // 12N), its script is asked for at once, beside the loader's question to build.json, as the page's script tag used to.
  const hint = config.pointer ? `<link rel="preconnect" href="${new URL(config.pointer.url).origin}" crossorigin />\n    `
    : `<link rel="modulepreload" integrity="${config.baked.integrity[entry]}" crossorigin href="./${entry}">\n    `;
  // a function as the replacement, so nothing in the script is read as a pattern
  return out.replace("</head>", () => `  ${hint}<script>${loaderJs.replace(/<\/script/gi, "<\\/script")}\nexit12nLoader.start(${settings});</script>\n  </head>`);
}

/** One hash over the page's files: every file of the build but the page itself, build.json and the data manifest (which
 *  name the commit or are made from the rest). Two commits with the same page have the same one, and an open page then
 *  knows a newer build changed nothing it runs. 70-deploy-the-prototype/75-keep-the-releases.mjs makes the same hash. */
export function contentOf(dist: string): string {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d, { withFileTypes: true })) { if (f.isDirectory()) walk(join(d, f.name)); else files.push(relative(dist, join(d, f.name)).split("\\").join("/")); } };
  walk(dist);
  const listed = files.filter((f) => !NOT_CONTENT.has(f)).sort();
  return createHash("sha256").update(listed.map((f) => `${f}\0${createHash("sha256").update(readFileSync(join(dist, f))).digest("hex")}\n`).join("")).digest("hex");
}
/** The files that are not part of a build's content. */
export const NOT_CONTENT = new Set(["index.html", "build.json", "data-manifest.json", ".DS_Store"]);

/** Every script and stylesheet under assets/, by path, with its integrity; a script other than the entry (a worker)
 *  must be one file. */
export function hashTheCode(dist: string, entry: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of readdirSync(join(dist, "assets")).sort()) {
    if (!/\.(js|css)$/.test(f)) continue;
    const path = `assets/${f}`;
    const bytes = readFileSync(join(dist, path));
    if (f.endsWith(".js") && path !== entry && /(^|[\n;])\s*import\s*(["'{*]|[A-Za-z_$][\w$]*\s*(,|from))/.test(bytes.toString("utf8"))) {
      throw new Error(`${path} imports another file: a worker must be one file, to be started from its integrity`);
    }
    out[path] = integrityOf(bytes);
  }
  return out;
}

async function bundledLoader(): Promise<string> {
  const got = await bundle({ entryPoints: [here("03-load-the-build.ts")], bundle: true, format: "iife", globalName: "exit12nLoader", minify: true, target: "es2020", write: false, legalComments: "none" });
  return got.outputFiles[0]!.text.trim();
}

function commitOf(): string {
  if (process.env.EXIT12N_COMMIT) return process.env.EXIT12N_COMMIT;
  try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: here(""), encoding: "utf8" }).trim(); } catch { return ""; }
}

export function putInTheLoader(): Plugin {
  let dist = here("dist");
  return {
    name: "exit12n-put-in-the-loader",
    apply: "build",
    configResolved(c) { dist = resolve(c.root, c.build.outDir); },
    // after every other plugin's closeBundle (the data is copied in by one of them), and alone
    closeBundle: { sequential: true, order: "post", async handler() {
      const page = join(dist, "index.html");
      if (!existsSync(page)) return;
      const html = readFileSync(page, "utf8");
      const entry = /<script type="module"[^>]*\ssrc="\.\/(assets\/[^"]+)"/.exec(html)?.[1];
      if (!entry) throw new Error("the built page has no ./assets entry script: is the build's base still relative?");
      const css = [...html.matchAll(/<link rel="stylesheet"[^>]*\shref="\.\/(assets\/[^"]+)"/g)].map((m) => m[1]!);
      const env = (process.env.EXIT12N_DEPLOY_ENV ?? "").trim() || "production";
      // (nothing here says when the build was made: two builds of one commit are the same files, byte for byte, and
      // the fast lane counts on it. The time the loader compares with a pointer's is written at the publish.)
      const baked: BuildInfo = { build: (process.env.VITE_BUILD_ID ?? "").trim() || "dev", entry, css, integrity: hashTheCode(dist, entry), content: contentOf(dist) };
      const lanePath = here("70-deploy-the-prototype/fast-lane.json");
      const lane = process.env.EXIT12N_FAST_LANE === "off" || !existsSync(lanePath) ? null : JSON.parse(readFileSync(lanePath, "utf8")) as FastLane;
      writeFileSync(page, withTheLoader(html, await bundledLoader(), loaderConfig(env, baked, lane)));
      // beside the page: what a stale page, the fast lane's tools and the update check read
      const api = (process.env.EXIT12N_BUILD_JSON_API ?? "").trim(); // only a check's build names its API here
      writeFileSync(join(dist, "build.json"), JSON.stringify({ ...baked, env, commit: commitOf(), area: (process.env.EXIT12N_AREA ?? "").trim(), ...(api ? { api } : {}) }, null, 1));
    } },
  };
}
