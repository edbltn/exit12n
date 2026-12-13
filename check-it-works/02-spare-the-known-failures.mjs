// The checks 05-serve-the-build.mjs runs that already failed on the live build, and the lines they fail with
// (02-known-failures.json). A change is compared with that list, so no old bundle is rebuilt to learn the same thing.
// A line is known by its name, the words before ": FAIL", because the numbers after it move from run to run.
import { readFileSync } from "node:fs";

export const KNOWN = JSON.parse(readFileSync(new URL("./02-known-failures.json", import.meta.url), "utf8"));

export const failingLines = (text) => [...new Set(text.split("\n").map((l) => l.match(/^\s*(.+?): FAIL\b/)?.[1] ?? l.match(/^\s*(pageerror):/)?.[1]).filter(Boolean))];

/** What one check's run means for the gate: pass, known (fails only as listed) or new. */
export function judge(check, code, text, known = KNOWN) {
  const listed = known.checks[check];
  if (code === 0) return { verdict: "pass", note: listed ? `${check} passes now: take it off 02-known-failures.json` : "" };
  const lines = failingLines(text), fresh = lines.filter((l) => !listed?.includes(l));
  if (!listed) return { verdict: "new", note: `${check} is not on the known list` };
  if (!lines.length) return { verdict: "new", note: `${check} stopped without naming a failing line` };
  return fresh.length ? { verdict: "new", note: `${check} fails in a new place: ${fresh.join("; ")}` } : { verdict: "known", note: `${check} fails as listed: ${lines.join("; ")}` };
}
