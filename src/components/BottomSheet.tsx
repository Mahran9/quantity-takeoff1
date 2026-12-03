import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { t, dir } from "../i18n";

/** A small dialog: a bottom sheet on phones, a centred card on wider screens. Escape or the backdrop closes it.
 *  Rendered on the body: a screen's entry animation would otherwise keep it under the phone's bottom bar. */
export const BottomSheet: React.FC<{ label: string; onClose: () => void; children: React.ReactNode; wide?: boolean }> = ({ label, onClose, children, wide }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div dir={dir()} className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4 qto-fade-in" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={label}
        className={`max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-start sm:rounded-2xl ${wide ? "sm:max-w-lg" : "sm:max-w-md"}`}
        onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-extrabold text-slate-900">{label}</h2>
          <button onClick={onClose} aria-label={t("إغلاق")} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
};

/** Back to the open project, at the top of a project sub-screen. */
export const SubScreenHeader: React.FC<{ title: string; sub?: string; projectName: string; onBack: () => void; action?: React.ReactNode }> = ({ title, sub, projectName, onBack, action }) => (
  <header className="flex flex-col gap-1 pt-1">
    <button onClick={onBack} className="flex items-center gap-1 self-start text-[13px] font-bold text-teal-700">
      <span aria-hidden="true">→</span> {projectName}
    </button>
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div className="min-w-0">
        <h1 className="text-[24px] leading-tight font-extrabold text-slate-900">{title}</h1>
        {sub && <p className="mt-0.5 text-[13px] font-semibold text-slate-500">{sub}</p>}
      </div>
      {action}
    </div>
  </header>
);
