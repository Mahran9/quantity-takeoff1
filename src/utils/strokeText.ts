import type { PdfPath } from "./pdfVector";

/**
 * Text drawn as lines (CAD single-stroke "SHX" fonts exported to PDF): there is no text layer, but every copy of a
 * character is the very same set of strokes. This reader groups the short strokes into characters, groups identical
 * character shapes, has each distinct shape read ONCE (the caller's `label`, e.g. tesseract in single-character mode on
 * a clean drawing of it), and gives that reading to every copy. Then characters on one baseline are joined into words.
 * Page OCR misreads the same label differently in different places; here a mark reads the same everywhere it is drawn.
 */

type Box = [number, number, number, number];
export interface StrokeGlyph { box: Box; paths: PdfPath[]; key: string }
export interface StrokeWord { text: string; box: Box; height: number; /** Indexes of its glyphs, left to right. */ members: number[] }

const W = (b: Box) => b[2] - b[0];
const Hh = (b: Box) => b[3] - b[1];

/** Strokes small enough to be part of a character: at most `maxSize` points across (default ~ 3.5 mm on paper). */
/** Largest letter stroke, in points: ~5 mm on paper (schedule marks are written larger than notes: AlUlyaan F1 ≈ 4.3 mm). */
export const MAX_GLYPH_PT = 14;
export function textStrokes(paths: PdfPath[], maxSize = MAX_GLYPH_PT): PdfPath[] {
  return paths.filter((p) => p.stroked && !p.filled && p.points.length >= 2 && Math.max(W(p.bbox), Hh(p.bbox)) <= maxSize);
}

/** Strokes that touch or cross belong to one character (a gap of `tol` points still joins: pen lifts inside a glyph). */
export function groupGlyphs(strokes: PdfPath[], tol = 0.25): StrokeGlyph[] {
  const n = strokes.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  // Grid buckets keep this linear on pages with 20 000 strokes.
  const cell = 6;
  const grid = new Map<string, number[]>();
  strokes.forEach((s, i) => {
    for (let gx = Math.floor((s.bbox[0] - tol) / cell); gx <= Math.floor((s.bbox[2] + tol) / cell); gx++)
      for (let gy = Math.floor((s.bbox[1] - tol) / cell); gy <= Math.floor((s.bbox[3] + tol) / cell); gy++) {
        const k = `${gx},${gy}`;
        const list = grid.get(k) || grid.set(k, []).get(k)!;
        for (const j of list) {
          const a = s.bbox, b = strokes[j].bbox;
          if (a[0] - tol <= b[2] && b[0] - tol <= a[2] && a[1] - tol <= b[3] && b[1] - tol <= a[3] && touches(s, strokes[j], tol)) parent[find(i)] = find(j);
        }
        list.push(i);
      }
  });
  const groups = new Map<number, PdfPath[]>();
  strokes.forEach((s, i) => { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)!).push(s); });
  return [...groups.values()].map((paths) => {
    const box: Box = [Math.min(...paths.map((p) => p.bbox[0])), Math.min(...paths.map((p) => p.bbox[1])), Math.max(...paths.map((p) => p.bbox[2])), Math.max(...paths.map((p) => p.bbox[3]))];
    return { box, paths, key: shapeKey(paths, box) };
  });
}

/** Two strokes touch when some vertex of one lies within `tol` of a segment of the other. */
function touches(a: PdfPath, b: PdfPath, tol: number): boolean {
  const near = (p: PdfPath, q: PdfPath) => p.points.some(([x, y]) => {
    for (let k = 1; k < q.points.length; k++) if (segDist(x, y, q.points[k - 1], q.points[k]) <= tol) return true;
    return q.points.length === 1 && Math.hypot(x - q.points[0][0], y - q.points[0][1]) <= tol;
  });
  return near(a, b) || near(b, a) || crosses(a, b);
}
function segDist(x: number, y: number, [ax, ay]: [number, number], [bx, by]: [number, number]) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}
function crosses(a: PdfPath, b: PdfPath) {
  const s = (p: [number, number], q: [number, number], r: [number, number]) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  for (let i = 1; i < a.points.length; i++) for (let j = 1; j < b.points.length; j++) {
    const p1 = a.points[i - 1], p2 = a.points[i], q1 = b.points[j - 1], q2 = b.points[j];
    if (s(p1, p2, q1) * s(p1, p2, q2) < 0 && s(q1, q2, p1) * s(q1, q2, p2) < 0) return true;
  }
  return false;
}

