// Step 60, browser side: turn the selected hotspot's summary into a Tales room (the
// API signs the link), open it in a new tab, and show the finished description back
// in the hotspot card, as City Edit does: a "DESCRIPTION" heading, an "Add description"
// or "Edit description" link, the text once the room has finished. It listens to the app for
// the selected hotspot. When the API opens no Tales rooms (production), the card has no description.
import { z } from "zod";
import type { Hotspot, HotspotSummary } from "@find-hotspots/00-find-hotspots";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import { parseAs } from "@show-the-ground/15-read-the-data-files";
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";
import type { HotspotView } from "@show-hotspots/00-show-hotspots";
import { TYPES_BY_ID } from "@vote-on-proposals/10-define-proposal-types";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";

/** A hotspot's description row as the API sends it (10-describe-hotspots.py's DescriptionOut). */
export const descriptionRowSchema = z.object({
  hotspot_id: z.string(), turn: z.number().int(), room_url: z.string(), prompt: z.string(), name: z.string(),
  description: z.string().nullable(), opened_at: z.number(), closed_at: z.number().nullable(),
});
export type DescriptionRow = z.infer<typeof descriptionRowSchema>;

export interface Describer {
  /** Open (or re-open) the room for a hotspot; returns the signed link. */
  open(h: Hotspot, s: HotspotSummary): Promise<DescriptionRow>;
  current(hotspotId: string): Promise<DescriptionRow | null>;
}

export function describeHotspots(app: App, view: HotspotView, opts: { placeName?: string; openWindow?: boolean } = {}): Describer {
  const api = `${API_BASE}/hotspots`;
  let shown: DescriptionRow | null = null;
  let busy = false;
  // Until the API says otherwise, the step stays hidden; a failed answer reads as off.
  let enabled = false;
  const talesSchema = z.object({ enabled: z.boolean() });
  fetch(`${api}/tales`).then(async (r) => {
    if (!r.ok) throw new Error(`tales: ${r.status}`);
    enabled = parseAs(talesSchema, await r.json(), "GET tales").enabled;
    render();
  }).catch((e: unknown) => app.report(e, "Asking whether Tales is on"));

  async function open(h: Hotspot, s: HotspotSummary): Promise<DescriptionRow> {
    const placeName = opts.placeName ?? "";
    const body = {
      hotspotId: h.id, kind: h.kind, rank: h.rank, people: s.people, support: s.support, oppose: s.oppose, both: s.both,
      otherTypes: s.otherTypes, submissionsHere: s.submissionsHere, submissionsInArea: s.submissionsInArea, placeName,
      types: s.types.map((t) => ({ typeId: t.typeId, label: TYPES_BY_ID.get(t.typeId)?.label ?? t.typeId, submissions: t.submissions, people: t.people, support: t.support, oppose: t.oppose })),
    };
    busy = true; render();
    try {
      const r = await fetch(`${api}/${encodeURIComponent(h.id)}/describe`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`describe: ${r.status} ${(await r.text()).slice(0, 200)}`);
      const row = parseAs(descriptionRowSchema, await r.json(), "POST describe");
      shown = row;
      if (opts.openWindow ?? true) window.open(row.room_url, "_blank", "noopener");
      return row;
    } finally { busy = false; render(); }
  }

  async function current(hotspotId: string): Promise<DescriptionRow | null> {
    const r = await fetch(`${api}/${encodeURIComponent(hotspotId)}/description`);
    if (r.status === 204) return null;
    if (!r.ok) throw new Error(`description: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return parseAs(descriptionRowSchema, await r.json(), "GET description");
  }

  function render(err?: string) {
    const slot = view.describeSlot();
    if (!slot) return;
    if (!enabled) { slot.innerHTML = ""; return; }
    const row = shown;
    const sel = view.selected;
    const linkText = row?.description ? "Edit description" : row ? "Description in progress" : "Add description";
    slot.innerHTML = `
      <div class="eyebrow" style="margin-top:8px">Description</div>
      ${row?.description ? `<div class="description">${escapeHtml(row.description)}</div>` : ""}
      <div><button class="link ${busy || !sel ? "off" : ""}" id="describe" ${busy ? "disabled" : ""}>${busy ? "Opening the room…" : linkText}</button>
        ${row ? ` <span class="muted">· turn ${row.turn} · <a class="link" href="${escapeHtml(row.room_url)}" target="_blank" rel="noopener">room</a></span>` : ""}</div>
      ${row && !row.description ? `<div class="hint">The description appears here once the Tales room finishes.</div>` : ""}
      ${row ? `<details><summary class="muted" style="cursor:pointer">prompt</summary><pre class="prompt">${escapeHtml(row.prompt)}</pre></details>` : ""}
      ${err ? `<div class="err">${escapeHtml(err)}</div>` : ""}`;
    slot.querySelector("#describe")?.addEventListener("click", () => { const cur = view.selected; if (cur) open(cur.hotspot, cur.summary).catch((e: unknown) => { render(e instanceof Error ? e.message : String(e)); app.report(e, "Opening the Tales room"); }); });
  }

  // Show the existing description (if any) whenever the selection changes, however it changed.
  app.on("hotspot-selected", (id) => {
    shown = null; render();
    if (id && enabled) current(id).then((row) => { if (view.selected?.hotspot.id === id) { shown = row; render(); } }, (e: unknown) => app.report(e, "Reading the description"));
  });
  return { open, current };
}
