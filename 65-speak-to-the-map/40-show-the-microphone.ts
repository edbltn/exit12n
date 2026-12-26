// The microphone: a button in whatever slot the chrome gives it (the map's cluster, bottom right: the one button
// style, drawn by 20-show-the-ground/66), mounted by one call (`speakToTheMap`). Tap it and that is voice mode, and the
// microphone stays exactly where it is, pressed (Eric, 2026-11-21; before it glided down to the bottom of the screen).
// A second control stands in the middle of the map for as long as the mode lasts, of the same buttons: mute, send
// (the primary) and leave. What is heard shows in full over the map, like subtitles: no box, as many lines as it
// needs, above the buttons. The mute switch mutes the microphone and stays in voice mode; pressed again it unmutes. If
// the recognizer ends by itself (a pause), it is started again and the words go on from where they were. Nothing is acted
// on until send is tapped: then the live controls go and everything heard in this voice mode goes, as one line, to the
// flow (30), which does one thing from the closed list (10) or asks for one tap on Confirm. Send with nothing heard
// just leaves, and so does leave (or a tap on the pressed microphone) with something heard: that is thrown away.
// What the flow says back (a question, a failure) shows where `says` names, under the bar; so does the line to type
// in. The browser's own speech recognition does the listening (the Web Speech API); this page never touches the audio
// and stores none. Where the browser has no speech recognition (Chrome on an iPhone, Firefox) or the microphone is
// refused (Safari with Siri off says service-not-allowed), the same button opens a line to type in instead, and the
// typed words go the same way.
import "./45-style-the-microphone.css";
import { AREA_KEY } from "@show-the-ground/12-know-the-area";
import { PHONE, SHEETS } from "@show-the-ground/70-lay-out-the-chrome";
import { theOffer } from "@show-the-ground/81-keep-the-strip";
import { iconSvg, mapButtonHtml } from "@show-the-ground/64-draw-a-map-button";
import { PANE_ICONS } from "@show-the-ground/78-build-a-pane";
import { askForADecision, askForAPlace, askForRouteEnds } from "./20-ask-for-a-decision";
import { voiceControls } from "./39-pick-the-voice-controls";
import { VoiceFlow, type Outcome, type VoiceActions, type VoiceView } from "./30-follow-the-voice";
import { NOTICE, TOLD_KEY, type Turn, type TurnLog } from "./35-record-each-turn";
import { endTheListening, heardIn, joinWords, type HeardResult } from "./38-gather-the-words";

/** The part of the Web Speech API this uses (Chrome and Safari still name it webkitSpeechRecognition). */
export interface Recognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<HeardResult> }) => void) | null;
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
  /** Voice mode: whether the page is in it, whether the microphone is muted, and the words heard in it so far. */
  mode(): { on: boolean; muted: boolean; words: string };
}

/** How long a "said" line stays before it clears. */
const LINE_MS = 5000;
/** How long the sentence about the voice log stays, the first time the microphone is tapped on a device. */
const NOTICE_MS = 12_000;

/** A listening that ends this soon with nothing heard, three times running, is not a pause: the microphone is muted. */
const QUICK_END_MS = 400;
/** Voice mode's buttons (px high: the one button, 90's --bar-control) and one line of its words (px high), as the stylesheet draws them (45). */
const BUTTON_PX = 44, LINE_PX = 26;

/** The microphone (24-unit drawing), struck through while it is muted. */
const MIC = iconSvg(`<path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11h-2z"/><path class="slash" d="M4 3l16 18" stroke="currentColor" stroke-width="2" fill="none"/>`, 24);
/** An arrow, up: send what was said. */
const ARROW = iconSvg(`<path d="M12 19V6M6 12l6-6 6 6" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`, 24);
/** A cross: leave voice mode, nothing sent. */
const CROSS = iconSvg(`<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/>`, 24);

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
 *  voice log (35): with it every line sent, typed or failed is recorded, and the first tap on a device says so.
 *  `says`: where the flow's own words go (a question with Confirm, a failure, the line to type in) when not beside the button. */
