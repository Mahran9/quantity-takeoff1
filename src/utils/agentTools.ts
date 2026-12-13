/**
 * The assistant's tools. A small on-device model cannot be trusted to read a drawing, add numbers or change a project,
 * so the app does each job itself and the assistant hands back the exact result: what is open in the viewer, the open
 * sheet's measurements, its layers, a check for missing scales and loose ends, and the export of the sheet's
 * measurements into the takeoff. Reading tools run at once; the export only runs when the person presses its button.
 * The same results feed the model's context, so its free answers quote real numbers. Works with no model at all.
 */
import type { BlueprintSheet } from "../types";
import { t, td } from "../i18n";
import { foldText, type AssistantProject } from "./assistantContext";
import { hasFile, isCalibrated, looksUnscaled, scaleStatus, scaleText, sheetStats } from "./viewerSheet";
import { planSheetExport, unitAdvice } from "./drawingTakeoff";
import { applyBook, isLaborItem, type PriceBook } from "./priceBook";
import { staleScale } from "./sheetScale";
import { auditTakeoff, type AuditFocus, type TakeoffAudit } from "./takeoffAudit";
import { answerFromModel, buildModel, finishLines, modelSummary, openingMark, openingSize, unmeasuredRooms, type FinishLine } from "../engine/buildingModel";

export interface AgentState {
  project: AssistantProject;
  /** The sheet open in the viewer (or the active one). */
  openSheetId?: string;
  /** The saved prices (price list and Mahran's table): pricing and unit checks read them. */
  book?: PriceBook;
}

export type ToolId = "viewer" | "measures" | "layers" | "check" | "export" | "pricing" | "review" | "model";

/**
 * A change the assistant proposes. It runs only when the person presses the button that names it exactly: export a
 * sheet's measurements, fill empty prices from the price list, or approve listed items (each one undo step).
 */
export type AgentAction =
  | { kind: "export"; sheetId: string; count: number }
  | { kind: "price"; count: number }
  | { kind: "approve"; ids: string[]; count: number }
  /** A steel weight from the steel agent's calculator, added as a takeoff line in tons. */
  | { kind: "steel"; description: string; tons: number; formula: string; count: 1 }
  /** Show a mark on the sheet where it is drawn (opens the viewer and highlights every copy). Changes nothing. */
  | { kind: "show"; sheetId: string; sheetCode: string; mark: string; count: number; /** Exact texts to highlight (unmeasured room names) instead of every copy of the mark. */ tokenIds?: string[] }
  /** Floors, ceilings and walls from the measured rooms, added as takeoff lines to review. */
  | { kind: "finishes"; lines: FinishLine[]; count: number }
  /** Door and window sizes the person typed («D1 = 0.9×2.1»), kept in the project to deduct openings from walls. */
  | { kind: "openingSizes"; sizes: Record<string, { w: number; h: number }>; count: number };

export interface ToolResult {
  tool: ToolId;
  text: string;
  /** A change the person can confirm with one press. */
  action?: AgentAction;
  /** The takeoff audit card shown under any answer that states a total (raw vs verified, blockers, top lines). */
  audit?: TakeoffAudit;
  auditFocus?: AuditFocus;
}

/** The deterministic audit of the open project (the same one every total is checked against). */
export const auditOf = (st: AgentState): TakeoffAudit =>
  auditTakeoff({ items: st.project.items, sheets: st.project.sheets, taxRate: st.project.metadata.taxRate, currency: st.project.metadata.currencySymbol, book: st.book, openSheetId: st.openSheetId });

const n2 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
/** Lists stay short: the first `n` lines, then how many more (the full list is in the viewer or the table). */
const cap = (lines: string[], n: number) => (lines.length > n ? [...lines.slice(0, n), t("… و{0} أخرى", [lines.length - n])] : lines);
const isDwg = (s: BlueprintSheet) => /\.dwg$/i.test(s.fileName || "");

