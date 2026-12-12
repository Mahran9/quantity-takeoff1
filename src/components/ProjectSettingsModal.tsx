import React from "react";
import { X } from "lucide-react";
import { ProjectMetadata } from "../types";
import { t } from "../i18n";

// Stored in Arabic and translated where shown (td), so the project reads right in either language.
export const SYMBOLS: Record<string, string> = { SAR: "ر.س", AED: "د.إ", USD: "$", EGP: "ج.م", QAR: "ر.ق", KWD: "د.ك" };
export const CURRENCIES: [string, string][] = [
  ["SAR", t("ريال سعودي")], ["AED", t("درهم إماراتي")], ["USD", t("دولار أمريكي")], ["EGP", t("جنيه مصري")], ["QAR", t("ريال قطري")], ["KWD", t("دينار كويتي")],
];

/** Who the project is for and how it is priced. Kept out of the way of the takeoff; changes save as they are typed. */
export const ProjectSettingsModal: React.FC<{ metadata: ProjectMetadata; setMetadata: React.Dispatch<React.SetStateAction<ProjectMetadata>>; onClose: () => void }> = ({ metadata, setMetadata, onClose }) => {
  const field = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900";
  const lbl = "block text-xs font-bold text-slate-600";
  const set = (patch: Partial<ProjectMetadata>) => setMetadata((m) => ({ ...m, ...patch }));
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-label={t("إعدادات المشروع")} className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white text-start sm:max-w-lg sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-base font-extrabold text-slate-900">{t("إعدادات المشروع")}</h2>
          <button onClick={onClose} aria-label={t("إغلاق")} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200"><X className="h-5 w-5" /></button>
        </div>
        <div className="grid grid-cols-2 gap-3 overflow-y-auto p-5">
          <label className={`${lbl} col-span-2`}>{t("اسم المشروع")}<input className={field} value={metadata.projectName} onChange={(e) => set({ projectName: e.target.value })} /></label>
          <label className={lbl}>{t("رقم المشروع")}<input className={`${field} font-mono`} dir="ltr" value={metadata.projectCode} onChange={(e) => set({ projectCode: e.target.value })} /></label>
          <label className={lbl}>{t("التاريخ")}<input type="date" className={field} value={metadata.date} onChange={(e) => set({ date: e.target.value })} /></label>
          <label className={`${lbl} col-span-2`}>{t("العميل")}<input className={field} value={metadata.clientName} onChange={(e) => set({ clientName: e.target.value })} /></label>
          <label className={lbl}>{t("المقاول")}<input className={field} value={metadata.contractorName} onChange={(e) => set({ contractorName: e.target.value })} /></label>
          <label className={lbl}>{t("الاستشاري")}<input className={field} value={metadata.consultantName} onChange={(e) => set({ consultantName: e.target.value })} /></label>
          <label className={lbl}>{t("العملة")}
            <select className={field} value={metadata.currency} onChange={(e) => set({ currency: e.target.value as ProjectMetadata["currency"], currencySymbol: SYMBOLS[e.target.value] || e.target.value })}>
              {CURRENCIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
            </select>
          </label>
          <label className={lbl}>{t("الضريبة %")}
            <input type="number" inputMode="decimal" min={0} max={100} className={`${field} font-mono`} value={metadata.taxRate}
              onChange={(e) => set({ taxRate: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} />
          </label>
          <label className={`${lbl} col-span-2`}>{t("ملاحظات")}<textarea rows={2} className={field} value={metadata.notes || ""} onChange={(e) => set({ notes: e.target.value })} /></label>
        </div>
        <div className="border-t border-slate-200 px-5 py-3">
          <button onClick={onClose} className="qto-cta h-11 w-full rounded-xl text-sm">{t("تم")}</button>
        </div>
      </div>
    </div>
  );
};
