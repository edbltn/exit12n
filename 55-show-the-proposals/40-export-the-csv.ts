// The proposals on the map as a CSV (Eric, 2026-11-24: "Export to CSV (proposals/placed items)"): one row a proposal, with its
// id, its type (its name and id), the persona it serves, object or path, its name and note, where it is in degrees (an
// object's place; a path's start, and its end), its votes for and against and the net, its author as the page names them, when
// it was placed, and the link that opens it. Text that a spreadsheet would run as a formula (= + - @ first) is written with
// a ' before it. Pure: the page's own facts come in as `deps`; 00 downloads the file.
import type { LatLon } from "@show-the-ground/10-measure-in-metres";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

export const CSV_COLUMNS = ["id", "type", "type_id", "persona", "kind", "name", "note", "lat", "lon", "end_lat", "end_lon", "votes_for", "votes_against", "net", "author", "created", "link"] as const;

export interface CsvDeps {
  toLatLon(x: number, y: number): LatLon;
  /** The persona that serves a type here (its name), or null. */
  personaOf(typeId: string): string | null;
  typeLabel(typeId: string): string;
  /** The address that opens the proposal. */
  linkOf(s: Submission): string;
}

/** One cell: a number as it is; text quoted when it holds a comma, a quote or a line break, and a formula's first sign
 *  kept from running. */
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Degrees to six places (a tenth of a metre), as a number: a minus sign stays a number's. */
const deg = (v: number) => Number(v.toFixed(6));

export function proposalsCsv(subs: readonly Submission[], deps: CsvDeps): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const s of subs) {
    const start = s.coords[0], end = s.kind === "line" ? s.coords.at(-1) : undefined;
    const a = start ? deps.toLatLon(start[0], start[1]) : null, b = end ? deps.toLatLon(end[0], end[1]) : null;
    const up = s.votes.filter((v) => v.dir > 0).length, down = s.votes.filter((v) => v.dir < 0).length;
    const row: Record<(typeof CSV_COLUMNS)[number], string | number | null> = {
      id: s.id, type: deps.typeLabel(s.typeId), type_id: s.typeId, persona: deps.personaOf(s.typeId), kind: s.kind === "line" ? "path" : "object",
      name: nameOf(s), note: s.note?.trim() || null,
      lat: a ? deg(a.lat) : null, lon: a ? deg(a.lon) : null, end_lat: b ? deg(b.lat) : null, end_lon: b ? deg(b.lon) : null,
      votes_for: up, votes_against: down, net: up - down,
      author: s.authorName?.trim() || null, created: new Date(s.createdAt).toISOString(), link: deps.linkOf(s),
    };
    lines.push(CSV_COLUMNS.map((c) => csvCell(row[c])).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

/** "exit12n-proposals-2026-11-24.csv", or the area's key in place of exit12n; the viewer's own day. */
export function csvFileName(areaKey: string, now: Date = new Date()): string {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return `${areaKey || "exit12n"}-proposals-${day}.csv`;
}
