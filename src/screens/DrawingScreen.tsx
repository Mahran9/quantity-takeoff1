import React, { useEffect, useState } from "react";
import { ArrowRight, ChevronDown, ScanLine, Check, Loader2, FolderOpen, ListChecks, X, DraftingCompass, Sparkles, Send } from "lucide-react";
import { BlueprintSheet } from "../types";
import { t, dir, td } from "../i18n";

interface Props {
  /** The sheet on screen; null when the project has no drawing yet (the viewer then shows how to open one). */
  sheet: BlueprintSheet | null;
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
  /** Open the assistant (it reads the open drawing and the takeoff). */
  onAssistant?: () => void;
  /** «تصدير الكميات من المخطط»: how many measurements wait to go into the takeoff, and the button that opens the review. */
  exportPending?: number;
  onExport?: () => void;
}

/** The drawing is the workspace: a slim bar on top and the drawing on the whole page; its items open on demand in a drawer. */
export const DrawingScreen: React.FC<Props> = (props) => {
  if (!props.sheet) return <EmptyViewer onBack={props.onBack} onOpenFile={props.onOpenFile} embedded={props.embedded} />;
  return <SheetViewer {...props} sheet={props.sheet} />;
};

/** No drawing yet: the top bar and the work area both say how to open one. */
const EmptyViewer: React.FC<{ onBack: () => void; onOpenFile?: () => void; embedded?: boolean }> = ({ onBack, onOpenFile, embedded }) => (
  <div className={`${embedded ? "fixed inset-x-0 top-0 bottom-[68px] md:bottom-0 md:start-64 z-20" : "fixed inset-0 z-40"} flex flex-col bg-white qto-fade-in`} dir={dir()}>
    <div className="h-14 shrink-0 flex items-center gap-2 px-2.5 border-b border-slate-200 bg-white">
      <button onClick={onBack} aria-label={t("رجوع")} className="grid h-10 w-10 place-items-center rounded-xl text-slate-700 hover:bg-slate-100">
        <ArrowRight className="w-5 h-5 flip-ltr" />
      </button>
      <h1 className="min-w-0 flex-1 truncate text-[15px] font-extrabold text-slate-900">{t("عارض المخططات")}</h1>
      {onOpenFile && (
        <button onClick={onOpenFile} className="qto-cta flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-[13px]">
          <FolderOpen className="w-[18px] h-[18px]" /><span>{t("فتح ملف")}</span>
        </button>
      )}
    </div>
    <div className="flex flex-1 items-center justify-center p-4" style={{ background: "var(--paper)" }}>
      <div className="flex max-w-md flex-col items-center gap-4 rounded-3xl border border-dashed border-slate-300 px-6 py-12 text-center" style={{ background: "var(--surface)" }}>
        <DraftingCompass className="h-12 w-12 text-teal-600" />
        <h2 className="text-xl font-extrabold text-slate-900">{t("لا يوجد مخطط مفتوح")}</h2>
        <p className="text-[14px] font-semibold leading-7 text-slate-500">{t("افتح ملف أوتوكاد DWG أو DXF أو لوحة PDF: تراه بخلفية داكنة كبرامج الأوتوكاد، بطبقاته وإحداثياته، وتقيس وتعدّ عليه مباشرة.")}</p>
        <p className="text-[12.5px] leading-6 text-slate-500">{t("DWG يُقرأ على جهازك مباشرة (تجريبي). إن لم يُقرأ ملف DWG فاحفظه من الأوتوكاد بصيغة DXF أو اطبعه PDF ثم افتحه.")}</p>
        {onOpenFile && (
          <button onClick={onOpenFile} className="qto-cta flex h-12 items-center gap-2 rounded-xl px-6 text-[15px]">
            <FolderOpen className="h-5 w-5" /> {t("فتح ملف")}
          </button>
        )}
      </div>
    </div>
  </div>
);

