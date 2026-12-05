import type { BlueprintSheet, ProjectMetadata, TakeoffItem } from "../types";
import { t, td, isEn } from "../i18n";
import { sheetScaleLabel } from "./sheetScale";

/**
 * What the on-device assistant is given to answer from. A small model is not reliable at arithmetic or at reading a
 * whole project, so the app does the sums itself (totals per category and unit, approved vs pending, value) and picks
 * the items the question is about; the model only reads, explains and suggests from these lines.
 */

export interface AssistantProject {
  metadata: ProjectMetadata;
  sheets: BlueprintSheet[];
  items: TakeoffItem[];
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const num = (v: number) => r2(v).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Arabic and English folded for matching: no diacritics or tatweel, one alef/ya/ta-marbuta form, lower case. */
export function foldText(s: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}.\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Words a quantity surveyor uses for one thing, in both languages (and the marks drawings use for it). */
const SYNONYMS: string[][] = [
  ["قاعده", "قواعد", "اساسات", "footing", "footings", "foundation", "f"],
  ["عمود", "اعمده", "عمدان", "column", "columns", "col", "c"],
  ["رقبه", "رقاب", "neck", "necks", "pedestal"],
  ["ميده", "ميدات", "شداد", "شدادات", "grade beam", "tie beam", "gb", "tb"],
  ["كمره", "كمرات", "جسر", "beam", "beams", "b", "db"],
  ["بلاطه", "سقف", "اسقف", "slab", "slabs", "roof"],
  ["نظافه", "عاديه", "blinding", "lean", "pc"],
  ["حديد", "تسليح", "rebar", "reinforcement", "steel"],
  ["هيكل", "معدني", "ايبيم", "steel structure", "ipe", "hea", "heb"],
  ["بلوك", "طابوق", "مباني", "جدار", "جدران", "block", "wall", "walls", "masonry"],
  ["لياسه", "بياض", "plaster"],
  ["دهان", "paint"],
  ["بلاط", "ارضيات", "tiles", "flooring"],
  ["حفر", "ردم", "excavation", "backfill"],
  ["عزل", "insulation", "waterproofing"],
  ["باب", "ابواب", "door", "doors"],
  ["شباك", "شبابيك", "window", "windows"],
  ["خرسانه", "concrete"],
  ["سعر", "اسعار", "تسعير", "قيمه", "تكلفه", "price", "cost", "value", "total"],
  ["مراجعه", "معتمد", "اعتماد", "review", "approved", "pending"],
];

/** Question words that say nothing about which item (they would match every line). */
const STOP = new Set(
  "من في على الى عن ما ماذا كم كيف اين لماذا هل هي هو هذا هذه التي الذي ذلك كل مع او ثم قد لا نعم جاءت جاء كميه كمية المشروع البنود بند بنود اعطني اريد ممكن what which how much many where why is are the a an of in on for to from and or with this that item items project quantity"
    .split(" ")
    .map(foldText),
);

function expand(words: string[]): Set<string> {
  const out = new Set(words);
  for (const w of words) for (const g of SYNONYMS) if (g.includes(w)) g.forEach((x) => out.add(x));
  return out;
}

const statusLabel = (s?: string) =>
  s === "approved" ? t("معتمد") : s === "rejected" ? t("مرفوض") : s === "needs_review" ? t("يحتاج مراجعة") : t("قيد المراجعة");

/** One item as one short line the model can quote: code, what, how much, state, price, sheet, where it came from. */
export function itemLine(i: TakeoffItem, sheets: BlueprintSheet[], currency: string): string {
  const sh = sheets.find((s) => s.id === i.sheetId);
  const parts = [
    `[${i.itemCode || i.id.slice(0, 8)}]`,
    (i.description || "").slice(0, 140),
    `${num(i.quantity)} ${td(i.unit)}`,
    statusLabel(i.reviewStatus),
  ];
  if (i.unitPrice > 0) parts.push(t("سعر الوحدة {0} {1}، الإجمالي {2}", [num(i.unitPrice), td(currency), num(i.totalPrice || i.unitPrice * i.quantity)]));
  if (sh) parts.push(t("لوحة {0}", [sh.code]));
  if (i.sourceEvidence) parts.push(t("المصدر: {0}", [i.sourceEvidence.slice(0, 160)]));
  return parts.join(" | ");
}

/** Totals the app computes itself, so the model never adds numbers. */
export function projectFacts(p: AssistantProject): string[] {
  const live = p.items.filter((i) => i.reviewStatus !== "rejected");
  const cur = td(p.metadata.currencySymbol);
  const approved = live.filter((i) => i.reviewStatus === "approved");
  const value = (xs: TakeoffItem[]) => xs.reduce((s, i) => s + (i.totalPrice || i.unitPrice * i.quantity || 0), 0);
  const lines = [
    t("المشروع: {0} ({1})، العميل: {2}", [p.metadata.projectName, p.metadata.projectCode, p.metadata.clientName || "—"]),
    t("اللوحات: {0}. البنود: {1} (معتمد {2}، قيد المراجعة {3}، مرفوض {4}).", [
      p.sheets.length, live.length, approved.length, live.length - approved.length, p.items.length - live.length,
    ]),
    t("القيمة قبل الضريبة: كل البنود {0} {1}، المعتمد فقط {2} {1}. الضريبة {3}%.", [num(value(live)), cur, num(value(approved)), p.metadata.taxRate]),
  ];
  // Ready-made lists: a small model filters lists wrongly (8.88 test: asked which sheets have no scale, it named the one
  // that has 1:92.4), so the app writes each list out and the model only quotes it.
  const codes = (xs: TakeoffItem[]) => xs.slice(0, 30).map((i) => i.itemCode || i.id.slice(0, 8)).join("، ") + (xs.length > 30 ? " …" : "");
  const unpricedItems = live.filter((i) => !(i.unitPrice > 0));
  lines.push(unpricedItems.length ? t("بنود بلا سعر ({0}): {1}.", [unpricedItems.length, codes(unpricedItems)]) : t("كل البنود لها سعر."));
  const pendingItems = live.filter((i) => i.reviewStatus !== "approved");
  if (live.length) lines.push(pendingItems.length ? t("بنود لم تُعتمد بعد ({0}): {1}.", [pendingItems.length, codes(pendingItems)]) : t("كل البنود معتمدة."));
  if (p.sheets.length) {
    const unscaled = p.sheets.filter((s) => sheetScaleLabel(s) === t("غير معاير")).map((s) => s.code);
    const scaled = p.sheets.filter((s) => sheetScaleLabel(s) !== t("غير معاير")).map((s) => `${s.code} (${sheetScaleLabel(s)})`);
    lines.push(unscaled.length ? t("لوحات بلا مقياس ({0}): {1}.", [unscaled.length, unscaled.join("، ")]) : t("كل اللوحات لها مقياس."));
    if (scaled.length) lines.push(t("لوحات لها مقياس ({0}): {1}.", [scaled.length, scaled.join("، ")]));
  }
  // Quantity per category and unit (the model should quote these instead of adding item lines).
  const byCat = new Map<string, number>();
  for (const i of live) {
    const k = `${td(i.category)} | ${td(i.unit)}`;
    byCat.set(k, (byCat.get(k) || 0) + i.quantity);
  }
  if (byCat.size) {
    lines.push(t("مجموع الكميات لكل تصنيف ووحدة (كل البنود غير المرفوضة):"));
    for (const [k, q] of [...byCat].sort((a, b) => b[1] - a[1]).slice(0, 14)) lines.push(`- ${k}: ${num(q)}`);
  }
  if (p.sheets.length) {
    lines.push(t("اللوحات:"));
    for (const s of p.sheets.slice(0, 20)) {
      const n = p.items.filter((i) => i.sheetId === s.id).length;
      lines.push(`- ${s.code}: ${(s.title || "").slice(0, 60)} | ${td(s.discipline)} | ${t("المقياس")} ${sheetScaleLabel(s)} | ${t("{0} بند", [n])}`);
    }
  }
  return lines;
}

/** Items the question is about: words (both languages, synonyms, marks like C2 / F1) matched in code, description, category, sheet. */
export function relevantItems(question: string, p: AssistantProject, k = 18): TakeoffItem[] {
  const q = foldText(question);
  const words = q.split(" ").filter((w) => (w.length >= 2 || /^\d$/.test(w)) && !STOP.has(w));
  const marks = (question.match(/\b[A-Za-z]{1,3}\d{1,3}[A-Za-z]?\b/g) || []).map((m) => m.toLowerCase());
  const terms = expand(words);
  const wantsReview = /مراجع|review|pending|معتمد|approved/.test(q);
  const wantsUnpriced = /بلا سعر|بدون سعر|غير مسعر|unpriced|no price/.test(q);
  // Rejected items are not part of the takeoff: left out unless the question is about them.
  const wantsRejected = /مرفوض|rejected/.test(q);
  const scored = p.items.filter((i) => wantsRejected || i.reviewStatus !== "rejected").map((i) => {
    const sh = p.sheets.find((s) => s.id === i.sheetId);
    const hay = foldText(`${i.itemCode} ${i.description} ${td(i.category)} ${i.category} ${sh?.code || ""} ${sh?.title || ""} ${i.location || ""}`);
    const tokens = new Set(hay.split(" "));
    let s = 0;
    for (const w of terms) if (w.length > 1 ? hay.includes(w) : tokens.has(w)) s += w.length > 3 ? 2 : 1;
    for (const m of marks) if (tokens.has(m) || hay.includes(m)) s += 4;
    if (wantsReview && i.reviewStatus !== "approved") s += 2;
    if (wantsUnpriced && !(i.unitPrice > 0)) s += 3;
    return { i, s };
  });
  const hits = scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.i);
  if (hits.length) return hits.slice(0, k);
  // Nothing matched: the largest items by value, then by quantity, so a general question still has something to read.
  return p.items.filter((i) => i.reviewStatus !== "rejected").sort((a, b) => (b.totalPrice || 0) - (a.totalPrice || 0) || b.quantity - a.quantity).slice(0, Math.min(k, 10));
}

