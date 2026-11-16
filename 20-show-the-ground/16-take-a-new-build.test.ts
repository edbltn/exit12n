import { describe, expect, it } from "vitest";
import { NewBuilds, safeToReload, takeTheResume, typingSomewhere, usableStorage, type Latest } from "./16-take-a-new-build";

function memory(): Storage {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } as Storage;
}

function page(running: { clientBuild: string; key: string | null }, session: Storage | null = memory()) {
  const said: string[] = [];
  const did: string[] = [];
  const world = { latest: null as Latest | null, safe: true, fails: false };
  const builds = new NewBuilds({
    running: { ...running, label: running.key?.startsWith("r") ? `${running.clientBuild}, release ${running.key.slice(1)}` : running.clientBuild },
    latest: async () => { if (world.fails) throw new Error("no connection"); return world.latest; },
    safe: () => world.safe, keep: () => { did.push("keep"); }, reload: () => { did.push("reload"); }, say: (l) => { said.push(l); }, session,
  });
  return { builds, said, did, world, session };
}
const release = (seq: number, clientBuild: string): Latest => ({ key: `r${seq}`, clientBuild, label: `${clientBuild}, release ${seq}` });

describe("taking a new build", () => {
  it("does nothing while the live release is the one running, or there is no word", async () => {
    const { builds, said, did, world } = page({ clientBuild: "A", key: "r5" });
    world.latest = release(5, "A");
    expect(await builds.check()).toBe("same");
    world.fails = true;
    expect(await builds.check()).toBe("nothing");
    expect([said, did]).toEqual([[], []]);
  });

  it("says one quiet line, and does not reload, for a release that changed only the API", async () => {
    const { builds, said, did, world } = page({ clientBuild: "A", key: "r5" });
    world.latest = release(6, "A");
    expect(await builds.check()).toBe("said");
    expect(await builds.check()).toBe("same");
    expect(said).toEqual(["Updated: build A, release 6"]);
    expect(did).toEqual([]);
  });

  it("reloads for a new page at a safe moment, keeping the camera first, and says so after", async () => {
    const session = memory();
    const before = page({ clientBuild: "A", key: "r5" }, session);
    before.world.latest = release(6, "B");
    expect(await before.builds.check()).toBe("reloading");
    expect(before.did).toEqual(["keep", "reload"]);
    const after = page({ clientBuild: "B", key: "r6" }, session); // the page after the reload
    after.builds.started();
    expect(after.said).toEqual(["Updated: build B, release 6"]);
    after.world.latest = release(6, "B");
    expect(await after.builds.check()).toBe("same");
    after.builds.started(); // only once
    expect(after.said.length).toBe(1);
  });

  it("waits while something is in progress, and goes the moment it is safe", async () => {
    const { builds, did, world } = page({ clientBuild: "A", key: "r5" });
    world.safe = false;
    world.latest = release(6, "B");
    expect(await builds.check()).toBe("waiting");
    expect(builds.settle()).toBe("waiting");
    expect(await builds.check()).toBe("waiting");
    expect(did).toEqual([]);
    world.safe = true;
    expect(builds.settle()).toBe("reloading");
    expect(did).toEqual(["keep", "reload"]);
    expect(builds.settle()).toBe("same"); // once
  });

  it("never reloads twice for one release: still not it after the reload, it says both names and stops", async () => {
    const session = memory();
    const before = page({ clientBuild: "A", key: "r5" }, session);
    before.world.latest = release(6, "B");
    await before.builds.check();
    const after = page({ clientBuild: "A", key: null }, session); // the reload got the site's copy of the old build again
    after.builds.started();
    after.world.latest = release(6, "B");
    expect(await after.builds.check()).toBe("stuck");
    expect(await after.builds.check()).toBe("stuck");
    expect(after.did).toEqual([]);
    expect(after.said).toEqual(["Build B, release 6 is out, but this page still runs A. Close it and open it again to take the new one."]);
    after.world.latest = release(7, "C"); // a later release is a new try
    expect(await after.builds.check()).toBe("reloading");
  });

  it("takes the pointer's build when the page loaded the site's older copy, and stays quiet when the copy is the same build", async () => {
    const old = page({ clientBuild: "A", key: null });
    old.world.latest = release(6, "B");
    expect(await old.builds.check()).toBe("reloading");
    const same = page({ clientBuild: "B", key: null });
    same.world.latest = release(6, "B");
    expect(await same.builds.check()).toBe("same");
    expect(same.said).toEqual([]);
    same.world.latest = release(7, "B"); // and hears of the API's next release like any page
    expect(await same.builds.check()).toBe("said");
  });

  it("works where there is no fast lane: the site's build.json names the build (Exit 12N)", async () => {
    const { builds, did, world } = page({ clientBuild: "A", key: "A" });
    world.latest = { key: "A", clientBuild: "A", label: "A" };
    expect(await builds.check()).toBe("same");
    world.latest = { key: "B", clientBuild: "B", label: "B" };
    expect(await builds.check()).toBe("reloading");
    expect(did).toEqual(["keep", "reload"]);
  });

  it("never reloads itself where the browser keeps nothing between loads: it says the line, once", async () => {
    // review 2, finding 3: with storage blocked a page cannot remember the reload it just did, so every load would reload again
    for (let load = 0; load < 5; load++) { // five loads in a row, each landing on the older copy again
      const { builds, did, said, world } = page({ clientBuild: "A", key: null }, null);
      builds.started();
      world.latest = release(6, "B");
      expect(await builds.check()).toBe("stuck");
      expect(await builds.check()).toBe("stuck");
      expect(builds.settle()).toBe("same");
      expect(did).toEqual([]);
      expect(said).toEqual(["Build B, release 6 is out. Reload the page to take it."]);
    }
  });

  it("counts storage that throws, or that does not keep what it is given, as none", () => {
    const throws = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceededError"); }, removeItem: () => {} } as unknown as Storage;
    const forgets = { getItem: () => null, setItem: () => {}, removeItem: () => {} } as unknown as Storage;
    expect(usableStorage(() => throws)).toBeNull();
    expect(usableStorage(() => forgets)).toBeNull();
    expect(usableStorage(() => { throw new Error("SecurityError: the operation is insecure"); })).toBeNull();
    const good = memory();
    expect(usableStorage(() => good)).toBe(good);
  });
});

