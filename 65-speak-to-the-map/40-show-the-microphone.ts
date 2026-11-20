// The microphone: a circle in whatever slot the chrome gives it (the top bar's right end), mounted by one call
// (`speakToTheMap`). Tap it and it glides down to the bottom of the screen and listens: that is voice mode (Eric,
// 2026-11-16). A second circle of the same size stands beside it, with an arrow. What is heard shows in full over the
// map, like subtitles: no box, as many lines as it needs, above the circles. A tap on the voice circle mutes the
// microphone and stays in voice mode; another tap unmutes it. If the recognizer ends by itself (a pause), it is started
// again and the words go on from where they were. Nothing is acted on until the arrow is tapped: then the circle
// glides back up to the bar and everything heard in this voice mode goes, as one line, to the flow (30), which does
// one thing from the closed list (10) or asks for one tap on Confirm. The arrow with nothing heard just leaves.
// What the flow says back (a question, a failure) shows where `says` names, under the bar; so does the line to type
// in. The browser's own speech recognition does the listening (the Web Speech API); this page never touches the audio
// and stores none. Where the browser has no speech recognition (Chrome on an iPhone, Firefox) or the microphone is
// refused (Safari with Siri off says service-not-allowed), the same button opens a line to type in instead, and the
// typed words go the same way.
import "./45-style-the-microphone.css";
import { AREA_KEY } from "@show-the-ground/12-know-the-area";
import { PHONE, SHEETS } from "@show-the-ground/70-lay-out-the-chrome";
import { askForADecision, askForAPlace, askForRouteEnds } from "./20-ask-for-a-decision";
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

/** How long the circle's glide takes, down to the bottom and back up to the bar (none when the motion is reduced). */
const GLIDE_MS = 200;
/** A listening that ends this soon with nothing heard, three times running, is not a pause: the microphone is muted. */
const QUICK_END_MS = 400;
/** Voice mode's circles (px across) and one line of its words (px high), as the stylesheet draws them (45). */
const CIRCLE_PX = 60, LINE_PX = 26;

