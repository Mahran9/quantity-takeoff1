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

// 8.124: room areas drawn in the viewer, linked to the room whose name they enclose.
{
  const sq = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const pin = (id: string, pts: any, area: number, label = "", extra: any = {}) => ({ id, sheetId: "ff", type: "area", label, color: "#000", points: pts, calculatedValue: area, unit: "م²", ...extra });
  const ff: any = { id: "ff", code: "FF", title: "FIRST FLOOR PLAN", visualTokens: [tok("FIRST FLOOR PLAN", 0.1, 0.95), tok("+4.75", 0.5, 0.9),
    tok("MASTER BEDROOM", 0.2, 0.2), tok("MASTER BEDROOM", 0.6, 0.2), tok("Toilet", 0.2, 0.6), tok("Toilet", 0.6, 0.6)],
    measurementPins: [
      pin("p1", sq(0.1, 0.1, 0.4, 0.4), 22.5),                     // one bedroom name inside
      pin("p2", sq(0.5, 0.1, 0.9, 0.4), 18, "", { calibrated: false }), // not calibrated: not an area
      pin("p3", sq(0.1, 0.5, 0.9, 0.8), 30),                       // two toilets inside, no label: not guessed
      pin("p4", sq(0.55, 0.5, 0.9, 0.8), 5.2, "Toilet"),           // label chooses
    ] };
  const mm = buildModel([ff], []);
  assert.deepEqual(mm.roomAreas.map((a) => [a.name, a.area]), [["MASTER BEDROOM", 22.5], ["TOILET", 5.2]]);
  const ans = answerFromModel("ما مساحة غرف النوم؟", mm)!;
  assert.match(ans, /مقاس 1 من 2/);
  assert.match(ans, /22\.5/);
  assert.match(ans, /بقي 1 غرفة/);
  assert.match(answerFromModel("ما مساحات الغرف؟", mm)!, /27\.7/);
}
console.log("building_model 8.124 ok");

// 8.124: a portrait sheet shown in the 1000×700 stage with side margins: a name at the page's x = 0.1 is at stage x ≈ 0.30.
{
  const page: any = { id: "pp", code: "PP", title: "GROUND FLOOR PLAN", pdfVector: { pageWidthPt: 595, pageHeightPt: 842, pageRotate: 0 },
    visualTokens: [tok("GROUND FLOOR PLAN", 0.3, 0.95), tok("MAJLIS", 0.095, 0.5), tok("Kitchen", 0.6, 0.5), tok("Toilet", 0.8, 0.2)],
    measurementPins: [{ id: "a", sheetId: "pp", type: "area", label: "", color: "#000", unit: "م²", calculatedValue: 30,
      points: [{ x: 0.28, y: 0.45 }, { x: 0.33, y: 0.45 }, { x: 0.33, y: 0.56 }, { x: 0.28, y: 0.56 }] }] };
  const mm = buildModel([page], []);
  assert.deepEqual(mm.roomAreas.map((a) => a.name), ["MAJLIS"], "stage points are brought to the page image before the test");
}
console.log("building_model 8.124b ok");

// 8.125: an answer about a mark offers to show it on the sheet where it is drawn.
{
  const { modelQuestion } = await import("../src/utils/agentTools");
  const st: any = { project: { metadata: { taxRate: 15, currencySymbol: "ر.س" }, sheets: [{ ...sheets[1], visualTokens: [...sheets[1].visualTokens, tok("GB1", 0.6, 0.6)] }, sheets[2]], items } };
  const r = modelQuestion("أين GB1؟", st)!;
  assert.match(r.text, /GB1/);
  assert.deepEqual(r.action, { kind: "show", sheetId: "s2", sheetCode: "P2", mark: "GB1", count: 2 });
  assert.equal(modelQuestion("كم عدد القواعد؟", st)!.action, undefined, "no mark named: nothing to show");
}
console.log("building_model 8.125 ok");

