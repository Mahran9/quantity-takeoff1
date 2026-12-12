import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PdfVectorSummary, VisualSearchToken } from "../types";
import { extractVectorPaths } from "./pdfVector";
import { findParallelFamily, findPurlinLines } from "./purlinLines";
import { findLabelledMembers } from "./labelledMembers";
import { findMarkedRects, rcBeamKey } from "./markedSections";
import { buildPageGeometry, pageGeometryKey, saveGeometry } from "./sheetGeometry";
import { analyzePdfPaths, calibrateScale, extractTextScale, parseDimensionNumbers, placedNumbers, summarizePdfPage } from "./pdfPlan";
import { readStrokePageInBrowser, strokeLabelTexts, type StrokeLabel } from "./strokeOcr";

// Bundle the matching PDF.js worker locally (named by pdf.js version as a .js file: see vite.config.ts).
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Makes sure PDF.js can start its worker before a document is opened. PDF.js loads the worker file itself, and when that
 * fails it says only «Setting up fake worker failed: Failed to fetch dynamically imported module …» — and it remembers
 * the failure for the rest of the session. So the file is checked first:
 * - served as JavaScript: PDF.js uses it in a background worker (the normal case);
 * - missing (404) or answered with the app page instead (an old page or offline cache from an earlier deployment):
 *   the offline cache is cleared and the page reloaded once, which loads the current version and its worker;
 * - still not loadable (wrong file type from the server, no network for it): the same worker code, bundled with the
 *   app as an ordinary chunk, runs on the page itself — slower on large files, but the PDF opens.
 */
let workerReady: Promise<void> | null = null;
export function ensurePdfWorker(): Promise<void> {
  if (typeof window === "undefined" || typeof fetch === "undefined") return Promise.resolve(); // scripts and tests set their own
  if (!workerReady) workerReady = (async () => {
    let ok = false, stale = false;
    try {
      const r = await fetch(pdfWorkerUrl, { cache: "no-cache" });
      const type = r.headers.get("content-type") || "";
      ok = r.ok && /javascript|ecmascript/i.test(type);
      stale = r.status === 404 || /text\/html/i.test(type);
    } catch {
      /* offline and not cached, or a file:// page */
    }
    if (ok) return;
    if (stale && (await recoverStaleBuild())) return new Promise<void>(() => undefined); // reloading
    const worker = await importWithRecovery(() => import("pdfjs-dist/build/pdf.worker.min.mjs"));
    (globalThis as unknown as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
  })();
  return workerReady;
}

export interface PdfPageRenderResult {
  pageNumber: number;
  totalPages: number;
  dataUrl: string;
  width: number;
  height: number;
  extractedText: string;
  visualTokens: VisualSearchToken[];
  isScannedPdf: boolean;
  vectorOpCount: number;
  /** Geometry read from the drawing's vector operators (null for scanned PDFs or on failure). */
  vector: PdfVectorSummary | null;
}

/**
 * Render a specific page of a PDF file to a high-resolution data URL
 * and extract positioned text tokens for the local visual search engine.
 */
import { computeSafeRenderScale, flipArabicNumbers, unmirrorArabicNumbers } from "./pdfText";
import { t as tr } from "../i18n";
import { importWithRecovery, recoverStaleBuild } from "./lazyImport";
export { computeSafeRenderScale };

export async function renderPdfPage(
  fileData: ArrayBuffer,
  pageNumber: number = 1,
  scale: number = 2.0
): Promise<PdfPageRenderResult> {
  await ensurePdfWorker();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(fileData.slice(0)) });
  const pdfDoc = await loadingTask.promise;
  try {
    return await renderLoadedPage(pdfDoc, pageNumber, scale);
  } finally {
    // Release worker memory; previously every page render leaked the whole document.
    try {
      await loadingTask.destroy();
    } catch {
      /* ignore */
    }
  }
}