export function openSheet(st: AgentState): BlueprintSheet | undefined {
  const files = st.project.sheets.filter(hasFile);
  return files.find((s) => s.id === st.openSheetId) || files[0];
}

function fileKind(s: BlueprintSheet): string {
  if (isDwg(s)) return t("DWG (حُوّل على الجهاز إلى رسم قابل للقياس)");
  if (s.fileType === "dxf") return "DXF";
  if (s.fileType === "pdf") return s.pdfPageNumber ? t("PDF، صفحة {0} من {1}", [s.pdfPageNumber, s.pdfTotalPages || "?"]) : "PDF";
  return t("صورة");
}

/** What is open in the viewer: file, sheet, scale and how it is known, layers, measurements and markups. */
export function viewerTool(st: AgentState): ToolResult {
  const s = openSheet(st);
  if (!s) return { tool: "viewer", text: t("لا مخطط مفتوح في المشروع. افتح ملف PDF أو DWG أو DXF من العارض.") };
  const ss = sheetStats(s);
  const files = st.project.sheets.filter(hasFile);
  const lines = [
    t("المفتوح الآن: اللوحة {0} — {1}", [s.code, td(s.title)]),
    t("الملف: {0} ({1})", [s.fileName, fileKind(s)]),
    t("المقياس: {0}", [scaleText(s)]) + (isCalibrated(ss.scale) ? "" : t(" — الأطوال والمساحات غير معتمدة حتى المعايرة")),
    t("القياسات على اللوحة: {0}، التعليقات: {1}", [ss.measurements, ss.annotations]),
    t("لوحات المشروع التي لها ملف: {0}", [files.length]),
  ];
  if (s.dxfLayers?.length) lines.push(t("الطبقات: {0}", [s.dxfLayers.length]));
  if (looksUnscaled(s)) lines.push(t("تنبيه: هذه الصفحة بلا مقياس واضح (منظور أو جدول)."));
  if (isDwg(s)) lines.push(t("ملف DWG يُقرأ على الجهاز بمحوّل تجريبي: إن بدت الطبقات أو الأطوال غريبة فاحفظه DXF من الأوتوكاد."));
  return { tool: "viewer", text: lines.join("\n") };
}

/** The open sheet's measurements, each with where it stands, and the totals per unit. */
export function measuresTool(st: AgentState): ToolResult {
  const s = openSheet(st);
  if (!s) return { tool: "measures", text: t("لا مخطط مفتوح.") };
  const pins = s.measurementPins || [];
  if (!pins.length) return { tool: "measures", text: t("لا قياسات على اللوحة {0} بعد. استعمل «مسافة» أو «مساحة» أو «عدّ» في شريط «قياس».", [s.code]) };
  const plan = planSheetExport(s, st.project.items, undefined, st.book);
  const state = (id: string) => (plan.already.some((p) => p.id === id) ? t("في الجدول") : plan.blocked.find((b) => b.pin.id === id)?.reason || t("جديد"));
  const byUnit = new Map<string, number>();
  for (const p of pins) byUnit.set(p.unit, (byUnit.get(p.unit) || 0) + (p.calculatedValue || 0));
  const lines = [
    t("قياسات اللوحة {0} ({1}) — المقياس: {2}", [s.code, pins.length, scaleText(s)]),
    ...cap(pins.map((p) => `• ${td(p.label)}: ${n2(p.calculatedValue)} ${td(p.unit)} — ${state(p.id)}`), 10),
    t("المجموع حسب الوحدة: {0}", [[...byUnit].map(([u, q]) => `${n2(q)} ${td(u)}`).join("، ")]),
  ];
  return { tool: "measures", text: lines.join("\n"), ...(plan.add.length ? { action: { kind: "export" as const, sheetId: s.id, count: plan.add.length } } : {}) };
}

