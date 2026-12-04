/**
 * التسعير على الجدول الأساسي (8.86): takeoff lines are priced under the table's items (section, number, name), the table's
 * items with no line are listed with no quantity, 8.3 takes the block area, lines the table has no item for keep their
 * own section, and the exported quotation sheets are these same lines. Quantities here are made up.
 */
import { strict as assert } from "node:assert";
import * as XLSX from "xlsx";
import { STANDARD_ITEMS } from "../src/utils/standardTable";
import { addStandardTable, emptyBook, upsertPrice } from "../src/utils/priceBook";
import { tableCodeOf, pricingLines, usesStandardTable, isTableRow, lineFromTableRow } from "../src/utils/tablePricing";
import { buildQuotation } from "../src/utils/quotation";
import { buildBoqWorkbookBytes } from "../src/utils/boqExporter";
import { EMPTY_COMPANY_PROFILE, ProjectMetadata, TakeoffItem } from "../src/types";

const line = (id: string, description: string, category: string, unit: string, quantity: number, unitPrice = 0): TakeoffItem =>
  ({ id, sheetId: "s1", itemCode: "", description, category, dimensionType: "volume", location: "", count: 1, quantity, unit, unitPrice, totalPrice: quantity * unitPrice, extractionSource: "cad_geometry", reviewStatus: "approved" }) as TakeoffItem;

const items: TakeoffItem[] = [
  line("a", "خرسانة مسلحة للقواعد", "أعمال الخرسانة", "م³", 40),
  line("b", "خرسانة مسلحة للميدات", "أعمال الخرسانة", "م³", 22, 300),
  line("c", "خرسانة عادية نظافة تحت القواعد", "أعمال الخرسانة", "م³", 5),
  line("d", "حديد تسليح القواعد", "حديد التسليح", "طن", 3.2),
  line("e", "حديد أعمدة IPE 350 (12 عمود)", "الهياكل المعدنية", "طن", 8),
  line("f", "حديد رفترات الجملونات IPE 400 (6 إطار)", "الهياكل المعدنية", "طن", 11),
  line("g", "حديد مدادات Z200 (40 خط)", "الهياكل المعدنية", "طن", 4),
  line("h", "تكسية سقف (الشنكو)", "الهياكل المعدنية", "م²", 1500),
  line("i", "جدران طابوق معزول (صافي بعد خصم الفتحات 10٪)", "أعمال المباني", "م²", 600),
  line("j", "جدران بلوك عادي (صافي بعد خصم الفتحات 10٪)", "أعمال المباني", "م²", 250),
  line("k", "حجم الحفر", "أعمال الحفر والردم والأساسات", "م³", 900),
  line("l", "حجم الردم", "أعمال الحفر والردم والأساسات", "م³", 450),
  line("m", "لياسة داخلية للحوائط", "أعمال التشطيبات", "م²", 2000, 25),
  { ...line("n", "خرسانة مرفوضة", "أعمال الخرسانة", "م³", 99), reviewStatus: "rejected" },
];

// 1) Which table item each line is.
assert.deepEqual(items.slice(0, 12).map(tableCodeOf), ["6.2", "6.2", "6.1", "6.3", "1.1", "1.3", "1.4", "2.1", "8.1", "8.2", "5.1", "5.2"]);
assert.equal(tableCodeOf(items[12]), null, "plaster is not in the table");
assert.equal(tableCodeOf(line("y", "خرسانة القواعد المسلحة", "أعمال خرسانية مسلحة وعادية", "م³", 16.5)), "6.2", "a section named for both kinds is not blinding");
assert.equal(tableCodeOf(line("x", "أجور شغل اليد - أعمال العظم", "أعمال الأجور (شغل اليد)", "م³", 1)), null, "labour lines stay apart");

