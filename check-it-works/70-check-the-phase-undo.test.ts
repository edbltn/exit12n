/** Real DrawingTool history + ApiStore over the disposable PostgreSQL API. No browser. */
import { expect, it } from 'vitest';
import { ApiStore } from '../40-vote-on-proposals/40-store-through-the-api';
import { DrawingTool } from '../30-draw-proposals/40-keep-the-drawing-state';

it.skipIf(!process.env.EXIT12N_PHASE_API)('R7: UI placement undo lowers the stored phase; redo restores it', async () => {
  const api = process.env.EXIT12N_PHASE_API!;
  if (!/^http:\/\/127\.0\.0\.1:(?:527|535)[0-9]\/api$/.test(api)) throw new Error('only the assigned disposable local API');
  const store = new ApiStore('phase-ui-history-test', api);
  const me = await store.me();
  const tool = new DrawingTool({
    store, authorId: me.authorId, voterId: me.countingId,
    route: async (a,b) => ({ points: [{...a,z:0},{...b,z:0}], lengthM: 1, ms: 0 }),
    toXYZ: (p,z=0) => [p.lon*1e5,p.lat*1e5,z],
    toLatLon: ([x,y]) => ({ lon:x/1e5,lat:y/1e5 }),
    inRegion: () => true, onChange: () => {}, onError: e => { throw e; },
  });
  tool.setMyPhase(me.phase);
  tool.setMode('place');
  await tool.setStyle({typeId:'add-bench'});
  await tool.placeDot({lon:-.00313,lat:-.00471});
  const placed = await store.me();
  await tool.history.undo();
  const undone = await store.me();
  await tool.history.redo();
  const redone = await store.me();
  expect({ placed: placed.phase-me.phase, undone: undone.phase-placed.phase, redone:redone.phase-undone.phase })
    .toEqual({ placed:1, undone:-1, redone:1 });
});
