import React, { useState } from "react";
import {
  BarChart3, FileStack, FolderOpen, Ruler, MessageSquare, ShieldCheck, AlertTriangle, ClipboardCopy, Eraser, Trash2, X, Crosshair, Layers, Eye, EyeOff, Search, ListTree,
} from "lucide-react";
import type { BlueprintSheet, DxfLayerInfo, MeasurementPin, SheetMarkup } from "../../types";
import { t, td } from "../../i18n";
import { isCalibrated, looksUnscaled, markupLabel, scaleText, sheetStats, sheetSummaryText } from "../../utils/viewerSheet";

export type SideTab = "sheets" | "layers" | "marks" | "stats";

interface Props {
  tab: SideTab;
  onTab: (t: SideTab) => void;
  onClose: () => void;
  /** Sheets that have a file (the empty starter sheet is left out); the current one is `sheet`. */
  sheets: BlueprintSheet[];
  sheet: BlueprintSheet;
  onSelectSheet?: (id: string) => void;
  onOpenFile?: () => void;
  /** Delete the whole sheet (asks first). Absent when it cannot be deleted. */
  onDeleteSheet?: () => void;
  onCalibrate: () => void;
  // Layers (DXF / DWG)
  layers: DxfLayerInfo[];
  layerOn: (name: string) => boolean;
  layerColor: (name: string) => string;
  onToggleLayer: (name: string) => void;
  onIsolateLayer: (name: string) => void;
  onAllLayers: (on: boolean) => void;
  /** Saved layer states of this sheet: names, save the current visibility under a name, restore, delete. */
  layerStateNames?: string[];
  onSaveLayerState?: (name: string) => void;
  onApplyLayerState?: (name: string) => void;
  onDeleteLayerState?: (name: string) => void;
  /** Graphical statistics of a CAD drawing: entities by type, texts, block inserts. */
  cadStats?: { byKind: Record<string, number>; texts: number; inserts: number } | null;
  kindName?: (k: string) => string;
  // Measurements and annotations
  selectedId?: string | null;
  onFocus: (id: string) => void;
  onRemovePin: (id: string) => void;
  onClearPins?: () => void;
  onSaveMarkups?: (list: SheetMarkup[]) => void;
  /** Where a measurement stands with the takeoff table: in it, new, or held back (no real scale). */
  pinState?: (pin: MeasurementPin) => "done" | "new" | "blocked";
  /** Open «تصدير الكميات من المخطط». */
  onExport?: () => void;
  /** Statistics: measurements summed by name and unit, block counts of a CAD drawing (with a count button), length format. */
  stats?: { rows: { label: string; unit: string; count: number; total: number }[]; byKind: Record<"length" | "area" | "count", number> };
  blocks?: { name: string; count: number }[];
  onCountBlock?: (name: string) => void;
  fmtLen?: (m: number) => string;
}

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const btn = "flex h-9 items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-2 text-[12px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40";
const isDwg = (s: BlueprintSheet) => /\.dwg$/i.test(s.fileName || "");

/**
 * The viewer's side panel (folds away): the file's sheets and pages, the CAD layers, and the list of measurements and
 * annotations on the current sheet with the actions that manage them.
 */
