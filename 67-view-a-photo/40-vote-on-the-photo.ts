// Stage 4, the photo UI. Show the rendered view, let a person zoom, tap a proposal to vote on it up or down, and mark
// a section of the photo to vote or comment on. It reports what was done and writes nothing itself.
import { notBuilt } from "./05-define-the-contract";
import type { PhotoInput, PhotoWindow, RenderedView } from "./05-define-the-contract";

export interface PhotoViewHandlers {
  /** A person voted or commented. */
  onInput(input: PhotoInput): void;
  /** A person zoomed or panned: the caller renders this window and hands it back through `show`. */
  onWindow(window: PhotoWindow): void;
}
export interface PhotoView { show(view: RenderedView): void; close(): void }

export function voteOnThePhoto(host: HTMLElement, voterId: string, handlers: PhotoViewHandlers): PhotoView {
  return notBuilt("stage 4, the photo UI");
}
