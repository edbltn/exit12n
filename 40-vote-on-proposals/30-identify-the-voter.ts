// Who is drawing and voting: a per-browser device id, City Edit style (one
// anonymous identity per device, remembered in localStorage; the server
// hashes it, see 50-serve-the-votes.py). No account needed.
const KEY = "exit12n.deviceId";
let ephemeralId: string | null = null;

/** This browser's voter id; `remembered` is false when storage is off (a private window), and then
 *  the id lasts only as long as the page. */
export function identifyTheVoter(): { id: string; remembered: boolean; fresh: boolean } {
  try {
    let id = localStorage.getItem(KEY);
    const fresh = !id;
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(KEY, id); }
    return { id, remembered: true, fresh };
  } catch (e) {
    console.warn("localStorage is unavailable; this page's voter id will not be remembered", e);
    ephemeralId ??= "anon-" + crypto.randomUUID();
    return { id: ephemeralId, remembered: false, fresh: false };
  }
}

export const SESSION_KEY = "exit12n.session";
/** Session secrets stay in this browser; server rows keep their hashes only. */
export function keptSession(): string | null {
  try { return localStorage.getItem(SESSION_KEY); } catch { return null; }
}
export function keepSession(token: string | null): void {
  try { if (token === null) localStorage.removeItem(SESSION_KEY); else localStorage.setItem(SESSION_KEY, token); }
  catch { /* Without storage, sign-in cannot survive the required reload. */ }
}
/** Promotion consumes the old anonymous identity. Rotation happens before the next API request. */
export function rotateTheVoter(): string {
  const id = crypto.randomUUID();
  ephemeralId = id;
  try { localStorage.setItem(KEY, id); } catch { /* retained for this page */ }
  return id;
}

/** What says who this browser is: its id, its session, the name it chose (35-name-the-voter.ts), whether each site
 *  asked it (80-ask-your-name.ts, `exit12n.name.asked.<area>`) and admin mode (85-clear-up-as-admin.ts). */
const IDENTITY_KEYS = [KEY, SESSION_KEY, "exit12n.name", "exit12n.admin.on"];
const IDENTITY_PREFIX = "exit12n.name.";
/** Log out (Eric, 11/22): forget who this browser is, so its next load is a new visitor's (a new voter id, the anonymous
 *  default). Nothing on the server is touched: what this browser placed and voted stays, under the name it had. The
 *  page's other settings (layers, camera, hints) stay too. */
export function forgetThisBrowser(): void {
  ephemeralId = null;
  try {
    const found: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if ((k?.startsWith(IDENTITY_PREFIX) || k?.startsWith("exit12n.device-token."))) found.push(k); }
    for (const k of [...IDENTITY_KEYS, ...found]) localStorage.removeItem(k);
  } catch { /* storage off: the identity lasted only as long as the page */ }
}
