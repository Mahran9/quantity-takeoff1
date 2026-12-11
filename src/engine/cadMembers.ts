import { Candidate } from "./candidate";
import { outlineLayer, regionAt, type OutlineSeg } from "./footingOutlines";
import { DEFAULT_COLUMN_HEIGHT } from "./schedules";
import { t as tr } from "../i18n";

/**
 * Concrete beams measured from CAD geometry (DWG/DXF in model space).
 *
 * A structural framing plan draws every beam as two parallel edge lines, its width apart, labelled with a mark
 * (GB1, TB2, DB4…). The beam schedule on the same file gives each mark's width × depth. So:
 *   1. read the schedule rows (mark followed by two numbers on the same text row),
 *   2. group the plan marks into drawings by position (one framing plan per floor),
 *   3. on each drawing, pair parallel edges 0.14–0.62 m apart into beam spans (length = their overlap),
 *   4. give each span the nearest mark, and keep the layers whose measured widths agree with the schedule
 *      (that is what tells beam outlines from dimension or hatch lines, whatever the layer is called),
 *   5. concrete = Σ span length × schedule width × schedule depth.
 * Spans stop at column faces, so the length is the clear length between columns (columns are counted apart).
 */

const RC_CAT = "أعمال خرسانية مسلحة وعادية";
const BEAM_MARK = /^(GB|TB|DB|SB|RB|LB|B)(\d{1,2})$/;
const FAMILY_DESC: Record<string, string> = {
  GB: tr("توريد وصب خرسانة مسلحة للميدات (الكمرات الأرضية)"),
  TB: tr("توريد وصب خرسانة مسلحة للشدادات (ميدات الربط بين القواعد)"),
  DB: tr("توريد وصب خرسانة مسلحة للكمرات الساقطة"),
  B: tr("توريد وصب خرسانة مسلحة للكمرات"),
  SB: tr("توريد وصب خرسانة مسلحة للكمرات الثانوية"),
  RB: tr("توريد وصب خرسانة مسلحة لكمرات السطح"),
  LB: tr("توريد وصب خرسانة مسلحة للأعتاب (Lintel)"),
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;

interface Txt { s: string; x: number; y: number }
export interface Seg { ax: number; ay: number; bx: number; by: number; layer: string }
export interface Span { layer: string; width: number; length: number; x0: number; y0: number; x1: number; y1: number }
export interface Bar { n: number; d: number }
export interface Stirrup { d: number; perM: number }
/** Beam reinforcement as the schedule writes it: straight and additional bars, bottom and top, and stirrups. */
export interface BeamBars { bot?: Bar; botAdd?: Bar; top?: Bar; topAdd?: Bar; stirrup?: Stirrup }
export interface Section { b: number; h: number; bars?: BeamBars }

/** kg per metre of a bar of diameter d mm. */
export const kgPerM = (d: number) => (d * d) / 162;
const BAR = /^(\d{1,2})\s*Ø\s*(\d{1,2})$/;
const PER_M = /^(\d{1,2})\s*Ø\s*(\d{1,2})\s*(?:MM)?\s*\/\s*M'?$/i;
const AT_CM = /^(\d{1,2})\s*Ø\s*(\d{1,2})\s*@\s*(\d{1,3})\s*CM$/i;
export const parseBar = (s: string): Bar | undefined => { const m = BAR.exec(s); return m ? { n: +m[1], d: +m[2] } : undefined; };
export const parseStirrup = (s: string): Stirrup | undefined => {
  const a = PER_M.exec(s); if (a) return { d: +a[2], perM: +a[1] };
  const b = AT_CM.exec(s); if (b) return { d: +b[2], perM: (+b[1] * 100) / +b[3] };
  return undefined;
};

/** Cells to the right of a schedule mark on its row: bars (or "---" for none) in column order, and stirrups. */
function rowBars(texts: Txt[], m: Txt, reach = 45): { bars: (Bar | null)[]; stirrups: Stirrup[] } {
  const cells = texts.filter((t) => t.x > m.x && t.x - m.x < reach && Math.abs(t.y - m.y) < 0.35).sort((a, b) => a.x - b.x);
  const bars: (Bar | null)[] = [], stirrups: Stirrup[] = [];
  for (const c of cells) {
    const st = parseStirrup(c.s);
    if (st) { stirrups.push(st); continue; }
    const b = parseBar(c.s);
    if (b) bars.push(b);
    else if (/^-{2,}$/.test(c.s)) bars.push(null);
  }
  return { bars, stirrups };
}

/** A rebar line in tonnes, with its kg/m³ ratio so an outlier is visible at a glance. */
function rebarLine(id: string, description: string, kg: number, concreteM3: number, evidence: string, checks: string[]): Candidate {
  const ratio = concreteM3 > 0 ? kg / concreteM3 : 0;
  return {
    id, description, category: "أعمال حديد التسليح", dim: "count", unit: "طن",
    quantity: Math.round(kg) / 1000, sources: ["cad"], confidence: "medium",
    evidence: `${evidence}${ratio ? tr(" — {0} كجم لكل م³ خرسانة", [Math.round(ratio)]) : ""}`,
    checks: [...checks, tr("الوزن من جداول التسليح مع افتراضات أطوال الربط والإضافي المذكورة؛ راجعها مع مخططات التفاصيل")],
    selected: true, formula: tr("Σ عدد × الطول × ق²/162"), review: true,
  };
}

const STIR_HOOK = 10; // hook allowance per end, in bar diameters
const ANCHOR = 40; // anchorage / lap, in bar diameters
/**
 * Beam rebar (kg) for a mark run: straight bars over the whole length plus anchorage at each span end, additional
 * bottom bars over 0.7 of the span, additional top bars over 0.5 of the span (a third each side of each support),
 * stirrups at the scheduled rate with 4 cm cover and hooks.
 */
export function beamRebarKg(L: number, spans: number, b: number, h: number, r: BeamBars): number {
  let kg = 0;
  for (const bar of [r.bot, r.top]) if (bar) kg += bar.n * (L + spans * 2 * ANCHOR * bar.d / 1000) * kgPerM(bar.d);
  if (r.botAdd) kg += r.botAdd.n * 0.7 * L * kgPerM(r.botAdd.d);
  if (r.topAdd) kg += r.topAdd.n * 0.5 * L * kgPerM(r.topAdd.d);
  if (r.stirrup) {
    const c = 0.04, piece = 2 * (b - 2 * c + h - 2 * c) + (2 * STIR_HOOK * r.stirrup.d) / 1000;
    kg += r.stirrup.perM * L * piece * kgPerM(r.stirrup.d);
  }
  return kg;
}

export function cleanCadText(s: unknown): string {
  return String(s ?? "")
    .replace(/\\P/g, " ")
    .replace(/\\[A-Za-z][^;\\]*;/g, "")
    .replace(/[{}]/g, "")
    .replace(/%%[UuOo]/g, "")
    .replace(/%%[Cc]/g, "Ø")
    .trim();
}

const familyOf = (mark: string) => BEAM_MARK.exec(mark)?.[1] ?? "";
const markNo = (mark: string) => Number(BEAM_MARK.exec(mark)?.[2] ?? 0);

/** Beam schedule rows: a mark with two size numbers to its right on the same row (m ≤ 3, or cm 10–300). */
export function parseBeamSchedules(texts: Txt[]): { sections: Record<string, Section>; rows: Txt[] } {
  const nums = texts.filter((t) => /^\d+(\.\d+)?$/.test(t.s));
  const entries: (Txt & Section)[] = [];
  for (const m of texts) {
    if (!BEAM_MARK.test(m.s)) continue;
    const row = nums.filter((n) => n.x > m.x && n.x - m.x < 12 && Math.abs(n.y - m.y) < 0.35).sort((a, b) => a.x - b.x);
    if (row.length < 2) continue;
    const [v1, v2] = [Number(row[0].s), Number(row[1].s)];
    const k = v1 <= 3 && v2 <= 3 ? 1 : v1 >= 10 && v2 >= 10 && v1 <= 300 && v2 <= 300 ? 0.01 : 0;
    if (!k || v1 <= 0 || v2 <= 0) continue;
    // Bars in column order: bottom straight, bottom additional, top straight, top additional ("---" = none).
    const { bars, stirrups } = rowBars(texts, m);
    const has = bars.some(Boolean) || stirrups.length;
    // Two bar columns = bottom and top straight only (a tie-beam table has no additional bars).
    const two = bars.length === 2;
    const rb: BeamBars | undefined = has ? {
      bot: bars[0] ?? undefined, botAdd: two ? undefined : bars[1] ?? undefined,
      top: (two ? bars[1] : bars[2]) ?? undefined, topAdd: two ? undefined : bars[3] ?? undefined,
      stirrup: stirrups.sort((a, b) => b.perM - a.perM)[0],
    } : undefined;
    entries.push({ ...m, b: v1 * k, h: v2 * k, bars: rb });
  }
  // A schedule lists several marks of a family in one column; a lone mark beside two numbers is not a table.
  const kept = entries.filter((e) => entries.some((o) => o !== e && familyOf(o.s) === familyOf(e.s) && Math.abs(o.x - e.x) < 0.6));
  const sections: Record<string, Section> = {};
  for (const e of kept) sections[e.s] ||= { b: e.b, h: e.h, bars: e.bars };
  return { sections, rows: kept };
}

/** Pair parallel edges of one layer into beam spans. */
/** Parallel edges `minD`–`maxD` m apart (beams by default; walls pass their own range). */
export function pairSpans(segs: Seg[], minD = 0.14, maxD = 0.62): Span[] {
  const S = segs.map((s) => {
    const L = Math.hypot(s.bx - s.ax, s.by - s.ay);
    return { ...s, L, ux: (s.bx - s.ax) / L, uy: (s.by - s.ay) / L };
  });
  // Bucket by direction so the pairing stays fast on big plans.
  const key = (s: (typeof S)[number]) => Math.round(((Math.atan2(s.uy, s.ux) + Math.PI) % Math.PI) / (Math.PI / 90));
  const buckets = new Map<number, typeof S>();
  for (const s of S) { const k = key(s); (buckets.get(k) || buckets.set(k, []).get(k)!).push(s); }
  const near = (k: number) => [k - 1, k, k + 1, (k + 89) % 90, (k + 1) % 90].flatMap((q) => buckets.get(q) || []);
  const spans: Span[] = [];
  const seen = new Set<string>();
  S.forEach((a, i) => {
    let best: { j: number; d: number; lo: number; hi: number; side: number } | null = null;
    for (const b of near(key(a))) {
      if (b === a) continue;
      if (Math.abs(a.ux * b.uy - a.uy * b.ux) > 0.02) continue;
      const off = (b.ax - a.ax) * -a.uy + (b.ay - a.ay) * a.ux;
      const d = Math.abs(off);
      if (d < minD || d > maxD) continue;
      const t0 = (b.ax - a.ax) * a.ux + (b.ay - a.ay) * a.uy;
      const t1 = (b.bx - a.ax) * a.ux + (b.by - a.ay) * a.uy;
      const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(a.L, Math.max(t0, t1));
      if (hi - lo < 0.3) continue;
      if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) < 1e-6 && hi - lo > best.hi - best.lo))
        best = { j: S.indexOf(b), d, lo, hi, side: Math.sign(off) };
    }
    if (!best) return;
    const k = i < best.j ? `${i}-${best.j}` : `${best.j}-${i}`;
    if (seen.has(k)) return;
    seen.add(k);
    const nx = -a.uy * (best.d / 2) * best.side, ny = a.ux * (best.d / 2) * best.side;
    spans.push({
      layer: a.layer, width: best.d, length: best.hi - best.lo,
      x0: a.ax + a.ux * best.lo + nx, y0: a.ay + a.uy * best.lo + ny, x1: a.ax + a.ux * best.hi + nx, y1: a.ay + a.uy * best.hi + ny,
    });
  });
  return spans;
}

