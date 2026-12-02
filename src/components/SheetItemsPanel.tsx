import React, { useState } from "react";
import { Check, History, X } from "lucide-react";
import { ReviewStatus, TakeoffItem } from "../types";
import { METHOD } from "./ItemHistoryModal";

interface Props {
  items: TakeoffItem[];
  focusedId?: string | null;
  onSelect: (item: TakeoffItem) => void;
  onSetStatus: (item: TakeoffItem, status: ReviewStatus) => void;
  onShowHistory: (item: TakeoffItem) => void;
}

const isApproved = (i: TakeoffItem) => i.reviewStatus === "approved" || !!i.isVerified;
const qty = (n: number) => (n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Items taken off this sheet, beside the drawing: pick one to see where it came from, approve or reject it in place. */
export const SheetItemsPanel: React.FC<Props> = ({ items, focusedId, onSelect, onSetStatus, onShowHistory }) => {
  const [openId, setOpenId] = useState<string | null>(null);
  const groups: { key: string; title: string; tone: string; list: TakeoffItem[] }[] = [
    { key: "pending", title: "قيد المراجعة", tone: "text-amber-800", list: items.filter((i) => i.reviewStatus !== "rejected" && !isApproved(i)) },
    { key: "approved", title: "معتمد", tone: "text-emerald-800", list: items.filter(isApproved) },
    { key: "rejected", title: "مرفوض", tone: "text-rose-700", list: items.filter((i) => i.reviewStatus === "rejected" && !isApproved(i)) },
  ];
  return (
    <aside className="hidden lg:flex w-[360px] shrink-0 flex-col border-l border-slate-200 bg-white" aria-label="بنود هذه اللوحة">
      <div className="px-3 py-2.5 border-b border-slate-200 text-[13px] font-extrabold text-slate-900">
        بنود هذه اللوحة <span className="font-mono text-slate-500">({items.length})</span>
      </div>
      <div className="flex-1 overflow-y-auto">
        {!items.length && (
          <p className="p-4 text-[13px] leading-6 text-slate-500">لا توجد بنود من هذه اللوحة بعد. اضغط «اقرأ واحصر» أو قِس على المخطط.</p>
        )}
        {groups.filter((g) => g.list.length).map((g) => (
          <section key={g.key}>
            <h3 className={`sticky top-0 z-10 bg-slate-50 px-3 py-1.5 text-[12px] font-extrabold ${g.tone}`}>
              {g.title} <span className="font-mono">({g.list.length})</span>
            </h3>
            {g.list.map((i) => {
              const open = openId === i.id || focusedId === i.id;
              const rejected = i.reviewStatus === "rejected";
              const approved = isApproved(i);
              return (
                <article key={i.id} className={`border-b border-slate-100 ${open ? "bg-teal-50/60" : ""}`}>
                  <div className="flex items-start gap-2 px-3 py-2">
                    <button
                      onClick={() => { setOpenId(open ? null : i.id); if (!open) onSelect(i); }}
                      className="min-w-0 flex-1 text-right" aria-expanded={open}
                    >
                      <div className={`text-[13px] font-semibold leading-5 text-slate-900 ${open ? "" : "line-clamp-2"} ${rejected ? "line-through opacity-60" : ""}`}>{i.description || "بند بلا وصف"}</div>
                      <div className="mt-0.5 font-mono text-[12.5px] font-bold text-slate-800">
                        {qty(i.quantity)} <span className="font-sans text-[11px] font-normal text-slate-500">{i.unit}</span>
                      </div>
                    </button>
                    <button onClick={() => onSetStatus(i, approved ? "reviewed" : "approved")} aria-label={approved ? "إلغاء الاعتماد" : "اعتماد البند"} aria-pressed={approved}
                      title={approved ? "إلغاء الاعتماد" : "اعتماد"}
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 ${approved ? "bg-emerald-500 border-emerald-500 text-white" : "border-slate-300 text-slate-400 hover:border-emerald-400 hover:text-emerald-600"}`}>
                      <Check className="h-4 w-4" />
                    </button>
                    <button onClick={() => onSetStatus(i, rejected ? "needs_review" : "rejected")} aria-label={rejected ? "إرجاع للمراجعة" : "رفض البند"} aria-pressed={rejected}
                      title={rejected ? "إرجاع للمراجعة" : "رفض (يُطلب السبب)"}
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 ${rejected ? "bg-rose-500 border-rose-500 text-white" : "border-slate-300 text-slate-400 hover:border-rose-400 hover:text-rose-600"}`}>
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  {open && (
                    <div className="space-y-1 px-3 pb-3 text-[11.5px] leading-5 text-slate-600">
                      {i.formula && <div dir="auto"><span className="font-bold text-slate-700">المعادلة: </span>{i.formula}</div>}
                      {i.sourceEvidence && <div dir="auto" className="break-words"><span className="font-bold text-slate-700">المصدر: </span>{i.sourceEvidence}</div>}
                      <div>
                        {i.extractionSource ? METHOD[i.extractionSource] || i.extractionSource : "طريقة الحصر غير مسجلة"}
                        {i.sourceDetails?.pageNumber ? ` · صفحة ${i.sourceDetails.pageNumber}` : ""}
                        {i.sourceDetails?.layer ? ` · الطبقة ${i.sourceDetails.layer}` : ""}
                        {i.location ? ` · ${i.location}` : ""}
                      </div>
                      <button onClick={() => onShowHistory(i)} className="mt-1 inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 font-bold text-slate-700">
                        <History className="h-3.5 w-3.5" /> سجل التعديلات (v{i.version || 1})
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        ))}
      </div>
    </aside>
  );
};
