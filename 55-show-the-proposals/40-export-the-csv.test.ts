import { describe, expect, it } from "vitest";
import { LocalMetres } from "@show-the-ground/10-measure-in-metres";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { CSV_COLUMNS, csvCell, csvFileName, proposalsCsv } from "./40-export-the-csv";

const local = new LocalMetres({ lat: 40.8, lon: -73.97 });
const base = { widthM: 2, color: "#000", authorId: "a1", votes: [] as Submission["votes"], createdAt: Date.UTC(2026, 10, 24, 15, 30) };
const bench: Submission = { ...base, id: "s-bench", kind: "point", typeId: "add-bench", coords: [[0, 0, 0]], authorName: "Amber Capybara", note: "by the river",
  votes: [{ voterId: "v1", dir: 1 }, { voterId: "v2", dir: 1 }, { voterId: "v3", dir: -1 }] };
const lane: Submission = { ...base, id: "s-lane", kind: "line", typeId: "add-bike-lane", coords: [[0, 0, 0], [50, 0, 0], [100, 111.32, 0]], label: "=HYPERLINK(\"x\")", authorName: "Maya, \"M\"" };
const deps = {
  toLatLon: (x: number, y: number) => local.toLatLon(x, y),
  personaOf: (typeId: string) => ({ "add-bench": "Bench regular", "add-bike-lane": "Cyclist" })[typeId] ?? null,
  typeLabel: (typeId: string) => ({ "add-bench": "Add bench", "add-bike-lane": "Add bike lane" })[typeId] ?? typeId,
  linkOf: (s: Submission) => `https://exit12n.org/map/?p=${s.id}`,
};
/** A small RFC 4180 reader, for the test only. */
function parse(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; continue; }
    if (c === '"') quoted = true; else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\r") continue; else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else cell += c;
  }
  return rows;
}

describe("proposalsCsv", () => {
  const csv = proposalsCsv([bench, lane], deps);
  const rows = parse(csv);
  const at = (r: string[], col: string) => r[CSV_COLUMNS.indexOf(col as (typeof CSV_COLUMNS)[number])]!;
  it("has a header and one row a proposal, every row as wide as the header, lines ended CRLF", () => {
    expect(rows[0]).toEqual([...CSV_COLUMNS]);
    expect(CSV_COLUMNS).toEqual(["id", "type", "type_id", "persona", "kind", "name", "note", "lat", "lon", "end_lat", "end_lon", "votes_for", "votes_against", "net", "author", "created", "link"]);
    expect(rows.length).toBe(3);
    expect(rows.every((r) => r.length === CSV_COLUMNS.length)).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.startsWith("﻿")).toBe(false);
  });
  it("gives an object its place and a path its start and end, in degrees", () => {
    const b = rows[1]!, l = rows[2]!;
    expect([at(b, "id"), at(b, "type"), at(b, "type_id"), at(b, "persona"), at(b, "kind"), at(b, "name"), at(b, "note")]).toEqual(["s-bench", "Add bench", "add-bench", "Bench regular", "object", "Add bench", "by the river"]);
    expect([at(b, "lat"), at(b, "lon"), at(b, "end_lat"), at(b, "end_lon")]).toEqual(["40.8", "-73.97", "", ""]);
    expect(at(l, "kind")).toBe("path");
    expect([at(l, "lat"), at(l, "lon")]).toEqual(["40.8", "-73.97"]);
    expect(Number(at(l, "end_lat"))).toBeCloseTo(40.801, 6);
    expect(Number(at(l, "end_lon"))).toBeGreaterThan(-73.97);
  });
  it("counts the votes for and against and the net, names the author and when, and links to it", () => {
    const b = rows[1]!;
    expect([at(b, "votes_for"), at(b, "votes_against"), at(b, "net")]).toEqual(["2", "1", "1"]);
    expect(at(b, "author")).toBe("Amber Capybara");
    expect(at(b, "created")).toBe("2026-11-24T15:30:00.000Z");
    expect(at(b, "link")).toBe("https://exit12n.org/map/?p=s-bench");
    expect(at(rows[2]!, "net")).toBe("0");
  });
  it("quotes commas and quotes, and keeps a spreadsheet from running a typed formula", () => {
    const l = rows[2]!;
    expect(at(l, "author")).toBe('Maya, "M"');
    expect(at(l, "name")).toBe("'=HYPERLINK(\"x\")");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("-x")).toBe("'-x");
    expect(csvCell("@a")).toBe("'@a");
    expect(csvCell(-2)).toBe("-2"); // a number stays a number
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe("");
  });
  it("is the header alone when there is nothing", () => {
    expect(parse(proposalsCsv([], deps))).toEqual([[...CSV_COLUMNS]]);
  });
});

describe("csvFileName", () => {
  it("names the area and the day", () => {
    expect(csvFileName("", new Date(Date.UTC(2026, 10, 24, 12)))).toBe("exit12n-proposals-2026-11-24.csv");
    expect(csvFileName("riverside-85-120", new Date(Date.UTC(2026, 10, 24, 12)))).toBe("riverside-85-120-proposals-2026-11-24.csv");
  });
});
