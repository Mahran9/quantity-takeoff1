/** 9.0 agents: the coordinator's routing, each agent's tools, the steel weight, quotation totals and next steps. */
import { strict as assert } from "node:assert";
import { AGENTS, AGENT_TOOLS, agentToolFor, nextTool, quoteTool, rebarKgPerM, routeAgent, steelTool, steelWeight } from "../src/utils/agents";
import type { BlueprintSheet, TakeoffItem } from "../src/types";

// every agent has a task, an instruction and tools that exist
assert.equal(AGENTS.length, 5);
for (const a of AGENTS) {
  assert.ok(a.name() && a.task() && a.instruction(), a.id);
  for (const t of a.tools) assert.ok(AGENT_TOOLS[t], `${a.id} → ${t}`);
}

// the coordinator sends each question to its specialist
assert.equal(routeAgent("كم طن حديد التسليح؟"), "steel");
assert.equal(routeAgent("ما إجمالي عرض السعر مع الضريبة؟"), "pricing");
assert.equal(routeAgent("هل في بنود مكررة؟"), "audit");
assert.equal(routeAgent("ما مقياس اللوحة المفتوحة؟"), "drawing");
assert.equal(routeAgent("مرحبا"), "coordinator");
assert.equal(agentToolFor("ماذا أفعل الآن؟", "coordinator"), "next");
assert.equal(agentToolFor("الإجمالي مع الضريبة", "pricing"), "quote");

// steel: 12 m × 10 bars of Ø16 (1.578 kg/m) + 5% waste
const w = steelWeight({ length: 12, count: 10, kgPerM: rebarKgPerM(16), wastePct: 5 });
assert.ok(Math.abs(w.netKg - 189.4) < 0.5);
assert.ok(Math.abs(w.grossTon - 0.1989) < 0.001);
assert.equal(steelWeight({ length: -1, count: 5, kgPerM: 2, wastePct: 0 }).netKg, 0);

const item = (id: string, desc: string, cat: string, q: number, unit: string, price = 0, st: TakeoffItem["reviewStatus"] = "needs_review"): TakeoffItem =>
  ({ id, sheetId: "s1", itemCode: id.toUpperCase(), description: desc, category: cat, location: "", count: 1, quantity: q, unit, unitPrice: price, totalPrice: q * price, reviewStatus: st } as TakeoffItem);
const meta = { projectName: "P", projectCode: "1", clientName: "", currencySymbol: "ر.س", taxRate: 15 } as any;
const items = [item("a", "حديد تسليح", "أعمال حديد التسليح", 2.5, "طن", 3000, "approved"), item("b", "خرسانة", "أعمال خرسانية مسلحة وعادية", 10, "م³", 300), item("c", "دهان", "أعمال الدهانات والديكورات", 50, "م²")];
const st = { project: { metadata: meta, sheets: [] as BlueprintSheet[], items } };
assert.ok(steelTool(st).text.includes("2.5"));
assert.ok(steelTool(st).audit, "a steel total always carries the audit card");
// 8.104: raw (every line as stored) and verified (lines the audit lets through) side by side, never one «total».
const qr = quoteTool(st);
const q = qr.text;
assert.ok(q.includes("10,500"), "raw subtotal 7500 + 3000");
assert.ok(q.includes("12,075"), "raw with 15% tax");
assert.ok(q.includes("7,500"), "verified: the approved, priced, sound line only");
assert.ok(q.includes("8,625"), "verified with 15% tax");
assert.equal(qr.audit?.raw.value, 10500);
assert.equal(qr.audit?.verified.value, 7500);

// next steps: with no drawing, open one; with a sheet and items, review what is pending
assert.ok(nextTool(st).text.length > 0);
const sheet = { id: "s1", code: "A-1", title: "T", fileType: "dxf", fileName: "a.dxf", dxfRawSummary: {}, measurementPins: [] } as unknown as BlueprintSheet;
const nx = nextTool({ project: { metadata: meta, sheets: [sheet], items } });
assert.ok(nx.text.split("\n").length >= 2);
console.log("agents ok");
