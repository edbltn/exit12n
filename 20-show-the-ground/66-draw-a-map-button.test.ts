import { describe, expect, it } from "vitest";
import { ICON_PX, iconSvg, mapButtonHtml } from "./66-draw-a-map-button";

describe("the one button every control on the map is drawn from (Eric, 2026-11-21: all buttons one family)", () => {
  it("is a plain icon button with its name as its label and its title", () => {
    const html = mapButtonHtml({ id: "zoom-in", label: "Zoom in", icon: iconSvg(`<path d="M9 3v12"/>`) });
    expect(html).toMatch(/^<button type="button" class="map-button" id="zoom-in"/);
    expect(html).toContain(`aria-label="Zoom in"`);
    expect(html).toContain(`title="Zoom in"`);
    expect(html).not.toContain("aria-pressed");
    expect(html).not.toContain("data-primary");
  });
  it("draws every icon at the one size (18 px), whatever grid it was drawn on", () => {
    expect(ICON_PX).toBe(18);
    expect(iconSvg("<path/>")).toBe(`<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path/></svg>`);
    expect(iconSvg("<path/>", 24)).toBe(`<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path/></svg>`);
  });
  it("says whether it is pressed only when it is a switch", () => {
    expect(mapButtonHtml({ id: "a", label: "A", icon: "", pressed: false })).toContain(`aria-pressed="false"`);
    expect(mapButtonHtml({ id: "a", label: "A", icon: "", pressed: true })).toContain(`aria-pressed="true"`);
  });
  it("marks the one primary and a hidden one", () => {
    const html = mapButtonHtml({ id: "go", label: "Send", icon: "", primary: true, hidden: true });
    expect(html).toContain(`data-primary="true"`);
    expect(html).toContain(" hidden");
  });
  it("lets its owner add a class and keeps the family's", () => {
    expect(mapButtonHtml({ id: "voice-mic", label: "Speak", icon: "", className: "voice-mic" })).toMatch(/^<button type="button" class="map-button voice-mic" id="voice-mic"/);
  });
  it("carries data attributes for the one who handles it", () => {
    expect(mapButtonHtml({ id: "zoom-in", label: "Zoom in", icon: "", data: { zoom: "in" } })).toContain(` data-zoom="in"`);
  });
  it("escapes what it is given and refuses a button with no name", () => {
    expect(mapButtonHtml({ id: "x", label: `Say "hi" & <go>`, icon: "" })).toContain(`aria-label="Say &quot;hi&quot; &amp; &lt;go&gt;"`);
    expect(() => mapButtonHtml({ id: "x", label: " ", icon: "" })).toThrow(/name/);
  });
});
