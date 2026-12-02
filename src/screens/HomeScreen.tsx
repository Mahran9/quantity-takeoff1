import React, { useState } from "react";
import {
  Printer,
  FileSpreadsheet,
  Plus,
  Layers,
  ListChecks,
  Receipt,
  Check,
  ChevronLeft,
  FolderKanban,
  ScanSearch,
  Settings,
  RefreshCw,
  Loader2,
} from "lucide-react";
import { ProjectMetadata, BlueprintSheet, TakeoffItem } from "../types";
import { buildQuotation } from "../utils/quotation";
import { getLastBackup } from "../utils/projectStorage";
import { PWAInstallButton } from "../components/PWAInstallButton";
import { APP_BUILD, Tab } from "../components/Nav";

interface Props {
  metadata: ProjectMetadata;
  setMetadata: React.Dispatch<React.SetStateAction<ProjectMetadata>>;
  sheets: BlueprintSheet[];
  items: TakeoffItem[];
  onTab: (t: Tab) => void;
  onUpload: () => void;
  onQuotation: () => void;
  onExcel: () => void;
  onAutoAll: () => Promise<string>;
  onProjects: () => void;
  onVisualSearch: () => void;
  onSettings: () => void;
  onPriceBook: () => void;
  /** For the «last backup» note in the project bar. */
  projectId?: string;
}

const SYMBOLS: Record<string, string> = { SAR: "ر.س", AED: "د.إ", USD: "$", EGP: "ج.م", QAR: "ر.ق", KWD: "د.ك" };
const CURRENCIES: [string, string][] = [
  ["SAR", "ريال سعودي"],
  ["AED", "درهم إماراتي"],
  ["USD", "دولار أمريكي"],
  ["EGP", "جنيه مصري"],
  ["QAR", "ريال قطري"],
  ["KWD", "دينار كويتي"],
];

