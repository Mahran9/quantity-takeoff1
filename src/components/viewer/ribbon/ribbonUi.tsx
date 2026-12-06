import React from "react";
import { t as tr } from "../../../i18n";
import type { SideTab } from "../ViewerSidePanel";

/** Tools that read the drawn geometry: tap one thing, the app finds the rest. */
export type SmartMode = "symbols" | "lines" | "shape" | "text";
export type ToolMode = "select" | "calibrate" | "count" | "length" | "area" | "angle" | "point" | "zoomwin" | "winselect" | "entity" | "markup" | SmartMode;
export type RibbonIcon = React.ComponentType<{ className?: string }>;

export type Ribbon = "file" | "view" | "measure" | "layers" | "markup" | "export";
/** The ribbon's tabs, by job: file, view, measure, layers and sheets, review markups, export and share. */
export const RIBBONS: [Ribbon, string][] = [["file", tr("ملف")], ["view", tr("عرض اللوحة")], ["measure", tr("قياس")], ["layers", tr("الطبقات")], ["markup", tr("مراجعة")], ["export", tr("تصدير")]];

/** The side panel as the ribbon's buttons see it. */
export interface RibbonSide {
  sideOpen: boolean;
  sideTab: SideTab;
  openSide: (tab: SideTab) => void;
  closeSide: () => void;
}

/** A big labelled ribbon tool; `on` when its tool or panel is the one in use. */
export const rbBtn = (on: boolean) =>
  `flex h-[50px] md:h-[54px] min-w-[52px] md:min-w-[58px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-bold leading-none ${
    on ? "bg-teal-500 text-slate-900" : "text-slate-600 hover:bg-slate-100"
  }`;

/** A group of ribbon tools with its caption under them (captions hide on phones). */
export const rbGroup = (caption: string, children: React.ReactNode, key?: string) => (
  <div key={key || caption} className="flex shrink-0 flex-col items-stretch border-e border-slate-200 px-1 last:border-e-0">
    <div className="flex items-center gap-0.5">{children}</div>
    <div className="hidden md:block pt-0.5 text-center text-[10px] font-bold text-slate-400">{caption}</div>
  </div>
);
