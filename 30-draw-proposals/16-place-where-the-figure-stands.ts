// "Place here" (Eric, 11/21: "don't require location for it, just put it where the blue guy is"): the armed type goes
// where the blue figure stands on the map, which is the view's focus (20/73), whether or not the browser's location
// is allowed. The spot is made into the same Pick a tap on the ground makes, so the usual refusal outside the
// editable area, and the usual placing inside it, follow.
import type { Pick } from "@show-the-ground/00-show-the-ground";

type Tier = Pick["tier"];

/** What the ground tells of a local point: its latitude and longitude, its height, and the tier of the board it is on. */
export interface FigureGround {
  toLatLon(x: number, y: number): { lat: number; lon: number };
  heightAt(x: number, y: number): number;
  tierAt(x: number, y: number): Tier;
}

/** The spot where the figure stands (local metres), as the pick a tap there would be. */
export function pickWhereTheFigureStands(at: { x: number; y: number }, g: FigureGround): Pick {
  const { x, y } = at, tier = g.tierAt(x, y), ll = g.toLatLon(x, y);
  return { lat: ll.lat, lon: ll.lon, x, y, z: g.heightAt(x, y), tier, inRegion: tier < 2 };
}
