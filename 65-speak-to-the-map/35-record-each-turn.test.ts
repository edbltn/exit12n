import { describe, expect, it } from "vitest";
import type { Decided, FoundPlace } from "./20-ask-for-a-decision";
import { CAPS, NOTICE, TurnLog, deviceOf, queueFor, sendToTheApi, voiceLogIsOn, type Context, type Sent, type TurnRecord } from "./35-record-each-turn";

const CONTEXT: Context = { session: "s-3f2a9c1e77aa", device: "d-5b0c9d2e41f3", label: "eric-iphone", area: "riverside-85-120", clientBuild: "20261116T143210Z-abc1234",
  ua: "Mozilla/5.0 (iPhone)", viewport: { w: 393, h: 852, dpr: 3 }, standalone: false, locationOn: true };

function memory(): Storage {
  const kept = new Map<string, string>();
  return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); },
    clear: () => kept.clear(), key: () => null, get length() { return kept.size; } } as Storage;
}

function setUp(answers: Sent[] = [], storage: Storage | null = memory()) {
  const sent: TurnRecord[] = [];
  let ms = 1000, n = 0;
  const log = new TurnLog({
    send: async (r) => { sent.push(structuredClone(r)); return answers.shift() ?? "kept"; },
    context: () => CONTEXT, storage, now: () => 1_794_840_000_000, clock: () => ms, newId: () => `turn-${String(++n).padStart(4, "0")}-aaaaaaaaaaaa`,
  });
  return { log, sent, tick: (by: number) => { ms += by; }, storage };
}

const LOCAL: Decided = { action: "hide-trees", confidence: 0.9, by: "local", cached: false, ms: 1.2 };
const FOUND: FoundPlace = { status: "place", place: { id: "stairs-at-w-96th-st", label: "Stairs at W 96th St", kind: "stairs", x: -110, y: -470 }, node: null, by: "local", how: "named",
  confidence: 0.95, score: 7, runnersUp: [{ id: "w-96th-st", label: "W 96th St", score: 4 }], ms: 9 };

