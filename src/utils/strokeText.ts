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
export function textStrokes(paths: PdfPath[], maxSize = 10): PdfPath[] {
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
  deadline = Infinity
): Promise<{ text: string; box: Box; height: number; copies: number }[]> {
  const glyphs = dropHatch(groupGlyphs(textStrokes(paths)));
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
  for (const list of order) {
    if (Date.now() > deadline) break;
    const r = await readWord(list[0], glyphs);
    if (!(r.confidence >= minConfidence)) continue;
    const text = r.text.trim().split(/\s+/).map(normalizeMarkToken).filter(Boolean).join(" ");
    if (!text) continue;
    for (const w of list) out.push({ text, box: w.box, height: w.height, copies: list.length });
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
