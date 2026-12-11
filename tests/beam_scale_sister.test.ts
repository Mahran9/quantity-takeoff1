import { strict as assert } from "node:assert";
import { readLabelledBeams } from "../src/engine/rcBeams";
import { pageMetresPerPtInSet } from "../src/engine/labelledSteel";

// Two plans of one building on the same grid (same file, page size and axis labels at the same places) and a beam
// schedule sheet. The grade-beam plan read a weaker scale (12 numbers, medium) that disagrees with its sister (150
// numbers, medium); the sister's scale is used, and a beam listed in the schedule but labelled only twice is read.
const axes = (dy = 0) => {
  const t: any[] = [];
  "ABCDEF".split("").forEach((c, i) => t.push({ id: c, text: c, x: 0.1, y: 0.2 + i * 0.1 + dy, w: 0.01, h: 0.01, source: "pdf_text" }));
  for (let n = 1; n <= 8; n++) t.push({ id: `n${n}`, text: String(n), x: 0.2 + n * 0.08, y: 0.1 + dy, w: 0.01, h: 0.01, source: "pdf_text" });
  return t;
};
const vec = (den: number, conf: "high" | "medium", nums: number, extra: any = {}) => ({
  pageWidthPt: 1191, pageHeightPt: 842, pageRotate: 0, userUnit: 1, groups: [], excluded: { frame: 0, duplicates: 0, background: 0, hairline: 0 },
  warnings: [], truncated: false, scaleConfidence: conf, scaleMessage: "", detectedDenominator: den, dimensionNumbers: new Array(nums).fill(1), ...extra,
});
const foundation: any = { id: "p5", code: "S-5", fileName: "str.pdf", fileType: "pdf", pdfPageNumber: 5, pdfVector: vec(271.3, "medium", 150), visualTokens: axes() };
const grade: any = {
  id: "p6", code: "S-6", fileName: "str.pdf", fileType: "pdf", pdfPageNumber: 6, visualTokens: axes(),
  pdfVector: vec(219.7, "medium", 12, { labelledBeams: [
    { section: "GB5", labels: 40, matched: 40, lines: 20, lengthPt: 1000 },
    { section: "GB6", labels: 2, matched: 2, lines: 1, lengthPt: 100 },
    { section: "GB9", labels: 2, matched: 2, lines: 1, lengthPt: 100 },
  ] }),
};
const tok = (text: string, x: number, y: number) => ({ id: text + x + y, text, x, y, w: 0.02, h: 0.01, source: "pdf_text" });
const schedule: any = { id: "p14", code: "S-14", fileName: "str.pdf", fileType: "pdf", pdfPageNumber: 14, pdfVector: vec(4.9, "medium", 96),
  visualTokens: [tok("SCHEDULE OF GRADE BEAMS", 0.1, 0.05), tok("WIDTH", 0.15, 0.08), tok("DEPTH", 0.2, 0.08),
    tok("GB5", 0.1, 0.1), tok("0.30", 0.15, 0.1), tok("0.60", 0.2, 0.1), tok("GB6", 0.1, 0.12), tok("0.30", 0.15, 0.12), tok("0.60", 0.2, 0.12)] };
const set = [foundation, grade, schedule];

const own = 219.7 * 0.0254 / 72, sister = 271.3 * 0.0254 / 72;
const sc = pageMetresPerPtInSet(grade, set)!;
assert.ok(Math.abs(sc.mpp - sister) / sister < 1e-6, `sister scale used (${sc.mpp} vs own ${own})`);
assert.equal(sc.borrowed, "S-5");

const lines = readLabelledBeams(grade, set);
const gb5 = lines.find((l) => l.layer === "GB5")!, gb6 = lines.find((l) => l.layer === "GB6");
assert.ok(Math.abs(gb5.length! - 1000 * sister) < 0.01, `GB5 at the sister scale: ${gb5.length}`);
assert.ok(gb6, "GB6 (2 labels, listed in the schedule) is read");
assert.ok(!lines.find((l) => l.layer === "GB9"), "GB9 (2 labels, in no schedule) is not");
// The schedule sheet itself never reads its own rows as beams.
assert.equal(readLabelledBeams({ ...schedule, pdfVector: { ...schedule.pdfVector, labelledBeams: [{ section: "GB6", labels: 1, matched: 1, lines: 1, lengthPt: 50 }] } }, set).length, 0);

// A sister with weaker evidence does not override.
const weak: any = { ...foundation, pdfVector: vec(271.3, "medium", 15) };
const sc2 = pageMetresPerPtInSet(grade, [weak, grade, schedule])!;
assert.ok(Math.abs(sc2.mpp - own) / own < 1e-6, "own scale kept against a sister with no stronger evidence");
console.log("beam scale from sister sheet and scheduled beams ok");
