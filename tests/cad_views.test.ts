/**
 * 8.116: one CAD file holding several drawings. A layer drawn in two separate views (a plan and a section) is found in
 * both; a single plan is one view.
 */
import { strict as assert } from "node:assert";
import { cadViews } from "../src/engine/cadViews";

// A small drawing: walls joined into a closed frame with rooms (lines touch, as on a real plan).
const box = (x: number, y: number, layer: string, n = 40) =>
  Array.from({ length: n }, (_, i) => i % 2
    ? { type: "LINE", layer, start: { x: x + (i % 10) * 1.6, y }, end: { x: x + (i % 10) * 1.6, y: y + 16 } }
    : { type: "LINE", layer, start: { x, y: y + (i % 10) * 1.6 }, end: { x: x + 16, y: y + (i % 10) * 1.6 } });

// Two drawings 200 units apart, the «Wall» layer in both, «Grid» in one.
const two = cadViews([...box(0, 0, "Wall"), ...box(0, 0, "Grid", 20), ...box(200, 0, "Wall")]);
assert.equal(two.count, 2, "two separate views");
assert.equal(two.layerViews.get("Wall"), 2);
assert.equal(two.layerViews.get("Grid"), 1);

// One drawing only.
const one = cadViews([...box(0, 0, "Wall"), ...box(4, 4, "Door", 30)]);
assert.equal(one.count, 1);
assert.equal(one.layerViews.get("Wall"), 1);

// Blocks placed in two views.
const blocks = cadViews([...box(0, 0, "A"), ...box(200, 0, "A"),
  { type: "INSERT", name: "D1", layer: "A", position: { x: 5, y: 5 } }, { type: "INSERT", name: "D1", layer: "A", position: { x: 205, y: 5 } }]);
assert.equal(blocks.blockViews.get("D1"), 2);
console.log("cad_views ok");
