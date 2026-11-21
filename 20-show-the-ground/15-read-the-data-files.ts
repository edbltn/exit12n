// The files steps 10 and 15 write, as zod schemas, and the fetchers that read them. The
// Python side writes these shapes (pydantic models in 10-fetch-the-ground/60-write-the-ground.py
// and 15-scan-the-structures/60-write-the-structures.py); here every file is parsed, and a
// file that does not match fails loudly with its name and the field. Binaries are fetched
// from their `.gz` sibling and inflated in the browser when the server did not do it.
import { z } from "zod";
import { dataUrl, groundViewName } from "./12-know-the-area";
import { restoreStreetBuffers } from "./22-restore-street-buffers";

/** Exit 12N's lossless loading profile. A build-time constant keeps other areas' shipped code unchanged. */
export const COMPACT_STARTUP = !import.meta.env.VITE_AREA;
/** The aerial photo contributes to the desktop picture; Exit 12N phones keep only the tiled ground. */
export const GROUND_PHOTO = !COMPACT_STARTUP || !(typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);

/** Where the data folders are served: under the app's base path, in dev and in a build (an area's own files are in a folder of its key). */
export const GROUND_DATA_URL = dataUrl("10-fetch-the-ground");
export const SCAN_DATA_URL = dataUrl("15-scan-the-structures");
export const groundViewUrl = (file: "site.json" | "streets.json") => GROUND_DATA_URL + groundViewName(file);
export const groundFileList = (key?: string) => ["region.json", groundViewName("site.json", key), groundViewName("streets.json", key)];

const xy = z.tuple([z.number(), z.number()]);
const latLon = z.object({ lat: z.number(), lon: z.number() });
const bounds = z.tuple([z.number(), z.number(), z.number(), z.number()]);
export type XY = z.infer<typeof xy>;
export type Bounds = z.infer<typeof bounds>; // west, south, east, north

/** int16 centimetres (or any scale): value = raw · scale + offset; `noData` marks a missing cell. */
const int16Encoding = z.object({ file: z.string(), scale: z.number().positive(), offset: z.number(), noData: z.number().int() });

/** heights.json, heights-middle.json, heights-context.json (10-fetch-the-ground). */
export const groundMetaSchema = z.object({
  bbox: bounds,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  cellLatDeg: z.number().positive(),
  cellLonDeg: z.number().positive(),
  cellNorthM: z.number().positive(),
  cellEastM: z.number().positive(),
  origin: latLon,
  rowOrder: z.literal("north-first"),
  minHeight: z.number(),
  maxHeight: z.number(),
  heightsFile: z.string(),
  /** The same heights as int16 centimetres, for the web (half the bytes of float32). */
  int16: int16Encoding.optional(),
  orthoFile: z.string(),
  orthoPx: xy,
  /** A lighter copy of the ortho for the web, when the full one is more than its grid draws. */
  orthoWebFile: z.string().optional(),
  regionFile: z.string().optional(),
  coarserFiles: z.array(z.string()).optional(),
  role: z.enum(["inner", "middle", "context"]).optional(),
});
export type GroundMeta = z.infer<typeof groundMetaSchema>;

const tier = z.union([z.literal(0), z.literal(1), z.literal(2)]);
/** region.json (10-fetch-the-ground): the parts the viewer reads. */
export const regionFileSchema = z.object({
  /** The easement: the research's returned land, or the off-ramp's own footprint grown `marginM`. */
  easement: z.object({ kind: z.enum(["editable", "returned", "ramp-footprint"]), marginM: z.number().nonnegative(), ramp: z.array(z.array(xy)), outlines: z.array(z.array(xy)) }),
  neighbourhood: z.object({ outlines: z.array(z.array(xy)), bounds, areaKm2: z.number() }),
  landmarks: z.array(z.object({ name: z.string(), osmWay: z.number(), x: z.number(), y: z.number(), tier })).optional(),
});
export type RegionFile = z.infer<typeof regionFileSchema>;
export type Landmark = NonNullable<RegionFile["landmarks"]>[number];

