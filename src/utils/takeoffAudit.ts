/**
 * The takeoff audit: checked in code, before anything is summed for the person or sent to the model. A total is only
 * as good as the lines under it, so every summary says two numbers:
 *  - the raw total: every line that is not rejected, added up as stored;
 *  - the verified total: only lines that pass every check below (approved, a quantity above zero, a consistent unit,
 *    a price when money is summed, linked to a calibrated sheet when measured, not a likely repeat).
 * The checks: source and link to the drawings, units and conversions (millimetres taken as metres, kilograms as tons),
 * lines that block approval (no weight in tons, no quantity, no price, not approved) with the share of complete data,
 * repeats, work that is usually forgotten (purlins, bracing, base plates and anchor bolts, connections, flashing,
 * painting, blinding, formwork, openings…), sheets with no lines, gaps in the item numbers, and the five lines that
 * weigh most on the total. Pure and deterministic: the same project gives the same card, with or without a model.
 */
import type { BlueprintSheet, TakeoffItem } from "../types";
import { t, td, isEn } from "../i18n";
import { applyBook, coreName, isLaborItem, type PriceBook } from "./priceBook";
import { hasFile, isCalibrated, looksUnscaled, scaleStatus } from "./viewerSheet";
import { planSheetExport, unitAdvice } from "./drawingTakeoff";

/** List separator in the app language (the Arabic comma, or «, »). */
const SEP = () => (isEn() ? ", " : "، "); // i18n-keep

export type AuditLevel = "critical" | "warning" | "info";
export type AuditCheck = "source" | "units" | "blockers" | "duplicates" | "missing" | "sequence";

export interface AuditFinding {
  level: AuditLevel;
  check: AuditCheck;
  text: string;
  /** The lines it is about (their ids), when it is about lines. */
  itemIds?: string[];
}

export interface AuditTotals {
  /** Tons of steel (lines in طن, and كجم ÷ 1000). */
  steelTon: number;
  /** Cubic metres of concrete. */
  concreteM3: number;
  /** Value before tax, and with the project's tax. */
  value: number;
  valueWithTax: number;
  /** Lines counted. */
  items: number;
}

export interface TakeoffAudit {
  raw: AuditTotals;
  verified: AuditTotals;
  /** Share of the four facts every line needs (quantity, unit, price, approval) that are there, 0–100. */
  completeness: number;
  findings: AuditFinding[];
  /** The five lines that weigh most on the total (by value, or by quantity where nothing is priced). */
  top: { item: TakeoffItem; value: number; share: number }[];
  /** The five heaviest steel lines, when there is steel. */
  topSteel: { item: TakeoffItem; ton: number; share: number }[];
  /** Lines that may not reach a quotation or an export without the person's explicit go-ahead. */
  criticalIds: string[];
  critical: boolean;
  /** Lines from a drawing measurement or reading, and lines typed or imported with no drawing behind them. */
  linked: number;
  unlinked: number;
  currency: string;
  taxRate: number;
}

export interface AuditInput {
  items: TakeoffItem[];
  sheets?: BlueprintSheet[];
  taxRate?: number;
  currency?: string;
  book?: PriceBook;
  /** The sheet open in the viewer: a sheet with no measurements is said plainly. */
  openSheetId?: string;
}

const STEEL_UNITS = ["طن", "كجم"];
/** Units a takeoff line may carry (stored Arabic values). */
const KNOWN_UNITS = new Set(["م", "م.ط", "م²", "م³", "طن", "كجم", "عدد", "نقطة", "مقطوعية", "لتر", "مجموعة", "طقم", "يوم", "شهر", "رحلة"]);
const DRAWING_SOURCES = new Set(["cad_geometry", "pdf_vector", "visual_search", "manual_pin", "ai_vision", "structural_model"]);

const r2 = (v: number) => Math.round(v * 100) / 100;
const n2 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const code = (i: TakeoffItem) => `[${i.itemCode || i.id.slice(0, 6)}]`;
const short = (i: TakeoffItem) => `${code(i)} ${td(i.description).slice(0, 48)}`;
const list = (xs: TakeoffItem[], n = 5) => xs.slice(0, n).map(short).join(SEP()) + (xs.length > n ? t(" … و{0} أخرى", [xs.length - n]) : "");

