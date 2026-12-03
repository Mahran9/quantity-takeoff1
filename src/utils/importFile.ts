import { BlueprintSheet } from "../types";
import { parseDxfContent } from "./dxfParser";
import { renderPdfPage, getPdfPageCount } from "./pdfProcessor";
import { decodeDxfBuffer, explainUnreadableDxf } from "./dxfDecode";
import { importWithRecovery } from "./lazyImport";
import { t } from "../i18n";

const MAX_PAGES = 40;
const MAX_CAD_BYTES = 150 * 1024 * 1024;

/** Turn one dropped file into drawing sheets with sensible defaults (used when several files are added at once).
 *  PDFs give one sheet per page (up to 40), DXF/DWG one sheet, an image one sheet. `n` numbers the file in the batch. */
export async function sheetsFromFile(file: File, n: number): Promise<BlueprintSheet[]> {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const clean = file.name.replace(/\.[^/.]+$/, "");
  const stamp = `${Date.now()}-${n}`;
  const base = { discipline: "إنشائي" as const, fileName: file.name, status: "new" as const, measurementPins: [], createdAt: new Date().toISOString() };

  if (/^(e2k|\$sf|f2k)$/.test(ext)) throw new Error(t("نماذج ETABS/SAFE تُرفع وحدها لأنها تُقرأ كنموذج؛ ارفعها منفردة."));

  if (ext === "pdf") {
    const buffer = await file.arrayBuffer();
    const count = await getPdfPageCount(buffer);
    const end = Math.min(count, MAX_PAGES);
    const out: BlueprintSheet[] = [];
    for (let p = 1; p <= end; p++) {
      const r = await renderPdfPage(buffer, p, 1.8);
      out.push({
        ...base, id: `sheet-${stamp}-p${p}`, code: count > 1 ? `F${n}-P${p}` : `F${n}`,
        title: count > 1 ? t("{0} (صفحة {1})", [clean, p]) : clean, fileType: "pdf", fileSize: `${(file.size / (1024 * 1024)).toFixed(1)} MB`, scale: "1:100",
        imageUrl: r.dataUrl, pdfPageNumber: p, pdfTotalPages: count, pdfTextContent: r.extractedText, visualTokens: r.visualTokens, pdfVector: r.vector || undefined,
      });
    }
    return out;
  }

  if (ext === "dxf" || ext === "dwg") {
    if (file.size > MAX_CAD_BYTES) throw new Error(t("الملف كبير جداً (أكثر من 150 م.ب)"));
    let parsed: any;
    if (ext === "dwg") {
      const { readDwgFile } = await importWithRecovery(() => import("./dwgReader"));
      parsed = (await readDwgFile(await file.arrayBuffer())).result;
      if (!parsed?.layers?.length) throw new Error(t("لم يُعثر على طبقات في ملف DWG"));
    } else {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const bad = explainUnreadableDxf(bytes);
      if (bad) throw new Error(bad);
      parsed = parseDxfContent(decodeDxfBuffer(bytes).text);
      if (!parsed?.layers?.length) throw new Error(t("لم يُعثر على طبقات في ملف DXF"));
    }
    return [{
      ...base, id: `sheet-${stamp}`, code: `CAD-${n}`, title: clean, fileType: "dxf", fileSize: `${(file.size / (1024 * 1024)).toFixed(1)} MB`, scale: "1:100",
      dxfLayers: parsed.layers, dxfRawSummary: parsed, dxfData: parsed,
    }];
  }

  const imageUrl = await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
  return [{ ...base, id: `sheet-${stamp}`, code: `F${n}`, title: clean, fileType: "image", fileSize: `${(file.size / (1024 * 1024)).toFixed(1)} MB`, scale: "1:100", imageUrl }];
}