/**
 * Shape fingerprint: the cells of a small grid the glyph's strokes pass through, with its size. Copies of one character
 * give the same grid whatever order its strokes were written in or how a stroke was split.
 */
export function shapeKey(paths: PdfPath[], box: Box): string {
  const GX = 8, GY = 12;
  const w = Math.max(W(box), 1e-6), h = Math.max(Hh(box), 1e-6);
  const s = Math.max(w, h); // square cells: a thin glyph (1, I) keeps its proportions
  const cells = new Set<number>();
  for (const p of paths)
    for (let k = 0; k < Math.max(1, p.points.length - 1); k++) {
      const a = p.points[k], b = p.points[Math.min(k + 1, p.points.length - 1)];
      const steps = Math.max(1, Math.ceil((Math.hypot(b[0] - a[0], b[1] - a[1]) / s) * 24));
      for (let t = 0; t <= steps; t++) {
        const x = a[0] + ((b[0] - a[0]) * t) / steps, y = a[1] + ((b[1] - a[1]) * t) / steps;
        // The small offset keeps a point lying on a cell edge in one cell for every copy (rounding differs by position).
        const cx = Math.min(GX - 1, Math.floor(((x - box[0]) / s) * GX + 1e-6)), cy = Math.min(GY - 1, Math.floor(((y - box[1]) / s) * GY + 1e-6));
        cells.add(cy * GX + cx);
      }
    }
  return `${Math.round(w * 2)}x${Math.round(h * 2)}|${[...cells].sort((a, b) => a - b).join(",")}`;
}

/**
 * Characters on one line (same height, bottoms aligned, small gaps) joined into words, left to right in PDF space.
 * Text written along y (dimension numbers turned 90°) is joined bottom to top. `text` is each glyph's reading.
 */
export function joinWords(glyphs: { box: Box; text: string }[]): StrokeWord[] {
  const out: StrokeWord[] = [];
  const used = new Set<number>();
  const idx = glyphs.map((g, i) => i).sort((a, b) => glyphs[a].box[0] - glyphs[b].box[0]);
  for (const i of idx) {
    if (used.has(i)) continue;
    used.add(i);
    const g = glyphs[i];
    const h = Math.max(Hh(g.box), W(g.box) * 0.8, 0.5);
    let text = g.text, box: Box = [...g.box];
    const members = [i];
    for (;;) {
      let best = -1, bd = Infinity;
      for (const j of idx) {
        if (used.has(j)) continue;
        const o = glyphs[j].box;
        const gap = o[0] - box[2];
        if (gap < -0.15 * h || gap > 0.75 * h) continue;
        if (Math.abs(o[1] - box[1]) > 0.3 * h && Math.abs(o[3] - box[3]) > 0.3 * h) continue; // bottom or top on the line
        if (Hh(o) > 1.6 * h) continue;
        if (gap < bd) { bd = gap; best = j; }
      }
      if (best < 0) break;
      used.add(best);
      members.push(best);
      const o = glyphs[best].box;
      text += (bd > 0.45 * h ? " " : "") + glyphs[best].text;
      box = [Math.min(box[0], o[0]), Math.min(box[1], o[1]), Math.max(box[2], o[2]), Math.max(box[3], o[3])];
    }
    out.push({ text, box, height: h, members });
  }
  return out;
}

/**
 * A dashed axis line exported as separate short strokes: each dash is a single straight "glyph" with a dash of the same
 * length on the same line, a few dash lengths away. Next to a mark it joined the word («|F2», AlUlyaan P3 A3) and the
 * mark was lost. A letter (I, l, |) does not repeat in line at that spacing. Dashes are left out before words are built.
 */
