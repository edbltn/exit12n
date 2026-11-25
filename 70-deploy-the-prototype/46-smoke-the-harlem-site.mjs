// node 70-deploy-the-prototype/46-smoke-the-harlem-site.mjs [--url https://sphericalharmonics.org/harlem-esplanade/] [--out shots/harlem-live.png] [--store postgres]
// Smoke the published Harlem River Esplanade prototype with its real API, as 45 does Riverside's: first open, the API's
// health (its store, the voice log on), the photo routes on, a bench placed and saved, a Railing needs repair pin with a
// photo through the card's file input, a vote from a second voter, and a spoken place found in the area's voice index
// ("the willis avenue bridge"). Every row it makes is deleted at the end (by its own author, through the API, which drops
// the photo with the row) and the run says so. Exits 1 on any failure. --store sqlite runs it against a scratch API.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "https://sphericalharmonics.org/harlem-esplanade/"));
const out = opt("--out", "shots/harlem-live.png");
const store = opt("--store", "postgres");
mkdirSync(dirname(out), { recursive: true });
const O = { lat: 40.8115, lon: -73.934 }; // the area's origin (10-fetch-the-ground/areas/harlem-esplanade.json)
const ll = (x, y) => ({ lat: O.lat + y / 111320, lon: O.lon + x / (111320 * Math.cos(O.lat * Math.PI / 180)) });

let ok = true;
const say = (name, good, detail = "") => { console.log(`${name}: ${good ? "PASS" : "FAIL"}${detail ? ` (${detail})` : ""}`); ok &&= good; };
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = []; // every submission this run made
let api = null, me = null, page = null;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.layers.trees", "0"); localStorage.setItem("exit12n.camera-tip.dismissed", "1"); localStorage.setItem("exit12n.name.asked", "1"); } catch { /* */ } });
  page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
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
  const h = (() => { try { return JSON.parse(health.body); } catch { return {}; } })();
  say("API health", health.status === 200 && h.store === store && h.voiceLog === true, `${api}/health ${health.status} store ${h.store}, voice log ${h.voiceLog}, build ${h.build}`);
  const photosRoute = await page.evaluate(async (a) => (await fetch(`${a}/photos`)).status, api);
  say("Photo routes on", photosRoute === 200, `GET /photos ${photosRoute}`);

  const place = async (typeId, x, y) => {
    const s = await page.evaluate(async ([typeId, p]) => { const t = window.exit12n.tools; t.setMode("place"); await t.setStyle({ typeId }); const s = await t.placeDot(p); return { id: s.id, typeId: s.typeId }; }, [typeId, ll(x, y)]);
    made.push(s.id); return s.id;
  };
  // inside Harlem River Park near the first view (E 126th to E 128th St), 6 m from any edge of the editable area
  const bench = await place("add-bench", 94, -660);
  const saved = await page.evaluate(async ([a, id]) => (await (await fetch(`${a}/submissions`)).json()).some((s) => s.id === id), [api, bench]);
  say("Bench placed and saved", saved, `submission ${bench.slice(0, 8)}`);

  await place("railing-problem", 98, -656);
  await page.waitForSelector("#photo-file", { state: "attached", timeout: 30_000 });
  const jpeg = await page.evaluate(async () => { const c = document.createElement("canvas"); c.width = 900; c.height = 600; const g = c.getContext("2d"); g.fillStyle = "#6a7f8c"; g.fillRect(0, 0, 900, 600); g.fillStyle = "#3a3a3a"; g.fillRect(0, 300, 900, 20); const b = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9)); return [...new Uint8Array(await b.arrayBuffer())]; });
  await page.setInputFiles("#photo-file", { name: "railing.jpg", mimeType: "image/jpeg", buffer: Buffer.from(jpeg) });
  await page.waitForSelector("#photo-img", { timeout: 60_000 });
  await page.waitForFunction(() => { const i = document.getElementById("photo-img"); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 60_000 });
  say("Railing pin with a photo (the card's file input)", true, "photo shown on the card");

  // a vote from a second voter, and the card shows it
  const v = await page.evaluate(async ([a, id, h]) => (await fetch(`${a}/submissions/${id}/vote`, { method: "POST", headers: h, body: JSON.stringify({ dir: 1 }) })).status, [api, bench, heads("smoke-voter-0002")]);
  await page.evaluate(async (id) => { await window.exit12n.tools.refresh(); window.exit12n.tools.select(id); }, bench);
  await page.waitForTimeout(800);
  const net = await page.evaluate((id) => window.exit12n.tools.submissions().find((s) => s.id === id)?.votes.length, bench);
  say("A vote from a second voter", v === 200 && net === 2, `vote ${v}, ${net} votes on the bench`);

  // a spoken place, found in Harlem's own voice index without the model
  const said = await page.evaluate(async (a) => { const r = await fetch(`${a}/decide/place`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ app: "exit12n", area: "harlem-esplanade", question: "the willis avenue bridge" }) }); return { status: r.status, body: await r.json().catch(() => null) }; }, api);
  say("A spoken place in Harlem's voice index", said.status === 200 && said.body?.status === "place" && /willis/i.test(said.body?.place?.label ?? ""), `${said.status} ${said.body?.status} "${said.body?.place?.label}" by ${said.body?.by}`);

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
    say("Smoke rows deleted", left.length === 0 && still?.subs === 0 && still?.photos === 0, `${gone} of ${made.length} gone; left in submissions ${still?.subs}, in photos ${still?.photos}${left.length ? `; refused ${left.join(",")}` : ""}`);
  }
  await browser.close();
}
process.exit(ok ? 0 : 1);
