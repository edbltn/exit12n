/** Eric's phase rules (11/21): exercise production selectors without a browser. */
import { expect, it } from 'vitest';
import { topShows } from '../30-draw-proposals/40-keep-the-drawing-state';
import { topViewHtml } from '../30-draw-proposals/84-list-the-top-proposals';
import { chooseTopMap, topInputOf } from '../45-choose-the-top-map/00-choose-the-top-map';
import type { Submission } from '../40-vote-on-proposals/20-describe-a-submission';

const row = (id: string, phase: number, authorId = 'other'): Submission => ({
  id, phase, authorId, kind: 'point', typeId: 'add-bench', shape: 'square', widthM: 2,
  color: '#777777', coords: [[0,0,0]], createdAt: 1,
  votes: [{ voterId: authorId, dir: 1, phase }],
});
const context = { mine: (s: { authorId?: string }) => s.authorId === 'me', protectedIds: new Set<string>() };

it('R3: another visitor’s current-phase object is invisible even if selected by the top map', () => {
  const theirs = row('theirs', 0);
  expect(topShows(theirs, { selected: new Set(['theirs']), phase: 0 }, context)).toBe(0);
});
it('R3: my own object remains visible when the top selection is empty', () => {
  expect(topShows(row('mine', 0, 'me'), { selected: new Set(), phase: 0 }, context)).toBeGreaterThan(0);
});
it('R5: a phase-zero vote counts at phase zero', () => {
  const { proposals, votes, ghosts } = topInputOf([row('mine', 0, 'me')], []);
  const result = chooseTopMap(proposals, votes, ghosts, { phase: 0 });
  expect(result.phase).toBe(0);
  expect(result.scores.mine).toBe(1);
});
it('R8: a non-admin gets no phase navigation or Show all', () => {
  const html = topViewHtml({ rows: [], current: null, phase: 2, maxPhase: 4, phases: true, approximate: false, showAll: false, admin: false } as Parameters<typeof topViewHtml>[0]);
  expect(html).not.toMatch(/id="(?:phase-prev|phase-next|top-show-all)"/);
});

// Optional full HTTP evidence replay: PHASE_SNAPSHOTS=/absolute/phase-round-1-12.json.
// The API may send a global feed; run that feed through the real production selection
// and visibility functions before judging what a visitor would see.
import { readFileSync } from 'node:fs';
it.skipIf(!process.env.PHASE_SNAPSHOTS)('R3/R5: every recorded visitor sees only eligible selected proposals', () => {
  const evidence = JSON.parse(readFileSync(process.env.PHASE_SNAPSHOTS!, 'utf8'));
  const failures: unknown[] = [];
  for (const run of evidence.runs) for (const snapshot of run.snapshots) {
    for (const visitor of snapshot.people) {
      const feed: Submission[] = snapshot.feeds?.[visitor.feedIndex] ?? snapshot.feed;
      const input = topInputOf(feed, []);
      const result = chooseTopMap(input.proposals, input.votes, input.ghosts, { phase: visitor.me.phase });
      const ctx = { mine: (s: { authorId?: string }) => s.authorId === visitor.me.authorId, protectedIds: new Set<string>() };
      const filter = { selected: new Set(result.selected), phase: result.phase };
      const leaked = feed.filter(s => !ctx.mine(s) && (s.phase ?? 0) >= visitor.expectedPhase && topShows(s, filter, ctx) > 0).map(s => s.id);
      if (leaked.length && failures.length < 8) failures.push({ seed: run.seed, step: snapshot.step, visitor: visitor.voter, expectedPhase: visitor.expectedPhase, leaked });
    }
  }
  expect(failures).toEqual([]);
});

it('R5: future-phase votes cannot decide an overlapping contest at phase one', () => {
  const a = row('a', 0, 'a');
  const b = row('b', 0, 'b');
  a.votes = [{ voterId: 'a', dir: 1, phase: 0 }, { voterId: 'c', dir: 1, phase: 1 }];
  b.votes = [{ voterId: 'b', dir: 1, phase: 0 }, ...['d','e','f'].map(voterId => ({ voterId, dir: 1 as const, phase: 2 }))];
  const { proposals, votes, ghosts } = topInputOf([a,b], []);
  const result = chooseTopMap(proposals, votes, ghosts, { phase: 1 });
  expect(result.selected).toEqual(['a']);
  expect(result.scores.a).toBe(2);
  expect(result.scores.b).toBe(1);
});
