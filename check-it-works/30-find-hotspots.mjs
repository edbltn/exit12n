// node check-it-works/30-find-hotspots.mjs [--out shots/m5-hotspots.png]
// Seeds clustered drawings through the app's tools (two clusters of places,
// two corridors of pressed-out paths, jittered), casts votes as five other
// voters through the API, reloads, and checks the ranked hotspots, the drawn
// averages and the summary.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m5-hotspots.png");
mkdirSync(dirname(out), { recursive: true });
const api = opt("--api", "http://127.0.0.1:5112/api");
const url = new URL(opt("--url", "http://localhost:5173/")); url.searchParams.set("view", "viaduct");

// The drawings already there stay: deletes need the author's raw voter id, which only their browser
// has, and a stale database only adds noise to the ranking. Say how many there are.
const existing = await (await fetch(`${api}/submissions`)).json();
console.log(`${existing.length} drawings already in the database (kept)`);

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
await page.goto(url.toString(), { waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });

const seeded = await page.evaluate(async () => {
  const { tools } = window.exit12n;
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5;
  const j = (p, m) => ({ lat: p.lat + (rnd() * m) / 111320, lon: p.lon + (rnd() * m) / (111320 * Math.cos((p.lat * Math.PI) / 180)) });
  const ids = [];
  const clusterA = { lat: 40.81765, lon: -73.961037 }, clusterB = { lat: 40.8186, lon: -73.9596 };
  // places: arm the place tool with the preset, click the ground, cast + (that places it)
  const place = async (typeId, p) => { tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId }); ids.push((await tools.placeDot(p)).id); await tools.vote(1); };
  for (let i = 0; i < 6; i++) await place(i % 3 === 0 ? "add-bench" : "add-tree", j(clusterA, 10));
  for (let i = 0; i < 4; i++) await place("add-bus-shelter", j(clusterB, 8));
  // paths: arm the path tool with the type, press at one end, drag to the other, cast +
  const path = async (typeId, [a, b]) => { tools.select(null); tools.setMode("path"); await tools.setStyle({ typeId }); ids.push((await tools.drawPath(j(a, 6), j(b, 6))).id); await tools.vote(1); };
  const corrA = [{ lat: 40.81915, lon: -73.95935 }, { lat: 40.8159, lon: -73.9602 }];
  const corrB = [{ lat: 40.812613, lon: -73.965475 }, { lat: 40.815832, lon: -73.963042 }]; // up the off-ramp's pavement, inside the easement
  for (let i = 0; i < 4; i++) await path(i === 3 ? "add-protected-bike-lane" : "add-bike-lane", corrA);
  for (let i = 0; i < 3; i++) await path("add-bus-lane", corrB);
  tools.select(null);
  return ids;
});
console.log(`seeded ${seeded.length} submissions`);
// Votes from five other voters: everyone likes cluster A and corridor A; one person opposes corridor B.
const voters = ["voter-alpha-0001", "voter-beta-00002", "voter-gamma-0003", "voter-delta-0004", "voter-eps-000005"];
const subs = await (await fetch(`${api}/submissions`)).json();
let casts = 0;
for (const s of subs.filter((x) => seeded.includes(x.id))) { // only this run's own rows: a vote on anyone else's drawing would fix it for its author
  const favourite = s.kind === "point" ? s.typeId !== "add-bus-shelter" : s.typeId !== "add-bus-lane";
  const n = favourite ? 3 + (casts % 3) : 1;
  for (let v = 0; v < n; v++) { await fetch(`${api}/submissions/${s.id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": voters[v] }, body: JSON.stringify({ dir: favourite || v === 0 ? 1 : -1 }) }); casts++; }
}
console.log(`cast ${casts} votes as ${voters.length} voters`);

await page.reload({ waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.hotspots?.result && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
await page.waitForTimeout(1000);
const result = await page.evaluate(() => {
  const { hotspots, tools } = window.exit12n;
  const r = hotspots.result;
  hotspots.select(r.hotspots[0].id);
  const top = r.hotspots.slice(0, 6).map((h) => ({ rank: h.rank, kind: h.kind, id: h.id, people: h.people, score: h.score, members: h.memberIds.length, top: h.typeTally[0]?.typeId, repPts: h.representative.coords.length, widthM: +h.representative.widthM.toFixed(2), shape: h.representative.shape }));
  const s = hotspots.selected.summary;
  const panel = document.querySelector("#hotspot-card").innerText;
  return { submissions: tools.submissions().length, hotspots: r.hotspots.length, skipped: r.skippedIds.length, heat: { w: r.heat.width, h: r.heat.height, cellM: r.heat.cellM, max: r.heat.combined.reduce((m, v) => (v > m ? v : m), 0) }, top,
    summary: { people: s.people, support: s.support, oppose: s.oppose, here: s.submissionsHere, inArea: s.submissionsInArea, types: s.types.map((t) => `${t.typeId}:${t.support}/${t.oppose}`) }, panel: panel.slice(0, 400) };
});
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
console.log(`screenshot: ${out}`);
// Top-down over the same data, leaf-off and with the Google layer (the heat must show on both).
for (const [suffix, google] of [["-top", false]]) { // the Google 3D layer is gone (2026-10-24); one top pass
  const u = new URL(url); u.searchParams.set("view", "top"); if (google) u.searchParams.set("google", "1");
  await page.goto(u.toString(), { waitUntil: "load" });
  await page.waitForFunction((g) => !!window.exit12n?.hotspots?.result && window.exit12n.state.terrainLoaded, google, { timeout: 180_000 });
  await page.waitForTimeout(2500);
  const f = out.replace(/\.png$/, `${suffix}.png`);
  await page.screenshot({ path: f });
  console.log(`screenshot: ${f}`);
}
console.log(JSON.stringify(result, null, 1));
const kinds = result.top.slice(0, 4).map((h) => h.kind);
const ok = result.hotspots >= 4 && kinds.includes("point") && kinds.includes("line") && result.summary.people >= 4 && result.heat.max > 0 && /hotspots/i.test(result.panel);
console.log(ok ? "M5 checks: PASS" : "M5 checks: FAIL");
// Leave the database as it was: this run's rows go (their votes cascade); the author's raw voter id is in the page.
// The five voters withdraw first (dir 0): a drawing someone else voted on is fixed, and fixed drawings refuse DELETE.
for (const id of seeded) for (const who of voters) await fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": who }, body: JSON.stringify({ dir: 0 }) });
const removed = await page.evaluate(async ([api, ids]) => {
  const me = localStorage.getItem("exit12n.deviceId");
  const codes = await Promise.all(ids.map((id) => fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status)));
  return codes.filter((c) => c === 204).length;
}, [api, seeded]);
console.log(`removed ${removed} of ${seeded.length} seeded submissions`);
if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
await browser.close();
process.exit(ok && errors.length === 0 ? 0 : 1);
