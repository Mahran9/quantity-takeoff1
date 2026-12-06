/**
 * The viewer's «تصدير»: the drawing with its measurements and markups as a sharp PNG, to save, print or share.
 * A DXF/DWG is re-drawn at 3× the stage; a PDF page uses its page image at full resolution.
 */
import type { MeasurementPin, SheetMarkup } from "../types";
import { renderDxfToCanvas, ParsedDxfResult, DXF_DARK_BG } from "./dxfParser";
import { markupPath } from "./markups";

const W = 1000, H = 700;

export interface ExportInput {
  dark: boolean;
  dxf?: ParsedDxfResult;
  layerState?: Record<string, boolean>;
  /** Page image and where it sits in the stage (object-fit: contain). */
  img?: HTMLImageElement | null;
  imgBox?: { ox: number; oy: number; w: number; h: number };
  pins: MeasurementPin[];
  markups: SheetMarkup[];
}

/** Draws the sheet; returns null when there is nothing to draw (e.g. a demo sheet). */
export function renderSheetForExport(o: ExportInput): HTMLCanvasElement | null {
  const c = document.createElement("canvas");
  let map: (p: { x: number; y: number }) => { x: number; y: number };
  let k: number; // export px per stage px
  if (o.dxf) {
    k = 3;
    c.width = W * k;
    c.height = H * k;
    // Drawn as the stage at 3× (same fit and padding), so measurements and markups land where they are on screen.
    renderDxfToCanvas(c, o.dxf, o.layerState || {}, undefined, {
      dark: o.dark,
      view: { stageW: W, stageH: H, zoom: k, panX: 0, panY: 0, stageOx: 0, stageOy: 0, dpr: 1 },
    });
    map = (p) => ({ x: p.x * W * k, y: p.y * H * k });
  } else if (o.img && o.img.naturalWidth && o.imgBox) {
    const b = o.imgBox;
    c.width = o.img.naturalWidth;
    c.height = o.img.naturalHeight;
    k = c.width / b.w;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = o.dark ? DXF_DARK_BG : "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    if (o.dark) ctx.filter = "invert(0.9) hue-rotate(180deg)";
    ctx.drawImage(o.img, 0, 0);
    ctx.filter = "none";
    map = (p) => ({ x: ((p.x * W - b.ox) / b.w) * c.width, y: ((p.y * H - b.oy) / b.h) * c.height });
  } else return null;

  const ctx = c.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.direction = "ltr"; // notes start at the point they were placed, as on screen
  ctx.textAlign = "left";
  const lw = Math.max(2, 2.5 * k);
  for (const pin of o.pins) {
    const pts = pin.points.map(map);
    if (!pts.length) continue;
    ctx.strokeStyle = ctx.fillStyle = pin.color || "#0d9488";
    if (pin.type === "count") {
      for (const p of pts) { ctx.beginPath(); ctx.arc(p.x, p.y, 4 * k, 0, Math.PI * 2); ctx.fill(); }
      continue;
    }
    ctx.lineWidth = lw;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (pin.type === "area") { ctx.closePath(); ctx.globalAlpha = 0.2; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.stroke();
    const a = pts[0];
    ctx.font = `bold ${Math.round(12 * k)}px sans-serif`;
    ctx.fillText(`${pin.label}: ${pin.calculatedValue} ${pin.unit}`, a.x + 6 * k, a.y - 6 * k);
  }
  // Markups: their paths are in stage px; scale them into the export.
  const s = map({ x: 1 / W, y: 0 }).x - map({ x: 0, y: 0 }).x; // export px per stage px
  const o0 = map({ x: 0, y: 0 });
  for (const m of o.markups) {
    ctx.strokeStyle = ctx.fillStyle = m.color;
    if (m.kind === "text") {
      const p = map(m.points[0]);
      ctx.font = `bold ${Math.round((m.size || 14) * s)}px sans-serif`;
      ctx.fillText(m.text || "", p.x, p.y);
      continue;
    }
    ctx.save();
    ctx.setTransform(s, 0, 0, s, o0.x, o0.y);
    ctx.lineWidth = lw / s;
    ctx.stroke(new Path2D(markupPath(m, W, H, m.size || 14, m.size || 18)));
    ctx.restore();
    if (m.kind === "dim" && m.text && m.points.length >= 2) {
      // the dimension's value at its middle, above the line
      const a = map(m.points[0]), b = map(m.points[m.points.length - 1]);
      ctx.font = `bold ${Math.round((m.size || 14) * s)}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(m.text, (a.x + b.x) / 2, (a.y + b.y) / 2 - 6 * s);
      ctx.textAlign = "start";
    }
  }
  return c;
}

export const canvasToBlob = (c: HTMLCanvasElement) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("png"))), "image/png"));

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Prints the image alone (a hidden frame), fitted to the page. */
export function printBlob(blob: Blob, title: string) {
  const url = URL.createObjectURL(blob);
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(f);
  const d = f.contentDocument!;
  d.open();
  d.write(`<!doctype html><title>${title.replace(/[<&]/g, "")}</title><style>@page{margin:8mm}html,body{margin:0}img{width:100%;height:auto;display:block}</style><img src="${url}">`);
  d.close();
  const img = d.querySelector("img")!;
  const go = () => { f.contentWindow?.focus(); f.contentWindow?.print(); setTimeout(() => { f.remove(); URL.revokeObjectURL(url); }, 60000); };
  if (img.complete) go(); else img.onload = go;
}

/** Shares the image through the device's share sheet; falls back to saving it. Returns how it went. */
export async function shareBlob(blob: Blob, name: string, title: string): Promise<"shared" | "saved" | "cancelled"> {
  const file = new File([blob], name, { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], title }); return "shared"; } catch { return "cancelled"; }
  }
  downloadBlob(blob, name);
  return "saved";
}
