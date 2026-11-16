// node 70-deploy-the-prototype/45-smoke-the-riverside-site.mjs [--url https://sphericalharmonics.org/riverside/] [--out shots/riverside-live.png]
// Smoke the published Riverside Park prototype with its real API: first open, a bench placed, a report pin with a photo
// (through the page's own file input, and a photo carrying EXIF sent straight to the API, which must keep none of it), a vote
// from a second voter, a park building selected from the map and proposed for removal. Every row it makes is deleted
// at the end (by its own author, through the API, which drops the photo with the row) and the run says so. Exits 1 on any failure.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "https://sphericalharmonics.org/riverside/"));
const out = opt("--out", "shots/riverside-live.png");
mkdirSync(dirname(out), { recursive: true });
const O = { lat: 40.8008, lon: -73.9736 };
const ll = (x, y) => ({ lat: O.lat + y / 111320, lon: O.lon + x / (111320 * Math.cos(O.lat * Math.PI / 180)) });

let ok = true;
const say = (name, good, detail = "") => { console.log(`${name}: ${good ? "PASS" : "FAIL"}${detail ? ` (${detail})` : ""}`); ok &&= good; };
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = []; // every submission this run made
let api = null, me = null, page = null;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.layers.trees", "0"); localStorage.setItem("exit12n.camera-tip.dismissed", "1"); localStorage.setItem("exit12n.name.asked", "1"); } catch { /* */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  // the 415 is the check "A non-photo is refused": the browser logs a refused request as a console error
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("status of 415")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.on("request", (r) => { const m = r.url().match(/^(.*\/api)\/submissions$/); if (m && !api) api = m[1]; });
  const t0 = Date.now();
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => (window.exit12n?.state?.terrainLoaded === true && window.exit12n.state.structuresLoaded === true && !!window.exit12n.tools) || !!window.exit12n?.state?.error, null, { timeout: 240_000 });
  const stateError = await page.evaluate(() => window.exit12n?.state?.error ?? null);
  say("First open", !stateError, stateError ?? `${((Date.now() - t0) / 1000).toFixed(1)} s to the structures; title "${await page.title()}"`);
  await page.waitForFunction(() => window.exit12n.tools.thereStats?.() != null, null, { timeout: 120_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  const heads = (voter) => ({ "Content-Type": "application/json", "X-Voter-Id": voter });
  const health = await page.evaluate(async (a) => { const r = await fetch(`${a}/health`); return { status: r.status, body: await r.text() }; }, api);
  say("API health", health.status === 200 && /"store":"postgres"/.test(health.body), `${api}/health ${health.status} ${health.body.slice(0, 80)}`);
  const photosRoute = await page.evaluate(async (a) => (await fetch(`${a}/photos`)).status, api);
  say("Photo routes on", photosRoute === 200, `GET /photos ${photosRoute}`);

  const place = async (typeId, x, y) => {
    const s = await page.evaluate(async ([typeId, p]) => { const t = window.exit12n.tools; t.setMode("place"); await t.setStyle({ typeId }); const s = await t.placeDot(p); return { id: s.id, typeId: s.typeId }; }, [typeId, ll(x, y)]);
    made.push(s.id); return s.id;
  };
  const bench = await place("add-bench", 270, 440);
  const saved = await page.evaluate(async ([a, id]) => (await (await fetch(`${a}/submissions`)).json()).some((s) => s.id === id), [api, bench]);
  say("Bench placed and saved", saved, `submission ${bench.slice(0, 8)}`);

  const pond = await place("ponding-after-rain", 262, 452);
  await page.waitForSelector("#photo-file", { state: "attached", timeout: 30_000 });
  const jpeg = await page.evaluate(async () => { const c = document.createElement("canvas"); c.width = 900; c.height = 600; const g = c.getContext("2d"); g.fillStyle = "#6a7f8c"; g.fillRect(0, 0, 900, 600); g.fillStyle = "#b9d0de"; g.beginPath(); g.ellipse(450, 320, 260, 110, 0, 0, 6.3); g.fill(); const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9)); return [...new Uint8Array(await b.arrayBuffer())]; });
  await page.setInputFiles("#photo-file", { name: "ponding.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg) });
  await page.waitForSelector("#photo-img", { timeout: 60_000 });
  await page.waitForFunction(() => { const i = document.getElementById("photo-img"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 60_000 });
  say("Report pin with a photo (the card's file input)", true, "photo shown on the card");
  // EXIF straight to the API: a JPEG with an APP1 segment naming a make and a GPS tag; what comes back has none of it
  const seg = Buffer.concat([Buffer.from("Exif\0\0"), Buffer.from("II*\0\x08\0\0\0\x01\0\x0f\x01\x02\0\x0e\0\0\0\x1a\0\0\0\0\0\0\0", "binary"), Buffer.from("SMOKE-EXIF-MAKE\0", "binary")]);
  const withExif = Buffer.concat([Buffer.from(jpeg.slice(0, 2)), Buffer.from([0xff, 0xe1, (seg.length + 2) >> 8, (seg.length + 2) & 255]), seg, Buffer.from(jpeg.slice(2))]);
  const put = await page.evaluate(async ([a, id, voter, body]) => (await fetch(`${a}/submissions/${id}/photo`, { method: "PUT", headers: { "Content-Type": "image/jpeg", "X-Voter-Id": voter }, body: new Uint8Array(body) })).status, [api, pond, me, [...withExif]]);
  const kept = Buffer.from(await page.evaluate(async ([a, id]) => [...new Uint8Array(await (await fetch(`${a}/submissions/${id}/photo`)).arrayBuffer())], [api, pond]));
  say("Photo with EXIF kept clean", put === 204 && kept[0] === 0xff && kept[1] === 0xd8 && !kept.includes("SMOKE-EXIF-MAKE") && !kept.includes("Exif"), `PUT ${put}, ${kept.length} bytes, JPEG, no EXIF marker`);
  const refused = await page.evaluate(async ([a, id, voter]) => (await fetch(`${a}/submissions/${id}/photo`, { method: "PUT", headers: { "Content-Type": "image/jpeg", "X-Voter-Id": voter }, body: "<svg onload=alert(1)/>" })).status, [api, pond, me]);
  say("A non-photo is refused", refused === 415, `PUT ${refused}`);

  // a vote from a second voter, and the card shows it
  const v = await page.evaluate(async ([a, id, h]) => (await fetch(`${a}/submissions/${id}/vote`, { method: "POST", headers: h, body: JSON.stringify({ dir: 1 }) })).status, [api, bench, heads("smoke-voter-0002")]);
  await page.evaluate(async (id) => { await window.exit12n.tools.refresh(); window.exit12n.tools.select(id); }, bench);
  await page.waitForTimeout(800);
  const net = await page.evaluate((id) => window.exit12n.tools.submissions().find((s) => s.id === id)?.votes.length, bench);
  say("A vote from a second voter", v === 200 && net === 2, `vote ${v}, ${net} votes on the bench`);

  // a park building selected from the map (the Peter Jay Sharp Volunteer House) and proposed for removal
  await page.evaluate(() => { window.exit12n.rig.goTo({ x: 262, y: 265, headingDeg: 209, distance: 45 }, false); window.exit12n.tools.setMode("select"); window.exit12n.tools.select(null); });
  await page.waitForTimeout(2500);
  await page.evaluate(() => { window.exit12n.requestRender(); });
  const at = await page.evaluate(() => window.exit12n.screenOf(262, 265));
  await page.mouse.click(at.x, at.y - 20); await page.waitForTimeout(1500);
  const card = await page.evaluate(() => ({ kind: window.exit12n.tools.selectedThing()?.kind ?? null, name: document.querySelector("#draw-card .name")?.textContent ?? null, source: document.getElementById("thing-source")?.textContent ?? null }));
  say("A park building selected from the map", card.kind === "building" && /Sharp/.test(card.name ?? ""), `${card.name}; from ${card.source}`);
  const removal = await page.evaluate(async () => { const s = await window.exit12n.tools.proposeRemoval(); return s.id; });
  made.push(removal);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: out, timeout: 120_000 });
  say("Page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (e) {
  say("Run", false, `stopped: ${String(e?.message ?? e).split("\n")[0].slice(0, 300)}`);
} finally {
  // the smoke's own rows go: each deleted by its author (the page's device), which drops its photo and votes with it
  let gone = 0, left = [];
  if (page && api && me) {
    for (const id of made) {
      const st = await page.evaluate(async ([a, id, voter]) => (await fetch(`${a}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": voter } })).status, [api, id, me]).catch(() => 0);
      if (st === 204 || st === 404) gone++; else left.push(`${id.slice(0, 8)}:${st}`);
    }
    const still = await page.evaluate(async ([a, ids]) => { const subs = await (await fetch(`${a}/submissions`)).json(); const ph = (await (await fetch(`${a}/photos`)).json()).ids; return { subs: subs.filter((s) => ids.includes(s.id)).length, photos: ph.filter((p) => ids.includes(p)).length }; }, [api, made]).catch(() => null);
    say("Smoke rows deleted from the live database", left.length === 0 && still?.subs === 0 && still?.photos === 0, `${gone} of ${made.length} gone; left in submissions ${still?.subs}, in photos ${still?.photos}${left.length ? `; refused ${left.join(",")}` : ""}`);
  }
  await browser.close();
}
process.exit(ok ? 0 : 1);
