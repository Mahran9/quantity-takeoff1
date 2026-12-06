/**
 * Selecting drawn entities (DWG/DXF entities or a PDF page's vector paths) and reading them: the properties of one
 * entity, and the entities inside a dragged window with their totals (as CAD viewers show). Pure: geometry in, numbers
 * out; the viewer draws and the person decides what goes into the takeoff.
 */
import type { PageGeometry } from "./sheetGeometry";
import { F_CLOSED } from "./sheetGeometry";

export interface Box { x0: number; y0: number; x1: number; y1: number }

const norm = (b: Box): Box => ({ x0: Math.min(b.x0, b.x1), y0: Math.min(b.y0, b.y1), x1: Math.max(b.x0, b.x1), y1: Math.max(b.y0, b.y1) });

/** Entities whose every point is inside the box (geometry fractions), as a left-to-right window in CAD. */
export function primsInBox(g: PageGeometry, box: Box): number[] {
  const b = norm(box), out: number[] = [];
  const n = g.starts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = g.starts[i], e = g.starts[i + 1];
    if (e <= a) continue;
    let inside = true;
    for (let k = a; k < e; k++) {
      const x = g.coords[k * 2], y = g.coords[k * 2 + 1];
      if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) { inside = false; break; }
    }
    if (inside) out.push(i);
  }
  return out;
}

/** Length (points), area (points²) and whether it is closed, for one entity. */
export function primMeasure(g: PageGeometry, i: number): { lengthPt: number; areaPt2: number; closed: boolean; vertices: number } {
  const a = g.starts[i], b = g.starts[i + 1], closed = (g.flags[i] & F_CLOSED) !== 0;
  let len = 0, area = 0;
  for (let k = a; k < b; k++) {
    const k2 = k + 1 < b ? k + 1 : a;
    if (k2 === a && !closed) break;
    const x1 = g.coords[k * 2] * g.vpW, y1 = g.coords[k * 2 + 1] * g.vpH, x2 = g.coords[k2 * 2] * g.vpW, y2 = g.coords[k2 * 2 + 1] * g.vpH;
    len += Math.hypot(x2 - x1, y2 - y1);
    area += x1 * y2 - x2 * y1;
  }
  return { lengthPt: len, areaPt2: closed ? Math.abs(area) / 2 : 0, closed, vertices: b - a };
}

/** Radius of the circle through three points (an arc's radius), or 0 when they are in a line. */
export function circumRadius(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }): number {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return 0;
  const ab = Math.hypot(a.x - b.x, a.y - b.y), bc = Math.hypot(b.x - c.x, b.y - c.y), ca = Math.hypot(c.x - a.x, c.y - a.y);
  return (ab * bc * ca) / Math.abs(d);
}

export interface EntityProps {
  kind: string;
  layer?: string;
  /** Colour as a CSS colour when known, and the file's own value. */
  colorCss?: string;
  colorRaw?: string;
  /** Line weight in millimetres when the file gives one. */
  lineMm?: number;
  length: number;
  area: number;
  closed: boolean;
  vertices: number;
  radius?: number;
}

/** A colour value from a DXF (true-colour integer) or a PDF path (RGB integer) as CSS; ACI indexes stay as given. */
export function cssColor(raw: string | number | undefined): string | undefined {
  const n = Number(raw);
  if (raw === undefined || raw === "" || !Number.isFinite(n)) return undefined;
  if (n > 255) return `#${(n >>> 0).toString(16).padStart(6, "0").slice(-6)}`;
  return undefined;
}

/**
 * The properties of entity `i` in metres (`mPerPt` = metres per geometry point). `info` comes from a CAD file
 * (type, colour, line weight); without it the entity is a PDF path and its colour and width are read from the page.
 */
export function entityProps(g: PageGeometry, i: number, mPerPt: number, info?: { kind?: string; color?: string; lw?: number }, layer?: string): EntityProps {
  const m = primMeasure(g, i);
  const a = g.starts[i], b = g.starts[i + 1];
  const P = (k: number) => ({ x: g.coords[k * 2] * g.vpW, y: g.coords[k * 2 + 1] * g.vpH });
  const kind = info?.kind || (m.closed ? "PATH (closed)" : "PATH");
  let radius: number | undefined;
  if (/CIRCLE/i.test(kind)) radius = (m.lengthPt / (2 * Math.PI)) * mPerPt;
  else if (/ARC/i.test(kind) && b - a >= 3) radius = circumRadius(P(a), P(a + Math.floor((b - a) / 2)), P(b - 1)) * mPerPt;
  const pdfColor = info ? undefined : `#${(g.color[i] >>> 0).toString(16).padStart(6, "0").slice(-6)}`;
  return {
    kind,
    layer,
    colorCss: info ? cssColor(info.color) : pdfColor,
    colorRaw: info ? info.color || undefined : pdfColor,
    lineMm: info ? (info.lw ? info.lw / 100 : undefined) : g.width[i] > 0 ? g.width[i] * (25.4 / 72) : undefined,
    length: m.lengthPt * mPerPt,
    area: m.areaPt2 * mPerPt * mPerPt,
    closed: m.closed,
    vertices: m.vertices,
    radius,
  };
}

export interface SelectionSummary {
  count: number;
  byKind: Record<string, number>;
  layers: string[];
  /** Total length of all selected entities, metres. */
  length: number;
  /** Closed entities and the sum of their areas, square metres. */
  closed: number;
  area: number;
}

/** Totals of a window selection. */
export function selectionSummary(g: PageGeometry, idx: number[], mPerPt: number, info?: { kind: string }[], layerOf?: string[]): SelectionSummary {
  const byKind: Record<string, number> = {};
  const layers = new Set<string>();
  let length = 0, area = 0, closed = 0;
  for (const i of idx) {
    const m = primMeasure(g, i);
    length += m.lengthPt * mPerPt;
    if (m.closed) { closed++; area += m.areaPt2 * mPerPt * mPerPt; }
    const k = info?.[i]?.kind || (m.closed ? "PATH (closed)" : "PATH");
    byKind[k] = (byKind[k] || 0) + 1;
    if (layerOf?.[i]) layers.add(layerOf[i]);
  }
  return { count: idx.length, byKind, layers: [...layers], length, closed, area };
}

/** SVG path (stage px) of the given entities; `toStage` maps a geometry fraction to stage fractions. */
export function primsPath(g: PageGeometry, idx: number[], W: number, H: number, toStage: (fx: number, fy: number) => { x: number; y: number }, cap = 4000): string {
  let d = "";
  for (const i of idx.slice(0, cap)) {
    const a = g.starts[i], b = g.starts[i + 1];
    for (let k = a; k < b; k++) {
      const q = toStage(g.coords[k * 2], g.coords[k * 2 + 1]);
      d += `${k === a ? "M" : "L"}${(q.x * W).toFixed(1)} ${(q.y * H).toFixed(1)}`;
    }
    if (g.flags[i] & F_CLOSED) d += "Z";
  }
  return d;
}

/** Saved layer states of a sheet (visibility by layer name), kept on this device. */
export type LayerStates = Record<string, Record<string, boolean>>;
const lsKey = (sheetId: string) => `qto-layer-states:${sheetId}`;
export function loadLayerStates(sheetId: string): LayerStates {
  try { const v = JSON.parse(localStorage.getItem(lsKey(sheetId)) || "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
export function saveLayerStates(sheetId: string, states: LayerStates) {
  try { localStorage.setItem(lsKey(sheetId), JSON.stringify(states)); } catch { /* private mode */ }
}
