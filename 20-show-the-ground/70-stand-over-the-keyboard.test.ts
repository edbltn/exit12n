// The on-screen keyboard under the one bar (x12-ipad, 2026-11-22: "the keyboard up in a text field on touch sizes").
// An iPad has the desk's layout and a keyboard on its screen; a phone's sheet floats over the foot. While a field in the
// window, the sheet or Add's list is typed in, 70's followTheKeyboard keeps --keyboard and html[data-keyboard], and what
// holds the field must end above the keyboard and scroll inside. The look is CSS, so this reads the rules that hold it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SHEETS, keyboardInset } from "./70-lay-out-the-chrome";

// (the media blocks' opening lines are taken out, so the first rule inside one reads like any other)
const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8").replace(/^\s*@media[^{\n]*\{\s*$/gm, "");
/** The declarations of every rule whose selector list holds `sel`, anywhere in the sheet (inside a media block or not). */
const rule = (sel: string): string => [...css.matchAll(/^\s*([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => (m[1] ?? "").split(",").map((s) => s.trim()).includes(sel)).map((m) => m[2] ?? "").join(" ");
const ABOVE = "calc(100% - var(--windows-top, 110px) - var(--keyboard, 0px) - var(--float-gutter))";

describe("what holds the field ends above the keyboard", () => {
  it("the desk's window: no taller than the room between the bar and the keyboard", () => {
    expect(rule("html[data-keyboard] body[data-one-bar] #rail[data-panel]")).toContain(`max-height: ${ABOVE}`);
  });
  it("the phone's sheet: its foot on the keyboard, no taller than that room, whatever its view holds it to", () => {
    const r = rule("html[data-keyboard] body[data-one-bar] #rail[data-panel][data-detent]");
    expect(r).toContain("bottom: calc(var(--keyboard, 0px) + var(--float-gutter))");
    expect(r).toContain(`max-height: ${ABOVE}`);
    expect(r).toContain("height: auto");
  });
  it("Add's list under the bar: the same room", () => {
    expect(rule("html[data-keyboard] body[data-one-bar] #presets")).toContain(`max-height: ${ABOVE}`);
  });
  it("puts the strip away while a field is typed in, so the window starts under the bar (an iPad mini turned has 324 px above its keyboard)", () => {
    expect(rule("html[data-keyboard] body[data-one-bar] #notice-strip")).toContain("display: none");
  });
  it("lets the whole proposal view scroll while a field in it is typed in: the note is under Details, below the vote", () => {
    expect(rule("html[data-keyboard] body[data-one-bar] #rail[data-panel][data-view=\"proposal\"] .panel-body")).toContain("overflow-y: auto");
    expect(rule("html[data-keyboard] body[data-one-bar] #rail[data-panel] #draw-card > .pane-part.card-details")).toContain("overflow: visible");
  });
  it("counts the window and Add's list among the sheets a field lifts", () => {
    expect(SHEETS.split(",").map((s) => s.trim())).toEqual(expect.arrayContaining(["#rail", "#presets"]));
  });
  it("reads an iPad's keyboard: a 1180 px page with 820 visible is 360 px of keyboard", () => {
    expect(keyboardInset(1180, 820, 0)).toBe(360);
    expect(keyboardInset(820, 400, 0)).toBe(420);
  });
});
