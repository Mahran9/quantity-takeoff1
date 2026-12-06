import { Hand, Expand, RefreshCw, ScanLine, BoxSelect, Map as MapIcon, ZoomIn, ZoomOut, RotateCw, Layers, Contrast, Search, Maximize2, Minimize2, Columns2, Rows2, X } from "lucide-react";
import { t as tr } from "../../../i18n";
import { rbBtn, rbGroup, type RibbonSide, type ToolMode } from "./ribbonUi";

interface ViewRibbonProps extends Omit<RibbonSide, "closeSide"> {
  toolMode: ToolMode;
  pickTool: (mode: ToolMode) => void;
  fitView: () => void;
  /** Redraw the sheet from its data. */
  onRegen: () => void;
  showMini: boolean;
  onToggleMini: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  /** Quarter turns of the view (0–3). */
  rot: number;
  rotateView: () => void;
  /** CAD layers in the sheet (the layers button shows only when there are some). */
  layerCount: number;
  cadDark: boolean;
  onToggleCadDark: () => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  isFull: boolean;
  toggleFull: () => void;
  split?: "row" | "col" | null;
  onSplit?: (d: "row" | "col" | null) => void;
}

/** «عرض اللوحة»: pan, fit, zoom, rotate; background, text search, full screen; split screen. */
export function ViewRibbon(p: ViewRibbonProps) {
  const { toolMode, pickTool, sideOpen, sideTab, openSide, isFull, toggleFull, split, onSplit } = p;
  return <>{[
    rbGroup(tr("تنقل"), <>
      <button onClick={() => pickTool("select")} className={rbBtn(toolMode === "select")}><Hand className="w-5 h-5" />{tr("تحريك")}</button>
      <button onClick={() => p.fitView()} className={rbBtn(false)}><Expand className="w-5 h-5" />{tr("عرض الكل")}</button>
      <button onClick={p.onRegen} className={rbBtn(false)} title={tr("إعادة رسم اللوحة من بياناتها")}><RefreshCw className="w-5 h-5" />{tr("إعادة الرسم")}</button>
      <button onClick={() => pickTool("zoomwin")} className={rbBtn(toolMode === "zoomwin")}><ScanLine className="w-5 h-5" />{tr("نافذة تكبير")}</button>
      <button onClick={() => pickTool("winselect")} className={rbBtn(toolMode === "winselect")}><BoxSelect className="w-5 h-5" />{tr("تحديد بنافذة")}</button>
      <button onClick={p.onToggleMini} className={`${rbBtn(p.showMini)} hidden sm:flex`} aria-pressed={p.showMini}><MapIcon className="w-5 h-5" />{tr("الخريطة المصغّرة")}</button>
      <button onClick={p.onZoomIn} className={rbBtn(false)}><ZoomIn className="w-5 h-5" />{tr("تكبير")}</button>
      <button onClick={p.onZoomOut} className={rbBtn(false)}><ZoomOut className="w-5 h-5" />{tr("تصغير")}</button>
      <button onClick={p.rotateView} className={rbBtn(p.rot !== 0)}><RotateCw className="w-5 h-5" />{tr("تدوير {0}", [p.rot ? `${p.rot * 90}°` : ""])}</button>
    </>, "nav"),
    rbGroup(tr("العرض"), <>
      {p.layerCount > 0 && (
        <button onClick={() => openSide("layers")} className={rbBtn(sideOpen && sideTab === "layers")}><Layers className="w-5 h-5" />{tr("الطبقات {0}", [p.layerCount])}</button>
      )}
      <button onClick={p.onToggleCadDark} className={rbBtn(false)} title={tr("خلفية الرسم: داكنة كبرامج الأوتوكاد أو ورق أبيض")}><Contrast className="w-5 h-5" />{p.cadDark ? tr("خلفية داكنة") : tr("ورق أبيض")}</button>
      <button onClick={p.onToggleSearch} className={rbBtn(p.searchOpen)}><Search className="w-5 h-5" />{tr("بحث نص")}</button>
      <button onClick={toggleFull} className={`${rbBtn(isFull)} hidden sm:flex`}>{isFull ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}{isFull ? tr("خروج") : tr("ملء الشاشة")}</button>
    </>, "show"),
    onSplit ? rbGroup(tr("تقسيم الشاشة"), <>
      <button onClick={() => onSplit(split === "row" ? null : "row")} className={rbBtn(split === "row")} aria-pressed={split === "row"}><Columns2 className="w-5 h-5" />{tr("جنباً إلى جنب")}</button>
      <button onClick={() => onSplit(split === "col" ? null : "col")} className={rbBtn(split === "col")} aria-pressed={split === "col"}><Rows2 className="w-5 h-5" />{tr("فوق وتحت")}</button>
      {split && <button onClick={() => onSplit(null)} className={rbBtn(false)}><X className="w-5 h-5" />{tr("إغلاق التقسيم")}</button>}
    </>, "split") : null,
  ]}</>;
}
