// Visiting the proposals (mobile-minimal, 2026-11-10): the selection lives in the address bar (82's `?p=`), so a
// proposal's card can be shared and Back and Forward move between proposals; an address that names one flies there
// and opens its card, and one that names a proposal no longer on the map opens the first view with one quiet line
// saying so. The dock's "Top proposals" opens the ranked list (84); a row flies there (37's flight, to 80's angle:
// along a path, facing a court's long side, from the downhill side, never from inside a building or under a deck) and
// then opens the card; the card's Previous and Next (and a swipe across it) step through the same list, and its Share
// hands the link to the phone's share sheet, or copies it.
import { Raycaster, Vector3, type Object3D } from "three";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { Structures } from "@show-the-ground/55-raise-the-structures";
import { AREA } from "@show-the-ground/12-know-the-area";
import { flightMs, motionReduced } from "@show-the-ground/37-fly-the-camera";
import { renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { typeColor } from "@vote-on-proposals/12-group-the-types";
import { netVotes, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { DrawTools } from "./00-draw-proposals";
import { framePose } from "./80-frame-a-proposal";
import { LINK_PARAM, findLinked, linkParam, urlWith } from "./82-link-to-a-proposal";
import { stepThrough, topListHtml, topProposals } from "./84-list-the-top-proposals";

/** Said when a link names a proposal that is no longer on the map (cleared after a while). */
/** Where the link points: the area's name, else Exit 12N. */
const PLACE_NAME = AREA?.name ?? "Exit 12N";

export const GONE_WORDS = "That proposal is no longer on the map";
const GONE_MS = 10_000;

export interface Visits {
  /** Fly to a proposal (or go straight there under reduced motion) and open its card; resolves once it is open. */
  visit(id: string): Promise<void>;
  /** The top proposals' ids, in order (the list and the card's steps). */
  top(): string[];
  /** The address a proposal's Share gives. */
  linkTo(id: string): string | null;
  /** How the last flight went: whether it landed or a hand stopped it, and how long it took (ms). */
  readonly lastFlight: { landed: boolean; ms: number; plannedMs: number } | null;
}

export function visitTheProposals(app: App, ground: Ground, tools: DrawTools, opts: { structures: () => Structures | null }): Visits {
  const byId = (id: string) => tools.submissions().find((s) => s.id === id) ?? null;
  const onMap = (): Submission[] => { const shown = new Set(tools.visible().map((s) => s.id)); return tools.submissions().filter((s) => shown.has(s.id)); };
  const top = () => topProposals(onMap());
  const linkTo = (id: string) => { const s = byId(id); return s ? urlWith(location.href, linkParam(s, nameOf(s), tools.submissions())) : null; };
  let lastFlight: Visits["lastFlight"] = null;

  // ── what stands over the ground, for the framing: the visible buildings' roofs and the decks ──
  const ray = new Raycaster(), down = new Vector3(0, -1, 0), from = new Vector3();
  function topAt(x: number, y: number): number | null {
    const s = opts.structures();
    if (!s) return null;
    const over = (["buildings", "bridges"] as const).map((n) => s.group.getObjectByName(n)).filter((o): o is Object3D => !!o && o.visible);
    if (!over.length) return null;
    ray.set(from.set(x, 3000, -y), down);
    ray.far = 6000;
    const hit = ray.intersectObjects(over, true)[0];
    return hit ? hit.point.y : null;
  }

  // ── the address bar follows the selection; Back and Forward follow the address ──
  /** True while the selection changes because of the address (it is not pushed back onto it). */
  let fromAddress = false;
  const current = () => new URLSearchParams(location.search).get(LINK_PARAM);
  /** The selection the address last carried: a save's id swap (provisional to saved), a fork, or a rename of the same
   *  proposal replaces the entry rather than adding one, so Back never lands on an id that no longer exists. */
  let carried: string | null = null;
  app.on("submission-selected", (id) => {
    if (fromAddress) { carried = id; return; }
    const s = id ? byId(id) : null; // a thing that is there (`existing:…`) has no link of its own
    const value = s ? linkParam(s, nameOf(s), tools.submissions()) : null;
    const same = !!id && (id === carried || (carried !== null && !byId(carried)));
    carried = id;
    if (value === current()) return;
    if (same) history.replaceState({ p: value }, "", urlWith(location.href, value));
    else history.pushState({ p: value }, "", urlWith(location.href, value));
  });
  // a rename of the selection changes its slug: the address follows in place
  app.on("submissions", () => {
    const id = app.state.selectedSubmissionId, s = id ? byId(id) : null;
    if (!s || fromAddress) return;
    const value = linkParam(s, nameOf(s), tools.submissions());
    if (current() && value !== current()) history.replaceState({ p: value }, "", urlWith(location.href, value));
  });
  function selectQuietly(id: string | null): void {
    fromAddress = true;
    try { tools.select(id); } finally { fromAddress = false; }
  }

  /** The latest visit: an earlier one whose flight a newer one stopped selects nothing. */
  let latest = 0;
  async function visit(id: string, o: { pushed: boolean } = { pushed: true }): Promise<void> {
    const s = byId(id);
    if (!s) return;
    const mine = ++latest;
    app.setMenu(null);
    const rig = ground.rig;
    const pose = framePose(s, { heightAt: (x, y) => ground.surfaceHeightAt(x, y), topAt, fromHeadingDeg: rig.pose.headingDeg });
    const ms = flightMs(rig.pose, pose, motionReduced());
    const t0 = performance.now();
    const landed = await rig.fly(pose, ms);
    if (mine !== latest) return; // superseded (a hand stopping it still opens the card it was flying to)
    lastFlight = { landed, ms: Math.round(performance.now() - t0), plannedMs: ms };
    if (o.pushed) tools.select(id); else selectQuietly(id);
  }

  let goneTimer: ReturnType<typeof setTimeout> | null = null;
  function sayGone(): void {
    const say = () => {
      app.status(GONE_WORDS, "info");
      if (goneTimer) clearTimeout(goneTimer);
      goneTimer = setTimeout(() => { goneTimer = null; if (shownStatus === GONE_WORDS) app.clearStatus(); }, GONE_MS);
    };
    if (app.state.phase === "ready") say(); else { const off = app.on("phase", (p) => { if (p === "ready") { off(); say(); } }); }
  }
  let shownStatus = "";
  app.on("status", (st) => { shownStatus = st.text; });

  /** Do what the address says: open the proposal it names (flying there), or none. */
  async function followTheAddress(retryWhenLoaded: boolean): Promise<void> {
    const value = current();
    if (!value) { selectQuietly(null); return; }
    const s = findLinked(value, tools.submissions());
    if (!s) {
      // the API may not have answered yet (the drawings are in a memory buffer): try once more when its list arrives
      if (retryWhenLoaded && app.state.storeKind === "memory") {
        const off = app.on("submissions", () => { if (app.state.storeKind !== "api") return; off(); void followTheAddress(false); });
        return;
      }
      history.replaceState(null, "", urlWith(location.href, null));
      selectQuietly(null);
      sayGone();
      return;
    }
    // the canonical form of the link (its slug as the proposal is named now), in place
    const canonical = urlWith(location.href, linkParam(s, nameOf(s), tools.submissions()));
    if (canonical !== location.href) history.replaceState({ p: current() }, "", canonical);
    await visit(s.id, { pushed: false });
  }
  window.addEventListener("popstate", () => { void followTheAddress(false).catch((e: unknown) => app.report(e, "Opening the proposal")); });
  void followTheAddress(true).catch((e: unknown) => app.report(e, "Opening the linked proposal"));

  // ── the top proposals: the dock's button and its list ──
  const button = document.createElement("button");
  button.type = "button"; button.className = "dock-button"; button.id = "top-button";
  button.textContent = "Top proposals";
  button.setAttribute("aria-haspopup", "true"); button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-controls", "top-list");
  ground.controls.dock.start.appendChild(button);
  const box = document.getElementById("top-list") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "top-list", className: "plate popover" }));
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-labelledby", "top-list-title");
  box.hidden = true;
  function render(): void {
    const rows = top().map((s) => ({ id: s.id, name: nameOf(s), net: netVotes(s), color: typeColor(s.typeId) }));
    renderKeepingFocus(box, `<div class="plate-head"><h2 id="top-list-title">Top proposals</h2><button type="button" class="close" id="top-list-close" title="Close" aria-label="Close the list">×</button></div>${topListHtml(rows, app.state.selectedSubmissionId)}`);
    box.querySelector("#top-list-close")!.addEventListener("click", () => app.setMenu(null));
    box.querySelectorAll<HTMLButtonElement>(".top-row[data-id]").forEach((b) => b.addEventListener("click", () => {
      void visit(b.dataset.id!).catch((e: unknown) => app.report(e, "Opening the proposal"));
    }));
  }
  button.addEventListener("click", () => app.setMenu(app.state.menu === "top" ? null : "top"));
  app.on("menu", (menu) => {
    const open = menu === "top";
    box.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("active", open);
    if (open) { render(); box.querySelector<HTMLElement>(".top-row")?.focus({ preventScroll: true }); }
  });
  app.on("submissions", () => { if (!box.hidden) render(); });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); app.setMenu(null); button.focus(); } });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (app.state.menu === "top" && !box.contains(t) && !button.contains(t)) app.setMenu(null);
  });

  // ── the card's Share, Previous and Next ──
  tools.setCardActions({
    share: (s) => {
      const url = linkTo(s.id);
      if (!url) return;
      const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
      if (typeof nav.share === "function") {
        nav.share({ title: `${nameOf(s)} · ${PLACE_NAME}`, text: `Vote on “${nameOf(s)}” at ${PLACE_NAME}`, url }).catch((e: unknown) => {
          if ((e as { name?: string })?.name !== "AbortError") app.report(e, "Sharing");
        });
        return;
      }
      (navigator.clipboard?.writeText(url) ?? Promise.reject(new Error("no clipboard"))).then(
        () => app.status("Link copied", "info"),
        () => app.status(`The link: ${url}`, "info"),
      );
    },
    step: (dir) => {
      const next = stepThrough(top().map((s) => s.id), app.state.selectedSubmissionId, dir);
      if (next) void visit(next).catch((e: unknown) => app.report(e, "Opening the proposal"));
    },
  });

  return { visit: (id) => visit(id), top: () => top().map((s) => s.id), linkTo, get lastFlight() { return lastFlight; } };
}