const distToSpan = (p: Txt, s: Span) => {
  const dx = s.x1 - s.x0, dy = s.y1 - s.y0, L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - s.x0) * dx + (p.y - s.y0) * dy) / L2));
  return Math.hypot(p.x - s.x0 - t * dx, p.y - s.y0 - t * dy);
};

/** Single-link clusters of points (gap in metres). */
function cluster<T extends { x: number; y: number }>(pts: T[], gap: number): T[][] {
  const groups: T[][] = [];
  for (const p of pts) {
    const hits = groups.filter((g) => g.some((q) => Math.abs(q.x - p.x) < gap && Math.abs(q.y - p.y) < gap));
    if (!hits.length) { groups.push([p]); continue; }
    hits[0].push(p);
    for (const h of hits.slice(1)) { hits[0].push(...h); groups.splice(groups.indexOf(h), 1); }
  }
  return groups;
}

/** Column schedule rows: a column mark with its "20 x 60 cm" / "60*20" size near it (cm). */
export function parseColumnSizes(texts: Txt[]): Record<string, ColSection> {
  const marks = texts.filter((t) => /^C\d{1,2}$/.test(t.s));
  const sizes = texts
    .map((t) => ({ t, m: /^(\d{2,3})\s*[xX×*]\s*(\d{2,3})(?:\s*(?:cm|CM|سم|sL))?$/.exec(t.s) }))
    .filter((z) => z.m) as { t: Txt; m: RegExpExecArray }[];
  const found: (Txt & Section)[] = [];
  for (const c of marks) {
    const near = sizes
      .map((z) => ({ z, dx: z.t.x - c.x, dy: z.t.y - c.y }))
      .filter((p) => p.dx > -1.5 && p.dx < 8 && p.dy > -3.2 && p.dy < 0.8)
      .sort((p, q) => Math.hypot(p.dx, p.dy * 2) - Math.hypot(q.dx, q.dy * 2))[0];
    if (!near) continue;
    // The size belongs to this mark only if no other mark is nearer to it.
    const owner = marks.map((m) => ({ m, d: Math.hypot(near.z.t.x - m.x, (near.z.t.y - m.y) * 2) })).sort((p, q) => p.d - q.d)[0].m;
    if (owner !== c) continue;
    found.push({ ...c, b: Number(near.z.m[1]) / 100, h: Number(near.z.m[2]) / 100 });
  }
  const kept = found.filter((e) => found.some((o) => o !== e && Math.abs(o.x - e.x) < 0.6));
  const out: Record<string, ColSection> = {};
  // Reinforcement written under each mark in the schedule: "10Ø16" vertical bars, "6Ø8/m" stirrups, "2 SETS".
  // A text belongs to the nearest schedule mark above it.
  const ownerAbove = (t: Txt) =>
    kept.filter((m) => m.y >= t.y - 0.8 && t.x - m.x > -1.5 && t.x - m.x < 30).sort((a, b) => a.y - t.y - (b.y - t.y))[0];
  const vert: Record<string, Bar> = {}, stir: Record<string, Stirrup> = {}, sets: Record<string, number> = {};
  for (const t of texts) {
    const o = ownerAbove(t);
    if (!o || o.y - t.y > 7) continue;
    const bar = parseBar(t.s), st = parseStirrup(t.s), se = /^(\d)\s*SETS?$/i.exec(t.s);
    if (bar && t.x - o.x < 8 && !vert[o.s]) vert[o.s] = bar;
    else if (st && t.x - o.x < 8 && !stir[o.s]) stir[o.s] = st;
    else if (se && !sets[o.s]) sets[o.s] = +se[1];
  }
  for (const e of kept) out[e.s] ||= { b: e.b, h: e.h, vert: vert[e.s], stirrup: stir[e.s], sets: sets[e.s] };
  return out;
}