/** The open sheet's layers (DWG / DXF), largest first. */
export function layersTool(st: AgentState): ToolResult {
  const s = openSheet(st);
  const L = s?.dxfLayers || [];
  if (!s || !L.length) return { tool: "layers", text: t("اللوحة المفتوحة بلا طبقات: الطبقات تظهر لملفات DWG وDXF فقط.") };
  const top = [...L].sort((a, b) => (b.entityCount || 0) - (a.entityCount || 0)).slice(0, 25);
  return {
    tool: "layers",
    text: [t("طبقات اللوحة {0} ({1}):", [s.code, L.length]), ...top.slice(0, 15).map((l) => `• ${l.name}: ${t("{0} عنصر", [l.entityCount])}${l.lineLength ? t("، أطوال {0}", [n2(l.lineLength)]) : ""}`), ...(L.length > 25 ? ["…"] : [])].join("\n"),
  };
}

/**
 * The takeoff audit (source and links, units, blockers, repeats, forgotten work, number gaps, top lines), as a card.
 * Every «check» goes through it, so a total is never shown without what stands behind it.
 */
export function checkTool(st: AgentState): ToolResult {
  const a = auditOf(st);
  const head = a.critical
    ? t("لا يمكن اعتماد الإجمالي بعد: توجد عوائق حرجة. الإجمالي المدقق يستبعد البنود المعلّمة.")
    : a.findings.some((x) => x.level === "warning") ? t("لا عوائق حرجة، مع تنبيهات تستحق المراجعة قبل الاعتماد.") : t("التدقيق سليم: لا عوائق ولا تنبيهات.");
  return { tool: "check", text: head, audit: a, auditFocus: "all" };
}

/** What the export would do on the open sheet; the action button runs it. */
export function exportTool(st: AgentState): ToolResult {
  const s = openSheet(st);
  if (!s) return { tool: "export", text: t("لا مخطط مفتوح.") };
  const plan = planSheetExport(s, st.project.items, undefined, st.book);
  const lines = [t("ترحيل قياسات اللوحة {0} (المقياس: {1}):", [s.code, scaleText(s)])];
  lines.push(plan.add.length ? t("جاهز للترحيل: {0} بند ({1}).", [plan.add.length, plan.byUnit.map((u) => `${n2(u.quantity)} ${td(u.unit)}`).join("، ")]) : t("لا قياسات جديدة للترحيل."));
  if (plan.already.length) lines.push(t("{0} في الجدول من قبل.", [plan.already.length]));
  if (plan.add.length && st.book) lines.push(t("مسعّر من قائمة الأسعار: {0} من {1}.", [plan.priced, plan.add.length]));
  if (plan.dupWarnings.length) lines.push(t("قد تكون مكررة: {0}.", [plan.dupWarnings.map((d) => td(d.item.description)).slice(0, 5).join("، ")]));
  for (const w of plan.unitWarnings.slice(0, 5)) lines.push(`⚠ ${td(w.item.description)}: ${t("الوحدة {0}، يُسعّر عادة بـ {1}", [td(w.item.unit), w.expected.split(" / ").map(td).join(" / ")])}`);
  if (plan.blocked.length) lines.push(t("{0} موقوفة: {1}.", [plan.blocked.length, [...new Set(plan.blocked.map((b) => b.reason))].join("، ")]));
  return { tool: "export", text: lines.join("\n"), ...(plan.add.length ? { action: { kind: "export" as const, sheetId: s.id, count: plan.add.length } } : {}) };
}

const live = (st: AgentState) => st.project.items.filter((i) => i.reviewStatus !== "rejected" && !isLaborItem(i));
const value = (xs: { unitPrice: number; quantity: number; totalPrice: number }[]) => xs.reduce((a, i) => a + (i.totalPrice || i.unitPrice * i.quantity || 0), 0);