const feature = z.object({ kind: z.string(), name: z.string().nullable(), ring: z.array(xy).optional(), pts: z.array(xy).optional(), underground: z.boolean().optional() });
/** One railway=rail way: its course, tags, and whether it runs in the open (a cutting or at grade), a tunnel or on a bridge. */
const rail = z.object({
  id: z.number(), name: z.string().nullable(), operator: z.string().nullable(), cover: z.enum(["open", "tunnel", "bridge"]),
  tunnel: z.string().nullable(), bridge: z.string().nullable(), cutting: z.string().nullable(), pts: z.array(xy),
});
export type SiteRail = z.infer<typeof rail>;
/** site.json (10-fetch-the-ground): census trees, footprints, OpenStreetMap bridges, features and railways, local metres. */
export const siteSchema = z.object({
  origin: latLon,
  easementBufferM: z.number(),
  ramp: z.array(z.array(xy)),
  rampSource: z.string(),
  /** [x, y, trunk diameter in inches] */
  trees: z.array(z.tuple([z.number(), z.number(), z.number()])),
  buildings: z.array(z.object({ rings: z.array(z.array(xy)), heightM: z.number() })),
  bridges: z.array(z.object({ id: z.number(), name: z.string().nullable(), kind: z.string(), layer: z.number(), widthM: z.number(), pts: z.array(xy) })),
  features: z.array(feature),
  /** the railways, since 2026-11-01 (step 15 lays them into the markings; the viewer reads them from there) */
  rails: z.array(rail).optional(),
  sources: z.record(z.string(), z.string()),
});
export type Site = z.infer<typeof siteSchema>;
export type SiteFeature = z.infer<typeof feature>;

/** scan.json (15-scan-the-structures): only the box is read; beyond it the heuristics stand in. */
export const scanSummarySchema = z.object({ box: z.object({ south: z.number(), north: z.number(), west: z.number(), east: z.number() }) });

/** A scanned crown: [x, y, groundZ, heightM, crownRadiusM, dbhIn, species]. */
const treeRow = z.tuple([z.number(), z.number(), z.number().nullable(), z.number(), z.number(), z.number().nullable(), z.string().nullable()]);
export type TreeRow = z.infer<typeof treeRow>;
/** trees.json (15-scan-the-structures), the readable copy. */
export const treesFileSchema = z.object({ trees: z.array(treeRow) });
/** trees-web.json: the binary table trees.i16 holds, one int16 per field per tree, `count` rows. */
export const treesTableSchema = z.object({
  count: z.number().int().nonnegative(),
  file: z.string(),
  fields: z.tuple([z.literal("x"), z.literal("y"), z.literal("groundZ"), z.literal("heightM"), z.literal("crownRadiusM"), z.literal("dbhIn"), z.literal("species")]),
  /** value = raw · scale; `noData` is null. The species field is an index into `species` (0 = unknown). */
  scales: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number(), z.number(), z.literal(1)]),
  noData: z.number().int(),
  species: z.array(z.string().nullable()),
});

/** One LOD2 building's run of vertices, roof triangles first. */
export interface BuildingSpan { offset: number; count: number; roofCount: number }
/** buildings.json (15-scan-the-structures): the readable index of buildings.f32. */
export const buildingsIndexSchema = z.object({
  vertexCount: z.number().int().nonnegative(),
  buildings: z.array(z.object({ offset: z.number().int(), count: z.number().int(), roofCount: z.number().int() })),
});
/** buildings-web.json: the index of buildings.i16, each building's vertices as int16 steps of `scale` metres from its origin. */
export const buildingsWebSchema = z.object({
  file: z.string(),
  vertexCount: z.number().int().nonnegative(),
  fields: z.tuple([z.literal("offset"), z.literal("count"), z.literal("roofCount"), z.literal("originX"), z.literal("originY"), z.literal("originZ"), z.literal("scale")]),
  spans: z.array(z.tuple([z.number().int(), z.number().int(), z.number().int(), z.number(), z.number(), z.number(), z.number().positive()])),
});

