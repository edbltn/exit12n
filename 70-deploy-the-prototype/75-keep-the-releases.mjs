// Keep the fast lane's releases: put a build's files in the releases bucket, sign its manifest and the pointer to it
// with the release key, flip the pointer, list what was released, and point back at any earlier release.
//
//   node 75-keep-the-releases.mjs stage     --env riverside --dist dist                      (upload what is new, sign the manifest)
//   node 75-keep-the-releases.mjs candidate --env riverside --dist dist --out FILE [--api-build B --api-revision R --api-bundle SHA]
//   node 75-keep-the-releases.mjs flip      --env riverside --file FILE                      (the candidate becomes the live pointer)
//   node 75-keep-the-releases.mjs current   --env riverside
//   node 75-keep-the-releases.mjs list      --env riverside [-n 10]
//   node 75-keep-the-releases.mjs back      --env riverside --to SEQ --out FILE              (a candidate that names release SEQ again)
//   node 75-keep-the-releases.mjs fetch     --env riverside --build BUILD --out DIR          (a published build's files, checked, for the site copy)
//   node 75-keep-the-releases.mjs schema    --env riverside --since COMMIT                   (schema changes the fast lane may not ship)
//
// Every signed object names its kind (a pointer or a manifest), and what is read back from the bucket is used only
// after its signature is checked: nothing is ever signed again on the bucket's word.
//
// The bucket (fast-lane.json) holds `blobs/<sha256>` (a file's bytes under their own hash, written once and never
// again), `manifests/<env>/<build>.json` (a build's files by path, signed), `pointers/<env>/current.json` (the signed
// pointer the loader reads through the builds service) and `releases/<env>/<seq>.json` (every pointer ever published,
// so any of them can be named again). Signing is Cloud KMS's (asymmetricSign on the key fast-lane.json names): the
// private key never leaves it, and whoever runs this needs the signer's permission on that key as well as the bucket.
// A pointer carries a sequence number one above the live one and the time it was signed; the flip is refused if the
// live pointer changed meanwhile. 80-ship-a-fix.sh and 85-roll-back-a-release.sh drive this; it uses gcloud only for
// an access token (or FAST_LANE_TOKEN).
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const CONFIG = JSON.parse(readFileSync(join(HERE, "fast-lane.json"), "utf8"));

const sha256 = (b) => createHash("sha256").update(b).digest("hex");

/** Every file under `dir`, as paths with forward slashes, sorted. */
export function filesUnder(dir) {
  const out = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else out.push(relative(dir, p).split("\\").join("/")); } };
  walk(dir);
  return out.sort();
}

/** The files the page fetches as data through `dataUrl` (20-show-the-ground/12-know-the-area.ts): the numbered steps' folders. */
export const isData = (path) => /^\d\d-[a-z-]+\/data\//.test(path);

/** What a built folder is, for the bucket: its build.json (00-set-up/40-put-in-the-loader.ts wrote it) and every file
 *  of it, by path, with its hash and size. The page itself (index.html) is among them, though the service serves no
 *  HTML: a rollback fetches the whole build back to put it on the site again. */
export function describeTheBuild(dist, env) {
  const info = JSON.parse(readFileSync(join(dist, "build.json"), "utf8"));
  if (!/^\d{8}T\d{6}Z-[0-9a-f]{7}$/.test(info.build ?? "")) throw new Error(`dist/build.json names the build "${info.build}": a release is built from a clean commit (no -dirty, no dev)`);
  if (info.env !== env) throw new Error(`dist/ was built for "${info.env}", not ${env}: run 10-build-the-client.sh --env ${env}`);
  const files = {};
  for (const path of filesUnder(dist)) {
    if (path === ".DS_Store") continue; // the page itself is kept too: the service never serves it, a rollback puts it back on the site
    const bytes = readFileSync(join(dist, path));
    files[path] = { sha256: sha256(bytes), bytes: bytes.length };
  }
  for (const code of [info.entry, ...info.css, ...Object.keys(info.integrity)]) if (!files[code]) throw new Error(`build.json names ${code}, which is not in ${dist}`);
  // one hash over the page's files (not build.json, which names the commit): two commits with the same page have the
  // same one, and an open page then knows a release changed nothing it runs
  const hashOf = (entries) => sha256(entries.map(([path, f]) => `${path}\0${f.sha256}\n`).join(""));
  // the same hash 00-set-up/40-put-in-the-loader.ts wrote into build.json and the page (not the page itself, build.json or
  // the data manifest, which name the commit or are made from the rest)
  const content = hashOf(Object.entries(files).filter(([path]) => !["index.html", "build.json", "data-manifest.json"].includes(path)));
  if (info.content && info.content !== content) throw new Error(`build.json says the build's content is ${info.content.slice(0, 12)}…, its files hash to ${content.slice(0, 12)}…: build again`);
  // The data (the ground, the structures: most of a build's bytes, and the same from one fix to the next) gets a root
  // of its own, named by its content: a page release then leaves every data file at the address a phone already has.
  const dataFiles = Object.fromEntries(Object.entries(files).filter(([path]) => isData(path)));
  const data = `data-${hashOf(Object.entries(dataFiles)).slice(0, 32)}`;
  return { info: { ...info, content, data }, manifest: { v: 1, kind: "manifest", env, build: info.build, commit: info.commit, content, files },
    dataManifest: { v: 1, kind: "manifest", env, build: data, files: dataFiles } };
}

