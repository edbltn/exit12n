// No view of the window is ever shown with a title and nothing under it (Eric, 2026-11-21: "when I clicked sign-in on
// local, there was a pane that just said 'sign-in'"). The Sign in and Account views are opened by an address or by the
// load as soon as the window mounts, but 80 draws their body only when the session answers; until then the host is
// empty. An empty view host says what it is waiting for, and the words go the moment anything is drawn into it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");

describe("a view whose body is not drawn yet", () => {
  it("says it is loading, in the one panel rule that covers every view", () => {
    const rule = [...css.matchAll(/^\s*\.panel-view:empty::before \{([^}]*)\}/gm)].map((m) => m[1] ?? "").join(" ");
    expect(rule).toMatch(/content:\s*"[^"]+…"/);
  });
});
