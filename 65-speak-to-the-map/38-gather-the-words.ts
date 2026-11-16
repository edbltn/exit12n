// The words of a voice mode (40): what one listening has heard so far, read from the recognizer's results, and how the
// listenings of one voice mode (the recognizer ends at a pause and is started again; a mute and an unmute) join into
// the one line the arrow sends; and how a listening is ended for sure.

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

/** After it is told to stop, a recognizer has this long to hand over its last words and end. */
export const LAST_WORDS_MS = 1500;

/** End a listening for sure. `stop()` asks the recognizer for its last words, and its own `onend` is the usual end. One that
 *  has not ended (`ended()`) when its time is up is aborted, and, if that did not end it there and then, `treatAsEnded` runs in
 *  its end's place. Only dropping it (the review of 2026-11-16) leaves a continuous recognizer listening: the microphone stays
 *  open, and the browser's recording light on, after voice mode has closed. */
export function endTheListening(r: { stop(): void; abort(): void }, ended: () => boolean, treatAsEnded: () => void, ms: number = LAST_WORDS_MS): void {
  try { r.stop(); } catch { /* already ending */ }
  setTimeout(() => {
    if (ended()) return;
    try { r.abort(); } catch { /* already gone */ }
    if (!ended()) treatAsEnded();
  }, ms);
}
