// Headless Chromium only. Run one sample under the shared browser lock, e.g.:
// lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/78-measure-on-a-phone.mjs --url https://sphericalharmonics.org/riverside/ --device "Pixel 7"
// It uses 4× CPU throttling and a mid-range 12 Mbps / 150 ms network. Metal is the default on this
// Mac for a usable relative GPU signal; use --renderer swiftshader to reproduce software-WebGL behaviour.
import { chromium, devices } from "playwright";

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args[i + 1]; };
const url = new URL(opt("--url", "https://sphericalharmonics.org/riverside/"));
const deviceName = opt("--device", "Pixel 7");
const device = devices[deviceName];
if (!device) throw new Error(`unknown Playwright device ${JSON.stringify(deviceName)}`);
const renderer = opt("--renderer", "metal");
if (renderer !== "metal" && renderer !== "swiftshader") throw new Error(`unknown renderer ${JSON.stringify(renderer)}`);
url.searchParams.set("perf", "1");
const percentile = (numbers, p) => {
  const a = [...numbers].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil(a.length * p) - 1))] ?? 0;
};
const sceneTextureEstimate = () => {
  const seen = new Set();
  const see = (value) => { if (value?.isTexture) seen.add(value); };
  see(window.exit12n?.scene?.background);
  window.exit12n?.scene?.traverse((object) => {
    const material = object.material;
    for (const m of Array.isArray(material) ? material : [material]) {
      if (!m) continue;
      Object.values(m).forEach(see);
      Object.values(m.uniforms ?? {}).forEach((uniform) => see(uniform?.value));
    }
  });
  let textureBytes = 0, textureMipmappedBytes = 0;
  for (const texture of seen) {
    const image = texture.image, pixels = Math.max(1, (image?.width ?? 1) * (image?.height ?? 1));
    const bytes = image?.data?.byteLength ?? pixels * 4;
    textureBytes += bytes; textureMipmappedBytes += texture.generateMipmaps === false ? bytes : Math.round(bytes * 1.33);
  }
  return { textures: seen.size, textureBytes, textureMipmappedBytes };
};
const browser = await chromium.launch({ headless: true, args: renderer === "metal"
  ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-webgl"]
  : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
let context;
try {
  context = await browser.newContext({ ...device, hasTouch: true });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 12 * 1024 * 1024 / 8, uploadThroughput: 3 * 1024 * 1024 / 8, connectionType: "cellular4g" });
  const started = performance.now();
  // `load` waits for deliberately deferred terrain/structure assets. Start at the document response and wait for
  // the actual usable ground frame below, which is the visitor-facing first-interactive boundary.
  await page.goto(url.toString(), { waitUntil: "commit", timeout: 240_000 });
  await page.waitForFunction(() => !!window.exit12n?.state?.terrainLoaded && !!window.exit12n?.frameStats && !!document.querySelector("#layers-button"), null, { timeout: 240_000 });
  await page.waitForFunction(() => window.exit12n.frameStats.frames > 0, null, { timeout: 30_000 });
  const firstInteractiveMs = performance.now() - started;
  // Structures intentionally load after the interactive ground. Under software WebGL that work can take minutes,
  // so it is observed but never allowed to erase the first-interactive measurement window.
  const fullLoad = await page.waitForFunction(() => window.exit12n?.state?.phase === "ready", null, { timeout: Number(opt("--full-load-wait-ms", "15000")) }).then(() => true, () => false);
  await page.waitForTimeout(1000);
  const read = async () => {
    const [textures, live] = await Promise.all([
      page.evaluate(sceneTextureEstimate),
      page.evaluate(() => ({ snapshot: window.__x12perf?.snapshot?.() ?? {}, frame: { ...window.exit12n.frameStats } })),
    ]);
    return { ...textures, ...live.snapshot, frame: live.frame };
  };
  const heapAfterLoad = await cdp.send("Runtime.getHeapUsage");
  const afterLoad = await read();
  const viewport = device.viewport;
  const frameTimes = page.evaluate(() => new Promise((resolve) => {
    const samples = [], until = performance.now() + 10_000; let last = performance.now();
    const frame = (now) => { samples.push(now - last); last = now; now < until ? requestAnimationFrame(frame) : resolve(samples); };
    requestAnimationFrame(frame);
  }));
  const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id, radiusX: 8, radiusY: 8, force: 1 })) });
  const cx = viewport.width * 0.53, cy = viewport.height * 0.58;
  for (let cycle = 0; cycle < 5; cycle++) {
    await touch("touchStart", [[cx, cy]]);
    for (let step = 0; step < 60; step++) { await touch("touchMove", [[cx - 75 + step * 2.5, cy - 40 + Math.sin(step / 8) * 35]]); await page.waitForTimeout(16); }
    await touch("touchEnd", []);
    await touch("touchStart", [[cx - 70, cy], [cx + 70, cy]]);
    for (let step = 0; step < 60; step++) { const d = 70 + Math.sin((step / 59) * Math.PI) * 90; await touch("touchMove", [[cx - d, cy], [cx + d, cy]]); await page.waitForTimeout(16); }
    await touch("touchEnd", []);
  }
  const samples = await frameTimes;
  const heapAfterPan = await cdp.send("Runtime.getHeapUsage");
  const afterPan = await read();
  const result = {
    url: url.origin + url.pathname, device: deviceName, renderer, throttle: { cpu: "4x", network: "12 Mbps down / 3 Mbps up / 150 ms" },
    firstInteractiveMs: Math.round(firstInteractiveMs), fullLoad,
    heap: { afterLoad: heapAfterLoad.usedSize, afterPan: heapAfterPan.usedSize },
    afterLoad, afterPan,
    panZoomFrameMs: { samples: samples.length, p50: +percentile(samples, 0.5).toFixed(1), p95: +percentile(samples, 0.95).toFixed(1), worst: +Math.max(...samples).toFixed(1) },
    caveat: `Headless Chromium on ${renderer} is not a real phone; use its frame durations comparatively and keep counts/memory device-independent.`,
  };
  console.log(JSON.stringify(result));
} finally {
  await context?.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}
