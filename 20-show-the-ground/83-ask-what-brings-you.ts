// What brings this person here (Eric's workshop answer 54, 2026-11-24): a first visit is asked once, when the map has
// loaded, "What brings you to the old Exit 12N ramp?" (an area names its own place: "Riverside Park"), with the nine
// groups of 40-vote-on-proposals/14-group-the-neighbours.ts as buttons, more than one may be pressed, Continue, and "Skip
// for now" as a quiet link under the choices. A tap gives a group, never one of the fifty personas, and there is no second
// step. The answer (a skip is no group: Didn't say) is kept on this device under the site's own name, so the question is
// never asked twice here, and on the API under the ids a proposal's author and a vote's voter carry (48's
// /api/me/groups), so proposals and votes can be counted under each group picked. The account view's "What brings you"
// row opens the same plate to change it. Each answer tells the Add menu (`exit12n-what-brings-you`, the personas of the
// groups picked) to put those people first. `?tip=0` and `?ask=0` (the checks' addresses) keep the question away; `?ask=1`
// asks anyway.
import type { App } from "./05-keep-the-app-state";
import { escapeHtml } from "./70-lay-out-the-chrome";
import { goRow } from "./78-build-a-pane";
import { HELPER, NEIGHBOUR_GROUPS, SKIP, cleanGroups, groupsLine, personasOfGroups, questionFor } from "@vote-on-proposals/14-group-the-neighbours";
import type { People } from "@vote-on-proposals/35-name-the-voter";

type Kept = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Where a site keeps this device's answer: a JSON list of group ids ("[]" for Skip for now). */
export const answerKey = (areaKey: string): string => `exit12n.what-brings-you.${areaKey || "exit12n"}`;

/** This device's answer: the groups picked ([] after a skip), or null when it was never answered here. */
export function readAnswer(store: Kept | null, areaKey: string): string[] | null {
  try {
    const raw = (store ?? localStorage).getItem(answerKey(areaKey));
    if (raw === null) return null;
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? cleanGroups(v) : null;
  } catch { return null; } // damaged, or storage off: asked again
}
export function keepAnswer(store: Kept | null, areaKey: string, groups: readonly string[]): void {
  try { (store ?? localStorage).setItem(answerKey(areaKey), JSON.stringify(cleanGroups(groups))); } catch { /* storage off: asked again next visit */ }
}

/** Whether to ask now: a device that has not answered, on an address that is not a shared proposal's (its card comes up
 *  first; the question waits for the next visit) nor a check's (`tip=0`, `ask=0`), unless it says `ask=1`. */
export function shouldAsk(o: { answered: boolean; params: URLSearchParams }): boolean {
  if (o.answered) return false;
  if (o.params.get("ask") === "1") return true;
  return !o.params.has("p") && o.params.get("tip") !== "0" && o.params.get("ask") !== "0";
}

/** The groups after a tap on one: pressed if it was not, let go if it was; in the groups' order. */
export function toggled(picked: readonly string[], id: string): string[] {
  return cleanGroups(picked.includes(id) ? picked.filter((g) => g !== id) : [...picked, id]);
}

/** What to do with the server's copy once it answers: send this device's answer when the server has none or another;
 *  take the server's when this device has none (a signed-in person on a new device). */
export function syncWithServer(local: string[] | null, server: string[] | null): { send: string[] | null; take: string[] | null } {
  if (local !== null) return { send: server !== null && server.join() === local.join() ? null : local, take: null };
  return { send: null, take: server };
}

/** The nine choices as pressed-or-not buttons, then Skip for now (first visit) or Cancel (a change), and Continue. */
export function choicesHtml(picked: readonly string[], first: boolean): string {
  const choices = NEIGHBOUR_GROUPS.map((g) => `<button type="button" class="wby-choice" data-group="${g.id}" aria-pressed="${picked.includes(g.id)}">${escapeHtml(g.label)}</button>`).join("");
  return `<div class="wby-choices" role="group" aria-labelledby="wby-title">${choices}</div>`
    + `<div class="wby-actions"><button type="button" class="wby-skip" id="wby-skip">${first ? escapeHtml(SKIP) : "Cancel"}</button>`
    + `<button type="button" class="primary" id="wby-continue">${first ? "Continue" : "Save"}</button></div>`;
}

/** The event that tells the Add menu whom to put first: `detail` the personas of the groups picked. */
export const WHAT_BRINGS_YOU = "exit12n-what-brings-you";
const tellTheMenu = (groups: readonly string[]) => window.dispatchEvent(new CustomEvent(WHAT_BRINGS_YOU, { detail: personasOfGroups(groups) }));

export interface WhatBringsYou { open(): void; groups(): string[] | null }

