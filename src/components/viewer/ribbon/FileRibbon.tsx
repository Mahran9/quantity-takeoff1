import { FolderOpen, FileStack, X, PanelLeftOpen, Maximize2, Minimize2 } from "lucide-react";
import { t as tr } from "../../../i18n";
import { rbBtn, rbGroup, type RibbonSide } from "./ribbonUi";

interface FileRibbonProps extends RibbonSide {
  onOpenFile?: () => void;
  onDeleteSheet?: () => void;
  /** Sheets in the project (at least this one). */
  sheetCount: number;
  isFull: boolean;
  toggleFull: () => void;
}

/** «ملف»: open a drawing, the sheet list, delete the sheet; side panel and full screen. */
export function FileRibbon({ onOpenFile, onDeleteSheet, sheetCount, isFull, toggleFull, sideOpen, sideTab, openSide, closeSide }: FileRibbonProps) {
  return <>{[
    rbGroup(tr("ملف"), <>
      {onOpenFile && <button onClick={onOpenFile} className={rbBtn(false)}><FolderOpen className="w-5 h-5" />{tr("فتح ملف")}</button>}
      <button onClick={() => openSide("sheets")} className={rbBtn(sideOpen && sideTab === "sheets")}><FileStack className="w-5 h-5" />{tr("اللوحات {0}", [sheetCount])}</button>
      {onDeleteSheet && <button onClick={onDeleteSheet} className={rbBtn(false)}><X className="w-5 h-5" />{tr("حذف اللوحة")}</button>}
    </>, "file"),
    rbGroup(tr("الشاشة"), <>
      <button onClick={() => (sideOpen ? closeSide() : openSide(sideTab))} className={rbBtn(sideOpen)} aria-pressed={sideOpen}><PanelLeftOpen className="w-5 h-5 flip-ltr" />{tr("اللوحة الجانبية")}</button>
      <button onClick={toggleFull} className={`${rbBtn(isFull)} hidden sm:flex`}>{isFull ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}{isFull ? tr("خروج") : tr("ملء الشاشة")}</button>
    </>, "screen"),
  ]}</>;
}
