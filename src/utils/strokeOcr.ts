import type { PdfPath } from "./pdfVector";
import type { VisualSearchToken } from "../types";
import { drawWord, MAX_GLYPH_PT, placedFromStrokeWords, readStrokeText, textStrokes, type StrokeGlyph, type StrokeWord } from "./strokeText";
import { parseDimensionNumbers, type PlacedNumber } from "./pdfPlan";
import { getSettings } from "./appSettings";

/**
 * Text drawn as lines on a PDF page (CAD SHX fonts): read it once at upload so the sheet gets its scale from its own
 * dimension lines and its schedules can be read. Shared by the app (browser canvas + tesseract.js) and the bench (node).
 */

/** Minimal canvas the reader draws one word into. */
export interface WordCanvas {
  width: number;
  height: number;
  getContext(kind: "2d"): any;
}

/** Recognises one clean word image (single text line); returns tesseract's text and confidence. */
export type RecogniseLine = (canvas: WordCanvas, mode?: "mark") => Promise<{ text: string; confidence: number }>;

/** Page geometry the reader needs from pdf.js: displayed size, rotation, and the point maps both ways. */
export interface PageFrame {
  width: number;
  height: number;
  rotate: number;
  toView: (x: number, y: number) => [number, number];
  toPdf: (x: number, y: number) => [number, number];
}

/** Characters a mark is written with (F2*, GB3, C1A): the second, mark-only reading is limited to these. */
export const MARK_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789*.";

/** How many line-drawn characters a page needs before reading it is worth the time (a title block alone has fewer). */
export const MIN_STROKE_GLYPH_STROKES = 150;

/** Letters this tall (pixels) read best with tesseract in single-line mode on a clean drawing (measured 8.81). */
const PX = 36, PAD = 24, LINE = 3.5;

