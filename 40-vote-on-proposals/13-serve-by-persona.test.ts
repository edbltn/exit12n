import { describe, expect, it } from "vitest";
import { PROPOSAL_TYPES } from "./10-define-proposal-types";
import { GROUP_COLOURS, makeServing, serving, servingForArea } from "./13-serve-by-persona";
import site from "./personas-exit12n.json";
import library from "./personas.json";

const hexLin = (h: string) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const mul = (m: number[][], v: number[]) => m.map((r) => r[0]! * v[0]! + r[1]! * v[1]! + r[2]! * v[2]!);
const lab = (l: number[]) => {
  const [x, y, z] = mul([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]], l) as [number, number, number];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const fx = f(x / 0.95047), fy = f(y), fz = f(z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};
/** Machado, Oliveira and Fernandes (2009), severity 1: how a colour looks without one cone. */
const BLINDNESS: Record<string, number[][]> = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
const seen = (hex: string, how: string | null) => lab(how ? mul(BLINDNESS[how]!, hexLin(hex)).map((v) => Math.min(1, Math.max(0, v))) : hexLin(hex));
const apart = (a: string, b: string, how: string | null) => Math.hypot(...seen(a, how).map((v, i) => v - seen(b, how)[i]!) as [number, number, number]);
const lum = (hex: string) => { const [r, g, b] = hexLin(hex) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe("the persona data", () => {
  it("says where it came from and which version it is", () => {
    expect(library.version).toBe("v1");
    expect(library.source).toMatch(/personas-v1\.json/);
  });
  it("gives every proposal type of the page a persona and a group", () => {
    for (const t of PROPOSAL_TYPES) {
      expect(serving.personaOf(t.id), t.id).not.toBeNull();
      expect(serving.groupOf(t.id), t.id).not.toBeNull();
    }
  });
  it("has six groups, each with its own colour", () => {
    expect(serving.groups.map((g) => g.id)).toEqual(["getting-around", "daily-regulars", "players", "gathering", "nature-and-water", "heat-and-rain"]);
    expect(new Set(serving.groups.map((g) => g.colour)).size).toBe(6);
    for (const g of serving.groups) expect(g.colour).toBe(GROUP_COLOURS[g.id]);
  });
});

describe("the six colours", () => {
  const cols = Object.values(GROUP_COLOURS);
  it("tell each other apart for the three kinds of colour-blind eye as well as the usual one", () => {
    for (const how of [null, "protan", "deutan", "tritan"]) {
      for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) expect(apart(cols[i]!, cols[j]!, how), `${how} ${cols[i]} ${cols[j]}`).toBeGreaterThan(15);
    }
  });
  it("stand out on the dark ground", () => {
    for (const c of cols) expect(contrast(c, "#2a2d31"), c).toBeGreaterThan(2.5);
  });
  it("keep clear of the colours that mean something else (the suggestions' amber, the easement's cyan, white and the hatch grey)", () => {
    for (const c of cols) for (const other of ["#E0A23A", "#00c4d4", "#ffffff"]) expect(apart(c, other, null), `${c} ${other}`).toBeGreaterThan(18);
  });
});

