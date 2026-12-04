/**
 * الجدول الأساسي (8.73): its items and prices start in the price list (editable, with history), table items keep their own
 * price over a group price, lines added from it carry the section and number, and the Excel export writes the bill of
 * quantities in the quotation's layout in Arabic and English with the same numbers. Quantities here are made up.
 */
import { strict as assert } from "node:assert";
import * as XLSX from "xlsx";
import { installFakeBrowserStorage } from "./helpers/fakeIdb";
import { STANDARD_ITEMS, STANDARD_SECTIONS } from "../src/utils/standardTable";
import { loadBook, saveBook, addStandardTable, applyBook, itemFromEntry, upsertPrice, STANDARD_SEED } from "../src/utils/priceBook";
import { buildBoqWorkbookBytes } from "../src/utils/boqExporter";
import { EN } from "../src/i18n/en";
import { setLangForTests, td } from "../src/i18n";
import { EMPTY_COMPANY_PROFILE, ProjectMetadata, TakeoffItem } from "../src/types";

const ls = installFakeBrowserStorage();

// 1) A device with no price list gets the whole table, by section and number, and the group prices.
let book = loadBook();
assert.equal(book.entries.length, STANDARD_ITEMS.length);
assert.ok(book.seeded?.includes(STANDARD_SEED));
const steel = book.entries.find((e) => e.code === "1.3")!;
assert.deepEqual([steel.section, steel.unit, steel.price], ["1. أعمال الهيكل الحديدي", "طن", 4200]);
assert.equal(book.rates?.concrete, 285);
assert.equal(book.rates?.masonryInsulated, 55);
assert.ok(ls.get("qto_pricebook_v1"), "the seeded list is saved");

// 2) Prices stay editable; a deleted entry does not come back by itself; «استعادة» brings the table back.
book = upsertPrice(book, steel.name, steel.unit, 4500);
const edited = book.entries.find((e) => e.code === "1.3")!;
assert.equal(edited.price, 4500);
assert.equal(edited.history[0].price, 4200);
assert.equal(edited.section, "1. أعمال الهيكل الحديدي", "the section survives an edit");
book = { ...book, entries: book.entries.filter((e) => e.code !== "8.3") };
saveBook(book);
book = loadBook();
assert.equal(book.entries.length, STANDARD_ITEMS.length - 1, "a deleted entry stays deleted");
assert.equal(book.entries.find((e) => e.code === "1.3")!.price, 4500, "the person's price is kept on reload");
const restored = addStandardTable(book, true);
assert.equal(restored.entries.length, STANDARD_ITEMS.length);
assert.equal(restored.entries.find((e) => e.code === "1.3")!.price, 4200);
assert.equal(restored.entries.find((e) => e.code === "1.3")!.history[0].price, 4500);

// 3) An existing list keeps its own entries and group prices; the table is added beside them.
const mine = addStandardTable({ entries: [], autoFill: true, rates: { concrete: 300 } });
assert.equal(mine.rates?.concrete, 300, "a group price the person set is not replaced");
assert.equal(mine.rates?.rebar, 3500);

// 4) Lines from the table: section, number and price; a table item keeps its price over its group's.
const items: TakeoffItem[] = restored.entries
  .filter((e) => e.code)
  .map((e, i) => ({ ...itemFromEntry(e, i), sheetId: "s1", quantity: e.unit === "مقطوعية" ? 1 : 10 + i, reviewStatus: "approved" }) as TakeoffItem);
const blinding = items.find((i) => i.itemCode === "6.1")!;
assert.deepEqual([blinding.category, blinding.unit, blinding.unitPrice], ["6. الأعمال الخرسانية", "م³", 250]);
const priced = applyBook(items, restored, "all").items;
assert.equal(priced.find((i) => i.itemCode === "6.1")!.unitPrice, 250, "blinding is not given the concrete rate");
assert.equal(priced.find((i) => i.itemCode === "5.3")!.unitPrice, 55, "base course is not given the concrete rate");
assert.equal(priced.find((i) => i.itemCode === "2.2")!.unitPrice, 10, "roof insulation is not given the cladding rate");
assert.equal(priced.find((i) => i.itemCode === "8.3")!.unitPrice, 15, "block execution is not given the block rate");
assert.equal(priced.find((i) => i.itemCode === "6.2")!.unitPrice, 285);

