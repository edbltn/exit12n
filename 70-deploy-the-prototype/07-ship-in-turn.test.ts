import { spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// The turn a ship or a rollback takes (review 3, N6): who holds it is written down and shown to whoever waits, a wait
// that gives up says who it waited for, and a command whose checkout moved while it waited does not run. Run on a lock
// of the test's own ("test-<pid>"), never an environment's. lockf is macOS's and FreeBSD's: skipped where there is none.
const HELPER = fileURLToPath(new URL("./07-ship-in-turn.sh", import.meta.url));
const hasLockf = spawnSync("sh", ["-c", "command -v lockf"]).status === 0;
const ENV = `test-${process.pid}`;
const dir = mkdtempSync(join(tmpdir(), "exit12n-turn-test-"));
const what = join(dir, "what");
const driver = join(dir, "driver.sh");
writeFileSync(driver, `#!/bin/bash
set -euo pipefail
. "${HELPER}"
take_the_ship_turn "${ENV}" "commit $(cat "${what}")" "$0" "$@"
echo "ran: $1"
n=0; while [ ! -e "${dir}/release-$1" ] && [ ! -e "${dir}/all-released" ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n + 1)); done   # holds the turn until the test lets go (a minute at most): no timing to race
`);
chmodSync(driver, 0o755);
const children: ReturnType<typeof spawn>[] = [];
// a test that fails must leave nothing running on a machine others share: every helper is told to let go, and killed
afterAll(() => {
  writeFileSync(join(dir, "all-released"), "");
  for (const c of children) if (c.exitCode === null) { try { process.kill(-c.pid!, "SIGKILL"); } catch { c.kill("SIGKILL"); } }
  rmSync(`/tmp/exit12n-ship-turn-${ENV}.lock`, { force: true });
  rmSync(dir, { recursive: true, force: true });
});

const clean = { ...process.env, EXIT12N_IN_TURN: "", EXIT12N_TURN_ASKED: "", EXIT12N_TURN_WHAT: "" };
function ask(name: string, env: Record<string, string> = {}) {
  const child = spawn("bash", [driver, name], { env: { ...clean, EXIT12N_PUBLISHER: name, ...env }, detached: true }); // its own process group, so its lockf and the script under it go with it
  children.push(child);
  let out = "";
  child.stdout.on("data", (d) => { out += String(d); });
  child.stderr.on("data", (d) => { out += String(d); });
  return { pid: child.pid, out: () => out, done: new Promise<number | null>((resolve) => child.on("close", resolve)), letGo: () => writeFileSync(join(dir, `release-${name}`), "") };
}
const until = async (f: () => boolean) => { const end = Date.now() + 20_000; while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 30)); return f(); };
const LOCK = `/tmp/exit12n-ship-turn-${ENV}.lock`;

describe.skipIf(!hasLockf)("the ship turn", () => {
  it("is one at a time; whoever waits is told who holds it and what for; the line is gone when the turn is", async () => {
    writeFileSync(what, "abc1234");
    const first = ask("phone-1");
    expect(await until(() => first.out().includes("ran: phone-1"))).toBe(true);
    expect(readFileSync(LOCK, "utf8")).toMatch(/^phone-1 \(driver\.sh, commit abc1234, since \d\d:\d\d:\d\d, pid \d+, in .+\)\n$/);
    const second = ask("live-1");
    expect(await until(() => second.out().includes("it is held by phone-1"))).toBe(true);
    expect(second.out()).toContain("commit abc1234");
    expect(second.out()).not.toContain("ran: live-1"); // not while the first holds it
    first.letGo();
    expect(await first.done).toBe(0);
    expect(await until(() => second.out().includes("ran: live-1"))).toBe(true);
    second.letGo();
    expect(await second.done).toBe(0);
    expect(readFileSync(LOCK, "utf8")).toBe(""); // nobody holds it: nobody is named
  }, 40_000);

  it("leaves no holder's line behind when the holder is interrupted", async () => {
    // review 4, item 5: the next to wait was told "an older copy of the script" held the turn
    writeFileSync(what, "abc1234");
    const first = ask("phone-5");
    expect(await until(() => first.out().includes("ran: phone-5"))).toBe(true);
    expect(readFileSync(LOCK, "utf8")).toContain("phone-5");
    process.kill(-first.pid!, "SIGINT"); // Ctrl-C: the whole group
    await first.done;
    expect(readFileSync(LOCK, "utf8")).toBe("");
  }, 40_000);

  it("does not run a command whose checkout moved while it waited", async () => {
    writeFileSync(what, "abc1234");
    const first = ask("phone-2");
    await until(() => first.out().includes("ran: phone-2"));
    const second = ask("live-2");
    await until(() => second.out().includes("it is held by"));
    writeFileSync(what, "def5678"); // someone committed in the worktree meanwhile
    first.letGo();
    expect(await second.done).toBe(1);
    expect(second.out()).toMatch(/asked for commit abc1234.*now.*commit def5678/s);
    expect(second.out()).not.toContain("ran: live-2");
    await first.done;
  }, 40_000);

  it("gives up after its wait and says who it waited for; a holder that wrote no line is not given another's name", async () => {
    writeFileSync(what, "abc1234");
    const first = ask("phone-3");
    await until(() => first.out().includes("ran: phone-3"));
    const second = ask("live-3", { EXIT12N_TURN_WAIT_S: "1" });
    expect(await second.done).toBe(75);
    expect(second.out()).toMatch(/no turn in 1 s.*held by phone-3/s);
    writeFileSync(LOCK, "someone-else (80-ship-a-fix.sh, commit 0000000, since 09:00:00, pid 999999, in /nowhere)\n"); // a line left by a command that is gone
    const third = ask("live-4", { EXIT12N_TURN_WAIT_S: "1" });
    expect(await third.done).toBe(75);
    expect(third.out()).not.toContain("someone-else");
    expect(third.out()).toContain("a command that wrote no line");
    first.letGo();
    await first.done;
  }, 40_000);
});