export interface ColSection { b: number; h: number; vert?: Bar; stirrup?: Stirrup; sets?: number }
/** One column storey: vertical bars over the height plus a lap, stirrup sets at the scheduled rate (4 cm cover). */
export function columnRebarKg(H: number, s: ColSection): number {
  let kg = 0;
  if (s.vert) kg += s.vert.n * (H + (ANCHOR * s.vert.d) / 1000) * kgPerM(s.vert.d);
  if (s.stirrup) {
    const c = 0.04, piece = 2 * (s.b - 2 * c + s.h - 2 * c) + (2 * STIR_HOOK * s.stirrup.d) / 1000;
    kg += (s.sets || 1) * s.stirrup.perM * H * piece * kgPerM(s.stirrup.d);
  }
  return kg;
}

type Box3 = { L: number; W: number; H: number };
/** One footing mesh layer: bars per metre ("5Ø14MM/M") or a bar count ("3Ø14"). */
export interface Mesh { d: number; perM?: number; n?: number }
/** Short and long direction, lower and upper layers, in the schedule's column order. */
export interface FootBars { sl?: Mesh; su?: Mesh; ll?: Mesh; lu?: Mesh }
const meshOf = (s: string): Mesh | undefined => {
  const st = parseStirrup(s); if (st) return { d: st.d, perM: st.perM };
  const b = parseBar(s); return b ? { d: b.d, n: b.n } : undefined;
};
/**
 * Rebar in one footing (kg): bars run the full length or width less 7.5 cm cover each end and are bent up the depth
 * at both ends; a per-metre layer is spread across the other side.
 */
export function footingRebarKg(box: Box3, r: FootBars): number {
  const c = 0.075, Lx = Math.max(box.L, box.W), Sx = Math.min(box.L, box.W), up = 2 * Math.max(0, box.H - 2 * c);
  const layer = (m: Mesh | undefined, along: number, across: number) =>
    m ? (m.perM ? m.perM * (across - 2 * c) + 1 : m.n || 0) * (along - 2 * c + up) * kgPerM(m.d) : 0;
  return layer(r.sl, Sx, Lx) + layer(r.su, Sx, Lx) + layer(r.ll, Lx, Sx) + layer(r.lu, Lx, Sx);
}
const FOOT_MARK = /^C?F\d{1,2}$/;

/**
 * Footing schedule rows in a CAD drawing: a footing mark followed on its row by L W H of plain concrete and of
 * reinforced concrete (order from the headings above), in metres or centimetres.
 */
export function parseCadFootingSchedule(texts: Txt[]): { sizes: Record<string, { pc?: Box3; rc?: Box3; bars?: FootBars }>; rows: Set<Txt>; column: Set<Txt>; asPlan: Set<string>; planDepth: Record<string, { rcH?: number; pcH?: number }> } {
  const nums = texts.filter((t) => /^\d+(\.\d+)?$/.test(t.s));
  const pcHeads = texts.filter((t) => /PLAIN|\bP\.?\s?C\b|LEAN|BLINDING/i.test(t.s));
  const rcHeads = texts.filter((t) => /REINF(?!ORCEMENT)|\bR\.?\s?C\b/i.test(t.s));
  const above = (m: Txt) => (h: Txt) => h.y > m.y && h.y - m.y < 20 && h.x > m.x - 2 && h.x < m.x + 25;
  const entries: (Txt & { pc?: Box3; rc?: Box3; bars?: FootBars })[] = [];
  // «as PLAN» rows: length and width read «as PLAN», only the depths are numbers (plain concrete, then reinforced).
  const planRows: (Txt & { rcH?: number; pcH?: number })[] = [];
  for (const m of texts) {
    if (!FOOT_MARK.test(m.s)) continue;
    const row = nums.filter((n) => n.x > m.x && n.x - m.x < 25 && Math.abs(n.y - m.y) < 0.35).sort((a, b) => a.x - b.x);
    if (row.length < 3) {
      const saysPlan = texts.some((t) => t.s.trim().toUpperCase().endsWith("PLAN") && Math.abs(t.x - m.x) < 25 && Math.abs(t.y - m.y) < 0.35);
      if (saysPlan && row.length) {
        const d = row.map((n) => Number(n.s)).map((x) => r3(x >= 5 ? x / 100 : x)).filter((x) => x > 0.05 && x <= 2);
        if (d.length) planRows.push({ ...m, rcH: d[d.length - 1], pcH: d.length > 1 ? d[0] : undefined });
      }
      continue;
    }
    const v = row.map((n) => Number(n.s));
    const k = v.slice(0, 6).some((x) => x >= 20) ? 0.01 : 1;
    const box = (i: number): Box3 | undefined => {
      const [L, W, H] = v.slice(i, i + 3).map((x) => r3(x * k));
      return L > 0 && W > 0 && H > 0 && H <= 2 && L <= 30 && W <= 30 ? { L, W, H } : undefined;
    };
    const pcH = pcHeads.filter(above(m)).sort((a, b) => a.y - m.y - (b.y - m.y))[0];
    const rcH = rcHeads.filter(above(m)).sort((a, b) => a.y - m.y - (b.y - m.y))[0];
    // Mesh cells after the sizes, in column order: short lower, short upper, long lower, long upper.
    const lastX = row[Math.min(row.length, 6) - 1].x;
    const meshes = texts
      // Mesh cells are often split over two text lines within the row (±0.5 m); rows are ~1.5 m apart.
      .filter((t) => t.x > lastX && t.x - m.x < 55 && Math.abs(t.y - m.y) < 0.6)
      .sort((a, b) => a.x - b.x)
      .map((t) => meshOf(t.s))
      .filter(Boolean) as Mesh[];
    const bars: FootBars | undefined = meshes.length ? { sl: meshes[0], su: meshes[1], ll: meshes[2], lu: meshes[3] } : undefined;
    if (row.length >= 6) {
      const pcFirst = pcH && rcH ? pcH.x < rcH.x : true;
      const a = box(0), b = box(3);
      if (a && b) entries.push({ ...m, pc: pcFirst ? a : b, rc: pcFirst ? b : a, bars });
    } else if (rcH && !pcH) {
      const a = box(0);
      if (a) entries.push({ ...m, rc: a, bars });
    }
  }
  const kept = entries.filter((e) => entries.some((o) => o !== e && Math.abs(o.x - e.x) < 0.6));
  const planDepth: Record<string, { rcH?: number; pcH?: number }> = {};
  for (const r of planRows) if (kept.some((e) => Math.abs(e.x - r.x) < 0.6)) planDepth[r.s] ||= { rcH: r.rcH, pcH: r.pcH };
  const sizes: Record<string, { pc?: Box3; rc?: Box3; bars?: FootBars }> = {};
  for (const e of kept) sizes[e.s] ||= { pc: e.pc, rc: e.rc, bars: e.bars };
  // The schedule's mark column also lists marks whose size row reads «as PLAN» (combined footings drawn on the plan):
  // marks lined up with the read rows, within the table's height. Those marks exist but have no written size.
  const column = new Set<Txt>();
  const asPlan = new Set<string>();
  if (kept.length >= 2) {
    const ys = kept.map((e) => e.y).sort((a, b) => a - b);
    const step = Math.max(0.5, ...ys.slice(1).map((y, i) => y - ys[i]).filter((d) => d > 0.05).sort((a, b) => a - b).slice(0, 1));
    const y0 = ys[0] - 3 * step, y1 = ys[ys.length - 1] + 3 * step;
    for (const t of texts) {
      if (!FOOT_MARK.test(t.s) || t.y < y0 || t.y > y1 || !kept.some((e) => Math.abs(e.x - t.x) < 0.6)) continue;
      column.add(t);
      if (!sizes[t.s]) asPlan.add(t.s);
    }
  }
  return { sizes, rows: new Set(kept), column, asPlan, planDepth };
}

