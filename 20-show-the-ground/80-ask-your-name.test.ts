import { describe, expect, it } from "vitest";
import { areaOf } from "./12-know-the-area";
import { adoptTheOldAnswer, askedKey, asksYourName, firstVisit, initials, wasAsked } from "./80-ask-your-name";

const fresh = { urlName: null, kept: null, signedIn: false, asks: true, asked: false };

describe("firstVisit", () => {
  it("asks a first visit who it is, once (Eric, 2026-11-16: it should have asked)", () => {
    expect(firstVisit(fresh)).toBe("ask");
    expect(firstVisit({ ...fresh, asked: true })).toBe("anonymous"); // Skip is remembered
  });
  it("asks a phone that only ever went by the anonymous default it was given, never by a name it chose", () => {
    expect(firstVisit({ ...fresh, kept: "Amber Capybara" })).toBe("ask");
    expect(firstVisit({ ...fresh, kept: "Amber Capybara", asked: true })).toBe("keep");
  });
  it("does not ask a returning visitor who chose a name or signed in", () => {
    expect(firstVisit({ ...fresh, kept: "Maya" })).toBe("keep");
    expect(firstVisit({ ...fresh, signedIn: true })).toBe("keep");
    expect(firstVisit({ ...fresh, kept: "Amber Capybara", signedIn: true })).toBe("keep");
  });
  it("takes ?name= silently, unless it is blank", () => {
    expect(firstVisit({ ...fresh, urlName: "Check", kept: "Maya" })).toBe("url");
    expect(firstVisit({ ...fresh, urlName: "Check" })).toBe("url");
    expect(firstVisit({ ...fresh, urlName: " \u200b" })).toBe("ask");
  });
});

describe("initials", () => {
  it("shortens a name for the chip on a phone", () => {
    expect(initials("Amber Capybara")).toBe("AC");
    expect(initials("maya")).toBe("M");
    expect(initials("")).toBe("?");
  });
});

// The review of 2026-11-16: the question went up on Exit 12N too (desk included), and one flag on the domain answered for
// both sites. It is an area's own (its file's `askName`), and each site keeps its own answer.
describe("the first visit's question is an area's own", () => {
  const memory = (kept: Record<string, string> = {}) => {
    const m = new Map(Object.entries(kept));
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, keys: () => [...m.keys()].sort() };
  };
  it("Riverside asks; Exit 12N does not, as before", () => {
    expect(asksYourName(areaOf("riverside-85-120"))).toBe(true);
    expect(asksYourName(null)).toBe(false);
  });
  it("a site that does not ask never asks: a first visit goes by the anonymous default, a kept name is kept", () => {
    const quiet = { ...fresh, asks: false };
    expect(firstVisit(quiet)).toBe("anonymous");
    expect(firstVisit({ ...quiet, kept: "Amber Capybara" })).toBe("keep");
    expect(firstVisit({ ...quiet, kept: "Maya" })).toBe("keep");
    expect(firstVisit({ ...quiet, signedIn: true })).toBe("keep");
    expect(firstVisit({ ...quiet, urlName: "Check" })).toBe("url");
  });
  it("each site keeps its own answer", () => {
    expect(askedKey("riverside-85-120")).toBe("exit12n.name.asked.riverside-85-120");
    expect(askedKey("")).toBe("exit12n.name.asked.exit12n");
    expect(askedKey("riverside-85-120")).not.toBe(askedKey("somewhere-else"));
    const store = memory({ [askedKey("riverside-85-120")]: "1" });
    expect(wasAsked(store, "riverside-85-120")).toBe(true);
    expect(wasAsked(store, "somewhere-else")).toBe(false);
    expect(wasAsked(memory(), "riverside-85-120")).toBe(false);
  });
  it("an answer kept under the one name Riverside's first releases used is moved to the site's own, once", () => {
    const store = memory({ "exit12n.name.asked": "1" });
    expect(wasAsked(store, "riverside-85-120")).toBe(false); // a read moves nothing
    expect(store.keys()).toEqual(["exit12n.name.asked"]);
    adoptTheOldAnswer(store, "riverside-85-120");
    expect(store.keys()).toEqual(["exit12n.name.asked.riverside-85-120"]);
    expect(wasAsked(store, "riverside-85-120")).toBe(true);
    adoptTheOldAnswer(store, "somewhere-else"); // nothing left to move: it answered for one site, not for the domain
    expect(wasAsked(store, "somewhere-else")).toBe(false);
  });
  it("storage that is off means not asked", () => {
    const off = { getItem: () => { throw new Error("off"); }, setItem: () => { throw new Error("off"); }, removeItem: () => { throw new Error("off"); } };
    expect(wasAsked(off, "riverside-85-120")).toBe(false);
    expect(() => adoptTheOldAnswer(off, "riverside-85-120")).not.toThrow();
    expect(wasAsked(null, "riverside-85-120")).toBe(false); // no localStorage at all (this test runs outside a browser)
  });
});

