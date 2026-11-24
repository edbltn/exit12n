import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// a world names its own gate: the real lane's Riverside entry (light since 11/24) gives only the folder, the area and the service
const withoutGate = ({ gate: _gate, ...rest }: Record<string, unknown>) => rest;

// The ship command itself, run from its first line to its last with stand-ins for everything outside it: git, gcloud,
// the release tool and the gate (node), npx, curl, lockf, the build and the site's publish. What it asks of each, in
// what order, and what it does when the flip fails, when its gate fails, and when it is interrupted between moving the
// API's traffic and flipping the pointer. (Review 3, N1 and N5; review 4, items 3 and 4.) Nothing here reaches Google,
// GitHub or the site, and the turn is a lock of the test's own: the scripts run from a copy of their folder whose
// fast-lane.json names an environment "test-ship-<pid>-<n>", one for each run, so the tests run at once.
const HERE = fileURLToPath(new URL("./", import.meta.url));
const ENV = `test-ship-${process.pid}`;
const BUILD = "20261116T000000Z-abc1234", LIVE = "20261115T000000Z-aaa1111", SHA = "f".repeat(64);
const roots: string[] = [], children: ReturnType<typeof spawn>[] = [], envs: string[] = [];
afterAll(() => {
  for (const c of children) if (c.exitCode === null) { try { process.kill(-c.pid!, "SIGKILL"); } catch { /* gone */ } }
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  for (const e of envs) rmSync(`/tmp/exit12n-ship-turn-${e}.lock`, { force: true });
});

interface World {
  flip?: "fails";
  /** What the pointer is when it is read again after the flip failed: someone else's release. */
  thenLive?: { generation: string; revision: string };
  /** A gate job that fails. */
  vitest?: "fails";
  /** The release tool hangs where the pointer is signed (after the traffic has moved), until the command is interrupted. */
  hangs?: "signing";
  /** What the environment's entry in fast-lane.json says over Riverside's (a branch it serves, a light gate, a guard). */
  lane?: Record<string, unknown>;
  /** What the command is given after --env. */
  args?: string[];
  /** The commit at the head of the branch on origin (the checkout is at HEAD_SHA). */
  remote?: string;
  /** The load a phone makes, checked after the flip where the gate is light: a FAIL verdict every time, a FAIL and then
   *  a PASS, or a check that ends with no verdict (the browser did not start). */
  load?: "fails" | "fails once" | "gives no verdict";
  /** Nobody gets the machine's headless lock: lockf gives up with 75. */
  headlessLock?: "busy";
  /** What is on the site was published by the Actions after the live pointer was signed. */
  site?: "the Actions' deploy";
  /** The Actions build this environment's page against a shield (their repository variable), or GitHub does not answer. */
  shield?: "set" | "no answer";
  /** While the gate runs, the API's traffic moves to a revision of the Actions': of this very commit, or of another. */
  meanwhile?: "the Actions deploy this commit" | "someone deploys another commit";
  /** A go that is there before the command runs: its token, what it is for and when it was given. */
  go?: string;
  /** The unit tests end only once the page is built (or after twenty seconds, if nothing builds it meanwhile). */
  unitTests?: "slow";
}
const HEAD_SHA = `abc1234${"0".repeat(33)}`;

