import React, { useEffect, useRef } from "react";
import { renderDxfToCanvas, DXF_DARK_BG, type ParsedDxfResult } from "../../utils/dxfParser";
import { STAGE_W, STAGE_H, releaseCanvas } from "../../utils/viewerSheet";
import { t } from "../../i18n";

interface Props {
  /** A CAD drawing (drawn small once) or the page image of a PDF / picture sheet. */
  dxf?: ParsedDxfResult;
  imageUrl?: string;
  layerState: Record<string, boolean>;
  dark: boolean;
  /** The part of the stage (stage px) on screen now. */
  view: { x0: number; y0: number; x1: number; y1: number };
  /** Centre the main view on this stage point. */
  onJump: (p: { x: number; y: number }) => void;
}

const W = 168, H = Math.round((W * STAGE_H) / STAGE_W);

/**
 * The whole sheet in a corner with the part on screen outlined: tap or drag on it to move there (as CAD viewers'
 * overview). The small drawing is redrawn only when the sheet, its layers or the theme change.
 */
export const MiniMap: React.FC<Props> = ({ dxf, imageUrl, layerState, dark, view, onJump }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragging = useRef(false);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !dxf) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = W * dpr; c.height = H * dpr;
    // The fit is the stage's own: drawn as the 1000 × 700 stage, scaled into the small canvas.
    renderDxfToCanvas(c, dxf, layerState, undefined, { dark, view: { stageW: STAGE_W, stageH: STAGE_H, zoom: (W * dpr) / STAGE_W, panX: 0, panY: 0, stageOx: 0, stageOy: 0, dpr: 1, rot: 0 } });
    return () => releaseCanvas(c);
  }, [dxf, layerState, dark]);

  const jump = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onJump({ x: ((e.clientX - r.left) / r.width) * STAGE_W, y: ((e.clientY - r.top) / r.height) * STAGE_H });
  };
  const k = W / STAGE_W;
  const x0 = Math.max(0, view.x0 * k), y0 = Math.max(0, view.y0 * k);
  const x1 = Math.min(W, view.x1 * k), y1 = Math.min(H, view.y1 * k);
  const whole = view.x0 <= 0 && view.y0 <= 0 && view.x1 >= STAGE_W && view.y1 >= STAGE_H;

  return (
    <div className="absolute bottom-2 end-2 z-30 hidden md:block rounded-xl border border-slate-300 p-1 shadow-lg" style={{ background: "var(--surface)" }}
      onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <div dir="ltr" className="relative cursor-pointer overflow-hidden rounded-lg" style={{ width: W, height: H, background: dark ? DXF_DARK_BG : "#ffffff" }}
        role="img" aria-label={t("الخريطة المصغّرة: اضغط للانتقال")} title={t("الخريطة المصغّرة: اضغط للانتقال")}
        onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); jump(e); }}
        onPointerMove={(e) => { if (dragging.current) jump(e); }}
        onPointerUp={() => { dragging.current = false; }}
        onPointerCancel={() => { dragging.current = false; }}>
        {dxf
          ? <canvas ref={canvasRef} style={{ width: W, height: H }} className="pointer-events-none" />
          : imageUrl
            ? <img src={imageUrl} alt="" className="pointer-events-none h-full w-full object-contain" style={{ filter: dark ? "invert(0.9) hue-rotate(180deg)" : undefined }} />
            : null}
        {!whole && x1 > x0 && y1 > y0 && (
          <div className="pointer-events-none absolute border-2 border-teal-500" style={{ left: x0, top: y0, width: x1 - x0, height: y1 - y0, background: "color-mix(in srgb, var(--accent) 15%, transparent)" }} />
        )}
      </div>
    </div>
  );
};
