/** Rendering density that preserves desktop fidelity while avoiding needless phone fill-rate work. */
export function pixelRatios(devicePixelRatio: number, coarsePointer: boolean): { rest: number; moving: number } {
  const rest = Math.min(coarsePointer ? 1.25 : 1.5, devicePixelRatio || 1);
  return { rest, moving: 0.75 * rest };
}
