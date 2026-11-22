import { describe, expect, it } from "vitest";
import { buildingsStartOn } from "./69-default-buildings";

describe("building visibility on arrival (Eric, 2026-11-22: everything on by default, replacing 11/20's buildings off)", () => {
  it("starts the buildings on for a visitor who has chosen nothing", () => {
    expect(buildingsStartOn(null)).toBe(true);
  });
  it("keeps a choice the visitor made: only a switch press writes the kept value, so '0' is theirs and stays off", () => {
    expect(buildingsStartOn("1")).toBe(true);
    expect(buildingsStartOn("0")).toBe(false);
  });
  it("reads anything else kept as nothing chosen", () => {
    expect(buildingsStartOn("")).toBe(true);
    expect(buildingsStartOn("off")).toBe(true);
  });
});