/** `place`: the area's short name, or null for Exit 12N's ramp; `key`: the area's key ("" for Exit 12N). */
export function askWhatBringsYou(app: App, people: People, site: { place: string | null; key: string }): WhatBringsYou {
  let answer = readAnswer(null, site.key);
  if (answer) tellTheMenu(answer);
  const keep = (groups: string[]) => {
    answer = cleanGroups(groups);
    keepAnswer(null, site.key, answer);
    tellTheMenu(answer);
    paintRow();
    void people.setGroups(answer).catch((e: unknown) => console.warn("Keeping what brings you on the server", e));
  };
  // the server's copy: this device's answer goes up (it may have been given before the API answered, or offline), or a
  // signed-in person's comes down to a device that has none
  void people.myGroups().then((server) => {
    const { send, take } = syncWithServer(answer, server);
    if (send) void people.setGroups(send).catch((e: unknown) => console.warn("Keeping what brings you on the server", e));
    if (take) { answer = take; keepAnswer(null, site.key, take); tellTheMenu(take); paintRow(); if (!plate.hidden && first) close(); }
  }, (e: unknown) => console.warn("What brings you", e));

  const plate = document.createElement("div");
  plate.className = "plate name-plate wby-plate";
  plate.id = "wby-plate";
  plate.setAttribute("role", "dialog");
  plate.setAttribute("aria-labelledby", "wby-title");
  plate.setAttribute("aria-describedby", "wby-hint");
  plate.hidden = true;
  document.body.appendChild(plate);

  let picked: string[] = [], first = true, returnFocus: HTMLElement | null = null;
  const close = () => { plate.hidden = true; (returnFocus ?? document.getElementById("account-groups"))?.focus?.(); returnFocus = null; };
  const render = () => {
    plate.innerHTML = `<h2 id="wby-title">${escapeHtml(questionFor(site.place))}</h2><p class="body" id="wby-hint">${escapeHtml(HELPER)}</p>${choicesHtml(picked, first)}`;
    for (const b of plate.querySelectorAll<HTMLButtonElement>(".wby-choice")) b.addEventListener("click", () => {
      picked = toggled(picked, b.dataset.group!);
      b.setAttribute("aria-pressed", String(picked.includes(b.dataset.group!)));
    });
    // a first visit's Skip for now is an answer (Didn't say); a change's Cancel keeps the answer it had
    const back = () => { if (first) keep([]); close(); };
    plate.querySelector("#wby-skip")!.addEventListener("click", back);
    plate.querySelector("#wby-continue")!.addEventListener("click", () => { keep(picked); close(); });
    plate.onkeydown = (e) => { if (e.key === "Escape") { e.stopPropagation(); back(); } };
  };
  const open = (asking: boolean) => {
    returnFocus = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    first = asking;
    picked = answer ? [...answer] : [];
    if (!asking) app.setMenu(null);
    render();
    plate.hidden = false;
    if (!asking) plate.querySelector<HTMLButtonElement>(".wby-choice")?.focus(); // a tap's change takes the keys; the page's own question waits for a tap
  };
  // another menu opening closes a change (one at a time); the first visit's question stays until it is answered
  app.on("menu", (menu) => { if (menu && !plate.hidden && !first) close(); });

  // the account view's row: what was picked, or Didn't say; it opens the plate to change it (80 draws the view again
  // when who I am is known better, so the row is put back each time)
  function paintRow(): void {
    const you = document.getElementById("account-you");
    if (!you) return;
    document.getElementById("account-groups")?.remove();
    you.insertAdjacentHTML("beforeend", goRow({ id: "account-groups", label: "What brings you", value: answer ? groupsLine(answer) : "Not asked yet" }));
    document.getElementById("account-groups")!.addEventListener("click", () => open(false));
  }
  window.addEventListener("exit12n-account-drawn", paintRow);
  paintRow();

  if (shouldAsk({ answered: answer !== null, params: new URLSearchParams(location.search) })) {
    // once the map has loaded (a plate over a blank page asks of nothing), and after the name plate, where an area asks that
    const ask = () => {
      const name = document.getElementById("name-plate");
      if (name && !name.hidden) { const o = new MutationObserver(() => { if (name.hidden) { o.disconnect(); ask(); } }); o.observe(name, { attributes: true, attributeFilter: ["hidden"] }); return; }
      if (answer === null && plate.hidden && !app.state.selectedSubmissionId) open(true);
    };
    if (app.state.terrainLoaded) ask();
    else { const off = app.on("phase", (p) => { if (p === "ground" || p === "ready") { off(); ask(); } }); }
  }
  return { open: () => open(false), groups: () => answer };
}