describe("the site's personas (the picker's file for Exit 12N)", () => {
  it("serves a kind by the first persona the picker chose, Walker last", () => {
    const chosen = new Set(site.personas.filter((p) => p.applies).map((p) => p.id));
    expect(chosen.has("outdoor-gym-regular")).toBe(false);
    expect(chosen.has("flood-neighbour")).toBe(false);
    expect(serving.personaOf("ring-trek")?.id).toBe("climber"); // Outdoor gym regular is not chosen: the next, Climber
    expect(serving.personaOf("fitness-station")?.id).toBe("runner"); // Outdoor gym regular, Runner, Climber
    expect(serving.personaOf("rain-garden")?.id).toBe("gardener"); // the street that floods is not chosen
    expect(serving.personaOf("add-tactile-paving")?.id).toBe("walker"); // its only persona is not chosen: Walker, last
    expect(serving.groupOf("add-tactile-paving")?.id).toBe("getting-around");
    for (const id of Object.keys(library.kinds)) { const p = serving.personaOf(id)!; expect(p.id === "walker" || chosen.has(p.id), id).toBe(true); }
  });
  it("keeps the unhoused neighbour out even where a site file says it applies", () => {
    const all = makeServing(library, { personas: library.personas.map((p) => ({ id: p.id, applies: true })) });
    expect(all.personasIn("daily-regulars").map((p) => p.id)).not.toContain("unhoused-neighbour");
    expect(all.personaOf("comfort-station")?.id).not.toBe("unhoused-neighbour");
    expect(all.personas.map((p) => p.id)).not.toContain("unhoused-neighbour");
  });
  it("gives another area no file of Exit 12N's: all its personas apply", () => {
    expect(servingForArea("").personaOf("ring-trek")?.id).toBe("climber");
    expect(servingForArea("riverside-85-120").personaOf("ring-trek")?.id).toBe("outdoor-gym-regular");
    expect(servingForArea("riverside-85-120").personaOf("ponding-after-rain")?.id).toBe("flood-neighbour");
    expect(servingForArea("riverside-85-120").personaOf("sinkhole")?.id).toBe("walker");
    // Harlem reads its own site file: the picker's, with the personas of the kinds Eric named turned on
    expect(servingForArea("harlem-esplanade").personaOf("kayak-launch")?.id).toBe("paddler");
    expect(servingForArea("harlem-esplanade").personaOf("fishing-spot")?.id).toBe("angler");
    expect(servingForArea("harlem-esplanade").personaOf("fitness-station")?.id).toBe("outdoor-gym-regular");
    expect(servingForArea("harlem-esplanade").personasIn("players").some((p) => p.id === "group-exerciser")).toBe(false); // the picker's off stays off
  });
});

describe("which persona serves a kind, for a site", () => {
  it("is the first of the kind's personas", () => {
    expect(serving.personaOf("dog-run")?.id).toBe("dog-walker");
    expect(serving.groupOf("dog-run")?.id).toBe("daily-regulars");
    expect(serving.personaOf("climbing-boulder")?.id).toBe("climber");
    expect(serving.personaOf("add-protected-bike-lane")?.id).toBe("cyclist");
  });
  it("falls to the next persona the site has when the first is not chosen, and to Walker last", () => {
    const only = (...ids: string[]) => makeServing(library, { personas: library.personas.map((p) => ({ id: p.id, applies: ids.includes(p.id) })) });
    // Add tree: Tree steward, Heat-wave shade seeker, Walker
    expect(only("shade-seeker", "walker").personaOf("add-tree")?.id).toBe("shade-seeker");
    expect(only("walker").personaOf("add-tree")?.id).toBe("walker");
    expect(only("cyclist").personaOf("add-tree")?.id).toBe("walker"); // none of its own: Walker, last
    expect(only("shade-seeker").groupOf("add-tree")?.id).toBe("heat-and-rain");
  });
  it("never serves a kind with the unhoused neighbour, who stays out of the menus and the key", () => {
    for (const id of Object.keys(library.kinds)) expect(serving.personaOf(id)?.id, id).not.toBe("unhoused-neighbour");
    expect(serving.personasIn("daily-regulars").map((p) => p.id)).not.toContain("unhoused-neighbour");
    expect(serving.personasMatching("unhoused")).toEqual([]);
  });
  it("is nothing for a kind the data does not know", () => {
    expect(serving.personaOf("no-such-kind")).toBeNull();
    expect(serving.groupOf("no-such-kind")).toBeNull();
    expect(serving.colourOf("no-such-kind")).toBeNull();
  });
  it("lists a group's personas the site has, in the data's order", () => {
    expect(servingForArea("riverside-85-120").personasIn("players").map((p) => p.name).slice(0, 3)).toEqual(["Climber", "Outdoor gym regular", "Basketball player"]);
    expect(serving.personasIn("players").map((p) => p.name).slice(0, 2)).toEqual(["Climber", "Basketball player"]); // the picker did not choose the Outdoor gym regular
    expect(makeServing(library, { personas: [{ id: "climber", applies: true }] }).personasIn("players").map((p) => p.id)).toEqual(["climber"]);
  });
});

describe("finding personas by name", () => {
  it("matches a name or a part of one, whatever the case", () => {
    expect(serving.personasMatching("dog").map((p) => p.id)).toEqual(["dog-walker"]);
    expect(serving.personasMatching("CYCL").map((p) => p.id)).toEqual(["cyclist"]);
    expect(serving.personasMatching("")).toEqual([]);
  });
  it("lists every kind a persona serves, not only the ones it is first for", () => {
    const dog = serving.personasMatching("dog")[0]!;
    expect(dog.kinds).toEqual(expect.arrayContaining(["dog-run", "lawn", "drinking-fountain"]));
  });
});
