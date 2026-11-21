import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Region, insideRings, edgeSegments } from '../20-show-the-ground/25-mark-the-region';
import { regionFileSchema } from '../20-show-the-ground/15-read-the-data-files';

it('loads the protected-land candidate and contains the source overlap within two edge-texture rows', () => {
  const data=regionFileSchema.parse(JSON.parse(readFileSync('10-fetch-the-ground/data/region.json','utf8')));
  const region=Region.fromFile(data);
  expect(insideRings(-449,-667,region.outlines)).toBe(true);
  expect(region.tierAt(-449,-667)).toBe(0);
  expect(region.tierAt(-239,-1069)).toBe(1);
  expect(region.contains(-700, -500)).toBe(false);
  expect(edgeSegments(region).hoodCount).toBeLessThan(512);
});
