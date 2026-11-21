import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector2, Vector3 } from "three";
import { CameraRig, RIG, buttonToLetGo, dampFactor, groundUnder, pitchDegFor, placeCamera, solveAnchor, touchPressIs, type Pose, isDoublePress, pressTurns } from "./35-rig-the-camera";
import { FIRST_VIEW } from "./36-open-at-the-ramp";

const flat = () => 0;
const slope = (x: number, y: number) => 0.05 * x + 0.02 * y;
const BOUNDS: [number, number, number, number] = [-5000, -5000, 5000, 5000];
const exit12nBounds = JSON.parse(readFileSync(join(__dirname, "..", "10-fetch-the-ground", "data", "region.json"), "utf8")) as { neighbourhood: { bounds: [number, number, number, number] } };

function camera(): PerspectiveCamera {
  const c = new PerspectiveCamera(RIG.fovDeg, 1280 / 800, 1, 1000);
  return c;
}

describe("the pitch curve", () => {
  it("passes through its knots: 14° at 25 m, 30° at 120 m, 45° at 250 m, 61° at 500 m, 69° at 800 m, 72° from 2 km", () => {
    for (const [d, p] of [[25, 14], [120, 30], [250, 45], [500, 61], [800, 69], [2000, 72], [4000, 72]] as const) expect(pitchDegFor(d)).toBeCloseTo(p, 9);
    expect(pitchDegFor(10)).toBeCloseTo(14, 9); // level below the nearest zoom
  });
  it("rises monotonically to 2 km and is level beyond", () => {
    let prev = -1;
    for (let d = RIG.minDistanceM; d <= 2000; d *= 1.05) { const p = pitchDegFor(d); expect(p).toBeGreaterThan(prev); prev = p; }
    for (let d = 2000; d <= RIG.maxDistanceM; d *= 1.2) expect(pitchDegFor(d)).toBeCloseTo(72, 9);
  });
  it("starts coming down around 600 to 800 m, and is oblique well before the ground", () => {
    expect(pitchDegFor(1200)).toBeGreaterThan(70); // still near top-down at a kilometre and more
    expect(pitchDegFor(650)).toBeLessThan(67); // coming down
    expect(pitchDegFor(300)).toBeLessThan(50);
    expect(pitchDegFor(60)).toBeLessThan(25);
  });
  it("takes an override (the ?pitch= debug param)", () => {
    expect(pitchDegFor(800, RIG, 30)).toBe(30);
  });
});

describe("placing the camera", () => {
  it("looks at the focus from the heading's bearing, at the zoom's pitch, with near and far from the distance", () => {
    const c = camera();
    const pose: Pose = { x: 100, y: 200, headingDeg: 90, distance: 400 };
    placeCamera(c, pose, 10, pitchDegFor(400));
    const p = (pitchDegFor(400) * Math.PI) / 180;
    expect(c.position.x).toBeCloseTo(100 + 400 * Math.cos(p), 6); // heading 90: the camera stands east of the focus
    expect(c.position.y).toBeCloseTo(10 + 400 * Math.sin(p), 6);
    expect(-c.position.z).toBeCloseTo(200, 6);
    const ndc = new Vector3(100, 10, -200).project(c);
    expect(Math.abs(ndc.x)).toBeLessThan(1e-9);
    expect(Math.abs(ndc.y)).toBeLessThan(1e-9);
    expect(c.near).toBeCloseTo(2, 9);
    expect(c.far).toBeCloseTo(10000, 9);
    placeCamera(c, { ...pose, distance: 30 }, 10, pitchDegFor(30));
    expect(c.near).toBe(RIG.minNearM);
  });
});

describe("zooming about the cursor", () => {
  it("keeps the ground point under the cursor while the distance and the pitch change", () => {
    for (const heightAt of [flat, slope]) {
      const c = camera();
      const pose: Pose = { x: 0, y: 0, headingDeg: 238, distance: 1200 };
      placeCamera(c, pose, heightAt(0, 0), pitchDegFor(pose.distance));
      const ndc = new Vector2(0.55, -0.35);
      const anchor = groundUnder(c, ndc, heightAt(0, 0), new Vector3())!;
      expect(anchor).not.toBeNull();
      for (const d of [600, 150, 40, 25]) {
        pose.distance = d;
        // the solve moves the focus, and on a slope the focus height with it: the rig re-solves every
        // frame with the height it has reached; four frames here
        for (let frame = 0; frame < 4; frame++) solveAnchor(c, pose, anchor, ndc, heightAt(pose.x, pose.y), pitchDegFor(d));
        placeCamera(c, pose, heightAt(pose.x, pose.y), pitchDegFor(d));
        const back = anchor.clone().project(c);
        expect(Math.hypot(back.x - ndc.x, back.y - ndc.y)).toBeLessThan(2e-3); // under a pixel at 1280 × 800
        const under = groundUnder(c, ndc, anchor.y, new Vector3())!;
        expect(under.distanceTo(anchor)).toBeLessThan(0.05); // and within 5 cm on the ground
      }
    }
  });
});

