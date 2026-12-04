import type { BlueprintSheet, VisualSearchToken } from "../types";

/**
 * Text read by OCR from a page whose schedules or marks are drawn as outlines (no text layer), turned into the same
 * positioned tokens the PDF text layer gives, so the schedule and mark readers can read it. Everything built from these
 * tokens arrives as «needs review»: OCR can misread a digit, and a schedule value read wrong multiplies through.
 */

/** One word as tesseract.js returns it (bbox in pixels of the image it read). */
export interface OcrWord {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

/** What one OCR pass over a page gives the takeoff: the printed-number labels and, when read upright, its words. */
export interface OcrPage {
  labels: import("./ocrLabels").LabelledQty[];
  words?: OcrWord[];
  width?: number;
  height?: number;
}

const DIGIT_LIKE: Record<string, string> = { O: "0", o: "0", I: "1", l: "1", "|": "1" };

/** Cleans one OCR word: frame lines read as | [ ], and letters read in place of digits inside numbers and marks. */
export function cleanOcrWord(raw: string): string {
  let s = raw.trim().replace(/^[|[\]{}‘’'"“”_—–-]+/, "").replace(/[|[\]{}‘’'"“”_,;:—–]+$/, "");
  if (!s) return "";
  // A number with a letter misread for a digit: "1.2O" → 1.20, "l.50" → 1.50 (needs a real digit to be a number).
  if (/^[\dOoIl|]+(?:\.[\dOoIl|]+)?$/.test(s) && /\d/.test(s)) s = s.replace(/[OoIl|]/g, (c) => DIGIT_LIKE[c]);
  // A mark: one or two capitals then its number, digits misread as letters: "Fl" → F1, "B1O" → B10, "FI2" → F12.
  const m = /^([A-Z]{1,2})([\dOIl]{1,2})([A-E]?)$/.exec(s);
  // A plain O alone is left as it is ("TO", "NO" are words); it counts as 0 only beside a real digit or I/l.
  if (m && /[\dIl]/.test(m[2])) s = m[1] + m[2].replace(/[OIl]/g, (c) => DIGIT_LIKE[c]) + m[3];
  return s;
}

/**
 * OCR words → page tokens (x, y = top-left, normalised 0..1 like the text layer). Low-confidence words are dropped, and so
 * is a word the text layer already holds at the same spot (headings that are real text while the values are outlines).
 */
export function ocrWordsToTokens(page: Required<Pick<OcrPage, "words" | "width" | "height">>, existing: VisualSearchToken[] = [], minConfidence = 60): VisualSearchToken[] {
  const { words, width: W, height: H } = page;
  if (!(W > 0 && H > 0)) return [];
  const known = existing.filter((t) => t.source === "pdf_text");
  const out: VisualSearchToken[] = [];
  words.forEach((w, i) => {
    if (!(w.confidence >= minConfidence)) return;
    const text = cleanOcrWord(w.text);
    if (!text) return;
    const x = w.bbox.x0 / W, y = w.bbox.y0 / H;
    if (known.some((k) => k.text.trim() === text && Math.abs(k.x - x) < 0.01 && Math.abs(k.y - y) < 0.01)) return;
    out.push({
      id: `ocr-tok-${i}`, text, source: "ocr_text",
      x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)),
      w: Math.max(0.002, Math.min(1, (w.bbox.x1 - w.bbox.x0) / W)), h: Math.max(0.002, Math.min(1, (w.bbox.y1 - w.bbox.y0) / H)),
    });
  });
  return out;
}

/**
 * A PDF page worth reading by OCR: almost no numbers in its text layer (schedules and dimensions drawn as outlines),
 * and not read by OCR already. Single digits are left out of the count: title-block revision rows are full of them.
 * A page that is real text (a schedule with its numbers) is never OCR'd, so OCR never doubles a text-layer reading.
 */
export function needsOcrTokens(sheet: Pick<BlueprintSheet, "fileType" | "visualTokens" | "dxfData">): boolean {
  if (sheet.dxfData || (sheet.fileType && sheet.fileType !== "pdf" && sheet.fileType !== "image")) return false;
  const toks = sheet.visualTokens || [];
  if (toks.some((t) => t.source === "ocr_text")) return false;
  const numbers = toks.filter((t) => t.source === "pdf_text" && /^\d+(?:\.\d+)?$/.test(t.text.trim()) && !/^\d$/.test(t.text.trim())).length;
  return numbers < 15;
}

/** True when the sheet's readings rest on OCR tokens. */
export const readByOcr = (sheet: Pick<BlueprintSheet, "visualTokens"> | undefined) => !!sheet?.visualTokens?.some((t) => t.source === "ocr_text");
