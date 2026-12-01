import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADJECTIVES, ANIMALS, NamedStore, People, anonymousName, cleanName, isAnonymousName, listNames, nameTheSubmission, shortName } from "./35-name-the-voter";
import { MemoryStore, type Submission } from "./20-describe-a-submission";
import { FETCH_TIMEOUT_MS } from "./40-store-through-the-api";

describe("anonymousName", () => {
  it("draws from a 40 by 40 list", () => {
    expect(ADJECTIVES.length).toBe(40);
    expect(ANIMALS.length).toBe(40);
    expect(new Set(ADJECTIVES).size + new Set(ANIMALS).size).toBe(80);
  });
  it("is stable for a seed, the same in every browser", () => {
    // pinned: a change here renames every anonymous person in a running workshop
    expect(anonymousName("seed-a")).toMatchInlineSnapshot(`"Cosy Puffin"`);
    expect(anonymousName("seed-b")).toMatchInlineSnapshot(`"Quiet Pelican"`);
  });
  it("spreads 1,000 seeds over many names", () => {
    const names = new Set(Array.from({ length: 1000 }, (_, i) => anonymousName(`device-${i}`)));
    expect(names.size).toBeGreaterThan(600);
    for (const n of names) expect(isAnonymousName(n)).toBe(true);
  });
});

describe("cleanName", () => {
  it("trims, collapses space and cuts to 32 characters", () => {
    expect(cleanName("  Maya \n\t Lopez  ")).toBe("Maya Lopez");
    expect([...cleanName("x".repeat(100))].length).toBe(32);
    expect([...cleanName("🦫".repeat(40))].length).toBe(32);
  });
  it("takes out control and format characters", () => {
    expect(cleanName("a‮b​c\u0000d")).toBe("a b c d");
    expect(cleanName("​ \u0007")).toBe("");
  });
  it("keeps markup as text (escaped where it is shown)", () => {
    expect(cleanName("<b>Bo</b>")).toBe("<b>Bo</b>");
  });
});

describe("how names read in a list", () => {
  it("shows a default whole and a chosen name by its first word", () => {
    expect(shortName("Amber Capybara")).toBe("Amber Capybara");
    expect(shortName("Maya Lopez")).toBe("Maya");
    expect(isAnonymousName("Amber Capybara Jr")).toBe(false);
  });
  it("names two, then counts the rest", () => {
    expect(listNames([])).toBe("");
    expect(listNames(["Amber Capybara"])).toBe("Amber Capybara");
    expect(listNames(["Amber Capybara", "Maya"])).toBe("Amber Capybara and Maya");
    expect(listNames(["Amber Capybara", "Maya", "Bo", "Cy"])).toBe("Amber Capybara, Maya and 2 more");
  });
});

describe("NamedStore", () => {
  const sub: Submission = { id: "s1", kind: "point", typeId: "add-tree", widthM: 1.5, shape: "circle", color: "#6f9b2c", coords: [[0, 0, 3]], authorId: "me", votes: [], createdAt: 1 };
  it("names the author and the voters, me by my own name and the rest by their defaults", async () => {
    const people = new People("voter-1", "me", false);
    await people.setMine("  Maya  ");
    const store = new NamedStore(new MemoryStore(), people);
    await store.add(sub);
    await store.vote("s1", "me", 1);
    const voted = await store.vote("s1", "someone", 1);
    expect(voted.authorName).toBe("Maya");
    expect(voted.votes.map((v) => v.name)).toEqual(["Maya", anonymousName("someone")]);
    expect((await store.list())[0]?.authorName).toBe("Maya");
  });
  it("lets a fetched name stand for anyone else", () => {
    const named = nameTheSubmission({ ...sub, authorId: "x" }, { nameOf: (id) => (id === "x" ? "Bo" : "?") });
    expect(named.authorName).toBe("Bo");
  });
  it("passes reciprocal linking through the page's naming wrapper and names both proposals", async () => {
    const inner = new MemoryStore("me");
    const people = new People("me", "me", false);
    await people.setMine("Maya");
    const store = new NamedStore(inner, people);
    await store.add(sub);
    await store.add({ ...sub, id: "s2", authorId: "someone" });
    const result = await store.link("s1", "s2");
    expect(result.mine.authorName).toBe("Maya");
    expect(result.target.authorName).toBe(anonymousName("someone"));
    expect(result.mine.votes).toEqual([]);
    expect(result.mine.conditionalVotes).toBe(1);
    expect(result.joint.members).toEqual(["s1", "s2"]);
    expect(result.joint.votes).toHaveLength(2);
  });
});

