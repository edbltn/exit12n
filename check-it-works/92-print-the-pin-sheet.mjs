// lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/92-print-the-pin-sheet.mjs [--out shots/pin-sheet.png] [--review <folder>]
// Print the pins' sheet (Eric, 2026-11-21): every type's icon at 16, 24 and 48 px on light and on the map's colours, and
// in its pin in each state, with its name, drawn by the page's own code (30-draw-proposals/56-design-the-pins.ts, bundled
// here and run in a blank page: no server). The sheet is for looking at: a drawing that does not read at 16 px is redrawn
// and the sheet printed again. With --review, also large tiles (each icon at 96 px on its grid beside its 16 and 24 px)
// in pages of 30, for judging one drawing at a time. Fails if a type in the catalogue has no icon.
import { chromium } from "playwright";
import { build } from "esbuild";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/pin-sheet.png");
const review = opt("--review", null);
mkdirSync(dirname(out), { recursive: true });
if (review) mkdirSync(review, { recursive: true });
const root = new URL("../", import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root), "utf8"));
console.log(`${new Date().toISOString()} check 92 starts`);

// the catalogue, read from the same files the page reads: each type's name, and its family's colour (the key's swatch)
const slug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const hslHex = (h, s, l) => { const a = s * Math.min(l, 1 - l); const f = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0"); }; return `#${f(0)}${f(8)}${f(4)}`; };
const families = json("40-vote-on-proposals/proposal-families.json");
const nyc = json("40-vote-on-proposals/nyc-proposal-types.json").root;
const labels = new Map([...(nyc.children ?? []).flatMap((g) => g.vote_types), ...(nyc.vote_types ?? []), ...families.presets].map((v) => [slug(v.label), v.label]));
const groups = families.families.map((f) => ({ label: f.label, colour: hslHex(f.hue, 0.72, 0.5), ids: Object.keys(f.types) }));
groups.push({ label: "Other", colour: hslHex(0, 0, 0.62), ids: ["create-your-own"] });
for (const file of readdirSync(new URL("10-fetch-the-ground/areas/", root)).filter((n) => n.endsWith(".json"))) {
  const area = json(`10-fetch-the-ground/areas/${file}`);
  for (const t of area.types ?? []) labels.set(t.id, t.label);
  for (const f of area.families ?? []) groups.push({ label: `${f.label} (${area.shortName ?? area.name})`, colour: hslHex(f.hue, 0.72, 0.5), ids: Object.keys(f.types) });
}
const rows = groups.flatMap((g) => g.ids.map((id) => ({ id, name: labels.get(id) ?? id, family: g.label, colour: g.colour })));

const bundle = await build({ entryPoints: [fileURLToPath(new URL("30-draw-proposals/56-design-the-pins.ts", root))], bundle: true, format: "iife", globalName: "PINS", write: false, target: "es2022", define: { "import.meta.env": "{}" }, /* the pins' module reaches the area key and the types' table, which Vite fills in (import.meta.env, import.meta.glob): neither is wanted for a drawing (2026-11-21) */
  plugins: [{ name: "no-vite-glob", setup(b) { b.onLoad({ filter: /\.ts$/ }, async (a) => { const { readFile } = await import("node:fs/promises"); const s = await readFile(a.path, "utf8"); return s.includes("import.meta.glob") ? { contents: s.replaceAll("import.meta.glob", "((..._a) => ({}))"), loader: "ts" } : null; }); } }] });
const font = readFileSync(new URL("20-show-the-ground/fonts/RedHatMono.ttf", root)).toString("base64");

const browser = await chromium.launch({ headless: true });
let failed = false;
try {
  const page = await (await browser.newContext({ viewport: { width: 1760, height: 1000 }, deviceScaleFactor: 2 })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    @font-face { font-family: "Red Hat Mono"; src: url(data:font/ttf;base64,${font}); font-weight: 300 700; }
    html, body { margin: 0; background: #fff; color: #111; font: 400 13px/1.5 "Red Hat Mono", monospace; }
    main { padding: 28px 32px 40px; width: 1696px; box-sizing: border-box; }
    h1 { font-size: 18px; font-weight: 700; margin: 0 0 6px; } h2 { font-size: 13px; font-weight: 700; margin: 34px 0 10px; }
    p { margin: 0 0 6px; max-width: 110ch; } .muted { color: #666; }
    .cols { column-count: 2; column-gap: 40px; } .row { display: flex; align-items: center; gap: 10px; height: 70px; break-inside: avoid; }
    .row .name { width: 178px; flex: none; line-height: 1.25; } .row .name small { display: block; color: #777; font-size: 10px; }
    .head { display: flex; gap: 10px; color: #666; font-size: 10px; height: 20px; align-items: end; break-inside: avoid; }
    canvas { display: block; flex: none; }
    .states { display: grid; grid-template-columns: 120px repeat(5, 1fr); gap: 0; align-items: center; }
    .states .lab { font-size: 11px; color: #444; } .states .cap { font-size: 10px; color: #666; text-align: center; padding-bottom: 4px; }
    .tiles { display: grid; grid-template-columns: repeat(6, 1fr); gap: 18px 14px; } .tile { font-size: 11px; line-height: 1.3; } .tile small { color: #777; display: block; }
  </style><main id="main"></main>`);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(() => document.fonts.load('700 10px "Red Hat Mono"'));
  const missing = await page.evaluate((ids) => ids.filter((id) => !PINS.ICONS[id]), rows.map((r) => r.id));
  if (missing.length) { console.log(`No icon: FAIL (${missing.join(", ")})`); failed = true; }

  // helpers in the page: a canvas at the device's pixels, drawn by a function given its 2D context
  await page.evaluate(() => {
    window.cv = (w, h, draw, bg) => { const c = document.createElement("canvas"), k = devicePixelRatio; c.width = Math.round(w * k); c.height = Math.round(h * k); c.style.width = `${w}px`; c.style.height = `${h}px`; const x = c.getContext("2d"); x.scale(k, k); if (bg) { x.fillStyle = bg; x.fillRect(0, 0, w, h); } draw(x); return c; };
    // a pin as the map lays it down: drawn solid on a canvas of its own, then put in place as one picture, see-through when faint
    window.stamp = (x, at, base, look) => {
      const k = devicePixelRatio, c = document.createElement("canvas"); c.width = 80 * k; c.height = 90 * k;
      const y = c.getContext("2d"); y.scale(k, k); y.translate(40, 78); PINS.drawPin(y, look);
      x.save(); x.globalAlpha = PINS.alphaOf(look); x.drawImage(c, at - 40, base - 78, 80, 90); x.restore();
    };
    window.el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    // the map's colours, sampled from the page's own shots: tree crowns, lawn, the roadbed, the bike lane's green, the dark panel
    window.MAP = { light: "#f4f4f1", trees: "#5f7a4c", lawn: "#b9c7a0", road: "#8f9193", lane: "#2fae62", panel: "#0d0d0d" };
    window.STATES = [["alone, far", { headPx: 32 }], ["alone, near", { headPx: 23 }], ["voted +", { headPx: 32, vote: "for" }], ["voted −", { headPx: 32, vote: "against" }], ["conditional +", { headPx: 32, vote: "conditional" }], ["selected", { headPx: 32, selected: true, vote: "for" }], ["faint", { headPx: 32, strength: 0.3 }], ["stack of 5", { headPx: 32, count: 5 }]];
  });

  if (review) {
    for (let i = 0; i < rows.length; i += 30) {
      await page.evaluate((part) => {
        const main = document.getElementById("main"); main.replaceChildren();
        const tiles = el("div", "tiles");
        for (const r of part) {
          const t = el("div", "tile"), ic = PINS.iconOf(r.id);
          t.append(cv(248, 112, (x) => {
            // 96 px on its grid (every 4 units), then 24 and 16 on light, then 16 in the smallest pin and 22 in the largest
            x.strokeStyle = "#e4e4e4"; x.lineWidth = 0.5;
            for (let g = 0; g <= 24; g += 4) { x.beginPath(); x.moveTo(8 + g * 4, 8); x.lineTo(8 + g * 4, 104); x.moveTo(8, 8 + g * 4); x.lineTo(104, 8 + g * 4); x.stroke(); }
            x.save(); x.translate(8, 8); PINS.drawIcon(x, ic, 96, "#111"); x.restore();
            x.save(); x.translate(120, 12); PINS.drawIcon(x, ic, 24, "#111"); x.restore();
            x.save(); x.translate(124, 48); PINS.drawIcon(x, ic, 16, "#111"); x.restore();
            x.fillStyle = MAP.trees; x.fillRect(156, 0, 92, 112);
            stamp(x, 180, 52, { typeId: r.id, colour: r.colour, headPx: 32 });
            stamp(x, 222, 52, { typeId: r.id, colour: r.colour, headPx: 23 });
            x.save(); x.translate(172, 76); PINS.drawIcon(x, ic, 16, "#fff"); x.restore();
            x.save(); x.translate(210, 72); PINS.drawIcon(x, ic, 24, "#fff"); x.restore();
          }, "#fff"));
          t.append(el("div", null, r.name), el("small", null, r.id));
          tiles.append(t);
        }
        main.append(tiles);
      }, rows.slice(i, i + 30));
      await page.locator("#main").screenshot({ path: `${review}/review-${String(i / 30 + 1).padStart(2, "0")}.png` });
    }
  }

  await page.evaluate(({ rows, today }) => {
    const main = document.getElementById("main"); main.replaceChildren();
    main.append(el("h1", null, "Exit 12N pins: an icon for every type, on a pin"));
    main.append(el("p", null, `${rows.length} types, ${new Set(rows.map((r) => { const i = PINS.iconOf(r.id); return i.d + (i.dots ?? ""); })).size} drawings (a clay tennis court wears the tennis court's). One 24 px grid, one 2-unit stroke with round caps and joins, solid dots only; drawn to read at 16 px. Printed ${today} from 30-draw-proposals/56-design-the-pins.ts.`));
    main.append(el("p", "muted", "The pin: a head that holds the icon and a point that touches the ground. Its colour is the family's (the key's swatch), the icon in whichever ink stands out more, a light line and a dark hairline round it. States are told by the pin: larger with a heavier line when selected; a disc at its upper left for my vote (solid: + or −; a circle outline: a + that waits on others); smaller and see-through when faint; a count on a plate at its upper right when others stand in it."));

    main.append(el("h2", null, "The pin in each state, on the map's colours"));
    const grid = el("div", "states");
    grid.append(el("div"));
    for (const name of ["light", "trees", "lawn", "road", "panel"]) grid.append(el("div", "cap", name));
    const samples = ["add-bench", "add-a-path", "rain-garden", "tennis-court", "add-bus-shelter", "create-your-own"].map((id) => rows.find((r) => r.id === id)).filter(Boolean);
    for (const [label, state] of STATES) {
      grid.append(el("div", "lab", label));
      for (const bg of ["light", "trees", "lawn", "road", "panel"]) grid.append(cv(300, 76, (x) => {
        samples.forEach((r, i) => stamp(x, 28 + i * 48, 68, { typeId: r.id, colour: r.colour, ...state }));
      }, MAP[bg]));
    }
    main.append(grid);

    main.append(el("h2", null, "Every icon: 16, 24 and 48 px on light and on the map, then in its pin in each state"));
    const cols = el("div", "cols");
    let family = null;
    for (const r of rows) {
      if (r.family !== family) {
        family = r.family;
        const h = el("div", "head"); h.append(el("b", null, family), el("span", null, STATES.map((s) => s[0]).join(" · ")));
        h.style.marginTop = "14px"; h.querySelector("b").style.cssText = "width:178px;flex:none;color:#111;font-size:12px"; h.querySelector("span").style.marginLeft = "236px";
        cols.append(h);
      }
      const row = el("div", "row"), ic = PINS.iconOf(r.id);
      const name = el("div", "name", r.name); name.append(el("small", null, r.id)); row.append(name);
      row.append(cv(112, 56, (x) => { [[16, 4], [24, 26], [48, 58]].forEach(([s, at]) => { x.save(); x.translate(at, (56 - s) / 2); PINS.drawIcon(x, ic, s, "#111"); x.restore(); }); }, MAP.light));
      row.append(cv(112, 56, (x) => {
        x.fillStyle = MAP.lawn; x.fillRect(56, 0, 56, 56);
        x.save(); x.translate(4, 20); PINS.drawIcon(x, ic, 16, "#fff"); x.restore();
        x.save(); x.translate(26, 16); PINS.drawIcon(x, ic, 24, "#fff"); x.restore();
        x.save(); x.translate(60, 4); PINS.drawIcon(x, ic, 48, "#111"); x.restore();
      }, MAP.trees));
      row.append(cv(STATES.length * 46 + 8, 68, (x) => {
        x.fillStyle = MAP.road; x.fillRect((STATES.length * 46 + 8) / 2, 0, (STATES.length * 46 + 8) / 2, 68);
        STATES.forEach(([, state], i) => stamp(x, 28 + i * 46, 62, { typeId: r.id, colour: r.colour, ...state }));
      }, MAP.trees));
      cols.append(row);
    }
    main.append(cols);
  }, { rows, today: new Date().toISOString().slice(0, 10) });
  await page.locator("#main").screenshot({ path: out });
  if (errors.length) { console.log(`Page errors: FAIL (${errors.slice(0, 3).join(" | ")})`); failed = true; }
  console.log(`The sheet: ${failed ? "FAIL" : "PASS"} (${rows.length} types printed to ${out}${review ? `, review tiles in ${review}` : ""})`);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
