import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { LATE_WAIT_MS, startOnce, wearItsOwnStyle, type Starts } from "./20-show-the-ground/13-know-the-build";
import { SCRIPT_WAIT_MS, checkedInfo, chooseTheBuilds, loadTheBuild, readThePointer, verifiedPointer, type Boot, type BuildInfo, type LoaderConfig, type LoaderDeps, type Pointer } from "./03-load-the-build";
import { latestFor, runningKey } from "./20-show-the-ground/16-take-a-new-build";

const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const SERVICE = "https://builds.example";
const b64 = (b: ArrayBuffer | Uint8Array) => Buffer.from(b as ArrayBuffer).toString("base64");
const SRI = "sha384-" + "A".repeat(64);
const info = (build: string): BuildInfo => ({ build, entry: `assets/index-${build}.js`, css: ["assets/index.css"], integrity: { [`assets/index-${build}.js`]: SRI, "assets/index.css": SRI, "assets/a-worker.js": SRI } });

async function setUp() {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const key = b64(await subtle.exportKey("spki", pair.publicKey));
  const config: LoaderConfig = { env: "riverside", baked: info("baked"), pointer: { url: `${SERVICE}/riverside/current.json`, root: `${SERVICE}/riverside/`, key }, waitMs: 50 };
  const signed = async (payload: object, by = pair.privateKey) => {
    const text = JSON.stringify(payload);
    return { payload: text, sig: b64(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, by, new TextEncoder().encode(text))) };
  };
  const pointer = (seq: number, build = "new", over: object = {}): Pointer => ({ v: 1, kind: "pointer", env: "riverside", seq, signedAt: "2026-11-16T15:10:00Z", commit: "c".repeat(40), build,
    client: { ...info(build), root: `${SERVICE}/riverside/${build}/` }, api: { build, revision: "rev-1", bundle: "" }, ...over });
  const kept = new Map<string, string>();
  const answers: { pointer?: unknown; site?: unknown; pointerStatus?: number; pointerNever?: boolean } = {};
  const asked: string[] = [];
  const deps: LoaderDeps = {
    subtle, now: () => 1234, base: "https://sphericalharmonics.org/riverside/?device=x",
    storage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } },
    fetch: (async (url: string, init?: RequestInit) => {
      asked.push(url);
      if (url.startsWith(SERVICE)) {
        if (answers.pointerNever) return new Promise((_, reject) => { init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))); });
        return new Response(JSON.stringify(answers.pointer ?? {}), { status: answers.pointerStatus ?? 200 });
      }
      return answers.site === undefined ? new Response("not found", { status: 404 }) : new Response(typeof answers.site === "string" ? answers.site : JSON.stringify(answers.site));
    }) as unknown as typeof fetch,
  };
  return { config, signed, pointer, deps, answers, asked, kept, pair };
}

