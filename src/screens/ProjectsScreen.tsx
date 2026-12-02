import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderKanban, Plus, Search, Receipt, Settings, HardDriveDownload, Pencil, Trash2, X } from "lucide-react";
import { ProjectRecord } from "../types";
import { projectState } from "../utils/newProject";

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
};

const when = (iso: string) => {
  try { return new Date(iso).toLocaleDateString("ar-SA-u-nu-latn", { day: "numeric", month: "short", year: "numeric" }); } catch { return ""; }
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
          <h1 className="text-[26px] leading-tight font-extrabold text-slate-900">مشاريعك</h1>
          <p className="mt-0.5 text-[13px] font-semibold text-slate-500">{projects.length} مشروع محفوظ على هذا الجهاز</p>
        </div>
        <button onClick={onNew} className="qto-cta flex h-11 items-center gap-2 rounded-xl px-4 text-sm">
          <Plus className="h-5 w-5" /> مشروع جديد
        </button>
      </header>

      <label className="relative block">
        <span className="sr-only">ابحث عن مشروع</span>
        <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث باسم المشروع أو رقمه أو العميل…"
          className="h-11 w-full rounded-xl border border-slate-300 bg-white pr-9 pl-3 text-sm text-slate-900" />
      </label>

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {list.map((p) => {
          const st = projectState(p);
          const sheets = p.sheets.filter((s) => s.fileName !== "لم يتم رفع ملف بعد").length;
          const items = p.takeoffItems.filter((i) => i.reviewStatus !== "rejected").length;
          const active = p.id === activeId;
          return (
            <li key={p.id} className={`card flex h-full flex-col hover:border-teal-400 ${active ? "border-teal-400" : ""}`}>
              <button onClick={() => onOpen(p.id)} className="flex flex-1 flex-col gap-2 p-4 pb-3 text-right">
                <div className="flex items-start gap-2.5">
                  <FolderKanban className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[15px] font-extrabold text-slate-900">{p.metadata.projectName}</div>
                    <div className="truncate text-[12px] font-semibold text-slate-500">
                      <span className="font-mono">{p.metadata.projectCode}</span>{p.metadata.clientName ? ` · ${p.metadata.clientName}` : ""}
                    </div>
                  </div>
                  {active && <span className="shrink-0 text-[11px] font-bold text-teal-700">مفتوح الآن</span>}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-semibold text-slate-600">
                  <span>{sheets} لوحة</span>
                  <span>{items} بند</span>
                  <span>آخر تعديل {when(p.updatedAt)}</span>
                </div>
                <span className={`self-start rounded-md border px-2 py-0.5 text-[11.5px] font-bold ${TONE[st.state]}`}>{st.label}</span>
              </button>
              <div className="flex items-center gap-1 border-t border-slate-200 px-2 py-1.5">
                <button onClick={() => setRenaming(p)} aria-label={`إعادة تسمية ${p.metadata.projectName}`}
                  className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-bold text-slate-600 hover:bg-slate-100">
                  <Pencil className="h-4 w-4" /> إعادة تسمية
                </button>
                <button onClick={() => setDeleting(p)} aria-label={`حذف ${p.metadata.projectName}`}
                  className="ms-auto flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-bold text-rose-700 hover:bg-rose-50">
                  <Trash2 className="h-4 w-4" /> حذف
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {!list.length && <p className="py-6 text-center text-sm font-semibold text-slate-500">لا يوجد مشروع بهذا الاسم.</p>}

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
          <HardDriveDownload className="h-4 w-4" /> نسخ احتياطي واستيراد
        </button>
        {/* On phones the side rail is hidden: its two tools live here. */}
        <button onClick={onPriceBook} className="md:hidden flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-700">
          <Receipt className="h-4 w-4" /> قائمة الأسعار
        </button>
        <button onClick={onSettings} className="md:hidden flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-700">
          <Settings className="h-4 w-4" /> الإعدادات
        </button>
      </div>
    </div>
  );
};

const Sheet: React.FC<{ label: string; onClose: () => void; children: React.ReactNode }> = ({ label, onClose, children }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // On the body: the screen's own entry animation would otherwise keep it under the phone's bottom bar.
  return createPortal(
    <div dir="rtl" className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 sm:items-center sm:p-4 qto-fade-in" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={label} className="w-full rounded-t-3xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-right sm:max-w-md sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-extrabold text-slate-900">{label}</h2>
          <button onClick={onClose} aria-label="إغلاق" className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
};

const RenameDialog: React.FC<{ project: ProjectRecord; onCancel: () => void; onSave: (name: string) => void }> = ({ project, onCancel, onSave }) => {
  const [name, setName] = useState(project.metadata.projectName);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.select(); }, []);
  const ok = name.trim().length > 0;
  return (
    <Sheet label="إعادة تسمية المشروع" onClose={onCancel}>
      <form onSubmit={(e) => { e.preventDefault(); if (ok) onSave(name); }}>
        <label className="block text-xs font-bold text-slate-600">اسم المشروع
          <input ref={ref} autoFocus value={name} onChange={(e) => setName(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900" />
        </label>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="submit" disabled={!ok} className="qto-cta h-11 rounded-xl text-sm disabled:opacity-60">حفظ الاسم</button>
          <button type="button" onClick={onCancel} className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">إلغاء</button>
        </div>
      </form>
    </Sheet>
  );
};

const DeleteDialog: React.FC<{ project: ProjectRecord; onCancel: () => void; onConfirm: () => void }> = ({ project, onCancel, onConfirm }) => {
  const sheets = project.sheets.filter((s) => s.fileName !== "لم يتم رفع ملف بعد").length;
  const items = project.takeoffItems.length;
  return (
    <Sheet label="حذف المشروع" onClose={onCancel}>
      <p className="text-[14px] font-extrabold leading-7 text-slate-900">حذف «{project.metadata.projectName}»؟</p>
      <p className="mt-1 text-[13px] font-semibold leading-6 text-slate-600">
        يُحذف من هذا الجهاز نهائياً مع {sheets} لوحة و{items} بند حصر وعرض السعر وسجل التعديلات. لا يمكن التراجع عن الحذف.
      </p>
      <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] font-semibold leading-6 text-amber-900">
        إن أردت الاحتفاظ بنسخة، ألغِ واحفظ نسخة احتياطية من «نسخ احتياطي واستيراد» أولاً.
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button onClick={onConfirm} className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-sm font-bold text-white">
          <Trash2 className="h-4 w-4" /> حذف المشروع
        </button>
        <button onClick={onCancel} autoFocus className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">إلغاء</button>
      </div>
    </Sheet>
  );
};
