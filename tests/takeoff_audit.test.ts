/**
 * 8.104: the takeoff audit is checked in code before any total is shown or a quotation goes out. Raw and verified
 * totals, the checks (source and links, units and conversions, blockers and completeness, repeats, forgotten work,
 * number gaps), the top lines, the critical gate, and the silent routing of the one chat.
 */
import { strict as assert } from "node:assert";
import { auditTakeoff, auditCardText, criticalGateText, tonsOf } from "../src/utils/takeoffAudit";
import { routeAgent, agentToolFor, steelTool, quoteTool, wantsSteelCalculator, AGENT_TOOLS } from "../src/utils/agents";
import { checkTool, reviewTool } from "../src/utils/agentTools";
import type { BlueprintSheet, TakeoffItem } from "../src/types";

const item = (o: Partial<TakeoffItem> & { itemCode: string; description: string; unit: string; quantity: number }): TakeoffItem =>
  ({ id: o.itemCode, sheetId: "", category: "أعمال متنوعة أخرى", location: "", count: 1, unitPrice: 0, totalPrice: 0, reviewStatus: "approved", extractionSource: "manual_input", ...o } as TakeoffItem);

// A clean, priced, approved project: verified equals raw, no blockers.
const clean = [
  item({ itemCode: "1.1", description: "توريد وتصنيع الأعمدة الرئيسية IPE 350", category: "1. أعمال الهيكل الحديدي", unit: "طن", quantity: 30, unitPrice: 4200 }),
  item({ itemCode: "1.2", description: "توريد وتصنيع المدادات من التيوب", category: "1. أعمال الهيكل الحديدي", unit: "طن", quantity: 10, unitPrice: 4200 }),
  item({ itemCode: "1.3", description: "توريد وتصنيع التربيط والتكتيف", category: "1. أعمال الهيكل الحديدي", unit: "طن", quantity: 5, unitPrice: 4200 }),
  item({ itemCode: "1.4", description: "بليتات القواعد والجوايط والوصلات والمقويات", category: "1. أعمال الهيكل الحديدي", unit: "طن", quantity: 3, unitPrice: 4200 }),
  item({ itemCode: "1.5", description: "دهان الهيكل الحديدي", category: "1. أعمال الهيكل الحديدي", unit: "مقطوعية", quantity: 1, unitPrice: 10000 }),
];
const ok = auditTakeoff({ items: clean, taxRate: 15, currency: "ر.س" });
assert.equal(ok.critical, false);
assert.equal(ok.raw.steelTon, 48);
assert.equal(ok.verified.steelTon, 48, "nothing held back");
assert.equal(ok.raw.value, ok.verified.value);
assert.equal(ok.completeness, 100);
assert.equal(ok.top[0].item.itemCode, "1.1", "largest value first");
assert.equal(tonsOf({ unit: "كجم", quantity: 2500 }), 2.5);

