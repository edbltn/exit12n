import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { OTHER_COLOUR, typeColor } from "@vote-on-proposals/12-group-the-types";
import { GROUP_COLOURS } from "@vote-on-proposals/13-serve-by-persona";
import { PROPOSAL_TYPES, TYPE_DEFAULTS } from "@vote-on-proposals/10-define-proposal-types";
import {
  GRID, ICONS, INK_DARK, INK_LIGHT, PIN, SAME_THING, UNKNOWN_ICON, alphaOf, badgeSpots, contrast, countText, drawnHeadPx, fit, iconOf, inkOn,
  pathCommands, pathPoints, pinDistance, pinPath,
} from "./56-design-the-pins";

/** Every type a visitor can place or propose, on any page: Exit 12N's catalogue (City Edit's types, the presets, the
 *  changes to what is there) and each area's own types, read from the area files themselves. */
function catalogue(): string[] {
  const ids = new Set<string>([...PROPOSAL_TYPES.map((t) => t.id), ...Object.keys(TYPE_DEFAULTS)]);
  const dir = new URL("../10-fetch-the-ground/areas/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    const area = JSON.parse(readFileSync(new URL(f, dir), "utf8")) as { types?: { id: string }[]; placeable?: string[] };
    for (const t of area.types ?? []) ids.add(t.id);
    for (const id of area.placeable ?? []) ids.add(id);
  }
  return [...ids].sort();
}

describe("an icon for every type", () => {
  const ids = catalogue();
  it("covers the whole catalogue: a type with no icon fails", () => {
    expect(ids.length).toBeGreaterThan(95);
    expect(ids.filter((id) => !ICONS[id])).toEqual([]);
  });
  it("draws nothing the catalogue does not have", () => {
    expect(Object.keys(ICONS).filter((id) => !ids.includes(id))).toEqual([]);
  });
  it("shares a drawing only between types that are the same thing", () => {
    const allowed = new Map<string, string>(SAME_THING.flatMap((g) => g.map((id) => [id, g[0]!] as [string, string])));
    const seen = new Map<string, string>();
    const shared: string[] = [];
    for (const id of ids) {
      const ic = ICONS[id]!, key = `${ic.d}|${ic.dots ?? ""}`, first = seen.get(key);
      if (first === undefined) { seen.set(key, id); continue; }
      if (!(allowed.get(id) && allowed.get(id) === allowed.get(first))) shared.push(`${id} = ${first}`);
    }
    expect(shared).toEqual([]);
    expect(ICONS["clay-tennis-court"]).toBe(ICONS["tennis-court"]);
  });
  it("keeps every drawing on the grid: each named point inside 2..22, so the 2-wide stroke stays inside 1..23", () => {
    const off: string[] = [];
    for (const id of ids) {
      const ic = ICONS[id]!;
      for (const [x, y] of pathPoints(ic.d)) if (x < 2 - 1e-6 || x > GRID - 2 + 1e-6 || y < 2 - 1e-6 || y > GRID - 2 + 1e-6) off.push(`${id} stroke at ${x},${y}`);
      for (const [x, y] of pathPoints(ic.dots ?? "")) if (x < 1 || x > GRID - 1 || y < 1 || y > GRID - 1) off.push(`${id} dot at ${x},${y}`);
    }
    expect(off).toEqual([]);
  });
  it("is one stroke and solid dots, nothing else: an icon has a path and at most a dots path", () => {
    for (const id of ids) expect(Object.keys(ICONS[id]!).sort().join()).toMatch(/^d(,dots)?$/);
  });
  it("gives a type no table knows a plain marker, never another type's picture", () => {
    expect(iconOf("a-type-retired-since")).toBe(UNKNOWN_ICON);
    expect(iconOf("add-bench")).toBe(ICONS["add-bench"]);
  });
});

describe("a path read and refitted", () => {
  it("reads relative and absolute commands to absolute points", () => {
    expect(pathCommands("M3 20h5v-5")).toEqual([{ c: "M", n: [3, 20] }, { c: "L", n: [8, 20] }, { c: "L", n: [8, 15] }]);
    expect(pathPoints("M2 2l4 0c1 1 2 2 3 3z")).toEqual([[2, 2], [6, 2], [7, 3], [8, 4], [9, 5]]);
  });
  it("gives a full circle its four sides", () => {
    const pts = pathPoints("M6 12a6 6 0 1 0 12 0a6 6 0 1 0 -12 0");
    expect(pts).toEqual(expect.arrayContaining([[12, 6], [12, 18], [18, 12], [6, 12]]));
  });
  it("draws a path smaller about a corner, keeping its shape", () => {
    expect(fit("M2 2L22 22", 0.5)).toBe("M2 2L12 12");
    expect(pathPoints(fit("M6 12a6 6 0 1 0 12 0", 0.5, 2, 2))).toEqual([[4, 7], [7, 10], [10, 7]]);
  });
});

