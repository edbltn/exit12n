import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Scene, Vector3, type Mesh, type MeshLambertMaterial } from "three";
import { RIG, pitchDegFor, placeCamera, type Pose } from "./35-rig-the-camera";
import { MARKER, markerAtFrom, markerScale, markerYaw, pegman, showWhereTheCameraIs, underTheCamera, type MarkerGround } from "./73-show-where-the-camera-is";

/** A camera put where the rig puts it for a pose (the focus at height 0). */
function cameraAt(pose: Pose, pitchDeg = pitchDegFor(pose.distance)): PerspectiveCamera {
  const camera = new PerspectiveCamera(RIG.fovDeg, 16 / 10, 2, 30000);
  placeCamera(camera, pose, 0, pitchDeg);
  return camera;
}
const turn180 = (deg: number) => ((((deg % 360) + 540) % 360) - 180);

describe("the ground point under the camera", () => {
  it("is the camera's own X and Y (local metres: x east, y north), not the point it looks at", () => {
    const pose = { x: 40, y: -120, headingDeg: 34, distance: 300 };
    const camera = cameraAt(pose);
    const at = underTheCamera(camera);
    expect(at.x).toBeCloseTo(camera.position.x, 9);
    expect(at.y).toBeCloseTo(-camera.position.z, 9);
    expect(Math.hypot(at.x - pose.x, at.y - pose.y)).toBeGreaterThan(100); // well behind the focus at this pitch
  });
  it("faces the way the camera looks: the bearing from the camera to its focus, at every heading and zoom", () => {
    for (const headingDeg of [0, 34, 90, 135, 200, 271, 359]) for (const distance of [25, 100, 600, 4000]) {
      const pose = { x: 10, y: 20, headingDeg, distance };
      const { lookDeg } = underTheCamera(cameraAt(pose));
      expect(Math.abs(turn180(lookDeg - (headingDeg + 180)))).toBeLessThan(1e-6);
    }
  });
  it("still has a heading looking straight down (what is up on the screen)", () => {
    const { lookDeg } = underTheCamera(cameraAt({ x: 0, y: 0, headingDeg: 90, distance: 2000 }, 89.5));
    expect(Math.abs(turn180(lookDeg - 270))).toBeLessThan(1e-6);
  });
});

describe("the figure's turn", () => {
  it("points its front (+Z before the turn) along the bearing, on the ground's axes (east +X, north −Z)", () => {
    for (const lookDeg of [0, 45, 90, 180, 300]) {
      const front = new Vector3(0, 0, 1).applyAxisAngle(new Vector3(0, 1, 0), markerYaw(lookDeg)), r = (lookDeg * Math.PI) / 180;
      expect(front.x).toBeCloseTo(Math.sin(r), 9);
      expect(-front.z).toBeCloseTo(Math.cos(r), 9);
    }
  });
});

describe("the figure's size", () => {
  it("is true to scale (1.75 m) near enough to read, and never under the least on screen further out", () => {
    const pxFor = (d: number, scale: number) => (MARKER.heightM * scale * 800) / (2 * d * Math.tan((RIG.fovDeg / 2) * Math.PI / 180));
    expect(markerScale(20, 800, RIG.fovDeg)).toBe(1);
    expect(pxFor(20, 1)).toBeGreaterThan(MARKER.minPx);
    for (const d of [100, 700, 4000]) expect(pxFor(d, markerScale(d, 800, RIG.fovDeg))).toBeCloseTo(MARKER.minPx, 6);
    expect(markerScale(0, 800, RIG.fovDeg)).toBe(1);
    expect(markerScale(100, 0, RIG.fovDeg)).toBe(1);
  });
});

describe("the figure", () => {
  it("is one grey low-poly mesh, feet on 0 and 1.75 m tall, with a front", () => {
    const g = pegman();
    g.computeBoundingBox();
    const box = g.boundingBox!;
    expect(box.min.y).toBeCloseTo(0, 6);
    expect(box.max.y).toBeCloseTo(MARKER.heightM, 6);
    expect(g.index!.count / 3).toBeLessThan(250);   // a pegman's outline: legs, a body, two short arms, a head and a nose, on its disc
    // the nose: the furthest thing forward at head height, nothing as far back
    const pos = g.getAttribute("position"), col = g.getAttribute("color");
    let front = 0, back = 0, pale = 0, widest = 0;
    const grey = Math.fround(MARKER.grey);
    for (let i = 0; i < pos.count; i++) {
      const high = pos.getY(i) > MARKER.baseM + 1e-6;
      if (pos.getY(i) > 1.4) { front = Math.max(front, pos.getZ(i)); back = Math.max(back, -pos.getZ(i)); }
      if (pos.getY(i) > 0.85 && pos.getY(i) < 1.35) widest = Math.max(widest, Math.abs(pos.getX(i)));
      // one mid grey all the way up (Eric, 2026-11-20: "google streetview style (but gray)"); only the low disc it stands
      // on is pale, so the grey reads on grass and on dark ground, and from straight above
      if (high) expect([col.getX(i), col.getY(i), col.getZ(i)]).toEqual([grey, grey, grey]); else if (col.getX(i) > 0.8) pale++;
    }
    expect(MARKER.grey).toBeGreaterThan(0.3);
    expect(MARKER.grey).toBeLessThan(0.6);
    // two short arms angled out from the body: without them it reads as a pawn or a bollard, not a person (the shepherd, 2026-11-20)
    expect(widest).toBeGreaterThan(0.36);
    expect(widest).toBeLessThan(0.55);
    expect(front).toBeGreaterThan(back);
    expect(pale).toBeGreaterThan(0);
    // drawn in front of the trees, so in its own order, from the ground up: the disc first, the head last
    const index = g.index!, yOf = (k: number) => pos.getY(index.getX(k));
    expect(yOf(0)).toBeLessThanOrEqual(MARKER.baseM);
    expect(yOf(index.count - 1)).toBeGreaterThan(1.3); // the head: from 1.4 m up
    expect(pegman()).toBe(g); // one geometry, reused
  });
});

