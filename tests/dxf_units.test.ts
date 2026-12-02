/**
 * Drawing units: a 4000×5000 + 5000×5000 rectangle pair drawn in millimetres is 45 m², whatever the header says.
 * Field report (2026-12-02): a DXF whose header claimed metres ($INSUNITS=6) showed 45,000,000 m².
 */
import { strict as assert } from "node:assert";
import { parseDxfContent, extractEngineeringQuantitiesFromDxf } from "../src/utils/dxfParser";
import { nextFreeCode, uniquifyCodes } from "../src/utils/sheetCodes";

const rect = (x: number, w: number, h: number) =>
  ["0", "LWPOLYLINE", "8", "0", "90", "4", "70", "1", "10", x, "20", 0, "10", x + w, "20", 0, "10", x + w, "20", h, "10", x, "20", h].join("\n");
const dxf = (insunits: number | null, scale = 1) =>
  [
    "0", "SECTION", "2", "HEADER", ...(insunits === null ? [] : ["9", "$INSUNITS", "70", String(insunits)]), "0", "ENDSEC",
    "0", "SECTION", "2", "ENTITIES", rect(0, 4000 * scale, 5000 * scale), rect(6000 * scale, 5000 * scale, 5000 * scale), "0", "ENDSEC", "0", "EOF",
  ].join("\n");

const area = (text: string, opts: any = {}) => {
  const parsed = parseDxfContent(text);
  const q = extractEngineeringQuantitiesFromDxf(parsed, opts).find((r: any) => r.unit === "م²" && /مساحات الأشكال المغلقة/.test(r.formula || ""));
  return { parsed, q };
};

// 1) Header says millimetres: 45 m², not guessed.
let r = area(dxf(4));
assert.ok(r.q && Math.abs(r.q.value - 45) < 1e-6, `mm header: ${r.q?.value}`);
assert.notEqual(r.parsed.unitInfo?.guessed, true);

// 2) Header says metres but the drawing would be 11 km wide: the header is not believed (45 m², flagged as guessed).
r = area(dxf(6));
assert.ok(r.q && Math.abs(r.q.value - 45) < 1e-6, `metres header on a mm drawing: ${r.q?.value}`);
assert.equal(r.parsed.unitInfo?.guessed, true);
assert.match(r.parsed.unitInfo?.name || "", /الملف يقول/);
assert.match(r.q!.formula, /وحدة الرسم/, "the line states the unit it was converted from");

// 3) No header: guessed from the span.
r = area(dxf(null));
assert.ok(r.q && Math.abs(r.q.value - 45) < 1e-6);

// 4) A real metres drawing (4×5 + 5×5 m) with a metres header stays as it is.
r = area(dxf(6, 0.001));
assert.ok(r.q && Math.abs(r.q.value - 45) < 1e-6, `metres drawing: ${r.q?.value}`);
assert.notEqual(r.parsed.unitInfo?.guessed, true);

// 5) 1 m × 1 m drawn in mm = 1 m².
const one = ["0", "SECTION", "2", "HEADER", "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES", rect(0, 1000, 1000), "0", "ENDSEC", "0", "EOF"].join("\n");
r = area(one);
assert.ok(r.q && Math.abs(r.q.value - 1) < 1e-9, `1 m²: ${r.q?.value}`);

// 6) The person's unit choice (upload window) wins: the same file read as centimetres is 4500 m².
const parsed = parseDxfContent(dxf(4));
const asCm = extractEngineeringQuantitiesFromDxf({ ...parsed, unitInfo: { code: 5, name: "سنتيمتر", toMeters: 0.01 } } as any, {}).find((x: any) => x.unit === "م²");
assert.ok(asCm && Math.abs(asCm.value - 4500) < 1e-6, `cm override: ${asCm?.value}`);

// 7) Sheet codes never repeat.
assert.equal(nextFreeCode("PDF", ["PDF-01", "PDF-02"]), "PDF-03");
assert.deepEqual(uniquifyCodes([{ code: "CAD-01" }, { code: "CAD-01" }], ["CAD-01"]).map((s) => s.code), ["CAD-02", "CAD-03"]);

console.log("PASS dxf_units");