/** Footings on a CAD foundation plan × footing schedule = reinforced and plain (blinding) concrete. */
export function readCadFootings(world: Txt[], titles: Txt[], outline: OutlineSeg[] = []): Candidate[] {
  const { sizes, rows, column, planDepth } = parseCadFootingSchedule(world);
  if (!Object.keys(sizes).length) return [];
  // Every footing labelled on the plan counts, sized or not: a mark the schedule gives no size for («as PLAN»
  // combined footings, or a mark missing from the schedule) must not vanish from the count while the line looks complete.
  const plan = world.filter((t) => FOOT_MARK.test(t.s) && !rows.has(t) && !column.has(t));
  const out: Candidate[] = [];
  const order = (m: string) => (m.startsWith("CF") ? 1000 : 0) + Number(m.replace(/\D/g, ""));
  // A foundation plan carries many footing marks; a detail or section repeats each mark once or twice.
  cluster(plan, 12).filter((g) => g.length >= 8).forEach((g, gi) => {
    const seen = new Set<string>();
    const n: Record<string, number> = {};
    for (const m of g) {
      const key = `${m.s}@${Math.round(m.x * 20)},${Math.round(m.y * 20)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      n[m.s] = (n[m.s] || 0) + 1;
    }
    // Every mark once = a legend, a schedule copy or a sheet of details, not a plan.
    if (Math.max(...Object.values(n)) < 2) return;
    const xs = g.map((m) => m.x), ys = g.map((m) => m.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, y0 = Math.min(...ys);
    const title = titles
      .filter((t) => t.x > Math.min(...xs) - 8 && t.x < Math.max(...xs) + 8 && t.y > y0 - 19 && t.y < Math.max(...ys) + 9)
      .sort((a, b) => Math.hypot(a.x - cx, a.y - y0) - Math.hypot(b.x - cx, b.y - y0))[0]?.s;
    const where = title || tr("مخطط القواعد {0}", [gi + 1]);
    let rc = 0, pc = 0, kg = 0;
    const rcParts: string[] = [], pcParts: string[] = [], missing: string[] = [], rParts: string[] = [], noBars: string[] = [];
    const measured: string[] = [], twice: string[] = [];
    let count = 0;
    // The outline layers, recognised by the footings the schedule sizes (their drawn area matches L × W).
    const labelsOf = (mark: string) => {
      const seenAt = new Set<string>();
      return g.filter((t) => t.s === mark && !seenAt.has(`${Math.round(t.x * 20)},${Math.round(t.y * 20)}`) && seenAt.add(`${Math.round(t.x * 20)},${Math.round(t.y * 20)}`));
    };
    const needs = Object.keys(n).some((m) => !sizes[m]?.rc && planDepth[m]?.rcH);
    const rcLayer = needs ? outlineLayer(outline, Object.keys(n).filter((m) => sizes[m]?.rc).flatMap((m) => labelsOf(m).map((t) => ({ x: t.x, y: t.y, area: sizes[m].rc!.L * sizes[m].rc!.W })))) : null;
    const pcLayer = needs ? outlineLayer(outline, Object.keys(n).filter((m) => sizes[m]?.pc).flatMap((m) => labelsOf(m).map((t) => ({ x: t.x, y: t.y, area: sizes[m].pc!.L * sizes[m].pc!.W })))) : null;
    const rcSegs = rcLayer ? outline.filter((s) => s.layer === rcLayer.layer) : [];
    const pcSegs = pcLayer && pcLayer.layer !== rcLayer?.layer ? outline.filter((s) => s.layer === pcLayer.layer) : [];
    for (const [mark, k] of Object.entries(n).sort((a, b) => order(a[0]) - order(b[0]))) {
      const s = sizes[mark] || {};
      const dep = planDepth[mark];
      if (!s.rc && dep?.rcH && rcSegs.length) {
        // «as PLAN»: each label's enclosed outline; labels of one mark inside one outline are one footing.
        const regs = new Map<string, number>();
        let open = false;
        for (const t of labelsOf(mark)) { const r = regionAt(rcSegs, t); if (r) regs.set(r.id, r.area + rcLayer!.strip * r.perimeter); else open = true; }
        if (regs.size && !open) {
          const area = [...regs.values()].reduce((a, b) => a + b, 0);
          count += regs.size;
          rc += area * dep.rcH;
          rcParts.push(`${mark}×${regs.size} (${tr("{0} م² من المخطط", [r3(area)])} × ${dep.rcH})`);
          measured.push(`${mark} ${r3(area)} م²`);
          if (labelsOf(mark).length > regs.size) twice.push(mark);
          if (dep.pcH && pcSegs.length) {
            const pr = new Map<string, number>();
            let popen = false;
            for (const t of labelsOf(mark)) { const r = regionAt(pcSegs, t); if (r) pr.set(r.id, r.area + pcLayer!.strip * r.perimeter); else popen = true; }
            if (pr.size && !popen) { const pa = [...pr.values()].reduce((a, b) => a + b, 0); pc += pa * dep.pcH; pcParts.push(`${mark}×${pr.size} (${tr("{0} م² من المخطط", [r3(pa)])} × ${dep.pcH})`); }
            else missing.push(tr("{0} (النظافة)", [mark]));
          }
          continue;
        }
      }
      count += k;
      if (s.rc) { rc += k * s.rc.L * s.rc.W * s.rc.H; rcParts.push(`${mark}×${k} (${s.rc.L}×${s.rc.W}×${s.rc.H})`); } else missing.push(`${mark}×${k}`);
      if (s.pc) { pc += k * s.pc.L * s.pc.W * s.pc.H; pcParts.push(`${mark}×${k} (${s.pc.L}×${s.pc.W}×${s.pc.H})`); }
      if (s.rc && s.bars) {
        const w = k * footingRebarKg(s.rc, s.bars);
        kg += w;
        const f = (m?: Mesh) => (m ? (m.perM ? tr("{0}Ø{1}/م", [m.perM, m.d]) : `${m.n}Ø${m.d}`) : "—");
        rParts.push(tr("{0}×{1} {2} كجم (قصير {3}/{4}، طويل {5}/{6})", [mark, k, Math.round(w), f(s.bars.sl), f(s.bars.su), f(s.bars.ll), f(s.bars.lu)]));
      } else if (s.rc) noBars.push(mark);
    }
    if (kg > 0) out.push(rebarLine(`cadfr-${gi}`, tr("حديد تسليح القواعد — {0}", [where]), kg, rc,
      tr("{0}. الأسياخ بطول القاعدة أو عرضها ناقص غطاء 7.5 سم من كل طرف، مثنية بعمق القاعدة عند الطرفين", [rParts.join(tr("، "))]),
      noBars.length ? [tr("بلا تسليح مقروء في الجدول: {0}", [noBars.join(tr("، "))])] : []));
    if (rc > 0) out.push({
      id: `cadf-${gi}-rc`,
      description: tr("توريد وصب خرسانة مسلحة للقواعد — {0} ({1} قاعدة)", [where, count]),
      category: RC_CAT, dim: "volume", unit: "م³", quantity: r3(rc), sources: ["cad"],
      // A total that leaves out footings drawn on the plan is not a quantity to trust as it stands.
      // Footings measured from their drawn outline are as good as the drawing: the line waits for the person to look.
      confidence: missing.length ? "low" : measured.length ? "medium" : "high", review: missing.length || measured.length ? true : undefined,
      evidence: tr("عدد كل قاعدة من علاماتها على المخطط × أبعادها من جدول القواعد: {0}", [rcParts.join(tr("، "))]),
      checks: [
        ...(missing.length ? [tr("ناقص — قواعد على المخطط بلا أبعاد في الجدول (غالباً «as PLAN» قواعد مشتركة): {0}؛ قسها من المخطط وأضفها", [missing.join(tr("، "))])] : []),
        ...(measured.length ? [tr("قواعد «as PLAN» مقاسة من حدودها المرسومة على طبقة {0} (الطبقة التي تطابق فيها مساحات القواعد المعرّفة في الجدول): {1}؛ طابقها مع المخطط", [rcLayer?.layer || "", measured.join(tr("، "))])] : []),
        ...(twice.length ? [tr("{0}: علامتان داخل حدود قاعدة واحدة فعُدّت قاعدة واحدة", [twice.join(tr("، "))])] : []),
      ],
      selected: true, formula: tr("Σ عدد × الطول × العرض × العمق"), count,
    });
    if (pc > 0) out.push({
      id: `cadf-${gi}-pc`,
      description: tr("توريد وصب خرسانة عادية (نظافة) تحت القواعد — {0}", [where]),
      category: RC_CAT, dim: "volume", unit: "م³", quantity: r3(pc), sources: ["cad"],
      confidence: missing.length ? "low" : measured.length ? "medium" : "high", review: missing.length || measured.length ? true : undefined,
      evidence: tr("أبعاد الخرسانة العادية من جدول القواعد × عدد القواعد: {0}", [pcParts.join(tr("، "))]),
      checks: missing.length ? [tr("ناقص — قواعد بلا أبعاد: {0}", [missing.join(tr("، "))])] : [], selected: true, formula: tr("Σ عدد × الطول × العرض × السماكة"),
    });
  });
  return out;
}

export interface MemberAssumptions { storeyHeight?: number; slabThickness?: number }

export function readCadMembers(dxf: any, a: MemberAssumptions = {}): Candidate[] {
  const ents: any[] = dxf?.parsedData?.entities || [];
  const k: number = dxf?.unitInfo?.toMeters || 1;
  if (!ents.length) return [];
  const P = (p: any) => (p && Number.isFinite(p.x) ? { x: p.x * k, y: p.y * k } : null);

  const textsOf = (list: any[]): Txt[] => {
    const out: Txt[] = [];
    for (const e of list || []) if (e.type === "TEXT" || e.type === "MTEXT") {
      const p = P(e.startPoint ?? e.position);
      const s = cleanCadText(e.text);
      if (p && s) out.push({ s, ...p });
    }
    return out;
  };
  const texts = textsOf(ents);
  const segs: Seg[] = [];
  for (const e of ents) {
    if ((e.type === "LINE" || e.type === "LWPOLYLINE" || e.type === "POLYLINE") && Array.isArray(e.vertices)) {
      const v = e.vertices.map(P).filter(Boolean) as { x: number; y: number }[];
      const n = v.length + (e.shape && v.length > 2 ? 1 : 0);
      for (let i = 1; i < n; i++) {
        const a = v[i - 1], b = v[i % v.length];
        if (Math.hypot(b.x - a.x, b.y - a.y) > 0.25) segs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, layer: String(e.layer ?? "0") });
      }
    }
  }
  // Schedules are often blocks (a table pasted from another sheet), nested inside other blocks. Each block is read in
  // its own coordinates; only blocks actually placed in the drawing count (a DWG also carries unused blocks copied
  // from other projects, with other sections for the same marks).
  const blocks: Record<string, { entities?: any[] }> = dxf?.parsedData?.blocks || {};
  const reach = new Set<string>();
  const stack = ents.filter((e) => e.type === "INSERT").map((e) => String(e.name));
  while (stack.length) {
    const n = stack.pop()!;
    if (reach.has(n) || !blocks[n]) continue;
    reach.add(n);
    for (const e of blocks[n].entities || []) if (e.type === "INSERT") stack.push(String(e.name));
  }
  const all: Record<string, Section[]> = {};
  const model = parseBeamSchedules(texts);
  const rowSet = new Set(model.rows);
  for (const src of [model.sections, ...[...reach].map((n) => parseBeamSchedules(textsOf(blocks[n].entities || [])).sections)])
    for (const [mark, s] of Object.entries(src))
      if (!(all[mark] ||= []).some((o) => Math.abs(o.b - s.b) < 1e-6 && Math.abs(o.h - s.h) < 1e-6)) all[mark].push(s);
  // Every text placed in the drawing, blocks included, in world coordinates: column marks are often a block laid
  // over the plan, and the column schedule a block whose missing sizes were typed over it in model space.
  const world: Txt[] = [...texts];
  const place = (list: any[], tf: (p: { x: number; y: number }) => { x: number; y: number }, depth: number) => {
    for (const e of list || []) {
      if (e.type === "TEXT" || e.type === "MTEXT") {
        const p = e.startPoint ?? e.position, s = cleanCadText(e.text);
        if (p && s && Number.isFinite(p.x)) { const w = tf(p); world.push({ s, x: w.x * k, y: w.y * k }); }
      } else if (e.type === "INSERT" && depth < 5 && blocks[e.name] && e.position) {
        const base = (blocks[e.name] as any).position || { x: 0, y: 0 };
        const rad = ((e.rotation || 0) * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
        const sx = e.xScale || 1, sy = e.yScale || 1, P0 = e.position;
        place(blocks[e.name].entities || [], (p) => {
          const x = (p.x - (base.x || 0)) * sx, y = (p.y - (base.y || 0)) * sy;
          return tf({ x: P0.x + x * c - y * s, y: P0.y + x * s + y * c });
        }, depth + 1);
      }
    }
  };
  place(ents.filter((e) => e.type === "INSERT"), (p) => p, 0);
  const colSizes = parseColumnSizes(world);
  const titles = texts.filter((t) => /PLAN|مسقط|مخطط/i.test(t.s) && t.s.length < 60);
  // Footing outlines for «as PLAN» footings: every drawn piece, short ones included (a 20 cm return closes a corner).
  const outline: OutlineSeg[] = [];
  for (const e of ents) {
    if ((e.type === "LINE" || e.type === "LWPOLYLINE" || e.type === "POLYLINE") && Array.isArray(e.vertices)) {
      const v = e.vertices.map(P).filter(Boolean) as { x: number; y: number }[];
      const n = v.length + (e.shape && v.length > 2 ? 1 : 0);
      for (let i = 1; i < n; i++) outline.push({ ax: v[i - 1].x, ay: v[i - 1].y, bx: v[i % v.length].x, by: v[i % v.length].y, layer: String(e.layer ?? "0") });
    }
  }
  const out: Candidate[] = readCadFootings(world, titles, outline);

  if (!Object.keys(all).length) return out;
  /** The schedule section that best fits the widths actually drawn for a mark. */
  const sectionFor = (mark: string, widths: number[]): Section =>
    [...all[mark]].sort((a, b) => widths.filter((w) => Math.abs(w - b.b) <= 0.03).length - widths.filter((w) => Math.abs(w - a.b) <= 0.03).length)[0];
  const fits = (mark: string, w: number) => all[mark].some((s) => Math.abs(w - s.b) <= 0.03);
  const marks = texts.filter((t) => BEAM_MARK.test(t.s) && !rowSet.has(t) && all[t.s]);

  cluster(marks, 12).filter((g) => g.length >= 4).forEach((g, gi) => {
    const xs = g.map((m) => m.x), ys = g.map((m) => m.y);
    const bb = [Math.min(...xs) - 3, Math.min(...ys) - 3, Math.max(...xs) + 3, Math.max(...ys) + 3];
    const inside = (s: Seg) => { const x = (s.ax + s.bx) / 2, y = (s.ay + s.by) / 2; return x >= bb[0] && x <= bb[2] && y >= bb[1] && y <= bb[3]; };
    const byLayer = new Map<string, Seg[]>();
    for (const s of segs) if (inside(s)) (byLayer.get(s.layer) || byLayer.set(s.layer, []).get(s.layer)!).push(s);
    // Label every span, then keep the layers whose spans agree with the schedule widths.
    type L = Span & { mark?: string; d: number };
    const perLayer: { layer: string; spans: L[]; score: number }[] = [];
    for (const [layer, ls] of byLayer) {
      if (ls.length > 6000) continue;
      const spans: L[] = pairSpans(ls).map((s) => {
        const m = g.map((m) => ({ m, d: distToSpan(m, s) })).sort((a, b) => a.d - b.d)[0];
        return { ...s, mark: m && m.d < 2 ? m.m.s : undefined, d: m?.d ?? Infinity };
      });
      const score = spans.filter((s) => s.mark && fits(s.mark, s.width)).length;
      perLayer.push({ layer, spans, score });
    }
    const best = Math.max(0, ...perLayer.map((l) => l.score));
    if (best < 3) return;
    const used = perLayer.filter((l) => l.score >= Math.max(3, best * 0.25));
    const spans = used.flatMap((l) => l.spans);
    // An unlabelled span (labels are written once per run of spans) takes the nearest mark of the same width.
    for (const s of spans) if (!s.mark) {
      const m = g.filter((m) => fits(m.s, s.width)).map((m) => ({ m, d: distToSpan(m, s) })).sort((a, b) => a.d - b.d)[0];
      if (m && m.d < 8) s.mark = m.m.s;
    }
    const byFam = new Map<string, Map<string, { L: number; widths: number[] }>>();
    let unlabelled = 0;
    for (const s of spans) {
      if (!s.mark) { unlabelled += s.length; continue; }
      const fam = familyOf(s.mark);
      const fm = byFam.get(fam) || byFam.set(fam, new Map()).get(fam)!;
      const r = fm.get(s.mark) || fm.set(s.mark, { L: 0, widths: [] }).get(s.mark)!;
      r.L += s.length; r.widths.push(s.width);
    }
    const cx = (bb[0] + bb[2]) / 2;
    const title = titles
      .filter((t) => t.x > bb[0] - 5 && t.x < bb[2] + 5 && t.y > bb[1] - 16 && t.y < bb[3] + 6)
      .sort((a, b) => Math.hypot(a.x - cx, a.y - bb[1]) - Math.hypot(b.x - cx, b.y - bb[1]))[0]?.s;
    const where = title || tr("مخطط {0}", [gi + 1]);
    for (const [fam, fm] of byFam) {
      const list = [...fm].sort((a, b) => markNo(a[0]) - markNo(b[0]));
      const dropped = fam === "DB" || fam === "B" || fam === "SB" || fam === "RB";
      let vol = 0, len = 0, kg = 0;
      const parts: string[] = [], checks: string[] = [], rParts: string[] = [], noBars: string[] = [];
      for (const [mark, r] of list) {
        const sec = sectionFor(mark, r.widths);
        // Office practice: a beam drawn wider than its schedule is built as drawn, so the drawn width is taken
        // (and the difference is stated). Dropped beams are measured to their full schedule depth.
        const off = r.widths.filter((w) => Math.abs(w - sec.b) > 0.03);
        let b = sec.b;
        if (off.length > r.widths.length / 2) {
          b = Math.round(off.sort((p, q) => p - q)[Math.floor(off.length / 2)] * 100) / 100;
          checks.push(tr("{0} مرسوم بعرض {1} م والجدول يقول {2} — أُخذ العرض المرسوم", [mark, b.toFixed(2), sec.b.toFixed(2)]));
        }
        vol += r.L * b * sec.h; len += r.L;
        parts.push(tr("{0}: {1} م × {2} × {3}", [mark, r1(r.L), b.toFixed(2), sec.h.toFixed(2)]));
        if (sec.bars) {
          const w = beamRebarKg(r.L, r.widths.length, b, sec.h, sec.bars);
          kg += w;
          const bb = sec.bars, f = (x?: Bar) => (x ? `${x.n}Ø${x.d}` : "—");
          rParts.push(tr("{0} {1} كجم (سفلي {2}+{3}، علوي {4}+{5}{6})", [mark, Math.round(w), f(bb.bot), f(bb.botAdd), f(bb.top), f(bb.topAdd), bb.stirrup ? tr("، كانات Ø{0} {1}/م", [bb.stirrup.d, r1(bb.stirrup.perM)]) : ""]));
        } else noBars.push(mark);
      }
      if (dropped) checks.push(tr("العمق الكامل من جدول الكمرات (شاملاً سمك البلاطة)"));
      if (unlabelled > 1) checks.push(tr("{0} م من الخطوط المزدوجة بلا علامة قريبة لم تُحسب", [r1(unlabelled)]));
      out.push({
        id: `cadm-${gi}-${fam}`,
        description: `${FAMILY_DESC[fam] || FAMILY_DESC.B} — ${where}`,
        category: RC_CAT,
        dim: "volume",
        unit: "م³",
        quantity: r3(vol),
        sources: ["cad"],
        confidence: checks.length > (dropped ? 1 : 0) ? "medium" : "high",
        evidence: tr("أطوال الكمرات مقاسة من الخطوط المزدوجة في الرسم ({0} م بين وجوه الأعمدة) × مقاطعها من جدول الكمرات: {1}", [r1(len), parts.join(tr("، "))]),
        checks,
        selected: true,
        layer: used.map((l) => l.layer).join(tr("، ")),
        formula: tr("Σ الطول × العرض × العمق"),
        length: r3(len),
        review: false,
      });
      if (kg > 0) out.push(rebarLine(`cadr-${gi}-${fam}`, `${(FAMILY_DESC[fam] || FAMILY_DESC.B).replace(tr("توريد وصب خرسانة مسلحة"), tr("حديد تسليح"))} — ${where}`, kg, vol,
        tr("{0}. الأسياخ المستمرة بطول الكمرات + ربط {1}Ø عند طرفي كل بحر، الإضافي السفلي 0.7 من البحر، والعلوي 0.5 منه، والكانات بغطاء 4 سم", [rParts.join(tr("، ")), ANCHOR]),
        noBars.length ? [tr("بلا تسليح مقروء في الجدول: {0}", [noBars.join(tr("، "))])] : []));
    }

    const fams = new Set(g.map((m) => familyOf(m.s)));
    const suspended = [...fams].some((f) => f === "DB" || f === "B" || f === "SB" || f === "RB");
    const groundBeams = fams.has("GB");
    // The foundation plan redraws the ground-floor columns: count columns on framing plans only.
    if ((suspended || groundBeams) && Object.keys(colSizes).length) {
      const seen = new Set<string>();
      const n: Record<string, number> = {};
      // Edge columns sit at the ends of the outer beams, which can lie beyond the outermost labels.
      const sx = spans.flatMap((s) => [s.x0, s.x1]), sy = spans.flatMap((s) => [s.y0, s.y1]);
      const cb = [Math.min(bb[0], ...sx) - 1, Math.min(bb[1], ...sy) - 1, Math.max(bb[2], ...sx) + 1, Math.max(bb[3], ...sy) + 1];
      for (const c of world) {
        if (!/^C\d{1,2}$/.test(c.s) || c.x < cb[0] || c.x > cb[2] || c.y < cb[1] || c.y > cb[3]) continue;
        const key = `${c.s}@${Math.round(c.x * 20)},${Math.round(c.y * 20)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        n[c.s] = (n[c.s] || 0) + 1;
      }
      const H = a.storeyHeight && a.storeyHeight > 0 ? a.storeyHeight : DEFAULT_COLUMN_HEIGHT;
      // A plan with ground beams only (no suspended beams) states no column height of its own.
      const gradeOnly = groundBeams && !suspended;
      let area = 0, count = 0, kg = 0;
      const parts: string[] = [], missing: string[] = [], rParts: string[] = [], noBars: string[] = [];
      for (const [mark, k] of Object.entries(n).sort((p, q) => Number(p[0].slice(1)) - Number(q[0].slice(1)))) {
        const s = colSizes[mark];
        if (!s) { missing.push(`${mark}×${k}`); continue; }
        area += k * s.b * s.h; count += k;
        parts.push(`${mark}×${k} (${Math.round(s.b * 100)}×${Math.round(s.h * 100)})`);
        if (s.vert || s.stirrup) {
          const w = k * columnRebarKg(H, s);
          kg += w;
          rParts.push(tr("{0}×{1} {2} كجم ({3}{4})", [mark, k, Math.round(w), s.vert ? `${s.vert.n}Ø${s.vert.d}` : "—", s.stirrup ? tr("، كانات Ø{0} {1}/م{2}", [s.stirrup.d, r1(s.stirrup.perM), s.sets && s.sets > 1 ? tr(" × {0} أطقم", [s.sets]) : ""]) : ""]));
        } else noBars.push(mark);
      }
      if (kg > 0) out.push(rebarLine(`cadr-${gi}-C`, tr("حديد تسليح الأعمدة — {0}", [where]), kg, area * H,
        tr("{0}. الأسياخ الرأسية بارتفاع {1} م + وصلة {2}Ø، والكانات بغطاء 4 سم", [rParts.join(tr("، ")), H.toFixed(2), ANCHOR]),
        noBars.length ? [tr("بلا تسليح مقروء في الجدول: {0}", [noBars.join(tr("، "))])] : []));
      if (count) out.push({
        id: `cadm-${gi}-C`,
        description: tr("توريد وصب خرسانة مسلحة للأعمدة — {0} ({1} عمود)", [where, count]),
        category: RC_CAT, dim: "volume", unit: "م³",
        quantity: r3(area * H),
        sources: ["cad"],
        confidence: a.storeyHeight && !missing.length && !gradeOnly ? "high" : "medium",
        evidence: tr("عدد كل عمود من علاماته على المخطط × مقطعه من جدول الأعمدة × ارتفاع {0} م: {1}", [H.toFixed(2), parts.join(tr("، "))]),
        checks: [
          ...(a.storeyHeight ? [] : [tr("الارتفاع {0} م مفترض — أدخل ارتفاع الدور", [H.toFixed(2)])]),
          ...(gradeOnly ? [tr("أعمدة مخطط الميدات: ارتفاعها من الميدة حتى السقف غير مكتوب، أُخذ ارتفاع الدور — تأكد ألا تكون نفس أعمدة مخطط الدور الأول")] : []),
          ...(missing.length ? [tr("أعمدة بلا مقاس في الجدول لم تُحسب: {0}", [missing.join(tr("، "))])] : []),
        ],
        selected: true, formula: tr("Σ عدد × العرض × العمق × الارتفاع"), count, height: H, perMark: n,
        review: !a.storeyHeight || gradeOnly,
      });
    }

    // Slab: the floor area enclosed by the beams of this plan.
    const t = a.slabThickness && a.slabThickness > 0 ? a.slabThickness : 0;
    if (suspended || groundBeams) {
      const area = enclosedArea(spans);
      const perimeter = lastEnclosedPerimeter();
      if (area > 20) {
        if (suspended) out.push({
          id: `cadm-${gi}-S`,
          description: t ? tr("توريد وصب خرسانة مسلحة للبلاطة سمك {0} سم — {1}", [Math.round(t * 100), where]) : tr("مساحة البلاطة — {0}", [where]),
          category: RC_CAT, dim: t ? "volume" : "area", unit: t ? "م³" : "م²",
          quantity: r3(t ? area * t : area),
          sources: ["cad"], confidence: "medium",
          evidence: tr("مساحة الدور داخل محيط الكمرات الخارجية = {0} م²{1}", [r1(area), t ? tr(" × سمك {0} م", [t.toFixed(2)]) : ""]),
          checks: [
            tr("الفتحات (سلالم، مناور) لا تُطرح تلقائياً — اطرحها إن وُجدت"),
            ...(t ? [] : [tr("أدخل سمك البلاطة ليصبح البند بالمتر المكعب")]),
          ],
          selected: true, formula: t ? tr("المساحة × السمك") : tr("المساحة"), review: true,
        });
        else out.push({
          id: `cadm-${gi}-SOG`,
          description: tr("مساحة الأرضيات (بلاطة على التربة) داخل الميدات — {0}", [where]),
          category: RC_CAT, dim: "area", unit: "م²", quantity: r3(area),
          sources: ["cad"], confidence: "medium",
          evidence: tr("المساحة داخل محيط الميدات الخارجية = {0} م² — اضربها في سمك الأرضية", [r1(area)]),
          checks: [tr("سمك الأرضية غير مأخوذ من الرسم")], selected: true, formula: tr("المساحة"), review: true,
          // Outline length of the floor: the earthworks read the building footprint and its working margin from it.
          length: r3(perimeter),
        });
      }
    }
  });
  crossCheckColumns(out);
  return out;
}

