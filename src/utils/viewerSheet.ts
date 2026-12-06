/**
 * The drawing viewer's view of a sheet, kept apart from the viewer's drawing and pointer code: is there a file, how is
 * the scale known, what is measured and annotated on it, and the typed-scale calibration. Pure functions, so the
 * status bar, the sheets panel and the tests read the same answers.
 */
import type { BlueprintSheet, MeasurementPin, PdfVectorSummary, SheetCalibration, SheetMarkup } from "../types";
import { pdfScaleDenominator, staleScale } from "./sheetScale";
import { ptToMetres, stagePxPerPt } from "./pdfPlan";
import { t, td } from "../i18n";

/** File name of the empty sheet a new project starts with. */
export const NO_FILE = "لم يتم رفع ملف بعد"; // i18n-keep (stored value)
export const hasFile = (s: Pick<BlueprintSheet, "fileName"> | null | undefined): boolean => !!s && s.fileName !== NO_FILE;

/** The viewer's drawing area (stage px) every point and calibration is measured in. */
export const STAGE_W = 1000;
export const STAGE_H = 700;

/**
 * How the sheet's scale is known: calibrated by the person, carried by the CAD file, read from the PDF's own
 * dimensions, an old reading that is no longer trusted, or none at all.
 */
export type ScaleStatus = "manual" | "file" | "drawing" | "stale" | "none";

export function scaleStatus(s: Pick<BlueprintSheet, "calibration" | "fileType" | "pdfVector" | "dxfRawSummary" | "imageUrl">): ScaleStatus {
  if (s.calibration?.metersPerPixel) return "manual";
  if (s.fileType === "dxf" && s.dxfRawSummary && !s.imageUrl) return "file";
  if (pdfScaleDenominator(s.pdfVector)) return "drawing";
  if (staleScale(s.pdfVector) && s.pdfVector?.detectedDenominator) return "stale";
  return "none";
}

/** A measured length or area on this sheet is real (not a guess from a placeholder scale). */
export const isCalibrated = (st: ScaleStatus) => st === "manual" || st === "file" || st === "drawing";

/**
 * A PDF page that shows no scale of its own: no 1:N written on it and almost no dimension numbers. These are 3-D
 * views, perspectives, schedules and cover tables; a length read on them is not a real length.
 */
export function looksUnscaled(s: Pick<BlueprintSheet, "calibration" | "fileType" | "pdfVector">): boolean {
  if (s.fileType !== "pdf" || s.calibration?.metersPerPixel) return false;
  const v = s.pdfVector;
  if (!v || pdfScaleDenominator(v) || v.textScale) return false;
  return (v.dimensionNumbers?.length ?? 0) < 3;
}

export interface SheetStats {
  measurements: number;
  annotations: number;
  /** Totals of the measurements by kind (metres, square metres, pieces). */
  length: number;
  area: number;
  count: number;
  scale: ScaleStatus;
}

export function sheetStats(s: BlueprintSheet): SheetStats {
  const pins = s.measurementPins || [];
  const sum = (k: MeasurementPin["type"]) => pins.filter((p) => p.type === k).reduce((a, p) => a + (p.calculatedValue || 0), 0);
  return {
    measurements: pins.length,
    annotations: (s.markups || []).length,
    length: sum("length"),
    area: sum("area"),
    count: sum("count"),
    scale: scaleStatus(s),
  };
}

