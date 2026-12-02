import { strict as assert } from "node:assert";
import { calibrateScale, placedNumbers, scaleFromDimensionLines, stagePxPerPt, ptToMetres, PT_TO_MM } from "../src/utils/pdfPlan";
import type { PdfPath } from "../src/utils/pdfVector";

const seg = (x1: number, y1: number, x2: number, y2: number): PdfPath => ({ points: [[x1, y1], [x2, y2]], closed: false, stroked: true, filled: false, color: "000000", lineWidth: 0.3 } as any);
const txt = (s: string, x: number, y: number, vertical = false) => ({ str: s, transform: vertical ? [0, 4, -4, 0, x, y] : [4, 0, 0, 4, x, y] });

// A plan drawn at 1:200 and printed reduced to 1:229.7 (mm dimensions). Each number sits 3 pt above its own line.
const DEN = 229.7;
const pt = (mm: number) => mm / (PT_TO_MM * DEN);
const dims = [29800, 6350, 6315, 6350, 2500, 1900, 2000, 1500, 7670, 20270];
const paths: PdfPath[] = [];
const items: any[] = [];
dims.forEach((v, i) => {
  const y = 100 + i * 40, x0 = 60, L = pt(v);
  paths.push(seg(x0, y, x0 + L, y));
  items.push(txt(String(v), x0 + L / 2 - 8, y + 3));
});
// Distractors: footing squares and grid lines whose lengths match the short numbers at other scales.
for (let i = 0; i < 40; i++) paths.push(seg(700, 50 + i * 20, 700 + 12 + (i % 7) * 3.3, 50 + i * 20));
for (let i = 0; i < 12; i++) paths.push(seg(800 + i * 3, 40, 800 + i * 3, 40 + 30 + i * 37));

const placed = placedNumbers(items);
assert.equal(placed.length, dims.length);
const dl = scaleFromDimensionLines(paths, placed)!;
assert.ok(dl, "pairs found");
assert.ok(Math.abs(dl.unitsPerPt / PT_TO_MM - DEN) < 0.5, `ratio ${dl.unitsPerPt / PT_TO_MM}`);
assert.ok(dl.agree >= 9);

const r = calibrateScale(paths, dims, { width: 842, height: 980 }, undefined, placed);
assert.equal(r.best?.unit, "mm");
assert.ok(Math.abs((r.best?.denominator || 0) - DEN) < 0.5, `scale ${r.best?.denominator}`);
assert.notEqual(r.confidence, "low");

// A written scale that the dimension lines confirm is kept exactly (no 1:199.9).
const p100: PdfPath[] = [], i100: any[] = [];
[5000, 3000, 4200, 2500, 6000, 3600, 1800].forEach((v, i) => { const L = v / (PT_TO_MM * 100); p100.push(seg(50, 80 + i * 30, 50 + L, 80 + i * 30)); i100.push(txt(String(v), 50 + L / 2, 83 + i * 30)); });
const r100 = calibrateScale(p100, [5000, 3000, 4200, 2500, 6000, 3600, 1800], { width: 842, height: 595 }, 100, placedNumbers(i100));
assert.equal(r100.best?.denominator, 100);
assert.equal(r100.confidence, "high");

// Vertical text pairs with vertical lines.
const pv = [seg(300, 100, 300, 100 + pt(29800))];
const pvItems = [txt("29800", 297, 100 + pt(29800) / 2, true)];
const pvPlaced = placedNumbers(pvItems);
assert.equal(pvPlaced[0].vertical, true);

// Rotated page (stored 842 x 980 portrait, /Rotate 270, rendered landscape) fitted into the 1000 x 700 stage.
const v = { pageWidthPt: 842, pageHeightPt: 980 };
const rot = stagePxPerPt({ ...v, pageRotate: 270 }, 1000, 700);
assert.ok(Math.abs(rot - Math.min(1000, (700 * 980) / 842) / 980) < 1e-9, "rotated: rendered width is the stored height");
assert.ok(Math.abs(stagePxPerPt({ ...v, pageRotate: 0 }, 1000, 700) - 700 / 980) < 1e-9);
// Sheets read before the rotation was kept: the drawn image's aspect decides.
assert.equal(stagePxPerPt(v, 1000, 700, 980 / 842), rot);
assert.equal(stagePxPerPt(v, 1000, 700, 842 / 980), stagePxPerPt({ ...v, pageRotate: 0 }, 1000, 700));
// The 29800 bay drawn 367.7 pt long measures 29.8 m on the rotated page (it measured 34.6 m before).
const stagePx = 367.7 * rot;
const metres = stagePx * (ptToMetres(1, DEN, 1) / rot);
assert.ok(Math.abs(metres - 29.8) < 0.05, `measured ${metres}`);
console.log("scale_dimension_lines ok");
