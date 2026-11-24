// Which neighbour each kind of proposal helps (Eric, 2026-11-23: "recolor Exit 12N: group by type of neighbourhood person it
// helps instead of object type; the Add menu grouped the same way"). The data is personas.json (v1: 51 personas in six groups,
// every kind mapped to its personas, the first its primary one; its `source` and `version` say where it came from) and, for
// the site, personas-exit12n.json (the picker's file: which personas the site has; an area with no file of its own, Riverside,
// has them all). A kind's
// persona for a site is the first of its list the site has, and Walker last; its group is that persona's group, and the
// group's colour is the kind's colour on the map, the pins, the key and the Add menu's swatches. Pure and area-neutral:
// another area (the Harlem Esplanade) makes its own `makeServing` from its own site file.
// "Unhoused neighbour" is flagged sensitive: never a kind's persona, never in a menu or the key, until Eric says otherwise.
import library from "./personas.json";
import site from "./personas-exit12n.json";
import harlem from "./personas-harlem-esplanade.json";
import { AREA_KEY } from "@show-the-ground/12-know-the-area";

export interface Persona { id: string; name: string; group: string; kinds: string[]; sensitive?: boolean }
export interface Group { id: string; label: string; colour: string }
interface Library { groups: { id: string; label: string }[]; personas: Persona[]; kinds: Record<string, { personas: string[] }> }
/** What a site file says of the personas: the picker's contract (`applies`), nothing else read. */
export interface SiteFile { personas: { id: string; applies: boolean }[] }

/** The six group colours: the Okabe-Ito set, picked for colour-blind eyes (the test measures the six against protan,
 *  deutan and tritan eyes), all on the dark ground, none near the suggestions' amber, the easement's cyan or white. */
export const GROUP_COLOURS: Record<string, string> = {
  "getting-around": "#0072b2", // blue
  "daily-regulars": "#d55e00", // vermillion (the results page draws these neighbours in reds)
  "players": "#cc79a7", // reddish purple (the results page: purples)
  "gathering": "#f0e442", // yellow
  "nature-and-water": "#009e73", // bluish green
  "heat-and-rain": "#56b4e9", // sky blue
};
/** The colour of a group the data has but this table does not (a later version's): neutral grey, never a wrong hue. */
const UNKNOWN_COLOUR = "#9e9e9e";
/** The persona a kind falls to last. */
const LAST_RESORT = "walker";

export interface Serving {
  /** The groups, in the data's order. */
  groups: Group[];
  /** The persona that serves a kind at this site; null for a kind the data does not know. */
  personaOf(kindId: string): Persona | null;
  groupOf(kindId: string): Group | null;
  colourOf(kindId: string): string | null;
  /** Every persona that may be shown (the sensitive one never), in the data's order, the site's or not. */
  personas: Persona[];
  /** A group's personas the site has, in the data's order; the sensitive one never. */
  personasIn(groupId: string): Persona[];
  /** The personas whose name holds the query (case aside), whether or not the site has them; the sensitive one never. */
  personasMatching(query: string): Persona[];
}

export function makeServing(lib: Library, siteFile: SiteFile | null): Serving {
  const groups: Group[] = lib.groups.map((g) => ({ id: g.id, label: g.label, colour: GROUP_COLOURS[g.id] ?? UNKNOWN_COLOUR }));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const byId = new Map(lib.personas.map((p) => [p.id, p]));
  const has = new Set(siteFile ? siteFile.personas.filter((p) => p.applies).map((p) => p.id) : lib.personas.map((p) => p.id));
  const shown = (p: Persona | undefined): p is Persona => !!p && !p.sensitive && has.has(p.id);
  function personaOf(kindId: string): Persona | null {
    const k = lib.kinds[kindId];
    if (!k) return null;
    return k.personas.map((id) => byId.get(id)).find(shown) ?? byId.get(LAST_RESORT) ?? null;
  }
  const groupOf = (kindId: string): Group | null => { const p = personaOf(kindId); return p ? groupById.get(p.group) ?? null : null; };
  return {
    groups, personaOf, groupOf,
    personas: lib.personas.filter((p) => !p.sensitive),
    colourOf: (kindId) => groupOf(kindId)?.colour ?? null,
    personasIn: (groupId) => lib.personas.filter((p) => p.group === groupId && shown(p)),
    personasMatching: (query) => {
      const q = query.trim().toLowerCase();
      return q ? lib.personas.filter((p) => !p.sensitive && p.name.toLowerCase().includes(q)) : [];
    },
  };
}

/** The serving of an area (its key as 20-show-the-ground/12-know-the-area.ts has it): Exit 12N's (the empty key) reads the picker's
 *  file; an area without one has every persona. Another area adds its file to this table. */
export function servingForArea(areaKey: string): Serving {
  const siteFiles: Record<string, SiteFile> = { "": site as SiteFile, "harlem-esplanade": harlem as SiteFile };
  return makeServing(library as unknown as Library, siteFiles[areaKey] ?? null);
}

/** This page's: personas.json read through its area's site file. */
export const serving: Serving = servingForArea(AREA_KEY);
