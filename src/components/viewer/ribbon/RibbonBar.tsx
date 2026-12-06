import React from "react";
import { SlidersHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import { t as tr, dir } from "../../../i18n";
import { RIBBONS, type Ribbon } from "./ribbonUi";

interface RibbonBarProps {
  ribbon: Ribbon;
  setRibbon: (r: Ribbon) => void;
  /** The scale chip's words, and whether the sheet still has no scale (the chip turns amber). */
  scaleLabel: string;
  scaleUnset: boolean;
  onCalibrate: () => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
  /** The open tab's tool groups. */
  children: React.ReactNode;
}

/** Ribbon (as in DWG viewers): tabs, then big labelled tools in groups. Scale and zoom stay on the tab row. */
export function RibbonBar({ ribbon, setRibbon, scaleLabel, scaleUnset, onCalibrate, zoom, onZoomIn, onZoomOut, onResetView, children }: RibbonBarProps) {
  return (
    <div className="shrink-0 border-b border-slate-200 z-10" dir={dir()} style={{ background: "var(--surface)" }}>
      <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-50 px-1.5">
        <div className="flex shrink-0 items-end gap-0.5 pt-1" role="tablist" aria-label={tr("أشرطة الأدوات")}>
          {RIBBONS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={ribbon === k} onClick={() => setRibbon(k)}
              className={`h-8 rounded-t-lg border border-b-0 px-2.5 sm:px-3.5 text-[13px] font-bold -mb-px ${ribbon === k ? "border-slate-200 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"}`}
              style={ribbon === k ? { background: "var(--surface)" } : undefined}>{label}</button>
          ))}
        </div>
        <div className="ms-auto flex min-w-0 items-center gap-1 py-1 text-xs">
          <button
            onClick={onCalibrate}
            className={`flex h-7 min-w-0 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-bold ${scaleUnset ? "border-amber-500 text-amber-800" : "border-slate-300 text-slate-700"}`}
            title={tr("معايرة مقياس الرسم بنقطتين معلومتي المسافة")}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{scaleLabel}</span>
          </button>
          <button onClick={onZoomOut} className="hidden sm:grid h-7 w-7 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" title={tr("تصغير")} aria-label={tr("تصغير")}><ZoomOut className="w-4 h-4" /></button>
          <button onClick={onResetView} className="h-7 min-w-[2.75rem] px-1 rounded-lg font-mono font-bold text-slate-700 hover:bg-slate-100" title={tr("ملاءمة الشاشة")}>{Math.round(zoom * 100)}%</button>
          <button onClick={onZoomIn} className="hidden sm:grid h-7 w-7 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" title={tr("تكبير")} aria-label={tr("تكبير")}><ZoomIn className="w-4 h-4" /></button>
        </div>
      </div>
      <div className="flex items-stretch overflow-x-auto px-1 py-1" role="toolbar" aria-label={RIBBONS.find((r) => r[0] === ribbon)?.[1]}>
        {children}
      </div>
    </div>
  );
}
