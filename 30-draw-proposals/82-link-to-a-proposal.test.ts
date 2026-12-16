import { describe, expect, it } from "vitest";
import { findLinked, linkParam, linkedKey, slugOf, urlWith } from "./82-link-to-a-proposal";

const ids = ["600000af-0000-4000-8000-000000000001", "a0000002000040008000000000000002", "600000b0-0000-4000-8000-000000000000", "f0000004-0000-4000-8000-000000000004"];
const subs = ids.map((id) => ({ id }));

describe("a proposal's link", () => {
  it("names it by a short id and a readable slug", () => {
    expect(slugOf("Basketball court")).toBe("basketball-court");
    expect(slugOf("Close it to cars!")).toBe("close-it-to-cars");
    expect(slugOf("Café & “Reading” garden")).toBe("cafe-reading-garden");
    expect(slugOf("")).toBe("");
    expect(linkParam(subs[3]!, "Tennis court", subs)).toBe("f0000004-tennis-court");
    expect(linkParam(subs[1]!, "Basketball hoop", subs)).toBe("a0000002-basketball-hoop");
  });
  it("lengthens the short id where two proposals share its start", () => {
    // 600000af… and 600000b0… part at the 8th character, so 8 is enough
    expect(linkParam(subs[0]!, "Fitness station", subs)).toBe("600000af-fitness-station");
    const twins = [{ id: "abcdef12-1111" }, { id: "abcdef12-2222" }];
    expect(linkParam(twins[0]!, "Bench", twins)).toBe("abcdef121-bench");
  });
  it("finds the proposal by the id alone: the slug is decoration", () => {
    expect(findLinked("f0000004-tennis-court", subs)?.id).toBe(ids[3]);
    expect(findLinked("f0000004-a-renamed-thing", subs)?.id).toBe(ids[3]);
    expect(findLinked("f0000004", subs)?.id).toBe(ids[3]);
    expect(findLinked("F0000004-Tennis-Court", subs)?.id).toBe(ids[3]);
    // the whole id, with or without its dashes
    expect(findLinked(ids[0]!, subs)?.id).toBe(ids[0]);
    expect(findLinked(ids[1]!, subs)?.id).toBe(ids[1]);
    expect(findLinked("abcdef121-bench", [{ id: "abcdef12-1111" }, { id: "abcdef12-2222" }])?.id).toBe("abcdef12-1111");
  });
  it("finds nothing for a proposal that is gone, a short or ambiguous key, or none", () => {
    expect(findLinked("deadbeef-gone", subs)).toBeNull();
    expect(findLinked("600000-x", subs)).toBeNull();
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
    expect(urlWith("https://sphericalharmonics.org/exit12n/", "f0000004-tennis-court")).toBe("https://sphericalharmonics.org/exit12n/?p=f0000004-tennis-court");
    expect(urlWith("https://x.org/exit12n/?view=ramp&p=old#h", "new-one")).toBe("https://x.org/exit12n/?view=ramp&p=new-one#h");
    expect(urlWith("https://x.org/exit12n/?p=old&tip=0", null)).toBe("https://x.org/exit12n/?tip=0");
    expect(urlWith("https://x.org/exit12n/?p=old", null)).toBe("https://x.org/exit12n/");
  });
});
