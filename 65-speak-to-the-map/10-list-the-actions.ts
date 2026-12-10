// What a spoken line may make the map do: a closed list of actions, each one choice for the shared decision endpoint
// (POST /api/decide, 40-vote-on-proposals/51-decide-cheaply.py), and the answer read back into one action. Proposals are
// offered by name (the most voted of each name), places by the camera's named views, proposal types by what people
// call them (proposal-families.json's synonyms). A vote or a new proposal writes, so it is said back for a tap first.
import families from "@vote-on-proposals/proposal-families.json";
import { PLACE_PRESETS, CUSTOM_TYPE_ID, MENU_PATHS, nameOf } from "@vote-on-proposals/10-define-proposal-types";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

/** One option for POST /api/decide. */
export interface DecideChoice { id: string; label: string; description?: string; keywords?: string[] }

export type LayerSwitch = "trees" | "buildings" | "both";
export type VoiceAction =
  | { kind: "go-proposal"; id: string; name: string }
  | { kind: "go-place"; view: string; name: string }
  | { kind: "top" }
  | { kind: "first-view" }
  | { kind: "vote"; dir: 1 | -1; id?: string }
  | { kind: "layer"; layer: LayerSwitch; on: boolean }
  | { kind: "add"; typeId: string; name: string; /** A create-your-own's name as saved ("Fence"); `name` is how a line says it. */ label?: string };

/** The places a visitor may ask for by the camera's named views, for Exit 12N (20-show-the-ground names them); an area
 *  offers only its whole map, and every other place comes from its voice index (50-build-the-voice-index.py). */
export const PLACES: { view: string; name: string; keywords: string[] }[] = [
  { view: "ramp", name: "the ramp", keywords: ["the ramp", "off ramp", "exit ramp", "exit 12", "exit twelve", "the exit"] },
  { view: "viaduct", name: "the viaduct", keywords: ["viaduct", "riverside drive viaduct", "under the bridge", "the overpass"] },
  { view: "park", name: "Riverside Park", keywords: ["riverside park", "the park"] },
  { view: "campus", name: "Columbia", keywords: ["columbia", "the campus", "manhattanville", "the university"] },
  { view: "overview", name: "the whole map", keywords: ["the whole map", "zoom out", "overview", "everything", "the whole area"] },
];

/** How many proposal names are offered (most voted first): with the types and the fixed actions, well inside the 254 choices the endpoint takes. */
export const MAX_PROPOSALS = 60;