const deck = z.object({ kind: z.string(), name: z.string().nullable(), ring: z.array(xy), z: z.array(z.number()), thicknessM: z.number() });
export type Deck = z.infer<typeof deck>;
/** decks.json (15-scan-the-structures). */
export const decksFileSchema = z.object({ decks: z.array(deck) });
const pier = z.object({ kind: z.enum(["pier", "seawall"]), ring: z.array(xy), z: z.number() });
export type Pier = z.infer<typeof pier>;
const shoreLine = z.object({ kind: z.string(), pts: z.array(xy) });
export type ShoreLine = z.infer<typeof shoreLine>;
/** piers.json (15-scan-the-structures). */
export const piersFileSchema = z.object({ piers: z.array(pier), lines: z.array(shoreLine) });

/** surfaces-ground.json and surfaces-lines.json (15-scan-the-structures/70-lay-the-streets.py): the streets' meshes,
 *  int16 centimetres about each tile's origin (x, y, z, class) and uint16 indices, delta-coded within each tile. */
export const surfaceMeshSchema = z.object({
  encoding: z.literal("delta"),
  classes: z.array(z.string()),
  fields: z.tuple([z.literal("x"), z.literal("y"), z.literal("z"), z.literal("class")]),
  vertexFile: z.string(),
  indexFile: z.string(),
  vertexCount: z.number().int().nonnegative(),
  triangleCount: z.number().int().nonnegative(),
  tiles: z.array(z.object({
    origin: z.tuple([z.number(), z.number(), z.number()]),
    vertexOffset: z.number().int(), vertexCount: z.number().int(), indexOffset: z.number().int(), indexCount: z.number().int(),
  })),
});
export type SurfaceMesh = z.infer<typeof surfaceMeshSchema>;

/** A GeoJSON digitisation of the site (e.g. from QGIS), optional: data/site-features.geojson. */
export const siteFeaturesSchema = z.object({
  features: z.array(z.object({
    geometry: z.object({ type: z.string(), coordinates: z.unknown() }).nullable().optional(),
    properties: z.record(z.string(), z.unknown()).nullable().optional(),
  })),
});

/** A data file that is not there: Vite answers a missing file with the page itself, a static host with a 404. */
export class MissingFile extends Error {
  constructor(readonly url: string, status: number) { super(`${url}: not found (${status})`); }
}

/** What a download started early holds: the answer's status and bytes. */
interface Early { status: number; statusText: string; type: string; bytes: ArrayBuffer }
const early = new Map<string, Promise<Early>>();

/** Start downloading a data file now, at the given priority, for whoever reads it next (17-start-the-downloads): the reader
 *  takes what has come, or waits for what is coming, instead of starting the download itself. A failed early download is
 *  forgotten, and the reader asks the network afresh. */
export function downloadEarly(url: string, priority: "high" | "low" = "low"): Promise<Early> {
  let p = early.get(url);
  if (!p) {
    p = (COMPACT_STARTUP && import.meta.env.PROD && compressedJsonFile(url) ? fetchCompressedJson(url, { priority }) : fetch(url, { priority })).then(async (r) => ({ status: r.status, statusText: r.statusText, type: r.headers.get("content-type") ?? "", bytes: await r.arrayBuffer() }));
    p.catch(() => { if (early.get(url) === p) early.delete(url); });
    early.set(url, p);
  }
  return p;
}

/** Only production data folders have gzip JSON siblings; API and update responses keep their URLs. */
function compressedJsonFile(url: string): boolean {
  return url.endsWith(".json") && (url.startsWith(GROUND_DATA_URL) || url.startsWith(SCAN_DATA_URL));
}

