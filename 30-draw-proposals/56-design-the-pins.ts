// The pins' look (Eric, 2026-11-21: "The circles for zoomed out proposals look a bit ugly ... use icons for each ... not
// a black background circle. something a bit more aesthetic, and more like a pin"): one icon for every type a visitor can
// place or propose, drawn as one set, and the pin that carries it. Nothing here knows the map: 57 says where a pin
// stands and how big; this module says what it looks like, on any 2D canvas (the map's overlay, and the sheet that
// check-it-works/92-print-the-pin-sheet.mjs prints from these same functions).
//
// The set's rules. A 24 px grid with the ink inside 1..23. One stroke, 2 units wide, round caps and round joins, so a
// corner is the stroke's own radius and nothing else is rounded. No fills but small solid dots (a head, a lamp, a ball).
// A drawing is the thing itself from the side or from above (the one letter is parking's P, which is the sign itself).
// Original drawings, in this set's own hand:
// no path is taken from an icon library. Inline paths, no request, no font.

import { typeColor } from "@vote-on-proposals/12-group-the-types";

/** One icon: its strokes (an SVG path, stroked 2 wide) and its solid dots (a path, filled), on the 24 px grid. */
export interface Icon { d: string; dots?: string }

/** The grid's side, and the one stroke. */
export const GRID = 24;
export const STROKE = 2;

/** A full circle as a path. */
const o = (cx: number, cy: number, r: number): string => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const icon = (d: string, dots?: string): Icon => (dots ? { d, dots } : { d });

/** A path's commands, absolute: each a letter and its numbers (an arc keeps its radii, turn and flags, then its end). */
export function pathCommands(d: string): { c: string; n: number[] }[] {
  const out: { c: string; n: number[] }[] = [];
  const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const m of d.matchAll(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi)) {
    const letter = m[1]!, C = letter.toUpperCase(), rel = letter !== C;
    const nums = (m[2]!.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
    const per = ARGS[C]!;
    if (C === "Z") { out.push({ c: "Z", n: [] }); x = sx; y = sy; continue; }
    if (per === 0 || nums.length % per !== 0 || !nums.length) throw new Error(`a path command ${letter} with ${nums.length} numbers: ${d}`);
    for (let i = 0; i < nums.length; i += per) {
      const a = nums.slice(i, i + per);
      // a move's further pairs are lines
      const c = C === "M" && i > 0 ? "L" : C;
      if (c === "H") { x = rel ? x + a[0]! : a[0]!; out.push({ c: "L", n: [x, y] }); continue; }
      if (c === "V") { y = rel ? y + a[0]! : a[0]!; out.push({ c: "L", n: [x, y] }); continue; }
      if (c === "A") {
        const ex = rel ? x + a[5]! : a[5]!, ey = rel ? y + a[6]! : a[6]!;
        out.push({ c: "A", n: [a[0]!, a[1]!, a[2]!, a[3]!, a[4]!, ex, ey] }); x = ex; y = ey; continue;
      }
      const abs = a.map((v, k) => (rel ? v + (k % 2 === 0 ? x : y) : v));
      out.push({ c, n: abs });
      x = abs[abs.length - 2]!; y = abs[abs.length - 1]!;
      if (c === "M") { sx = x; sy = y; }
    }
  }
  return out;
}

const fmt = (v: number): string => String(Math.round(v * 100) / 100);
/** A path drawn smaller (or larger) about a point: its geometry only, the stroke stays the set's. */
export function fit(d: string, scale: number, aboutX = 2, aboutY = 2): string {
  return pathCommands(d).map(({ c, n }) => {
    if (c === "Z") return "Z";
    if (c === "A") return `A${fmt(n[0]! * scale)} ${fmt(n[1]! * scale)} ${n[2]} ${n[3]} ${n[4]} ${fmt(aboutX + (n[5]! - aboutX) * scale)} ${fmt(aboutY + (n[6]! - aboutY) * scale)}`;
    return c + n.map((v, k) => fmt(k % 2 === 0 ? aboutX + (v - aboutX) * scale : aboutY + (v - aboutY) * scale)).join(" ");
  }).join("");
}

/** The points a path names (its ends and its curves' handles), to hold a drawing to the grid. An arc gives its end, and
 *  a half circle the side it bulges to (so a full circle made of two gives its four sides). */
