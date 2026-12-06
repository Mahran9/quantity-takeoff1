/**
 * From the drawing to the takeoff: the measurements drawn on a sheet in the viewer become takeoff items, one item per
 * measurement, with the sheet, its scale and the unit written on the item. A length or area is only taken when the
 * sheet has a real scale (and had one when it was measured); counts need no scale. Running it twice adds nothing twice.
 * Pure: the app inserts the items, the assistant and the viewer read the same plan.
 */
import type { BlueprintSheet, MeasurementPin, TakeoffItem } from "../types";
import { t, td } from "../i18n";
import { isCalibrated, scaleStatus, scaleText } from "./viewerSheet";
import { applyBook, coreName, isLaborItem, type PriceBook } from "./priceBook";

/** Works priced by the square metre or cubic metre (Mahran's table and common practice), by words in name or section. */
const AREA_WORK = /بلوك|طابوق|مباني|لياس|بياض|دهان|بلاط|ارضي|أرضي|رخام|بورسلين|سيراميك|عزل|تكسي|شينكو|شنكو|سقف مستعار|جبس|block|masonry|plaster|paint|tile|floor|marble|porcelain|ceramic|insulat|cladding|ceiling/i;
const VOLUME_WORK = /خرسان|صبة|نظافة|concrete|blinding/i;

/**
 * The unit a line should be priced in, when its own unit looks wrong: the price list has this item in another unit
 * (a «جدار بلوك» measured in م.ط but priced per م²), or the kind of work is priced by area or volume. Null: unit fine.
 */
/** The units the price list has this item in (matched by name, as pricing does); empty when it is not in the list. */
export function listUnits(description: string, book?: PriceBook): string[] {
  if (!book?.entries?.length) return [];
  const core = coreName(description).toLowerCase();
  return [...new Set(book.entries.filter((e) => coreName(e.name).toLowerCase() === core || (e.nameEn && coreName(e.nameEn).toLowerCase() === core)).map((e) => e.unit.trim()))];
}

export function unitAdvice(item: Pick<TakeoffItem, "description" | "category" | "unit" | "id">, book?: PriceBook): string | null {
  if (isLaborItem(item as TakeoffItem)) return null;
  const u = (item.unit || "").trim();
  if (book?.entries?.length) {
    const core = coreName(item.description).toLowerCase();
    const units = [...new Set(book.entries.filter((e) => coreName(e.name).toLowerCase() === core || (e.nameEn && coreName(e.nameEn).toLowerCase() === core)).map((e) => e.unit.trim()))];
    if (units.length && !units.includes(u)) return units.join(" / ");
    if (units.length) return null;
  }
  const text = `${item.description} ${item.category}`;
  if (VOLUME_WORK.test(text) && u !== "م³" && u !== "عدد") return "م³";
  if (AREA_WORK.test(text) && (u === "م.ط" || u === "م") && !/وزرة|نعلة|سكيرتنج|skirting|حلق|فاصل|joint|كورنيش|cornice/i.test(text)) return "م²";
  return null;
}

/** The review note written on a line whose unit needs checking before it is priced. */
export const unitNote = (unit: string, expected: string) => t("الوحدة {0} تحتاج مراجعة: هذا النوع يُسعّر عادة بـ {1}", [td(unit), expected.split(" / ").map(td).join(" / ")]);

const n2f = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The item made from a measurement keeps this id, so the link holds after reloads and backups. */
export const pinItemId = (pin: Pick<MeasurementPin, "id">) => `item-pin-${pin.id}`;

/** A measurement already in the table: by its link, or (made before 8.91) the same sheet, name, quantity and unit. */
export function isPinExported(pin: MeasurementPin, sheet: Pick<BlueprintSheet, "id">, items: TakeoffItem[]): boolean {
  const id = pinItemId(pin);
  return items.some((i) =>
    i.id === id || i.id === pin.linkedItemId || i.sourceDetails?.pinId === pin.id ||
    // Only a measurement from before the link was kept (no linkedItemId): two equal walls measured now are two items.
    (!pin.linkedItemId && i.sheetId === sheet.id && i.extractionSource === "manual_pin" && i.description === pin.label && i.unit === pin.unit && Math.abs((i.quantity || 0) - (pin.calculatedValue || 0)) < 1e-6));
}

