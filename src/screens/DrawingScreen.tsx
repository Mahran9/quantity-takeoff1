import React, { useEffect, useState } from "react";
import { ArrowRight, ChevronDown, ScanLine, Check, Loader2, FolderOpen } from "lucide-react";
import { BlueprintSheet } from "../types";
import { t, dir } from "../i18n";

interface Props {
  sheet: BlueprintSheet;
  sheets: BlueprintSheet[];
  itemCount: number;
  onBack: () => void;
  onSelectSheet: (id: string) => void;
  onAnalyze: () => void;
  onAuto: () => Promise<string>;
  children: React.ReactNode;
  /** The sheets and items list: beside the drawing on wide screens, the «البنود» tab on phones. */
  side?: React.ReactNode;
  /** The item shown on the drawing; on phones choosing one switches back to the drawing tab. */
  focusedId?: string | null;
  /** «العارض» page: sits beside the side menu and above the bottom bar instead of covering them. */
  embedded?: boolean;
  /** Open a drawing file (PDF, DXF, DWG, image) straight from the viewer. */
  onOpenFile?: () => void;
}

/** The drawing is the workspace: a slim bar on top, the drawing, and its items beside it (or a second tab on phones). */
export const DrawingScreen: React.FC<Props> = ({ sheet, sheets, itemCount, onBack, onSelectSheet, onAnalyze, onAuto, children, side, focusedId, embedded, onOpenFile }) => {
  const [pick, setPick] = useState(false);
  const [view, setView] = useState<"drawing" | "items">("drawing");
  useEffect(() => { if (focusedId) setView("drawing"); }, [focusedId]);
  const [msg, setMsg] = useState("");
  const [reading, setReading] = useState(false);
  const runAuto = async () => {
    setReading(true);
    setMsg(t("جارٍ قراءة المخطط…"));
    try { setMsg(await onAuto()); }
    catch { setMsg(t("تعذرت قراءة المخطط. افتح المراجعة للتحقق من الملف.")); }
    finally { setReading(false); }
  };
  return (
    <div className={`${embedded ? "fixed inset-x-0 top-0 bottom-[68px] md:bottom-0 md:start-64 z-20" : "fixed inset-0 z-40"} flex flex-col bg-white qto-fade-in`} dir={dir()}>
      <div className="h-14 shrink-0 flex items-center gap-2 px-2.5 border-b border-slate-200 bg-white relative">
        <button onClick={onBack} aria-label={t("رجوع")} className="grid h-10 w-10 place-items-center rounded-xl text-slate-700 hover:bg-slate-100">
          <ArrowRight className="w-5 h-5 flip-ltr" />
        </button>
        <button onClick={() => sheets.length > 1 && setPick((v) => !v)} className="min-w-0 flex-1 flex items-center gap-1.5 text-start">
          <span className="font-mono text-[12px] font-bold text-teal-800 bg-teal-50 rounded-md px-1.5 py-0.5 shrink-0">{sheet.code}</span>
          <span className="truncate text-[15px] font-extrabold text-slate-900">{sheet.title}</span>
          {sheets.length > 1 && <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />}
        </button>
        <button onClick={runAuto} disabled={reading} className="qto-cta flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-[13px] disabled:opacity-65">
          {reading ? <Loader2 className="w-[18px] h-[18px] animate-spin" /> : <ScanLine className="w-[18px] h-[18px]" />}
          {reading ? t("جارٍ القراءة…") : t("اقرأ واحصر")}
        </button>
        <button onClick={onAnalyze} className="flex h-10 items-center rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-800">
          {t("راجع")}
        </button>
        {onOpenFile && (
          <button onClick={onOpenFile} className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-800" title={t("فتح ملف PDF أو DWG أو DXF")}>
            <FolderOpen className="w-[18px] h-[18px]" /><span className="hidden sm:inline">{t("فتح ملف")}</span>
          </button>
        )}

        {pick && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setPick(false)} />
            <div className="absolute top-14 start-2 end-2 sm:end-auto sm:w-80 z-50 rounded-2xl border border-slate-200 bg-white shadow-xl p-1.5 max-h-[60vh] overflow-y-auto">
              {sheets.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    onSelectSheet(s.id);
                    setPick(false);
                  }}
                  className="w-full flex items-center gap-2.5 rounded-xl px-3 py-3 text-start hover:bg-slate-100"
                >
                  <span className="font-mono text-[12px] font-bold text-teal-800 shrink-0">{s.code}</span>
                  <span className="flex-1 truncate text-sm font-bold text-slate-800">{s.title}</span>
                  {s.id === sheet.id && <Check className="w-4 h-4 text-teal-700" />}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {side && (
        <div className="lg:hidden shrink-0 grid grid-cols-2 gap-1 border-b border-slate-200 bg-slate-50 p-1.5" role="tablist" aria-label={t("مساحة العمل")}>
          {([["drawing", t("المخطط")], ["items", t("البنود ({0})", [itemCount])]] as const).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)}
              className={`h-9 rounded-lg text-[13.5px] font-bold ${view === k ? "bg-white text-slate-900 shadow-sm border border-slate-200" : "text-slate-500"}`}>{label}</button>
          ))}
        </div>
      )}
      <div className="flex-1 min-h-0 flex">
      {side && <div className={`${view === "items" ? "flex" : "hidden"} lg:flex w-full lg:w-[360px] shrink-0 border-e border-slate-200`}>{side}</div>}
      <div className={`${side && view === "items" ? "hidden lg:flex" : "flex"} flex-1 min-w-0 min-h-0 flex-col`}>
      {embedded && sheets.filter((s) => s.fileName !== "لم يتم رفع ملف بعد").length > 1 && (
        <div className="hidden md:flex shrink-0 items-stretch gap-0.5 overflow-x-auto border-b border-slate-200 bg-slate-50 px-1.5 pt-1" role="tablist" aria-label="اللوحات المفتوحة">
          {sheets.filter((s) => s.fileName !== "لم يتم رفع ملف بعد").map((s) => (
            <button key={s.id} role="tab" aria-selected={s.id === sheet.id} onClick={() => onSelectSheet(s.id)} title={s.title}
              className={`flex h-8 max-w-[220px] shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 px-3 -mb-px text-[12px] font-bold ${s.id === sheet.id ? "border-slate-200 bg-white text-slate-900" : "border-transparent text-slate-500 hover:bg-white/60"}`}>
              <span className="font-mono text-[11px] text-teal-800">{s.code}</span>
              <span className="truncate">{s.title}</span>
            </button>
          ))}
        </div>
      )}
      {msg && (
        <div className="shrink-0 flex items-start gap-2 bg-teal-50 px-3 py-2 text-[13px] font-bold leading-6 text-teal-900">
          <span className="flex-1">{msg}</span>
          <button onClick={() => setMsg("")} aria-label={t("إغلاق")} className="px-2 text-teal-800">×</button>
        </div>
      )}
      <div className="flex-1 min-h-0">{children}</div>
      </div>
      </div>
    </div>
  );
};
