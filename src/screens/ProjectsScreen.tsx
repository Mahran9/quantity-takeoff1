import React, { useMemo, useState } from "react";
import { FolderKanban, Plus, Search, Receipt, Settings, HardDriveDownload } from "lucide-react";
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
export const ProjectsScreen: React.FC<Props> = ({ projects, activeId, onOpen, onNew, onManage, onPriceBook, onSettings }) => {
  const [q, setQ] = useState("");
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
            <li key={p.id}>
              <button onClick={() => onOpen(p.id)}
                className={`card flex h-full w-full flex-col gap-2 p-4 text-right hover:border-teal-400 ${active ? "border-teal-400" : ""}`}>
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
            </li>
          );
        })}
      </ul>
      {!list.length && <p className="py-6 text-center text-sm font-semibold text-slate-500">لا يوجد مشروع بهذا الاسم.</p>}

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