function ship(world: World, interruptWhen?: (did: string[]) => boolean) {
  const env = `${ENV}-${envs.length + 1}`; // this run's own environment, and so its own turn
  envs.push(env);
  const root = mkdtempSync(join(tmpdir(), "exit12n-ship-test-"));
  roots.push(root);
  const dir = join(root, "70-deploy-the-prototype"), bin = join(root, "bin"), calls = join(root, "calls.log"), state = join(root, "state");
  for (const d of [dir, bin, state, join(root, ".venv", "bin")]) mkdirSync(d, { recursive: true });
  for (const f of ["80-ship-a-fix.sh", "07-ship-in-turn.sh"]) { copyFileSync(join(HERE, f), join(dir, f)); chmodSync(join(dir, f), 0o755); }
  const lane = JSON.parse(readFileSync(join(HERE, "fast-lane.json"), "utf8")) as { envs: Record<string, unknown> };
  writeFileSync(join(dir, "fast-lane.json"), JSON.stringify({ ...lane, envs: { [env]: { ...withoutGate(lane.envs.riverside as Record<string, unknown>), ...world.lane } } }));
  if (world.go) writeFileSync(join(state, `go-${env}`), `${world.go}\n`);
  const fake = (at: string, body: string) => { writeFileSync(at, `#!/bin/bash\n${body}\n`); chmodSync(at, 0o755); };
  writeFileSync(join(state, "serving"), "rev-old");
  // the checkout
  fake(join(bin, "git"), `
case "$*" in
  "status --porcelain"*) ;;
  "ls-remote origin "*) echo "origin was asked for $3" >> "${calls}"; printf '%s\\t%s\\n' "${world.remote ?? HEAD_SHA}" "$3" ;;
  "rev-parse --verify"*) case "$4" in abc1234*) echo ${HEAD_SHA} ;; *) exit 1 ;; esac ;;
  "rev-parse HEAD") echo ${HEAD_SHA} ;;
  "rev-parse --short"*) echo abc1234 ;;
  "rev-parse --git-dir") echo .git ;;
  "branch -r --contains"*) echo "  origin/a-pushed-branch" ;;
esac
exit 0`);
  fake(join(dir, "05-name-the-build.sh"), `echo ${BUILD}`);
  fake(join(dir, "10-build-the-client.sh"), `echo "the page is built" >> "${calls}"; echo "built against $EXIT12N_API_URL" >> "${calls}"
${world.meanwhile ? `echo rev-actions > "${state}/serving"; echo "${world.meanwhile === "the Actions deploy this commit" ? BUILD : "20261116T010000Z-bbb2222"}" > "${state}/meanwhile"` : ""}`);
  fake(join(dir, "15-stage-the-api.sh"), `mkdir -p "$1"`);
  writeFileSync(join(dir, "72-pack-the-api.py"), `import sys\nprint("key-1" if "--image-key" in sys.argv else "${SHA}")\n`);
  fake(join(dir, "30-publish-the-site.sh"), `echo "the site's copy is published" >> "${calls}"`);
  fake(join(dir, "85-roll-back-a-release.sh"), `echo "rolled back: $* (the turn asked for: $EXIT12N_TURN_WHAT)" >> "${calls}"`);
  // the gates
  // (the unit tests say what they were asked to run, when they start and when they end)
  fake(join(bin, "npx"), `case "$*" in *vitest*) echo "the unit tests start: $*" >> "${calls}"; ${world.unitTests === "slow" ? `n=0; until grep -q "the page is built" "${calls}" || [ $n -ge 100 ]; do sleep 0.2; n=$((n + 1)); done;` : ""} echo "the unit tests end" >> "${calls}"; ${world.vitest === "fails" ? 'echo " FAIL  a test"; exit 1' : "exit 0"} ;; esac; exit 0`);
  fake(join(root, ".venv", "bin", "python"), "exit 0");
  // GitHub: the repository variable that names a shield, where the Actions build the page against one
  fake(join(bin, "gh"), `
case "$*" in "variable get EXIT12N_SHIELD_URL_"*) echo "GitHub was asked for $3" >> "${calls}"
  ${world.shield === "set" ? "echo https://shield.example/" : world.shield === "no answer" ? 'echo "HTTP 502: Bad Gateway" >&2; exit 1' : 'echo "variable $3 was not found" >&2; exit 1'} ;; esac`);
  // Cloud Run
  fake(join(bin, "gcloud"), `
case "$*" in
  "auth print-access-token") echo a-token ;;
  *"services describe"*) tagged=""; [ ! -f "${state}/tagged" ] || tagged=',{"revisionName":"rev-new","percent":0,"tag":"c-abc1234"}'
    echo "{\\"status\\":{\\"url\\":\\"https://api.example\\",\\"traffic\\":[{\\"revisionName\\":\\"$(cat "${state}/serving")\\",\\"percent\\":100}$tagged]},\\"spec\\":{\\"template\\":{\\"spec\\":{\\"containers\\":[{\\"image\\":\\"an-image\\",\\"env\\":[{\\"name\\":\\"EXIT12N_IMAGE_KEY\\",\\"value\\":\\"key-1\\"}]}]}}}}" ;;
  *"run deploy"*) touch "${state}/tagged"; echo "a candidate revision is deployed with no traffic" >> "${calls}" ;;
  *"--remove-tags"*) rm -f "${state}/tagged"; echo "the candidate's tag is taken off" >> "${calls}" ;;
  *"update-traffic"*) to="$(echo "$*" | sed 's/.*--to-revisions //; s/=100.*//')"; echo "traffic $to" >> "${calls}"; echo "$to" > "${state}/serving" ;;
esac`);
  // the site, the API's health, the bundle's upload, the builds service
  fake(join(bin, "curl"), `
url=""; out=""; prev=""
for a in "$@"; do case "$a" in http*) url="$a" ;; esac; [ "$prev" != -o ] || out="$a"; prev="$a"; done
case "$url" in
  *storage.googleapis.com/upload*) echo '{}' > "$out"; printf 200 ;;
  *c-abc1234---*/api/health) echo '{"build":"${BUILD}","bundle":"${SHA}"}' ;;
  */api/health) if [ -f "${state}/meanwhile" ]; then echo "{\\"build\\":\\"$(cat "${state}/meanwhile")\\",\\"bundle\\":\\"\\"}"; else echo '{"build":"${LIVE}","bundle":"${"e".repeat(64)}"}'; fi ;;
  */build.json*) echo '{"build":"${LIVE}"${world.site ? ',"publishedAt":"2026-11-15T12:00:00Z"' : ""}}' ;;
  */current.json) echo '{"payload":"{\\"seq\\":15}","sig":"s"}' ;;
esac`);
  const pointer = (seq: number, generation: string, revision: string) => JSON.stringify({ payload: { seq, signedAt: "2026-11-15T06:00:00.000Z", client: { build: LIVE }, api: { revision } }, generation });
  // the release tool, and the gate's headless stage
  fake(join(bin, "node"), `
case "$1" in
  *06-pass-the-quick-gate.mjs) echo "the headless gate ran" >> "${calls}"; echo "The quick gate's headless stage: PASS"; exit 0 ;;
  *79-load-through-the-loader.mjs) echo "the load is checked, at $(echo "$*" | sed 's/.*--site \\([^ ]*\\).*/\\1/')" >> "${calls}"
    n=$(( $(cat "${state}/loads" 2>/dev/null || echo 0) + 1 )); echo $n > "${state}/loads"
    ${world.load === "fails" ? 'echo "Load through the loader: FAIL"; exit 1' : world.load === "fails once" ? '[ $n -gt 1 ] || { echo "Load through the loader: FAIL"; exit 1; }; echo "Load through the loader: PASS"; exit 0'
      : world.load === "gives no verdict" ? 'echo "browserType.launch: the browser did not start" >&2; exit 1' : 'echo "Load through the loader: PASS"; exit 0'} ;;
esac
shift; cmd="$1"; shift
out=""; prev=""; for a in "$@"; do [ "$prev" != --out ] || out="$a"; prev="$a"; done
case "$cmd $*" in
  current*) if [ -f "${state}/flip-failed" ]; then echo '${world.thenLive ? pointer(16, world.thenLive.generation, world.thenLive.revision) : pointer(14, "42", "rev-old")}'; else echo '${pointer(14, "42", "rev-old")}'; fi ;;
  candidate*--after*) echo "the pointer is signed, on generation $(echo "$*" | sed 's/.*--after \\([0-9]*\\).*/\\1/'), for the API on $(echo "$*" | sed 's/.*--api-revision \\([^ ]*\\).*/\\1/')" >> "${calls}"
    ${world.hangs === "signing" ? "sleep 60" : ""}
    echo signed > "$out"; echo '{}' ;;
  candidate*) echo signed > "$out"; echo '{}' ;;
  flip*) ${world.flip === "fails" ? `touch "${state}/flip-failed"; echo "writing pointers/${env}/current.json: 412" >&2; exit 1` : `echo "the pointer is flipped" >> "${calls}"; echo '{"seq":15}'`} ;;
  *) echo '{}' ;;
esac`);
  // the turn and the headless lock: stand-ins that run the command as lockf does
  fake(join(bin, "lockf"), `
while [ $# -gt 0 ]; do case "$1" in -t) shift 2 ;; -*) shift ;; *) break ;; esac; done
case "$1" in *ship-turn*) turn=1 ;; *) turn="" ;; esac
shift
[ "$1" = true ] && exit 0
[ -z "$turn" ] || echo "the turn is taken" >> "${calls}"
${world.headlessLock === "busy" ? '[ -n "$turn" ] || exit 75' : ""}
exec "$@"`);
  const child = spawn("bash", [join(dir, "80-ship-a-fix.sh"), "--env", env, ...(world.args ?? [])], { detached: true, // a process group of its own, as a terminal gives a command, so an interrupt reaches all of it
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: root, EXIT12N_IN_TURN: "", EXIT12N_TURN_ASKED: "", EXIT12N_TURN_WHAT: "", EXIT12N_TURN_WAIT_S: "", EXIT12N_PUBLISHER: "the-test", EXIT12N_GO_DIR: state } });
  children.push(child);
  let out = "", err = "";
  child.stdout.on("data", (d) => { out += String(d); });
  child.stderr.on("data", (d) => { err += String(d); });
  const did = (): string[] => { try { return readFileSync(calls, "utf8").trim().split("\n"); } catch { return []; } };
  let interrupted = false;
  const watch = interruptWhen ? setInterval(() => { if (!interrupted && interruptWhen(did())) { interrupted = true; process.kill(-child.pid!, "SIGINT"); } }, 50) : undefined;
  return new Promise<{ status: number | null; out: string; err: string; did: string[]; untilDid: (line: string) => Promise<boolean>; left: string[]; go: string | null; env: string }>((resolve) => child.on("close", (status) => {
    clearInterval(watch);
    const untilDid = async (line: string) => { const end = Date.now() + 5000; while (!did().includes(line) && Date.now() < end) await new Promise((r) => setTimeout(r, 50)); return did().includes(line); };
    let left: string[] = [];
    try { left = readFileSync(`/tmp/exit12n-ship-turn-${env}.lock`, "utf8").split("\n").filter(Boolean); } catch { /* no lock file */ }
    let go: string | null = null;
    try { go = readFileSync(join(state, `go-${env}`), "utf8").trim(); } catch { /* no go */ }
    resolve({ status, out, err, did: did(), untilDid, left, go, env });
  }));
}

