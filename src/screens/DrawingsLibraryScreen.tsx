import React, { useMemo, useState } from "react";
import { FileText, Ruler, Image as ImageIcon, Search, ChevronLeft, FolderOpen, Plus, Layers } from "lucide-react";
import { BlueprintSheet, ProjectRecord } from "../types";
import { sheetScaleLabel } from "../utils/sheetScale";
import { t as tr, td, projectTitle } from "../i18n";

interface Props {
  projects: ProjectRecord[];
  activeId: string;
  /** Opens the drawing in the viewer, switching to its project if needed. */
  onOpenSheet: (projectId: string, sheetId: string) => void;
  /** The project's own drawings page (upload, delete, marks table). */
  onOpenProject: (projectId: string) => void;
  onUpload: () => void;
}

const KIND: Record<BlueprintSheet["fileType"], { label: string; Icon: React.ComponentType<{ className?: string }> }> = {
  pdf: { label: "PDF", Icon: FileText },
  dxf: { label: "CAD", Icon: Ruler },
  image: { label: tr("صورة"), Icon: ImageIcon },
};
type Filter = "all" | BlueprintSheet["fileType"];
const realSheets = (p: ProjectRecord) => p.sheets.filter((s) => s.fileName !== "لم يتم رفع ملف بعد");

/** Every drawing uploaded to this device, grouped by project. */
export const DrawingsLibraryScreen: React.FC<Props> = ({ projects, activeId, onOpenSheet, onOpenProject, onUpload }) => {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const all = useMemo(() => projects.map((p) => ({ p, sheets: realSheets(p) })), [projects]);
  const total = all.reduce((n, g) => n + g.sheets.length, 0);
  const withSheets = all.filter((g) => g.sheets.length).length;
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: total, pdf: 0, dxf: 0, image: 0 };
    all.forEach((g) => g.sheets.forEach((s) => { c[s.fileType] = (c[s.fileType] || 0) + 1; }));
    return c;
  }, [all, total]);
  const active = projects.find((p) => p.id === activeId);

  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    return all
      .map(({ p, sheets }) => {
        const projectHit = !!t && `${p.metadata.projectName} ${p.metadata.projectCode} ${p.metadata.clientName}`.toLowerCase().includes(t);
        const list = sheets.filter((s) => (filter === "all" || s.fileType === filter)
          && (!t || projectHit || `${s.code} ${s.title} ${s.fileName} ${td(s.discipline)}`.toLowerCase().includes(t)));
        return { p, list };
      })
      .filter((g) => g.list.length)
      .sort((a, b) => (a.p.id === activeId ? -1 : b.p.id === activeId ? 1 : (b.p.updatedAt || "").localeCompare(a.p.updatedAt || "")));
  }, [all, q, filter, activeId]);

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3 pt-1">
        <div>
          <h1 className="text-[26px] leading-tight font-extrabold text-slate-900">{tr("المخططات")}</h1>
          <p className="mt-0.5 text-[13px] font-semibold text-slate-500">{tr("{0} لوحة في {1} مشروع · محفوظة على هذا الجهاز", [total, withSheets])}</p>
        </div>
        {active && (
          <button onClick={onUpload} className="qto-cta flex h-11 items-center gap-2 rounded-xl px-4 text-sm" title={tr("إلى مشروع «{0}»", [active.metadata.projectName])}>
            <Plus className="h-5 w-5" /> {tr("رفع مخطط")}
          </button>
        )}
      </header>

      {total > 0 && (
        <>
          <label className="relative block">
            <span className="sr-only">{tr("ابحث في المخططات")}</span>
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("ابحث برقم اللوحة أو اسمها أو اسم المشروع…")}
              className="h-11 w-full rounded-xl border border-slate-300 bg-white ps-9 pe-3 text-sm text-slate-900" />
          </label>
          <div className="flex gap-2 overflow-x-auto pb-0.5" role="group" aria-label={tr("نوع الملف")}>
            {(["all", "pdf", "dxf", "image"] as Filter[]).filter((f) => f === "all" || counts[f]).map((f) => (
              <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f}
                className={`h-9 shrink-0 rounded-full border px-3.5 text-[12.5px] font-bold ${filter === f ? "border-teal-600 bg-teal-50 text-teal-800" : "border-slate-300 text-slate-600"}`}>
                {f === "all" ? tr("الكل") : KIND[f].label} <span className="font-mono">{counts[f]}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {total === 0 ? (
        <section className="card px-6 py-10 text-center">
          <Layers className="mx-auto h-9 w-9 text-teal-600" />
          <h2 className="mt-2 text-lg font-extrabold text-slate-900">{tr("لا مخططات محفوظة بعد")}</h2>
          <p className="mt-1 text-[13px] font-semibold leading-6 text-slate-500">{tr("كل لوحة ترفعها في أي مشروع تظهر هنا، مرتبة حسب مشروعها.")}</p>
          {active && (
            <button onClick={onUpload} className="qto-cta mx-auto mt-4 flex h-12 items-center gap-2 rounded-xl px-5 text-sm">
              <Plus className="h-5 w-5" /> {tr("رفع مخطط إلى «{0}»", [active.metadata.projectName])}
            </button>
          )}
        </section>
      ) : groups.length === 0 ? (
        <p className="py-6 text-center text-sm font-semibold text-slate-500">{tr("لا توجد لوحة بهذا البحث.")}</p>
      ) : (
        groups.map(({ p, list }) => (
          <section key={p.id} className="flex flex-col gap-2" aria-label={projectTitle(p.metadata.projectName)}>
            <div className="flex items-center gap-2 px-1">
              <h2 className="min-w-0 flex-1 truncate text-[15px] font-extrabold text-slate-900">
                {projectTitle(p.metadata.projectName)}
                {p.id === activeId && <span className="ms-2 text-[11px] font-bold text-teal-700">{tr("مفتوح الآن")}</span>}
              </h2>
              <span className="text-[12px] font-semibold text-slate-500">{tr("{0} لوحة", [list.length])}</span>
              <button onClick={() => onOpenProject(p.id)} className="flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-bold text-teal-700 hover:bg-teal-50">
                <FolderOpen className="h-4 w-4" /> {tr("المشروع")}
              </button>
            </div>
            <ul className="card flex flex-col divide-y divide-slate-200 overflow-hidden">
              {list.map((s) => {
                const k = KIND[s.fileType] || KIND.image;
                const n = p.takeoffItems.filter((i) => i.sheetId === s.id && i.reviewStatus !== "rejected").length;
                return (
                  <li key={s.id}>
                    <button onClick={() => onOpenSheet(p.id, s.id)} className="flex w-full items-center gap-3 px-3.5 py-3 text-start hover:bg-slate-50">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-800"><k.Icon className="h-5 w-5" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="shrink-0 whitespace-nowrap rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11.5px] font-bold text-slate-700">{s.code}</span>
                          <span className="truncate text-[14px] font-extrabold text-slate-900">{td(s.title)}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11.5px] font-semibold text-slate-500">
                          {tr("{0} · مقياس {1} · {2}{3}", [k.label, sheetScaleLabel(s), n ? tr("{0} بند", [n]) : tr("لم تُحصر"), s.fileName ? ` · ${s.fileName}` : ""])}
                        </span>
                      </span>
                      <ChevronLeft className="h-5 w-5 shrink-0 text-slate-400 flip-ltr" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </div>
  );
};
