import { describe, expect, it } from "vitest";
import { MAX_SIDE, fitWithin, photoRowHtml, takesPhoto, whyNotThisFile } from "./88-attach-a-photo";

describe("the photo's size", () => {
  it("keeps the shape and brings the longer side down to 1280", () => {
    expect(fitWithin(4032, 3024)).toEqual({ w: MAX_SIDE, h: 960 });
    expect(fitWithin(3024, 4032)).toEqual({ w: 960, h: MAX_SIDE });
  });
  it("never enlarges a small picture, and never makes a side zero", () => {
    expect(fitWithin(400, 300)).toEqual({ w: 400, h: 300 });
    expect(fitWithin(10000, 1)).toEqual({ w: MAX_SIDE, h: 1 });
  });
});

describe("which files are taken", () => {
  it("only pictures, and not enormous ones", () => {
    expect(whyNotThisFile({ type: "image/jpeg", size: 3_000_000 })).toBeNull();
    expect(whyNotThisFile({ type: "application/pdf", size: 10 })).toMatch(/not a picture/);
    expect(whyNotThisFile({ type: "image/heic", size: 26_000_000 })).toMatch(/too big/);
  });
});

describe("the card's photo row", () => {
  it("offers Add a photo to its author when there is none, and nothing to anyone else", () => {
    expect(photoRowHtml({ url: null, canAdd: true, busy: false })).toContain("Add a photo");
    expect(photoRowHtml({ url: null, canAdd: false, busy: false })).toBe("");
  });
  it("shows the photo to everyone and lets only its author change it", () => {
    const url = "/api/submissions/abc/photo?v=0";
    expect(photoRowHtml({ url, canAdd: false, busy: false })).toContain(`src="${url}"`);
    expect(photoRowHtml({ url, canAdd: false, busy: false })).not.toContain("Change photo");
    expect(photoRowHtml({ url, canAdd: true, busy: false })).toContain("Change photo");
  });
  it("says that a photo is public, to the one who adds it", () => {
    expect(photoRowHtml({ url: null, canAdd: true, busy: false })).toMatch(/Photos are public/);
  });
  it("takes a photo from the phone's camera", () => {
    expect(photoRowHtml({ url: null, canAdd: true, busy: false })).toMatch(/accept="image\/\*" capture="environment"/);
  });
  it("escapes the address", () => {
    expect(photoRowHtml({ url: '"><script>', canAdd: false, busy: false })).not.toContain("<script>");
  });
});

describe("on Exit 12N's page", () => {
  it("no type takes a photo", () => { expect(takesPhoto("ponding-after-rain")).toBe(false); });
});