/** The script as a command, beside a fast-lane.json of the test's own that names the test's environment. */
function command(): string {
  const at = join(dir, "07-ship-in-turn.sh");
  copyFileSync(HELPER, at);
  writeFileSync(join(dir, "fast-lane.json"), JSON.stringify({ envs: { [ENV]: {} } }));
  return at;
}

describe.skipIf(!hasLockf)("a command run in the turn (a full deploy by hand)", () => {
  // 07-ship-in-turn.sh ENV COMMAND...: a full deploy of an environment on the fast lane (20-deploy-the-api.sh) takes the
  // same turn as a ship, so neither lands under the other's gate.
  it("waits for the turn like a ship, names itself as the holder, runs the command and ends with its status", async () => {
    writeFileSync(what, "abc1234");
    const first = ask("phone-6");
    expect(await until(() => first.out().includes("ran: phone-6"))).toBe(true);
    const mark = join(dir, "deployed");
    const child = spawn("bash", [command(), ENV, "sh", "-c", `cat "${LOCK}" > "${mark}"; exit 7`], { env: { ...clean, EXIT12N_PUBLISHER: "x12-plan" }, detached: true });
    children.push(child);
    let out = "";
    child.stdout.on("data", (d) => { out += String(d); });
    child.stderr.on("data", (d) => { out += String(d); });
    const done = new Promise<number | null>((resolve) => child.on("close", resolve));
    expect(await until(() => out.includes("it is held by phone-6"))).toBe(true);
    expect(() => readFileSync(mark)).toThrow(); // not while the ship holds the turn
    first.letGo();
    expect(await done).toBe(7);
    expect(readFileSync(mark, "utf8")).toMatch(/^x12-plan \(07-ship-in-turn\.sh, sh -c .*, since \d\d:\d\d:\d\d, pid \d+, in .+\)\n$/);
    expect(readFileSync(LOCK, "utf8")).toBe("");
    await first.done;
  }, 40_000);
  it("says how it is used when it is given no command, and takes no turn for an environment the fast lane does not have", () => {
    const r = spawnSync("bash", [command(), ENV], { encoding: "utf8", env: clean });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("07-ship-in-turn.sh ENV COMMAND");
    // a mistyped environment would lock a turn nobody else takes, and deploy under a ship that holds the real one
    const mark = join(dir, "ran-anyway");
    const typo = spawnSync("bash", [command(), `${ENV}-typo`, "sh", "-c", `: > "${mark}"`], { encoding: "utf8", env: clean });
    expect(typo.status).toBe(2);
    expect(typo.stderr).toContain(`${ENV}-typo is not one of the fast lane's environments`);
    expect(() => readFileSync(mark)).toThrow();
  });
});

describe("the ship command and the rollback", () => {
  // (what each does with the turn, a failed flip, a failed gate and an interrupt runs for real, with stand-ins, in
  // 80-ship-a-fix.test.ts and 85-roll-back-a-release.test.ts; what is left here is what only the text can say)
  const ship = readFileSync(fileURLToPath(new URL("./80-ship-a-fix.sh", import.meta.url)), "utf8");
  const back = readFileSync(fileURLToPath(new URL("./85-roll-back-a-release.sh", import.meta.url)), "utf8");
  it("take one turn, kept in one place, the ship for the commit it was started on", () => {
    expect(ship).toContain('take_the_ship_turn "$ENVIRONMENT" "commit $(git rev-parse --short HEAD)"');
    expect(back).toContain('take_the_ship_turn "$ENVIRONMENT"');
    expect(readFileSync(HELPER, "utf8")).toContain('/tmp/exit12n-ship-turn-$env.lock');
    expect(ship + back).not.toContain("/tmp/exit12n-ship-turn");
  });
  it("stop with a line, not a traceback, when the live pointer cannot be read", () => {
    // review 3, N5
    expect(ship.match(/\|\| stop "could not read the live pointer/g)?.length).toBe(2);
  });
  it("never move the API's traffic back but through the one rule", () => {
    expect(ship.match(/update-traffic/g)?.length).toBe(2); // to the new revision, and the tag's removal
    expect(back.match(/update-traffic/g)?.length).toBe(1); // to the release's revision
  });
});