/**
 * The same dashes taken out stroke by stroke, before strokes are joined into characters: a dash that touches a letter
 * would otherwise be joined to it («GB1» with an axis dash across the 1 read «GBt», AlUlyaan P4 column 3).
 */
export function dropDashStrokes(strokes: PdfPath[]): PdfPath[] {
  const kept = new Set(dropDashes(strokes.map((p) => ({ box: p.bbox as Box, paths: [p], key: "" }))).map((g) => g.paths[0]));
  return strokes.filter((p) => kept.has(p));
}

export function dropDashes(glyphs: StrokeGlyph[]): StrokeGlyph[] {
  const seg = (g: StrokeGlyph) => {
    if (g.paths.length !== 1 || g.paths[0].points.length !== 2) return null;
    const [[ax, ay], [bx, by]] = g.paths[0].points;
    const len = Math.hypot(bx - ax, by - ay);
    return len >= 1.5 ? { ax, ay, ux: (bx - ax) / len, uy: (by - ay) / len, len, cx: (ax + bx) / 2, cy: (ay + by) / 2 } : null;
  };
  const segs = glyphs.map(seg);
  const cell = 20;
  const grid = new Map<string, number[]>();
  segs.forEach((s, i) => { if (s) { const k = `${Math.floor(s.cx / cell)},${Math.floor(s.cy / cell)}`; (grid.get(k) || grid.set(k, []).get(k)!).push(i); } });
  const dash = new Set<number>();
  segs.forEach((s, i) => {
    if (!s) return;
    const reach = 4 * s.len;
    for (let gx = Math.floor((s.cx - reach) / cell); gx <= Math.floor((s.cx + reach) / cell); gx++)
      for (let gy = Math.floor((s.cy - reach) / cell); gy <= Math.floor((s.cy + reach) / cell); gy++)
        for (const j of grid.get(`${gx},${gy}`) || []) {
          const o = segs[j];
          if (j === i || !o || Math.abs(o.len / s.len - 1) > 0.2 || Math.abs(s.ux * o.uy - s.uy * o.ux) > 0.02) continue;
          const dx = o.cx - s.cx, dy = o.cy - s.cy;
          const across = Math.abs(dx * -s.uy + dy * s.ux), along = Math.abs(dx * s.ux + dy * s.uy);
          if (across < 0.3 && along > 1.2 * s.len && along <= reach) { dash.add(i); dash.add(j); }
        }
  });
  return glyphs.filter((_, i) => !dash.has(i));
}

/**
 * Hatching is drawn with the same short straight strokes as letters: a diagonal single-line "glyph" with an identical
 * copy right beside it (a parallel family) is hatching, not a "/" or "\", and is left out so it does not stick to a mark.
 */
export function dropHatch(glyphs: StrokeGlyph[]): StrokeGlyph[] {
  const straight = (g: StrokeGlyph) => g.paths.length === 1 && g.paths[0].points.length === 2;
  const diagonal = (g: StrokeGlyph) => {
    const [[ax, ay], [bx, by]] = g.paths[0].points;
    const a = (Math.atan2(Math.abs(by - ay), Math.abs(bx - ax)) * 180) / Math.PI;
    return a > 15 && a < 75;
  };
  const cand = glyphs.filter((g) => straight(g) && diagonal(g));
  const byKey = new Map<string, StrokeGlyph[]>();
  for (const g of cand) (byKey.get(g.key) || byKey.set(g.key, []).get(g.key)!).push(g);
  const hatch = new Set<StrokeGlyph>();
  for (const list of byKey.values()) {
    if (list.length < 3) continue;
    for (const g of list) {
      const s = Math.max(W(g.box), Hh(g.box));
      if (list.some((o) => o !== g && Math.hypot(o.box[0] - g.box[0], o.box[1] - g.box[1]) <= 1.5 * s)) hatch.add(g);
    }
  }
  return glyphs.filter((g) => !hatch.has(g));
}

