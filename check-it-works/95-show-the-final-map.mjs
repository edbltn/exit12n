// node check-it-works/95-show-the-final-map.mjs --url <page> [--shots <dir>] [--vote] [--runs 200] [--out <file.json>]
// node check-it-works/95-show-the-final-map.mjs --dist <built final page> --api-target <origin> [--allow-writes] [...]
// The static final map (47-show-the-final-map, Eric 11/21), headless, at 390 px (iPhone profile, touch, dpr 1, 4x CPU)
// and 1280 px (desktop). Run under the shared browser lock:
//   lockf -k -t 1800 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/95-show-the-final-map.mjs ...
// With --dist it serves the build itself, the page under /final/ and /final/api/* passed on to --api-target (GET only,
// unless --allow-writes: never give that with production's API). Each size:
//   1. the page comes up (phase "ready") and shows the final map: some proposals, every one drawn among the selection;
//   2. no placing control: no Add, no drawing tool, no undo or redo, no microphone; the editor's shortcuts (paste, delete,
//      undo) change nothing and send nothing;
//   3. a tap on a shown proposal opens its card with For and Against;
//   4. (--vote, a local API only) For, then the card's votes and the map follow the API's answer;
//   5. every request the page made, listed by method and URL (the API's are GET /me, GET /submissions and, with --vote,
//      POST /submissions/{id}/vote only);
//   6. the final map's computation timed, --runs runs cold and warm, on the proposals the page loaded (the phone at 4x CPU).
import { chromium, devices } from "playwright";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const flag = (n) => args.includes(n);
const shots = opt("--shots", null), runs = Number(opt("--runs", "200")), outFile = opt("--out", null);
const vote = flag("--vote"), allowWrites = flag("--allow-writes");
/** The proposal to tap (default: the largest shown place) and, with --vote, the button to press. */
const targetId = opt("--target", null), press = opt("--press", "for");
const sizes = (opt("--sizes", "phone,desktop")).split(",");
console.log(`[95] ${new Date().toISOString()} start`);
/** Every wait and every call into the page ends within this (a page that hangs fails the check, never holds the lock). */
const STEP_MS = 60_000;
/** And the whole run within ten minutes: the browser goes with the process. */
setTimeout(() => { console.log(`FAIL [95] the run took over 10 minutes: stopped (${new Date().toISOString()})`); process.exit(3); }, 600_000).unref();
/** A promise, or a failure naming the step once STEP_MS have gone by. */
function within(promise, what, ms = STEP_MS) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what}: no answer in ${ms / 1000} s (the page may be frozen)`)), ms); })]).finally(() => clearTimeout(timer));
}
if (shots) mkdirSync(shots, { recursive: true });

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml",
  ".wasm": "application/wasm", ".gz": "application/gzip", ".glb": "model/gltf-binary", ".ttf": "font/ttf", ".woff2": "font/woff2" };

/** The build under /final/, its API passed on to the target (GET only without --allow-writes). */
async function serve(dist, target) {
  const root = resolve(dist);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/final/api/")) {
      if (!allowWrites && !["GET", "HEAD"].includes(req.method)) { res.writeHead(403); res.end("read-only: this check sends no writes to this API"); return; }
      const chunks = []; for await (const c of req) chunks.push(c);
      const headers = {}; for (const h of ["content-type", "x-voter-id"]) if (req.headers[h]) headers[h] = req.headers[h];
      try {
        const r = await fetch(target + url.pathname.slice("/final".length) + url.search, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
        res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/json" });
        res.end(Buffer.from(await r.arrayBuffer()));
      } catch (e) { res.writeHead(502); res.end(String(e)); }
      return;
    }
    if (!url.pathname.startsWith("/final/")) { res.writeHead(404); res.end(); return; }
    let p = normalize(decodeURIComponent(url.pathname.slice("/final/".length)));
    if (p === "." || p === "") p = "index.html";
    const file = join(root, p);
    if (!file.startsWith(root) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${server.address().port}/final/` };
}

/** page.evaluate within the step's limit. */
const ev = (page, fn, arg) => within(page.evaluate(fn, arg), "a call into the page");

