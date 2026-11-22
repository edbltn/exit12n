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
  it("offers only Sign in to a browser that is not", () => {
    const html = signInRowHtml({ accounts: true, enabled: true, signedIn: false, name: null });
    expect(html).toMatch(/id="sign-in"[^>]*>Sign in</);
    expect(html).not.toMatch(/follow you|keep your votes/i);
  });
  it("names the account and offers Sign out when signed in", () => {
    const html = signInRowHtml({ accounts: true, enabled: true, signedIn: true, name: "Ann <A>" });
    expect(html).toContain("Signed in as Ann &lt;A&gt;");
    expect(html).toMatch(/id="sign-out"[^>]*>Sign out</);
  });
});

describe("the account's rows in the hamburger", () => {
  it("offer Sign in to someone signed out, where the server can sign in", async () => {
    const { accountRowsHtml } = await import("./80-ask-your-name");
    const html = accountRowsHtml({ enabled: true, signedIn: false, name: "Amber Capybara" });
    expect(html).toContain(`<button type="button" class="tool" id="sign-in-google"`);
    expect(html).toContain(">Sign in<");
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

describe("the sign-in panel view", () => {
  it("shows on a load while signed out, where the page has accounts and the server can sign in", async () => {
    const { signInPromptShows } = await import("./80-ask-your-name");
    expect(signInPromptShows({ accounts: true, enabled: true, signedIn: false })).toBe(true);
    expect(signInPromptShows({ accounts: true, enabled: true, signedIn: true })).toBe(false);  // signed in: the menu says who, with Log out
    expect(signInPromptShows({ accounts: true, enabled: false, signedIn: false })).toBe(false); // the server cannot sign in
    expect(signInPromptShows({ accounts: false, enabled: true, signedIn: false })).toBe(false); // Riverside
  });
  it("stays away when the address names a proposal or several: a shared link opens on what it links to", async () => {
    const { signInPromptShows } = await import("./80-ask-your-name");
    const on = { accounts: true, enabled: true, signedIn: false };
    expect(signInPromptShows({ ...on, search: "?p=bench-1a2b" })).toBe(false);
    expect(signInPromptShows({ ...on, search: "?view=ramp&j=a.b" })).toBe(false);
    expect(signInPromptShows({ ...on, search: "?view=ramp" })).toBe(true);
    expect(signInPromptShows({ ...on, search: "" })).toBe(true);
  });
  it("has one plain Sign in action", async () => {
    const { signInPromptHtml } = await import("./80-ask-your-name");
    const html = signInPromptHtml();
    expect(html).toContain(`<button type="button" class="textbtn primary" id="prompt-sign-in">Sign in</button>`);
    expect(html).not.toMatch(/follow you|keep your votes|Google/i);
  });
});

describe("who I am is one view of the window, in the panes' one system (Eric, 2026-11-21): Sign in while signed out, Account once signed in", () => {
  const signedOut = { signedIn: false, canSignIn: true, name: "Amber <Capybara>", email: null, admin: false };
  const signedIn = { signedIn: true, canSignIn: true, name: "Maya", email: "maya@example.org", admin: false };
  it("signed out: the one primary action first, then You (my name, a field that changes it here) and the place for my votes", async () => {
    const { accountViewHtml } = await import("./80-ask-your-name");
    const { paneFaults } = await import("./78-build-a-pane");
    const html = accountViewHtml(signedOut);
    expect(paneFaults(html)).toEqual([]);
    expect(html).toMatch(/^<div class="pane-actions peek-keep" id="sign-in-action"><button type="button" class="btn primary wide" id="panel-sign-in-button">Sign in with Google<\/button><\/div>/);
    expect(html).toMatch(/<h3 class="pane-label">You<\/h3><div class="pane-row" data-kind="value"><label class="key" for="account-name-field">Name<\/label><span class="val"><input class="pane-field" id="account-name-field"[^>]*value="Amber &lt;Capybara&gt;"><button type="button" class="btn primary" id="account-save" hidden>Save<\/button><\/span><\/div>/);
    expect(html).toMatch(/<div class="pane-part" id="account-votes"><\/div><section class="pane-section" id="account-actions">/);   // then a name only's Log out
    expect(html).not.toMatch(/id="log-out"|account-admin|Email/);
    // it never says why to sign in (Eric: "that's obvious / implied")
    expect(html).not.toMatch(/votes follow|every device|save your votes/i);
  });
  it("signed in: You with the name and the email, my votes, then Account: Log out, and for the admin alone the Admin section's place (85 fills it)", async () => {
    const { accountViewHtml } = await import("./80-ask-your-name");
    const { paneFaults } = await import("./78-build-a-pane");
    const html = accountViewHtml(signedIn);
    expect(paneFaults(html)).toEqual([]);
    expect(html).not.toContain("panel-sign-in-button");
    expect(html).toMatch(/<div class="pane-row" data-kind="value" id="account-email"><span class="key">Email<\/span><span class="val" title="maya@example\.org">maya@example\.org<\/span><\/div>/);
    expect(html.indexOf('id="account-votes"')).toBeLessThan(html.indexOf('id="log-out"'));
    expect(html).toMatch(/<h3 class="pane-label">Account<\/h3><button type="button" class="pane-row" data-kind="do" id="log-out"[^>]*>.*Log out/);
    expect(html).not.toMatch(/account-admin|Admin/);
    const admin = accountViewHtml({ ...signedIn, admin: true });
    expect(admin).toMatch(/<div class="pane-part" id="account-admin"><\/div>$/);   // the foot of the view, after Log out
    expect(admin.indexOf('id="log-out"')).toBeLessThan(admin.indexOf('id="account-admin"'));
    expect(admin).not.toContain('data-kind="go"');                                  // no row that opens another view
    expect(paneFaults(admin)).toEqual([]);
  });
  it("signed in with no address kept (a session from before the email column): one calm line says to sign in again, rather than silently showing no Admin", async () => {
    const { accountViewHtml } = await import("./80-ask-your-name");
    const { paneFaults } = await import("./78-build-a-pane");
    const html = accountViewHtml({ ...signedIn, email: null });
    expect(paneFaults(html)).toEqual([]);
    expect(html).toMatch(/<div class="pane-row" data-kind="value" id="account-email"><span class="key">Email<\/span><span class="val" title="Not kept\. Sign in again to keep it\.">Not kept\. Sign in again to keep it\.<\/span><\/div>/);
    expect(html).not.toMatch(/account-admin|Admin/);   // still no trace of the section for someone the server does not take for the admin
  });
  it("a name only has its Log out too, last (Eric, 11/22: a way to log out; it starts this browser as a new visitor)", async () => {
    const { accountViewHtml } = await import("./80-ask-your-name");
    const { paneFaults } = await import("./78-build-a-pane");
    for (const canSignIn of [true, false]) {
      const html = accountViewHtml({ ...signedOut, canSignIn });
      expect(paneFaults(html)).toEqual([]);
      expect(html).toMatch(/<h3 class="pane-label">Account<\/h3><button type="button" class="pane-row" data-kind="do" id="log-out-name"[^>]*>.*Log out/);
      expect(html.indexOf('id="account-votes"')).toBeLessThan(html.indexOf('id="log-out-name"'));
      expect(html.startsWith('<div class="pane-actions peek-keep" id="sign-in-action">')).toBe(canSignIn);   // Sign in with Google stays first where it can work
      expect(html.includes("panel-sign-in-button")).toBe(canSignIn);
    }
    expect(accountViewHtml(signedIn)).not.toContain("log-out-name");   // signed in, the one Log out is the account's
  });
  it("where the server cannot sign anyone in, there is no button for it: my name and my votes are still mine", async () => {
    const { accountViewHtml } = await import("./80-ask-your-name");
    const html = accountViewHtml({ ...signedOut, canSignIn: false });
    expect(html).not.toContain("panel-sign-in-button");
    expect(html).toContain('id="account-name-field"');
  });
});

describe("which of the window's two views is who I am (one rule, for the bar's person, the menu's row and an address)", () => {
  it("is Account once signed in, and also where there is no signing in at all; Sign in only while it is on offer", async () => {
    const { youViewOf } = await import("./80-ask-your-name");
    expect(youViewOf({ signedIn: true, canSignIn: true })).toBe("account");
    expect(youViewOf({ signedIn: false, canSignIn: true })).toBe("sign-in");
    expect(youViewOf({ signedIn: false, canSignIn: false })).toBe("account");   // my name and my votes still have their view
  });
  it("keeps a name being typed over a redraw: the field's words, whether it had the caret, and where", async () => {
    const { typedOver } = await import("./80-ask-your-name");
    expect(typedOver(null, "Maya")).toBeNull();
    expect(typedOver({ value: "Maya", focused: false, start: 4, end: 4 }, "Maya")).toBeNull();                 // nothing typed, not in hand
    expect(typedOver({ value: "Maya O", focused: false, start: 6, end: 6 }, "Maya")).toEqual({ value: "Maya O", focused: false, start: 6, end: 6 });
    expect(typedOver({ value: "Maya", focused: true, start: 2, end: 2 }, "Maya")).toEqual({ value: "Maya", focused: true, start: 2, end: 2 });
  });
});

describe("where the page goes after Log out", () => {
  it("here, without the stand-in's sign-in parameters (they would sign in again) or a fragment", async () => {
    const { afterLogOut } = await import("./80-ask-your-name");
    expect(afterLogOut("https://exit12n.org/")).toBe("https://exit12n.org/");
    expect(afterLogOut("http://127.0.0.1:5840/?tip=0&fakeSub=boss&fakeEmail=boss%40example.org#x")).toBe("http://127.0.0.1:5840/?tip=0");
    expect(afterLogOut("https://exit12n.org/?p=abc")).toBe("https://exit12n.org/?p=abc");
    // ?name= sets the name silently: kept, it would name the new visitor after the one who logged out
    expect(afterLogOut("https://exit12n.org/?name=Maya&p=abc")).toBe("https://exit12n.org/?p=abc");
  });
});

describe("Sign in with Google is a full-width button, not the bar's square (Eric, 11/22: the button he signs in with)", () => {
  it("the view's square-button rule exempts it, as it does the joint vote's", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
    expect(css).toMatch(/#rail\[data-panel\] :is\(#joint-vote, #sign-in-action\) \.btn\.wide \{ width: 100%; min-width: 0; padding: 0 var\(--space-3\); \}/);
  });
});

describe("a name only's Log out asks first; an account's does not (x12-shepherd-3 for Eric, 11/22)", () => {
  it("asks in the repo's plain words, Stay the safe answer", async () => {
    const { LOG_OUT_SURE } = await import("./80-ask-your-name");
    expect(LOG_OUT_SURE).toEqual({ question: "Log out?", line: "What you placed and voted stays on the map, but this browser can no longer change or undo it.", yes: "Log out", no: "Stay" });
  });
  it("a name only goes by the answer; a signed-in account logs out at once (signing in again brings everything back)", async () => {
    const { mayLogOut, LOG_OUT_SURE } = await import("./80-ask-your-name");
    const asked: unknown[] = [];
    expect(await mayLogOut(false, async (w) => { asked.push(w); return false; })).toBe(false);
    expect(await mayLogOut(false, async (w) => { asked.push(w); return true; })).toBe(true);
    expect(asked).toEqual([LOG_OUT_SURE, LOG_OUT_SURE]);
    expect(await mayLogOut(true, async () => { throw new Error("an account is not asked"); })).toBe(true);
  });
});
