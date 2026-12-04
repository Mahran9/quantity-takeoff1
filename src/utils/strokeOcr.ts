import type { PdfPath } from "./pdfVector";
import type { VisualSearchToken } from "../types";
import { drawWord, placedFromStrokeWords, readStrokeText, textStrokes, type StrokeGlyph, type StrokeWord } from "./strokeText";
import { parseDimensionNumbers, type PlacedNumber } from "./pdfPlan";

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
export type RecogniseLine = (canvas: WordCanvas) => Promise<{ text: string; confidence: number }>;

/** Page geometry the reader needs from pdf.js: displayed size, rotation, and the point maps both ways. */
export interface PageFrame {
  width: number;
  height: number;
  rotate: number;
  toView: (x: number, y: number) => [number, number];
  toPdf: (x: number, y: number) => [number, number];
}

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
    if (Math.max(q.bbox[2] - q.bbox[0], q.bbox[3] - q.bbox[1]) > 10) continue;
    const pts = q.points.map(([x, y]) => frame.toView(x, y));
    const xs = pts.map((t) => t[0]), ys = pts.map((t) => t[1]);
    shown.push({ ...q, points: pts, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
  }
  if (textStrokes(shown).length < MIN_STROKE_GLYPH_STROKES) return { tokens: [], placed: [], read: 0 };
  let read = 0;
  const words = await readStrokeText(shown, async (word: StrokeWord, glyphs: StrokeGlyph[]) => {
    // Long notes are not what the takeoff needs (numbers, marks, short schedule cells): left unread to keep upload quick.
    if (word.members.length > 10) return { text: "", confidence: 0 };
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
    return recognise(c);
  }, 60, deadline);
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

/** Seconds a page may spend reading line-drawn text, and the reader may take to start. */
const PAGE_BUDGET_MS = 45_000, START_TIMEOUT_MS = 30_000;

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
  if (Date.now() < unavailableUntil) return { tokens: [], placed: [], read: 0 };
  try {
    const deadline = Date.now() + PAGE_BUDGET_MS;
    return await readStrokePage(
      paths, frame,
      (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; },
      async (c) => {
        const r = await withTimeout((await getBrowserWorker()).recognize(c as HTMLCanvasElement), 15_000, "word read") as any;
        return { text: r.data.text || "", confidence: r.data.confidence };
      },
      deadline
    );
  } catch (e) {
    console.warn("stroke text read failed", e);
    return { tokens: [], placed: [], read: 0 };
  }
}
