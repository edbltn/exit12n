// One photo on a drawing whose type takes one (an area's file: a ponding report, after rain). The photo is made small
// and plain in the browser before it leaves it (decoded upright, drawn on a canvas, written again as a JPEG: nothing of
// the original's metadata, its location above all, is carried over) and the API cleans it again (40-vote-on-proposals/
// 42-keep-the-photos.py), so neither side trusts the other. Local only: the photo goes to this page's own API.
import { API_BASE, HttpError, fetchWithin } from "@vote-on-proposals/40-store-through-the-api";
import { AREA_TYPES } from "@vote-on-proposals/10-define-proposal-types";
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";

/** The longest side the page sends, and the biggest picture it will open at all. */
export const MAX_SIDE = 1280;
export const MAX_PICKED_BYTES = 25_000_000;
/** What the API keeps (its limit is 1.5 MB; a 1280 px JPEG is a fifth of that). */
export const MAX_SENT_BYTES = 1_500_000;

/** Whether a type takes a photo (its area's file says so). */
export const takesPhoto = (typeId: string): boolean => AREA_TYPES.some((t) => t.id === typeId && t.photo);

/** The size a picture is drawn at: its longer side at most `max`, the shape kept. */
export function fitWithin(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Why a picked file will not do, or null: it must be a picture and not enormous. */
export function whyNotThisFile(f: { type: string; size: number }): string | null {
  if (!f.type.startsWith("image/")) return "That is not a picture";
  if (f.size > MAX_PICKED_BYTES) return "That picture is too big (25 MB at most)";
  return null;
}

/** The picked file as a plain upright JPEG of at most MAX_SIDE a side. Drawing it on a canvas is what drops its EXIF. */
export async function plainJpeg(file: Blob, max = MAX_SIDE): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const { w, h } = fitWithin(bmp.width, bmp.height, max);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("this browser cannot make the picture smaller");
    ctx.drawImage(bmp, 0, 0, w, h);
    for (const q of [0.82, 0.6, 0.4]) {
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", q));
      if (blob && blob.size <= MAX_SENT_BYTES) return blob;
    }
    throw new Error("that picture will not get small enough");
  } finally { bmp.close(); }
}

/** The card's photo row: the photo when there is one (and a way to change it for its author), else the way to add one. */
export function photoRowHtml(photo: { url: string | null; canAdd: boolean; busy: boolean }): string {
  if (photo.busy) return `<div class="field photo"><span class="label">Photo</span><span class="grow">Adding the photo…</span></div>`;
  const picker = (words: string) => `<label class="photo-add"><span class="textbtn">${words}</span><input type="file" id="photo-file" accept="image/*" capture="environment" hidden></label><div class="caption" id="photo-public">Photos are public: anyone with the page can see them. Its location is removed.</div>`;
  if (photo.url) {
    return `<div class="field photo"><span class="label">Photo</span><div class="grow"><img class="photo-img" id="photo-img" src="${escapeHtml(photo.url)}" alt="Photo of the water standing here" loading="lazy">${photo.canAdd ? picker("Change photo") : ""}</div></div>`;
  }
  return photo.canAdd ? `<div class="field photo"><span class="label">Photo</span><div class="grow">${picker("Add a photo")}</div></div>` : "";
}

/** The photos the API holds, by drawing id: what has one, the address of each, and putting one. */
let inFlight = 0;
/** How many photos are being made small or sent right now: the page is not reloaded for a new build under one (20-show-the-ground/16). */
export function photosInFlight(): number { return inFlight; }

export class PhotoClient {
  private have = new Set<string>();
  constructor(private voterId: () => string, private base: string = API_BASE) {}

  async refresh(): Promise<void> {
    const r = await fetchWithin(`${this.base}/photos`, {}, "GET /photos");
    if (!r.ok) throw new HttpError("GET /photos", r.status, await r.text());
    this.have = new Set(((await r.json()) as { ids: string[] }).ids);
  }
  has(id: string): boolean { return this.have.has(id); }
  urlOf(id: string): string | null { return this.have.has(id) ? `${this.base}/submissions/${encodeURIComponent(id)}/photo?v=${this.version(id)}` : null; }
  private versions = new Map<string, number>();
  private version(id: string): number { return this.versions.get(id) ?? 0; }

  /** Make the picked file small and plain, send it, and remember the drawing has one. Rejects with the reason in words. */
  async put(id: string, file: File): Promise<void> {
    const why = whyNotThisFile(file);
    if (why) throw new Error(why);
    inFlight++;
    try { await this.send(id, file); } finally { inFlight--; }
  }

  private async send(id: string, file: File): Promise<void> {
    const blob = await plainJpeg(file);
    const r = await fetchWithin(`${this.base}/submissions/${encodeURIComponent(id)}/photo`, { method: "PUT", headers: { "Content-Type": "image/jpeg", "X-Voter-Id": this.voterId() }, body: blob }, "PUT photo", 30_000);
    if (!r.ok) throw new HttpError("PUT photo", r.status, await r.text());
    this.have.add(id);
    this.versions.set(id, this.version(id) + 1); // a changed photo is a new address, so the old one is not shown from the cache
  }
}
