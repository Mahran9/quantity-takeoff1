import React, { useEffect, useState } from "react";
import { History, X } from "lucide-react";
import { TakeoffItem } from "../types";
import { ACTION_LABEL, AuditEvent, describeChanges, listItemEvents } from "../utils/auditLog";

export const METHOD: Record<string, string> = {
  cad_geometry: "هندسة ملف الكاد", pdf_vector: "خطوط PDF", visual_search: "نص اللوحة", manual_pin: "قياس يدوي على اللوحة",
  manual_input: "إدخال يدوي", excel_import: "استيراد Excel", ai_vision: "قراءة Claude", structural_model: "نموذج إنشائي",
};

/** Who changed what, when and why for one takeoff item — read from the append-only audit log. */
export const ItemHistoryModal: React.FC<{ projectId: string; item: TakeoffItem; onClose: () => void }> = ({ projectId, item, onClose }) => {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  useEffect(() => { listItemEvents(projectId, item.id).then(setEvents); }, [projectId, item.id]);
  const fmt = (iso: string) => { try { return new Date(iso).toLocaleString("ar-SA-u-nu-latn", { dateStyle: "medium", timeStyle: "short" }); } catch { return iso; } };
  // Items made before the log existed keep their short embedded history.
  const legacy = !events?.length ? item.auditLog || [] : [];

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4 print:hidden" onClick={onClose}>
      <div className="flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white text-right sm:max-w-xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between bg-slate-900 px-4 py-3 text-white">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-bold"><History className="h-4 w-4" /> سجل التعديلات</div>
            <div className="truncate text-[11px] text-slate-300">{item.itemCode} — {item.description} · الإصدار {item.version || 1}</div>
          </div>
          <button onClick={onClose} aria-label="إغلاق" className="rounded-lg p-2 hover:bg-white/10"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 leading-6 text-slate-600">
            السجل يُضاف إليه فقط ولا يُعدَّل. يُحفظ في هذا المتصفح على هذا الجهاز، والوقت من ساعة الجهاز، والمستخدم محلي غير موثّق.
            لا يصلح وحده لاعتماد رسمي متعدد المستخدمين. يُحفظ مع النسخة الاحتياطية.
          </p>
          {events === null && <p className="text-slate-500">جارٍ التحميل…</p>}
          {events?.length === 0 && !legacy.length && <p className="text-slate-500">لا توجد أحداث مسجلة لهذا البند بعد.</p>}
          <ol className="space-y-2">
            {[...(events || [])].reverse().map((e) => (
              <li key={e.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className={`font-extrabold ${e.action === "item.rejected" || e.action === "item.deleted" ? "text-rose-700" : e.action === "item.approved" ? "text-emerald-700" : e.action === "item.returned_to_review" ? "text-amber-700" : "text-slate-900"}`}>
                    {ACTION_LABEL[e.action]}
                    {e.versionAfter ? <span className="mr-1 font-mono text-[10px] font-bold text-slate-500">v{e.versionBefore ? `${e.versionBefore}→` : ""}{e.versionAfter}</span> : null}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">{fmt(e.at)}</span>
                </div>
                {describeChanges(e).map((t, i) => <div key={i} className="mt-1 font-mono text-[11.5px] text-slate-800" dir="auto">{t}</div>)}
                {e.reason && <div className="mt-1 text-[11.5px] font-bold text-slate-800">السبب: {e.reason}</div>}
                <div className="mt-1 text-[11px] leading-5 text-slate-500">
                  {e.actor.label}
                  {e.source?.sheetCode ? ` · اللوحة ${e.source.sheetCode}` : ""}
                  {e.source?.page ? ` صفحة ${e.source.page}` : ""}
                  {e.source?.method ? ` · ${METHOD[e.source.method] || e.source.method}` : ""}
                  {e.source?.confidence ? ` · الثقة ${e.source.confidence}` : ""}
                </div>
                {e.source?.formula && <div className="mt-0.5 break-words text-[11px] text-slate-500" dir="auto">المعادلة: {e.source.formula}</div>}
                {e.source?.evidence && <div className="mt-0.5 line-clamp-2 break-words text-[11px] text-slate-500" dir="auto">المصدر: {e.source.evidence}</div>}
              </li>
            ))}
            {legacy.slice().reverse().map((l, i) => (
              <li key={`l${i}`} className="rounded-xl border border-dashed border-slate-200 p-3 text-slate-600">
                <div className="flex justify-between gap-2"><span className="font-bold">{l.action}</span><span className="font-mono text-[11px]">{fmt(l.timestamp)}</span></div>
                {l.previousQty !== undefined && <div className="font-mono">الكمية: {l.previousQty} ← {l.newQty}</div>}
                {l.reason && <div>السبب: {l.reason}</div>}
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
};
