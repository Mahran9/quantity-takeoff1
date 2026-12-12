import React from "react";
import { X, Settings, Palette, ScanText, FolderPlus, Building2, Info, ChevronLeft, ChevronRight } from "lucide-react";
import { t, getLang, setLang, isEn } from "../i18n";
import { getPref, setThemePref, type ThemePref } from "../theme";
import { getSettings, saveSettings, type AppSettings } from "../utils/appSettings";
import { CURRENCIES, SYMBOLS } from "./ProjectSettingsModal";
import { LANG_NAMES } from "./Nav";

/**
 * The app's own settings, kept on this device: how it looks, how drawings are read at upload, what a new project starts
 * with, and the way to the company details printed on quotations. A project's own details stay in its project settings.
 */
export const AppSettingsModal: React.FC<{ isOpen: boolean; onClose: () => void; onCompany: () => void; appVersion: string; appBuild?: string }> = ({ isOpen, onClose, onCompany, appVersion, appBuild }) => {
  const [theme, setTheme] = React.useState<ThemePref>(() => getPref());
  const [s, setS] = React.useState<AppSettings>(() => getSettings());
  React.useEffect(() => { if (isOpen) { setTheme(getPref()); setS(getSettings()); } }, [isOpen]);
  if (!isOpen) return null;

  const set = (patch: Partial<AppSettings>) => setS(saveSettings(patch));
  const pickTheme = (p: ThemePref) => { setTheme(p); setThemePref(p); };
  const label = "block text-xs font-bold text-slate-600";
  const field = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900";
  const chip = (on: boolean) => `h-11 rounded-xl border text-sm font-bold ${on ? "border-teal-500 bg-teal-50 text-teal-800" : "border-slate-300 text-slate-600"}`;
  const Head: React.FC<{ icon: React.ReactNode; title: string; note?: string }> = ({ icon, title, note }) => (
    <div className="mb-3 flex items-start gap-2.5">
      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">{icon}</span>
      <div><h3 className="text-sm font-extrabold text-slate-900">{title}</h3>{note && <p className="text-[11.5px] text-slate-500">{note}</p>}</div>
    </div>
  );
  const Go = isEn() ? ChevronRight : ChevronLeft;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4 qto-fade-in print:hidden" onClick={onClose}>
      <div role="dialog" aria-label={t("إعدادات التطبيق")} onClick={(e) => e.stopPropagation()}
        className="qto-pop-in bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[92dvh] flex flex-col overflow-hidden text-start">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-teal-50 text-teal-700"><Settings className="h-5 w-5" /></span>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">{t("إعدادات التطبيق")}</h2>
              <p className="text-xs text-slate-500">{t("تُحفظ على هذا الجهاز وتسري على كل المشاريع")}</p>
            </div>
          </div>
          <button onClick={onClose} aria-label={t("إغلاق")} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200"><X className="h-4 w-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          <section>
            <Head icon={<Palette className="h-4 w-4" />} title={t("المظهر")} />
            <p className={label}>{t("الثيم")}</p>
            <div className="mt-1 grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("الثيم")}>
              {([["auto", t("تلقائي")], ["light", t("نهاري")], ["dark", t("ليلي")]] as [ThemePref, string][]).map(([p, n]) => (
                <button key={p} type="button" role="radio" aria-checked={theme === p} onClick={() => pickTheme(p)} className={chip(theme === p)}>{n}</button>
              ))}
            </div>
            <p className="mt-1.5 text-[11.5px] text-slate-500">{t("«تلقائي» يتبع وضع الجهاز ليلاً ونهاراً.")}</p>
            <p className={`${label} mt-4`}>{t("لغة التطبيق")}</p>
            <div className="mt-1 grid grid-cols-2 gap-2" role="radiogroup" aria-label={t("لغة التطبيق")}>
              {(["ar", "en"] as const).map((l) => (
                <button key={l} type="button" role="radio" aria-checked={getLang() === l} lang={l} onClick={() => { if (getLang() !== l) setLang(l); }} className={chip(getLang() === l)}>{LANG_NAMES[l]}</button>
              ))}
            </div>
          </section>

          <section className="border-t border-slate-200 pt-5">
            <Head icon={<ScanText className="h-4 w-4" />} title={t("أدوات قراءة المخططات")} note={t("عند رفع ملف PDF نصوصه مرسومة خطوطاً (خط أوتوكاد SHX) تُقرأ العلامات والجداول والأبعاد من الخطوط نفسها.")} />
            <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-3">
              <span className="text-sm font-bold text-slate-800">{t("قراءة النص المرسوم خطوطاً عند الرفع")}</span>
              <input type="checkbox" className="h-5 w-5 accent-sky-500" checked={s.strokeReading} onChange={(e) => set({ strokeReading: e.target.checked })} />
            </label>
            <p className={`${label} mt-4`}>{t("وقت القراءة لكل لوحة")}</p>
            <div className="mt-1 grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("وقت القراءة لكل لوحة")}>
              {([20, 45, 90] as const).map((n) => (
                <button key={n} type="button" role="radio" aria-checked={s.strokeSeconds === n} disabled={!s.strokeReading} onClick={() => set({ strokeSeconds: n })}
                  className={`${chip(s.strokeSeconds === n)} disabled:opacity-40`}>{t("{0} ثانية", [n])}</button>
              ))}
            </div>
            <p className="mt-1.5 text-[11.5px] text-slate-500">{t("وقت أطول يقرأ أكثر في اللوحات المزدحمة ويؤخر الرفع. كل بند مبني على هذه القراءة يصل «يحتاج مراجعة».")}</p>
          </section>

          <section className="border-t border-slate-200 pt-5">
            <Head icon={<FolderPlus className="h-4 w-4" />} title={t("المشاريع الجديدة")} note={t("قيم يبدأ بها كل مشروع جديد؛ تُعدَّل لكل مشروع من إعداداته.")} />
            <div className="grid grid-cols-2 gap-3">
              <label className={label}>{t("العملة")}
                <select className={field} value={s.newCurrency} onChange={(e) => set({ newCurrency: e.target.value, newCurrencySymbol: SYMBOLS[e.target.value] || e.target.value })}>
                  {CURRENCIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
                </select>
              </label>
              <label className={label}>{t("الضريبة %")}
                <input type="number" inputMode="decimal" min={0} max={100} className={`${field} font-mono`} value={s.newTaxRate}
                  onChange={(e) => set({ newTaxRate: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} />
              </label>
            </div>
          </section>

          <section className="border-t border-slate-200 pt-5">
            <button type="button" onClick={onCompany} className="flex w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-3 text-start hover:bg-slate-50">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600"><Building2 className="h-4 w-4" /></span>
              <span className="flex-1">
                <span className="block text-sm font-extrabold text-slate-900">{t("بيانات الشركة وعروض الأسعار")}</span>
                <span className="block text-[11.5px] text-slate-500">{t("الاسم والشعار والختم والورق الرسمي وترقيم العروض")}</span>
              </span>
              <Go className="h-4 w-4 text-slate-400" />
            </button>
          </section>

          <section className="border-t border-slate-200 pt-5">
            <Head icon={<Info className="h-4 w-4" />} title={t("حول التطبيق")} />
            <p className="text-sm text-slate-700" dir="ltr"><b>v{appVersion}</b>{appBuild ? <span className="ms-2 font-mono text-[11px] text-slate-400">{appBuild}</span> : null}</p>
          </section>
        </div>

        <div className="border-t border-slate-200 p-4">
          <button onClick={onClose} className="qto-cta h-11 w-full rounded-xl text-sm">{t("تم")}</button>
        </div>
      </div>
    </div>
  );
};