export const isSteelLine = (i: Pick<TakeoffItem, "unit" | "category" | "description">) =>
  STEEL_UNITS.includes((i.unit || "").trim()) || /حديد|تسليح|هياكل|معدن|steel|rebar|\b(IPE|HEA|HEB|UPN|SHS|RHS)\b/i.test(`${i.category} ${i.description}`);
export const isConcreteLine = (i: Pick<TakeoffItem, "unit" | "category" | "description">) =>
  (i.unit || "").trim() === "م³" && /خرسان|صبة|نظافة|concrete|blinding/i.test(`${i.category} ${i.description}`);
/** Tons in a line (0 when it is not in tons or kilograms). */
export const tonsOf = (i: Pick<TakeoffItem, "unit" | "quantity">) => {
  const u = (i.unit || "").trim(), q = Number(i.quantity) || 0;
  return u === "طن" ? q : u === "كجم" ? q / 1000 : 0;
};
const valueOf = (i: TakeoffItem) => r2((Number(i.quantity) || 0) * (Number(i.unitPrice) || 0));
const approved = (i: TakeoffItem) => i.reviewStatus === "approved" || !!i.isVerified;

/** Work that is usually forgotten when its main work is there: [when, what is missing, words that show it is there]. */
const COMPANIONS: { when: RegExp; name: () => string; has: RegExp }[] = [
  { when: /هيكل|هياكل|هنجر|هناجر|جملون|جمالون|IPE|HEA|HEB|rafter|portal|steel structure/i, name: () => t("المدادات (Purlins / Girts)"), has: /مداد|purlin|girt|\bZ\d|\bC\d{3}|ZZ\d/i },
  { when: /هيكل|هياكل|هنجر|هناجر|جملون|جمالون|IPE|HEA|HEB|rafter|portal|steel structure/i, name: () => t("التدعيم والتكتيف (Bracing)"), has: /تكتيف|تربيط|تدعيم|شداد|bracing|brace|sag rod|قضبان تعليق/i },
  { when: /هيكل|هياكل|هنجر|هناجر|جملون|جمالون|IPE|HEA|HEB|rafter|portal|steel structure|عمود حديد|أعمدة حديد/i, name: () => t("قواعد الأعمدة ومراسي التثبيت (Base Plates & Anchor Bolts)"), has: /بليت|base ?plate|جاويط|جوايط|انكر|anchor|مسمار تثبيت|bolt/i },
  { when: /هيكل|هياكل|هنجر|هناجر|جملون|جمالون|IPE|HEA|HEB|rafter|portal|steel structure/i, name: () => t("وصلات الربط (Gussets / Cleats / الوصلات والمقويات)"), has: /وصل|وصلات|مقوي|gusset|cleat|connection|splice/i },
  { when: /شينكو|شنكو|تكسي|ساندوتش|صاج|cladding|sheeting|roof sheet|هنجر|هناجر/i, name: () => t("الفلاشنج والمزاريب (Flashing / Gutters)"), has: /فلاش|flashing|مزراب|مزاريب|gutter|ridge|تاج/i },
  { when: /هيكل|هياكل|هنجر|هناجر|جملون|جمالون|IPE|HEA|HEB|حديد الهيكل|steel structure/i, name: () => t("الدهان أو الجلفنة للهيكل (Painting / Galvanizing)"), has: /دهان|جلفن|paint|galvan|coating/i },
  { when: /خرسانة مسلحة|قواعد|ميدات|أعمدة خرسان|reinforced concrete|footing/i, name: () => t("خرسانة النظافة تحت القواعد (Blinding)"), has: /نظافة|blinding|lean concrete|خرسانة عادية/i },
  { when: /خرسانة مسلحة|قواعد|ميدات|reinforced concrete|footing/i, name: () => t("حديد التسليح (Rebar)"), has: /تسليح|rebar|reinforcement/i },
  { when: /خرسانة مسلحة|قواعد|ميدات|reinforced concrete|footing/i, name: () => t("النجارة والشدات أو أعمال التنفيذ (Formwork)"), has: /نجار|شدات|شدة|formwork|shuttering|أعمال التنفيذ/i },
  { when: /قواعد|ميدات|رقاب|footing|grade beam|neck/i, name: () => t("عزل الأساسات (Foundation insulation)"), has: /عزل|بيتوم|bitum|insulat|waterproof/i },
  { when: /قواعد|ميدات|أساسات|footing|foundation/i, name: () => t("الحفر والردم (Excavation / Backfill)"), has: /حفر|ردم|excavat|backfill/i },
];

