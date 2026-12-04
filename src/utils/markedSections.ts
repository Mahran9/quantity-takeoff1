import { PdfPath } from "./pdfVector";
import { LabelText } from "./labelledMembers";

/**
 * Concrete plans write a mark beside each column (C1, C2 …) and draw the column itself as a small rectangle. When the
 * column schedule is drawn as outlines (no text layer), that rectangle is the only readable section: this finds, for
 * every column mark, the small closed shape it is written beside and keeps its size in PDF points. The engine applies
 * the page scale and takes the size most of a mark's labels agree on.
 */
export interface MarkedRects {
  mark: string;
  /** Times the mark is written on the page. */
  labels: number;
  /** Drawn sizes found beside the labels, "w×h" in points (rounded to 0.1 pt, w ≤ h) → how many labels. */
  sizes: Record<string, number>;
}

/** Column-type marks: C1, C12, N2, PD3. */
export const COLUMN_MARK = /^(C|N|PD)\d{1,2}$/;

/** Concrete beam marks written along ground/tie beams: SF, GB1, TB2, GW1, SB3. */
export function rcBeamKey(raw: string): string | null {
  const m = /^(SF|GB|TB|GW|SB)\s?(\d{0,2})$/.exec(raw.replace(/\s+/g, " ").trim().toUpperCase());
  return m ? `${m[1]}${m[2]}` : null;
}

interface Box { x0: number; y0: number; x1: number; y1: number }

export function findMarkedRects(paths: PdfPath[], texts: LabelText[]): MarkedRects[] {
  const labels = texts.filter((t) => COLUMN_MARK.test((t.str || "").trim()) && Array.isArray(t.transform) && t.transform.length >= 6);
  if (!labels.length) return [];
  // Small closed shapes (four corners): columns drawn on a plan. Rooms, footings at large scales and frames are bigger.
  const CELL = 20;
  const grid = new Map<string, Box[]>();
  for (const p of paths) {
    if (!p.closed || p.points.length < 4 || p.points.length > 6) continue;
    const xs = p.points.map((q) => q[0]), ys = p.points.map((q) => q[1]);
    const b = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    if (Math.min(w, h) < 0.5 || Math.max(w, h) > 30) continue;
    const k = `${Math.floor((b.x0 + b.x1) / 2 / CELL)},${Math.floor((b.y0 + b.y1) / 2 / CELL)}`;
    (grid.get(k) || grid.set(k, []).get(k)!).push(b);
  }
  const out = new Map<string, MarkedRects>();
  for (const t of labels) {
    const mark = t.str.trim();
    const rec = out.get(mark) || out.set(mark, { mark, labels: 0, sizes: {} }).get(mark)!;
    rec.labels++;
    const [a, b, c, d, e, f] = t.transform;
    const fs = Math.hypot(c, d) || Math.hypot(a, b) || 1;
    const dl = Math.hypot(a, b) || 1;
    const ux = a / dl, uy = b / dl;
    const w = Math.max(t.width || 0, fs * 0.6 * mark.length);
    const cx = e + ux * w / 2 - uy * fs * 0.35, cy = f + uy * w / 2 + ux * fs * 0.35;
    const reach = Math.max(2.5 * fs, 4);
    let best: Box | null = null, bestD = Infinity;
    const g0x = Math.floor((cx - reach - 30) / CELL), g1x = Math.floor((cx + reach + 30) / CELL);
    const g0y = Math.floor((cy - reach - 30) / CELL), g1y = Math.floor((cy + reach + 30) / CELL);
    for (let gx = g0x; gx <= g1x; gx++) for (let gy = g0y; gy <= g1y; gy++) for (const bx of grid.get(`${gx},${gy}`) || []) {
      const dx = Math.max(bx.x0 - cx, 0, cx - bx.x1), dy = Math.max(bx.y0 - cy, 0, cy - bx.y1);
      const dist = Math.hypot(dx, dy);
      // The label's own glyph outlines sit under the text: a shape the label centre is inside of and no bigger than the
      // text is a letter, not a column.
      if (dist === 0 && Math.max(bx.x1 - bx.x0, bx.y1 - bx.y0) < fs * 0.9) continue;
      if (dist <= reach && dist < bestD) { bestD = dist; best = bx; }
    }
    if (!best) continue;
    const s = [best.x1 - best.x0, best.y1 - best.y0].sort((p, q) => p - q).map((v) => v.toFixed(1)).join("×");
    rec.sizes[s] = (rec.sizes[s] || 0) + 1;
  }
  return [...out.values()].filter((r) => Object.keys(r.sizes).length > 0);
}
