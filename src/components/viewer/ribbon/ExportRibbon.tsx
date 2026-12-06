import { ImageDown, Printer, Share2, Send, FileSpreadsheet } from "lucide-react";
import { t as tr } from "../../../i18n";
import { rbBtn, rbGroup } from "./ribbonUi";

interface ExportRibbonProps {
  exportSheet: (how: "png" | "print" | "share") => Promise<void>;
  /** Opens the «تصدير الكميات من المخطط» review; absent when the screen has no takeoff to export to. */
  onOpenExport?: () => void;
  exportCsv: () => void;
}

/** «تصدير»: the sheet with its measurements and markups as an image, print or share; quantities and the CSV table. */
export function ExportRibbon({ exportSheet, onOpenExport, exportCsv }: ExportRibbonProps) {
  return <>{[
    rbGroup(tr("تصدير اللوحة مع القياسات والتعليقات"), <>
      <button onClick={() => void exportSheet("png")} className={rbBtn(false)}><ImageDown className="w-5 h-5" />{tr("حفظ صورة")}</button>
      <button onClick={() => void exportSheet("print")} className={rbBtn(false)}><Printer className="w-5 h-5" />{tr("طباعة")}</button>
      <button onClick={() => void exportSheet("share")} className={rbBtn(false)}><Share2 className="w-5 h-5" />{tr("مشاركة")}</button>
    </>, "out"),
    rbGroup(tr("بيانات"), <>
      {onOpenExport && <button onClick={onOpenExport} className={`${rbBtn(false)} min-w-[96px] border border-teal-500`}><Send className="w-5 h-5 text-teal-600 flip-ltr" />{tr("تصدير الكميات من المخطط")}</button>}
      <button onClick={exportCsv} className={rbBtn(false)}><FileSpreadsheet className="w-5 h-5" />{tr("جدول القياسات CSV")}</button>
    </>, "data"),
  ]}</>;
}
