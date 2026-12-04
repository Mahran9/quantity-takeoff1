import React, { useState } from "react";
import { Printer, FileSpreadsheet, Plus, ListChecks, Check, ChevronLeft, Settings2, RefreshCw, Loader2, Layers, FileSignature, TrendingUp } from "lucide-react";
import { ProjectMetadata, BlueprintSheet, TakeoffItem, ProjectContract, ProjectPhase } from "../types";
import { overallProgress } from "../utils/projectExecution";
import { buildQuotation } from "../utils/quotation";
import { getLastBackup } from "../utils/projectStorage";
import { PWAInstallButton } from "../components/PWAInstallButton";
import { APP_BUILD, Tab } from "../components/Nav";
import { t as tr, td, dateLocale, dir } from "../i18n";

interface Props {
  metadata: ProjectMetadata;
  sheets: BlueprintSheet[];
  items: TakeoffItem[];
  onTab: (t: Tab) => void;
  /** Back to «الرئيسية», the list of projects. */
  onBack: () => void;
  onUpload: () => void;
  onQuotation: () => void;
  onExcel: () => void;
  onAutoAll: () => Promise<string>;
  /** Client, currency, tax: kept in the project settings, out of the way of the takeoff. */
  onProjectSettings: () => void;
  /** Opens the drawing workspace on the first sheet with items still under review. */
  onReview: () => void;
  /** For the «last backup» note in the project bar. */
  projectId?: string;
  contract?: ProjectContract;
  phases?: ProjectPhase[];
}

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const isApproved = (i: TakeoffItem) => i.reviewStatus === "approved" || !!i.isVerified;

