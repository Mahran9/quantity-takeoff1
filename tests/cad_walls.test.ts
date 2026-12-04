import { strict as assert } from "node:assert";
import { readCadWalls } from "../src/engine/walls";

// A 20 × 10 m building drawn wall by wall as two faces 0.20 m apart, an internal 0.10 m partition, on layer A-WALL.
const L = (x1: number, y1: number, x2: number, y2: number, layer = "A-WALL") => ({ type: "LINE", layer, vertices: [{ x: x1, y: y1 }, { x: x2, y: y2 }] });
const plan = (ox: number, w = 20, partition = true) => [
  L(ox, 0, ox + w, 0), L(ox, 0.2, ox + w, 0.2), // south
  L(ox, 10, ox + w, 10), L(ox, 9.8, ox + w, 9.8), // north
  L(ox, 0.2, ox, 9.8), L(ox + 0.2, 0.2, ox + 0.2, 9.8), // west
  L(ox + w, 0.2, ox + w, 9.8), L(ox + w - 0.2, 0.2, ox + w - 0.2, 9.8), // east
  ...(partition ? [L(ox + 10, 0.2, ox + 10, 9.8), L(ox + 10.1, 0.2, ox + 10.1, 9.8)] : []),
  L(ox, -3, ox + w, -3, "DIM"), L(ox, -3.2, ox + w, -3.2, "DIM"), // dimension lines: not a wall layer
];
const dxf = (entities: any[]) => ({ unitInfo: { toMeters: 1 }, parsedData: { entities, blocks: {} } });

// One plan: each wall once, by thickness; with a storey height the lines are areas, ticked, for review.
let out = readCadWalls(dxf(plan(0)), { storeyHeight: 3 });
const w20 = out.find((c) => c.width === 0.2)!, w10 = out.find((c) => c.width === 0.1)!;
assert.ok(w20 && w10, "both thicknesses");
// Faces overlap along each wall: 20 + 20 (long walls) + 9.6 + 9.6 (short walls between them).
assert.ok(Math.abs(w20.length! - 59.2) < 0.5, `20 cm length ${w20.length}`);
assert.ok(Math.abs(w10.length! - 9.6) < 0.2, `10 cm length ${w10.length}`);
assert.equal(w20.unit, "م²");
assert.ok(Math.abs(w20.quantity - w20.length! * 3) < 1e-6);
assert.ok(out.every((c) => c.selected && c.review));

// The same plan repeated on another sheet is dropped; the old raw reading would have counted both faces twice over.
out = readCadWalls(dxf([...plan(0), ...plan(100)]), { storeyHeight: 3 });
assert.equal(out.filter((c) => c.width === 0.2).length, 1, "repeat dropped");
assert.ok(out.every((c) => c.selected));
assert.ok(out[0].checks.some((c) => /حُذف 1 تكرار/.test(c)));

// Two different plans (a floor or a design alternative?): nothing is ticked, the person picks.
out = readCadWalls(dxf([...plan(0), ...plan(100, 30, false)]), { storeyHeight: 3 });
assert.ok(out.length >= 2 && out.every((c) => !c.selected), "several plans → none ticked");
assert.ok(out[0].checks.some((c) => /مخططات جدران مختلفة/.test(c)));

// Without a height: lengths only.
out = readCadWalls(dxf(plan(0)));
assert.ok(out.every((c) => c.unit === "م.ط"));
// No wall layer → nothing.
assert.equal(readCadWalls(dxf(plan(0).map((e) => ({ ...e, layer: "0" })))).length, 0);
// Finishes on a plan that stands alone: the four outer walls are exterior, the partition interior.
// Interior plaster = (2 × 9.6 + 59.2) × 3; exterior plaster = 59.2 × 3; paint = interior plaster.
out = readCadWalls(dxf(plan(0)), { storeyHeight: 3 });
const pin = out.find((c) => c.id === "wall-plaster-in")!, pout = out.find((c) => c.id === "wall-plaster-out")!, paint = out.find((c) => c.id === "wall-paint-in")!;
assert.ok(Math.abs(pin.quantity - (2 * 9.6 + 59.2) * 3) < 3, `interior plaster ${pin.quantity}`);
assert.ok(Math.abs(pout.quantity - 59.2 * 3) < 2, `exterior plaster ${pout.quantity}`);
assert.equal(paint.quantity, pin.quantity);
assert.ok([pin, pout, paint].every((c) => c.review && c.unit === "م²"));

// Room areas the architect wrote inside the plan («ROOM\PAREA= 95.50 m²») become one area line.
const withArea = [...plan(0), { type: "MTEXT", layer: "TEXT", text: String.raw`\A1;OFFICE\PAREA= 95.50 m{\H0.7x;\S2^;}`, position: { x: 5, y: 5 }, startPoint: { x: 5, y: 5 } },
  { type: "MTEXT", layer: "TEXT", text: String.raw`STORE\PAREA= 1,104.25 m`, position: { x: 15, y: 5 }, startPoint: { x: 15, y: 5 } },
  { type: "TEXT", layer: "TEXT", text: "LOT AREA : 9,999 SQM", startPoint: { x: 500, y: 500 } }]; // far outside the plan
out = readCadWalls(dxf(withArea), { storeyHeight: 3 });
const rooms = out.find((c) => c.id === "room-areas")!;
assert.ok(rooms, "room areas");
assert.equal(rooms.quantity, 95.5 + 1104.25);
assert.match(rooms.evidence, /OFFICE 95.5/);

// The person names the built plan among several: only that plan's lines, ticked, with its finishes.
// Plans are numbered largest first: the 30 m plan (78.8 m of walls) is 1, the 20 m plan with a partition is 2.
out = readCadWalls(dxf([...plan(0), ...plan(100, 30, false)]), { storeyHeight: 3, wallPlan: 2 });
assert.ok(out.length && out.every((c) => c.selected), "chosen plan ticked");
assert.ok(out.some((c) => c.width === 0.1), "the plan with the partition");
assert.ok(out.some((c) => c.id === "wall-plaster-in"));
assert.ok(out.every((c) => !/مخطط جدران 1 /.test(c.description)));
// A plan number that does not exist is ignored (back to: several plans, none ticked).
out = readCadWalls(dxf([...plan(0), ...plan(100, 30, false)]), { storeyHeight: 3, wallPlan: 7 });
assert.ok(out.every((c) => !c.selected));
console.log("cad_walls ok");