describe("the rig", () => {
  it("damps at 0.12 per 60 Hz frame, independent of the frame rate", () => {
    expect(dampFactor(RIG.damping, 1 / 60)).toBeCloseTo(0.12, 9);
    expect(1 - dampFactor(RIG.damping, 2 / 60)).toBeCloseTo(0.88 * 0.88, 9);
  });
  it("animates to a view, then settles and stops asking for frames within a second", () => {
    const rig = new CameraRig(camera(), { heightAt: slope, bounds: BOUNDS });
    rig.goTo({ x: 0, y: 0, headingDeg: 238, distance: 800 }, false);
    expect(rig.update(1 / 60)).toBe(false);
    rig.goTo({ x: -120, y: -150, headingDeg: 250, distance: 300 });
    let frames = 0;
    while (rig.update(1 / 60)) { frames++; if (frames > 600) break; }
    expect(frames).toBeLessThan(60);
    expect(rig.pose).toEqual({ x: -120, y: -150, headingDeg: 250, distance: 300 });
    expect(rig.moving).toBe(false);
  });
  it("clamps the focus to the bounds and the distance to its range", () => {
    const rig = new CameraRig(camera(), { heightAt: flat, bounds: BOUNDS });
    rig.goTo({ x: 0, y: 0, headingDeg: 0, distance: 800 }, false);
    rig.panBy(20000, -20000);
    rig.zoomBy(1e6);
    while (rig.update(1 / 60)) { /* settle */ }
    expect(rig.pose.x).toBe(5000);
    expect(rig.pose.y).toBe(-5000);
    expect(rig.pose.distance).toBe(RIG.maxDistanceM);
    rig.zoomBy(1e-6);
    while (rig.update(1 / 60)) { /* settle */ }
    expect(rig.pose.distance).toBe(RIG.minDistanceM);
  });
  it("uses the shipped compact board for Exit 12N's first view and its clamp", () => {
    const bounds = exit12nBounds.neighbourhood.bounds;
    const rig = new CameraRig(camera(), { heightAt: flat, bounds });
    rig.goTo(FIRST_VIEW, false);
    expect(rig.pose.x).toBeGreaterThanOrEqual(bounds[0]);
    expect(rig.pose.x).toBeLessThanOrEqual(bounds[2]);
    expect(rig.pose.y).toBeGreaterThanOrEqual(bounds[1]);
    expect(rig.pose.y).toBeLessThanOrEqual(bounds[3]);
    rig.goTo({ ...FIRST_VIEW, x: bounds[2] + 1000, y: bounds[1] - 1000 }, false);
    expect(rig.pose.x).toBe(bounds[2]);
    expect(rig.pose.y).toBe(bounds[1]);
  });
  it("keeps the camera clear of ground that rises behind it near the minimum zoom", () => {
    const bluff = (_x: number, y: number) => (y < -10 ? 40 : 0); // a 40 m bluff 10 m south of the focus
    const c = camera();
    const rig = new CameraRig(c, { heightAt: bluff, bounds: BOUNDS });
    rig.goTo({ x: 0, y: 0, headingDeg: 180, distance: RIG.minDistanceM }, false); // the camera stands south, over the bluff
    rig.update(1 / 60);
    expect(c.position.y).toBeGreaterThanOrEqual(42);
    const ndc = new Vector3(0, 0, 0).project(c);
    expect(Math.hypot(ndc.x, ndc.y)).toBeLessThan(1e-9); // still looking at the focus
  });
  it("turns the short way round", () => {
    const rig = new CameraRig(camera(), { heightAt: flat, bounds: BOUNDS });
    rig.goTo({ x: 0, y: 0, headingDeg: 350, distance: 800 }, false);
    rig.turnBy(20);
    rig.update(1 / 60);
    expect(rig.pose.headingDeg).toBeGreaterThan(350); // toward 10° through 0°, not back through 180°
    while (rig.update(1 / 60)) { /* settle */ }
    expect(rig.pose.headingDeg).toBeCloseTo(10, 9);
  });
});

