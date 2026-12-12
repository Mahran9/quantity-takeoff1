import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppUpdateCard } from "../components/AppUpdateCard";
import { FolderKanban, Plus, Search, Receipt, Settings, HardDriveDownload, Pencil, Trash2 } from "lucide-react";
import { BottomSheet } from "../components/BottomSheet";
import { LangToggle } from "../components/Nav";
import { overallProgress } from "../utils/projectExecution";
import { ProjectRecord } from "../types";
import { projectState } from "../utils/newProject";
import { t as tr, dateLocale, projectTitle } from "../i18n";

interface Props {
  projects: ProjectRecord[];
  activeId: string;
  onOpen: (id: string) => void;
  /** Creates an empty project, opens it and asks for its drawings. */
  onNew: () => void;
  /** Backup, import, duplicate and delete. */
  onManage: () => void;
  /** New name for one project (empty names are ignored). */
  onRename: (id: string, name: string) => void;
  /** Deletes the project with its drawings, items and quotation; the screen asks first. */
  onDelete: (id: string) => void;
  onPriceBook: () => void;
  onSettings: () => void;
}

const TONE: Record<string, string> = {
  empty: "border-slate-300 text-slate-600 bg-white",
  to_read: "border-sky-300 text-sky-800 bg-sky-50",
  review: "border-amber-300 text-amber-800 bg-amber-50",
  pricing: "border-violet-300 text-violet-800 bg-violet-50",
  done: "border-teal-300 text-teal-800 bg-teal-50",
  executing: "border-sky-300 text-sky-800 bg-sky-50",
  built: "border-teal-300 text-teal-800 bg-teal-50",
};

