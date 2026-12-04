import assert from "node:assert/strict";
import { markHits } from "../src/utils/smartTakeoff";
import { candidatesToTakeoff, Candidate } from "../src/engine/candidate";

const tok = (text: string) => ({ text, x: 0, y: 0, w: 0.01, h: 0.01 });
const toks = ["C2", "c 2", "C21", "C2-A", "IPE 220", "IPE220", "IPE 2200", "C2.5", "B3"].map(tok);
assert.deepEqual(markHits(toks, ["C2"]).map((t) => t.text), ["C2", "c 2", "C2-A"]);
assert.deepEqual(markHits(toks, ["IPE220"]).map((t) => t.text), ["IPE 220", "IPE220"]);
assert.deepEqual(markHits(toks, []), []);

// Items keep the marks they were read from: explicit labels, else the per-mark counts.
const base: Candidate = { id: "x", description: "d", category: "c", dim: "count", unit: "عدد", quantity: 3, sources: ["pdf"], confidence: "medium", evidence: "", checks: [], selected: true };
const sh = { id: "s1", code: "S1", title: "t" };
const [a, b, c] = candidatesToTakeoff([
  { ...base, layer: "IPE220", marks: ["IPE220"] },
  { ...base, perMark: { C1: 2, C2: 5 } },
  base,
], sh, 0);
assert.deepEqual(a.sourceDetails, { layer: "IPE220", marks: ["IPE220"] });
assert.deepEqual(b.sourceDetails, { marks: ["C1", "C2"] });
assert.equal(c.sourceDetails, undefined);
console.log("mark_hits ok");
