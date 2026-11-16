// The microphone: one button and one line of feedback, mounted by one call (`speakToTheMap`) into whatever slot the
// chrome gives it (the top bar's, since 2026-11-16; what it says goes where `says` names, under the bar). Tap, speak, see what was heard, and the map does one thing from the closed list (10); a vote or a new
// proposal waits for one tap on Confirm (30). The browser's own speech recognition does the listening (the Web Speech
// API); this page never touches the audio and stores none. Where the browser has no speech recognition (Chrome on an
// iPhone, Firefox) or the microphone is refused (Safari with Siri off says service-not-allowed), the same button opens
// a line to type in instead, and the typed words go the same way.
import "./45-style-the-microphone.css";
import { AREA_KEY } from "@show-the-ground/12-know-the-area";
import { askForADecision, askForAPlace } from "./20-ask-for-a-decision";
import { VoiceFlow, type Outcome, type VoiceActions, type VoiceView } from "./30-follow-the-voice";
import { NOTICE, TOLD_KEY, type Turn, type TurnLog } from "./35-record-each-turn";

/** The part of the Web Speech API this uses (Chrome and Safari still name it webkitSpeechRecognition). */
export interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionClass = new () => Recognition;

export function recognitionClass(w: Window = window): RecognitionClass | null {
  const ww = w as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return ww.SpeechRecognition ?? ww.webkitSpeechRecognition ?? null;
}

/** What the headless check and the debug handle drive. */
export interface Voice {
  element: HTMLElement;
  /** Act on a line as if it had been heard (the check injects lines; no microphone). */
  hear(text: string): Promise<Outcome>;
  confirm(): Promise<boolean>;
  view(): VoiceView;
}

/** How long a "said" line stays before it clears. */
const LINE_MS = 5000;
/** How long the sentence about the voice log stays, the first time the microphone is tapped on a device. */
const NOTICE_MS = 12_000;

const MIC = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11h-2z"/></svg>`;

function plainLine(error: string): string {
  if (error === "no-speech") return "Didn't catch that";
  if (error === "not-allowed" || error === "service-not-allowed") return "The microphone is off for this page";
  if (error === "network") return "Speech needs a connection";
  if (error === "audio-capture") return "No microphone found";
  return "";
}

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/** The errors after which typing stands in for speech for the rest of the visit. */
const NO_SPEECH = new Set(["not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"]); // not "network": a blip passes

/** Mount the microphone in `host`: speech where the browser has it, a line to type in where it does not. `turns` is the
 *  voice log (35): with it every line heard, typed or failed is recorded, and the first tap on a device says so.
 *  `says`: where its words go (the line heard, the line to type in, the first-use sentence) when not beside the button. */
