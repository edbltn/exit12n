import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function front(api?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "shield-front-test-")); dirs.push(dir);
  const env = { ...process.env }; delete env.EXIT12N_API_URL;
  if (api) env.EXIT12N_API_URL = api;
  execFileSync(process.execPath, ["80-introduce-the-site/40-build-the-front-page.mjs", join(dir, "out")], { env, stdio: "pipe" });
  return readFileSync(join(dir, "out/index.html"), "utf8");
}
it("builds the front-page API calls through the production shield by default", () => {
  expect(front()).toContain('var API = "https://exit12n-api-shield.eric-72c.workers.dev/api"');
});
it("uses the same explicit API override as the map build", () => {
  const html = front("https://shield-test.example/api");
  expect(html).toContain('var API = "https://shield-test.example/api"');
  // Historic queue keys still name the old API, but no network request may use it.
  expect(html).not.toContain('var API = "https://exit12n-api-katze52zaq-uc.a.run.app/api"');
});