describe("the pointer", () => {
  it("is taken when the release key signed it, and its sequence number is remembered", async () => {
    const { config, signed, pointer, deps, answers, kept } = await setUp();
    answers.pointer = await signed(pointer(7));
    const got = await readThePointer(config, deps);
    expect(got.seq).toBe(7);
    expect(got.client.root).toBe(`${SERVICE}/riverside/new/`);
    expect(kept.get("exit12n.release.riverside")).toBe("7");
  });

  it("is refused when anyone else signed it, when a byte of it changed, or when it is another environment's", async () => {
    const { config, signed, pointer } = await setUp();
    const other = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    await expect(verifiedPointer(await signed(pointer(7), other.privateKey), config, subtle)).rejects.toThrow(/signature/);
    const good = await signed(pointer(7));
    await expect(verifiedPointer({ ...good, payload: good.payload.replace('"seq":7', '"seq":8') }, config, subtle)).rejects.toThrow(/signature/);
    await expect(verifiedPointer(await signed(pointer(7, "new", { env: "production" })), config, subtle)).rejects.toThrow(/environment/);
    await expect(verifiedPointer({ payload: 1, sig: 2 }, config, subtle)).rejects.toThrow();
    await expect(verifiedPointer(null, config, subtle)).rejects.toThrow();
  });

  it("is refused when the signed thing is not a pointer, and never says where the API is", async () => {
    const { config, signed, pointer } = await setUp();
    const p = pointer(7);
    // the release key signs manifests too; and a pointer from before pointers named their kind is not taken either
    await expect(verifiedPointer(await signed({ ...p, kind: "manifest" }), config, subtle)).rejects.toThrow(/not a pointer/);
    await expect(verifiedPointer(await signed({ ...p, kind: undefined }), config, subtle)).rejects.toThrow(/not a pointer/);
    await expect(verifiedPointer(await signed({ ...p, files: { "assets/x.js": { sha256: "0".repeat(64) } } }), config, subtle)).rejects.toThrow(/not a pointer/);
    const withApi = await verifiedPointer(await signed({ ...p, client: { ...p.client, api: "https://evil.example/api" } }), config, subtle);
    expect("api" in withApi.client).toBe(false);
  });

  it("is refused when it names a build anywhere but under the builds service's own address", async () => {
    const { config, signed, pointer } = await setUp();
    for (const root of ["https://evil.example/riverside/new/", `${SERVICE}/riverside/../other/`, `${SERVICE}/riverside/new`, `${SERVICE}.evil.example/riverside/new/`, `${SERVICE}/riverside//`]) {
      const p = pointer(7);
      await expect(verifiedPointer(await signed({ ...p, client: { ...p.client, root } }), config, subtle)).rejects.toThrow(/somewhere else/);
    }
  });

  it("is ignored when it is older than one this browser has accepted; a rollback is a newer pointer that names the old build", async () => {
    const { config, signed, pointer, deps, answers, kept } = await setUp();
    answers.pointer = await signed(pointer(9, "ninth"));
    await readThePointer(config, deps);
    answers.pointer = await signed(pointer(8, "eighth")); // an old pointer played back
    await expect(readThePointer(config, deps)).rejects.toThrow(/older than 9/);
    expect(kept.get("exit12n.release.riverside")).toBe("9");
    answers.pointer = await signed(pointer(10, "eighth", { back: 8 })); // the rollback
    expect((await readThePointer(config, deps)).client.build).toBe("eighth");
    answers.pointer = await signed(pointer(10, "eighth", { back: 8 })); // the same one again is fine
    expect((await readThePointer(config, deps)).seq).toBe(10);
  });

  it("is given up after the wait, and on an error answer", async () => {
    const { config, deps, answers } = await setUp();
    answers.pointerNever = true;
    await expect(readThePointer(config, deps)).rejects.toThrow(/no answer in 50 ms/);
    answers.pointerNever = false;
    answers.pointerStatus = 502;
    await expect(readThePointer(config, deps)).rejects.toThrow(/502/);
  });

  it("verifies a pointer the publish path signed with the release key in Cloud KMS, against the key the loader is built with", async () => {
    // 70-deploy-the-prototype/75-keep-the-releases.mjs signed this file's payload (asymmetricSign); fast-lane.json's key is what index.html carries
    const lane = JSON.parse(readFileSync(new URL("./70-deploy-the-prototype/fast-lane.json", import.meta.url), "utf8")) as { publicKeySpki: string; serviceUrl: string };
    const fixture = JSON.parse(readFileSync(new URL("./70-deploy-the-prototype/a-pointer-the-release-key-signed.json", import.meta.url), "utf8")) as { payload: string; sig: string };
    const config: LoaderConfig = { env: "riverside", baked: info("x"), pointer: { url: `${lane.serviceUrl}/riverside/current.json`, root: `${lane.serviceUrl}/riverside/`, key: lane.publicKeySpki }, waitMs: 1 };
    const p = await verifiedPointer(fixture, config, subtle);
    expect(p).toMatchObject({ seq: 1, env: "riverside", build: "20261116T144822Z-bb97d93" });
    await expect(verifiedPointer({ ...fixture, payload: fixture.payload.replace("bb97d93", "bb97d94") }, config, subtle)).rejects.toThrow(/signature/);
  });
});

describe("a build's description", () => {
  it("is refused when a path leaves the build, or the entry or a stylesheet has no integrity", () => {
    const good = info("b");
    expect(checkedInfo(good)).toEqual(good);
    expect(checkedInfo({ ...good, content: "c".repeat(64), somethingLater: 1 })).toMatchObject({ content: "c".repeat(64), somethingLater: 1 }); // handed on to the app
    expect(() => checkedInfo({ ...good, content: "not a hash" })).toThrow(/content/);
    expect(() => checkedInfo({ ...good, entry: "../evil.js" })).toThrow();
    expect(() => checkedInfo({ ...good, entry: "https://evil.example/x.js" })).toThrow();
    expect(() => checkedInfo({ ...good, entry: "//evil.example/x.js" })).toThrow();
    expect(() => checkedInfo({ ...good, css: ["assets/other.css"] })).toThrow(/integrity/);
    expect(() => checkedInfo({ ...good, integrity: { ...good.integrity, [good.entry]: "md5-abc" } })).toThrow();
    expect(() => checkedInfo({ ...good, integrity: {} })).toThrow();
    expect(() => checkedInfo("<html>")).toThrow();
    expect(() => checkedInfo(null)).toThrow();
  });
});

