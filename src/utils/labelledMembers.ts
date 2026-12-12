import { PdfPath } from "./pdfVector";

/**
 * Steel framing plans name every member with its section, written along the member ("IPE 220", "ROD DIA 16 MM",
 * "TUBE 80X40X2"). This finds, for each such label, the drawn line it is written on (parallel to the text, right
 * beside it), and adds up the DISTINCT lines per section: a long line that carries several labels counts once, and a
 * label with no line beside it adds nothing. Lengths are in PDF points; the engine applies the page scale.
 */
export interface LabelledMember {
  /** Normalised section: IPE220, HEA240, ROD16, TUBE80X40X2, SHS100X4. */
  section: string;
  /** Times the section is written on the page. */
  labels: number;
  /** Labels for which a drawn line was found beside the text. */
  matched: number;
  /** Distinct drawn lines carrying at least one label. */
  lines: number;
  /** Their total length, PDF points. */
  lengthPt: number;
  /** Lines added without a label of their own: spans continuing the same drawn line (see findLabelledMembers). */
  unlabelled?: number;
}

export interface LabelText {
  str: string;
  /** pdf.js text item transform in PDF user space: [a, b, c, d, e, f]. */
  transform: number[];
  /** Advance width in user space. */
  width: number;
}

/** Section name written on drawings → normalised key, or null when the text is not a member section. */
export function sectionKey(raw: string): string | null {
  const s = raw.replace(/\s+/g, " ").trim().toUpperCase();
  let m = /^(IPE|HEA|HEB|UPN)\s?(\d{2,3})$/.exec(s);
  if (m) return `${m[1]}${m[2]}`;
  // "ROD DIA 16 MM", "ROD DIA 1 6 MM" (digits split by the PDF), "ROD Ø16".
  m = /^ROD\s?(?:DIA\.?|Ø)\s?(\d)\s?(\d)?\s?(?:MM)?$/.exec(s);
  if (m) return `ROD${m[1]}${m[2] || ""}`;
  m = /^(TUBE|RHS|SHS)\s?(\d{2,3})\s?[X×*]\s?(\d{2,3})\s?[X×*]\s?(\d+(?:\.\d+)?)$/.exec(s);
  if (m) return `${m[1] === "SHS" ? "SHS" : "TUBE"}${m[2]}X${m[3]}X${m[4]}`;
  m = /^SHS\s?(\d{2,3})\s?[X×*]\s?(\d+(?:\.\d+)?)$/.exec(s);
  if (m) return `SHS${m[1]}X${m[1]}X${m[2]}`;
  return null;
}

interface Seg { ax: number; ay: number; bx: number; by: number; len: number; ux: number; uy: number; key: string; closed?: boolean; w?: number; axis?: boolean }