describe("the double press", () => {
  it("is a second press soon after a click and near it (the press that turns the view while held)", () => {
    const click = { t: 1000, x: 200, y: 300 };
    expect(isDoublePress(click, { t: 1250, x: 204, y: 297 })).toBe(true);
    expect(isDoublePress(click, { t: 1000 + RIG.doublePressMs + 1, x: 200, y: 300 })).toBe(false); // too late
    expect(isDoublePress(click, { t: 1100, x: 200 + RIG.doublePressPx + 1, y: 300 })).toBe(false); // too far
    expect(isDoublePress(null, { t: 1100, x: 200, y: 300 })).toBe(false);
  });
});

describe("a finger on the map with an object armed: a pan or a hold (F-10)", () => {
  it("is a pan once it moves past the slop before the hold time", () => {
    expect(touchPressIs(RIG.pressSlopPx + 1, RIG.touchHoldMs - 1)).toBe("pan");
    expect(touchPressIs(150, 40)).toBe("pan");
  });
  it("is a hold (the ghost in the hand) once it stays within the slop for the hold time, whatever it does after", () => {
    expect(touchPressIs(RIG.pressSlopPx, RIG.touchHoldMs)).toBe("hold");
    expect(touchPressIs(80, RIG.touchHoldMs + 200)).toBe("hold");
  });
  it("is undecided while it is young and still (a tap lifted now places through the click)", () => {
    expect(touchPressIs(0, 0)).toBeNull();
    expect(touchPressIs(RIG.pressSlopPx, RIG.touchHoldMs - 1)).toBeNull();
  });
  it("holds about 150 ms", () => { expect(RIG.touchHoldMs).toBeGreaterThanOrEqual(120); expect(RIG.touchHoldMs).toBeLessThanOrEqual(200); });
});

describe("a button clicked with a pointer gives the keys back to the map (F-11)", () => {
  const button = { tagName: "BUTTON" };
  const inside = (b: object | null) => ({ closest: (sel: string) => (sel === "button" ? b : null) });
  it("lets go of a button (or a glyph inside one) clicked with a mouse or a finger", () => {
    expect(buttonToLetGo({ detail: 1, target: inside(button) })).toBe(button);
    expect(buttonToLetGo({ detail: 2, target: inside(button) })).toBe(button);
  });
  it("keeps the focus where the keyboard put it (Enter or Space on a button: detail 0)", () => {
    expect(buttonToLetGo({ detail: 0, target: inside(button) })).toBeNull();
  });
  it("leaves anything that is not a button alone (a text field, a slider, the canvas)", () => {
    expect(buttonToLetGo({ detail: 1, target: inside(null) })).toBeNull();
    expect(buttonToLetGo({ detail: 1, target: null })).toBeNull();
    expect(buttonToLetGo({ detail: 1, target: {} })).toBeNull();
  });
});