describe("a turn's record", () => {
  it("carries what was heard, what was decided, what was done, how long each took, and who and where it ran", async () => {
    const { log, sent, tick } = setUp();
    const turn = log.begin("speech", "en-US");
    tick(900); turn.interim("the bench");
    tick(600); turn.interim("the bench by the");
    tick(600); turn.final("the bench by the 96th street steps", 0.91);
    tick(140); turn.decided({ action: null, confidence: 0.2, by: "fallback", cached: false, ms: 3.1 }, 140);
    turn.placed(FOUND, 150, false);
    tick(12);
    await turn.end({ did: "done", action: { kind: "go-place", view: "stairs-at-w-96th-st", name: "Stairs at W 96th St" }, line: "Going to Stairs at W 96th St", at: [-110.4, -469.6] });
    expect(sent).toEqual([{
      id: "turn-0001-aaaaaaaaaaaa", clientAt: 1_794_840_000_000, ...CONTEXT, input: "speech",
      recognizer: { lang: "en-US", final: "the bench by the 96th street steps", interim: ["the bench", "the bench by the"], confidence: 0.91, error: null },
      heard: "the bench by the 96th street steps",
      decide: { action: null, confidence: 0.2, by: "fallback", cached: false, ms: 140, serverMs: 3.1, error: null },
      place: { status: "place", id: "stairs-at-w-96th-st", label: "Stairs at W 96th St", how: "named", by: "local", confidence: 0.95, score: 7,
        runnersUp: [{ id: "w-96th-st", label: "W 96th St", score: 4 }], ms: 150, serverMs: 9, walked: false, walkMs: null },
      outcome: { did: "done", kind: "go-place", target: "stairs-at-w-96th-st", name: "Stairs at W 96th St", at: [-110, -470], line: "Going to Stairs at W 96th St", confirm: null, source: null, noted: false },
      error: null,
      ms: { listen: 2100, decide: 140, place: 150, walk: null, act: 12, total: 2252 },
    }]);
  });

  it("says where a new proposal's place came from and whether the words became its note, never the coordinates", async () => {
    const { log, sent } = setUp();
    await log.begin("typed").end({ did: "asked", action: { kind: "add", typeId: "drinking-fountain", name: "Drinking fountain" }, line: "Put a new Drinking fountain here?", source: "gps", noted: true });
    expect(sent[0]!.outcome).toMatchObject({ kind: "add", target: "drinking-fountain", at: null, source: "gps", noted: true });
    expect(JSON.stringify(sent[0])).not.toMatch(/-?\d{2}\.\d{4,}/); // no latitude or longitude anywhere in it
  });

  it("has no field for audio, an address or where the visitor is", async () => {
    const { log, sent } = setUp();
    await log.begin("typed").end({ did: "not-understood", action: null, line: "not sure" });
    const keys = JSON.stringify(Object.keys(sent[0]!)) + JSON.stringify(Object.keys(sent[0]!.outcome));
    for (const k of ["audio", "ip", "address", "lat", "lon", "position", "coords"]) expect(keys).not.toContain(`"${k}"`);
    expect(typeof sent[0]!.locationOn).toBe("boolean"); // whether, never where
  });

  it("is sent once however often it ends, and again with the same id when its Confirm is settled", async () => {
    const { log, sent } = setUp();
    const turn = log.begin("typed");
    turn.final("put a bench here", null);
    turn.decided({ ...LOCAL, action: "add:add-bench" }, 20);
    await turn.end({ did: "asked", action: { kind: "add", typeId: "add-bench", name: "bench" }, line: "Put a new bench here?", at: [10, 20] });
    await turn.end({ did: "done", action: null, line: "again" });
    expect(sent.map((r) => [r.id, r.outcome.did, r.outcome.confirm, r.outcome.target])).toEqual([["turn-0001-aaaaaaaaaaaa", "asked", "pending", "add-bench"]]);
    await turn.confirm("confirmed", "Placed: adjust it on the map");
    expect(sent.map((r) => [r.id, r.outcome.confirm, r.outcome.line])).toEqual([["turn-0001-aaaaaaaaaaaa", "pending", "Put a new bench here?"], ["turn-0001-aaaaaaaaaaaa", "confirmed", "Placed: adjust it on the map"]]);
  });

  it("names each kind of action and its target", async () => {
    const { log, sent } = setUp();
    const cases = [
      [{ kind: "go-proposal", id: "p3", name: "Basketball court" }, "p3"], [{ kind: "vote", dir: -1, id: "p3" }, "- p3"], [{ kind: "layer", layer: "trees", on: false }, "trees off"],
      [{ kind: "top" }, null], [{ kind: "first-view" }, null],
    ] as const;
    for (const [action] of cases) await log.begin("typed").end({ did: "done", action, line: "x" });
    expect(sent.map((r) => [r.outcome.kind, r.outcome.target])).toEqual(cases.map(([a, target]) => [a.kind, target]));
  });

  it("keeps a recognition failure with its code, and a decision that did not answer with why", async () => {
    const { log, sent } = setUp();
    const quiet = log.begin("speech", "en-US");
    await quiet.end({ did: "error", action: null, line: "Didn't catch that", error: "no-speech" });
    const late = log.begin("speech", "en-US");
    late.final("hide the trees", 0.8);
    late.decided({ action: null, confidence: 0, by: "offline", cached: false, error: "timeout" }, 4000);
    await late.end({ did: "not-understood", action: null, line: "not sure what to do with that" });
    expect(sent.map((r) => [r.outcome.did, r.error, r.recognizer?.error ?? null, r.decide?.error ?? null])).toEqual([
      ["error", "no-speech", "no-speech", null], ["not-understood", "decide: timeout", null, "timeout"]]);
  });

  it("cuts every string to its cap and stays under the API's body cap", async () => {
    const { log, sent } = setUp();
    const turn = log.begin("speech", "x".repeat(99));
    for (let i = 0; i < 12; i++) turn.interim(`${i} ${"y".repeat(400)}`);
    turn.final("z".repeat(2000), 0.5);
    turn.decided({ action: "a".repeat(300), confidence: 1, by: "model", cached: false, error: "e".repeat(200) }, 1);
    turn.placed({ ...FOUND, runnersUp: Array.from({ length: 9 }, (_, i) => ({ id: `p${i}${"i".repeat(200)}`, label: "L".repeat(300), score: i })) }, 1, true);
    await turn.end({ did: "done", action: { kind: "go-place", view: "v".repeat(300), name: "n".repeat(300) }, line: "l".repeat(900) });
    const r = sent[0]!;
    expect(r.heard.length).toBe(CAPS.heard);
    expect(r.recognizer!.interim.length).toBe(CAPS.interims);
    expect(r.recognizer!.interim.every((s) => s.length <= CAPS.interim)).toBe(true);
    expect(r.recognizer!.interim[4]!.startsWith("11 ")).toBe(true); // the last few
    expect(r.place!.runnersUp.length).toBe(CAPS.runnersUp);
    expect(r.outcome.line.length).toBe(CAPS.line);
    expect(new TextEncoder().encode(JSON.stringify(r)).length).toBeLessThan(CAPS.bodyBytes);
  });
});

