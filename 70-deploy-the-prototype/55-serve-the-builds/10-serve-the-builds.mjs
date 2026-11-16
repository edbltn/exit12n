// Serve the published builds of the page: the small service behind the fast lane (exit12n-builds on Cloud Run).
//
//   GET /<env>/current.json            the signed pointer to the release that is live, never cached
//   GET /<env>/<build>/<path>          one file of a published build, cached for ever (<build> is the build's name, or
//                                      data-<hash> for its data, which keeps its address while the data is the same)
//   GET /health
//
// Everything is read from one private bucket and nothing else is reachable: a pointer is `pointers/<env>/current.json`;
// a file is served only when the build's manifest (`manifests/<env>/<build>.json`) carries a good signature of the
// release key, lists the path, and the bytes of `blobs/<sha256>` hash to what the manifest says. So someone who could
// write the bucket, without the signing key, can make this service answer 404, never different code. No HTML is served
// (the page itself stays on the site), only GET and HEAD, no query is read, and only the site's origin gets CORS.
// It logs nothing of its own. Files are kept in memory after their first read (a build is about 18 MB).
import { createHash, createPublicKey, verify } from "node:crypto";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";

const BUILD = /^(\d{8}T\d{6}Z-[0-9a-f]{7}|data-[0-9a-f]{32})$/; // a build by its commit's name, or a build's data by its content
const ENV = /^[a-z][a-z0-9-]{0,31}$/;
const PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/; // no empty, dot-leading or dot-dot segment
const SHA = /^[0-9a-f]{64}$/;
const TYPES = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".geojson": "application/geo+json",
  ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".glb": "model/gltf-binary", ".ttf": "font/ttf", ".woff2": "font/woff2",
  ".wasm": "application/wasm", ".gz": "application/gzip" };
const COMPRESSIBLE = new Set([".js", ".css", ".json", ".geojson", ".svg", ".glb", ".ttf"]);
const IMMUTABLE = "public, max-age=31536000, immutable";

