/** 8.122: the building model — sheets and their kinds, the shared grid, elements with marks, and answers from it. */
import { strict as assert } from "node:assert";
import { buildModel, answerFromModel, modelSummary, kindOfText } from "../src/engine/buildingModel";

const tok = (text: string, x: number, y: number) => ({ id: `${text}${x}${y}`, text, x, y, w: 0.01, h: 0.01, source: "pdf_text" as const });
// Axis bubbles: letters down the left edge, numbers along the top, written at both ends.
const grid = ["A", "B", "C", "D"].flatMap((l, i) => [tok(l, 0.05, 0.2 + i * 0.15), tok(l, 0.9, 0.2 + i * 0.15)])
  .concat(["1", "2", "3", "4", "5"].flatMap((n, i) => [tok(n, 0.15 + i * 0.15, 0.08), tok(n, 0.15 + i * 0.15, 0.92)]));
// A title block revision box: digits close together — not a grid.
const box = ["1", "2", "3"].flatMap((n, i) => [tok(n, 0.93, 0.8 + i * 0.01), tok(n, 0.95, 0.8 + i * 0.01)]);
const sheets: any[] = [
  { id: "s1", code: "P1", title: "FOUNDATION", visualTokens: [...grid, ...box, tok("F1", 0.3, 0.3)] },
  { id: "s2", code: "P2", title: "GROUND BEAMS", visualTokens: [...grid, tok("GB1", 0.3, 0.3)] },
  { id: "s3", code: "P3", title: "SCHEDULES", visualTokens: [tok("SCHEDULE", 0.5, 0.1), tok("F1", 0.2, 0.3), tok("GB1", 0.2, 0.5)] },
];
const item = (id: string, sheetId: string, description: string, quantity: number, unit: string, extra: any = {}) =>
  ({ id, sheetId, description, quantity, unit, category: "أعمال خرسانية مسلحة وعادية", count: 1, unitPrice: 0, totalPrice: 0, itemCode: "", location: "", ...extra });
const items: any[] = [
  item("i1", "s1", "قواعد خرسانية (لوحة 1)", 12.5, "م³", { formula: "F1×4 (2×2.5×0.5)، F2×2 (2.2×2.5×0.5)" }),
  item("i2", "s1", "خرسانة عادية (نظافة) تحت القواعد (لوحة 1)", 2.6, "م³", { formula: "F1×4، F2×2" }),
  item("i3", "s2", "ميدات أرضية GB1 — 40 م.ط بمقطع 0.2×0.6 م", 4.8, "م³", { length: 40, sourceDetails: { marks: ["GB1"] } }),
  item("i4", "s2", "شدادات بين القواعد SF — 20 م.ط", 2.4, "م³", { length: 20 }),
];
const m = buildModel(sheets, items);

assert.equal(m.sheets.find((s) => s.id === "s1")!.kind, "foundation");
assert.equal(m.sheets.find((s) => s.id === "s2")!.kind, "beams");
assert.equal(m.sheets.find((s) => s.id === "s3")!.kind, "schedule");
assert.equal(m.grids.length, 1, "one grid shared by the two plans; the revision box is not one");
assert.deepEqual(m.grids[0].axes, { letters: ["A", "B", "C", "D"], numbers: ["1", "2", "3", "4", "5"] });
assert.deepEqual(m.grids[0].sheetIds, ["s1", "s2"]);

const footing = m.elements.find((e) => e.kind === "footing")!;
assert.deepEqual(footing.marks, [{ mark: "F1", count: 4 }, { mark: "F2", count: 2 }]);
assert.equal(m.elements.find((e) => e.kind === "tieBeam")?.totals[0].quantity, 2.4, "tie beams between footings are tie beams, not footings");
assert.equal(m.elements.find((e) => e.kind === "blinding")?.totals[0].quantity, 2.6, "blinding is not counted as footing (category alone does not decide)");
assert.equal(m.elements.find((e) => e.kind === "groundBeam")?.length, 40);

const gb = m.marks.find((x) => x.mark === "GB1")!;
assert.deepEqual(gb.plans, ["s2"]);
assert.deepEqual(gb.schedules, ["s3"], "GB1's size is written in the schedule sheet");
assert.equal(m.marks.find((x) => x.mark === "F1")!.kind, "footing", "F1 is the footing, not its blinding");

assert.match(answerFromModel("أين GB1؟", m)!, /P2[\s\S]*P3/);
assert.match(answerFromModel("كم عدد القواعد؟", m)!, /6/);
assert.match(answerFromModel("ما المحاور؟", m)!, /A–D × 1–5/);
assert.equal(answerFromModel("ما رأيك في الطقس؟", m), null);
assert.ok(modelSummary(m).length >= 4);
assert.equal(kindOfText("حديد IPE 220 — من علاماته"), "steelSection");
assert.equal(kindOfText("حديد قضبان Ø16"), "bracing");
console.log("building_model ok");

// 8.123: levels, floors and rooms.
{
  const plan = (id: string, title: string, level: string, rooms: string[]) => ({ id, code: id.toUpperCase(), title, visualTokens: [tok(title, 0.1, 0.95), tok(level, 0.5, 0.5), ...rooms.map((r, i) => tok(r, 0.2 + (i % 5) * 0.1, 0.3 + Math.floor(i / 5) * 0.1))] });
  const sec: any = { id: "sec", code: "SEC", visualTokens: [tok("SECTION (A-A)", 0.3, 0.9), tok("+0.65", 0.1, 0.8), tok("+3.70", 0.1, 0.6), tok("+4.75", 0.1, 0.5), tok("+8.85", 0.1, 0.3), tok("MASTER BEDROOM", 0.4, 0.5), tok("Toilet", 0.5, 0.5), tok("CORRIDOR", 0.6, 0.5)] };
  const set: any[] = [
    plan("gf", "GROUND FLOOR PLAN", "+0.65", ["MAJLIS", "Kitchen", "Toilet", "Toilet", "LIVING Hall"]),
    plan("ff", "FIRST FLOOR PLAN", "+4.75", ["MASTER BEDROOM", "MASTER BEDROOM", "MASTER BEDROOM", "Toilet", "Toilet"]),
    sec,
  ];
  const mm = buildModel(set, []);
  assert.deepEqual(mm.floors.map((f) => f.level), [0.65, 4.75, 8.85], "floors 2.5 m apart; +3.70 is not a floor (the chain does not creep)");
  assert.equal(mm.sheets.find((s) => s.id === "ff")!.floorName, "FIRST FLOOR");
  assert.equal(mm.sheets.find((s) => s.id === "ff")!.level, 4.75);
  assert.equal(mm.sheets.find((s) => s.id === "sec")!.kind, "sectionDetail");
  assert.equal(mm.rooms.filter((r) => r.sheetId === "sec").length, 0, "rooms named inside a section are not counted");
  assert.match(answerFromModel("كم غرفة نوم؟", mm)!, /غرف النوم: 3/);
  assert.match(answerFromModel("كم دورة مياه؟", mm)!, /دورات المياه: 4/, "«دورة مياه» is toilets, not floors");
  assert.match(answerFromModel("كم دور؟", mm)!, /الأدوار: 3/);
}
console.log("building_model 8.123 ok");
