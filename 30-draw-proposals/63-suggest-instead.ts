// The words of a placement's nearby proposal: when I place an object on or near another person's object of the same
// kind, what the suggestion says of it ("Someone proposed a bench 3 m away, with 4 votes for it.") and what linking my
// vote to it means, both ways. 67 puts them in the one format every suggestion shares; 68 draws them in the window.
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

/** A far distance in words: to 10 m under a kilometre ("120 m"), in km above ("1.2 km"). */
export function farDistanceWords(m: number): string {
  const tens = Math.max(10, Math.round(m / 10) * 10);
  return tens < 1000 ? `${tens} m` : `${(Math.round(m / 100) / 10).toFixed(1)} km`;
}

/** "Someone proposed a bench 3 m away, with 4 votes for it." */
export function suggestionWords(f: SuggestionFacts): string {
  const where = f.distanceM < 1 ? "right there" : `${Math.round(f.distanceM)} m away`;
  return `Someone proposed ${proposedThing(f.targetName)} ${where}, with ${f.targetVotes} ${f.targetVotes === 1 ? "vote" : "votes"} for it.`;
}

/** Both directions, on the suggestion itself rather than hidden behind the vote marker. */
export function linkedVoteWords(): string {
  return "Your vote here is only cast if that proposal wins; if yours wins, your vote is cast on that one too. Until then, your proposal can show 0 votes.";
}
