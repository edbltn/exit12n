import { createHash, generateKeyPairSync, sign as signWith, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain module that node runs as it is
import { candidate, derToRaw, describeTheBuild, fetchTheBuild, flip, notAdditive, pointerBackTo, pointerFor, schemaStops, verified } from "./75-keep-the-releases.mjs";

function built(over: Record<string, unknown> = {}) {
  const dist = mkdtempSync(join(tmpdir(), "exit12n-dist-"));
  mkdirSync(join(dist, "assets"));
  mkdirSync(join(dist, "10-fetch-the-ground/data"), { recursive: true });
  writeFileSync(join(dist, "index.html"), "<!doctype html>");
  writeFileSync(join(dist, "assets/index-a.js"), "console.log(1)");
  writeFileSync(join(dist, "assets/index-a.css"), "body{}");
  writeFileSync(join(dist, "10-fetch-the-ground/data/site.json"), "{}");
  writeFileSync(join(dist, "build.json"), JSON.stringify({ build: "20261116T143210Z-abc1234", env: "riverside", commit: "c".repeat(40), entry: "assets/index-a.js", css: ["assets/index-a.css"],
    integrity: { "assets/index-a.js": "sha384-x", "assets/index-a.css": "sha384-y" }, ...over }));
  return dist;
}

describe("a build, for the bucket", () => {
  it("lists every file, each by its hash", () => {
    const { info, manifest } = describeTheBuild(built(), "riverside");
    expect(Object.keys(manifest.files).sort()).toEqual(["10-fetch-the-ground/data/site.json", "assets/index-a.css", "assets/index-a.js", "build.json", "index.html"]);
    expect(manifest.files["assets/index-a.js"]).toEqual({ sha256: createHash("sha256").update("console.log(1)").digest("hex"), bytes: 14 });
    expect(manifest).toMatchObject({ v: 1, env: "riverside", build: "20261116T143210Z-abc1234", commit: "c".repeat(40) });
    expect(info.entry).toBe("assets/index-a.js");
  });

  it("has one hash over its files that does not change with the commit it was built from", () => {
    const a = describeTheBuild(built(), "riverside"), b = describeTheBuild(built({ build: "20261117T000000Z-def5678", commit: "d".repeat(40) }), "riverside");
    expect(a.info.content).toMatch(/^[0-9a-f]{64}$/);
    expect(b.info.content).toBe(a.info.content); // another commit, the same page
    expect(b.manifest.files["build.json"].sha256).not.toBe(a.manifest.files["build.json"].sha256);
    const dist = built();
    writeFileSync(join(dist, "10-fetch-the-ground/data/site.json"), '{"changed":true}');
    expect(describeTheBuild(dist, "riverside").info.content).not.toBe(a.info.content); // a data file changed: another page
    const page = built();
    writeFileSync(join(page, "index.html"), "<!doctype html><p>another commit's loader settings</p>");
    expect(describeTheBuild(page, "riverside").info.content).toBe(a.info.content); // the page itself names the commit: not content
    expect(() => describeTheBuild(built({ content: "0".repeat(64) }), "riverside")).toThrow(/build again/); // build.json and the files must agree
  });

  it("is refused when it was built from files that are not a commit, for another environment, or names a file it lacks", () => {
    expect(() => describeTheBuild(built({ build: "20261116T143210Z-abc1234-dirty" }), "riverside")).toThrow(/clean commit/);
    expect(() => describeTheBuild(built({ build: "dev" }), "riverside")).toThrow(/clean commit/);
    expect(() => describeTheBuild(built({ env: "production" }), "riverside")).toThrow(/built for "production"/);
    expect(() => describeTheBuild(built({ entry: "assets/missing.js" }), "riverside")).toThrow(/not in/);
  });
});

describe("a build's data", () => {
  it("has a root of its own, named by its content, that a page fix does not change", () => {
    const a = describeTheBuild(built(), "riverside");
    expect(a.info.data).toMatch(/^data-[0-9a-f]{32}$/);
    expect(Object.keys(a.dataManifest.files)).toEqual(["10-fetch-the-ground/data/site.json"]);
    expect(a.dataManifest).toMatchObject({ v: 1, kind: "manifest", env: "riverside", build: a.info.data });
    const page = built();
    writeFileSync(join(page, "assets/index-a.js"), "console.log(2)"); // the page changed, the ground did not
    expect(describeTheBuild(page, "riverside").info.data).toBe(a.info.data);
    const ground = built();
    writeFileSync(join(ground, "10-fetch-the-ground/data/site.json"), '{"changed":true}');
    expect(describeTheBuild(ground, "riverside").info.data).not.toBe(a.info.data);
    expect(pointerFor({ env: "riverside", seq: 1, signedAt: "t", info: a.info, api: null, serviceUrl: "https://builds.example" }).client.dataRoot).toBe(`https://builds.example/riverside/${a.info.data}/`);
  });
});

describe("publishing", () => {
  const cand = (seq: number) => ({ signed: { payload: JSON.stringify({ seq }), sig: "s" }, after: "41" });

  it("numbers a release above the live pointer and above any record a publish that did not finish left", async () => {
    const io = { current: async () => ({ payload: { seq: 6 }, generation: "41" }), list: async () => ["releases/riverside/000005.json", "releases/riverside/000006.json", "releases/riverside/000007.json"],
      sign: async (payload: string) => ({ payload, sig: "s" }) };
    const got = await candidate("riverside", (seq: number) => ({ seq }), io);
    expect([got.seq, got.after]).toEqual([8, "41"]); // 7 was written by a publish whose pointer never flipped
    expect((await candidate("riverside", (seq: number) => ({ seq }), { ...io, current: async () => null, list: async () => [] })).seq).toBe(1);
  });

  it("flips the pointer first, so a publish that fails has changed nothing and leaves no record behind", async () => {
    const wrote: string[] = [];
    const failing = { write: async (name: string) => { if (name.startsWith("pointers/")) throw new Error("412: the live pointer changed"); wrote.push(name); return true; } };
    await expect(flip("riverside", cand(7), failing)).rejects.toThrow(/412/);
    expect(wrote).toEqual([]);
    const ok = { write: async (name: string, _b: string, o: { ifGeneration: unknown }) => { wrote.push(`${name} if ${o.ifGeneration}`); return true; } };
    expect(await flip("riverside", cand(7), ok)).toBe(7);
    expect(wrote).toEqual(["pointers/riverside/current.json if 41", "releases/riverside/000007.json if 0"]);
  });

  it("counts as published when the pointer's write answered an error but the pointer is the candidate (the answer was lost, not the write)", async () => {
    // review 2, finding 8: a retried conditional write comes back 412; the ship must not then move the API's traffic back under a pointer that did flip
    const c = cand(7);
    const wrote: string[] = [];
    const lost = { write: async (name: string) => { if (name.startsWith("pointers/")) throw new Error("writing pointers/riverside/current.json: 412"); wrote.push(name); return true; },
      read: async () => ({ body: Buffer.from(JSON.stringify(c.signed)), generation: "42" }) };
    expect(await flip("riverside", c, lost)).toBe(7);
    expect(wrote).toEqual(["releases/riverside/000007.json"]);
    const really = { ...lost, read: async () => ({ body: Buffer.from(JSON.stringify(cand(6).signed)), generation: "41" }) }; // the pointer is still the old one: a real failure
    await expect(flip("riverside", c, really)).rejects.toThrow(/412/);
    const gone = { ...lost, read: async () => { throw new Error("no answer"); } }; // cannot tell: say it failed, and say that it may not have
    await expect(flip("riverside", c, gone)).rejects.toThrow(/412.*could not be read back/s);
  });

  it("is made on the pointer the second look saw: if it changed since, there is no candidate", async () => {
    // review 2, finding 10: the precondition must cover the whole stretch from the second look to the flip
    const io = { current: async () => ({ payload: { seq: 6 }, generation: "43" }), list: async () => [], sign: async (payload: string) => ({ payload, sig: "s" }) };
    await expect(candidate("riverside", (seq: number) => ({ seq }), io, "41")).rejects.toThrow(/changed since it was looked at/);
    expect((await candidate("riverside", (seq: number) => ({ seq }), io, "43")).after).toBe("43");
  });

  it("is published even if its record cannot be written", async () => {
    const io = { write: async (name: string) => { if (name.startsWith("releases/")) throw new Error("503"); return true; } };
    expect(await flip("riverside", cand(9), io)).toBe(9);
  });
});

describe("the pointer", () => {
  it("names the build under the builds service's address for its environment, with its integrity and the API's revision", () => {
    const { info } = describeTheBuild(built(), "riverside");
    const p = pointerFor({ env: "riverside", seq: 12, signedAt: "2026-11-16T15:10:00Z", info, api: { build: "b", revision: "rev-9", bundle: "f".repeat(64) }, serviceUrl: "https://builds.example" });
    expect(p).toEqual({ v: 1, kind: "pointer", env: "riverside", seq: 12, signedAt: "2026-11-16T15:10:00Z", commit: "c".repeat(40), build: "20261116T143210Z-abc1234",
      client: { build: "20261116T143210Z-abc1234", root: "https://builds.example/riverside/20261116T143210Z-abc1234/", entry: "assets/index-a.js", css: ["assets/index-a.css"],
        integrity: { "assets/index-a.js": "sha384-x", "assets/index-a.css": "sha384-y" }, content: info.content, dataRoot: `https://builds.example/riverside/${info.data}/` },
      api: { build: "b", revision: "rev-9", bundle: "f".repeat(64) } });
  });
});

describe("what is read back from the bucket", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const signed = (payload: object, key = privateKey) => { const text = JSON.stringify(payload); return { payload: text, sig: signWith("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64") }; };
  const old = { v: 1, kind: "pointer", env: "riverside", seq: 4, signedAt: "t", commit: "c".repeat(40), build: "B",
    client: { build: "B", root: "https://builds.example/riverside/B/", entry: "assets/a.js", css: [], integrity: { "assets/a.js": "sha384-x" }, content: "f".repeat(64) }, api: { build: "B", revision: "rev-4", bundle: "" } };

  it("is used only when the release key signed it, and only as the kind it is", () => {
    expect(verified(signed(old), "pointer", publicKey).seq).toBe(4);
    const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    expect(() => verified(signed(old, stranger), "pointer", publicKey)).toThrow(/does not carry the release key's signature/); // written by someone who could not sign
    expect(() => verified({ payload: JSON.stringify({ ...old, seq: 5 }), sig: signed(old).sig }, "pointer", publicKey)).toThrow(/signature/);
    expect(() => verified(signed(old), "manifest", publicKey)).toThrow(/a signed pointer where a manifest belongs/);
    expect(() => verified(signed({ v: 1, kind: "manifest", env: "riverside", build: "B", files: {} }), "pointer", publicKey)).toThrow(/a signed manifest where a pointer belongs/);
    expect(verified(signed({ ...old, kind: undefined }), "pointer", publicKey).seq).toBe(4); // releases from before the kind was named, by their shape
    expect(() => verified(null, "pointer", publicKey)).toThrow();
  });

  it("gives a published build back whole, each file checked against the signed manifest (what a rollback puts on the site again)", async () => {
    // review 2, finding 6: after a rollback the site's own copy must be the build that is live, not the one rolled back
    const sha = (text: string) => createHash("sha256").update(text).digest("hex");
    const files = { "index.html": "<!doctype html><p>the page</p>", "build.json": '{"build":"B"}', "assets/index-a.js": "console.log(1)" };
    const manifest = signed({ v: 1, kind: "manifest", env: "riverside", build: "B", files: Object.fromEntries(Object.entries(files).map(([f, text]) => [f, { sha256: sha(text), bytes: text.length }])) });
    const bucket: Record<string, string> = { "manifests/riverside/B.json": JSON.stringify(manifest), ...Object.fromEntries(Object.values(files).map((text) => [`blobs/${sha(text)}`, text])) };
    const io = (b: Record<string, string>) => ({ read: async (name: string) => (b[name] === undefined ? null : { body: Buffer.from(b[name]!), generation: "1" }) });
    const out = mkdtempSync(join(tmpdir(), "exit12n-fetch-"));
    expect(await fetchTheBuild("riverside", "B", out, io(bucket), publicKey)).toEqual({ build: "B", files: 3, out });
    for (const [f, text] of Object.entries(files)) expect(readFileSync(join(out, f), "utf8")).toBe(text);

    const again = () => mkdtempSync(join(tmpdir(), "exit12n-fetch-"));
    await expect(fetchTheBuild("riverside", "C", again(), io(bucket), publicKey)).rejects.toThrow(/no build C/);
    const swapped = { ...bucket, [`blobs/${sha(files["index.html"])}`]: "<script>someone else's page</script>" }; // a writer of the bucket cannot change what goes on the site
    await expect(fetchTheBuild("riverside", "B", again(), io(swapped), publicKey)).rejects.toThrow(/not in the bucket as it was signed/);
    const stranger = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
    const forged = { ...bucket, "manifests/riverside/B.json": JSON.stringify(signed(JSON.parse(manifest.payload), stranger)) };
    await expect(fetchTheBuild("riverside", "B", again(), io(forged), publicKey)).rejects.toThrow(/signature/);
    const noPage = signed({ v: 1, kind: "manifest", env: "riverside", build: "B", files: { "build.json": { sha256: sha(files["build.json"]), bytes: 13 } } }); // published before the page itself was kept
    await expect(fetchTheBuild("riverside", "B", again(), io({ ...bucket, "manifests/riverside/B.json": JSON.stringify(noPage) }), publicKey)).rejects.toThrow(/before the page itself was kept/);
    const outside = signed({ v: 1, kind: "manifest", env: "riverside", build: "B", files: { "index.html": { sha256: sha(files["index.html"]), bytes: 1 }, "../../etc/x": { sha256: sha(files["build.json"]), bytes: 1 } } });
    await expect(fetchTheBuild("riverside", "B", again(), io({ ...bucket, "manifests/riverside/B.json": JSON.stringify(outside) }), publicKey)).rejects.toThrow(/not a path under the build/);
    const other = signed({ ...JSON.parse(manifest.payload), build: "A" }); // another build's manifest under this build's name
    await expect(fetchTheBuild("riverside", "B", again(), io({ ...bucket, "manifests/riverside/B.json": JSON.stringify(other) }), publicKey)).rejects.toThrow(/is the manifest of A/);
  });

  it("is never signed again whole: a pointer back to a release carries that release's page and API and nothing else", () => {
    const withData = pointerBackTo({ ...old, client: { ...old.client, dataRoot: `https://builds.example/riverside/data-${"a".repeat(32)}/` } }, 9, "t", "https://builds.example");
    expect(withData.client.dataRoot).toBe(`https://builds.example/riverside/data-${"a".repeat(32)}/`);
    expect(() => pointerBackTo({ ...old, client: { ...old.client, dataRoot: "https://evil.example/riverside/data-x/" } }, 9, "t", "https://builds.example")).toThrow(/data somewhere else/);
    const planted = { ...old, files: { "assets/x.js": { sha256: "0".repeat(64) } }, client: { ...old.client, api: "https://evil.example/api", root: old.client.root }, extra: "rides along" };
    const back = pointerBackTo(planted, 9, "2026-11-16T16:00:00Z", "https://builds.example");
    expect(back).toEqual({ v: 1, kind: "pointer", env: "riverside", seq: 9, signedAt: "2026-11-16T16:00:00Z", commit: "c".repeat(40), build: "B", back: 4,
      client: { build: "B", root: "https://builds.example/riverside/B/", entry: "assets/a.js", css: [], integrity: { "assets/a.js": "sha384-x" }, content: "f".repeat(64) },
      api: { build: "B", revision: "rev-4", bundle: "" } });
    expect(() => pointerBackTo({ ...old, client: { ...old.client, root: "https://builds.example/riverside/20270101T000000Z-abcdef0/" } }, 9, "t", "https://builds.example")).toThrow(/somewhere else/);
  });
});

describe("a signature", () => {
  it("turned from DER to r and s still verifies, whatever the lengths of r and s", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    for (let i = 0; i < 40; i++) { // short and long r and s both come up in forty goes
      const data = Buffer.from(`payload ${i}`);
      const raw = derToRaw(signWith("sha256", data, privateKey));
      expect(raw.length).toBe(64);
      expect(verify("sha256", data, { key: publicKey, dsaEncoding: "ieee-p1363" }, raw)).toBe(true);
    }
    expect(() => derToRaw(Buffer.from("not a signature"))).toThrow();
  });
});