/**
 * Consistency between plans: column types drawn on the grade-beam plan but on no floor plan above are not storey
 * columns (necks under footings, piers under steel columns); their height is footing-to-grade-beam, not the storey.
 * Said on the grade-plan line with the counts, so the reviewer sees why it is doubtful instead of a bare flag.
 */
function crossCheckColumns(out: Candidate[]) {
  const cols = out.filter((c) => /^cadm-\d+-C$/.test(c.id) && c.perMark);
  const grade = cols.filter((c) => c.checks.some((k) => k.startsWith(tr("أعمدة مخطط الميدات"))));
  const floors = cols.filter((c) => !grade.includes(c));
  if (!grade.length || !floors.length) return;
  const above = new Set(floors.flatMap((c) => Object.keys(c.perMark!)));
  for (const g of grade) {
    const marks = Object.entries(g.perMark!).sort((p, q) => Number(p[0].slice(1)) - Number(q[0].slice(1)));
    const only = marks.filter(([m]) => !above.has(m));
    const shared = marks.filter(([m]) => above.has(m));
    if (only.length)
      g.checks = [...g.checks, tr("{0} لا تظهر في أي مخطط دور علوي: غالباً رقاب قواعد أو قواعد أعمدة معدنية، ارتفاعها من القاعدة إلى الميدة وليس ارتفاع الدور", [only.map(([m, k]) => `${m}×${k}`).join(tr("، "))])];
    if (shared.length)
      g.checks = [...g.checks, tr("{0} موجودة أيضاً في مخططات الأدوار: إن كانت نفس الأعمدة فلا تُجمع مرتين", [shared.map(([m, k]) => `${m}×${k}`).join(tr("، "))])];
    g.confidence = "low";
    g.review = true;
  }
}

