/**
 * 8.86: what the on-device assistant reads — totals the app computes (the model never adds numbers), the items a question
 * is about (Arabic or English words, synonyms, marks), and a block small enough for the model.
 */
import { strict as assert } from "node:assert";
import { contextFor, foldText, projectFacts, relevantItems, systemPrompt } from "../src/utils/assistantContext";
import { setLangForTests } from "../src/i18n";

const item = (id: string, description: string, category: string, quantity: number, unit: string, extra: any = {}): any => ({
  id, sheetId: "s1", itemCode: id, description, category, quantity, unit, unitPrice: 0, totalPrice: 0, location: "", count: 1, reviewStatus: "extracted", ...extra,
});
const project: any = {
  metadata: { projectName: "فيلا", projectCode: "PRJ-1", clientName: "عميل", currencySymbol: "ر.س", taxRate: 15 },
  sheets: [{ id: "s1", code: "PDF-01", title: "مخطط القواعد", discipline: "إنشائي", fileType: "pdf" }],
  items: [
    item("RC-01", "قواعد خرسانية (لوحة 3)", "أعمال خرسانية مسلحة وعادية", 97.69, "م³", { reviewStatus: "approved", unitPrice: 280, totalPrice: 27353.2, sourceEvidence: "جدول القواعد × العلامات F1–F20" }),
    item("RC-02", "خرسانة عادية (نظافة) تحت القواعد", "أعمال خرسانية مسلحة وعادية", 17.7, "م³"),
    item("RC-03", "توريد وصب خرسانة مسلحة للأعمدة C1، C2", "أعمال خرسانية مسلحة وعادية", 17.58, "م³", { reviewStatus: "needs_review" }),
    item("BL-01", "بلوك 20 سم", "أعمال المباني والبلوك", 1479, "م²", { unitPrice: 45, totalPrice: 66555 }),
    item("X-01", "بند مرفوض", "أعمال متنوعة أخرى", 5, "عدد", { reviewStatus: "rejected" }),
  ],
};

setLangForTests("ar");
assert.equal(foldText("الخرسانةُ أعمدة"), "الخرسانه اعمده");

// Totals per category and unit are computed by the app (rejected items left out), with approved vs all values.
const facts = projectFacts(project).join("\n");
assert.ok(facts.includes("أعمال خرسانية مسلحة وعادية | م³: 132.97"), facts);
assert.ok(facts.includes("البنود: 4 (معتمد 1، قيد المراجعة 3، مرفوض 1)"), facts);
assert.ok(facts.includes("كل البنود 93,908.2 ر.س، المعتمد فقط 27,353.2 ر.س"), facts);
assert.ok(facts.includes("بنود بلا سعر (2): RC-02، RC-03."), facts);
assert.ok(facts.includes("بنود لم تُعتمد بعد (3): RC-02، RC-03، BL-01."), facts);
assert.ok(facts.includes("لوحات بلا مقياس (1): PDF-01."), facts);

// The question's items: Arabic synonyms, English words and marks all find them.
const ids = (q: string) => relevantItems(q, project).map((i) => i.id);
assert.equal(ids("كم كمية القواعد؟")[0], "RC-01");
assert.ok(ids("how much footing concrete?").includes("RC-01"));
assert.equal(ids("ما كمية عمود C2؟")[0], "RC-03");
assert.ok(ids("ما البنود التي تحتاج مراجعة؟").includes("RC-03"));
assert.ok(ids("بنود بلا سعر").slice(0, 2).every((id) => ["RC-02", "RC-03"].includes(id)));
assert.ok(ids("الطابوق").includes("BL-01"), "طابوق ↔ بلوك");
// Nothing matched: still the largest items, so a general question has data.
assert.ok(ids("كيف حالك").length > 0);

// The block holds the rules' data and the item lines (code, quantity, state, source), and stays within its budget.
const ctx = contextFor("من أين جاءت كمية القواعد؟", project);
assert.ok(ctx.includes("[RC-01] | قواعد خرسانية (لوحة 3) | 97.69 م³ | معتمد"), ctx);
assert.ok(ctx.includes("المصدر: جدول القواعد"));
assert.ok(!ctx.includes("[X-01]"), "a word like «من» does not pull in every item");
const big = { ...project, items: Array.from({ length: 400 }, (_, i) => item(`B-${i}`, `قواعد رقم ${i} ${"و".repeat(80)}`, "أعمال خرسانية مسلحة وعادية", 1, "م³")) };
assert.ok(contextFor("قواعد", big).length <= 5200 + 200, "kept within the model's budget");
assert.ok(/لا تخترع/.test(systemPrompt()));

// English app: the block and the rules are in English.
setLangForTests("en");
assert.ok(/Answer ONLY from the project data/.test(systemPrompt()));
assert.ok(contextFor("footings", project).includes("Project data:"));
setLangForTests("ar");
console.log("assistant_context ok");

// Exact list questions are answered by the app itself, in full (the model shortened them).
import { directAnswer } from "../src/utils/assistantContext";
setLangForTests("ar");
const two = { ...project, sheets: [...project.sheets, { id: "s2", code: "PDF-02", title: "أعمدة", discipline: "إنشائي", fileType: "pdf" }] };
const da = directAnswer("أي اللوحات ليس لها مقياس؟", two)!;
assert.ok(da.includes("(2 من 2)") && da.includes("PDF-01") && da.includes("PDF-02"), da);
assert.ok(directAnswer("ما البنود التي ليس لها سعر؟", project)!.includes("[RC-02]"));
assert.ok(directAnswer("ما البنود التي تحتاج مراجعة؟", project)!.includes("(3 من 4)"));
assert.equal(directAnswer("من أين جاءت كمية القواعد؟", project), null, "open questions go to the model");
setLangForTests("en");
assert.ok(directAnswer("which sheets have no scale?", two)!.includes("PDF-02"));
setLangForTests("ar");
console.log("assistant_context direct ok");