// (every run has an environment, a folder and a turn of its own, so the tests run at once)
describe.concurrent("the ship command", () => {
  describe("shipping a fix", () => {
    it("takes the turn, builds, gates beside a candidate revision, looks again, moves the traffic, signs on the pointer it looked at, flips, and refreshes the site's copy", async () => {
      const r = await ship({});
      expect(r.out).toContain(`== PUBLISHED release 15 of ${r.env}: page ${BUILD}, API ${BUILD} on rev-new`);
      const order = ["the turn is taken", "the page is built", "a candidate revision is deployed with no traffic", "traffic rev-new",
        "the pointer is signed, on generation 42, for the API on rev-new", "the pointer is flipped", "the site's copy is published"];
      expect(r.did.filter((d) => order.includes(d))).toEqual(order);
      expect(await r.untilDid("the candidate's tag is taken off")).toBe(true);
      expect(r.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-new"]);
      expect(r.left).toEqual([]); // the holder's line is gone with the turn
      expect(r.status).toBe(0);
    }, 60_000);

    it("after a flip that failed, puts the API's traffic back beside the pointer that is live, and takes the candidate's tag off", async () => {
      // review 3, N1 and N5, run for real
      const r = await ship({ flip: "fails" });
      expect(r.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-new", "traffic rev-old"]);
      expect(r.err).toContain("the API's traffic is back on rev-old");
      expect(r.err).toContain("STOPPED: the pointer was not flipped");
      expect(r.out).not.toContain("PUBLISHED");
      expect(r.did).not.toContain("the site's copy is published");
      expect(await r.untilDid("the candidate's tag is taken off")).toBe(true);
      expect(r.status).toBe(1);

      const overtaken = await ship({ flip: "fails", thenLive: { generation: "44", revision: "rev-theirs" } }); // someone's release went live between the look and the flip
      expect(overtaken.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-new", "traffic rev-theirs"]);
      expect(overtaken.status).toBe(1);
    }, 60_000);

    it("takes the candidate's tag off when its gate fails, and publishes nothing", async () => {
      const r = await ship({ vitest: "fails" });
      expect(r.err).toContain("STOPPED: the quick gate failed: vitest");
      expect(r.did.some((d) => d.startsWith("traffic") || d.startsWith("the pointer is"))).toBe(false);
      expect(await r.untilDid("the candidate's tag is taken off")).toBe(true);
      expect(r.status).toBe(1);
    }, 60_000);

    it("interrupted between moving the traffic and flipping the pointer, puts the traffic back and says so", async () => {
      // review 4, item 4: Ctrl-C while the pointer is being signed used to leave the new API serving beside the old pointer, with nothing printed
      const r = await ship({ hangs: "signing" }, (did) => did.some((d) => d.startsWith("the pointer is signed")));
      expect(r.did.filter((d) => d.startsWith("traffic"))).toEqual(["traffic rev-new", "traffic rev-old"]);
      expect(r.err).toContain("INTERRUPTED");
      expect(r.err).toContain("the API's traffic is back on rev-old");
      expect(r.did).not.toContain("the pointer is flipped");
      expect(await r.untilDid("the candidate's tag is taken off")).toBe(true);
      expect(r.left).toEqual([]); // review 4, item 5: the holder's line does not outlive an interrupted turn
      expect(r.status).toBe(130);
    }, 60_000);
  });

  describe("shipping to an environment that serves a branch (staging)", () => {
    // Exit 12N's staging: every edit is a commit pushed to its branch, and the gate is light, so a change is on the page
    // in about a minute. The load a phone makes is checked after the flip, and a release that fails it is rolled back.
    const staging = { branch: "staging", gate: "light", site: "newer" };

    it("ships only the commit that is pushed to its branch, or to the branch it is given", async () => {
      const ahead = await ship({ lane: staging, remote: "d".repeat(40) });
      expect(ahead.did).toContain("origin was asked for refs/heads/staging");
      expect(ahead.err).toContain("STOPPED");
      expect(ahead.err).toContain("git push origin HEAD:staging");
      expect(ahead.did).not.toContain("the page is built");
      expect(ahead.status).toBe(1);

      const named = await ship({ lane: staging, args: ["--branch", "panel-phases"] });
      expect(named.did).toContain("origin was asked for refs/heads/panel-phases");
      expect(named.did).not.toContain("origin was asked for refs/heads/staging");
      expect(named.out).toContain(`== PUBLISHED release 15 of ${named.env}`);
      expect(named.status).toBe(0);
    }, 60_000);

    it("flips with no headless stage before it, then checks the load a phone makes at the environment's own address, then refreshes the site's copy", async () => {
      const r = await ship({ lane: staging, unitTests: "slow" });
      // the unit tests, without the deploy tools' own and the checks that time something, start before the build and run beside it and the look at what is live
      const beside = ["the unit tests start: vitest run --exclude 70-deploy-the-prototype/** --exclude **/check-it-works/** --retry 2", "the page is built", "the unit tests end"];
      expect(r.did.filter((d) => beside.includes(d))).toEqual(beside);
      const order = ["the turn is taken", "the page is built", "a candidate revision is deployed with no traffic", "traffic rev-new",
        "the pointer is signed, on generation 42, for the API on rev-new", "the pointer is flipped", "the load is checked, at https://sphericalharmonics.org/riverside/", "the site's copy is published"];
      expect(r.did.filter((d) => order.includes(d))).toEqual(order);
      expect(r.did).not.toContain("the headless gate ran");
      expect(r.did.some((d) => d.startsWith("rolled back"))).toBe(false);
      expect(r.status).toBe(0);
    }, 60_000);

    it("rolls a release back when its load fails after the flip, and says so; with --keep it leaves it live, and says that", async () => {
      const r = await ship({ lane: staging, load: "fails" });
      expect(r.out).toContain(`== PUBLISHED release 15 of ${r.env}`);
      expect(r.did.filter((d) => d.startsWith("the load is checked")).length).toBe(2); // a second look before anything is undone
      expect(r.did).toContain("rolled back: --env " + r.env + " --to 14 (the turn asked for: back to release 14)");
      expect(r.err).toContain("ROLLED BACK to release 14");
      expect(r.err).toContain("--keep");
      expect(r.did).not.toContain("the site's copy is published"); // the rollback puts the site's copy back itself
      expect(r.status).toBe(5);

      const kept = await ship({ lane: staging, load: "fails", args: ["--keep"] });
      expect(kept.did.some((d) => d.startsWith("rolled back"))).toBe(false);
      expect(kept.err).toContain("--keep was given: release 15 stays live");
      expect(kept.did).toContain("the site's copy is published");
      expect(kept.status).toBe(5);
    }, 60_000);

    it("rolls back only on a verdict, given twice: a load that fails once and then passes, a check that gives no verdict and a headless lock nobody gets all leave the release live", async () => {
      const once = await ship({ lane: staging, load: "fails once" });
      expect(once.did.filter((d) => d.startsWith("the load is checked")).length).toBe(2);
      expect(once.did.some((d) => d.startsWith("rolled back"))).toBe(false);
      expect(once.status).toBe(0);
      for (const world of [{ lane: staging, load: "gives no verdict" }, { lane: staging, headlessLock: "busy" }] as World[]) {
        const r = await ship(world);
        expect(r.did.some((d) => d.startsWith("rolled back"))).toBe(false);
        expect(r.err).toMatch(/THE LOAD WAS NOT CHECKED .* release 15 stays live/);
        expect(r.did).toContain("the site's copy is published");
        expect(r.status).toBe(7);
      }
      const twice = await ship({ lane: staging, load: "fails" });
      expect(twice.did.filter((d) => d.startsWith("the load is checked")).length).toBe(2);
      expect(twice.did.some((d) => d.startsWith("rolled back"))).toBe(true);
    }, 90_000);

    it("does not go back to a release when what was live was a deploy by the Actions: it says so, and how to put that back", async () => {
      const r = await ship({ lane: staging, load: "fails", site: "the Actions' deploy" });
      expect(r.did.some((d) => d.startsWith("rolled back"))).toBe(false);
      expect(r.err).toMatch(/what was live before this ship was the Actions' deploy of 20261115T000000Z-aaa1111 .* not a release of the lane/s);
      expect(r.err).toContain("gh workflow run deploy.yml");
      expect(r.status).toBe(5);
    }, 60_000);

    it("builds the page against the shield where the Actions do (their repository variable), and stops when GitHub cannot say", async () => {
      const none = await ship({ lane: staging });
      expect(none.did).toContain("built against https://api.example/api");
      const shielded = await ship({ lane: staging, shield: "set" });
      expect(shielded.did.some((d) => /^GitHub was asked for EXIT12N_SHIELD_URL_TEST_SHIP_\d+_\d+$/.test(d))).toBe(true);
      expect(shielded.did).toContain("built against https://shield.example/api");
      const silent = await ship({ lane: staging, shield: "no answer" });
      expect(silent.err).toMatch(/STOPPED: could not ask GitHub .* HTTP 502/s);
      expect(silent.did).not.toContain("the page is built");
      const riverside = await ship({}); // only the lane publishes it: nobody else's settings to follow
      expect(riverside.did.some((d) => d.startsWith("GitHub was asked"))).toBe(false);
      expect(riverside.did).toContain("built against https://api.example/api");
    }, 90_000);

    it("goes out on the Actions' revision when they deployed this very commit's API while the gate ran, and stops when it was another commit's", async () => {
      // a push to main starts the Actions' deploy of the commit a production ship is gating: the two must not trip each other
      const same = await ship({ lane: staging, meanwhile: "the Actions deploy this commit" });
      expect(same.out).toContain(`== PUBLISHED release 15 of ${same.env}: page ${BUILD}, API ${BUILD} on rev-actions`);
      expect(same.did).toContain("the pointer is signed, on generation 42, for the API on rev-actions");
      expect(same.did.some((d) => d.startsWith("traffic"))).toBe(false); // the candidate gets no traffic
      expect(same.status).toBe(0);
      const other = await ship({ lane: staging, meanwhile: "someone deploys another commit" });
      expect(other.err).toContain("STOPPED: someone published while the gate ran");
      expect(other.did).not.toContain("the pointer is flipped");
      expect(other.status).toBe(1);
    }, 60_000);

    it("keeps the full gate, before the flip, where the environment does not ask for the light one", async () => {
      const r = await ship({ lane: { branch: "staging" } });
      expect(r.did).toContain("the headless gate ran");
      const after = ["the page is built", "the unit tests start: vitest run"]; // every unit test, once the page is built
      expect(r.did.filter((d) => after.includes(d))).toEqual(after);
      expect(r.did.some((d) => d.startsWith("the load is checked"))).toBe(false);
      expect(r.status).toBe(0);
    }, 60_000);
  });

  describe("shipping to a guarded environment (production)", () => {
    // Exit 12N itself: never by the fast lane unless the command carries the token of a go given for this very commit
    // (the shepherd's step, on Eric's word), which is good once and for half an hour.
    const production = { branch: "main", confirm: true };
    const at = () => Math.floor(Date.now() / 1000);

    it("refuses without a go, with another's token, with a go for another commit and with one that has run out", async () => {
      const tries: [World, RegExp][] = [
        [{ lane: production }, /REFUSED: .* only on a go/],
        [{ lane: production, args: ["--confirm", "a-guess"] }, /REFUSED: no go has been given/],
        [{ lane: production, args: ["--confirm", "a-guess"], go: `the-token ${HEAD_SHA} ${at()}` }, /REFUSED: that is not the token/],
        [{ lane: production, args: ["--confirm", "the-token"], go: `the-token ${"d".repeat(40)} ${at()}` }, /REFUSED: the go was given for ddddddd/],
        [{ lane: production, args: ["--confirm", "the-token"], go: `the-token ${HEAD_SHA} ${at() - 1801}` }, /REFUSED: the go has run out/],
        [{ lane: production, args: ["--confirm", "the-token"], go: `the-token ${HEAD_SHA} x[$(touch${"$"}{IFS}ran-from-the-go)]` }, /REFUSED: the go has run out/], // its time is read as digits or not at all
        [{ lane: production, args: ["--confirm", "the-token", "--dry-run"] }, /REFUSED/], // not even a dry run
      ];
      for (const [world, why] of tries) {
        const r = await ship(world);
        expect(r.err).toMatch(why);
        expect(r.did).toEqual([]); // no turn, no build, nothing asked of anyone
        expect(r.status).toBe(3);
      }
    }, 60_000);

    it("ships on the go for this commit, from its branch, with the full gate, and the go is then spent", async () => {
      const r = await ship({ lane: production, args: ["--confirm", "the-token"], go: `the-token ${HEAD_SHA} ${at()}` });
      expect(r.did).toContain("origin was asked for refs/heads/main");
      expect(r.did).toContain("the headless gate ran");
      expect(r.out).toContain(`== PUBLISHED release 15 of ${r.env}`);
      expect(r.go).toBeNull();
      expect(r.status).toBe(0);
      // and from no other branch, go or no go
      const other = await ship({ lane: production, args: ["--confirm", "the-token", "--branch", "staging"], go: `the-token ${HEAD_SHA} ${at()}` });
      expect(other.err).toContain("ships only from main");
      expect(other.status).toBe(1);
    }, 60_000);

    it("keeps the go when nothing was published, so the same command can be run again", async () => {
      const r = await ship({ lane: production, args: ["--confirm", "the-token"], go: `the-token ${HEAD_SHA} ${at()}`, vitest: "fails" });
      expect(r.err).toContain("STOPPED: the quick gate failed: vitest");
      expect(r.go).toContain("the-token");
    }, 60_000);

    it("gives a go with --grant: for a commit, with its token printed; an environment without a guard has none to give", async () => {
      const r = await ship({ lane: production, args: ["--grant", "abc1234"] });
      const token = /--confirm ([0-9a-f]{16})/.exec(r.out)?.[1];
      expect(token).toBeTruthy();
      expect(r.go).toMatch(new RegExp(`^${token} ${HEAD_SHA} \\d+$`));
      expect(r.did).toEqual([]);
      expect(r.status).toBe(0);
      const none = await ship({ args: ["--grant", "abc1234"] });
      expect(none.err).toContain("needs no go");
      expect(none.status).toBe(2);
    }, 60_000);
  });
});
