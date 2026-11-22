import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepInStep, type Room } from "./72-keep-in-step-with-the-room";

/** A room whose reads are answered by hand: `asked` holds each read's resolve and reject, in the order they were asked. */
function aRoom(over: Partial<Room<string>> = {}) {
  const asked: { resolve: (list: string) => void; reject: (e: unknown) => void }[] = [];
  const taken: string[] = [], reported: unknown[] = [];
  let answers = 0;
  const hand = { busy: false, changedAt: -1 };
  const room: Room<string> = {
    list: () => new Promise<string>((resolve, reject) => { asked.push({ resolve, reject }); }),
    absorb: async (fresh) => { taken.push(fresh); },
    inHand: () => hand.busy,
    lastChangeAt: () => hand.changedAt,
    answered: () => { answers++; },
    report: (e) => { reported.push(e); },
    isNetworkFailure: (e) => e instanceof TypeError,
    ...over,
  };
  return { room, asked, taken, reported, hand, answers: () => answers };
}

describe("keeping in step with the room", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(100_000); });
  afterEach(() => { vi.useRealTimers(); });

  it("reads the list at each poll and takes it in", async () => {
    const r = aRoom(), step = keepInStep(r.room);
    step.setPollMs(3000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(r.asked).toHaveLength(1);
    r.asked[0]!.resolve("first");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.taken).toEqual(["first"]);
    expect(r.answers()).toBe(1);
    await vi.advanceTimersByTimeAsync(3000);
    expect(r.asked).toHaveLength(2);
    step.setPollMs(0);
  });

  it("reads one at a time: while a read is still on its way the poll asks nothing more (a slow server was asked again every 3 s, each read three requests)", async () => {
    const r = aRoom(), step = keepInStep(r.room);
    step.setPollMs(3000);
    await vi.advanceTimersByTimeAsync(3000 * 4);  // four polls, and the first read has not answered
    expect(r.asked).toHaveLength(1);
    r.asked[0]!.resolve("slow");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.taken).toEqual(["slow"]);
    await vi.advanceTimersByTimeAsync(3000);       // the next poll reads again
    expect(r.asked).toHaveLength(2);
    step.setPollMs(0);
  });

  it("never takes in an older answer after a newer one (two reads on their way, the first asked answering last)", async () => {
    const r = aRoom(), step = keepInStep(r.room);
    const first = step.refresh();
    await vi.advanceTimersByTimeAsync(10);
    const second = step.refresh();                  // the live channel says something changed
    r.asked[1]!.resolve("newer");
    await second;
    r.asked[0]!.resolve("older");
    await first;
    expect(r.taken).toEqual(["newer"]);
  });

  it("asks nothing while something is in the visitor's hands (the list was read every second and thrown away), and reads once they are free", async () => {
    const r = aRoom(), step = keepInStep(r.room);
    r.hand.busy = true;                             // a field of the card has focus
    step.setPollMs(3000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(r.asked).toHaveLength(0);
    expect(r.answers()).toBe(0);                    // nothing was asked, so nothing answered
    r.hand.busy = false;
    await vi.advanceTimersByTimeAsync(1000);        // the wait for the hands is a second at most
    expect(r.asked).toHaveLength(1);
    r.asked[0]!.resolve("fresh");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.taken).toEqual(["fresh"]);
    step.setPollMs(0);
  });

  it("does not take in a list asked for before the page's own last change, nor one that arrives while a hand is busy; it reads again a second later", async () => {
    const r = aRoom(), step = keepInStep(r.room);
    const p = step.refresh();
    r.hand.changedAt = Date.now() + 5;              // a change of mine after the read was asked
    r.asked[0]!.resolve("stale");
    await p;
    expect(r.taken).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.asked).toHaveLength(2);
    r.hand.busy = true;                             // a gesture began while the second read was on its way
    r.asked[1]!.resolve("under the hand");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.taken).toEqual([]);
    r.hand.busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    r.asked[2]!.resolve("now");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.taken).toEqual(["now"]);
  });

  it("reports a failed poll that is not the network's once, the network's every time, and waits 3, 6, then 12 s before the next tries", async () => {
    const r = aRoom(), step = keepInStep(r.room);
    step.setPollMs(1000);
    await vi.advanceTimersByTimeAsync(1000);
    r.asked[0]!.reject(new Error("GET /submissions: 500 boom"));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.reported).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);        // inside the 3 s wait: nothing asked
    expect(r.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.asked).toHaveLength(2);
    r.asked[1]!.reject(new Error("GET /submissions: 500 boom"));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.reported).toHaveLength(1);             // said once, not every try
    await vi.advanceTimersByTimeAsync(5000);        // inside the 6 s wait
    expect(r.asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.asked).toHaveLength(3);
    r.asked[2]!.reject(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(0);
    expect(r.reported).toHaveLength(2);             // the network's is handed on every time (the app keeps it quiet)
    await vi.advanceTimersByTimeAsync(11_000);      // inside the 12 s wait
    expect(r.asked).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(r.asked).toHaveLength(4);
    r.asked[3]!.resolve("back");
    await vi.advanceTimersByTimeAsync(0);
    expect(r.taken).toEqual(["back"]);
    expect(r.answers()).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);        // answered: the poll's own pace again
    expect(r.asked).toHaveLength(5);
    step.setPollMs(0);
  });

  it("a read by hand still rejects when the store fails, for its caller to report", async () => {
    const r = aRoom(), step = keepInStep(r.room);
    const p = step.refresh();
    r.asked[0]!.reject(new Error("GET /submissions: 503 busy"));
    await expect(p).rejects.toThrow("503 busy");
  });
});