/** The microphone, struck through while it is muted. */
const MIC = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11h-2z"/><path class="slash" d="M4 3l16 18" stroke="currentColor" stroke-width="2" fill="none"/></svg>`;
/** An arrow, up: send what was said. */
const ARROW = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 19V6M6 12l6-6 6 6" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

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
  root.innerHTML = `<button type="button" class="voice-mic" id="voice-mic" aria-pressed="false">${MIC}</button>`
    + `<p class="voice-line" id="voice-line" aria-live="polite" hidden><span class="voice-words"></span>`
    + `<button type="button" class="voice-confirm" id="voice-confirm" hidden>Confirm</button>`
    + `<button type="button" class="voice-cancel" id="voice-cancel" aria-label="Cancel" hidden>×</button></p>`
    + `<form class="voice-type" id="voice-type" hidden><input type="text" id="voice-input" enterkeyhint="go" autocomplete="off" autocapitalize="off"`
    + ` aria-label="Type a command" placeholder="Where to? e.g. the 96th St steps" maxlength="200"><button type="submit">Go</button></form>`
    + `<p class="voice-note" id="voice-note" hidden></p>`;
  host.append(root);
  // voice mode's stage, over the page: the subtitles, then the two circles side by side (the voice circle comes to
  // `.voice-mic-place` while the mode lasts). Above the bottom bar, which does not move.
  const stage = document.createElement("div");
  stage.className = "voice-stage"; stage.id = "voice-stage"; stage.hidden = true;
  stage.innerHTML = `<p class="voice-subtitles" id="voice-subtitles" aria-live="polite"></p>`
    + `<div class="voice-circles"><span class="voice-mic-place"></span><button type="button" class="voice-send" id="voice-send" aria-label="Send what you said">${ARROW}</button></div>`;
  document.body.append(stage);
  const subtitles = stage.querySelector<HTMLElement>(".voice-subtitles")!;
  const micPlace = stage.querySelector<HTMLElement>(".voice-mic-place")!;
  const arrow = stage.querySelector<HTMLButtonElement>(".voice-send")!;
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
  const openTyping = () => { form.hidden = false; line.hidden = true; input.focus(); };
  let clearTimer: ReturnType<typeof setTimeout> | null = null;

  // ── voice mode: from the tap on the circle to the arrow ──
  let inVoice = false, muted = false, sending = false;
  /** The words of the listenings that have ended, and of the one under way. */
  let committed = "", session = "";
  let confidence: number | null = null, lastError = "", quickEnds = 0;
  /** This voice mode's record (35): it ends with what the map did with the line, or with why there was none. */
  let turn: Turn | null = null;
  let rec: Recognition | null = null;
  const heardSoFar = () => joinWords(committed, session);

  const paint = () => {
    root.dataset.mode = inVoice ? "voice" : "rest";
    mic.dataset.muted = String(inVoice && muted);
    mic.setAttribute("aria-pressed", String(inVoice && !muted));
    mic.setAttribute("aria-label", typing ? "Type a command" : !inVoice ? "Speak a command" : muted ? "Turn the microphone back on" : "Mute the microphone");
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
    if (v.state === "said") clearTimer = setTimeout(() => flow.idle(), LINE_MS);
  };
  const flow = new VoiceFlow({ actions, decide: (q, choices) => askForADecision(q, choices), findPlace: (q, near, walk) => askForAPlace(q, AREA_KEY, near, { walk }), findRoute: (from, to, near) => askForRouteEnds(from, to, AREA_KEY, near), show, turns });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    form.hidden = true;
    input.value = "";
    input.blur();
    if (text) void flow.heard(text, turns?.begin("typed") ?? null);
  });

  const reduced = () => { try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  /** The circle has just been put somewhere else: draw it from where it was to where it is, in a fifth of a second. */
  const glide = (from: DOMRect) => {
    const to = mic.getBoundingClientRect();
    if (reduced() || typeof mic.animate !== "function" || !from.width || !to.width) return;
    const dx = from.left + from.width / 2 - (to.left + to.width / 2), dy = from.top + from.height / 2 - (to.top + to.height / 2);
    // on its way it looks as it does in voice mode (the bar's thin ring cannot be seen over the map), until it lands
    mic.classList.add("gliding");
    flight?.cancel(); // one flight at a time: a way back that starts before the way down has landed takes over from it
    const mine = flight = mic.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${from.width / to.width})` }, { transform: "none" }], { duration: GLIDE_MS, easing: "ease-out" });
    const landed = () => { if (flight === mine) { flight = null; mic.classList.remove("gliding"); } };
    mine.finished.then(landed, landed);
  };
  let flight: Animation | null = null;
  /** The circles stand just above whatever is at the bottom of the screen: the bottom bar and, on a phone, the line
   *  above it (the hint, "Put it where I'm standing"), or a sheet that is up (a card, the menu). Nothing moves for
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
    if (phone) { see(document.getElementById("map-cluster")); see(document.getElementById("map-line")); }
    // (on a phone these are the one sheet; on a desk they are windows beside the map, and the circles keep clear of the bar alone)
    if (phone) for (const sheet of document.querySelectorAll(SHEETS)) see(sheet);
    // Between the top bar and whatever is at the bottom there must be room for the circles and a line of words. Where a
    // tall sheet leaves less (a card with Details open on a small phone, a phone on its side), the circles stand at the
    // bottom edge instead, over the sheet's foot: they cover it for as long as he speaks, but never the top bar.
    const bar = document.getElementById("toolbar")?.getBoundingClientRect().bottom ?? 0;
    const room = top - 12 - bar - 8, need = CIRCLE_PX + 12 + LINE_PX;
    const fits = top < window.innerHeight && room >= need;
    const bottom = fits ? `${Math.round(window.innerHeight - top + 12)}px` : "";
    if (stage.style.bottom !== bottom) stage.style.bottom = bottom;
    // the words take what room is left above the circles, and keep the latest lines in view
    const words = `${Math.max(LINE_PX, Math.round((fits ? room : window.innerHeight - bar - 8 - 16) - CIRCLE_PX - 12))}px`;
    if (stage.style.getPropertyValue("--words-room") !== words) stage.style.setProperty("--words-room", words);
  };
  let standing: ReturnType<typeof setInterval> | null = null;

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
      leave(); flow.idle(); openTyping();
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
      // the microphone instead, and a tap on the circle starts it again.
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
    const from = mic.getBoundingClientRect();
    standTheStage();
    if (standing === null) standing = setInterval(standTheStage, 250);
    stage.hidden = false;
    micPlace.append(mic);
    stage.prepend(note); // the first-use sentence, when it is showing, reads where the subtitles do
    flow.listening();
    paint();
    glide(from);
    // The listening is started from the tap itself, while the circle is still on its way down: a phone starts its
    // microphone only from a tap, and 200 ms later is no longer one.
    try { listen(); } catch (e) {
      console.warn("Starting speech recognition", e);
      const t = turn;
      turn = null; typing = true;
      leave(); flow.idle(); openTyping();
      void t?.end({ did: "error", action: null, line: "A line to type in opened instead", error: "could not start" });
    }
  };
  const leave = () => {
    if (!inVoice) return;
    inVoice = false; muted = false; sending = false;
    if (standing !== null) { clearInterval(standing); standing = null; }
    const from = mic.getBoundingClientRect();
    root.prepend(mic);
    stage.hidden = true;
    says.append(note);
    paint();
    glide(from);
  };
  /** The arrow: the recognizer hands over its last words, the circle goes back up, and the whole line is acted on. */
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

  mic.addEventListener("click", () => {
    if (inVoice) { // mute and unmute; the mode stays, and so do the words
      if (sending) return;
      muted = !muted;
      if (muted) { const r = rec; if (r) endTheListening(r, () => rec !== r, () => r.onend?.()); } // muted is not listening: one that will not stop is aborted
      else { quickEnds = 0; lastError = ""; try { listen(); } catch { muted = true; } }
      paint();
      return;
    }
    tellOnce();
    if (typing || !Rec) { if (form.hidden) openTyping(); else form.hidden = true; return; }
    enter();
  });
  confirm.addEventListener("click", () => { void flow.confirm(); });
  cancel.addEventListener("click", () => flow.cancel());

  return { element: root, hear: (text) => flow.heard(text), confirm: () => flow.confirm(), view: () => flow.view, mode: () => ({ on: inVoice, muted, words: heardSoFar() }) };
}
