import { describe, expect, it } from "vitest";
import { FAMILIES, OTHER_FAMILY, familyColor, familyOf, hslHex, lightnessOf, resolveType, typeColor } from "./12-group-the-types";
import { CUSTOM_TYPE_ID, PROPOSAL_TYPES } from "./10-define-proposal-types";
import data from "./proposal-families.json";

/** The types a family pins to an exact colour (the courts to the map's courts, the sand to its buff). */
const PINNED = new Set((data.families as { colours?: Record<string, string> }[]).flatMap((f) => Object.keys(f.colours ?? {})));

/** Hue in degrees of a #rrggbb colour. */
function hueOf(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
const wheelGap = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

describe("proposal families", () => {
  it("puts every type in exactly one family, create-your-own in Other until it is resolved", () => {
    for (const t of PROPOSAL_TYPES) {
      if (t.id === CUSTOM_TYPE_ID) { expect(familyOf(t.id)).toBe(OTHER_FAMILY); continue; }
      expect(familyOf(t.id).id, t.id).not.toBe("other");
      expect(FAMILIES.filter((f) => f.typeIds.includes(t.id)).length).toBe(1);
    }
    // and no family lists a type that does not exist
    const ids = new Set(PROPOSAL_TYPES.map((t) => t.id));
    for (const f of FAMILIES) for (const id of f.typeIds) expect(ids.has(id), `${f.id}: ${id}`).toBe(true);
    expect(familyOf("no-such-type")).toBe(OTHER_FAMILY);
  });
  it("has the families 30° apart from the bike-lane green, each on its own slot, each with a placeable point type", () => {
    // the ten of 2026-10-24 and Park facilities (2026-11-01); the count is not fixed here so a worker may append one (12 slots on the wheel)
    expect(FAMILIES.map((f) => f.label)).toEqual(expect.arrayContaining(["Greening", "Sitting and gathering", "Play and sport", "Food and markets", "Walking", "Cycling", "Transit and traffic", "Art and culture", "Nature and water", "Access and safety", "Park facilities"]));
    expect(FAMILIES.length).toBeGreaterThanOrEqual(11);
    expect(FAMILIES.length).toBeLessThanOrEqual(12);
    const anchor = hueOf("#00a650");
    for (const f of FAMILIES) expect(((f.hue - Math.round(anchor)) % 30 + 30) % 30).toBe(0);
    expect(new Set(FAMILIES.map((f) => f.hue)).size).toBe(FAMILIES.length);
    for (const f of FAMILIES) expect(f.typeIds.some((id) => PROPOSAL_TYPES.find((t) => t.id === id)?.kind === "point"), f.id).toBe(true);
  });
  it("colours a type with its family's hue at its own lightness: one colour from afar, separate up close", () => {
    expect(typeColor("tennis-court")).toBe("#447eaf"); // pinned to the courts on the map
    expect(typeColor("basketball-court")).toBe("#af6745");
    expect(typeColor("pickleball-court")).toBe("#447eaf"); // the same blue as the real courts on the map
    expect(typeColor("mini-pitch")).toBe("#98b27c"); // the map's pitch green
    expect(PINNED.has("sand-volleyball-court")).toBe(true); // a sand buff, not the play hue
    expect(familyOf("tennis-court").id).toBe("play");
    expect(familyOf("pickleball-court").id).toBe("play");
    expect(familyOf("comfort-station").id).toBe("park");
    for (const f of FAMILIES) {
      for (const id of f.typeIds) if (!PINNED.has(id)) expect(wheelGap(hueOf(typeColor(id)), f.hue), id).toBeLessThan(2);
      const ls = f.typeIds.map(lightnessOf);
      expect(new Set(ls).size).toBe(ls.length);
      for (const l of ls) { expect(l).toBeGreaterThanOrEqual(0.34); expect(l).toBeLessThanOrEqual(0.66); }
    }
    expect(familyOf("add-tree").id).toBe("greening");
    expect(familyOf("add-bike-lane").id).toBe("cycling");
    expect(familyOf("add-bus-shelter").id).toBe("traffic");
    expect(typeColor(CUSTOM_TYPE_ID)).toMatch(/^#([0-9a-f]{2})\1\1$/); // grey
    expect(familyColor("cycling")).toBe(hslHex(149, 0.72, 0.5));
    expect(hslHex(0, 1, 0.5)).toBe("#ff0000");
    expect(hslHex(120, 1, 0.25)).toBe("#008000");
  });
  it("asks the API to resolve a name and checks the answer's shape", async () => {
    const calls: { url: string; body: string }[] = [];
    const fake = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body) });
      return new Response(JSON.stringify({ typeId: "add-planter-boxes", familyId: "greening", confidence: 0.8, by: "fallback", route: false }), { status: 200 });
    }) as typeof fetch;
    const r = await resolveType("/api", "Reading garden", "", "point", fake);
    expect(r).toEqual({ typeId: "add-planter-boxes", familyId: "greening", confidence: 0.8, by: "fallback", route: false });
    expect(calls[0]!.url).toBe("/api/resolve-type");
    expect(JSON.parse(calls[0]!.body)).toEqual({ label: "Reading garden", note: "", kind: "point" });
    const failing = (async () => new Response("no", { status: 500 })) as typeof fetch;
    await expect(resolveType("/api", "x", "", "point", failing)).rejects.toThrow(/HTTP 500/);
  });
});
