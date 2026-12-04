import React, { useEffect, useMemo, useRef, useState } from "react";
import { X, Loader2, CheckCircle2, AlertTriangle, SlidersHorizontal } from "lucide-react";
import { BlueprintSheet, TakeoffItem } from "../types";
import { Candidate, SOURCE_LABEL, candidatesToTakeoff } from "../engine/candidate";
import { reconcile, rank } from "../engine/reconcile";
import { fromOcr, readCad, readPdf, CadAssumptions } from "../engine/readers";
import { readMarks } from "../engine/marks";
import { readWrittenSizes } from "../engine/writtenSizes";
import { ocrLanguageFor, readPrintedLabels, sheetTexts } from "../utils/ocrLabels";
import { importWithRecovery } from "../utils/lazyImport";
import { t as tr, td } from "../i18n";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  sheet: BlueprintSheet;
  existingItemsCount: number;
  previousCadCount: number;
  onAddItems: (items: TakeoffItem[], opts?: { replaceSheetId?: string }) => void;
  onOpenAdvanced: () => void;
}

const GROUPS: { key: "high" | "medium" | "low"; title: string; hint: string; tone: string }[] = [
  { key: "high", title: tr("مؤكدة"), hint: tr("أكّدها أكثر من مصدر"), tone: "border-emerald-300 bg-emerald-50" },
  { key: "medium", title: tr("للمراجعة"), hint: tr("مصدر واحد موثوق"), tone: "border-slate-200 bg-white" },
  { key: "low", title: tr("تحتاج تحقق"), hint: tr("رقم ناقص أو مشكوك فيه"), tone: "border-rose-200 bg-rose-50/60" },
];