export function findLabelledMembers(
  paths: PdfPath[],
  texts: LabelText[],
  keyOf: (raw: string) => string | null = sectionKey,
  opts: { extendCollinear?: boolean } = {},
): LabelledMember[] {
  const labels = texts
    .map((t) => ({ t, key: keyOf(t.str) }))
    .filter((x): x is { t: LabelText; key: string } => !!x.key && Array.isArray(x.t.transform) && x.t.transform.length >= 6);
  if (!labels.length) return [];

  // Straight solid pieces of stroked paths, indexed on a coarse grid (pages carry up to ~10⁵ paths).
  const CELL = 40;
  const grid = new Map<string, Seg[]>();
  const put = (s: Seg) => {
    const x0 = Math.floor(Math.min(s.ax, s.bx) / CELL), x1 = Math.floor(Math.max(s.ax, s.bx) / CELL);
    const y0 = Math.floor(Math.min(s.ay, s.by) / CELL), y1 = Math.floor(Math.max(s.ay, s.by) / CELL);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 400) return; // page-spanning frame lines are not members
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) (grid.get(`${x},${y}`) || grid.set(`${x},${y}`, []).get(`${x},${y}`)!).push(s);
  };
  // Short pieces (the dots of dash-dot axis lines), kept to tell an axis from a beam edge.
  const tiny: { ax: number; ay: number; bx: number; by: number }[] = [];
  for (const p of paths) {
    // Members are drawn as strokes or as thin filled outlines (one per side); dashed lines are grids and hidden edges.
    if (p.isDashed || (!p.stroked && !p.filled)) continue;
    // Concrete beams: a closed outline wider than a strip (plot boundary, footing, tank) is not a beam's edge.
    if (opts.extendCollinear && p.closed && p.points.length > 2) {
      const xs = p.points.map((q) => q[0]), ys = p.points.map((q) => q[1]);
      if (Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) > 8) continue;
    }
    const n = p.points.length + (p.closed ? 1 : 0);
    for (let i = 1; i < n; i++) {
      const [ax, ay] = p.points[i - 1], [bx, by] = p.points[i % p.points.length];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 4) { if (opts.extendCollinear && len >= 0.3) tiny.push({ ax, ay, bx, by }); continue; }
      const k = [ax, ay, bx, by].map((v) => v.toFixed(1));
      const key = ax < bx || (ax === bx && ay <= by) ? k.join(",") : [k[2], k[3], k[0], k[1]].join(",");
      put({ ax, ay, bx, by, len, ux: (bx - ax) / len, uy: (by - ay) / len, key, closed: p.closed || p.isRect, w: p.lineWidth });
    }
  }

  // Beam mode: a line with a short dot in line just past either end is a piece of a dash-dot axis line, never a beam edge,
  // however close the next axis is (Rawafid P11: axes 0.90 m apart, 8 pt on paper, were taken for a beam's two edges).
  if (opts.extendCollinear && tiny.length) {
    const T = 20, tg = new Map<string, typeof tiny>();
    for (const q of tiny) { const k = `${Math.floor((q.ax + q.bx) / 2 / T)},${Math.floor((q.ay + q.by) / 2 / T)}`; (tg.get(k) || tg.set(k, []).get(k)!).push(q); }
    const seen = new Set<Seg>();
    for (const list of grid.values()) for (const s of list) {
      if (seen.has(s)) continue;
      seen.add(s);
      const onLine = (x: number, y: number) => Math.abs((x - s.ax) * -s.uy + (y - s.ay) * s.ux) < 0.3;
      const along = (x: number, y: number) => (x - s.ax) * s.ux + (y - s.ay) * s.uy;
      for (const [ex, ey] of [[s.ax, s.ay], [s.bx, s.by]]) {
        if (s.axis) break;
        for (let i = Math.floor(ex / T) - 1; i <= Math.floor(ex / T) + 1 && !s.axis; i++) for (let j = Math.floor(ey / T) - 1; j <= Math.floor(ey / T) + 1 && !s.axis; j++)
          for (const q of tg.get(`${i},${j}`) || []) {
            if (!onLine(q.ax, q.ay) || !onLine(q.bx, q.by)) continue;
            const t1 = along(q.ax, q.ay), t2 = along(q.bx, q.by);
            const lo = Math.min(t1, t2), hi = Math.max(t1, t2);
            if (hi - lo > 3) continue;
            // dash · gap · dot · gap · dash: a clear gap on both sides of the dot and the next dash in line after it. The side
            // of a column square on a beam line touches the line (no gap) and is not a dot.
            const before = hi <= -0.4 && hi >= -4, after = lo >= s.len + 0.4 && lo <= s.len + 4;
            if (!before && !after) continue;
            const from = before ? lo : hi; // the far side of the dot
            const next = [...grid.values()].some((l2) => l2.some((o) => o !== s && Math.abs(o.ux * s.uy - o.uy * s.ux) < 0.01 && onLine(o.ax, o.ay) && onLine(o.bx, o.by) && (() => {
              const u1 = along(o.ax, o.ay), u2 = along(o.bx, o.by);
              return before ? Math.max(u1, u2) <= from - 0.4 && Math.max(u1, u2) >= from - 4 : Math.min(u1, u2) >= from + 0.4 && Math.min(u1, u2) <= from + 4;
            })()));
            if (next) { s.axis = true; break; }
          }
      }
    }
  }

  const out = new Map<string, { labels: number; matched: number; segs: Map<string, number> }>();
  // Beam mode: per label, the edge found and the clear-span edge that may replace it (decided once all labels are read).
  const choices: { key: string; best: Seg; alt: Seg | null; cx: number; cy: number }[] = [];
  for (const { t, key } of labels) {
    const [a, b, c, d, e, f] = t.transform;
    const fs = Math.hypot(c, d) || Math.hypot(a, b) || 1;
    const dl = Math.hypot(a, b) || 1;
    const ux = a / dl, uy = b / dl; // text direction = member direction
    const nx = -uy, ny = ux;
    const w = Math.max(t.width || 0, fs);
    // Centre of the text box.
    const cx = e + ux * w / 2 + nx * fs * 0.35, cy = f + uy * w / 2 + ny * fs * 0.35;
    const rec = out.get(key) || out.set(key, { labels: 0, matched: 0, segs: new Map() }).get(key)!;
    rec.labels++;
    const reach = Math.max(2.5 * fs, 4);
    let best: Seg | null = null, bestD = Infinity;
    const near: { s: Seg; d: number }[] = [];
    const gx0 = Math.floor((cx - reach) / CELL), gx1 = Math.floor((cx + reach) / CELL);
    const gy0 = Math.floor((cy - reach) / CELL), gy1 = Math.floor((cy + reach) / CELL);
    for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) for (const s of grid.get(`${gx},${gy}`) || []) {
      if (s.axis) continue; // a dash-dot axis line
      if (Math.abs(s.ux * uy - s.uy * ux) > 0.12) continue; // not parallel to the text
      if (s.len < 0.8 * w) continue; // a member is longer than its own label
      const px = cx - s.ax, py = cy - s.ay;
      const along = px * s.ux + py * s.uy;
      if (along < -fs || along > s.len + fs) continue;
      const dist = Math.abs(px * -s.uy + py * s.ux);
      if (dist <= reach) near.push({ s, d: dist });
      if (dist <= reach && dist < bestD) { bestD = dist; best = s; }
    }
    // Concrete beams: both edges lie beside the label. An edge drawn as one line through the footings (often the
    // building line) is longer than the beam; the edge broken at the footings is the clear span (see below).
    let alt: Seg | null = null;
    // Beams are two parallel edges: a lone line beside the label (the plot boundary, a grid line) is not one. The nearest
    // line that has a partner edge a beam's width away is taken; with none, the nearest line stays.
    if (opts.extendCollinear && best) {
      // An edge that runs past the label's centre is the beam; a short piece that only ends near it (the line cut around
      // the text, a leader) is not (AlUlyaan P4: row A* and row D took 0.5 m stubs beside «GB1», «GB2»).
      const covers = (s: Seg) => { const t = (cx - s.ax) * s.ux + (cy - s.ay) * s.uy; return t >= 0 && t <= s.len; };
      const partnered = near.filter(({ s }) => hasPartner(grid, s)).sort((x, y) => Number(covers(y.s)) - Number(covers(x.s)) || x.d - y.d)[0];
      if (partnered) best = partnered.s;
    }
    if (opts.extendCollinear && best) {
      const b0 = best;
      const others = near
        .filter(({ s }) => s !== b0 && s.len < b0.len * 0.9 && Math.abs(s.ux * b0.uy - s.uy * b0.ux) < 0.01 && Math.abs((s.w ?? 0) - (b0.w ?? 0)) <= 0.02)
        .filter(({ s }) => { const off = Math.abs((s.ax - b0.ax) * -b0.uy + (s.ay - b0.ay) * b0.ux); return off > 0.5 && off <= Math.max(1.5 * fs, 4); })
        .sort((x, y) => x.d - y.d);
      // Only a genuinely broken edge: its pieces on that line (same pen) cover most of the long edge. A column outline
      // or a footing side beside a beam does not qualify; the nearest candidate that does is taken.
      for (const other of others) {
        if (alt) break;
        const o = other.s;
        let covered = 0, longest = 0;
        const seen = new Set<string>();
        const spans: [number, number][] = [];
        const edgeGap = Math.abs((o.ax - b0.ax) * -b0.uy + (o.ay - b0.ay) * b0.ux); // the beam's drawn width
        const gx0 = Math.floor((Math.min(b0.ax, b0.bx) - 2) / CELL), gx1 = Math.floor((Math.max(b0.ax, b0.bx) + 2) / CELL);
        const gy0 = Math.floor((Math.min(b0.ay, b0.by) - 2) / CELL), gy1 = Math.floor((Math.max(b0.ay, b0.by) + 2) / CELL);
        for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) for (const s of grid.get(`${gx},${gy}`) || []) {
          if (seen.has(s.key) || Math.abs((s.w ?? 0) - (o.w ?? 0)) > 0.02 || Math.abs(s.ux * o.uy - s.uy * o.ux) > 0.01) continue;
          if (Math.abs((s.ax - o.ax) * -o.uy + (s.ay - o.ay) * o.ux) > 0.6) continue;
          seen.add(s.key);
          longest = Math.max(longest, s.len);
          const p = (s.ax - b0.ax) * b0.ux + (s.ay - b0.ay) * b0.uy, q = (s.bx - b0.ax) * b0.ux + (s.by - b0.ay) * b0.uy;
          covered += Math.max(0, Math.min(b0.len, Math.max(p, q)) - Math.max(0, Math.min(p, q)));
          spans.push([Math.min(p, q), Math.max(p, q)]);
        }
        // Broken by footings (gaps several beam widths long), not by the columns a continuous beam passes over.
        spans.sort((x, y) => x[0] - y[0]);
        let widest = 0;
        for (let i = 1; i < spans.length; i++) widest = Math.max(widest, spans[i][0] - spans[i - 1][1]);
        // That line drawn whole somewhere along the beam means the beam is not broken there: keep the long edge.
        if (covered >= 0.5 * b0.len && longest < 0.9 * b0.len && widest >= 3 * edgeGap) alt = o;
      }
    }
    if (best) {
      rec.matched++;
      if (opts.extendCollinear) choices.push({ key, best, alt, cx, cy });
      else rec.segs.set(best.key, best.len);
    }
  }
  // The clear-span edge replaces the found edge only where that edge is far longer than the mark's usual beam (a 26 m
  // building line among 3–6 m spans). A plan whose beams are all drawn whole keeps its long edges.
  if (opts.extendCollinear) {
    const med = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; };
    const usual = new Map<string, number>();
    for (const k of new Set(choices.map((c) => c.key))) usual.set(k, med(choices.filter((c) => c.key === k).map((c) => c.best.len)));
    // One drawn edge can carry two beams: GB1 then GB2 written along one line that runs through a column (AlUlyaan P4,
    // axis A*). Each mark then gets only its own part of the edge, cut at the crossing member (a perpendicular edge that
    // meets the line) between the two labels, or half way between them when no crossing is drawn there.
    const claims = new Map<string, { s: Seg; at: { mark: string; t: number }[] }>();
    for (const c of choices) {
      const s = c.alt && c.best.len > 2.5 * (usual.get(c.key) || Infinity) ? c.alt : c.best;
      const cl = claims.get(s.key) || claims.set(s.key, { s, at: [] }).get(s.key)!;
      cl.at.push({ mark: c.key, t: (c.cx - s.ax) * s.ux + (c.cy - s.ay) * s.uy });
    }
    for (const { s, at } of claims.values()) {
      if (new Set(at.map((a) => a.mark)).size === 1) { out.get(at[0].mark)!.segs.set(s.key, s.len); continue; }
      at.sort((x, y) => x.t - y.t);
      const share = new Map<string, number>();
      let from = 0;
      for (let i = 0; i < at.length; i++) {
        const next = at[i + 1];
        let to = s.len;
        if (next && next.mark !== at[i].mark) to = crossingBetween(grid, s, at[i].t, next.t) ?? (at[i].t + next.t) / 2;
        else if (next) continue; // same mark again: its part goes on
        to = Math.max(from, Math.min(s.len, to));
        share.set(at[i].mark, (share.get(at[i].mark) || 0) + (to - from));
        from = to;
      }
      for (const [mark, len] of share) if (len > 0) out.get(mark)!.segs.set(s.key, len);
    }
  }
  const extra = new Map<string, number>();
  if (opts.extendCollinear) {
    extendAlongLines(grid, out, extra);
    dropSecondEdges(grid, out);
  } else dropTwinLines(grid, out);
  return [...out.entries()]
    .map(([section, r]) => ({ section, labels: r.labels, matched: r.matched, lines: r.segs.size, lengthPt: [...r.segs.values()].reduce((s, v) => s + v, 0), ...(extra.get(section) ? { unlabelled: extra.get(section) } : {}) }))
    .filter((m) => m.matched > 0);
}

