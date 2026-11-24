import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { dispatcherSource, mapAddressFor } from "./10-find-the-old-link";

const at = (search = "", hash = "", pathname = "/") => mapAddressFor(pathname, search, hash, "/map/");

describe("an address people hold from before the front page", () => {
  it("every address the share code makes goes to the map with its query and hash exactly as they were", () => {
    const held = [
      "?p=9182b5cc-add-bike-lane", "?p=9182b5cc", "?j=9182b5cc.7ca531b5", "?panel=top", "?panel=top&phase=1", "?panel=mine", "?panel=menu",
      "?view=ramp", "?view=park&pitch=18", "?distance=300", "?name=Eric", "?marker=camera&figure=before",
      "?phaseVotes=exact&ghosts=always&phases=pool", "?device=phone-a", "?perf=1", "?profile=1", "?tiling=plain", "?fxms=300",
      "?p=9182b5cc-add-bike-lane&view=top&utm_source=slack", "?mode=vote",
    ];
    for (const q of held) expect(at(q), q).toBe(`/map/${q}`);
  });
  it("the sign-in round trip's hashes survive, with a query or without", () => {
    expect(at("", "#signed-in")).toBe("/map/#signed-in");
    expect(at("", "#sign-in-failed")).toBe("/map/#sign-in-failed");
    expect(at("?p=9182b5cc-add-bike-lane", "#sign-in-failed")).toBe("/map/?p=9182b5cc-add-bike-lane#sign-in-failed");
  });
  it("any other path (the old 404 page served the app there) goes the same way when it carries an app address", () => {
    expect(at("?p=9182b5cc-add-bike-lane", "", "/exit12n/")).toBe("/map/?p=9182b5cc-add-bike-lane");
    expect(at("", "#signed-in", "/zzz")).toBe("/map/#signed-in");
  });
  it("the front page itself stays: no query, a link on the page, a campaign tag, an unknown query", () => {
    expect(at()).toBeNull();
    expect(at("", "#thanks")).toBeNull();
    expect(at("?utm_source=newsletter&utm_medium=email")).toBeNull();
    expect(at("?q=1")).toBeNull();
    expect(at("", "#handoff=abc")).toBeNull(); // the receiver takes it first; a left-over one is not an app address
  });
  it("a name that only contains an app name is not one (?pp=, ?name2=)", () => {
    expect(at("?pp=1")).toBeNull();
    expect(at("?panelx=top")).toBeNull();
  });
  it("the page's copy, run as written into the page, redirects the same way", () => {
    const run = (href: string) => {
      const u = new URL(href); let went: string | null = null;
      runInNewContext(dispatcherSource("/map/"), { location: { pathname: u.pathname, search: u.search, hash: u.hash, replace: (t: string) => { went = t; } } });
      return went;
    };
    expect(run("https://exit12n.org/?p=9182b5cc-add-bike-lane#sign-in-failed")).toBe("/map/?p=9182b5cc-add-bike-lane#sign-in-failed");
    expect(run("https://exit12n.org/")).toBeNull();
    expect(run("https://exit12n.org/?utm_source=x")).toBeNull();
  });
});
