import { describe, expect, it } from "vitest";
import type { Boot } from "../03-load-the-build";
import { bootOf, startOnce } from "./13-know-the-build";

const boot = (source: Boot["source"], root: string, build: string): Boot => ({ source, root, info: { build, entry: `assets/index-${build}.js`, css: [], integrity: {} }, pointer: null, config: {} as Boot["config"], notes: [] });

describe("the app, loaded twice", () => {
  // review 2, findings 1 and 4: a slow first script and the loader's next one may both arrive
  it("starts once: the first copy to run is the app, any other stops", () => {
    const w: { __exit12nStarted?: boolean; __exit12nBoot?: Boot } = {};
    expect(startOnce(w, undefined)).toBe(true);
    expect(startOnce(w, undefined)).toBe(false);
    expect(startOnce(w, undefined)).toBe(false);
  });

  it("knows its own build by its own address, whatever the loader chose last", () => {
    const service = boot("service", "https://builds.example/riverside/new/", "new"), site = boot("baked", "https://site/riverside/", "old");
    const w = { __exit12nBoot: site, __exit12nBoots: [service, site] }; // the loader gave the service's up and went on to the site's
    expect(bootOf("https://builds.example/riverside/new/assets/index-new.js", w)).toBe(service); // the late one is still the service's build
    expect(bootOf("https://site/riverside/assets/index-old.js", w)).toBe(site);
    expect(bootOf("https://site/riverside/assets/index-old.js", { __exit12nBoot: site })).toBe(site); // a page whose loader is older says only what it chose last
    expect(bootOf("file:///a/test.ts", {})).toBeUndefined(); // run from source
  });

  it("leaves the build that is running where a check can read it", () => {
    const service = boot("service", "https://builds.example/riverside/new/", "new"), site = boot("baked", "https://site/riverside/", "old");
    const w: { __exit12nStarted?: boolean; __exit12nBoot?: Boot } = { __exit12nBoot: site };
    startOnce(w, service); // the service's script ran first, after the loader had moved on
    expect(w.__exit12nBoot).toBe(service);
  });
});