export function pathPoints(d: string): [number, number][] {
  const out: [number, number][] = [];
  let x = 0, y = 0;
  for (const { c, n } of pathCommands(d)) {
    if (c === "Z") continue;
    if (c === "A") {
      const [rx, ry, , , sweep, ex, ey] = n as [number, number, number, number, number, number, number];
      // a half circle (its ends a diameter apart): the side it bulges to, by its sweep
      if (rx === ry && Math.abs(Math.hypot(ex - x, ey - y) - 2 * rx) < 1e-6) {
        const mx = (x + ex) / 2, my = (y + ey) / 2, ux = (ey - y) / (2 * rx), uy = -(ex - x) / (2 * rx), side = sweep ? 1 : -1;
        out.push([mx + side * ux * rx, my + side * uy * rx]);
      }
      out.push([ex, ey]); x = ex; y = ey; continue;
    }
    for (let k = 0; k < n.length; k += 2) out.push([n[k]!, n[k + 1]!]);
    x = n[n.length - 2]!; y = n[n.length - 1]!;
  }
  return out;
}

// ── the drawings ──────────────────────────────────────────────────────────────────────────────────────────────────
const BIKE = `${o(6, 16, 4)}${o(18, 16, 4)}M6 16l4-7h6l2 7M10 9l2 7l4-7M16 9l-.8-3h3M8.5 7h3`;
const ROAD = "M8 3L3 21M16 3l5 18M12 4v3M12 10.5v3M12 17v3";
const PATH = "M6 19C6 11 18 13 18 5";
const PATH_DOTS = `${o(6, 19, 2.3)}${o(18, 5, 2.3)}`;
const SLIDE = "M4 21V5M9 21V5M4 10h5M4 15h5M9 6c3 0 4 3 5 7s3 7 7 7";
const PLAZA = "M3 7V3h4M17 3h4v4M21 17v4h-4M7 21H3v-4M12 10v5M12 15l-2.5 4.5M12 15l2.5 4.5M9 12h6";
const PLAZA_DOTS = o(12, 6.5, 1.8);
const TREE = `${o(12, 9, 6)}M12 21v-9`;
const COURT = "M3 5h18v14H3zM12 5v14";
const BUILDING = "M4 21V4h8v17M12 10h8v11M2 21h20M7 8h2M7 12h2M7 16h2M15 14h2M15 17.5h2";
const TOILET = "M4 3h5v9H4zM4 12h12c0 3.5-2.7 6-6 6s-6-2.5-6-6zM8 18v3h4.5v-3";
const PLUS = "M19 3v6M16 6h6";

/** A change to what is there: the thing drawn small in the upper left, and what happens to it in the lower right
 *  (a cross: taken away; an arrow: moved). */
const SMALL = 0.72;
const removed = (d: string, dots?: string): Icon => icon(`${fit(d, SMALL)}M16 16l5 5M21 16l-5 5`, dots ? fit(dots, SMALL) : undefined);
const moved = (d: string, dots?: string): Icon => icon(`${fit(d, SMALL)}M13.5 19h8M18.5 16l3 3l-3 3`, dots ? fit(dots, SMALL) : undefined);

const TENNIS = icon(`${o(12, 12, 9)}M6 5.5c3.5 3.5 3.5 9.5 0 13M18 5.5c-3.5 3.5-3.5 9.5 0 13`);

/** Every type's icon, by type id: City Edit's NYC types, Exit 12N's presets, the changes to what is there, and each
 *  area's own types (Riverside's reports). A type missing here fails the test beside this file. */