describe("a release whose page is the same, file for file", () => {
  it("does not reload, whatever its build is called, and the page is level with it", async () => {
    const said: string[] = [], did: string[] = [], levelled: Latest[] = [];
    const world = { latest: null as Latest | null };
    const builds = new NewBuilds({ running: { clientBuild: "A", key: "r5", label: "A, release 5", content: "c".repeat(64) }, latest: async () => world.latest, safe: () => true,
      keep: () => { did.push("keep"); }, reload: () => { did.push("reload"); }, say: (l) => { said.push(l); }, session: memory(), level: (l) => { levelled.push(l); } });
    world.latest = { key: "r6", clientBuild: "B", label: "B, release 6", content: "c".repeat(64), seq: 6 }; // a new commit, the API's fix only
    expect(await builds.check()).toBe("said");
    expect([said, did]).toEqual([["Updated: build B, release 6"], []]);
    expect(levelled.map((l) => [l.clientBuild, l.seq])).toEqual([["B", 6]]);
    world.latest = { key: "r7", clientBuild: "C", label: "C, release 7", content: "d".repeat(64), seq: 7 }; // now the page changed too
    expect(await builds.check()).toBe("reloading");
  });
});

describe("where there is no fast lane (Exit 12N)", () => {
  it("does not reload for a deploy that changed only the API: the site's build.json names another build with the same content", async () => {
    // review 2, finding 11: every merge to main is a new build name; the page reloads only when its files changed
    const said: string[] = [], did: string[] = [];
    const world = { latest: null as Latest | null };
    const builds = new NewBuilds({ running: { clientBuild: "A", key: "A", label: "A", content: "c".repeat(64) }, latest: async () => world.latest, safe: () => true,
      keep: () => { did.push("keep"); }, reload: () => { did.push("reload"); }, say: (l) => { said.push(l); }, session: memory() });
    world.latest = { key: "B", clientBuild: "B", label: "B", content: "c".repeat(64) };
    expect(await builds.check()).toBe("said");
    expect([said, did]).toEqual([["Updated: build B"], []]);
    world.latest = { key: "C", clientBuild: "C", label: "C", content: "d".repeat(64) };
    expect(await builds.check()).toBe("reloading");
  });
});

