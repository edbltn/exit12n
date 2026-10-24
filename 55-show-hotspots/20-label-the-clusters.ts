// The cluster labels ("Add tree +5" at a cluster's top drawing), written through the ground's
// text when 20-show-the-ground/62-letter-the-ground.ts is there (text laid flat on the map),
// else as small CSS2D labels standing over the spot. The module is looked for at build time,
// so the switch needs no edit here.
import { Vector3 } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";

export interface GroundLabel { text: string; x: number; y: number; colour: string; sizeM: number; angle?: number }
export interface GroundText {
  set(id: string, label: GroundLabel): void;
  remove(id: string): void;
}

const lettering = import.meta.glob<{ groundText?: GroundText }>("../20-show-the-ground/62-letter-the-ground.ts", { eager: true });

/** The ground's own text when the lettering step exists, else CSS2D labels in the scene. */
export function labelsFor(ground: Ground): GroundText {
  const found = Object.values(lettering)[0]?.groundText;
  return found ?? css2dLabels(ground);
}

function css2dLabels(ground: Ground): GroundText {
  const shown = new Map<string, CSS2DObject>();
  return {
    set(id, l) {
      let obj = shown.get(id);
      if (!obj) {
        const el = document.createElement("div");
        el.className = "hotspot-label";
        el.style.pointerEvents = "none";
        obj = new CSS2DObject(el);
        ground.scene.add(obj);
        shown.set(id, obj);
      }
      obj.element.textContent = l.text;
      obj.element.style.borderColor = l.colour;
      obj.position.copy(new Vector3(l.x, ground.surfaceHeightAt(l.x, l.y) + 3, -l.y));
    },
    remove(id) {
      const obj = shown.get(id);
      if (!obj) return;
      ground.scene.remove(obj);
      obj.element.remove();
      shown.delete(id);
    },
  };
}
