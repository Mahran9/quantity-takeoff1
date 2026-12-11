import { strict as assert } from "node:assert";
import { findLabelledMembers } from "../src/utils/labelledMembers";
import { rcBeamKey } from "../src/utils/markedSections";
import { tableBeamSections } from "../src/engine/rcBeams";

// 1) A beam schedule drawn as a table: MARK | WIDTH | DEPTH rows (two schedules side by side share a row).
const tok = (text: string, x: number, y: number) => ({ id: text + x + y, text, x, y, w: 0.02, h: 0.01, source: "pdf_text" as const });
const sheet: any = {
  code: "S-14",
  visualTokens: [
    tok("SCHEDULE OF GRADE BEAMS", 0.1, 0.05), tok("WIDTH", 0.15, 0.08), tok("DEPTH", 0.2, 0.08),
    tok("GB1", 0.1, 0.1), tok("0.20", 0.15, 0.1), tok("0.60", 0.2, 0.1), tok("TB1", 0.3, 0.1), tok("0.20", 0.35, 0.1), tok("0.60", 0.4, 0.1),
    tok("GB5", 0.1, 0.12), tok("30", 0.15, 0.12), tok("60", 0.2, 0.12),
  ],
};
const sec = tableBeamSections(sheet);
assert.deepEqual(sec.GB1, { b: 0.2, h: 0.6 });
assert.deepEqual(sec.TB1, { b: 0.2, h: 0.6 }, "a row shared by two schedules stops at the next mark");
assert.deepEqual(sec.GB5, { b: 0.3, h: 0.6 }, "centimetres read as metres");
// A plan sheet that only says «SECTION B-B» is not a schedule: a mark beside footing sizes gives nothing.
assert.deepEqual(tableBeamSections({ code: "S-5", visualTokens: [tok("SECTION B-B", 0.5, 0.5), tok("TB1", 0.1, 0.1), tok("1.20", 0.12, 0.1), tok("1.20", 0.14, 0.1)] } as any), {});

// 2) A row of six spans between seven footings, each span drawn as two edges 2 pt apart and broken at the footings,
// labelled on five spans only. A building line runs past it as one long line with no partner. All six spans count,
// each once, and the lone line is never taken.
const path = (ax: number, ay: number, bx: number, by: number, w = 0.24) => ({ points: [[ax, ay], [bx, by]], closed: false, stroked: true, filled: false, color: "000000", lineWidth: w, isRect: false, isDashed: false, length: Math.hypot(bx - ax, by - ay), area: 0, bbox: [ax, ay, bx, by] }) as any;
const spans: [number, number][] = [[10, 60], [70, 120], [130, 180], [190, 240], [250, 300], [310, 360]];
const paths = spans.flatMap(([a, b]) => [path(a, 100, b, 100), path(a, 102, b, 102)]);
paths.push(path(0, 106, 400, 106)); // lone building line 4 pt away
const label = (x: number) => ({ str: "TB1", transform: [6, 0, 0, 6, x, 103], width: 12 });
const texts = [label(25), label(85), label(145), label(205), label(265)]; // span 6 has no label
const [m] = findLabelledMembers(paths, texts, rcBeamKey, { extendCollinear: true });
assert.equal(m.section, "TB1");
assert.equal(m.lines, 6, `six spans, one edge each (got ${m.lines})`);
assert.equal(m.lengthPt, 300, `6 × 50 pt (got ${m.lengthPt})`);
assert.equal(m.unlabelled, 1);

// Without beam mode (steel members) nothing changes: labelled pieces only.
const [s] = findLabelledMembers(paths, texts, rcBeamKey);
assert.ok(s.lines <= 5);
console.log("rc beams: schedule sections and unlabelled spans ok");

// 3) Two beams side by side sharing their middle line (a row labelled on both sides): both stay.
{
  const twin = [path(10, 100, 210, 100), path(10, 102, 210, 102), path(10, 104, 210, 104)];
  const t2 = [{ str: "GB1", transform: [6, 0, 0, 6, 100, 106], width: 12 }, { str: "GB1", transform: [6, 0, 0, 6, 100, 93], width: 12 }];
  const [g] = findLabelledMembers(twin, t2, rcBeamKey, { extendCollinear: true });
  assert.equal(g.lengthPt, 400, `two adjacent 200 pt beams (got ${g.lengthPt})`);
}
console.log("rc beams: adjacent beams ok");

// 4) A beam drawn whole with a thick pen while the dashed grid line (thin pen, short dashes) lies on its lower edge:
// the labels must take the beam (both edges one pen), not a 15 pt grid dash, and no dash replaces the whole edge.
{
  const beam = [path(0, 100, 300, 100, 0.48), path(0, 102, 300, 102, 0.48)];
  for (let x = 0; x < 300; x += 23) beam.push(path(x, 100, x + 15, 100, 0.12));
  const lbl = [40, 140, 240].map((x) => ({ str: "GB1", transform: [6, 0, 0, 6, x, 103], width: 12 }));
  const [g] = findLabelledMembers(beam, lbl, rcBeamKey, { extendCollinear: true });
  assert.equal(g.lengthPt, 300, `the whole 300 pt beam, not grid dashes (got ${g.lengthPt})`);
}
console.log("rc beams: grid dashes on a beam edge ok");
