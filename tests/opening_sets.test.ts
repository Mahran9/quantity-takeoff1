import assert from "node:assert";
import { readOpeningSets } from "../src/engine/openingSets";
// Synthetic schedule laid out like the real one: tag above-right of the label, quantity 0.07 below it.
const t = (text: string, x: number, y: number) => ({ id: text + x + y, text, x, y, w: 0, h: 0, source: "pdf_text" as const });
const grp = (letter: string, n: string, qty: string, y: number, x = 0.4) => [
  t("NO. OF SETS", x, y), t("SPECS:", x + 0.03, y), t(qty, x - 0.001, y + 0.068), t(letter, x + 0.043, y - 0.026), t(n, x + 0.038, y - 0.026),
];
const sheet = { code: "A-9", visualTokens: [...grp("D", "1", "8", 0.1), ...grp("D", "2", "48", 0.4), ...grp("D", "3", "16", 0.7), ...grp("W", "1", "48", 0.1, 0.1), t("METAL ROLLS UP SHUTTER DOOR", 0.43, 0.13)] } as any;
const r = readOpeningSets(sheet);
const q = Object.fromEntries(r.map((c) => [c.id, c.quantity]));
assert.deepEqual(q, { "sched-D1": 8, "sched-D2": 48, "sched-D3": 16, "sched-W1": 48 });
assert.equal(readOpeningSets({ code: "x", visualTokens: [t("hello", 0, 0)] } as any).length, 0);
console.log("PASS opening_sets");
