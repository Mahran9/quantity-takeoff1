/** Build BlueprintSheets from real files the way the app does (UploadModal + pdfProcessor / DWG reader), without a browser. */
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { extractVectorPaths } from "../../src/utils/pdfVector";
import { findParallelFamily, findPurlinLines } from "../../src/utils/purlinLines";
import { findLabelledMembers } from "../../src/utils/labelledMembers";
import { findMarkedRects, rcBeamKey } from "../../src/utils/markedSections";
import { strokeLabelTexts } from "../../src/utils/strokeOcr";
import { flipArabicNumbers, unmirrorArabicNumbers } from "../../src/utils/pdfText";
import { analyzePdfPaths, calibrateScale, extractTextScale, parseDimensionNumbers, placedNumbers, summarizePdfPage } from "../../src/utils/pdfPlan";

type StrokeReader = ReturnType<typeof import("./strokeNode").nodeStrokeReader>;

export async function loadPdfSheets(file: string, prefix = "S", maxPages = 40, stroke?: StrokeReader): Promise<any[]> {
  const doc = await (pdfjs as any).getDocument({ data: new Uint8Array(readFileSync(file)), useSystemFonts: true, verbosity: 0 }).promise;
  const sheets: any[] = [];
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const textParts: string[] = [];
    const visualTokens = tc.items.filter((i: any) => i.str?.trim()).map((i: any, k: number) => {
      const s = i.str.trim();
      textParts.push(s);
      const tx = (pdfjs as any).Util.transform(vp.transform, i.transform);
      const fh = Math.hypot(tx[2], tx[3]) || 12;
      const x = Math.max(0, Math.min(1, tx[4] / vp.width)), y = Math.max(0, Math.min(1, (tx[5] - fh) / vp.height));
      return { id: `pdf-tok-${p}-${k}`, text: s, x, y, w: Math.max(0.015, Math.min(1 - x, Math.abs(i.width) / vp.width)), h: Math.max(0.015, Math.min(1 - y, fh / vp.height)), source: "pdf_text" };
    });
    const un = unmirrorArabicNumbers(textParts);
    if (un.fixed) { un.texts.forEach((t, i) => { textParts[i] = t; }); visualTokens.forEach((v: any) => { v.text = flipArabicNumbers(v.text); }); }
    let vector: any;
    let strokeLabels: any[] = [];
    try {
      const opList = await page.getOperatorList();
      let oc: any = null;
      try { oc = await doc.getOptionalContentConfig(); } catch { /* none */ }
      const ext = extractVectorPaths(opList, (pdfjs as any).OPS, { resolveLayer: (k: any) => oc?.getGroup?.(k)?.name });
      const [a, b, c, d] = page.view;
      const pg = { width: Math.abs(c - a), height: Math.abs(d - b) };
      const analysis = analyzePdfPaths(ext.paths, pg);
      let numbers = parseDimensionNumbers(textParts);
      let placed = placedNumbers(tc.items, un.fixed ? flipArabicNumbers : undefined);
      const textScale = extractTextScale(textParts.join(" "));
      let scale = calibrateScale(ext.paths, numbers, pg, textScale, placed);
      // As the app does at upload: no sure scale from the text layer → the dimension numbers may be drawn as lines.
      if (stroke && scale.confidence !== "high") {
        const frame = { width: vp.width, height: vp.height, rotate: Number(page.rotate) || 0, toView: (x: number, y: number) => vp.convertToViewportPoint(x, y), toPdf: (x: number, y: number) => vp.convertToPdfPoint(x, y) };
        const r = await stroke.read(file, p, ext.paths, frame);
        if (r.placed.length >= 4) {
          placed = [...placed, ...r.placed];
          numbers = [...numbers, ...r.placed.map((q: any) => q.v)];
          const s2 = calibrateScale(ext.paths, numbers, pg, textScale, placed);
          // Only a scale built by pairing each read number with its own dimension line (high) is taken: matching numbers
          // with lines of the same length anywhere on the sheet gave scales that could not be confirmed (AlUlyaan p1, p8).
          if (s2.confidence === "high") scale = s2;
        }
        visualTokens.push(...r.tokens);
        strokeLabels = strokeLabelTexts(r.tokens, frame);
      }
      vector = summarizePdfPage({ analysis, page: pg, userUnit: page.userUnit || 1, truncated: ext.truncated, scale, numbers });
      if (vector) vector.pageRotate = Number(page.rotate) || 0;
      if (vector && textParts.some((t) => /\bZZ?\s?\d{3}-\d/i.test(t))) {
        const pl = findPurlinLines(ext.paths);
        if (pl) vector.purlinLines = pl;
      }
      if (vector) {
        const lm = findLabelledMembers(ext.paths, tc.items);
        if (lm.length) {
          vector.labelledMembers = lm;
          // A plan whose members are labelled: its evenly spaced family of light lines (purlins) is kept for the engine.
          const fam = findParallelFamily(ext.paths);
          if (fam) vector.parallelFamily = fam;
        }
      }
      // Concrete plans: beam marks written along ground/tie beams, and the rectangle drawn beside each column mark.
      if (vector) {
        const items = [...tc.items, ...strokeLabels];
        const lb = findLabelledMembers(ext.paths, items, rcBeamKey, { extendCollinear: true });
        if (lb.length) vector.labelledBeams = lb;
        const mr = findMarkedRects(ext.paths, items);
        if (strokeLabels.length && (lb.length || mr.length)) vector.marksFromStrokes = true;
        if (mr.length) vector.markedRects = mr;
      }
    } catch { vector = undefined; }
    sheets.push({
      id: `${prefix}-p${p}`, code: `${prefix}-P${p}`, title: `${basename(file)} (صفحة ${p})`, fileType: "pdf", fileName: basename(file),
      // Size of the page image as the app renders it (turned by /Rotate): the bench measures through it.
      renderWidth: vp.width, renderHeight: vp.height,
      pdfPageNumber: p, pdfTotalPages: doc.numPages, pdfTextContent: textParts.join(" "), visualTokens, pdfVector: vector, measurementPins: [], status: "new",
    });
  }
  return sheets;
}

