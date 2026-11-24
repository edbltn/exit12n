// An address people already hold for the app (a shared proposal, a camera view, a panel, the sign-in return) was made when the
// app was the site's root page. Now the root is the front page and the app lives under /map/, so the front page asks, before it
// paints anything, whether this address belongs to the app, and if so sends the visitor to the same query and hash under /map/.
// The names are every query parameter the app reads (grep of URLSearchParams in the numbered folders, 2026-11-23), and the two
// hashes its sign-in round trip comes back with. A name in none of these (a campaign tag, a stray ?q=) stays on the front page.

/** What the address says; the result is where to go, or null to stay. Runs in the page, written into it by `dispatcherSource`
 *  (so: no outside names, no helper functions). */
export function mapAddressFor(pathname: string, search: string, hash: string, map: string): string | null {
  void pathname; // any path counts: GitHub Pages' not-found page, which serves the front page's 404, asks the same question
  const names = ["p", "j", "panel", "phase", "view", "pitch", "distance", "name", "marker", "figure", "phaseVotes", "ghosts", "phases", "device", "perf", "profile", "tiling", "fxms", "stats", "tip", "fakeEmail", "fakeSub", "mode"];
  const asked = search.replace(/^\?/, "").split("&").map((pair) => { const raw = (pair.split("=")[0] ?? "").replace(/\+/g, " "); try { return decodeURIComponent(raw); } catch (e) { return raw; } });
  const app = asked.some((name) => names.indexOf(name) >= 0) || hash === "#signed-in" || hash === "#sign-in-failed";
  return app ? map + search + hash : null;
}

/** The inline script for the page: asks the question and replaces the address (no history entry, so Back leaves the site). */
export function dispatcherSource(map: string): string {
  return `var go=(${mapAddressFor.toString()})(location.pathname,location.search,location.hash,${JSON.stringify(map)});if(go)location.replace(go);`;
}