export const ICONS: Readonly<Record<string, Icon>> = {
  // greening
  "add-tree": icon(`${o(12, 9, 6)}M12 21v-9M12 16l3-3`),
  "add-planter-boxes": icon("M4 14h16l-2 7H6zM12 14V8M12 10c0-3 2-5 6-5c0 3-2 5-6 5M12 12c0-3-2-4-6-4c0 3 2 4 6 4"),
  "add-tree-lined-street": icon(`${o(6.5, 8.5, 4)}${o(17.5, 8.5, 4)}M6.5 12.5V20M17.5 12.5V20M2 20h20`),
  "community-garden": icon("M3 15h18v5H3zM7 15v-3M7 12l-2-2M7 12l2-2M12 15V9M12 9L9.5 6.5M12 9l2.5-2.5M17 15v-3M17 12l-2-2M17 12l2-2"),
  lawn: icon("M3 20h18M4 20l2-8l2.5 8L11 8l2.5 12L16 10l2.5 10L20 14l1 6"),
  // food and markets
  "food-truck": icon(`M5 17H2V6h13v11H9M15 10h4l3 3v4h-3M5 9h7v4H5z${o(7, 18, 2)}${o(17, 18, 2)}`),
  "market-stalls": icon("M4 4h16l2 5H2zM9 4L8 9M15 4l1 5M4 9v12M20 9v12M4 15h16"),
  "barbecue-area": icon("M4 10h16a8 8 0 0 1-16 0zM9 17l-2 4M15 17l2 4M9 3c-1.5 1.5 1.5 2.5 0 4M15 3c-1.5 1.5 1.5 2.5 0 4"),
  "cafe-kiosk": icon("M4 9h12v4a6 6 0 0 1-12 0zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M12 3v3"),
  // walking
  "add-a-path": icon(PATH, PATH_DOTS),
  "add-stairs": icon("M3 20h5v-5h5v-5h5V5h3"),
  boardwalk: icon("M2 7h20v6H2zM7 7v6M12 7v6M17 7v6M5 13v4M19 13v4M2 20c2-1.5 3.5-1.5 5 0s3 1.5 5 0s3-1.5 5 0s3 1.5 5 0"),
  "wayfinding-sign": icon("M12 2v20M12 4h6l3 2.5l-3 2.5h-6M12 12H6l-3 2.5l3 2.5h6"),
  "add-crosswalk": icon("M2 4h20M2 20h20M5 8v8M9.7 8v8M14.3 8v8M19 8v8"),
  "add-raised-crosswalk": icon("M2 5h13M2 19h13M4.5 9v6M8.5 9v6M12.5 9v6M19 18V7M16 10l3-3l3 3"),
  "add-curb-extension": icon("M2 13h6a5 5 0 0 0 5-5V2M13 13l7 7M20 14.5V20h-5.5"),
  "add-pedestrian-refuge-island": icon("M2 4h20M2 20h20M8 9h8a3 3 0 0 1 0 6H8a3 3 0 0 1 0-6z"),
  "widen-sidewalk": icon("M3 4v16M21 4v16M7 12h10M10 9l-3 3l3 3M14 9l3 3l-3 3"),
  "improve-sidewalk": icon("M3 6h18v12H3zM3 12h18M9 6v6M15 12v6"),
  "fix-broken-sidewalk": icon("M3 6h18v12H3zM11 6l2 4l-3 3l3 5"),
  "add-pedestrian-bridge": icon("M2 17a14 14 0 0 1 20 0M2 12a14 14 0 0 1 20 0M12 7.8v5M7 8.7v5M17 8.7v5M2 12v5M22 12v5"),
  // cycling
  "add-bike-lane": icon(BIKE),
  "add-protected-bike-lane": icon(`${fit(BIKE, 0.8, 22, 20)}M3 6v14`),
  "add-bike-parking": icon("M2 20h20M4 20v-9a3 3 0 0 1 6 0v9M14 20v-9a3 3 0 0 1 6 0v9"),
  "add-citibike-station": icon(`${fit(BIKE, 0.8, 2, 20)}M20 20v-9M18 4h4v7h-4z`),
  "bike-repair-stand": icon(`${o(5.5, 18.5, 2.6)}M7.4 16.6l5.8-5.8M20.1 7.3a4.2 4.2 0 1 1-3.4-3.4`),
  // nature and water
  "rain-garden": icon("M2 12h3l3 7h8l3-7h3M12 19v-7M12 14c0-2 1.5-3.5 4-3.5c0 2-1.5 3.5-4 3.5M12 16c0-2-1.5-3.5-4-3.5c0 2 1.5 3.5 4 3.5M6.5 2.5L5 6.5M12.5 2.5l-1.5 4M18.5 2.5l-1.5 4"),
  "pollinator-meadow": icon("M12 5.1A2.2 2.2 0 1 1 15.2 7.5A2.2 2.2 0 1 1 14 11.3A2.2 2.2 0 1 1 10 11.3A2.2 2.2 0 1 1 8.8 7.5A2.2 2.2 0 1 1 12 5.1zM12 14.5V21M12 19c0-2.5 2-4 5-4c0 2.5-2 4-5 4z", o(12, 8.5, 1.2)),
  "kayak-launch": icon("M2 13h20c-2 4-6 5-10 5S4 17 2 13zM6 3l8 10M2 20.5c2-1.5 3.5-1.5 5 0s3 1.5 5 0s3-1.5 5 0s3 1.5 5 0"),
  // access and safety
  "improve-accessibility": icon("M10.5 7.5v6h5l3 5.5M10.5 10H15M7.5 11a5.4 5.4 0 1 0 7.5 7.5", o(10.5, 4, 1.8)),
  "add-curb-cut": icon(`M2 8h5l8 10h7${o(14.6, 10.1, 3.5)}`),
  "fix-curb-cut": icon("M2 8h5l2.4 3M12.6 15l2.4 3h7M12.5 4l-3 5h4l-3 5"),
  "add-tactile-paving": icon("M3 3h18v18H3z", [8, 12, 16].flatMap((y) => [8, 12, 16].map((x) => o(x, y, 1.2))).join("")),
  "add-subway-elevator": icon("M5 3h14v18H5zM9 10l3-3l3 3M9 14l3 3l3-3"),
  "fix-broken-elevator": icon("M5 3h14v18H5zM9 10l3-3l3 3M9.5 14l5 4M14.5 14l-5 4"),
  "add-accessible-parking-space": icon("M4 20V5h4.5a4 4 0 0 1 0 8H4M15.5 9v4.5H19l2 4M13.5 12.5a4 4 0 1 0 5.5 5.5", o(15.5, 6, 1.4)),
  "clear-sidewalk-obstruction": icon("M2 20h20M5 20v-8h8v8M15 10l6-6M16 4h5v5"),
  "add-intersection-lighting": icon("M6 21V8a5 5 0 0 1 5-5h3M14 3h5v3h-5zM16.5 9v3M12.5 8.5L11 11M20.5 8.5L22 11M3 21h6"),
  "add-audible-pedestrian-signal": icon("M3 5h9v14H3zM15 9a4.2 4.2 0 0 1 0 6M18 6a8.5 8.5 0 0 1 0 12", o(7.5, 12, 2.2)),
  // art and culture
  "public-art": icon("M12 3l6 6l-6 6l-6-6zM12 15v2M6 17h12v4H6z"),
  "performance-stage": icon("M3 4h18M3 4v13c3-2 5-6 5.5-13M21 4v13c-3-2-5-6-5.5-13M2 20h20"),
  amphitheater: icon("M2 8a10 10 0 0 0 20 0M7 8a5 5 0 0 0 10 0M2 8h5M17 8h5M12 13v5M15.5 11.5l3.6 3.6M8.5 11.5l-3.6 3.6", o(12, 6, 1.8)),
  // sitting and gathering
  "add-bench": icon("M4 8h16M3 13h18M6 8v11M18 8v11"),
  "add-seating": icon("M7 14V6h10v8M4 10v8h16v-8M7 14h10M6 18v3M18 18v3"),
  "add-pedestrian-plaza": icon(PLAZA, PLAZA_DOTS),
  "picnic-area": icon("M5 8h14M3 14h18M9 8L6 20M15 8l3 12"),
  pergola: icon("M2 8h20M5 8v13M19 8v13M6 4v4M10 4v4M14 4v4M18 4v4"),
  "shade-sail": icon("M4 21V6M20 21V10M4 6c5 1 11 2 16 4c-6 4-12 2-16-4zM9 21h7"),
  "scenic-overlook": icon("M2 14l6-9l4 6l3-4l7 7M2 18h20M5 18v3M12 18v3M19 18v3"),
  // play and sport
  "skate-park": icon(`M2 9c1 2.5 2.5 3 5 3h10c2.5 0 4-.5 5-3M7.5 12v2M16.5 12v2${o(7.5, 16.5, 2.3)}${o(16.5, 16.5, 2.3)}`),
  "ping-pong-table": icon("M2 13h20M5 13v8M19 13v8M12 13V8", o(7, 7.5, 1.8)),
  playground: icon("M4 21V5M9 21V5M4 9h5M4 13h5M4 17h5M9 6c3 0 4 3 5 7s3 7 7 7"),
  "tennis-court": TENNIS,
  "clay-tennis-court": TENNIS,
  "basketball-court": icon("M4 3h16v9H4zM9.5 6.5h5V10h-5zM7.5 15h9M8.5 15l1.5 6h4l1.5-6"),
  "pickleball-court": icon(`M6 3h7a3 3 0 0 1 3 3v6a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM9.5 15v6${o(18.5, 17.5, 3)}`, o(18.5, 17.5, 1)),
  "sand-volleyball-court": icon(`${o(12, 12, 9)}M12 12c0-4 1.5-6.5 4.5-7.8M12 12c3.5 2 5 4.5 4.5 7.8M12 12c-3.5 2-6.5 2-9 0`),
  "handball-court": icon(`M3 3h4v18H3zM7 21h14M20 5.5a6 6 0 0 1 0 7${o(14, 9, 3.3)}`),
  "bocce-court": icon(`${o(9, 12, 6.5)}M3.5 9.5c3.5 2.5 7.5 2.5 11 0`, o(19, 18, 2.2)),
  "ring-trek": icon(`M3 4h18M7.5 4v7.7M16.5 4v7.7${o(7.5, 14.5, 2.8)}${o(16.5, 14.5, 2.8)}`),
  "fitness-station": icon("M7 12h10M7 7v10M17 7v10M3.5 9.5v5M20.5 9.5v5"),
  swings: icon("M3 4h18M5 4L3 21M19 4l2 17M9.5 4v10M14.5 4v10M8.5 14.5h7"),
  "climbing-boulder": icon("M3 20l2-9l6-7l6 3l4 13zM11 4l2 8l6 1M13 12l-6 8"),
  "chess-tables": icon(`${o(12, 6, 3)}M9 11.5h6M10 11.5c0 3.5-2.5 4.5-2.5 9h9c0-4.5-2.5-5.5-2.5-9M5.5 20.5h13`),
  "spray-shower": icon("M5 21V7a4 4 0 0 1 4-4h5v2M9 8a5 3.2 0 0 1 10 0zM10.5 11v2M14 12.5v2M17.5 11v2M10.5 16v2M14 17.5v2M17.5 16v2"),
  "mini-pitch": icon(`M3 20V5h18v15M3 5l4 4h10l4-4${o(12, 16, 3.3)}`, o(12, 16, 1.1)),
  "jogging-loop": icon("M9 6h6a6 6 0 0 1 0 12H9A6 6 0 0 1 9 6zM9 10h6a2 2 0 0 1 0 4H9a2 2 0 0 1 0-4z"),
  // park facilities
  "comfort-station": icon("M12 3v18M4.5 9h4v6h-4zM6.5 15v6M17.5 9l-3 7h6zM17.5 16v5", `${o(6.5, 5, 1.9)}${o(17.5, 5, 1.9)}`),
  "drinking-fountain": icon("M12 2.5c1.6 2.2 2.6 3.4 2.6 4.7a2.6 2.6 0 0 1-5.2 0c0-1.3 1-2.5 2.6-4.7zM5 12.5h14l-2 4H7zM10 16.5V21h4v-4.5"),
  "litter-and-recycling-bins": icon("M4 7h16M10 7V4h4v3M6 7l1.5 14h9L18 7M10 11v6M14 11v6"),
  "dog-run": icon("M12 12c-3 0-5 2.5-5 5c0 2 1.5 3 5 3s5-1 5-3c0-2.5-2-5-5-5z", `${o(6, 11, 1.9)}${o(10, 6.5, 1.9)}${o(14, 6.5, 1.9)}${o(18, 11, 1.9)}`),
  // transit and traffic
  "add-bus-lane": icon("M5 6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v12H5zM5 12h14M7.5 18v3M16.5 18v3", `${o(8.5, 15, 1.2)}${o(15.5, 15, 1.2)}`),
  "add-bus-shelter": icon("M2 8c6-4 14-4 20 0M4 7.2V21M20 7.2V21M8 15h8M9 15v6M15 15v6"),
  "add-traffic-calming": icon("M2 18h3c3 0 4-7 7-7s4 7 7 7h3M8 7l4-3l4 3"),
  "lower-speed-limit": icon("M4.2 17.5a9 9 0 1 1 15.6 0M12 13l-5-2.5M8 21h8", o(12, 13, 1.5)),
  "fix-dangerous-intersection": icon("M12 3L2 20h20zM12 9.5v5", o(12, 17, 1.2)),
  "daylight-this-corner": icon(`M2 14h7v8${o(15.5, 8.5, 3.5)}M15.5 2v1.5M15.5 13.5V15M9 8.5h1.5M20.5 8.5H22M11 4l1 1M20 4l-1 1M20 13l-1-1`),
  "add-pedestrian-signal": icon(`M7 2h10v20H7z${o(12, 7.5, 2.6)}`, o(12, 16.5, 2.8)),
  "fix-signal-timing": icon(`M2 3h7v18H2z${o(17, 12, 5)}M17 9v3l2 1.5`, `${o(5.5, 7.5, 1.3)}${o(5.5, 12, 1.3)}${o(5.5, 16.5, 1.3)}`),
  "extend-crossing-time": icon(`${o(12, 13.5, 7.5)}M10 3h4M12 3v3M12 10v7M8.5 13.5h7`),
  "ban-turn-on-red": icon(`${o(12, 12, 9)}M5.6 5.6l12.8 12.8M9 17v-5a2 2 0 0 1 2-2h4.5M13.5 7.5L16 10l-2.5 2.5`),
  "street-redesign": icon(ROAD),
  "granite-blocks": icon("M3 13h9v7H3zM12 13h9v7h-9zM7.5 6h9v7h-9z"),
  // one's own
  "create-your-own": icon("M4 20l1-5L16 4l4 4L9 19zM14 6l4 4M5 15l4 4"),
  // changes to what is there
  "remove-tree": removed(TREE), "move-tree": moved(TREE),
  "remove-court": removed(COURT), "move-court": moved(COURT),
  "remove-playground": removed(SLIDE), "move-playground": moved(SLIDE),
  "remove-plaza": removed(PLAZA, PLAZA_DOTS), "move-plaza": moved(PLAZA, PLAZA_DOTS),
  "remove-path": removed(PATH, PATH_DOTS), "move-path": moved(PATH, PATH_DOTS),
  "remove-road": removed(ROAD),
  "remove-building": removed(BUILDING),
  // Riverside's reports
  "ponding-after-rain": icon("M12 2.5c2.2 3 3.5 4.8 3.5 6.5a3.5 3.5 0 0 1-7 0c0-1.7 1.3-3.5 3.5-6.5zM3 18c0-1.7 4-3 9-3s9 1.3 9 3s-4 3-9 3s-9-1.3-9-3z"),
  // the ground's line sunk into a hole
  "sinkhole": icon("M2 9h5l3 7h4l3-7h5M9 20h6"),
  "tree-wanted": icon(`${o(9, 10, 5.5)}M9 21v-9${PLUS}`),
  "tree-not-doing-well": icon("M12 21V11M12 11L7 5M12 11l5-6M12 15l-4-3M12 16l5-3.5M9 7.5V4M15 7.5V4"),
  "bathroom-wanted": icon(`${TOILET}${PLUS}`),
  "bathroom-problem": icon(`${TOILET}M19.5 3v6`, o(19.5, 12, 1.3)),
  // Harlem's reports and the fishing spot
  "lighting-wanted": icon(`M8 21h5M10.5 21V9M10.5 9c0-3 2-5 5-5M13 4h5l-1.5 3h-2z${PLUS}`),
  "railing-problem": icon("M2 7h20M2 13h8M14 13h8M4 7v13M10 7v6M14 9v4M20 7v13M10 13l2 3M14 13l-2 3"),
  "fishing-spot": icon(`M5 3v13c0 3 2.5 5 5 5s5-2 5-5M5 3l14 2M19 5v6${o(15, 14, 1.4)}`),
};