describe("People's calls give up on an API that never answers", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {}))); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("rejects the sign-in session at the fetch timeout (the name plate then comes up without it)", async () => {
    const p = new People("v1", "a1", true, "/api").session();
    const seen = expect(p).rejects.toThrow(/GET \/auth\/session: no answer in 8 s/);
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS + 10);
    await seen;
  });
});

describe("People.connect: the API answers after a start without it", () => {
  it("goes by the API's author id from then on, names me by it, and fetches names again", () => {
    const people = new People("voter-1", "voter-1", false);
    expect(people.nameOf("author-1")).toBe(anonymousName("author-1"));
    people.connect("author-1");
    expect(people.api).toBe(true);
    expect(people.myId).toBe("author-1");
    expect(people.myName).toBe(anonymousName("author-1")); // no name was chosen: the default follows the id the others see
    expect(people.nameOf("author-1")).toBe(people.myName);
    expect(people.nameOf("voter-1")).toBe(anonymousName("voter-1"));
  });
  it("keeps a name the person chose", async () => {
    const people = new People("voter-1", "voter-1", false);
    await people.setMine("Maya");
    people.connect("author-1");
    expect(people.myName).toBe("Maya");
    expect(people.nameOf("author-1")).toBe("Maya");
  });
});

describe("Sign in with Google, and who is an admin (contract 2)", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("signInUrl(returnTo, \"google\") names the connection; without it the address is as before", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ ticket: "t-1" })));
    const people = new People("v1", "a1", true, "/api");
    expect(await people.signInUrl("https://example.org/page")).toBe("/api/auth/login?ticket=t-1&returnTo=https%3A%2F%2Fexample.org%2Fpage");
    expect(await people.signInUrl("https://example.org/page", "google")).toBe("/api/auth/login?ticket=t-1&returnTo=https%3A%2F%2Fexample.org%2Fpage&connection=google");
  });
  it("the session says admin, and an older API that does not say reads as no admin", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ enabled: true, signedIn: true, name: "Eric", fake: false, admin: true })));
    expect((await new People("v1", "a1", true, "/api").session()).admin).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => json({ enabled: true, signedIn: true, name: "Eric" })));
    expect((await new People("v1", "a1", true, "/api").session()).admin).toBe(false);
    expect((await new People("v1", "a1", false).session()).admin).toBe(false);
  });
  it("a NamedStore passes the admin calls through and names what comes back", async () => {
    const inner = new MemoryStore("me"); inner.admin = true;
    const people = new People("me", "me", false);
    const store = new NamedStore(inner, people);
    await store.add({ id: "s1", authorId: "someone", kind: "point", typeId: "bench", widthM: 2, color: "#777777", coords: [[0, 0, 0]], votes: [], createdAt: 1 });
    await store.adminDelete("s1");
    expect(await store.list()).toEqual([]);
    expect((await store.adminRestore("s1")).authorName).toBe(anonymousName("someone"));
  });
});

describe("the local fake sign-in (a server started with EXIT12N_FAKE_AUTH=1 says so in its session)", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("the same button goes to the fake route, as who the address says (?fakeSub=, ?fakeEmail=), Google or not", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => json(String(url).endsWith("/auth/session") ? { enabled: true, signedIn: false, name: null, fake: true } : { ticket: "t-1" })));
    vi.stubGlobal("location", { search: "?fakeSub=boss&fakeEmail=boss%40example.org" });
    const people = new People("v1", "a1", true, "/api");
    await people.session();
    const url = new URL(await people.signInUrl("https://example.org/page", "google"), "https://example.org");
    expect(url.pathname).toBe("/api/auth/fake");
    expect(Object.fromEntries(url.searchParams)).toEqual({ ticket: "t-1", returnTo: "https://example.org/page", sub: "boss", name: people.myName, email: "boss@example.org" });
    vi.stubGlobal("location", { search: "" });
    const plain = new URL(await people.signInUrl("https://example.org/page"), "https://example.org");
    expect(plain.searchParams.get("sub")).toBe("local-a1");
    expect(plain.searchParams.has("email")).toBe(false);
  });
});

