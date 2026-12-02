import { strict as assert } from "node:assert";
import { buildQuotation, buildQuotationSheetData, sectionName, sectionNumber } from "../src/utils/quotation";
import { buildQuotationSheetSpec, defaultQuotationMeta } from "../src/utils/boqExporter";
import { EMPTY_COMPANY_PROFILE, ProjectMetadata, TakeoffItem } from "../src/types";

// A quotation typed or imported with numbered sections and items keeps its own order and numbers.
const mk = (code: string, category: string, description: string, unit: string, quantity: number, unitPrice: number): TakeoffItem => ({
  id: `i-${code}`, sheetId: "s", itemCode: code, description, category, location: "", count: 1,
  quantity, unit, unitPrice, totalPrice: quantity * unitPrice, reviewStatus: "approved",
});
const steel = "1. أعمال الهيكل الحديدي", earth = "5. أعمال الحفر والردم", conc = "6. الأعمال الخرسانية", block = "8. أعمال البلوك";
const items = [
  mk("6.2", conc, "خرسانة مسلحة", "م³", 100, 285),
  mk("5.1", earth, "حفر", "م³", 200, 20),
  mk("1.10", steel, "دهان الهيكل", "مقطوعية", 1, 10000),
  mk("1.2", steel, "أعمدة الواجهات", "طن", 12, 4200),
  mk("1.1", steel, "الأعمدة الرئيسية", "طن", 30, 4200),
  mk("8.1", block, "بلوك معزول", "م²", 50, 55),
  mk("6.1", conc, "خرسانة نظافة", "م³", 10, 250),
];

assert.equal(sectionNumber(steel), 1);
assert.equal(sectionNumber("أعمال خرسانية"), undefined);
assert.equal(sectionNumber("2026 مشروع"), undefined, "a year is not a section number");
assert.equal(sectionName(steel), "أعمال الهيكل الحديدي");

const q = buildQuotation(items, 15);
assert.deepEqual(q.sections.map((s) => s.title), [steel, earth, conc, block], "numbered sections keep their order (steel before excavation)");
assert.deepEqual(q.sections[0].rows.map((r) => r.code), ["1.1", "1.2", "1.10"], "1.10 comes after 1.2");
assert.deepEqual(q.sections[2].rows.map((r) => r.code), ["6.1", "6.2"]);

// Unnumbered items keep the running number.
const plain = buildQuotation([{ ...items[0], itemCode: "C1", category: "أعمال خرسانية" }], 15);
assert.equal(plain.sections[0].rows[0].code, undefined);

const md: ProjectMetadata = {
  projectName: "مستودعات", projectCode: "ABC-DMM-2026-12-01", clientName: "عميل", contractorName: "", consultantName: "",
  currency: "SAR", currencySymbol: "ر.س", date: "2026-12-01", taxRate: 15,
};
const meta = defaultQuotationMeta(md, EMPTY_COMPANY_PROFILE);
assert.equal(meta.number, "ABC-DMM-2026-12-01", "a full quotation reference is used as it is");
assert.equal(defaultQuotationMeta({ ...md, projectCode: "P-17" }, EMPTY_COMPANY_PROFILE).number, "QT-2026-P-17");

const spec = buildQuotationSheetSpec(md, EMPTY_COMPANY_PROFILE, items, meta, "عرض السعر");
const text = spec.rows.map((r) => r.map((c: any) => (c && typeof c === "object" ? c.v : c)));
const first = text.find((r) => r[0] === "1.1");
assert.ok(first && first[1] === "الأعمدة الرئيسية", "item number shown in the Excel sheet");
assert.ok(text.some((r) => r[0] === "الإجمالي الفرعي - أعمال الهيكل الحديدي"), "subtotal label without the section number");
const sumAt = text.findIndex((r) => r[0] === "الملخص المالي");
assert.ok(sumAt > 0, "financial summary present");
assert.deepEqual(text.slice(sumAt + 1, sumAt + 5).map((r) => r[0]), ["أعمال الهيكل الحديدي", "أعمال الحفر والردم", "الأعمال الخرسانية", "أعمال البلوك"]);
assert.equal(text[sumAt + 1][5], 30 * 4200 + 12 * 4200 + 10000);

const flat = buildQuotationSheetData(q, md, EMPTY_COMPANY_PROFILE, meta);
assert.ok(flat.rows.some((r) => r[0] === "1.10"));
console.log("quotation_numbered ok");
