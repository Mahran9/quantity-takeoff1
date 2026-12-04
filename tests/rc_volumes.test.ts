import assert from "node:assert";
import { findMarkedRects, rcBeamKey } from "../src/utils/markedSections";
import { findLabelledMembers } from "../src/utils/labelledMembers";
import { drawnColumnSections, scheduleVolumes, DEFAULT_NECK_HEIGHT, DEFAULT_COLUMN_HEIGHT } from "../src/engine/schedules";
import { pageMetresPerPtInSet } from "../src/engine/labelledSteel";
import { readLabelledBeams, DEFAULT_BEAM_SECTION } from "../src/engine/rcBeams";

// Footings, columns, necks and ground beams are concrete: priced by the m³. Counts stay in the evidence only.

const rect = (x: number, y: number, w: number, h: number) =>
  ({ points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]], closed: true, stroked: true, filled: false, isDashed: false, isRect: true, lineWidth: 0.2, color: "000000" }) as any;
const line = (ax: number, ay: number, bx: number, by: number) =>
  ({ points: [[ax, ay], [bx, by]], closed: false, stroked: true, filled: false, isDashed: false, lineWidth: 0.3, color: "FF0000" }) as any;
const label = (str: string, x: number, y: number) => ({ str, transform: [1.5, 0, 0, 1.5, x, y], width: 2.4 });

// 1) A column plan at 1:597.3 (Rawafid P7): each mark is written beside a small rectangle, 1.42×1.90 pt for C2 (0.30×0.40)
//    and 0.95×1.90 pt for C1 (0.20×0.40). The schedule is drawn as outlines, so the rectangles are the only section.
const paths: any[] = [], texts: any[] = [];
for (let i = 0; i < 8; i++) { paths.push(rect(100 + i * 20, 100, 1.42, 1.9)); texts.push(label("C2", 99 + i * 20, 96)); }
for (let i = 0; i < 3; i++) { paths.push(rect(100 + i * 20, 160, 0.95, 1.9)); texts.push(label("C1", 99 + i * 20, 156)); }
const mr = findMarkedRects(paths, texts);
assert.equal(mr.find((m) => m.mark === "C2")?.labels, 8);
assert.equal(Object.values(mr.find((m) => m.mark === "C2")!.sizes).reduce((a, b) => a + b, 0), 8, "every C2 label found its rectangle");

// 2) The column plan has no scale of its own; the footing plan of the same file, on the same grid drawn 1% larger, has.
const axisTokens = (dx: number, dy: number, k: number) => {
  const out: any[] = [];
  "ABCDEFGH".split("").forEach((ch, i) => out.push({ text: ch, x: dx + k * 0.2, y: dy + k * (0.1 + i * 0.05), w: 0.005, h: 0.005, source: "pdf_text" }));
  [1, 2, 3, 4, 5, 6, 7, 8].forEach((n, i) => out.push({ text: String(n), x: dx + k * (0.25 + i * 0.06), y: dy + k * 0.05, w: 0.005, h: 0.005, source: "pdf_text" }));
  return out;
};
const vec = (extra: any) => ({ pageWidthPt: 1190, pageHeightPt: 842, userUnit: 1, pageRotate: 0, scaleConfidence: "low", groups: [], ...extra });
const footing: any = { id: "p5", code: "F1-P5", fileName: "str.pdf", visualTokens: axisTokens(0, 0, 1), pdfVector: vec({ scaleConfidence: "high", detectedDenominator: 597.3 }) };
const cols: any = { id: "p7", code: "F1-P7", fileName: "str.pdf", visualTokens: axisTokens(0.01, 0.02, 0.99), pdfVector: vec({ markedRects: mr }) };
const other: any = { id: "x", code: "X-P1", fileName: "other.pdf", visualTokens: axisTokens(0, 0, 1), pdfVector: vec({ scaleConfidence: "high", detectedDenominator: 100 }) };
const own = (25.4 / 72 / 1000) * 597.3;
const sc = pageMetresPerPtInSet(cols, [footing, cols, other])!;
assert.ok(sc && sc.borrowed === "F1-P5", "scale borrowed from the same-grid sheet of the same file");
assert.ok(Math.abs(sc.mpp - own / 0.99) < 1e-6, "the grid drawn at 99% → metres per point / 0.99");
assert.equal(pageMetresPerPtInSet(cols, [cols, other]), null, "another file's grid lends nothing");
// A page whose own scale comes from a detail (1:29) on the same grid: the grid's scale wins, and says why.
const detail: any = { ...cols, id: "p14", code: "F1-P14", pdfVector: vec({ scaleConfidence: "high", detectedDenominator: 29.1 }) };
const sd = pageMetresPerPtInSet(detail, [footing, detail])!;
assert.ok(Math.abs(sd.mpp - own / 0.99) < 1e-6 && sd.how.includes("تفصيلة"));

const sections = drawnColumnSections(cols, [footing, cols]);
assert.deepEqual(sections, { C2: { b: 0.3, h: 0.4 }, C1: { b: 0.2, h: 0.4 } });

