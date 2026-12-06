import { MousePointer, Ruler, Square, Hash, Shapes, BoxSelect, Triangle, LocateFixed, Crosshair, Copy, Spline, Pentagon, Type, Send, BarChart3, Settings2, Magnet, CornerDownLeft } from "lucide-react";
import { t as tr } from "../../../i18n";
import { rbBtn, rbGroup, type RibbonIcon, type RibbonSide, type ToolMode } from "./ribbonUi";

interface MeasureRibbonProps extends Omit<RibbonSide, "closeSide"> {
  toolMode: ToolMode;
  pickTool: (mode: ToolMode) => void;
  /** The smart tools read drawn geometry: a PDF or a DXF/DWG. */
  smartTools: boolean;
  /** Opens the «تصدير الكميات من المخطط» review; absent when the screen has no takeoff to export to. */
  onOpenExport?: () => void;
  dimOpen: boolean;
  onToggleDim: () => void;
  snapOn: boolean;
  onToggleSnap: () => void;
  orthoOn: boolean;
  onToggleOrtho: () => void;
}

/** «قياس»: manual tools, smart takeoff, export the quantities, statistics and dimension settings, drawing aids. */
export function MeasureRibbon({ toolMode, pickTool, smartTools, onOpenExport, dimOpen, onToggleDim, snapOn, onToggleSnap, orthoOn, onToggleOrtho, sideOpen, sideTab, openSide }: MeasureRibbonProps) {
  return <>{[
    rbGroup(tr("قياس يدوي"), <>
      {(([
        ["select", tr("تصفح"), MousePointer],
        ["length", tr("مسافة"), Ruler],
        ["area", tr("مساحة"), Square],
        ["count", tr("عدّ"), Hash],
        ["entity", tr("قياس عنصر"), Shapes],
        ["winselect", tr("تحديد بنافذة"), BoxSelect],
        ["angle", tr("زاوية"), Triangle],
        ["point", tr("إحداثيات"), LocateFixed],
        ["calibrate", tr("معايرة"), Crosshair],
      ] as [ToolMode, string, RibbonIcon][])).map(([mode, label, Icon]) => (
        <button key={mode} onClick={() => pickTool(mode)} className={rbBtn(toolMode === mode)}><Icon className="w-5 h-5" />{label}</button>
      ))}
    </>, "manual"),
    smartTools ? rbGroup(tr("حصر ذكي"), <>
      {(([
        ["symbols", tr("عدّ المتشابه"), Copy],
        ["lines", tr("أطوال متشابهة"), Spline],
        ["shape", tr("مساحة شكل"), Pentagon],
        ["text", tr("عدّ نص"), Type],
      ] as [ToolMode, string, RibbonIcon][])).map(([mode, label, Icon]) => (
        <button key={mode} onClick={() => pickTool(mode)} className={rbBtn(toolMode === mode)}><Icon className="w-5 h-5" />{label}</button>
      ))}
    </>, "smart") : null,
    onOpenExport ? rbGroup(tr("الحصر"), <>
      <button onClick={onOpenExport} className={`${rbBtn(false)} min-w-[96px] border border-teal-500`}><Send className="w-5 h-5 text-teal-600 flip-ltr" />{tr("تصدير الكميات من المخطط")}</button>
    </>, "takeoff") : null,
    rbGroup(tr("الإحصاء والإعدادات"), <>
      <button onClick={() => openSide("stats")} className={rbBtn(sideOpen && sideTab === "stats")}><BarChart3 className="w-5 h-5" />{tr("الإحصاء")}</button>
      <button onClick={onToggleDim} className={rbBtn(dimOpen)} aria-expanded={dimOpen}><Settings2 className="w-5 h-5" />{tr("إعدادات الأبعاد")}</button>
    </>, "stats"),
    rbGroup(tr("مساعدات الرسم"), <>
      <button onClick={onToggleSnap} className={rbBtn(snapOn)} title="F3" aria-pressed={snapOn}><Magnet className="w-5 h-5" />{tr("التقاط")}</button>
      <button onClick={onToggleOrtho} className={rbBtn(orthoOn)} title="F8" aria-pressed={orthoOn}><CornerDownLeft className="w-5 h-5" />{tr("متعامد")}</button>
    </>, "aids"),
  ]}</>;
}
