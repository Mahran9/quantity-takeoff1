/**
 * Scale and units before measuring (outside review, 2026-12-02): a drawing unit inferred from the drawing's size
 * is not a verified unit, so the measured lines arrive «needs review»; a stated or chosen unit does not.
 */
import { strict as assert } from "node:assert";
import { parseDxfContent } from "../src/utils/dxfParser";
import { readCad } from "../src/engine/readers";

const rect = (x: number, w: number, h: number) =>
  ["0", "LWPOLYLINE", "8", "FLOORING", "90", "4", "70", "1", "10", x, "20", 0, "10", x + w, "20", 0, "10", x + w, "20", h, "10", x, "20", h].join("\n");
const dxf = (insunits: number | null) =>
  ["0", "SECTION", "2", "HEADER", ...(insunits === null ? [] : ["9", "$INSUNITS", "70", String(insunits)]), "0", "ENDSEC",
    "0", "SECTION", "2", "ENTITIES", rect(0, 4000, 5000), rect(6000, 5000, 5000), "0", "ENDSEC", "0", "EOF"].join("\n");
const area = (data: any) => readCad({ id: "s", code: "X", dxfData: data } as any).find((c) => c.unit === "م²" && c.selected);

// Header says millimetres: 45 m², not held for review on account of the unit.
let c = area(parseDxfContent(dxf(4)));
assert.ok(c && Math.abs(c.quantity - 45) < 1e-6, `mm header ${c?.quantity}`);
assert.ok(!c!.checks.some((k) => k.includes("وحدة الرسم مستنتجة")));

// No header: still 45 m², but waits for the person to confirm the unit.
c = area(parseDxfContent(dxf(null)));
assert.ok(c && Math.abs(c.quantity - 45) < 1e-6);
assert.equal(c!.review, true);
assert.ok(c!.checks.some((k) => k.includes("وحدة الرسم مستنتجة")));

// Header contradicted by the geometry (metres on a mm drawing): same.
c = area(parseDxfContent(dxf(6)));
assert.equal(c!.review, true);

// The person chose the unit at upload: no longer a guess.
const chosen = parseDxfContent(dxf(null));
chosen.unitInfo = { ...chosen.unitInfo!, guessed: false };
c = area(chosen);
// 8.116: a layer area always waits for review (a raw layer total), but the unit itself is no longer questioned.
assert.ok(!c!.checks.some((k) => k.includes("وحدة الرسم مستنتجة")), "a unit the person confirmed is not re-flagged");

console.log("PASS cad_unit_trust");