let served = null;
let pageUrl = opt("--url", null);
if (!pageUrl) {
  const dist = opt("--dist", null), target = opt("--api-target", null);
  if (!dist || !target) { console.error("--url, or --dist with --api-target"); process.exit(2); }
  served = await serve(dist, target.replace(/\/$/, ""));
  pageUrl = served.url;
}
const verdicts = [];
const verdict = (size, name, ok, detail = "") => { verdicts.push({ size, name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} [${size}] ${name}${detail ? `: ${detail}` : ""}`); };
const report = { url: pageUrl, at: new Date().toISOString(), sizes: {} };

const browser = await within(chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] }), "starting the browser");
try {
  for (const size of sizes) {
    try { await oneSize(size); } catch (e) {
      verdict(size, "the run", false, String(e?.message ?? e).split("\n")[0]);
      for (const c of browser.contexts()) await within(c.close(), "closing the page", 10_000).catch(() => {});
    }
  }
} finally {
  await within(browser.close(), "closing the browser", 15_000).catch(() => {});
  served?.server.close();
}

async function oneSize(size) {
  {
    const phone = size === "phone";
    const ctx = await browser.newContext(phone
      ? { ...devices["iPhone 15"], deviceScaleFactor: 1, viewport: { width: 390, height: 844 } }
      : { viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const requests = [], errors = [];
    page.on("request", (r) => requests.push({ method: r.method(), url: r.url() }));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(String(e)));
    const cdp = await ctx.newCDPSession(page);
    if (phone) await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const t0 = Date.now();
    await page.goto(pageUrl + (pageUrl.includes("?") ? "&" : "?") + "tip=0", { waitUntil: "domcontentloaded", timeout: STEP_MS });
    try {
      await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && window.exit12n?.final?.top(), null, { timeout: STEP_MS, polling: 500 });
    } catch (e) {
      const said = await ev(page, () => ({ phase: window.exit12n?.state?.phase, status: document.querySelector("#status")?.textContent?.trim() })).catch((x) => ({ frozen: String(x.message) }));
      if (shots) await page.screenshot({ path: join(shots, `${size}-not-ready.png`), timeout: 10_000 }).catch(() => {});
      throw new Error(`not ready in ${STEP_MS / 1000} s: ${JSON.stringify(said)}; console errors: ${errors.slice(0, 3).join(" | ")}`);
    }
    const readyS = (Date.now() - t0) / 1000;
    await page.waitForTimeout(1500);
    const info = await ev(page, () => {
      const f = window.exit12n.final, top = f.top(), tool = window.exit12n.tool;
      const drawn = tool.visible().map((s) => s.id).concat(tool.visibleChanges().map((s) => s.id));
      return { selected: top.selected.length, proposals: tool.submissions().length, phase: top.phase, maxPhase: top.maxPhase, approximate: top.approximate,
        drawnOutside: drawn.filter((id) => !top.selected.includes(id)), line: document.getElementById("final-line")?.textContent ?? "" };
    });
    // Eric, 11/21 18:38: proposals that collide are tiebroken: no two drawn share more than the top map's threshold (45/40)
    const collisions = await ev(page, () => window.exit12n.final.collisions?.() ?? null);
    if (collisions === null) console.log(`SKIP [${size}] no two shown proposals collide: this build predates the collision check (the first publish, removals exempt)`);
    else verdict(size, "no two shown proposals collide", collisions.length === 0, `${collisions.length} pairs${collisions.length ? `: ${collisions.slice(0, 3).map((c) => `${c.a.slice(0, 8)}×${c.b.slice(0, 8)} ${(c.share * 100).toFixed(1)}%`).join(", ")}` : ""}`);
    verdict(size, "the final map shows", info.selected > 0 && info.drawnOutside.length === 0, `${info.selected} of ${info.proposals} proposals in ${readyS.toFixed(1)} s, phase ${info.phase}/${info.maxPhase}${info.approximate ? ", approximate" : ""}; "${info.line}"`);
    if (shots) await page.screenshot({ path: join(shots, `${size}-map.png`) });

    // 2. no placing control, and the editor's shortcuts do nothing
    const controls = await ev(page, () => {
      // the pins over small proposals are buttons named after them ("Add seating"): they open the card, nothing else
      const names = [...document.querySelectorAll("button, [role=button], input, select, textarea")].filter((e) => !e.closest(".object-pin") && (e.offsetParent !== null || e.getClientRects().length > 0))
        .map((e) => (e.getAttribute("aria-label") || e.textContent || e.id || "").trim().replace(/\s+/g, " ")).filter(Boolean);
      const tools = document.getElementById("tools")?.children.length ?? 0;
      const editor = ["#draw-card", "#shape-popup", "#mic", ".mic-button", "#undo", "#redo", "[data-tool]", ".preset-menu", "#add-menu"].filter((s) => document.querySelector(s));
      const pins = document.querySelectorAll(".object-pin").length;
      return { names, tools, editor, pins };
    });
    const placing = controls.names.filter((n) => /^(\+|add\b|add proposal|place|draw|undo|redo|copy|paste|delete|edit|move|select several|speak|microphone|mic)/i.test(n));
    verdict(size, "no placing control", placing.length === 0 && controls.tools === 0 && controls.editor.length === 0, `controls: ${JSON.stringify(controls.names)} (and ${controls.pins} pins over small proposals)${controls.editor.length ? `; editor parts: ${controls.editor}` : ""}`);
    const before = requests.length;
    const count = await ev(page, () => window.exit12n.tool.submissions().length);
    for (const k of ["Meta+v", "Control+v", "Delete", "Backspace", "Meta+z", "Control+z", "a", "p"]) await page.keyboard.press(k);
    await page.waitForTimeout(800);
    const after = await ev(page, () => window.exit12n.tool.submissions().length);
    const writes = requests.slice(before).filter((r) => r.method !== "GET");
    verdict(size, "shortcuts change nothing", after === count && writes.length === 0, `${count} → ${after} proposals, ${writes.length} writes`);

    // 3. a tap on a shown proposal opens its card
    const target = await ev(page, async (wanted) => {
      const f = window.exit12n.final, tool = window.exit12n.tool, top = f.top();
      const subs = top.selected.map((id) => tool.subs.get(id)).filter((s) => s && s.kind === "point" && !/^(remove|move)-/.test(s.typeId));
      const s = (wanted && tool.subs.get(wanted)) || subs.sort((a, b) => b.widthM - a.widthM)[0] || tool.subs.get(top.selected[0]);
      const c = s.kind === "point" ? s.coords[0] : s.coords[Math.floor(s.coords.length / 2)];
      window.exit12n.rig.goTo({ x: c[0], y: c[1], headingDeg: 0, distance: 70 }, false);
      window.exit12n.requestRender();
      await new Promise((r) => setTimeout(r, 600));
      return { id: s.id, typeId: s.typeId, at: f.screenOfProposal(s.id) };
    }, targetId);
    await page.waitForTimeout(1200);
    const at = await ev(page, (id) => window.exit12n.final.screenOfProposal(id), target.id);
    if (phone) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
    let opened = await page.waitForFunction((id) => window.exit12n.final.openId() === id, target.id, { timeout: 15_000 }).then(() => true, () => false);
    let how = "a tap";
    if (!opened) { how = "final.open (the tap missed)"; opened = await ev(page, (id) => window.exit12n.final.open(id), target.id); }
    const card = await ev(page, () => { const c = document.getElementById("final-card"); return c && !c.hidden ? { text: c.innerText.replace(/\s+/g, " "), buttons: [...c.querySelectorAll("button.final-vote")].map((b) => b.textContent) } : null; });
    verdict(size, "a shown proposal opens with For and Against", !!card && how === "a tap" && card.buttons.join(",") === "For,Against", `${target.typeId} by ${how}: ${card?.text ?? "no card"}`);
    if (shots) await page.screenshot({ path: join(shots, `${size}-card.png`) });

    // 4. a vote, against a local API only
    if (vote) {
      // asked from here, not from the page: the page's own requests are what step 5 lists
      const health = await fetch(new URL("./api/health", page.url()).href).then((r) => r.json(), () => null);
      if (!allowWrites || health?.store !== "sqlite") verdict(size, "vote", false, `refused: --vote needs --allow-writes and a local (sqlite) API, this one says ${JSON.stringify(health)}`);
      else {
        const btn = `#final-card .final-${press}`;
        const was = await ev(page, () => ({ text: document.querySelector("#final-card .final-votes")?.textContent, top: window.exit12n.final.top() }));
        await page.click(btn);
        await page.waitForFunction(([b, t]) => document.querySelector(b)?.getAttribute("aria-pressed") === "true" && document.querySelector("#final-card .final-votes")?.textContent !== t, [btn, was.text], { timeout: 15_000 }).catch(() => {});
        await page.waitForTimeout(500);
        const now = await ev(page, (b) => ({ text: document.querySelector("#final-card .final-votes")?.textContent, pressed: document.querySelector(b)?.getAttribute("aria-pressed"), top: window.exit12n.final.top(), state: document.querySelector("#final-card .final-state")?.textContent }), btn);
        const swapped = was.top.selected.filter((id) => !now.top.selected.includes(id)).concat(now.top.selected.filter((id) => !was.top.selected.includes(id)));
        verdict(size, "a vote counts and the map chooses again", now.pressed === "true" && now.text !== was.text && now.top !== was.top, `${press}: ${was.text} → ${now.text}; changed on the map: ${swapped.join(", ") || "none"}; card: "${now.state}"`);
        // put it back, so the next size starts from the same map
        await page.click(btn);
        await page.waitForFunction((b) => document.querySelector(b)?.getAttribute("aria-pressed") === "false", btn, { timeout: 15_000 }).catch(() => {});
        if (shots) await page.screenshot({ path: join(shots, `${size}-voted.png`) });
      }
    }

    // 5. the requests
    const apiCalls = requests.filter((r) => /\/api\//.test(r.url)).map((r) => `${r.method} ${new URL(r.url).pathname.replace(/^.*\/api/, "/api")}`);
    const routes = [...new Set(apiCalls.map((c) => c.replace(/\/submissions\/[^/]+\/vote$/, "/submissions/{id}/vote")))].sort();
    const allowed = new Set(["GET /api/me", "GET /api/submissions", ...(vote ? ["POST /api/submissions/{id}/vote"] : [])]);
    const origins = [...new Set(requests.map((r) => new URL(r.url).origin))];
    verdict(size, "the API calls are production's three routes", routes.every((r) => allowed.has(r)), `${routes.join(", ")} (${apiCalls.length} calls); origins: ${origins.join(", ")}`);
    // the data files keep their names from build to build: each request names the build, so a republish is never the old data
    const data = requests.filter((r) => /\/(10-fetch-the-ground|15-scan-the-structures)\/data\//.test(r.url));
    const builds = [...new Set(data.map((r) => new URL(r.url).searchParams.get("v")))];
    verdict(size, "every data request names the build", data.length > 0 && builds.length === 1 && !!builds[0], `${data.length} data requests, v = ${builds.join(", ")}`);
    verdict(size, "no console errors", errors.length === 0, errors.slice(0, 5).join(" | "));

    // 6. the timing
    // in batches of 20, so no single call into the page comes near the step's limit
    const cold = [], warm = [];
    let timing = null;
    for (let done = 0; done < runs; done += 20) {
      const t = await ev(page, (n) => window.exit12n.final.time(n), Math.min(20, runs - done));
      cold.push(...t.samples.cold); warm.push(...t.samples.warm); timing = t;
    }
    const stat = (ms) => { const a = [...ms].sort((x, y) => x - y); return { median: a[Math.floor(a.length / 2)], worst: a[a.length - 1] }; };
    timing = { ...timing, cold: stat(cold), warm: stat(warm), samples: undefined };
    console.log(`TIME [${size}${phone ? ", 4x CPU" : ""}] ${timing.proposals} proposals, ${timing.selected} shown, ${runs} runs: cold median ${timing.cold.median.toFixed(2)} ms, worst ${timing.cold.worst.toFixed(2)} ms; warm median ${timing.warm.median.toFixed(2)} ms, worst ${timing.warm.worst.toFixed(2)} ms`);
    report.sizes[size] = { readyS, info, controls: controls.names, card, requests, apiCalls, timing };
    await within(ctx.close(), "closing the page", 10_000).catch(() => {});
  }
}
report.verdicts = verdicts;
if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 1));
const failed = verdicts.filter((v) => !v.ok).length;
console.log(`[95] ${new Date().toISOString()} ${failed ? `${failed} FAILED` : "all passed"}`);
process.exit(failed ? 1 : 0);
