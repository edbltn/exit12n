// Who the map's ground, imagery, buildings, trees, streets and letters come from, behind the toolbar's ⓘ:
// "About this map", a plate over the middle of the map listing each source in two columns (what it is;
// the provider, its year and its licence, each provider a link to its page). It is one of the app's
// menus ("about"), so it opens over and closes whichever menu was open, and closes when another opens;
// the × or Escape closes it, and so does a press elsewhere. The facts are the data steps' own
// (10-fetch-the-ground, 15-scan-the-structures, BORROWED.md); the licences are as the lead set them
// down on 2026-11-02, nothing more.
import { AREA } from "./12-know-the-area";
import type { App, MenuName } from "./05-keep-the-app-state";
import { escapeHtml } from "./70-lay-out-the-chrome";
import { dressRow, sectionHtml, valueRow } from "./78-build-a-pane";

export const ABOUT_BUTTON_ID = "about-button";
export const ABOUT_PLATE_ID = "about-plate";

export interface Provider { name: string; href: string | null; detail: string; licence: string }
export interface Source { what: string; providers: readonly Provider[] }

const US_GOVERNMENT = "public domain (US Government work)";
const NYC_OPEN_DATA = "NYC Open Data terms of use";
const NYS_GIS = "NYS GIS Program Office, free for any use";

/** The map's sources, in the order the map is built (the bottom bar's line until 2026-11-01). */
export const SOURCES: readonly Source[] = [
  { what: "Ground", providers: [
    { name: "USGS 3DEP", href: "https://www.usgs.gov/3d-elevation-program", detail: "1 m bare-earth elevation", licence: US_GOVERNMENT }] },
  { what: "Aerial imagery", providers: [
    { name: "NYS ITS orthoimagery", href: "https://gis.ny.gov/orthoimagery", detail: "the latest spring flight, leaf-off", licence: NYS_GIS }] },
  { what: "Buildings", providers: [
    { name: "NYC 3D Building Model", href: "https://data.cityofnewyork.us/d/tnru-abg2", detail: "LOD2, about 2014", licence: NYC_OPEN_DATA },
    { name: "NYC Open Data", href: "https://data.cityofnewyork.us/d/5zhs-2jue", detail: "building footprints, for what is newer", licence: NYC_OPEN_DATA }] },
  { what: "Trees", providers: [
    { name: "NYS GIS LiDAR", href: "https://gis.ny.gov/lidar", detail: "the city's canopy, flown May 2021", licence: NYS_GIS },
    { name: "NYC Parks", href: "https://data.cityofnewyork.us/d/hn5i-inap", detail: "tree points, for trunks and species", licence: NYC_OPEN_DATA }] },
  { what: "Streets and places", providers: [
    { name: "OpenStreetMap contributors", href: "https://www.openstreetmap.org/copyright", detail: "© streets and their names, courts, parks, bridges", licence: "Open Database License (ODbL)" }] },
  { what: "Lettering", providers: [
    { name: "Red Hat Mono", href: "https://github.com/RedHatOfficial/RedHatFont", detail: "© 2024 The Red Hat Project Authors", licence: "SIL Open Font License 1.1 (OFL)" }] },
];

export function sourcesForThisArea(): readonly Source[] {
  return (AREA?.mapSources as readonly Source[] | undefined) ?? SOURCES;
}

function providerHtml(p: Provider): string {
  const name = p.href ? `<a href="${escapeHtml(p.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.name)}</a>` : escapeHtml(p.name);
  return `<div class="provider">${name} <span class="detail">${escapeHtml(p.detail)}</span> <span class="licence">${escapeHtml(p.licence)}</span></div>`;
}

/** The sources as a two-column table: what on the left, each provider with its detail and licence on the right. */
export function sourcesHtml(sources: readonly Source[]): string {
  return `<table class="sources"><tbody>${sources.map((s) =>
    `<tr><th scope="row">${escapeHtml(s.what)}</th><td>${s.providers.map(providerHtml).join("")}</td></tr>`).join("")}</tbody></table>`;
}

