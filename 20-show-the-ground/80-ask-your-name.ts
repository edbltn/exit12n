// What to call this person: an anonymous default in Google Docs' manner ("Amber Capybara",
// 40-vote-on-proposals/35-name-the-voter.ts) until they say otherwise. Where the area asks (its file's `askName`:
// Riverside), a first visit is asked once, when the map has loaded (Eric, 2026-11-16: "it did not ask him to log in or
// give a name; it should have"): the plate, "What should we call you?", with the name field, Continue and Skip. Skip
// keeps the anonymous default, and either answer is remembered for that site, so a returning visitor is not asked
// again; a phone that only ever carried the default it was given quietly is asked once too. Where the area does not
// ask (Exit 12N, since 2026-11-10) nobody is asked and nothing is remembered: the default is kept quietly. The More
// window's "Your name" row shows the name
// and opens the plate to change it; Continue keeps what is in the field, Cancel (or Escape) keeps the name it had.
// When the votes API has sign-in configured, the plate also offers "Sign in with City Edit", and a signed-in person
// goes by their account's name. `?name=` sets the name silently (the checks use it).
import type { App } from "./05-keep-the-app-state";
import { escapeHtml } from "./70-lay-out-the-chrome";
import { FEATURES } from "./12-know-the-area";
import { NAME_MAX, anonymousName, cleanName, isAnonymousName, keptName, type People, type SignInSession } from "@vote-on-proposals/35-name-the-voter";

