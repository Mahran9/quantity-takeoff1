/**
 * Viewer takeoff tools on drawn geometry: identical symbols, similar lines, closed shapes, written marks.
 * Page 100 × 100 pt, identity viewport (fractions = points / 100).
 */
import { strict as assert } from "node:assert";
import { buildPageGeometry, pageGeometryKey } from "../src/utils/sheetGeometry";
import { similarSymbols, similarLines, closedShapeAt, textMatches } from "../src/utils/smartTakeoff";

const path = (pts: number[][], o: any = {}) => ({ points: pts, closed: false, stroked: true, filled: false, color: "000000", lineWidth: 0.5, isRect: false, isDashed: false, ...o }) as any;
const sq = (x: number, y: number, s: number, color = "FF0000") => path([[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]], { color, closed: true });
const paths: any[] = [];
// 6 column symbols (red square + red cross), 2 bigger red squares (another symbol), a long red grid line.
for (let i = 0; i < 6; i++) { paths.push(sq(10 + i * 12, 10, 2)); paths.push(path([[10 + i * 12, 10], [12 + i * 12, 12]], { color: "FF0000" })); }
paths.push(sq(10, 30, 4), sq(30, 30, 4));
paths.push(path([[0, 50], [100, 50]], { color: "FF0000" }));
// Walls: blue lines, one traced twice (there and back), plus a horizontal pair and a vertical one.
paths.push(path([[10, 60], [60, 60]], { color: "0000FF" }), path([[60, 60], [10, 60]], { color: "0000FF" }));
paths.push(path([[10, 70], [40, 70]], { color: "0000FF" }), path([[80, 60], [80, 90]], { color: "0000FF" }));
// A dashed blue line is another style.
paths.push(path([[10, 80], [60, 80]], { color: "0000FF", isDashed: true }));
// A purlin drawn as a thin filled bar of two triangles.
paths.push(path([[10, 95], [10, 95.3], [70, 95]], { stroked: false, filled: true, color: "00FF00", closed: true }), path([[10, 95.3], [70, 95], [70, 95.3]], { stroked: false, filled: true, color: "00FF00", closed: true }));
// A room 20 × 10 with a smaller closet 5 × 5 inside.
paths.push(path([[40, 20], [60, 20], [60, 30], [40, 30]], { color: "333333", closed: true }), path([[41, 21], [46, 21], [46, 26], [41, 26]], { color: "333333", closed: true }));

const g = buildPageGeometry("k", paths, [1, 0, 0, 1, 0, 0], 100, 100);
const f = (x: number, y: number) => ({ x: x / 100, y: y / 100 });

const s = similarSymbols(g, f(11, 11), 1)!;
assert.equal(s.count, 6, "six identical column symbols");
assert.equal(s.pieces, 2);
assert.equal(similarSymbols(g, f(32, 32), 1)!.count, 2, "the bigger square is another symbol");
assert.equal(similarSymbols(g, f(5, 40), 1), null, "nothing small under an empty tap");

const all = similarLines(g, f(30, 60.2), 1, false)!;
assert.equal(all.count, 3, "the twice-traced wall counts once; dashed lines are another style");
assert.ok(Math.abs(all.lengthPt - 110) < 1e-3);
const h = similarLines(g, f(30, 60.2), 1, true)!;
assert.ok(Math.abs(h.lengthPt - 80) < 1e-3, "same direction only");
const bar = similarLines(g, f(40, 95.1), 1, true)!;
assert.equal(bar.count, 1, "a bar of two triangles is one line");
assert.ok(Math.abs(bar.lengthPt - 60) < 1e-3);

assert.ok(Math.abs(closedShapeAt(g, f(50, 28))!.areaPt2 - 200) < 1e-2, "the room");
assert.ok(Math.abs(closedShapeAt(g, f(43, 23))!.areaPt2 - 25) < 1e-2, "the closet: smallest shape around the tap");
assert.equal(closedShapeAt(g, f(90, 5)), null);

const toks = [{ text: "C2", x: 0.1, y: 0.1, w: 0.02, h: 0.01 }, { text: "C 2", x: 0.5, y: 0.5, w: 0.02, h: 0.01 }, { text: "C1", x: 0.2, y: 0.2, w: 0.02, h: 0.01 }];
const t = textMatches(toks, { x: 0.105, y: 0.105 }, 0.01)!;
assert.equal(t.hits.length, 2);

// The key is the same from the upload and from the saved sheet, and differs between pages.
const v = { pageWidthPt: 1190, pageHeightPt: 842, pageRotate: 90, groups: [1, 2] };
const tk = [{ text: "A", source: "pdf_text" }, { text: "x", source: "ocr" }];
assert.equal(pageGeometryKey(3, v, tk), pageGeometryKey(3, v, [{ text: "A", source: "pdf_text" }]));
assert.notEqual(pageGeometryKey(3, v, tk), pageGeometryKey(4, v, tk));
console.log("PASS smart_takeoff");