// Each check, on purpose.
const bad = [
  ...clean,
  item({ itemCode: "1.7", description: "توريد وتصنيع الجمالونات IPE 400", category: "1. أعمال الهيكل الحديدي", unit: "طن", quantity: 3200, unitPrice: 4200 }), // kg written as tons
  item({ itemCode: "1.8", description: "حديد أعمدة الواجهات", category: "1. أعمال الهيكل الحديدي", unit: "م.ط", quantity: 120, unitPrice: 0, reviewStatus: "needs_review" }), // steel with no weight; numbering gap 1.6
  item({ itemCode: "6.1", description: "خرسانة مسلحة للقواعد", category: "6. الأعمال الخرسانية", unit: "م³", quantity: 100, unitPrice: 285 }),
  item({ itemCode: "6.2", description: "خرسانة مسلحة للقواعد", category: "6. الأعمال الخرسانية", unit: "م³", quantity: 100, unitPrice: 285 }), // repeat of 6.1
  item({ itemCode: "8.1", description: "بلوك معزول 20 سم", category: "8. أعمال البلوك", unit: "م²", quantity: 0, unitPrice: 55 }), // no quantity
  item({ itemCode: "9.1", description: "تمديدات", unit: "متر طولي", quantity: 5, unitPrice: 10 }), // unknown unit
  item({ itemCode: "9.2", description: "سور", unit: "م", quantity: 80000, unitPrice: 10 }), // millimetres as metres
  item({ itemCode: "9.3", description: "حديد مشكل", unit: "طن", quantity: 2, unitPrice: 4.2 }), // a kilogram price on a ton
];
const a = auditTakeoff({ items: bad, taxRate: 15, currency: "ر.س" });
const has = (re: RegExp, level?: string) => a.findings.some((f) => re.test(f.text) && (!level || f.level === level));
assert.ok(a.critical);
assert.ok(has(/كيلوجرامات كُتبت أطناناً/, "critical"), "kg as tons");
assert.ok(has(/بلا وزن محسوب بالطن/, "critical"), "steel with no weight");
assert.ok(has(/بنود بلا كمية/, "critical"), "no quantity");
assert.ok(has(/وحدة غير معروفة/, "critical"), "unknown unit");
assert.ok(has(/مليمترات حُسبت أمتاراً/, "critical"), "mm as m");
assert.ok(has(/سعر حديد غير منطقي/, "critical"), "price per kg on a ton");
assert.ok(has(/قد تكون محصورة مرتين/), "repeat");
assert.ok(has(/فجوات في ترقيم البنود: 1\.6/), "numbering gap");
assert.ok(has(/خرسانة النظافة/) && has(/عزل الأساسات/), "forgotten companions of concrete footings");
assert.ok(!has(/المدادات \(Purlins/), "purlins are there, not called missing");
assert.ok(has(/غير معتمدة/), "not approved");
assert.ok(a.completeness < 100);
assert.ok(a.raw.steelTon > 3200 && a.verified.steelTon === 48, "the 3 200 t line and the unweighted one stay out of the verified tons");
assert.equal(a.raw.concreteM3, 200);
assert.equal(a.verified.concreteM3, 100, "the repeat is counted once in the verified total");
assert.ok(a.verified.value < a.raw.value);
for (const id of ["1.7", "1.8", "8.1", "9.1", "9.2", "9.3"]) assert.ok(a.criticalIds.includes(id), `critical ${id}`);
const card = auditCardText(a);
assert.ok(/الخام/.test(card) && /المدقق القابل للاعتماد/.test(card) && /عوائق حرجة/.test(card));
assert.ok(criticalGateText(a), "a quotation with critical gaps asks first");
assert.equal(criticalGateText(ok), null, "a clean one goes out without asking");

// Source and links: a length measured on a sheet with no scale is critical; an open sheet with 0 measurements is said.
const sheet = { id: "s1", code: "A-1", title: "Plan", fileType: "pdf", fileName: "a.pdf", measurementPins: [], pdfVector: { scaleConfidence: "low", groups: [], warnings: [] } } as unknown as BlueprintSheet;
const empty = { ...sheet, id: "s2", code: "A-2" } as BlueprintSheet;
const pinned = item({ itemCode: "PIN-01", description: "جدار", unit: "م²", quantity: 40, unitPrice: 30, sheetId: "s1", extractionSource: "manual_pin", dimensionType: "area" });
const s = auditTakeoff({ items: [pinned], sheets: [sheet, empty], openSheetId: "s2" });
assert.ok(s.findings.some((f) => f.level === "critical" && /غير معايرة/.test(f.text)), "measured without a scale");
assert.ok(s.findings.some((f) => /فيها 0 قياسات/.test(f.text)), "open sheet with nothing on it");
assert.ok(s.findings.some((f) => /لوحات بلا قياسات ولا بنود/.test(f.text) && f.text.includes("A-2")), "sheet with no lines");
assert.equal(s.linked, 1);

// The chat: silent routing, every total with its card, the calculator on request, flagged lines never proposed for approval.
assert.equal(routeAgent("كم طن حديد في المشروع؟"), "steel");
assert.equal(routeAgent("هل نسيت بنوداً؟"), "audit");
assert.equal(agentToolFor("ما إجمالي الخرسانة؟", routeAgent("ما إجمالي الخرسانة؟")), "concrete");
assert.equal(agentToolFor("كم الإجمالي؟", routeAgent("كم الإجمالي؟")), "quote");
assert.ok(wantsSteelCalculator("احسب وزن حديد 16 مم"));
const st = { project: { metadata: { projectName: "P", projectCode: "1", clientName: "", currencySymbol: "ر.س", taxRate: 15 } as any, sheets: [] as BlueprintSheet[], items: bad } };
for (const r of [steelTool(st), quoteTool(st), AGENT_TOOLS.concrete.run(st), checkTool(st)]) assert.ok(r.audit, `${r.tool} carries the audit card`);
assert.ok(/الخام/.test(steelTool(st).text) && /المدقق/.test(steelTool(st).text));
const rv = reviewTool(st);
if (rv.action?.kind === "approve") for (const id of rv.action.ids) assert.ok(!a.criticalIds.includes(id), "no flagged line proposed for approval");

console.log("takeoff audit ok");
