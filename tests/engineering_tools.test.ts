/**
 * 8.98 engineering tools: dimension display settings, wall face area, measurement and block statistics, the dimension
 * markup, and a wall measurement carried into the takeoff with its formula.
 */
import { strict as assert } from "node:assert";
import { blockCounts, formatArea, formatLength, measurementStats, wallArea } from "../src/utils/viewerSheet";
import { markupPath, markupDistance } from "../src/utils/markups";
import { pinToItem } from "../src/utils/drawingTakeoff";
import type { BlueprintSheet, MeasurementPin } from "../src/types";

assert.equal(formatLength(4.1666), "4.17 m");
assert.equal(formatLength(4.1666, { unit: "cm", decimals: 0 }), "417 cm");
assert.equal(formatLength(4.1666, { unit: "mm", decimals: 1 }), "4,166.6 mm");
assert.equal(formatArea(12.345, { unit: "m", decimals: 1 }), "12.3 m²");

assert.equal(wallArea(10, 3, 4), 26);
assert.equal(wallArea(2, 1, 5), 0, "never below zero");
assert.equal(wallArea(10, 3, -2), 30, "a negative deduction is ignored");

const pin = (id: string, type: MeasurementPin["type"], v: number, unit: string, label: string): MeasurementPin =>
  ({ id, sheetId: "s", type, label, color: "", points: [], calculatedValue: v, unit });
const st = measurementStats([pin("a", "length", 4, "م.ط", "جدار"), pin("b", "length", 6, "م.ط", "جدار"), pin("c", "area", 25, "م²", "أرضية"), pin("d", "count", 3, "عدد", "باب")]);
assert.deepEqual(st.rows.map((r) => [r.label, r.count, r.total]), [["أرضية", 1, 25], ["جدار", 2, 10], ["باب", 1, 3]]);
assert.deepEqual(st.byKind, { length: 10, area: 25, count: 3 });

const bc = blockCounts([{ name: "DOOR", x: 0.1, y: 0.1 }, { name: "COL", x: 0.2, y: 0.2 }, { name: "DOOR", x: 0.3, y: 0.3 }]);
assert.deepEqual(bc.map((b) => [b.name, b.count]), [["DOOR", 2], ["COL", 1]]);
assert.equal(bc[0].points.length, 2);

// the dimension markup: a line with a tick across each end, picked like a line
const dim = { id: "m", kind: "dim" as const, color: "#c96442", points: [{ x: 0.1, y: 0.5 }, { x: 0.5, y: 0.5 }], text: "400 cm" };
const d = markupPath(dim, 1000, 700, 14, 18);
assert.equal((d.match(/M/g) || []).length, 3, "line and two ticks");
assert.ok(markupDistance(dim, { x: 300, y: 351 }, 1000, 700) < 2);

// a wall face goes into the takeoff as an area with its formula and dimensions
const sheet = { id: "s", code: "A-1", title: "T", fileType: "dxf", fileName: "a.dxf", dxfRawSummary: {}, measurementPins: [] } as unknown as BlueprintSheet;
const wall: MeasurementPin = { ...pin("w", "area", 26, "م²", "لياسة"), wall: { length: 10, height: 3, openings: 4 } };
const item = pinToItem(wall, sheet, 1);
assert.equal(item.quantity, 26);
assert.equal(item.dimensionType, "area");
assert.equal(item.length, 10);
assert.equal(item.height, 3);
assert.equal(item.deduction, 4);
assert.ok(item.formula?.includes("10") && item.formula.includes("26"));
console.log("engineering tools ok");
