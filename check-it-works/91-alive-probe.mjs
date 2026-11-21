// One-page startup gate for the final bar. Run behind the shared headless lock.
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const out = process.argv[2] ?? "/tmp/exit12n-alive.json";
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" || m.text().startsWith("Failed to start")) errors.push(`console: ${m.text()}`); });
try {
  await page.goto("http://127.0.0.1:5300/?tip=0", { waitUntil: "load" });
  await page.waitForFunction(() => !!document.querySelector("#scene canvas") && ["city-edit", "layers-button", "panel-back", "panel-forward", "undo-action", "redo-action", "tool-add", "bar-account-button"].every((id) => !!document.getElementById(id)), null, { timeout: 120_000 });
  const result = await page.evaluate(() => ({ controls: [...document.querySelectorAll("#toolbar #city-edit,#toolbar #layers-button,#toolbar #panel-back,#toolbar #panel-forward,#toolbar #undo-action,#toolbar #redo-action,#toolbar #tool-add,#toolbar #bar-account-button")].map((e) => e.id), canvas: !!document.querySelector("#scene canvas"), finalized: document.getElementById("toolbar")?.dataset.finalized }));
  if (errors.length || result.controls.length !== 8 || !result.canvas || result.finalized !== "true") throw new Error(JSON.stringify({ errors, result }));
  writeFileSync(out, JSON.stringify({ alive: true, errors, result }));
  console.log("ALIVE", new Date().toISOString());
} catch (e) {
  writeFileSync(out, JSON.stringify({ alive: false, errors, error: String(e) }));
  throw e;
} finally { await browser.close(); }