export function speakToTheMap(host: HTMLElement, actions: VoiceActions, opts: { Recognition?: RecognitionClass | null; turns?: TurnLog; storage?: Pick<Storage, "getItem" | "setItem"> | null; says?: HTMLElement | null } = {}): Voice {
  const Rec = opts.Recognition === undefined ? recognitionClass() : opts.Recognition;
  let typing = !Rec;
  const root = document.createElement("div");
  root.className = "voice";
  root.innerHTML = mapButtonHtml({ id: "voice-mic", label: "Speak a command", icon: MIC, pressed: false, className: "voice-mic" })
    + `<p class="voice-line" id="voice-line" aria-live="polite" hidden><span class="voice-words"></span>`
    + `<button type="button" class="voice-confirm" id="voice-confirm" hidden>Confirm</button>`
    + `<button type="button" class="voice-cancel" id="voice-cancel" aria-label="Cancel" hidden>${PANE_ICONS.close}</button></p>`
    + `<form class="voice-type" id="voice-type" hidden><input type="text" id="voice-input" enterkeyhint="go" autocomplete="off" autocapitalize="off"`
    + ` aria-label="Type a command" placeholder="Where to? e.g. the 96th St steps" maxlength="200"><button type="submit">Go</button></form>`
    + `<p class="voice-note" id="voice-note" hidden></p>`;
  host.append(root);
  // voice mode's stage, over the page: the subtitles, then the live controls in the middle of the map (mute, send, leave:
  // the one button, as the cluster's). Above the bottom bar, which does not move. The microphone itself stays in its slot.
  const stage = document.createElement("div");
  stage.className = "voice-stage"; stage.id = "voice-stage"; stage.hidden = true;
  stage.innerHTML = `<p class="voice-subtitles" id="voice-subtitles" aria-live="polite"></p>`
    + `<div class="voice-live" id="voice-live" role="group" aria-label="Voice mode">`
    + mapButtonHtml({ id: "voice-mute", label: "Mute the microphone", icon: MIC, pressed: false, className: "voice-mute" })
    + mapButtonHtml({ id: "voice-send", label: "Send what you said", icon: ARROW, primary: true, className: "voice-send" })
    + mapButtonHtml({ id: "voice-close", label: "Leave voice mode", icon: CROSS, className: "voice-close" })
    + `</div>`;
  document.body.append(stage);
  const subtitles = stage.querySelector<HTMLElement>(".voice-subtitles")!;
  const muteButton = stage.querySelector<HTMLButtonElement>(".voice-mute")!;
  const arrow = stage.querySelector<HTMLButtonElement>(".voice-send")!;
  const closeButton = stage.querySelector<HTMLButtonElement>(".voice-close")!;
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
  const says = opts.says ?? root;
  if (says !== root) says.append(line, form, note);
  /** The record of a typing line the microphone's tap opened (35): every try leaves one, even when nothing is typed (log, 11/22). */
  let typingTurn: Turn | null = null;
  const typingWhy = () => (Rec ? "typing after a mic error" : "no speech recognition here");
  const openTyping = (byTap = false) => {
    form.hidden = false; line.hidden = true; input.focus();
    if (byTap && !typingTurn) typingTurn = turns?.begin("typed") ?? null;
  };
  /** The typing line's record ends without words: closed, or the page went away. */
  const endTyping = (how: string) => {
    const t = typingTurn;
    typingTurn = null;
    void t?.end({ did: "error", action: null, line: "", error: `${typingWhy()}: ${how}` });
  };
  let clearTimer: ReturnType<typeof setTimeout> | null = null;

  // ── voice mode: from the tap on the microphone to send (or leave) ──
  let inVoice = false, muted = false, sending = false;
  /** The words of the listenings that have ended, and of the one under way. */
  let committed = "", session = "";
  let confidence: number | null = null, lastError = "", quickEnds = 0;
  /** This voice mode's record (35): it ends with what the map did with the line, or with why there was none. */
  let turn: Turn | null = null;
  let rec: Recognition | null = null;
  const heardSoFar = () => joinWords(committed, session);

  const paint = () => {
    const c = voiceControls({ inVoice, muted, typing });
    root.dataset.mode = inVoice ? "voice" : "rest";
    mic.setAttribute("aria-pressed", String(c.mic.pressed));
    mic.setAttribute("aria-label", c.mic.label);
    mic.title = c.mic.label;
    muteButton.setAttribute("aria-pressed", String(c.mute.pressed));
    muteButton.setAttribute("aria-label", c.mute.label);
    muteButton.title = c.mute.label;
    stage.hidden = !c.live;
    const said = heardSoFar();
    subtitles.textContent = said || (muted ? "The microphone is muted" : "Listening…");
    subtitles.dataset.waiting = String(!said);
  };
  paint();

  /** The flow's own words, under the bar: a question with Confirm, a failure, what it did. While it listens the words
   *  are the subtitles', and while it thinks there is nothing to say yet. */
  const show = (v: VoiceView) => {
    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = null;
    root.dataset.state = v.state;
    const text = v.state === "listening" || v.state === "thinking" ? "" : v.line;
    words.textContent = text;
    line.hidden = !text;
    confirm.hidden = cancel.hidden = v.state !== "confirm";
    if (v.state === "confirm") theOffer.take("voice", () => flow.cancel()); else theOffer.letGo("voice");
    if (v.state === "said") clearTimer = setTimeout(() => flow.idle(), LINE_MS);
  };
  const flow = new VoiceFlow({ actions, decide: (q, choices, context) => askForADecision(q, choices, { context }), findPlace: (q, near, walk) => askForAPlace(q, AREA_KEY, near, { walk }), findRoute: (from, to, near) => askForRouteEnds(from, to, AREA_KEY, near), show, turns });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    form.hidden = true;
    input.value = "";
    input.blur();
    const t = typingTurn;
    typingTurn = null;
    if (text) void flow.heard(text, t ?? turns?.begin("typed") ?? null);
    else void t?.end({ did: "error", action: null, line: "", error: `${typingWhy()}: sent empty` });
  });

  /** The live controls stand just above whatever is at the bottom of the screen: the bottom bar and, on a phone, the line
   *  above it (the hint, "Place here"), or a sheet that is up (a card, the menu). Nothing moves for
   *  them, and they and the words above them cover no control. Kept up to date while the mode lasts. */
  const standTheStage = () => {
    let top = window.innerHeight;
    const see = (el: Element | null, lift = 0) => {
      if (!el) return;
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      if (r.height > 0 && s.display !== "none" && s.visibility !== "hidden") top = Math.min(top, r.top - lift);
    };
    const phone = (() => { try { return window.matchMedia(PHONE).matches; } catch { return false; } })();
    const dock = document.getElementById("dock");
    see(dock, phone && dock ? dock.getBoundingClientRect().height + 8 : 0);
    // with the one bar there is no dock: on a phone the map's cluster and its line stand at the bottom
    if (phone) { see(document.getElementById("map-cluster")); see(document.getElementById("map-line")); see(document.querySelector("#map-line .first-hint")); }
    // (on a phone these are the one sheet; on a desk they are windows beside the map, and the live controls keep clear of the bar alone)
    if (phone) for (const sheet of document.querySelectorAll(SHEETS)) see(sheet);
    // the tip about moving the view stands along the bottom on a desk, and the controls stand above it
    see(document.getElementById("camera-tip"));
    // and the ruler, at the map's foot beside a desk's window, where the controls (in the middle of that map) would cross it
    see(document.querySelector(".scale"));
    // Between the top bar and whatever is at the bottom there must be room for the live controls and a line of words. Where a
    // tall sheet leaves less (a card with Details open on a small phone, a phone on its side), the controls stand at the
    // bottom edge instead, over the sheet's foot: they cover it for as long as he speaks, but never the top bar.
    const bar = document.getElementById("toolbar")?.getBoundingClientRect().bottom ?? 0;
    const room = top - 12 - bar - 8, need = BUTTON_PX + 12 + LINE_PX;
    const fits = top < window.innerHeight && room >= need;
    const bottom = fits ? `${Math.round(window.innerHeight - top + 12)}px` : "";
    if (stage.style.bottom !== bottom) stage.style.bottom = bottom;
    // the words take what room is left above the controls, and keep the latest lines in view
    const words = `${Math.max(LINE_PX, Math.round((fits ? room : window.innerHeight - bar - 8 - 16) - BUTTON_PX - 12))}px`;
    if (stage.style.getPropertyValue("--words-room") !== words) stage.style.setProperty("--words-room", words);
  };
  let standing: ReturnType<typeof setInterval> | null = null;
  window.addEventListener("resize", () => { if (standing !== null) standTheStage(); });   // a window dragged to another size: at once, not at the next tick

  /** Start a listening: its words are added to the ones this voice mode already has. Throws when it cannot start. */
  const listen = () => {
    if (!Rec || rec || !inVoice || muted) return;
    const r = new Rec();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.continuous = true; // through a pause, where the browser can; where it ends anyway, `onend` starts the next
    const began = performance.now();
    let any = false;
    r.onresult = (e) => {
      if (rec !== r) return;
      const got = heardIn(e.results);
      session = got.text;
      any ||= !!got.text;
      if (got.confidence !== null) confidence = got.confidence;
      const said = heardSoFar();
      // the record keeps the words that were still changing; the settled ones are its final line, at the arrow
      const changing = e.results.length > 0 && !e.results[e.results.length - 1]!.isFinal;
      if (said && changing) turn?.interim(said);
      if (said) flow.listening(said);
      paint();
    };
    r.onerror = (e) => {
      if (rec !== r) return;
      lastError = e.error || "recognition error";
      if (!NO_SPEECH.has(e.error)) return; // a silence or a blip: the end that follows decides
      // the microphone is not to be had: out of voice mode, and a line to type in from now on
      rec = null;
      try { r.abort(); } catch { /* already gone */ }
      const t = turn;
      turn = null; typing = true;
      leave(); flow.idle(); openTyping(true); // the line opened instead is a try of its own, with its record (review, 11/23)
      void t?.end({ did: "error", action: null, line: "A line to type in opened instead", error: e.error });
    };
    r.onend = () => {
      if (rec !== r) return;
      rec = null;
      committed = heardSoFar(); session = "";
      if (sending) { send(); return; }
      if (!inVoice || muted) { paint(); return; }
      // it ended by itself (a pause, the phone's own limit): voice mode stays and it listens again. An ending that
      // keeps coming at once with nothing heard (no connection, a phone that will not start unless tapped) mutes
      // the microphone instead, and a tap on the mute switch starts it again.
      quickEnds = !any && performance.now() - began < QUICK_END_MS ? quickEnds + 1 : 0;
      if (lastError === "network" || quickEnds >= 3) muted = true;
      else { try { listen(); } catch { muted = true; } }
      paint();
    };
    rec = r;
    try { r.start(); } catch (e) { rec = null; throw e; }
  };

  const enter = () => {
    inVoice = true; muted = false; sending = false; committed = ""; session = ""; confidence = null; lastError = ""; quickEnds = 0;
    turn = turns?.begin("speech", navigator.language || "en-US") ?? null;
    standTheStage();
    if (standing === null) standing = setInterval(standTheStage, 250);
    stage.prepend(note); // the first-use sentence, when it is showing, reads where the subtitles do
    flow.listening();
    paint(); // the live controls appear; the microphone stays where it is, pressed
    // The listening is started from the tap itself: a phone starts its microphone only from a tap.
    try { listen(); } catch (e) {
      console.warn("Starting speech recognition", e);
      const t = turn;
      turn = null; typing = true;
      leave(); flow.idle(); openTyping(true); // the line opened instead is a try of its own, with its record (review, 11/23)
      void t?.end({ did: "error", action: null, line: "A line to type in opened instead", error: "could not start" });
    }
  };
  const leave = () => {
    if (!inVoice) return;
    inVoice = false; muted = false; sending = false;
    if (standing !== null) { clearInterval(standing); standing = null; }
    says.append(note);
    paint(); // the live controls go; the microphone is at rest
  };
  /** Send: the recognizer hands over its last words, the live controls go, and the whole line is acted on. */
  const send = () => {
    if (!inVoice) return;
    if (rec) {
      if (sending) return;
      sending = true;
      const r = rec;
      // its own end sends the line (`onend`, above); one that does not end in time is aborted and its end run for it
      endTheListening(r, () => rec !== r, () => r.onend?.());
      return;
    }
    const said = committed.trim(), t = turn;
    turn = null;
    leave();
    if (!said) { // nothing heard: voice mode just ends, and its record says why there was no line
      flow.idle();
      void t?.end({ did: "error", action: null, line: "", error: lastError || "ended without words" });
      return;
    }
    t?.final(said, confidence);
    void flow.heard(said, t);
  };
  arrow.addEventListener("click", send);

  /** Leave voice mode with nothing sent: what was heard is thrown away, and its record says so. */
  const close = () => {
    if (!inVoice || sending) return;
    const r = rec;
    rec = null; // so its end, which a stop brings, is not heard
    if (r) { try { r.abort(); } catch { /* already gone */ } }
    const t = turn;
    turn = null;
    leave();
    flow.idle();
    void t?.end({ did: "error", action: null, line: "", error: "left voice mode" });
  };
  closeButton.addEventListener("click", close);

  /** Mute and unmute: the mode stays, and so do the words. */
  muteButton.addEventListener("click", () => {
    if (!inVoice || sending) return;
    muted = !muted;
    if (muted) { const r = rec; if (r) endTheListening(r, () => rec !== r, () => r.onend?.()); } // muted is not listening: one that will not stop is aborted
    else { quickEnds = 0; lastError = ""; try { listen(); } catch { muted = true; } }
    paint();
  });

  mic.addEventListener("click", () => {
    if (inVoice) { close(); return; } // the pressed microphone is a switch: pressed again, voice mode is left
    tellOnce();
    if (typing || !Rec) { if (form.hidden) openTyping(true); else { form.hidden = true; endTyping("closed"); } return; }
    enter();
  });
  /** The page hidden or closed: a voice mode still open ends, with what it heard so far, and so does a typing line's
   *  record, so no try goes unrecorded (log, 11/22). A phone stops the microphone of a page it hides anyway. */
  const away = (how: string) => {
    if (inVoice && !sending) {
      const r = rec;
      rec = null;
      if (r) { try { r.abort(); } catch { /* already gone */ } }
      const t = turn, said = heardSoFar().trim();
      turn = null;
      if (said) t?.final(said, confidence);
      leave(); flow.idle();
      void t?.end({ did: "error", action: null, line: "", error: `${how} in voice mode` });
    }
    // a typing line outlives a hidden page (a phone's dictation, a look at another app): its record ends only when the page goes
    if (typingTurn && how === "page closed") endTyping(how);
  };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") away("page hidden"); });
  window.addEventListener("pagehide", () => away("page closed"));

  confirm.addEventListener("click", () => { void flow.confirm(); });
  cancel.addEventListener("click", () => flow.cancel());

  return { element: root, hear: (text) => flow.heard(text), confirm: () => flow.confirm(), view: () => flow.view, mode: () => ({ on: inVoice, muted, words: heardSoFar() }) };
}