/** Types that are the same thing and so wear one drawing (a clay tennis court is a tennis court; its colour says clay). */
export const SAME_THING: readonly (readonly string[])[] = [["tennis-court", "clay-tennis-court"]];

/** The icon for a type no table knows (a row stored under a type since retired): a plain marker, never a wrong picture. */
export const UNKNOWN_ICON: Icon = icon(o(12, 12, 4), o(12, 12, 1.2));

/** A type's icon. */
export function iconOf(typeId: string): Icon { return ICONS[typeId] ?? UNKNOWN_ICON; }

// ── the pin ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** The pin's shape and weights. A round head that holds the icon and a point that touches the ground where the proposal
 *  is. Sizes are in screen pixels for a head `headPx` across. */
export const PIN = {
  /** From the head's centre down to the point, in head widths: the pin is 1.34 heads tall. */
  tipK: 0.84,
  /** The icon's box, in head widths: 16 px in the smallest head (23 px). */
  iconK: 0.7,
  /** The light line round the pin, and the dark hairline outside it: together they hold on trees, road and paper. */
  keylinePx: 1.5, hairlinePx: 1,
  /** A selected pin: this much larger, with this much light line. */
  selectedScale: 1.25, selectedKeylinePx: 3,
  /** A faint pin (this phase's loser): this small and this see-through at strength 0, whole at 1. */
  faintScale: 0.8, faintAlpha: 0.4,
  /** My vote's disc and a stack's count plate (px, the same at every head size). */
  votePx: 13, countPx: 14, countFontPx: 10,
} as const;