describe("following a heading (the phone's compass, 39)", () => {
  const settle = (rig: CameraRig) => { let n = 0; while (rig.update(1 / 60) && n++ < 5000) { /* settle */ } };
  const at = (): CameraRig => {
    const rig = new CameraRig(camera(), { heightAt: flat, bounds: BOUNDS });
    rig.goTo({ x: 0, y: 0, headingDeg: 30, distance: 300 }, false);
    return rig;
  };
  it("turns the view to the heading, damped, and keeps to it as it changes", () => {
    const rig = at();
    rig.follow(120);
    expect(rig.following).toBe(true);
    rig.update(1 / 60);
    expect(rig.pose.headingDeg).toBeGreaterThan(30);
    expect(rig.pose.headingDeg).toBeLessThan(120); // smoothly, not at once
    settle(rig);
    expect(rig.pose.headingDeg).toBeCloseTo(120, 6);
    rig.follow(100);
    settle(rig);
    expect(rig.pose.headingDeg).toBeCloseTo(100, 6);
  });
  it("leaves the focus and the zoom to the hand: a pan and a zoom do not end it", () => {
    const rig = at();
    rig.follow(120);
    rig.panBy(40, -20);
    rig.zoomBy(0.5);
    settle(rig);
    expect(rig.following).toBe(true);
    expect(rig.pose.x).toBeCloseTo(40, 3);
    expect(rig.pose.distance).toBeCloseTo(150, 3);
    expect(rig.pose.headingDeg).toBeCloseTo(120, 6);
  });
  it("is taken back by a hand that turns the view, and says so once", () => {
    for (const turn of [(r: CameraRig) => r.turnBy(15), (r: CameraRig) => r.setHeading(200), (r: CameraRig) => r.steer("turn-left", true)]) {
      const rig = at();
      let taken = 0;
      rig.onHeadingTaken = () => { taken++; };
      rig.follow(120);
      settle(rig);
      turn(rig);
      expect(rig.following).toBe(false);
      expect(taken).toBe(1);
    }
  });
  it("is taken back by a move to a pose with a heading of its own (a named view, a proposal's best angle)", () => {
    const rig = at();
    let taken = 0;
    rig.onHeadingTaken = () => { taken++; };
    rig.follow(120);
    settle(rig);
    rig.goTo({ x: 50, y: 50, headingDeg: 300, distance: 200 });
    expect(rig.following).toBe(false);
    expect(taken).toBe(1);
    settle(rig);
    expect(rig.pose.headingDeg).toBeCloseTo(300, 6);
  });
  it("survives a move that keeps the heading the view has (a place found by voice, the flight to where you stand)", () => {
    const rig = at();
    rig.follow(120);
    rig.update(1 / 60); // mid-turn: the pose is still on its way to 120
    rig.goTo({ x: 50, y: 50, headingDeg: rig.state().heading, distance: 200 });
    expect(rig.following).toBe(true);
    settle(rig);
    expect(rig.pose.headingDeg).toBeCloseTo(120, 6);
    expect(rig.pose.x).toBeCloseTo(50, 3);
    void rig.fly({ x: 0, y: 0, headingDeg: rig.target.headingDeg, distance: 150 }, 1200);
    expect(rig.following).toBe(true);
  });
  it("does not stop a flight: the flight lands on the followed heading", async () => {
    const rig = at();
    const landed = rig.fly({ x: 80, y: 80, headingDeg: 30, distance: 150 }, 40);
    rig.follow(120);
    expect(rig.flying).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    rig.update(1 / 60);
    expect(await landed).toBe(true);
    settle(rig);
    expect(rig.following).toBe(true);
    expect(rig.pose.x).toBeCloseTo(80, 3);
    expect(rig.pose.headingDeg).toBeCloseTo(120, 6);
  });
  it("can be taken back before the first heading comes (the compass was turned on and has not read yet)", () => {
    const rig = at();
    let taken = 0;
    rig.onHeadingTaken = () => { taken++; };
    rig.awaitHeading();
    expect(rig.following).toBe(false);
    rig.panBy(10, 10); // not a turn
    rig.goTo({ x: 5, y: 5, headingDeg: rig.target.headingDeg, distance: 200 }); // keeps the heading
    expect(taken).toBe(0);
    rig.turnBy(20);
    expect(taken).toBe(1);
    rig.turnBy(20); // told once
    expect(taken).toBe(1);
    // and a heading that does come is followed as ever
    rig.awaitHeading();
    rig.follow(250);
    settle(rig);
    expect(rig.pose.headingDeg).toBeCloseTo(250, 6);
    expect(taken).toBe(1);
  });
  it("lets go when told to, leaving the view as it is", () => {
    const rig = at();
    let taken = 0;
    rig.onHeadingTaken = () => { taken++; };
    rig.follow(120);
    settle(rig);
    rig.follow(null);
    expect(rig.following).toBe(false);
    expect(taken).toBe(0); // the compass let go itself: nobody took it
    settle(rig);
    expect(rig.pose.headingDeg).toBeCloseTo(120, 6);
  });
});

describe("which press turns the view (steering)", () => {
  it("a right-drag always turns; a Shift-drag turns only where Shift is free (no selection box takes it)", () => {
    expect(pressTurns({ button: 2 }, false)).toBe(true);
    expect(pressTurns({ button: 2, shiftKey: true }, true)).toBe(true);
    // Riverside (no multi-select): Shift-drag turns the view, as it always did there
    expect(pressTurns({ button: 0, shiftKey: true }, true)).toBe(true);
    // Exit 12N (a Shift-drag draws a selection box): the rig leaves it alone
    expect(pressTurns({ button: 0, shiftKey: true }, false)).toBe(false);
    expect(pressTurns({ button: 0 }, true)).toBe(false);
    expect(pressTurns({ button: 0, shiftKey: false }, true)).toBe(false);
  });
});
