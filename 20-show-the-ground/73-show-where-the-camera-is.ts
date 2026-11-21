// Where the camera is, as a person on the map (Eric, 2026-11-20: "Put a person marker on the map itself ... like
// Google's Street View pegman, but white ... It follows the camera in real time: the marker sits on the ground texture
// at the camera's position. Map the camera's X/Y (from its XYZ position) to the marker's X/Y on the texture, update it
// every frame, and orient it to the camera angle ... the marker must never move on its own"; "the same on mobile as on
// desktop"; "a 3D figure standing on the map, not a flat 2D icon or sprite. Keep it white and low-poly").
//
// One pale-blue ghost figure, a Street View pegman's outline (Eric, 2026-11-21: no plinth, the cyan of the region
// highlight, translucent and unlit): legs, a body, two short arms and a head in one shared cyan (184 triangles, one
// geometry made once, one material, no shadow), its feet on
// the ground at the point the camera looks at, the middle of the view (`?marker=camera`: straight under the camera,
// which is off screen in the usual view), turned to face the way the camera looks, and drawn in front of the trees and
// the buildings (as the pin where the phone is, 39), so a crown never hides it. It
// is placed from the camera on every frame the map draws and by nothing else: no timer, no animation, no position from
// the phone. A still camera draws no frames, so the figure is still.
//
// Its size: 1.75 m, true to scale, wherever that is at least MARKER.minPx tall on screen; further out it is drawn larger
// so that it stays that tall (a person 700 m away is under 2 px).
//
// Where the camera stands over no ground (off the board's edge) there is nothing to stand on, and it is not drawn.
//
// Which area has it is the caller's to say (05-start-the-app: where the one bar is, Exit 12N); this file reads no area.
//
// The other reading, kept for comparison (`?marker=camera`): the figure straight under the camera, Eric's first words.
// From the usual view that spot is behind the bottom of the screen, so nobody saw it; the default is the middle of the view.
import { BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, MathUtils, Mesh, MeshBasicMaterial, MeshLambertMaterial, SphereGeometry, Vector3, type Camera, type Object3D } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { palette } from "./38-choose-the-palette";

/** The figure: its height (m), the least it is drawn at (px, standing side-on to the camera), the material's colour
 *  (the shipped cyan is on the vertices), and its name in the scene. The grey-disc fields preserve `?figure=before`
 *  for a visual comparison only. */
export const MARKER = { heightM: 1.75, minPx: 40, colour: 0xffffff, grey: 0.34, baseM: 0.06, baseRadiusM: 0.5, baseGrey: 0.92, name: "camera-marker" };

/** Where the figure stands: on the point the camera looks at (the middle of the view), or under the camera itself. */
export type MarkerAt = "camera" | "focus";
export function markerAtFrom(search: string): MarkerAt {
  return new URLSearchParams(search).get("marker") === "camera" ? "camera" : "focus";
}

/** The shipped smaller person is A. `before` and B are comparison models, reachable only by the debug address. */
export type FigureVariant = "before" | "a" | "b";
export function figureVariantFrom(search: string): FigureVariant {
  const figure = new URLSearchParams(search).get("figure");
  return figure === "before" || figure === "b" ? figure : "a";
}

const forward = new Vector3(), up = new Vector3();
/** The ground point straight under a camera (local metres: x east, y north; the scene's z runs south) and the bearing
 *  it looks along (degrees clockwise from north). The bearing is that of the view's forward and its up together, on the
 *  ground: they point the same way there at every pitch, and one of them is never zero (looking straight down, up is all of it). */
export function underTheCamera(camera: Camera): { x: number; y: number; lookDeg: number } {
  const e = camera.matrixWorld.elements;
  up.set(e[4]!, e[5]!, e[6]!);
  forward.set(-e[8]!, -e[9]!, -e[10]!).add(up);
  return { x: camera.position.x, y: -camera.position.z, lookDeg: MathUtils.euclideanModulo(MathUtils.radToDeg(Math.atan2(forward.x, -forward.z)), 360) };
}

/** The turn about the vertical (radians) that points the figure's front (+Z) along a bearing. */
export function markerYaw(lookDeg: number): number {
  return Math.PI - MathUtils.degToRad(lookDeg);
}

/** How many times its true size the figure is drawn, `distanceM` from a camera whose view is `viewHeightPx` tall. */
export function markerScale(distanceM: number, viewHeightPx: number, fovDeg: number): number {
  if (!(distanceM > 0) || !(viewHeightPx > 0)) return 1;
  const metresPerPixel = (2 * distanceM * Math.tan(MathUtils.degToRad(fovDeg) / 2)) / viewHeightPx;
  return Math.max(1, (MARKER.minPx * metresPerPixel) / MARKER.heightM);
}

