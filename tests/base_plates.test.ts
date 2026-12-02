/**
 * Column base plates and anchors: a plate table row (plate size followed by its anchor spec) × the count of the mark
 * the person named as one steel column base. Nothing without that mark; always for review.
 */
import { strict as assert } from "node:assert";
import { readPlateTable, readBasePlates, countMark } from "../src/engine/basePlates";

const tok = (text: string) => ({ text, source: "pdf_text" }) as any;
const table: any = { id: "t", code: "S-10", visualTokens: ["TABLE OF SECTIONS", "PL1", "PL 200*300*20", "6 D 24 L= 500 mm", "8.8", "PL2", "PL 200*350*20", "6 D 20 L= 500 mm", "8.8"].map(tok) };
const detail: any = { id: "d", code: "S-20", visualTokens: ["IPE 240", "PL 2x20x30", "M_20"].map(tok) };
const schedule: any = { id: "c", code: "S-7", visualTokens: [...Array(40).fill("C2"), ...Array(5).fill("C1"), "C2-A"].map(tok) };
const plan: any = { id: "p", code: "S-11", visualTokens: Array(12).fill("C2").map(tok) };
const set = [table, detail, schedule, plan];

const rows = readPlateTable(table);
assert.equal(rows.length, 2);
assert.deepEqual([rows[0].a, rows[0].b, rows[0].t, rows[0].n, rows[0].d, rows[0].l], [200, 300, 20, 6, 24, 500]);
assert.equal(readPlateTable(detail).length, 0, "a plate note with no anchor spec is not a table row");
assert.deepEqual(countMark(set, "c2"), { n: 40, code: "S-7" }, "the sheet that carries the mark most; views are not added");

assert.equal(readBasePlates(set).length, 0, "no base mark named → nothing");
const out = readBasePlates(set, "C2");
const plates = out.find((o) => o.cand.id === "bp-plates")!.cand, anchors = out.find((o) => o.cand.id === "bp-anchors")!.cand;
assert.equal(plates.quantity, 0.38); // 40 × 9.42 kg
assert.equal(anchors.quantity, 0.43); // 40 × 6 × 0.5 m × 3.55 kg/m
assert.ok(plates.review && anchors.review);
assert.ok(plates.checks.some((c) => c.includes("PL 200×350×20")), "the other table row is shown");
assert.equal(out[0].sheetId, "t");
console.log("PASS base_plates");