/** The open project: where it stands, the one next thing to do, and the money split by review state. */
export const HomeScreen: React.FC<Props> = ({ metadata, sheets, items, onTab, onUpload, onQuotation, onExcel, onAutoAll, onProjectSettings, onReview, onBack, projectId, contract, phases }) => {
  const live = items.filter((i) => i.reviewStatus !== "rejected");
  const approvedItems = live.filter(isApproved);
  const pendingItems = live.filter((i) => !isApproved(i));
  const rejected = items.filter((i) => i.reviewStatus === "rejected");
  // The headline is the approved total; lines under review are shown apart, never added silently.
  const qa = buildQuotation(approvedItems, metadata.taxRate);
  const priced = live.filter((i) => i.unitPrice > 0).length;
  const value = (list: TakeoffItem[]) => list.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0);
  const [refreshing, setRefreshing] = useState(false);
  const [autoMsg, setAutoMsg] = useState("");
  const [autoRunning, setAutoRunning] = useState(false);

  // Drops the offline copy of the app (service worker + caches) and reloads. Saved projects are untouched.
  const refreshApp = async () => {
    setRefreshing(true);
    try {
      const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
      await Promise.all(regs.map((r) => r.unregister()));
      const keys = (await caches?.keys?.()) || [];
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {
      /* reload anyway */
    }
    window.location.reload();
  };
  const runAutoTakeoff = async () => {
    setAutoRunning(true);
    setAutoMsg(tr("جارٍ قراءة الأبعاد والأرقام المكتوبة في اللوحات…"));
    try { setAutoMsg(await onAutoAll()); }
    catch { setAutoMsg(tr("تعذرت قراءة بعض اللوحات. افتح تحليل اللوحة لمراجعتها.")); }
    finally { setAutoRunning(false); }
  };

  // Progress only: the menu is the one place to move between screens.
  const steps = [
    { n: 1, title: tr("المخططات"), line: sheets.length ? tr("{0} لوحة", [sheets.length]) : tr("لم تُرفع بعد"), done: sheets.length > 0 },
    { n: 2, title: tr("الحصر والمراجعة"), line: live.length ? tr("{0} من {1} معتمد", [approvedItems.length, live.length]) : tr("لم يبدأ"), done: live.length > 0 && !pendingItems.length },
    { n: 3, title: tr("التسعير والتصدير"), line: live.length ? tr("{0} من {1} مسعّر", [priced, live.length]) : tr("لم يبدأ"), done: live.length > 0 && priced === live.length },
  ];
  const current = steps.find((s) => !s.done)?.n ?? 0;

  const lastBackup = projectId ? getLastBackup(projectId) : null;
  const backupLine = lastBackup ? tr("آخر نسخة احتياطية {0}", [new Date(lastBackup).toLocaleDateString(dateLocale())]) : tr("لا نسخة احتياطية بعد");

  const nextAction =
    !sheets.length ? null
    : !live.length ? { label: autoRunning ? tr("جارٍ قراءة اللوحات…") : tr("اقرأ الأبعاد واحصر الكميات"), run: runAutoTakeoff, hint: tr("يقرأ هندسة ملفات CAD والنصوص والأرقام المطبوعة على جهازك.") }
    : pendingItems.length ? { label: tr("راجع {0} بند لم يُعتمد", [pendingItems.length]), run: onReview, hint: tr("تُفتح اللوحة: كل بند بجانب المخطط مع مصدره ومعادلته؛ اعتمده أو ارفضه مع ذكر السبب.") }
    : priced < live.length ? { label: tr("سعّر {0} بند", [live.length - priced]), run: () => onTab("price"), hint: tr("الأسعار من قائمة أسعارك أو تكتبها.") }
    : { label: tr("عرض السعر"), run: onQuotation, hint: tr("كل البنود معتمدة ومسعّرة.") };

  return (
    <div className="flex flex-col gap-4">
      <button onClick={onBack} className="flex items-center gap-1 self-start pt-1 text-[13px] font-bold text-teal-700">
        <span aria-hidden="true">{dir() === "rtl" ? "→" : "←"}</span> {tr("الرئيسية")}
      </button>
      <section className="card p-4">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[20px] font-extrabold text-slate-900">{metadata.projectName}</h1>
            <div className="truncate text-[12px] font-semibold text-slate-500">
              <span className="font-mono">{metadata.projectCode}</span>{tr("{0} · محفوظ على هذا الجهاز ✓ · {1}", [metadata.clientName ? ` · ${metadata.clientName}` : "", backupLine])}
            </div>
          </div>
          <button onClick={onProjectSettings} className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-800 shrink-0">
            <Settings2 className="w-4 h-4" /> {tr("إعدادات المشروع")}
          </button>
        </div>
        <ol className="mt-4 flex items-start" aria-label={tr("مراحل العمل")}>
          {steps.map((s, i) => (
            <li key={s.n} className="flex flex-1 items-start" aria-current={current === s.n ? "step" : undefined}>
              <div className="flex min-w-0 flex-1 flex-col items-center text-center">
                <span className={`grid h-7 w-7 place-items-center rounded-full border-2 text-[12px] font-extrabold ${s.done ? "border-teal-600 bg-teal-600 text-white" : current === s.n ? "border-teal-600 text-teal-700" : "border-slate-300 text-slate-500"}`}>
                  {s.done ? <Check className="w-4 h-4" /> : s.n}
                </span>
                <span className={`mt-1 text-[12.5px] font-extrabold leading-5 ${current === s.n ? "text-slate-900" : "text-slate-600"}`}>{s.title}</span>
                <span className="text-[11px] font-semibold leading-4 text-slate-500">{s.done ? tr("تم · ") : current === s.n ? tr("الحالية · ") : ""}{s.line}</span>
              </div>
              {i < steps.length - 1 && <span aria-hidden="true" className={`mt-3.5 h-0.5 w-6 shrink-0 sm:w-12 ${s.done ? "bg-teal-600" : "bg-slate-200"}`} />}
            </li>
          ))}
        </ol>
      </section>

      {sheets.length === 0 && items.length === 0 ? (
        <section className="card p-6 text-center">
          <h2 className="text-xl font-extrabold text-slate-900">{tr("ابدأ برفع المخططات")}</h2>
          <p className="mt-1 text-[13px] leading-6 text-slate-500 font-semibold">{tr("PDF · DXF · DWG · صورة · نموذج ETABS / SAFE")}</p>
          <button onClick={onUpload} className="qto-cta mt-4 w-full h-16 rounded-2xl text-[17px] flex items-center justify-center gap-2">
            <Plus className="w-6 h-6" /> {tr("رفع المخططات")}
          </button>
          <div className="mt-4 rounded-xl bg-slate-50 p-3 text-start text-[12.5px] leading-6 text-slate-600">
            <b className="text-slate-800">{tr("على جهازك بلا إنترنت:")}</b> {tr("قراءة الملفات والحصر والمراجعة والتسعير والتصدير، والمشروع محفوظ في هذا المتصفح.")}
            <br />
            <b className="text-slate-800">{tr("لا يُرسل شيء إلى الإنترنت:")}</b> {tr("لا رفع للوحات ولا خدمات ذكاء اصطناعي خارجية.")}
          </div>
        </section>
      ) : (
        <>
          {nextAction && (
            <section className="card p-4">
              <button onClick={nextAction.run} disabled={autoRunning} className="qto-cta w-full h-14 rounded-xl text-[15px] flex items-center justify-center gap-2 disabled:opacity-65">
                {autoRunning ? <Loader2 className="w-5 h-5 animate-spin" /> : <ChevronLeft className="w-5 h-5 flip-ltr" />}
                {nextAction.label}
              </button>
              <p className="mt-2 text-[12.5px] leading-6 text-slate-500 font-semibold">{nextAction.hint}</p>
              {autoMsg && <p role="status" className="mt-2 rounded-lg bg-teal-50 px-3 py-2 text-[13px] font-bold text-teal-900">{autoMsg}</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={onUpload} className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-800"><Plus className="w-4 h-4" /> {tr("إضافة مخطط")}</button>
                {live.length > 0 && (
                  <button onClick={runAutoTakeoff} disabled={autoRunning} className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-800 disabled:opacity-60"><ListChecks className="w-4 h-4" /> {tr("أعد قراءة اللوحات")}</button>
                )}
              </div>
            </section>
          )}

          {live.length + rejected.length > 0 && (
            <section className="card p-4">
              <div className="text-[13px] text-slate-500 font-bold">{tr("إجمالي البنود المعتمدة شامل الضريبة {0}%", [metadata.taxRate])}</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-[34px] leading-none font-extrabold font-mono text-slate-900">{money(qa.grandTotal)}</span>
                <span className="text-base font-bold text-slate-500">{td(metadata.currencySymbol)}</span>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                {([
                  [tr("معتمد"), tr("يدخل في الإجمالي والتسعير"), approvedItems, "border-teal-300 bg-teal-50 text-teal-800"],
                  [tr("قيد المراجعة"), tr("خارج الإجمالي حتى يُعتمد"), pendingItems, "border-amber-300 bg-amber-50 text-amber-800"],
                  [tr("مرفوض"), tr("يبقى في السجل فقط"), rejected, "border-rose-300 bg-rose-50 text-rose-800"],
                ] as const).map(([label, rule, list, tone]) => (
                  <div key={label} className={`rounded-xl border px-2 py-2.5 ${tone}`}>
                    <span className="block text-[12.5px] font-extrabold">{label}</span>
                    <span className="block text-[20px] font-extrabold font-mono text-slate-900">{list.length}</span>
                    <span className="block text-[11px] font-mono text-slate-600">{money(value(list))}</span>
                    <span className="mt-0.5 block text-[10.5px] font-semibold leading-4 text-slate-500">{rule}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <button onClick={onQuotation} className="qto-cta flex h-11 items-center justify-center gap-2 rounded-xl text-sm"><Printer className="w-[18px] h-[18px]" /> {tr("عرض السعر")}</button>
                <button onClick={onExcel} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 text-sm font-bold text-slate-800"><FileSpreadsheet className="w-[18px] h-[18px]" /> {tr("جدول Excel")}</button>
              </div>
            </section>
          )}
        </>
      )}

      <section className="card p-2" aria-label={tr("ملفات المشروع")}>
        <h2 className="px-2 pt-2 pb-1 text-[13px] font-extrabold text-slate-500">{tr("ملفات المشروع")}</h2>
        <ul className="flex flex-col">
          {([
            { n: 1, Icon: Layers, title: tr("المخططات"), line: sheets.length ? tr("{0} لوحة", [sheets.length]) : tr("لم تُرفع بعد"), go: () => onTab("sheets"), ok: sheets.length > 0 },
            { n: 2, Icon: ListChecks, title: tr("حصر الكميات"), line: live.length ? tr("{0} بند · {1} معتمد", [live.length, approvedItems.length]) : tr("لم يبدأ"), go: () => onTab("items"), ok: live.length > 0 && !pendingItems.length },
            { n: 3, Icon: Printer, title: tr("عرض السعر"), line: approvedItems.length ? tr("{0} {1} شامل الضريبة", [money(qa.grandTotal), td(metadata.currencySymbol)]) : tr("لا بنود معتمدة بعد"), go: onQuotation, ok: approvedItems.length > 0 && priced === live.length },
            { n: 4, Icon: FileSignature, title: tr("العقد"), line: contract && (contract.number || contract.files.length || contract.value) ? [contract.number && tr("رقم {0}", [contract.number]), contract.files.length ? tr("{0} ملف", [contract.files.length]) : tr("بلا ملف موقّع"), contract.value ? `${money(contract.value)} ${td(metadata.currencySymbol)}` : ""].filter(Boolean).join(" · ") : tr("لم يُحفظ بعد"), go: () => onTab("contract"), ok: !!contract?.files.length },
            { n: 5, Icon: TrendingUp, title: tr("مراحل التنفيذ"), line: phases?.length ? tr("{0}% منجز · {1} مرحلة", [overallProgress(phases), phases.length]) : tr("لم تُحدد بعد"), go: () => onTab("phases"), ok: !!phases?.length && overallProgress(phases) >= 100 },
          ]).map(({ n, Icon, title, line, go, ok }) => (
            <li key={n}>
              <button onClick={go} className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-start hover:bg-slate-50">
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${ok ? "bg-teal-50 text-teal-700" : "bg-slate-100 text-slate-600"}`}><Icon className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14.5px] font-extrabold text-slate-900">{title}</span>
                  <span className="block truncate text-[12px] font-semibold text-slate-500">{line}</span>
                </span>
                {ok && <Check className="h-4 w-4 shrink-0 text-teal-600" aria-label={tr("مكتمل")} />}
                <ChevronLeft className="h-5 w-5 shrink-0 text-slate-400 flip-ltr" />
              </button>
            </li>
          ))}
        </ul>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-500">
        <PWAInstallButton />
        <button onClick={refreshApp} disabled={refreshing} className="flex items-center gap-1.5 font-bold text-slate-600">
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? tr("جارٍ التحديث…") : tr("تحديث التطبيق")}
        </button>
        <span className="text-[11px] text-slate-400">{tr("الإصدار")} <span className="font-mono" dir="ltr">{APP_BUILD}</span></span>
      </footer>
    </div>
  );
};
