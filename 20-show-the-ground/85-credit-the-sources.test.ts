import { describe, expect, it } from "vitest";
import { App } from "./05-keep-the-app-state";
import { ABOUT_BUTTON_ID, ABOUT_PLATE_ID, SOURCES, aboutMenuAfterClick, aboutPlateHtml, closesTheAbout, followTheMenu, sourcesHtml } from "./85-credit-the-sources";

/** The bottom bar's line as index.html carried it until 2026-11-01: every provider it named must stay credited. */
const OLD_CREDITS_LINE = "Ground: USGS 3DEP 1 m · Imagery: NYS ITS orthos (spring, leaf-off) · Buildings: NYC 3D Building Model (LOD2) + NYC Open Data footprints · Trees: NYC 2021 LiDAR canopy (NYS GIS) + NYC Parks · Streets and their names, courts, parks, bridges: © OpenStreetMap contributors · Lettering: Red Hat Mono (OFL)";
const OLD_PROVIDERS = ["USGS 3DEP", "NYS ITS", "NYC 3D Building Model", "NYC Open Data", "NYS GIS", "NYC Parks", "OpenStreetMap contributors", "Red Hat Mono", "OFL"];

const rows = (html: string) => html.match(/<tr\b[\s\S]*?<\/tr>/g) ?? [];

describe("the map's sources", () => {
  it("are one row per thing on the map, in the order the map is built", () => {
    expect(SOURCES.map((s) => s.what)).toEqual(["Ground", "Aerial imagery", "Buildings", "Trees", "Streets and places", "Lettering"]);
    expect(rows(sourcesHtml(SOURCES))).toHaveLength(SOURCES.length);
  });
  it("credit every provider the old bottom line named, with its facts", () => {
    for (const p of OLD_PROVIDERS) expect(OLD_CREDITS_LINE).toContain(p);
    const text = sourcesHtml(SOURCES).replace(/<[^>]+>/g, " ");
    for (const p of OLD_PROVIDERS) expect(text).toContain(p);
    for (const fact of ["1 m", "leaf-off", "LOD2", "2021", "ODbL"]) expect(text).toContain(fact);
  });
  it("link each provider where it has a page, opening in a new tab", () => {
    const html = sourcesHtml(SOURCES);
    for (const s of SOURCES) for (const p of s.providers) {
      if (!p.href) continue;
      expect(p.href).toMatch(/^https:\/\//);
      expect(html).toContain(`<a href="${p.href}" target="_blank" rel="noopener noreferrer">${p.name}</a>`);
    }
    expect(SOURCES.every((s) => s.providers.some((p) => p.href))).toBe(true);
  });
  it("give each provider the licence the lead set down, under its own name", () => {
    const licences = Object.fromEntries(SOURCES.flatMap((s) => s.providers.map((p) => [p.name, p.licence])));
    expect(licences).toEqual({
      "USGS 3DEP": "public domain (US Government work)",
      "NYS ITS orthoimagery": "NYS GIS Program Office, free for any use",
      "NYC 3D Building Model": "NYC Open Data terms of use",
      "NYC Open Data": "NYC Open Data terms of use",
      "NYS GIS LiDAR": "NYS GIS Program Office, free for any use",
      "NYC Parks": "NYC Open Data terms of use",
      "OpenStreetMap contributors": "Open Database License (ODbL)",
      "Red Hat Mono": "SIL Open Font License 1.1 (OFL)",
    });
    for (const r of rows(sourcesHtml(SOURCES))) {
      const s = SOURCES.find((x) => r.includes(`>${x.what}<`))!;
      for (const p of s.providers) expect(r).toContain(p.licence);
    }
  });
});

describe("the About plate", () => {
  it("has its title, its sources and a close button, under the ids the chrome and the checks use", () => {
    expect(ABOUT_BUTTON_ID).toBe("about-button");
    expect(ABOUT_PLATE_ID).toBe("about-plate");
    const html = aboutPlateHtml();
    expect(html).toContain(`id="about-title">About this map<`);
    expect(html).toContain(`id="about-plate-close"`);
    expect(rows(html)).toHaveLength(SOURCES.length);
  });
  it("is a menu of the app's: the ⓘ opens it over any other menu and closes it when it is open", () => {
    expect(aboutMenuAfterClick(null)).toBe("about");
    expect(aboutMenuAfterClick("layers")).toBe("about");
    expect(aboutMenuAfterClick("presets")).toBe("about");
    expect(aboutMenuAfterClick("about")).toBeNull();
  });
  it("shows while the app's menu is About and hides when another menu opens or none is", () => {
    const app = new App(), shown: boolean[] = [];
    followTheMenu(app, (open) => shown.push(open));
    app.setMenu(aboutMenuAfterClick(app.state.menu));
    expect(app.state.menu).toBe("about");
    app.setMenu("layers");
    app.setMenu("about");
    app.setMenu(null);
    expect(shown).toEqual([true, false, true, false]);
  });
  it("closes on Escape and on nothing else", () => {
    expect(closesTheAbout("Escape")).toBe(true);
    expect(closesTheAbout("Enter")).toBe(false);
    expect(closesTheAbout("a")).toBe(false);
  });
});

describe("About this map as a view of the window, in the panes' one system (Eric, 2026-11-21)", () => {
  it("is one section, Sources: each source a value row, its providers linked, the detail and the licence quiet under each", async () => {
    const { aboutViewHtml } = await import("./85-credit-the-sources");
    const { paneFaults } = await import("./78-build-a-pane");
    const html = aboutViewHtml([{ what: "Ground", providers: [{ name: "USGS <3DEP>", href: "https://www.usgs.gov/3d-elevation-program", detail: "1 m bare-earth elevation", licence: "public domain" }] }, { what: "Lettering", providers: [{ name: "Red Hat Mono", href: null, detail: "© 2024", licence: "OFL" }] }]);
    expect(paneFaults(html)).toEqual([]);
    expect(html).toMatch(/^<section class="pane-section" id="about-sources"><h3 class="pane-label">Sources<\/h3><div class="pane-row" data-kind="value"><span class="key">Ground<\/span><span class="val"><span class="provider"><a href="https:\/\/www\.usgs\.gov\/3d-elevation-program" target="_blank" rel="noopener noreferrer">USGS &lt;3DEP&gt;<\/a><span class="sub">1 m bare-earth elevation<\/span><span class="sub">public domain<\/span><\/span><\/span><\/div>/);
    expect(html).toMatch(/<span class="provider">Red Hat Mono<span class="sub">© 2024<\/span>/);
    expect(html).not.toMatch(/<h2|class="close"|<table/);
  });
});
