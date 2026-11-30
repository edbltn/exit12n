import { describe, expect, it } from 'vitest';
import { exampleVotes, INITIAL_FRAMING } from './86-show-public-examples';
import type { Submission } from '@vote-on-proposals/20-describe-a-submission';
describe('public-plan voting', () => {
  it('counts real votes separately, including a tied result', () => {
    expect(exampleVotes([{ votes: [{ dir: 1 }, { dir: -1 }] }] as Submission[])).toEqual({ up: 1, down: 1 });
    expect(exampleVotes([{ votes: [] }] as unknown as Submission[])).toEqual({ up: 0, down: 0 });
  });
  it('explains resident participation, examples and no seeded votes', () => {
    expect(INITIAL_FRAMING).toContain('Residents propose and vote directly on the map');
    expect(INITIAL_FRAMING).toContain('examples'); expect(INITIAL_FRAMING).toContain('no votes');
  });
});
