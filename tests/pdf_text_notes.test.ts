/**
 * Field report (2026-12-02): plain-text PDFs ("Room A 4.00 x 5.00 m", "ارتفاع الدور 3.2 م", "سمك البلاطة 20 سم")
 * gave «لم أجد كميات». The text is there; it must become a room area, a storey height and a slab thickness.
 */
import { strict as assert } from "node:assert";
import { unmirrorArabicNumbers } from "../src/utils/pdfText";
import { readWrittenSizes } from "../src/engine/writtenSizes";
import { detectStructural } from "../src/engine/structuralNotes";

const sheet = (texts: string[], extra: any = {}) => ({ id: "s", code: "PDF-01", visualTokens: texts.map((text, i) => ({ id: `t${i}`, text, x: 0.1, y: 0.1 + i * 0.05, w: 0.2, h: 0.02, source: "pdf_text" })), ...extra }) as any;

// 1) Arabic text stored in reading order comes out of PDF.js with mirrored numbers; they are turned back.
const mirrored = ["غرفة أ 00.4 × 00.5 م", "ارتفاع الدور 2.3 م", "سمك البالطة 02 سم"];
const un = unmirrorArabicNumbers(mirrored);
assert.equal(un.fixed, true);
assert.deepEqual(un.texts, ["غرفة أ 4.00 × 5.00 م", "ارتفاع الدور 3.2 م", "سمك البالطة 20 سم"]);
// …but normal Arabic text (numbers ending in zero, no leading zeros) is left alone.
assert.equal(unmirrorArabicNumbers(["غرفة أ 4.00 × 5.00 م", "سمك البلاطة 20 سم"]).fixed, false);
assert.equal(unmirrorArabicNumbers(["F1 0.50"]).fixed, false, "Latin text is never touched");

// 2) Written room sizes become flagged area lines.
const en = readWrittenSizes(sheet(["Room A 4.00 x 5.00 m", "Dimensions: 4000mm", "Floor height 3.2m"]));
assert.equal(en.length, 1);
assert.equal(en[0].quantity, 20);
assert.equal(en[0].unit, "م²");
assert.equal(en[0].review, true);
const ar = readWrittenSizes(sheet(un.texts));
assert.equal(ar.length, 1);
assert.equal(ar[0].quantity, 20);
assert.equal(readWrittenSizes(sheet(["BEAM 30x60", "TILE 60x60"])).length, 0, "sizes without a room word are not rooms");
assert.equal(readWrittenSizes(sheet(["غرفة نوم 400×500 سم"]))[0].quantity, 20);

// 3) Storey height and slab thickness from notes — PDF text and CAD TEXT alike.
let d = detectStructural([sheet(un.texts)]);
assert.equal(d.storeyHeight, 3.2);
assert.equal(d.slabThickness, 0.2);
d = detectStructural([sheet(["Floor height 3.2m"])]);
assert.equal(d.storeyHeight, 3.2);
d = detectStructural([{ id: "c", code: "CAD-01", dxfData: { textNotes: ["ارتفاع الدور 3.2م", "سمك البلاطة 20سم"] } } as any]);
assert.equal(d.storeyHeight, 3.2);
assert.equal(d.slabThickness, 0.2);

console.log("PASS pdf_text_notes");