/**
 * Floor area enclosed by beam centrelines: draw the beams on a 0.2 m grid, thickened enough to bridge the gaps
 * where spans stop at columns, flood the outside, and shrink the inside back by the same amount.
 */
export function enclosedArea(spans: { x0: number; y0: number; x1: number; y1: number }[], cell = 0.2, r = 0.7): number {
  if (!spans.length) return 0;
  const xs = spans.flatMap((s) => [s.x0, s.x1]), ys = spans.flatMap((s) => [s.y0, s.y1]);
  const X0 = Math.min(...xs) - 2, Y0 = Math.min(...ys) - 2;
  const W = Math.ceil((Math.max(...xs) + 2 - X0) / cell), Hh = Math.ceil((Math.max(...ys) + 2 - Y0) / cell);
  if (W * Hh > 4e6) return 0;
  const wall = new Uint8Array(W * Hh);
  for (const s of spans) {
    const dx = s.x1 - s.x0, dy = s.y1 - s.y0, L2 = dx * dx + dy * dy || 1;
    const i0 = Math.max(0, Math.floor((Math.min(s.x0, s.x1) - r - X0) / cell)), i1 = Math.min(W - 1, Math.ceil((Math.max(s.x0, s.x1) + r - X0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(s.y0, s.y1) - r - Y0) / cell)), j1 = Math.min(Hh - 1, Math.ceil((Math.max(s.y0, s.y1) + r - Y0) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = X0 + (i + 0.5) * cell, py = Y0 + (j + 0.5) * cell;
      const t = Math.max(0, Math.min(1, ((px - s.x0) * dx + (py - s.y0) * dy) / L2));
      if (Math.hypot(px - s.x0 - t * dx, py - s.y0 - t * dy) <= r) wall[j * W + i] = 1;
    }
  }
  // Distance (in cells, 4-neighbour steps) from the outside, flooding around the thickened beams.
  const dist = new Int32Array(W * Hh).fill(-1);
  const q: number[] = [];
  for (let i = 0; i < W; i++) for (const j of [0, Hh - 1]) if (!wall[j * W + i] && dist[j * W + i] < 0) { dist[j * W + i] = 0; q.push(j * W + i); }
  for (let j = 0; j < Hh; j++) for (const i of [0, W - 1]) if (!wall[j * W + i] && dist[j * W + i] < 0) { dist[j * W + i] = 0; q.push(j * W + i); }
  for (let h = 0; h < q.length; h++) {
    const c = q[h], i = c % W, j = (c - i) / W;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= Hh) continue;
      const k = nj * W + ni;
      if (dist[k] >= 0 || wall[k]) continue;
      dist[k] = 0; q.push(k);
    }
  }
  // Shrink: inside cells within r of the outside belong to the thickening, not the floor.
  const grow = new Int32Array(W * Hh).fill(-1);
  const q2: number[] = [];
  for (let k = 0; k < W * Hh; k++) if (dist[k] === 0) { grow[k] = 0; q2.push(k); }
  const steps = Math.round(r / cell);
  for (let h = 0; h < q2.length; h++) {
    const c = q2[h];
    if (grow[c] >= steps) continue;
    const i = c % W, j = (c - i) / W;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= Hh) continue;
      const k = nj * W + ni;
      if (grow[k] >= 0) continue;
      grow[k] = grow[c] + 1; q2.push(k);
    }
  }
  let inside = 0, edges = 0;
  for (let k = 0; k < W * Hh; k++) {
    if (grow[k] >= 0) continue;
    inside++;
    const i = k % W, j = (k - i) / W;
    // Grid-cell edges between the floor and the rest: the outline length (exact for walls along the axes).
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= W || nj >= Hh || grow[nj * W + ni] >= 0) edges++;
    }
  }
  lastPerimeter = edges * cell;
  return inside * cell * cell;
}
/** Outline length of the last area {@link enclosedArea} measured (m). */
let lastPerimeter = 0;
export const lastEnclosedPerimeter = () => lastPerimeter;
