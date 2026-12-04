/**
 * Takeoff tools that work on a page's drawn geometry (utils/sheetGeometry), the way an estimator works a vector PDF:
 *  - similarSymbols: tap one symbol → every identical symbol on the page (same colour, same pieces, same size).
 *  - similarLines:   tap one line → total length of every line drawn in the same colour and style
 *                    (optionally the same direction only); a thin filled bar counts as one line.
 *  - closedShapeAt:  tap inside a closed drawn shape → its outline and area.
 *  - textMatches:    tap a written mark → every place the same text is written on the page.
 * All lengths here are PDF points; the viewer turns them into metres with the sheet's scale.
 */
import { PageGeometry, F_CLOSED, F_DASHED, F_FILLED, F_STROKED } from "./sheetGeometry";

export interface Pt { x: number; y: number }
interface Box { x0: number; y0: number; x1: number; y1: number }

const pathPts = (g: PageGeometry, i: number): Pt[] => {
  const out: Pt[] = [];
  for (let k = g.starts[i]; k < g.starts[i + 1]; k++) out.push({ x: g.coords[k * 2] * g.vpW, y: g.coords[k * 2 + 1] * g.vpH });
  return out;
};
const boxOf = (pts: Pt[]): Box => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  return { x0, y0, x1, y1 };
};
const toFrac = (g: PageGeometry, p: Pt): Pt => ({ x: p.x / g.vpW, y: p.y / g.vpH });
const pathCount = (g: PageGeometry) => g.starts.length - 1;
const styleKey = (g: PageGeometry, i: number) => `${g.color[i]}|${g.flags[i] & (F_STROKED | F_FILLED | F_DASHED)}|${Math.round(g.width[i] * 10)}`;

function distToSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** A symbol piece is small; long lines (grids, walls) are not part of a symbol. */
const SYMBOL_MAX = 15;

export interface SymbolResult { count: number; centres: Pt[]; boxes: Box[]; pieces: number; size: { w: number; h: number } }

/**
 * Count every symbol identical to the one under `tap` (page fraction). `tolPt` is how far from the tap a piece may be.
 * Pieces of one colour that touch form one symbol; two symbols match when they have the same pieces (by point count)
 * and the same size within 10%.
 */