/** Why a measurement cannot go into the table now, or null when it can. */
export function pinBlockReason(pin: MeasurementPin, sheet: BlueprintSheet): string | null {
  if (pin.type === "count") return null;
  if (!isCalibrated(scaleStatus(sheet))) return t("اللوحة غير معايرة");
  if (pin.calibrated === false) return t("قيس قبل المعايرة: أعد قياسه");
  if (!(pin.calculatedValue > 0)) return t("قيمة صفرية");
  return null;
}

/** The takeoff item for one measurement on `sheet` (`seq` numbers its PIN-xx code). */
export function pinToItem(pin: MeasurementPin, sheet: BlueprintSheet, seq: number, at = new Date().toISOString()): TakeoffItem {
  const dimensionType = pin.type === "area" ? "area" : pin.type === "length" ? "linear" : "count";
  const scale = scaleText(sheet);
  const evidence = pin.type === "count"
    ? t("عدّ مباشر على اللوحة {0}", [sheet.code])
    : t("قياس مباشر على اللوحة {0} بمقياس {1}", [sheet.code, scale]);
  return {
    id: pinItemId(pin),
    sheetId: sheet.id,
    sheetCode: sheet.code,
    sheetTitle: sheet.title,
    itemCode: `PIN-${String(seq).padStart(2, "0")}`,
    description: pin.label,
    category: pin.category || "أعمال متنوعة أخرى",
    dimensionType,
    location: sheet.title,
    count: 1,
    quantity: pin.calculatedValue,
    unit: pin.unit,
    unitPrice: 0,
    totalPrice: 0,
    extractionSource: "manual_pin",
    reviewStatus: "needs_review",
    sourceEvidence: evidence,
    ...(pin.wall ? {
      length: pin.wall.length, height: pin.wall.height, deduction: pin.wall.openings,
      formula: t("واجهة جدار: {0} م × {1} م − فتحات {2} م² = {3} م²", [n2f(pin.wall.length), n2f(pin.wall.height), n2f(pin.wall.openings), n2f(pin.calculatedValue)]),
    } : {}),
    notes: pin.type === "count" ? t("من العارض") : t("من العارض، المقياس: {0}", [scale]),
    sourceDetails: {
      pinId: pin.id,
      ...(sheet.pdfPageNumber ? { pageNumber: sheet.pdfPageNumber } : {}),
      ...(pin.type === "count" ? {} : { calibrated: isCalibrated(scaleStatus(sheet)) && pin.calibrated !== false, scale }),
    },
    auditLog: [{ timestamp: at, action: t("ترحيل من المخطط"), newQty: pin.calculatedValue, status: "needs_review" }],
  };
}

export interface SheetExportPlan {
  /** New items ready to go into the table. */
  add: TakeoffItem[];
  /** Measurements already in the table. */
  already: MeasurementPin[];
  /** Measurements held back, with the reason. */
  blocked: { pin: MeasurementPin; reason: string }[];
  /** What would be added, summed by unit (for the message). */
  byUnit: { unit: string; quantity: number; count: number }[];
  /** With a price list: how many new lines took a price from it, and their value. */
  priced: number;
  value: number;
  /** New lines whose unit should be checked before pricing (the advice is also written on the line). */
  unitWarnings: { item: TakeoffItem; expected: string; fromList: boolean }[];
  /** New lines that may repeat another measurement or a line already in the table (exported, with a note on the line). */
  dupWarnings: { item: TakeoffItem; reason: string }[];
}

const samePlace = (a: MeasurementPin, b: MeasurementPin) =>
  a.type === b.type && a.points.length === b.points.length && a.points.every((p, i) => Math.abs(p.x - b.points[i].x) < 0.003 && Math.abs(p.y - b.points[i].y) < 0.003);
const sameValue = (a: MeasurementPin, b: MeasurementPin) =>
  a.unit === b.unit && Math.abs((a.calculatedValue || 0) - (b.calculatedValue || 0)) < 1e-6;