/**
 * Where a member crosses the edge `s` between positions `t0` and `t1` along it (a perpendicular edge with an end on the
 * line, or running through it): the crossing nearest the middle of the two, or null when none is drawn there.
 */
function crossingBetween(grid: Map<string, Seg[]>, s: Seg, t0: number, t1: number): number | null {
  const lo = Math.min(t0, t1), hi = Math.max(t0, t1), mid = (lo + hi) / 2;
  let best: number | null = null;
  const seen = new Set<string>();
  for (const list of grid.values()) for (const o of list) {
    if (seen.has(o.key) || Math.abs(o.ux * s.ux + o.uy * s.uy) > 0.1) continue;
    seen.add(o.key);
    // where o's line meets s's line, in s's frame
    const off = (p: [number, number]) => (p[0] - s.ax) * -s.uy + (p[1] - s.ay) * s.ux;
    const da = off([o.ax, o.ay]), db = off([o.bx, o.by]);
    if (Math.min(Math.abs(da), Math.abs(db)) > 3 && Math.sign(da) === Math.sign(db)) continue; // does not reach the line
    const k = Math.abs(da - db) > 1e-9 ? da / (da - db) : 0;
    const x = o.ax + (o.bx - o.ax) * k, y = o.ay + (o.by - o.ay) * k;
    const t = (x - s.ax) * s.ux + (y - s.ay) * s.uy;
    if (t <= lo || t >= hi) continue;
    if (best === null || Math.abs(t - mid) < Math.abs(best - mid)) best = t;
  }
  return best;
}

