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
import { doRow, dressRow, sectionHtml, valueRow } from "./78-build-a-pane";
import { askAreYouSure, type SureWords } from "./82-ask-are-you-sure";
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
/** Which of the window's two views is who I am: Account once signed in, and also where there is no signing in at
 *  all (my name and my votes still have their view); Sign in only while it is on offer. One rule for the bar's person,
 *  the menu's row and an address (`?panel=mine`, `?panel=sign-in`): 86 reads it off `body.dataset.you`. */
export function youViewOf(o: { signedIn: boolean; canSignIn: boolean }): "account" | "sign-in" {
  return o.signedIn || !o.canSignIn ? "account" : "sign-in";
}
/** What of the name's field is carried over a redraw of the view (who I am is known better: the admin's flag, the
 *  email): the words being typed and the caret, when the field is in hand or holds a name not yet saved; else nothing. */
export interface Typed { value: string; focused: boolean; start: number; end: number }
export function typedOver(field: Typed | null, saved: string): Typed | null {
  return field && (field.focused || field.value.trim() !== saved) ? field : null;
}

/** Who I am, as one view of the window in the panes' one system (Eric, 2026-11-21: the person in the bar opens it, "to
 *  reveal / edit my name and see my votes"). Signed out, where the server can sign in, it starts with the view's one
 *  primary action, Sign in with Google (and says nothing of why: "that's obvious / implied"); then You: my name, a field
 *  that changes it here (Save shows once it differs), and signed in my email; then the place my votes are stood in (86
 *  draws that list: it was Mine's, and Mine's address lands here); then Account: Log out, signed in or a name only (Eric,
 *  11/22: an account's ends its session; either way the browser loads again as a new visitor); then, for the
 *  admin alone, the place of the Admin section (85 draws it: "it's just my account panel if it's me"). */
export function accountViewHtml(o: { signedIn: boolean; canSignIn: boolean; name: string; email: string | null; admin: boolean }): string {
  const signIn = !o.signedIn && o.canSignIn ? `<div class="pane-actions peek-keep" id="sign-in-action"><button type="button" class="btn primary wide" id="panel-sign-in-button">Sign in with Google</button></div>` : "";
  const you = sectionHtml({ label: "You", id: "account-you", rows: [
    valueRow({ key: "Name", forId: "account-name-field", valueHtml: `<input class="pane-field" id="account-name-field" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" value="${escapeHtml(o.name)}"><button type="button" class="btn primary" id="account-save" hidden>Save</button>` }),
    // a session from before the address was kept has none, and the admin's section needs it: say so rather than show nothing
    o.signedIn ? valueRow({ key: "Email", valueHtml: o.email ? escapeHtml(o.email) : "Not kept. Sign in again to keep it.", id: "account-email" }) : "",
  ] });
  // Log out for everyone (Eric, 11/22): an account's ends its session; a name only's starts this browser as a new visitor
  const account = sectionHtml({ label: "Account", id: "account-actions", rows: [o.signedIn
    ? doRow({ id: "log-out", label: "Log out", attrs: `title="Sign out on this browser"` })
    : doRow({ id: "log-out-name", label: "Log out", attrs: `title="Start as a new visitor on this browser: what you placed and voted for stays"` })] });
  // the admin's own section, last: 85 fills this place (the mode's switch, the turns, Show every proposal, Debug)
  const admin = o.signedIn && o.admin ? `<div class="pane-part" id="account-admin"></div>` : "";
  return `${signIn}${you}<div class="pane-part" id="account-votes"></div>${account}${admin}`;
}

/** What a name only's Log out asks first (x12-shepherd-3 for Eric, 11/22): a mistaken tap would lose this browser's hold on
 *  what was placed under that name for good. Stay is the safe answer. */
export const LOG_OUT_SURE: SureWords = { question: "Log out?", line: "What you placed and voted stays on the map, but this browser can no longer change or undo it.", yes: "Log out", no: "Stay" };
/** Whether to go on with Log out: a signed-in account at once (signing in again brings everything back); a name only by
 *  its answer to LOG_OUT_SURE. */
export function mayLogOut(signedIn: boolean, ask: (words: SureWords) => Promise<boolean> = askAreYouSure): Promise<boolean> {
  return signedIn ? Promise.resolve(true) : ask(LOG_OUT_SURE);
}

