// Headless final-bar probe. Run only behind the shared browser lock.
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const base = opt("url", "http://127.0.0.1:5300/");
const shots = opt("shots", "shots/final-bar");
mkdirSync(shots, { recursive: true });
const widths = [320, 360, 390, 768, 1280];
const rows = [];
const failures = [];
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
try {
  for (const width of widths) {
    const signedOut = await browser.newContext({ viewport: { width, height: width <= 900 ? 844 : 800 } });
    await signedOut.addInitScript(() => {
      const state = { early: false, logoChanged: false, logo: null };
      const inspect = () => {
        const bar = document.getElementById("toolbar"); if (!bar) return;
        const visible = getComputedStyle(bar).visibility !== "hidden" && getComputedStyle(bar).display !== "none";
        const logo = document.querySelector("#city-edit svg")?.outerHTML ?? null;
        const count = ["city-edit", "layers-button", "panel-back", "panel-forward", "undo-action", "redo-action", "tool-add", "bar-account-button"].filter((id) => !!document.getElementById(id)).length;
        if (visible && count < 8) state.early = true;
        if (visible && state.logo && logo && state.logo !== logo) state.logoChanged = true;
        if (visible && logo) state.logo ??= logo;
      };
      new MutationObserver(inspect).observe(document, { childList: true, subtree: true, attributes: true });
      requestAnimationFrame(inspect); window.__finalBarLoad = state;
    });
    const out = await signedOut.newPage();
    const outErrors = [];
    out.on("pageerror", (e) => outErrors.push(`pageerror: ${e.message}`));
    out.on("console", (m) => { if (m.type() === "error" || m.text().startsWith("Failed to start")) outErrors.push(`console: ${m.text()}`); });
    const target = new URL(base); target.searchParams.set("tip", "0");
    await out.goto(target.toString(), { waitUntil: "load" });
    await out.waitForFunction(() => {
      const ids = ["city-edit", "layers-button", "panel-back", "panel-forward", "undo-action", "redo-action", "tool-add", "bar-account-button"];
      const toolbar = document.getElementById("toolbar");
      return !!document.querySelector("#scene canvas")
        && toolbar?.dataset.finalized === "true"
        && ids.every((id) => !!document.getElementById(id))
        && document.getElementById("rail")?.dataset.view === "sign-in"
        && !!document.getElementById("panel-sign-in-button");
    }, null, { timeout: 120_000 });
    await out.waitForTimeout(500);
    const read = await out.evaluate(() => {
      const visible = (e) => !!e && !e.closest("[hidden]") && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== "none";
      const box = (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
      const ids = ["city-edit", "layers-button", "panel-back", "panel-forward", "undo-action", "redo-action", "tool-add", "bar-account-button"];
      const controls = ids.map((id) => ({ id, el: document.getElementById(id) })).filter((x) => visible(x.el)).map(({ id, el }) => ({ id, ...box(el) })).sort((a, b) => a.x - b.x);
      const city = document.getElementById("city-edit"), logo = city?.querySelector("svg"), mic = document.getElementById("voice-mic"), rail = document.getElementById("rail");
      const account = document.getElementById("bar-account-button"), toolbar = document.getElementById("toolbar");
      return { controls, city: city ? { ...box(city), border: getComputedStyle(city).borderWidth, svg: logo ? box(logo) : null, viewBox: logo?.getAttribute("viewBox") } : null,
        mic: visible(mic) ? box(mic) : null, rail: visible(rail) ? box(rail) : null, view: rail?.dataset.view, accountText: document.getElementById("bar-account-button")?.textContent?.trim(), accountSvg: !!document.querySelector("#bar-account-button svg"), scroll: document.documentElement.scrollWidth, vw: innerWidth };
    });
    const sameTop = new Set(read.controls.map((c) => Math.round(c.y))).size === 1;
    const buttons = read.controls.slice(1), equal = buttons.every((c) => Math.abs(c.w - buttons[0]?.w) < 1 && c.w >= 31.5 && c.h >= 43.5);
    const gaps = read.controls.slice(1).map((c, i) => c.x - (read.controls[i].x + read.controls[i].w));
    const equalGaps = gaps.every((g) => g >= 3.5 && Math.abs(g - gaps[0]) < 1);
    const micClear = !!read.mic && (!read.rail || read.mic.x >= read.rail.right || read.mic.right <= read.rail.x || read.mic.y >= read.rail.bottom || read.mic.bottom <= read.rail.y);
    const logoOk = !!read.city && read.city.border === "0px" && read.city.viewBox === "0 0 72 40" && Math.abs(read.city.svg.w - read.city.w) < 1 && read.city.svg.h <= 44.5;
    const load = await out.evaluate(() => window.__finalBarLoad);
    const accountRight = await out.evaluate(() => { const a = document.getElementById("bar-account-button")?.getBoundingClientRect(), t = document.getElementById("toolbar")?.getBoundingClientRect(); return !!a && !!t && Math.abs(a.right - (t.right - 8)) < 1.5; });
    const capOk = await out.evaluate(() => document.getElementById("toolbar").getBoundingClientRect().width <= 390.5);
    const signInHeader = await out.evaluate(() => { const title = document.getElementById("panel-title"), close = document.getElementById("panel-close"), rail = document.getElementById("rail"); const t = title?.getBoundingClientRect(), c = close?.getBoundingClientRect(), r = rail?.getBoundingClientRect(); return { sameLine: !!t && !!c && Math.abs((t.top + t.height / 2) - (c.top + c.height / 2)) < 1, titleCut: !!title && title.scrollWidth > title.clientWidth + 1, railHeight: r?.height ?? 0, cap: innerHeight * .6 }; });
    const headerOk = signInHeader.sameLine && !signInHeader.titleCut && signInHeader.railHeight <= signInHeader.cap + 1;
    const ok = read.controls.length === 8 && sameTop && equal && equalGaps && logoOk && micClear && read.accountText === "" && read.accountSvg && read.scroll <= read.vw && !load.early && !load.logoChanged && accountRight && capOk && headerOk;
    if (!ok) failures.push(`signed-out ${width}: ${JSON.stringify(read)}`);
    if (outErrors.length) failures.push(`signed-out ${width}: startup errors ${outErrors.join(" | ")}`);
    rows.push({ width, signedOut: ok, button: buttons[0]?.w ?? 0, gap: gaps[0] ?? 0, logo: read.city?.svg, micClear, accountRight, capOk, headerOk, load, signInView: read.view });
    await out.screenshot({ path: `${shots}/w${width}-signed-out.png`, timeout: 90_000 });
    await out.locator("#panel-close").click().catch(() => {});
    await out.waitForTimeout(100);
    const closed = await out.evaluate(() => document.getElementById("rail")?.dataset.view === "closed");
    await out.reload({ waitUntil: "load" });
    await out.waitForFunction(() => document.getElementById("rail")?.dataset.view === "sign-in", null, { timeout: 120_000 });
    if (!closed) failures.push(`signed-out ${width}: Sign in view did not close`);
    await signedOut.close();

    const signedIn = await browser.newContext({ viewport: { width, height: width <= 900 ? 844 : 800 } });
    const account = await signedIn.newPage();
    const accountErrors = [];
    account.on("pageerror", (e) => accountErrors.push(`pageerror: ${e.message}`));
    account.on("console", (m) => { if (m.type() === "error" || m.text().startsWith("Failed to start")) accountErrors.push(`console: ${m.text()}`); });
    const auth = new URL(base); auth.searchParams.set("tip", "0"); auth.searchParams.set("fakeSub", `final-bar-${width}`); auth.searchParams.set("fakeEmail", "boss@example.org");
    await account.goto(auth.toString(), { waitUntil: "load" });
    await account.waitForFunction(() => !!document.querySelector("#scene canvas") && !!document.getElementById("bar-account-button") && !!localStorage.getItem("exit12n.session"), null, { timeout: 120_000 });
    await account.locator("#bar-account-button").click();
    await account.waitForFunction(() => document.getElementById("rail")?.dataset.view === "account" && !!document.getElementById("account-name-field"), null, { timeout: 30_000 });
    const accountOk = await account.evaluate(() => !!document.querySelector("#bar-account-button svg") && !document.getElementById("bar-account-button")?.textContent?.trim() && !!document.getElementById("account-votes") && !!document.getElementById("log-out") && !!document.getElementById("account-admin") && !!document.getElementById("admin-toggle") && !!document.getElementById("top-show-all"));
    if (!accountOk) failures.push(`signed-in ${width}: account view incomplete`);
    if (accountErrors.length) failures.push(`signed-in ${width}: startup errors ${accountErrors.join(" | ")}`);
    rows[rows.length - 1].account = accountOk;
    await account.screenshot({ path: `${shots}/w${width}-signed-in-account.png`, timeout: 90_000 });
    await signedIn.close();
  }
} finally { await browser.close(); }
writeFileSync(`${shots}/measurements.json`, JSON.stringify({ rows, failures }, null, 2));
console.table(rows);
if (failures.length) { console.error(failures.join("\n")); process.exitCode = 1; }
