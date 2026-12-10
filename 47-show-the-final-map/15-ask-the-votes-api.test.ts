import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FinalApi } from "./15-ask-the-votes-api";

const row = { id: "a", kind: "point", typeId: "add-seating", widthM: 4, shape: "circle", color: "#888888", coords: [[1, 2, 3]], waypoints: null, authorId: "x", createdAt: 1, votes: [{ voterId: "v", dir: 1 }], note: null, rotationDeg: 0, label: null, lengthM: null, othersVoted: false, forkedFrom: null, existing: null, from: null };

function fake(answers: Record<string, unknown>) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: string | undefined }[] = [];
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: String(url), method, headers: { ...(init?.headers as Record<string, string>) }, body: init?.body as string | undefined });
    const key = `${method} ${String(url)}`;
    if (!(key in answers)) return new Response("not here", { status: 404 });
    return new Response(JSON.stringify(answers[key]), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl: fetchImpl as typeof fetch };
}

describe("the final map's three routes, as production serves them", () => {
  it("reads production's feed and its /me (author and counting id only)", async () => {
    const f = fake({ "GET https://api.test/api/submissions": [row], "GET https://api.test/api/me": { authorId: "h1", countingId: "h2" } });
    const api = new FinalApi("https://api.test/api", "device-1", f.fetchImpl);
    expect((await api.list()).map((s) => s.id)).toEqual(["a"]);
    expect(await api.me()).toEqual({ authorId: "h1", countingId: "h2" });
    for (const c of f.calls) expect(c.headers).toEqual({ "X-Voter-Id": "device-1" });
  });

  it("votes through POST /submissions/{id}/vote with the dir alone, and nothing else", async () => {
    const f = fake({ "POST https://api.test/api/submissions/a%20b/vote": { ...row, id: "a b", votes: [{ voterId: "h2", dir: -1 }] } });
    const api = new FinalApi("https://api.test/api", "device-1", f.fetchImpl);
    const got = await api.vote("a b", "ignored", -1);
    expect(got.votes).toEqual([{ voterId: "h2", dir: -1 }]);
    expect(f.calls).toEqual([{ url: "https://api.test/api/submissions/a%20b/vote", method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": "device-1" }, body: JSON.stringify({ dir: -1 }) }]);
  });

  it("says the route and the status when the API refuses", async () => {
    const f = fake({});
    const api = new FinalApi("https://api.test/api", "d", f.fetchImpl);
    await expect(api.vote("zz", "d", 1)).rejects.toThrow(/POST \/submissions\/zz\/vote: 404/);
  });

  it("enrols this browser once when the API asks for its device credential, and sends the token from then on (the shield, 12/1)", async () => {
    const calls: { method: string; url: string; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const method = init?.method ?? "GET", headers = { ...(init?.headers as Record<string, string>) };
      calls.push({ method, url: String(url), headers });
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
      if (method === "POST" && String(url) === "https://api.test/api/device") return headers["X-Voter-Id"] === "device-9" ? json({ token: "t-9" }) : json({ detail: "no voter" }, 400);
      if (headers["X-Device-Token"] !== "t-9") return json({ detail: "device credential required" }, 401);
      if (String(url) === "https://api.test/api/submissions") return json([row]);
      if (String(url) === "https://api.test/api/me") return json({ authorId: "h1", countingId: "h2" });
      return json({ detail: "not here" }, 404);
    }) as typeof fetch;
    const api = new FinalApi("https://api.test/api", "device-9", fetchImpl);
    expect((await api.list()).map((s) => s.id)).toEqual(["a"]);
    expect(await api.me()).toEqual({ authorId: "h1", countingId: "h2" });
    expect(calls.map((c) => `${c.method} ${c.url.replace("https://api.test/api", "")} ${c.headers["X-Device-Token"] ?? "-"}`))
      .toEqual(["GET /submissions -", "POST /device -", "GET /submissions t-9", "GET /me t-9"]);
    expect(calls[1]!.headers).toEqual({ "X-Voter-Id": "device-9" });
  });

  it("two calls at once enrol the browser once (the page asks /me and /submissions together)", async () => {
    let enrolled = 0;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const headers = { ...(init?.headers as Record<string, string>) };
      if ((init?.method ?? "GET") === "POST" && String(url).endsWith("/device")) { enrolled++; await new Promise((r) => setTimeout(r, 5)); return new Response(JSON.stringify({ token: "t-11" }), { status: 200 }); }
      if (headers["X-Device-Token"] !== "t-11") return new Response(JSON.stringify({ detail: "device credential required" }), { status: 401 });
      return new Response(JSON.stringify(String(url).endsWith("/me") ? { authorId: "a", countingId: "c" } : [row]), { status: 200 });
    }) as typeof fetch;
    const api = new FinalApi("https://api.test/api", "device-11", fetchImpl);
    await Promise.all([api.list(), api.me()]);
    expect(enrolled).toBe(1);
  });

  it("says the status when the API still refuses after enrolling, and enrols no more than once a call", async () => {
    let enrolled = 0;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "POST" && String(url).endsWith("/device")) { enrolled++; return new Response(JSON.stringify({ token: "t-x" }), { status: 200 }); }
      return new Response(JSON.stringify({ detail: "device credential required" }), { status: 401 });
    }) as typeof fetch;
    await expect(new FinalApi("https://api.test/api", "device-10", fetchImpl).list()).rejects.toThrow(/GET \/submissions: 401/);
    expect(enrolled).toBe(1);
  });

  it("names no other route in its source (no joints, phases, people, session, presence, photos, decide; /device only to enrol)", () => {
    const src = readFileSync("47-show-the-final-map/15-ask-the-votes-api.ts", "utf8") + readFileSync("47-show-the-final-map/00-show-the-final-map.ts", "utf8");
    const routes = [...src.matchAll(/["'`]\/(\w[\w/${}().-]*)/g)].map((m) => m[1]!).filter((r) => !r.startsWith("final"));
    expect(new Set(routes)).toEqual(new Set(["submissions", "me", "submissions/${encodeURIComponent(id)}/vote", "device"]));
    expect(src).not.toMatch(/ApiStore|callTheApi|WebSocket|Authorization/);
  });
});
