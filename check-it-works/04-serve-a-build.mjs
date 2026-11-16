// node check-it-works/04-serve-a-build.mjs --dist dist --port 5390 [--base /riverside/] [--api http://127.0.0.1:5391/api] [--keep-the-pointer] [--no-build-json | --break-build-json]
// Serve a built folder as the site does, for the checks: the same files, byte for byte, under --base, with the
// site's ten-minute cache on index.html and no compression. Two things differ from the site, neither of them a file
// the build's integrity covers: the loader in index.html is told there is no fast lane (--keep-the-pointer leaves it:
// the builds service gives CORS to the site's origin only, so from localhost the pointer fails and the site's copy
// loads), and with --api the build.json beside the page names that API, so the very bundle that will be published runs
// against a scratch API. --no-build-json answers 404 for build.json and --break-build-json answers HTML for it, to show
// the page still loads the build written into it. Prints the address when it is up; stop it with SIGTERM.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const dist = resolve(opt("--dist", "dist"));
const base = opt("--base", "/");
const port = Number(opt("--port", "5390"));
const api = opt("--api", null);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".wasm": "application/wasm", ".gz": "application/gzip", ".geojson": "application/geo+json", ".glb": "model/gltf-binary", ".ttf": "font/ttf" };

/** index.html with the loader told there is no fast lane. */
export function withoutThePointer(html) {
  return html.replace(/"pointer":\{[^{}]*\}/, '"pointer":null');
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  if (!existsSync(join(dist, "index.html"))) { console.error(`no index.html in ${dist}: build first`); process.exit(1); }
  createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (!path.startsWith(base)) { res.writeHead(404).end("outside the base path"); return; }
    let file = normalize(join(dist, path.slice(base.length)));
    if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    const send = (status, type, body, cache = "no-cache") => { res.writeHead(status, { "Content-Type": type, "Content-Length": Buffer.byteLength(body), "Cache-Control": cache }); res.end(body); };
    if (file === join(dist, "build.json")) {
      if (args.includes("--no-build-json")) return send(404, "text/plain", "not found");
      if (args.includes("--break-build-json")) return send(200, "text/html", "<!doctype html><title>Site not found</title>");
      if (api && existsSync(file)) return send(200, TYPES[".json"], JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), api }));
    }
    if (!existsSync(file)) return send(404, "text/plain", "not found");
    if (file === join(dist, "index.html")) {
      const html = readFileSync(file, "utf8");
      return send(200, TYPES[".html"], args.includes("--keep-the-pointer") ? html : withoutThePointer(html), "max-age=600"); // as GitHub Pages sends it
    }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Content-Length": statSync(file).size, "Cache-Control": "max-age=600" });
    createReadStream(file).pipe(res);
  }).listen(port, "127.0.0.1", () => console.log(`serving ${dist} at http://127.0.0.1:${port}${base}${api ? ` (build.json names the API ${api})` : ""}`));
}