/**
 * Steel members: a member drawn as two lines a hair apart (its flanges, under 2 pt) is one member. When labels of one
 * section found both lines (Rawafid P13: IPE 220 rafters drawn double on seven rows, counted twice), the shorter of two
 * parallel lines covering 90% of each other is dropped.
 */
function dropTwinLines(grid: Map<string, Seg[]>, out: Map<string, { segs: Map<string, number> }>) {
  const byKey = new Map<string, Seg>();
  for (const list of grid.values()) for (const s of list) byKey.set(s.key, s);
  for (const r of out.values()) {
    const segs = [...r.segs.keys()].map((k) => byKey.get(k)).filter(Boolean).sort((a, b) => b!.len - a!.len) as Seg[];
    const kept: Seg[] = [];
    for (const s of segs) {
      const twin = kept.some((t) => {
        if (Math.abs(t.ux * s.uy - t.uy * s.ux) > 0.01) return false;
        if (Math.abs((s.ax - t.ax) * -t.uy + (s.ay - t.ay) * t.ux) > 2) return false;
        const p = (s.ax - t.ax) * t.ux + (s.ay - t.ay) * t.uy, q = (s.bx - t.ax) * t.ux + (s.by - t.ay) * t.uy;
        const over = Math.max(0, Math.min(t.len, Math.max(p, q)) - Math.max(0, Math.min(p, q)));
        return over >= 0.9 * s.len && over >= 0.9 * Math.min(t.len, s.len);
      });
      if (twin) r.segs.delete(s.key); else kept.push(s);
    }
  }
}

