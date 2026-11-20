import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// The rollback command itself, run with stand-ins for gcloud, the release tool, lockf and the site's publish: what it
// asks of each, in what order, holding the turn or not, and what it does when a step fails. (Review 2, findings 6, 9
// and 10; review 3, N1.) Nothing here reaches Google or the site, and the turn is a lock of the test's own: the scripts
// run from a copy of their folder whose fast-lane.json names an environment "test-<pid>".
const HERE = fileURLToPath(new URL("./", import.meta.url));
const ENV = `test-${process.pid}`;
afterAll(() => { rmSync(`/tmp/exit12n-ship-turn-${ENV}.lock`, { force: true }); });

interface World {
  serving: string;
  flip?: "fails";
  traffic?: "fails";
  /** After this command's own move, Cloud Run says the traffic is here: someone else moved it. */
  movedBy?: string;
  /** What the pointer is when it is read again after the flip failed: someone else's release. */
  thenLive?: { generation: string; revision: string };
  /** The release that is live when the site's copy gets its turn (default 13: this rollback's own). */
  liveAtSiteCopy?: number;
  fetch?: "fails";
  /** After the flip failed, Cloud Run does not say where the traffic is. */
  cannotTell?: boolean;
  /** The pointer cannot be read when the site's copy gets its turn. */
  siteCopyCannotLook?: boolean;
  /** The release tool hangs at the flip (after the traffic has moved), until the command is interrupted. */
  hangsAtTheFlip?: boolean;
  /** The environment ships and goes back only on a go (Exit 12N's production). */
  guarded?: boolean;
  /** A go that is there before the command runs: its token, what it is for and when it was given. */
  go?: string;
}

