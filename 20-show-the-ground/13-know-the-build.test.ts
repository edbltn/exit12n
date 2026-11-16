import { describe, expect, it } from "vitest";
import type { Boot } from "../03-load-the-build";
import { bootOf, giveWay, startOnce, wearItsOwnStyle, type Starts } from "./13-know-the-build";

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

  it("lets the next copy start when the first could not show the ground, whichever came first: the failure or the copy", () => {
    // review 3, N4: a late script from the slow service runs first and its data never comes; the site's copy is healthy
    const service = boot("service", "https://builds.example/riverside/new/", "new"), site = boot("baked", "https://site/riverside/", "old");
    const w: Starts = {};
    const ran: string[] = [];
    startOnce(w, () => { ran.push("service"); }, service);
    startOnce(w, () => { ran.push("site"); }, site); // the site's copy came while the first was still trying: it waits
    expect(ran).toEqual(["service"]);
    expect(giveWay(w)).toBe(true); // the first failed before the ground showed
    expect(ran).toEqual(["service", "site"]);
    expect(w.__exit12nBoot).toBe(site);
    expect(startOnce(w, () => { ran.push("third"); }, undefined)).toBe(false); // and it is again the only one

    const later: Starts = {};
    startOnce(later, () => { ran.push("a"); }, service);
    expect(giveWay(later)).toBe(false); // nobody waiting yet
    expect(startOnce(later, () => { ran.push("b"); }, site)).toBe(true); // the copy that comes afterwards starts
    expect(ran.slice(-2)).toEqual(["a", "b"]);
  });

  it("knows its own build by its own address, whatever the loader chose last", () => {
    const service = boot("service", "https://builds.example/riverside/new/", "new"), site = boot("baked", "https://site/riverside/", "old");
    const w = { __exit12nBoot: site, __exit12nBoots: [service, site] }; // the loader gave the service's up and went on to the site's
    expect(bootOf("https://builds.example/riverside/new/assets/index-new.js", w)).toBe(service); // the late one is still the service's build
    expect(bootOf("https://site/riverside/assets/index-old.js", w)).toBe(site);
    expect(bootOf("https://site/riverside/assets/index-old.js", { __exit12nBoot: site })).toBe(site); // a page whose loader is older says only what it chose last
    expect(bootOf("file:///a/test.ts", {})).toBeUndefined(); // run from source
  });

  it("wears its own build's stylesheet, whatever the loader left in the page: none, or another build's", () => {
    // review 3, N2: the app that runs settles the styles, since only it knows which build's script came first
    const css = (b: Boot) => ({ ...b, info: { ...b.info, css: ["assets/index.css"], integrity: { "assets/index.css": "sha384-x" } } });
    const service = css(boot("service", "https://builds.example/riverside/new/", "new")), site = css(boot("baked", "https://site/riverside/", "old"));
    type Link = { href: string; rel: string; attrs: Record<string, string>; removed: boolean; remove(): void; setAttribute(k: string, v: string): void };
    const link = (href = ""): Link => ({ href, rel: "stylesheet", attrs: {}, removed: false, remove() { this.removed = true; }, setAttribute(k, v) { this.attrs[k] = v; } });
    const page = (inPage: Link[]) => {
      const added: Link[] = [];
      const doc = { querySelectorAll: () => [...inPage, ...added].filter((l) => !l.removed), createElement: () => link(), head: { append: (l: Link) => { added.push(l); } } };
      return { doc: doc as unknown as Parameters<typeof wearItsOwnStyle>[1], added };
    };
    const bare = page([]); // the slow build's stylesheet was taken out, and nothing came in its place
    wearItsOwnStyle(service, bare.doc, {});
    expect(bare.added.map((l) => [l.href, l.attrs.integrity, l.attrs.crossorigin])).toEqual([["https://builds.example/riverside/new/assets/index.css", "sha384-x", "anonymous"]]);

    const others = link("https://site/riverside/assets/index.css"), mine = link("https://builds.example/riverside/new/assets/index.css");
    const mixed = page([mine, others]);
    wearItsOwnStyle(service, mixed.doc, { __exit12nSheets: [others as unknown as HTMLElement] }); // the site's copy was given up; its stylesheet stayed
    expect([mine.removed, others.removed, mixed.added.length]).toEqual([false, true, 0]);

    const dev = page([]);
    wearItsOwnStyle(undefined, dev.doc, {}); // run from source: the page's own tags are all there is
    expect(dev.added).toEqual([]);
    expect(site.info.css).toEqual(["assets/index.css"]);
  });

  it("leaves the build that is running where a check can read it", () => {
    const service = boot("service", "https://builds.example/riverside/new/", "new"), site = boot("baked", "https://site/riverside/", "old");
    const w: Starts = { __exit12nBoot: site };
    startOnce(w, () => {}, service); // the service's script ran first, after the loader had moved on
    expect(w.__exit12nBoot).toBe(service);
  });
});