/** Pricing: what is priced and its value, what is not, units that disagree with the price list; offers to fill empty prices. */
export function pricingTool(st: AgentState): ToolResult {
  const items = live(st);
  if (!items.length) return { tool: "pricing", text: t("لا بنود في الحصر بعد.") };
  const cur = td(st.project.metadata.currencySymbol);
  const priced = items.filter((i) => i.unitPrice > 0), un = items.filter((i) => !(i.unitPrice > 0));
  const a = auditOf(st);
  const lines = [
    t("التسعير: {0} من {1} بند مسعّر. القيمة الخام {2} {3} قبل الضريبة، والمدققة القابلة للاعتماد {4} {3}.", [priced.length, items.length, n2(value(priced)), cur, n2(a.verified.value)]),
  ];
  if (un.length) lines.push(t("بلا سعر ({0}): {1}", [un.length, un.slice(0, 6).map((i) => `[${i.itemCode}] ${td(i.description).slice(0, 30)}`).join("، ") + (un.length > 6 ? " …" : "")]));
  const warn = items.map((i) => ({ i, exp: unitAdvice(i, st.book) })).filter((x) => x.exp);
  for (const w of warn.slice(0, 5)) lines.push(`⚠ [${w.i.itemCode}] ${td(w.i.description).slice(0, 40)}: ${t("الوحدة {0}، يُسعّر عادة بـ {1}", [td(w.i.unit), w.exp!.split(" / ").map(td).join(" / ")])}`);
  if (warn.length) lines.push(t("راجع وحدات هذه البنود قبل اعتماد أسعارها: لا أغيّرها بنفسي."));
  const fill = st.book ? applyBook(st.project.items, st.book, "empty").changed : 0;
  if (fill) lines.push(t("{0} بند بلا سعر لها سعر في قائمة الأسعار.", [fill]));
  else if (un.length) lines.push(t("البنود التي بلا سعر ليس لها سعر في قائمة الأسعار: أضفه من «قائمة الأسعار» أو اكتبه في الجدول."));
  return { tool: "pricing", text: lines.join("\n"), audit: a, auditFocus: "value", ...(fill ? { action: { kind: "price" as const, count: fill } } : {}) };
}

/**
 * Quantity review: lines from the drawings that are safe to approve (measured on a calibrated sheet, quantity above
 * zero, unit fine, not approved yet) and the ones that need a look first, with why. Offers to approve the safe ones.
 */
export function reviewTool(st: AgentState): ToolResult {
  const items = live(st);
  if (!items.length) return { tool: "review", text: t("لا بنود في الحصر بعد.") };
  const sheetOf = (id: string) => st.project.sheets.find((s) => s.id === id);
  const issues: string[] = [];
  const safe: string[] = [];
  const seen = new Map<string, string>();
  for (const i of items) {
    if (i.reviewStatus === "approved" || i.isVerified) continue;
    const why: string[] = [];
    if (!(i.quantity > 0)) why.push(t("كمية صفر"));
    const exp = unitAdvice(i, st.book);
    if (exp) why.push(t("الوحدة {0}، يُسعّر عادة بـ {1}", [td(i.unit), exp.split(" / ").map(td).join(" / ")]));
    const sh = sheetOf(i.sheetId);
    if (i.extractionSource === "manual_pin" && sh && !isCalibrated(scaleStatus(sh)) && i.dimensionType !== "count") why.push(t("لوحته غير معايرة"));
    const key = `${i.sheetId}|${i.description}|${i.unit}|${i.quantity}`;
    if (seen.has(key)) why.push(t("مكرر مع [{0}]", [seen.get(key)!])); else seen.set(key, i.itemCode);
    if (why.length) issues.push(`[${i.itemCode}] ${td(i.description).slice(0, 40)}: ${why.join("، ")}`);
    else if (i.extractionSource === "manual_pin") safe.push(i.id);
  }
  // A line the audit holds back (unit in doubt, measured without a scale, steel not in tons…) is never proposed for approval.
  const audit = auditOf(st);
  const held = new Set(audit.criticalIds);
  for (let k = safe.length - 1; k >= 0; k--) if (held.has(safe[k])) safe.splice(k, 1);
  const pending = items.filter((i) => i.reviewStatus !== "approved" && !i.isVerified).length;
  const lines = [t("مراجعة الكميات: {0} بند لم يُعتمد بعد.", [pending])];
  if (issues.length) lines.push(t("تحتاج نظرة قبل الاعتماد ({0}):", [issues.length]), ...cap(issues.map((x) => `• ${x}`), 6));
  if (safe.length) lines.push(t("{0} بند مقاس من لوحات معايرة بلا ملاحظات: يمكن اعتمادها.", [safe.length]));
  if (!issues.length && !safe.length) lines.push(t("لا ملاحظات على البنود غير المعتمدة؛ راجعها من جدول الكميات."));
  return { tool: "review", text: lines.join("\n"), audit, auditFocus: "all", ...(safe.length ? { action: { kind: "approve" as const, ids: safe, count: safe.length } } : {}) };
}

