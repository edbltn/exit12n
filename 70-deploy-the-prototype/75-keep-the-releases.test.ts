import { createHash, generateKeyPairSync, sign as signWith, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain module that node runs as it is
import { derToRaw, describeTheBuild, notAdditive, pointerFor, schemaStops } from "./75-keep-the-releases.mjs";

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
  it("lists every file but the page itself, each by its hash", () => {
    const { info, manifest } = describeTheBuild(built(), "riverside");
    expect(Object.keys(manifest.files).sort()).toEqual(["10-fetch-the-ground/data/site.json", "assets/index-a.css", "assets/index-a.js", "build.json"]);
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
  });

  it("is refused when it was built from files that are not a commit, for another environment, or names a file it lacks", () => {
    expect(() => describeTheBuild(built({ build: "20261116T143210Z-abc1234-dirty" }), "riverside")).toThrow(/clean commit/);
    expect(() => describeTheBuild(built({ build: "dev" }), "riverside")).toThrow(/clean commit/);
    expect(() => describeTheBuild(built({ env: "production" }), "riverside")).toThrow(/built for "production"/);
    expect(() => describeTheBuild(built({ entry: "assets/missing.js" }), "riverside")).toThrow(/not in/);
  });
});

describe("the pointer", () => {
  it("names the build under the builds service's address for its environment, with its integrity and the API's revision", () => {
    const { info } = describeTheBuild(built(), "riverside");
    const p = pointerFor({ env: "riverside", seq: 12, signedAt: "2026-11-16T15:10:00Z", info, api: { build: "b", revision: "rev-9", bundle: "f".repeat(64) }, serviceUrl: "https://builds.example" });
    expect(p).toEqual({ v: 1, env: "riverside", seq: 12, signedAt: "2026-11-16T15:10:00Z", commit: "c".repeat(40), build: "20261116T143210Z-abc1234",
      client: { build: "20261116T143210Z-abc1234", root: "https://builds.example/riverside/20261116T143210Z-abc1234/", entry: "assets/index-a.js", css: ["assets/index-a.css"],
        integrity: { "assets/index-a.js": "sha384-x", "assets/index-a.css": "sha384-y" }, content: info.content },
      api: { build: "b", revision: "rev-9", bundle: "f".repeat(64) } });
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