describe("which build loads", () => {
  const all = async (c: { first: Boot; rest(): Promise<Boot[]> }) => [c.first, ...(await c.rest())];

  it("is the pointer's, with the site's copy and the page's own behind it", async () => {
    const { config, signed, pointer, deps, answers } = await setUp();
    answers.pointer = await signed(pointer(3));
    answers.site = { ...info("site"), env: "riverside" };
    const boots = await all(await chooseTheBuilds(config, deps));
    expect(boots.map((b) => [b.source, b.info.build, b.root])).toEqual([["service", "new", `${SERVICE}/riverside/new/`], ["pages", "site", "https://sphericalharmonics.org/riverside/"], ["baked", "baked", "https://sphericalharmonics.org/riverside/"]]);
    expect(boots[0]!.pointer?.seq).toBe(3);
  });

  it("does not wait for the site's copy once the pointer has answered", async () => {
    const { config, signed, pointer, deps, answers } = await setUp();
    answers.pointer = await signed(pointer(3));
    let letGo: (r: Response) => void = () => {};
    const slow = deps.fetch;
    deps.fetch = ((url: string, init?: RequestInit) => (url.startsWith(SERVICE) ? slow(url, init) : new Promise<Response>((r) => { letGo = r; }))) as unknown as typeof fetch;
    const chosen = await chooseTheBuilds(config, deps); // resolves although build.json has not answered
    expect(chosen.first.source).toBe("service");
    letGo(new Response(JSON.stringify(info("site"))));
    expect((await chosen.rest()).map((b) => b.source)).toEqual(["pages", "baked"]);
  });

  it("is the site's copy when the pointer does not answer, is unsigned or is old, and says why", async () => {
    const { config, deps, answers, asked } = await setUp();
    answers.pointerNever = true;
    answers.site = info("site");
    const boots = await all(await chooseTheBuilds(config, deps));
    expect(boots.map((b) => b.source)).toEqual(["pages", "baked"]);
    expect(boots[0]!.notes[0]).toMatch(/^pointer: no answer/);
    expect(asked.some((u) => u === "https://sphericalharmonics.org/riverside/build.json?t=1234")).toBe(true); // past every cache
  });

  it("is the build written into the page when build.json is missing or broken, so the app still loads", async () => {
    for (const site of [undefined, "<!doctype html><title>404</title>", { build: "x" }, { ...info("site"), entry: "../../evil.js" }]) {
      const { config, deps, answers } = await setUp();
      answers.pointerStatus = 404;
      answers.site = site;
      const boots = await all(await chooseTheBuilds(config, deps));
      expect(boots.map((b) => [b.source, b.info.build])).toEqual([["baked", "baked"]]);
      expect(boots[0]!.notes.length).toBe(2);
    }
  });

  it("is the page's own when the site's copy is the same build, and there is no fast lane to ask (Exit 12N)", async () => {
    const { config, deps, answers, asked } = await setUp();
    answers.site = info("baked");
    const boots = await all(await chooseTheBuilds({ ...config, pointer: null }, deps));
    expect(boots.map((b) => b.source)).toEqual(["baked"]);
    expect(asked.every((u) => !u.startsWith(SERVICE))).toBe(true);
    answers.site = info("newer"); // a page cached from before the last publish takes the newer build
    expect((await all(await chooseTheBuilds({ ...config, pointer: null }, deps))).map((b) => [b.source, b.info.build])).toEqual([["pages", "newer"], ["baked", "baked"]]);
  });
});

