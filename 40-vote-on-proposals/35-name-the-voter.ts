// What to call the people drawing and voting. Each browser goes by a name it chose on the
// plate (20-show-the-ground/80-ask-your-name.ts), kept in localStorage beside the voter id,
// or by an anonymous default in Google Docs' manner, an adjective and an animal ("Amber
// Capybara") picked from the device hash, so every screen derives the same default for
// someone who never chose. The votes API keeps the chosen names (48-know-the-people.py);
// `People` reads them and names a drawing's author and the people for it, and `NamedStore`
// fills those names into every submission a store hands out.
import { forgetThisBrowser, identifyTheVoter, keepSession, keptSession, rotateTheVoter } from "./30-identify-the-voter";
import { API_BASE, FETCH_TIMEOUT_MS, callTheApi } from "./40-store-through-the-api";
import type { Submission, SubmissionStore } from "./20-describe-a-submission";
import { z } from "zod";

export const NAME_KEY = "exit12n.name";
export const NAME_MAX = 32;

export const ADJECTIVES = [
  "Amber", "Brave", "Bright", "Calm", "Cheerful", "Clever", "Cosy", "Curious", "Dapper", "Eager",
  "Fern", "Gentle", "Golden", "Happy", "Hazel", "Honest", "Jolly", "Kind", "Lively", "Lucky",
  "Mellow", "Merry", "Misty", "Nimble", "Patient", "Plucky", "Quick", "Quiet", "Rosy", "Russet",
  "Sage", "Snowy", "Spry", "Steady", "Sunny", "Swift", "Thrifty", "Tidy", "Witty", "Zesty",
] as const;
export const ANIMALS = [
  "Badger", "Beaver", "Bison", "Capybara", "Chipmunk", "Cormorant", "Coyote", "Crane", "Dolphin", "Egret",
  "Falcon", "Ferret", "Finch", "Fox", "Gecko", "Heron", "Ibis", "Jay", "Kestrel", "Koala",
  "Lemur", "Lynx", "Marten", "Moose", "Narwhal", "Newt", "Otter", "Owl", "Panda", "Pelican",
  "Puffin", "Quokka", "Rabbit", "Raccoon", "Seal", "Sparrow", "Squirrel", "Tortoise", "Walrus", "Wren",
] as const;

/** FNV-1a, 32 bits: a small, stable hash of the seed (the same in every browser). */
function hash32(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/** The anonymous default for a seed (the device hash once the API answers, else the voter id). */
export function anonymousName(seed: string): string {
  const h = hash32(seed);
  return `${ADJECTIVES[h % ADJECTIVES.length]} ${ANIMALS[Math.floor(h / ADJECTIVES.length) % ANIMALS.length]}`;
}

const ADJ = new Set<string>(ADJECTIVES), ANI = new Set<string>(ANIMALS);
/** Whether a name is one of the anonymous defaults (shown whole; a chosen name is shown by its first word). */
export function isAnonymousName(name: string): boolean {
  const [a, b, ...rest] = name.split(" ");
  return rest.length === 0 && a !== undefined && b !== undefined && ADJ.has(a) && ANI.has(b);
}

/** A name as it is kept: NFC, control and format characters as spaces, runs of space collapsed, trimmed,
 *  at most 32 characters (code points). The same rule as clean_name in 48-know-the-people.py. */
export function cleanName(raw: string): string {
  const spaced = raw.normalize("NFC").replace(/\p{C}/gu, " ").replace(/\s+/gu, " ").trim();
  return [...spaced].slice(0, NAME_MAX).join("").trim();
}

/** How a name reads in a list of people: an anonymous default whole, a chosen name by its first word. */
export function shortName(name: string): string {
  return isAnonymousName(name) ? name : (name.split(" ")[0] ?? name);
}

/** "Amber Capybara", "Amber Capybara and Maya", "Amber Capybara, Maya and 2 more". */
export function listNames(names: readonly string[], shown = 2): string {
  if (names.length <= shown) return names.length === 2 ? `${names[0]} and ${names[1]}` : (names[0] ?? "");
  const rest = names.length - shown;
  return `${names.slice(0, shown).join(", ")} and ${rest} more`;
}

/** The name this browser chose, if it kept one (null in a private window or before the plate was answered). */
export function keptName(): string | null {
  try { const n = localStorage.getItem(NAME_KEY); return n ? cleanName(n) || null : null; } catch { return null; }
}
export function keepName(name: string): void {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* storage off: the name lasts as long as the page */ }
}