export async function readStrokePage(
  paths: PdfPath[],
  frame: PageFrame,
  makeCanvas: (w: number, h: number) => WordCanvas,
  recognise: RecogniseLine,
  /** Stop reading after this time (ms since epoch); the bench passes none, so its runs repeat exactly. */
  deadline = Infinity
): Promise<{ tokens: VisualSearchToken[]; placed: PlacedNumber[]; read: number }> {
  const shown: PdfPath[] = [];
  for (const q of paths) {
    if (!q.stroked || q.filled) continue;
    // Only strokes small enough to be letters are moved into the displayed page (the reader drops the rest anyway).
    if (Math.max(q.bbox[2] - q.bbox[0], q.bbox[3] - q.bbox[1]) > MAX_GLYPH_PT) continue;
    const pts = q.points.map(([x, y]) => frame.toView(x, y));
    const xs = pts.map((t) => t[0]), ys = pts.map((t) => t[1]);
    shown.push({ ...q, points: pts, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
  }
  if (textStrokes(shown).length < MIN_STROKE_GLYPH_STROKES) return { tokens: [], placed: [], read: 0 };
  let read = 0;
  const readOne = (minLetters: number, mode?: "mark") => async (word: StrokeWord, glyphs: StrokeGlyph[]) => {
    // Long notes are not what the takeoff needs (numbers, marks, short schedule cells): left unread to keep upload quick.
    if (word.members.length > 10 || word.members.length < minLetters) return { text: "", confidence: 0 };
    read++;
    const probe = { beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} };
    const size = drawWord(probe, word, glyphs, PX, PAD);
    const c = makeCanvas(size.width, size.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#000";
    ctx.lineWidth = LINE;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    drawWord(ctx, word, glyphs, PX, PAD);
    return recognise(c, mode);
  };
  const words = await readStrokeText(shown, readOne(1), 60, deadline, readOne(2, "mark"));
  // Marks written along vertical beams read bottom to top: the page is turned a quarter so they lie flat, read the same
  // way (words of two letters or more), and their boxes turned back. Not used for the scale (numbers keep their reading).
  const turnedPaths = shown.map((q) => ({ ...q, points: q.points.map(([x, y]) => [-y, x] as [number, number]), bbox: [-q.bbox[3], q.bbox[0], -q.bbox[1], q.bbox[2]] as [number, number, number, number] }));
  const upright = await readStrokeText(turnedPaths, readOne(2), 60, deadline, readOne(2, "mark"));
  const vertical = upright.map((w) => ({ ...w, box: [w.box[1], -w.box[2], w.box[3], -w.box[0]] as [number, number, number, number] }));
  const tokens: VisualSearchToken[] = words.flatMap((w, i) => {
    const parts = w.text.split(" ");
    const per = (w.box[2] - w.box[0]) / Math.max(1, w.text.length);
    let at = 0;
    return parts.map((t, k) => {
      const x0 = w.box[0] + at * per;
      at += t.length + 1;
      return {
        id: `stroke-${i}-${k}`, text: t, source: "ocr_text" as const,
        x: x0 / frame.width, y: w.box[1] / frame.height,
        w: Math.max(0.002, (t.length * per) / frame.width), h: Math.max(0.002, (w.box[3] - w.box[1]) / frame.height),
      };
    });
  });
  for (const [i, w] of vertical.entries()) {
    if (/\s/.test(w.text)) continue;
    // A turned word of two letters or more runs along y: its box is taller than wide. A square "word" is a drawn shape
    // read as letters (AlUlyaan P13: rib blocks read as «F1» four times, counted as footings).
    if (w.box[3] - w.box[1] < 1.3 * (w.box[2] - w.box[0])) continue;
    tokens.push({ id: `stroke-v${i}`, text: w.text, source: "ocr_text", vertical: true, x: w.box[0] / frame.width, y: w.box[1] / frame.height, w: Math.max(0.002, (w.box[2] - w.box[0]) / frame.width), h: Math.max(0.002, (w.box[3] - w.box[1]) / frame.height) });
  }
  const placed = placedFromStrokeWords(words, frame.toPdf, frame.rotate, parseDimensionNumbers);
  return { tokens, placed, read };
}

/* ------------------------------------------------------------------ */
/* Browser: one tesseract worker for a whole upload, freed when idle.  */
/* ------------------------------------------------------------------ */

let browserWorker: Promise<any> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
/** After the reader could not start (no network for its language file), pages are not read for a while. */
let unavailableUntil = 0;

/** Seconds the reader may take to start (the time per page is in the app settings). */
const START_TIMEOUT_MS = 30_000;

const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} timed out`)), ms))]);

async function getBrowserWorker(): Promise<any> {
  if (!browserWorker) {
    // The reader's language file comes from the network the first time: on a dropping connection starting could wait for
    // ever, and the upload with it (seen on 8.85.0). It gets 30 s; after that pages are uploaded without it.
    browserWorker = withTimeout((async () => {
      const { importWithRecovery } = await import("./lazyImport");
      const T: any = await importWithRecovery(() => import("tesseract.js"));
      const w = await (T.default || T).createWorker("eng");
      await w.setParameters({ tessedit_pageseg_mode: "7" });
      return w;
    })(), START_TIMEOUT_MS, "line-text reader start");
    browserWorker.catch(() => { browserWorker = null; unavailableUntil = Date.now() + 10 * 60_000; });
  }
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    const w = browserWorker;
    browserWorker = null;
    w?.then((x) => x.terminate()).catch(() => undefined);
  }, 60_000);
  return browserWorker;
}

/** Reads a page's line-drawn text in the browser (upload time). Never throws: on any failure nothing is read. */
export async function readStrokePageInBrowser(paths: PdfPath[], frame: PageFrame): Promise<{ tokens: VisualSearchToken[]; placed: PlacedNumber[]; read: number }> {
  // Turned off in the settings: sheets with no text layer are uploaded without reading their line-drawn text.
  const settings = getSettings();
  if (!settings.strokeReading) return { tokens: [], placed: [], read: 0 };
  if (Date.now() < unavailableUntil) return { tokens: [], placed: [], read: 0 };
  try {
    const deadline = Date.now() + settings.strokeSeconds * 1000;
    return await readStrokePage(
      paths, frame,
      (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; },
      async (c, mode) => {
        const w = await getBrowserWorker();
        if (mode === "mark") await w.setParameters({ tessedit_char_whitelist: MARK_ALPHABET });
        try {
          const r = await withTimeout(w.recognize(c as HTMLCanvasElement), 15_000, "word read") as any;
          return { text: r.data.text || "", confidence: r.data.confidence };
        } finally {
          if (mode === "mark") await w.setParameters({ tessedit_char_whitelist: "" });
        }
      },
      deadline
    );
  } catch (e) {
    console.warn("stroke text read failed", e);
    return { tokens: [], placed: [], read: 0 };
  }
}

/** A mark word as the member readers take it (pdf.js text item shape, PDF user space). */
export interface StrokeLabel { str: string; transform: number[]; width: number; fromStrokes: true }

const MARK_WORD = /^[A-Z]{1,4}\d{1,3}[A-Z]?\*?$/;

/**
 * Marks read from line-drawn text (GB1, C2, DB3 …) placed back in PDF space as text items, so the plan readers that pair a
 * mark with the line or rectangle drawn beside it work on sheets with no text layer too. Only mark-shaped words are given:
 * notes and numbers read from strokes are not placed. Each item says it came from the strokes (lines built on it are reviewed).
 */
export function strokeLabelTexts(tokens: VisualSearchToken[], frame: PageFrame): StrokeLabel[] {
  const out: StrokeLabel[] = [];
  for (const t of tokens) {
    if (t.source !== "ocr_text" || !MARK_WORD.test(t.text)) continue;
    const x0 = t.x * frame.width, y0 = t.y * frame.height, x1 = x0 + t.w * frame.width, y1 = y0 + t.h * frame.height;
    // Flat text runs left to right with its top up; turned text runs bottom to top with its top to the left.
    const [p0, p1, p2] = t.vertical
      ? [frame.toPdf(x1, y1), frame.toPdf(x1, y0), frame.toPdf(x0, y1)]
      : [frame.toPdf(x0, y1), frame.toPdf(x1, y1), frame.toPdf(x0, y0)];
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], len = Math.hypot(ux, uy);
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], fs = Math.hypot(vx, vy);
    if (!(len > 0) || !(fs > 0)) continue;
    out.push({ str: t.text, transform: [(ux / len) * fs, (uy / len) * fs, vx, vy, p0[0], p0[1]], width: len, fromStrokes: true });
  }
  return out;
}