/**
 * One beam, one length: when two labels on the same beam found its two edges (or the extension followed both), the
 * shorter of two partner edges (parallel, 0.8–6 pt apart, overlapping over 30% of the shorter) is dropped. Two beams
 * side by side share a middle line: edges with a line between them are two beams, and both stay.
 */
function dropSecondEdges(grid: Map<string, Seg[]>, out: Map<string, { segs: Map<string, number> }>) {
  const byKey = new Map<string, Seg>();
  for (const list of grid.values()) for (const s of list) byKey.set(s.key, s);
  for (const r of out.values()) {
    const segs = [...r.segs.keys()].map((k) => byKey.get(k)).filter(Boolean).sort((a, b) => b!.len - a!.len) as Seg[];
    const kept: Seg[] = [];
    for (const s of segs) {
      const twin = kept.some((t) => {
        if (Math.abs(t.ux * s.uy - t.uy * s.ux) > 0.01) return false;
        const off = Math.abs((s.ax - t.ax) * -t.uy + (s.ay - t.ay) * t.ux);
        if (off < 0.8 || off > 6) return false;
        const p = (s.ax - t.ax) * t.ux + (s.ay - t.ay) * t.uy, q = (s.bx - t.ax) * t.ux + (s.by - t.ay) * t.uy;
        const over = Math.max(0, Math.min(t.len, Math.max(p, q)) - Math.max(0, Math.min(p, q)));
        // a beam meeting a footing at an angle ends its two edges at different points: 30% overlap is enough
        if (over < 0.3 * s.len) return false;
        // a parallel line between the two edges = two adjacent beams, not one beam's two edges
        const lo = Math.min(0, (s.ax - t.ax) * -t.uy + (s.ay - t.ay) * t.ux), hi = Math.max(0, (s.ax - t.ax) * -t.uy + (s.ay - t.ay) * t.ux);
        const between = [...grid.values()].some((list) => list.some((u) => {
          if (u === s || u === t || Math.abs(u.ux * t.uy - u.uy * t.ux) > 0.01) return false;
          const o = (u.ax - t.ax) * -t.uy + (u.ay - t.ay) * t.ux;
          if (o <= lo + 0.4 || o >= hi - 0.4) return false;
          const p2 = (u.ax - t.ax) * t.ux + (u.ay - t.ay) * t.uy, q2 = (u.bx - t.ax) * t.ux + (u.by - t.ay) * t.uy;
          return Math.max(0, Math.min(t.len, Math.max(p2, q2)) - Math.max(0, Math.min(p2, q2))) >= 0.5 * s.len;
        }));
        return !between;
      });
      if (twin) r.segs.delete(s.key); else kept.push(s);
    }
  }
}