export async function loadDxfSheet(file: string, prefix = "X"): Promise<any> {
  const { parseDxfContent } = await import("../../src/utils/dxfParser");
  const res = parseDxfContent(readFileSync(file, "utf8"));
  return { id: `${prefix}-1`, code: `${prefix}-1`, title: basename(file), fileType: "dxf", fileName: basename(file), dxfData: res, measurementPins: [], status: "new" };
}

export async function loadDwgSheet(file: string, prefix = "D"): Promise<any> {
  const { Dwg_File_Type, LibreDwg } = await import("@mlightcad/libredwg-web");
  const { dwgDatabaseToDxfObject } = await import("../../src/utils/dwgConvert");
  const { analyzeParsedDxfObject } = await import("../../src/utils/dxfParser");
  const buf = readFileSync(file);
  const lib: any = await (LibreDwg as any).create();
  const dwg = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), (Dwg_File_Type as any).DWG);
  const db = lib.convert(dwg);
  lib.dwg_free(dwg);
  const { parsed } = dwgDatabaseToDxfObject(db);
  const res = analyzeParsedDxfObject(parsed);
  return { id: `${prefix}-1`, code: `${prefix}-1`, title: basename(file), fileType: "dxf", fileName: basename(file), dxfData: res, measurementPins: [], status: "new" };
}

export async function loadSheets(files: string[], stroke?: StrokeReader): Promise<any[]> {
  const out: any[] = [];
  let i = 0;
  for (const f of files) {
    i++;
    const ext = extname(f).toLowerCase();
    if (ext === ".pdf") out.push(...(await loadPdfSheets(f, `F${i}`, 40, stroke)));
    else if (ext === ".dwg") out.push(await loadDwgSheet(f, `F${i}`));
    else if (ext === ".dxf") out.push(await loadDxfSheet(f, `F${i}`));
    else throw new Error(`unsupported in bench: ${f}`);
  }
  return out;
}