/** «1.3» → [1, 3]; codes that are not dotted numbers are left out of the sequence check. */
const codeParts = (c: string) => (/^\d+(\.\d+)+$/.test(c.trim()) ? c.trim().split(".").map(Number) : null);

export function auditTakeoff(input: AuditInput): TakeoffAudit {
  const sheets = input.sheets || [];
  const rate = Number(input.taxRate) || 0;
  const all = input.items.filter((i) => i.reviewStatus !== "rejected");
  const work = all.filter((i) => !isLaborItem(i));
  const findings: AuditFinding[] = [];
  const add = (level: AuditLevel, check: AuditCheck, text: string, xs?: TakeoffItem[]) => findings.push({ level, check, text, ...(xs?.length ? { itemIds: xs.map((i) => i.id) } : {}) });
  /** Lines that may not be counted in a verified total, with why. */
  const bad = new Map<string, Set<AuditLevel>>();
  const flag = (xs: TakeoffItem[], level: AuditLevel) => xs.forEach((i) => (bad.get(i.id) || bad.set(i.id, new Set()).get(i.id)!).add(level));
  const sheetOf = (i: TakeoffItem) => sheets.find((s) => s.id === i.sheetId);

  // 1) Source and link to the drawings.
  const linkedItems = work.filter((i) => DRAWING_SOURCES.has(i.extractionSource || "") && hasFile(sheetOf(i)));
  const unlinked = work.filter((i) => !linkedItems.includes(i));
  if (unlinked.length) add("info", "source", t("{0} بند مُدخل يدوياً أو مستورد أو بلا لوحة مرتبطة (لا قياس من المخطط خلفه): راجع مصدر كمياته.", [unlinked.length]), unlinked);
  const files = sheets.filter(hasFile);
  const unscaled = files.filter((s) => !isCalibrated(scaleStatus(s)));
  if (unscaled.length) add("warning", "source", t("لوحات بلا معايرة ({0}): {1}.", [unscaled.length, unscaled.map((s) => `${s.code}${looksUnscaled(s) ? t(" (منظور أو جدول)") : ""}`).slice(0, 8).join(SEP())]));
  // A length or area measured on a sheet that had no real scale is not a quantity.
  const measuredUnscaled = work.filter((i) => i.dimensionType !== "count" && (i.sourceDetails?.calibrated === false || (i.extractionSource === "manual_pin" && sheetOf(i) && !isCalibrated(scaleStatus(sheetOf(i)!)))));
  if (measuredUnscaled.length) { add("critical", "source", t("أطوال أو مساحات مقيسة على لوحة غير معايرة ({0}): {1}. أعد قياسها بعد المعايرة.", [measuredUnscaled.length, list(measuredUnscaled)]), measuredUnscaled); flag(measuredUnscaled, "critical"); }
  const open = input.openSheetId ? sheets.find((s) => s.id === input.openSheetId) : undefined;
  if (open && hasFile(open) && !(open.measurementPins || []).length && !work.some((i) => i.sheetId === open.id))
    add("warning", "source", t("اللوحة المفتوحة {0} فيها 0 قياسات ولا بنود مرتبطة بها.", [open.code]));

  // 2) Units and conversions.
  const unknownUnit = work.filter((i) => !KNOWN_UNITS.has((i.unit || "").trim()));
  if (unknownUnit.length) { add("critical", "units", t("وحدة غير معروفة أو فارغة ({0}): {1}.", [unknownUnit.length, unknownUnit.slice(0, 5).map((i) => `${code(i)} «${i.unit || "—"}»`).join(SEP())]), unknownUnit); flag(unknownUnit, "critical"); }
  const tonsAsKg = work.filter((i) => i.unit.trim() === "طن" && i.quantity > 500);
  if (tonsAsKg.length) { add("critical", "units", t("كمية بالطن كبيرة جداً لبند واحد (قد تكون كيلوجرامات كُتبت أطناناً): {0}.", [tonsAsKg.map((i) => `${code(i)} ${n2(i.quantity)} ${td("طن")}`).slice(0, 5).join(SEP())]), tonsAsKg); flag(tonsAsKg, "critical"); }
  const kgAsTons = work.filter((i) => i.unit.trim() === "كجم" && i.quantity > 0 && i.quantity < 1 && isSteelLine(i));
  if (kgAsTons.length) { add("warning", "units", t("وزن بالكيلوجرام أقل من 1 (قد يكون أطناناً كُتبت كيلوجرامات): {0}.", [list(kgAsTons)]), kgAsTons); flag(kgAsTons, "warning"); }
  const mmAsM = work.filter((i) => (["م", "م.ط"].includes(i.unit.trim()) && i.quantity > 50000) || (i.unit.trim() === "م²" && i.quantity > 500000) || (i.unit.trim() === "م³" && i.quantity > 100000));
  if (mmAsM.length) { add("critical", "units", t("قيمة شاذة الحجم (قد تكون مليمترات حُسبت أمتاراً): {0}.", [mmAsM.map((i) => `${code(i)} ${n2(i.quantity)} ${td(i.unit)}`).slice(0, 5).join(SEP())]), mmAsM); flag(mmAsM, "critical"); }
  // A jump against lines of the same kind: more than 50 times the median of its category and unit.
  const groups = new Map<string, TakeoffItem[]>();
  for (const i of work) if (i.quantity > 0) { const k = `${i.category}|${i.unit}`; groups.set(k, [...(groups.get(k) || []), i]); }
  const jumps: TakeoffItem[] = [];
  for (const g of groups.values()) {
    if (g.length < 4) continue;
    const qs = g.map((i) => i.quantity).sort((a, b) => a - b);
    const med = qs[Math.floor(qs.length / 2)];
    for (const i of g) if (med > 0 && i.quantity > 50 * med && !mmAsM.includes(i) && !tonsAsKg.includes(i)) jumps.push(i);
  }
  if (jumps.length) { add("warning", "units", t("قفزة شاذة مقابل بنود من نفس النوع (أكثر من 50 ضعف الوسيط): {0}.", [list(jumps)]), jumps); flag(jumps, "warning"); }
  const wrongUnit = work.map((i) => ({ i, exp: unitAdvice(i, input.book) })).filter((x) => x.exp);
  if (wrongUnit.length) { add("warning", "units", t("وحدات تخالف ما يُسعّر به هذا النوع ({0}): {1}.", [wrongUnit.length, wrongUnit.slice(0, 5).map((x) => `${code(x.i)} ${td(x.i.unit)} ← ${x.exp!.split(" / ").map(td).join(" / ")}`).join(SEP())]), wrongUnit.map((x) => x.i)); flag(wrongUnit.map((x) => x.i), "warning"); }
  // Prices out of scale: a ton of steel priced like a kilogram (or the other way), or far from the saved price.
  const steelPrice = work.filter((i) => i.unitPrice > 0 && ((i.unit.trim() === "طن" && (i.unitPrice < 300 || i.unitPrice > 60000)) || (i.unit.trim() === "كجم" && i.unitPrice > 60)));
  if (steelPrice.length) { add("critical", "units", t("سعر حديد غير منطقي للوحدة (سعر الكيلو مكان الطن أو العكس): {0}.", [steelPrice.map((i) => `${code(i)} ${n2(i.unitPrice)} / ${td(i.unit)}`).slice(0, 5).join(SEP())]), steelPrice); flag(steelPrice, "critical"); }
  if (input.book?.entries?.length) {
    const ref = new Map(input.book.entries.map((e) => [`${coreName(e.name).toLowerCase()}|${e.unit.trim()}`, e.price]));
    const far = work.filter((i) => {
      const p = ref.get(`${coreName(i.description).toLowerCase()}|${i.unit.trim()}`);
      return !!p && i.unitPrice > 0 && (i.unitPrice > p * 10 || i.unitPrice < p / 10);
    });
    if (far.length) { add("warning", "units", t("سعر بعيد جداً عن سعر قائمة الأسعار (عشرة أضعاف أو عُشر): {0}.", [list(far)]), far); flag(far, "warning"); }
  }

  // 3) Lines that block approval, and the share of complete data.
  const steel = work.filter(isSteelLine);
  const steelNoTon = steel.filter((i) => !STEEL_UNITS.includes(i.unit.trim()) && !/دهان|جلفن|paint|galvan|تركيب|erection|مقطوعية/i.test(i.description) && i.unit.trim() !== "مقطوعية");
  if (steelNoTon.length) { add("critical", "blockers", t("بنود حديد بلا وزن محسوب بالطن ({0}): {1}. لا تدخل في إجمالي الحديد.", [steelNoTon.length, list(steelNoTon)]), steelNoTon); flag(steelNoTon, "critical"); }
  const noQty = work.filter((i) => !(Number(i.quantity) > 0));
  if (noQty.length) { add("critical", "blockers", t("بنود بلا كمية ({0}): {1}.", [noQty.length, list(noQty)]), noQty); flag(noQty, "critical"); }
  const noPrice = work.filter((i) => !(Number(i.unitPrice) > 0));
  if (noPrice.length) add("warning", "blockers", t("بنود بلا سعر وحدة ({0}): {1}. لا تدخل في الإجمالي المدقق للقيمة.", [noPrice.length, list(noPrice)]), noPrice);
  const pending = work.filter((i) => !approved(i));
  if (pending.length) { add("warning", "blockers", t("بنود غير معتمدة ({0}): {1}.", [pending.length, list(pending)]), pending); flag(pending, "warning"); }
  const facts = work.length * 4;
  const have = work.reduce((a, i) => a + (i.quantity > 0 ? 1 : 0) + (KNOWN_UNITS.has(i.unit.trim()) ? 1 : 0) + (i.unitPrice > 0 ? 1 : 0) + (approved(i) ? 1 : 0), 0);
  const completeness = facts ? Math.round((have / facts) * 100) : 0;

  // 4) Repeats: the same item number twice, or the same work, unit and quantity twice.
  const byCode = new Map<string, TakeoffItem[]>();
  for (const i of work) if ((i.itemCode || "").trim()) byCode.set(i.itemCode.trim(), [...(byCode.get(i.itemCode.trim()) || []), i]);
  const sameCode = [...byCode.values()].filter((g) => g.length > 1);
  if (sameCode.length) add("warning", "duplicates", t("رقم بند مستعمل أكثر من مرة: {0}.", [sameCode.slice(0, 6).map((g) => `[${g[0].itemCode}] × ${g.length}`).join(SEP())]), sameCode.flat());
  const byWork = new Map<string, TakeoffItem[]>();
  for (const i of work) {
    if (!(i.quantity > 0)) continue;
    const k = `${coreName(i.description).toLowerCase()}|${i.unit.trim()}|${Math.round(i.quantity * 200) / 200}`;
    byWork.set(k, [...(byWork.get(k) || []), i]);
  }
  const twins = [...byWork.values()].filter((g) => g.length > 1);
  if (twins.length) { add("warning", "duplicates", t("بنود متطابقة في الوصف والوحدة والكمية (قد تكون محصورة مرتين): {0}.", [twins.slice(0, 5).map((g) => g.map(code).join(" = ")).join(SEP())]), twins.flat()); flag(twins.flatMap((g) => g.slice(1)), "warning"); }
  const flagged = work.filter((i) => (i.reviewFlags || []).some((f) => /مكرر|duplicate/i.test(f)) && !twins.flat().includes(i));
  if (flagged.length) add("info", "duplicates", t("بنود عليها ملاحظة تكرار من الترحيل: {0}.", [list(flagged)]), flagged);

  // 5) Work never taken off: sheets with no lines, measurements not posted, companions of the main work, number gaps.
  const empty = files.filter((s) => !work.some((i) => i.sheetId === s.id) && !(s.measurementPins || []).length);
  if (empty.length) add("warning", "missing", t("لوحات بلا قياسات ولا بنود مرتبطة ({0}): {1}.", [empty.length, empty.map((s) => s.code).slice(0, 10).join(SEP())]));
  let waiting = 0;
  const waitingOn: string[] = [];
  for (const s of files) {
    const n = planSheetExport(s, input.items, undefined, input.book).add.length;
    if (n) { waiting += n; waitingOn.push(`${s.code} (${n})`); }
  }
  if (waiting) add("warning", "missing", t("قياسات على المخطط لم يُنشأ لها بند في الحصر ({0}): {1}.", [waiting, waitingOn.slice(0, 6).join(SEP())]));
  const text = work.map((i) => `${i.category} ${i.description}`).join(" \n ");
  const forgotten = COMPANIONS.filter((c) => c.when.test(text) && !c.has.test(text)).map((c) => c.name());
  if (forgotten.length) add("warning", "missing", t("بنود مكمّلة تُنسى عادة ولم تُدرج: {0}.", [forgotten.join(SEP())]));
  const walls = work.filter((i) => i.unit.trim() === "م²" && /بلوك|طابوق|مباني|جدار|جدران|block|masonry|wall/i.test(`${i.category} ${i.description}`));
  const noOpenings = walls.filter((i) => !(Number(i.deduction) > 0) && !/فتح|خصم|opening|deduct/i.test(`${i.description} ${i.formula || ""} ${i.notes || ""}`));
  if (walls.length && noOpenings.length === walls.length) add("info", "missing", t("جدران البلوك بلا خصم للفتحات (أبواب ونوافذ) في {0} بند: تأكد من خصمها.", [walls.length]), noOpenings);
  const coded = work.map((i) => ({ i, p: codeParts(i.itemCode || "") })).filter((x) => x.p && x.p.length === 2) as { i: TakeoffItem; p: number[] }[];
  const bySec = new Map<number, number[]>();
  for (const { p } of coded) bySec.set(p[0], [...(bySec.get(p[0]) || []), p[1]]);
  const gaps: string[] = [];
  for (const [sec, ns] of [...bySec].sort((a, b) => a[0] - b[0])) {
    const set = new Set(ns);
    for (let k = 1; k < Math.max(...ns); k++) if (!set.has(k)) gaps.push(`${sec}.${k}`);
  }
  if (gaps.length) add("warning", "sequence", t("فجوات في ترقيم البنود: {0} غير موجودة.", [gaps.slice(0, 12).join(SEP()) + (gaps.length > 12 ? " …" : "")]));

  // Totals: raw (as stored) and verified (lines with no critical or warning finding, approved, with a quantity).
  const criticalIds = [...bad].filter(([, l]) => l.has("critical")).map(([id]) => id);
  const ok = (i: TakeoffItem) => approved(i) && i.quantity > 0 && !bad.has(i.id);
  const totals = (xs: TakeoffItem[], needPrice: boolean): AuditTotals => {
    const valued = needPrice ? xs.filter((i) => i.unitPrice > 0) : xs;
    const value = r2(valued.reduce((a, i) => a + valueOf(i), 0));
    return {
      steelTon: r2(xs.filter(isSteelLine).reduce((a, i) => a + tonsOf(i), 0) * 1000) / 1000,
      concreteM3: r2(xs.filter(isConcreteLine).reduce((a, i) => a + (Number(i.quantity) || 0), 0)),
      value,
      valueWithTax: r2(value * (1 + rate / 100)),
      items: xs.length,
    };
  };
  const raw = totals(all, false);
  const verifiedItems = all.filter((i) => ok(i) || (isLaborItem(i) && approved(i) && i.quantity > 0));
  const verified = totals(verifiedItems, true);
  const totalValue = raw.value || 1;
  const byValue = [...all].sort((a, b) => valueOf(b) - valueOf(a) || b.quantity - a.quantity).slice(0, 5);
  const top = byValue.map((item) => ({ item, value: valueOf(item), share: Math.round((valueOf(item) / totalValue) * 1000) / 10 }));
  const steelTotal = all.filter(isSteelLine).reduce((a, i) => a + tonsOf(i), 0) || 1;
  const topSteel = all.filter((i) => tonsOf(i) > 0).sort((a, b) => tonsOf(b) - tonsOf(a)).slice(0, 5).map((item) => ({ item, ton: tonsOf(item), share: Math.round((tonsOf(item) / steelTotal) * 1000) / 10 }));

  const order: AuditLevel[] = ["critical", "warning", "info"];
  findings.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level));
  return {
    raw, verified, completeness, findings, top, topSteel, criticalIds,
    critical: findings.some((f) => f.level === "critical"),
    linked: linkedItems.length, unlinked: unlinked.length,
    currency: td(input.currency || ""), taxRate: rate,
  };
}

