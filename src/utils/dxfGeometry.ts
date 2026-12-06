/**
 * DXF/DWG drawings for the viewer's takeoff tools (utils/smartTakeoff): every model-space entity, with block inserts
 * expanded, as lines in the same page-fraction geometry a PDF sheet keeps, plus the written texts and the block
 * inserts themselves (counted by block name). The fit matches renderDxfToCanvas on the 1000 × 700 stage, so a tap
 * on the canvas lands on the same place. "Same colour" for a DXF means the same layer and colour.
 */
import type { PageGeometry } from "./sheetGeometry";
import { F_CLOSED, F_FILLED, F_STROKED, F_DASHED } from "./sheetGeometry";
import type { TextToken } from "./smartTakeoff";

export const DXF_STAGE_W = 1000, DXF_STAGE_H = 700, DXF_PADDING = 40;
/** The stage is treated as an A3-like sheet so the tools' symbol sizes and tolerances read as on a printed page. */
const PAGE_W = 1190, PAGE_H = (1190 * DXF_STAGE_H) / DXF_STAGE_W;

type XY = { x: number; y: number };
export interface DxfPrim {
  pts: XY[]; closed: boolean; filled: boolean; dashed: boolean; layer: string; color: string;
  /** Entity type as in the file (LINE, LWPOLYLINE, CIRCLE, ARC, HATCH), its line weight (1/100 mm) and radius. */
  kind?: string; lw?: number; radius?: number;
}
export interface DxfText {
  text: string;
  x: number;
  y: number;
  /** Height and angle (degrees) in drawing units, through any block insert. */
  h: number;
  rot: number;
  layer: string;
  /** 0 = written in model space; 1+ = inside a block. */
  depth: number;
  /** The text as written in the file (formatting codes kept), for the renderer's own cleaner. */
  raw: string;
  /** Runs leftward from its point (Arabic from a keyboard-mapped CAD font). */
  rtl?: boolean;
}
export interface DxfInsert { name: string; x: number; y: number }

type M = [number, number, number, number, number, number]; // x' = a x + c y + e ; y' = b x + d y + f
const ID: M = [1, 0, 0, 1, 0, 0];
const apply = (m: M, p: XY): XY => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

function arcPts(c: XY, r: number, a0: number, a1: number): XY[] {
  while (a1 <= a0) a1 += Math.PI * 2;
  const n = Math.max(4, Math.ceil(((a1 - a0) / (Math.PI * 2)) * 32));
  return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }; });
}

/** Polyline vertices with bulges turned into arc points. */
function bulgePts(vs: any[], closed: boolean): XY[] {
  const out: XY[] = [];
  const n = vs.length;
  for (let i = 0; i < n; i++) {
    const p = { x: Number(vs[i].x) || 0, y: Number(vs[i].y) || 0 };
    out.push(p);
    const b = Number(vs[i].bulge) || 0;
    if (!b || (!closed && i === n - 1)) continue;
    const q = { x: Number(vs[(i + 1) % n].x) || 0, y: Number(vs[(i + 1) % n].y) || 0 };
    const chord = Math.hypot(q.x - p.x, q.y - p.y);
    if (chord < 1e-9) continue;
    const theta = 4 * Math.atan(b), r = chord / (2 * Math.sin(theta / 2));
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, h = r * Math.cos(theta / 2);
    const nx = -(q.y - p.y) / chord, ny = (q.x - p.x) / chord;
    const c = { x: mid.x + nx * h, y: mid.y + ny * h };
    const a0 = Math.atan2(p.y - c.y, p.x - c.x), a1 = Math.atan2(q.y - c.y, q.x - c.x);
    const arc = b > 0 ? arcPts(c, Math.abs(r), a0, a1) : arcPts(c, Math.abs(r), a1, a0).reverse();
    out.push(...arc.slice(1, -1));
  }
  return out;
}

/**
 * A text's angle (degrees) and run direction once its mirror flags are applied: upside down (4) adds a half turn and,
 * like backward (2), reverses the way the text runs from its point. Both together leave a plain half turn.
 */
export function textPose(e: any): { rot: number; rtl: boolean } {
  const gf = Number(e.generationFlag) || 0;
  const back = (gf & 2) !== 0, down = (gf & 4) !== 0;
  return { rot: (Number(e.rotation) || 0) + (down ? 180 : 0), rtl: (e.rtl === true) !== back !== down };
}

