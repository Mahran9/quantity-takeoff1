/**
 * From the drawing to the takeoff: the measurements drawn on a sheet in the viewer become takeoff items, one item per
 * measurement, with the sheet, its scale and the unit written on the item. A length or area is only taken when the
 * sheet has a real scale (and had one when it was measured); counts need no scale. Running it twice adds nothing twice.
 * Pure: the app inserts the items, the assistant and the viewer read the same plan.
 */
import type { BlueprintSheet, MeasurementPin, TakeoffItem } from "../types";
import { t, td } from "../i18n";
import { isCalibrated, scaleStatus, scaleText } from "./viewerSheet";

/** The item made from a measurement keeps this id, so the link holds after reloads and backups. */
export const pinItemId = (pin: Pick<MeasurementPin, "id">) => `item-pin-${pin.id}`;

/** A measurement already in the table: by its link, or (made before 8.91) the same sheet, name, quantity and unit. */
export function isPinExported(pin: MeasurementPin, sheet: Pick<BlueprintSheet, "id">, items: TakeoffItem[]): boolean {
  const id = pinItemId(pin);
  return items.some((i) =>
    i.id === id || i.id === pin.linkedItemId || i.sourceDetails?.pinId === pin.id ||
    (i.sheetId === sheet.id && i.extractionSource === "manual_pin" && i.description === pin.label && i.unit === pin.unit && Math.abs((i.quantity || 0) - (pin.calculatedValue || 0)) < 1e-6));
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
    notes: pin.type === "count" ? t("من العارض") : t("من العارض، المقياس: {0}", [scale]),
    sourceDetails: { pinId: pin.id, ...(sheet.pdfPageNumber ? { pageNumber: sheet.pdfPageNumber } : {}) },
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
}

/** What «تصدير الكميات من المخطط» would do on this sheet now. */
export function planSheetExport(sheet: BlueprintSheet, items: TakeoffItem[], at?: string): SheetExportPlan {
  const plan: SheetExportPlan = { add: [], already: [], blocked: [], byUnit: [] };
  let seq = items.filter((i) => i.sheetId === sheet.id && i.extractionSource === "manual_pin").length;
  for (const pin of sheet.measurementPins || []) {
    if (isPinExported(pin, sheet, items)) { plan.already.push(pin); continue; }
    const why = pinBlockReason(pin, sheet);
    if (why) { plan.blocked.push({ pin, reason: why }); continue; }
    plan.add.push(pinToItem(pin, sheet, ++seq, at));
  }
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
  if (plan.already.length) parts.push(t("{0} في الجدول من قبل.", [plan.already.length]));
  if (plan.blocked.length) parts.push(t("{0} لم تُرحّل: {1}.", [plan.blocked.length, [...new Set(plan.blocked.map((b) => b.reason))].join("، ")]));
  return parts.join(" ");
}
