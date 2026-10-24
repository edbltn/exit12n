// What to call the people drawing and voting. Each browser goes by a name it chose on the
// plate (20-show-the-ground/80-ask-your-name.ts), kept in localStorage beside the voter id,
// or by an anonymous default in Google Docs' manner, an adjective and an animal ("Amber
// Capybara") picked from the device hash, so every screen derives the same default for
// someone who never chose. The votes API keeps the chosen names (48-know-the-people.py);
// `People` reads them and names a drawing's author and the people for it, and `NamedStore`
// fills those names into every submission a store hands out.
import { API_BASE } from "./40-store-through-the-api";
import type { Submission, SubmissionStore } from "./20-describe-a-submission";
import { z } from "zod";
import { parseAs } from "@show-the-ground/15-read-the-data-files";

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
const sessionSchema = z.object({ enabled: z.boolean(), signedIn: z.boolean(), name: z.string().nullable() });
const ticketSchema = z.object({ ticket: z.string() });
const logoutSchema = z.object({ logoutUrl: z.string().nullable() });
export type SignInSession = z.infer<typeof sessionSchema>;

/** Everyone's names: the ones the API keeps, this browser's own, and the anonymous default for the rest. */
export class People {
  private names = new Map<string, string>();
  private fetchedAt = 0;
  /** This browser's name as it shows here (what the plate and the toolbar's chip say). */
  myName: string;
  signedIn = false;

  /** `myId`: this browser's author id (the device hash; the voter id without the API). `api`: false without it. */
  constructor(readonly voterId: string, readonly myId: string, readonly api: boolean, private readonly base = API_BASE) {
    this.myName = keptName() ?? anonymousName(myId);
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

  private async call<T>(method: string, path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, body?: unknown): Promise<T> {
    const r = await fetch(this.base + path, {
      method, headers: { "Content-Type": "application/json", "X-Voter-Id": this.voterId },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return parseAs(schema, await r.json(), `${method} ${path}`);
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
    keepName(name);
    if (this.api) {
      const me = await this.call("PUT", "/me", meNameSchema, { name });
      this.myName = me.name;
      this.signedIn = me.signedIn;
    }
    return this.myName;
  }

  // ── sign in with City Edit (off unless the API says it is configured) ─────
  async session(): Promise<SignInSession> {
    if (!this.api) return { enabled: false, signedIn: false, name: null };
    const s = await this.call("GET", "/auth/session", sessionSchema);
    this.signedIn = s.signedIn;
    if (s.signedIn && s.name) { this.myName = s.name; keepName(s.name); }
    return s;
  }
  /** Where to send the browser to sign in, returning to this page. */
  async signInUrl(returnTo: string): Promise<string> {
    const { ticket } = await this.call("POST", "/auth/start", ticketSchema);
    return `${this.base}/auth/login?${new URLSearchParams({ ticket, returnTo })}`;
  }
  /** Untie this browser from the account; the Auth0 logout URL when one is configured. */
  async signOut(returnTo: string): Promise<string | null> {
    const { logoutUrl } = await this.call("POST", `/auth/logout?${new URLSearchParams({ returnTo })}`, logoutSchema);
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
}
