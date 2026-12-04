import React, { useEffect, useState } from "react";
import { History, X } from "lucide-react";
import { TakeoffItem } from "../types";
import { ACTION_LABEL, AuditEvent, describeChanges, listItemEvents } from "../utils/auditLog";
import { t as tr, td, dateLocale } from "../i18n";

export const METHOD: Record<string, string> = {
  cad_geometry: tr("هندسة ملف الكاد"), pdf_vector: tr("خطوط PDF"), visual_search: tr("نص اللوحة"), manual_pin: tr("قياس يدوي على اللوحة"),
  manual_input: tr("إدخال يدوي"), excel_import: tr("استيراد Excel"), ai_vision: tr("قراءة آلية قديمة"), structural_model: tr("نموذج إنشائي"),
};

/** Who changed what, when and why for one takeoff item — read from the append-only audit log. */
export const ItemHistoryModal: React.FC<{ projectId: string; item: TakeoffItem; onClose: () => void }> = ({ projectId, item, onClose }) => {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  useEffect(() => { listItemEvents(projectId, item.id).then(setEvents); }, [projectId, item.id]);
  const fmt = (iso: string) => { try { return new Date(iso).toLocaleString(dateLocale(), { dateStyle: "medium", timeStyle: "short" }); } catch { return iso; } };
  // Items made before the log existed keep their short embedded history.
  const legacy = !events?.length ? item.auditLog || [] : [];

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/40 sm:bg-slate-950/15 sm:items-stretch sm:justify-start print:hidden" onClick={onClose}>
      {/* A drawer on wide screens (the drawing stays visible beside it), a bottom sheet on phones. */}
      <div role="dialog" aria-label={tr("تفاصيل البند وسجله")} className="qto-drawer flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border-slate-200 bg-white text-start sm:max-h-none sm:w-[440px] sm:rounded-none sm:border-s" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-extrabold text-slate-900"><History className="h-4 w-4" /> {tr("تفاصيل البند وسجله")}</div>
            <div className="truncate text-[11.5px] text-slate-500">{tr("{0} — {1} · الإصدار {2}", [item.itemCode, item.description, item.version || 1])}</div>
          </div>
          <button onClick={onClose} aria-label={tr("إغلاق")} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          <section className="rounded-xl border border-slate-200 p-3 leading-6 text-slate-700" aria-label={tr("الحساب")}>
            <h3 className="mb-1 text-[13px] font-extrabold text-slate-900">{tr("الحساب")}</h3>
            <div>{tr("المصدر: اللوحة {0}{1}{2}{3}", [item.sheetCode || "—", item.sourceDetails?.pageNumber ? tr("، صفحة {0}", [item.sourceDetails.pageNumber]) : "", item.sourceDetails?.layer ? tr("، الطبقة {0}", [item.sourceDetails.layer]) : "", item.extractionSource ? ` · ${METHOD[item.extractionSource] || item.extractionSource}` : ""])}</div>
            {item.formula && <div dir="auto">{tr("المعادلة:")} <span className="font-mono">{td(item.formula)}</span></div>}
            <div className="font-mono" dir="auto">
              {[item.count ? tr("العدد {0}", [item.count]) : "", item.length ? tr("الطول {0}", [item.length]) : "", item.width ? tr("العرض {0}", [item.width]) : "", item.height ? tr("الارتفاع/العمق {0}", [item.height]) : "", item.deduction ? tr("الخصم {0}", [item.deduction]) : ""].filter(Boolean).join(" · ") || tr("لا مدخلات مسجلة")}
            </div>
            <div className="font-bold text-slate-900">{tr("الناتج:")} <span className="font-mono">{item.quantity}</span> {td(item.unit)}</div>
            {item.sourceEvidence && <div className="break-words text-slate-500" dir="auto">{tr("الدليل: {0}", [td(item.sourceEvidence)])}</div>}
          </section>
          <h3 className="pt-1 text-[13px] font-extrabold text-slate-900">{tr("سجل التعديلات")}</h3>
          <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 leading-6 text-slate-600">
            {tr("السجل يُضاف إليه فقط ولا يُعدَّل. يُحفظ في هذا المتصفح على هذا الجهاز، والوقت من ساعة الجهاز، والمستخدم محلي غير موثّق. لا يصلح وحده لاعتماد رسمي متعدد المستخدمين. يُحفظ مع النسخة الاحتياطية.")}
          </p>
          {events === null && <p className="text-slate-500">{tr("جارٍ التحميل…")}</p>}
          {events?.length === 0 && !legacy.length && <p className="text-slate-500">{tr("لا توجد أحداث مسجلة لهذا البند بعد.")}</p>}
          <ol className="space-y-2">
            {[...(events || [])].reverse().map((e) => (
              <li key={e.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className={`font-extrabold ${e.action === "item.rejected" || e.action === "item.deleted" ? "text-rose-700" : e.action === "item.approved" ? "text-emerald-700" : e.action === "item.returned_to_review" ? "text-amber-700" : "text-slate-900"}`}>
                    {ACTION_LABEL[e.action]}
                    {e.versionAfter ? <span className="ms-1 font-mono text-[10px] font-bold text-slate-500">v{e.versionBefore ? `${e.versionBefore}→` : ""}{e.versionAfter}</span> : null}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{fmt(e.at)}</span>
                </div>
                {describeChanges(e).map((t, i) => <div key={i} className="mt-1 font-mono text-[11.5px] text-slate-800" dir="auto">{t}</div>)}
                {e.reason && <div className="mt-1 text-[11.5px] font-bold text-slate-800">{tr("السبب: {0}", [td(e.reason)])}</div>}
                <div className="mt-1 text-[11px] leading-5 text-slate-500">
                  {td(e.actor.label)}
                  {e.source?.sheetCode ? tr(" · اللوحة {0}", [e.source.sheetCode]) : ""}
                  {e.source?.page ? tr(" صفحة {0}", [e.source.page]) : ""}
                  {e.source?.method ? ` · ${METHOD[e.source.method] || e.source.method}` : ""}
                  {e.source?.confidence ? tr(" · الثقة {0}", [e.source.confidence]) : ""}
                </div>
                {e.source?.formula && <div className="mt-0.5 break-words text-[11px] text-slate-500" dir="auto">{tr("المعادلة: {0}", [td(e.source.formula)])}</div>}
                {e.source?.evidence && <div className="mt-0.5 line-clamp-2 break-words text-[11px] text-slate-500" dir="auto">{tr("المصدر: {0}", [td(e.source.evidence)])}</div>}
              </li>
            ))}
            {legacy.slice().reverse().map((l, i) => (
              <li key={`l${i}`} className="rounded-xl border border-dashed border-slate-200 p-3 text-slate-600">
                <div className="flex justify-between gap-2"><span className="font-bold">{l.action}</span><span className="font-mono text-[11px]">{fmt(l.timestamp)}</span></div>
                {l.previousQty !== undefined && <div className="font-mono">{tr("الكمية: {0} ← {1}", [l.previousQty, l.newQty])}</div>}
                {l.reason && <div>{tr("السبب: {0}", [td(l.reason)])}</div>}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
};