export const INK_DARK = "#0d0d0d", INK_LIGHT = "#ffffff";
/** The app's marker outline (--marker-outline). */
export const HAIRLINE = "rgba(0, 0, 0, 0.72)";

function luminance(hex: string): number {
  const v = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1];
  if (!v) return 0.2;
  const ch = (i: number) => { const c = parseInt(v.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
}
/** The contrast between two colours (WCAG's ratio, 1 to 21). */
export function contrast(a: string, b: string): number {
  const la = luminance(a), lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** The ink an icon is drawn in on a pin of this colour: the dark or the light, whichever stands out more. */
export function inkOn(colour: string): string {
  return contrast(colour, INK_DARK) >= contrast(colour, INK_LIGHT) ? INK_DARK : INK_LIGHT;
}

/** A row's pin, as markup: the pin's round head, small (22 px, no point: a row is not a place), in `colour` with the
 *  type's icon in the ink that stands out on it. The panes' lists show a proposal with it (78's proposal row takes it
 *  in its swatch's place), so a row and the map's pin are the same mark. */
export function rowPinSvg(typeId: string, colour: string): string {
  const ic = iconOf(typeId), ink = inkOn(colour), at = (GRID * (1 - PIN.iconK)) / 2;
  const safe = /^#[0-9a-f]{3,8}$/i.test(colour.trim()) ? colour.trim() : "#888888";
  return `<svg class="row-pin" viewBox="0 0 ${GRID} ${GRID}" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="${safe}"/>`
    + `<g transform="translate(${at} ${at}) scale(${PIN.iconK})"><path d="${ic.d}" fill="none" stroke="${ink}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round"/>`
    + (ic.dots ? `<path d="${ic.dots}" fill="${ink}" stroke="none"/>` : "") + `</g></svg>`;
}
/** A type's row pin in its group's colour, the colour the map's pin takes (57). */
export function rowPin(typeId: string): string {
  return rowPinSvg(typeId, typeColor(typeId));
}

/** How a pin stands: which of its states it wears. */
export interface PinLook {
  typeId: string;
  /** The group's colour (the key's swatch). */
  colour: string;
  /** The head's width on the screen, before the selected and faint scales. */
  headPx: number;
  selected?: boolean;
  /** My vote on it: for, against, or a + that waits on others (drawn in a circle outline). */
  vote?: "for" | "against" | "conditional" | null;
  /** How many proposals stand in this pin (itself and those stacked under it); 1 or absent for a pin alone. */
  count?: number;
  /** How strongly it shows, 0 to 1 (a loser on the top map is under 1). */
  strength?: number;
}

/** The head's width as drawn: larger when selected, smaller when faint. */
export function drawnHeadPx(look: Pick<PinLook, "headPx" | "selected" | "strength">): number {
  const k = Math.max(0, Math.min(1, look.strength ?? 1));
  return look.headPx * (look.selected ? PIN.selectedScale : 1) * (look.selected ? 1 : PIN.faintScale + (1 - PIN.faintScale) * k);
}
/** How see-through a pin is drawn (a selected one never is). */
export function alphaOf(look: Pick<PinLook, "selected" | "strength">): number {
  const k = Math.max(0, Math.min(1, look.strength ?? 1));
  return look.selected ? 1 : PIN.faintAlpha + (1 - PIN.faintAlpha) * k;
}

/** How far a pin (its point at the origin, y down the screen) is from a spot: under 0 inside its head or its point's
 *  wedge, by `headPx` across. The head's centre is `tipK` heads above the point. */
export function pinDistance(x: number, y: number, headPx: number): number {
  const r = headPx / 2, h = PIN.tipK * headPx;
  // from the head's centre, with the point straight down at h
  const px = Math.abs(x), py = y + h;
  const b = r / h, a = Math.sqrt(1 - b * b);
  const k = px * -b + py * a;
  if (k < 0) return Math.hypot(px, py) - r;
  if (k > a * h) return Math.hypot(px, py - h);
  return px * a + py * b - r;
}

/** The pin's outline as an SVG path, its point at the origin (the sheet's and the tests' copy of what `tracePin` draws). */
export function pinPath(headPx: number): string {
  const r = headPx / 2, h = PIN.tipK * headPx, a = Math.acos(r / h);
  const tx = r * Math.sin(a), ty = -h + r * Math.cos(a);
  return `M0 0L${fmt(tx)} ${fmt(ty)}A${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(-tx)} ${fmt(ty)}Z`;
}

/** The little of a 2D canvas the pins need (a browser's, or a test's stand-in). */
export type Ctx = Pick<CanvasRenderingContext2D, "save" | "restore" | "translate" | "scale" | "beginPath" | "moveTo" | "lineTo" | "arc" | "closePath" | "fill" | "stroke" | "fillRect" | "strokeRect" | "fillText">
  & { fillStyle: string | CanvasGradient | CanvasPattern; strokeStyle: string | CanvasGradient | CanvasPattern; lineWidth: number; lineJoin: CanvasLineJoin; lineCap: CanvasLineCap; globalAlpha: number; font: string; textAlign: CanvasTextAlign; textBaseline: CanvasTextBaseline };

function tracePin(ctx: Ctx, headPx: number): void {
  const r = headPx / 2, h = PIN.tipK * headPx, a = Math.acos(r / h);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(r * Math.sin(a), -h + r * Math.cos(a));
  ctx.arc(0, -h, r, Math.PI / 2 - a, Math.PI / 2 + a, true);
  ctx.closePath();
}

const paths = new Map<string, Path2D>();
const pathOf = (d: string): Path2D => { let p = paths.get(d); if (!p) { p = new Path2D(d); paths.set(d, p); } return p; };

/** Draw an icon in a box `sizePx` across whose top left is the origin, in one ink. */
export function drawIcon(ctx: Ctx, ic: Icon, sizePx: number, ink: string): void {
  ctx.save();
  ctx.scale(sizePx / GRID, sizePx / GRID);
  ctx.lineWidth = STROKE; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.strokeStyle = ink; ctx.fillStyle = ink;
  ctx.stroke(pathOf(ic.d));
  if (ic.dots) ctx.fill(pathOf(ic.dots));
  ctx.restore();
}

/** Draw a pin's body with its point at the origin: the hairline, the light line, the colour, the icon. Not its vote
 *  disc, its count or its strength (`drawPin` adds them; the map keeps bodies in an atlas and draws those live). */
export function drawPinBody(ctx: Ctx, look: Pick<PinLook, "typeId" | "colour" | "selected">, headPx: number): void {
  const key = look.selected ? PIN.selectedKeylinePx : PIN.keylinePx;
  ctx.save();
  ctx.lineJoin = "round";
  tracePin(ctx, headPx);
  ctx.strokeStyle = HAIRLINE; ctx.lineWidth = 2 * (key + PIN.hairlinePx); ctx.stroke();
  ctx.strokeStyle = INK_LIGHT; ctx.lineWidth = 2 * key; ctx.stroke();
  ctx.fillStyle = look.colour; ctx.fill();
  const side = PIN.iconK * headPx;
  ctx.translate(-side / 2, -PIN.tipK * headPx - side / 2);
  drawIcon(ctx, iconOf(look.typeId), side, inkOn(look.colour));
  ctx.restore();
}

/** Where a pin's vote disc and count plate sit, from its point: the head's upper left and upper right. */
export function badgeSpots(headPx: number): { vote: [number, number]; count: [number, number] } {
  const r = headPx / 2, cy = -PIN.tipK * headPx, k = Math.SQRT1_2 * r;
  return { vote: [-k, cy - k], count: [k, cy - k] };
}

/** My vote, on a disc centred at the origin: a solid light disc with a dark + or −; a + that waits on others is the
 *  same + in a circle outline on the dark (the panel's conditional mark). */
export function drawVote(ctx: Ctx, vote: "for" | "against" | "conditional"): void {
  const r = PIN.votePx / 2, arm = r * 0.52, hollow = vote === "conditional";
  ctx.save();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2, false); ctx.closePath();
  if (hollow) { ctx.fillStyle = INK_DARK; ctx.fill(); ctx.strokeStyle = INK_LIGHT; ctx.lineWidth = 1.5; ctx.stroke(); }
  else { ctx.strokeStyle = HAIRLINE; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = INK_LIGHT; ctx.fill(); }
  ctx.strokeStyle = hollow ? INK_LIGHT : INK_DARK; ctx.lineWidth = 1.6; ctx.lineCap = "butt";
  ctx.beginPath(); ctx.moveTo(-arm, 0); ctx.lineTo(arm, 0);
  if (vote !== "against") { ctx.moveTo(0, -arm); ctx.lineTo(0, arm); }
  ctx.stroke();
  ctx.restore();
}

/** What a stack's plate says: the number of proposals in it. */
export function countText(count: number): string { return count > 99 ? "99+" : String(count); }
export const COUNT_FONT = `700 ${PIN.countFontPx}px "Red Hat Mono", "Courier New", monospace`;
/** A stack's count on a small square plate centred at the origin, in Red Hat Mono: the app's dark plate, light figures. */
export function drawCount(ctx: Ctx, count: number): void {
  const text = countText(count), h = PIN.countPx, w = Math.max(h, text.length * PIN.countFontPx * 0.6 + 8);
  ctx.save();
  ctx.fillStyle = INK_DARK; ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.strokeStyle = INK_LIGHT; ctx.lineWidth = 1; ctx.strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
  ctx.fillStyle = INK_LIGHT; ctx.font = COUNT_FONT; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(text, 0, 0.5);
  ctx.restore();
}

/** Draw a whole pin with its point at the origin, in every state it wears but its strength: drawn solid, at the size
 *  its strength gives it. A faint pin is this drawing laid on the map see-through, as one picture (`alphaOf`): its lines
 *  must not show through one another. */
export function drawPin(ctx: Ctx, look: PinLook): void {
  const head = drawnHeadPx(look), spots = badgeSpots(head);
  drawPinBody(ctx, look, head);
  if (look.vote) { ctx.save(); ctx.translate(...spots.vote); drawVote(ctx, look.vote); ctx.restore(); }
  if ((look.count ?? 1) > 1) { ctx.save(); ctx.translate(...spots.count); drawCount(ctx, look.count!); ctx.restore(); }
}
