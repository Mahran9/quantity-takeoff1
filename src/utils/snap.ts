/**
 * Object snap for the viewer (as in CAD programs): while measuring, the pointer jumps to the nearest drawn endpoint,
 * midpoint, or point on a line. Works on any PageGeometry (PDF vector paths or a DXF/DWG), in page points.
 */
import type { PageGeometry } from "./sheetGeometry";
import { F_CLOSED } from "./sheetGeometry";

export type SnapKind = "end" | "mid" | "near";
export interface SnapHit { x: number; y: number; kind: SnapKind }

export interface SnapIndex {
  g: PageGeometry;
  cell: number;
  cols: number;
  rows: number;
  /** Segment endpoints, by cell: [x0, y0, x1, y1] in page points per segment. */
  seg: Float32Array;
  /** Cell → segment indices (segments longer than a few cells are listed in `long`). */
  cells: Map<number, number[]>;
  long: number[];
}

const CELL = 6; // page points
const LONG_CELLS = 64;

/** Builds the lookup once per drawing (a few hundred thousand segments take well under a second). */
export function buildSnapIndex(g: PageGeometry): SnapIndex {
  const W = g.vpW, H = g.vpH;
  const cols = Math.max(1, Math.ceil(W / CELL) + 2), rows = Math.max(1, Math.ceil(H / CELL) + 2);
  const n = g.starts.length - 1;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const c = g.starts[i + 1] - g.starts[i];
    total += (g.flags[i] & F_CLOSED) !== 0 ? c : Math.max(0, c - 1);
  }
  const seg = new Float32Array(total * 4);
  const cells = new Map<number, number[]>();
  const long: number[] = [];
  const cellOf = (x: number, y: number) => {
    const cx = Math.min(cols - 1, Math.max(0, Math.floor(x / CELL) + 1)), cy = Math.min(rows - 1, Math.max(0, Math.floor(y / CELL) + 1));
    return cy * cols + cx;
  };
  const push = (c: number, s: number) => { const a = cells.get(c); if (a) { if (a[a.length - 1] !== s) a.push(s); } else cells.set(c, [s]); };
  let s = 0;
  for (let i = 0; i < n; i++) {
    const a = g.starts[i], b = g.starts[i + 1];
    const closed = (g.flags[i] & F_CLOSED) !== 0;
    const last = closed ? b : b - 1;
    for (let k = a; k < last; k++) {
      const k2 = k + 1 < b ? k + 1 : a;
      const x0 = g.coords[k * 2] * W, y0 = g.coords[k * 2 + 1] * H, x1 = g.coords[k2 * 2] * W, y1 = g.coords[k2 * 2 + 1] * H;
      seg[s * 4] = x0; seg[s * 4 + 1] = y0; seg[s * 4 + 2] = x1; seg[s * 4 + 3] = y1;
      const len = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.ceil(len / (CELL / 2));
      if (steps > LONG_CELLS * 2) long.push(s);
      else for (let t = 0; t <= steps; t++) { const f = steps ? t / steps : 0; push(cellOf(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f), s); }
      s++;
    }
  }
  return { g, cell: CELL, cols, rows, seg, cells, long };
}

/**
 * The snap point for a pointer at `p` (page points) within `tol` page points: an endpoint wins over a midpoint, which
 * wins over the nearest point on a line, as long as each is inside the tolerance.
 */
export function snapAt(idx: SnapIndex, p: { x: number; y: number }, tol: number): SnapHit | null {
  const r = Math.ceil(tol / idx.cell) + 1;
  const cx = Math.floor(p.x / idx.cell) + 1, cy = Math.floor(p.y / idx.cell) + 1;
  let bestEnd = tol, end: SnapHit | null = null;
  let bestMid = tol, mid: SnapHit | null = null;
  let bestNear = tol, near: SnapHit | null = null;
  const seen = new Set<number>();
  const test = (s: number) => {
    if (seen.has(s)) return;
    seen.add(s);
    const q = idx.seg;
    const x0 = q[s * 4], y0 = q[s * 4 + 1], x1 = q[s * 4 + 2], y1 = q[s * 4 + 3];
    let d = Math.hypot(x0 - p.x, y0 - p.y);
    if (d < bestEnd) { bestEnd = d; end = { x: x0, y: y0, kind: "end" }; }
    d = Math.hypot(x1 - p.x, y1 - p.y);
    if (d < bestEnd) { bestEnd = d; end = { x: x1, y: y1, kind: "end" }; }
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    d = Math.hypot(mx - p.x, my - p.y);
    if (d < bestMid) { bestMid = d; mid = { x: mx, y: my, kind: "mid" }; }
    const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((p.x - x0) * dx + (p.y - y0) * dy) / L2)) : 0;
    const nx = x0 + t * dx, ny = y0 + t * dy;
    d = Math.hypot(nx - p.x, ny - p.y);
    if (d < bestNear) { bestNear = d; near = { x: nx, y: ny, kind: "near" }; }
  };
  for (let j = cy - r; j <= cy + r; j++) {
    if (j < 0 || j >= idx.rows) continue;
    for (let i = cx - r; i <= cx + r; i++) {
      if (i < 0 || i >= idx.cols) continue;
      const a = idx.cells.get(j * idx.cols + i);
      if (a) for (const s of a) test(s);
    }
  }
  for (const s of idx.long) test(s);
  return end || mid || near;
}