/** A number typed on any keyboard: Arabic-Indic digits and the Arabic decimal mark read as Latin. Not a number → NaN. */
export function parseLatinNumber(raw: string): number {
  const s = String(raw ?? "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, ".")
    .replace(/[\s٬]/g, "")
    .trim();
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  return Number(s);
}

/** "1:100", "1/50", "100" or "١:١٠٠" → 100; anything else → undefined. */
export function parseScaleRatio(raw: string): number | undefined {
  const s = String(raw ?? "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\s/g, "");
  const m = /^(?:(\d+(?:[.,٫]\d+)?)[:/])?(\d+(?:[.,٫]\d+)?)$/.exec(s);
  if (!m) return undefined;
  const a = m[1] ? parseLatinNumber(m[1]) : 1;
  const b = parseLatinNumber(m[2]);
  if (!(a > 0) || !(b > 0)) return undefined;
  const den = b / a;
  return den >= 1 && den <= 100000 ? den : undefined;
}

/**
 * Calibration from a typed print scale 1:N, for a PDF page (its size in points is known). Stage px → metres through the
 * page fitted into the stage, as the scale read from the drawing itself is used.
 */
export function calibrationFromRatio(den: number, v: PdfVectorSummary | undefined, imageAspect?: number): SheetCalibration | undefined {
  if (!v || !v.pageWidthPt || !v.pageHeightPt || !(den > 0)) return undefined;
  const mpp = ptToMetres(1, den, v.userUnit || 1) / stagePxPerPt(v, STAGE_W, STAGE_H, imageAspect);
  if (!(mpp > 0) || !isFinite(mpp)) return undefined;
  return { metersPerPixel: mpp, referenceMeters: 0, p1: { x: 0, y: 0 }, p2: { x: 0, y: 0 }, calibratedAt: new Date().toISOString(), source: "ratio", ratio: den };
}

/** The scale in words, for the status bar and the sheets panel. */
export function scaleText(s: BlueprintSheet): string {
  const st = scaleStatus(s);
  if (st === "manual") return s.calibration?.source === "ratio" && s.calibration.ratio ? t("معاير 1:{0}", [Number(s.calibration.ratio.toFixed(1))]) : t("معاير بنقطتين");
  if (st === "file") return t("من الملف");
  if (st === "drawing") return `1:${Number((pdfScaleDenominator(s.pdfVector) || 0).toFixed(1))}`;
  if (st === "stale") return t("قديم، أعد رفع الملف");
  return looksUnscaled(s) ? t("بلا مقياس (منظور أو جدول)") : t("غير معاير");
}

/** Short name of an annotation for the list. */
export function markupLabel(m: SheetMarkup): string {
  const names: Record<SheetMarkup["kind"], string> = {
    cloud: t("سحابة"), rect: t("مستطيل"), ellipse: t("بيضاوي"), line: t("خط"), arrow: t("سهم"), pen: t("قلم حر"), text: t("نص"), dim: t("بُعد"),
  };
  return (m.kind === "text" || m.kind === "dim") && m.text ? `${names[m.kind]}: ${m.text}` : names[m.kind];
}

/** Centre of an annotation or a measurement, stage fractions. */
export function centreOf(points: { x: number; y: number }[]): { x: number; y: number } | null {
  if (!points.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

const num = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The sheet's measurements and notes as plain text (copied to the clipboard from the sheets panel). */
export function sheetSummaryText(s: BlueprintSheet): string {
  const st = sheetStats(s);
  const lines = [
    `${s.code} — ${td(s.title)}`,
    t("المقياس: {0}", [scaleText(s)]),
    t("القياسات: {0}", [st.measurements]),
    ...(s.measurementPins || []).map((p) => `• ${td(p.label)}: ${num(p.calculatedValue)} ${td(p.unit)}`),
    t("التعليقات: {0}", [st.annotations]),
    ...(s.markups || []).filter((m) => m.kind === "text" && m.text).map((m) => `• ${m.text}`),
  ];
  return lines.join("\n");
}

/** Frees a canvas's pixel memory now rather than when the garbage collector gets to it (large DXF views on phones). */
export function releaseCanvas(c: HTMLCanvasElement | null | undefined) {
  if (!c) return;
  try { c.width = 0; c.height = 0; } catch { /* detached */ }
}

type Pt = { x: number; y: number };

/** Perimeter of a closed polygon given in stage fractions, in metres (stage px × metres per px). */
export function polygonPerimeter(pts: Pt[], metersPerPixel: number): number {
  if (pts.length < 2) return 0;
  let px = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    px += Math.hypot((b.x - a.x) * STAGE_W, (b.y - a.y) * STAGE_H);
  }
  return px * metersPerPixel;
}

/** Angle at vertex b between the arms b→a and b→c, degrees 0–180 (points in stage fractions, measured on the stage). */
export function angleAt(a: Pt, b: Pt, c: Pt): number {
  const ux = (a.x - b.x) * STAGE_W, uy = (a.y - b.y) * STAGE_H;
  const vx = (c.x - b.x) * STAGE_W, vy = (c.y - b.y) * STAGE_H;
  const n = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  if (!n) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / n))) * 180) / Math.PI;
}

