import { describe, expect, it } from "vitest";
import { TIP, cameraTipLines } from "./75-explain-the-camera";

describe("the camera's tip", () => {
  it("names the mouse's gestures, the double-click held among them", () => {
    const { gestures, selection } = cameraTipLines(false, false);
    expect(gestures).toBe("Drag to pan · Right-drag or Shift-drag to rotate · Scroll to zoom · Double-click and hold to rotate");
    expect(selection).toBeNull();
  });
  it("adds how to turn the selection when there is one", () => {
    expect(cameraTipLines(false, true).selection).toBe("R or the knob rotates it");
  });
  it("gives fingers their own gestures", () => {
    expect(cameraTipLines(true, false).gestures).toContain("Two fingers twist to rotate");
    expect(cameraTipLines(true, false).gestures).not.toContain("Right-drag");
  });
  it("stays about six seconds", () => {
    expect(TIP.showMs).toBe(6000);
  });
});