/**
 * One parallel line 0.8–9 pt away, drawn with the same pen, running alongside at least half of `s`: the other edge of
 * a beam drawn as two lines.
 * A long line beside several short beam edges (a building or plot line) has no single partner and does not qualify.
 */
function hasPartner(grid: Map<string, Seg[]>, s: Seg): boolean {
  const CELL = 40;
  const x0 = Math.floor((Math.min(s.ax, s.bx) - 6) / CELL), x1 = Math.floor((Math.max(s.ax, s.bx) + 6) / CELL);
  const y0 = Math.floor((Math.min(s.ay, s.by) - 6) / CELL), y1 = Math.floor((Math.max(s.ay, s.by) + 6) / CELL);
  let along = 0;
  for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) for (const t of grid.get(`${gx},${gy}`) || []) {
    // a beam's two edges are drawn with one pen: a grid dash lying on a beam edge is not that beam
    if (t === s || t.axis || Math.abs(t.ux * s.uy - t.uy * s.ux) > 0.01 || Math.abs((t.w ?? 0) - (s.w ?? 0)) > 0.02) continue;
    const off = Math.abs((t.ax - s.ax) * -s.uy + (t.ay - s.ay) * s.ux);
    if (off < 0.8 || off > 9) continue; // 0.20–0.30 m beams at 1:90–1:100 are 6–9 pt wide
    const p = (t.ax - s.ax) * s.ux + (t.ay - s.ay) * s.uy, q = (t.bx - s.ax) * s.ux + (t.by - s.ay) * s.uy;
    along = Math.max(along, Math.max(0, Math.min(s.len, Math.max(p, q)) - Math.max(0, Math.min(p, q))));
  }
  return along >= 0.5 * s.len;
}