const peopleSchema = z.object({ names: z.record(z.string()) });
const meNameSchema = z.object({ name: z.string(), signedIn: z.boolean() });
const sessionSchema = z.object({ enabled: z.boolean(), signedIn: z.boolean(), name: z.string().nullable(), fake: z.boolean().default(false), admin: z.boolean().default(false) });
const ticketSchema = z.object({ ticket: z.string() });
const myGroupsSchema = z.object({ groups: z.array(z.string()).nullable() });
const logoutSchema = z.object({ logoutUrl: z.string().nullable() });
/** `admin`: the server takes this signed-in account for an admin (contract 2); false for everyone else. */
export interface SignIn { enabled: boolean; fake: boolean; signedIn: boolean; name: string | null; admin: boolean }
/** Existing name-plate callers may initialize this before the new API answers. */
export type SignInSession = Omit<SignIn, "fake" | "admin"> & { fake?: boolean; admin?: boolean };
/** The ways to sign in that skip the tenant's own page: "google" goes straight to Google's. */
export type SignInWith = "google";

/** Everyone's names: the ones the API keeps, this browser's own, and the anonymous default for the rest. */
export class People {
  private names = new Map<string, string>();
  private fetchedAt = 0;
  /** This browser's name as it shows here (what the plate and the toolbar's chip say). */
  myName: string;
  signedIn = false;
  /** The server signs in through its local stand-in (its session said so): never true on a deployed API. */
  private fake = false;

  /** This browser's author id (the device hash; the voter id without the API, until `connect`). */
  myId: string;
  /** Whether the API is behind the names (false without it, until `connect`). */
  api: boolean;
  /** A name was chosen (kept from an earlier visit, or set on the plate this visit): it stands whatever the id. */
  private chosen: boolean;
  constructor(readonly voterId: string, myId: string, api: boolean, private readonly base = API_BASE) {
    this.myId = myId; this.api = api;
    const kept = keptName();
    this.chosen = kept !== null;
    this.myName = kept ?? anonymousName(myId);
  }
  /** The API answered after a start without it: go by its author id from now on (the id the others see), fetch the
   *  names, and let the anonymous default follow the id unless a name was chosen. */
  connect(authorId: string): void {
    this.myId = authorId;
    this.api = true;
    this.fetchedAt = 0;
    if (!this.chosen) this.myName = anonymousName(authorId);
  }
  /** What to call the person behind an author or counting id. */
  nameOf(id: string): string {
    return id === this.myId ? this.myName : this.names.get(id) ?? anonymousName(id);
  }
  /** Whether every id has a fetched name or is new enough not to need one (no fetch storm on unnamed people). */
  private knows(ids: Iterable<string>): boolean {
    for (const id of ids) if (id !== this.myId && !this.names.has(id)) return false;
    return true;
  }

  private call<T>(method: string, path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, body?: unknown): Promise<T> {
    return callTheApi(this.base, this.voterId, method, path, schema, body); // given up after FETCH_TIMEOUT_MS
  }
  /** Fetch the kept names (at most every 3 s unless forced; nothing without the API). */
  async refresh(force = false): Promise<void> {
    if (!this.api || (!force && Date.now() - this.fetchedAt < 3000)) return;
    this.fetchedAt = Date.now();
    const { names } = await this.call("GET", "/people", peopleSchema);
    this.names = new Map(Object.entries(names));
  }
  /** Fetch the names when a list holds someone not yet known. */
  async refreshFor(ids: Iterable<string>): Promise<void> {
    if (!this.knows(ids)) await this.refresh();
  }
  /** Go by this name here and, with the API, everywhere (the server cleans it the same way). */
  async setMine(raw: string): Promise<string> {
    const name = cleanName(raw) || anonymousName(this.myId);
    this.myName = name;
    this.chosen = true;
    if (!this.signedIn) keepName(name);
    if (this.api) {
      const me = await this.call("PUT", "/me", meNameSchema, { name });
      this.myName = me.name;
      this.signedIn = me.signedIn;
    }
    return this.myName;
  }