/** What «تصدير الكميات من المخطط» would do on this sheet now. */
export function planSheetExport(sheet: BlueprintSheet, items: TakeoffItem[], at?: string, book?: PriceBook): SheetExportPlan {
  const plan: SheetExportPlan = { add: [], already: [], blocked: [], byUnit: [], priced: 0, value: 0, unitWarnings: [], dupWarnings: [] };
  let seq = items.filter((i) => i.sheetId === sheet.id && i.extractionSource === "manual_pin").length;
  const pins = sheet.measurementPins || [];
  pins.forEach((pin, k) => {
    if (isPinExported(pin, sheet, items)) { plan.already.push(pin); return; }
    // The same measurement drawn twice in the same place is held back: it would count the quantity twice.
    const twin = pins.slice(0, k).find((q) => samePlace(q, pin) && sameValue(q, pin));
    const why = twin ? t("مكرر: نفس القياس في نفس المكان") : pinBlockReason(pin, sheet);
    if (why) { plan.blocked.push({ pin, reason: why }); return; }
    let item = pinToItem(pin, sheet, ++seq, at);
    // Same name and value elsewhere on the sheet, or a line of the same name and quantity already in the table from
    // another source (auto takeoff, typed): exported, with a note so the engineer checks it is not counted twice.
    const alike = pins.slice(0, k).find((q) => q.label === pin.label && sameValue(q, pin));
    const inTable = items.find((i) => i.sheetId === sheet.id && i.extractionSource !== "manual_pin" && i.description === pin.label && i.unit === pin.unit && Math.abs((i.quantity || 0) - pin.calculatedValue) < 1e-6);
    const dup = alike ? t("قياس آخر في اللوحة بنفس الاسم والقيمة: تأكد أنه ليس مكرراً") : inTable ? t("في الجدول بند بنفس الاسم والكمية من مصدر آخر [{0}]: تأكد أنه ليس مكرراً", [inTable.itemCode]) : "";
    if (dup) { item = { ...item, reviewFlags: [...(item.reviewFlags || []), dup] }; plan.dupWarnings.push({ item, reason: dup }); }
    plan.add.push(item);
  });
  // Price from the list the way the takeoff does (same matching), then mark lines whose unit needs a look.
  if (book && plan.add.length) plan.add = applyBook(plan.add, book, "empty").items;
  plan.add = plan.add.map((i) => {
    const exp = unitAdvice(i, book);
    if (!exp) return i;
    plan.unitWarnings.push({ item: i, expected: exp, fromList: listUnits(i.description, book).length > 0 });
    return { ...i, reviewFlags: [...(i.reviewFlags || []), unitNote(i.unit, exp)] };
  });
  plan.dupWarnings = plan.dupWarnings.map((d) => ({ ...d, item: plan.add.find((i) => i.id === d.item.id) || d.item }));
  for (const i of plan.add) if (i.unitPrice > 0) { plan.priced++; plan.value += i.totalPrice || i.unitPrice * i.quantity; }
  const m = new Map<string, { unit: string; quantity: number; count: number }>();
  for (const i of plan.add) {
    const e = m.get(i.unit) || { unit: i.unit, quantity: 0, count: 0 };
    e.quantity += i.quantity;
    e.count++;
    m.set(i.unit, e);
  }
  plan.byUnit = [...m.values()];
  return plan;
}

const n2 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The message after an export: how many went in, how many were there already, and what was held back and why. */
export function exportMessage(plan: SheetExportPlan, sheet: BlueprintSheet): string {
  const parts: string[] = [];
  if (plan.add.length) {
    parts.push(t("رُحّل {0} بند من اللوحة {1} إلى جدول الحصر ({2}).", [plan.add.length, sheet.code, plan.byUnit.map((u) => `${n2(u.quantity)} ${td(u.unit)}`).join("، ")]));
  } else {
    parts.push(t("لا قياسات جديدة لترحيلها من اللوحة {0}.", [sheet.code]));
  }
  if (plan.add.length && plan.priced) parts.push(t("{0} منها مسعّرة من قائمة الأسعار.", [plan.priced]));
  if (plan.unitWarnings.length) parts.push(t("{0} تحتاج مراجعة الوحدة قبل التسعير.", [plan.unitWarnings.length]));
  if (plan.dupWarnings.length) parts.push(t("{0} قد تكون مكررة: راجعها.", [plan.dupWarnings.length]));
  if (plan.already.length) parts.push(t("{0} في الجدول من قبل.", [plan.already.length]));
  if (plan.blocked.length) parts.push(t("{0} لم تُرحّل: {1}.", [plan.blocked.length, [...new Set(plan.blocked.map((b) => b.reason))].join("، ")]));
  return parts.join(" ");
}