const csvCell = (v: string | number) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The sheet's measurements as CSV rows: sheet, name, kind, value, unit, BOQ section. */
export function measurementsCsv(s: BlueprintSheet): string {
  const kind: Record<string, string> = { length: t("مسافة"), area: t("مساحة"), count: t("عدّ") };
  const rows: (string | number)[][] = [[t("اللوحة"), t("الاسم"), t("النوع"), t("القيمة"), t("الوحدة"), t("القسم")]];
  for (const p of s.measurementPins || []) {
    rows.push([s.code, td(p.label), kind[p.type] || p.type, Number((p.calculatedValue || 0).toFixed(3)), td(p.unit), td(p.category || "")]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** How lengths are shown (the stored value is always metres): unit and decimal places, kept on this device. */
export interface DimPrefs { unit: "m" | "cm" | "mm"; decimals: number }
export const DEFAULT_DIM: DimPrefs = { unit: "m", decimals: 2 };
export function loadDimPrefs(): DimPrefs {
  try {
    const v = JSON.parse(localStorage.getItem("qto-dim-prefs") || "null");
    if (v && ["m", "cm", "mm"].includes(v.unit) && v.decimals >= 0 && v.decimals <= 4) return { unit: v.unit, decimals: Math.round(v.decimals) };
  } catch { /* none saved */ }
  return DEFAULT_DIM;
}
export function saveDimPrefs(p: DimPrefs) { try { localStorage.setItem("qto-dim-prefs", JSON.stringify(p)); } catch { /* private mode */ } }

/** A length in metres as the dimension settings show it, with a Latin unit (as drawn on the sheet): "4.17 m", "417 cm". */
export function formatLength(m: number, p: DimPrefs = DEFAULT_DIM): string {
  const k = p.unit === "cm" ? 100 : p.unit === "mm" ? 1000 : 1;
  const v = m * k;
  return `${v.toLocaleString("en-US", { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals })} ${p.unit}`;
}
/** An area in square metres with the chosen decimal places. */
export const formatArea = (m2: number, p: DimPrefs = DEFAULT_DIM) => `${m2.toLocaleString("en-US", { minimumFractionDigits: p.decimals, maximumFractionDigits: p.decimals })} m²`;

/** Wall face area: length × height − openings, never below zero. */
export const wallArea = (length: number, height: number, openings: number) => Math.max(0, length * height - Math.max(0, openings));

/** Measurements of a sheet summed by name and unit (the «الإحصاء» list), largest first, and by kind. */
export function measurementStats(pins: MeasurementPin[]): { rows: { label: string; unit: string; count: number; total: number }[]; byKind: Record<"length" | "area" | "count", number> } {
  const map = new Map<string, { label: string; unit: string; count: number; total: number }>();
  const byKind = { length: 0, area: 0, count: 0 };
  for (const p of pins) {
    const k = `${p.label}|${p.unit}`;
    const r = map.get(k) || { label: p.label, unit: p.unit, count: 0, total: 0 };
    r.count++;
    r.total += p.calculatedValue || 0;
    map.set(k, r);
    byKind[p.type] += p.calculatedValue || 0;
  }
  return { rows: [...map.values()].sort((a, b) => b.total - a.total), byKind };
}

/** Block inserts of a CAD drawing counted by block name (the drawing statistics), most first. */
export function blockCounts(inserts: { name: string; x: number; y: number }[]): { name: string; count: number; points: { x: number; y: number }[] }[] {
  const m = new Map<string, { name: string; count: number; points: { x: number; y: number }[] }>();
  for (const i of inserts) {
    const r = m.get(i.name) || { name: i.name, count: 0, points: [] };
    r.count++;
    r.points.push({ x: i.x, y: i.y });
    m.set(i.name, r);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}
