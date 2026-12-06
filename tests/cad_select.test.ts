/** 8.101: window selection, entity properties, CAD statistics by type, layer states. */
import { strict as assert } from "node:assert";
import { circumRadius, cssColor, entityProps, primsInBox, primsPath, selectionSummary } from "../src/utils/cadSelect";
import { buildDxfToolData } from "../src/utils/dxfGeometry";
import type { PageGeometry } from "../src/utils/sheetGeometry";

// a tiny geometry: a 100×100 pt square (closed) at the origin and a line far right; page 1000×1000 pt
const g: PageGeometry = {
  key: "t", vpW: 1000, vpH: 1000,
  coords: new Float32Array([0, 0, 0.1, 0, 0.1, 0.1, 0, 0.1, 0.5, 0.5, 0.9, 0.5]),
  starts: new Uint32Array([0, 4, 6]),
  color: new Uint32Array([0xff0000, 0x00ff00]), width: new Float32Array([1, 0]), flags: new Uint8Array([1 | 8, 1]),
};
assert.deepEqual(primsInBox(g, { x0: -0.01, y0: -0.01, x1: 0.2, y1: 0.2 }), [0], "only the square is fully inside");
assert.deepEqual(primsInBox(g, { x0: 1, y0: 1, x1: -0.01, y1: -0.01 }), [0, 1], "a box drawn backwards works");
const sum = selectionSummary(g, [0, 1], 0.01);
assert.equal(sum.count, 2);
assert.ok(Math.abs(sum.length - (4 + 4)) < 1e-6, "square perimeter 400 pt + line 400 pt at 0.01 m/pt");
assert.equal(sum.closed, 1);
assert.ok(Math.abs(sum.area - 1) < 1e-6, "100×100 pt = 1 m²");
assert.ok(primsPath(g, [0], 1000, 700, (x, y) => ({ x, y })).endsWith("Z"));

const pdfProps = entityProps(g, 0, 0.01);
assert.equal(pdfProps.colorCss, "#ff0000", "a PDF path keeps its colour");
assert.ok(pdfProps.lineMm && Math.abs(pdfProps.lineMm - 0.3528) < 0.001, "1 pt = 0.353 mm");
assert.equal(pdfProps.closed, true);
assert.equal(cssColor("16711680"), "#ff0000");
assert.equal(cssColor("7"), undefined, "an ACI index is shown as such");
assert.ok(Math.abs(circumRadius({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }) - 1) < 1e-9);

// a DXF: entity types, line weight and statistics come through
const parsed = { entities: [
  { type: "LINE", layer: "A", vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }], lineweight: 35 },
  { type: "CIRCLE", layer: "B", center: { x: 5, y: 5 }, radius: 2 },
  { type: "TEXT", layer: "T", text: "C1", startPoint: { x: 1, y: 1 }, textHeight: 1 },
  { type: "INSERT", layer: "A", name: "DOOR", position: { x: 3, y: 3 } },
], blocks: { DOOR: { position: { x: 0, y: 0 }, entities: [{ type: "LINE", vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }] } } };
const tool = buildDxfToolData({ bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 }, parsedData: parsed })!;
assert.equal(tool.stats.byKind.LINE, 2, "the block's line is counted too");
assert.equal(tool.stats.byKind.CIRCLE, 1);
assert.equal(tool.stats.texts, 1);
assert.equal(tool.stats.inserts, 1);
const li = tool.primInfo.findIndex((p) => p.kind === "LINE" && p.lw);
assert.equal(tool.primInfo[li].lw, 35);
const ci = tool.primInfo.findIndex((p) => p.kind === "CIRCLE");
const props = entityProps(tool.geom, ci, 1, tool.primInfo[ci], tool.primLayer[ci]);
assert.equal(props.kind, "CIRCLE");
assert.equal(props.layer, "B");
assert.ok(props.radius && props.radius > 0);
console.log("cad selection ok");