/**
 * A mark is letters then its number (C2, B12, GB1A, F10): in the number part, letters OCR confuses with digits are
 * digits ("CZ" → C2, "FlO" → F10, "BS" → B5). Hatch remnants (\ / |) around it are dropped. Other words are unchanged.
 */
export function normalizeMarkToken(t: string): string {
  const s = t.replace(/^[\\/|]+|[\\/|]+$/g, "");
  const m = /^([A-Z]{1,3})([0-9ZSOIl]{1,2})([A-E]?)(\*?)$/.exec(s);
  if (!m) return s;
  // Only when the tail holds a real digit, or is one letter after a one/two-letter prefix (C + Z): "TO", "IS" stay words.
  if (!/[\dIl]/.test(m[2]) && !(m[2].length === 1 && /[ZS]/.test(m[2]) && m[1].length <= 2 && /^[CFBWDGT]/.test(m[1]))) return s;
  const map: Record<string, string> = { Z: "2", S: "5", O: "0", I: "1", l: "1" };
  return m[1] + m[2].replace(/[ZSOIl]/g, (c) => map[c]) + m[3] + m[4];
}

/** A word reader: one clean drawing of the word's strokes, returned as text with tesseract-like confidence (0–100). */
export type ReadWordImage = (word: StrokeWord, glyphs: StrokeGlyph[]) => Promise<{ text: string; confidence: number }>;

/**
 * Reads text drawn as strokes on a page: paths in the page as displayed (y down). Each distinct word shape is read once;
 * every copy of it gets that reading. Returns words with boxes in the same space.
 */