// 8.126: floors, ceilings and walls from the measured rooms; walls use the height to the next floor.
{
  const { finishLines, answerFromModel: ask } = await import("../src/engine/buildingModel");
  const { modelQuestion } = await import("../src/utils/agentTools");
  const box = (x: number, y: number, wPx: number, hPx: number) => [{ x, y }, { x: x + wPx / 1000, y }, { x: x + wPx / 1000, y: y + hPx / 700 }, { x, y: y + hPx / 700 }];
  const area = (id: string, pts: any, a: number) => ({ id, sheetId: "gf", type: "area", label: "", color: "#000", points: pts, calculatedValue: a, unit: "م²" });
  const gf: any = { id: "gf", code: "A01", title: "GROUND FLOOR PLAN", visualTokens: [tok("GROUND FLOOR PLAN", 0.1, 0.95), tok("±0.00", 0.5, 0.9),
    tok("MAJLIS", 0.2, 0.2), tok("Toilet", 0.65, 0.2), tok("Kitchen", 0.8, 0.7)],
    measurementPins: [area("m", box(0.1, 0.1, 200, 200), 16), area("t", box(0.6, 0.1, 100, 100), 4)] };
  const ff: any = { id: "ff", code: "A02", title: "FIRST FLOOR PLAN", visualTokens: [tok("FIRST FLOOR PLAN", 0.1, 0.95), tok("+3.50", 0.5, 0.9), tok("BEDROOM", 0.3, 0.3), tok("BEDROOM", 0.6, 0.6), tok("Toilet", 0.8, 0.8)] };
  const mm = buildModel([gf, ff], []);
  assert.deepEqual(mm.roomAreas.map((a) => [a.name, a.perimeter]), [["MAJLIS", 16], ["TOILET", 8]]);
  const { lines, noHeight } = finishLines(mm);
  assert.deepEqual(lines.map((l) => [l.work, l.quantity]), [["floor", 20], ["ceiling", 20], ["wallPaint", 56], ["wallWet", 28]]);
  assert.deepEqual(noHeight, []);
  const r = modelQuestion("كم كمية الدهانات والأرضيات؟", { project: { metadata: { taxRate: 15, currencySymbol: "ر.س" }, sheets: [gf, ff], items: [] } } as any)!;
  assert.match(r.text, /لا فتحات معلَّمة حول الغرف/);
  assert.match(r.text, /بقي 4 غرفة/);
  assert.equal((r.action as any).kind, "finishes");
  // The top floor has no floor above it: its walls are not guessed.
  const top = buildModel([{ ...ff, measurementPins: [{ ...area("b", box(0.2, 0.2, 200, 200), 16), sheetId: "ff" }] }, gf], []);
  assert.deepEqual(finishLines(top).noHeight, ["A02"]);
  assert.match(ask("ما كميات التشطيبات؟", top)!, /لم تُحسب الجدران في A02/);
}
console.log("building_model 8.126 ok");

// 8.127: doors and windows deducted from the walls of the rooms they are marked in or beside.
{
  const { finishLines: fl, openingMark, openingSize, finishAnswer } = await import("../src/engine/buildingModel");
  const { modelQuestion } = await import("../src/utils/agentTools");
  assert.equal(openingMark("D-6"), "D6"); assert.equal(openingMark("W02"), "W2"); assert.equal(openingMark("DW"), null); assert.equal(openingMark("GB2"), null);
  assert.deepEqual(openingSize("900x2100"), { w: 0.9, h: 2.1 }); assert.deepEqual(openingSize("90×210"), { w: 0.9, h: 2.1 }); assert.deepEqual(openingSize("0.9*2.1"), { w: 0.9, h: 2.1 });
  assert.equal(openingSize("200x600"), null, "a 20 cm × 6 m size is not an opening");
  const box = (x: number, y: number, wPx: number, hPx: number) => [{ x, y }, { x: x + wPx / 1000, y }, { x: x + wPx / 1000, y: y + hPx / 700 }, { x, y: y + hPx / 700 }];
  const area = (id: string, pts: any, a: number) => ({ id, sheetId: "gf", type: "area", label: "", color: "#000", points: pts, calculatedValue: a, unit: "م²" });
  const gf: any = { id: "gf", code: "A01", title: "GROUND FLOOR PLAN", visualTokens: [tok("GROUND FLOOR PLAN", 0.1, 0.95), tok("±0.00", 0.5, 0.9),
    tok("MAJLIS", 0.2, 0.2), tok("Toilet", 0.65, 0.2), tok("Kitchen", 0.8, 0.7),
    tok("D1", 0.15, 0.2), tok("900x2100", 0.16, 0.2), // inside the majlis, size written beside it
    tok("W2", 0.302, 0.25),                            // just outside the majlis wall (0.04 m): counted
    tok("W5", 0.5, 0.25),                              // 4 m away from any room: not counted
    tok("D3", 0.65, 0.15)],                            // inside the toilet, size given by the person
    measurementPins: [area("m", box(0.1, 0.1, 200, 200), 16), area("t", box(0.6, 0.1, 100, 100), 4)] };
  const ff: any = { id: "ff", code: "A02", title: "FIRST FLOOR PLAN", visualTokens: [tok("FIRST FLOOR PLAN", 0.1, 0.95), tok("+3.50", 0.5, 0.9), tok("BEDROOM", 0.3, 0.3), tok("BEDROOM", 0.6, 0.6), tok("Toilet", 0.8, 0.8)] };
  const mm = buildModel([gf, ff], [], { openingSizes: { D3: { w: 0.7, h: 2.1 } } });
  assert.deepEqual(mm.roomAreas.map((a) => [a.name, a.openings]), [["MAJLIS", ["D1", "W2"]], ["TOILET", ["D3"]]]);
  assert.deepEqual(mm.openingSizes.map((o) => [o.mark, o.w, o.h, o.source]), [["D1", 0.9, 2.1, "drawing"], ["D3", 0.7, 2.1, "entered"]]);
  const { lines, unsized } = fl(mm);
  assert.deepEqual(lines.filter((l) => l.work.startsWith("wall")).map((l) => [l.work, l.quantity]), [["wallPaint", 54.11], ["wallWet", 26.53]]);
  assert.deepEqual([...unsized], [["W2", 1]]);
  const ans = finishAnswer(mm);
  assert.match(ans, /W2×1/); assert.match(ans, /W2 = 0\.9×2\.1/); assert.match(ans, /D3 0\.7×2\.1 \(مُدخل\)/);
  // The person gives the size in the chat: a two-press change kept in the project.
  const r = modelQuestion("W2 = 1.2x1.5", { project: { metadata: { taxRate: 15, currencySymbol: "ر.س" }, sheets: [gf, ff], items: [] } } as any)!;
  assert.deepEqual(r.action, { kind: "openingSizes", sizes: { W2: { w: 1.2, h: 1.5 } }, count: 1 });
  const after = fl(buildModel([gf, ff], [], { openingSizes: { D3: { w: 0.7, h: 2.1 }, W2: { w: 1.2, h: 1.5 } } }));
  assert.equal(after.lines.find((l) => l.work === "wallPaint")!.quantity, 52.31);
  assert.equal(after.unsized.size, 0);
}
console.log("building_model 8.127 ok");