import { signInRowHtml } from "./80-ask-your-name";

describe("the sign-in row", () => {
  it("is nothing where accounts are off or the server has none", () => {
    expect(signInRowHtml({ accounts: false, enabled: true, signedIn: false, name: null })).toBe("");
    expect(signInRowHtml({ accounts: true, enabled: false, signedIn: false, name: null })).toBe("");
  });
  it("offers Sign in, with a line on why, to a browser that is not", () => {
    const html = signInRowHtml({ accounts: true, enabled: true, signedIn: false, name: null });
    expect(html).toMatch(/id="sign-in"[^>]*>Sign in</);
    expect(html).toMatch(/votes follow you/i);
  });
  it("names the account and offers Sign out when signed in", () => {
    const html = signInRowHtml({ accounts: true, enabled: true, signedIn: true, name: "Ann <A>" });
    expect(html).toContain("Signed in as Ann &lt;A&gt;");
    expect(html).toMatch(/id="sign-out"[^>]*>Sign out</);
  });
});

describe("the account's rows in the hamburger (Eric, 2026-11-20: Sign in with Google, and a visible Log out)", () => {
  it("offer Sign in with Google to someone signed out, where the server can sign in", async () => {
    const { accountRowsHtml } = await import("./80-ask-your-name");
    const html = accountRowsHtml({ enabled: true, signedIn: false, name: "Amber Capybara" });
    expect(html).toContain(`<button type="button" class="tool" id="sign-in-google"`);
    expect(html).toContain("Sign in with Google");
    expect(html).not.toContain("log-out");
  });
  it("say who is signed in, with Log out", async () => {
    const { accountRowsHtml } = await import("./80-ask-your-name");
    const html = accountRowsHtml({ enabled: true, signedIn: true, name: "Eric <B>" });
    expect(html).toContain(`<span class="account-name" id="account-name">Signed in as Eric &lt;B&gt;</span>`);
    expect(html).toContain(`<button type="button" class="tool" id="log-out"`);
    expect(html).toContain(">Log out<");
    expect(html).not.toContain("sign-in-google");
  });
  it("are not there with accounts off (the server says so)", async () => {
    const { accountRowsHtml } = await import("./80-ask-your-name");
    expect(accountRowsHtml({ enabled: false, signedIn: false, name: "Amber Capybara" })).toBe("");
  });
});

describe("the sign-in prompt under the bar (Eric, 2026-11-20: \"when he refreshes, it must offer him a sign-in\")", () => {
  it("shows on a load while signed out, where the page has accounts and the server can sign in", async () => {
    const { signInPromptShows } = await import("./80-ask-your-name");
    expect(signInPromptShows({ accounts: true, enabled: true, signedIn: false })).toBe(true);
    expect(signInPromptShows({ accounts: true, enabled: true, signedIn: true })).toBe(false);  // signed in: the menu says who, with Log out
    expect(signInPromptShows({ accounts: true, enabled: false, signedIn: false })).toBe(false); // the server cannot sign in
    expect(signInPromptShows({ accounts: false, enabled: true, signedIn: false })).toBe(false); // Riverside
  });
  it("says why, and offers Sign in with Google and Not now", async () => {
    const { signInPromptHtml } = await import("./80-ask-your-name");
    const html = signInPromptHtml();
    expect(html).toContain(`<span class="wide">Sign in with Google to keep your votes on every device</span>`);
    expect(html).toContain(`<span class="narrow">Keep your votes on every device</span>`); // a phone's line: the button beside it says the rest
    expect(html).toContain(`<button type="button" class="textbtn primary" id="prompt-sign-in">Sign in with Google</button>`);
    expect(html).toContain(`<button type="button" class="textbtn" id="prompt-not-now">Not now</button>`);
  });
});
