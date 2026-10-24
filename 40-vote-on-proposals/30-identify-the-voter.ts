// Who is drawing and voting: a per-browser device id, City Edit style (one
// anonymous identity per device, remembered in localStorage; the server
// hashes it, see 50-serve-the-votes.py). No account needed.
const KEY = "exit12n.deviceId";

/** This browser's voter id; `remembered` is false when storage is off (a private window), and then
 *  the id lasts only as long as the page. */
export function identifyTheVoter(): { id: string; remembered: boolean } {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(KEY, id); }
    return { id, remembered: true };
  } catch (e) {
    console.warn("localStorage is unavailable; this page's voter id will not be remembered", e);
    return { id: "anon-" + crypto.randomUUID(), remembered: false };
  }
}