/**
 * Ground and tie beams are labelled on some spans only (a row of six spans between seven footings carries five «TB1»):
 * the drawn edge of each span is a separate line broken at the footings, so a span with no label of its own was lost.
 * Here an unlabelled straight piece lying on the same drawn line as a labelled piece (parallel, within 0.6 pt of it)
 * takes the mark of the nearest labelled piece on that line, when it is drawn with the same pen and the gap between them is
 * no longer than the mark's typical span (a footing between two spans, not the far side of the plan). Outlines (closed
 * shapes: footings, tanks) never count. Pieces already carrying another mark are left to it.
 */
function extendAlongLines(grid: Map<string, Seg[]>, out: Map<string, { segs: Map<string, number> }>, extra: Map<string, number>) {
  const owner = new Map<string, string>();
  const byKey = new Map<string, Seg>();
  for (const list of grid.values()) for (const s of list) byKey.set(s.key, s);
  for (const [mark, r] of out) for (const k of r.segs.keys()) owner.set(k, mark);
  const all = [...byKey.values()].filter((s) => !s.closed && !s.axis);
  const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] || 0; };
  // Each mark's own pen: the stroke width carrying most of its labelled length (a label written over the dashed grid
  // line also finds a grid dash; those thin pieces neither seed nor join the extension).
  const pen = new Map<string, number>();
  const typical = new Map<string, number>();
  for (const [mark, r] of out) {
    const byW = new Map<number, number>();
    for (const k of r.segs.keys()) { const s = byKey.get(k); if (s) byW.set(+(s.w ?? 0).toFixed(2), (byW.get(+(s.w ?? 0).toFixed(2)) || 0) + s.len); }
    const w = [...byW.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0;
    pen.set(mark, w);
    typical.set(mark, median([...r.segs.keys()].map((k) => byKey.get(k)).filter((s) => s && Math.abs((s.w ?? 0) - w) <= 0.02).map((s) => s!.len)));
  }
  // Grow from the labelled pieces, one span at a time, so a long row of mostly unlabelled spans is followed end to end.
  let frontier = [...owner.keys()].filter((k) => Math.abs((byKey.get(k)?.w ?? 0) - (pen.get(owner.get(k)!) ?? 0)) <= 0.02);
  for (let round = 0; round < 12 && frontier.length; round++) {
    const next: string[] = [];
    for (const k of frontier) {
      const a = byKey.get(k);
      const mark = owner.get(k);
      if (!a || !mark) continue;
      const span = typical.get(mark) || a.len;
      for (const b of all) {
        if (owner.has(b.key)) continue;
        // Same pen as the labelled edge: grid lines and dimension lines are drawn thinner (and often as dash pieces).
        if (Math.abs((b.w ?? 0) - (a.w ?? 0)) > 0.02) continue;
        if (Math.abs(a.ux * b.uy - a.uy * b.ux) > 0.01) continue;
        const off = Math.abs((b.ax - a.ax) * -a.uy + (b.ay - a.ay) * a.ux);
        if (off > 0.6) continue;
        if (b.len < 0.15 * span || b.len > 3 * span) continue;
        // b's extent measured along a's line, from a's start
        const p = (b.ax - a.ax) * a.ux + (b.ay - a.ay) * a.uy, q = (b.bx - a.ax) * a.ux + (b.by - a.ay) * a.uy;
        const bLo = Math.min(p, q), bHi = Math.max(p, q);
        const gap = bLo > a.len ? bLo - a.len : bHi < 0 ? -bHi : -1;
        if (gap < 0 || gap > span) continue; // overlapping pieces are the same line drawn twice; far ones belong elsewhere
        // A short piece (an edge broken around a label or a crossing beam) joins only across a small break and only with
        // its own partner edge beside it: across a footing-sized gap a short stroke is a footing side, not a beam.
        if (b.len < 0.4 * span && (gap > 6 || !hasPartner(grid, b))) continue;
        owner.set(b.key, mark);
        out.get(mark)!.segs.set(b.key, b.len);
        extra.set(mark, (extra.get(mark) || 0) + 1);
        next.push(b.key);
      }
    }
    frontier = next;
  }
}