describe("where the marker stands", () => {
  it("is the point the camera looks at, the middle of the view, unless the address says ?marker=camera", () => {
    // Eric, 2026-11-20: under the camera itself the figure is off screen in the usual view, and he never saw it
    expect(markerAtFrom("")).toBe("focus");
    expect(markerAtFrom("?marker=focus")).toBe("focus");
    expect(markerAtFrom("?marker=else")).toBe("focus");
    expect(markerAtFrom("?marker=camera")).toBe("camera");
  });
});

/** A ground with a real camera and scene, a sloping surface, and frames run by hand. */
function fakeGround(pose: Pose, onBoard = true) {
  const hooks = new Set<() => void>();
  const camera = cameraAt(pose), scene = new Scene();
  let frames = 0;
  const ground: MarkerGround = {
    scene, camera, canvas: { clientHeight: 800 }, rig: { pose },
    surfaceHeightAt: (x, y) => 5 + 0.01 * x - 0.02 * y,
    region: { contains: () => onBoard },
    onFrame: (cb) => { hooks.add(cb); return () => hooks.delete(cb); },
    requestRender: () => { frames++; },
  };
  const move = (to: Pose) => { Object.assign(pose, to); placeCamera(camera, pose, 0, pitchDegFor(pose.distance)); };
  return { ground, scene, camera, frame: () => hooks.forEach((cb) => cb()), move, asked: () => frames, hooks };
}
const placeOf = (m: Mesh) => [m.position.x, m.position.y, m.position.z, m.rotation.y, m.scale.x, m.scale.y, m.scale.z, m.visible ? 1 : 0];

describe("the marker on the map", () => {
  it("stands on the ground under the camera, facing the way it looks, from the first frame", () => {
    const f = fakeGround({ x: 0, y: 0, headingDeg: 34, distance: 800 });
    const marker = showWhereTheCameraIs(f.ground, "camera");
    f.frame();
    const m = marker.mesh, cx = f.camera.position.x, cy = -f.camera.position.z;
    expect(f.scene.children).toContain(m);
    expect(m.position.x).toBeCloseTo(cx, 9);
    expect(-m.position.z).toBeCloseTo(cy, 9);
    expect(m.position.y).toBeCloseTo(5 + 0.01 * cx - 0.02 * cy, 9); // its feet on the surface there
    expect(m.rotation.y).toBeCloseTo(markerYaw(34 + 180), 9);
    expect(m.visible).toBe(true);
    // never hidden under a crown or behind a building: no depth test, drawn after everything else
    const mat = m.material as MeshLambertMaterial;
    expect([mat.depthTest, mat.depthWrite, mat.transparent]).toEqual([false, false, true]);
    expect(m.renderOrder).toBeGreaterThan(0);
  });
  it("does not move while the camera is still: 120 frames, the same numbers to the last bit", () => {
    const f = fakeGround({ x: 12, y: -30, headingDeg: 200, distance: 700 });
    const marker = showWhereTheCameraIs(f.ground, "camera");
    f.frame();
    const first = placeOf(marker.mesh);
    for (let k = 0; k < 120; k++) { f.frame(); expect(placeOf(marker.mesh)).toEqual(first); }
  });
  it("follows the camera on the very next frame, and only then", () => {
    const f = fakeGround({ x: 0, y: 0, headingDeg: 0, distance: 700 });
    const marker = showWhereTheCameraIs(f.ground, "camera");
    f.frame();
    const before = placeOf(marker.mesh);
    f.move({ x: 60, y: 25, headingDeg: 120, distance: 900 });
    expect(placeOf(marker.mesh)).toEqual(before); // nothing between frames: no timer, no animation
    f.frame();
    expect(marker.mesh.position.x).toBeCloseTo(f.camera.position.x, 9);
    expect(-marker.mesh.position.z).toBeCloseTo(-f.camera.position.z, 9);
    expect(marker.mesh.rotation.y).toBeCloseTo(markerYaw(300), 9);
  });
  it("is not drawn where the camera stands over no ground (off the board), and is again once it is back", () => {
    let on = false;
    const f = fakeGround({ x: 0, y: 0, headingDeg: 0, distance: 700 });
    f.ground.region.contains = () => on;
    const marker = showWhereTheCameraIs(f.ground, "camera");
    f.frame();
    expect(marker.mesh.visible).toBe(false);
    on = true; f.frame();
    expect(marker.mesh.visible).toBe(true);
  });
  it("the other reading (?marker=focus) stands on the point the camera looks at, facing the same way", () => {
    const pose = { x: 40, y: -120, headingDeg: 34, distance: 300 };
    const f = fakeGround(pose);
    const marker = showWhereTheCameraIs(f.ground, "focus");
    f.frame();
    expect(marker.mesh.position.x).toBeCloseTo(40, 9);
    expect(-marker.mesh.position.z).toBeCloseTo(-120, 9);
    expect(marker.mesh.rotation.y).toBeCloseTo(markerYaw(214), 9);
  });
  it("goes when it is taken away, with its frame hook", () => {
    const f = fakeGround({ x: 0, y: 0, headingDeg: 0, distance: 700 });
    const marker = showWhereTheCameraIs(f.ground, "camera");
    marker.remove();
    expect(f.scene.children).not.toContain(marker.mesh);
    expect(f.hooks.size).toBe(0);
  });
});
