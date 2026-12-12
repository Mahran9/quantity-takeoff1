import React, { useMemo, useState } from "react";
import { FileSpreadsheet, Download, Trash2, Search, ListChecks, Table2, Loader2 } from "lucide-react";
import { ProjectRecord, SavedTable } from "../types";
import { fmtSize } from "../utils/projectExecution";
import { BottomSheet } from "../components/BottomSheet";
import { t as tr, td, isEn, projectTitle } from "../i18n";

interface Props {
  projects: ProjectRecord[];
  activeId: string;
  /** The project's live takeoff table. */
  onOpenTable: (projectId: string) => void;
  /** Builds the project's full quantity table, downloads it and keeps a copy in the project. */
  onExport: (projectId: string) => Promise<void>;
  onDownload: (projectId: string, t: SavedTable) => void;
  onDelete: (projectId: string, t: SavedTable) => void;
}

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const stamp = (iso: string) => {
  try {
    return new Date(iso).toLocaleString(isEn() ? "en-GB" : "ar-SA-u-nu-latn-ca-gregory", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
  } catch { return iso.slice(0, 16); }
};
const isApproved = (i: ProjectRecord["takeoffItems"][number]) => i.reviewStatus === "approved" || !!i.isVerified;

/** Quantity tables of every project: the live takeoff of each, and the Excel tables exported from the app, kept to download again. */
export const TablesLibraryScreen: React.FC<Props> = ({ projects, activeId, onOpenTable, onExport, onDownload, onDelete }) => {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const [deleting, setDeleting] = useState<{ projectId: string; projectName: string; t: SavedTable } | null>(null);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return projects
      .map((p) => {
        const live = p.takeoffItems.filter((i) => i.reviewStatus !== "rejected");
        const cats = new Map<string, number>();
        live.forEach((i) => cats.set(i.category, (cats.get(i.category) || 0) + 1));
        return {
          p,
          live,
          approved: live.filter(isApproved).length,
          value: live.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0),
          cats: [...cats.entries()].sort((a, b) => b[1] - a[1]),
          tables: [...(p.tables ?? [])].reverse(),
        };
      })
      .filter((r) => r.live.length || r.tables.length)
      .filter((r) => !t || `${r.p.metadata.projectName} ${r.p.metadata.projectCode} ${r.p.metadata.clientName}`.toLowerCase().includes(t))
      .sort((a, b) => (a.p.id === activeId ? -1 : b.p.id === activeId ? 1 : (b.p.updatedAt || "").localeCompare(a.p.updatedAt || "")));
  }, [projects, q, activeId]);

  const saved = projects.reduce((n, p) => n + (p.tables?.length ?? 0), 0);
  const withItems = projects.filter((p) => p.takeoffItems.some((i) => i.reviewStatus !== "rejected")).length;

  const run = async (projectId: string) => {
    setBusy(projectId);
    try { await onExport(projectId); } finally { setBusy(""); }
  };

  return (
    <div className="flex flex-col gap-4">
      <header className="pt-1">
        <h1 className="text-[26px] leading-tight font-extrabold text-slate-900">{tr("الكميات")}</h1>
        <p className="mt-0.5 text-[13px] font-semibold text-slate-500">{tr("جداول الكميات لـ {0} مشروع · {1} جدول Excel محفوظ", [withItems, saved])}</p>
      </header>

      {(withItems > 0 || saved > 0) && projects.length > 1 && (
        <label className="relative block">
          <span className="sr-only">{tr("ابحث عن مشروع")}</span>
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("ابحث باسم المشروع أو رقمه أو العميل…")}
            className="h-11 w-full rounded-xl border border-slate-300 bg-white ps-9 pe-3 text-sm text-slate-900" />
        </label>
      )}

      {withItems === 0 && saved === 0 ? (
        <section className="card px-6 py-10 text-center">
          <Table2 className="mx-auto h-9 w-9 text-teal-600" />
          <h2 className="mt-2 text-lg font-extrabold text-slate-900">{tr("لا جداول كميات بعد")}</h2>
          <p className="mt-1 text-[13px] font-semibold leading-6 text-slate-500">
            {tr("بعد حصر الكميات في أي مشروع يظهر جدوله هنا. وكل جدول Excel تصدّره من التطبيق يُحفظ داخل مشروعه لتنزيله مرة أخرى.")}
          </p>
        </section>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm font-semibold text-slate-500">{tr("لا يوجد مشروع بهذا الاسم.")}</p>
      ) : (
        rows.map(({ p, live, approved, value, cats, tables }) => (
          <section key={p.id} className="card p-4" aria-label={projectTitle(p.metadata.projectName)}>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-[15.5px] font-extrabold text-slate-900">
                  {projectTitle(p.metadata.projectName)}
                  {p.id === activeId && <span className="ms-2 text-[11px] font-bold text-teal-700">{tr("مفتوح الآن")}</span>}
                </h2>
                <p className="text-[12px] font-semibold text-slate-500">
                  {live.length ? tr("{0} بند · {1} معتمد", [live.length, approved]) : tr("لا بنود حالياً")}
                  {value > 0 && <> · <b className="font-mono text-slate-700">{money(value)}</b> {tr("{0} قبل الضريبة", [td(p.metadata.currencySymbol)])}</>}
                </p>
              </div>
            </div>

            {cats.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {cats.slice(0, 5).map(([c, n]) => (
                  <span key={c} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11.5px] font-bold text-slate-600">{td(c)} <span className="font-mono">{n}</span></span>
                ))}
                {cats.length > 5 && <span className="px-1 text-[11.5px] font-bold text-slate-500">+{cats.length - 5}</span>}
              </div>
            )}

            {live.length > 0 && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button onClick={() => onOpenTable(p.id)} className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-800">
                  <ListChecks className="h-4 w-4" /> {tr("جدول الحصر")}
                </button>
                <button onClick={() => run(p.id)} disabled={!!busy} className="qto-cta flex h-11 items-center justify-center gap-1.5 rounded-xl text-[13px] disabled:opacity-60">
                  {busy === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />} {tr("تصدير Excel")}
                </button>
              </div>
            )}

            {tables.length > 0 && (
              <div className="mt-3 border-t border-slate-200 pt-2">
                <h3 className="px-1 pb-1 text-[12.5px] font-extrabold text-slate-500">{tr("الجداول المحفوظة ({0})", [tables.length])}</h3>
                <ul className="flex flex-col divide-y divide-slate-200">
                  {tables.map((t) => (
                    <li key={t.id} className="flex items-center gap-2 py-2">
                      <FileSpreadsheet className="h-5 w-5 shrink-0 text-teal-700" />
                      <button onClick={() => onDownload(p.id, t)} className="min-w-0 flex-1 text-start">
                        <span className="block text-[13px] font-bold text-slate-900">{t.scope === "selection" ? tr("بنود مختارة") : tr("الجدول كاملاً")} · {stamp(t.addedAt)}</span>
                        <span className="block text-[11.5px] font-semibold text-slate-500">
                          {tr("{0} بند{1} · {2}", [t.items, t.total > 0 ? ` · ${money(t.total)} ${td(p.metadata.currencySymbol)}` : "", fmtSize(t.size)])}
                        </span>
                        <span className="block truncate text-[11px] text-slate-400" dir="ltr" style={{ textAlign: "right" }}>{t.name}</span>
                      </button>
                      <button onClick={() => onDownload(p.id, t)} aria-label={tr("تنزيل {0}", [t.name])} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"><Download className="h-4 w-4" /></button>
                      <button onClick={() => setDeleting({ projectId: p.id, projectName: p.metadata.projectName, t })} aria-label={tr("حذف {0}", [t.name])} className="grid h-9 w-9 place-items-center rounded-lg text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        ))
      )}

      {deleting && (
        <BottomSheet label={tr("حذف جدول محفوظ")} onClose={() => setDeleting(null)}>
          <p className="text-[13.5px] font-semibold leading-6 text-slate-700">{tr("يُحذف جدول الكميات المحفوظ لمشروع «{0}» بتاريخ {1} ({2} بند). بنود الحصر في المشروع لا تتأثر.", [deleting.projectName, stamp(deleting.t.addedAt), deleting.t.items])}</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button onClick={() => { onDelete(deleting.projectId, deleting.t); setDeleting(null); }} className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-sm font-bold text-white"><Trash2 className="h-4 w-4" /> {tr("حذف الجدول")}</button>
            <button onClick={() => setDeleting(null)} autoFocus className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">{tr("إلغاء")}</button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
};
