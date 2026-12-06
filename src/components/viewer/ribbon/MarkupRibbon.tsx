import { Cloud, RectangleHorizontal, Circle, Minus, MoveUpRight, Pencil, Type, MoveHorizontal, Eraser, ListTree, Undo2, X } from "lucide-react";
import type { MarkupKind } from "../../../types";
import { t as tr } from "../../../i18n";
import { MARKUP_COLOURS } from "../../../utils/markups";
import { rbBtn, rbGroup, type RibbonIcon, type RibbonSide, type ToolMode } from "./ribbonUi";

export const MARKUP_TOOLS: [MarkupKind | "eraser", string, RibbonIcon][] = [
  ["cloud", tr("سحابة"), Cloud], ["rect", tr("مستطيل"), RectangleHorizontal], ["ellipse", tr("بيضاوي"), Circle], ["line", tr("خط"), Minus],
  ["arrow", tr("سهم"), MoveUpRight], ["pen", tr("قلم حر"), Pencil], ["text", tr("نص"), Type], ["dim", tr("بُعد"), MoveHorizontal], ["eraser", tr("ممحاة"), Eraser],
];

interface MarkupRibbonProps extends Omit<RibbonSide, "closeSide"> {
  toolMode: ToolMode;
  pickTool: (mode: ToolMode) => void;
  markupKind: MarkupKind | "eraser";
  setMarkupKind: (k: MarkupKind | "eraser") => void;
  markupColor: string;
  setMarkupColor: (c: string) => void;
  /** Markups on this sheet. */
  markupCount: number;
  /** Remove the last markup. */
  onUndo: () => void;
  /** Remove every markup of the sheet (after the question). */
  onClearAll: () => void;
}

/** «مراجعة»: review markups (cloud, arrow, text…), their colour, undo and delete. */
export function MarkupRibbon({ toolMode, pickTool, markupKind, setMarkupKind, markupColor, setMarkupColor, markupCount, onUndo, onClearAll, sideOpen, sideTab, openSide }: MarkupRibbonProps) {
  return <>{[
    rbGroup(tr("أدوات التعليق"), <>
      {MARKUP_TOOLS.map(([k, label, Icon]) => (
        <button key={k} onClick={() => { pickTool("markup"); setMarkupKind(k); }} className={rbBtn(toolMode === "markup" && markupKind === k)}><Icon className="w-5 h-5" />{label}</button>
      ))}
    </>, "tools"),
    rbGroup(tr("اللون"), <div className="grid grid-cols-3 gap-1 px-1">
      {MARKUP_COLOURS.map((c) => (
        <button key={c} onClick={() => setMarkupColor(c)} aria-label={tr("لون {0}", [c])} aria-pressed={markupColor === c}
          className={`h-[22px] w-[22px] rounded-full border-2 ${markupColor === c ? "border-teal-600 ring-2 ring-teal-300" : "border-slate-300"}`} style={{ backgroundColor: c }} />
      ))}
    </div>, "colour"),
    rbGroup(tr("تعديل"), <>
      <button onClick={() => openSide("marks")} className={rbBtn(sideOpen && sideTab === "marks")}><ListTree className="w-5 h-5" />{tr("السجل")}</button>
      <button disabled={!markupCount} onClick={onUndo} className={`${rbBtn(false)} disabled:opacity-40`}><Undo2 className="w-5 h-5" />{tr("تراجع")}</button>
      <button disabled={!markupCount} onClick={() => { if (window.confirm(tr("حذف كل التعليقات ({0}) من هذه اللوحة؟", [markupCount]))) onClearAll(); }} className={`${rbBtn(false)} disabled:opacity-40`}><X className="w-5 h-5" />{tr("حذف الكل")}</button>
    </>, "edit"),
  ]}</>;
}
