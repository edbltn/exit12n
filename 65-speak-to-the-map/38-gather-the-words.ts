// The words of a voice mode (40): what one listening has heard so far, read from the recognizer's results, and how the
// listenings of one voice mode (the recognizer ends at a pause and is started again; a mute and an unmute) join into
// the one line the arrow sends.

/** One result of the Web Speech API: its best transcript first, settled (`isFinal`) or still changing. */
export interface HeardResult extends ArrayLike<{ transcript: string; confidence?: number }> { isFinal: boolean }

/** Everything a listening has heard so far: every result in order, the settled ones and the one still changing, as one
 *  string, with the confidence of the last settled result that gave one. A result that repeats the one before with
 *  more words is those same words grown, not new ones (Safari hands results on that way when it keeps listening). */
export function heardIn(results: ArrayLike<HeardResult>): { text: string; confidence: number | null } {
  const parts: string[] = [];
  let confidence: number | null = null;
  for (let i = 0; i < results.length; i++) {
    const r = results[i]!, said = (r[0]?.transcript ?? "").replace(/\s+/g, " ").trim();
    if (!said) continue;
    const last = parts.at(-1);
    if (last !== undefined && said.toLowerCase().startsWith(last.toLowerCase())) parts[parts.length - 1] = said; else parts.push(said);
    if (r.isFinal && typeof r[0]?.confidence === "number") confidence = r[0].confidence;
  }
  return { text: parts.join(" "), confidence };
}

/** What was heard before and what is heard now, as one line. */
export function joinWords(before: string, more: string): string {
  return [before.trim(), more.trim()].filter(Boolean).join(" ");
}
