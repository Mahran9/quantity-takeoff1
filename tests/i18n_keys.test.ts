/**
 * English (8.69): every Arabic string shown through t() must have an English entry, with the same placeholders,
 * and Arabic output must stay exactly the Arabic text.
 */
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { EN } from "../src/i18n/en";
import { t, td, setLangForTests } from "../src/i18n";

const require = createRequire(import.meta.url);
const { keys } = require("../scripts/i18n-keys.cjs") as { keys: () => Map<string, string> };

const used = keys();
assert.ok(used.size > 1000, `expected the app's strings to be found, got ${used.size}`);

// 1) Every key used in the app has an English entry.
const missing = [...used].filter(([k]) => !(k in EN)).map(([k, where]) => `${where}  ${k}`);
assert.equal(missing.length, 0, `Arabic strings with no English entry (add them to src/i18n/en.ts):\n${missing.join("\n")}`);

// 2) Same placeholders in both languages; no Arabic letters left in English.
const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
const bad: string[] = [];
for (const [ar, en] of Object.entries(EN)) {
  if (ph(ar) !== ph(en)) bad.push(`placeholders differ: ${ar} → ${en}`);
  if (/[ء-ي]/.test(en)) bad.push(`Arabic letters in English text: ${ar} → ${en}`);
}
assert.equal(bad.length, 0, bad.join("\n"));

// 3) Stored values (work categories, disciplines, units) are translated where shown.
const types = readFileSync(new URL("../src/types.ts", import.meta.url), "utf8");
const unions = [...types.matchAll(/\|\s*"([^"]+)"/g)].map((m) => m[1]).filter((s) => /[؀-ۿ]/.test(s));
assert.ok(unions.length >= 20);
for (const u of [...unions, "م³", "م²", "م.ط", "م", "عدد", "طن", "كجم", "نقطة", "مقطوعية"]) assert.ok(u in EN, `no English for stored value “${u}”`);

// 4) Arabic stays byte-for-byte; English uses the dictionary and fills placeholders.
setLangForTests("ar");
assert.equal(t("حفظ"), "حفظ");
assert.equal(t("{0} بنود", [3]), "3 بنود");
assert.equal(t("نص غير مترجم {0}", ["x"]), "نص غير مترجم x");
assert.equal(td("أعمال خرسانية مسلحة وعادية"), "أعمال خرسانية مسلحة وعادية");
setLangForTests("en");
assert.equal(t("حفظ"), "Save");
assert.equal(t("{0} بنود", [3]), "3 items");
assert.equal(t("{0} من {1} مسعّر", [2, 5]), "2 of 5 priced");
assert.equal(td("أعمال خرسانية مسلحة وعادية"), EN["أعمال خرسانية مسلحة وعادية"]);
assert.equal(td("اسم مشروع كتبه المستخدم"), "اسم مشروع كتبه المستخدم", "user text is shown as written");
// a value holding a placeholder-looking text is not filled twice
assert.equal(t("{0} بنود", ["{1}"]), "{1} items");
assert.equal(t("{0} لوحة", [1]), "1 sheet", "a count of one takes the singular");
assert.equal(t("{0} لوحة", [11]), "11 sheets");
setLangForTests("ar");

console.log(`i18n ok: ${used.size} strings used, ${Object.keys(EN).length} English entries`);