/** Whether `sig` (base64, r‖s) is the release key's signature of `payload` (the exact string that was signed). */
export function signedBy(publicKey, payload, sig) {
  try { return verify("sha256", Buffer.from(payload, "utf8"), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64")); } catch { return false; }
}

/** The release key from its SPKI in base64 (fast-lane.json's publicKeySpki). */
export const keyFromSpki = (b64) => createPublicKey({ key: Buffer.from(b64, "base64"), format: "der", type: "spki" });

/**
 * The request handler. `store.read(name)` answers an object's bytes or null; `origins` are the pages that may read.
 * `maxBytes` bounds what is kept in memory (the oldest files go first).
 */
export function serveTheBuilds({ store, publicKey, origins, envs, maxBytes = 160 * 1024 * 1024, now = () => Date.now() }) {
  const manifests = new Map(); // "<env>/<build>" -> { files } | { missingAt }
  const files = new Map(); // sha256 -> { body, gz }
  let kept = 0;
  let pointers = new Map(); // env -> { body, at }

  async function manifestOf(env, build) {
    const key = `${env}/${build}`;
    const hit = manifests.get(key);
    if (hit?.files) return hit.files;
    if (hit && now() - hit.missingAt < 5000) return null; // a miss is asked again after a few seconds: the build may be on its way
    let found = null;
    const raw = await store.read(`manifests/${key}.json`);
    if (raw) {
      try {
        const { payload, sig } = JSON.parse(raw.toString("utf8"));
        const m = typeof payload === "string" && typeof sig === "string" && signedBy(publicKey, payload, sig) ? JSON.parse(payload) : null;
        // a manifest and nothing else: the release key also signs pointers, and one of those must never pass for a
        // manifest. It says it is one; the builds published on 2026-11-16 before signed objects named their kind say
        // nothing, and are known by not being a pointer (75-keep-the-releases.mjs name-the-kinds signs them again).
        const isManifest = m && !("seq" in m) && !("client" in m) && (m.kind === "manifest" || m.kind === undefined);
        if (isManifest && m.env === env && m.build === build && m.files && typeof m.files === "object") found = m.files;
      } catch { /* not a manifest */ }
    }
    manifests.set(key, found ? { files: found } : { missingAt: now() });
    if (manifests.size > 200) manifests.delete(manifests.keys().next().value);
    return found;
  }

  const loading = new Map(); // sha256 -> the read in progress, so requests that arrive together share one
  async function blob(sha) {
    const hit = files.get(sha);
    if (hit) { files.delete(sha); files.set(sha, hit); return hit; } // most recently used last
    let read = loading.get(sha);
    if (!read) {
      read = (async () => {
        const body = await store.read(`blobs/${sha}`);
        if (!body || createHash("sha256").update(body).digest("hex") !== sha) return null; // absent, or not the bytes that were signed
        const entry = { body, gz: null };
        files.set(sha, entry);
        kept += body.length;
        while (kept > maxBytes && files.size > 1) { const [old, e] = files.entries().next().value; files.delete(old); kept -= e.body.length + (e.gz?.length ?? 0); }
        return entry;
      })().finally(() => loading.delete(sha));
      loading.set(sha, read);
    }
    return read;
  }

  return async function handle(req, res) {
    const origin = req.headers.origin;
    const head = { "x-content-type-options": "nosniff", "cross-origin-resource-policy": "cross-origin", vary: "Origin, Accept-Encoding" };
    if (origin && origins.includes(origin)) head["access-control-allow-origin"] = origin;
    const end = (status, extra = {}, body = "") => { res.writeHead(status, { ...head, ...extra }); res.end(req.method === "HEAD" ? undefined : body); };
    try {
      if (req.method === "OPTIONS") return end(204, { "access-control-allow-methods": "GET, HEAD", "access-control-max-age": "86400" });
      if (req.method !== "GET" && req.method !== "HEAD") return end(405, { allow: "GET, HEAD", "content-type": "text/plain" }, "GET and HEAD only");
      const path = (req.url ?? "/").split("?")[0]; // a query is never read
      if (path === "/health") return end(200, { "content-type": "application/json", "cache-control": "no-store" }, '{"ok":true}');
      const parts = path.split("/").slice(1);
      const env = parts[0] ?? "";
      const missing = () => end(404, { "content-type": "text/plain", "cache-control": "no-store" }, "not found");
      if (!ENV.test(env) || !envs.includes(env)) return missing();
      if (parts.length === 2 && parts[1] === "current.json") {
        let p = pointers.get(env);
        if (!p || now() - p.at > 1500) { // one read of the bucket serves the polls of the next second or so
          const body = await store.read(`pointers/${env}/current.json`);
          p = { body, at: now() };
          pointers.set(env, p);
        }
        if (!p.body) return missing();
        return end(200, { "content-type": "application/json", "cache-control": "no-store", "content-length": String(p.body.length) }, p.body);
      }
      const build = parts[1] ?? "", file = parts.slice(2).join("/");
      if (!BUILD.test(build) || file.length > 200 || !PATH.test(file)) return missing();
      const ext = file.slice(file.lastIndexOf("."));
      const type = TYPES[ext];
      if (!type) return missing(); // no HTML, and nothing whose type this service does not know
      const listed = (await manifestOf(env, build))?.[file];
      if (!listed || !SHA.test(listed.sha256 ?? "")) return missing();
      const entry = await blob(listed.sha256);
      if (!entry) return missing();
      let body = entry.body;
      const extra = { "content-type": type, "cache-control": IMMUTABLE, etag: `"${listed.sha256.slice(0, 32)}"` };
      if (COMPRESSIBLE.has(ext) && body.length > 1024 && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) {
        if (!entry.gz) { entry.gz = gzipSync(body, { level: 6 }); if (files.get(listed.sha256) === entry) kept += entry.gz.length; } // counted only while it is kept
        body = entry.gz;
        extra["content-encoding"] = "gzip";
      }
      extra["content-length"] = String(body.length);
      return end(200, extra, body);
    } catch {
      return end(502, { "content-type": "text/plain", "cache-control": "no-store" }, "the bucket did not answer");
    }
  };
}

/** The bucket through Cloud Storage's JSON API, as the service's own account (the metadata server's token). */
export function bucketStore(bucket, fetchImpl = fetch) {
  let token = null, until = 0;
  async function bearer() {
    if (token && Date.now() < until) return token;
    const r = await fetchImpl("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", { headers: { "Metadata-Flavor": "Google" } });
    if (!r.ok) throw new Error(`no token: ${r.status}`);
    const t = await r.json();
    token = t.access_token;
    until = Date.now() + Math.max(30, t.expires_in - 120) * 1000;
    return token;
  }
  return {
    async read(name) {
      const r = await fetchImpl(`https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}?alt=media`, { headers: { Authorization: `Bearer ${await bearer()}` } });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`bucket: ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    },
  };
}

// Run as the service: the bucket, the key, the origin and the environments from its own environment (the deploy sets them).
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const need = (n) => { const v = process.env[n]; if (!v) { console.error(`${n} is not set`); process.exit(1); } return v; };
  const handle = serveTheBuilds({ store: bucketStore(need("BUILDS_BUCKET")), publicKey: keyFromSpki(need("RELEASE_PUBLIC_KEY")),
    origins: need("SITE_ORIGINS").split(",").map((s) => s.trim()).filter(Boolean), envs: need("BUILD_ENVS").split(",").map((s) => s.trim()).filter(Boolean) });
  const server = createServer((req, res) => { void handle(req, res); });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  server.listen(Number(process.env.PORT ?? 8080));
}
