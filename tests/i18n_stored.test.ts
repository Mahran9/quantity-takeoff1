/**
 * 8.81: text the app wrote while it was in Arabic (a drawing's warnings and scale note, its groups, an item's
 * description and formula) is shown in English when the app is in English; text the person typed stays as written.
 * A PDF page with no readable scale starts from the scale the other pages of the same file agree on.
 */
import { strict as assert } from "node:assert";
import { setLangForTests, t, td } from "../src/i18n";
import { siblingScale } from "../src/components/PdfVectorModal";
import { BlueprintSheet } from "../src/types";

setLangForTests("ar");
const stored = {
  dup: t("تم تجاهل {0} عنصراً مكرراً (خطوط مرسومة فوق بعضها) حتى لا تُحسب الكمية مرتين.", [311]),
  scale: t("تعذر تحديد المقياس تلقائياً. أدخله يدوياً أو عاير بقياس بُعد معروف."),
  group: t("لون #{0} · سُمك {1} مم{2}{3}", ["FF7F7F", 0.25, "", ""]),
  nested: t("توريد وصب خرسانة مسلحة للقواعد — {0} ({1} قاعدة)", [t("مخطط القواعد {0}", [1]), 1]),
  page: t("{0} (صفحة {1})", ["Steel work", 1]),
};
assert.equal(td(stored.dup), stored.dup, "Arabic mode shows the stored text as it is");

setLangForTests("en");
assert.equal(td(stored.dup), "311 duplicate elements (lines drawn on top of each other) were ignored so the quantity is not counted twice.");
assert.ok(/^The scale could not be found automatically/.test(td(stored.scale)));
assert.equal(td(stored.group), "Colour #FF7F7F · weight 0.25 mm");
assert.equal(td(stored.nested), "Supply and cast reinforced concrete for footings — Footing plan 1 (1 footing)", "inner values and the singular too");
assert.equal(td(stored.page), "Steel work (page 1)");
for (const own of ["نص كتبه المستخدم بنفسه", "3 من 4", "بلوك الدور الأرضي"]) assert.equal(td(own), own, `typed text stays: ${own}`);
setLangForTests("ar");

// A page with no scale of its own takes the scale two or more pages of the same file agree on.
const page = (id: string, den?: number, fileName = "Steel work.pdf") =>
  ({ id, fileType: "pdf", fileName, pdfVector: den ? { detectedDenominator: den, scaleConfidence: "high", pageRotate: 0, groups: [], warnings: [] } : { scaleConfidence: "low", groups: [], warnings: [] } }) as unknown as BlueprintSheet;
const p1 = page("p1");
assert.deepEqual(siblingScale(p1, [p1, page("p2", 229.7), page("p3", 229.8), page("p4", 229.7), page("p5", 18.8)]), { den: 229.7, pages: 3 });
assert.equal(siblingScale(p1, [p1, page("p2", 229.7)]), undefined, "one other page is not enough");
assert.equal(siblingScale(p1, [p1, page("x", 50, "other.pdf"), page("y", 50, "other.pdf")]), undefined, "another file says nothing");

console.log("stored Arabic text shown in English; sibling scale ok");