/** Rules the model follows; written in the app's language so it answers in it. */
export function systemPrompt(): string {
  return isEn()
    ? [
        "You are the quantity-takeoff assistant inside the user's own app, running on their device.",
        "Answer ONLY from the project data below. Never invent quantities, prices or items.",
        "Copy numbers exactly as written in the data; do not add or multiply numbers yourself — the totals are already computed.",
        "Name the item codes in [brackets] you used. If the data does not hold the answer, say so plainly.",
        "The data also says what is open in the drawing viewer: the sheet, its scale, its measurements and whether each is already in the takeoff.",
        "You cannot change the project yourself. Changes happen only through the app's buttons the user presses (for example «Export quantities from drawing»). When something looks wrong (a sheet without a scale, a measurement not exported, a missing price, an item under review), say which button or step fixes it, briefly.",
        "Be direct: at most 4 short lines or bullets, numbers copied from the data, no introduction and no repeating the question.",
        "Answer in English.",
      ].join("\n")
    : [
        "أنت مساعد حصر الكميات داخل تطبيق المستخدم الخاص، وتعمل على جهازه.",
        "أجب فقط من بيانات المشروع أدناه. لا تخترع كميات أو أسعاراً أو بنوداً.",
        "انسخ الأرقام كما هي مكتوبة في البيانات، ولا تجمع أو تضرب أرقاماً بنفسك؛ المجاميع محسوبة مسبقاً.",
        "اذكر رموز البنود التي اعتمدت عليها بين [أقواس]. إذا لم تكن الإجابة في البيانات فقل ذلك بوضوح.",
        "البيانات تذكر أيضاً ما هو مفتوح في عارض المخططات: اللوحة ومقياسها وقياساتها وهل رُحّل كل قياس إلى الحصر.",
        "لا تعدّل المشروع بنفسك. التعديل يتم فقط بأزرار التطبيق التي يضغطها المستخدم (مثل «تصدير الكميات من المخطط»). إذا بدا شيء خاطئاً (لوحة بلا مقياس، قياس لم يُرحّل، بند بلا سعر، بند قيد المراجعة) فاذكر باختصار الزر أو الخطوة التي تصلحه.",
        "كن مباشراً: 4 أسطر قصيرة أو نقاط على الأكثر، بأرقام منسوخة من البيانات، بلا مقدمة ولا إعادة للسؤال.",
        "أجب بالعربية.",
      ].join("\n");
}