describe("the ink on a pin", () => {
  it("is the dark or the light, whichever stands out more on the family's colour", () => {
    expect(inkOn("#ffffff")).toBe(INK_DARK);
    expect(inkOn("#0d0d0d")).toBe(INK_LIGHT);
    expect(inkOn("#dbd724")).toBe(INK_DARK); // Walking's yellow
    expect(inkOn("#2427db")).toBe(INK_LIGHT); // Art's blue
  });
  it("reads on every group in the key (a contrast of 4.5 or more)", () => {
    for (const [id, c] of [...Object.entries(GROUP_COLOURS), ["other", OTHER_COLOUR] as const]) {
      expect(contrast(c, inkOn(c)), `${id} ${c}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("the pin's shape", () => {
  it("is a head with a point: its outline starts at the point and closes", () => {
    expect(pinPath(32)).toMatch(/^M0 0L[\d.]+ -[\d.]+A16 16 0 1 0 -[\d.]+ -[\d.]+Z$/);
  });
  it("holds the head's centre, the head's edge and the point; not the air beside the point", () => {
    const D = 32, h = PIN.tipK * D;
    expect(pinDistance(0, -h, D)).toBeCloseTo(-16, 6); // the head's centre
    expect(pinDistance(16, -h, D)).toBeCloseTo(0, 6); // the head's side
    expect(pinDistance(0, -h - 16, D)).toBeCloseTo(0, 6); // its top
    expect(pinDistance(0, 0, D)).toBeCloseTo(0, 6); // the point
    expect(pinDistance(0, -4, D)).toBeLessThan(0); // just up the wedge
    expect(pinDistance(12, -2, D)).toBeGreaterThan(5); // beside the point
    expect(pinDistance(0, 6, D)).toBeCloseTo(6, 6); // under it
  });
  it("holds a 16 px icon in its smallest head", () => {
    expect(PIN.iconK * 23).toBeGreaterThanOrEqual(16);
  });
  it("tells its states by the pin: a selected one larger, a faint one smaller and see-through, never both", () => {
    expect(drawnHeadPx({ headPx: 32 })).toBe(32);
    expect(drawnHeadPx({ headPx: 32, selected: true })).toBe(40);
    expect(drawnHeadPx({ headPx: 32, strength: 0.3 })).toBeLessThan(32);
    expect(drawnHeadPx({ headPx: 32, strength: 0.3, selected: true })).toBe(40);
    expect(alphaOf({ strength: 1 })).toBe(1);
    expect(alphaOf({ strength: 0.3 })).toBeLessThan(0.7);
    expect(alphaOf({ strength: 0.3, selected: true })).toBe(1);
  });
  it("puts my vote at the head's upper left and a stack's count at its upper right", () => {
    const s = badgeSpots(32);
    expect(s.vote[0]).toBeLessThan(0); expect(s.count[0]).toBeGreaterThan(0);
    expect(s.vote[1]).toBe(s.count[1]);
    expect(s.vote[1]).toBeLessThan(-PIN.tipK * 32);
    expect(countText(7)).toBe("7"); expect(countText(104)).toBe("99+");
  });
});

describe("a row's pin (the panes' lists show a proposal as the map does)", () => {
  it("is the pin's round head, small: the family's colour, the type's icon in the ink that stands out on it", async () => {
    const { rowPinSvg, rowPin, iconOf, inkOn } = await import("./56-design-the-pins");
    const svg = rowPinSvg("add-bench", "#c0a030");
    expect(svg).toMatch(/^<svg class="row-pin" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#c0a030"\/>/);
    expect(svg).toContain(`stroke="${inkOn("#c0a030")}"`);
    expect(svg).toContain(`d="${iconOf("add-bench").d}"`);
    expect(svg).toMatch(/stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/);
    expect(svg.endsWith("</svg>")).toBe(true);
    // the type's own group colour, as the map's pin takes it
    expect(rowPin("dog-run")).toContain(`fill="${typeColor("dog-run")}"`);
    expect(rowPin("dog-run")).not.toBe(rowPin("add-crosswalk").replace(/d="[^"]*"/g, ""));
  });
  it("fills an icon's solid dots, and gives a type no table knows the plain marker", async () => {
    const { rowPinSvg, ICONS, UNKNOWN_ICON } = await import("./56-design-the-pins");
    const dotted = Object.keys(ICONS).find((k) => ICONS[k]!.dots)!;
    expect(rowPinSvg(dotted, "#336699")).toMatch(new RegExp(`<path d="[^"]+" fill="#(0d0d0d|ffffff)" stroke="none"/>`));
    expect(rowPinSvg("no-such-type", "#336699")).toContain(`d="${UNKNOWN_ICON.d}"`);
    expect(rowPinSvg("add-bench", '"><script>')).not.toContain("<script>");
  });
});