// 3) Volumes: C2 named by the person as the steel column base → necks; C1 → columns of the storey height.
const counted = [{ sheetId: "p7", cands: [{ id: "mrk-C", perMark: { C1: 3, C2: 8 }, quantity: 11, selected: true } as any] }];
let v = scheduleVolumes([footing, cols], counted, { steelBaseMark: "C2" });
const col = v.lines.find((l) => l.cand.id === "sch-columns")!.cand;
const neck = v.lines.find((l) => l.cand.id === "sch-necks")!.cand;
assert.equal(col.unit, "م³");
assert.equal(col.quantity, +(3 * 0.2 * 0.4 * DEFAULT_COLUMN_HEIGHT).toFixed(3));
assert.equal(neck.quantity, +(8 * 0.3 * 0.4 * DEFAULT_NECK_HEIGHT).toFixed(3));
for (const c of [col, neck]) {
  assert.equal(c.review, true, "drawn section and assumed height → needs review");
  assert.equal(c.confidence, "low");
}
assert.ok(neck.checks.some((c) => c.includes("عمق الحفر")), "names the missing inputs");
assert.ok(col.checks.some((c) => c.includes("ارتفاع الدور")));
assert.ok(v.replaced.some((r) => r.id === "mrk-C"), "the count line is replaced by the volumes");
// With the person's inputs: storey height for columns, excavation − footing depth for necks.
v = scheduleVolumes([footing, cols], counted, { steelBaseMark: "C2", storeyHeight: 4, excavationDepth: 1.9, footingDepth: 0.5 });
assert.equal(v.lines.find((l) => l.cand.id === "sch-necks")!.cand.quantity, +(8 * 0.3 * 0.4 * 1.4).toFixed(3));
assert.equal(v.lines.find((l) => l.cand.id === "sch-columns")!.cand.quantity, +(3 * 0.2 * 0.4 * 4).toFixed(3));
// No section anywhere: no volume is invented, the count stays (flagged by the trust gates).
v = scheduleVolumes([{ ...cols, pdfVector: vec({}) }], counted);
assert.equal(v.lines.length, 0);

// 4) Tie beams: the mark written along each span (SF ×6 on 6 red spans of 14 pt = 2.95 m at 1:597.3).
const bp: any[] = [], bt: any[] = [];
for (let i = 0; i < 6; i++) { bp.push(line(100 + i * 20, 200, 114 + i * 20, 200)); bt.push({ str: "SF", transform: [1.5, 0, 0, 1.5, 104 + i * 20, 200.4], width: 2.4 }); }
// A schedule row names each beam once: GB1 beside a table rule.
bp.push(line(300, 300, 340, 300)); bt.push({ str: "GB1", transform: [1.5, 0, 0, 1.5, 305, 300.4], width: 3 });
assert.equal(rcBeamKey("SF"), "SF");
assert.equal(rcBeamKey("GB 2"), "GB2");
assert.equal(rcBeamKey("IPE 220"), null);
const lb = findLabelledMembers(bp, bt, rcBeamKey);
const plan: any = { id: "p5", code: "F1-P5", fileName: "str.pdf", visualTokens: [], pdfVector: vec({ scaleConfidence: "high", detectedDenominator: 597.3, labelledBeams: lb }) };
let beams = readLabelledBeams(plan, [plan]);
assert.equal(beams.length, 1, "GB1 written once (a schedule row) is not a beam run");
const metres = Math.round(6 * 14 * own * 100) / 100;
assert.equal(beams[0].unit, "م³");
assert.equal(beams[0].quantity, +(metres * DEFAULT_BEAM_SECTION.b * DEFAULT_BEAM_SECTION.h).toFixed(3));
assert.equal(beams[0].review, true);
assert.ok(beams[0].description.includes("مفترض") && beams[0].checks.some((c) => c.includes("جدول الميدات")));
// A size written as text anywhere in the set is used instead of the assumption.
const sched: any = { id: "p11", code: "F1-P11", visualTokens: [{ text: "SF (30x60)", x: 0.5, y: 0.5, w: 0.02, h: 0.01, source: "pdf_text" }] };
beams = readLabelledBeams(plan, [plan, sched]);
assert.equal(beams[0].quantity, +(metres * 0.3 * 0.6).toFixed(3));
assert.ok(!beams[0].description.includes("مفترض"));

// 5) A steel-frame set (IPE written along members) whose column mark count matches the footings: necks, said on the line.
const steelPlan: any = { id: "p13", code: "F1-P13", visualTokens: [], pdfVector: vec({ labelledMembers: [{ section: "IPE220", labels: 40, matched: 40, lines: 10, lengthPt: 100 }] }) };
const withFootings = [{ sheetId: "p5", cands: [{ id: "mrk-F", quantity: 21, selected: true } as any] }, { sheetId: "p7", cands: [{ id: "mrk-C", perMark: { C1: 3, C2: 20 }, quantity: 23, selected: true } as any] }];
v = scheduleVolumes([footing, cols, steelPlan], withFootings);
const guessed = v.lines.find((l) => l.cand.id === "sch-necks")!.cand;
assert.ok(guessed.description.includes("C2") && guessed.checks.some((c) => c.includes("قريب من عدد القواعد")));
assert.ok(v.lines.find((l) => l.cand.id === "sch-columns")!.cand.description.includes("C1"), "C1 (3, not like the footings) stays a column");
v = scheduleVolumes([footing, cols], withFootings);
assert.equal(v.lines.find((l) => l.cand.id === "sch-necks"), undefined, "no steel frame: no neck guess");
console.log("rc volumes ok");
