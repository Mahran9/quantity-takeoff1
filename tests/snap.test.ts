/** Object snap: endpoint beats midpoint beats nearest-on-line, all within the tolerance; long lines are found too. */
import { strict as assert } from "node:assert";
import { buildPageGeometry } from "../src/utils/sheetGeometry";
import { buildSnapIndex, snapAt } from "../src/utils/snap";

const path = (pts: number[][], o: any = {}) => ({ points: pts, closed: false, stroked: true, filled: false, color: "000000", lineWidth: 0.5, isRect: false, isDashed: false, ...o }) as any;
// Page 1000 × 700 pt, identity viewport.
const g = buildPageGeometry("k", [
  path([[100, 100], [300, 100]]),
  path([[100, 200], [100, 400], [300, 400]]),
  path([[0, 650], [1000, 650]]), // a long line spanning the page
  path([[500, 300], [520, 300], [520, 320], [500, 320]], { closed: true }),
], [1, 0, 0, 1, 0, 0], 1000, 700);
const idx = buildSnapIndex(g);
const near = (h: any, x: number, y: number, kind: string) => { assert.ok(h, `snap expected at ${x},${y}`); assert.equal(h.kind, kind); assert.ok(Math.abs(h.x - x) < 1e-3 && Math.abs(h.y - y) < 1e-3, `${h.x},${h.y}`); };

near(snapAt(idx, { x: 103, y: 98 }, 8), 100, 100, "end");
near(snapAt(idx, { x: 202, y: 104 }, 8), 200, 100, "mid");
near(snapAt(idx, { x: 150, y: 104 }, 8), 150, 100, "near");
near(snapAt(idx, { x: 103, y: 397 }, 8), 100, 400, "end"); // polyline corner
near(snapAt(idx, { x: 777, y: 655 }, 8), 777, 650, "near"); // middle of a long line
near(snapAt(idx, { x: 497, y: 318 }, 8), 500, 320, "end"); // closing edge of a closed outline
near(snapAt(idx, { x: 510, y: 317 }, 8), 510, 320, "mid");
assert.equal(snapAt(idx, { x: 800, y: 200 }, 8), null, "nothing near");
assert.equal(snapAt(idx, { x: 150, y: 115 }, 8), null, "outside the tolerance");
console.log("PASS snap");