// 2) On by default when the takeoff has the table's items; the person's choice wins.
assert.equal(usesStandardTable({}, items), true);
assert.equal(usesStandardTable({ priceTable: "off" }, items), false);
assert.equal(usesStandardTable({}, [items[12]]), false, "a finishing-only project starts off");
assert.equal(usesStandardTable({ priceTable: "table" }, [items[12]]), true);
assert.equal(pricingLines(items, undefined, false), items, "off: the takeoff as it is");

// 3) The layout: every table item once, the takeoff's quantities under it, its price where the line had none.
let book = addStandardTable(emptyBook());
book = upsertPrice(book, STANDARD_ITEMS.find((m) => m.code === "6.2")!.name, "م³", 290);
const priced = pricingLines(items, book, true);
const q = buildQuotation(priced, 15);
const rows = q.sections.flatMap((s) => s.rows.map((r) => ({ ...r, section: s.title })));
for (const m of STANDARD_ITEMS) assert.ok(rows.some((r) => r.code === m.code), `table item ${m.code} is in the pricing`);
const concrete = rows.filter((r) => r.code === "6.2");
assert.deepEqual(concrete.map((r) => [r.quantity, r.unitPrice]).sort(), [[22, 300], [40, 290]], "the person's own line price is kept; the other takes the list's");
assert.equal(rows.find((r) => r.code === "6.1")!.quantity, 5);
assert.equal(rows.find((r) => r.code === "6.3")!.unitPrice, 3500);
assert.equal(rows.find((r) => r.code === "8.3")!.quantity, 850, "laying blocks = all block area");
assert.equal(rows.find((r) => r.code === "6.4")!.quantity, 0, "a table item the takeoff has no line for waits for its quantity");
assert.equal(rows.find((r) => r.code === "1.1")!.section, "1. أعمال الهيكل الحديدي");
assert.ok(rows.some((r) => r.description === "لياسة داخلية للحوائط" && r.section === "أعمال التشطيبات"), "a line the table has no item for keeps its section");
assert.ok(q.sections.findIndex((s) => s.title === "أعمال التشطيبات") > q.sections.findIndex((s) => s.title === "8. أعمال البلوك"), "after the table's sections");
assert.ok(!rows.some((r) => r.quantity === 99), "rejected lines never count");
assert.ok(priced.filter((i) => isTableRow(i.id)).every((i) => i.quantity === 0 || i.itemCode === "8.3"));
assert.equal(items[0].category, "أعمال الخرسانة", "the takeoff itself is not changed");

// 4) A quantity typed on a table row becomes a line of that item, and the row is no longer listed apart.
const typed = lineFromTableRow("6.4", 320, 180, book)!;
const again = pricingLines([...items, { ...typed, sheetId: "s1" }], book, true);
assert.equal(again.filter((i) => i.itemCode === "6.4").length, 1);
assert.equal(again.find((i) => i.itemCode === "6.4")!.quantity, 320);

// 5) Excel: the quotation sheets are the pricing lines (table numbers, missing items); the detail sheet keeps the takeoff.
const metadata = { projectName: "مستودع", projectCode: "T", clientName: "", consultantName: "", date: "2026-12-04", currencySymbol: "ر.س", taxRate: 15 } as ProjectMetadata;
const wb = XLSX.read(buildBoqWorkbookBytes(metadata, [{ id: "s1", code: "S1", title: "S1", discipline: "إنشائي" } as any], items, EMPTY_COMPANY_PROFILE, priced), { type: "array" });
const sheet = (n: string) => XLSX.utils.sheet_to_json<any[]>(wb.Sheets[n], { header: 1, blankrows: false });
const boq = sheet("جدول الكميات");
for (const m of STANDARD_ITEMS) assert.ok(boq.some((r) => r[0] === m.code), `item ${m.code} in the exported bill`);
assert.equal(boq.find((r) => r[0] === "إجمالي قيمة الأعمال")?.[5], q.subtotal, "the file's total is the pricing's");
const detail = sheet("تفاصيل الحصر");
assert.ok(detail.some((r) => r.includes("حديد أعمدة IPE 350 (12 عمود)")), "the detail sheet keeps the takeoff's own lines");

console.log("table_pricing: ok");
