// Show the map once, finished. The page keeps its plain background, its name and one quiet line, "Loading the map…", until what
// will be on screen has its final textures and materials (the ground's photos and tiling textures, the streets, the structures,
// the names on the ground, whatever else a step holds the reveal for), then the map and its controls appear together. A part that
// fails, or takes longer than MAP_WAIT_MS, does not leave a blank screen: the map shows with what it has and the line says part of
// it is still loading or did not load. The waiting is on the real things (promises that resolve when a texture is decoded, a
// mesh built, a name laid), never on a timer, except that one cap.
import type { App } from "./05-keep-the-app-state";

/** The longest the page waits for the parts of the map before it shows what it has. */
export const MAP_WAIT_MS = 10_000;
/** The one line the page says while it waits. */
export const LOADING_LINE = "Loading the map…";

/** What the wait found: parts that failed, and parts still on their way when the cap came. */
export interface Missing { failed: string[]; late: string[] }

/** The line to leave under the map when part of it is not in, or null when all of it is. */
export function sayWhatIsMissing({ failed, late }: Missing): string | null {
  if (failed.length) return "Part of the map did not load.";
  if (late.length) return "Part of the map is still loading…";
  return null;
}

/** What the page hides until the map shows: the map itself, and every control but the toolbar (the name) and the status line,
 *  so the controls come with the map and nothing moves when it appears. Plain CSS keyed on `body[data-map]`. */
const CURTAIN_CSS = `
body[data-map="loading"] #scene,
body[data-map="loading"] #dock,
body[data-map="loading"] #zoom,
body[data-map="loading"] #rail,
body[data-map="loading"] #top-list,
body[data-map="loading"] > .voice,
body[data-map="loading"] #chrome > :not(#toolbar):not(#status) { visibility: hidden; }
`;

export interface Curtain {
  /** Hold the reveal for something a step still has to put on the map; call the returned function when it is in. */
  hold(name: string): () => void;
  /** Wait until every part (and every hold) is in or failed, or `capMs` has passed since this call; says which did neither. */
  waitFor(parts: Record<string, Promise<unknown>>, capMs?: number): Promise<Missing>;
  /** Show the map and the controls. */
  show(): void;
  readonly shown: boolean;
}

/** Hide the map and the controls (the curtain), until `show()`. */
export function holdTheMapBack(app: App, doc: Document | null = typeof document === "undefined" ? null : document): Curtain {
  if (doc) {
    const style = doc.createElement("style");
    style.textContent = CURTAIN_CSS;
    doc.head.appendChild(style);
    doc.body.dataset.map = "loading";
  }
  const holds = new Map<string, Promise<void>>();
  let shown = false;
  // while the map is not shown, the line says so: a step that clears the status puts it back (after the listeners that
  // heard the clearing, so the line it ends on is this one)
  app.on("status", (s) => { if (!shown && !s.text) queueMicrotask(() => { if (!shown) app.status(LOADING_LINE, "busy"); }); });
  return {
    hold(name) {
      let release = () => {};
      holds.set(name, new Promise<void>((r) => { release = r; }));
      return release;
    },
    async waitFor(parts, capMs = MAP_WAIT_MS) {
      const failed: string[] = [];
      const settled = new Set<string>();
      const track = (name: string, p: Promise<unknown>) => p.then(() => { settled.add(name); }, (e: unknown) => { settled.add(name); failed.push(name); console.warn(`${name}:`, e); });
      const all = new Map<string, Promise<void>>();
      for (const [name, p] of Object.entries(parts)) all.set(name, track(name, p));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const capped = new Promise<"cap">((r) => { timer = setTimeout(() => r("cap"), capMs); });
      // holds can be taken while we wait (a step that starts later): look again until nothing new is pending
      for (;;) {
        for (const [name, p] of holds) if (!all.has(name)) all.set(name, track(name, p));
        const open = [...all].filter(([name]) => !settled.has(name)).map(([, p]) => p);
        if (!open.length) break;
        if (await Promise.race([Promise.all(open).then(() => "in" as const), capped]) === "cap") break;
      }
      clearTimeout(timer);
      return { failed, late: [...all.keys()].filter((n) => !settled.has(n)) };
    },
    show() {
      shown = true;
      if (doc) doc.body.dataset.map = "shown";
    },
    get shown() { return shown; },
  };
}
