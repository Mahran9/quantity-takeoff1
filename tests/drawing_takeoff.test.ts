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
// 8.104: the check answers with the takeoff audit card (the findings), under a one-line verdict.
const ck = auditCardText(checkTool(st).audit!);
assert.ok(ck.includes("A-02"), "the sheet without a scale is named");
assert.equal(routeQuestion("رحّل قياسات المخطط", st)?.tool, "export");
assert.equal(routeQuestion("افحص النواقص", st)?.tool, "check");
assert.equal(routeQuestion("show the layers", st)?.tool, "layers");
assert.equal(routeQuestion("ما إجمالي الخرسانة؟", st), null, "a free question goes to the model");

console.log("drawing → takeoff export and assistant tools ok");

// 8.92: pricing on export, unit checks, the assistant's review and pricing tools
import { unitAdvice } from "../src/utils/drawingTakeoff";
import { pricingTool, reviewTool } from "../src/utils/agentTools";
import type { PriceBook } from "../src/utils/priceBook";
import { auditCardText } from "../src/utils/takeoffAudit";

const book: PriceBook = { autoFill: true, entries: [
  { id: "e1", name: "أرضية", unit: "م²", price: 80, updatedAt: "", history: [] },
  { id: "e2", name: "جدار بلوك", unit: "م²", price: 55, updatedAt: "", history: [] },
] };
// The price list has «جدار بلوك» per م²: a wall measured in م.ط needs a look; the floor area is fine
assert.equal(unitAdvice({ id: "x", description: "جدار بلوك", category: "", unit: "م.ط" }, book), "م²");
assert.equal(unitAdvice({ id: "x", description: "أرضية", category: "", unit: "م²" }, book), null);
// Without a list entry, the kind of work tells it
assert.equal(unitAdvice({ id: "x", description: "لياسة داخلية", category: "", unit: "م.ط" }), "م²");
assert.equal(unitAdvice({ id: "x", description: "خرسانة قواعد", category: "", unit: "م²" }), "م³");
assert.equal(unitAdvice({ id: "x", description: "وزرة بلاط", category: "", unit: "م.ط" }), null, "a skirting is priced by length");
assert.equal(unitAdvice({ id: "x", description: "أنبوب صرف", category: "", unit: "م.ط" }), null);

const ps = sheet({ measurementPins: [pin("w", "length", 10, "م.ط", { label: "جدار بلوك" }), pin("f", "area", 20, "م²", { label: "أرضية" })] });
const pp = planSheetExport(ps, [], undefined, book);
assert.equal(pp.add.length, 2);
const floor = pp.add.find((i) => i.description === "أرضية")!;
assert.equal(floor.unitPrice, 80, "priced from the list as it goes in");
assert.equal(floor.totalPrice, 1600);
assert.equal(pp.priced, 1, "the wall in م.ط is not priced at the م² rate");
assert.equal(pp.unitWarnings.length, 1);
const wallItem = pp.add.find((i) => i.description === "جدار بلوك")!;
assert.ok(wallItem.reviewFlags?.some((f) => f.includes("م²")), "the unit note is written on the line");
assert.ok(exportMessage(pp, ps).includes("2"));

// Assistant: pricing offers to fill empty prices from the list; review offers to approve only clean lines
const pproj = { metadata: meta, sheets: [ps], items: planSheetExport(ps, []).add };
const pr = pricingTool({ project: pproj, openSheetId: "s1", book });
assert.equal(pr.action?.kind, "price");
assert.equal((pr.action as any).count, 1);
const rv = reviewTool({ project: pproj, openSheetId: "s1", book });
assert.equal(rv.action?.kind, "approve");
assert.deepEqual((rv.action as any).ids, [pinItemId({ id: "f" })], "the wall with a unit to check is not offered for approval");
assert.ok(rv.text.includes("م²"));
assert.equal(routeQuestion("راجع التسعير", st)?.tool, "pricing");
assert.equal(routeQuestion("review the quantities", st)?.tool, "review");

console.log("pricing on export, unit checks and review tools ok");

// Two equal walls measured now are two items: the old-pin match is only for measurements without a link
const twin = sheet({ measurementPins: [pin("t1", "length", 4, "م.ط", { label: "جدار", linkedItemId: pinItemId({ id: "t1" }) }), pin("t2", "length", 4, "م.ط", { label: "جدار", linkedItemId: pinItemId({ id: "t2" }), points: [{ x: 0.5, y: 0.6 }, { x: 0.6, y: 0.6 }] })] });
const first = planSheetExport(twin, []).add.slice(0, 1);
assert.equal(planSheetExport(twin, first).add.length, 1, "the second wall is still new");
console.log("equal measurements stay separate ok");

// 8.93: duplicates and the scale state on exported lines
const P2 = [{ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.1 }];
const dupSheet = sheet({ measurementPins: [
  pin("d1", "length", 6, "م.ط", { label: "ميدة", points: P2, linkedItemId: pinItemId({ id: "d1" }) }),
  pin("d2", "length", 6, "م.ط", { label: "ميدة", points: P2.map((p) => ({ x: p.x + 0.001, y: p.y })), linkedItemId: pinItemId({ id: "d2" }) }),
  pin("d3", "length", 6, "م.ط", { label: "ميدة", points: [{ x: 0.5, y: 0.5 }, { x: 0.7, y: 0.5 }], linkedItemId: pinItemId({ id: "d3" }) }),
] });
const dp = planSheetExport(dupSheet, []);
assert.deepEqual(dp.add.map((i) => i.sourceDetails?.pinId), ["d1", "d3"], "the same measurement in the same place is held back");
assert.equal(dp.blocked[0].pin.id, "d2");
assert.equal(dp.dupWarnings.length, 1, "same name and value elsewhere: exported with a note");
assert.ok(dp.add[1].reviewFlags?.length);
assert.equal(dp.add[0].sourceDetails?.calibrated, true);
assert.equal(dp.add[0].sourceDetails?.scale, "1:100");
// a line of the same name and quantity from the auto takeoff is pointed out
const auto: TakeoffItem = { ...dp.add[0], id: "auto-1", itemCode: "A-7", extractionSource: "pdf_vector", sourceDetails: {} };
assert.ok(planSheetExport(dupSheet, [auto]).dupWarnings.some((d) => d.reason.includes("A-7")));
console.log("duplicates and scale state on export ok");
