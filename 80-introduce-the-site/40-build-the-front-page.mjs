// Build the front page and its not-found page into a new folder, publishing nothing:
//
//   node 80-introduce-the-site/40-build-the-front-page.mjs /absolute/path/to/new-output-directory [--map /map/]
//
// Both pages carry, before anything paints, the receiver that takes a visitor's saved identity from the old origin
// (00-set-up/45-domain-handoff.ts: the old sphericalharmonics.org/exit12n/ forward lands on this root) and then the dispatcher that
// sends an address the app made (10-find-the-old-link.ts) to the same query and hash under the map's path.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--map");
const map = args.includes("--map") ? args[args.indexOf("--map") + 1] : "/map/";
if (!out) { console.error("usage: 40-build-the-front-page.mjs OUTPUT_DIRECTORY [--map /map/]"); process.exit(2); }
if (existsSync(out)) { console.error(`Output already exists: ${out}`); process.exit(1); }
if (!/^\/[a-z0-9-]+\/$/.test(map)) { console.error(`--map is a path like /map/, not ${map}`); process.exit(2); }

const work = mkdtempSync(join(tmpdir(), "front-page-"));
const bundle = async (ts) => {
  const file = join(work, `${ts.replace(/[^a-z0-9]/gi, "_")}.mjs`);
  execFileSync(join(root, "node_modules/.bin/esbuild"), [join(root, ts), "--bundle", "--platform=node", "--format=esm", `--outfile=${file}`, "--log-level=error"]);
  return import(pathToFileURL(file).href);
};
const handoff = await bundle("00-set-up/45-domain-handoff.ts");
const find = await bundle("80-introduce-the-site/10-find-the-old-link.ts");
const inline = (js) => `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`;
const page = (name) => readFileSync(join(here, name), "utf8")
  .replace("<!--RECEIVER-->", () => inline(handoff.receiverSource()))
  .replace("<!--DISPATCHER-->", () => inline(find.dispatcherSource(map)))
  .replaceAll('href="/map/"', `href="${map}"`);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "index.html"), page("20-front-page.html"));
writeFileSync(join(out, "404.html"), page("30-not-found.html"));
copyFileSync(join(here, "logo.png"), join(out, "logo.png"));
console.log(`Built the front page, its not-found page and logo.png into ${out} (the app at ${map})`);