describe("a record the API did not take", () => {
  it("waits in the browser's storage and goes on the next load", async () => {
    const storage = memory();
    const first = setUp(["retry"], storage);
    await first.log.begin("typed").end({ did: "done", action: { kind: "top" }, line: "Top proposals" });
    expect(first.log.queued().map((r) => r.id)).toEqual(["turn-0001-aaaaaaaaaaaa"]);
    const next = setUp([], storage); // the next page load: the same storage, a new log
    expect(await next.log.flush()).toBe(0);
    expect(next.sent.map((r) => r.id)).toEqual(["turn-0001-aaaaaaaaaaaa"]);
    expect(next.log.queued()).toEqual([]);
  });

  it("is dropped when the API refused it for good, and never queued twice", async () => {
    const { log } = setUp(["drop", "retry", "retry"]);
    await log.begin("typed").end({ did: "done", action: { kind: "top" }, line: "x" });
    expect(log.queued()).toEqual([]);
    const turn = log.begin("typed");
    await turn.end({ did: "asked", action: { kind: "vote", dir: 1, id: "p3" }, line: "Vote + on it?" });
    await turn.confirm("lapsed");
    expect(log.queued().map((r) => [r.id, r.outcome.confirm])).toEqual([["turn-0002-aaaaaaaaaaaa", "lapsed"]]); // one row a turn, its latest state
  });

  it("never puts an older copy of a turn back after a newer one was sent (the first send coming back late)", async () => {
    // from the review: the 'pending' send stalls, the tap's 'confirmed' send is kept, then the first one times out
    const answers: ((s: Sent) => void)[] = [];
    const storage = memory();
    const log = new TurnLog({ send: () => new Promise<Sent>((r) => { answers.push(r); }), context: () => CONTEXT, storage });
    const turn = log.begin("typed");
    const first = turn.end({ did: "asked", action: { kind: "vote", dir: 1, id: "p3" }, line: "Vote + on it?" });
    const second = turn.confirm("confirmed", "Voted");
    answers[1]!("kept");
    await second;
    answers[0]!("retry"); // the stalled first send gives up only now
    await first;
    expect(log.queued()).toEqual([]);
  });

  it("stops at the first that still fails, keeps the order, and holds no more than its cap", async () => {
    const { log, sent } = setUp(Array.from({ length: CAPS.queue + 5 }, () => "retry" as Sent));
    for (let i = 0; i < CAPS.queue + 5; i++) await log.begin("typed").end({ did: "done", action: { kind: "top" }, line: "x" });
    expect(log.queued().length).toBe(CAPS.queue);
    expect(log.queued()[0]!.id).toBe("turn-0006-aaaaaaaaaaaa"); // the oldest gave way
    sent.length = 0;
    const answers: Sent[] = ["kept", "retry"];
    const again = new TurnLog({ send: async (r) => { sent.push(r); return answers.shift() ?? "kept"; }, context: () => CONTEXT, storage: (log as unknown as { deps: { storage: Storage } }).deps.storage });
    expect(await again.flush()).toBe(CAPS.queue - 1);
    expect(sent.map((r) => r.id)).toEqual(["turn-0006-aaaaaaaaaaaa", "turn-0007-aaaaaaaaaaaa"]);
  });

  it("waits apart for each API: what is queued for Riverside's is never sent to staging's, though both pages share the site's storage", async () => {
    // review 3, N7
    const storage = memory();
    const riverside = new TurnLog({ send: async () => "retry", context: () => CONTEXT, storage, queue: queueFor("https://riverside.example/api") });
    await riverside.begin("typed").end({ did: "done", action: { kind: "top" }, line: "x" });
    const sent: TurnRecord[] = [];
    const staging = new TurnLog({ send: async (r) => { sent.push(r); return "kept"; }, context: () => ({ ...CONTEXT, area: "exit12n" }), storage, queue: queueFor("https://staging.example/api") });
    expect(await staging.flush()).toBe(0);
    expect(sent).toEqual([]);
    expect(riverside.queued().length).toBe(1);
    expect(queueFor("https://riverside.example/api")).not.toBe(queueFor("https://staging.example/api"));
  });

  it("takes in what waited under the one old name where it is this page's area, and leaves the rest for the page it belongs to", async () => {
    const storage = memory();
    const waiting = (id: string, area: string) => ({ id, clientAt: 1, ...CONTEXT, area });
    storage.setItem("exit12n.voiceLog", JSON.stringify([waiting("turn-old1-aaaaaaaaaaaa", "riverside-85-120"), waiting("turn-old2-aaaaaaaaaaaa", "exit12n")]));
    const sent: TurnRecord[] = [];
    const riverside = new TurnLog({ send: async (r) => { sent.push(r); return "kept"; }, context: () => CONTEXT, storage, queue: queueFor("https://riverside.example/api") });
    expect(await riverside.flush()).toBe(0);
    expect(sent.map((r) => r.id)).toEqual(["turn-old1-aaaaaaaaaaaa"]);
    expect((JSON.parse(storage.getItem("exit12n.voiceLog")!) as TurnRecord[]).map((r) => r.id)).toEqual(["turn-old2-aaaaaaaaaaaa"]);
  });

  it("is lost quietly where there is no storage (a private window)", async () => {
    const { log } = setUp(["retry"], null);
    await log.begin("typed").end({ did: "done", action: { kind: "top" }, line: "x" });
    expect(log.queued()).toEqual([]);
    expect(await log.flush()).toBe(0);
  });
});