  /** What brings this person here, as the server keeps it (null: never answered; []: skipped). Null without the API. */
  async myGroups(): Promise<string[] | null> {
    if (!this.api) return null;
    return (await this.call("GET", "/me/groups", myGroupsSchema)).groups;
  }
  /** Keep what brings this person here on the server (the first visit's question, or a change to it). */
  async setGroups(groups: readonly string[]): Promise<void> {
    if (this.api) await this.call("PUT", "/me/groups", myGroupsSchema, { groups });
  }

  // ── sign in with City Edit (off unless the API says it is configured) ─────
  async session(): Promise<SignIn> {
    if (!this.api) return { enabled: false, signedIn: false, name: null, fake: false, admin: false };
    const s = await this.call("GET", "/auth/session", sessionSchema);
    this.fake = s.fake;
    this.signedIn = s.signedIn;
    if (s.signedIn && s.name) this.myName = s.name;
    return s;
  }
  /** The local stand-in only: keep this address for the signed-in session that has none. True when the server took it. */
  async keepFakeEmail(email: string): Promise<boolean> {
    if (!this.api || !this.fake) return false;
    await this.call("POST", `/auth/fake-email?${new URLSearchParams({ email })}`, z.object({ email: z.string() }));
    return true;
  }
  /** Where to send the browser to sign in, returning to this page; `via` "google" is Sign in with Google. */
  async signInUrl(returnTo: string, via?: SignInWith): Promise<string> {
    const { ticket } = await this.call("POST", "/auth/start", ticketSchema);
    if (this.fake) {
      // a local server with no tenant (EXIT12N_FAKE_AUTH=1; Cloud Run refuses it): its stand-in route, as the person the
      // address names, so a check or a developer can sign in as an admin (?fakeEmail=) with the page's own button
      const q = new URLSearchParams(typeof location === "undefined" ? "" : location.search), email = q.get("fakeEmail");
      return `${this.base}/auth/fake?${new URLSearchParams({ ticket, returnTo, sub: q.get("fakeSub") ?? `local-${this.myId}`, name: this.myName, ...(email ? { email } : {}) })}`;
    }
    return `${this.base}/auth/login?${new URLSearchParams({ ticket, returnTo, ...(via ? { connection: via } : {}) })}`;
  }
  /** Log out (Eric, 11/22), for an account and for a name only alike: a session this browser holds is ended on the server
   *  (whether or not the page learnt it was signed in; a server that cannot be reached leaves its hash to expire: the
   *  token is gone from here either way); then this browser forgets who it was (forgetThisBrowser), so the next load is a
   *  new visitor's. Nothing is deleted: an account's proposals and votes come back when it signs in again; a name's stay
   *  on the map under that name. The request is a plain fetch, not callTheApi: an expired session's 401 there would set
   *  off the page's own reload (SESSION_ENDED) beside this one's navigation. The Auth0 logout URL when one is configured
   *  (it is not: signing out here signs nobody out of Google). */
  async logOut(returnTo: string): Promise<string | null> {
    let logoutUrl: string | null = null;
    const token = keptSession();
    if (token) {
      try {
        const r = await fetch(`${this.base}/auth/logout?${new URLSearchParams({ returnTo })}`, { method: "POST", headers: { "X-Voter-Id": this.voterId, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (r.ok) logoutUrl = logoutSchema.parse(await r.json()).logoutUrl;
      } catch (e) { console.warn("Ending the session on the server", e); }
    }
    forgetThisBrowser();
    this.signedIn = false;
    return logoutUrl;
  }
  /** Untie this browser from the account; the Auth0 logout URL when one is configured. */
  async signOut(returnTo: string): Promise<string | null> {
    const { logoutUrl } = await this.call("POST", `/auth/logout?${new URLSearchParams({ returnTo })}`, logoutSchema);
    keepSession(null);
    this.signedIn = false;
    return logoutUrl;
  }
}

/** Name a submission's author and the people who voted on it. */
export function nameTheSubmission(s: Submission, people: Pick<People, "nameOf">): Submission {
  return { ...s, authorName: people.nameOf(s.authorId), votes: s.votes.map((v) => ({ ...v, name: people.nameOf(v.voterId) })) };
}

/** A SubmissionStore whose submissions come back with their author's and voters' names. */
export class NamedStore implements SubmissionStore {
  constructor(private readonly inner: SubmissionStore, private readonly people: People) {}
  me() { return this.inner.me(); }
  joints() { return this.inner.joints(); }
  saveJoint(members: readonly string[]) { return this.inner.saveJoint(members); }
  voteJoint(id: string, members: readonly string[], dir: 1 | 0) { return this.inner.voteJoint(id, members, dir); }
  async placement(id: string, active: boolean) {
    if (!this.inner.placement) throw new Error("Undoing placements needs an updated votes API");
    const result = await this.inner.placement(id, active);
    return { ...result, submission: this.name(result.submission) };
  }
  async link(mineId: string, targetId: string) {
    if (!this.inner.link) throw new Error("Linking votes needs an updated votes API");
    const pair = await this.inner.link(mineId, targetId);
    return { ...pair, mine: this.name(pair.mine), target: this.name(pair.target) };
  }
  async instead(mineId: string, targetId: string) { const pair = await this.inner.instead(mineId, targetId); return { mine: this.name(pair.mine), target: this.name(pair.target) }; }
  async undoInstead(mineId: string, targetId: string) { const pair = await this.inner.undoInstead(mineId, targetId); return { mine: this.name(pair.mine), target: this.name(pair.target) }; }
  private name = (s: Submission) => nameTheSubmission(s, this.people);
  async list(): Promise<Submission[]> {
    const subs = await this.inner.list();
    // a name that cannot be fetched is not an error worth a status line: the anonymous default stands in
    await this.people.refreshFor(subs.flatMap((s) => [s.authorId, ...s.votes.map((v) => v.voterId)])).catch((e: unknown) => console.warn("names", e));
    return subs.map(this.name);
  }
  async add(s: Submission) { return this.name(await this.inner.add(s)); }
  async update(s: Submission) { return this.name(await this.inner.update(s)); }
  remove(id: string) { return this.inner.remove(id); }
  async vote(id: string, voterId: string, dir: 1 | -1 | 0) { return this.name(await this.inner.vote(id, voterId, dir)); }
  adminDelete(id: string) { return this.inner.adminDelete(id); }
  async adminRestore(id: string) { return this.name(await this.inner.adminRestore(id)); }
}


export async function signInState(apiBase: string): Promise<SignIn> {
  return callTheApi(apiBase, identifyTheVoter().id, "GET", "/auth/session", sessionSchema);
}
const redeemSchema = z.object({ token: z.string(), userId: z.string(), name: z.string().nullable(), rotateDevice: z.boolean() });
/** Consume a one-time callback fragment before any identity is handed to the drawing tools. */
export async function takeTheSignIn(apiBase: string, loc: Location, hist: History): Promise<"signed-in" | "failed" | "none"> {
  if (loc.hash !== "#sign-in-failed" && !loc.hash.startsWith("#signed-in=")) return "none";
  const code = new URLSearchParams(loc.hash.slice(1)).get("signed-in");
  hist.replaceState(null, "", loc.href.split("#")[0]!);
  if (!code) return "failed";
  try {
    const answer = await callTheApi(apiBase, identifyTheVoter().id, "POST", "/auth/redeem", redeemSchema, { code });
    if (answer.rotateDevice) rotateTheVoter();
    keepSession(answer.token);
    return "signed-in";
  } catch { return "failed"; }
}
export async function startSignIn(apiBase: string, voterId: string, returnTo: string): Promise<void> {
  const { ticket } = await callTheApi(apiBase, voterId, "POST", "/auth/start", ticketSchema);
  location.assign(`${apiBase}/auth/login?${new URLSearchParams({ ticket, returnTo })}`);
}
export async function signOut(apiBase: string): Promise<void> {
  const { logoutUrl } = await callTheApi(apiBase, identifyTheVoter().id, "POST", "/auth/logout", logoutSchema);
  keepSession(null);
  if (logoutUrl) location.assign(logoutUrl);
}