export const AnalyzeSheetModal: React.FC<Props> = ({ isOpen, onClose, sheet, existingItemsCount, previousCadCount, onAddItems, onOpenAdvanced }) => {
  const [cands, setCands] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState("");
  const [pct, setPct] = useState(0);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [replacePrev, setReplacePrev] = useState(true);
  const [assume, setAssume] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem("qto-assume") || "{}"); } catch { return {}; }
  });
  const num = (k: string) => { const n = parseFloat(String(assume[k] ?? "").replace(",", ".")); return n > 0 ? n : 0; };
  const assumptions = (): CadAssumptions => ({ wallHeight: num("wall"), footingDepth: num("foot"), slabThickness: num("slab"), floorSlabThickness: num("sog") });
  const raw = useRef<{ cad: Candidate[]; ocr: Candidate[] }>({ cad: [], ocr: [] });
  const started = useRef(false);

  const apply = () => {
    const all = reconcile([...raw.current.cad, ...raw.current.ocr]).sort((a, b) => rank(a) - rank(b));
    setCands(all);
    setPicked((prev) => {
      const next: Record<string, boolean> = {};
      for (const c of all) next[c.id] = c.id in prev ? prev[c.id] : c.selected;
      return next;
    });
  };

  useEffect(() => {
    if (!isOpen) { started.current = false; raw.current = { cad: [], ocr: [] }; setCands([]); setError(""); return; }
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        if (sheet.dxfData) { raw.current.cad = readCad(sheet, assumptions()); apply(); }
        else if (sheet.pdfVector || sheet.visualTokens?.length) { raw.current.cad = [...(sheet.pdfVector ? readPdf(sheet) : []), ...readMarks(sheet), ...readWrittenSizes(sheet)]; apply(); }
        if (sheet.imageUrl) {
          setBusy(tr("قراءة الأرقام المدوّنة على اللوحة…"));
          const r = await readPrintedLabels(sheet.imageUrl, () => importWithRecovery(() => import("tesseract.js")), (m, p) => { setBusy(m); setPct(p); }, ocrLanguageFor(sheetTexts(sheet)));
          raw.current.ocr = fromOcr(r.quantities);
          apply();
        }
      } catch (e: any) {
        setError(e?.message || tr("تعذرت قراءة بعض المصادر."));
      } finally { setBusy(""); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const setA = (k: string, v: string) => {
    const next = { ...assume, [k]: v };
    setAssume(next);
    try { localStorage.setItem("qto-assume", JSON.stringify(next)); } catch { /* ignore */ }
  };
  // Re-read the CAD geometry whenever an assumption changes (volumes / wall areas appear).
  useEffect(() => {
    if (!isOpen || !sheet.dxfData || !started.current) return;
    raw.current.cad = readCad(sheet, assumptions());
    apply();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assume]);

  const n = useMemo(() => Object.values(picked).filter(Boolean).length, [picked]);
  if (!isOpen) return null;

  const insert = () => {
    const chosen = cands.filter((c) => picked[c.id]);
    if (!chosen.length) return;
    const replace = replacePrev && previousCadCount > 0 && chosen.some((c) => c.sources.includes("cad") || c.sources.includes("pdf") || c.sources.includes("mark"));
    onAddItems(candidatesToTakeoff(chosen, sheet, existingItemsCount), replace ? { replaceSheetId: sheet.id } : undefined);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-3 print:hidden" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-3xl h-[92vh] sm:h-auto sm:max-h-[92dvh] sm:rounded-3xl rounded-t-3xl flex flex-col overflow-hidden text-start" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 bg-slate-900 text-white">
          <div>
            <div className="font-bold">{tr("تحليل اللوحة")}</div>
            <div className="text-[11px] text-slate-300">{sheet.code} — {td(sheet.title)}</div>
          </div>
          <button onClick={onClose} aria-label={tr("إغلاق")} className="p-2 rounded-lg hover:bg-white/10"><X className="w-5 h-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {busy && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm text-slate-700">
              <div className="flex items-center gap-2 font-bold"><Loader2 className="w-4 h-4 animate-spin" /> {busy}</div>
              <div className="mt-2 h-1.5 rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-amber-400 transition-all" style={{ width: `${pct}%` }} /></div>
            </div>
          )}
          {error && <p className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">{error}</p>}

          {sheet.dxfData && (
            <details open className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <summary className="cursor-pointer text-sm font-bold text-slate-800">{tr("أرقام لا يحتويها الرسم (بالمتر) — اتركها فارغة إن لم تعرفها")}</summary>
              <p className="mt-1 text-[11px] text-slate-500 leading-5">{tr("لا أخمّن هذه الأرقام. أدخل ما تعرفه من المواصفات فتظهر الأحجام ومساحات الجدران فوراً.")}</p>
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
                {([["wall", tr("ارتفاع الجدار")], ["foot", tr("عمق القواعد")], ["slab", tr("سمك بلاطة السقف")], ["sog", tr("سمك الأرضية")]] as const).map(([k, label]) => (
                  <label key={k} className="text-[11px] font-semibold text-slate-600">
                    {label}
                    <input inputMode="decimal" value={assume[k] ?? ""} onChange={(e) => setA(k, e.target.value)} placeholder={tr("مثال 0.60")}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-center font-mono text-sm focus:border-amber-500 focus:outline-none" />
                  </label>
                ))}
              </div>
            </details>
          )}

          {!busy && cands.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-300 p-5 text-sm text-slate-600 leading-7">
              {tr("لم أجد كميات جاهزة في هذه اللوحة بالقراءة التلقائية. ملفات PDF المسطّحة تحتاج قياساً بالمقياس: افتح «قياس وأدوات متقدمة» لتعاير المقياس وتقيس الخطوط.")}
            </div>
          )}

          {!busy && (() => {
            // What was actually read from this sheet, so the person can tell "nothing written" from "nothing read".
            const text: string = sheet.dxfData ? ((sheet.dxfData as any).textNotes || []).join(" · ") : sheet.pdfTextContent || (sheet.visualTokens || []).map((t) => t.text).join(" ");
            const unit = sheet.dxfData?.unitInfo;
            return (
              <details open={cands.length === 0} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <summary className="cursor-pointer text-xs font-bold text-slate-700">
                  {tr("النص المقروء من اللوحة ({0})", [text.length ? tr("{0} حرف", [text.length.toLocaleString("en-US")]) : tr("لا يوجد نص")])}
                </summary>
                {unit && <p className="mt-2 text-[11px] text-slate-600">{tr("وحدة الرسم: {0} — معامل التحويل إلى المتر {1}", [unit.name, unit.toMeters])}</p>}
                <p className="mt-2 text-[11px] leading-6 text-slate-700 break-words whitespace-pre-wrap" dir="auto">
                  {text.length ? text.slice(0, 500) + (text.length > 500 ? " …" : "") : tr("لم أجد نصاً قابلاً للنسخ في هذه اللوحة (غالباً صورة أو نص محوّل لخطوط). القراءة الضوئية تعمل على الأرقام المطبوعة فقط.")}
                </p>
              </details>
            );
          })()}

          {GROUPS.map((g) => {
            const rows = cands.filter((c) => c.confidence === g.key);
            if (!rows.length) return null;
            return (
              <section key={g.key}>
                <div className="flex items-baseline gap-2 mb-2">
                  {g.key === "high" ? <CheckCircle2 className="w-4 h-4 text-emerald-600 self-center" /> : g.key === "low" ? <AlertTriangle className="w-4 h-4 text-rose-600 self-center" /> : null}
                  <h3 className="font-extrabold text-slate-900">{g.title} ({rows.length})</h3>
                  <span className="text-[11px] text-slate-500">{g.hint}</span>
                </div>
                <div className="space-y-2">
                  {rows.map((c) => (
                    <label key={c.id} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${g.tone} ${picked[c.id] ? "ring-1 ring-amber-500" : "opacity-75"}`}>
                      <input type="checkbox" className="mt-1.5 w-5 h-5 accent-teal-600" checked={Boolean(picked[c.id])} onChange={(e) => setPicked((p) => ({ ...p, [c.id]: e.target.checked }))} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900 leading-snug">{c.description}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {/* a source tag only says something when several readers agree or it is not the plain file geometry */}
                          {(c.sources.length > 1 || !c.sources.includes("cad")) && c.sources.map((s) => <span key={s} className="rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold px-1.5 py-0.5">{SOURCE_LABEL[s]}</span>)}
                          <span className="text-[10px] text-slate-500">{td(c.category)}</span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-500 leading-relaxed break-words line-clamp-2">{td(c.evidence)}</div>
                        {c.checks.map((t, i) => <div key={i} className="mt-0.5 text-[11px] font-bold text-slate-800">• {t}</div>)}
                      </div>
                      <div className="text-end shrink-0">
                        <div className="font-mono font-extrabold text-lg leading-none text-slate-900">{c.quantity.toLocaleString("en-US", { maximumFractionDigits: 2 })}</div>
                        <div className="text-[11px] text-slate-600 mt-1">{td(c.unit)}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </section>
            );
          })}
        </div>

        <div className="border-t border-slate-200 p-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <button onClick={() => { onClose(); onOpenAdvanced(); }} className="flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-800">
              <SlidersHorizontal className="w-4 h-4" /> {tr("قياس وأدوات متقدمة")}
            </button>
            {previousCadCount > 0 && (
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 ms-auto cursor-pointer">
                <input type="checkbox" checked={replacePrev} onChange={(e) => setReplacePrev(e.target.checked)} /> {tr("حذف بنود الحصر السابقة ({0})", [previousCadCount])}
              </label>
            )}
          </div>
          <button onClick={insert} disabled={n === 0 || !!busy} className="qto-cta w-full rounded-xl py-3 text-sm disabled:opacity-50">
            {tr("إدراج ({0}) بنود في الجدول", [n])}
          </button>
        </div>
      </div>
    </div>
  );
};