async function renderLoadedPage(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  requestedScale: number
): Promise<PdfPageRenderResult> {
  const totalPages = pdfDoc.numPages;
  const validPageNum = Math.max(1, Math.min(pageNumber, totalPages));
  const page = await pdfDoc.getPage(validPageNum);

  const baseViewport = page.getViewport({ scale: 1 });
  const scale = computeSafeRenderScale(baseViewport.width, baseViewport.height, requestedScale);
  const viewport = page.getViewport({ scale });
  const textContent = await page.getTextContent();

  const visualTokens: VisualSearchToken[] = [];
  const textParts: string[] = [];

  textContent.items.forEach((item: any, idx: number) => {
    const rawStr = (item.str || "").trim();
    if (!rawStr) return;
    textParts.push(rawStr);

    // Transform PDF text coordinates into viewport pixel coordinates
    if (Array.isArray(item.transform) && item.transform.length >= 6) {
      const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.hypot(tx[2], tx[3]) || 12;
      const xPx = tx[4];
      const yPx = tx[5] - fontHeight;
      const wPx = (item.width || rawStr.length * 6) * scale;

      const normX = Math.max(0, Math.min(1, xPx / viewport.width));
      const normY = Math.max(0, Math.min(1, yPx / viewport.height));
      const normW = Math.max(0.015, Math.min(1 - normX, Math.abs(wPx) / viewport.width));
      const normH = Math.max(0.015, Math.min(1 - normY, fontHeight / viewport.height));

      visualTokens.push({
        id: `pdf-tok-${validPageNum}-${idx}`,
        text: rawStr,
        x: normX,
        y: normY,
        w: normW,
        h: normH,
        source: "pdf_text",
      });
    }
  });

  // Arabic text from generators that store it in reading order comes back with mirrored numbers: turn them back.
  const un = unmirrorArabicNumbers(textParts);
  if (un.fixed) {
    un.texts.forEach((t, i) => { textParts[i] = t; });
    visualTokens.forEach((v) => { v.text = flipArabicNumbers(v.text); });
  }
  const extractedText = textParts.join(" ");

  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  canvas.width = viewport.width;
  canvas.height = viewport.height;

  if (!context) {
    throw new Error(tr("فشل في تهيئة سياق الرسم للـ PDF"));
  }

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: context,
    viewport,
  } as any).promise;

  let vectorOpCount = 0;
  let vector: PdfVectorSummary | null = null;
  try {
    const opList = await page.getOperatorList();
    vectorOpCount = opList.fnArray ? opList.fnArray.length : 0;
    // Very large operator lists would freeze a phone; those are summarised as "too large".
    if (vectorOpCount > 0 && vectorOpCount < 6_000_000) {
      let ocConfig: any = null;
      try {
        ocConfig = await (pdfDoc as any).getOptionalContentConfig?.();
      } catch {
        ocConfig = null;
      }
      const ext = extractVectorPaths(opList as any, (pdfjsLib as any).OPS, {
        resolveLayer: (key) => {
          const g = ocConfig?.getGroup?.(key as string);
          return g?.name ? String(g.name) : undefined;
        },
      });
      const [vx0, vy0, vx1, vy1] = (page as any).view as number[];
      const pg = { width: Math.abs(vx1 - vx0), height: Math.abs(vy1 - vy0) };
      const analysis = analyzePdfPaths(ext.paths, pg);
      let numbers = parseDimensionNumbers(textParts);
      const textScale = extractTextScale(textParts.join(" "));
      let placed = placedNumbers(textContent.items as any[], un.fixed ? flipArabicNumbers : undefined);
      let scale = calibrateScale(ext.paths, numbers, pg, textScale, placed);
      // No sure scale from the text layer: the dimension numbers may be drawn as lines (CAD SHX fonts). Read them from the
      // strokes and pair each with its own dimension line (8.81: AlUlyaan sheets with no text now measure within 1%).
      let strokeLabels: StrokeLabel[] = [];
      // Also on a «medium» page: a note in real text can give a likely scale while the marks are drawn as lines (AlUlyaan P3).
      if (scale.confidence !== "high") {
        const frame = {
          width: baseViewport.width, height: baseViewport.height, rotate: Number((page as any).rotate) || 0,
          toView: (x: number, y: number) => baseViewport.convertToViewportPoint(x, y) as [number, number],
          toPdf: (x: number, y: number) => baseViewport.convertToPdfPoint(x, y) as [number, number],
        };
        const r = await readStrokePageInBrowser(ext.paths, frame);
        if (r.placed.length >= 4) {
          placed = [...placed, ...r.placed];
          numbers = [...numbers, ...r.placed.map((q) => q.v)];
          const s2 = calibrateScale(ext.paths, numbers, pg, textScale, placed);
          // Only a scale built by pairing each read number with its own dimension line (high) is taken: matching numbers
          // with lines of the same length anywhere on the sheet gave scales that could not be confirmed (AlUlyaan p1, p8).
          if (s2.confidence === "high") scale = s2;
        }
        // Words read from the strokes (marks, schedule cells): kept as OCR words, so lines built on them need review.
        visualTokens.push(...r.tokens);
        // Marks read from the strokes (GB1, C2 …) go to the plan readers below like text-layer marks.
        strokeLabels = strokeLabelTexts(r.tokens, frame);
      }
      vector = summarizePdfPage({ analysis, page: pg, userUnit: (page as any).userUnit || 1, truncated: ext.truncated, scale, numbers });
      if (vector) vector.pageRotate = Number((page as any).rotate) || 0;
      // Purlin family on roof/framing plans (the page names its purlin profile, e.g. ZZ200-2-20-60).
      if (vector && textParts.some((t) => /\bZZ?\s?\d{3}-\d/i.test(t))) {
        const pl = findPurlinLines(ext.paths);
        if (pl) vector.purlinLines = pl;
      }
      // Section names written along members (steel framing plans): the drawn line under each label.
      if (vector) {
        const lm = findLabelledMembers(ext.paths, textContent.items as any);
        if (lm.length) {
          vector.labelledMembers = lm;
          // A plan whose members are labelled: its evenly spaced family of light lines (purlins) is kept for the engine.
          const fam = findParallelFamily(ext.paths);
          if (fam) vector.parallelFamily = fam;
        }
      }
      // Concrete plans: beam marks written along ground/tie beams, and the rectangle drawn beside each column mark.
      if (vector) {
        const items = [...(textContent.items as any[]), ...strokeLabels];
        const lb = findLabelledMembers(ext.paths, items, rcBeamKey, { extendCollinear: true });
        if (lb.length) vector.labelledBeams = lb;
        const mr = findMarkedRects(ext.paths, items);
        if (mr.length) vector.markedRects = mr;
        if (strokeLabels.length && (lb.length || mr.length)) vector.marksFromStrokes = true;
      }
      // Keep the drawn lines for the viewer's takeoff tools (count identical symbols, similar lines, closed shapes).
      if (vector) {
        try {
          const g = buildPageGeometry(pageGeometryKey(validPageNum, vector, visualTokens), ext.paths, baseViewport.transform as number[], baseViewport.width, baseViewport.height);
          saveGeometry(g).catch(() => undefined);
        } catch { /* the tools then say the drawing must be uploaded again */ }
      }
    }
  } catch (e) {
    console.warn("PDF vector read failed", e);
    vector = null;
  }
  const isScannedPdf = visualTokens.length < 3;
  // WebP keeps line drawings sharp at a fraction of PNG size; browsers without WebP fall back to PNG automatically.
  const dataUrl = canvas.toDataURL("image/webp", 0.92);
  const outWidth = viewport.width;
  const outHeight = viewport.height;
  try {
    page.cleanup();
  } catch {
    /* ignore */
  }
  canvas.width = 0;
  canvas.height = 0;

  return {
    pageNumber: validPageNum,
    totalPages,
    dataUrl,
    width: outWidth,
    height: outHeight,
    extractedText,
    visualTokens,
    isScannedPdf,
    vectorOpCount,
    vector,
  };
}

export { parsePdfEngineeringText } from "./pdfText";

export async function getPdfPageCount(fileData: ArrayBuffer): Promise<number> {
  try {
    await ensurePdfWorker();
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(fileData.slice(0)) });
    const pdfDoc = await loadingTask.promise;
    const n = pdfDoc.numPages;
    await loadingTask.destroy().catch(() => undefined);
    return n;
  } catch (err) {
    console.error("Error reading PDF page count:", err);
    return 1;
  }
}
