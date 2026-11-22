// Keep in step with the room: the store's list is read on a poll (every 3 s without the live channel, every 15 s with
// it) and whenever the live channel says something changed, and taken in unless the visitor has something in hand.
// The front door (00-draw-proposals.ts) says what reading and taking in are; this says when: one read of the poll at a
// time, the newest answer only, and none while a hand is busy.
import { retryDelayMs } from "@show-the-ground/05-keep-the-app-state";

export interface Room<T> {
  /** Read the store's list. */
  list(): Promise<T>;
  /** Take a fresh list in, with what goes with it (the joints, who I am). */
  absorb(fresh: T): Promise<void>;
  /** Something is in the visitor's hands or on its way (a gesture, a field of the card with focus, a write): nothing is
   *  taken in meanwhile (a refresh would put the stored note or width back under their cursor). */
  inHand(): boolean;
  /** When the page's own drawings last changed (ms): a list asked for before that is stale. */
  lastChangeAt(): number;
  /** The store answered a poll. */
  answered(): void;
  /** A read that failed: said, or kept quiet (the app decides, 20/05). */
  report(e: unknown): void;
  /** Whether a failure is the network's: counted quietly every time; any other is reported once, not every try. */
  isNetworkFailure(e: unknown): boolean;
}

export interface InStep {
  /** Read the list now and take it in (the live channel's events, an admin's delete); rejects when the read fails. */
  refresh(): Promise<void>;
  /** The poll's own turn (exported for the tests; the interval calls it). */
  tick(): Promise<void>;
  /** Poll every `ms` (0 stops it). */
  setPollMs(ms: number): void;
}

export function keepInStep<T>(room: Room<T>): InStep {
  let retry: ReturnType<typeof setTimeout> | null = null;
  const again = (): void => { retry ??= setTimeout(() => { retry = null; void read().catch((e: unknown) => room.report(e)); }, 1000); };
  // each read's place in the order they were asked, and the latest one taken in
  let asks = 0, taken = 0;
  /** One read. True when the store answered (whether or not the list was taken in); false when nothing was asked. */
  async function read(): Promise<boolean> {
    // Nothing is asked while it could not be taken in: the list was read every second and thrown away for as long as
    // a field of the card had focus. The hands are looked at again in a second.
    if (room.inHand()) { again(); return false; }
    const asked = Date.now(), mine = ++asks;
    const fresh = await room.list();
    // a list asked for after this one is already in: this one is older, whatever order they arrived in
    if (mine < taken) return true;
    if (room.inHand() || room.lastChangeAt() >= asked) { again(); return true; }
    taken = mine;
    await room.absorb(fresh);
    return true;
  }
  // A failed poll is not said (nothing the visitor did is waiting on it), and tried
  // again after 3, 6, 12, then every 15 s (retryDelayMs), whatever the poll's own pace.
  let failures = 0, notBefore = 0, polling = false, poll: ReturnType<typeof setInterval> | null = null;
  const tick = async (): Promise<void> => {
    // one read of the poll at a time: an answer that is slow to come is waited for, not asked for again every 3 s
    // (each read is three requests, and a server slow to answer was the one asked the most)
    if (polling || Date.now() < notBefore) return;
    polling = true;
    try {
      if (await read()) { failures = 0; notBefore = 0; room.answered(); }
    } catch (e) {
      // the network's trouble is counted every time (quietly); any other error is said once, not every try
      if (room.isNetworkFailure(e) || failures === 0) room.report(e);
      notBefore = Date.now() + retryDelayMs(++failures);
    } finally { polling = false; }
  };
  const setPollMs = (ms: number): void => { if (poll) clearInterval(poll); poll = ms > 0 ? setInterval(() => void tick(), ms) : null; };
  return { refresh: async () => { await read(); }, tick, setPollMs };
}