export const ViewerSidePanel: React.FC<Props> = (p) => {
  const { sheet } = p;
  const st = sheetStats(sheet);
  const ok = isCalibrated(st.scale);
  const [q, setQ] = useState("");
  const [copied, setCopied] = useState(false);
  const [stateName, setStateName] = useState("");
  const copy = async () => {
    try { await navigator.clipboard.writeText(sheetSummaryText(sheet)); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ }
  };
  const TABS: [SideTab, string, React.ComponentType<{ className?: string }>, number][] = [
    ["sheets", t("اللوحات"), FileStack, p.sheets.length],
    ["layers", t("الطبقات"), Layers, p.layers.length],
    ["marks", t("السجل"), ListTree, st.measurements + st.annotations],
    ["stats", t("الإحصاء"), BarChart3, (p.stats?.rows.length || 0) + (p.blocks?.length || 0)],
  ];
  const pins: MeasurementPin[] = sheet.measurementPins || [];
  const markups: SheetMarkup[] = sheet.markups || [];

  return (
    <aside className="qto-viewer-side flex h-full w-full flex-col text-start" style={{ background: "var(--surface)" }} aria-label={t("لوحة جانبية")}>
      <div className="flex h-11 shrink-0 items-stretch border-b border-slate-200" role="tablist">
        {TABS.map(([k, label, Icon, n]) => (
          <button key={k} role="tab" aria-selected={p.tab === k} onClick={() => p.onTab(k)} title={label}
            className={`flex min-w-0 ${p.tab === k ? "flex-[2]" : "flex-1"} items-center justify-center gap-1 border-b-2 px-1 text-[12.5px] font-bold ${p.tab === k ? "border-teal-500 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            <Icon className="h-4 w-4 shrink-0" />{p.tab === k ? <span className="truncate">{label}</span> : <span className="sr-only">{label}</span>}{n > 0 && p.tab !== k && <span className="font-mono text-[10px] text-slate-400">{n}</span>}
          </button>
        ))}
        <button onClick={p.onClose} aria-label={t("طي اللوحة الجانبية")} title={t("طي اللوحة الجانبية")} className="grid w-10 shrink-0 place-items-center text-slate-600 hover:bg-slate-100"><X className="h-4 w-4" /></button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {p.tab === "sheets" && (
          <>
            <ul className="p-1.5" role="listbox" aria-label={t("اللوحات")}>
              {p.sheets.map((s) => {
                const ss = sheetStats(s);
                const on = s.id === sheet.id;
                return (
                  <li key={s.id}>
                    <button role="option" aria-selected={on} onClick={() => p.onSelectSheet?.(s.id)}
                      className={`w-full rounded-xl px-2.5 py-2 text-start ${on ? "bg-teal-50 ring-1 ring-teal-500" : "hover:bg-slate-100"}`}>
                      <div className="flex items-center gap-2">
                        <span className="shrink-0 rounded bg-slate-100 px-1.5 font-mono text-[11px] font-bold text-teal-800">{s.code}</span>
                        <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-slate-900">{td(s.title)}</span>
                        <span className="shrink-0 font-mono text-[10px] font-bold uppercase text-slate-500">{isDwg(s) ? "DWG" : s.fileType}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2.5 text-[11px] text-slate-500">
                        <span className={isCalibrated(ss.scale) ? "font-bold text-teal-700" : "font-bold text-amber-700"}>{scaleText(s)}</span>
                        <span className="flex items-center gap-0.5" title={t("قياسات")}><Ruler className="h-3 w-3" /><span className="font-mono">{ss.measurements}</span></span>
                        <span className="flex items-center gap-0.5" title={t("تعليقات")}><MessageSquare className="h-3 w-3" /><span className="font-mono">{ss.annotations}</span></span>
                        {s.pdfPageNumber ? <span className="ms-auto">{t("صفحة {0}", [s.pdfPageNumber])}</span> : null}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
            <section className="border-t border-slate-200 p-3" aria-label={t("اللوحة الحالية")}>
              <h3 className="mb-2 text-[12px] font-extrabold text-slate-500">{t("اللوحة الحالية")}</h3>
              <div className="grid grid-cols-3 gap-1.5">
                <button onClick={() => p.onTab("marks")} className="rounded-xl border border-slate-200 p-2 text-center">
                  <div className="font-mono text-lg font-extrabold text-slate-900">{st.measurements}</div>
                  <div className="text-[11px] font-bold text-slate-500">{t("قياسات")}</div>
                </button>
                <button onClick={() => p.onTab("marks")} className="rounded-xl border border-slate-200 p-2 text-center">
                  <div className="font-mono text-lg font-extrabold text-slate-900">{st.annotations}</div>
                  <div className="text-[11px] font-bold text-slate-500">{t("تعليقات")}</div>
                </button>
                <button onClick={p.onCalibrate} className={`rounded-xl border p-2 text-center ${ok ? "border-teal-300" : "border-amber-400"}`} title={t("معايرة مقياس الرسم")}>
                  {ok ? <ShieldCheck className="mx-auto h-5 w-5 text-teal-700" /> : <AlertTriangle className="mx-auto h-5 w-5 text-amber-600" />}
                  <div className={`mt-0.5 text-[11px] font-bold ${ok ? "text-teal-800" : "text-amber-800"}`}>{ok ? t("معاير") : t("غير معاير")}</div>
                </button>
              </div>
              <p className={`mt-1.5 text-[11.5px] font-bold ${ok ? "text-slate-500" : "text-amber-800"}`}>{t("المقياس: {0}", [scaleText(sheet)])}</p>
              {looksUnscaled(sheet) && (
                <p className="qto-note-warn mt-1 rounded-lg p-2 text-[11.5px] font-bold leading-5">
                  {t("هذه الصفحة بلا مقياس واضح (منظور أو جدول): الأطوال والمساحات عليها ليست حقيقية. عايرها بنقطتين أو بمقياس 1:N قبل القياس.")}
                </p>
              )}
              {isDwg(sheet) && (
                <p className="mt-1 rounded-lg border border-slate-200 p-2 text-[11.5px] leading-5 text-slate-600">
                  {t("ملف DWG حُوّل على جهازك إلى رسم قابل للقياس. إن بدت الأطوال أو الطبقات غريبة فاحفظه DXF من الأوتوكاد وأعد فتحه.")}
                </p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-1.5">
                {p.onOpenFile && <button onClick={p.onOpenFile} className={btn}><FolderOpen className="h-4 w-4" />{t("فتح ملف")}</button>}
                <button onClick={() => void copy()} className={btn}><ClipboardCopy className="h-4 w-4" />{copied ? t("نُسخ ✓") : t("نسخ الملخص")}</button>
                {p.onDeleteSheet && <button onClick={p.onDeleteSheet} className={`${btn} col-span-2 border-rose-300 text-rose-700`}><Trash2 className="h-4 w-4" />{t("حذف اللوحة")}</button>}
              </div>
            </section>
          </>
        )}

        {p.tab === "layers" && (
          p.layers.length === 0 ? (
            <p className="p-4 text-[13px] leading-6 text-slate-500">{t("الطبقات تظهر لملفات الأوتوكاد (DWG / DXF). صفحات PDF والصور مسطحة بلا طبقات.")}</p>
          ) : (
            <div className="p-2">
              <label className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-2">
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("ابحث عن طبقة")} className="h-8 w-full bg-transparent text-xs outline-none" />
              </label>
              <div className="my-2 grid grid-cols-2 gap-1.5">
                <button onClick={() => p.onAllLayers(true)} className={btn}><Eye className="h-4 w-4" />{t("إظهار الكل")}</button>
                <button onClick={() => p.onAllLayers(false)} className={btn}><EyeOff className="h-4 w-4" />{t("إخفاء الكل")}</button>
              </div>
              {p.onSaveLayerState && (
                <div className="mb-2 rounded-lg border border-slate-200 p-2">
                  <div className="mb-1 text-[11.5px] font-extrabold text-slate-500">{t("حالات الطبقات")}</div>
                  <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (stateName.trim()) { p.onSaveLayerState!(stateName.trim()); setStateName(""); } }}>
                    <input value={stateName} onChange={(e) => setStateName(e.target.value)} placeholder={t("اسم الحالة (مثلاً: إنشائي فقط)")} className="h-8 min-w-0 flex-1 rounded-md border border-slate-300 bg-transparent px-2 text-xs" />
                    <button type="submit" disabled={!stateName.trim()} className="h-8 rounded-md border border-teal-500 px-2 text-[11.5px] font-bold text-teal-800 disabled:opacity-40">{t("حفظ")}</button>
                  </form>
                  {(p.layerStateNames || []).length > 0 && (
                    <ul className="mt-1.5 space-y-0.5">
                      {(p.layerStateNames || []).map((n) => (
                        <li key={n} className="flex items-center gap-1.5 text-[12px]">
                          <button onClick={() => p.onApplyLayerState?.(n)} className="min-w-0 flex-1 truncate rounded-md px-1.5 py-1 text-start font-bold text-slate-800 hover:bg-slate-100" title={t("استرجاع")}>{n}</button>
                          <button onClick={() => p.onDeleteLayerState?.(n)} aria-label={t("حذف {0}", [n])} className="grid h-7 w-7 place-items-center rounded-md text-slate-400 hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              <div className="mb-1 text-[11px] font-bold text-slate-500">{t("الطبقات ({0}/{1})", [p.layers.filter((l) => p.layerOn(l.name)).length, p.layers.length])}</div>
              {p.layers.filter((l) => !q.trim() || l.name.toLowerCase().includes(q.trim().toLowerCase())).map((l) => {
                const on = p.layerOn(l.name);
                return (
                  <div key={l.name} className="flex items-center gap-2 rounded-lg px-1 py-0.5 hover:bg-slate-100">
                    <button onClick={() => p.onToggleLayer(l.name)} aria-label={on ? t("إخفاء {0}", [l.name]) : t("إظهار {0}", [l.name])} aria-pressed={on} className="grid h-7 w-7 shrink-0 place-items-center rounded-md">
                      {on ? <Eye className="h-3.5 w-3.5 text-teal-700" /> : <EyeOff className="h-3.5 w-3.5 text-slate-400" />}
                    </button>
                    <span className="h-3 w-3 shrink-0 rounded-sm border border-slate-300" style={{ backgroundColor: p.layerColor(l.name) }} />
                    <span className={`min-w-0 flex-1 truncate font-mono text-[12px] ${on ? "text-slate-800" : "text-slate-400"}`} dir="ltr" title={l.name}>{l.name}</span>
                    <span className="font-mono text-[10px] text-slate-400">{l.entityCount}</span>
                    <button onClick={() => p.onIsolateLayer(l.name)} className="h-7 rounded-md px-1.5 text-[11px] font-bold text-teal-800 hover:bg-teal-50" title={t("إظهار هذه الطبقة وحدها")}>{t("عزل")}</button>
                  </div>
                );
              })}
            </div>
          )
        )}

        {p.tab === "stats" && (
          <div className="p-2.5 space-y-3">
            <section>
              <h4 className="mb-1.5 px-1 text-[12px] font-extrabold text-slate-500">{t("إحصاء القياسات")}</h4>
              {!p.stats?.rows.length && <p className="px-1 text-[12px] text-slate-500">{t("لا قياسات بعد: اختر «مسافة» أو «مساحة» من شريط «قياس».")}</p>}
              {p.stats && p.stats.rows.length > 0 && (
                <>
                  <div className="mb-2 grid grid-cols-3 gap-1.5 text-center">
                    <div className="rounded-xl border border-slate-200 p-1.5"><div className="font-mono text-[13px] font-extrabold text-slate-900" dir="ltr">{p.fmtLen ? p.fmtLen(p.stats.byKind.length) : fmt(p.stats.byKind.length)}</div><div className="text-[10.5px] font-bold text-slate-500">{t("أطوال")}</div></div>
                    <div className="rounded-xl border border-slate-200 p-1.5"><div className="font-mono text-[13px] font-extrabold text-slate-900" dir="ltr">{fmt(p.stats.byKind.area)} m²</div><div className="text-[10.5px] font-bold text-slate-500">{t("مساحات")}</div></div>
                    <div className="rounded-xl border border-slate-200 p-1.5"><div className="font-mono text-[13px] font-extrabold text-slate-900" dir="ltr">{fmt(p.stats.byKind.count)}</div><div className="text-[10.5px] font-bold text-slate-500">{t("عدد")}</div></div>
                  </div>
                  <table className="w-full text-[12px]">
                    <thead><tr className="text-slate-500"><th className="py-1 text-start font-bold">{t("الاسم")}</th><th className="py-1 text-center font-bold">{t("مرات")}</th><th className="py-1 text-end font-bold">{t("المجموع")}</th></tr></thead>
                    <tbody>
                      {p.stats.rows.map((r) => (
                        <tr key={`${r.label}|${r.unit}`} className="border-t border-slate-200">
                          <td className="py-1.5 font-bold text-slate-800">{td(r.label)}</td>
                          <td className="py-1.5 text-center font-mono text-slate-600">{r.count}</td>
                          <td className="py-1.5 text-end font-mono text-slate-900" dir="ltr">{fmt(r.total)} {td(r.unit)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
            </section>
            {p.cadStats && (
              <section>
                <h4 className="mb-1.5 px-1 text-[12px] font-extrabold text-slate-500">{t("إحصاء الرسم: العناصر")}</h4>
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  {[...Object.entries(p.cadStats.byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => [p.kindName ? p.kindName(k) : k, v] as [string, number]),
                    [t("نصوص"), p.cadStats.texts] as [string, number], [t("بلوكات"), p.cadStats.inserts] as [string, number], [t("طبقات"), p.layers.length] as [string, number]]
                    .map(([k, v]) => (
                      <div key={k} className="rounded-xl border border-slate-200 p-1.5">
                        <div className="font-mono text-[14px] font-extrabold text-slate-900">{v.toLocaleString("en-US")}</div>
                        <div className="truncate text-[10.5px] font-bold text-slate-500">{k}</div>
                      </div>
                    ))}
                </div>
              </section>
            )}
            <section>
              <h4 className="mb-1.5 px-1 text-[12px] font-extrabold text-slate-500">{t("إحصاء الرسم: البلوكات")}</h4>
              {!p.blocks?.length && <p className="px-1 text-[12px] leading-5 text-slate-500">{t("يظهر عدد كل بلوك (رمز) لملفات الأوتوكاد DWG وDXF. في PDF استعمل «عدّ المتشابه» أو «عدّ نص».")}</p>}
              <ul className="space-y-0.5">
                {(p.blocks || []).slice(0, 60).map((b) => (
                  <li key={b.name} className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-slate-100">
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-slate-800" dir="ltr" title={b.name}>{b.name}</span>
                    <span className="qto-chip font-mono text-[11px]">{b.count}</span>
                    {p.onCountBlock && <button onClick={() => p.onCountBlock!(b.name)} className="h-7 rounded-md px-2 text-[11.5px] font-bold text-teal-800 hover:bg-teal-50">{t("أضف كعدّ")}</button>}
                  </li>
                ))}
              </ul>
            </section>
            <section>
              <h4 className="mb-1.5 px-1 text-[12px] font-extrabold text-slate-500">{t("الطبقات الأكثر عناصر")}</h4>
              {!p.layers.length && <p className="px-1 text-[12px] text-slate-500">{t("الطبقات تظهر لملفات الأوتوكاد (DWG / DXF). صفحات PDF والصور مسطحة بلا طبقات.")}</p>}
              <ul className="space-y-0.5">
                {[...p.layers].sort((a, b) => (b.entityCount || 0) - (a.entityCount || 0)).slice(0, 12).map((l) => (
                  <li key={l.name} className="flex items-center gap-2 px-1 py-0.5 text-[12px]">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: p.layerColor(l.name) }} />
                    <span className="min-w-0 flex-1 truncate font-mono text-slate-800" dir="ltr">{l.name}</span>
                    <span className="font-mono text-slate-500">{l.entityCount}</span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}

        {p.tab === "marks" && (
          <div className="p-2">
            <h4 className="mb-1 flex items-center gap-1.5 px-1 text-[12px] font-extrabold text-slate-500"><Ruler className="h-3.5 w-3.5" />{t("القياسات")} <span className="font-mono">({pins.length})</span></h4>
            {pins.length === 0 && <p className="px-1 pb-2 text-[12px] text-slate-500">{t("لا قياسات بعد: اختر «مسافة» أو «مساحة» من شريط «قياس».")}</p>}
            <ul className="space-y-0.5">
              {pins.map((m) => (
                <li key={m.id} className={`flex items-center gap-1.5 rounded-lg px-1 ${p.selectedId === m.id ? "bg-teal-50 ring-1 ring-teal-500" : "hover:bg-slate-100"}`}>
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: m.color || "#0d9488" }} />
                  <button onClick={() => p.onFocus(m.id)} className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-start text-[12.5px]" title={t("إظهار على اللوحة")}>
                    <span className="min-w-0 flex-1 truncate font-bold text-slate-800">{td(m.label)}</span>
                    <span className="shrink-0 font-mono text-slate-700" dir="ltr">{fmt(m.calculatedValue)} {td(m.unit)}</span>
                    {p.pinState && (() => { const st = p.pinState!(m); return <span className={`shrink-0 rounded px-1 text-[10px] font-bold ${st === "done" ? "text-teal-700" : st === "blocked" ? "text-amber-700" : "text-slate-500"}`} title={st === "done" ? t("في جدول الحصر ✓") : st === "blocked" ? t("اللوحة غير معايرة") : t("جديد")}>{st === "done" ? "✓" : st === "blocked" ? "!" : "•"}</span>; })()}
                  </button>
                  <button onClick={() => p.onRemovePin(m.id)} aria-label={t("حذف {0}", [td(m.label)])} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
            <h4 className="mt-3 mb-1 flex items-center gap-1.5 px-1 text-[12px] font-extrabold text-slate-500"><MessageSquare className="h-3.5 w-3.5" />{t("التعليقات")} <span className="font-mono">({markups.length})</span></h4>
            {markups.length === 0 && <p className="px-1 pb-2 text-[12px] text-slate-500">{t("لا تعليقات بعد: ارسم سحابة أو سهماً أو نصاً من شريط «تعليق».")}</p>}
            <ul className="space-y-0.5">
              {markups.map((m) => (
                <li key={m.id} className="flex items-center gap-1.5 rounded-lg px-1 hover:bg-slate-100">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: m.color }} />
                  <button onClick={() => p.onFocus(m.id)} className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-start text-[12.5px]" title={t("إظهار على اللوحة")}>
                    <span className="min-w-0 flex-1 truncate font-bold text-slate-800">{markupLabel(m)}</span>
                    <Crosshair className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  </button>
                  {p.onSaveMarkups && <button onClick={() => p.onSaveMarkups!(markups.filter((x) => x.id !== m.id))} aria-label={t("حذف {0}", [markupLabel(m)])} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 hover:text-rose-600"><X className="h-3.5 w-3.5" /></button>}
                </li>
              ))}
            </ul>
            {p.onExport && pins.length > 0 && (
              <button onClick={p.onExport} className="qto-cta mt-3 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl text-[13px]">{t("تصدير الكميات من المخطط")}</button>
            )}
            <div className="mt-3 grid grid-cols-2 gap-1.5">
              {p.onClearPins && <button disabled={!pins.length} onClick={() => { if (window.confirm(t("حذف كل القياسات ({0}) من هذه اللوحة؟ البنود التي أُضيفت للجدول تبقى.", [pins.length]))) p.onClearPins!(); }} className={btn}><Eraser className="h-4 w-4" />{t("مسح القياسات")}</button>}
              {p.onSaveMarkups && <button disabled={!markups.length} onClick={() => { if (window.confirm(t("حذف كل التعليقات ({0}) من هذه اللوحة؟", [markups.length]))) p.onSaveMarkups!([]); }} className={btn}><Eraser className="h-4 w-4" />{t("مسح التعليقات")}</button>}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