export function similarSymbols(g: PageGeometry, tapFrac: Pt, tolPt: number): SymbolResult | null {
  const tap = { x: tapFrac.x * g.vpW, y: tapFrac.y * g.vpH };
  // The piece nearest the tap fixes the colour.
  let pick = -1, best = tolPt, fallback = -1, fallbackArea = Infinity;
  for (let i = 0; i < pathCount(g); i++) {
    const pts = pathPts(g, i), b = boxOf(pts);
    if (b.x1 - b.x0 > SYMBOL_MAX || b.y1 - b.y0 > SYMBOL_MAX) continue;
    if (tap.x >= b.x0 && tap.x <= b.x1 && tap.y >= b.y0 && tap.y <= b.y1) {
      const a = (b.x1 - b.x0) * (b.y1 - b.y0);
      if (a < fallbackArea) { fallbackArea = a; fallback = i; }
    }
    if (tap.x < b.x0 - best || tap.x > b.x1 + best || tap.y < b.y0 - best || tap.y > b.y1 + best) continue;
    let d = pts.length === 1 ? Math.hypot(tap.x - pts[0].x, tap.y - pts[0].y) : Infinity;
    for (let k = 0; k + 1 < pts.length; k++) d = Math.min(d, distToSeg(tap, pts[k], pts[k + 1]));
    // Inside a filled glyph or dot counts as on it; an outline's empty middle does not (a neighbour's line may be nearer).
    if (g.flags[i] & F_FILLED && pts.length > 2 && inside(tap, pts)) d = 0;
    if (d <= best) { best = d; pick = i; }
  }
  // Nothing drawn under the finger: the smallest symbol whose box holds the tap (the middle of an empty square).
  if (pick < 0) pick = fallback;
  if (pick < 0) return null;
  const col = g.color[pick];
  const items: { i: number; b: Box; n: number }[] = [];
  for (let i = 0; i < pathCount(g); i++) {
    if (g.color[i] !== col) continue;
    const pts = pathPts(g, i), b = boxOf(pts);
    if (b.x1 - b.x0 > SYMBOL_MAX || b.y1 - b.y0 > SYMBOL_MAX) continue;
    items.push({ i, b, n: pts.length });
  }
  // Union pieces whose boxes touch (gap ≤ 0.4 pt), through a coarse grid.
  const par = items.map((_, k) => k);
  const find = (k: number): number => { while (par[k] !== k) { par[k] = par[par[k]]; k = par[k]; } return k; };
  const C = 8, GAP = 0.4, grid = new Map<string, number[]>();
  items.forEach((it, k) => {
    for (let gx = Math.floor((it.b.x0 - GAP) / C); gx <= Math.floor((it.b.x1 + GAP) / C); gx++)
      for (let gy = Math.floor((it.b.y0 - GAP) / C); gy <= Math.floor((it.b.y1 + GAP) / C); gy++) {
        const key = `${gx},${gy}`, list = grid.get(key);
        if (list) for (const j of list) {
          const o = items[j].b;
          if (it.b.x0 <= o.x1 + GAP && o.x0 <= it.b.x1 + GAP && it.b.y0 <= o.y1 + GAP && o.y0 <= it.b.y1 + GAP) par[find(k)] = find(j);
        }
        if (list) list.push(k); else grid.set(key, [k]);
      }
  });
  const groups = new Map<number, number[]>();
  items.forEach((_, k) => { const r = find(k); (groups.get(r) || groups.set(r, []).get(r)!).push(k); });
  const sig = (ks: number[]) => {
    const b = { x0: Math.min(...ks.map((k) => items[k].b.x0)), y0: Math.min(...ks.map((k) => items[k].b.y0)), x1: Math.max(...ks.map((k) => items[k].b.x1)), y1: Math.max(...ks.map((k) => items[k].b.y1)) };
    return { b, parts: ks.map((k) => items[k].n).sort((p, q) => p - q).join(","), w: b.x1 - b.x0, h: b.y1 - b.y0 };
  };
  const pickK = items.findIndex((it) => it.i === pick);
  const ref = sig(groups.get(find(pickK))!);
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.1 * Math.max(a, b) + 0.3;
  const out: SymbolResult = { count: 0, centres: [], boxes: [], pieces: groups.get(find(pickK))!.length, size: { w: ref.w, h: ref.h } };
  for (const ks of groups.values()) {
    const s = sig(ks);
    if (s.parts !== ref.parts || !near(s.w, ref.w) || !near(s.h, ref.h)) continue;
    out.count++;
    out.centres.push(toFrac(g, { x: (s.b.x0 + s.b.x1) / 2, y: (s.b.y0 + s.b.y1) / 2 }));
    out.boxes.push({ x0: s.b.x0 / g.vpW, y0: s.b.y0 / g.vpH, x1: s.b.x1 / g.vpW, y1: s.b.y1 / g.vpH });
  }
  return out;
}

export interface LinesResult { count: number; lengthPt: number; segments: [Pt, Pt][]; direction: "h" | "v" | "any" }

/**
 * Total length of every line drawn like the one under `tap`: same colour, stroke/fill, dash and width. With
 * `sameDirection`, only lines running the same way as the tapped one (within 3°). Lines drawn twice (an outline traced
 * there and back, or the same line twice) count once.
 */