/** An ECDSA signature from DER (what KMS and openssl answer) to r‖s, 32 bytes each (what WebCrypto and the service verify). */
export function derToRaw(der) {
  let at = 2 + (der[1] & 0x80 ? der[1] & 0x7f : 0); // past SEQUENCE and its length
  const int = () => {
    if (der[at] !== 0x02) throw new Error("not a DER signature");
    const len = der[at + 1];
    const v = der.subarray(at + 2, at + 2 + len);
    at += 2 + len;
    const trimmed = v[0] === 0 ? v.subarray(1) : v;
    if (trimmed.length > 32) throw new Error("not a P-256 signature");
    return Buffer.concat([Buffer.alloc(32 - trimmed.length), trimmed]);
  };
  return Buffer.concat([int(), int()]);
}

/** The release key's public half (fast-lane.json), as the loader and the builds service hold it. */
const publicKey = () => createPublicKey({ key: Buffer.from(CONFIG.publicKeySpki, "base64"), format: "der", type: "spki" });

/** What a signed object says, once the release key's signature on it is checked and it is the kind that was asked for.
 *  Nothing read back from the bucket is used, and above all nothing is signed again, without this: whoever can write the
 *  bucket cannot sign, so a record that verifies is one this key signed. A pointer from before pointers named their
 *  kind (releases 1 to 3 of 2026-11-16) is known by its shape. */
export function verified(signed, kind, key = publicKey()) {
  if (!signed || typeof signed.payload !== "string" || typeof signed.sig !== "string") throw new Error("not a signed object");
  let good = false;
  try { good = verify("sha256", Buffer.from(signed.payload, "utf8"), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signed.sig, "base64")); } catch { good = false; }
  if (!good) throw new Error(`a ${kind} in the bucket does not carry the release key's signature: someone wrote it who could not sign. Stop and look at the bucket`);
  const p = JSON.parse(signed.payload);
  const is = p.kind ?? (Number.isInteger(p.seq) && p.client && !p.files ? "pointer" : p.files && !p.client ? "manifest" : "unknown");
  if (is !== kind) throw new Error(`a signed ${is} where a ${kind} belongs`);
  return p;
}

/** The pointer's payload for a release: which build of the page (by its files' integrity) and which API revision. */
export function pointerFor({ env, seq, signedAt, info, api, serviceUrl = CONFIG.serviceUrl }) {
  return {
    v: 1, kind: "pointer", env, seq, signedAt, commit: info.commit, build: info.build,
    client: { build: info.build, root: `${serviceUrl}/${env}/${info.build}/`, entry: info.entry, css: info.css, integrity: info.integrity, content: info.content,
      ...(info.data ? { dataRoot: `${serviceUrl}/${env}/${info.data}/` } : {}) },
    api: api ? { build: String(api.build ?? ""), revision: String(api.revision ?? ""), bundle: String(api.bundle ?? "") } : null,
  };
}

/** A new pointer that names an earlier release again: built field by field from the old one (whose signature the
 *  caller has checked), never by copying it whole, so nothing rides along into a fresh signature. */