describe("what is put back after the reload", () => {
  it("is read once, and only when it is whole", () => {
    const session = memory();
    session.setItem("exit12n.update.resume", JSON.stringify({ x: 12, y: -7, headingDeg: 209, distance: 320, selected: "p3" }));
    expect(takeTheResume(session)).toEqual({ x: 12, y: -7, headingDeg: 209, distance: 320, selected: "p3" });
    expect(takeTheResume(session)).toBeNull();
    session.setItem("exit12n.update.resume", JSON.stringify({ x: "12", y: null }));
    expect(takeTheResume(session)).toBeNull();
    session.setItem("exit12n.update.resume", "{not json");
    expect(takeTheResume(session)).toBeNull();
    expect(takeTheResume(null)).toBeNull();
  });
});

describe("whether someone is typing", () => {
  const field = (tagName: string, type: string | null, over: object = {}) => ({ tagName, getAttribute: (k: string) => (k === "type" ? type : null), value: "", defaultValue: "", offsetParent: {}, ...over });
  const doc = (active: object | null, fields: object[] = []) => ({ activeElement: active, querySelectorAll: () => fields }) as unknown as Document;
  it("is a text field with the cursor in it, or with words in it, never a tick box or a slider that kept the focus", () => {
    expect(typingSomewhere(doc(field("INPUT", "text")))).toBe(true);
    expect(typingSomewhere(doc(field("INPUT", null)))).toBe(true);
    expect(typingSomewhere(doc(field("TEXTAREA", null)))).toBe(true);
    expect(typingSomewhere(doc(field("INPUT", "checkbox")))).toBe(false); // from the review: a ticked layer must not hold a new build off for ever
    expect(typingSomewhere(doc(field("INPUT", "range")))).toBe(false);
    expect(typingSomewhere(doc(field("BUTTON", null)))).toBe(false);
    expect(typingSomewhere(doc(null, [field("INPUT", "text", { value: "a note half written" })]))).toBe(true);
    expect(typingSomewhere(doc(null, [field("INPUT", "checkbox", { value: "on", defaultValue: "" }), field("INPUT", "text", { value: "x", offsetParent: null })]))).toBe(false);
  });
});

describe("a safe moment to reload", () => {
  // review 2, finding 2: a reload must never land under a visitor's work
  const calm = { atRest: true, typing: false, fingerDown: false, msSinceTouch: 60_000, hidden: false, msSinceShown: 60_000, pickerOpen: false };
  it("is a page on screen, at rest, a few seconds after the last touch", () => {
    expect(safeToReload(calm)).toBe(true);
    expect(safeToReload({ ...calm, msSinceTouch: 1000 })).toBe(false);
    expect(safeToReload({ ...calm, fingerDown: true })).toBe(false);
    expect(safeToReload({ ...calm, typing: true })).toBe(false);
    expect(safeToReload({ ...calm, atRest: false })).toBe(false); // a save or a photo on its way, something being drawn, the voice busy
  });
  it("is never a hidden page: the visitor may be in the camera, or choosing a photo", () => {
    expect(safeToReload({ ...calm, hidden: true })).toBe(false);
    expect(safeToReload({ ...calm, hidden: true, msSinceTouch: 3_600_000 })).toBe(false);
  });
  it("is not the moment a visitor comes back to the page, nor while a file or camera picker is open", () => {
    expect(safeToReload({ ...calm, msSinceShown: 500 })).toBe(false); // back from the camera: the photo is about to be sent
    expect(safeToReload({ ...calm, pickerOpen: true })).toBe(false);
  });
});
