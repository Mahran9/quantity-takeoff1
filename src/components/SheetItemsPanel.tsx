import React, { useState } from "react";
import { Check, Crosshair, PanelLeftOpen, X } from "lucide-react";
import { BlueprintSheet, ReviewStatus, TakeoffItem } from "../types";
import { t, td } from "../i18n";

interface Props {
  sheets: BlueprintSheet[];
  activeSheetId: string;
  onSelectSheet: (id: string) => void;
  /** All the project's items; the panel lists the active sheet's. */
  allItems: TakeoffItem[];
  focusedId?: string | null;
  /** «عرض موضع القياس»: focus the item on the drawing. */
  onSelect: (item: TakeoffItem) => void;
  onSetStatus: (item: TakeoffItem, status: ReviewStatus) => void;
  /** Formula, inputs and change history, in a side drawer. */
  onDetails: (item: TakeoffItem) => void;
  className?: string;
}

const isApproved = (i: TakeoffItem) => i.reviewStatus === "approved" || !!i.isVerified;
const isRejected = (i: TakeoffItem) => i.reviewStatus === "rejected" && !isApproved(i);
const isPending = (i: TakeoffItem) => !isApproved(i) && !isRejected(i);
const qty = (n: number) => (n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
type Filter = "all" | "review" | "approved" | "rejected";

/** Status in words with its own tone, never colour alone. */
export const StatusTag: React.FC<{ item: TakeoffItem }> = ({ item }) =>
  isRejected(item) ? <span className="rounded border border-rose-300 bg-rose-50 px-1.5 text-[11px] font-bold text-rose-800">{t("مرفوض")}</span>
  : isApproved(item) ? <span className="rounded border border-teal-300 bg-teal-50 px-1.5 text-[11px] font-bold text-teal-800">{t("معتمد")}</span>
  : <span className="rounded border border-amber-300 bg-amber-50 px-1.5 text-[11px] font-bold text-amber-800">{t("قيد المراجعة")}</span>;

/** «المصدر: اللوحة S-02، صفحة 4» */
export const sourceLine = (i: TakeoffItem) =>
  t("المصدر: اللوحة {0}{1}{2}", [i.sheetCode || "—", i.sourceDetails?.pageNumber ? t("، صفحة {0}", [i.sourceDetails.pageNumber]) : "", i.sourceDetails?.layer ? t("، الطبقة {0}", [i.sourceDetails.layer]) : ""]) +
  (i.sourceDetails?.calibrated === true ? t("، معاير {0}", [i.sourceDetails.scale || ""]) : i.sourceDetails?.calibrated === false ? t("، غير معاير") : "");

/** Sheets and their items beside the drawing: pick an item to see where it was measured, approve or reject it in place. */
export const SheetItemsPanel: React.FC<Props> = ({ sheets, activeSheetId, onSelectSheet, allItems, focusedId, onSelect, onSetStatus, onDetails, className = "" }) => {
  const [filter, setFilter] = useState<Filter>("all");
  const items = allItems.filter((i) => i.sheetId === activeSheetId);
  const counts: Record<Filter, number> = {
    all: items.length,
    review: items.filter(isPending).length,
    approved: items.filter(isApproved).length,
    rejected: items.filter(isRejected).length,
  };
  const shown = items.filter(filter === "all" ? () => true : filter === "review" ? isPending : filter === "approved" ? isApproved : isRejected);
  const FILTERS: [Filter, string][] = [["all", t("كل البنود")], ["review", t("للمراجعة")], ["approved", t("معتمد")], ["rejected", t("مرفوض")]];

  return (
    <aside className={`flex-col bg-white ${className}`} aria-label={t("اللوحات والبنود")}>
      <section className="border-b border-slate-200">
        <h3 className="px-3 pt-2.5 pb-1 text-[12px] font-extrabold text-slate-500">{t("اللوحات")}</h3>
        <ul className="max-h-40 overflow-y-auto pb-1.5">
          {sheets.map((s) => {
            const own = allItems.filter((i) => i.sheetId === s.id);
            const p = own.filter(isPending).length;
            const state = !own.length ? t("بلا بنود") : p ? t("مراجعة ({0})", [p]) : t("✓ معتمد");
            const active = s.id === activeSheetId;
            return (
              <li key={s.id}>
                <button onClick={() => onSelectSheet(s.id)} aria-current={active ? "true" : undefined}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12.5px] ${active ? "bg-teal-50 font-extrabold text-slate-900" : "text-slate-700 hover:bg-slate-50"}`}>
                  <span className="shrink-0 font-mono font-bold text-teal-800">{s.code}</span>
                  <span className="min-w-0 flex-1 truncate">{td(s.title)}</span>
                  <span className={`shrink-0 text-[11px] font-bold ${p ? "text-amber-700" : own.length ? "text-teal-700" : "text-slate-400"}`}>{state}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="flex flex-wrap gap-1 border-b border-slate-200 px-3 py-2" role="tablist" aria-label={t("تصفية البنود")}>
        {FILTERS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
            className={`rounded-lg border px-2 py-1 text-[12px] font-bold ${filter === k ? "border-teal-600 bg-teal-50 text-teal-800" : "border-slate-200 text-slate-600"}`}>
            {label} <span className="font-mono">({counts[k]})</span>
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto">
        {!items.length && <p className="p-4 text-[13px] leading-6 text-slate-500">{t("لا توجد بنود من هذه اللوحة بعد. اضغط «اقرأ واحصر» أو قِس على المخطط.")}</p>}
        {items.length > 0 && !shown.length && <p className="p-4 text-[13px] text-slate-500">{t("لا بنود بهذه الحالة.")}</p>}
        {shown.map((i) => {
          const rejected = isRejected(i);
          const approved = isApproved(i);
          return (
            <article key={i.id} className={`border-b border-slate-100 px-3 py-2.5 ${focusedId === i.id ? "bg-teal-50" : ""}`}>
              <div className={`text-[13px] font-semibold leading-5 text-slate-900 line-clamp-2 ${rejected ? "line-through decoration-slate-400" : ""}`}>{td(i.description) || t("بند بلا وصف")}</div>
              <div className="mt-1 flex items-center gap-2">
                <span className="font-mono text-[13.5px] font-bold text-slate-900">{qty(i.quantity)}</span>
                <span className="text-[11.5px] text-slate-500">{td(i.unit)}</span>
                <StatusTag item={i} />
              </div>
              <div className="mt-1 text-[11.5px] leading-5 text-slate-500">{sourceLine(i)}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <button onClick={() => onSelect(i)} className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[12px] font-bold text-teal-700 hover:bg-teal-50">
                  <Crosshair className="h-3.5 w-3.5" /> {t("عرض موضع القياس")}
                </button>
                <button onClick={() => onDetails(i)} className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[12px] font-bold text-slate-600 hover:bg-slate-100">
                  <PanelLeftOpen className="h-3.5 w-3.5" /> {t("التفاصيل والسجل")}
                </button>
                <span className="flex-1" />
                <button onClick={() => onSetStatus(i, approved ? "reviewed" : "approved")} aria-pressed={approved}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[12px] font-bold ${approved ? "border-teal-600 bg-teal-600 text-white" : "border-slate-300 text-slate-700 hover:border-teal-500"}`}>
                  <Check className="h-3.5 w-3.5" /> {approved ? t("معتمد") : t("اعتماد")}
                </button>
                <button onClick={() => onSetStatus(i, rejected ? "needs_review" : "rejected")} aria-pressed={rejected}
                  title={rejected ? t("إرجاع للمراجعة") : t("رفض (يُطلب السبب)")}
                  className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[12px] font-bold ${rejected ? "border-rose-600 bg-rose-600 text-white" : "border-slate-300 text-slate-700 hover:border-rose-500"}`}>
                  <X className="h-3.5 w-3.5" /> {rejected ? t("مرفوض") : t("رفض")}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </aside>
  );
};
