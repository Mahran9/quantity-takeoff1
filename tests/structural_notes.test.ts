import assert from "node:assert";
import { detectStructural } from "../src/engine/structuralNotes";
const sh = (...t: string[]) => ({ code: "S-1", visualTokens: t.map((text) => ({ text })) }) as any;
let r = detectStructural([sh("GENERAL NOTES", "SLAB THK 200 mm", "x")]);
assert.equal(r.slabThickness, 0.2);
r = detectStructural([sh("T=20 cm", "+0.00", "+3.20", "+6.40")]);
assert.equal(r.slabThickness, 0.2); assert.equal(r.storeyHeight, 3.2);
r = detectStructural([sh("ارتفاع الدور 3.4 م", "سمك البلاطة 25 سم")]);
assert.equal(r.storeyHeight, 3.4); assert.equal(r.slabThickness, 0.25);
r = detectStructural([sh("nothing here")]);
assert.equal(r.storeyHeight, undefined); assert.equal(r.slabThickness, undefined);
console.log("PASS structural_notes");
{
  const r2 = detectStructural([sh("slab (fake drop beam) or depth =L/15"), sh("thick 200mm", "thick 200mm", "thick 150mm")]);
  assert.equal(r2.slabThickness, 0.2);
  assert.equal(detectStructural([sh("slab (fake drop beam) or depth =L/15")]).slabThickness, undefined);
  console.log("PASS structural_notes votes");
}