const SheetViewer: React.FC<Props & { sheet: BlueprintSheet }> = ({ sheet, sheets, itemCount, onBack, onSelectSheet, onAnalyze, onAuto, children, side, focusedId, embedded, onOpenFile, onAssistant, exportPending = 0, onExport }) => {
  const [pick, setPick] = useState(false);
  /* The drawing gets the whole page; the items open on demand. Wide screens remember the choice, phones always start on the drawing. */
  const [itemsOpen, setItemsOpen] = useState(() => { try { return window.innerWidth >= 1024 && localStorage.getItem("qto_viewer_items_open") === "1"; } catch { return false; } });
  const toggleItems = (open: boolean) => { setItemsOpen(open); try { localStorage.setItem("qto_viewer_items_open", open ? "1" : "0"); } catch { /* private mode */ } };
  /* Picking an item on a narrow screen shows it on the drawing; on wide screens the drawer stays beside it. */
  useEffect(() => { if (focusedId && window.innerWidth < 1024) setItemsOpen(false); }, [focusedId]);
  useEffect(() => {
    if (!itemsOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setItemsOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [itemsOpen]);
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
          <span className="truncate text-[15px] font-extrabold text-slate-900">{td(sheet.title)}</span>
          {sheets.length > 1 && <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />}
        </button>
        {onExport && (
          <button onClick={onExport} className={`relative flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-[13px] font-bold ${exportPending ? "border-teal-600 text-teal-900 bg-teal-50" : "border-slate-300 text-slate-800"}`}
            title={t("تصدير الكميات من المخطط")} aria-label={exportPending ? t("تصدير الكميات من المخطط ({0} جاهز)", [exportPending]) : t("تصدير الكميات من المخطط")}>
            <Send className="w-[18px] h-[18px] flip-ltr" /><span className="hidden xl:inline">{t("تصدير الكميات")}</span>
            {exportPending > 0 && <span className="min-w-[20px] rounded-full bg-teal-600 px-1.5 text-center font-mono text-[11px] leading-5 text-white">{exportPending}</span>}
          </button>
        )}
        <button onClick={runAuto} disabled={reading} className="qto-cta flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-[13px] disabled:opacity-65">
          {reading ? <Loader2 className="w-[18px] h-[18px] animate-spin" /> : <ScanLine className="w-[18px] h-[18px]" />}
          {reading ? t("جارٍ القراءة…") : t("اقرأ واحصر")}
        </button>
        <button onClick={onAnalyze} className="flex h-10 items-center rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-800">
          {t("راجع")}
        </button>
        {side && (
          <button onClick={() => toggleItems(!itemsOpen)} aria-pressed={itemsOpen} aria-controls="qto-viewer-items" title={t("بنود المخطط")}
            className={`relative hidden sm:flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-[13px] font-bold ${itemsOpen ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-300 text-slate-800"}`}>
            <ListChecks className="w-[18px] h-[18px]" /><span>{t("البنود")}</span>
            <span className="min-w-[20px] rounded-full bg-slate-800 px-1.5 text-center font-mono text-[11px] leading-5 text-white">{itemCount}</span>
          </button>
        )}
        {onAssistant && (
          <button onClick={onAssistant} className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-2.5 text-[13px] font-bold text-slate-800" title={t("المساعد")} aria-label={t("المساعد")}>
            <Sparkles className="w-[18px] h-[18px] text-teal-600" /><span className="hidden lg:inline">{t("المساعد")}</span>
          </button>
        )}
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
                  <span className="flex-1 truncate text-sm font-bold text-slate-800">{td(s.title)}</span>
                  {s.id === sheet.id && <Check className="w-4 h-4 text-teal-700" />}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="relative flex-1 min-h-0 flex">
      {side && itemsOpen && (
        <>
          <div className="lg:hidden absolute inset-0 z-30 bg-slate-900/30" onClick={() => setItemsOpen(false)} aria-hidden="true" />
          <div id="qto-viewer-items" role="dialog" aria-label={t("بنود المخطط")}
            className="absolute inset-y-0 end-0 z-30 flex w-full max-w-[380px] flex-col border-s border-slate-200 bg-white shadow-2xl qto-fade-in">
            <div className="flex h-11 shrink-0 items-center gap-2 border-b border-slate-200 px-3">
              <ListChecks className="h-4 w-4 text-teal-700" />
              <h2 className="flex-1 text-[14px] font-extrabold text-slate-900">{t("بنود المخطط")} <span className="font-mono text-[12px] text-slate-500">({itemCount})</span></h2>
              <button onClick={() => toggleItems(false)} aria-label={t("إغلاق البنود")} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            <div className="flex min-h-0 flex-1">{side}</div>
          </div>
        </>
      )}
      {side && !itemsOpen && (
        <button onClick={() => toggleItems(true)} aria-controls="qto-viewer-items"
          className="sm:hidden absolute bottom-12 end-3 z-20 flex h-11 items-center gap-1.5 rounded-full bg-slate-900 px-4 text-[13px] font-bold text-white shadow-lg">
          <ListChecks className="h-[18px] w-[18px]" /> {t("البنود")} <span className="font-mono text-[12px] text-teal-300">{itemCount}</span>
        </button>
      )}
      <div className="flex flex-1 min-w-0 min-h-0 flex-col">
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