export async function readStrokeText(
  paths: PdfPath[],
  readWord: ReadWordImage,
  minConfidence = 60,
  /** Time (ms since epoch) after which no more words are read: what was read so far is kept (upload never hangs). */
  deadline = Infinity,
  /** A second reader limited to mark characters (A–Z, 0–9, *, .): tried on short words the first reader was unsure of. */
  rereadMark?: ReadWordImage
): Promise<{ text: string; box: Box; height: number; copies: number }[]> {
  const glyphs = dropDashes(dropHatch(groupGlyphs(dropDashStrokes(textStrokes(paths)))));
  const words = joinWords(glyphs.map((g) => ({ box: g.box, text: "" })));
  const bySig = new Map<string, StrokeWord[]>();
  for (const w of words) {
    if (Hh(w.box) < 0.8 || W(w.box) > 40 * Math.max(Hh(w.box), 1)) continue;
    const sig = w.members.map((m) => glyphs[m].key).join("+");
    (bySig.get(sig) || bySig.set(sig, []).get(sig)!).push(w);
  }
  const out: { text: string; box: Box; height: number; copies: number }[] = [];
  // Short words drawn many times first (dimension numbers, marks): when time runs out these are already read.
  const order = [...bySig.values()].sort((a, b) => {
    const pa = a[0].members.length >= 2 && a[0].members.length <= 6 ? 0 : 1, pb = b[0].members.length >= 2 && b[0].members.length <= 6 ? 0 : 1;
    return pa - pb || b.length - a.length;
  });
  const accepted: { list: StrokeWord[]; raw: string }[] = [];
  const weak: { list: StrokeWord[]; raw: string }[] = [];
  const markTry: { list: StrokeWord[]; raw: string }[] = [];
  for (const list of order) {
    if (Date.now() > deadline) break;
    const r = await readWord(list[0], glyphs);
    if (r.confidence >= minConfidence) accepted.push({ list, raw: r.text.trim() });
    else {
      // A short word the general reader was unsure of may be a mark with a sign it does not expect («F2*» read «Fox» at 39,
      // AlUlyaan P10). Read again with the mark alphabet only. That reader gives no usable confidence (0 for a right «F2*»),
      // so its reading is checked against the letter shapes below before it is kept.
      const n = list[0].members.length;
      if (rereadMark && n >= 2 && n <= 5 && Date.now() <= deadline) {
        const m = await rereadMark(list[0], glyphs);
        const t = m.text.trim().replace(/\s+/g, "");
        if (/^[A-Z]{1,3}\d{1,3}[A-Z]?\*?$/.test(t) && t.length === n) { markTry.push({ list, raw: t }); continue; }
      }
      if (r.confidence >= 30) weak.push({ list, raw: r.text.trim() });
    }
  }
  // A copy drawn a little differently (a stroke end off by a hair) is read on its own and may come back unsure: «F2» at 46
  // where its neighbours read «F2» at 90 (AlUlyaan P3 A3, A4). An unsure reading is kept only when the very same word —
  // same text, same number of letters, same letter height within 15% — was read surely elsewhere on the page.
  const sure = accepted.map((a) => ({ text: a.raw, n: a.list[0].members.length, h: a.list[0].height }));
  for (const w of weak) {
    const n = w.list[0].members.length, h = w.list[0].height;
    if (w.raw && sure.some((s) => s.text === w.raw && s.n === n && Math.abs(s.h / h - 1) <= 0.15)) accepted.push(w);
  }
  // One letter shape is one character wherever it is drawn. The reader sometimes takes a "3" of this font for a "5" in one
  // word (AlUlyaan: 2.30 → 2.50, GB3 → GB5) and reads it right in others: each shape gets the character most of its
  // words gave it (one vote per distinct word), and the words are spelled again from their shapes. Ties keep the reading.
  // Copies of one character can differ by a cell at the edge of the shape grid: keys of one size sharing 90% of their
  // cells are one shape (copies differ by a cell or two; E and F, C and O share 70–80%, a 3 and a 5 about half).
  const spelled = (a: { list: StrokeWord[]; raw: string }) => a.raw.replace(/\s+/g, "").length === a.list[0].members.length;
  const shapeOf = new Map<string, string>();
  const reps: { key: string; size: string; cells: Set<string> }[] = [];
  const shape = (key: string) => {
    let s = shapeOf.get(key);
    if (s) return s;
    const [size, list = ""] = key.split("|");
    const cells = new Set(list.split(","));
    // The cells are measured on the glyph's own box, so one font at two sizes (a schedule's small «3» and a plan's large
    // «3») gives the same cells: shapes of the same proportions (within 20%) are compared across sizes. The many sure
    // readings of a plan then correct a schedule's lone misread (AlUlyaan P10: «GB3» read «GB5»).
    const ratio = (sz: string) => { const [w, h] = sz.split("x").map(Number); return w / Math.max(h, 1); };
    const near = (a: string, b: string) => a === b || Math.abs(ratio(a) / Math.max(ratio(b), 1e-6) - 1) <= 0.2;
    const same = reps.find((r) => near(r.size, size) && [...cells].filter((c) => r.cells.has(c)).length / new Set([...cells, ...r.cells]).size >= 0.9);
    s = same ? same.key : key;
    if (!same) reps.push({ key, size, cells });
    shapeOf.set(key, s);
    return s;
  };
  const votes = new Map<string, Map<string, number>>();
  for (const a of accepted) {
    if (!spelled(a)) continue;
    const chars = [...a.raw.replace(/\s+/g, "")];
    a.list[0].members.forEach((m, i) => {
      const k = shape(glyphs[m].key);
      const v = votes.get(k) || votes.set(k, new Map()).get(k)!;
      v.set(chars[i], (v.get(chars[i]) || 0) + 1);
    });
  }
  // A mark-only reading is kept when every letter agrees with what its shape was read as surely, twice or more, elsewhere on
  // the page, and the only shape never read before is the «*» sign: two independent readings of the same strokes agree.
  const sureMarks = new Set(accepted.flatMap((a) => a.raw.split(/\s+/)));
  for (const a of markTry) {
    const chars = [...a.raw];
    // Votes of the shape, or of the closest shape read surely (same size, 80% of cells): a copy drawn slightly off (the F of
    // «F2*» beside the F of «F2») still finds its letter. Only agreement is checked here, so near shapes (E/F) cannot
    // change a reading: the second reader must have read the same letter.
    const near = (key: string) => {
      const own = votes.get(shape(key));
      if (own) return own;
      const [size, list = ""] = key.split("|");
      const cells = new Set(list.split(","));
      let best: Map<string, number> | undefined, bestJ = 0.8;
      for (const r of reps) {
        const v = votes.get(r.key);
        if (!v || r.size !== size) continue;
        const j = [...cells].filter((c) => r.cells.has(c)).length / new Set([...cells, ...r.cells]).size;
        if (j >= bestJ) { bestJ = j; best = v; }
      }
      return best;
    };
    const ok = a.list[0].members.every((m, i) => {
      const v = near(glyphs[m].key);
      if (!v) return chars[i] === "*";
      const [best, n] = [...v.entries()].sort((x, y) => y[1] - x[1])[0];
      // The «*» sign only must not be read as something else; a letter or digit must be confirmed by two sure readings at
      // least (one stray reading of a shape — «A» once — is not a confirmation).
      if (chars[i] === "*") return best === "*";
      // A starred variant (F2*) of a mark read surely on this page (F2) needs its letters to agree only once each.
      return best === chars[i] && (n >= 2 || (a.raw.endsWith("*") && sureMarks.has(a.raw.slice(0, -1))));
    });
    if (ok && a.list[0].members.some((m) => near(glyphs[m].key))) accepted.push(a);
  }
  const charOf = (key: string, own: string) => {
    const v = votes.get(shape(key));
    if (!v) return own;
    const best = [...v.entries()].sort((x, y) => y[1] - x[1]);
    return best[0][1] > (v.get(own) || 0) ? best[0][0] : own;
  };
  for (const a of accepted) {
    let raw = a.raw;
    if (spelled(a)) {
      let i = 0;
      raw = [...a.raw].map((ch) => (/\s/.test(ch) ? ch : charOf(glyphs[a.list[0].members[i++]].key, ch))).join("");
    }
    const text = raw.split(/\s+/).map(normalizeMarkToken).filter(Boolean).join(" ");
    if (!text) continue;
    for (const w of a.list) out.push({ text, box: w.box, height: w.height, copies: a.list.length });
  }
  return out;
}

