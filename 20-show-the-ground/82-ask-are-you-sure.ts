// An are-you-sure pop-up (Eric, 2026-11-21: "it should have shown it on an are you sure pop-up where the buttons were wide
// enough to show the text"): the page's own small dialog, never window.confirm, in the panes' look. `askAreYouSure`
// takes the question, one line saying what happens and the two words, and resolves true for the action's word, false for
// the other. It is centred over the map, above the sheet, with a dimmed backdrop; an alertdialog labelled by its
// question; focus goes to the safe answer (`no`, "Keep") and returns to where it was;
// Escape and a tap on the backdrop mean the safe answer; Tab stays between the two buttons. One at a time: a second
// question while one is open gets that one's answer. Used by the card's "Remove your vote?" (30/60) and a name only's
// "Log out?" (80).

/** What is asked: the question, the line under it, and the two words: `no` the safe answer (the default), `yes` the action. */
export interface SureWords { question: string; line: string; yes: string; no: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SureHandler = (ev: any) => void;
// The parts of the DOM it touches, so the node tests can stand a small fake in for the page's.
export interface SureEl {
  id: string; className: string; textContent: string | null; readonly isConnected: boolean;
  setAttribute(k: string, v: string): void;
  append(...kids: SureEl[]): void;
  remove(): void;
  focus(): void;
  addEventListener(type: string, h: SureHandler): void;
  style: { setProperty(k: string, v: string): void };
  type?: string;
}
export interface SureDoc {
  body: SureEl;
  activeElement: unknown;
  createElement(tag: string): SureEl;
  querySelector(sel: string): { style: { getPropertyValue(k: string): string } } | null;
  addEventListener(type: string, h: SureHandler): void;
  removeEventListener(type: string, h: SureHandler): void;
}
interface KeyEv { key: string; shiftKey?: boolean; preventDefault(): void; stopPropagation(): void }
interface ClickEv { target: unknown }

// one at a time per page: the question open on this document, if any
const open = new WeakMap<object, Promise<boolean>>();

export function askAreYouSure(words: SureWords, doc: SureDoc = document as unknown as SureDoc): Promise<boolean> {
  const already = open.get(doc);
  if (already) return already;
  const made = (tag: string, id: string, className: string, text?: string): SureEl => {
    const e = doc.createElement(tag); e.id = id; e.className = className; if (text !== undefined) e.textContent = text; return e;
  };
  const back = made("div", "sure-backdrop", "sure-backdrop");
  const dlg = made("div", "sure", "sure plate");
  dlg.setAttribute("role", "alertdialog"); dlg.setAttribute("aria-modal", "true");
  dlg.setAttribute("aria-labelledby", "sure-question"); dlg.setAttribute("aria-describedby", "sure-line");
  const row = made("div", "sure-actions", "sure-actions");
  const no = made("button", "sure-no", "textbtn", words.no), yes = made("button", "sure-yes", "textbtn primary", words.yes);
  no.type = "button"; yes.type = "button";
  row.append(no, yes);
  dlg.append(made("h2", "sure-question", "sure-question", words.question), made("p", "sure-line", "sure-line", words.line), row);
  back.append(dlg);
  // the bar's button height: the bar's own square (71 sets it on the toolbar), handed on to the pop-up
  const square = doc.querySelector(".toolbar.one-bar")?.style.getPropertyValue("--bar-square");
  if (square) back.style.setProperty("--bar-square", square);

  const before = doc.activeElement as (SureEl | null);
  const asked = new Promise<boolean>((resolve) => {
    const done = (answer: boolean): void => {
      doc.removeEventListener("keydown", onKey);
      back.remove(); open.delete(doc);
      if (before?.isConnected) before.focus();
      resolve(answer);
    };
    const onKey = (ev: KeyEv): void => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); done(false); }
      else if (ev.key === "Tab") { ev.preventDefault(); (doc.activeElement === no ? yes : no).focus(); }   // two buttons: any Tab goes to the other
    };
    no.addEventListener("click", () => done(false));
    yes.addEventListener("click", () => done(true));
    back.addEventListener("click", (ev: ClickEv) => { if (ev.target === back) done(false); });
    doc.addEventListener("keydown", onKey);
  });
  open.set(doc, asked);
  doc.body.append(back);
  no.focus();
  return asked;
}
