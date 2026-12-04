/**
 * Steel weight from section labels written along members (framing plans): the drawn line beside each label is measured,
 * distinct lines are summed once, and the result is a review line only when the page has a scale.
 */
import { strict as assert } from "node:assert";
import { findLabelledMembers, sectionKey } from "../src/utils/labelledMembers";
import { readLabelledSteel, labelKgPerM, crossCheckLabelledSteel, readPurlinFamily } from "../src/engine/labelledSteel";
import { findParallelFamily } from "../src/utils/purlinLines";
import { calibrateScale } from "../src/utils/pdfPlan";

const line = (ax: number, ay: number, bx: number, by: number, extra: any = {}) =>
  ({ points: [[ax, ay], [bx, by]], closed: false, stroked: true, filled: false, isDashed: false, lineWidth: 0.5, color: "000000", ...extra }) as any;
// Horizontal text along x at (x, y), 2 pt high.
const label = (str: string, x: number, y: number) => ({ str, transform: [2, 0, 0, 2, x, y], width: 20 });

assert.equal(sectionKey("IPE 220"), "IPE220");
assert.equal(sectionKey("ROD DIA 1 6 MM"), "ROD16");
assert.equal(sectionKey("TUBE 80X40X2"), "TUBE80X40X2");
assert.equal(sectionKey("Info@afara.com.sa"), null);

// Two rafters of 300 pt each; the first carries three labels (one per bay), the second one label.
// A dashed grid line right under a label and a short tick are not members.
const paths = [
  line(0, 100, 300, 100), line(0, 200, 300, 200),
  line(0, 99, 300, 99, { isDashed: true }), line(50, 300, 54, 300),
];
const texts = [label("IPE 220", 10, 101), label("IPE 220", 110, 101), label("IPE 220", 210, 101), label("IPE 220", 10, 201), label("IPE 220", 500, 500)];
const [m] = findLabelledMembers(paths, texts as any);
assert.equal(m.section, "IPE220");
assert.equal(m.labels, 5);
assert.equal(m.matched, 4, "the label with no line beside it is not matched");
assert.equal(m.lines, 2, "a line with several labels counts once");
assert.ok(Math.abs(m.lengthPt - 600) < 1e-6);

// Unit masses.
assert.equal(labelKgPerM("IPE220"), 26.2);
assert.equal(labelKgPerM("ROD16"), 1.58);
assert.equal(labelKgPerM("TUBE80X40X2"), 3.64);

// No scale → no weight (no length is guessed).
const sheet: any = { id: "s", code: "S-13", pdfVector: { pageWidthPt: 1190, pageHeightPt: 842, userUnit: 1, scaleConfidence: "low", labelledMembers: [m] } };
assert.equal(readLabelledSteel(sheet).length, 0);

// The person calibrated: 600 pt = 120 m → 0.2 m/pt → 120 m × 26.2 kg/m = 3.14 t, for review with its evidence.
const usedW = Math.min(1000, (700 * 1190) / 842);
sheet.calibration = { metersPerPixel: 120 / (600 * (usedW / 1190)), referenceMeters: 120, p1: { x: 0, y: 0 }, p2: { x: 0, y: 0 }, calibratedAt: "t" };
const [c] = readLabelledSteel(sheet);
assert.equal(c.unit, "طن");
assert.equal(c.quantity, 3.14);
assert.equal(c.review, true);
assert.ok(c.evidence.includes("4 من 5 علامة") && c.checks.some((k) => k.includes("1 علامة بلا خط")));

// A second sheet with nearly the same labels is the same members drawn again: not ticked.
const per = [{ sheetId: "a", code: "S-13", cands: [{ ...c }] }, { sheetId: "b", code: "S-14", cands: [{ ...c, checks: [...c.checks] }] }];
crossCheckLabelledSteel(per);
assert.equal(per[0].cands[0].selected, true);
assert.equal(per[1].cands.length, 0, "same labels, same weight: a plain repeat is dropped");
const per2 = [{ sheetId: "a", code: "S-13", cands: [{ ...c }] }, { sheetId: "b", code: "S-14", cands: [{ ...c, quantity: c.quantity * 0.7, checks: [...c.checks] }] }];
crossCheckLabelledSteel(per2);
assert.equal(per2[1].cands[0].selected, false, "same labels, different weight: kept, flagged, not ticked");

// Purlins: 20 thin red bars (each a 200 pt tube drawn as two edges 0.4 apart, each edge two filled triangles), 5 pt apart.
const tri = (pts: number[][]) => ({ points: pts, closed: true, stroked: false, filled: true, isDashed: false, lineWidth: 0, color: "FF0000" }) as any;
const bars: any[] = [];
for (let i = 0; i < 20; i++)
  for (const y of [10 + i * 5, 10.4 + i * 5])
    bars.push(tri([[0, y + 0.36], [0, y], [200, y + 0.36]]), tri([[0, y], [200, y + 0.36], [200, y]]));
const fam = findParallelFamily([...bars, line(0, 0, 0, 300), line(100, 0, 100, 300)])!;
assert.equal(fam.orientation, "h");
assert.equal(fam.count, 20);
assert.ok(Math.abs(fam.pitchPt - 5) < 0.1 && Math.abs(fam.totalPt - 4000) < 1, JSON.stringify(fam));
// The plan has labelled rafters and a scale; the section drawing names the tube → 800 m × 3.64 kg/m = 2.91 t, for review.
const plan: any = { ...sheet, id: "p", pdfVector: { ...sheet.pdfVector, labelledMembers: [{ section: "IPE220", labels: 20, matched: 20, lines: 5, lengthPt: 1000 }], parallelFamily: fam } };
const detail: any = { id: "d", code: "S-17", pdfVector: { labelledMembers: [{ section: "TUBE80X40X2", labels: 3, matched: 3, lines: 3, lengthPt: 30 }] } };
const [pr] = readPurlinFamily(plan, [plan, detail]);
assert.equal(pr.unit, "طن");
assert.equal(pr.quantity, 2.91);
assert.equal(pr.review, true);
// No light section written anywhere → a length for review, no weight guessed.
assert.equal(readPurlinFamily(plan, [plan])[0].unit, "م.ط");
// No scale → nothing.
assert.equal(readPurlinFamily({ ...plan, calibration: undefined }, [plan, detail]).length, 0);

// Grid bubble numbers (1 … 49) are not dimensions: alone they give no scale.
const grid = Array.from({ length: 49 }, (_, i) => i + 1);
const sc = calibrateScale([line(0, 0, 35.28, 0), line(0, 0, 70.56, 0), line(0, 0, 141.12, 0)], grid, { width: 1190, height: 842 });
assert.equal(sc.confidence, "low", `grid numbers made a scale: ${sc.message}`);

console.log("PASS labelled_steel");
