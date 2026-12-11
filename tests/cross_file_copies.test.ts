import { strict as assert } from "node:assert";
import { dropCrossFileCopies, sameDrawingAs, cadMarkCounts } from "../src/engine/crossFile";

// A DWG and a PDF printed from it, plus a PDF of another building that uses the same mark names.
const T = (text: string) => ({ type: "TEXT", text, layer: "T", startPoint: { x: 0, y: 0 } });
const marks = (list: [string, number][]) => list.flatMap(([m, n]) => Array.from({ length: n }, () => m));
const cad: any = { id: "d", code: "D-1", fileType: "dxf", dxfData: { parsedData: { entities: marks([["F6", 5], ["F8", 5], ["TB1", 31], ["C5", 26], ["F1", 1]]).map(T), blocks: {} } } };
const tok = (text: string, i: number) => ({ id: `${text}${i}`, text, x: 0, y: 0, w: 0.01, h: 0.01, source: "pdf_text" });
const same: any = { id: "p3", code: "P-3", fileType: "pdf", visualTokens: marks([["F6", 4], ["F8", 4], ["TB1", 30], ["C5", 8]]).map(tok) };
const other: any = { id: "w5", code: "W-5", fileType: "pdf", visualTokens: marks([["F1", 22], ["F6", 2], ["TB1", 33], ["C5", 6]]).map(tok) };
const cads = [{ sheet: cad, counts: cadMarkCounts(cad) }];
assert.equal(sameDrawingAs(same, cads)?.id, "d");
assert.equal(sameDrawingAs(other, cads), null, "same mark names, different counts: another building");

const line = (id: string, q: number) => ({ id, description: id, category: "", dim: "volume" as const, unit: "م³", quantity: q, sources: ["cad" as const], confidence: "high" as const, evidence: "", checks: [] as string[], selected: true });
const per = [
  { sheetId: "d", cands: [line("cadf-0-rc", 136.5), line("cadm-0-TB", 12.4)] },
  { sheetId: "p3", cands: [line("sch-footing-rc", 97.7), line("rcb-TB1", 11.5), line("sch-columns", 17.6)] },
  { sheetId: "w5", cands: [line("sch-footing-rc", 234.1), line("rcb-TB1", 20)] },
];
const n = dropCrossFileCopies([cad, same, other], per);
assert.equal(n, 2);
assert.deepEqual(per[1].cands.map((c) => c.id), ["sch-columns"], "footings and tie beams counted once from the DWG; columns (PDF only) stay");
assert.equal(per[2].cands.length, 2, "the other building keeps everything");
assert.ok(per[0].cands[0].checks.some((c) => c.includes("P-3")), "the DWG line names the PDF copy");
console.log("cross-file copies ok");