describe("Log out (Eric, 11/22: a way to log out, for an account and for a name only)", () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const memory = new Map<string, string>();
  const storage = {
    getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v); }, removeItem: (k: string) => { memory.delete(k); },
    key: (i: number) => [...memory.keys()][i] ?? null, get length() { return memory.size; },
  };
  const kept = () => ({
    "exit12n.deviceId": "old-voter", "exit12n.session": "secret", "exit12n.name": "Maya", "exit12n.name.asked.exit12n": "1",
    "exit12n.name.asked.riverside": "1", "exit12n.admin.on": "1", "exit12n.layers.trees": "1", "exit12n.camera": "{}",
  });
  beforeEach(() => { memory.clear(); for (const [k, v] of Object.entries(kept())) memory.set(k, v); vi.stubGlobal("localStorage", storage); });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("signed in: ends the session on the server, then forgets who this browser was (id, session, name, asked, admin mode) and nothing else", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => json({ logoutUrl: null })); vi.stubGlobal("fetch", fetch);
    const people = new People("old-voter", "a1", true, "/api");
    people.signedIn = true;
    expect(await people.logOut("https://exit12n.org/")).toBeNull();
    expect(String(fetch.mock.calls[0]?.[0])).toBe("/api/auth/logout?returnTo=https%3A%2F%2Fexit12n.org%2F");
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "POST", headers: { Authorization: "Bearer secret" } });
    expect([...memory.keys()].sort()).toEqual(["exit12n.camera", "exit12n.layers.trees"]);
    expect(people.signedIn).toBe(false);
  });
  it("a name only: asks the server nothing (no session to end; the proposals and votes stay as they are) and forgets the same", async () => {
    const fetch = vi.fn(async () => json({})); vi.stubGlobal("fetch", fetch);
    const people = new People("old-voter", "a1", true, "/api");
    memory.delete("exit12n.session");
    expect(await people.logOut("https://exit12n.org/")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect([...memory.keys()].sort()).toEqual(["exit12n.camera", "exit12n.layers.trees"]);
  });
  it("after it, the next load is a new visitor's: a new voter id, no name kept", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({})));
    await new People("old-voter", "a1", true, "/api").logOut("/");
    const { identifyTheVoter } = await import("./30-identify-the-voter");
    const next = identifyTheVoter();
    expect(next.fresh).toBe(true);
    expect(next.id).not.toBe("old-voter");
    expect(new People(next.id, next.id, true, "/api").myName).toBe(anonymousName(next.id));
  });
  it("a session this browser holds is ended even when the page did not learn it was signed in (its session call failed)", async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => json({ logoutUrl: null })); vi.stubGlobal("fetch", fetch);
    const people = new People("old-voter", "a1", true, "/api");   // signedIn stays false, as after a failed session()
    await people.logOut("/");
    expect(String(fetch.mock.calls[0]?.[0])).toBe("/api/auth/logout?returnTo=%2F");
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ method: "POST", headers: { Authorization: "Bearer secret", "X-Voter-Id": "old-voter" } });
  });
  it("an expired session's 401 does not set off the page's own reload (SESSION_ENDED): Log out does the one navigation", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "session ended" }), { status: 401, headers: { "Content-Type": "application/json" } })));
    const heard = vi.fn(); vi.stubGlobal("window", { dispatchEvent: heard, addEventListener: () => {}, removeEventListener: () => {} });
    const people = new People("old-voter", "a1", true, "/api");
    people.signedIn = true;
    expect(await people.logOut("/")).toBeNull();
    expect(heard).not.toHaveBeenCalled();
    expect(memory.has("exit12n.session")).toBe(false);
  });
  it("a server that cannot be reached still logs this browser out (the session's hash is left to expire)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const people = new People("old-voter", "a1", true, "/api");
    people.signedIn = true;
    expect(await people.logOut("/")).toBeNull();
    expect(memory.has("exit12n.session")).toBe(false);
    expect(memory.has("exit12n.deviceId")).toBe(false);
  });
});

it('labels system seed votes explicitly instead of assigning an anonymous person', () => {
 const row: Submission = { id: 'city', kind: 'point', typeId: 'add-tree', widthM: 7, color: '#808080', coords: [[0,0,0]], createdAt: 0,
   authorId: 'system:ville-de-montreal', votes: [{ voterId: 'system:ville-de-montreal', dir: 1, systemSeed: { source: 'https://montreal.ca/' } }] };
 const people = new People('local-test', 'local-person', false);
 const named = nameTheSubmission(row, people);
 expect(named.authorName).toBe('Ville de Montréal');
 expect(named.votes[0]?.name).toBe('City proposal (implicit vote)');
 expect(named.votes[0]?.systemSeed).toEqual({source: 'https://montreal.ca/'});
});
