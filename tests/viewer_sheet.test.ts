/**
 * The viewer's sheet helpers (8.90): scale status and the «no scale» page warning, typed 1:N calibration, Latin-digit
 * number entry, angle and perimeter of measured shapes, and the measurements CSV.
 */
import { strict as assert } from "node:assert";
import {
  angleAt, calibrationFromRatio, hasFile, isCalibrated, looksUnscaled, measurementsCsv, parseLatinNumber, parseScaleRatio,
  polygonPerimeter, scaleStatus, sheetStats, STAGE_W, STAGE_H,
} from "../src/utils/viewerSheet";
import { ptToMetres, stagePxPerPt } from "../src/utils/pdfPlan";
import type { BlueprintSheet, PdfVectorSummary } from "../src/types";

const vec = (over: Partial<PdfVectorSummary> = {}): PdfVectorSummary => ({
  pageWidthPt: 2384, pageHeightPt: 1684, pageRotate: 0, userUnit: 1, groups: [], warnings: [], truncated: false,
  excluded: { frame: 0, duplicates: 0, background: 0, hairline: 0 }, scaleConfidence: "high", scaleMessage: "", dimensionNumbers: [], ...over,
});
const sheet = (over: Partial<BlueprintSheet> = {}): BlueprintSheet => ({
  id: "s1", code: "A-01", title: "Plan", discipline: "معماري" as any, fileType: "pdf", fileName: "set.pdf", scale: "1:100",
  status: "completed", measurementPins: [], createdAt: "", ...over,
} as BlueprintSheet);

// Numbers typed on an Arabic keyboard
assert.equal(parseLatinNumber("٥٫٢٥"), 5.25);
assert.equal(parseLatinNumber("5,5"), 5.5);
assert.ok(Number.isNaN(parseLatinNumber("abc")));
assert.equal(parseScaleRatio("1:100"), 100);
assert.equal(parseScaleRatio("١:٥٠"), 50);
assert.equal(parseScaleRatio("1/200"), 200);
assert.equal(parseScaleRatio("250"), 250);
assert.equal(parseScaleRatio("2:1"), undefined, "an enlargement is not a print scale here");
assert.equal(parseScaleRatio("x"), undefined);

// Typed 1:N gives the same metres per stage px as the scale read from the drawing
const v = vec({ detectedDenominator: 100 });
const c = calibrationFromRatio(100, v)!;
assert.equal(c.source, "ratio");
assert.equal(c.ratio, 100);
const expected = ptToMetres(1, 100, 1) / stagePxPerPt(v, STAGE_W, STAGE_H);
assert.ok(Math.abs(c.metersPerPixel - expected) < 1e-12);
assert.equal(calibrationFromRatio(100, undefined), undefined, "an image has no print size");

// Scale status and the page-without-scale warning
assert.equal(scaleStatus(sheet({ pdfVector: v })), "drawing");
assert.equal(scaleStatus(sheet({ pdfVector: v, calibration: c })), "manual");
assert.equal(scaleStatus(sheet({ fileType: "dxf", dxfRawSummary: {} })), "file");
assert.equal(scaleStatus(sheet({ pdfVector: vec({ dimensionNumbers: [3, 4] }) })), "none");
assert.equal(scaleStatus(sheet({ pdfVector: vec({ detectedDenominator: 100, pageRotate: undefined }) })), "stale");
assert.ok(isCalibrated("file") && !isCalibrated("none") && !isCalibrated("stale"));
assert.equal(looksUnscaled(sheet({ pdfVector: vec({ dimensionNumbers: [1] }) })), true, "a 3-D view or a table");
assert.equal(looksUnscaled(sheet({ pdfVector: vec({ dimensionNumbers: [1, 2, 3, 4] }) })), false, "a plan with dimensions only needs calibrating");
assert.equal(looksUnscaled(sheet({ pdfVector: vec({ dimensionNumbers: [] }), calibration: c })), false, "calibrated");
assert.equal(hasFile(sheet({ fileName: "لم يتم رفع ملف بعد" })), false);

// Angle and perimeter on the stage
const P = (x: number, y: number) => ({ x: x / STAGE_W, y: y / STAGE_H });
assert.ok(Math.abs(angleAt(P(100, 0), P(0, 0), P(0, 100)) - 90) < 1e-9);
assert.ok(Math.abs(angleAt(P(100, 0), P(0, 0), P(100, 100)) - 45) < 1e-9);
assert.ok(Math.abs(polygonPerimeter([P(0, 0), P(100, 0), P(100, 100), P(0, 100)], 0.05) - 20) < 1e-9);

// Stats and CSV
const s = sheet({
  measurementPins: [
    { id: "a", sheetId: "s1", type: "length", label: "جدار, بلوك", color: "", points: [], calculatedValue: 4, unit: "م.ط" },
    { id: "b", sheetId: "s1", type: "area", label: "أرضية", color: "", points: [], calculatedValue: 25, unit: "م²" },
  ],
  markups: [{ id: "m", kind: "text", color: "#f00", points: [P(1, 1)], text: "يراجع" }],
});
const st = sheetStats(s);
assert.deepEqual([st.measurements, st.annotations, st.length, st.area], [2, 1, 4, 25]);
const csv = measurementsCsv(s).split("\r\n");
assert.equal(csv.length, 4);
assert.ok(csv[1].includes('"جدار, بلوك"'), "a comma inside a name is quoted");
assert.ok(csv[2].endsWith(",25,م²,"));

console.log("viewer sheet helpers ok");
