/**
 * The viewer's takeoff tools on a DXF: blocks expanded and counted by name, lines summed in drawing units,
 * written marks counted, closed shapes measured.
 */
import { strict as assert } from "node:assert";
import { buildDxfToolData, explodeDxf, sameBlockInserts, pickPrim } from "../src/utils/dxfGeometry";
import { similarLines, closedShapeAt, textMatches } from "../src/utils/smartTakeoff";

// 100 × 70 m drawing fitted into the 920 × 620 drawable stage area (height-limited).
const ln = (x1: number, y1: number, x2: number, y2: number, layer = "WALL") => ({ type: "LINE", layer, vertices: [{ x: x1, y: y1 }, { x: x2, y: y2 }] });
const parsed = {
  entities: [
    ln(10, 10, 60, 10), ln(10, 20, 40, 20), ln(80, 10, 80, 40), ln(10, 30, 60, 30, "GRID"),
    { type: "LWPOLYLINE", layer: "SLAB", shape: true, vertices: [{ x: 20, y: 40 }, { x: 40, y: 40 }, { x: 40, y: 50 }, { x: 20, y: 50 }] },
    { type: "INSERT", layer: "COL", name: "C1", position: { x: 5, y: 60 } },
    { type: "INSERT", layer: "COL", name: "C1", position: { x: 15, y: 60 }, rotation: 90 },
    { type: "INSERT", layer: "COL", name: "C1", position: { x: 25, y: 60 }, xScale: 2, yScale: 2 },
    { type: "INSERT", layer: "COL", name: "F1", position: { x: 50, y: 60 } },
    { type: "TEXT", layer: "T", text: "C2", startPoint: { x: 70, y: 50 }, textHeight: 1 },
    { type: "TEXT", layer: "T", text: "C2", startPoint: { x: 90, y: 50 }, textHeight: 1 },
    { type: "MTEXT", layer: "T", text: "{\\fArial;C 2}", position: { x: 70, y: 65 }, height: 1 },
    { type: "TEXT", layer: "T", text: "B1", startPoint: { x: 90, y: 65 }, textHeight: 1 },
  ],
  blocks: {
    C1: { position: { x: 0, y: 0 }, entities: [ln(-0.5, -0.5, 0.5, -0.5, "0"), ln(0.5, -0.5, 0.5, 0.5, "0"), ln(0.5, 0.5, -0.5, 0.5, "0"), ln(-0.5, 0.5, -0.5, -0.5, "0")] },
    F1: { position: { x: 1, y: 1 }, entities: [{ type: "CIRCLE", layer: "0", center: { x: 1, y: 1 }, radius: 1 }] },
  },
};
const bounds = { minX: 0, minY: 0, maxX: 100, maxY: 70 };

// Block expansion: base point, rotation and scale; contents take the INSERT's layer.
const ex = explodeDxf(parsed);
const c1 = ex.prims.filter((p) => p.layer === "COL" && p.pts.length === 2);
assert.equal(c1.length, 12, "three C1 squares, 4 sides each");
const big = c1.slice(8).flatMap((p) => p.pts);
assert.ok(Math.abs(Math.max(...big.map((p) => p.x)) - 26) < 1e-9, "scaled ×2 around its insert point");
const circ = ex.prims.find((p) => p.closed && p.layer === "COL")!;
assert.ok(Math.abs(Math.min(...circ.pts.map((p) => p.x)) - 49) < 1e-6, "block base point moved to the insert point");
assert.equal(ex.inserts.length, 4);
assert.equal(explodeDxf(parsed, new Set(["COL"])).inserts.length, 0, "hidden layers are left out");

// Texts inside a block: kept with their depth, scaled height and angle through the insert (drawn and searchable),
// while the counting tool's tokens stay model-space only.
const tb = { entities: [{ type: "INSERT", layer: "DET", name: "D", position: { x: 10, y: 10 }, rotation: 90, xScale: 2, yScale: 2 }],
  blocks: { D: { position: { x: 0, y: 0 }, entities: [{ type: "TEXT", layer: "0", text: "ISOLATED FOOTING", startPoint: { x: 1, y: 0 }, textHeight: 0.5, rotation: 0 }] } } };
