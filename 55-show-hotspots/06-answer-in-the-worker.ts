// Web Worker: answers 05-find-in-a-worker's requests, finding the hotspots and painting the
// heat image off the main thread, and hands the grids back by transfer. Protocol in 05.
import { typeColor } from "@vote-on-proposals/12-group-the-types";
import { answer, transferablesOf, type FindRequest } from "./05-find-in-a-worker";

self.onmessage = (ev: MessageEvent<FindRequest>) => {
  const reply = answer(ev.data, typeColor);
  (self as unknown as Worker).postMessage(reply, transferablesOf(reply));
};
