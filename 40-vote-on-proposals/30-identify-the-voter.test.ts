import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { identifyTheVoter, keptSession, keepSession, rotateTheVoter, SESSION_KEY } from "./30-identify-the-voter";
import { ApiStore } from "./40-store-through-the-api";
import { signInState, startSignIn, signOut, takeTheSignIn } from "./35-name-the-voter";

const memory = new Map<string, string>();
const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v); }, removeItem: (k: string) => { memory.delete(k); } };
const reply = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => { memory.clear(); vi.stubGlobal("localStorage", storage); keepSession(null); });
afterEach(() => { keepSession(null); vi.unstubAllGlobals(); });

describe("bearer sessions and stable browser identities", () => {
  it("recognizes a new browser once and a returning voter after reload", () => {
    const first = identifyTheVoter();
    expect(first.fresh).toBe(true);
    expect(identifyTheVoter().fresh).toBe(false);
  });
  it("keeps tokens, sends Authorization, and forgets one on a 401", async () => {
    keepSession("secret");
    expect(keptSession()).toBe("secret");
    expect(memory.get(SESSION_KEY)).toBe("secret");
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => reply({ detail: "session ended" }, 401)); vi.stubGlobal("fetch", fetch);
    await expect(new ApiStore("voter", "/api").me()).rejects.toMatchObject({ status: 401 });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ headers: { Authorization: "Bearer secret", "X-Voter-Id": "voter" } });
    expect(keptSession()).toBeNull();
  });
  it("rotates the anonymous id before the next request after promotion", async () => {
    const old = identifyTheVoter().id;
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => reply({ token: "session", userId: "account", name: "Maya", rotateDevice: true })); vi.stubGlobal("fetch", fetch);
    const replaceState = vi.fn();
    const loc = { href: "http://localhost:53191/?p=mine#signed-in=once", hash: "#signed-in=once" } as Location;
    expect(await takeTheSignIn("/api", loc, { replaceState } as unknown as History)).toBe("signed-in");
    expect(keptSession()).toBe("session");
    expect(identifyTheVoter().id).not.toBe(old);
    expect(replaceState).toHaveBeenCalledWith(null, "", "http://localhost:53191/?p=mine");
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/auth/redeem");
  });
  it("keeps the anonymous id on existing-account login and revokes before forgetting", async () => {
    const old = identifyTheVoter().id;
    const fetch = vi.fn(async (url: string, _init?: RequestInit) => reply(url.endsWith("/auth/redeem") ? { token: "session", userId: "account", name: "Maya", rotateDevice: false } : { logoutUrl: null })); vi.stubGlobal("fetch", fetch);
    await takeTheSignIn("/api", { href: "http://localhost/#signed-in=once", hash: "#signed-in=once" } as Location, { replaceState: vi.fn() } as unknown as History);
    expect(identifyTheVoter().id).toBe(old);
    await signOut("/api");
    expect(fetch.mock.calls[1]?.[1]).toMatchObject({ method: "POST", headers: { Authorization: "Bearer session" } });
    expect(keptSession()).toBeNull();
    expect(identifyTheVoter().id).toBe(old);
  });
  it("cleans failed fragments, handles missing fragments, and rotates explicitly", async () => {
    const hist = { replaceState: vi.fn() } as unknown as History;
    expect(await takeTheSignIn("/api", { href: "http://localhost/#sign-in-failed", hash: "#sign-in-failed" } as Location, hist)).toBe("failed");
    expect(await takeTheSignIn("/api", { href: "http://localhost/#other", hash: "#other" } as Location, hist)).toBe("none");
    expect(identifyTheVoter().id).not.toBe(rotateTheVoter());
  });
  it("starts login with the browser header and returns to the supplied page", async () => {
    const assign = vi.fn(); vi.stubGlobal("location", { assign });
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => reply({ ticket: "t" })); vi.stubGlobal("fetch", fetch);
    await startSignIn("/api", "voter123", "http://localhost:53191/?x=1");
    expect(assign).toHaveBeenCalledWith("/api/auth/login?ticket=t&returnTo=http%3A%2F%2Flocalhost%3A53191%2F%3Fx%3D1");
    vi.stubGlobal("fetch", vi.fn(async (_url: string, _init?: RequestInit) => reply({ enabled: true, fake: true, signedIn: false, name: null })));
    expect((await signInState("/api")).fake).toBe(true);
  });
});
