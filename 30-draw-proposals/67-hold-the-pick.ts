// Hold the proposal the vote suggestion drew (Eric, 11/21: the vote suggestion is drawn at random, and "the draw holds
// still"): the chooser (67) draws only when nothing is held, so the page keeps the id it drew here, in the tab's session
// storage like what the viewer closed (68), so a reload keeps it. Nothing here is shared between visitors or derived from
// who one is.
const KEY = "exit12n-held-vote-pick";

export function holdThePick(storage: Storage | null): { get(): string | null; set(id: string | null): void } {
  let held: string | null = null;
  try { const v = storage?.getItem(KEY); if (typeof v === "string" && v.length > 0 && v.length <= 200 && !v.startsWith("{")) held = v; } catch { /* storage off */ }
  return {
    get: () => held,
    set(id) {
      if (id === held) return;
      held = id;
      try { if (id) storage?.setItem(KEY, id); else storage?.removeItem(KEY); } catch { /* storage off: this page remembers */ }
    },
  };
}