/** Whether the price list would price some of the empty lines (the audit card offers it). */
export const fillableFromBook = (items: TakeoffItem[], book?: PriceBook) => (book ? applyBook(items, book, "empty").changed : 0);

export type AuditFocus = "steel" | "concrete" | "value" | "all";

/** The audit card as plain text (chat history, the model's context, a confirm dialog). */
export function auditCardText(a: TakeoffAudit, focus: AuditFocus = "all"): string {
  const lines: string[] = [t("بطاقة تدقيق الحصر")];
  const cur = a.currency;
  if (focus === "steel" || focus === "all") lines.push(t("الحديد: الخام {0} طن · المدقق القابل للاعتماد {1} طن", [n2(a.raw.steelTon), n2(a.verified.steelTon)]));
  if (focus === "concrete" || focus === "all") lines.push(t("الخرسانة: الخام {0} م³ · المدقق القابل للاعتماد {1} م³", [n2(a.raw.concreteM3), n2(a.verified.concreteM3)]));
  if (focus === "value" || focus === "all") lines.push(t("القيمة قبل الضريبة: الخام {0} {2} · المدقق القابل للاعتماد {1} {2}", [n2(a.raw.value), n2(a.verified.value), cur]));
  lines.push(t("اكتمال البيانات: {0}% · بنود من المخطط {1} · يدوية أو بلا لوحة {2}", [a.completeness, a.linked, a.unlinked]));
  const crit = a.findings.filter((f) => f.level === "critical"), warn = a.findings.filter((f) => f.level === "warning");
  if (crit.length) lines.push(t("عوائق حرجة ({0}):", [crit.length]), ...crit.map((f) => `• ${f.text}`));
  if (warn.length) lines.push(t("تنبيهات ({0}):", [warn.length]), ...warn.map((f) => `• ${f.text}`));
  if (!crit.length && !warn.length) lines.push(t("لا عوائق ولا تنبيهات: الإجمالي المدقق يساوي الخام."));
  return lines.join("\n");
}

/** The confirm text before a quotation or export goes out with critical gaps; null when there are none. */
export function criticalGateText(a: TakeoffAudit): string | null {
  if (!a.critical) return null;
  const crit = a.findings.filter((f) => f.level === "critical");
  return [
    t("تدقيق الحصر وجد نواقص حرجة ({0}):", [crit.length]),
    ...crit.slice(0, 6).map((f) => `• ${f.text}`),
    "",
    t("الإجمالي الخام {0} {2} مقابل المدقق القابل للاعتماد {1} {2}.", [n2(a.raw.value), n2(a.verified.value), a.currency]),
    t("المتابعة الآن تُخرج أرقاماً غير مكتملة. هل تريد المتابعة رغم ذلك؟"),
  ].join("\n");
}

/** Asks the person before a quotation or an export goes out with critical gaps; true to go on. */
export function confirmDespiteGaps(input: AuditInput): boolean {
  const msg = criticalGateText(auditTakeoff(input));
  return !msg || (typeof window !== "undefined" && window.confirm(msg));
}
