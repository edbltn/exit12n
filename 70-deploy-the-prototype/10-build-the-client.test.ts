import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const here = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
/** The line of a deploy script's table of environments for one of them: `riverside) FOLDER=… VOICE_LOG=on ;;`. */
const row = (script: string, env: string) => new RegExp(`^\\s*${env}\\) (.*);;`, "m").exec(script)?.[1] ?? "";

describe("where the voice log is on", () => {
  // review 2: off unless an environment turns it on; Riverside and staging do, Exit 12N production does not (Eric has
  // not been asked). The page's build, the API's deploy and the fast lane must say the same.
  const build = here("./10-build-the-client.sh"), api = here("./20-deploy-the-api.sh");
  const lane = JSON.parse(here("./fast-lane.json")) as { envs: Record<string, { voiceLog?: boolean }> };

  it("is Riverside and staging, in the page's build and in the API's deploy alike", () => {
    for (const script of [build, api]) {
      expect(row(script, "riverside")).toContain("VOICE_LOG=on");
      expect(row(script, "staging")).toContain("VOICE_LOG=on");
      expect(row(script, "production")).toContain("VOICE_LOG=off");
    }
    expect(build).toContain('VITE_VOICE_LOG="$VOICE_LOG"');
    expect(api).toContain("EXIT12N_VOICE_LOG=$VOICE_LOG");
  });

  it("is what the fast lane gives each of its environments' API revisions", () => {
    expect(lane.envs.riverside!.voiceLog).toBe(true);
    for (const [env, e] of Object.entries(lane.envs)) expect(e.voiceLog === true, env).toBe(row(build, env).includes("VOICE_LOG=on"));
    expect(here("./80-ship-a-fix.sh")).toContain("EXIT12N_VOICE_LOG=$VOICE_LOG");
  });
});