export const TOOLS: { id: ToolId; label: () => string; run: (st: AgentState) => ToolResult }[] = [
  { id: "viewer", label: () => t("حالة العارض"), run: viewerTool },
  { id: "measures", label: () => t("لخّص قياسات المخطط"), run: measuresTool },
  { id: "check", label: () => t("افحص النواقص والمعايرة"), run: checkTool },
  { id: "export", label: () => t("رحّل القياسات إلى الحصر"), run: exportTool },
  { id: "review", label: () => t("راجع الكميات"), run: reviewTool },
  { id: "pricing", label: () => t("راجع التسعير"), run: pricingTool },
  { id: "layers", label: () => t("طبقات المخطط"), run: layersTool },
];

/**
 * The building model of the open project (sheets and what each is, the grid, the elements with their marks and
 * quantities): its summary, or the answer to a question about the building when one is given.
 */
export function modelTool(st: AgentState, question?: string): ToolResult {
  const model = buildModel(st.project.sheets, st.project.items);
  const answer = question ? answerFromModel(question, model) : null;
  return { tool: "model", text: answer || [t("نموذج المبنى:"), ...modelSummary(model)].join("\n") };
}

/** A question about the building itself — where a mark is, how many of an element, how long, the grid, the sheets. */
export function modelQuestion(question: string, st: AgentState): ToolResult | null {
  const q = foldText(question);
  // «D1 = 0.9×2.1، W2 = 1.2x1.5»: door and window sizes to keep (two presses, as any change).
  const given: Record<string, { w: number; h: number }> = {};
  for (const m of question.matchAll(/((?:D|W|SD|WD|DW|GD)[-\s]?\d{1,2})\s*[=:]\s*(\d+(?:[.,]\d+)?\s*[xX×*]\s*\d+(?:[.,]\d+)?)/gi)) {
    const mark = openingMark(m[1]), size = openingSize(m[2]);
    if (mark && size) given[mark] = size;
  }
  if (Object.keys(given).length) {
    const list = Object.entries(given).map(([k, v]) => `${k} ${v.w}×${v.h} م`).join(t("، "));
    return { tool: "model", text: t("مقاسات الفتحات: {0}. تُحفظ في المشروع وتُخصم من جدران الغرف المقاسة.", [list]), action: { kind: "openingSizes", sizes: given, count: Object.keys(given).length } };
  }
  const asks = /(اين|وين|كم عدد|كم طول|كم قاعده|كم عمود|كم ميده|عدد|طول|محاور|محور|شبكه|المبني|النموذج|عناصر|ما اللوحات|اللوحات|مساحه|مساحات|مسطح|مسطحات|منسوب|مناسيب|كم دور|غرف|غرفه|تشطيب|تشطيبات|ارضيات|بلاط|دهان|دهانات|اسقف)|finish|paint|ceiling|tiles?\b|where|how many|how long|grid|axes|building|model|which sheets|\barea|floors?\b|rooms?\b/.test(q)
    || /(?<![\w])[a-z]{1,3}\d{1,3}\*?(?![\w*])/i.test(question);
  if (!asks) return null;
  const model = buildModel(st.project.sheets, st.project.items, { openingSizes: st.project.metadata.openingSizes });
  const answer = answerFromModel(question, model);
  if (!answer) return null;
  if (/(تشطيب|تشطيبات|ارضيات|بلاط|دهان|دهانات|اسقف|سقف|لياسه|بياض)|finish|tiles?\b|paint|ceiling|flooring/.test(q)) {
    const lines = finishLines(model).lines;
    return { tool: "model", text: answer, ...(lines.length ? { action: { kind: "finishes" as const, lines, count: lines.length } } : {}) };
  }
  // Room areas: offer to show the rooms still to measure on their plan.
  if (/(مساحه|مساحات|مسطح|مسطحات)|\barea/.test(q) && /(غرف|غرفه|قياس|مقاس)|rooms?\b|measure/.test(q) || /(غير (ال)?مقاس|لم تقس|بلا مساحه)|unmeasured/.test(q)) {
    const left = unmeasuredRooms(model);
    const sheet = left ? st.project.sheets.find((s) => s.id === left.sheetId) : undefined;
    if (sheet && left) return { tool: "model", text: answer, action: { kind: "show", sheetId: sheet.id, sheetCode: sheet.code, mark: t("غرف بلا مساحة"), count: left.tokenIds.length, tokenIds: left.tokenIds } };
  }
  // A mark named in the question: offer to show it where it is drawn.
  const mark = /(?<![\w])([a-z]{1,3}\d{1,3}\*?)(?![\w*])/i.exec(question)?.[1]?.toUpperCase();
  const m = mark ? model.marks.find((x) => x.mark === mark) : undefined;
  const sheet = m?.plans.length ? st.project.sheets.find((s) => s.id === m.plans[0]) : undefined;
  const count = sheet ? (sheet.visualTokens || []).filter((x) => x.text.replace(/\s+/g, "").toUpperCase() === m!.mark).length : 0;
  return { tool: "model", text: answer, ...(sheet && count ? { action: { kind: "show" as const, sheetId: sheet.id, sheetCode: sheet.code, mark: m!.mark, count } } : {}) };
}