/** The plate's contents: its title under a hairline, its × and the sources. */
export function aboutPlateHtml(): string {
  return `<h2 id="about-title">About this map</h2>
    <button type="button" class="close" id="about-plate-close" title="Close" aria-label="Close About this map">×</button>
    ${sourcesHtml(sourcesForThisArea())}`;
}

/** About this map as a view of the window, in the panes' one system (78): no title and no close of its own (the
 *  window's header has both); one section, Sources, each source a value row whose value is its providers, each a link
 *  with its detail and its licence quiet under it. */
export function aboutViewHtml(sources: readonly Source[] = sourcesForThisArea()): string {
  const provider = (p: Provider) => `<span class="provider">${p.href ? `<a href="${escapeHtml(p.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.name)}</a>` : escapeHtml(p.name)}`
    + `<span class="sub">${escapeHtml(p.detail)}</span><span class="sub">${escapeHtml(p.licence)}</span></span>`;
  return sectionHtml({ label: "Sources", id: "about-sources", rows: sources.map((s) => valueRow({ key: s.what, valueHtml: s.providers.map(provider).join("") })) });
}

/** Whether a key pressed while the plate is open closes it. */
export function closesTheAbout(key: string): boolean {
  return key === "Escape";
}

/** The app's menu after a press on the ⓘ: About when it is not open (closing any other), none when it is. */
export function aboutMenuAfterClick(menu: MenuName | null): MenuName | null {
  return menu === "about" ? null : "about";
}

/** Show the plate while the app's menu is About and hide it otherwise; returns the unsubscribe. */
export function followTheMenu(app: App, show: (open: boolean) => void): () => void {
  return app.on("menu", (menu) => show(menu === "about"));
}

export interface AboutPlate { open(): void; close(): void; readonly element: HTMLElement }

/** Put the ⓘ in the toolbar and the About plate over the map, closed. */
export function creditTheSources(app: App, toolbar: HTMLElement): AboutPlate {
  const plate = document.createElement("div");
  plate.className = "plate about-plate";
  plate.id = ABOUT_PLATE_ID;
  plate.setAttribute("role", "dialog");
  plate.setAttribute("aria-labelledby", "about-title");
  plate.hidden = true;
  plate.innerHTML = aboutPlateHtml();
  document.body.appendChild(plate);

  // a row of the More window (index.html's #more-actions); the toolbar only when there is none
  const button = document.createElement("button");
  button.type = "button";
  button.className = "more-row about";
  button.id = ABOUT_BUTTON_ID;
  button.textContent = "About this map";
  button.setAttribute("aria-controls", ABOUT_PLATE_ID);
  button.setAttribute("aria-expanded", "false");
  // in the window's menu (the one bar) it is one of the panes' rows, and what it opens is the window's About view (70
  // holds it and answers the menu's "about"): the plate is for the areas without the window
  const inWindow = () => !!document.getElementById("panel-about");
  if (document.body.dataset.oneBar) dressRow(button, "go", { label: "About this map" });
  (document.getElementById("more-actions") ?? toolbar).appendChild(button);

  function show(open: boolean): void {
    if (inWindow()) return;
    const hadFocus = plate.contains(document.activeElement);
    plate.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("active", open);
    if (open) plate.querySelector<HTMLButtonElement>("#about-plate-close")!.focus();
    else if (hadFocus) button.focus();
  }
  const open = () => app.setMenu("about");
  const close = () => { if (app.state.menu === "about") app.setMenu(null); };
  followTheMenu(app, show);
  button.addEventListener("click", () => app.setMenu(aboutMenuAfterClick(app.state.menu)));
  plate.querySelector("#about-plate-close")!.addEventListener("click", close);
  document.addEventListener("keydown", (e) => { if (app.state.menu === "about" && closesTheAbout(e.key)) { e.stopPropagation(); close(); } });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (app.state.menu === "about" && !plate.contains(t) && !button.contains(t)) close();
  });
  return { open, close, element: plate };
}
