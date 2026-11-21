// node check-it-works/13-place-the-scale.mjs [--url http://localhost:5173/] [--shots dir]
// Where the scale bar (20-show-the-ground/72-show-the-scale.ts) stands, headless, at a desk (1280) and a phone (390):
// with the panel's window on a short view (Account), with the menu open, and with the
// window closed. Each time: the bar is drawn, inside the viewport, clear of the window and of the map's own controls
// (the line, the cluster, the zoom, the top bar), its label is a round length that matches the camera's metres per
// pixel within 5 %, and after zooming out the label is longer and still true. On a desk where the window covers the
// bottom-left of the map is the ruler's own place (--scale-strip, 90-style-the-page.css): the window, the phone's sheet
// and the map's line and cluster stand above it, so the bar is always bottom left, never moved, with its metres.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const shots = opt("--shots", "shots/scale");
mkdirSync(shots, { recursive: true });
console.log(`${new Date().toISOString()} 13-place-the-scale starts on ${url}`);

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl", "--disable-gpu-sandbox"] });
const verdicts = [], errors = [];
const verdict = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
const shoot = (page, name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).then(() => console.log(`screenshot: ${shots}/${name}.png`), (e) => console.log(`screenshot ${name} skipped: ${String(e.message).split("\n")[0]}`));
const intersects = (a, b) => !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const box = (r) => r && { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };

/** Wait for the camera to rest and two more frames, then read the bar and everything it must stand clear of. */
async function read(page) {
  const wait = (what, fn, arg) => page.waitForFunction(fn, arg, { timeout: 180_000 }).catch((e) => { throw new Error(`gave up waiting for ${what}: ${String(e.message).split("\n")[0]}`); });
  await wait("the camera to rest", () => !window.exit12n.rig.moving && !window.exit12n.state.moving, null);
  for (let i = 0; i < 2; i++) {
    const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
    await wait("a frame", (n) => window.exit12n.frameStats.frames > n, n);
  }
  await page.waitForTimeout(300);
  return page.evaluate(() => {
    const { rig } = window.exit12n, cam = rig.camera, canvas = document.querySelector("#scene canvas");
    const dist = Math.hypot(cam.position.x - rig.pose.x, cam.position.y - rig.focusZ, cam.position.z + rig.pose.y);
    const mpp = (2 * dist * Math.tan((cam.fov * Math.PI) / 360)) / canvas.clientHeight;
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; };
    const rail = document.getElementById("rail");
    const open = !!rail && !rail.hidden && !("closed" in rail.dataset);
    return {
      mpp, label: document.getElementById("scale-label")?.textContent?.trim() ?? null, barPx: document.getElementById("scale-bar")?.getBoundingClientRect().width ?? 0,
      scale: rect(document.getElementById("scale")), view: rail?.dataset.view ?? null, windowOpen: open,
      window: open ? rect(rail) : null,
      others: Object.fromEntries(["map-line", "map-cluster", "zoom", "toolbar", "chrome"].map((id) => [id, rect(document.getElementById(id))]).concat([["first-hint", rect(document.querySelector(".first-hint"))]])),
      vw: window.innerWidth, vh: window.innerHeight,
    };
  });
}
const metresOf = (label) => { const m = /^(\d+) m$/.exec(label ?? ""); return m ? +m[1] : NaN; };
const round = (m) => [1, 2, 5].some((k) => Number.isInteger(Math.log10(m / k)));

async function judge(page, tag, size, r) {
  const phone = size.width <= 900;
  const m = metresOf(r.label);
  const inside = !!r.scale && r.scale.left >= 0 && r.scale.top >= 0 && r.scale.right <= r.vw && r.scale.bottom <= r.vh;
  const clash = Object.entries(r.others).filter(([, o]) => intersects(r.scale, o)).map(([k]) => k);
  const winClash = intersects(r.scale, r.window);
  // the ruler has its own place, bottom left, which the window, the sheet and the map's controls keep clear of: it never moves
  const place = r.scale && r.scale.left <= 12 && r.scale.bottom >= r.vh - 12 ? (!r.window || r.window.bottom <= r.scale.top ? "in its own place, bottom left, the window above it" : "NOT clear of the window") : "NOT in its place";
  const ok = !!r.scale && inside && !winClash && !clash.length && !place.startsWith("NOT") && Number.isFinite(m) && round(m) && Math.abs(r.barPx * r.mpp - m) <= 0.05 * m;
  verdict(`${size.width} ${tag}`, ok, `view ${r.view}, window ${JSON.stringify(box(r.window))}, scale ${JSON.stringify(box(r.scale))} says ${r.label} (bar ${r.barPx.toFixed(0)} px × ${r.mpp.toFixed(3)} = ${(r.barPx * r.mpp).toFixed(1)} m), ${place}${clash.length ? `, under ${clash.join(", ")}` : ""}${inside ? "" : ", OUTSIDE the viewport"}`);
  return m;
}

try {
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
    await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
    page.on("pageerror", (e) => errors.push(`${size.width} pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`${size.width} console: ${m.text().slice(0, 300)}`); });
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.rig && window.exit12n.state.terrainLoaded && !!document.getElementById("scale"), null, { timeout: 180_000 });
    // the first view, as it loads
    const first = await read(page);
    await shoot(page, `${size.width}-first-view`);
    const m0 = await judge(page, "first view", size, first);
    // a short view: the person's own (account, or Sign in when signed out), its window as tall as its words
    await page.click("#bar-account-button");
    await page.waitForFunction(() => ["account", "sign-in"].includes(document.getElementById("rail")?.dataset.view), null, { timeout: 20_000 }).catch(() => {});
    const short = await read(page);
    await shoot(page, `${size.width}-short-view`);
    await judge(page, "short view open", size, short);
    // the menu
    await page.click("#layers-button");
    await page.waitForFunction(() => document.getElementById("rail")?.dataset.view === "menu", null, { timeout: 20_000 }).catch(() => {});
    const menu = await read(page);
    await shoot(page, `${size.width}-menu`);
    await judge(page, "menu open", size, menu);
    // closed
    for (let i = 0; i < 4 && await page.evaluate(() => { const r = document.getElementById("rail"); return !r.hidden && !("closed" in r.dataset); }); i++) { await page.click("#panel-close"); await page.waitForTimeout(500); }
    const closed = await read(page);
    await shoot(page, `${size.width}-closed`);
    await judge(page, "window closed", size, closed);
    // zoomed out
    await page.evaluate(() => window.exit12n.rig.zoomBy(5));
    const far = await read(page);
    await shoot(page, `${size.width}-zoomed-out`);
    const m1 = await judge(page, "zoomed out", size, far);
    verdict(`${size.width} label follows the zoom`, Number.isFinite(m0) && Number.isFinite(m1) && m1 > m0, `${first.label} → ${far.label}`);
    await page.close();
  }
} catch (e) {
  verdict("Place the scale", false, `stopped: ${String(e?.message ?? e).split("\n")[0]}`);
} finally {
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
}
process.exit(verdicts.length && verdicts.every(Boolean) && errors.length === 0 ? 0 : 1);
