/**
 * 8.79: in English the workmanship line kept growing (the home page and pricing totals never stopped changing): the
 * labour section's name was translated, so a labour line saved in Arabic was counted in the concrete it is priced from,
 * and every run added its own quantity again. The name is stored data now, recognised under both names.
 */
import { strict as assert } from "node:assert";
import { syncLabor, groupOf, isLaborItem, LABOR_CATEGORY } from "../src/utils/priceBook";
import { setLangForTests } from "../src/i18n";
import { TakeoffItem } from "../src/types";

const book: any = { entries: [], autoFill: true, rates: { laborBone: { price: 120, basis: "m3" } } };
const concrete = { id: "c1", category: "أعمال خرسانية مسلحة وعادية", description: "خرسانة مسلحة للقواعد", unit: "م³", quantity: 100, unitPrice: 285, reviewStatus: "approved" } as TakeoffItem;
const labour = (category: string, id = "auto-labor-bone") =>
  ({ id, category, description: "أجور شغل اليد - أعمال العظم (خرسانة وتسليح)", unit: "م³", quantity: 100, unitPrice: 120, reviewStatus: "approved" }) as TakeoffItem;

for (const lang of ["ar", "en"] as const) {
  setLangForTests(lang);
  assert.equal(LABOR_CATEGORY, "أعمال الأجور (شغل اليد)", "the stored name never changes with the app language");
  for (const cat of ["أعمال الأجور (شغل اليد)", "Labour works (workmanship)"]) {
    let items = [concrete, labour(cat)];
    for (let k = 0; k < 5; k++) items = syncLabor(items, book, "s1").items;
    const line = items.find((i) => i.id === "auto-labor-bone")!;
    assert.equal(line.quantity, 100, `${lang}/${cat}: the labour line follows the concrete, it does not grow`);
    assert.equal(line.category, LABOR_CATEGORY, "an English-named line is brought back to the stored name");
    assert.equal(syncLabor(items, book, "s1").changed, false, `${lang}: a second run changes nothing`);
  }
  // A manual workmanship line (LaborCard) is labour too, under either name, and never joins a price group.
  assert.ok(isLaborItem(labour("Labour works (workmanship)", "labor-1")));
  assert.equal(groupOf(labour("Labour works (workmanship)", "labor-1")), null);
  assert.equal(groupOf(concrete), "concrete");
}
setLangForTests("ar");
console.log("labour lines stable in both languages");
