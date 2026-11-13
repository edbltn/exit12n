import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { areaFile, namedHtml } from "./30-name-the-page";

const shell = readFileSync(new URL("../index.html", import.meta.url), "utf8");

describe("the page's static title", () => {
  it("is Exit 12N's own, byte for byte, when there is no area", () => {
    expect(namedHtml(shell, null)).toBe(shell);
    expect(shell).toContain("<title>Exit 12N: edit the street in 3D</title>");
  });
  it("is the area's name, with a description and a preview title, when there is one", () => {
    const out = namedHtml(shell, { name: "Riverside Park, W 85th to W 120th St", description: "Place a bench & vote" });
    expect(out).toContain("<title>Riverside Park, W 85th to W 120th St</title>");
    expect(out).not.toContain("Exit 12N: edit the street");
    expect(out).toContain('<meta name="description" content="Place a bench &amp; vote" />');
    expect(out).toContain('<meta property="og:title" content="Riverside Park, W 85th to W 120th St" />');
    expect(out).toContain('<meta property="og:description" content="Place a bench &amp; vote" />');
  });
  it("escapes what the area file says", () => {
    expect(namedHtml(shell, { name: '"><script>x</script>' })).not.toContain("<script>x");
  });
  it("is read from the area's own file", () => {
    expect(areaFile("")).toBeNull();
    const a = areaFile("riverside-85-120");
    expect(a?.name).toBe("Riverside Park, W 85th to W 120th St");
    expect(a?.description).toMatch(/Riverside Park/);
    expect(() => areaFile("nowhere")).toThrow(/no 10-fetch-the-ground/);
  });
});
