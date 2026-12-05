/**
 * Drawing → takeoff (8.91): the open sheet's measurements become takeoff items once each, with sheet, scale and unit;
 * lengths and areas wait for a real scale; the assistant's tools read the same plan and offer the export.
 */
import { strict as assert } from "node:assert";
import { exportMessage, isPinExported, pinItemId, planSheetExport } from "../src/utils/drawingTakeoff";
import { checkTool, exportTool, measuresTool, routeQuestion, viewerTool } from "../src/utils/agentTools";
import type { BlueprintSheet, MeasurementPin, PdfVectorSummary, TakeoffItem } from "../src/types";

const vec = (over: Partial<PdfVectorSummary> = {}): PdfVectorSummary => ({
  pageWidthPt: 2384, pageHeightPt: 1684, pageRotate: 0, userUnit: 1, groups: [], warnings: [], truncated: false,
  excluded: { frame: 0, duplicates: 0, background: 0, hairline: 0 }, scaleConfidence: "high", scaleMessage: "", dimensionNumbers: [5, 6, 7], ...over,
});
const pin = (id: string, type: MeasurementPin["type"], v: number, unit: string, over: Partial<MeasurementPin> = {}): MeasurementPin =>
  ({ id, sheetId: "s1", type, label: `${type}-${id}`, color: "", points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.1 }], calculatedValue: v, unit, ...over });
const sheet = (over: Partial<BlueprintSheet> = {}): BlueprintSheet => ({
  id: "s1", code: "A-01", title: "Ground floor", discipline: "معماري" as any, fileType: "pdf", fileName: "set.pdf", scale: "1:100",
  status: "completed", createdAt: "", pdfPageNumber: 2, pdfVector: vec({ detectedDenominator: 100 }),
  measurementPins: [pin("a", "length", 12.5, "م.ط", { category: "أعمال المباني والبلوك" }), pin("b", "area", 30, "م²"), pin("c", "count", 4, "عدد")],
  ...over,
} as BlueprintSheet);
const meta = { projectName: "P", projectCode: "1", clientName: "", currencySymbol: "ر.س", taxRate: 15 } as any;

// A calibrated sheet: all three go in, with the sheet, scale and unit on each item
const s = sheet();
const plan = planSheetExport(s, [], "2026-12-05T00:00:00Z");
assert.equal(plan.add.length, 3);
const wall = plan.add.find((i) => i.id === pinItemId({ id: "a" }))!;
assert.equal(wall.quantity, 12.5);
assert.equal(wall.unit, "م.ط");
assert.equal(wall.dimensionType, "linear");
assert.equal(wall.category, "أعمال المباني والبلوك");
assert.equal(wall.sheetCode, "A-01");
assert.equal(wall.sourceDetails?.pinId, "a");
assert.equal(wall.sourceDetails?.pageNumber, 2);
assert.ok(wall.sourceEvidence!.includes("1:100"), "the scale is written on the item");
assert.equal(wall.reviewStatus, "needs_review");
assert.deepEqual(plan.add.map((i) => i.itemCode), ["PIN-01", "PIN-02", "PIN-03"]);

// Running it again adds nothing twice
const again = planSheetExport(s, plan.add);
assert.equal(again.add.length, 0);
assert.equal(again.already.length, 3);
assert.ok(exportMessage(again, s).length > 0);

// Items made before 8.91 (no link) are recognised by sheet, name, quantity and unit
const legacy: TakeoffItem = { ...plan.add[1], id: "item-pin-1700000000000", sourceDetails: undefined };
assert.equal(isPinExported(s.measurementPins[1], s, [legacy]), true);

// No real scale: counts go in, lengths and areas wait
const un = sheet({ pdfVector: vec({ dimensionNumbers: [] }) });
const p2 = planSheetExport(un, []);
assert.deepEqual(p2.add.map((i) => i.unit), ["عدد"]);
assert.equal(p2.blocked.length, 2);
// Measured before calibration: held even after the sheet is calibrated
const early = sheet({ measurementPins: [pin("d", "length", 3, "م.ط", { calibrated: false })] });
assert.equal(planSheetExport(early, []).blocked.length, 1);

// The assistant's tools read the same plan
const project = { metadata: meta, sheets: [s, { ...un, id: "s2", code: "A-02" }], items: [] as TakeoffItem[] };
const st = { project, openSheetId: "s1" };
assert.ok(viewerTool(st).text.includes("A-01"));
const m = measuresTool(st);
assert.equal(m.action?.count, 3);
const ex = exportTool(st);
assert.deepEqual(ex.action, { kind: "export", sheetId: "s1", count: 3 });
const ck = checkTool(st).text;
assert.ok(ck.includes("A-02"), "the sheet without a scale is named");
assert.equal(routeQuestion("رحّل قياسات المخطط", st)?.tool, "export");
assert.equal(routeQuestion("افحص النواقص", st)?.tool, "check");
assert.equal(routeQuestion("show the layers", st)?.tool, "layers");
assert.equal(routeQuestion("ما إجمالي الخرسانة؟", st), null, "a free question goes to the model");

console.log("drawing → takeoff export and assistant tools ok");