function setUp(world: World, args: string[]) {
  const root = mkdtempSync(join(tmpdir(), "exit12n-back-test-"));
  const dir = join(root, "70-deploy-the-prototype"), bin = join(root, "bin"), calls = join(root, "calls.log"), state = join(root, "state");
  mkdirSync(dir); mkdirSync(bin); mkdirSync(state);
  for (const f of ["85-roll-back-a-release.sh", "07-ship-in-turn.sh"]) { copyFileSync(join(HERE, f), join(dir, f)); chmodSync(join(dir, f), 0o755); }
  const lane = JSON.parse(readFileSync(join(HERE, "fast-lane.json"), "utf8")) as { envs: Record<string, unknown> };
  writeFileSync(join(dir, "fast-lane.json"), JSON.stringify({ ...lane, envs: { [ENV]: { ...(lane.envs.riverside as object), ...(world.guarded ? { confirm: true } : {}) } } }));
  if (world.go) writeFileSync(join(state, `go-${ENV}`), `${world.go}\n`);
  const fake = (at: string, body: string) => { writeFileSync(at, `#!/bin/bash\nturn="\${EXIT12N_IN_TURN:+in the turn}"; turn="\${turn:-no turn}"\n${body}\n`); chmodSync(at, 0o755); };
  writeFileSync(join(state, "serving"), world.serving);
  fake(join(bin, "gcloud"), `
case "$*" in
  *"services describe"*) ${world.cannotTell ? `[ ! -f "${state}/flip-failed" ] || { echo "ERROR: (gcloud.run.services.describe) network" >&2; exit 1; };` : ""} echo "{\\"status\\":{\\"traffic\\":[{\\"revisionName\\":\\"old-tag\\",\\"percent\\":0,\\"tag\\":\\"c-1\\"},{\\"revisionName\\":\\"$(cat "${state}/serving")\\",\\"percent\\":100}]}}" ;;
  *"update-traffic"*) to="$(echo "$*" | sed 's/.*--to-revisions //; s/=100.*//')"; echo "traffic $to ($turn)" >> "${calls}"
    ${world.traffic === "fails" ? "echo denied >&2; exit 1" : `echo "${world.movedBy ?? "$to"}" > "${state}/serving"`} ;;
  *) echo "gcloud $*" >> "${calls}" ;;
esac`);
  const pointer = (seq: number, generation: string, revision: string) => JSON.stringify({ payload: { seq, client: { build: `page-${seq}` }, api: { revision } }, generation });
  fake(join(bin, "node"), `
shift; cmd="$1"; shift
echo "$cmd $* ($turn)" | sed 's#--out [^ ]*#--out OUT#; s#--file [^ ]*#--file FILE#' >> "${calls}"
case "$cmd" in
  current)
    if [ -f "${state}/flipped" ]; then ${world.siteCopyCannotLook ? 'echo "the bucket did not answer" >&2; exit 1;' : ""} echo '${pointer(world.liveAtSiteCopy ?? 13, "43", "rev-11")}'
    elif [ -f "${state}/flip-failed" ]; then echo '${world.thenLive ? pointer(14, world.thenLive.generation, world.thenLive.revision) : pointer(12, "42", "rev-12")}'
    else echo '${pointer(12, "42", "rev-12")}'; fi ;;
  back) echo '{"seq":13,"client":"page-11","api":{"revision":"rev-11"},"was":{"client":"page-12","seq":12}}' ;;
  flip) ${world.hangsAtTheFlip ? "sleep 60;" : ""} ${world.flip === "fails" ? `touch "${state}/flip-failed"; echo "writing pointers/${ENV}/current.json: 412" >&2; exit 1` : `touch "${state}/flipped"; echo '{}'`} ;;
  fetch) ${world.fetch === "fails" ? 'echo "page-11 was published before the page itself was kept in the bucket" >&2; exit 1' : "echo '{}'"} ;;
esac`);
  // the turn: a stand-in that says it was asked for, then runs the command as lockf does
  fake(join(bin, "lockf"), `
args="$*"
while [ $# -gt 0 ]; do case "$1" in -t) shift 2 ;; -*) shift ;; *) break ;; esac; done
shift
[ "$1" = true ] && exit 0
echo "the turn is asked for ($(echo "$args" | sed 's/.*-t \\([0-9]*\\) .*/wait \\1 s/'))" >> "${calls}"
exec "$@"`);
  fake(join(dir, "30-publish-the-site.sh"), `echo "the site's copy is published from a fetched build ($turn)" >> "${calls}"; [ -n "$EXIT12N_DIST" ] && [ "$EXIT12N_SITE_COPY" = 1 ]`);
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAST_LANE_TOKEN: "t", EXIT12N_IN_TURN: "", EXIT12N_TURN_ASKED: "", EXIT12N_TURN_WHAT: "", EXIT12N_TURN_WAIT_S: "", EXIT12N_GO_DIR: state };
  const did = (): string[] => { try { return readFileSync(calls, "utf8").trim().split("\n"); } catch { return []; } };
  return { root, command: [join(dir, "85-roll-back-a-release.sh"), "--env", ENV, ...args], env, did };
}

function rollBack(world: World, args = ["--to", "11"]) {
  const { root, command, env, did } = setUp(world, args);
  const ran = spawnSync("bash", command, { encoding: "utf8", env });
  const done = did();
  let go: string | null = null;
  try { go = readFileSync(join(root, "state", `go-${ENV}`), "utf8").trim(); } catch { /* no go */ }
  rmSync(root, { recursive: true, force: true });
  return { status: ran.status, out: ran.stdout, err: ran.stderr, did: done, go };
}

/** The same, interrupted (as Ctrl-C interrupts: the whole process group) once `when` is true of what it has done. */
function rollBackInterrupted(world: World, when: (did: string[]) => boolean, args = ["--to", "11"]) {
  const { root, command, env, did } = setUp(world, args);
  const child = spawn("bash", command, { env, detached: true });
  let err = "", sent = false;
  child.stderr.on("data", (d) => { err += String(d); });
  const watch = setInterval(() => { if (!sent && when(did())) { sent = true; process.kill(-child.pid!, "SIGINT"); } }, 50);
  return new Promise<{ status: number | null; err: string; did: string[] }>((resolve) => child.on("close", (status) => {
    clearInterval(watch);
    const done = did();
    rmSync(root, { recursive: true, force: true });
    resolve({ status, err, did: done });
  }));
}

