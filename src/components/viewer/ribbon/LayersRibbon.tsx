import { Layers, Eye, EyeOff, FileStack, ListTree, BarChart3 } from "lucide-react";
import { t as tr } from "../../../i18n";
import { rbBtn, rbGroup, type RibbonSide } from "./ribbonUi";

interface LayersRibbonProps extends Omit<RibbonSide, "closeSide"> {
  /** CAD layers in the sheet (0 for a PDF or an image). */
  layerCount: number;
  setAllLayers: (on: boolean) => void;
}

/** «الطبقات»: the layer list, show or hide every layer; the sheets, log and statistics lists. */
export function LayersRibbon({ layerCount, setAllLayers, sideOpen, sideTab, openSide }: LayersRibbonProps) {
  return <>{[
    rbGroup(tr("الطبقات"), <>
      <button onClick={() => openSide("layers")} className={rbBtn(sideOpen && sideTab === "layers")}><Layers className="w-5 h-5" />{tr("الطبقات {0}", [layerCount])}</button>
      <button disabled={!layerCount} onClick={() => setAllLayers(true)} className={`${rbBtn(false)} disabled:opacity-40`}><Eye className="w-5 h-5" />{tr("إظهار الكل")}</button>
      <button disabled={!layerCount} onClick={() => setAllLayers(false)} className={`${rbBtn(false)} disabled:opacity-40`}><EyeOff className="w-5 h-5" />{tr("إخفاء الكل")}</button>
    </>, "layers"),
    rbGroup(tr("اللوحات والسجل"), <>
      <button onClick={() => openSide("sheets")} className={rbBtn(sideOpen && sideTab === "sheets")}><FileStack className="w-5 h-5" />{tr("اللوحات")}</button>
      <button onClick={() => openSide("marks")} className={rbBtn(sideOpen && sideTab === "marks")}><ListTree className="w-5 h-5" />{tr("السجل")}</button>
      <button onClick={() => openSide("stats")} className={rbBtn(sideOpen && sideTab === "stats")}><BarChart3 className="w-5 h-5" />{tr("الإحصاء")}</button>
    </>, "lists"),
  ]}</>;
}
