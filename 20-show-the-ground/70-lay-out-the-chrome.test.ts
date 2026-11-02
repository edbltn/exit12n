import { describe, expect, it } from "vitest";
import { yoursHiddenWords } from "./70-lay-out-the-chrome";

describe("the rail's 'Yours, hidden' line", () => {
  it("counts my hidden drawings and names the first two", () => {
    expect(yoursHiddenWords([])).toBe("");
    expect(yoursHiddenWords(["Bench"])).toBe("Yours, hidden: 1 (Bench)");
    expect(yoursHiddenWords(["Bench", "Tree"])).toBe("Yours, hidden: 2 (Bench, Tree)");
    expect(yoursHiddenWords(["Bench", "Tree", "Planter", "Lamp"])).toBe("Yours, hidden: 4 (Bench, Tree and 2 more)");
  });
});
