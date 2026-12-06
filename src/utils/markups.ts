/**
 * Markups drawn on a sheet in the viewer (as in DWG viewers): revision cloud, rectangle, line, arrow, ellipse,
 * freehand pen and text notes. Points are fractions of the 1000 × 700 stage, like measurement pins, so they stay on the
 * drawing at any zoom and rotation and are saved with the sheet.
 */
import type { SheetMarkup, MarkupKind } from "../types";

export type { SheetMarkup, MarkupKind };
type P = { x: number; y: number };

export const MARKUP_COLOURS = ["#ef4444", "#f59e0b", "#22d3ee", "#22c55e", "#a855f7", "#e5e7eb"] as const;

/** Revision cloud along the rectangle a–b (stage px): a chain of outward arcs about `arc` px long. */
export function cloudPath(a: P, b: P, arc: number): string {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  const corners: P[] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  let d = `M${x0.toFixed(2)} ${y0.toFixed(2)}`;
  for (let i = 0; i < 4; i++) {
    const p = corners[i], q = corners[(i + 1) % 4];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    const n = Math.max(1, Math.round(len / Math.max(arc, 1e-6)));
    const r = len / n / 2;
    for (let k = 1; k <= n; k++) {
      const x = p.x + ((q.x - p.x) * k) / n, y = p.y + ((q.y - p.y) * k) / n;
      // sweep 1 bulges outward for a clockwise outline (y down)
      d += `A${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}`;
    }
  }
  return d + "Z";
}

/** SVG path of a markup in stage px (`head` = arrow head size in stage px). Text has no path. */
export function markupPath(m: SheetMarkup, W: number, H: number, head: number, arc: number): string {
  const pts = m.points.map((p) => ({ x: p.x * W, y: p.y * H }));
  if (!pts.length || m.kind === "text") return "";
  const f = (p: P) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  if (m.kind === "pen") return pts.map((p, i) => `${i ? "L" : "M"}${f(p)}`).join("");
  const a = pts[0], b = pts[pts.length - 1];
  if (m.kind === "line") return `M${f(a)}L${f(b)}`;
  if (m.kind === "dim") {
    // a dimension: the line with a short tick across each end (the value is written at the middle by the viewer)
    const ang = Math.atan2(b.y - a.y, b.x - a.x), t = head * 0.6;
    const nx = -Math.sin(ang) * t, ny = Math.cos(ang) * t;
    const tick = (p: P) => `M${(p.x - nx).toFixed(2)} ${(p.y - ny).toFixed(2)}L${(p.x + nx).toFixed(2)} ${(p.y + ny).toFixed(2)}`;
    return `M${f(a)}L${f(b)}${tick(a)}${tick(b)}`;
  }
  if (m.kind === "arrow") {
    const ang = Math.atan2(b.y - a.y, b.x - a.x), s = 0.45;
    const l = { x: b.x - head * Math.cos(ang - s), y: b.y - head * Math.sin(ang - s) };
    const r = { x: b.x - head * Math.cos(ang + s), y: b.y - head * Math.sin(ang + s) };
    return `M${f(a)}L${f(b)}M${f(l)}L${f(b)}L${f(r)}`;
  }
  if (m.kind === "rect") return `M${f(a)}L${b.x.toFixed(2)} ${a.y.toFixed(2)}L${f(b)}L${a.x.toFixed(2)} ${b.y.toFixed(2)}Z`;
  if (m.kind === "ellipse") {
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2;
    return `M${(cx - rx).toFixed(2)} ${cy.toFixed(2)}A${rx.toFixed(2)} ${ry.toFixed(2)} 0 1 0 ${(cx + rx).toFixed(2)} ${cy.toFixed(2)}A${rx.toFixed(2)} ${ry.toFixed(2)} 0 1 0 ${(cx - rx).toFixed(2)} ${cy.toFixed(2)}Z`;
  }
  return cloudPath(a, b, arc);
}

const segDist = (p: P, a: P, b: P) => {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
};

/** Distance (stage px) from a point to a markup's outline, or 0 when inside a text note's box. */
export function markupDistance(m: SheetMarkup, p: P, W: number, H: number): number {
  const pts = m.points.map((q) => ({ x: q.x * W, y: q.y * H }));
  if (!pts.length) return Infinity;
  const a = pts[0], b = pts[pts.length - 1];
  if (m.kind === "text") {
    const h = m.size || 14, w = Math.max(h, (m.text || "").length * h * 0.6);
    const inX = p.x >= a.x - 2 && p.x <= a.x + w + 2, inY = p.y >= a.y - h - 2 && p.y <= a.y + 4;
    return inX && inY ? 0 : Math.hypot(Math.max(a.x - p.x, 0, p.x - a.x - w), Math.max(a.y - h - p.y, 0, p.y - a.y));
  }
  if (m.kind === "pen") {
    let d = Infinity;
    for (let i = 1; i < pts.length; i++) d = Math.min(d, segDist(p, pts[i - 1], pts[i]));
    return pts.length === 1 ? Math.hypot(a.x - p.x, a.y - p.y) : d;
  }
  if (m.kind === "line" || m.kind === "arrow" || m.kind === "dim") return segDist(p, a, b);
  if (m.kind === "ellipse") {
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, rx = Math.abs(b.x - a.x) / 2 || 1e-6, ry = Math.abs(b.y - a.y) / 2 || 1e-6;
    const k = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry);
    return Math.abs(k - 1) * Math.min(rx, ry);
  }
  const c = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
  return Math.min(...c.map((q, i) => segDist(p, q, c[(i + 1) % 4])));
}

/** The markup under a point (nearest within `tol` stage px), or -1. */
export function markupAt(list: SheetMarkup[], p: P, tol: number, W: number, H: number): number {
  let best = tol, idx = -1;
  list.forEach((m, i) => { const d = markupDistance(m, p, W, H); if (d <= best) { best = d; idx = i; } });
  return idx;
}

/** A freehand stroke keeps a point only when it moved at least `minStep` stage px (keeps saved projects small). */
export function thinStroke(pts: P[], minStep: number, W: number, H: number): P[] {
  const out: P[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot((p.x - q.x) * W, (p.y - q.y) * H) >= minStep) out.push(p);
  }
  const last = pts[pts.length - 1];
  if (last && out[out.length - 1] !== last) out.push(last);
  return out;
}