export function similarLines(g: PageGeometry, tapFrac: Pt, tolPt: number, sameDirection: boolean): LinesResult | null {
  const tap = { x: tapFrac.x * g.vpW, y: tapFrac.y * g.vpH };
  const segsOf = (i: number): [Pt, Pt][] => {
    const pts = pathPts(g, i);
    if (g.flags[i] & F_FILLED && !(g.flags[i] & F_STROKED)) {
      const b = boxOf(pts), w = b.x1 - b.x0, h = b.y1 - b.y0;
      // A thin filled bar (often two triangles) is one line along its box.
      if (Math.min(w, h) <= 1 && Math.max(w, h) >= 3)
        return w >= h ? [[{ x: b.x0, y: (b.y0 + b.y1) / 2 }, { x: b.x1, y: (b.y0 + b.y1) / 2 }]] : [[{ x: (b.x0 + b.x1) / 2, y: b.y0 }, { x: (b.x0 + b.x1) / 2, y: b.y1 }]];
    }
    const s: [Pt, Pt][] = [];
    for (let k = 0; k + 1 < pts.length; k++) s.push([pts[k], pts[k + 1]]);
    if (g.flags[i] & F_CLOSED && pts.length > 2) s.push([pts[pts.length - 1], pts[0]]);
    return s;
  };
  let pick = -1, pickSeg: [Pt, Pt] | null = null, best = tolPt;
  for (let i = 0; i < pathCount(g); i++)
    for (const s of segsOf(i)) {
      if (Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y) < 0.5) continue;
      const d = distToSeg(tap, s[0], s[1]);
      if (d <= best) { best = d; pick = i; pickSeg = s; }
    }
  if (pick < 0 || !pickSeg) return null;
  const key = styleKey(g, pick);
  const ang = (s: [Pt, Pt]) => { const a = Math.atan2(s[1].y - s[0].y, s[1].x - s[0].x); return ((a % Math.PI) + Math.PI) % Math.PI; };
  const ref = ang(pickSeg), TOL = (3 * Math.PI) / 180;
  const same = (s: [Pt, Pt]) => { const d = Math.abs(ang(s) - ref); return Math.min(d, Math.PI - d) <= TOL; };
  const seen = new Set<string>();
  const out: LinesResult = { count: 0, lengthPt: 0, segments: [], direction: !sameDirection ? "any" : Math.abs(Math.sin(ref)) < 0.5 ? "h" : "v" };
  const r = (v: number) => Math.round(v * 5);
  for (let i = 0; i < pathCount(g); i++) {
    if (styleKey(g, i) !== key) continue;
    for (const s of segsOf(i)) {
      const len = Math.hypot(s[1].x - s[0].x, s[1].y - s[0].y);
      if (len < 0.5 || (sameDirection && !same(s))) continue;
      const [p, q] = s[0].x < s[1].x || (s[0].x === s[1].x && s[0].y <= s[1].y) ? s : [s[1], s[0]];
      const k = `${r(p.x)},${r(p.y)},${r(q.x)},${r(q.y)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.count++;
      out.lengthPt += len;
      out.segments.push([toFrac(g, p), toFrac(g, q)]);
    }
  }
  return out;
}

export interface ShapeResult { areaPt2: number; outline: Pt[] }

const polyArea = (pts: Pt[]) => { let a = 0; for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; a += pts[i].x * pts[j].y - pts[j].x * pts[i].y; } return Math.abs(a) / 2; };
function inside(p: Pt, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
    if ((poly[i].y > p.y) !== (poly[j].y > p.y) && p.x < ((poly[j].x - poly[i].x) * (p.y - poly[i].y)) / (poly[j].y - poly[i].y) + poly[i].x) c = !c;
  return c;
}

/** The smallest closed drawn shape around the tap (rooms, slabs and hatch boundaries drawn as one closed outline). */
export function closedShapeAt(g: PageGeometry, tapFrac: Pt, minAreaPt2 = 20): ShapeResult | null {
  const tap = { x: tapFrac.x * g.vpW, y: tapFrac.y * g.vpH };
  let best: ShapeResult | null = null;
  for (let i = 0; i < pathCount(g); i++) {
    let pts = pathPts(g, i);
    if (pts.length < 3) continue;
    const closes = g.flags[i] & F_CLOSED || Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.5;
    if (!closes) continue;
    if (Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 0.01) pts = pts.slice(0, -1);
    const b = boxOf(pts);
    if (tap.x < b.x0 || tap.x > b.x1 || tap.y < b.y0 || tap.y > b.y1 || !inside(tap, pts)) continue;
    const a = polyArea(pts);
    if (a < minAreaPt2) continue;
    if (!best || a < best.areaPt2) best = { areaPt2: a, outline: pts.map((p) => toFrac(g, p)) };
  }
  return best;
}

export interface TextToken { text: string; x: number; y: number; w: number; h: number }

/** Every token that is one of the marks (case and spaces ignored), alone or followed by a non-letter/digit ('C2' in 'C2-A', not in 'C21'). */
export function markHits<T extends TextToken>(tokens: T[], marks: string[]): T[] {
  const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  const want = [...new Set(marks.map(norm).filter(Boolean))];
  if (!want.length) return [];
  return tokens.filter((t) => {
    const s = norm(t.text);
    return want.some((m) => s === m || (s.startsWith(m) && !/[A-Z0-9٠-٩.]/.test(s[m.length])));
  });
}

/** The written mark under the tap and every token on the page with the same text (case and spaces ignored). */
export function textMatches(tokens: TextToken[], tapFrac: Pt, tolFrac: number): { text: string; hits: TextToken[] } | null {
  let pick: TextToken | null = null, best = tolFrac, bestC = Infinity;
  for (const t of tokens) {
    const dx = Math.max(t.x - tapFrac.x, 0, tapFrac.x - (t.x + t.w)), dy = Math.max(t.y - tapFrac.y, 0, tapFrac.y - (t.y + t.h));
    const d = Math.hypot(dx, dy);
    // Overlapping boxes: the text whose centre is nearest the tap wins.
    const c = Math.hypot(t.x + t.w / 2 - tapFrac.x, t.y + t.h / 2 - tapFrac.y);
    if (d < best - 1e-9 || (d <= best && c < bestC)) { best = d; bestC = c; pick = t; }
  }
  if (!pick) return null;
  const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  const want = norm(pick.text);
  return { text: pick.text.trim(), hits: tokens.filter((t) => norm(t.text) === want) };
}
