// node check-it-works/30-find-hotspots.mjs [--url http://localhost:5173/] [--api http://127.0.0.1:5112/api] [--out shots/m5-hotspots.png]
// Seeds clustered drawings through the app's tools (two clusters of places,
// two corridors of pressed-out paths, jittered), casts votes as five other
// voters through the API, reloads, and checks the ranked hotspots (the cluster
// and the corridor everyone backs rank above the ones only one person backs),
// the drawn averages and the summary. First (Views) one drawing of mine with my one + must be a hotspot, Mine off
// must leave the hotspots as they were, and Others' off must hide them. Every row it seeded (seen in the page's
// own POSTs) goes in a `finally`, its voters' votes first, so a timeout leaves none.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m5-hotspots.png");
mkdirSync(dirname(out), { recursive: true });
const api = opt("--api", "http://127.0.0.1:5112/api");
const url = new URL(opt("--url", "http://localhost:5173/")); url.searchParams.set("view", "viaduct");
const t0 = Date.now();

// The drawings already there stay: deletes need the author's raw voter id, which only their browser
// has, and a stale database only adds noise to the ranking. Say how many there are.
const existing = await (await fetch(`${api}/submissions`)).json();
console.log(`${existing.length} drawings already in the database (kept)`);

// Votes from five other voters: everyone likes cluster A and corridor A; corridor B and cluster B get one + each.
const voters = ["voter-alpha-0001", "voter-beta-00002", "voter-gamma-0003", "voter-delta-0004", "voter-eps-000005"];
const vote = (id, who, dir) => fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": who }, body: JSON.stringify({ dir }) });
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
/** Every drawing the page saved (its POSTs), whatever happens to the run. */
const created = new Set(), pendingSeen = [];
let me = null, ok = false;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
  });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  /** k frames drawn from now (a reload or a view change shows on the next frames). */
  const frames = async (k = 2) => {
    for (let i = 0; i < k; i++) {
      const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await page.waitForFunction((n) => window.exit12n.frameStats.frames > n, n, { timeout: 60_000 });
    }
  };
  const shot = (path) => page.screenshot({ path, timeout: 60_000 }).then(() => console.log(`screenshot: ${path}`), (e) => console.log(`screenshot ${path} skipped: ${String(e.message).split("\n")[0]}`));

  // One vote is enough, and the switches never change the hotspots (the lead, 2026-11-04): one drawing of mine with my
  // one + is a hotspot with both switches on; Mine off leaves the hotspots as they were; Others' off shows none (the
  // card says to turn it on); both on again shows them as before. The drawing goes before the seeding below.
  const viewOk = await (async () => {
    const solo = await page.evaluate(async () => {
      const { tools, hotspots } = window.exit12n;
      hotspots.setPair({ mine: true, others: true });
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
      const id = (await tools.placeDot({ lat: 40.8172, lon: -73.9614 })).id;
      await tools.vote(1); tools.select(null);
      return id;
    });
    const inAHotspot = (id) => (window.exit12n.hotspots.result?.hotspots ?? []).some((h) => h.allocatedIds.includes(id));
    const seen = await page.waitForFunction(inAHotspot, solo, { timeout: 30_000 }).then(() => true, () => false);
    const count = () => page.evaluate(() => window.exit12n.hotspots.result?.hotspots.length ?? 0);
    // press a switch (the eye's since 2026-11-21: `#view-panel-mine`), then wait for a recompute begun after it
    // (update resolves once the one covering it is done)
    const press = async (sel) => {
      if (await page.evaluate(() => document.getElementById("eye-plate")?.hidden !== false)) await page.click("#eye-button");
      await page.click(`#${sel.replace(/^view-/, "view-panel-")}`);
      await page.evaluate(() => window.exit12n.hotspots.update(window.exit12n.tools.submissions()));
    };
    const both = await count();
    await press("view-mine"); // Mine off: only Others'
    const mineOff = { count: await count(), solo: await page.evaluate(inAHotspot, solo) };
    await press("view-others"); // Others' off too: nothing
    await press("view-mine"); // Mine on: only Mine
    const othersOff = await page.evaluate(() => ({ count: window.exit12n.hotspots.result?.hotspots.length ?? 0, labels: document.querySelectorAll("#hotspot-card .row[data-id]").length, card: document.querySelector("#hotspot-card")?.innerText ?? "" }));
    await press("view-others"); // both on again
    const back = { count: await count(), solo: await page.evaluate(inAHotspot, solo) };
    const pass = seen && both >= 1 && mineOff.count === both && mineOff.solo && othersOff.count === 0 && othersOff.labels === 0 && /Turn Others' on/.test(othersOff.card) && back.count === both && back.solo;
    console.log(`${pass ? "Views: PASS" : "Views: FAIL"} (my lone drawing with one + a hotspot: ${seen}; hotspots both on ${both}, Mine off ${mineOff.count} (mine in one: ${mineOff.solo}), Others' off ${othersOff.count} with ${othersOff.labels} rows and the card ${JSON.stringify(othersOff.card.replace(/\s+/g, " ").slice(0, 80))}, both on again ${back.count})`);
    // the lone drawing goes now (only my vote on it), so the ranking below is as it was
    const gone = await fetch(`${api}/submissions/${solo}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status);
    if (gone === 204 || gone === 404) created.delete(solo);
    await page.evaluate(() => window.exit12n.tools.refresh?.());
    return pass;
  })();

  const groups = await page.evaluate(async () => {
    const { tools } = window.exit12n;
    let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5;
    const j = (p, m) => ({ lat: p.lat + (rnd() * m) / 111320, lon: p.lon + (rnd() * m) / (111320 * Math.cos((p.lat * Math.PI) / 180)) });
    const g = { clusterA: [], clusterB: [], corridorA: [], corridorB: [] };
    const clusterA = { lat: 40.81765, lon: -73.961037 }, clusterB = { lat: 40.8186, lon: -73.9596 };
    // places: arm the place tool with the preset, click the ground, cast + (that places it)
    const place = async (into, typeId, p) => { tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId }); into.push((await tools.placeDot(p)).id); await tools.vote(1); };
    for (let i = 0; i < 6; i++) await place(g.clusterA, i % 3 === 0 ? "add-bench" : "add-tree", j(clusterA, 10));
    for (let i = 0; i < 4; i++) await place(g.clusterB, "add-bus-shelter", j(clusterB, 8));
    // paths: arm the path tool with the type, press at one end, drag to the other, cast +
    const path = async (into, typeId, [a, b]) => { tools.select(null); tools.setMode("path"); await tools.setStyle({ typeId }); into.push((await tools.drawPath(j(a, 6), j(b, 6))).id); await tools.vote(1); };
    const corrA = [{ lat: 40.81915, lon: -73.95935 }, { lat: 40.8159, lon: -73.9602 }];
    const corrB = [{ lat: 40.812613, lon: -73.965475 }, { lat: 40.815832, lon: -73.963042 }]; // up the off-ramp's pavement, inside the easement
    for (let i = 0; i < 4; i++) await path(g.corridorA, i === 3 ? "add-protected-bike-lane" : "add-bike-lane", corrA);
    for (let i = 0; i < 3; i++) await path(g.corridorB, "add-bus-lane", corrB);
    tools.select(null);
    return g;
  });
  const seeded = Object.values(groups).flat();
  console.log(`seeded ${seeded.length} submissions`);
  const subs = await (await fetch(`${api}/submissions`)).json();
  let casts = 0;
  for (const s of subs.filter((x) => seeded.includes(x.id))) { // only this run's own rows: a vote on anyone else's drawing would fix it for its author
    const favourite = groups.clusterA.includes(s.id) || groups.corridorA.includes(s.id);
    const n = favourite ? 3 + (casts % 3) : 1;
    for (let v = 0; v < n; v++) { await vote(s.id, voters[v], 1); casts++; }
  }
  console.log(`cast ${casts} votes as ${voters.length} voters`);

  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.hotspots?.result && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  // the hotspots once they count every seeded drawing (the reload's list is in)
  await page.waitForFunction((ids) => { const r = window.exit12n.hotspots.result; const seen = new Set(r.hotspots.flatMap((h) => h.memberIds)); return ids.every((id) => seen.has(id) || r.skippedIds.includes(id)); }, seeded, { timeout: 60_000 })
    .catch(() => { throw new Error("the hotspots never took in every seeded drawing within 60 s"); });
  const result = await page.evaluate((groups) => {
    const { hotspots, tools } = window.exit12n;
    const r = hotspots.result;
    hotspots.select(r.hotspots[0].id);
    const groupOf = (h) => Object.keys(groups).filter((k) => h.memberIds.some((id) => groups[k].includes(id))).join("+") || "other";
    const ranking = r.hotspots.map((h) => ({ rank: h.rank, kind: h.kind, typeId: h.typeId, group: groupOf(h), people: h.people, score: h.score, consensus: +h.consensus.toFixed(3), members: h.memberIds.length }));
    const top = r.hotspots.slice(0, 6).map((h) => ({ rank: h.rank, kind: h.kind, id: h.id, people: h.people, score: h.score, members: h.memberIds.length, top: h.typeTally[0]?.typeId, repPts: h.representative.coords.length, widthM: +h.representative.widthM.toFixed(2), shape: h.representative.shape }));
    const s = hotspots.selected.summary;
    const panel = document.querySelector("#hotspot-card").innerText;
    return { submissions: tools.submissions().length, hotspots: r.hotspots.length, skipped: r.skippedIds.length, heat: { w: r.heat.width, h: r.heat.height, cellM: r.heat.cellM, max: r.heat.combined.reduce((m, v) => (v > m ? v : m), 0) }, top, ranking,
      summary: { people: s.people, support: s.support, oppose: s.oppose, here: s.submissionsHere, inArea: s.submissionsInArea, types: s.types.map((t) => `${t.typeId}:${t.support}/${t.oppose}`) }, panel: panel.slice(0, 400) };
  }, groups);
  await frames();
  await shot(out);
  // Top-down over the same data (the heat must show there too; the Google 3D layer is gone since 2026-10-24).
  const u = new URL(url); u.searchParams.set("view", "top");
  await page.goto(u.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.hotspots?.result && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  await frames(3);
  await shot(out.replace(/\.png$/, "-top.png"));
  console.log(JSON.stringify({ ...result, ranking: undefined }, null, 1));
  console.log("ranking:\n  " + result.ranking.map((h) => `${h.rank}. ${h.kind} ${h.typeId} [${h.group}] people ${h.people}, score ${h.score}, consensus ${h.consensus}, ${h.members} members`).join("\n  "));
  const kinds = result.top.slice(0, 4).map((h) => h.kind);
  const shapeOk = result.hotspots >= 4 && kinds.includes("point") && kinds.includes("line") && result.summary.people >= 4 && result.heat.max > 0 && /hotspots/i.test(result.panel);
  console.log(shapeOk ? "M5 checks: PASS (at least four hotspots, points and lines in the top four, four or more people, heat, the card)" : "M5 checks: FAIL");
  // The order: each group's best rank. Everyone backs cluster A and corridor A; one person backs cluster B and corridor B.
  const rankOf = (g) => Math.min(...result.ranking.filter((h) => h.group.split("+").includes(g)).map((h) => h.rank));
  const ranks = { clusterA: rankOf("clusterA"), clusterB: rankOf("clusterB"), corridorA: rankOf("corridorA"), corridorB: rankOf("corridorB") };
  const orderOk = Object.values(ranks).every(Number.isFinite) && ranks.clusterA < ranks.clusterB && ranks.corridorA < ranks.corridorB && ranks.clusterA < ranks.corridorB && ranks.corridorA < ranks.clusterB;
  console.log(orderOk ? `Ranking: PASS (the backed cluster and corridor above the ones one person backs: ${JSON.stringify(ranks)})` : `Ranking: FAIL (${JSON.stringify(ranks)}; want clusterA and corridorA each above clusterB and corridorB)`);
  ok = viewOk && shapeOk && orderOk;
} catch (e) {
  console.log(`M5 checks: FAIL (stopped: ${String(e?.message ?? e).split("\n")[0]})`);
} finally {
  // Leave the database as it was: this run's rows go (their votes cascade). The five voters withdraw first (dir 0): a
  // drawing someone else voted on is fixed, and fixed drawings refuse DELETE.
  await Promise.all(pendingSeen);
  for (const id of created) for (const who of voters) await vote(id, who, 0).catch(() => {});
  let removed = 0; const left = [];
  for (const id of created) {
    const status = me ? await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0) : 0;
    if (status === 204 || status === 404) removed++; else left.push(`${id} (${status})`);
  }
  console.log(`removed ${removed} of ${created.size} seeded submissions${left.length ? `; left: ${left.join(", ")}` : ""}`);
  if (left.length) { ok = false; console.log(`Cleanup: FAIL (${left.length} left)`); }
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
process.exit(ok && errors.length === 0 ? 0 : 1);
