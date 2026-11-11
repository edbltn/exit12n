import { describe, expect, it } from "vitest";
import { findLinked, linkParam, linkedKey, slugOf, urlWith } from "./82-link-to-a-proposal";

const ids = ["677c21af-b192-4f6b-9a20-39b4ecab8602", "a3c86ad96cb442bfa3650ab8713704b1", "677c21b0-0000-4000-8000-000000000000", "fcfde320-a983-4be8-9513-81f0db65d307"];
const subs = ids.map((id) => ({ id }));

describe("a proposal's link", () => {
  it("names it by a short id and a readable slug", () => {
    expect(slugOf("Basketball court")).toBe("basketball-court");
    expect(slugOf("Close it to cars!")).toBe("close-it-to-cars");
    expect(slugOf("Café & “Reading” garden")).toBe("cafe-reading-garden");
    expect(slugOf("")).toBe("");
    expect(linkParam(subs[3]!, "Tennis court", subs)).toBe("fcfde320-tennis-court");
    expect(linkParam(subs[1]!, "Basketball hoop", subs)).toBe("a3c86ad9-basketball-hoop");
  });
  it("lengthens the short id where two proposals share its start", () => {
    // 677c21af… and 677c21b0… part at the 8th character, so 8 is enough
    expect(linkParam(subs[0]!, "Fitness station", subs)).toBe("677c21af-fitness-station");
    const twins = [{ id: "abcdef12-1111" }, { id: "abcdef12-2222" }];
    expect(linkParam(twins[0]!, "Bench", twins)).toBe("abcdef121-bench");
  });
  it("finds the proposal by the id alone: the slug is decoration", () => {
    expect(findLinked("fcfde320-tennis-court", subs)?.id).toBe(ids[3]);
    expect(findLinked("fcfde320-a-renamed-thing", subs)?.id).toBe(ids[3]);
    expect(findLinked("fcfde320", subs)?.id).toBe(ids[3]);
    expect(findLinked("FCFDE320-Tennis-Court", subs)?.id).toBe(ids[3]);
    // the whole id, with or without its dashes
    expect(findLinked(ids[0]!, subs)?.id).toBe(ids[0]);
    expect(findLinked(ids[1]!, subs)?.id).toBe(ids[1]);
    expect(findLinked("abcdef121-bench", [{ id: "abcdef12-1111" }, { id: "abcdef12-2222" }])?.id).toBe("abcdef12-1111");
  });
  it("finds nothing for a proposal that is gone, a short or ambiguous key, or none", () => {
    expect(findLinked("deadbeef-gone", subs)).toBeNull();
    expect(findLinked("677c21-x", subs)).toBeNull();
    expect(findLinked("abcdef12-bench", [{ id: "abcdef12-1111" }, { id: "abcdef12-2222" }])).toBeNull();
    expect(findLinked("", subs)).toBeNull();
    expect(linkedKey("not hex at all")).toBeNull();
  });
  it("finds a drawing whose id is base 36 (newId where crypto.randomUUID is missing)", () => {
    const odd = [{ id: "k3j9xqz8p1mfh2t0" }, ...subs];
    const value = linkParam(odd[0]!, "Bench", odd);
    expect(value).toBe("k3j9xqz8-bench");
    expect(findLinked(value, odd)?.id).toBe("k3j9xqz8p1mfh2t0");
  });
  it("puts it in the address and takes it out, keeping everything else", () => {
    expect(urlWith("https://sphericalharmonics.org/exit12n/", "fcfde320-tennis-court")).toBe("https://sphericalharmonics.org/exit12n/?p=fcfde320-tennis-court");
    expect(urlWith("https://x.org/exit12n/?view=ramp&p=old#h", "new-one")).toBe("https://x.org/exit12n/?view=ramp&p=new-one#h");
    expect(urlWith("https://x.org/exit12n/?p=old&tip=0", null)).toBe("https://x.org/exit12n/?tip=0");
    expect(urlWith("https://x.org/exit12n/?p=old", null)).toBe("https://x.org/exit12n/");
  });
});
