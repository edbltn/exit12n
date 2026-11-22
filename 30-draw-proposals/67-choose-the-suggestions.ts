// Choose the next useful action from viewport proposals, the areas that hold proposals and a nearby placement. Pure.
import type { Suggestion } from "./66-word-a-suggestion";
import { suggestionWords, linkedVoteWords, farDistanceWords } from "./63-suggest-instead";

export interface SuggestionInput {
  /** Only proposals actually in the viewport, with the top map's displayed counts when available. */
  visible: readonly { id: string; name: string; votes: number; alreadyVoted?: boolean }[];
  /** Areas of the map that hold proposals; exclude every cluster intersecting the viewport via currentAreaIds. */
  areas: readonly { id: string; name: string; proposalIds: readonly string[]; distanceM: number }[];
  currentAreaIds: readonly string[];
  nearby?: { mineId: string; targetId: string; targetName: string; distanceM: number; targetVotes: number } | null;
  dismissedIds?: readonly string[];
  /** The random source, a function returning [0,1) (Math.random in the page): the vote suggestion is drawn with it. */
  random(): number;
  /** The proposal drawn last time: it stays the suggestion while it is still eligible (67-hold-the-pick keeps it). */
  heldId?: string | null;
  /** Cast my vote on a proposal the way its own buttons do: + (1) or − (−1). */
  vote(id: string, dir: 1 | -1): void | Promise<void>;
  visitArea(id: string): void | Promise<void>;
  /** Open a proposal as a row of the Top list does: its view, the object selected, the camera there (a vote suggestion's Open proposal button). */
  open?(id: string): void | Promise<void>;
  /** Downvote the proposal a placement was put near and open it (the offer's other box). */
  downvote(targetId: string): void | Promise<void>;
  link(mineId: string, targetId: string): void | Promise<void>;
}

export function chooseSuggestions(input: SuggestionInput): Suggestion[] {
  const out: Suggestion[] = [];
  const dismissed = new Set(input.dismissedIds);
  const push = (s: Suggestion) => { if (!dismissed.has(s.id)) out.push(s); };
  // A placement near another proposal's object (Eric, 11/21: "two suggestion boxes ... one to downvote the thing I placed it on top
  // of, another to link what I just placed to it") gives two boxes, both before everything else: the link, then the downvote;
  // the random vote in view only after, and the strip shows only these two while the offer stands.
  const n = input.nearby;
  if (n) {
    push({ id: `link:${n.mineId}:${n.targetId}`, kind: "link-my-vote", name: n.targetName, title: "Link your vote to the nearby proposal", body: `${suggestionWords(n)} ${linkedVoteWords()}`, actionLabel: "Link my vote", proposalIds: [n.mineId, n.targetId], run: () => input.link(n.mineId, n.targetId) });
    push({ id: `downvote:${n.mineId}:${n.targetId}`, kind: "downvote-nearby", name: n.targetName, title: "Downvote the nearby proposal", body: `${suggestionWords(n)} Your − goes on that proposal and it opens; yours stays as it is.`, actionLabel: "Downvote it", proposalIds: [n.mineId, n.targetId], run: () => input.downvote(n.targetId) });
  }
  // Eligible: in view, not voted on by me, not closed. Drawn uniformly, whatever the votes, order, age or id (sorted by id only
  // so that one random value always means the same proposal); the held pick stays while it is eligible.
  const eligible = [...input.visible].filter(p => !p.alreadyVoted && !dismissed.has(`vote:${p.id}`)).sort((a, b) => a.id.localeCompare(b.id));
  const pick = eligible.find(p => p.id === input.heldId) ?? eligible[Math.min(eligible.length - 1, Math.floor(input.random() * eligible.length))];
  if (pick) push({ id: `vote:${pick.id}`, kind: "vote-in-view", name: pick.name, votes: pick.votes, title: `Vote on ${pick.name}`, body: "A proposal in view that you have not voted on. + backs it, − is against it.", actionLabel: "Add my vote", proposalIds: [pick.id], run: () => input.vote(pick.id, 1), against: () => input.vote(pick.id, -1), ...(input.open ? { open: () => input.open!(pick.id) } : {}) });
  else if (!input.visible.length) {
    const area = [...input.areas].filter(a => a.proposalIds.length && !input.currentAreaIds.includes(a.id) && !dismissed.has(`area:${a.id}`)).sort((a, b) => a.distanceM - b.distanceM || a.id.localeCompare(b.id))[0];
    if (area) push({ id: `area:${area.id}`, kind: "go-elsewhere", name: area.name, title: `Move to a hotspot ${farDistanceWords(area.distanceM)} away`, body: "There are no proposals in view. Move to another part of the map where neighbours have proposed changes.", actionLabel: "Go there", proposalIds: [...area.proposalIds], run: () => input.visitArea(area.id) });
  }
  return out;
}
