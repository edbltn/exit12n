import { expect, it } from "vitest";
import { restoreStreetBuffers, streetWireName } from "./22-restore-street-buffers";
it("restores each byte lane including signed limits and class bytes", () => {
  const original = new Uint8Array(new Int16Array([-32768, 32767, -1, 12, 0, -3, 500, 6]).buffer);
  const packed = new Uint8Array(original.length);
  for (let lane = 0; lane < 8; lane++) for (let i = 0; i < 2; i++) packed[lane * 2 + i] = original[i * 8 + lane]!;
  expect(restoreStreetBuffers(packed, 8)).toEqual(original);
  expect(restoreStreetBuffers(new Uint8Array(), 2)).toEqual(new Uint8Array());
  expect(() => restoreStreetBuffers(new Uint8Array(3), 2)).toThrow(/length/);
});
it("names only the four street binaries, with or without their gzip suffix", () => {
  expect(streetWireName("surfaces-ground.i16")).toBe("surfaces-ground.planes.i16");
  expect(streetWireName("surfaces-lines.u16.gz")).toBe("surfaces-lines.planes.u16.gz");
  for (const name of ["trees.i16.gz", "surfaces-ground.json", "surfaces-ground.planes.i16.gz"]) expect(streetWireName(name)).toBe(name);
});
