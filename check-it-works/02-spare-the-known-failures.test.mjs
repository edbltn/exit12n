// node --test check-it-works/02-spare-the-known-failures.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { judge, KNOWN } from "./02-spare-the-known-failures.mjs";
const known = { checks: { "a.mjs": ["Bar", "Dock"] }, left: 1 };
const v = (...a) => judge(...a, known).verdict;
test("a listed failure is known, whatever its numbers", () => assert.equal(v("a.mjs", 1, "  Bar: FAIL (12 px)\nOther: PASS"), "known"));
test("a new line in a listed check is new", () => assert.equal(v("a.mjs", 1, "Bar: FAIL\nZoom: FAIL"), "new"));
test("a check that is not listed is new", () => assert.equal(v("b.mjs", 1, "Bar: FAIL"), "new"));
test("a listed check that dies without a line is new", () => assert.equal(v("a.mjs", null, "Error: boom"), "new"));
test("a listed check that passes says to take it off", () => assert.match(judge("a.mjs", 0, "", known).note, /take it off/));
test("the real list names every failing line", () => { assert.equal(Object.keys(KNOWN.checks).length, 17); for (const l of Object.values(KNOWN.checks)) assert.ok(l.length); });
