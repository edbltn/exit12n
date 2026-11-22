/** Eric's phase rules (11/21): exercise production selectors without a browser. */
import { expect, it } from 'vitest';
import { topShows } from '../30-draw-proposals/40-keep-the-drawing-state';
import { topViewHtml } from '../30-draw-proposals/84-list-the-top-proposals';
import { OverlapTable, chooseTopMap, topInputOf } from '../45-choose-the-top-map/00-choose-the-top-map';
import { collisionsAmongSubmissions } from '../45-choose-the-top-map/40-find-the-collisions';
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
  const measured = new OverlapTable(); // one table for the collision check: each proposal is measured once
  for (const run of evidence.runs) for (const snapshot of run.snapshots) {
    for (const visitor of snapshot.people) {
      const feed: Submission[] = snapshot.feeds?.[visitor.feedIndex] ?? snapshot.feed;
      const input = topInputOf(feed, snapshot.joints ?? []);
      const result = chooseTopMap(input.proposals, input.votes, input.ghosts, { phase: visitor.me.phase, viewerId: visitor.me.authorId, viewerOwnIds: visitor.me.placementIds } as Parameters<typeof chooseTopMap>[3]);
      const reversed = topInputOf([...feed].reverse(), [...(snapshot.joints ?? [])].reverse());
      const reordered = chooseTopMap(reversed.proposals, reversed.votes, reversed.ghosts, { phase: visitor.me.phase, viewerId: visitor.me.authorId, viewerOwnIds: visitor.me.placementIds } as Parameters<typeof chooseTopMap>[3]);
      if (JSON.stringify(result.selected) !== JSON.stringify(reordered.selected) && failures.length < 8) failures.push({ rule: 'R11', step: snapshot.step, selected: result.selected, reordered: reordered.selected });
      const scores = (r: typeof result) => JSON.stringify(Object.entries(r.scores).sort(([a],[b]) => a.localeCompare(b)));
      if (scores(result) !== scores(reordered) && failures.length < 8) failures.push({ rule: 'R11', step: snapshot.step, reason: 'vote counts depend on feed order' });
      if (!(snapshot.joints ?? []).some((j: { votes: unknown[] }) => j.votes.length)) {
        for (const row of feed) {
          if (result.scores[row.id] === undefined) continue;
          const byVoter = new Map<string, number>();
          for (const vote of row.votes) if ((vote.phase ?? 0) <= visitor.expectedPhase) byVoter.set(vote.voterId, (byVoter.get(vote.voterId) ?? 0) + vote.dir);
          const expected = [...byVoter.values()].reduce((sum, n) => sum + Math.sign(n), 0);
          if (result.scores[row.id] !== expected && failures.length < 8) failures.push({ rule: 'R5', step: snapshot.step, id: row.id, score: result.scores[row.id], expected });
        }
      }
      const selectedRows = feed.filter(s => result.selected.includes(s.id));
      const geometry = selectedRows.map(s => JSON.stringify([s.kind,s.coords,s.widthM,s.lengthM,s.rotationDeg]));
      if (new Set(geometry).size !== geometry.length && failures.length < 8) failures.push({ rule: 'R5', step: snapshot.step, reason: 'identical overlapping geometry selected twice' });
      const collisions = collisionsAmongSubmissions(feed, result.selected, { overlaps: measured });
      if (collisions.length && failures.length < 8) failures.push({ rule: 'R5', step: snapshot.step, reason: 'colliding proposals selected together', collisions });
      const ctx = { mine: (s: { authorId?: string }) => s.authorId === visitor.me.authorId || (visitor.me.placementIds ?? []).includes((s as Submission).id), protectedIds: new Set<string>() };
      const filter = { selected: new Set(result.selected), phase: result.phase };
      const leaked = feed.filter(s => !ctx.mine(s) && (s.phase ?? 0) >= visitor.expectedPhase && topShows(s, filter, ctx) > 0).map(s => s.id);
      if (leaked.length && failures.length < 8) failures.push({ seed: run.seed, step: snapshot.step, visitor: visitor.voter, expectedPhase: visitor.expectedPhase, leaked });
    }
  }
  expect(failures).toEqual([]);
});

it('R5: future-phase votes cannot decide an overlapping contest at phase one', () => {
  const a = row('a', 0, 'a');
  const b = { ...row('b', 0, 'b'), typeId: 'add-planter-boxes' }; // another name: one name never conflicts (Eric, 11/22 10:25)
  a.votes = [{ voterId: 'a', dir: 1, phase: 0 }, { voterId: 'c', dir: 1, phase: 1 }];
  b.votes = [{ voterId: 'b', dir: 1, phase: 0 }, ...['d','e','f'].map(voterId => ({ voterId, dir: 1 as const, phase: 2 }))];
  const { proposals, votes, ghosts } = topInputOf([a,b], []);
  const result = chooseTopMap(proposals, votes, ghosts, { phase: 1 });
  expect(result.selected).toEqual(['a']);
  expect(result.scores.a).toBe(2);
  expect(result.scores.b).toBe(1);
});
