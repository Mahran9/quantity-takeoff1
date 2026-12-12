/**
 * 8.113: plans whose marks are drawn as lines (no text layer). Marks written turned 90° along vertical beams are read,
 * the marks are handed to the plan readers as text items, and a title block's revision table is not taken for the grid.
 */
import { strict as assert } from "node:assert";
import type { PdfPath } from "../src/utils/pdfVector";
import { readStrokePage, strokeLabelTexts } from "../src/utils/strokeOcr";
import { pageMetresPerPtInSet } from "../src/engine/labelledSteel";

const path = (pts: [number, number][]): PdfPath => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { points: pts, closed: false, stroked: true, filled: false, color: "000000", lineWidth: 0.7, isRect: false, isDashed: false, length: 0, area: 0, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
};
const FONT: Record<string, [number, number][][]> = {
  G: [[[3, 0], [0, 0], [0, 5], [3, 5], [3, 2.5], [1.5, 2.5]]],
  B: [[[0, 0], [0, 5], [3, 5], [3, 0], [0, 0]], [[0, 2.5], [3, 2.5]]],
  "1": [[[1.5, 0], [1.5, 5]], [[0.5, 1], [1.5, 0]]],
};
const write = (text: string, x: number, y: number): PdfPath[] => {
  const out: PdfPath[] = [];
  let at = x;
  for (const ch of text) { for (const s of FONT[ch]) out.push(path(s.map(([u, v]) => [at + u, y + v]))); at += 4.2; }
  return out;
};
// The same word turned a quarter (read bottom to top): flat point (a, b) drawn at (b, -a).
const turned = (ps: PdfPath[]) => ps.map((p) => path(p.points.map(([a, b]) => [b, -a] as [number, number])));

const fakeCanvas = (w: number, h: number) => ({ width: w, height: h, getContext: () => ({ fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} }) });
const frame = { width: 1000, height: 1000, rotate: 0, toView: (x: number, y: number) => [x, y] as [number, number], toPdf: (x: number, y: number) => [x, y] as [number, number] };
const page: PdfPath[] = [];
for (let i = 0; i < 40; i++) page.push(...turned(write("GB1", -900 + Math.floor(i / 8) * 60, 50 + (i % 8) * 100)));
const r = await readStrokePage(page, frame, fakeCanvas, async () => ({ text: "GB1", confidence: 90 }));
const v = r.tokens.filter((t) => t.vertical);
assert.equal(v.length, 40, "every turned mark read once as a vertical word");
assert.ok(v.every((t) => t.text === "GB1" && t.h > t.w), "a turned word is taller than wide on the page");
assert.equal(r.placed.length, 0, "turned words do not feed the scale");

// Handed to the plan readers: a turned mark runs bottom to top (−y on this page), its top to the left (−x).
const labels = strokeLabelTexts(v, frame);
assert.equal(labels.length, 40);
const [a, b, c, d] = labels[0].transform;
assert.ok(Math.abs(a) < 1e-9 && b < 0, "text direction is up the page");
assert.ok(c < 0 && Math.abs(d) < 1e-9, "letters' top points left");
assert.ok(labels[0].width > 1.8 * Math.hypot(c, d), "width spans the word");
assert.equal(strokeLabelTexts([{ id: "n", text: "5.10", x: 0, y: 0, w: 0.01, h: 0.01, source: "ocr_text" }], frame).length, 0, "numbers are not marks");

// A title block revision table (1 1 1 1 / 2 2 2 2 …, cells ~1 cm apart) is not an axis grid: the sheet keeps its own scale.
const sheet: any = {
  id: "s", pdfVector: { pageWidthPt: 842, pageHeightPt: 1191, pageRotate: 0, detectedDenominator: 92.5, scaleConfidence: "high", dimensionNumbers: [], groups: [] },
  visualTokens: [1, 2, 3, 4].flatMap((n, row) => [0, 1, 2, 3].map((col) => ({ id: `t${n}${col}`, text: String(n), source: "pdf_text", x: 0.91 + col * 0.0125, y: 0.76 + row * 0.0075, w: 0.005, h: 0.01 }))),
};
const s = pageMetresPerPtInSet(sheet, [sheet]);
assert.ok(s && Math.abs(s.mpp / ((92.5 * 0.0254) / 72) - 1) < 0.01, "own 1:92.5 scale kept");
console.log("stroke_marks_plan ok");

// 8.115: a dashed axis line exported as short strokes is not letters; a lone vertical stroke («1», «I») stays.
{
  const { dropDashes, groupGlyphs, textStrokes } = await import("../src/utils/strokeText");
  const dashes: PdfPath[] = [0, 1, 2, 3].map((k) => path([[100, k * 12], [100, k * 12 + 6]]));
  const lone = path([[200, 0], [200, 6]]);
  const kept = dropDashes(groupGlyphs(textStrokes([...dashes, lone])));
  assert.equal(kept.length, 1, "four dashes in line dropped, the lone stroke kept");
  assert.equal(kept[0].box[0], 200);
}
// «F2*» is its own footing type, counted apart from F2.
{
  const { readMarkStats } = await import("../src/engine/marks");
  const s = readMarkStats(["F2", "F2", "F2*", "F2*", "F2*", "F1"]);
  const f = s.families.find((x) => x.prefix === "F")!;
  assert.equal(f.marks.find((m) => m.mark === "F2*")?.n, 3);
  assert.equal(f.marks.find((m) => m.mark === "F2")?.n, 2);
}
console.log("stroke_marks_plan 8.115 ok");

// 8.119: the short dash of a dash-dot axis lying on the axis line is not a letter stroke; a letter beside it stays.
{
  const { longLineFilter } = await import("../src/utils/strokeOcr");
  const axisDash = path([[0, 50], [30, 50]]), axisDot = path([[34, 50], [37, 50]]), letter = path([[35, 52], [35, 57]]);
  const onLine = longLineFilter([axisDash, axisDot, letter]);
  assert.equal(onLine(axisDot), true, "the dot on the axis line goes");
  assert.equal(onLine(letter), false, "a stroke across it stays");
  assert.equal(onLine(path([[34, 51], [37, 51]])), false, "a parallel stroke 1 pt off the line stays");
}
console.log("stroke_marks_plan 8.119 ok");
