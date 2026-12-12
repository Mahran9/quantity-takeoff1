/**
 * 8.117: one drawn edge carrying two beams (GB1 then GB2 along one line through a column) is split between them at the
 * crossing member, instead of giving its full length to both.
 */
import { strict as assert } from "node:assert";
import type { PdfPath } from "../src/utils/pdfVector";
import { findLabelledMembers } from "../src/utils/labelledMembers";
import { rcBeamKey } from "../src/utils/markedSections";

const line = (pts: [number, number][], w = 0.5): PdfPath => {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { points: pts, closed: false, stroked: true, filled: false, color: "000000", lineWidth: w, isRect: false, isDashed: false, length: 0, area: 0, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
};
// A 300 pt beam drawn as two edges 6.5 pt apart (a 0.20 m beam at ~1:90), a column across it at x = 100.
const paths = [line([[0, 100], [300, 100]]), line([[0, 106.5], [300, 106.5]]), line([[100, 90], [100, 116]])];
const label = (s: string, x: number) => ({ str: s, transform: [6, 0, 0, 6, x, 108], width: 18 });
const out = findLabelledMembers(paths, [label("GB1", 40), label("GB2", 190)] as any, rcBeamKey, { extendCollinear: true });
const len = (k: string) => out.find((m) => m.section === k)?.lengthPt || 0;
assert.ok(Math.abs(len("GB1") - 100) < 1, `GB1 takes 0–100: ${len("GB1")}`);
assert.ok(Math.abs(len("GB2") - 200) < 1, `GB2 takes 100–300: ${len("GB2")}`);
assert.ok(Math.abs(len("GB1") + len("GB2") - 300) < 1, "the edge is counted once in all");
console.log("beam_shared_edge ok");
