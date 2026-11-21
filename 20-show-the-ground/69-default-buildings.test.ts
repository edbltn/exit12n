import { describe, expect, it } from "vitest";
import { buildingsStartOn } from "./69-default-buildings";

describe("building visibility on arrival", () => {
  it("starts Exit 12N without buildings on a first visit", () => {
    expect(buildingsStartOn("", null)).toBe(false);
  });
  it("respects a visitor's saved choice", () => {
    expect(buildingsStartOn("", "1")).toBe(true);
    expect(buildingsStartOn("", "0")).toBe(false);
  });
  it("preserves other areas' default and saved choices", () => {
    expect(buildingsStartOn("riverside-85-120", null)).toBe(true);
    expect(buildingsStartOn("riverside-85-120", "0")).toBe(false);
  });
});
