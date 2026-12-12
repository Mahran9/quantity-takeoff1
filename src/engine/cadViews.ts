/**
 * Views of a CAD file. One DWG often holds several sheets side by side in model space: plans, elevations, sections,
 * details, schedules (Al-Jabran arch.dwg: a dozen). A layer's total length then adds the walls of every view — the
 * plan, the section through it, the detail at 1:20 — and is not a quantity. This finds the separate views (groups of
 * drawn things with empty space between them) and, for each layer and each block name, how many views it is drawn in.
 */

type Pt = { x: number; y: number };
type Ent = { type?: string; layer?: string; name?: string; vertices?: Pt[]; start?: Pt; end?: Pt; startPoint?: Pt; endPoint?: Pt; center?: Pt; radius?: number; position?: Pt; insertionPoint?: Pt };

function boxOf(e: Ent): [number, number, number, number] | null {
  const pts: Pt[] = e.vertices?.length ? e.vertices
    : e.start && e.end ? [e.start, e.end]
    : e.startPoint && e.endPoint ? [e.startPoint, e.endPoint]
    : e.center ? [{ x: e.center.x - (e.radius || 0), y: e.center.y - (e.radius || 0) }, { x: e.center.x + (e.radius || 0), y: e.center.y + (e.radius || 0) }]
    : e.position ? [e.position] : e.insertionPoint ? [e.insertionPoint] : [];
  const ok = pts.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!ok.length) return null;
  const xs = ok.map((p) => p.x), ys = ok.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export interface CadViews {
  /** Separate views with enough drawn in them to be a drawing (not a stray note). */
  count: number;
  /** Views each layer is drawn in. */
  layerViews: Map<string, number>;
  /** Views each block name is inserted in. */
  blockViews: Map<string, number>;
}

/** Views from the entities: occupied cells of a 160-cell grid over the drawing, joined when they touch. */
export function cadViews(entities: Ent[]): CadViews {
  const boxes = entities.map(boxOf);
  const all = boxes.filter(Boolean) as [number, number, number, number][];
  const empty = { count: 1, layerViews: new Map<string, number>(), blockViews: new Map<string, number>() };
  if (all.length < 50) return empty;
  // The spread of most of the drawing (2nd–98th percentile), so one far stray point does not shrink the cells.
  const q = (v: number[], f: number) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(f * s.length))]; };
  const x0 = q(all.map((b) => b[0]), 0.02), x1 = q(all.map((b) => b[2]), 0.98), y0 = q(all.map((b) => b[1]), 0.02), y1 = q(all.map((b) => b[3]), 0.98);
  const cell = Math.max(x1 - x0, y1 - y0) / 160;
  if (!(cell > 0)) return empty;
  const key = (i: number, j: number) => `${i},${j}`;
  const occ = new Map<string, number>();
  const cellsOf = (b: [number, number, number, number]) => {
    const i0 = Math.floor(b[0] / cell), i1 = Math.floor(b[2] / cell), j0 = Math.floor(b[1] / cell), j1 = Math.floor(b[3] / cell);
    // Something spanning more than 90% of the whole drawing (a border round every sheet, a stray long line) is marked at
    // its ends only, so it does not join the views. A wall across a single plan is shorter than that and joins its plan;
    // a sheet among several is far smaller.
    if (i1 - i0 > 144 || j1 - j0 > 144) return [key(i0, j0), key(i1, j1)];
    const out: string[] = [];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) out.push(key(i, j));
    return out;
  };
  boxes.forEach((b) => { if (b) for (const k of cellsOf(b)) occ.set(k, (occ.get(k) || 0) + 1); });
  // Components: cells within two cells of each other are one view (a view has gaps between its own lines).
  const comp = new Map<string, number>();
  let n = 0;
  for (const start of occ.keys()) {
    if (comp.has(start)) continue;
    const stack = [start];
    comp.set(start, n);
    while (stack.length) {
      const [i, j] = stack.pop()!.split(",").map(Number);
      for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
        const k = key(i + di, j + dj);
        if (occ.has(k) && !comp.has(k)) { comp.set(k, n); stack.push(k); }
      }
    }
    n++;
  }
  // Each entity belongs to the view of one of its marked cells (its first corner: a long line is marked at its ends only,
  // so its middle is not); views with fewer than 30 entities are notes, not drawings.
  const viewOf = (b: [number, number, number, number]) => comp.get(key(Math.floor(b[0] / cell), Math.floor(b[1] / cell)));
  const size = new Map<number, number>();
  boxes.forEach((b) => { if (b) { const v = viewOf(b); if (v !== undefined) size.set(v, (size.get(v) || 0) + 1); } });
  const real = new Set([...size].filter(([, c]) => c >= 30).map(([v]) => v));
  const layerSets = new Map<string, Set<number>>(), blockSets = new Map<string, Set<number>>();
  entities.forEach((e, idx) => {
    const b = boxes[idx];
    if (!b) return;
    const v = viewOf(b);
    if (v === undefined || !real.has(v)) return;
    if (e.layer) (layerSets.get(e.layer) || layerSets.set(e.layer, new Set()).get(e.layer)!).add(v);
    if (e.type === "INSERT" && e.name) (blockSets.get(e.name) || blockSets.set(e.name, new Set()).get(e.name)!).add(v);
  });
  return {
    count: Math.max(1, real.size),
    layerViews: new Map([...layerSets].map(([k, s]) => [k, s.size])),
    blockViews: new Map([...blockSets].map(([k, s]) => [k, s.size])),
  };
}