describe("schema changes the fast lane may ship", () => {
  it("are a new table, a new index, or a new column old code can ignore", () => {
    for (const sql of ["-- a table\nCREATE TABLE IF NOT EXISTS voice_log (\n  id TEXT PRIMARY KEY, at BIGINT NOT NULL\n);\nCREATE INDEX IF NOT EXISTS voice_log_at ON voice_log (at);",
      "ALTER TABLE submissions ADD COLUMN note TEXT;", "ALTER TABLE submissions ADD COLUMN length_m DOUBLE PRECISION", "ALTER TABLE voice_log ADD COLUMN here TEXT NOT NULL DEFAULT ''"]) {
      expect(notAdditive(sql), sql).toBeNull();
    }
  });

  it("are nothing else", () => {
    for (const sql of ["DROP TABLE votes;", "ALTER TABLE submissions DROP COLUMN note;", "ALTER TABLE submissions ADD COLUMN note TEXT NOT NULL;", "ALTER TABLE submissions RENAME TO drawings;",
      "UPDATE submissions SET note = '';", "DELETE FROM votes;", "CREATE TABLE votes2 (id TEXT);", "CREATE UNIQUE INDEX IF NOT EXISTS u ON votes (device);",
      "ALTER TABLE submissions ADD COLUMN owner TEXT REFERENCES people (id);", "CREATE TABLE IF NOT EXISTS a (id TEXT); DROP TABLE b;", "ALTER TABLE submissions ALTER COLUMN note TYPE TEXT;"]) {
      expect(notAdditive(sql), sql).toMatch(/is not a new table/);
    }
  });

  it("stop the lane when a change file that has run is edited or removed, or a new one is more than additive", () => {
    const files: Record<string, string> = { "40-vote-on-proposals/schema-changes/98-log-the-voice.sql": "CREATE TABLE IF NOT EXISTS voice_log (id TEXT);",
      "40-vote-on-proposals/schema-changes/99-drop-it.sql": "DROP TABLE voice_log;" };
    const read = (p: string) => files[p]!;
    expect(schemaStops("A\t40-vote-on-proposals/schema-changes/98-log-the-voice.sql\nM\t40-vote-on-proposals/schema-changes/README.md\n", read)).toEqual([]);
    expect(schemaStops("A\t40-vote-on-proposals/schema-changes/99-drop-it.sql", read)[0]).toMatch(/99-drop-it\.sql: "DROP TABLE voice_log" is not/);
    expect(schemaStops("M\t40-vote-on-proposals/schema-changes/97-cache-decisions.sql", read)[0]).toMatch(/was changed/);
    expect(schemaStops("D\t40-vote-on-proposals/schema-changes/97-cache-decisions.sql", read)[0]).toMatch(/was removed/);
    expect(schemaStops("R100\t40-vote-on-proposals/schema-changes/97-a.sql\t40-vote-on-proposals/schema-changes/97-b.sql", read)[0]).toMatch(/was changed/);
    expect(schemaStops("", read)).toEqual([]);
  });
});