const FIXED: (DecideChoice & { action: VoiceAction })[] = [
  { id: "top", label: "Open the top proposals", description: "Show the list of the most voted proposals.", keywords: ["top proposals", "most popular", "best ideas", "most voted", "the list", "what are people voting for", "top ten", "the ranking"], action: { kind: "top" } },
  { id: "first-view", label: "Go back to the first view", description: "Return the camera to where the map opened, at the north end of the ramp.", keywords: ["go back", "start over", "first view", "reset the view", "back to the start", "where i started", "home view", "reset", "back to the beginning", "take me home", "start again"], action: { kind: "first-view" } },
  { id: "vote-up", label: "Vote for the open proposal", description: "Say yes to the proposal on screen: a plus.", keywords: ["i like this", "i like it", "i love this", "love it", "vote for it", "vote yes", "upvote", "plus one", "thumbs up", "yes", "support this", "good idea", "great idea", "i want this", "vote for this"], action: { kind: "vote", dir: 1 } },
  { id: "vote-down", label: "Vote against the open proposal", description: "Say no to the proposal on screen: a minus.", keywords: ["i dont like this", "i dont like it", "i hate this", "vote against", "vote no", "downvote", "minus one", "thumbs down", "no", "bad idea", "terrible idea", "i dont want this", "against it"], action: { kind: "vote", dir: -1 } },
  { id: "hide-trees", label: "Hide the trees", description: "Turn the trees off.", keywords: ["hide the trees", "trees off", "turn off the trees", "turn the trees off", "no trees", "without trees", "get rid of the trees"], action: { kind: "layer", layer: "trees", on: false } },
  { id: "show-trees", label: "Show the trees", description: "Turn the trees back on.", keywords: ["show the trees", "trees on", "turn on the trees", "turn the trees on", "bring back the trees", "trees back"], action: { kind: "layer", layer: "trees", on: true } },
  { id: "hide-buildings", label: "Hide the buildings", description: "Turn the buildings off.", keywords: ["hide the buildings", "buildings off", "turn off the buildings", "turn the buildings off", "no buildings", "without buildings", "get rid of the buildings"], action: { kind: "layer", layer: "buildings", on: false } },
  { id: "show-buildings", label: "Show the buildings", description: "Turn the buildings back on.", keywords: ["show the buildings", "buildings on", "turn on the buildings", "turn the buildings on", "bring back the buildings", "buildings back"], action: { kind: "layer", layer: "buildings", on: true } },
  { id: "hide-both", label: "Hide the trees and buildings", description: "Turn both the trees and the buildings off, to see the ground.", keywords: ["hide the trees and buildings", "hide the trees and the buildings", "hide the buildings and trees", "just the ground", "bare ground", "hide everything"], action: { kind: "layer", layer: "both", on: false } },
  { id: "show-both", label: "Show the trees and buildings", description: "Turn both the trees and the buildings back on.", keywords: ["show the trees and buildings", "show the trees and the buildings", "show the buildings and trees", "bring everything back", "show everything"], action: { kind: "layer", layer: "both", on: true } },
];

const SYNONYMS: ReadonlyMap<string, string[]> = new Map(
  (families as unknown as { families: { types: Record<string, string[]> }[] }).families.flatMap((f) => Object.entries(f.types)),
);

/** A type's or a proposal's name as people say it: "Add bench" is "bench". */
export function spoken(name: string): string {
  return name.replace(/^add\s+/i, "").trim();
}

/** How many of a type's synonyms the free local match knows by name (three verbs and "here" each, with the type's own name, which also has "new": 21 of the endpoint's 24 keywords). */
export const ADDABLE_SYNONYMS = 4;

/** Voice offers both drawing kinds on Exit 12N; a restricted area's menu remains authoritative. */
export const ADDABLE_TYPES = [...PLACE_PRESETS, ...MENU_PATHS];   // the Add menu's types: on Exit 12N Tactical, its tactical ones only (40/14)

/** Every name a type goes by (its label, "Add bench" as "bench", and its synonyms), for telling a line that says only the
 *  type from one that says more (the note, 22). */
export function namesOf(typeId: string): string[] {
  const t = ADDABLE_TYPES.find((p) => p.id === typeId);
  return [...new Set([spoken(t?.label ?? typeId.replace(/-/g, " ")), ...(typeId === "add-bike-lane" ? ["bike path", "cycle path"] : []), ...(SYNONYMS.get(typeId) ?? [])])];
}

/** The names the free local match knows a type by: its own, then its first synonyms. */
export function addableNames(typeId: string, name: string): string[] {
  return [name, ...(typeId === "add-bike-lane" ? ["bike path", "cycle path"] : []), ...(SYNONYMS.get(typeId) ?? []).filter((w) => w.toLowerCase() !== name.toLowerCase()).slice(0, ADDABLE_SYNONYMS)].slice(0, ADDABLE_SYNONYMS + 1);
}

/** Every proposal's net votes. */
function score(s: Submission): number {
  return s.votes.reduce((n, v) => n + v.dir, 0);
}

export interface ActionList {
  choices: DecideChoice[];
  /** The action a choice id stands for (undefined for an id not on the list). */
  actionOf(id: string): VoiceAction | undefined;
}

/** The choices for one utterance: the fixed actions, the places, the proposals by name (the most voted of each, up to
 *  MAX_PROPOSALS names) and every placeable type. Stable for the same drawings, so the endpoint's cache keeps working. */
