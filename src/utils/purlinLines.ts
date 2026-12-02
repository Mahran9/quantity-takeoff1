import { PdfPath } from "./pdfVector";

/**
 * Parallel long lines on a roof/framing plan (purlins, girts). A purlin is drawn as a pair of edge lines that run the
 * whole length of the building, repeated at an even pitch from eave to eave. This finds that regular family and counts
 * it, so the quantity comes from the drawing's own geometry and not from the number of times its tag is written.
 */
export interface PurlinLines {
  orientation: "v" | "h";
  /** Lines in the longest evenly spaced family (edge pairs merged). */
  count: number;
  /** Typical spacing between neighbouring lines, in page points. */
  pitchPt: number;
  /** Length one line covers, in page points. */
  coveragePt: number;
}

interface Run { a: number; b: number }

export function findPurlinLines(paths: PdfPath[]): PurlinLines | null {
  let best: PurlinLines | null = null;
  for (const ori of ["v", "h"] as const) {
    const byPos = new Map<number, Run[]>();
    const seen = new Set<string>();
    for (const p of paths) {
      if (p.lineWidth < 0.4 || p.lineWidth > 1.2) continue;
      for (let i = 0; i + 1 < p.points.length; i++) {
        const [ax, ay] = p.points[i], [bx, by] = p.points[i + 1];
        const along = ori === "v" ? [ay, by] : [ax, bx];
        const across = ori === "v" ? [ax, bx] : [ay, by];
        if (Math.abs(across[0] - across[1]) > 0.3 || Math.abs(along[0] - along[1]) < 20) continue;
        const a = Math.min(along[0], along[1]), b = Math.max(along[0], along[1]);
        const pos = Math.round(across[0]);
        const key = `${across[0].toFixed(1)}|${a.toFixed(0)}|${b.toFixed(0)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        (byPos.get(pos) || byPos.set(pos, []).get(pos)!).push({ a, b });
      }
    }
    // Coverage of each position after joining its pieces (one piece per bay is typical).
    const cov = new Map<number, number>();
    for (const [pos, runs] of byPos) {
      runs.sort((x, y) => x.a - y.a);
      let total = 0, cur: Run | null = null;
      for (const r of runs) {
        if (cur && r.a <= cur.b + 1) cur.b = Math.max(cur.b, r.b);
        else { if (cur) total += cur.b - cur.a; cur = { a: r.a, b: r.b }; }
      }
      if (cur) total += cur.b - cur.a;
      cov.set(pos, total);
    }
    const maxCov = Math.max(0, ...cov.values());
    if (maxCov < 200) continue;
    const longPos = [...cov.entries()].filter(([, c]) => c >= 0.85 * maxCov).map(([p]) => p).sort((x, y) => x - y);
    // Edge pairs and doubled strokes (within 8 pt) are one line.
    const centres: number[] = [];
    let group: number[] = [];
    for (const p of longPos) {
      if (group.length && p - group[group.length - 1] > 8) { centres.push(group.reduce((a, v) => a + v, 0) / group.length); group = []; }
      group.push(p);
    }
    if (group.length) centres.push(group.reduce((a, v) => a + v, 0) / group.length);
    if (centres.length < 6) continue;
    const pitches = centres.slice(1).map((c, i) => c - centres[i]);
    const sorted = [...pitches].sort((x, y) => x - y);
    const med = sorted[Math.floor(sorted.length / 2)];
    // Longest run of neighbours whose spacing stays within 20 % of the typical pitch.
    let bestRun = 0, run = 1;
    for (const p of pitches) {
      if (Math.abs(p - med) <= 0.2 * med) run++;
      else { bestRun = Math.max(bestRun, run); run = 1; }
    }
    bestRun = Math.max(bestRun, run);
    if (bestRun >= 6 && (!best || bestRun > best.count)) best = { orientation: ori, count: bestRun, pitchPt: Math.round(med * 10) / 10, coveragePt: Math.round(maxCov) };
  }
  return best;
}

/** kg/m of a cold-formed Z/C purlin from its tag «ZZ200-2-20-60» = depth, thickness, lip, flange (mm). */
export function purlinKgPerMetre(tag: string): number | null {
  const m = /^ZZ?\s?(\d{2,3})-(\d(?:\.\d+)?)-(\d{1,3})-(\d{2,3})$/i.exec(tag.trim());
  if (!m) return null;
  const [d, t, lip, flange] = [+m[1], +m[2], +m[3], +m[4]];
  return Math.round(((d + 2 * flange + 2 * lip) * t * 7.85) / 1000 * 100) / 100;
}

/**
 * The regular family of parallel lines on a framing plan (purlins), measured whatever the drawing scale: a purlin may be
 * one stroke or an edge pair a fraction of a point apart (a tube at 1:600), and the pitch may be only a few points.
 * Edge pairs are merged at the distance that leaves the longest evenly spaced run; the total is the drawn length of
 * every line in that run (lines of a stepped roof are shorter and are measured as drawn).
 */
export interface ParallelFamily {
  orientation: "v" | "h";
  count: number;
  pitchPt: number;
  /** Sum of the drawn length of the family's lines, points. */
  totalPt: number;
  /** Longest single line, points. */
  coveragePt: number;
}

export function findParallelFamily(all: PdfPath[]): ParallelFamily | null {
  // One member type is drawn in one colour and style: look for the family inside each group, so grids, rafters and
  // bracing of other colours do not break the regular spacing.
  const groups = new Map<string, PdfPath[]>();
  for (const p of all) { const k = `${p.color}|${p.stroked ? "s" : "f"}`; (groups.get(k) || groups.set(k, []).get(k)!).push(p); }
  let best: ParallelFamily | null = null;
  for (const paths of groups.values()) for (const ori of ["v", "h"] as const) {
    const byPos = new Map<number, Run[]>();
    const seen = new Set<string>();
    for (const p of paths) {
      if (p.isDashed) continue;
      // A thin filled bar (often exported as two triangles) is one line along its box; its long edge is a diagonal.
      const segs: number[][][] = [];
      if (p.filled && !p.stroked) {
        const xs = p.points.map((q) => q[0]), ys = p.points.map((q) => q[1]);
        const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
        if (ori === "h" && y1 - y0 <= 1 && x1 - x0 >= 20) segs.push([[x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]]);
        else if (ori === "v" && x1 - x0 <= 1 && y1 - y0 >= 20) segs.push([[(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]]);
        else for (let i = 0; i + 1 < p.points.length; i++) segs.push([p.points[i], p.points[i + 1]]);
      } else for (let i = 0; i + 1 < p.points.length; i++) segs.push([p.points[i], p.points[i + 1]]);
      for (const [[ax, ay], [bx, by]] of segs) {
        const along = ori === "v" ? [ay, by] : [ax, bx];
        const across = ori === "v" ? [ax, bx] : [ay, by];
        if (Math.abs(across[0] - across[1]) > 0.1 || Math.abs(along[0] - along[1]) < 20) continue;
        const a = Math.min(along[0], along[1]), b = Math.max(along[0], along[1]);
        const pos = Math.round(across[0] * 20) / 20;
        const key = `${pos}|${a.toFixed(1)}|${b.toFixed(1)}`;
        if (seen.has(key)) continue; // a there-and-back outline is one line
        seen.add(key);
        (byPos.get(pos) || byPos.set(pos, []).get(pos)!).push({ a, b });
      }
    }
    const cov = new Map<number, number>();
    for (const [pos, runs] of byPos) {
      runs.sort((x, y) => x.a - y.a);
      let total = 0, cur: Run | null = null;
      for (const r of runs) {
        if (cur && r.a <= cur.b + 1) cur.b = Math.max(cur.b, r.b);
        else { if (cur) total += cur.b - cur.a; cur = { a: r.a, b: r.b }; }
      }
      if (cur) total += cur.b - cur.a;
      cov.set(pos, total);
    }
    const positions = [...cov.keys()].sort((x, y) => x - y);
    if (positions.length < 12) continue;
    for (const merge of [0.6, 1.5, 3, 6]) {
      // Merge edge pairs / doubled strokes; a merged line keeps the longer coverage.
      const lines: { c: number; len: number }[] = [];
      let grp: number[] = [];
      const flush = () => { if (grp.length) lines.push({ c: grp.reduce((s, v) => s + v, 0) / grp.length, len: Math.max(...grp.map((g) => cov.get(g)!)) }); grp = []; };
      for (const p of positions) { if (grp.length && p - grp[grp.length - 1] > merge) flush(); grp.push(p); }
      flush();
      if (lines.length < 12) continue;
      const pitches = lines.slice(1).map((l, i) => l.c - lines[i].c);
      const med = [...pitches].sort((x, y) => x - y)[Math.floor(pitches.length / 2)];
      if (med <= 2.5 * merge) continue; // the merge distance swallowed the pitch itself
      // Purlins restart at every frame (the gap beside a rafter differs), so the family is every line that has a
      // neighbour at the typical pitch, provided most gaps are that pitch.
      const at = (i: number) => Math.abs(pitches[i] - med) <= 0.2 * med;
      if (pitches.filter((_, i) => at(i)).length < 0.6 * pitches.length) continue;
      const run = lines.filter((_, i) => (i > 0 && at(i - 1)) || (i < pitches.length && at(i)));
      if (run.length < 12) continue;
      const totalPt = run.reduce((t, l) => t + l.len, 0);
      if (!best || run.length > best.count)
        best = { orientation: ori, count: run.length, pitchPt: Math.round(med * 100) / 100, totalPt: Math.round(totalPt), coveragePt: Math.round(Math.max(...run.map((l) => l.len))) };
    }
  }
  return best;
}