const isDashed = (e: any) => { const lt = String(e.lineType || e.lineTypeName || "").toUpperCase(); return !!lt && !/^(BYLAYER|BYBLOCK|CONTINUOUS)$/.test(lt); };
const colorOf = (e: any) => String(e.color ?? e.colorIndex ?? "");

/** Model-space primitives, texts and top-level block inserts, in drawing units. */
export function explodeDxf(parsed: any, hiddenLayers: Set<string> = new Set()): { prims: DxfPrim[]; texts: DxfText[]; inserts: DxfInsert[] } {
  const prims: DxfPrim[] = [], texts: DxfText[] = [], inserts: DxfInsert[] = [];
  const blocks = parsed?.blocks || {};
  const walk = (ents: any[], m: M, depth: number, parentLayer?: string) => {
    for (const e of ents || []) {
      if (e.inPaperSpace === true) continue;
      const layer = String(e.layer && e.layer !== "0" ? e.layer : parentLayer || e.layer || "0");
      if (hiddenLayers.has(layer)) continue;
      const lwv = Number(e.lineweight ?? e.lineWeight);
      const base = { layer, color: colorOf(e), dashed: isDashed(e), kind: String(e.type || ""), ...(lwv > 0 ? { lw: lwv } : {}) };
      const t = e.type;
      if (t === "LINE") {
        const a = e.vertices?.[0] ?? { x: e.x1, y: e.y1 }, b = e.vertices?.[1] ?? { x: e.x2, y: e.y2 };
        prims.push({ ...base, pts: [apply(m, a), apply(m, b)], closed: false, filled: false });
      } else if (t === "LWPOLYLINE" || t === "POLYLINE") {
        const vs = e.vertices || [];
        if (vs.length < 2) continue;
        const closed = Boolean(e.shape || e.closed || ((e.flags || 0) & 1));
        prims.push({ ...base, pts: bulgePts(vs, closed).map((p) => apply(m, p)), closed, filled: false });
      } else if (t === "CIRCLE" && e.center) {
        prims.push({ ...base, radius: (Number(e.radius) || 0) * (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1), pts: arcPts(e.center, Number(e.radius) || 0, 0, Math.PI * 2).slice(0, -1).map((p) => apply(m, p)), closed: true, filled: false });
      } else if (t === "ARC" && e.center) {
        const a0 = ((Number(e.startAngle) || 0) * Math.PI) / 180, a1 = ((Number(e.endAngle) || 0) * Math.PI) / 180;
        // dxf-parser gives ARC angles in radians when they are small numbers; degrees otherwise.
        const deg = Math.abs(Number(e.endAngle) || 0) > 2 * Math.PI + 1e-6 || Math.abs(Number(e.startAngle) || 0) > 2 * Math.PI + 1e-6;
        const s = deg ? a0 : Number(e.startAngle) || 0, f = deg ? a1 : Number(e.endAngle) || 0;
        prims.push({ ...base, radius: (Number(e.radius) || 0) * (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1), pts: arcPts(e.center, Number(e.radius) || 0, s, f).map((p) => apply(m, p)), closed: false, filled: false });
      } else if (t === "HATCH") {
        for (const bp of e.boundaryPaths || e.boundaries || []) {
          const vs = bp?.polylineVertices || bp?.vertices || [];
          if (Array.isArray(vs) && vs.length >= 3) prims.push({ ...base, pts: bulgePts(vs, true).map((p) => apply(m, p)), closed: true, filled: true });
        }
      } else if (t === "TEXT" || t === "MTEXT" || t === "ATTRIB") {
        const pos = e.startPoint || e.position || e.insertionPoint || { x: e.x || 0, y: e.y || 0 };
        const src = String(e.text ?? e.string ?? "");
        const raw = src.replace(/\\[A-Za-z][^;]*;|[{}]/g, "").replace(/\\P/g, " ").trim();
        if (raw) {
          const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
          // Angle from the text's "up" direction, which a mirrored block keeps: taking it from the baseline turned
          // mirrored text upside down. A mirror reverses the way the text runs from its point instead.
          const pose = textPose(e);
          const r0 = (pose.rot * Math.PI) / 180;
          const ux = -Math.sin(r0), uy = Math.cos(r0);
          const up = { x: m[0] * ux + m[2] * uy, y: m[1] * ux + m[3] * uy };
          const rot = (Math.atan2(up.y, up.x) * 180) / Math.PI - 90;
          const mirrored = m[0] * m[3] - m[1] * m[2] < 0;
          texts.push({ text: raw, ...apply(m, pos), h: Number(e.textHeight ?? e.height ?? 0) * k, rot, layer, depth, raw: src, rtl: pose.rtl !== mirrored });
        }
      } else if (t === "INSERT" && e.name && depth < 4) {
        const blk = blocks[e.name];
        const pos = e.position || { x: 0, y: 0 };
        if (depth === 0) inserts.push({ name: String(e.name), ...apply(m, pos) });
        if (!blk?.entities?.length) continue;
        const bp = blk.position || { x: 0, y: 0 };
        const rot = ((Number(e.rotation) || 0) * Math.PI) / 180, sx = Number(e.xScale ?? 1) || 1, sy = Number(e.yScale ?? 1) || 1;
        const local: M = [Math.cos(rot) * sx, Math.sin(rot) * sx, -Math.sin(rot) * sy, Math.cos(rot) * sy, pos.x, pos.y];
        walk(blk.entities, mul(m, mul(local, [1, 0, 0, 1, -bp.x, -bp.y])), depth + 1, layer);
      }
    }
  };
  walk(parsed?.entities || [], ID, 0);
  return { prims, texts, inserts };
}