/** Keep early metadata readable, including when the host already inflated the response. */
async function fetchCompressedJson(url: string, options?: RequestInit): Promise<Response> {
  const r = await fetch(url + ".gz", options);
  if (!r.ok || (r.headers.get("content-type") ?? "").includes("text/html")) return r;
  const bytes = new Uint8Array(await r.arrayBuffer());
  return new Response(isGzip(bytes) ? await gunzip(bytes) : bytes, {
    status: r.status, statusText: r.statusText, headers: { "content-type": "application/json" },
  });
}

/** Static build data shared by the renderer and picker; never API responses or build-update checks. */
function reusedStartupFile(url: string): boolean {
  return url === groundViewUrl("site.json") || url === groundViewUrl("streets.json")
    || url === SCAN_DATA_URL + "scan.json" || url === SCAN_DATA_URL + "trees-web.json" || url === SCAN_DATA_URL + "trees.i16.gz";
}

async function fetchPresent(url: string): Promise<Response> {
  const e = COMPACT_STARTUP && reusedStartupFile(url) ? downloadEarly(url) : early.get(url);
  if (!COMPACT_STARTUP || !reusedStartupFile(url)) early.delete(url);
  const r = e ? await e.then((d) => new Response(d.bytes, { status: d.status, statusText: d.statusText, headers: { "content-type": d.type } }), () => COMPACT_STARTUP && import.meta.env.PROD && compressedJsonFile(url) ? fetchCompressedJson(url) : fetch(url))
    : await (COMPACT_STARTUP && import.meta.env.PROD && compressedJsonFile(url) ? fetchCompressedJson(url) : fetch(url));
  if (COMPACT_STARTUP && reusedStartupFile(url) && (!r.ok || (r.headers.get("content-type") ?? "").includes("text/html"))) early.delete(url);
  if (r.status === 404 || (r.ok && (r.headers.get("content-type") ?? "").includes("text/html"))) throw new MissingFile(url, r.status);
  if (!r.ok) throw new Error(`${url}: ${r.status} ${r.statusText}`);
  return r;
}

/** Parse with a schema, failing with the file name and the first fields that do not match. */
export function parseAs<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, data: unknown, file: string): T {
  const got = schema.safeParse(data);
  if (got.success) return got.data;
  const where = got.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
  throw new Error(`${file} does not match its schema: ${where}`);
}

/** A JSON data file, parsed and checked. Throws MissingFile when it is not there. */
export async function fetchJson<T>(url: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T> {
  const r = await fetchPresent(url);
  let data: unknown;
  try { data = await r.json(); } catch (e) { throw new Error(`${url} is not JSON: ${(e as Error).message}`); }
  return parseAs(schema, data, url);
}

/** The same, or null when the file is not there (an optional input); a malformed file still throws. */
export async function fetchOptionalJson<T>(url: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>): Promise<T | null> {
  try { return await fetchJson(url, schema); } catch (e) { if (e instanceof MissingFile) return null; throw e; }
}


/** Gzip's magic number: the bytes still need inflating when the server sent the `.gz` file as it is. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

/** A binary data file: its `.gz` sibling inflated here (a static host such as GitHub Pages sends
 *  it as it is), or the plain file when there is no sibling. */
export async function fetchBinary(url: string): Promise<ArrayBuffer> {
  let r: Response;
  try { r = await fetchPresent(`${url}.gz`); } catch (e) {
    if (!(e instanceof MissingFile)) throw e;
    r = await fetchPresent(url);
  }
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (COMPACT_STARTUP && /surfaces-(ground|lines)\.planes\.(i16|u16)$/.test(url)) {
    const raw = isGzip(bytes) ? new Uint8Array(await gunzip(bytes)) : bytes;
    return restoreStreetBuffers(raw, url.endsWith(".i16") ? 8 : 2).buffer;
  }
  return isGzip(bytes) ? gunzip(bytes) : bytes.buffer;
}

/** Decode int16 steps to float32 values: raw · scale + offset, NaN for `noData`. */
export function decodeInt16(raw: Int16Array, scale: number, offset: number, noData: number): Float32Array {
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i]!;
    out[i] = v === noData ? NaN : v * scale + offset;
  }
  return out;
}
