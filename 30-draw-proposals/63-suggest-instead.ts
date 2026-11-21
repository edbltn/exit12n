// The suggestion: when I place an object that sits on another person's object of the same kind, one quiet line in the
// slot at the bottom of the map area (against the panel's left edge on a desk, above the bottom panel on a phone) offers
// "Vote for this instead" or "Keep mine". Track D finds the candidate and does the write; this is the words, the DOM
// and the slot (contract section 9). One at a time; plain text and two buttons, no card.
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";

export interface SuggestionFacts { targetName: string; distanceM: number; targetVotes: number }

const an = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");
/** A menu entry's own capital goes: "Reading garden" reads "reading garden" mid-sentence, "BBQ pit" stays. */
const plain = (word: string) => (/^[A-Z][a-z]/.test(word) ? word[0]!.toLowerCase() + word.slice(1) : word);
const withArticle = (word: string) => `${an(word)} ${word}`;

/** What was proposed, as a noun phrase: the type's menu label ("Add bench", "Remove tree") names the thing it is for. */
function proposedThing(name: string): string {
  const removing = /^Remove (?:an? )?(.+)$/.exec(name), moving = /^Move (?:an? )?(.+)$/.exec(name), adding = /^Add (?:(?:an?|the) )?(.+)$/.exec(name);
  if (removing) return `removing ${withArticle(plain(removing[1]!))}`;
  if (moving) return `moving ${withArticle(plain(moving[1]!))}`;
  const thing = plain(adding ? adding[1]! : name);
  return /^(stairs|steps)$/i.test(thing) ? thing : withArticle(thing);
}

/** "Someone proposed a bench 3 m away, with 4 votes for it." */
export function suggestionWords(f: SuggestionFacts): string {
  const where = f.distanceM < 1 ? "right there" : `${Math.round(f.distanceM)} m away`;
  return `Someone proposed ${proposedThing(f.targetName)} ${where}, with ${f.targetVotes} ${f.targetVotes === 1 ? "vote" : "votes"} for it.`;
}

export function suggestionHtml(f: SuggestionFacts): string {
  return `<button type="button" class="panel-close" id="suggest-close" title="Close" aria-label="Close suggestion">×</button><p class="suggest-words" id="suggest-words" role="status" aria-live="polite">${escapeHtml(suggestionWords(f))}</p>`
    + `<div class="suggest-actions"><button type="button" class="textbtn primary" id="suggest-take">Vote for this instead</button><button type="button" class="textbtn" id="suggest-keep">Keep mine</button></div>`;
}

export interface SuggestionSlot {
  /** Show the suggestion, or clear the slot (null). */
  show(f: (SuggestionFacts & { mineId: string; targetId: string }) | null): void;
}

/** The slot: a region in the page that the stylesheet stands at the map's bottom edge, inside the panel's inset. */
export function mountSuggestionSlot(host: { take(mineId: string, targetId: string): void; keep(): void }, slot: HTMLElement = Object.assign(document.createElement("div"), { className: "suggest-slot", id: "suggest-slot" })): SuggestionSlot {
  if (!slot.parentElement) document.body.appendChild(slot);
  return {
    show(f) {
      if (!f) { slot.innerHTML = ""; return; }
      slot.innerHTML = suggestionHtml(f);
      slot.querySelector("#suggest-take")!.addEventListener("click", () => host.take(f.mineId, f.targetId));
      slot.querySelector("#suggest-keep")!.addEventListener("click", () => host.keep());
      slot.querySelector("#suggest-close")!.addEventListener("click", () => host.keep());
    },
  };
}

/** Both directions, on the suggestion itself rather than hidden behind the vote marker. */
export function linkedVoteWords(): string {
  return "Your vote here is only cast if that proposal wins; if yours wins, your vote is cast on that one too. Until then, your proposal can show 0 votes.";
}