export function pointerBackTo(old, seq, signedAt, serviceUrl = CONFIG.serviceUrl) {
  const c = old.client;
  if (c.root !== `${serviceUrl}/${old.env}/${c.build}/`) throw new Error(`release ${old.seq} names a build somewhere else: ${c.root}`);
  const data = c.dataRoot ? /^data-[0-9a-f]{32}$/.exec(String(c.dataRoot).slice(`${serviceUrl}/${old.env}/`.length, -1))?.[0] : undefined;
  if (c.dataRoot && (!data || c.dataRoot !== `${serviceUrl}/${old.env}/${data}/`)) throw new Error(`release ${old.seq} names its data somewhere else: ${c.dataRoot}`);
  return { ...pointerFor({ env: old.env, seq, signedAt, info: { commit: old.commit, build: c.build, entry: c.entry, css: c.css, integrity: c.integrity, content: c.content, data }, api: old.api, serviceUrl }),
    build: old.build, back: old.seq };
}

/** Why a schema change is more than additive, or null when the fast lane may ship it: a new table, a new index, or a
 *  new column that old code can ignore (nullable, or with a default). Rolling back moves traffic to an older revision,
 *  which must still run on the newer schema, so anything else goes by the full path. */
export function notAdditive(sql) {
  const body = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  for (const raw of body.split(";")) {
    const st = raw.trim().replace(/\s+/g, " ");
    if (!st) continue;
    if (/^CREATE TABLE IF NOT EXISTS [a-z_][a-z0-9_]* \(/i.test(st)) continue;
    if (/^CREATE (UNIQUE )?INDEX IF NOT EXISTS [a-z_][a-z0-9_]* ON [a-z_][a-z0-9_]* \(/i.test(st) && !/^CREATE UNIQUE/i.test(st)) continue;
    const col = /^ALTER TABLE [a-z_][a-z0-9_]* ADD COLUMN (IF NOT EXISTS )?[a-z_][a-z0-9_]* (.+)$/i.exec(st);
    if (col && (!/\bNOT NULL\b/i.test(col[2]) || /\bDEFAULT\b/i.test(col[2])) && !/\b(UNIQUE|PRIMARY KEY|REFERENCES|CHECK)\b/i.test(col[2])) continue;
    return `"${st.slice(0, 80)}" is not a new table, a new index or a new column old code can ignore`;
  }
  return null;
}

/** What stops the fast lane among the schema changes between the live release's commit and HEAD (git's --name-status
 *  lines, and a way to read a file): a change file edited, renamed or removed, or a new one that is more than additive. */
export function schemaStops(nameStatus, readFile) {
  const stops = [];
  for (const line of nameStatus.split("\n").map((l) => l.trim()).filter(Boolean)) {
    const [status, ...paths] = line.split(/\s+/);
    const path = paths[paths.length - 1];
    if (!/schema-changes\/\d\d-[^/]+\.sql$/.test(path)) continue;
    if (status !== "A") { stops.push(`${path} was ${status.startsWith("D") ? "removed" : "changed"}: a schema change that has run is never edited`); continue; }
    const why = notAdditive(readFile(path));
    if (why) stops.push(`${path}: ${why}`);
  }
  return stops;
}

// ── Google's APIs, with one access token ─────────────────────────────────
let token = null;
function bearer() {
  token ??= process.env.FAST_LANE_TOKEN || execFileSync("gcloud", ["auth", "print-access-token"], { encoding: "utf8" }).trim();
  return token;
}
const STORAGE = "https://storage.googleapis.com";
const object = (name) => `${STORAGE}/storage/v1/b/${CONFIG.bucket}/o/${encodeURIComponent(name)}`;

async function call(url, init = {}, retries = 2) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${bearer()}`, ...(init.headers ?? {}) } }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
    if (r.ok || (r.status < 500 && r.status !== 0 && r.status !== 429) || i >= retries) return r;
    await new Promise((res) => setTimeout(res, 400 * (i + 1)));
  }
}

/** An object's bytes and generation, or null. */
export async function read(name) {
  const r = await call(`${object(name)}?alt=media`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`reading ${name}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return { body: Buffer.from(await r.arrayBuffer()), generation: r.headers.get("x-goog-generation") };
}

/** Write an object. `ifGeneration` 0: only if it is not there (true when written, false when it already was);
 *  a number: only if that is still its generation (an error otherwise). */
export async function write(name, body, { type = "application/octet-stream", ifGeneration = null } = {}) {
  const q = new URLSearchParams({ uploadType: "media", name });
  if (ifGeneration !== null) q.set("ifGenerationMatch", String(ifGeneration));
  const r = await call(`${STORAGE}/upload/storage/v1/b/${CONFIG.bucket}/o?${q}`, { method: "POST", headers: { "Content-Type": type }, body });
  if (r.status === 412 && ifGeneration === 0) return false;
  if (!r.ok) throw new Error(`writing ${name}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return true;
}

/** The names under a prefix. */
export async function list(prefix) {
  const names = [];
  let page = "";
  do {
    const r = await call(`${STORAGE}/storage/v1/b/${CONFIG.bucket}/o?prefix=${encodeURIComponent(prefix)}&fields=items(name),nextPageToken&maxResults=1000${page ? `&pageToken=${page}` : ""}`);
    if (!r.ok) throw new Error(`listing ${prefix}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    for (const i of j.items ?? []) names.push(i.name);
    page = j.nextPageToken ?? "";
  } while (page);
  return names;
}

/** Sign a text with the release key in Cloud KMS: `{ payload, sig }`, the signature as r‖s in base64. */
export async function sign(payload) {
  const digest = createHash("sha256").update(Buffer.from(payload, "utf8")).digest("base64");
  const r = await call(`https://cloudkms.googleapis.com/v1/${CONFIG.signingKey}:asymmetricSign`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ digest: { sha256: digest } }) });
  if (!r.ok) throw new Error(`signing: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return { payload, sig: derToRaw(Buffer.from((await r.json()).signature, "base64")).toString("base64") };
}

/** A published build's files back out of the bucket into `out`, each checked against the build's signed manifest: what
 *  a rollback puts on the site again. Nothing is written that the release key did not sign for. */
export async function fetchTheBuild(env, build, out, io = { read }, key = publicKey()) {
  const got = await io.read(`manifests/${env}/${build}.json`);
  if (!got) throw new Error(`no build ${build} of ${env} in the bucket`);
  const m = verified(JSON.parse(got.body.toString("utf8")), "manifest", key);
  if (m.build !== build || m.env !== env) throw new Error(`what is kept as the manifest of ${build} (${env}) is the manifest of ${m.build} (${m.env})`);
  if (!m.files["index.html"]) throw new Error(`${build} was published before the page itself was kept in the bucket: its site copy cannot be put back from here`);
  for (const path of Object.keys(m.files)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(path) || path.split("/").some((part) => part === ".." || part === "." || part === "")) throw new Error(`not a path under the build: ${path}`);
  }
  await each(Object.entries(m.files), 12, async ([path, f]) => {
    const blob = await io.read(`blobs/${f.sha256}`);
    if (!blob || sha256(blob.body) !== f.sha256) throw new Error(`${path} of ${build} is not in the bucket as it was signed`);
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), blob.body);
  });
  return { build, files: Object.keys(m.files).length, out };
}

async function each(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

/** Put a build in the bucket: the blobs it lacks, then its signed manifest. A manifest already there must be the same
 *  build (the same files): a build's name is its commit's, and a published build is never changed. */
export async function stage(dist, env) {
  const { info, manifest, dataManifest } = describeTheBuild(dist, env);
  const name = `manifests/${env}/${info.build}.json`;
  const dataName = `manifests/${env}/${info.data}.json`;
  const putData = async () => { if (!(await read(dataName))) await write(dataName, JSON.stringify(await sign(JSON.stringify(dataManifest))), { type: "application/json", ifGeneration: 0 }); };
  const had = await read(name);
  if (had) {
    const was = verified(JSON.parse(had.body.toString("utf8")), "manifest");
    const same = JSON.stringify(was.files) === JSON.stringify(manifest.files);
    if (!same) throw new Error(`${info.build} is already published with other files: a published build is never changed. Commit, and build again.`);
    await putData();
    return { info, uploaded: 0, bytes: 0, already: true };
  }
  const have = new Set(await list("blobs/"));
  const wanted = [...new Map(Object.entries(manifest.files).map(([path, f]) => [f.sha256, path])).entries()].filter(([sha]) => !have.has(`blobs/${sha}`));
  let bytes = 0;
  await each(wanted, 12, async ([sha, path]) => {
    const body = readFileSync(join(dist, path));
    bytes += body.length;
    await write(`blobs/${sha}`, body, { ifGeneration: 0 });
  });
  await putData();
  await write(name, JSON.stringify(await sign(JSON.stringify(manifest))), { type: "application/json", ifGeneration: 0 });
  return { info, uploaded: wanted.length, bytes, already: false };
}

/** The live pointer: its payload, its signed form and its generation; null before the first release. */
export async function current(env) {
  const got = await read(`pointers/${env}/current.json`);
  if (!got) return null;
  const signed = JSON.parse(got.body.toString("utf8"));
  return { payload: verified(signed, "pointer"), signed, generation: got.generation };
}

/** A signed pointer one sequence above the live one, not yet published: `{ signed, after }` (`after`: the live
 *  pointer's generation, which the flip checks). */
export async function candidate(env, make, io = { current, list, sign }, after = null) {
  const live = await io.current(env);
  // `after`: the generation of the pointer the caller looked at (the ship's second look). If the pointer is another by
  // now, someone published in between and there is no candidate: the flip's own precondition then covers the rest.
  if (after !== null && String(live?.generation ?? "0") !== String(after)) throw new Error("the live pointer changed since it was looked at: someone published in between. Nothing was signed; run again");
  // one above the live pointer, and above any record a publish that did not finish may have left
  const recorded = (await io.list(`releases/${env}/`)).map((n) => Number(/(\d+)\.json$/.exec(n)?.[1])).filter(Number.isInteger);
  const seq = Math.max(live?.payload.seq ?? 0, ...recorded) + 1;
  const payload = make(seq, live?.payload ?? null);
  return { signed: await io.sign(JSON.stringify(payload)), after: live?.generation ?? "0", seq, was: live?.payload ?? null };
}

/** Publish a candidate: the pointer first, only if the live pointer is still the one the candidate was made after (that
 *  write is the publish: before it nothing has changed, after it the release is live), then its record under releases/.
 *  A record that cannot be written is said and tried again by the next publish's list; it never blocks one. */
export async function flip(env, cand, io = { write, read }) {
  const seq = JSON.parse(cand.signed.payload).seq;
  const body = JSON.stringify(cand.signed);
  try {
    await io.write(`pointers/${env}/current.json`, body, { type: "application/json", ifGeneration: cand.after });
  } catch (e) {
    // The write may have gone through and only its answer been lost (a retry then meets its own write and is refused).
    // The pointer says which: if it is this candidate, the release is live and the caller must not undo anything.
    let now = null;
    try { now = (await io.read(`pointers/${env}/current.json`))?.body.toString("utf8") ?? ""; }
    catch { throw new Error(`${String(e?.message ?? e)}; and the pointer could not be read back, so whether release ${seq} is live is not known: look before doing anything else (current --env ${env})`); }
    if (now !== body) throw e;
  }
  let recorded = false;
  for (let i = 0; i < 3 && !recorded; i++) {
    try { recorded = (await io.write(`releases/${env}/${String(seq).padStart(6, "0")}.json`, body, { type: "application/json", ifGeneration: 0 })) || true; } catch { /* again */ }
  }
  if (!recorded) console.error(`release ${seq} is live, but its record under releases/ was not written: the list shows it from the pointer until the next release`);
  return seq;
}

/** The last `n` releases, newest first. */
export async function releases(env, n = 10) {
  const names = (await list(`releases/${env}/`)).sort().slice(-n).reverse();
  const out = [];
  await each(names, 8, async (name) => { const got = await read(name); if (got) out.push(verified(JSON.parse(got.body.toString("utf8")), "pointer")); });
  const live = (await current(env))?.payload; // the live release is always in the list, record or no record
  if (live && !out.some((r) => r.seq === live.seq)) out.push(live);
  return out.sort((a, b) => b.seq - a.seq).slice(0, n);
}

// ── the command line ─────────────────────────────────────────────────────
async function main(argv) {
  const [cmd, ...args] = argv;
  const opt = (n, d = null) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
  const env = opt("--env");
  if (!CONFIG.envs[env]) throw new Error(`--env is one of ${Object.keys(CONFIG.envs).join(", ")} (the fast lane's environments, fast-lane.json)`);
  if (cmd === "stage") {
    const t = Date.now();
    const got = await stage(resolve(opt("--dist", "dist")), env);
    console.log(JSON.stringify({ build: got.info.build, uploaded: got.uploaded, bytes: got.bytes, already: got.already, ms: Date.now() - t }));
  } else if (cmd === "candidate") {
    const { info } = describeTheBuild(resolve(opt("--dist", "dist")), env);
    const cand = await candidate(env, (seq, was) => pointerFor({ env, seq, signedAt: new Date().toISOString(), info,
      api: opt("--api-revision") ? { build: opt("--api-build"), revision: opt("--api-revision"), bundle: opt("--api-bundle", "") } : was?.api ?? null }), undefined, opt("--after"));
    writeFileSync(opt("--out"), JSON.stringify(cand));
    console.log(JSON.stringify({ seq: cand.seq, build: info.build, samePage: !!cand.was && cand.was.client.content === info.content,
      was: cand.was ? { seq: cand.was.seq, build: cand.was.build, clientBuild: cand.was.client.build, api: cand.was.api } : null }));
  } else if (cmd === "flip") {
    const cand = JSON.parse(readFileSync(opt("--file"), "utf8"));
    console.log(JSON.stringify({ seq: await flip(env, cand) }));
  } else if (cmd === "current") {
    const live = await current(env);
    console.log(JSON.stringify(args.includes("--with-generation") ? { payload: live?.payload ?? null, generation: live?.generation ?? "0" } : live?.payload ?? null));
  } else if (cmd === "list") {
    const all = await releases(env, Number(opt("-n", "10")));
    const live = (await current(env))?.payload.seq;
    if (args.includes("--json")) { console.log(JSON.stringify(all)); return; }
    console.log(all.length ? `The last ${all.length} release(s) of ${env}, newest first (* is live):` : `No release of ${env} yet.`);
    for (const r of all) console.log(`${r.seq === live ? "*" : " "} ${String(r.seq).padStart(4)}  ${r.signedAt.slice(0, 19)}Z  page ${r.client.build}  API ${r.api?.build ?? "?"} (${r.api?.revision ?? "?"})${r.back ? `  [back to ${r.back}]` : ""}`);
  } else if (cmd === "back") {
    const to = Number(opt("--to"));
    const old = (await releases(env, 1000)).find((r) => r.seq === to);
    if (!old) throw new Error(`no release ${to} of ${env}: see  node 75-keep-the-releases.mjs list --env ${env}`);
    if (old.env !== env) throw new Error(`release ${to} is ${old.env}'s, not ${env}'s`);
    const cand = await candidate(env, (seq) => pointerBackTo(old, seq, new Date().toISOString()), undefined, opt("--after"));
    writeFileSync(opt("--out"), JSON.stringify(cand));
    console.log(JSON.stringify({ seq: cand.seq, to, client: old.client.build, api: old.api, was: cand.was ? { seq: cand.was.seq, client: cand.was.client.build, api: cand.was.api } : null }));
  } else if (cmd === "name-the-kinds") {
    // once, 2026-11-16: the manifests published before a signed object named its kind are signed again with it (each
    // only if the release key signed it, and with nothing changed but the kind), so the service can require the kind
    let done = 0;
    for (const name of await list(`manifests/${env}/`)) {
      const got = await read(name);
      const m = verified(JSON.parse(got.body.toString("utf8")), "manifest");
      if (m.kind === "manifest") continue;
      const body = JSON.stringify(await sign(JSON.stringify({ v: m.v, kind: "manifest", env: m.env, build: m.build, commit: m.commit, ...(m.content ? { content: m.content } : {}), files: m.files })));
      await write(name, body, { type: "application/json", ifGeneration: got.generation });
      done++;
    }
    console.log(JSON.stringify({ renamed: done }));
  } else if (cmd === "fetch") {
    console.log(JSON.stringify(await fetchTheBuild(env, opt("--build"), resolve(opt("--out")))));
  } else if (cmd === "schema") {
    // what, among the schema changes since --since (the live release's commit), the fast lane may not ship
    const root = resolve(HERE, "..");
    const diff = execFileSync("git", ["-C", root, "diff", "--name-status", opt("--since"), "HEAD", "--", "40-vote-on-proposals/schema-changes"], { encoding: "utf8" });
    const stops = schemaStops(diff, (p) => readFileSync(join(root, p), "utf8"));
    for (const s of stops) console.log(s);
    if (stops.length) process.exit(3);
  } else {
    throw new Error("stage, candidate, flip, current, list, back, fetch or schema (see the top of this file)");
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
}
