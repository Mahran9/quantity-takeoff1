import { importWithRecovery } from "../utils/lazyImport";
import React, { useState } from "react";
import {
  X,
  Upload,
  FileCode2,
  FileText,
  Image as ImageIcon,
  AlertCircle,
  Layers,
} from "lucide-react";
import { BlueprintSheet, DisciplineType, TakeoffItem } from "../types";
import { parseDxfContent } from "../utils/dxfParser";
import { renderPdfPage, getPdfPageCount } from "../utils/pdfProcessor";
import { sheetsFromFile } from "../utils/importFile";
import { decodeDxfBuffer, explainUnreadableDxf } from "../utils/dxfDecode";
import { nextFreeCode, uniquifyCodes } from "../utils/sheetCodes";
import { t, td } from "../i18n";

interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSheetCreated: (sheet: BlueprintSheet) => void;
  onMultipleSheetsCreated?: (sheets: BlueprintSheet[]) => void;
  /** ETABS/SAFE model read: sheet + concrete quantity rows + a one-line Arabic summary. */
  onModelImported?: (sheet: BlueprintSheet, items: TakeoffItem[], message: string) => void;
  existingItemCount?: number;
  /** Codes of the sheets already in the project: new sheets never reuse one. */
  existingCodes?: string[];
}

/** ETABS .e2k, SAFE .$sf / .f2k: text exports of structural models. */
const isModelFile = (name: string) => /\.(e2k|\$sf|f2k)$/i.test(name);

const ACCEPT = ".pdf,.dxf,.dwg,.png,.jpg,.jpeg,.webp,.e2k,.$sf,.f2k";

/** The drawing unit of a CAD file. "auto" = what the file says, checked against the drawing size. */
type CadUnit = "auto" | "mm" | "cm" | "m" | "in";
const CAD_UNITS: Record<Exclude<CadUnit, "auto">, { code: number; name: string; toMeters: number }> = {
  mm: { code: 4, name: t("مليمتر (اختيارك)"), toMeters: 0.001 },
  cm: { code: 5, name: t("سنتيمتر (اختيارك)"), toMeters: 0.01 },
  m: { code: 6, name: t("متر (اختيارك)"), toMeters: 1 },
  in: { code: 1, name: t("بوصة (اختيارك)"), toMeters: 0.0254 },
};