/** The data block for one question, kept within `budget` characters (the model reads about 4 000 tokens). */
export function contextFor(question: string, p: AssistantProject, budget = 5200, extra: string[] = []): string {
  const facts = [...projectFacts(p), ...(extra.length ? ["", ...extra] : [])];
  const items = relevantItems(question, p);
  const out: string[] = [t("بيانات المشروع:"), ...facts, "", t("البنود المتعلقة بالسؤال ({0} من {1}):", [items.length, p.items.length])];
  let size = out.join("\n").length;
  for (const i of items) {
    const line = itemLine(i, p.sheets, p.metadata.currencySymbol);
    if (size + line.length + 1 > budget) break;
    out.push(line);
    size += line.length + 1;
  }
  if (!p.items.length) out.push(t("لا بنود في المشروع بعد."));
  return out.join("\n");
}

/**
 * Questions whose answer is a list the app already holds exactly are answered by the app itself, at once and in full:
 * the small model shortened such lists (asked which sheets have no scale it named one of several, 8.88 test).
 * Returns null for anything else (the model answers that).
 */
export function directAnswer(question: string, p: AssistantProject): string | null {
  const q = foldText(question);
  const live = p.items.filter((i) => i.reviewStatus !== "rejected");
  const list = (xs: string[]) => xs.map((x) => `• ${x}`).join("\n");
  if (/(بلا|بدون|ليس لها|ليس له|غير) (مقياس|معاير)|no scale|without (a )?scale|unscaled|not calibrated/.test(q)) {
    const un = p.sheets.filter((s) => sheetScaleLabel(s) === t("غير معاير"));
    if (!p.sheets.length) return t("لا لوحات في المشروع بعد.");
    return un.length
      ? `${t("لوحات بلا مقياس ({0} من {1}):", [un.length, p.sheets.length])}\n${list(un.map((s) => `${s.code} — ${(s.title || "").slice(0, 60)}`))}\n${t("عايرها بقياس بُعد معروف قبل استعمال أدوات القياس عليها.")}`
      : t("كل اللوحات ({0}) لها مقياس.", [p.sheets.length]);
  }
  if (/(بلا|بدون|ليس لها|ليس له|غير) (سعر|مسعر)|no price|without (a )?price|unpriced/.test(q)) {
    const un = live.filter((i) => !(i.unitPrice > 0));
    if (!live.length) return t("لا بنود في المشروع بعد.");
    return un.length
      ? `${t("بنود بلا سعر ({0} من {1}):", [un.length, live.length])}\n${list(un.slice(0, 40).map((i) => `[${i.itemCode}] ${(i.description || "").slice(0, 70)} — ${num(i.quantity)} ${td(i.unit)}`))}${un.length > 40 ? "\n…" : ""}`
      : t("كل البنود ({0}) لها سعر.", [live.length]);
  }
  if (/(تحتاج|يحتاج|بحاجه|قيد) (ل)?مراجعه|لم (تعتمد|يعتمد)|غير معتمد|need(s)? review|not approved|pending/.test(q)) {
    const un = live.filter((i) => i.reviewStatus !== "approved");
    if (!live.length) return t("لا بنود في المشروع بعد.");
    return un.length
      ? `${t("بنود لم تُعتمد بعد ({0} من {1}):", [un.length, live.length])}\n${list(un.slice(0, 40).map((i) => `[${i.itemCode}] ${(i.description || "").slice(0, 70)} — ${statusLabel(i.reviewStatus)}`))}${un.length > 40 ? "\n…" : ""}`
      : t("كل البنود ({0}) معتمدة.", [live.length]);
  }
  return null;
}
