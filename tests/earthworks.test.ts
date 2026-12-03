import { strict as assert } from "node:assert";
import { earthworks, WORK_MARGIN } from "../src/engine/earthworks";
import { enclosedArea, lastEnclosedPerimeter } from "../src/engine/cadMembers";
import { Candidate } from "../src/engine/candidate";

const line = (id: string, description: string, unit: string, quantity: number, extra: Partial<Candidate> = {}): Candidate => ({
  id, description, category: "أعمال خرسانية مسلحة وعادية", dim: unit === "م²" ? "area" : "volume", unit, quantity,
  sources: ["cad"], confidence: "high", evidence: "", checks: [], selected: true, ...extra,
});

// A 20 × 10 m floor inside the ground beams (outline 60 m), with the foundation concrete already read.
const final = [{
  sheetId: "s1",
  cands: [
    line("cadm-0-SOG", "مساحة الأرضيات (بلاطة على التربة) داخل الميدات — GB PLAN", "م²", 200, { length: 60 }),
    line("cadf-0-pc", "توريد وصب خرسانة عادية (نظافة) تحت القواعد — FOUNDATION PLAN", "م³", 5),
    line("cadf-0-rc", "توريد وصب خرسانة مسلحة للقواعد — FOUNDATION PLAN (8 قاعدة)", "م³", 20),
    line("cadm-1-GB", "توريد وصب خرسانة مسلحة للميدات (الكمرات الأرضية) — GB PLAN", "م³", 10),
    line("cadm-2-TB", "توريد وصب خرسانة مسلحة للشدادات (ميدات الربط بين القواعد) — FOUNDATION PLAN", "م³", 4),
    line("cadr-2-TB", "حديد تسليح للشدادات (ميدات الربط بين القواعد) — FOUNDATION PLAN", "طن", 0.5),
    line("cadm-3-C", "توريد وصب خرسانة مسلحة للأعمدة — FIRST FLOOR (10 عمود)", "م³", 8),
    line("x", "توريد وصب خرسانة مسلحة للقواعد — نسخة غير محددة", "م³", 99, { selected: false }),
  ],
}];

// Without a depth: only the area (footprint + 1 m working margin all round).
const m = WORK_MARGIN;
const Aex = 200 + 60 * m + 4 * m * m;
let out = earthworks(final);
assert.equal(out.length, 1);
assert.equal(out[0].cand.unit, "م²");
assert.equal(out[0].cand.quantity, Aex);
assert.equal(out[0].cand.review, true);
assert.equal(out[0].sheetId, "s1");

// With a 1.5 m depth: excavation, and backfill = excavation − buried concrete (blinding, footings, beams; not columns,
// not rebar, not unticked lines).
out = earthworks(final, { excavationDepth: 1.5 });
const exc = out.find((o) => o.cand.id === "earth-excavation")!.cand;
const fill = out.find((o) => o.cand.id === "earth-backfill")!.cand;
assert.ok(Math.abs(exc.quantity - Aex * 1.5) < 1e-9, `excavation ${exc.quantity}`);
assert.ok(Math.abs(fill.quantity - (Aex * 1.5 - (5 + 20 + 10 + 4))) < 1e-9, `backfill ${fill.quantity}`);
assert.match(fill.evidence, /النظافة 5، القواعد 20، الميدات 10، الشدادات 4/);
assert.ok(out.every((o) => o.cand.review && o.cand.category === "أعمال الحفر والردم والأساسات"));

// A depth outside any sensible range is ignored (area only); no ground-beam floor → nothing.
assert.equal(earthworks(final, { excavationDepth: 25 }).length, 1);
assert.equal(earthworks([{ sheetId: "s", cands: final[0].cands.slice(1) }], { excavationDepth: 1.5 }).length, 0);

// The enclosed-area reader also gives the outline length: a 20 × 10 m ring of beam centrelines → 200 m², 60 m.
const ring = [
  { x0: 0, y0: 0, x1: 20, y1: 0 }, { x0: 20, y0: 0, x1: 20, y1: 10 }, { x0: 20, y0: 10, x1: 0, y1: 10 }, { x0: 0, y0: 10, x1: 0, y1: 0 },
];
const A = enclosedArea(ring);
const P = lastEnclosedPerimeter();
assert.ok(Math.abs(A - 200) < 10, `area ${A}`);
assert.ok(Math.abs(P - 60) < 3, `perimeter ${P}`);
console.log("earthworks ok");
