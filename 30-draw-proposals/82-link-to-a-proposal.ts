// A proposal's shareable address: `?p=<short id>-<slug>` on the page's own URL (`/exit12n/?p=f0000004-tennis-court`),
// which a static host serves with no rewrite. The short id is the start of the proposal's id, its dashes dropped, 8
// characters or as many more as it takes to tell it from every other proposal; the slug is its name, lower-case and
// hyphenated, and only decoration: the id decides, so a renamed proposal's old links still open it. Pure; 86 puts it
// in the address bar and reads it back.

/** The query parameter. */
export const LINK_PARAM = "p";
/** The fewest characters of an id a link carries, and the fewest it is found by. */
export const SHORT_ID = 8;

const bare = (id: string) => id.toLowerCase().replace(/-/g, "");

/** A name as a slug: "Café & “Reading” garden" → "cafe-reading-garden" (at most 48 characters). */
export function slugOf(name: string): string {
  return name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
}

/** The link's value for a proposal among all of them: its short id, then its slug. */
export function linkParam(s: { id: string }, name: string, all: readonly { id: string }[]): string {
  const mine = bare(s.id);
  let n = SHORT_ID;
  while (n < mine.length && all.some((o) => o.id !== s.id && bare(o.id).startsWith(mine.slice(0, n)))) n++;
  const slug = slugOf(name);
  return slug ? `${mine.slice(0, n)}-${slug}` : mine.slice(0, n);
}

/** The id part of a link's value (lower-case letters and digits, dashes dropped: a UUID's hex, or the base-36 id
 *  newId makes where crypto.randomUUID is missing), or null when it has none. A whole UUID with its dashes is all
 *  key; otherwise the key is the first dash-separated part. */
export function linkedKey(value: string): string | null {
  const v = value.trim().toLowerCase();
  const whole = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-|$)/.exec(v);
  if (whole) return bare(whole[1]!);
  const first = /^([0-9a-z]+)(?:-|$)/.exec(v);
  return first && first[1]!.length >= SHORT_ID ? first[1]! : null;
}

/** The proposal a link's value names: the one whose id starts with its key, when exactly one does; else null. */
export function findLinked<T extends { id: string }>(value: string, all: readonly T[]): T | null {
  const key = linkedKey(value);
  if (!key) return null;
  const hits = all.filter((s) => bare(s.id).startsWith(key));
  return hits.length === 1 ? hits[0]! : null;
}

/** The address with the link's value set (or removed, for null), everything else kept. */
export function urlWith(href: string, value: string | null): string {
  const u = new URL(href);
  if (value) u.searchParams.set(LINK_PARAM, value); else u.searchParams.delete(LINK_PARAM);
  // URLSearchParams writes a space as "+" and keeps the hyphens: the slug needs no escaping
  const q = u.searchParams.toString();
  return `${u.origin}${u.pathname}${q ? `?${q}` : ""}${u.hash}`;
}
