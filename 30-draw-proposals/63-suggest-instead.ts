// The suggestion: when I place an object that sits on another person's object of the same kind, one quiet line in the
// slot at the bottom of the map area (against the panel's left edge on a desk, above the bottom panel on a phone) offers
// "Vote for this instead" or "Keep mine". Track D finds the candidate and does the write; this is the words, the DOM
// and the slot (contract section 9). One at a time; plain text and two buttons, no card.
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";

export interface SuggestionFacts { targetName: string; distanceM: number; targetVotes: number }

const an = (word: string) => (/^[aeiou]/i.test(word) ? "an" : "a");

/** "Someone proposed a Bench 3 m away, with 4 votes for it." */
export function suggestionWords(f: SuggestionFacts): string {
  const where = f.distanceM < 1 ? "right there" : `${Math.round(f.distanceM)} m away`;
  return `Someone proposed ${an(f.targetName)} ${f.targetName} ${where}, with ${f.targetVotes} ${f.targetVotes === 1 ? "vote" : "votes"} for it.`;
}

export function suggestionHtml(f: SuggestionFacts): string {
  return `<p class="suggest-words" id="suggest-words" role="status" aria-live="polite">${escapeHtml(suggestionWords(f))}</p>`
    + `<div class="suggest-actions"><button type="button" class="textbtn primary" id="suggest-take">Vote for this instead</button><button type="button" class="textbtn" id="suggest-keep">Keep mine</button></div>`;
}

export interface SuggestionSlot {
  /** Show the suggestion, or clear the slot (null). */
  show(f: (SuggestionFacts & { mineId: string; targetId: string }) | null): void;
}

/** The slot: a region in the page that the stylesheet stands at the map's bottom edge, inside the panel's inset. */
export function mountSuggestionSlot(host: { take(mineId: string, targetId: string): void; keep(): void }): SuggestionSlot {
  const slot = Object.assign(document.createElement("div"), { className: "suggest-slot", id: "suggest-slot" });
  slot.hidden = true;
  document.body.appendChild(slot); // the page is the slot's frame: it stands at the map's bottom, not at the chrome's top
  return {
    show(f) {
      if (!f) { slot.hidden = true; slot.innerHTML = ""; return; }
      slot.innerHTML = suggestionHtml(f);
      slot.hidden = false;
      slot.querySelector("#suggest-take")!.addEventListener("click", () => host.take(f.mineId, f.targetId));
      slot.querySelector("#suggest-keep")!.addEventListener("click", () => host.keep());
    },
  };
}
