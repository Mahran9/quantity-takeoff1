import assert from "node:assert";
import { parseFootingSchedule, readTaggedSizes, scheduleVolumes, DEFAULT_FOOTING_DEPTH } from "../src/engine/schedules";
import { applyTrustGates } from "../src/engine/trustGates";

// A footing plan where each footing is labelled with its mark and plan size (mark, then L and W stacked under it),
// laid out the way the Rawafid plan (Afara) writes them. Its schedule is drawn as outlines, so no schedule text.
const toks: any[] = [];
const put = (mark: string, L: string, W: string, x: number, y: number) => {
  toks.push({ text: mark, x, y, w: 0.015, h: 0.015, source: "pdf_text" });
  toks.push({ text: L, x: x - 0.001, y: y + 0.0057, w: 0.015, h: 0.015, source: "pdf_text" });
  toks.push({ text: W, x: x - 0.0007, y: y + 0.0084, w: 0.015, h: 0.015, source: "pdf_text" });
};
const plan: [string, string, string, number][] = [["F1", "2.20", "1.80", 3], ["F2", "1.80", "1.40", 12], ["F3", "2.00", "1.60", 5]];
let k = 0;
for (const [m, L, W, n] of plan) for (let i = 0; i < n; i++, k++) put(m, L, W, 0.1 + (k % 10) * 0.05, 0.1 + Math.floor(k / 10) * 0.05);

// 1) Plan labels are not a schedule (each mark repeated): the schedule reader must refuse them.
assert.equal(parseFootingSchedule(toks), null, "plan labels must not be read as a footing schedule");

// 2) The size written beside each footing is read per mark.
const tags = readTaggedSizes(toks);
assert.deepEqual([tags.F1.L, tags.F1.W, tags.F2.L, tags.F2.W, tags.F3.L, tags.F3.W], [2.2, 1.8, 1.8, 1.4, 2, 1.6]);

// 3) Without a depth anywhere: concrete is priced by the m³, so the volume uses a stated assumed depth, low confidence,
//    «needs review», with the plan area and the missing input named on the line.
const sheet = { id: "s5", code: "S-P5", visualTokens: toks } as any;
const counted = [{ sheetId: "s5", cands: [{ id: "mrk-F", perMark: { F1: 3, F2: 12, F3: 5 }, quantity: 20, selected: true } as any] }];
let v = scheduleVolumes([sheet], counted);
assert.equal(v.lines.length, 1);
const planArea = +(3 * 2.2 * 1.8 + 12 * 1.8 * 1.4 + 5 * 2 * 1.6).toFixed(3);
assert.equal(v.lines[0].cand.unit, "م³");
assert.equal(v.lines[0].cand.review, true);
assert.equal(v.lines[0].cand.confidence, "low");
assert.equal(v.lines[0].cand.quantity, +(planArea * DEFAULT_FOOTING_DEPTH).toFixed(3));
assert.ok(v.lines[0].cand.description.includes("مفترض"), "the assumption is in the description");
assert.ok(v.lines[0].cand.checks.some((c) => c.includes("عمق القواعد") && c.includes(String(planArea))), "names the missing input and the plan area");

// 4) With the depth the person typed: m³, stating that the depth is theirs.
v = scheduleVolumes([sheet], counted, { footingDepth: 0.5 });
const rc = v.lines.find((l) => l.cand.id === "sch-footing-rc")!.cand;
assert.equal(rc.quantity, +((3 * 2.2 * 1.8 + 12 * 1.8 * 1.4 + 5 * 2 * 1.6) * 0.5).toFixed(3));
assert.ok(rc.checks.some((c) => c.includes("كما أدخلته")));
assert.notEqual(rc.review, true);

// 5) Trust gates: concrete label counts, unticked estimates and impossible assumptions arrive as «needs review».
const base = { id: "x", description: "", category: "أعمال خرسانية مسلحة وعادية", dim: "count", unit: "عدد", quantity: 402, sources: ["mark"], confidence: "medium", evidence: "", checks: [], selected: true } as any;
assert.equal(applyTrustGates({ ...base, id: "mrk-C" }).review, true);
assert.equal(applyTrustGates({ ...base, id: "sch-x", unit: "م³", selected: false }).confidence, "low");
const slab = { ...base, id: "cadm-slab", description: "خرسانة البلاطة", unit: "م³", quantity: 18858 };
assert.equal(applyTrustGates(slab, { slabThickness: 35 }).review, true, "35 m slab (cm typed as m) must be flagged");
assert.notEqual(applyTrustGates(slab, { slabThickness: 0.35 }).review, true);
const steel = { ...base, id: "cadr-1", description: "حديد تسليح", unit: "طن", quantity: 5, evidence: "… — 420 كجم لكل م³ خرسانة" };
assert.equal(applyTrustGates(steel).review, true);
assert.notEqual(applyTrustGates({ ...steel, evidence: "… — 118 كجم لكل م³ خرسانة" }).review, true);

console.log("PASS trust_gates");
