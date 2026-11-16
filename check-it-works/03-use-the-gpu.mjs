// node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/<a check>.mjs ...
// Run a check on this Mac's GPU instead of software WebGL, still headless, without changing the check: loaded before
// it, this swaps the software renderer's launch arguments for ANGLE on Metal in every Chromium the check launches.
// A check then takes about 40 s where it took three minutes, which is what lets the whole suite fit in one short turn
// of the machine's headless lock (05-serve-the-build.mjs --gl metal). The checks that read pixels are the ones to run
// once more in software if they fail here. macOS only; anywhere else it leaves the arguments as they are.
import { chromium } from "playwright";

const launch = chromium.launch.bind(chromium);
/** The launch arguments with the software renderer's swapped for the GPU's. */
export function onTheGpu(args = []) {
  return args.flatMap((a) => (a === "--use-angle=swiftshader" ? ["--use-angle=metal", "--enable-gpu"] : a === "--enable-unsafe-swiftshader" ? [] : [a]));
}
if (process.platform === "darwin") chromium.launch = (options = {}) => launch({ ...options, args: onTheGpu(options.args) });