export function speakToTheMap(host: HTMLElement, actions: VoiceActions, opts: { Recognition?: RecognitionClass | null; turns?: TurnLog; storage?: Pick<Storage, "getItem" | "setItem"> | null; says?: HTMLElement | null } = {}): Voice {
  const Rec = opts.Recognition === undefined ? recognitionClass() : opts.Recognition;
  let typing = !Rec;
  const root = document.createElement("div");
  root.className = "voice";
  root.innerHTML = `<button type="button" class="voice-mic" id="voice-mic" aria-pressed="false">${MIC}</button>`
    + `<p class="voice-line" id="voice-line" aria-live="polite" hidden><span class="voice-words"></span>`
    + `<button type="button" class="voice-confirm" id="voice-confirm" hidden>Confirm</button>`
    + `<button type="button" class="voice-cancel" id="voice-cancel" aria-label="Cancel" hidden>×</button></p>`
    + `<form class="voice-type" id="voice-type" hidden><input type="text" id="voice-input" enterkeyhint="go" autocomplete="off" autocapitalize="off"`
    + ` aria-label="Type a command" placeholder="Where to? e.g. the 96th St steps" maxlength="200"><button type="submit">Go</button></form>`
    + `<p class="voice-note" id="voice-note" hidden></p>`;
  host.append(root);
  const turns = opts.turns;
  const note = root.querySelector<HTMLElement>(".voice-note")!;
  note.textContent = NOTICE;
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  /** The first tap on this device shows the one sentence about the log, for a few seconds; storage off, every load's first tap. */
  let told = !turns;
  const tellOnce = () => {
    if (told) { note.hidden = true; return; }
    told = true;
    const storage = opts.storage === undefined ? safeStorage() : opts.storage;
    try { if (storage?.getItem(TOLD_KEY)) return; storage?.setItem(TOLD_KEY, "1"); } catch { /* storage off: say it */ }
    note.hidden = false;
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note.hidden = true; }, NOTICE_MS);
  };
  const mic = root.querySelector<HTMLButtonElement>(".voice-mic")!;
  const line = root.querySelector<HTMLElement>(".voice-line")!;
  const words = root.querySelector<HTMLElement>(".voice-words")!;
  const confirm = root.querySelector<HTMLButtonElement>(".voice-confirm")!;
  const cancel = root.querySelector<HTMLButtonElement>(".voice-cancel")!;
  const form = root.querySelector<HTMLFormElement>(".voice-type")!;
  const input = root.querySelector<HTMLInputElement>("#voice-input")!;
  opts.says?.append(line, form, note);
  const label = () => mic.setAttribute("aria-label", typing ? "Type a command" : "Speak a command");
  label();
  const openTyping = () => { form.hidden = false; line.hidden = true; input.focus(); };
  let clearTimer: ReturnType<typeof setTimeout> | null = null;

  const show = (v: VoiceView) => {
    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = null;
    root.dataset.state = v.state;
    mic.setAttribute("aria-pressed", String(v.state === "listening"));
    words.textContent = v.line;
    line.hidden = !v.line;
    confirm.hidden = cancel.hidden = v.state !== "confirm";
    if (v.state === "said") clearTimer = setTimeout(() => flow.idle(), LINE_MS);
  };
  const flow = new VoiceFlow({ actions, decide: (q, choices) => askForADecision(q, choices), findPlace: (q, near, walk) => askForAPlace(q, AREA_KEY, near, { walk }), show, turns });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    form.hidden = true;
    input.value = "";
    input.blur();
    if (text) void flow.heard(text, turns?.begin("typed") ?? null);
  });

  let rec: Recognition | null = null;
  let gotFinal = false;
  mic.addEventListener("click", () => {
    tellOnce();
    if (typing || !Rec) { if (form.hidden) openTyping(); else form.hidden = true; return; }
    if (rec) { rec.stop(); return; } // a second tap ends the listening; what was heard so far is decided
    gotFinal = false;
    const r = new Rec();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.continuous = false;
    // this listening's record (35): it ends with what the map did, or here with why nothing was heard
    const turn: Turn | null = turns?.begin("speech", r.lang) ?? null;
    r.onresult = (e) => {
      let interim = "", final = "", confidence: number | null = null;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) { final += res[0]!.transcript; confidence = res[0]!.confidence ?? confidence; } else interim += res[0]!.transcript;
      }
      if (final.trim()) { gotFinal = true; turn?.final(final, confidence); void flow.heard(final, turn); }
      else if (interim.trim()) { turn?.interim(interim.trim()); flow.listening(interim.trim()); }
    };
    r.onerror = (e) => {
      if (NO_SPEECH.has(e.error)) { // type instead, from now on
        typing = true; label(); flow.idle(); openTyping();
        void turn?.end({ did: "error", action: null, line: "A line to type in opened instead", error: e.error });
        return;
      }
      const said = plainLine(e.error); if (said) flow.failed(said); else flow.idle();
      void turn?.end({ did: "error", action: null, line: said, error: e.error || "recognition error" });
    };
    r.onend = () => {
      rec = null;
      if (gotFinal) return;
      if (flow.view.state === "listening") flow.idle();
      void turn?.end({ did: "error", action: null, line: "", error: "ended without words" }); // nothing if an error already ended it
    };
    rec = r;
    flow.listening();
    try { r.start(); } catch (e) {
      rec = null; console.warn("Starting speech recognition", e); typing = true; label(); flow.idle(); openTyping();
      void turn?.end({ did: "error", action: null, line: "A line to type in opened instead", error: "could not start" });
    }
  });
  confirm.addEventListener("click", () => { void flow.confirm(); });
  cancel.addEventListener("click", () => flow.cancel());

  return { element: root, hear: (text) => flow.heard(text), confirm: () => flow.confirm(), view: () => flow.view };
}