const when = (iso: string) => {
  try { return new Date(iso).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" }); } catch { return ""; }
};

/** The app opens here: your projects, newest first, and one clear way to start a new one. */
export const ProjectsScreen: React.FC<Props> = ({ projects, activeId, onOpen, onNew, onManage, onRename, onDelete, onPriceBook, onSettings }) => {
  const [q, setQ] = useState("");
  const [renaming, setRenaming] = useState<ProjectRecord | null>(null);
  const [deleting, setDeleting] = useState<ProjectRecord | null>(null);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return [...projects]
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
      .filter((p) => !t || `${p.metadata.projectName} ${p.metadata.projectCode} ${p.metadata.clientName}`.toLowerCase().includes(t));
  }, [projects, q]);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3 pt-1">
        <div>
          <h1 className="text-[26px] leading-tight font-extrabold text-slate-900">{tr("مشاريعك")}</h1>
          <p className="mt-0.5 text-[13px] font-semibold text-slate-500">{tr("{0} مشروع محفوظ على هذا الجهاز", [projects.length])}</p>
        </div>
        <div className="flex items-center gap-2">
          <LangToggle />
          <button onClick={onNew} className="qto-cta flex h-11 items-center gap-2 rounded-xl px-4 text-sm">
            <Plus className="h-5 w-5" /> {tr("مشروع جديد")}
          </button>
        </div>
      </header>

      <label className="relative block">
        <span className="sr-only">{tr("ابحث عن مشروع")}</span>
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("ابحث باسم المشروع أو رقمه أو العميل…")}
          className="h-11 w-full rounded-xl border border-slate-300 bg-white ps-9 pe-3 text-sm text-slate-900" />
      </label>

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {list.map((p) => {
          const st = projectState(p);
          const sheets = p.sheets.filter((s) => s.fileName !== "لم يتم رفع ملف بعد").length;
          const items = p.takeoffItems.filter((i) => i.reviewStatus !== "rejected").length;
          const active = p.id === activeId;
          return (
            <li key={p.id} className={`card flex h-full flex-col hover:border-teal-400 ${active ? "border-teal-400" : ""}`}>
              <button onClick={() => onOpen(p.id)} className="flex flex-1 flex-col gap-2 p-4 pb-3 text-start">
                <div className="flex items-start gap-2.5">
                  <FolderKanban className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-extrabold text-slate-900">{projectTitle(p.metadata.projectName)}</div>
                    <div className="truncate text-[12px] font-semibold text-slate-500">
                      <span className="font-mono">{p.metadata.projectCode}</span>{p.metadata.clientName ? ` · ${p.metadata.clientName}` : ""}
                    </div>
                  </div>
                  {active && <span className="shrink-0 text-[11px] font-bold text-teal-700">{tr("مفتوح الآن")}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-semibold text-slate-600">
                  <span>{tr("{0} لوحة", [sheets])}</span>
                  <span>{tr("{0} بند", [items])}</span>
                  <span>{tr("آخر تعديل {0}", [when(p.updatedAt)])}</span>
                </div>
                {!!p.phases?.length && (
                  <div className="flex items-center gap-2" title={tr("نسبة الإنجاز")}>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-teal-600" style={{ width: `${Math.min(100, overallProgress(p.phases))}%` }} /></div>
                    <span className="font-mono text-[12px] font-bold text-slate-700">{tr("{0}% منجز", [overallProgress(p.phases)])}</span>
                  </div>
                )}
                <span className={`self-start rounded-md border px-2 py-0.5 text-[11.5px] font-bold ${TONE[st.state]}`}>{st.label}</span>
              </button>
              <div className="flex items-center gap-1 border-t border-slate-200 px-2 py-1.5">
                <button onClick={() => setRenaming(p)} aria-label={tr("إعادة تسمية {0}", [p.metadata.projectName])}
                  className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-bold text-slate-600 hover:bg-slate-100">
                  <Pencil className="h-4 w-4" /> {tr("إعادة تسمية")}
                </button>
                <button onClick={() => setDeleting(p)} aria-label={tr("حذف {0}", [p.metadata.projectName])}
                  className="ms-auto flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-bold text-rose-700 hover:bg-rose-50">
                  <Trash2 className="h-4 w-4" /> {tr("حذف")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {!list.length && <p className="py-6 text-center text-sm font-semibold text-slate-500">{tr("لا يوجد مشروع بهذا الاسم.")}</p>}

      {renaming && (
        <RenameDialog project={renaming} onCancel={() => setRenaming(null)}
          onSave={(name) => { onRename(renaming.id, name); setRenaming(null); }} />
      )}
      {deleting && (
        <DeleteDialog project={deleting} onCancel={() => setDeleting(null)}
          onConfirm={() => { onDelete(deleting.id); setDeleting(null); }} />
      )}

      <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4">
        <button onClick={onManage} className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-700">
          <HardDriveDownload className="h-4 w-4" /> {tr("نسخ احتياطي واستيراد")}
        </button>
        {/* On phones the side rail is hidden: its two tools live here. */}
        <button onClick={onPriceBook} className="md:hidden flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-700">
          <Receipt className="h-4 w-4" /> {tr("قائمة الأسعار")}
        </button>
        <button onClick={onSettings} className="md:hidden flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-700">
          <Settings className="h-4 w-4" /> {tr("الإعدادات")}
        </button>
      </div>
      <div className="mt-3">
        <AppUpdateCard />
      </div>
    </div>
  );
};

const RenameDialog: React.FC<{ project: ProjectRecord; onCancel: () => void; onSave: (name: string) => void }> = ({ project, onCancel, onSave }) => {
  const [name, setName] = useState(project.metadata.projectName);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.select(); }, []);
  const ok = name.trim().length > 0;
  return (
    <BottomSheet label={tr("إعادة تسمية المشروع")} onClose={onCancel}>
      <form onSubmit={(e) => { e.preventDefault(); if (ok) onSave(name); }}>
        <label className="block text-xs font-bold text-slate-600">{tr("اسم المشروع")}
          <input ref={ref} autoFocus value={name} onChange={(e) => setName(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900" />
        </label>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="submit" disabled={!ok} className="qto-cta h-11 rounded-xl text-sm disabled:opacity-60">{tr("حفظ الاسم")}</button>
          <button type="button" onClick={onCancel} className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">{tr("إلغاء")}</button>
        </div>
      </form>
    </BottomSheet>
  );
};

const DeleteDialog: React.FC<{ project: ProjectRecord; onCancel: () => void; onConfirm: () => void }> = ({ project, onCancel, onConfirm }) => {
  const sheets = project.sheets.filter((s) => s.fileName !== "لم يتم رفع ملف بعد").length;
  const items = project.takeoffItems.length;
  const files = project.contract?.files.length ?? 0;
  const tables = project.tables?.length ?? 0;
  return (
    <BottomSheet label={tr("حذف المشروع")} onClose={onCancel}>
      <p className="text-[14px] font-extrabold leading-7 text-slate-900">{tr("حذف «{0}»؟", [project.metadata.projectName])}</p>
      <p className="mt-1 text-[13px] font-semibold leading-6 text-slate-600">
        {tr("يُحذف من هذا الجهاز نهائياً مع {0} لوحة و{1} بند حصر وعرض السعر{2}{3} ومراحل التنفيذ وسجل التعديلات. لا يمكن التراجع عن الحذف.", [sheets, items, files ? tr(" و{0} ملف عقد", [files]) : tr(" والعقد"), tables ? tr(" و{0} جدول كميات محفوظ", [tables]) : ""])}
      </p>
      <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] font-semibold leading-6 text-amber-900">
        {tr("إن أردت الاحتفاظ بنسخة، ألغِ واحفظ نسخة احتياطية من «نسخ احتياطي واستيراد» أولاً.")}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onConfirm} className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-sm font-bold text-white">
          <Trash2 className="h-4 w-4" /> {tr("حذف المشروع")}
        </button>
        <button onClick={onCancel} autoFocus className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">{tr("إلغاء")}</button>
      </div>
    </BottomSheet>
  );
};