describe("going back to a release", () => {
  it("waits for the turn, moves the API's traffic, flips a pointer made on the pointer it looked at, and puts the site's copy back", () => {
    const r = rollBack({ serving: "rev-12" });
    expect(r.did).toEqual([
      "the turn is asked for (wait 1800 s)", // behind a ship in progress, half an hour at most
      "current --env " + ENV + " --with-generation (in the turn)",
      "back --env " + ENV + " --to 11 --after 42 --out OUT (in the turn)",
      "traffic rev-11 (in the turn)",
      "flip --env " + ENV + " --file FILE (in the turn)",
      "fetch --env " + ENV + " --build page-11 --out OUT (in the turn)",
      "the site's copy is published from a fetched build (in the turn)",
    ]);
    expect(r.out).toContain("API: traffic moved from rev-12 to rev-11");
    expect(r.out).toContain("page: from page-12 (release 12) to page-11 (release 11, published again as release 13)");
    expect(r.out).toContain("--to 12"); // forward again is one command
    expect(r.status).toBe(0);
  });

  it("with --now waits for nothing before the flip (the site is broken for visitors); only the site's copy waits its turn", () => {
    // review 3, N1: a ship may hold the turn for minutes; an urgent rollback must not
    const r = rollBack({ serving: "rev-12" }, ["--to", "11", "--now"]);
    expect(r.did).toEqual([
      "current --env " + ENV + " --with-generation (no turn)",
      "back --env " + ENV + " --to 11 --after 42 --out OUT (no turn)",
      "traffic rev-11 (no turn)",
      "flip --env " + ENV + " --file FILE (no turn)",
      "the turn is asked for (wait 7200 s)",
      "current --env " + ENV + " --with-generation (in the turn)",
      "fetch --env " + ENV + " --build page-13 --out OUT (in the turn)",
      "the site's copy is published from a fetched build (in the turn)",
    ]);
    expect(r.status).toBe(0);
    // a ship that was in flight published after it: the site's copy is that ship's to refresh, not this rollback's
    const overtaken = rollBack({ serving: "rev-12", liveAtSiteCopy: 14 }, ["--to", "11", "--now"]);
    expect(overtaken.did.some((d) => d.startsWith("fetch") || d.startsWith("the site's copy"))).toBe(false);
    expect(overtaken.out).toContain("release 14 is live now");
    expect(overtaken.status).toBe(0);
  });

  it("says loudly, and not with exit 0, when the site's copy could not be put back", () => {
    const r = rollBack({ serving: "rev-12", fetch: "fails" });
    expect(r.err).toContain("THE SITE'S COPY WAS NOT PUT BACK");
    expect(r.err).toContain("before the page itself was kept"); // why
    expect(r.did.some((d) => d.startsWith("the site's copy"))).toBe(false);
    expect(r.status).toBe(4);
  });

  it("takes the revision it moves from, and back to, from Cloud Run and not from the records (a full deploy by hand is in no record)", () => {
    const r = rollBack({ serving: "rev-by-hand", flip: "fails" });
    expect(r.out).toContain("API: traffic moved from rev-by-hand to rev-11");
    expect(r.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-11 (in the turn)", "traffic rev-by-hand (in the turn)"]); // the pointer did not flip: the API goes back beside it
    expect(r.did.some((d) => d.startsWith("fetch"))).toBe(false); // and the site's copy is left alone
    expect(r.status).toBe(1);
  });

  it("after a flip that failed, puts the traffic beside whatever pointer is live, and only if it is still where it put it", () => {
    // review 3, N1: a ship and an emergency rollback may cross between the look and the flip
    const published = rollBack({ serving: "rev-12", flip: "fails", thenLive: { generation: "44", revision: "rev-14" } }, ["--to", "11", "--now"]);
    expect(published.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-11 (no turn)", "traffic rev-14 (no turn)"]); // someone's release 14 went live: the API goes beside it, not back to rev-12
    expect(published.err).toContain("someone else's release went live meanwhile");
    const moved = rollBack({ serving: "rev-12", flip: "fails", movedBy: "rev-theirs" }, ["--to", "11", "--now"]);
    expect(moved.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-11 (no turn)"]); // someone moved it after this command did: it is theirs
    expect(moved.err).toContain("left alone");
    expect([published.status, moved.status]).toEqual([1, 1]);
  });

  it("puts the traffic back as it was when it cannot tell where it is: never 'someone moved it' on no evidence", () => {
    // code review: a network blip took the flip and the question to Cloud Run with it
    const r = rollBack({ serving: "rev-12", flip: "fails", cannotTell: true });
    expect(r.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-11 (in the turn)", "traffic rev-12 (in the turn)"]);
    expect(r.err).not.toContain("left alone");
    const stuck = rollBack({ serving: "rev-12", flip: "fails", cannotTell: true, traffic: "fails" });
    expect(stuck.err).toContain("the pointer was left alone"); // (here the first move itself failed: nothing was moved)
  });

  it("with --now, a site's copy that never got published is said as loudly as without it", () => {
    const r = rollBack({ serving: "rev-12", siteCopyCannotLook: true }, ["--to", "11", "--now"]);
    expect(r.did.some((d) => d.startsWith("flip"))).toBe(true); // the rollback itself is live
    expect(r.err).toContain("THE SITE'S COPY WAS NOT PUT BACK");
    expect(r.err).toContain("--site-copy-of 13"); // and how to try again
    expect(r.err.match(/THE SITE'S COPY WAS NOT PUT BACK/g)?.length).toBe(1); // once
    expect(r.status).toBe(4);
  });

  it("interrupted between moving the traffic and flipping the pointer, puts the traffic back and says so", async () => {
    // review 4, item 4
    const r = await rollBackInterrupted({ serving: "rev-12", hangsAtTheFlip: true }, (did) => did.some((d) => d.startsWith("flip")));
    expect(r.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-11 (in the turn)", "traffic rev-12 (in the turn)"]);
    expect(r.err).toContain("INTERRUPTED after the API's traffic was sent to rev-11");
    expect(r.did.some((d) => d.startsWith("fetch"))).toBe(false);
    expect(r.status).toBe(130);
  }, 30_000);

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
});

describe("going back on a guarded environment (Exit 12N's production)", () => {
  const at = () => Math.floor(Date.now() / 1000);
  it("refuses without a go for going back, and with a go that was given for a ship; the list needs none", () => {
    const none = rollBack({ serving: "rev-12", guarded: true });
    expect(none.err).toMatch(/REFUSED: .* only on a go/);
    expect(none.did).toEqual([]);
    expect(none.status).toBe(3);
    const forAShip = rollBack({ serving: "rev-12", guarded: true, go: `the-token ${"a".repeat(40)} ${at()}` }, ["--to", "11", "--confirm", "the-token"]);
    expect(forAShip.err).toMatch(/REFUSED: the go was given for aaaaaaa, not for back/);
    expect(forAShip.did).toEqual([]);
    const list = rollBack({ serving: "rev-12", guarded: true }, ["--list"]);
    expect(list.did.some((d) => d.startsWith("list --env"))).toBe(true);
    expect(list.status).toBe(0);
  });
  it("goes back on a go given for going back, and the go is then spent", () => {
    const r = rollBack({ serving: "rev-12", guarded: true, go: `the-token back ${at()}` }, ["--to", "11", "--confirm", "the-token"]);
    expect(r.did).toContain("traffic rev-11 (in the turn)");
    expect(r.did).toContain("flip --env " + ENV + " --file FILE (in the turn)");
    expect(r.go).toBeNull();
    expect(r.status).toBe(0);
  });
});
