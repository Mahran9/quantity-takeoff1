import { BlueprintSheet, PdfVectorSummary } from "../types";
import { t } from "../i18n";

/**
 * A PDF sheet read before 8.61 kept a scale from the old reader (Steel work p2 read 1:476 for a true 1:229.7, so
 * every area came out 4.3× too big) and never recorded the page rotation. Its scale is not used: the sheet asks to be
 * uploaded again or calibrated, rather than giving a confident wrong length or area.
 */
export const staleScale = (v?: PdfVectorSummary) => !!v && v.pageRotate === undefined;

/** The detected 1:N scale of a PDF sheet, only when it was verified by the current reader. */
export function pdfScaleDenominator(v?: PdfVectorSummary): number | undefined {
  if (!v?.detectedDenominator || v.scaleConfidence === "low" || staleScale(v)) return undefined;
  return v.detectedDenominator;
}

/**
 * The scale a sheet is actually measured with, in words. Every upload carried the placeholder "1:100", which was shown
 * as if it were the drawing's scale (a 1:229.7 sheet read «مقياس 1:100»).
 */
export function sheetScaleLabel(s: Pick<BlueprintSheet, "calibration" | "fileType" | "pdfVector" | "dxfRawSummary" | "imageUrl">): string {
  if (s.calibration?.metersPerPixel) return t("معاير");
  if (s.fileType === "dxf" && s.dxfRawSummary && !s.imageUrl) return t("من الملف");
  const den = pdfScaleDenominator(s.pdfVector);
  if (den) return `1:${Number(den.toFixed(1))}`;
  if (staleScale(s.pdfVector) && s.pdfVector?.detectedDenominator) return t("قديم، أعد رفع الملف");
  return t("غير معاير");
}

/**
 * A page with no scale of its own (a 3-D view, a cover with a table) is usually printed like the rest of its file:
 * the scale at least two other pages of the same PDF read alike (within 1%), or undefined.
 */
export function siblingScale(sheet: BlueprintSheet, all: BlueprintSheet[] = []): { den: number; pages: number } | undefined {
  const dens = all
    .filter((s) => s.id !== sheet.id && s.fileType === "pdf" && s.fileName && s.fileName === sheet.fileName)
    .map((s) => pdfScaleDenominator(s.pdfVector))
    .filter((d): d is number => !!d);
  let best: { den: number; pages: number } | undefined;
  for (const d of dens) {
    const near = dens.filter((x) => Math.abs(x - d) <= 0.01 * d);
    if (near.length >= 2 && (!best || near.length > best.pages)) best = { den: Math.round((near.reduce((a, x) => a + x, 0) / near.length) * 10) / 10, pages: near.length };
  }
  return best;
}
