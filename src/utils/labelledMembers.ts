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

interface Seg { ax: number; ay: number; bx: number; by: number; len: number; ux: number; uy: number; key: string }

export function findLabelledMembers(paths: PdfPath[], texts: LabelText[], keyOf: (raw: string) => string | null = sectionKey): LabelledMember[] {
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
  for (const p of paths) {
    // Members are drawn as strokes or as thin filled outlines (one per side); dashed lines are grids and hidden edges.
    if (p.isDashed || (!p.stroked && !p.filled)) continue;
    const n = p.points.length + (p.closed ? 1 : 0);
    for (let i = 1; i < n; i++) {
      const [ax, ay] = p.points[i - 1], [bx, by] = p.points[i % p.points.length];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 4) continue;
      const k = [ax, ay, bx, by].map((v) => v.toFixed(1));
      const key = ax < bx || (ax === bx && ay <= by) ? k.join(",") : [k[2], k[3], k[0], k[1]].join(",");
      put({ ax, ay, bx, by, len, ux: (bx - ax) / len, uy: (by - ay) / len, key });
    }
  }

  const out = new Map<string, { labels: number; matched: number; segs: Map<string, number> }>();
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
    const gx0 = Math.floor((cx - reach) / CELL), gx1 = Math.floor((cx + reach) / CELL);
    const gy0 = Math.floor((cy - reach) / CELL), gy1 = Math.floor((cy + reach) / CELL);
    for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) for (const s of grid.get(`${gx},${gy}`) || []) {
      if (Math.abs(s.ux * uy - s.uy * ux) > 0.12) continue; // not parallel to the text
      if (s.len < 0.8 * w) continue; // a member is longer than its own label
      const px = cx - s.ax, py = cy - s.ay;
      const along = px * s.ux + py * s.uy;
      if (along < -fs || along > s.len + fs) continue;
      const dist = Math.abs(px * -s.uy + py * s.ux);
      if (dist <= reach && dist < bestD) { bestD = dist; best = s; }
    }
    if (best) { rec.matched++; rec.segs.set(best.key, best.len); }
  }
  return [...out.entries()]
    .map(([section, r]) => ({ section, labels: r.labels, matched: r.matched, lines: r.segs.size, lengthPt: [...r.segs.values()].reduce((s, v) => s + v, 0) }))
    .filter((m) => m.matched > 0);
}
