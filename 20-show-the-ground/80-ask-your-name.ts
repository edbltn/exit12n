// What to call this person: an anonymous default in Google Docs' manner ("Amber Capybara",
// 40-vote-on-proposals/35-name-the-voter.ts) from the first visit, never asked for (mobile-minimal, 2026-11-10:
// nothing stands between a first visit and its first vote; the API needs no name). The More window's "Your name" row
// shows the name and opens the plate, "What should we call you?", to change it; Continue keeps what is in the field,
// Cancel (or Escape) keeps the name it had. When the votes API has
// sign-in configured, the plate also offers "Sign in with City Edit", and a signed-in
// person goes by their account's name. `?name=` sets the name silently (the checks use it).
import type { App } from "./05-keep-the-app-state";
import { escapeHtml } from "./70-lay-out-the-chrome";
import { NAME_MAX, anonymousName, cleanName, keptName, type People, type SignInSession } from "@vote-on-proposals/35-name-the-voter";

/** What the first visit does: take `?name=`, go by the kept (or signed-in) name, or by the anonymous default. */
export function firstVisit(opts: { urlName: string | null; kept: string | null; signedIn: boolean }): "url" | "keep" | "anonymous" {
  if (opts.urlName !== null && cleanName(opts.urlName)) return "url";
  if (opts.signedIn || opts.kept) return "keep";
  return "anonymous";
}

/** Initials for the chip on a phone ("Amber Capybara" → "AC"). */
export function initials(name: string): string {
  return name.split(" ").filter(Boolean).slice(0, 2).map((w) => [...w][0]?.toUpperCase() ?? "").join("") || "?";
}

export interface NamePlate {
  /** Open the plate (the chip does this). */
  open(): void;
  readonly chip: HTMLButtonElement;
}

/** How the sign-in round trip came back (the API sends the browser to the page with one of these). */
const RETURNS: Record<string, "ok" | "failed"> = { "#signed-in": "ok", "#sign-in-failed": "failed" };

export async function askYourName(app: App, people: People): Promise<NamePlate> {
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

  let firstTime = true, returnFocus: HTMLElement | null = null;
  // a name chosen on the plate that cannot be saved is said; the quiet sync of a kept name on load only warns
  const save = (raw: string, quiet = false) => people.setMine(raw).then(showChip, (e: unknown) => {
    showChip();
    if (quiet) console.warn("Keeping your name on the server", e); else app.report(e, "Saving your name");
  });
  const close = () => { plate.hidden = true; chip.setAttribute("aria-expanded", "false"); firstTime = false; (returnFocus ?? chip).focus(); returnFocus = null; };

  const render = () => {
    const fallback = anonymousName(people.myId);
    const signIn = !session.enabled ? "" : people.signedIn
      ? `<p class="body">Signed in with City Edit. <button type="button" class="link" id="name-signout">Sign out</button></p>`
      : `<div class="actions"><button type="button" class="textbtn wide" id="name-signin">Sign in with City Edit</button></div>`;
    // the card's system: a title under a hairline, a line of body, the field and its buttons in one row
    plate.innerHTML = `
      <h2 id="name-title">What should we call you?</h2>
      <p class="body" id="name-hint">Your name shows beside what you place and vote for.${firstTime ? " Skip to stay anonymous." : ""}</p>
      <div class="actions"><input id="name-field" maxlength="${NAME_MAX}" autocomplete="nickname" spellcheck="false" aria-label="Your name" value="${escapeHtml(people.myName)}" placeholder="${escapeHtml(fallback)}"><button type="button" class="primary" id="name-continue">Continue</button><button type="button" class="textbtn" id="name-skip">${firstTime ? "Skip" : "Cancel"}</button></div>
      ${signIn}`;
    const field = plate.querySelector<HTMLInputElement>("#name-field")!;
    const confirm = () => { void save(field.value || fallback); close(); };
    const skip = () => { if (firstTime) void save(people.myName); close(); };
    plate.querySelector("#name-continue")!.addEventListener("click", confirm);
    plate.querySelector("#name-skip")!.addEventListener("click", skip);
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
  const open = () => {
    returnFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    app.setMenu(null);
    render();
    plate.hidden = false;
    chip.setAttribute("aria-expanded", "true");
    const field = plate.querySelector<HTMLInputElement>("#name-field")!;
    field.focus();
    field.select();
  };
  chip.addEventListener("click", () => { if (plate.hidden) { firstTime = false; open(); } else close(); });
  // another menu opening closes the plate (one at a time), keeping the name it had
  app.on("menu", (menu) => { if (menu && !plate.hidden) { if (firstTime) void save(people.myName); plate.hidden = true; firstTime = false; } });

  const urlName = new URLSearchParams(location.search).get("name");
  const visit = firstVisit({ urlName, kept: keptName(), signedIn: people.signedIn });
  showChip();
  if (visit === "url") void save(urlName!, true);
  else if (visit === "keep") { if (!people.signedIn) void save(people.myName, true); firstTime = false; }
  // the anonymous default: kept quietly, so votes carry it; the plate waits for the More window's row
  else { void save(people.myName, true); firstTime = false; }
  return { open, chip };
}