// 8.128: the rooms still to measure are shown on their plan.
{
  const { unmeasuredRooms } = await import("../src/engine/buildingModel");
  const { modelQuestion } = await import("../src/utils/agentTools");
  const box = (x: number, y: number, wPx: number, hPx: number) => [{ x, y }, { x: x + wPx / 1000, y }, { x: x + wPx / 1000, y: y + hPx / 700 }, { x, y: y + hPx / 700 }];
  const gf: any = { id: "gf", code: "A01", title: "GROUND FLOOR PLAN", visualTokens: [tok("GROUND FLOOR PLAN", 0.1, 0.95), tok("±0.00", 0.5, 0.9),
    tok("MAJLIS", 0.2, 0.2), tok("Toilet", 0.65, 0.2), tok("Kitchen", 0.8, 0.7)],
    measurementPins: [{ id: "m", sheetId: "gf", type: "area", label: "", color: "#000", points: box(0.1, 0.1, 200, 200), calculatedValue: 16, unit: "م²" }] };
  const ff: any = { id: "ff", code: "A02", title: "FIRST FLOOR PLAN", visualTokens: [tok("FIRST FLOOR PLAN", 0.1, 0.95), tok("+3.50", 0.5, 0.9), tok("BEDROOM", 0.3, 0.3), tok("BEDROOM", 0.6, 0.6), tok("Toilet", 0.8, 0.8), tok("Kitchen", 0.2, 0.8)] };
  // The measured plan comes first even though the other one has more rooms left.
  assert.deepEqual(unmeasuredRooms(buildModel([gf, ff], [])), { sheetId: "gf", tokenIds: ["Toilet0.650.2", "Kitchen0.80.7"] });
  // Before any measuring: the plan naming the most rooms.
  assert.equal(unmeasuredRooms(buildModel([{ ...gf, measurementPins: [] }, ff], []))!.sheetId, "ff");
  const r = modelQuestion("ما الغرف غير المقاسة؟", { project: { metadata: { taxRate: 15, currencySymbol: "ر.س" }, sheets: [gf, ff], items: [] } } as any)!;
  assert.match(r.text, /مقاس 1 من/);
  assert.deepEqual({ ...r.action, mark: undefined }, { kind: "show", sheetId: "gf", sheetCode: "A01", mark: undefined, count: 2, tokenIds: ["Toilet0.650.2", "Kitchen0.80.7"] });
}
console.log("building_model 8.128 ok");