/** Draws a word's strokes into a 2D context, scaled so its letters are `px` pixels tall, with `pad` pixels around. */
export function drawWord(ctx: { beginPath(): void; moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; stroke(): void }, word: StrokeWord, glyphs: StrokeGlyph[], px: number, pad: number) {
  const s = px / Math.max(word.height, 0.5);
  for (const m of word.members)
    for (const q of glyphs[m].paths) {
      ctx.beginPath();
      q.points.forEach(([x, y], i) => { const u = pad + (x - word.box[0]) * s, v = pad + (y - word.box[1]) * s; if (i) ctx.lineTo(u, v); else ctx.moveTo(u, v); });
      ctx.stroke();
    }
  return { width: Math.ceil(W(word.box) * s + 2 * pad), height: Math.ceil(Hh(word.box) * s + 2 * pad) };
}

/**
 * Dimension numbers read from strokes, placed as the scale reader expects (PDF user space, baseline start), so a sheet
 * whose text is drawn as lines gets its scale from its own dimension lines like a sheet with real text.
 * `toPdf` maps a point of the displayed page back to PDF space; on a page turned 90° or 270° text that reads
 * across the screen runs along the PDF's y axis.
 */
export function placedFromStrokeWords(
  words: { text: string; box: Box; height: number }[],
  toPdf: (x: number, y: number) => [number, number],
  pageRotate = 0,
  parse: (texts: string[]) => number[]
): { v: number; x: number; y: number; vertical: boolean; size: number }[] {
  const turned = ((pageRotate % 180) + 180) % 180 === 90;
  const out: { v: number; x: number; y: number; vertical: boolean; size: number }[] = [];
  for (const w of words) {
    if (!/^\d{1,3}(?:[.,]\d{1,3})?$/.test(w.text)) continue;
    const [v] = parse([w.text]);
    if (!(v >= 0.2)) continue;
    const [x, y] = toPdf(w.box[0], w.box[3]);
    out.push({ v, x, y, vertical: turned, size: w.height });
  }
  return out;
}
