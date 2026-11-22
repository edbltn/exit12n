// Keep the map drawing: the two things that stopped its frames for good.
// 1. A step that runs with every frame (the pins, the ghosts, the scale, the camera's figure) and throws: it is left
//    out of that frame and said once, and the other steps and the draw go on. One throw before the draw froze the map
//    on its last picture, at every frame from then on, while the buttons still answered.
// 2. A graphics context the browser took away and gave back (a phone does, from a page left in the background):
//    three.js builds again what it held, but the map only draws when a frame is asked for, so it stayed blank until
//    it was touched. A frame is asked for as the context comes back.

/** Run every step of a frame. One that throws is skipped for this frame and handed to `onError` the first time it
 *  does; `failed` remembers which steps have. */
export function runEachStep(steps: Iterable<() => void>, failed: Set<() => void>, onError: (e: unknown) => void): void {
  for (const step of steps) {
    try { step(); } catch (e) {
      if (failed.has(step)) continue;
      failed.add(step);
      onError(e);
    }
  }
}

/** Ask for a frame when the canvas's graphics context has come back. three.js's own listeners (added when the renderer
 *  was made, so they run first) keep the context from being dropped for good and build its state again. */
export function redrawWhenTheContextIsBack(canvas: Pick<HTMLCanvasElement, "addEventListener">, requestRender: () => void): void {
  canvas.addEventListener("webglcontextrestored", () => requestRender());
}