const bt = explodeDxf(tb).texts;
assert.equal(bt.length, 1);
assert.equal(bt[0].depth, 1);
assert.ok(Math.abs(bt[0].h - 1) < 1e-9 && Math.abs(bt[0].rot - 90) < 1e-9, `h ${bt[0].h} rot ${bt[0].rot}`);
assert.ok(Math.abs(bt[0].x - 10) < 1e-9 && Math.abs(bt[0].y - 12) < 1e-9, "placed through the insert");
assert.equal(bt[0].layer, "DET", "takes the insert's layer");
// In a mirrored block a text stays upright (not turned 180°) and runs the other way from its point.
const mb = { entities: [{ type: "INSERT", layer: "DET", name: "M", position: { x: 10, y: 10 }, xScale: -1, yScale: 1 }],
  blocks: { M: { position: { x: 0, y: 0 }, entities: [
    { type: "TEXT", layer: "0", text: "NOTE", startPoint: { x: 1, y: 0 }, textHeight: 0.5 },
    { type: "TEXT", layer: "0", text: "ملاحظة", startPoint: { x: 1, y: 0 }, textHeight: 0.5, rtl: true },
  ] } } };
const [mLat, mAr] = explodeDxf(mb).texts;
assert.ok(Math.abs(mLat.rot) < 1e-9 && Math.abs(mAr.rot) < 1e-9, `upright: ${mLat.rot}, ${mAr.rot}`);
assert.equal(mLat.rtl, true, "mirrored Latin runs leftward from its point");
assert.equal(mAr.rtl, false, "mirrored right-to-left text runs rightward");
const tbd = buildDxfToolData({ bounds: { minX: 0, minY: 0, maxX: 20, maxY: 20 }, parsedData: tb } as any)!;
assert.equal(tbd.tokens.length, 0, "counting tool: model-space texts only");
assert.equal(tbd.searchTokens.length, 1, "search: block texts too");

const td = buildDxfToolData({ bounds, parsedData: parsed })!;
const scale = Math.min(920 / 100, 620 / 70), ox = 40 + (920 - 100 * scale) / 2; // px per m, left margin
const mPerPt = (1 / scale) * (1000 / td.geom.vpW);
const at = (x: number, y: number) => ({ x: (ox + x * scale) / 1000, y: (700 - (40 + y * scale)) / 700 });

const b = sameBlockInserts(td.inserts, at(15.2, 60.1), 0.01)!;
assert.equal(b.name, "C1");
assert.equal(b.hits.length, 3, "block counted by name");
assert.equal(sameBlockInserts(td.inserts, at(70, 5), 0.01), null);

const walls = similarLines(td.geom, at(30, 10), 2, false)!;
assert.equal(walls.count, 3, "same layer only (grid line is another layer)");
assert.ok(Math.abs(walls.lengthPt * mPerPt - 110) < 0.05, `walls ${walls.lengthPt * mPerPt} m`);
const hz = similarLines(td.geom, at(30, 10), 2, true)!;
assert.ok(Math.abs(hz.lengthPt * mPerPt - 80) < 0.05);

const slab = closedShapeAt(td.geom, at(30, 45))!;
assert.ok(Math.abs(slab.areaPt2 * mPerPt * mPerPt - 200) < 0.5, `slab ${slab.areaPt2 * mPerPt * mPerPt} m2`);

const t = textMatches(td.tokens, at(70.5, 50.5), 0.01)!;
assert.equal(t.text, "C2");
assert.equal(t.hits.length, 3, "MTEXT formatting codes and spaces ignored");
// Picking a line (CAD properties): layer, length, and area for a closed outline; drawing coordinates under the pointer.
const pk = pickPrim(td.geom, at(30, 10.05), 2)!;
assert.equal(td.primLayer[pk.index], "WALL");
assert.ok(Math.abs(pk.lengthPt * mPerPt - 50) < 0.05, "picked wall 50 m");
const ps = pickPrim(td.geom, at(20.02, 45), 2)!;
assert.equal(td.primLayer[ps.index], "SLAB");
assert.ok(ps.closed && Math.abs(ps.areaPt2 * mPerPt * mPerPt - 200) < 0.5 && Math.abs(ps.lengthPt * mPerPt - 60) < 0.05);
assert.equal(pickPrim(td.geom, at(70, 5), 2), null);
const w = td.toWorld(at(30, 45).x * 1000, at(30, 45).y * 700);
assert.ok(Math.abs(w.x - 30) < 1e-6 && Math.abs(w.y - 45) < 1e-6, "stage px back to drawing coordinates");
console.log("PASS dxf_tools");