function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

export interface DxfToolData {
  geom: PageGeometry;
  tokens: TextToken[];
  /** Every text, those inside blocks included (for finding text). */
  searchTokens: TextToken[];
  inserts: { name: string; x: number; y: number }[];
  /** Per drawn line: its layer and whether it came from a block (by block name). */
  primLayer: string[];
  /** Stage px → drawing coordinates (file units), for the coordinates read-out. */
  toWorld: (stageX: number, stageY: number) => { x: number; y: number };
  /** Per drawn line: entity type, colour (ACI or RGB as in the file), line weight and radius (properties panel). */
  primInfo: { kind: string; color: string; lw?: number; radius?: number }[];
  /** Graphical statistics: drawn entities by type, texts and top-level block inserts. */
  stats: { byKind: Record<string, number>; texts: number; inserts: number };
}

/**
 * The drawing fitted like renderDxfToCanvas (bounds, 40 px padding, y up → down) and expressed as fractions of the
 * 1000 × 700 stage. Lengths in the returned geometry are "page points" of an A3-wide stage: metres per point =
 * metres per stage pixel × 1000 / 1190.
 */
export function buildDxfToolData(summary: { bounds: any; viewBounds?: any; parsedData: any }, hiddenLayers?: Set<string>): DxfToolData | null {
  const bnd = summary.viewBounds || summary.bounds;
  if (!bnd || !summary.parsedData) return null;
  const { minX, minY, maxX, maxY } = bnd;
  const dw = maxX - minX || 1, dh = maxY - minY || 1;
  const drawW = DXF_STAGE_W - DXF_PADDING * 2, drawH = DXF_STAGE_H - DXF_PADDING * 2;
  const scale = Math.min(drawW / dw, drawH / dh);
  const ox = DXF_PADDING + (drawW - dw * scale) / 2, oy = DXF_PADDING + (drawH - dh * scale) / 2;
  const fx = (x: number) => (ox + (x - minX) * scale) / DXF_STAGE_W;
  const fy = (y: number) => (DXF_STAGE_H - (oy + (y - minY) * scale)) / DXF_STAGE_H;
  const { prims, texts, inserts } = explodeDxf(summary.parsedData, hiddenLayers);
  let total = 0;
  for (const p of prims) total += p.pts.length;
  const coords = new Float32Array(total * 2), starts = new Uint32Array(prims.length + 1);
  const color = new Uint32Array(prims.length), width = new Float32Array(prims.length), flags = new Uint8Array(prims.length);
  let k = 0;
  prims.forEach((p, i) => {
    starts[i] = k;
    for (const q of p.pts) { coords[k * 2] = fx(q.x); coords[k * 2 + 1] = fy(q.y); k++; }
    color[i] = hash32(`${p.layer}|${p.color}`);
    width[i] = 0;
    flags[i] = (p.filled ? F_FILLED : F_STROKED) | (p.dashed ? F_DASHED : 0) | (p.closed ? F_CLOSED : 0);
  });
  starts[prims.length] = k;
  const geom: PageGeometry = { key: "dxf", vpW: PAGE_W, vpH: PAGE_H, coords, starts, color, width, flags };
  const toToken = (t: DxfText): TextToken => {
    const hh = Math.max(4, t.h * scale) / DXF_STAGE_H, ww = Math.max(8, t.text.length * t.h * scale * 0.6) / DXF_STAGE_W;
    return { text: t.text, x: fx(t.x) - (t.rtl ? ww : 0), y: fy(t.y) - hh, w: ww, h: hh };
  };
  // Found text is shown with its true size and angle (the tap box above is padded for fingers).
  const trueBox = (t: DxfText): TextToken => {
    const h = Math.max(0.3, t.h * scale), w = Math.max(h, t.text.length * t.h * scale * 0.6);
    const a = (t.rot * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
    const d = t.rtl ? -w : w; // run direction along the baseline
    const xs = [0, d * c, -h * n, d * c - h * n], ys = [0, -d * n, -h * c, -(d * n + h * c)];
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    return { text: t.text, x: fx(t.x) + x0 / DXF_STAGE_W, y: fy(t.y) + y0 / DXF_STAGE_H, w: (Math.max(...xs) - x0) / DXF_STAGE_W, h: (Math.max(...ys) - y0) / DXF_STAGE_H };
  };
  const tokens = texts.filter((t) => t.depth === 0).map(toToken);
  const searchTokens = texts.map(trueBox);
  const toWorld = (sx: number, sy: number) => ({ x: minX + (sx - ox) / scale, y: minY + (DXF_STAGE_H - sy - oy) / scale });
  return { geom, tokens, searchTokens, inserts: inserts.map((s) => ({ name: s.name, x: fx(s.x), y: fy(s.y) })), primLayer: prims.map((p) => p.layer), toWorld,
    primInfo: prims.map((p) => ({ kind: p.kind || "", color: p.color, ...(p.lw ? { lw: p.lw } : {}), ...(p.radius ? { radius: p.radius } : {}) })),
    stats: { byKind: prims.reduce((acc, p) => { const k = p.kind || "?"; acc[k] = (acc[k] || 0) + 1; return acc; }, {} as Record<string, number>), texts: texts.length, inserts: inserts.length } };
}

/** The block insert nearest the tap (within `tolFrac` of the stage width) and every insert of the same block. */
export function sameBlockInserts(inserts: { name: string; x: number; y: number }[], tapFrac: XY, tolFrac: number) {
  let pick: { name: string; x: number; y: number } | null = null, best = tolFrac;
  for (const s of inserts) {
    const d = Math.hypot((s.x - tapFrac.x) * DXF_STAGE_W, (s.y - tapFrac.y) * DXF_STAGE_H) / DXF_STAGE_W;
    if (d <= best) { best = d; pick = s; }
  }
  if (!pick) return null;
  const name = pick.name;
  return { name, hits: inserts.filter((s) => s.name === name) };
}

/**
 * The drawn line under a tap (within `tolPt` page points): its index, length and, for a closed one, its area, in
 * page points (see buildDxfToolData for metres).
 */
export function pickPrim(g: PageGeometry, tapFrac: XY, tolPt: number): { index: number; lengthPt: number; areaPt2: number; closed: boolean } | null {
  const tx = tapFrac.x * g.vpW, ty = tapFrac.y * g.vpH;
  let best = tolPt, pick = -1;
  const n = g.starts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = g.starts[i], b = g.starts[i + 1];
    const closed = (g.flags[i] & F_CLOSED) !== 0;
    const last = closed ? b : b - 1;
    for (let k = a; k < last; k++) {
      const k2 = k + 1 < b ? k + 1 : a;
      const x1 = g.coords[k * 2] * g.vpW, y1 = g.coords[k * 2 + 1] * g.vpH, x2 = g.coords[k2 * 2] * g.vpW, y2 = g.coords[k2 * 2 + 1] * g.vpH;
      const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, ((tx - x1) * dx + (ty - y1) * dy) / L2)) : 0;
      const d = Math.hypot(x1 + t * dx - tx, y1 + t * dy - ty);
      if (d < best) { best = d; pick = i; }
    }
  }
  if (pick < 0) return null;
  const a = g.starts[pick], b = g.starts[pick + 1], closed = (g.flags[pick] & F_CLOSED) !== 0;
  let len = 0, area = 0;
  for (let k = a; k < b; k++) {
    const k2 = k + 1 < b ? k + 1 : a;
    if (k2 === a && !closed) break;
    const x1 = g.coords[k * 2] * g.vpW, y1 = g.coords[k * 2 + 1] * g.vpH, x2 = g.coords[k2 * 2] * g.vpW, y2 = g.coords[k2 * 2 + 1] * g.vpH;
    len += Math.hypot(x2 - x1, y2 - y1);
    area += x1 * y2 - x2 * y1;
  }
  return { index: pick, lengthPt: len, areaPt2: closed ? Math.abs(area) / 2 : 0, closed };
}