const made: Partial<Record<FigureVariant, BufferGeometry>> = {};
/** One colour on every vertex of a part. */
function tinted<G extends BufferGeometry>(g: G, colour: Color): G {
  return g.setAttribute("color", new BufferAttribute(new Float32Array(g.getAttribute("position").count * 3).map((_, i) => [colour.r, colour.g, colour.b][i % 3]!), 3));
}

/** The figure in metres, feet on 0, facing +Z: its shipped A form loses the tiny nose and plinth, leaving five shapes. B keeps
 *  the same silhouette with fewer sides. `before` exists only to make the reduction reviewable. Each is made once. */
export function pegman(variant: FigureVariant = "a"): BufferGeometry {
  if (made[variant]) return made[variant]!;
  const segments = variant === "b" ? { body: 6, arm: 4, headWidth: 6, headHeight: 4, base: 8 } : { body: 8, arm: 5, headWidth: 8, headHeight: 6, base: 10 };
  const flat = 0.62;
  const legs = new CylinderGeometry(0.17, 0.09, 0.8, segments.body).scale(1, 1, flat).translate(0, 0.4, 0);
  const body = new CylinderGeometry(0.26, 0.17, 0.6, segments.body).scale(1, 1, flat).translate(0, 1.1, 0);
  // A slight forward set still says which way the nose-less simpler figure faces.
  const head = new SphereGeometry(0.2, segments.headWidth, segments.headHeight).translate(0, MARKER.heightM - 0.2, variant === "before" ? 0 : 0.035);   // a pegman's head is large for its body
  // two short arms, angled a little out from the shoulders: what makes it a person and not a pawn
  const arm = (side: number) => new CylinderGeometry(0.065, 0.05, 0.5, segments.arm).rotateZ(side * 0.45).translate(side * 0.36, 1.12, 0);
  const nose = new ConeGeometry(0.06, 0.16, 4).rotateX(Math.PI / 2).translate(0, MARKER.heightM - 0.21, 0.25);
  // In the order it is drawn (no depth test: see the mesh), from the ground up and the nose before the head. The
  // camera is always behind and above the figure (it faces the way the camera looks), so this order is the right one.
  const person = [legs, body, arm(-1), arm(1), ...(variant === "before" ? [nose] : []), head];
  const grey = new Color().setScalar(MARKER.grey), blue = new Color(palette.study.line);
  const parts = variant === "before"
    ? [tinted(new CylinderGeometry(MARKER.baseRadiusM, MARKER.baseRadiusM, MARKER.baseM, segments.base).translate(0, MARKER.baseM / 2, 0), new Color().setScalar(MARKER.baseGrey)), ...person.map((p) => tinted(p, grey))]
    : person.map((p) => tinted(p, blue));
  made[variant] = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return made[variant]!;
}

/** What the marker needs of the ground (20/00's Ground has it all). */
export interface MarkerGround {
  scene: Object3D;
  camera: Camera & { fov?: number };
  canvas: { clientHeight: number };
  rig: { pose: { x: number; y: number } };
  surfaceHeightAt(x: number, y: number): number;
  region: { contains(x: number, y: number): boolean };
  onFrame(cb: () => void): () => void;
  requestRender(): void;
}

/** Stand the figure on the map and keep it under the camera: placed on every frame, from the camera alone. */
export function showWhereTheCameraIs(ground: MarkerGround, at: MarkerAt = markerAtFrom(typeof location === "undefined" ? "" : location.search), figure: FigureVariant = figureVariantFrom(typeof location === "undefined" ? "" : location.search)): { mesh: Mesh; remove(): void } {
  // no depth test, and after everything else: in front of the crowns, the buildings and the ground between
  const material = figure === "before"
    ? new MeshLambertMaterial({ color: MARKER.colour, vertexColors: true, flatShading: true, depthTest: false, depthWrite: false, transparent: true })
    : new MeshBasicMaterial({ color: palette.study.line, vertexColors: true, depthTest: false, depthWrite: false, transparent: true, opacity: 0.72 });
  const mesh = new Mesh(pegman(figure), material);
  mesh.name = MARKER.name;
  mesh.renderOrder = 1000;
  const feet = new Vector3();
  const place = (): void => {
    const { camera } = ground, under = underTheCamera(camera);
    const x = at === "focus" ? ground.rig.pose.x : under.x, y = at === "focus" ? ground.rig.pose.y : under.y;
    mesh.visible = ground.region.contains(x, y);
    if (!mesh.visible) return;
    feet.set(x, ground.surfaceHeightAt(x, y), -y);
    mesh.position.copy(feet);
    mesh.rotation.y = markerYaw(under.lookDeg);
    mesh.scale.setScalar(markerScale(camera.position.distanceTo(feet), ground.canvas.clientHeight, camera.fov ?? 50));
  };
  const off = ground.onFrame(place);
  ground.scene.add(mesh);
  ground.requestRender();
  return { mesh, remove() { off(); ground.scene.remove(mesh); mesh.material.dispose(); ground.requestRender(); } };
}