/** Where the page goes after Log out: here, without ?name= (it would name the new visitor after the one who left), the
 *  local stand-in's ?fakeSub= and ?fakeEmail= (an address that carries them signs in again by itself) or a fragment. */
export function afterLogOut(href: string): string {
  const url = new URL(href);
  for (const k of ["name", "fakeSub", "fakeEmail"]) url.searchParams.delete(k);
  url.hash = "";
  return url.href;
}

/** A signed-out load opens a closeable panel view, rather than a freestanding prompt. Not over a shared link: an
 *  address that names a proposal or several (`?p=`, `?j=`) opens on what it links to, and the person in the bar is one
 *  tap away. */
export function signInPromptShows(o: { accounts: boolean; enabled: boolean; signedIn: boolean; search?: string }): boolean {
  const q = new URLSearchParams(o.search ?? "");
  return o.accounts && o.enabled && !o.signedIn && !q.has("p") && !q.has("j");
}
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

  // where the window is (the one bar and the panel: Exit 12N), who I am is one view of it, drawn here; elsewhere the
  // sign-in row at the foot of Mine and the plate of before stay
  const inWindow = FEATURES.oneBar && FEATURES.panel;
  const here = () => location.href.split("#")[0]!;
  /** Opens the view of who I am: Account when signed in (or where nobody can sign in), else Sign in. */
  const you = () => youViewOf({ signedIn: people.signedIn, canSignIn: session.enabled });
  const openYou = () => window.dispatchEvent(new Event(`exit12n-open-${you()}`));

  // the sign-in row at the foot of Mine (the panel's view of what is mine), where accounts are on and the server can sign in
  const mineHost = FEATURES.accounts && !inWindow ? document.getElementById("panel-mine") : null;
  if (mineHost) {
    const row = Object.assign(document.createElement("div"), { id: "mine-sign-in" });
    mineHost.appendChild(row);
    const paint = () => {
      row.innerHTML = signInRowHtml({ accounts: true, enabled: session.enabled, signedIn: people.signedIn, name: people.myName });
      row.querySelector("#sign-in")?.addEventListener("click", () => window.dispatchEvent(new Event("exit12n-open-sign-in")));
      // identity never changes under a running page: after signing out the page reloads, a clean anonymous browser
      row.querySelector("#sign-out")?.addEventListener("click", () => { people.signOut(here()).then((logout) => { if (logout) location.assign(logout); else location.reload(); }, (e: unknown) => app.report(e, "Signing out")); });
    };
    paint();
  }

  // the bar's last control: the person. It opens the view of who I am.
  if (FEATURES.accounts && FEATURES.oneBar) {
    const account = document.getElementById("bar-account-button") instanceof HTMLButtonElement
      ? document.getElementById("bar-account-button") as HTMLButtonElement
      : Object.assign(document.createElement("button"), { type: "button", className: "tool", id: "bar-account-button" }) as HTMLButtonElement;
    account.innerHTML = ACCOUNT_ICON;
    account.title = people.signedIn ? "Account" : "Sign in";
    account.setAttribute("aria-label", account.title);
    account.onclick = openYou;
    (document.getElementById("account-bar-slot") ?? document.getElementById("toolbar")!).appendChild(account);
    // The local-only stand-in accepts an explicit preview identity. A shared preview URL can therefore land already
    // signed in, while a real Auth0 tenant (where `fake` is false) never takes this path.
    if (session.fake && !people.signedIn && new URLSearchParams(location.search).has("fakeEmail")) {
      void people.signInUrl(here(), "google").then((url) => location.replace(url), (e: unknown) => app.report(e, "Signing in"));
    }
  }

  // the view itself: drawn into whichever of the window's two places it has now (Sign in, or Account), once the window
  // is mounted, and again when who I am is known better (the admin's flag and the email come with `me`)
  if (inWindow) {
    let drawn = "";
    const draw = (): boolean => {
      const kind = you(), host = document.getElementById(`panel-${kind}`);
      if (!host) return false;
      document.body.dataset.you = kind;   // 86 lands Mine's address, and one that names the other view, here
      const html = accountViewHtml({ signedIn: people.signedIn, canSignIn: session.enabled, name: people.myName, email: app.state.me?.email ?? null, admin: !!(app.state.me?.admin ?? session.admin) });
      // nothing new to say: the view stays as it is (a "me" comes often, and a redraw would take a name being typed)
      if (`${kind}\n${html}` === drawn && host.querySelector("#account-name-field")) return true;
      const was = document.getElementById("account-name-field") as HTMLInputElement | null;
      const typed = typedOver(was ? { value: was.value, focused: document.activeElement === was, start: was.selectionStart ?? was.value.length, end: was.selectionEnd ?? was.value.length } : null, people.myName);
      const votes = document.getElementById("account-votes")?.firstElementChild ?? null; // the list 86 stood here: kept over a redraw
      host.innerHTML = html;
      drawn = `${kind}\n${html}`;
      if (votes) host.querySelector("#account-votes")!.appendChild(votes);
      const field = host.querySelector<HTMLInputElement>("#account-name-field")!, save = host.querySelector<HTMLButtonElement>("#account-save")!;
      if (typed) { field.value = typed.value; save.hidden = typed.value.trim() === people.myName; if (typed.focused) { field.focus(); try { field.setSelectionRange(typed.start, typed.end); } catch { /* a field that takes no range */ } } }
      const saveHere = () => { void people.setMine(field.value || people.myName).then(() => { field.value = people.myName; save.hidden = true; showChip(); }, (e: unknown) => app.report(e, "Saving your name")); };
      field.addEventListener("input", () => { save.hidden = field.value.trim() === people.myName; });
      field.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveHere(); } else if (e.key === "Escape") { e.stopPropagation(); field.value = people.myName; save.hidden = true; } });
      save.addEventListener("click", saveHere);
      host.querySelector("#panel-sign-in-button")?.addEventListener("click", () => { people.signInUrl(here(), "google").then((url) => location.assign(url), (e: unknown) => app.report(e, "Signing in")); });
      // identity never changes under a running page: after logging out the page loads again, a new visitor's
      for (const b of host.querySelectorAll("#log-out, #log-out-name")) b.addEventListener("click", () => {
        void mayLogOut(b.id === "log-out").then((go) => { if (go) return people.logOut(afterLogOut(here())).then((logout) => location.assign(logout ?? afterLogOut(here()))); }).catch((e: unknown) => app.report(e, "Logging out"));
      });
      window.dispatchEvent(new Event("exit12n-account-drawn")); // 86 stands the list of my votes in its place
      return true;
    };
    if (!draw()) { const observer = new MutationObserver(() => { if (draw()) observer.disconnect(); }); observer.observe(document.body, { childList: true, subtree: true }); }
    app.on("me", () => { draw(); });
    // the local stand-in only: a session made without an address, opened on ?fakeEmail=, takes that address now (once;
    // the page reloads to ask the server again, and an address now kept ends it)
    const fakeEmail = new URLSearchParams(location.search).get("fakeEmail");
    if (session.fake && fakeEmail) app.on("me", (me) => { if (me?.signedIn && !me.email) void people.keepFakeEmail(fakeEmail).then((ok) => { if (ok) location.reload(); }, () => { /* the account view says to sign in again */ }); });
  }

  // A signed-out load opens one closeable Sign in view. Closing it changes no identity state; a later reload is a new load.
  if (FEATURES.oneBar && signInPromptShows({ accounts: FEATURES.accounts, enabled: session.enabled, signedIn: people.signedIn, search: location.search })) {
    document.body.dataset.openSignIn = "1";
    window.dispatchEvent(new Event("exit12n-open-sign-in")); // or the layout sees the marker if it has not mounted yet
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
    if (inWindow) {
      // the menu's one row of who I am: my name, and what the view it opens is for
      dressRow(chip, "go", { label: people.myName, value: people.signedIn ? "Account" : session.enabled ? "Sign in" : "" });
      chip.title = `You are ${people.myName}: your name, your votes${people.signedIn ? ", Log out" : session.enabled ? ", Sign in" : ""}`;
      return;
    }
    chip.innerHTML = `Your name: <span class="word">${escapeHtml(people.myName)}</span>`;
    chip.title = `You are ${people.myName}${people.signedIn ? " (signed in with City Edit)" : ""}: change it`;
  };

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
  chip.addEventListener("click", () => { if (inWindow) { openYou(); return; } if (plate.hidden) { answered(); open(); } else close(); });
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