/** A question that one tool answers exactly, routed to it; null leaves it to the model. */
export function routeQuestion(question: string, st: AgentState): ToolResult | null {
  const q = foldText(question);
  if (/(رحل|ترحيل|صدر|تصدير)|export|post to/.test(q)) return exportTool(st);
  if (/(سعر|اسعار|تسعير|مسعر)|pric/.test(q)) return pricingTool(st);
  if (/(راجع|مراجعه|اعتمد|اعتماد)|review|approve/.test(q)) return reviewTool(st);
  if (/(افحص|فحص|نواقص|ناقص|مشاكل|مشكله|اخطاء)|check|problem|missing|issues/.test(q)) return checkTool(st);
  if (/طبق|layer/.test(q)) return layersTool(st);
  if (/(قياسات|القياس|المقاس)|measurement/.test(q)) return measuresTool(st);
  if (/(العارض|الملف المفتوح|اللوحه المفتوحه|المفتوح)|viewer|open (file|sheet|drawing)/.test(q)) return viewerTool(st);
  return null;
}

/** Lines about the viewer and the open sheet for the model's context (its free answers quote them). */
export function viewerFacts(st: AgentState): string[] {
  const s = openSheet(st);
  if (!s) return [t("العارض: لا مخطط مفتوح.")];
  return [t("العارض:"), ...viewerTool(st).text.split("\n"), ...measuresTool(st).text.split("\n").slice(0, 25), "", ...pricingTool(st).text.split("\n").slice(0, 10)];
}