export const UploadModal: React.FC<UploadModalProps> = ({
  isOpen,
  onClose,
  onSheetCreated,
  onMultipleSheetsCreated,
  onModelImported,
  existingItemCount = 0,
  existingCodes = [],
}) => {
  const [cadUnit, setCadUnit] = useState<CadUnit>("auto");
  const [codeEdited, setCodeEdited] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [batch, setBatch] = useState<File[]>([]);
  const [progress, setProgress] = useState("");
  const [fileType, setFileType] = useState<"pdf" | "dxf" | "image" | "model">("pdf");
  const [sheetCode, setSheetCode] = useState("S-01");
  const [sheetTitle, setSheetTitle] = useState("");
  const [discipline, setDiscipline] = useState<DisciplineType>("إنشائي");
  const [scale, setScale] = useState("1:100");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pdfTotalPages, setPdfTotalPages] = useState<number>(1);
  const [selectedPage, setSelectedPage] = useState<number>(1);
  const [importAllPages, setImportAllPages] = useState<boolean>(false);
  const [pageRangeEnd, setPageRangeEnd] = useState<number>(1);
  const [pdfArrayBuffer, setPdfArrayBuffer] = useState<ArrayBuffer | null>(null);

  // The modal stays mounted between uses: without this reset the previous file (and its PDF buffer) is still selected
  // when the next upload starts, and pressing «إضافة» adds the old file again.
  React.useEffect(() => {
    if (isOpen) return;
    setFile(null); setBatch([]); setProgress(""); setError(null); setFileType("pdf"); setSheetCode("S-01"); setSheetTitle("");
    setScale("1:100"); setPdfTotalPages(1); setSelectedPage(1); setImportAllPages(false); setPageRangeEnd(1); setPdfArrayBuffer(null); setIsLoading(false);
    setCadUnit("auto"); setCodeEdited(false); setDragOver(false);
  }, [isOpen]);

  if (!isOpen) return null;

  /** Hands sheets to the app with codes no other sheet uses. */
  const emit = (sheets: BlueprintSheet[]) => {
    const out = uniquifyCodes(sheets, existingCodes);
    if (out.length > 1 && onMultipleSheetsCreated) onMultipleSheetsCreated(out);
    else out.forEach((s) => onSheetCreated(s));
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    return pickFiles(picked);
  };

  const pickFiles = async (picked: File[]) => {
    const selected = picked[0];
    if (!selected) return;
    if (picked.length > 1) {
      setBatch(picked);
      setFile(null);
      setError(null);
      return;
    }
    setBatch([]);

    setError(null);
    setFile(selected);

    const ext = selected.name.split(".").pop()?.toLowerCase() || "";
    const cleanName = selected.name.replace(/\.[^/.]+$/, "");
    setSheetTitle(cleanName);
    setPdfArrayBuffer(null);
    setImportAllPages(false);
    const autoCode = (prefix: string) => { if (!codeEdited) setSheetCode(nextFreeCode(prefix, existingCodes)); };

    if (isModelFile(selected.name)) {
      setFileType("model");
      autoCode(ext === "e2k" ? "ETABS" : "SAFE");
      setDiscipline("إنشائي");
      setScale("—");
    } else if (ext === "dxf" || ext === "dwg") {
      setFileType("dxf");
      autoCode("CAD");
    } else if (ext === "pdf") {
      setFileType("pdf");
      autoCode("PDF");
      try {
        const buffer = await selected.arrayBuffer();
        setPdfArrayBuffer(buffer);
        const count = await getPdfPageCount(buffer);
        setPdfTotalPages(count);
        setSelectedPage(1);
        // Read the whole set by default: schedules (footings, columns) are usually on the last sheets.
        setPageRangeEnd(Math.min(count, 40));
        setImportAllPages(count > 1);
      } catch (err) {
        console.error("PDF preview error:", err);
      }
    } else {
      setFileType("image");
      autoCode("IMG");
    }
  };

  const handleBatchSubmit = async () => {
    setIsLoading(true);
    setError(null);
    const all: BlueprintSheet[] = [];
    const failed: string[] = [];
    for (let i = 0; i < batch.length; i++) {
      const f = batch[i];
      setProgress(t("جارٍ قراءة الملف {0} من {1}: {2}", [i + 1, batch.length, f.name]));
      try { all.push(...(await sheetsFromFile(f, i + 1))); }
      catch (err: any) { failed.push(`${f.name}: ${err?.message || t("تعذرت القراءة")}`); }
    }
    setProgress("");
    setIsLoading(false);
    if (!all.length) { setError(failed.join("\n") || t("لم يُقرأ أي ملف")); return; }
    emit(all);
    if (failed.length) window.alert(t("قُرئت {0} لوحة، وتعذّر:\n{1}", [all.length, failed.join("\n")]));
    setBatch([]);
    onClose();
  };

  const handleUploadSubmit = async () => {
    if (batch.length > 1) return handleBatchSubmit();
    if (!file) {
      setError(t("يرجى اختيار ملف المخطط (PDF أو DXF أو صورة)"));
      return;
    }

    if (codeEdited && sheetCode && existingCodes.includes(sheetCode)) {
      setError(t("الكود {0} مستخدم للوحة أخرى في المشروع. اختر كوداً آخر أو اتركه فارغاً ليُقترح تلقائياً.", [sheetCode]));
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      if (fileType === "model") {
        const { readStructuralModel, modelToTakeoffItems, modelPlanSvg } = await import("../utils/csiModel");
        const model = readStructuralModel(await file.text());
        const title = sheetTitle || file.name;
        const sheet: BlueprintSheet = {
          id: `sheet-${Date.now()}`,
          code: sheetCode || (model.program === "ETABS" ? "ETABS-01" : "SAFE-01"),
          title,
          discipline: "إنشائي",
          fileType: "image",
          fileName: file.name,
          fileSize: `${(file.size / 1024).toFixed(0)} KB`,
          scale: "—",
          imageUrl: modelPlanSvg(model, `${model.program} — ${title}`),
          status: "completed",
          summary: model.warnings.join("\n"),
          measurementPins: [],
          createdAt: new Date().toISOString(),
        };
        const { items, skipped } = modelToTakeoffItems(model, sheet, existingItemCount);
        if (!items.length) throw new Error([t("لم أجد عناصر خرسانية في النموذج."), ...model.warnings].join(" "));
        if (skipped.length) sheet.summary = [sheet.summary, t("لم يُضف للجدول:"), ...skipped].filter(Boolean).join("\n");
        const total = items.reduce((s, i) => s + i.quantity, 0);
        const n = items.length === 1 ? t("بند واحد") : items.length === 2 ? t("بندان") : t("{0} بنداً", [items.length]);
        const msg = t("قُرئ نموذج {0}: {1}، إجمالي {2} م³ خرسانة.{3}", [model.program, n, total.toLocaleString("en-US", { maximumFractionDigits: 1 }), skipped.length ? t(" تُرك {0} من عناصر النمذجة خارج الجدول للمراجعة.", [skipped.length]) : ""]);
        const [unique] = uniquifyCodes([sheet], existingCodes);
        if (onModelImported) onModelImported(unique, items, msg);
        else onSheetCreated(unique);
        onClose();
        return;
      }

      if (fileType === "pdf" && pdfArrayBuffer && importAllPages && pdfTotalPages > 1) {
        const start = Math.max(1, Math.min(selectedPage, pdfTotalPages));
        const end = Math.max(start, Math.min(pageRangeEnd, pdfTotalPages));
        const createdSheets: BlueprintSheet[] = [];

        for (let p = start; p <= end; p++) {
          setProgress(t("جارٍ قراءة الصفحة {0} من {1}…", [p - start + 1, end - start + 1]));
          const rendered = await renderPdfPage(pdfArrayBuffer, p, 1.8);
          createdSheets.push({
            id: `sheet-${Date.now()}-p${p}`,
            code: `${sheetCode || nextFreeCode("PDF", existingCodes)}-P${p}`,
            title: t("{0} (صفحة {1})", [sheetTitle || file.name, p]),
            discipline,
            fileType: "pdf",
            fileName: file.name,
            fileSize: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
            scale: scale || "1:100",
            imageUrl: rendered.dataUrl,
            pdfPageNumber: p,
            pdfTotalPages,
            pdfTextContent: rendered.extractedText,
            visualTokens: rendered.visualTokens,
            pdfVector: rendered.vector || undefined,
            status: "new",
            measurementPins: [],
            createdAt: new Date().toISOString(),
          });
        }

        setProgress("");
        emit(createdSheets);
        onClose();
        return;
      }

      let imageUrl: string | undefined = undefined;
      let dxfRawSummary: any = undefined;
      let dxfLayers: any = undefined;
      let pdfTextContent: string | undefined = undefined;
      let visualTokens: any = undefined;
      let pdfVector: any = undefined;

      const isDwg = /\.dwg$/i.test(file.name);
      if (fileType === "dxf" && isDwg) {
        if (file.size > 150 * 1024 * 1024) {
          throw new Error(t("ملف DWG كبير جداً (أكثر من 150 م.ب). احفظه DXF بطبقات أقل ثم أعد المحاولة."));
        }
        const { readDwgFile } = await importWithRecovery(() => import("../utils/dwgReader"));
        const { result: parsedDwg } = await readDwgFile(await file.arrayBuffer());
        if (!parsedDwg.layers || parsedDwg.layers.length === 0) {
          throw new Error(t("لم يُعثر على طبقات في ملف DWG. احفظه DXF أو صدّره PDF."));
        }
        dxfRawSummary = parsedDwg;
        dxfLayers = parsedDwg.layers;
      } else if (fileType === "dxf") {
        if (file.size > 150 * 1024 * 1024) {
          throw new Error(t("ملف DXF كبير جداً (أكثر من 150 م.ب). صدّره بطبقات أقل أو قسّمه ثم أعد المحاولة."));
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const unreadable = explainUnreadableDxf(bytes);
        if (unreadable) throw new Error(unreadable);
        const decoded = decodeDxfBuffer(bytes);
        const parsed = parseDxfContent(decoded.text);
        if (!parsed || !parsed.layers || parsed.layers.length === 0) {
          throw new Error(t("لم يُعثر على طبقات أو عناصر في ملف DXF. تأكد أنه ملف DXF نصي سليم (وليس DWG أو DXF ثنائي)."));
        }
        dxfRawSummary = parsed;
        dxfLayers = parsed.layers;
      }
      // The person's unit choice wins over the file header (quantities are scaled from unitInfo at extraction).
      if (fileType === "dxf" && dxfRawSummary && cadUnit !== "auto") {
        dxfRawSummary = { ...dxfRawSummary, unitInfo: { ...CAD_UNITS[cadUnit], guessed: false } };
      }
      if (fileType === "pdf" && pdfArrayBuffer) {
        const rendered = await renderPdfPage(pdfArrayBuffer, selectedPage, 2.0);
        imageUrl = rendered.dataUrl;
        pdfTextContent = rendered.extractedText;
        visualTokens = rendered.visualTokens;
        pdfVector = rendered.vector || undefined;
      } else if (fileType === "image") {
        const reader = new FileReader();
        imageUrl = await new Promise<string>((resolve) => {
          reader.onload = () => resolve(reader.result as string);
          reader.readAsDataURL(file);
        });
      }

      const newSheet: BlueprintSheet = {
        id: `sheet-${Date.now()}`,
        code: sheetCode || "PLN-01",
        title: sheetTitle || file.name,
        discipline,
        fileType: fileType as BlueprintSheet["fileType"],
        fileName: file.name,
        fileSize: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
        scale: scale || "1:100",
        imageUrl,
        pdfPageNumber: fileType === "pdf" ? selectedPage : undefined,
        pdfTotalPages: fileType === "pdf" ? pdfTotalPages : undefined,
        pdfTextContent,
        visualTokens,
        pdfVector,
        dxfLayers,
        dxfRawSummary,
        dxfData: fileType === "dxf" ? dxfRawSummary : undefined,
        status: "new",
        measurementPins: [],
        createdAt: new Date().toISOString(),
      };

      emit([newSheet]);
      onClose();
    } catch (err: any) {
      console.error("Error creating sheet from file:", err);
      setError(err?.message || t("حدث خطأ أثناء معالجة ملف المخطط."));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-xl w-full max-h-[92dvh] overflow-y-auto text-start">
        <div className="bg-slate-900 text-white px-5 py-4 sticky top-0 z-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center">
              <Upload className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2 className="text-base font-bold">{t("إضافة مخطط هندسي جديد")}</h2>
              <p className="text-xs text-slate-400">
                {t("PDF، أوتوكاد DXF/DWG، الصور، ونماذج ETABS/SAFE")}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-4">
          <label
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = Array.from(e.dataTransfer.files || []); if (f.length) pickFiles(f); }}
            className={`block border-2 border-dashed ${dragOver ? "border-amber-400 bg-amber-50" : "border-slate-300 bg-slate-50"} hover:border-amber-400 rounded-2xl p-6 text-center cursor-pointer transition-all`}
          >
            <input type="file" multiple accept={ACCEPT} onChange={handleFileChange} className="sr-only" />
            <div className="flex justify-center gap-3 mb-2 text-slate-400">
              <FileText className="w-6 h-6 text-slate-400" />
              <FileCode2 className="w-6 h-6 text-slate-400" />
              <ImageIcon className="w-6 h-6 text-slate-400" />
            </div>
            <div className="text-sm font-bold text-slate-800">
              {batch.length > 1 ? t("{0} ملفات محددة", [batch.length]) : file ? file.name : t("اختر ملفاً أو اسحبه إلى هنا")}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              {file && batch.length <= 1
                ? t("{0} — اضغط لاختيار ملف آخر", [file.size >= 1024 * 1024 ? t("{0} م.ب", [(file.size / (1024 * 1024)).toFixed(1)]) : t("{0} ك.ب", [Math.max(1, Math.round(file.size / 1024))])])
                : t("PDF · DXF · DWG · صورة · نموذج ETABS / SAFE — تتم القراءة على جهازك بدون إنترنت")}
            </div>
          </label>

          {batch.length <= 1 && file && fileType === "dxf" && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <label className="text-xs font-bold text-slate-700 block mb-1" htmlFor="cad-unit">{t("وحدة الرسم في ملف الكاد")}</label>
              <select id="cad-unit" value={cadUnit} onChange={(e) => setCadUnit(e.target.value as CadUnit)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm">
                <option value="auto">{t("تلقائي — من الملف، ويُصحَّح إن خالف أبعاد الرسم")}</option>
                <option value="mm">{t("مليمتر")}</option>
                <option value="cm">{t("سنتيمتر")}</option>
                <option value="m">{t("متر")}</option>
                <option value="in">{t("بوصة")}</option>
              </select>
              <p className="text-[11px] text-slate-500 mt-1 leading-5">{t("خطأ الوحدة يضرب المساحات بمليون. إن عرفت وحدة الرسم فاخترها؛ الوحدة المستخدمة ومعامل التحويل يظهران مع كل كمية.")}</p>
            </div>
          )}

          {isLoading && progress && batch.length <= 1 && (
            <div className="text-xs font-bold text-slate-700">{progress}</div>
          )}

          {fileType === "model" && file && (
            <div className="p-3 rounded-xl bg-teal-50 border border-teal-200 text-xs text-teal-900 leading-6">
              {t("نموذج إنشائي: تُحسب خرسانة الأعمدة والكمرات والبلاطات والجدران (ETABS) والقواعد (SAFE) من أبعاد النموذج نفسه، دوراً دوراً، وتُضاف للجدول مباشرة.")}
            </div>
          )}

          {file && /\.dwg$/i.test(file.name) && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-6">
              {t("قراءة DWG مباشرة")} <b>{t("تجريبية")}</b>{t(". راجع الطبقات والكميات قبل الاعتماد، وإن بدت الأرقام غريبة فاحفظ الملف DXF من AutoCAD وأعد رفعه.")}
            </div>
          )}

          {batch.length > 1 && (
            <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs leading-6 text-teal-900">
              <b>{t("{0} ملفات تُقرأ دفعة واحدة", [batch.length])}</b> {t("وتظهر كمياتها كلها في جدول واحد. ملفات PDF تُقرأ كل صفحاتها (حتى 40 صفحة للملف).")}
              <ul className="mt-1 max-h-32 list-disc overflow-y-auto ps-5 font-mono text-[11px]">
                {batch.map((f) => <li key={f.name + f.size}>{f.name}</li>)}
              </ul>
              {progress && <div className="mt-2 font-bold">{progress}</div>}
            </div>
          )}

          {batch.length <= 1 && fileType === "pdf" && pdfTotalPages > 1 && (
            <div className="p-4 rounded-2xl bg-cyan-50 border border-cyan-200 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-cyan-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-cyan-600" />
                  {t("ملف PDF متعدد الصفحات ({0} صفحة)", [pdfTotalPages])}
                </span>
                <label className="flex items-center gap-2 text-xs font-bold text-cyan-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importAllPages}
                    onChange={(e) => setImportAllPages(e.target.checked)}
                    className="rounded"
                  />
                  <span>{t("استيراد نطاق صفحات دفعة واحدة")}</span>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 block mb-1">
                    {importAllPages ? t("من صفحة:") : t("رقم الصفحة:")}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={pdfTotalPages}
                    value={selectedPage}
                    onChange={(e) => setSelectedPage(Math.max(1, Math.min(pdfTotalPages, Number(e.target.value))))}
                    className="w-full px-3 py-1.5 rounded-lg border border-cyan-300 bg-white font-mono text-sm"
                  />
                </div>
                {importAllPages && (
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 block mb-1">{t("إلى صفحة:")}</label>
                    <input
                      type="number"
                      min={selectedPage}
                      max={pdfTotalPages}
                      value={pageRangeEnd}
                      onChange={(e) => setPageRangeEnd(Math.max(selectedPage, Math.min(pdfTotalPages, Number(e.target.value))))}
                      className="w-full px-3 py-1.5 rounded-lg border border-cyan-300 bg-white font-mono text-sm"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {batch.length <= 1 && file && (<details className="rounded-xl border border-slate-200 p-3">
            <summary className="text-xs font-bold text-slate-700 cursor-pointer">{t("تفاصيل اللوحة (اختياري): {0} · {1}", [sheetCode || "—", td(discipline)])}</summary>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">{t("كود اللوحة")}</label>
              <input type="text" value={sheetCode} onChange={(e) => { setSheetCode(e.target.value); setCodeEdited(e.target.value.trim() !== ""); }} className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-sm" />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">{t("مقياس الرسم")}</label>
              <input type="text" value={scale} onChange={(e) => setScale(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-sm" />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">{t("عنوان اللوحة")}</label>
              <input type="text" value={sheetTitle} onChange={(e) => setSheetTitle(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-600 block mb-1">{t("التخصص")}</label>
              <select value={discipline} onChange={(e) => setDiscipline(e.target.value as DisciplineType)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm">
                <option value="إنشائي">{t("إنشائي")}</option>
                <option value="معماري">{t("معماري")}</option>
                <option value="صحي وتغذية">{t("صحي وتغذية")}</option>
                <option value="كهرباء وإنارة">{t("كهرباء وإنارة")}</option>
                <option value="ميكانيك وتكييف">{t("ميكانيك وتكييف")}</option>
                <option value="تشطيبات وديكور">{t("تشطيبات وديكور")}</option>
                <option value="أعمال الموقع العام">{t("أعمال الموقع العام")}</option>
              </select>
            </div>
            </div>
          </details>)}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button onClick={onClose} className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100">
              {t("إلغاء")}
            </button>
            <button
              onClick={handleUploadSubmit}
              disabled={isLoading || (!file && batch.length < 2)}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs sm:text-sm font-bold"
            >
              {isLoading ? t("جاري المعالجة والفهرسة...") : batch.length > 1 ? t("إضافة {0} ملفات وبدء الحصر", [batch.length]) : t("إضافة اللوحة وبدء الحصر")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