/** Counts up to the new value so a changed total is noticed. */
const CountUp: React.FC<{ value: number }> = ({ value }) => {
  const [shown, setShown] = useState(value);
  const from = React.useRef(value);
  React.useEffect(() => {
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || from.current === value) { from.current = value; setShown(value); return; }
    const a = from.current, b = value, t0 = performance.now(), D = 800;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3);
      setShown(a + (b - a) * e);
      if (k < 1) raf = requestAnimationFrame(tick); else from.current = b;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{money(shown)}</>;
};

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export const HomeScreen: React.FC<Props> = ({ metadata, setMetadata, sheets, items, onTab, onUpload, onQuotation, onExcel, onAutoAll, onProjects, onVisualSearch, onSettings, onPriceBook, projectId }) => {
  const q = buildQuotation(items, metadata.taxRate);
  const live = items.filter((i) => i.reviewStatus !== "rejected");
  const approved = live.filter((i) => i.reviewStatus === "approved" || i.isVerified).length;
  // Lines not approved yet do not make the headline: it is the approved total, the rest is shown as provisional.
  const pending = live.length - approved;
  const qa = pending ? buildQuotation(live.filter((i) => i.reviewStatus === "approved" || i.isVerified), metadata.taxRate) : q;
  const priced = live.filter((i) => i.unitPrice > 0).length;
  const [refreshing, setRefreshing] = useState(false);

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

  const steps: { n: number; Icon: React.ComponentType<{ className?: string }>; title: string; line: string; done: boolean; pct?: number; go: () => void; cta: string }[] = [
    {
      n: 1,
      Icon: Layers,
      title: "اللوحات",
      line: sheets.length ? `${sheets.length} لوحة مضافة` : "أضف مخطط المشروع (PDF أو DXF أو صورة)",
      done: sheets.length > 0,
      go: sheets.length ? () => onTab("sheets") : onUpload,
      cta: sheets.length ? "فتح" : "إضافة",
    },
    {
      n: 2,
      Icon: ListChecks,
      title: "الحصر والمراجعة",
      line: live.length ? `${approved} من ${live.length} بند معتمد` : "حلّل اللوحة ثم راجع كل رقم",
      done: live.length > 0 && approved === live.length,
      pct: live.length ? approved / live.length : 0,
      go: () => onTab(sheets.length ? "items" : "sheets"),
      cta: "مراجعة",
    },
    {
      n: 3,
      Icon: Receipt,
      title: "التسعير والتصدير",
      line: live.length ? `${priced} من ${live.length} بند مسعّر` : "بعد الكميات تُدخل الأسعار",
      done: live.length > 0 && priced === live.length,
      pct: live.length ? priced / live.length : 0,
      go: () => onTab("price"),
      cta: "تسعير",
    },
  ];
  const [autoMsg, setAutoMsg] = useState("");
  const [autoRunning, setAutoRunning] = useState(false);
  const runAutoTakeoff = async () => {
    setAutoRunning(true);
    setAutoMsg("جارٍ قراءة الأبعاد والأرقام المكتوبة في اللوحات…");
    try { setAutoMsg(await onAutoAll()); }
    catch { setAutoMsg("تعذرت قراءة بعض اللوحات. افتح تحليل اللوحة لمراجعتها."); }
    finally { setAutoRunning(false); }
  };
  const next = steps.find((s) => !s.done);

  const tool = "w-full flex items-center gap-3.5 px-4 py-3.5 text-right text-sm font-bold text-slate-800 border-b border-slate-100 last:border-b-0";
  const tile = "grid h-9 w-9 place-items-center rounded-xl bg-slate-100 text-slate-600 shrink-0";
  const field = "rounded-xl border bg-white px-3 py-2.5 text-sm text-slate-900 w-full";

  const rejected = items.filter((i) => i.reviewStatus === "rejected");
  const approvedItems = live.filter((i) => i.reviewStatus === "approved" || i.isVerified);
  const pendingItems = live.filter((i) => !(i.reviewStatus === "approved" || i.isVerified));
  const value = (list: TakeoffItem[]) => list.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0);
  const lastBackup = projectId ? getLastBackup(projectId) : null;
  const backupLine = lastBackup ? `آخر نسخة احتياطية ${new Date(lastBackup).toLocaleDateString("ar-SA-u-nu-latn")}` : "لا نسخة احتياطية بعد";

  // One clear next action, from where the project stands.
  const nextAction =
    !sheets.length ? null
    : !live.length ? { label: autoRunning ? "جارٍ قراءة اللوحات…" : "اقرأ الأبعاد واحصر الكميات", run: runAutoTakeoff, hint: "يقرأ هندسة ملفات CAD والنصوص والأرقام المطبوعة على جهازك." }
    : pendingItems.length ? { label: `راجع ${pendingItems.length} بند لم يُعتمد`, run: () => onTab("items"), hint: "كل بند يعرض مصدره ومعادلته؛ اعتمده أو ارفضه مع ذكر السبب." }
    : priced < live.length ? { label: `سعّر ${live.length - priced} بند`, run: () => onTab("price"), hint: "الأسعار من قائمة أسعارك أو تكتبها." }
    : { label: "عرض السعر", run: onQuotation, hint: "كل البنود معتمدة ومسعّرة." };

  return (
    <div className="flex flex-col gap-4 qto-stagger">
      {/* Project bar: which project, its client, where it is saved; then the three steps */}
      <section className="card p-4">
        <div className="flex items-center gap-3">
          <img src="/icon.svg" alt="" className="w-9 h-9 rounded-xl shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[16px] font-extrabold text-slate-900">{metadata.projectName}</div>
            <div className="truncate text-[12px] font-semibold text-slate-500">
              <span className="font-mono">{metadata.projectCode}</span>{metadata.clientName ? ` · ${metadata.clientName}` : ""} · محفوظ على هذا الجهاز · {backupLine}
            </div>
          </div>
          <button onClick={onProjects} className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-800 shrink-0">
            <FolderKanban className="w-4 h-4" /> المشاريع
          </button>
        </div>
        <ol className="mt-4 grid grid-cols-3 gap-1.5" aria-label="مراحل العمل">
          {steps.map((s) => {
            const isNext = next?.n === s.n;
            return (
              <li key={s.n}>
                <button onClick={s.go} className={`w-full h-full rounded-xl px-2 py-2.5 text-center ${s.done ? "bg-teal-50" : isNext ? "bg-slate-900" : "bg-slate-50"}`}>
                  <span className={`mx-auto mb-1 grid h-7 w-7 place-items-center rounded-full text-[12px] font-extrabold ${s.done ? "bg-teal-500 text-slate-900" : isNext ? "bg-white text-slate-900" : "bg-slate-200 text-slate-600"}`}>
                    {s.done ? <Check className="w-4 h-4" /> : s.n}
                  </span>
                  <span className={`block text-[12.5px] font-extrabold leading-5 ${isNext ? "text-white" : "text-slate-900"}`}>{s.title}</span>
                  <span className={`block text-[11px] font-semibold leading-4 ${isNext ? "text-slate-300" : "text-slate-500"}`}>{s.line}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </section>

      {sheets.length === 0 ? (
        /* Empty project: no row of zeros — one thing to do, and what happens to the file */
        <section className="card p-6 text-center">
          <h2 className="text-xl font-extrabold text-slate-900">ابدأ برفع المخطط</h2>
          <p className="mt-1 text-[13px] leading-6 text-slate-500 font-semibold">PDF · DXF · DWG · صورة · نموذج ETABS / SAFE</p>
          <button onClick={onUpload} className="qto-cta mt-4 w-full h-16 rounded-2xl text-[17px] flex items-center justify-center gap-2">
            <Plus className="w-6 h-6" /> رفع مخطط
          </button>
          <div className="mt-4 rounded-xl bg-slate-50 p-3 text-right text-[12.5px] leading-6 text-slate-600">
            <b className="text-slate-800">على جهازك بلا إنترنت:</b> قراءة الملفات والحصر والمراجعة والتسعير والتصدير، والمشروع محفوظ في هذا المتصفح.
            <br />
            <b className="text-slate-800">يُرسل للإنترنت فقط إن طلبته:</b> صورة لوحة تختار قراءتها بـ Claude (Anthropic)، وبعد تأكيدك.
          </div>
        </section>
      ) : (
        <>
          {/* The next step, then the money split by review state */}
          {nextAction && (
            <section className="card p-4">
              <button onClick={nextAction.run} disabled={autoRunning} className="qto-cta w-full h-14 rounded-xl text-[15px] flex items-center justify-center gap-2 disabled:opacity-65">
                {autoRunning ? <Loader2 className="w-5 h-5 animate-spin" /> : <ChevronLeft className="w-5 h-5" />}
                {nextAction.label}
              </button>
              <p className="mt-2 text-[12.5px] leading-6 text-slate-500 font-semibold">{nextAction.hint}</p>
              {autoMsg && <p className="mt-2 rounded-lg bg-teal-50 px-3 py-2 text-[13px] font-bold text-teal-900">{autoMsg}</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={onUpload} className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-800"><Plus className="w-4 h-4" /> إضافة مخطط</button>
                {live.length > 0 && (
                  <button onClick={runAutoTakeoff} disabled={autoRunning} className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-800 disabled:opacity-60"><ListChecks className="w-4 h-4" /> أعد قراءة اللوحات</button>
                )}
              </div>
            </section>
          )}

          {live.length + rejected.length > 0 && (
            <section className="hero-card p-5">
              <div className="text-[13px] text-slate-300 font-semibold">إجمالي البنود المعتمدة شامل الضريبة {metadata.taxRate}%</div>
              <div className="mt-1 flex items-baseline gap-2" dir="rtl">
                <span className="text-[38px] sm:text-5xl leading-none font-extrabold tracking-tight font-mono"><CountUp value={qa.grandTotal} /></span>
                <span className="text-base font-bold text-teal-300">{metadata.currencySymbol}</span>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                {([
                  ["معتمد", approvedItems, "text-teal-300"],
                  ["قيد المراجعة", pendingItems, "text-amber-300"],
                  ["مرفوض", rejected, "text-rose-300"],
                ] as const).map(([label, list, tone]) => (
                  <button key={label} onClick={() => onTab("items")} className="rounded-xl bg-white/10 px-2 py-2.5">
                    <span className={`block text-[20px] font-extrabold font-mono ${tone}`}>{list.length}</span>
                    <span className="block text-[11.5px] font-bold text-slate-200">{label}</span>
                    <span className="block text-[11px] font-mono text-slate-400">{money(value(list))}</span>
                  </button>
                ))}
              </div>
              {pendingItems.length > 0 && (
                <p className="mt-3 text-[12px] leading-5 text-amber-200">البنود قيد المراجعة خارج الإجمالي وخارج عرض السعر حتى تُعتمد (قيمتها قبل الضريبة {money(value(pendingItems))}).</p>
              )}
              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <button onClick={onQuotation} className="qto-cta flex h-11 items-center justify-center gap-2 rounded-xl text-sm"><Printer className="w-[18px] h-[18px]" /> عرض السعر</button>
                <button onClick={onExcel} className="flex h-11 items-center justify-center gap-2 rounded-xl bg-white/10 text-sm font-bold text-white"><FileSpreadsheet className="w-[18px] h-[18px]" /> جدول Excel</button>
              </div>
            </section>
          )}
        </>
      )}

      {/* Supporting tools and settings: one menu, not steps of the work */}
      <details className="card overflow-hidden group">
        <summary className="flex cursor-pointer items-center gap-3 px-4 py-3.5 text-[14px] font-extrabold text-slate-900">
          <Settings className="w-[18px] h-[18px] text-slate-500" /> <span className="flex-1">الأدوات والإعدادات</span>
          <ChevronLeft className="w-4 h-4 text-slate-400 transition-transform group-open:-rotate-90" />
        </summary>
        <div className="border-t border-slate-100">
          <button className={tool} onClick={onVisualSearch}><span className={tile}><ScanSearch className="w-[18px] h-[18px]" /></span><span className="flex-1">بحث بصري في اللوحة</span></button>
          <button className={tool} onClick={onPriceBook}><span className={tile}><Receipt className="w-[18px] h-[18px]" /></span><span className="flex-1">قائمة الأسعار</span></button>
          <button className={tool} onClick={onSettings}><span className={tile}><Settings className="w-[18px] h-[18px]" /></span><span className="flex-1">بيانات الشركة والورق الرسمي</span></button>
          <button className={tool} onClick={onProjects}><span className={tile}><FolderKanban className="w-[18px] h-[18px]" /></span><span className="flex-1">المشاريع والنسخ الاحتياطي</span></button>
          <p className="px-4 pt-3 text-[12px] font-semibold text-slate-500">وزن الحديد: داخل «بند يدوي» في الكميات عند اختيار وحدة طن أو كجم.</p>
          <div className="p-4 grid grid-cols-2 gap-3">
            <div className="col-span-2 text-[13px] font-extrabold text-slate-900">بيانات المشروع</div>
            <label className="col-span-2 text-xs font-bold text-slate-600 space-y-1 block">
              اسم المشروع
              <input value={metadata.projectName} onChange={(e) => setMetadata({ ...metadata, projectName: e.target.value })} className={field} />
            </label>
            <label className="col-span-2 text-xs font-bold text-slate-600 space-y-1 block">
              العميل
              <input value={metadata.clientName} onChange={(e) => setMetadata({ ...metadata, clientName: e.target.value })} className={field} />
            </label>
            <label className="text-xs font-bold text-slate-600 space-y-1 block">
              العملة
              <select
                value={metadata.currency}
                onChange={(e) => setMetadata({ ...metadata, currency: e.target.value as ProjectMetadata["currency"], currencySymbol: SYMBOLS[e.target.value] || e.target.value })}
                className={field}
              >
                {CURRENCIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600 space-y-1 block">
              الضريبة %
              <input type="number" inputMode="decimal" min={0} max={100} value={metadata.taxRate} onChange={(e) => setMetadata({ ...metadata, taxRate: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} className={`${field} font-mono`} />
            </label>
            <label className="col-span-2 text-xs font-bold text-slate-600 space-y-1 block">
              رقم المشروع
              <input value={metadata.projectCode} onChange={(e) => setMetadata({ ...metadata, projectCode: e.target.value })} className={`${field} font-mono`} />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
            <PWAInstallButton />
            <button onClick={refreshApp} disabled={refreshing} className="flex items-center gap-1.5 font-bold text-slate-600">
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "جارٍ التحديث…" : "تحديث التطبيق"}
            </button>
            <span className="w-full text-[11px] text-slate-400">حول التطبيق: الإصدار <span className="font-mono" dir="ltr">{APP_BUILD}</span></span>
          </div>
        </div>
      </details>
    </div>
  );
};