describe("which build loads where the Actions publish too (Exit 12N: the pointer's settings say the site's copy may be the later publish)", () => {
  // Exit 12N's staging and production are deployed by the Actions as well as by the fast lane. The Actions cannot sign a
  // pointer, so a deploy of theirs shows by its time: an ordinary publish stamps build.json with when it was made
  // (70-deploy-the-prototype/30-publish-the-site.sh), and a site's copy published after the live pointer was signed is
  // the later publish. The lane's own site copies carry no time, so neither a ship's nor a rollback's is ever mistaken.
  const all = async (c: { first: Boot; rest(): Promise<Boot[]> }) => [c.first, ...(await c.rest())];
  const too = (c: LoaderConfig): LoaderConfig => ({ ...c, pointer: { ...c.pointer!, site: "newer" } });
  const BEFORE = "2026-11-16T15:00:00Z", AFTER = "2026-11-16T16:00:00Z", NOW = Date.parse("2026-11-16T17:00:00Z"); // the pointer is signed at 15:10

  it("is the site's copy when it was published after the pointer was signed, with the pointer's build behind it, and says why", async () => {
    const { config, signed, pointer, deps, answers } = await setUp();
    deps.now = () => NOW;
    answers.pointer = await signed(pointer(3));
    answers.site = { ...info("site"), publishedAt: AFTER };
    const boots = await all(await chooseTheBuilds(too(config), deps));
    expect(boots.map((b) => [b.source, b.info.build, b.later ?? false])).toEqual([["pages", "site", true], ["baked", "baked", true], ["service", "new", false]]);
    expect(boots[0]!.pointer).toBeNull();
    expect(boots[0]!.notes.some((n) => /^pointer: release 3 was signed before the site's copy \(site\) was published/.test(n))).toBe(true);
  });

  it("is the pointer's when the site's copy was published before the pointer was signed, says no time or not a time, says a time that has not come yet, or does not answer", async () => {
    // (a time ahead of this browser's clock is a wrong clock where it was published: it must not outrank every later pointer, a rollback's included)
    for (const site of [{ ...info("site"), publishedAt: BEFORE }, info("site"), { ...info("site"), publishedAt: "soon" }, { ...info("site"), publishedAt: 2027 }, { ...info("site"), publishedAt: "2027" },
      { ...info("site"), publishedAt: "2031-01-01T00:00:00Z" }, undefined]) {
      const { config, signed, pointer, deps, answers } = await setUp();
      deps.now = () => NOW;
      answers.pointer = await signed(pointer(3));
      answers.site = site;
      const chosen = await chooseTheBuilds(too(config), deps);
      expect([chosen.first.source, chosen.first.info.build]).toEqual(["service", "new"]);
      expect(chosen.first.pointer?.seq).toBe(3);
      expect(chosen.first.later).toBeUndefined();
    }
  });

  it("is the build written into the page when that is what the site names as the later publish", async () => {
    const { config, signed, pointer, deps, answers } = await setUp();
    deps.now = () => NOW;
    answers.pointer = await signed(pointer(3));
    answers.site = { ...info("baked"), publishedAt: AFTER };
    expect((await all(await chooseTheBuilds(too(config), deps))).map((b) => [b.source, b.info.build])).toEqual([["baked", "baked"], ["service", "new"]]);
  });

  it("changes nothing where the settings do not say so (Riverside): the pointer's build, whatever the site's copy says", async () => {
    const { config, signed, pointer, deps, answers } = await setUp();
    deps.now = () => NOW;
    answers.pointer = await signed(pointer(3));
    answers.site = { ...info("site"), publishedAt: AFTER };
    expect((await all(await chooseTheBuilds(config, deps))).map((b) => b.source)).toEqual(["service", "pages", "baked"]);
  });

  describe("for an open page (20-show-the-ground/16-take-a-new-build.ts)", () => {
    const boot = (c: LoaderConfig, over: Partial<Boot> = {}): Boot => ({ source: "service", root: "x/", info: info("new"), pointer: null, config: c, notes: [], ...over });
    const A = "a".repeat(64), B = "b".repeat(64);
    const theSite = { key: "site", clientBuild: "site", label: "site", content: B, seq: null };

    it("the newest is chosen by the same rule", async () => {
      const { config, signed, pointer, deps, answers } = await setUp();
      deps.now = () => NOW;
      answers.pointer = await signed(pointer(3, "new", { client: { ...info("new"), root: `${SERVICE}/riverside/new/`, content: A } }));
      answers.site = { ...info("site"), publishedAt: AFTER, content: B };
      expect(await latestFor(boot(too(config)), deps)()).toEqual(theSite);
      answers.site = { ...info("site"), publishedAt: BEFORE };
      expect(await latestFor(boot(too(config)), deps)()).toEqual({ key: "r3", clientBuild: "new", label: "new, release 3", content: A, seq: 3 });
      answers.site = { ...info("site"), publishedAt: AFTER }; // Riverside's pages ask the pointer alone
      expect((await latestFor(boot(config), deps)())?.key).toBe("r3");
    });

    it("with no word from the pointer, the site's copy is the newest only where it cannot take the page back: the page runs no release, or the copy was published after the release it runs", async () => {
      // Exit 12N before its first fast ship has no pointer at all: its open pages must still hear of the Actions' deploys.
      // A page on a release is never sent back to the lane's own older site copy because the service was slow.
      const { config, signed, pointer, deps, answers } = await setUp();
      deps.now = () => NOW;
      answers.pointerStatus = 404;
      answers.site = { ...info("site"), publishedAt: AFTER, content: B };
      expect(await latestFor(boot(too(config)), deps)()).toEqual(theSite); // the page runs the site's copy
      const onARelease = boot(too(config), { pointer: pointer(3) });
      expect(await latestFor(onARelease, deps)()).toEqual(theSite); // published after release 3 was signed
      answers.site = { ...info("site"), content: B }; // the lane's own copy: no time
      await expect(latestFor(onARelease, deps)()).rejects.toThrow();
      answers.site = { ...info("site"), publishedAt: BEFORE, content: B };
      await expect(latestFor(onARelease, deps)()).rejects.toThrow();
      await expect(latestFor(boot(config, { pointer: pointer(3) }), deps)()).rejects.toThrow(); // Riverside: no word is no word
      void signed;
    });

    it("the page knows itself by its release, or by its build where it runs the site's copy and the Actions publish too", () => {
      const { pointer: p } = { pointer: { seq: 7 } as Pointer };
      const lane: LoaderConfig = { env: "riverside", baked: info("baked"), pointer: { url: "u", root: "r", key: "k" }, waitMs: 1 };
      expect(runningKey(boot(lane, { pointer: p }), "X")).toBe("r7");
      expect(runningKey(boot(lane), "X")).toBeNull(); // Riverside on its site copy: level with whatever release names this page
      expect(runningKey(boot(too(lane)), "X")).toBe("X"); // Exit 12N on the site's copy: a reload for the Actions' build X is then known to have landed
      expect(runningKey(boot({ ...lane, pointer: null }), "X")).toBe("X");
    });
  });
});

describe("loading it", () => {
  // A page as a browser treats it where it matters here: taking a script element out again does NOT stop it. Once it has
  // been put in the page it runs when its bytes arrive, so `ran` counts every script ever put in that did not fail.
  function page(already: string[] = [], readyState = "interactive") {
    type El = { name: string; attrs: Record<string, string>; listeners: Record<string, () => void>; removed: boolean } & Record<string, unknown>;
    const made: El[] = [];
    const own = already.map((href) => ({ href, removed: false, sheet: {}, remove() { this.removed = true; } })); // the page's own stylesheet: in, as a page that has loaded has it
    const waiting: (() => void)[] = [];
    const doc = { own, readyState, head: { append: (el: El) => { made.push(el); } }, querySelectorAll: () => own.filter((o) => !o.removed), // a tag taken out of the page is no longer found
      addEventListener: (_: string, f: () => void) => { waiting.push(f); },
      createElement: (name: string) => { const el: El = { name, attrs: {}, listeners: {}, removed: false, setAttribute(k: string, v: string) { el.attrs[k] = v; }, addEventListener(k: string, f: () => void) { el.listeners[k] = f; }, remove() { el.removed = true; } }; return el; } };
    const win: { __exit12nBoot?: Boot; __exit12nBoots?: Boot[] } = {};
    const scripts = () => made.filter((e) => e.name === "script");
    const links = () => made.filter((e) => e.name === "link");
    return { doc: doc as unknown as Document, win: win as unknown as Window, made, scripts, links, boot: () => win.__exit12nBoot, boots: () => win.__exit12nBoots, parsed: () => waiting.forEach((f) => f()) };
  }
  const boot = (source: Boot["source"], build: string, root: string): Boot => ({ source, root, info: info(build), pointer: null, config: {} as LoaderConfig, notes: [] });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const service = () => boot("service", "new", `${SERVICE}/riverside/new/`);
  const baked = () => boot("baked", "baked", "https://site/riverside/");

  it("adds the stylesheet and the script with their integrity, and tells the app what was chosen", () => {
    const { doc, win, made, boot: chosen, boots } = page();
    loadTheBuild(service(), async () => [baked()], doc, win);
    expect(made.map((e) => [e.name, e.href ?? e.src, e.attrs.integrity, e.attrs.crossorigin])).toEqual([
      ["link", `${SERVICE}/riverside/new/assets/index.css`, SRI, "anonymous"], ["script", `${SERVICE}/riverside/new/assets/index-new.js`, SRI, "anonymous"]]);
    expect(made[1]!.type).toBe("module");
    expect(chosen()?.source).toBe("service");
    expect(boots()?.map((b) => b.source)).toEqual(["service"]);
  });

  it("leaves alone a stylesheet the page already carries (the build it was published with)", () => {
    const { doc, win, made } = page(["https://site/riverside/assets/index.css"]);
    loadTheBuild(baked(), async () => [], doc, win);
    expect(made.map((e) => e.name)).toEqual(["script"]);
  });

  it("lets another build's stylesheet take the place of the page's own once it is in", () => {
    const { doc, win, links } = page(["https://site/riverside/assets/index-old.css"]);
    loadTheBuild(service(), async () => [], doc, win);
    const own = (doc as unknown as { own: { removed: boolean }[] }).own;
    expect(own[0]!.removed).toBe(false); // styled by the old one until the new one arrives
    links()[0]!.listeners.load!();
    expect(own[0]!.removed).toBe(true);
  });

  it("never starts a second copy of the app because a stylesheet failed: the stylesheet is tried once more, then the page keeps its own", async () => {
    // review 2, finding 1: a script already put in the page still runs when it is taken out again, so a stylesheet's
    // failure must never bring another build's script
    vi.useFakeTimers();
    try {
      const { doc, win, scripts, links, boot: chosen } = page(["https://site/riverside/assets/index-old.css"]);
      loadTheBuild(service(), async () => [baked()], doc, win);
      links()[0]!.listeners.error!(); // 503 from the service for the stylesheet
      scripts()[0]!.listeners.load!(); // the script itself came
      await vi.advanceTimersByTimeAsync(5000);
      expect(links().length).toBe(2); // the same stylesheet, once more
      expect(links()[1]!.href).toBe(`${SERVICE}/riverside/new/assets/index.css`);
      links()[1]!.listeners.error!();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(scripts().length).toBe(1); // one script, ever
      expect(scripts()[0]!.removed).toBe(false);
      expect(links().length).toBe(2);
      expect((doc as unknown as { own: { removed: boolean }[] }).own[0]!.removed).toBe(false); // the page's own stylesheet stays
      expect(chosen()?.source).toBe("service");
      expect(chosen()?.notes).toEqual(["service: the stylesheet assets/index.css did not load, twice; the page keeps its own"]);
    } finally { vi.useRealTimers(); }
  });

  it("falls to the next build when the script fails its integrity or is not there (it will never run), taking back what it added", async () => {
    const { doc, win, made, scripts, boot: chosen, boots } = page();
    loadTheBuild(service(), async () => [baked()], doc, win);
    scripts()[0]!.listeners.error!();
    scripts()[0]!.listeners.error!(); // again changes nothing more
    await settle();
    expect(made.slice(0, 2).every((e) => e.removed)).toBe(true);
    expect(made.slice(2).map((e) => e.href ?? e.src)).toEqual(["https://site/riverside/assets/index.css", "https://site/riverside/assets/index-baked.js"]);
    expect(chosen()?.source).toBe("baked");
    expect(chosen()?.notes).toEqual(["service: assets/index-new.js did not load"]);
    expect(boots()?.map((b) => b.source)).toEqual(["service", "baked"]); // both are there for a script to find its own by
  });

  it("falls to the next build when the script has not come in time, and not after it has", async () => {
    // review 2, finding 4: the pointer answered, then the script stalls; the late one may still run, which the app's
    // own start guard handles (05-start-the-app.ts)
    vi.useFakeTimers();
    try {
      const slow = page();
      loadTheBuild(service(), async () => [baked()], slow.doc, slow.win);
      await vi.advanceTimersByTimeAsync(SCRIPT_WAIT_MS + 10);
      expect(slow.scripts().map((e) => e.src)).toEqual([`${SERVICE}/riverside/new/assets/index-new.js`, "https://site/riverside/assets/index-baked.js"]);
      expect(slow.boot()?.notes).toEqual([`service: assets/index-new.js had not loaded in ${SCRIPT_WAIT_MS / 1000} s`]);
      await vi.advanceTimersByTimeAsync(10 * SCRIPT_WAIT_MS); // the last source is never given up on
      expect(slow.scripts().length).toBe(2);

      const fast = page();
      loadTheBuild(service(), async () => [baked()], fast.doc, fast.win);
      fast.scripts()[0]!.listeners.load!();
      await vi.advanceTimersByTimeAsync(10 * SCRIPT_WAIT_MS);
      expect(fast.scripts().length).toBe(1);
    } finally { vi.useRealTimers(); }
  });

  it("never leaves a late script to start the app unstyled: a build given up for being slow keeps its stylesheet until another build's is in", async () => {
    // review 3, N2: Exit 12N just after a deploy, a page cached from before it, a slow phone. The new build's stylesheet
    // came and took the place of the page's own; its script has not come in 12 s; the old build's files are gone.
    vi.useFakeTimers();
    try {
      const { doc, win, scripts, links } = page(["https://site/riverside/assets/index.css"]);
      const own = (doc as unknown as { own: { removed: boolean }[] }).own;
      loadTheBuild(service(), async () => [baked()], doc, win);
      links()[0]!.listeners.load!(); // the new build's stylesheet is in
      expect(own[0]!.removed).toBe(true);
      await vi.advanceTimersByTimeAsync(SCRIPT_WAIT_MS + 10); // its script has not come: the page's own build is tried
      expect(scripts().length).toBe(2);
      expect(links()[0]!.removed).toBe(false); // the stylesheet that is in stays: the slow script may yet run
      expect(links()[1]!.href).toBe("https://site/riverside/assets/index.css");
      links()[1]!.listeners.error!(); // deleted by the deploy
      await vi.advanceTimersByTimeAsync(5000);
      links()[2]!.listeners.error!();
      scripts()[1]!.listeners.error!(); // and so is its script
      await vi.advanceTimersByTimeAsync(60_000);
      expect(links()[0]!.removed).toBe(false); // the new build's script, when it comes, starts an app that has its stylesheet
    } finally { vi.useRealTimers(); }
  });

  it("marks a build it gave up for being slow, and when no build is left starts whichever copy of the app waits", async () => {
    // review 3, N4: the late script of a build given up waits for the loader's next build (20-show-the-ground/13-know-the-build.ts)
    vi.useFakeTimers();
    try {
      const { doc, win, scripts, boots } = page();
      const w = win as unknown as { __exit12nNoMore?: boolean; __exit12nWaiting?: (() => void)[] };
      loadTheBuild(service(), async () => [baked()], doc, win);
      await vi.advanceTimersByTimeAsync(SCRIPT_WAIT_MS + 10);
      expect(boots()?.map((b) => !!b.givenUp)).toEqual([true, false]);
      let started = 0;
      w.__exit12nWaiting = [() => { started++; }]; // the slow build's script came, and waits
      expect(w.__exit12nNoMore).toBeUndefined();
      scripts()[1]!.listeners.error!(); // the site's copy is not there
      await vi.advanceTimersByTimeAsync(10);
      expect([w.__exit12nNoMore, started, w.__exit12nWaiting.length]).toEqual([true, 1, 0]);
      expect(boots()?.[1]!.givenUp).toBeUndefined(); // a build that failed is not one that may yet come
    } finally { vi.useRealTimers(); }
  });

  it("lets the next build's stylesheet take the place of a slow build's once it is in, so two builds' styles never mix", async () => {
    // Riverside: the service's build was slow, the site's copy is there
    vi.useFakeTimers();
    try {
      const { doc, win, links } = page();
      loadTheBuild(service(), async () => [baked()], doc, win);
      links()[0]!.listeners.load!();
      await vi.advanceTimersByTimeAsync(SCRIPT_WAIT_MS + 10);
      expect(links().map((l) => l.removed)).toEqual([false, false]); // the site's copy's stylesheet is asked for; the slow build's still styles the page
      links()[1]!.listeners.load!();
      expect(links().map((l) => l.removed)).toEqual([true, false]);
    } finally { vi.useRealTimers(); }
  });

  describe("with the app (20-show-the-ground/13-know-the-build.ts)", () => {
    // review 4: the reviewer's two cases, the loader and the app's start together
    type Sheets = { __exit12nSheets?: HTMLElement[] };
    const SITE = "https://site/riverside/";
    const withCss = (b: Boot, css: string): Boot => ({ ...b, info: { ...b.info, css: [css], integrity: { ...b.info.integrity, [css]: SRI } } });

    it("leaves one build's stylesheet after a stalled service comes back: the service's late stylesheet does not land on top of the page's own", async () => {
      // the service's script and stylesheet were both pending at 12 s; the next build's stylesheet is the page's own tag
      vi.useFakeTimers();
      try {
        const p = page([SITE + "assets/index.css"]);
        const own = (p.doc as unknown as { own: { removed: boolean }[] }).own;
        const site = baked();
        loadTheBuild(service(), async () => [site], p.doc, p.win);
        await vi.advanceTimersByTimeAsync(SCRIPT_WAIT_MS + 10);
        expect(p.links().length).toBe(1); // the site's copy asks for no stylesheet: the page's own tag is it
        let ran = 0;
        startOnce(p.win as unknown as Starts, () => { ran++; wearItsOwnStyle(site, p.doc, p.win as unknown as Sheets); }, site);
        expect(ran).toBe(1);
        expect(p.links()[0]!.removed).toBe(true); // the app has its own (the page's own tag): the slow build's pending one goes
        p.links()[0]!.sheet = {}; p.links()[0]!.listeners.load!(); // and if the browser brings it in all the same, it changes nothing
        expect(own[0]!.removed).toBe(false);

        const late = page([SITE + "assets/index.css"]); // the same, but nobody took the pending one out: the loader's own handler does, once an app of another build runs
        loadTheBuild(service(), async () => [site], late.doc, late.win);
        await vi.advanceTimersByTimeAsync(SCRIPT_WAIT_MS + 10);
        startOnce(late.win as unknown as Starts, () => {}, late.boot());
        late.links()[0]!.sheet = {}; late.links()[0]!.listeners.load!();
        expect(late.links()[0]!.removed).toBe(true);
      } finally { vi.useRealTimers(); }
    });

    it("stops going on to further builds once an app has started: nothing more is downloaded and the running app keeps its stylesheet", async () => {
      // three slow sources: the service's late copy starts after its wait, then the loader's timer for the second fires
      vi.useFakeTimers();
      try {
        const p = page([SITE + "assets/index.css"]);
        const svc = withCss(service(), "assets/new.css"), pages = withCss(boot("pages", "pages", SITE), "assets/pages.css");
        loadTheBuild(svc, async () => [pages, baked()], p.doc, p.win);
        p.links()[0]!.sheet = {}; p.links()[0]!.listeners.load!(); // the service's stylesheet is in: the page's own goes
        await vi.advanceTimersByTimeAsync(SCRIPT_WAIT_MS + 10); // its script is slow: the site's build.json's build is tried
        expect(p.scripts().length).toBe(2);
        let ran = 0;
        startOnce(p.win as unknown as Starts, () => { ran++; wearItsOwnStyle(p.boots()![0], p.doc, p.win as unknown as Sheets); }, p.boots()![0]); // the service's script came, and waits
        await vi.advanceTimersByTimeAsync(LATE_WAIT_MS + 10); // the second is slow too: the service's copy starts
        expect(ran).toBe(1);
        expect(p.boot()?.source).toBe("service");
        await vi.advanceTimersByTimeAsync(2 * SCRIPT_WAIT_MS); // the loader's timer for the second build fires, after the app started
        expect(p.scripts().length).toBe(2); // no third script
        expect(p.boot()?.source).toBe("service"); // the build that runs is still the one the page says runs
        expect(p.links()[0]!.removed).toBe(false); // and it keeps its stylesheet
        p.scripts()[1]!.listeners.error!(); // nor does a failure of the build that was not needed start anything
        await vi.advanceTimersByTimeAsync(10);
        expect(p.scripts().length).toBe(2);
      } finally { vi.useRealTimers(); }
    });
  });

  it("waits for the page to be parsed before the script goes in (the app looks for the page's own elements at once)", () => {
    // review 2, finding 17
    const { doc, win, scripts, links, parsed } = page([], "loading");
    loadTheBuild(service(), async () => [], doc, win);
    expect(links().length).toBe(1); // the stylesheet need not wait
    expect(scripts().length).toBe(0);
    parsed();
    expect(scripts().length).toBe(1);
  });
});