/** An area's places: its whole map (the `whole` view), when it names one. */
export function placesFor(areaViews: readonly string[] | null): typeof PLACES {
  if (!areaViews) return PLACES;
  return areaViews.includes("whole") ? [{ view: "whole", name: "the whole map", keywords: ["the whole map", "zoom out", "overview", "the whole park", "everything", "the full map", "the entire park", "zoom all the way out"] }] : [];
}

export function listTheActions(submissions: readonly Submission[], places: typeof PLACES = PLACES): ActionList {
  const byId = new Map<string, VoiceAction>();
  const choices: DecideChoice[] = [];
  const add = (c: DecideChoice, a: VoiceAction) => { choices.push(c); byId.set(c.id, a); };
  for (const { action, ...c } of FIXED) add(c, action);
  for (const p of places) add({ id: `place:${p.view}`, label: `Show me ${p.name}`, description: `Fly the camera to ${p.name}.`, keywords: p.keywords }, { kind: "go-place", view: p.view, name: p.name });
  const best = new Map<string, Submission>();
  for (const s of [...submissions].sort((a, b) => score(b) - score(a) || a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
    const name = spoken(nameOf(s)).toLowerCase();
    if (name && !best.has(name)) best.set(name, s);
  }
  // the most voted names, offered in name order: a vote that reorders them leaves the list (and the endpoint's cache key) as it was
  const offered = [...best.values()].slice(0, MAX_PROPOSALS).sort((a, b) => spoken(nameOf(a)).localeCompare(spoken(nameOf(b))) || a.id.localeCompare(b.id));
  for (const s of offered) {
    const name = spoken(nameOf(s));
    const syn = (SYNONYMS.get(s.typeId) ?? []).filter((w) => w.toLowerCase() !== name.toLowerCase()).slice(0, 12);
    add({ id: `go:${s.id}`, label: `Show me ${name}`, description: `Find the existing proposal ${name} already on the map and fly there (show me, where is, take me to).`, keywords: [name, ...syn] },
      { kind: "go-proposal", id: s.id, name });
  }
  for (const t of ADDABLE_TYPES) {
    if (t.id === CUSTOM_TYPE_ID) continue;
    const name = spoken(t.label);
    // a type's own name and its first four synonyms are addable with the verbs people use ("add a bike rack", "put a trash
    // can", "place a fountain"): the endpoint takes 24 keywords at most. The rest of the names go to the model, as ever.
    add({ id: `add:${t.id}`, label: `Put a new ${name} here`, description: `Create a new proposal for one more ${name} at this spot (add, put, build, I want one here): ${t.description}`.slice(0, 300),
      keywords: [...addableNames(t.id, name).flatMap((w) => [`add ${w}`, `put ${w}`, `place ${w}`, `${w} here`]), `new ${name}`] },
      { kind: "add", typeId: t.id, name });
  }
  return { choices, actionOf: (id) => byId.get(id) };
}

/** Whether an action writes (a vote, a new proposal): those are said back and wait for a tap. */
export function writes(a: VoiceAction): boolean {
  return a.kind === "vote" || a.kind === "add";
}

/** The one line said back for an action (`openName` is the proposal on screen, for a vote). */
export function sayBack(a: VoiceAction, openName: string | null): string {
  switch (a.kind) {
    case "go-proposal": return `Going to ${a.name}`;
    case "go-place": return `Going to ${a.name}`;
    case "top": return "Top proposals";
    case "first-view": return "Back to the first view";
    case "layer": return `${a.on ? "Showing" : "Hiding"} the ${a.layer === "both" ? "trees and buildings" : a.layer}`;
    case "vote": return openName ? `Vote ${a.dir > 0 ? "+" : "−"} on ${openName}?` : "Open a proposal first, then vote";
    case "add": return `Put a new ${a.name} here?`;
  }
}
