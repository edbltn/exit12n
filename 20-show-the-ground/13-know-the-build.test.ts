import { describe, expect, it } from "vitest";
import type { Boot } from "../03-load-the-build";
import { LATE_WAIT_MS, bootOf, startOnce, wearItsOwnStyle, type Starts } from "./13-know-the-build";

const boot = (source: Boot["source"], root: string, build: string): Boot => ({ source, root, info: { build, entry: `assets/index-${build}.js`, css: [], integrity: {} }, pointer: null, config: {} as Boot["config"], notes: [] });

describe("the app, loaded twice", () => {
  // review 2, findings 1 and 4: a slow first script and the loader's next one may both arrive
  it("starts once: the first copy to run is the app, any other stops", () => {
    const w: Starts = {};
    const ran: string[] = [];
    expect(startOnce(w, () => { ran.push("first"); }, undefined)).toBe(true);
    expect(startOnce(w, () => { ran.push("second"); }, undefined)).toBe(false);
    expect(startOnce(w, () => { ran.push("third"); }, undefined)).toBe(false);
    expect(ran).toEqual(["first"]);
  });

  it("does not let a build the loader gave up for being slow start ahead of the build the loader went on to; it starts if that one cannot, or does not come", () => {
    // review 3, N4: the late script of a slow service used to run first and, its data never coming, shut the healthy
    // site's copy out. Tearing a half-started app down is not something a page can do cleanly, so the late one waits.
    const builds = () => ({ service: { ...boot("service", "https://builds.example/riverside/new/", "new"), givenUp: true }, site: boot("baked", "https://site/riverside/", "old") });
    const page = () => { const b = builds(); const ran: string[] = []; const timers: (() => void)[] = [];
      return { ...b, ran, w: { __exit12nBoot: b.site } as Starts, late: () => timers.forEach((f) => f()), later: (f: () => void, ms: number) => { expect(ms).toBe(LATE_WAIT_MS); timers.push(f); } }; };

    const came = page(); // the site's copy comes: it is the app, and the late one never starts
    expect(startOnce(came.w, () => { came.ran.push("service"); }, came.service, came.later)).toBe(false);
    expect(startOnce(came.w, () => { came.ran.push("site"); }, came.site, came.later)).toBe(true);
    came.late();
    expect(came.ran).toEqual(["site"]);
    expect(came.w.__exit12nBoot).toBe(came.site);

    const failed = page(); // the site's copy's script is not there: the loader has no build left and says so
    startOnce(failed.w, () => { failed.ran.push("service"); }, failed.service, failed.later);
    failed.w.__exit12nNoMore = true;
    for (const f of failed.w.__exit12nWaiting!.splice(0)) f(); // (what 03-load-the-build.ts does then)
    expect(failed.ran).toEqual(["service"]);
    expect(failed.w.__exit12nBoot).toBe(failed.service);
    failed.late();
    expect(failed.ran).toEqual(["service"]); // once

    const stalled = page(); // the site's copy never comes and never fails
    startOnce(stalled.w, () => { stalled.ran.push("service"); }, stalled.service, stalled.later);
    expect(stalled.ran).toEqual([]);
    stalled.late();
    expect(stalled.ran).toEqual(["service"]);

    const after = page(); // the late script comes after the loader ran out of builds: nothing to wait for
    after.w.__exit12nNoMore = true;
    expect(startOnce(after.w, () => { after.ran.push("service"); }, after.service, after.later)).toBe(true);
  });

  it("knows its own build by its own address, whatever the loader chose last", () => {
    const service = boot("service", "https://builds.example/riverside/new/", "new"), site = boot("baked", "https://site/riverside/", "old");
    const w = { __exit12nBoot: site, __exit12nBoots: [service, site] }; // the loader gave the service's up and went on to the site's
    expect(bootOf("https://builds.example/riverside/new/assets/index-new.js", w)).toBe(service); // the late one is still the service's build
    expect(bootOf("https://site/riverside/assets/index-old.js", w)).toBe(site);
    expect(bootOf("https://site/riverside/assets/index-old.js", { __exit12nBoot: site })).toBe(site); // a page whose loader is older says only what it chose last
    expect(bootOf("file:///a/test.ts", {})).toBeUndefined(); // run from source
  });

  describe("the page's stylesheet, settled by the app that runs (only it knows which build's script came first)", () => {
    // review 3, N2
    const css = (b: Boot) => ({ ...b, info: { ...b.info, css: ["assets/index.css"], integrity: { "assets/index.css": "sha384-x" } } });
    const service = css(boot("service", "https://builds.example/riverside/new/", "new"));
    type Link = { href: string; rel: string; sheet: object | null; attrs: Record<string, string>; removed: boolean; remove(): void; setAttribute(k: string, v: string): void };
    const link = (href = "", loaded = false): Link => ({ href, rel: "stylesheet", sheet: loaded ? {} : null, attrs: {}, removed: false, remove() { this.removed = true; }, setAttribute(k, v) { this.attrs[k] = v; } });
    const page = (own: Link[]) => {
      const added: Link[] = [];
      const doc = { querySelectorAll: () => own.filter((l) => !l.removed), createElement: () => link(), head: { append: (l: Link) => { added.push(l); } } };
      return { doc: doc as unknown as Parameters<typeof wearItsOwnStyle>[1], added };
    };
    const kept = (...links: Link[]) => ({ __exit12nSheets: links as unknown as HTMLElement[] });
    const MINE = "https://builds.example/riverside/new/assets/index.css", SITES = "https://site/riverside/assets/index.css";

    it("asks for its own where the page has no build's stylesheet at all", () => {
      const bare = page([]), w = kept();
      wearItsOwnStyle(service, bare.doc, w);
      expect(bare.added.map((l) => [l.href, l.attrs.integrity, l.attrs.crossorigin])).toEqual([[MINE, "sha384-x", "anonymous"]]);
      expect(w.__exit12nSheets.length).toBe(1); // and the loader knows it is there
    });

    it("takes out another build's stylesheet the loader put in beside its own, and the page's own once its own is in", () => {
      const mine = link(MINE, true), others = link(SITES), own = link(SITES, true);
      const mixed = page([own]), w = kept(mine, others);
      wearItsOwnStyle(service, mixed.doc, w); // the slow build's script ran after all; the loader had gone on to the site's copy
      expect([mine.removed, others.removed, own.removed, mixed.added.length]).toEqual([false, true, true, 0]);
      expect(w.__exit12nSheets).toEqual([mine]);
      const loading = link(MINE, false), stillOwn = link(SITES, true);
      wearItsOwnStyle(service, page([stillOwn]).doc, kept(loading)); // its own has not come yet: the page stays styled meanwhile
      expect(stillOwn.removed).toBe(false);
    });

    it("counts the tag the page was published with as its own, where it is: a slow build's pending stylesheet beside it goes", () => {
      // review 4, finding 1: the site's copy runs, and its stylesheet is no link the loader made
      const site = css(boot("baked", "https://site/riverside/", "old"));
      const own = link(SITES, true), pending = link(MINE, false), w = kept(pending);
      const p = page([own]);
      wearItsOwnStyle(site, p.doc, w);
      expect([own.removed, pending.removed, p.added.length, w.__exit12nSheets.length]).toEqual([false, true, 0, 0]);
    });

    it("leaves the page as it is where its own stylesheet failed and the page kept another: it never asks a third time", () => {
      // the loader's rule (a stylesheet that failed twice changes nothing), and what check 79 counts
      const own = link(SITES, true), kept1 = page([own]);
      wearItsOwnStyle(service, kept1.doc, kept());
      expect([own.removed, kept1.added.length]).toEqual([false, 0]);
      const theirs = link(SITES, true), kept2 = page([]);
      wearItsOwnStyle(service, kept2.doc, kept(theirs)); // styled by the build the loader went on to: not bare, not mixed
      expect([theirs.removed, kept2.added.length]).toEqual([false, 0]);
      const dev = page([]);
      wearItsOwnStyle(undefined, dev.doc, kept()); // run from source
      expect(dev.added).toEqual([]);
    });
  });

  it("leaves the build that is running where a check can read it", () => {
    const service = boot("service", "https://builds.example/riverside/new/", "new"), site = boot("baked", "https://site/riverside/", "old");
    const w: Starts = { __exit12nBoot: site };
    startOnce(w, () => {}, service); // the service's script ran first, after the loader had moved on
    expect(w.__exit12nBoot).toBe(service);
  });
});
