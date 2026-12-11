import { strict as assert } from "node:assert";
import { readCadFootings } from "../src/engine/cadMembers";

// A CAD footing schedule (mark, then P.C L W H and R.C L W H on its row) where F3 reads «as PLAN» (a combined footing
// drawn on the plan), and a foundation plan labelling F1 ×6, F2 ×3 and F3 ×2. The F3 footings must be counted and
// named as missing, and the totals must wait for review instead of arriving as a complete, confident quantity.
const T = (s: string, x: number, y: number) => ({ s, x, y });
const schedule = [
  T("PLAIN CONCRETE", 3, 12), T("REINFORCED CONCRETE", 9, 12),
  T("F1", 0, 10), T("1.40", 2, 10), T("1.40", 4, 10), T("0.10", 6, 10), T("1.20", 8, 10), T("1.20", 10, 10), T("0.60", 12, 10),
  T("F2", 0, 8.5), T("2.70", 2, 8.5), T("2.30", 4, 8.5), T("0.10", 6, 8.5), T("2.50", 8, 8.5), T("2.10", 10, 8.5), T("0.60", 12, 8.5),
  T("F3", 0, 7), T("as PLAN", 2, 7), T("as PLAN", 8, 7), T("0.70", 12, 7),
];
const plan: ReturnType<typeof T>[] = [];
const put = (m: string, n: number, y: number) => { for (let i = 0; i < n; i++) plan.push(T(m, 100 + i * 4, y)); };
put("F1", 6, 100); put("F2", 3, 104); put("F3", 2, 108);

const out = readCadFootings([...schedule, ...plan], []);
const rc = out.find((c) => c.id.endsWith("-rc"))!;
const pc = out.find((c) => c.id.endsWith("-pc"))!;
assert.ok(rc && pc, "reinforced and plain concrete lines");
assert.match(rc.description, /\(11 قاعدة\)|\(11 footings\)/, `all 11 footings counted: ${rc.description}`);
assert.ok(Math.abs(rc.quantity - (6 * 1.2 * 1.2 * 0.6 + 3 * 2.5 * 2.1 * 0.6)) < 1e-6, `rc ${rc.quantity}`);
assert.equal(rc.confidence, "low");
assert.equal(rc.review, true);
assert.ok(rc.checks.some((c) => c.includes("F3×2")), `missing F3×2 named: ${rc.checks}`);
assert.equal(pc.confidence, "low");
assert.equal(pc.review, true);
assert.ok(!rc.evidence.includes("0000000"), "no float noise in the evidence");

// The same schedule with every footing sized stays a confident, complete line.
const full = readCadFootings([...schedule.filter((t) => t.y !== 7), ...plan.filter((t) => t.s !== "F3")], []);
const rc2 = full.find((c) => c.id.endsWith("-rc"))!;
assert.equal(rc2.confidence, "high");
assert.equal(rc2.review, undefined);
assert.match(rc2.description, /\(9 قاعدة\)|\(9 footings\)/);
console.log("cad footings as plan ok");
