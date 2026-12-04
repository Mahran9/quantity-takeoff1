/**
 * 8.81: text drawn as lines (CAD SHX fonts) read from its strokes — every copy of a word shape gets one reading — and its
 * dimension numbers placed for the scale reader.
 */
import { strict as assert } from "node:assert";
import type { PdfPath } from "../src/utils/pdfVector";
import { dropHatch, groupGlyphs, joinWords, normalizeMarkToken, placedFromStrokeWords, readStrokeText, shapeKey, textStrokes } from "../src/utils/strokeText";
import { readStrokePage } from "../src/utils/strokeOcr";
import { parseDimensionNumbers } from "../src/utils/pdfPlan";

const path = (pts: [number, number][]): PdfPath => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { points: pts, closed: false, stroked: true, filled: false, color: "000000", lineWidth: 0.7, isRect: false, isDashed: false, length: 0, area: 0, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
};
// Simple stroke "font", 3 wide × 5 tall (y down, as the displayed page): C, 1, 2, 5, 0, and a dot.
const FONT: Record<string, [number, number][][]> = {
  C: [[[3, 0], [0, 0], [0, 5], [3, 5]]],
  "1": [[[1.5, 0], [1.5, 5]], [[0.5, 1], [1.5, 0]]],
  "2": [[[0, 0], [3, 0], [3, 2.5], [0, 2.5], [0, 5], [3, 5]]],
  "5": [[[3, 0], [0, 0], [0, 2.5], [3, 2.5], [3, 5], [0, 5]]],
  "0": [[[0, 0], [3, 0], [3, 5], [0, 5], [0, 0]]],
  ".": [[[1, 4.8], [1.2, 5]]],
};
const write = (text: string, x: number, y: number, k = 1): PdfPath[] => {
  const out: PdfPath[] = [];
  let at = x;
  for (const ch of text) {
    for (const s of FONT[ch]) out.push(path(s.map(([u, v]) => [at + u * k, y + v * k])));
    at += (ch === "." ? 1.6 : 4.2) * k;
  }
  return out;
};

// Letters are small strokes; a long line (a grid line) is not.
const grid = path([[0, 100], [500, 100]]);
assert.equal(textStrokes([grid, ...write("C1", 10, 10)]).length, 3);

// One glyph per character; copies of a character share one shape key wherever they are.
const g = groupGlyphs(textStrokes([...write("C1", 10, 10), ...write("C1", 200, 300)]));
assert.equal(g.length, 4);
const keys = new Map<string, number>();
for (const x of g) keys.set(x.key, (keys.get(x.key) || 0) + 1);
assert.deepEqual([...keys.values()].sort(), [2, 2], "C and 1 each drawn twice → two shapes, two copies each");
assert.equal(shapeKey(g[0].paths, g[0].box), g[0].key);

// Hatching: parallel copies of one diagonal stroke are dropped; a lone "/" stays.
const hatch = [0, 1, 2, 3].map((i) => path([[50 + i * 1.5, 50], [53 + i * 1.5, 45]]));
const slash = path([[300, 50], [303, 45]]);
const kept = dropHatch(groupGlyphs([...hatch, slash]));
assert.equal(kept.length, 1);
assert.deepEqual(kept[0].box, slash.bbox);

// Characters on one line join into words, left to right; a far character starts a new word.
const words = joinWords(groupGlyphs(textStrokes([...write("5.10", 10, 10), ...write("C2", 80, 10)])).map((x) => ({ box: x.box, text: "x" })));
assert.equal(words.length, 2);
assert.equal(words[0].members.length, 4);

// Marks: digits OCR reads as letters are digits after the mark's letters; words stay words.
assert.equal(normalizeMarkToken("CZ"), "C2");
assert.equal(normalizeMarkToken("FlO"), "F10");
assert.equal(normalizeMarkToken("\\C4"), "C4");
assert.equal(normalizeMarkToken("C2*"), "C2*");
assert.equal(normalizeMarkToken("TO"), "TO");
assert.equal(normalizeMarkToken("IS"), "IS");
assert.equal(normalizeMarkToken("4.20"), "4.20");

// Each distinct word shape is read once and every copy gets the reading.
const page = [...write("C2", 10, 10), ...write("C2", 100, 40), ...write("C2", 300, 90), ...write("5.10", 10, 200)];
let calls = 0;
const read = await readStrokeText(page, async (w) => { calls++; return { text: w.members.length === 2 ? "CZ" : "5.10", confidence: 80 }; });
assert.equal(calls, 2, "two shapes: C2 and 5.10");
assert.equal(read.filter((r) => r.text === "C2").length, 3);
assert.ok(read.every((r) => r.text !== "CZ"));
// A reading below the confidence floor is not used.
const low = await readStrokeText(page, async () => ({ text: "C2", confidence: 20 }));
assert.equal(low.length, 0);

// Dimension numbers placed in PDF space for the scale reader; on a page turned 270° they run along the PDF's y axis.
const placed = placedFromStrokeWords([{ text: "5.10", box: [10, 10, 25, 15], height: 5 }, { text: "C2", box: [0, 0, 5, 5], height: 5 }], (x, y) => [y, x], 270, parseDimensionNumbers);
assert.deepEqual(placed, [{ v: 5.1, x: 15, y: 10, vertical: true, size: 5 }]);

// Whole page, with a fake canvas and recogniser: few strokes (a title block) are not worth reading.
const fakeCanvas = (w: number, h: number) => ({ width: w, height: h, getContext: () => ({ fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} }) });
const frame = { width: 1000, height: 700, rotate: 0, toView: (x: number, y: number) => [x, y] as [number, number], toPdf: (x: number, y: number) => [x, y] as [number, number] };
const few = await readStrokePage(write("C1", 10, 10), frame, fakeCanvas, async () => ({ text: "C1", confidence: 90 }));
assert.equal(few.read, 0);
const many: PdfPath[] = [];
for (let i = 0; i < 60; i++) many.push(...write("5.10", 10 + (i % 10) * 60, 20 + Math.floor(i / 10) * 40));
const r = await readStrokePage(many, frame, fakeCanvas, async () => ({ text: "5.10", confidence: 90 }));
assert.equal(r.read, 1, "60 copies of one number shape → read once");
assert.equal(r.placed.length, 60);
assert.ok(r.tokens.every((t) => t.source === "ocr_text" && t.text === "5.10"));
console.log("stroke_text ok");