const ACCOUNT_ICON = `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="5.5" r="2.8" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 15c.7-3 2.5-4.5 5.5-4.5s4.8 1.5 5.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;

/** Whether a first visit is asked what to call it: the area's own choice (its file's `askName`). Exit 12N, which has no
 *  file, asks nobody. */
export const asksYourName = (area: { askName?: boolean } | null): boolean => !!area?.askName;
/** The site a page is for, as the plate needs it: whether it asks, and the area's key ("" for Exit 12N). The page's
 *  start hands it in (this file, like the rest of the interface, does not read the area itself). */
export interface NameSite { asks: boolean; key: string }

/** Where a site keeps ("1") that its question has been answered on this device (Continue, Skip, or closed for another
 *  menu): under a name of its own, so one site's answer is not another's on the same domain. */
export const askedKey = (areaKey: string): string => `exit12n.name.asked.${areaKey || "exit12n"}`;
/** The one name the answer was kept under for every site on the domain, by Riverside's releases 8 to 15 (the only site
 *  that asked); the checks set it too, to say "not a first visit". */
const ASKED_BEFORE_KEY = "exit12n.name.asked";
type Kept = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** Move an answer found under the old shared name to this site's own. A site that asks does this once when it starts;
 *  a site that does not ask never does, so the answer stays Riverside's. */
export function adoptTheOldAnswer(store: Kept | null, areaKey: string): void {
  try {
    const kept = store ?? localStorage;
    if (kept.getItem(ASKED_BEFORE_KEY) === "1") { kept.setItem(askedKey(areaKey), "1"); kept.removeItem(ASKED_BEFORE_KEY); }
  } catch { /* storage off */ }
}
/** Whether this site's question has been answered on this device. */
export function wasAsked(store: Kept | null, areaKey: string): boolean {
  try { return (store ?? localStorage).getItem(askedKey(areaKey)) === "1"; } catch { return false; } // storage off: asked again next visit
}
function keepAsked(areaKey: string): void { try { localStorage.setItem(askedKey(areaKey), "1"); } catch { /* storage off: asked again next visit */ } }

/** What the first visit does: take `?name=`; go by the name this person chose or signed in with; where the site asks
 *  (`asks`), ask, once, a visitor who has not been asked and goes by no name of their own; or go by the anonymous
 *  default (the one they skipped to, or the one a site that does not ask gives quietly). */
export function firstVisit(opts: { urlName: string | null; kept: string | null; signedIn: boolean; asks: boolean; asked: boolean }): "url" | "keep" | "ask" | "anonymous" {
  if (opts.urlName !== null && cleanName(opts.urlName)) return "url";
  if (opts.signedIn) return "keep";
  if (opts.asks && !opts.asked && (!opts.kept || isAnonymousName(opts.kept))) return "ask";
  return opts.kept ? "keep" : "anonymous";
}

/** Initials for the chip on a phone ("Amber Capybara" → "AC"). */
export function initials(name: string): string {
  return name.split(" ").filter(Boolean).slice(0, 2).map((w) => [...w][0]?.toUpperCase() ?? "").join("") || "?";
}

/** The sign-in row (Mine's foot): a plain Sign in action, or who is signed in and Sign out. */
export function signInRowHtml(o: { accounts: boolean; enabled: boolean; signedIn: boolean; name: string | null }): string {
  if (!o.accounts || !o.enabled) return "";
  return o.signedIn
    ? `<div class="sign-in-row" id="sign-in-row"><span id="sign-in-words">Signed in as ${escapeHtml(o.name ?? "you")}</span><button type="button" class="textbtn" id="sign-out">Sign out</button></div>`
    : `<div class="sign-in-row" id="sign-in-row"><button type="button" class="textbtn primary" id="sign-in">Sign in</button></div>`;
}

/** The account's legacy hamburger rows: signed out, Sign in; signed in, who that is and Log out. */
export function accountRowsHtml(o: { enabled: boolean; signedIn: boolean; name: string | null }): string {
  if (!o.enabled) return "";
  return o.signedIn
    ? `<span class="account-name" id="account-name">Signed in as ${escapeHtml(o.name ?? "you")}</span><button type="button" class="tool" id="log-out" title="Sign out on this browser">Log out</button>`
    : `<button type="button" class="tool" id="sign-in-google" title="Sign in">Sign in</button>`;
}

/** Whether a load offers sign-in under the bar (Eric, 2026-11-20: "when he refreshes, it must offer him a sign-in"; the
 *  hamburger's row alone he never saw): signed out, on a page with accounts, where the server can sign in. */
/** A signed-out load opens a closeable panel view, rather than a freestanding prompt. */
export function signInPromptShows(o: { accounts: boolean; enabled: boolean; signedIn: boolean }): boolean { return o.accounts && o.enabled && !o.signedIn; }
export function signInPromptHtml(): string { return `<button type="button" class="textbtn primary" id="prompt-sign-in">Sign in</button>`; }

export interface NamePlate {
  /** Open the plate (the chip does this). */
  open(): void;
  readonly chip: HTMLButtonElement;
}

/** How the sign-in round trip came back (the API sends the browser to the page with one of these). */
const RETURNS: Record<string, "ok" | "failed"> = { "#signed-in": "ok", "#sign-in-failed": "failed" };

export async function askYourName(app: App, people: People, site: NameSite): Promise<NamePlate> {
  const returned = RETURNS[location.hash];
  if (returned) history.replaceState(null, "", location.pathname + location.search);
  let session: SignInSession = { enabled: false, signedIn: false, name: null };
  try { session = await people.session(); } catch (e) { console.warn("sign-in session", e); }
  // said once everything has loaded, so the loading lines do not hide it (the status line comes up with the ground)
  const sayWhenReady = (text: string, level: "info" | "error") => {
    if (app.state.phase === "ready") { app.status(text, level); return; }
    const off = app.on("phase", (p) => { if (p === "ready") { off(); app.status(text, level); } });
  };
  if (returned === "ok" && session.signedIn) sayWhenReady(`Signed in with City Edit as ${people.myName}`, "info");
  if (returned === "failed") sayWhenReady("Signing in with City Edit did not finish: you keep your name here", "error");

  // the sign-in row at the foot of Mine (the panel's view of what is mine), where accounts are on and the server can sign in
  const mineHost = FEATURES.accounts ? document.getElementById("panel-mine") : null;
  if (mineHost) {
    const row = Object.assign(document.createElement("div"), { id: "mine-sign-in" });
    mineHost.appendChild(row);
    const here = () => location.href.split("#")[0]!;
    const paint = () => {
      row.innerHTML = signInRowHtml({ accounts: true, enabled: session.enabled, signedIn: people.signedIn, name: people.myName });
      row.querySelector("#sign-in")?.addEventListener("click", () => window.dispatchEvent(new Event("exit12n-open-sign-in")));
      // identity never changes under a running page: after signing out the page reloads, a clean anonymous browser
      row.querySelector("#sign-out")?.addEventListener("click", () => { people.signOut(here()).then((logout) => { if (logout) location.assign(logout); else location.reload(); }, (e: unknown) => app.report(e, "Signing out")); });
    };
    paint();
  }

  // The account's button is one of the one bar's controls. Its click opens these account rows in the Menu view.
  if (FEATURES.accounts && FEATURES.oneBar) {
    const rows = Object.assign(document.createElement("span"), { id: "account-rows", className: "row-slot" });
    rows.dataset.row = "account"; // the bar gives it its place among the rows (71)
    rows.innerHTML = accountRowsHtml({ enabled: session.enabled, signedIn: people.signedIn, name: people.myName });
    const here = () => location.href.split("#")[0]!;
    rows.querySelector("#sign-in-google")?.addEventListener("click", () => window.dispatchEvent(new Event("exit12n-open-sign-in")));
    // identity never changes under a running page: after signing out the page reloads, a clean anonymous browser
    rows.querySelector("#log-out")?.addEventListener("click", () => { people.signOut(here()).then((logout) => { if (logout) location.assign(logout); else location.reload(); }, (e: unknown) => app.report(e, "Logging out")); });
    (document.getElementById("more-actions") ?? document.getElementById("toolbar")!).appendChild(rows);
    const account = document.getElementById("bar-account-button") instanceof HTMLButtonElement
      ? document.getElementById("bar-account-button") as HTMLButtonElement
      : Object.assign(document.createElement("button"), { type: "button", className: "tool", id: "bar-account-button" }) as HTMLButtonElement;
    account.innerHTML = ACCOUNT_ICON;
    account.title = people.signedIn ? "Account" : "Sign in";
    account.setAttribute("aria-label", account.title);
    account.onclick = () => people.signedIn ? window.dispatchEvent(new Event("exit12n-open-account")) : window.dispatchEvent(new Event("exit12n-open-sign-in"));
    (document.getElementById("account-bar-slot") ?? document.getElementById("toolbar")!).appendChild(account);
    // The local-only stand-in accepts an explicit preview identity. A shared preview URL can therefore land already
    // signed in, while a real Auth0 tenant (where `fake` is false) never takes this path.
    if (session.fake && !people.signedIn && new URLSearchParams(location.search).has("fakeEmail")) {
      void people.signInUrl(here(), "google").then((url) => location.replace(url), (e: unknown) => app.report(e, "Signing in"));
    }
  }

  // A signed-out load opens one closeable Sign in view. Closing it changes no identity state; a later reload is a new load.
  if (FEATURES.oneBar && signInPromptShows({ accounts: FEATURES.accounts, enabled: session.enabled, signedIn: people.signedIn })) {
    document.body.dataset.openSignIn = "1";
    window.dispatchEvent(new Event("exit12n-open-sign-in")); // or the layout sees the marker if it has not mounted yet
    const here = () => location.href.split("#")[0]!;
    const render = () => {
      const host = document.getElementById("panel-sign-in");
      if (!host) return false;
      host.innerHTML = `<div class="actions"><button type="button" class="primary" id="panel-sign-in-button">Sign in</button></div>`;
      host.querySelector("#panel-sign-in-button")?.addEventListener("click", () => { people.signInUrl(here(), "google").then((url) => location.assign(url), (e: unknown) => app.report(e, "Signing in")); });
      return true;
    };
    if (!render()) {
      const observer = new MutationObserver(() => { if (render()) observer.disconnect(); });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  const plate = document.createElement("div");
  plate.className = "plate name-plate";
  plate.id = "name-plate";
  plate.setAttribute("role", "dialog");
  plate.setAttribute("aria-labelledby", "name-title");
  plate.setAttribute("aria-describedby", "name-hint");
  plate.hidden = true;
  document.body.appendChild(plate);

  // a row of the More window (index.html's #more-actions): "Your name: Amber Capybara"
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "more-row name-chip";
  chip.id = "name-chip";
  chip.setAttribute("aria-haspopup", "dialog");
  (document.getElementById("more-actions") ?? document.getElementById("toolbar")!).appendChild(chip);
  const showChip = () => {
    chip.innerHTML = `Your name: <span class="word">${escapeHtml(people.myName)}</span>`;
    chip.title = `You are ${people.myName}${people.signedIn ? " (signed in with City Edit)" : ""}: change it`;
  };

  // The signed-in bar's person button owns this view. It deliberately links to Mine rather than duplicating its list:
  // one live list remains the source of truth, while name, account actions and Admin live in the account context.
  if (FEATURES.oneBar && session.enabled && people.signedIn) {
    const renderAccount = () => {
      const host = document.getElementById("panel-account");
      if (!host) return false;
      host.innerHTML = `<label class="account-name-edit" for="account-name-field">Your name</label><div class="actions"><input id="account-name-field" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" value="${escapeHtml(people.myName)}"><button type="button" class="primary" id="account-save">Save</button></div><button type="button" class="tool" id="account-mine">My votes</button>${session.admin ? `<button type="button" class="tool" id="account-admin">Admin</button>` : ""}<button type="button" class="tool" id="account-log-out">Log out</button>`;
      const field = host.querySelector<HTMLInputElement>("#account-name-field")!;
      const saveHere = () => { void people.setMine(field.value || people.myName).then(() => { field.value = people.myName; showChip(); }, (e: unknown) => app.report(e, "Saving your name")); };
      host.querySelector("#account-save")?.addEventListener("click", saveHere);
      field.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveHere(); } });
      host.querySelector("#account-mine")?.addEventListener("click", () => window.dispatchEvent(new Event("exit12n-open-mine")));
      host.querySelector("#account-admin")?.addEventListener("click", () => document.getElementById("admin-toggle")?.click());
      host.querySelector("#account-log-out")?.addEventListener("click", () => { people.signOut(location.href.split("#")[0]!).then((logout) => { if (logout) location.assign(logout); else location.reload(); }, (e: unknown) => app.report(e, "Signing out")); });
      return true;
    };
    if (!renderAccount()) { const observer = new MutationObserver(() => { if (renderAccount()) observer.disconnect(); }); observer.observe(document.body, { childList: true, subtree: true }); }
  }

  let firstTime = true, returnFocus: HTMLElement | null = null;
  // a name chosen on the plate that cannot be saved is said; the quiet sync of a kept name on load only warns
  const save = (raw: string, quiet = false) => people.setMine(raw).then(showChip, (e: unknown) => {
    showChip();
    if (quiet) console.warn("Keeping your name on the server", e); else app.report(e, "Saving your name");
  });
  const answered = () => { if (firstTime) keepAsked(site.key); firstTime = false; };
  const close = () => { plate.hidden = true; chip.setAttribute("aria-expanded", "false"); answered(); (returnFocus ?? chip).focus(); returnFocus = null; };

  const render = () => {
    const fallback = anonymousName(people.myId);
    const signIn = !session.enabled ? "" : people.signedIn
      ? `<p class="body">Signed in with City Edit. <button type="button" class="link" id="name-signout">Sign out</button></p>`
      : `<div class="actions"><button type="button" class="textbtn wide" id="name-signin">Sign in with City Edit</button></div>`;
    // the card's system: a title under a hairline, a line of body, the field and its buttons in one row
    plate.innerHTML = `
      <button type="button" class="panel-close" id="name-close" title="Close" aria-label="Close">×</button><h2 id="name-title">What should we call you?</h2>
      <p class="body" id="name-hint">Your name shows beside what you place and vote for.${firstTime ? " Skip to stay anonymous." : ""}</p>
      <div class="actions"><input id="name-field" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" aria-label="Your name" value="${escapeHtml(people.myName)}" placeholder="${escapeHtml(fallback)}"><button type="button" class="primary" id="name-continue">Continue</button><button type="button" class="textbtn" id="name-skip">${firstTime ? "Skip" : "Cancel"}</button></div>
      ${signIn}`;
    const field = plate.querySelector<HTMLInputElement>("#name-field")!;
    const confirm = () => { void save(field.value || fallback); close(); };
    const skip = () => { if (firstTime) void save(people.myName); close(); };
    plate.querySelector("#name-continue")!.addEventListener("click", confirm);
    plate.querySelector("#name-skip")!.addEventListener("click", skip);
    plate.querySelector("#name-close")!.addEventListener("click", skip);
    field.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); confirm(); } });
    plate.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); skip(); } };
    plate.querySelector("#name-signin")?.addEventListener("click", () => {
      people.signInUrl(location.href.split("#")[0]!).then((url) => location.assign(url), (e: unknown) => app.report(e, "Signing in"));
    });
    plate.querySelector("#name-signout")?.addEventListener("click", () => {
      people.signOut(location.href.split("#")[0]!).then((logout) => {
        if (logout) { location.assign(logout); return; }
        void save(keptName() ?? fallback);
        render();
        plate.querySelector<HTMLInputElement>("#name-field")?.focus();
      }, (e: unknown) => app.report(e, "Signing out"));
    });
  };
  /** `asking`: the first visit's own question, opened by the page, not by a tap: the field is not focused (a phone
   *  would raise its keyboard over the map before anyone chose to type). */
  const open = (asking = false) => {
    returnFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    app.setMenu(null);
    render();
    plate.hidden = false;
    chip.setAttribute("aria-expanded", "true");
    if (asking) return;
    const field = plate.querySelector<HTMLInputElement>("#name-field")!;
    field.focus();
    field.select();
  };
  chip.addEventListener("click", () => { if (plate.hidden) { answered(); open(); } else close(); });
  // another menu opening closes the plate (one at a time), keeping the name it had
  app.on("menu", (menu) => { if (menu && !plate.hidden) { if (firstTime) void save(people.myName); plate.hidden = true; answered(); } });

  const urlName = new URLSearchParams(location.search).get("name");
  if (site.asks) adoptTheOldAnswer(null, site.key);
  const visit = firstVisit({ urlName, kept: keptName(), signedIn: people.signedIn, asks: site.asks, asked: wasAsked(null, site.key) });
  showChip();
  if (visit === "url") { void save(urlName!, true); firstTime = false; }
  else if (visit === "keep") { if (!people.signedIn) void save(people.myName, true); firstTime = false; }
  // the anonymous default (the one they skipped to; on a site that does not ask, the one given): kept quietly, so votes
  // carry it; the plate waits for the More window's row
  else if (visit === "anonymous") { void save(people.myName, true); firstTime = false; }
  // a first visit: asked once the map has loaded (the plate over a blank page would be asked of nothing), unless a
  // menu is already open or the address names a proposal (a shared link opens on its card, which comes up after this
  // runs: the question waits for the next visit)
  else {
    const shared = new URLSearchParams(location.search).has("p");
    const ask = () => { if (firstTime && plate.hidden && !app.state.menu && !shared && !app.state.selectedSubmissionId) open(true); };
    if (app.state.terrainLoaded) ask();
    else { const off = app.on("phase", (p) => { if (p === "ground" || p === "ready") { off(); ask(); } }); }
  }
  return { open: () => open(), chip };
}
