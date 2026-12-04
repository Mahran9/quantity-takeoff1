/**
 * OCR for the bench, as the app does it in the browser: the PDF page rendered as an image, read by tesseract.js in the
 * language the drawings' own text calls for. Results are cached beside the bench (<benchDir>/.ocr-cache) so a run is
 * repeatable and fast; delete the cache to read again.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractLabelledQuantities, OcrLang } from "../../src/utils/ocrLabels";
import type { OcrPage } from "../../src/utils/ocrTokens";

/**
 * Longest side of the page image read. OCR of thin outlined CAD fonts swings with it: on the real English footing schedule
 * (mesad-ocr) 2800 px read 18 of 20 marks and the L/W/H headings, while 2000, 3200, 3600 and tiles at 6000–8000 read
 * far fewer. Kept fixed so runs compare; the app does not run this word OCR yet (8.79).
 */
const MAX_EDGE = 2800;

export function benchOcrReader(benchDir: string, files: string[], lang: OcrLang) {
  const cacheDir = join(benchDir, ".ocr-cache");
  mkdirSync(cacheDir, { recursive: true });
  const docs = new Map<string, Promise<any>>();
  const doc = (file: string) => {
    if (!docs.has(file)) docs.set(file, (pdfjs as any).getDocument({ data: new Uint8Array(readFileSync(file)), verbosity: 0 }).promise);
    return docs.get(file)!;
  };
  let worker: any = null;
  const read = async (sheet: any): Promise<OcrPage | null> => {
    const file = files.find((f) => basename(f) === sheet.fileName);
    if (!file || sheet.fileType !== "pdf" || !sheet.pdfPageNumber) return null;
    const key = createHash("sha1").update(`${file}|${sheet.pdfPageNumber}|${lang}|${MAX_EDGE}`).digest("hex").slice(0, 16);
    const cached = join(cacheDir, `${key}.json`);
    if (existsSync(cached)) {
      const c = JSON.parse(readFileSync(cached, "utf8"));
      return { labels: extractLabelledQuantities(c.text), words: c.words, width: c.width, height: c.height };
    }
    const { createCanvas } = await import("@napi-rs/canvas");
    const page = await (await doc(file)).getPage(sheet.pdfPageNumber);
    const vp1 = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: MAX_EDGE / Math.max(vp1.width, vp1.height) });
    const canvas = createCanvas(Math.round(vp.width), Math.round(vp.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx as any, viewport: vp }).promise;
    if (!worker) {
      const T = (await import("tesseract.js")).default;
      worker = await T.createWorker(lang, 1, { cachePath: cacheDir });
      await worker.setParameters({ tessedit_pageseg_mode: "11" });
    }
    const r = await worker.recognize(canvas.toBuffer("image/png"));
    const words = (r.data.words || []).map((w: any) => ({ text: String(w.text || ""), confidence: Number(w.confidence) || 0, bbox: w.bbox }));
    const out = { text: r.data.text || "", words, width: canvas.width, height: canvas.height };
    writeFileSync(cached, JSON.stringify(out));
    return { labels: extractLabelledQuantities(out.text), words, width: out.width, height: out.height };
  };
  const done = async () => { if (worker) await worker.terminate(); worker = null; };
  return { read, done };
}