describe("sending to the API", () => {
  const answering = (status: number) => (async () => new Response(null, { status })) as unknown as typeof fetch;
  const record = { id: "x" } as unknown as TurnRecord;
  it("keeps, retries or drops by the answer", async () => {
    expect(await sendToTheApi("http://api", answering(204))(record)).toBe("kept");
    expect(await sendToTheApi("http://api", answering(429))(record)).toBe("retry");
    expect(await sendToTheApi("http://api", answering(503))(record)).toBe("retry");
    expect(await sendToTheApi("http://api", answering(422))(record)).toBe("drop");
    expect(await sendToTheApi("http://api", answering(413))(record)).toBe("drop");
    expect(await sendToTheApi("http://api", (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch)(record)).toBe("retry");
  });
  it("posts the record as JSON to /voice/log and nothing else", async () => {
    const calls: [string, RequestInit][] = [];
    await sendToTheApi("http://api", (async (u: string, i: RequestInit) => { calls.push([u, i]); return new Response(null, { status: 204 }); }) as unknown as typeof fetch)(record);
    expect(calls[0]![0]).toBe("http://api/voice/log");
    expect(calls[0]![1]).toMatchObject({ method: "POST", body: JSON.stringify(record), headers: { "Content-Type": "application/json" } });
  });
});

describe("the device", () => {
  it("has a random id of its own, kept, which is not the voter's", () => {
    const storage = memory();
    storage.setItem("exit12n.deviceId", "the-voter-id-that-owns-drawings");
    const a = deviceOf(storage, "");
    expect(a.device).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]{11,63}$/);
    expect(a.device).not.toContain("the-voter-id");
    expect(deviceOf(storage, "").device).toBe(a.device);
    expect(a.label).toBeNull();
  });
  it("takes the name the address gives it once and keeps it", () => {
    const storage = memory();
    expect(deviceOf(storage, "?device=eric-iphone").label).toBe("eric-iphone");
    expect(deviceOf(storage, "").label).toBe("eric-iphone");
    expect(deviceOf(storage, "?view=ramp&device=erics-ipad").label).toBe("erics-ipad");
    expect(deviceOf(storage, "?device=").label).toBeNull(); // an empty name takes it off
  });
  it("ignores a name that is not a plain short word", () => {
    const storage = memory();
    for (const bad of ["Eric%27s%20iPhone", "a".repeat(33), "<script>", "-x"]) expect(deviceOf(storage, `?device=${bad}`).label).toBeNull();
  });
  it("still answers with storage off", () => {
    const got = deviceOf(null, "?device=eric-iphone");
    expect(got.device).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]{11,63}$/);
    expect(got.label).toBe("eric-iphone");
  });
});

it("says in one plain sentence that the words are kept and the audio is not", () => {
  expect(NOTICE).toBe("What you say to the map is kept as text so we can fix what it gets wrong. No audio is kept.");
});

describe("the switch", () => {
  // review 2: the page keeps voice records only where the build was told to (Riverside, staging); everywhere else it
  // makes no log, so nothing is posted and the microphone shows no sentence
  it("is on only for a build that says so", () => {
    expect(voiceLogIsOn("on")).toBe(true);
    for (const flag of [undefined, "", "off", "1", "true", "ON "]) expect(voiceLogIsOn(flag), String(flag)).toBe(false);
  });
});