// 4b) A name typed in English (8.81) prices an item written with it; the Arabic name stays the key.
const named = { ...restored, entries: restored.entries.map((e) => (e.code === "7.1" ? { ...e, nameEn: "Bitumen coating to foundations" } : e)) };
const enItem = applyBook([{ ...blinding, id: "x", itemCode: "", description: "Bitumen coating to foundations", unit: "م²", category: "", unitPrice: 0 } as TakeoffItem], named, "empty").items[0];
assert.equal(enItem.unitPrice, 10, "an item named with the English name takes the entry's price");

// 5) English names for every section and item; numbered section titles keep their number.
for (const s of STANDARD_SECTIONS) assert.ok(EN[s.name], `no English for section ${s.name}`);
for (const m of STANDARD_ITEMS) assert.ok(EN[m.name], `no English for item ${m.code}`);
setLangForTests("en");
assert.equal(td("1. أعمال الهيكل الحديدي"), "1. Steel structure works");
setLangForTests("ar");
assert.equal(td("1. أعمال الهيكل الحديدي"), "1. أعمال الهيكل الحديدي");

// 6) Excel: the bill of quantities in the quotation's layout, Arabic and English, same numbers.
const metadata = { projectName: "مستودع تجريبي", projectCode: "PRJ-T", clientName: "", consultantName: "", date: "2026-12-04", currencySymbol: "ر.س", taxRate: 15 } as ProjectMetadata;
const wb = XLSX.read(buildBoqWorkbookBytes(metadata, [{ id: "s1", code: "QUOTE", title: "QUOTE", discipline: "إنشائي" } as any], priced, EMPTY_COMPANY_PROFILE), { type: "array" });
assert.ok(wb.SheetNames.includes("جدول الكميات"), `sheets: ${wb.SheetNames}`);
assert.ok(wb.SheetNames.includes("Bill of Quantities"), `sheets: ${wb.SheetNames}`);
const rowsOf = (n: string) => XLSX.utils.sheet_to_json<any[]>(wb.Sheets[n], { header: 1, blankrows: false });
const ar = rowsOf("جدول الكميات"), en = rowsOf("Bill of Quantities");
const sum = Math.round(priced.reduce((a, i) => a + Math.round(i.quantity * i.unitPrice * 100) / 100, 0) * 100) / 100;
const total = (rows: any[][], label: string) => rows.find((r) => r[0] === label)?.[5];
assert.equal(total(ar, "إجمالي قيمة الأعمال"), sum);
assert.equal(total(en, "Total works value"), sum);
assert.equal(total(ar, "الإجمالي الكلي شامل الضريبة"), total(en, "Grand total incl. VAT"));
assert.ok(ar.some((r) => r[0] === "1. أعمال الهيكل الحديدي"), "numbered section bar");
assert.ok(en.some((r) => r[0] === "1. Steel structure works"), "English section bar");
assert.ok(ar.some((r) => r[0] === "1.10"), "the table's own item numbers");
assert.ok(en.some((r) => r[0] === "6.2" && /^Supply of reinforced concrete/.test(r[1])), "English item text");
assert.ok(ar.some((r) => r[0] === "الإجمالي الفرعي - الأعمال الخرسانية"), "section sub-total");
assert.ok(!ar.some((r) => r[0] === "التوقيع والختم" || r[3] === "التوقيع والختم"), "no signature box in the bill of quantities");
const sections = ar.filter((r) => /^\d+\. /.test(String(r[0])) && r.length === 1).map((r) => r[0]);
assert.deepEqual(sections.slice(0, 8), STANDARD_SECTIONS.map((s) => `${s.n}. ${s.name}`), "the table's section order");

console.log("standard table ok:", wb.SheetNames.join(" | "));
