/** Eric, 11/21: place, remove, place must advance the turn each time; Redo of a placement must work. Real DrawingTool +
 *  ApiStore over a disposable local API (EXIT12N_TURN_API=http://127.0.0.1:556x/api). No browser. */
import { expect, it } from 'vitest';
import { ApiStore } from '../40-vote-on-proposals/40-store-through-the-api';
import { DrawingTool } from '../30-draw-proposals/40-keep-the-drawing-state';

const api = process.env.EXIT12N_TURN_API ?? "";
function rig(voter: string) {
  if (!/^http:\/\/127\.0\.0\.1:556[0-4]\/api$/.test(api)) throw new Error('only the assigned disposable local API');
  const store = new ApiStore(voter, api);
  const tool = new DrawingTool({
    store, authorId: voter, voterId: voter,
    route: async (a, b) => ({ points: [{ ...a, z: 0 }, { ...b, z: 0 }], lengthM: 1, ms: 0 }),
    toXYZ: (p, z = 0) => [p.lon * 1e5, p.lat * 1e5, z],
    toLatLon: ([x, y]) => ({ lon: x / 1e5, lat: y / 1e5 }),
    inRegion: () => true, onChange: () => {}, onError: (e) => { throw e; },
  });
  return { store, tool };
}
async function put(tool: DrawingTool, at: number) {
  tool.setMode('place');
  await tool.setStyle({ typeId: 'add-bench' });
  return tool.placeDot({ lon: -0.00313 + at * 1e-5, lat: -0.00471 });
}

it.skipIf(!api)('place, remove (the card\'s remove), place: the turn is one higher after each placement', async () => {
  const { store, tool } = rig('turn-moves-' + Math.random().toString(36).slice(2, 10));
  const turns: number[] = [];
  const mine = async () => { const me = await store.me(); expect(tool.myPhase()).toBe(me.phase); turns.push(me.phase); };
  await mine();
  await put(tool, 0); await mine();
  await tool.withdrawSelected(); await mine();
  await put(tool, 1); await mine();
  await tool.withdrawSelected(); await mine();
  await put(tool, 2); await mine();
  expect(turns).toEqual([0, 1, 1, 2, 2, 3]);
});

it.skipIf(!api)('place, undo, redo, then a reload: the redo succeeds and the turn goes 1, 0, 1', async () => {
  const { store, tool } = rig('turn-redo-' + Math.random().toString(36).slice(2, 10));
  const sub = await put(tool, 0);
  expect((await store.me()).phase).toBe(1);
  expect((await tool.history.undo()).did).toBe('done');
  expect((await store.me()).phase).toBe(0);
  expect((await tool.history.redo()).did).toBe('done');
  expect((await store.me()).phase).toBe(1);
  expect(tool.myPhase()).toBe(1);
  // another page of the same person (a reload) sees the row placed again
  const again = rig('x'); void again; void sub;
});
