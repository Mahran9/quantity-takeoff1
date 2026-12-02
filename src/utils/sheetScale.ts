import { BlueprintSheet } from "../types";

/**
 * The scale a sheet is actually measured with, in words. Every upload carried the placeholder "1:100", which was shown
 * as if it were the drawing's scale (a 1:229.7 sheet read «مقياس 1:100»).
 */
export function sheetScaleLabel(s: Pick<BlueprintSheet, "calibration" | "fileType" | "pdfVector" | "dxfRawSummary" | "imageUrl">): string {
  if (s.calibration?.metersPerPixel) return "معاير";
  if (s.fileType === "dxf" && s.dxfRawSummary && !s.imageUrl) return "من الملف";
  const v = s.pdfVector;
  if (v?.detectedDenominator && v.scaleConfidence !== "low") return `1:${v.detectedDenominator}`;
  return "غير معاير";
}
