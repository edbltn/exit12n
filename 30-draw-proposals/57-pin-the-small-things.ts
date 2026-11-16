// A drawing too small on the screen to see gets a pin (Eric, 2026-11-16: a drinking fountain he had placed "is not visible
// on the map"). A fountain is 1.5 m across: from the 140 m the app comes in to after placing it, or from the first view, it is
// a few pixels under the trees. So each placed object stands as it always did, to its true size, and while it measures fewer
// than PIN_BELOW_PX on the screen a small round pin floats over it: the type's own picture in a ring of its colour, the
// same size at any zoom, gone once the object itself is plain. A pin is a thing to tap: it selects the drawing. It is
// a button over the map, and the map's all the same: a drag that starts on it pans, a second finger pinches, the wheel
// zooms, as anywhere on the map (the review of 2026-11-16: a pin swallowed the pan, and a pinch on pins zoomed the page).
import type { CSS2DObject as CSS2DObjectType } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { RIG } from "@show-the-ground/35-rig-the-camera";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { lengthOf, type Submission } from "@vote-on-proposals/20-describe-a-submission";

/** An object that measures fewer pixels than this across, on the screen, is pinned. */
export const PIN_BELOW_PX = 40;
/** The pin's diameter on the screen (px): a fingertip's, within the 44 px a touch target wants with its margin. */
const PIN_PX = 30;

/** How far a mouse may move between press and release and still have clicked (a finger has the rig's own slop). */
const MOUSE_TAP_PX = 5;

/** Whether a press that went down at `down` and ended at `up` was a tap: let go, not taken away, within `slopPx` of
 *  where it went down, with no other finger down while it lasted. Anything else was the map's: a pan, a pinch. */
export function isTap(down: { x: number; y: number; alone: boolean }, up: { x: number; y: number; type: string }, slopPx: number): boolean {
  return up.type === "pointerup" && down.alone && Math.hypot(up.x - down.x, up.y - down.y) <= slopPx;
}

/** Pixels in a metre, at `distanceM` from a camera with a `fovDeg` vertical field of view over a `heightPx` view. */
export function pxPerMetre(distanceM: number, fovDeg: number, heightPx: number): number {
  return heightPx / (2 * Math.max(distanceM, 0.01) * Math.tan((fovDeg * Math.PI) / 360));
}

/** Whether an object `sizeM` across, `distanceM` away, is too small to see without a pin. */
export function showsPin(sizeM: number, distanceM: number, fovDeg: number, heightPx: number): boolean {
  return sizeM * pxPerMetre(distanceM, fovDeg, heightPx) < PIN_BELOW_PX;
}

/** What a pin shows: the same until the thing's type, colour, size or place changes. */
export function pinKey(s: Pick<Submission, "typeId" | "color" | "widthM" | "coords"> & { lengthM?: number | null; shape?: string }): string {
  return `${s.typeId}|${s.color}|${s.widthM}|${s.lengthM ?? ""}|${s.shape ?? ""}|${s.coords[0]!.join(",")}`;
}

interface Pin { key: string; obj: CSS2DObjectType; sizeM: number; img: HTMLImageElement }

export class Pins {
  private readonly pins = new Map<string, Pin>();
  constructor(private readonly ground: Ground, private readonly pictureOf: (typeId: string) => string, private readonly onTap: (id: string) => void) {
    ground.onFrame(() => this.update());
  }

  /** Bring the pins in step with the point drawings shown. */
  sync(shown: readonly Submission[]): void {
    const keep = new Set<string>();
    for (const s of shown) {
      if (s.kind !== "point") continue;
      keep.add(s.id);
      const key = pinKey(s), at = s.coords[0]!;
      let p = this.pins.get(s.id);
      if (p && p.key !== key) { this.drop(s.id); p = undefined; }
      if (!p) p = this.make(s, key);
      const picture = this.pictureOf(s.typeId); // it may have come since
      if (p.img.getAttribute("src") !== picture) p.img.src = picture;
      p.obj.position.set(at[0], this.ground.surfaceHeightAt(at[0], at[1]) + 0.3, -at[1]);
    }
    for (const id of [...this.pins.keys()]) if (!keep.has(id)) this.drop(id);
    this.update();
  }

  private make(s: Submission, key: string): Pin {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "object-pin";
    el.style.setProperty("--pin-color", s.color);
    el.style.setProperty("--pin-px", `${PIN_PX}px`);
    el.title = nameOf(s);
    el.setAttribute("aria-label", nameOf(s));
    el.innerHTML = `<img alt="" draggable="false">`;
    el.addEventListener("pointerdown", (e) => this.press(s.id, el, e));
    el.addEventListener("wheel", (e) => this.ground.rig.wheelFromAbove(e), { passive: false });
    el.addEventListener("contextmenu", (e) => e.preventDefault()); // a right-button drag turns the view, as on the map
    // a click no pointer made (Enter or Space on the pin); a finger's or a mouse's is told from a pan in `press`
    el.addEventListener("click", (e) => { e.stopPropagation(); if (e.detail === 0) this.onTap(s.id); });
    const obj = new CSS2DObject(el);
    obj.center.set(0.5, 1); // its foot on the thing
    this.ground.scene.add(obj);
    const pin: Pin = { key, obj, sizeM: Math.min(s.widthM, lengthOf(s)), img: el.querySelector("img")! };
    this.pins.set(s.id, pin);
    return pin;
  }

  /** A press on a pin is a press on the map: the camera takes it (a drag pans from under the pin, a second finger
   *  pinches). Let go where it went down, alone, it was a tap, and selects the drawing. */
  private press(id: string, el: HTMLElement, ev: PointerEvent): void {
    const down = { x: ev.clientX, y: ev.clientY, alone: ev.isPrimary };
    const slop = ev.pointerType === "touch" ? RIG.touchTapSlopPx : MOUSE_TAP_PX;
    const another = (e: PointerEvent) => { if (e.pointerId !== ev.pointerId) down.alone = false; };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== ev.pointerId) return;
      window.removeEventListener("pointerdown", another, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      el.blur(); // a pin pressed by a pointer does not keep the focus (the drawing's keys would go to it); one reached by the keyboard does
      // after the tap's own click has gone, so the card that comes up under the finger is not what that click lands on
      if (ev.button === 0 && isTap(down, { x: e.clientX, y: e.clientY, type: e.type }, slop)) setTimeout(() => this.onTap(id), 0);
    };
    window.addEventListener("pointerdown", another, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    this.ground.rig.pressFromAbove(ev);
  }

  private drop(id: string): void {
    const p = this.pins.get(id);
    if (!p) return;
    this.ground.scene.remove(p.obj);
    p.obj.element.remove();
    this.pins.delete(id);
  }

  /** Show each pin whose object is small on the screen now. Called every frame; true when any changed. */
  update(): boolean {
    const cam = this.ground.camera, h = this.ground.canvas.clientHeight || 1;
    let changed = false;
    for (const p of this.pins.values()) {
      const on = showsPin(p.sizeM, cam.position.distanceTo(p.obj.position), cam.fov, h);
      if (p.obj.visible !== on) { p.obj.visible = on; changed = true; }
    }
    return changed;
  }

  /** The pins now shown (for the checks). */
  shown(): { id: string; typeId: string }[] {
    return [...this.pins.entries()].filter(([, p]) => p.obj.visible).map(([id, p]) => ({ id, typeId: p.key.split("|")[0]! }));
  }
}
