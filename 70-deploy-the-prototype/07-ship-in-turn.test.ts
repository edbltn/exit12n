import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
sleep "$2"
`);
chmodSync(driver, 0o755);
afterAll(() => { rmSync(`/tmp/exit12n-ship-turn-${ENV}.lock`, { force: true }); });

const clean = { ...process.env, EXIT12N_IN_TURN: "", EXIT12N_TURN_ASKED: "", EXIT12N_TURN_WHAT: "" };
function ask(name: string, holdS: number, env: Record<string, string> = {}) {
  const child = spawn("bash", [driver, name, String(holdS)], { env: { ...clean, EXIT12N_PUBLISHER: name, ...env } });
  let out = "";
  child.stdout.on("data", (d) => { out += String(d); });
  child.stderr.on("data", (d) => { out += String(d); });
  return { out: () => out, done: new Promise<number | null>((resolve) => child.on("close", resolve)) };
}
const until = async (f: () => boolean) => { const end = Date.now() + 8000; while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 30)); return f(); };

describe.skipIf(!hasLockf)("the ship turn", () => {
  it("is one at a time; whoever waits is told who holds it and what for", async () => {
    writeFileSync(what, "abc1234");
    const first = ask("riverside-phone", 1.2);
    expect(await until(() => first.out().includes("ran: riverside-phone"))).toBe(true);
    const second = ask("riverside-live", 0);
    expect(await until(() => second.out().includes("it is held by riverside-phone"))).toBe(true);
    expect(second.out()).toContain("commit abc1234");
    expect(second.out()).not.toContain("ran: riverside-live"); // not while the first holds it
    expect(await first.done).toBe(0);
    expect(await second.done).toBe(0);
    expect(second.out()).toContain("ran: riverside-live");
  });

  it("does not run a command whose checkout moved while it waited", async () => {
    writeFileSync(what, "abc1234");
    const first = ask("riverside-phone", 1.0);
    await until(() => first.out().includes("ran: riverside-phone"));
    const second = ask("riverside-live", 0);
    await until(() => second.out().includes("it is held by"));
    writeFileSync(what, "def5678"); // someone committed in the worktree meanwhile
    expect(await second.done).toBe(1);
    expect(second.out()).toMatch(/asked for commit abc1234.*now.*commit def5678/s);
    expect(second.out()).not.toContain("ran: riverside-live");
    await first.done;
  });

  it("gives up after its wait and says who it waited for", async () => {
    writeFileSync(what, "abc1234");
    const first = ask("riverside-phone", 2.5);
    await until(() => first.out().includes("ran: riverside-phone"));
    const second = ask("riverside-live", 0, { EXIT12N_TURN_WAIT_S: "1" });
    expect(await second.done).toBe(75);
    expect(second.out()).toMatch(/no turn in 1 s.*held by riverside-phone/s);
    await first.done;
  });
});

describe("the ship command", () => {
  const ship = readFileSync(fileURLToPath(new URL("./80-ship-a-fix.sh", import.meta.url)), "utf8");
  const back = readFileSync(fileURLToPath(new URL("./85-roll-back-a-release.sh", import.meta.url)), "utf8");
  it("takes the same turn as the rollback, for the commit it was started on", () => {
    expect(ship).toContain('take_the_ship_turn "$ENVIRONMENT" "commit $(git rev-parse --short HEAD)"');
    expect(back).toContain('take_the_ship_turn "$ENVIRONMENT"');
    expect(readFileSync(HELPER, "utf8")).toContain('/tmp/exit12n-ship-turn-$env.lock'); // one lock, in one place
    expect(ship + back).not.toContain("/tmp/exit12n-ship-turn");
  });
  it("stops with a line, not a traceback, when the live pointer cannot be read, and takes its candidate's tag off however it ends", () => {
    // review 3, N5
    expect(ship.match(/\|\| stop "could not read the live pointer/g)?.length).toBe(2);
    expect(ship).toMatch(/trap '[^']*untag[^']*' EXIT/);
  });
  it("after a flip that failed, moves the API's traffic only through the one rule the rollback uses", () => {
    // review 3, N1: only if the traffic is still where this command put it, and beside whatever pointer is live by then
    expect(ship).toContain('put_the_traffic_back "$API_REV" "$SERVING" "$POINTER_GENERATION"');
    expect(back).toContain('put_the_traffic_back "$REV" "$SERVING" "$GENERATION"');
    expect(ship.match(/update-traffic/g)?.length).toBe(2); // to the new revision, and the tag's removal: never back by itself
  });
});
