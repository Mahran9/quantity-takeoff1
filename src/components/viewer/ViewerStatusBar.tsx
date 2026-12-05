import React from "react";
import { FileStack, Ruler, MessageSquare, Moon, Sun, Languages } from "lucide-react";
import { t, dir, isEn, setLang } from "../../i18n";

interface Props {
  sheetCount: number;
  measurements: number;
  annotations: number;
  /** Drawing shown on black (CAD style) or on white paper. */
  dark: boolean;
  onToggleDark: () => void;
  /** Pointer coordinates, written straight into this span by the viewer (no re-render per mouse move). */
  coordRef: React.Ref<HTMLSpanElement>;
  snapOn: boolean;
  onSnap: () => void;
  orthoOn: boolean;
  onOrtho: () => void;
  /** The segment being drawn: length, angle and its run across and down. */
  seg: { len: number; ang: number; dx: number; dy: number } | null;
  snapName?: string;
  zoom: number;
  scaleLabel: string;
  calibrated: boolean;
  layers?: { on: number; total: number };
  toolLabel: string;
}

const chip = "flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5";

/**
 * The viewer's bottom bar, as in CAD programs: pointer coordinates, snap and ortho, the segment being drawn, then the
 * sheet's counts and the display state (sheets, measurements, notes, dark/light, language, zoom, scale, tool).
 * Every label follows the app language; the numbers stay Latin.
 */
export const ViewerStatusBar: React.FC<Props> = (p) => {
  const en = isEn();
  return (
    <div className="qto-statusbar h-9 shrink-0 flex items-center gap-1.5 border-t border-slate-200 bg-slate-50 px-2 text-[11px] text-slate-600 overflow-x-auto overflow-y-hidden" dir={dir()} role="status" aria-label={t("شريط الحالة")}>
      <span ref={p.coordRef} className="hidden md:inline min-w-[150px] shrink-0 font-mono text-slate-700" dir="ltr">X —  Y —</span>
      <button onClick={p.onSnap} aria-pressed={p.snapOn} title="F3" className={`${chip} font-bold ${p.snapOn ? "bg-teal-500 text-slate-900" : "border border-slate-300 text-slate-500"}`}>{t("التقاط")}</button>
      <button onClick={p.onOrtho} aria-pressed={p.orthoOn} title="F8" className={`${chip} font-bold ${p.orthoOn ? "bg-teal-500 text-slate-900" : "border border-slate-300 text-slate-500"}`}>{t("متعامد")}</button>
      {p.seg && <span className="shrink-0 font-mono text-slate-700" dir="ltr">L {p.seg.len.toFixed(2)} m  ∠ {p.seg.ang.toFixed(1)}°  ΔX {p.seg.dx.toFixed(2)}  ΔY {p.seg.dy.toFixed(2)}</span>}
      {p.snapName && <span className="shrink-0 font-bold text-green-600">{p.snapName}</span>}

      <span className="ms-auto" />
      <span className={chip} title={t("عدد اللوحات")} aria-label={t("{0} لوحة", [p.sheetCount])}>
        <FileStack className="h-3.5 w-3.5" /><span className="lg:hidden font-mono font-bold" dir="ltr">{p.sheetCount}</span><span className="hidden lg:inline">{t("{0} لوحة", [p.sheetCount])}</span>
      </span>
      <span className={chip} title={t("عدد القياسات")} aria-label={t("{0} قياس", [p.measurements])}>
        <Ruler className="h-3.5 w-3.5" /><span className="lg:hidden font-mono font-bold" dir="ltr">{p.measurements}</span><span className="hidden lg:inline">{t("{0} قياس", [p.measurements])}</span>
      </span>
      <span className={chip} title={t("عدد التعليقات")} aria-label={t("{0} تعليق", [p.annotations])}>
        <MessageSquare className="h-3.5 w-3.5" /><span className="lg:hidden font-mono font-bold" dir="ltr">{p.annotations}</span><span className="hidden lg:inline">{t("{0} تعليق", [p.annotations])}</span>
      </span>
      <button onClick={p.onToggleDark} className={`${chip} border border-slate-300 font-bold text-slate-700`} title={p.dark ? t("التبديل إلى الوضع الفاتح") : t("التبديل إلى الوضع الداكن")} aria-label={p.dark ? t("التبديل إلى الوضع الفاتح") : t("التبديل إلى الوضع الداكن")}>
        {p.dark ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}<span>{p.dark ? t("داكن") : t("فاتح")}</span>
      </button>
      <button onClick={() => setLang(en ? "ar" : "en")} className={`${chip} border border-slate-300 font-bold text-slate-700`} title={en ? "التبديل إلى العربية" /* i18n-keep */ : "Switch to English" /* i18n-keep */} lang={en ? "ar" : "en"}>
        <Languages className="h-3.5 w-3.5" /><span>{en ? "EN" : "ع"}</span>
      </button>
      <span className="shrink-0 font-mono" dir="ltr">{Math.round(p.zoom * 100)}%</span>
      <span className={`hidden sm:inline shrink-0 font-bold ${p.calibrated ? "text-teal-700" : "text-amber-700"}`}>{p.scaleLabel}</span>
      {p.layers && <span className="hidden md:inline shrink-0">{t("الطبقات {0}/{1}", [p.layers.on, p.layers.total])}</span>}
      <span className="shrink-0 font-bold text-slate-700">{p.toolLabel}</span>
    </div>
  );
};
