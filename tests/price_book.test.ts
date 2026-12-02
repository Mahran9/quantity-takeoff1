import assert from "node:assert/strict";
import { coreName, keyOf, upsertPrice, emptyBook, applyBook, entriesFromItems } from "../src/utils/priceBook";
const it = (description: string, unit: string, unitPrice: number, quantity = 10): any => ({ id: description, description, unit, unitPrice, quantity, totalPrice: 0 });
assert.equal(keyOf("أعمدة C1 (0.3×0.5×3.2)", "م³"), keyOf("أعمدة C2 (0.4×0.4×3)", "م³"));
assert.notEqual(keyOf("جدار بلوك 20سم خارجي", "م²"), keyOf("جدار بلوك 10سم خارجي", "م²"));
assert.notEqual(keyOf("أعمدة C1", "م³"), keyOf("أعمدة C1", "م²"));
assert.equal(coreName("حديد أعمدة IPE600 (24 عمود)"), "حديد أعمدة IPE600");
let b = upsertPrice(emptyBook(), "أعمدة C1 (0.3×0.5)", "م³", 2600, "2026-01-01");
b = upsertPrice(b, "أعمدة C2", "م³", 2700, "2026-02-01");
assert.equal(b.entries.length, 1);
assert.equal(b.entries[0].price, 2700);
assert.deepEqual(b.entries[0].history, [{ price: 2600, at: "2026-01-01" }]);
assert.equal(upsertPrice(b, "أعمدة", "م³", 2700), b);
const r = applyBook([it("أعمدة C5 (1×1)", "م³", 0), it("أعمدة C6", "م³", 2000), it("شيء آخر", "م²", 0)], b, "empty");
assert.equal(r.changed, 1); assert.equal(r.items[0].unitPrice, 2700); assert.equal(r.items[0].totalPrice, 27000); assert.equal(r.items[1].unitPrice, 2000);
assert.equal(applyBook(r.items, b, "all").changed, 1);
assert.equal(entriesFromItems(emptyBook(), [it("لياسة داخلية", "م²", 28), it("لياسة داخلية", "م²", 30), it("بلا سعر", "م²", 0)]).book.entries[0].price, 30);
console.log("PASS price_book");
import { groupOf, syncLabor, LABOR_CATEGORY } from "../src/utils/priceBook";
const g = (category: string, description: string, unit: string, quantity = 10, unitPrice = 0): any => ({ id: description + unit, category, description, unit, quantity, unitPrice, totalPrice: 0, reviewStatus: "approved" });
assert.equal(groupOf(g("أعمال خرسانية مسلحة وعادية", "قواعد خرسانية (لوحة 2)", "م³")), "concrete");
assert.equal(groupOf(g("أعمال الخرسانة", "خرسانة أعناق القواعد (24 عنق، تقدير)", "م³")), "concrete");
assert.equal(groupOf(g("أعمال الخرسانة", "حديد تسليح أعناق القواعد", "طن")), "rebar");
assert.equal(groupOf(g("أعمال الهياكل المعدنية والهناجر", "حديد أعمدة IPE600 (24 عمود)", "طن")), "frame");
assert.equal(groupOf(g("أعمال الهياكل المعدنية والهناجر", "حديد رفترات الجملونات IPE500", "طن")), "frame");
assert.equal(groupOf(g("أعمال الهياكل المعدنية والهناجر", "حديد مدادات ZZ200-2-20-60 (24 خط)", "طن")), "purlin");
assert.equal(groupOf(g("أعمال الهياكل المعدنية والهناجر", "تكسية السقف (الشنكو)", "م²")), "cladding");
assert.equal(groupOf(g("أعمال البناء", "جدران بلوك", "م²")), "masonry");
const book: any = { entries: [], autoFill: true, rates: { concrete: 900, rebar: 3200, frame: 5000, purlin: 5500, cladding: 45, laborBone: { price: 150, basis: "m3" }, laborSteel: { price: 700, basis: "ton" } } };
const items = [g("أعمال الخرسانة", "قواعد خرسانية", "م³", 20), g("أعمال الخرسانة", "خرسانة أعناق", "م³", 5, 800), g("أعمال الهياكل المعدنية والهناجر", "حديد أعمدة IPE600", "طن", 23), g("أعمال الهياكل المعدنية والهناجر", "حديد مدادات ZZ200", "طن", 9.5), g("أعمال الهياكل المعدنية والهناجر", "تكسية السقف", "م²", 2000)];
const ap = applyBook(items, book, "all");
assert.deepEqual(ap.items.map((i: any) => i.unitPrice), [900, 900, 5000, 5500, 45]);
assert.equal(applyBook(items, book, "empty").items[1].unitPrice, 800);
const sl = syncLabor(ap.items, book, "s1");
const bone = sl.items.find((i: any) => i.id === "auto-labor-bone")!, st = sl.items.find((i: any) => i.id === "auto-labor-steel")!;
assert.equal(bone.quantity, 25); assert.equal(bone.totalPrice, 3750); assert.equal(bone.category, LABOR_CATEGORY);
assert.equal(st.quantity, 32.5); assert.equal(st.totalPrice, 22750);
assert.equal(syncLabor(sl.items, book, "s1").changed, false);
assert.equal(syncLabor(sl.items, { ...book, rates: {} }, "s1").items.length, 5);
console.log("PASS price_book groups");

// masonry: block walls are one m² group
{
  const blk = { id: "b", category: "أعمال المباني والبلوك", description: "جدران بلوك (صافي)", unit: "م²", quantity: 100, unitPrice: 0 } as any;
  assert.equal(groupOf(blk), "masonry");
  const r = applyBook([blk], { entries: [], autoFill: true, rates: { masonry: 55 } } as any, "all");
  assert.equal(r.items[0].unitPrice, 55);
  const ins = { ...blk, id: "i", description: "جدران طابوق معزول (صافي)" };
  assert.equal(groupOf(ins), "masonryInsulated");
  const r2 = applyBook([blk, ins], { entries: [], autoFill: true, rates: { masonry: 55, masonryInsulated: 80 } } as any, "all");
  assert.equal(r2.items[0].unitPrice, 55); assert.equal(r2.items[1].unitPrice, 80);
  console.log("PASS masonry group");
}

// masonry labour line follows block area (regular + insulated)
{
  const mk = (id: string, d: string, q: number) => ({ id, category: "أعمال المباني والبلوك", description: d, unit: "م²", quantity: q, unitPrice: 0, reviewStatus: "approved" }) as any;
  const book = { entries: [], autoFill: true, rates: { laborMasonry: { price: 12, basis: "m2" } } } as any;
  const r = syncLabor([mk("a", "جدران بلوك عادي", 100), mk("b", "جدران طابوق معزول", 50)], book, "s1");
  const l = r.items.find((i: any) => i.id === "auto-labor-masonry") as any;
  assert.equal(l.quantity, 150); assert.equal(l.totalPrice, 1800);
  console.log("PASS masonry labour");
}
