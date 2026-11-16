import { createHash, generateKeyPairSync, sign } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain module the service's image runs as it is
import { serveTheBuilds, signedBy } from "./10-serve-the-builds.mjs";

const ORIGIN = "https://sphericalharmonics.org";
const BUILD = "20261116T143210Z-abc1234";
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const signed = (payload: object, key = privateKey) => {
  const text = JSON.stringify(payload);
  return Buffer.from(JSON.stringify({ payload: text, sig: sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64") }));
};
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function setUp(over: Record<string, Buffer | null> = {}, opts: object = {}) {
  const js = Buffer.from("export const hello = 'world';\n".repeat(80)), font = Buffer.from([0, 1, 2, 3]), page = Buffer.from("<script>alert(1)</script>");
  const objects: Record<string, Buffer | null> = {
    [`blobs/${sha(js)}`]: js, [`blobs/${sha(font)}`]: font, [`blobs/${sha(page)}`]: page,
    [`manifests/riverside/${BUILD}.json`]: signed({ v: 1, kind: "manifest", env: "riverside", build: BUILD, files: { "assets/index-abc.js": { sha256: sha(js), bytes: js.length },
      "assets/font.ttf": { sha256: sha(font), bytes: 4 }, "index.html": { sha256: sha(page), bytes: page.length } } }),
    "pointers/riverside/current.json": signed({ v: 1, env: "riverside", seq: 7 }),
    ...over,
  };
  const reads: string[] = [];
  let ms = 0;
  const handle = serveTheBuilds({ store: { read: async (n: string) => { reads.push(n); return objects[n] ?? null; } }, publicKey, origins: [ORIGIN], envs: ["riverside"], now: () => ms, ...opts });
  async function ask(path: string, headers: Record<string, string> = {}, method = "GET") {
    const out = { status: 0, headers: {} as Record<string, string>, body: Buffer.alloc(0) };
    const res = { writeHead: (s: number, h: Record<string, string>) => { out.status = s; out.headers = h; }, end: (b?: Buffer | string) => { out.body = Buffer.from(b ?? ""); } };
    await handle({ method, url: path, headers } as unknown as IncomingMessage, res as unknown as ServerResponse);
    return out;
  }
  return { ask, reads, js, objects, tick: (by: number) => { ms += by; } };
}

describe("the builds service", () => {
  it("serves a file a signed manifest lists, for ever, to the site's origin", async () => {
    const { ask, js } = setUp();
    const got = await ask(`/riverside/${BUILD}/assets/index-abc.js`, { origin: ORIGIN });
    expect(got.status).toBe(200);
    expect(got.body.equals(js)).toBe(true);
    expect(got.headers).toMatchObject({ "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=31536000, immutable",
      "access-control-allow-origin": ORIGIN, "x-content-type-options": "nosniff" });
  });

  it("gzips text when the browser takes it, and the bytes are the same", async () => {
    const { ask, js } = setUp();
    const got = await ask(`/riverside/${BUILD}/assets/index-abc.js`, { "accept-encoding": "gzip, br" });
    expect(got.headers["content-encoding"]).toBe("gzip");
    expect(got.body.length).toBeLessThan(js.length);
    expect(gunzipSync(got.body).equals(js)).toBe(true);
    expect((await ask(`/riverside/${BUILD}/assets/font.ttf`, { "accept-encoding": "gzip" })).headers["content-encoding"]).toBeUndefined(); // four bytes
  });

  it("gives no other origin CORS", async () => {
    const { ask } = setUp();
    for (const origin of ["https://evil.example", "http://sphericalharmonics.org", "https://sphericalharmonics.org.evil.example", "null"]) {
      expect((await ask(`/riverside/${BUILD}/assets/index-abc.js`, { origin })).headers["access-control-allow-origin"]).toBeUndefined();
      expect((await ask("/riverside/current.json", { origin })).headers["access-control-allow-origin"]).toBeUndefined();
    }
  });

  it("never serves bytes that are not the ones the manifest signed", async () => {
    const js = Buffer.from("export const hello = 'world';\n".repeat(80));
    const { ask } = setUp({ [`blobs/${sha(js)}`]: Buffer.from("export const hello = 'pwned';") });
    expect((await ask(`/riverside/${BUILD}/assets/index-abc.js`)).status).toBe(404);
  });

  it("never serves from a manifest the release key did not sign, or one for another build or environment", async () => {
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const js = Buffer.from("x");
    const files = { "assets/index-abc.js": { sha256: sha(js), bytes: 1 } };
    for (const manifest of [signed({ v: 1, kind: "manifest", env: "riverside", build: BUILD, files }, other), signed({ v: 1, kind: "manifest", env: "staging", build: BUILD, files }),
      signed({ v: 1, kind: "manifest", env: "riverside", build: "20260101T000000Z-0000000", files }),
      // the release key signs pointers too: a signed pointer, or anything that does not say it is a manifest, is never one
      signed({ v: 1, kind: "pointer", env: "riverside", build: BUILD, seq: 9, client: {}, files }), signed({ v: 1, kind: "pointer", env: "riverside", build: BUILD, files }),
      signed({ v: 1, kind: "manifest", env: "riverside", build: BUILD, seq: 9, files }), signed({ v: 1, env: "riverside", build: BUILD, seq: 9, client: { root: "x" }, files }),
      signed({ v: 1, env: "riverside", build: BUILD, client: {}, files }), Buffer.from("not json"), Buffer.from(JSON.stringify({ payload: JSON.stringify({ env: "riverside", build: BUILD, files }), sig: "AAAA" }))]) {
      const { ask } = setUp({ [`blobs/${sha(js)}`]: js, [`manifests/riverside/${BUILD}.json`]: manifest });
      expect((await ask(`/riverside/${BUILD}/assets/index-abc.js`)).status).toBe(404);
    }
  });

  it("answers the pointer as it is stored, never cached by a browser, and reads the bucket at most about once a second for it", async () => {
    const { ask, reads, objects, tick } = setUp();
    const got = await ask("/riverside/current.json?whatever=1", { origin: ORIGIN });
    expect(got.status).toBe(200);
    expect(got.headers["cache-control"]).toBe("no-store");
    const { payload, sig } = JSON.parse(got.body.toString());
    expect(signedBy(publicKey, payload, sig)).toBe(true);
    await ask("/riverside/current.json");
    expect(reads.filter((r) => r.startsWith("pointers/")).length).toBe(1);
    objects["pointers/riverside/current.json"] = signed({ v: 1, env: "riverside", seq: 8 });
    tick(2000);
    expect(JSON.parse(JSON.parse((await ask("/riverside/current.json")).body.toString()).payload).seq).toBe(8);
  });

  it("is 404 for everything else: other paths, other environments, HTML, a path that climbs, an unknown type", async () => {
    const { ask, reads } = setUp();
    for (const path of ["/", "/riverside", "/riverside/", "/staging/current.json", `/riverside/${BUILD}/index.html`, `/riverside/${BUILD}/assets/../../../pointers/riverside/current.json`,
      `/riverside/${BUILD}/assets/%2e%2e/x.js`, `/riverside/${BUILD}/.hidden.js`, `/riverside/${BUILD}/assets/missing.js`, `/riverside/not-a-build/assets/index-abc.js`,
      "/blobs/" + "a".repeat(64), "/manifests/riverside/x.json", "/pointers/riverside/current.json", `/riverside/${BUILD}/assets/index-abc.exe`, `/riverside/${BUILD}//assets/index-abc.js`]) {
      expect((await ask(path)).status, path).toBe(404);
    }
    expect(reads.every((r) => /^(manifests\/riverside\/|blobs\/[0-9a-f]{64}$|pointers\/riverside\/current\.json$)/.test(r))).toBe(true); // nothing else in the bucket is ever asked for
  });

  it("takes GET and HEAD only", async () => {
    const { ask } = setUp();
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) expect((await ask("/riverside/current.json", {}, method)).status).toBe(405);
    const head = await ask(`/riverside/${BUILD}/assets/index-abc.js`, {}, "HEAD");
    expect(head.status).toBe(200);
    expect(head.body.length).toBe(0);
  });

  it("reads a file from the bucket once, and asks again for a build that was not there yet", async () => {
    const { ask, reads, objects, tick } = setUp();
    await ask(`/riverside/${BUILD}/assets/index-abc.js`);
    await ask(`/riverside/${BUILD}/assets/index-abc.js`);
    expect(reads.filter((r) => r.startsWith("blobs/")).length).toBe(1);
    const next = "20261117T000000Z-def5678";
    expect((await ask(`/riverside/${next}/assets/a.js`)).status).toBe(404);
    const body = Buffer.from("new");
    objects[`blobs/${sha(body)}`] = body;
    objects[`manifests/riverside/${next}.json`] = signed({ v: 1, kind: "manifest", env: "riverside", build: next, files: { "assets/a.js": { sha256: sha(body), bytes: 3 } } });
    expect((await ask(`/riverside/${next}/assets/a.js`)).status).toBe(404); // the miss is remembered for a few seconds
    tick(6000);
    expect((await ask(`/riverside/${next}/assets/a.js`)).status).toBe(200);
  });

  it("serves a build's data under the data's own name, from its own signed manifest", async () => {
    const ground = Buffer.from('{"heights":true}'.repeat(200));
    const data = `data-${"ab12".repeat(8)}`;
    const { ask } = setUp({ [`blobs/${sha(ground)}`]: ground,
      [`manifests/riverside/${data}.json`]: signed({ v: 1, kind: "manifest", env: "riverside", build: data, files: { "10-fetch-the-ground/data/riverside-85-120/heights.json": { sha256: sha(ground), bytes: ground.length } } }) });
    const got = await ask(`/riverside/${data}/10-fetch-the-ground/data/riverside-85-120/heights.json`, { origin: ORIGIN });
    expect(got.status).toBe(200);
    expect(got.body.equals(ground)).toBe(true);
    expect(got.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect((await ask(`/riverside/data-short/x.json`)).status).toBe(404);
  });

  it("reads a file once when several ask for it together, and keeps count of what it holds", async () => {
    const { ask, reads } = setUp({}, { maxBytes: 3000 });
    await Promise.all(Array.from({ length: 6 }, () => ask(`/riverside/${BUILD}/assets/index-abc.js`, { "accept-encoding": "gzip" })));
    expect(reads.filter((r) => r.startsWith("blobs/")).length).toBe(1);
    for (let i = 0; i < 5; i++) expect((await ask(`/riverside/${BUILD}/assets/font.ttf`)).status).toBe(200); // the small file stays kept: the count did not drift past the cap
    expect(reads.filter((r) => r.startsWith("blobs/")).length).toBe(2);
  });

  it("answers 502, not a crash, when the bucket fails", async () => {
    const handle = serveTheBuilds({ store: { read: async () => { throw new Error("down"); } }, publicKey, origins: [ORIGIN], envs: ["riverside"] });
    const out = { status: 0 };
    await handle({ method: "GET", url: "/riverside/current.json", headers: {} } as unknown as IncomingMessage, { writeHead: (s: number) => { out.status = s; }, end: () => {} } as unknown as ServerResponse);
    expect(out.status).toBe(502);
  });
});
