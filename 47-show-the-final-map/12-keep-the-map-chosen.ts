// Keep the final map chosen as the proposals change: once per burst of changes (a poll, a vote and its answer), and only
// when something the choice reads has changed (the proposals, their footprints, their votes), never because its own
// filter was set. The page froze on 11/21 (staging 0bc9c83) without this: the filter it set carried phase NaN, which
// the drawing tool's "same filter" test (NaN === NaN is false) never took for the same, so every choice told the tool
// the submissions changed, which asked for another choice, in microtasks that never let the page draw or answer.
import { OverlapTable, geometryKeyOf, type TopResult } from "@choose-the-top-map/00-choose-the-top-map";
import type { TopFilter } from "@draw-proposals/40-keep-the-drawing-state";
import { chooseTheFinalMap, type FinalSubmission } from "./10-choose-the-final-map";

/** The phase the filter names for its faint losers: none (phases start at 1), so only the chosen are drawn. A number,
 *  so two filters of the same choice are the same filter. */
export const NO_FAINT_PHASE = 0;

export function finalFilterOf(top: Pick<TopResult, "selected">): TopFilter {
  return { selected: new Set(top.selected), phase: NO_FAINT_PHASE };
}

/** Everything the choice reads of the proposals: ids, times, footprints, kinds of change, votes. */
export function choiceKeyOf(subs: readonly FinalSubmission[]): string {
  let k = "";
  for (const s of subs) {
    k += `${s.id}|${s.createdAt}|${s.typeId}|${geometryKeyOf(s)}|`;
    for (const v of s.votes) k += `${v.voterId}${v.dir > 0 ? "+" : v.dir < 0 ? "-" : "0"}`;
    k += "\n";
  }
  return k;
}

export class FinalChooser {
  top: TopResult | null = null;
  /** How many times the map was chosen (the checks and the tests read it). */
  runs = 0;
  private key = "";
  private queued = false;

  constructor(
    private readonly tool: { submissions(): FinalSubmission[]; setTopFilter(f: TopFilter | null): void },
    private readonly overlaps: OverlapTable,
    private readonly onChosen: (top: TopResult) => void,
    private readonly schedule: (f: () => void) => void = queueMicrotask,
  ) {}

  /** The proposals may have changed: choose again soon, once, if they did. */
  changed(): void {
    if (this.queued) return;
    this.queued = true;
    this.schedule(() => { this.queued = false; this.choose(); });
  }

  /** Choose now, unless nothing the choice reads has changed since the last time. */
  choose(): TopResult {
    const subs = this.tool.submissions();
    const key = choiceKeyOf(subs);
    if (this.top && key === this.key) return this.top;
    this.key = key;
    const top = chooseTheFinalMap(subs, [], this.overlaps);
    this.top = top;
    this.runs++;
    this.tool.setTopFilter(finalFilterOf(top));
    this.onChosen(top);
    return top;
  }
}
