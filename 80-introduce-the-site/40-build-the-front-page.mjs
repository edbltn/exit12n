// Build the front page and its not-found page into a new folder, publishing nothing:
//
//   node 80-introduce-the-site/40-build-the-front-page.mjs /absolute/path/to/new-output-directory [--map /map/] [--with-template]
//
// Both pages carry, before anything paints, the receiver that takes a visitor's saved identity from the old origin
// (00-set-up/45-domain-handoff.ts: the old sphericalharmonics.org/exit12n/ forward lands on this root) and then the dispatcher that
// sends an address the app made (10-find-the-old-link.ts) to the same query and hash under the map's path.
import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
// Front-page reads and the map use one production API endpoint, with the same explicit build override.
const api = process.env.EXIT12N_API_URL || JSON.parse(readFileSync(join(root, "70-deploy-the-prototype/50-shield-the-api/production-endpoint.json"), "utf8")).api;
const apiUrl = new URL(api);
if (apiUrl.protocol !== "https:" && !(apiUrl.protocol === "http:" && ["localhost", "127.0.0.1"].includes(apiUrl.hostname))) throw new Error("API URL must use HTTPS (or local HTTP)");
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
// The parts every page shares (25-page-frame.html), cut out by name.
const frame = Object.fromEntries(readFileSync(join(here, "25-page-frame.html"), "utf8").split(/^<!--=== (\w+) ===-->\n/m).slice(1)
  .reduce((pairs, part, i, all) => (i % 2 ? pairs : [...pairs, [part, all[i + 1].trim()]]), []));
const page = (name) => readFileSync(name.startsWith("/") ? name : join(here, name), "utf8")
  .replace("<!--RECEIVER-->", () => inline(handoff.receiverSource()))
  .replace("<!--DISPATCHER-->", () => inline(find.dispatcherSource(map)))
  .replace(/<!--FRAME:(\w+)-->/g, (_, part) => { if (!(part in frame)) throw new Error(`${name}: no frame part ${part}`); return frame[part]; })
  .replace(/^  var API = ".*";$/m, () => `  var API = ${JSON.stringify(apiUrl.href.replace(/\/$/, "")).replaceAll("<", "\\u003c")};`)
  .replaceAll('href="/map/"', `href="${map}"`);

mkdirSync(join(out, "data"), { recursive: true });
writeFileSync(join(out, "index.html"), page("20-front-page.html"));
writeFileSync(join(out, "404.html"), page("30-not-found.html"));
writeFileSync(join(out, "data", "index.html"), page("50-data-index.html"));
// Each data post is a folder posts/<slug>/ holding index.html (written from 60-data-post-template.html) and its pictures.
const posts = join(here, "posts");
for (const slug of existsSync(posts) ? readdirSync(posts).filter((n) => existsSync(join(posts, n, "index.html"))) : []) {
  cpSync(join(posts, slug), join(out, "data", slug), { recursive: true });
  writeFileSync(join(out, "data", slug, "index.html"), page(join(posts, slug, "index.html")));
}
if (args.includes("--with-template")) {  // for looking at the post template; never part of a publish
  mkdirSync(join(out, "data", "template"));
  writeFileSync(join(out, "data", "template", "index.html"), page("60-data-post-template.html"));
}
copyFileSync(join(here, "logo.png"), join(out, "logo.png"));
cpSync(join(here, "style"), join(out, "style"), { recursive: true });
console.log(`Built the front page, its not-found page, data/, style/ and logo.png into ${out} (the app at ${map})`);
