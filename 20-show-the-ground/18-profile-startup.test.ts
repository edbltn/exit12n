import { describe, expect, it } from "vitest";
import { profileEnabled } from "./18-profile-startup";

describe("startup profiling", () => {
  it("is off unless the explicit query flag is present", () => {
    expect(profileEnabled("?profile=1")).toBe(true);
    expect(profileEnabled("?profile=0")).toBe(false);
    expect(profileEnabled("")).toBe(false);
  });
});
