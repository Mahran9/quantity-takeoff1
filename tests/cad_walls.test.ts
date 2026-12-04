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
console.log("cad_walls ok");
