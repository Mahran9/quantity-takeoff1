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

// 8.120: two dash-dot axis lines 8 pt apart (axes 0.90 m apart) are not a beam's two edges.
{
  const axis = (y: number): PdfPath[] => {
    const out: PdfPath[] = [];
    for (let x = 0; x < 300; x += 11) { out.push(line([[x, y], [x + 7, y]])); out.push(line([[x + 8, y], [x + 9.2, y]])); }
    return out;
  };
  const got = findLabelledMembers([...axis(100), ...axis(108)], [label("GB3", 150)] as any, rcBeamKey, { extendCollinear: true });
  assert.ok(!got.some((m) => m.lengthPt > 0), "a label between two axis lines measures nothing");
}
// 8.120: an Arabic beam schedule (جدول … العرض … العمق, stretched with filler letters) gives the sections.
{
  const { tableBeamSections } = await import("../src/engine/rcBeams");
  const tok = (text: string, x: number, y: number) => ({ id: text + x + y, text, x, y, w: 0.02, h: 0.015, source: "ocr_text" as const });
  const sheet: any = { visualTokens: [tok("جѧѧدول تسليح الميدات", 0.5, 0.80), tok("العѧѧرض", 0.42, 0.85), tok("العمѧѧق", 0.45, 0.85),
    tok("GB1", 0.39, 0.88), tok("0.20", 0.424, 0.88), tok("0.60", 0.455, 0.88), tok("GW1", 0.39, 0.96), tok("0.20", 0.424, 0.96), tok("0.40", 0.455, 0.96)] };
  const s = tableBeamSections(sheet);
  assert.deepEqual(s.GB1, { b: 0.2, h: 0.6 });
  assert.deepEqual(s.GW1, { b: 0.2, h: 0.4 });
}
console.log("beam_shared_edge 8.120 ok");

// 8.121: a steel member drawn as two lines 0.6 pt apart, labels finding either line, is one member.
{
  const rows = [line([[0, 200], [300, 200]], 0.4), line([[0, 200.6], [300, 200.6]], 0.4)];
  const lab = (x: number, y: number) => ({ str: "IPE 220", transform: [6, 0, 0, 6, x, y], width: 30 });
  const got = findLabelledMembers(rows, [lab(20, 202), lab(120, 202.7), lab(220, 201.5)] as any);
  const m = got.find((x) => x.section === "IPE220");
  assert.ok(m && Math.abs(m.lengthPt - 300) < 1, `one 300 pt member, not two: ${m?.lengthPt}`);
}
console.log("beam_shared_edge 8.121 ok");
