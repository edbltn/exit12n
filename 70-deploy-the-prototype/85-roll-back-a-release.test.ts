import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The rollback command itself, run with stand-ins for gcloud and the release tool on its PATH: what it asks of each, in
// what order, and what it does when a step fails. (Review 2, findings 6, 9 and 10. Nothing here reaches Google or the
// site: the stand-ins answer, and the fetch of the build is made to fail so the site's copy is never published.)
const SCRIPT = fileURLToPath(new URL("./85-roll-back-a-release.sh", import.meta.url));

function rollBack(world: { serving: string; flip?: "fails"; traffic?: "fails" }, args = ["--to", "11"]) {
  const bin = mkdtempSync(join(tmpdir(), "exit12n-back-test-"));
  const calls = join(bin, "calls.log");
  const fake = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  fake("gcloud", `
case "$*" in
  *"services describe"*) echo '{"status":{"traffic":[{"revisionName":"old-tag","percent":0,"tag":"c-1"},{"revisionName":"${world.serving}","percent":100}]}}' ;;
  *"update-traffic"*) echo "traffic $(echo "$*" | sed 's/.*--to-revisions //')" >> "${calls}"; ${world.traffic === "fails" ? "echo denied >&2; exit 1" : "true"} ;;
  *) echo "gcloud $*" >> "${calls}" ;;
esac`);
  fake("node", `
shift; cmd="$1"; shift
echo "$cmd $*" | sed 's#--out [^ ]*#--out OUT#' >> "${calls}"
case "$cmd" in
  current) echo '{"payload":{"seq":12},"generation":"42"}' ;;
  back) echo '{"seq":13,"client":"page-11","api":{"revision":"rev-11"},"was":{"client":"page-12","seq":12}}' ;;
  flip) ${world.flip === "fails" ? 'echo "writing pointers/riverside/current.json: 412" >&2; exit 1' : "echo '{}'"} ;;
  fetch) echo "page-11 was published before the page itself was kept in the bucket" >&2; exit 1 ;;
esac`);
  const ran = spawnSync("bash", [SCRIPT, "--env", "riverside", ...args], { encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAST_LANE_TOKEN: "t", EXIT12N_IN_TURN: "riverside" } }); // the turn is the caller's here: the test must not wait behind a real ship
  let did: string[] = [];
  try { did = readFileSync(calls, "utf8").trim().split("\n"); } catch { /* nothing was called */ }
  return { status: ran.status, out: ran.stdout, err: ran.stderr, did };
}

describe("going back to a release", () => {
  it("moves the API's traffic, then flips a pointer made on the pointer it looked at, then puts the site's copy back or says loudly that it could not", () => {
    const r = rollBack({ serving: "rev-12" });
    expect(r.did).toEqual([
      "current --env riverside --with-generation",
      "back --env riverside --to 11 --after 42 --out OUT",
      "traffic rev-11=100",
      "flip --env riverside --file " + r.did[3]!.split("--file ")[1],
      "fetch --env riverside --build page-11 --out OUT",
    ]);
    expect(r.out).toContain("API: traffic moved from rev-12 to rev-11");
    expect(r.out).toContain("page: from page-12 (release 12) to page-11 (release 11, published again as release 13)");
    expect(r.out).toContain("--to 12"); // forward again is one command
    expect(r.err).toContain("THE SITE'S COPY WAS NOT PUT BACK"); // release 13 is live, the fallback copy is not: loud, and not exit 0
    expect(r.status).toBe(4);
  });

  it("takes the revision it moves from, and back to, from Cloud Run and not from the records (a full deploy by hand is in no record)", () => {
    const r = rollBack({ serving: "rev-by-hand", flip: "fails" });
    expect(r.out).toContain("API: traffic moved from rev-by-hand to rev-11");
    expect(r.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-11=100", "traffic rev-by-hand=100"]); // the pointer did not flip: the API goes back beside it
    expect(r.err).toContain("what is live is what was live");
    expect(r.did.some((d) => d.startsWith("fetch"))).toBe(false); // and the site's copy is left alone
    expect(r.status).toBe(1);
  });

  it("leaves the pointer alone when the traffic could not be moved, and the traffic alone when the API is already there", () => {
    const stuck = rollBack({ serving: "rev-12", traffic: "fails" });
    expect(stuck.did.some((d) => d.startsWith("flip"))).toBe(false);
    expect(stuck.err).toContain("the pointer was left alone");
    expect(stuck.status).toBe(1);
    const there = rollBack({ serving: "rev-11" });
    expect(there.did.some((d) => d.startsWith("traffic"))).toBe(false);
    expect(there.out).toContain("API: stays on rev-11");
    expect(there.did.some((d) => d.startsWith("flip"))).toBe(true);
  });

  it("asks for the environment's ship turn before anything else, and takes nothing for a list", () => {
    const script = readFileSync(SCRIPT, "utf8");
    const turn = script.indexOf('exec lockf -k -t 7200 "$TURN"'), first = script.indexOf("releases current");
    expect(turn).toBeGreaterThan(0);
    expect(turn).toBeLessThan(first);
    expect(script).toContain('TURN="/tmp/exit12n-ship-turn-$ENVIRONMENT.lock"');
    expect(readFileSync(fileURLToPath(new URL("./80-ship-a-fix.sh", import.meta.url)), "utf8")).toContain('TURN="/tmp/exit12n-ship-turn-$ENVIRONMENT.lock"'); // one lock, the same for both
  });
});
