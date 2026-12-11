/**
 * Footings whose schedule reads «as PLAN» (combined footings drawn on the plan) are measured from their drawn outline:
 * the region enclosed around the footing's own label, on the layer that holds the footing outlines.
 *
 * That layer is not guessed from its name: it is the layer on which the footings the schedule DOES size enclose, around
 * their labels, the area the schedule gives them (L × W, within 6%) — for at least three footings and most of those
 * that can be measured. With no such layer nothing is measured, and the footings stay «missing» for the person.
 * Labels of one mark inside the same region are one footing written twice.
 */
export interface OutlineSeg { ax: number; ay: number; bx: number; by: number; layer: string }

/** Region enclosed around `p` by `segs` (drawing metres): area and an id shared by every point of that region. */
export function regionAt(segs: OutlineSeg[], p: { x: number; y: number }, cell = 0.04, half = 0.05, reach = 15): { area: number; id: string; perimeter: number } | null {
  const near = segs.filter((s) => Math.min(s.ax, s.bx) < p.x + reach && Math.max(s.ax, s.bx) > p.x - reach && Math.min(s.ay, s.by) < p.y + reach && Math.max(s.ay, s.by) > p.y - reach);
  if (near.length < 3) return null;
  const X0 = Math.floor((p.x - reach) / cell) * cell, Y0 = Math.floor((p.y - reach) / cell) * cell;
  const N = Math.ceil((2 * reach) / cell) + 1;
  const wall = new Uint8Array(N * N);
  const rr = Math.max(1, Math.ceil(half / cell));
  for (const s of near) {
    const dx = s.bx - s.ax, dy = s.by - s.ay, L = Math.hypot(dx, dy) || 1;
    const steps = Math.ceil(L / (cell / 2));
    for (let k = 0; k <= steps; k++) {
      const ci = Math.floor((s.ax + (dx * k) / steps - X0) / cell), cj = Math.floor((s.ay + (dy * k) / steps - Y0) / cell);
      for (let j = cj - rr; j <= cj + rr; j++) for (let i = ci - rr; i <= ci + rr; i++) if (i >= 0 && j >= 0 && i < N && j < N) wall[j * N + i] = 1;
    }
  }
  let si = Math.floor((p.x - X0) / cell), sj = Math.floor((p.y - Y0) / cell);
  if (si < 0 || sj < 0 || si >= N || sj >= N) return null;
  if (wall[sj * N + si]) {
    // a label written against the outline: step off the line, inward first along the diagonals
    let moved = false;
    for (let d = 1; d <= 2 * rr + 2 && !moved; d++)
      for (const [a, b] of [[d, d], [d, -d], [-d, d], [-d, -d], [d, 0], [0, d], [-d, 0], [0, -d]])
        if (!wall[(sj + b) * N + si + a]) { si += a; sj += b; moved = true; break; }
    if (!moved) return null;
  }
  const seen = new Uint8Array(N * N);
  const q = [sj * N + si];
  seen[q[0]] = 1;
  let faces = 0, minK = q[0];
  for (let h = 0; h < q.length; h++) {
    const c = q[h], i = c % N, j = (c - i) / N;
    if (i === 0 || j === 0 || i === N - 1 || j === N - 1) return null; // not closed within reach
    if (c < minK) minK = c;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = (j + b) * N + i + a;
      if (wall[k]) { faces++; continue; }
      if (!seen[k]) { seen[k] = 1; q.push(k); }
    }
  }
  // The thickened outline covers a strip along the boundary: rr cells plus half a cell, per boundary face.
  const area = q.length * cell * cell + faces * cell * (rr * cell + cell / 2);
  const mi = minK % N, mj = (minK - mi) / N;
  return { area, perimeter: faces * cell, id: `${Math.round((X0 + mi * cell) / cell)},${Math.round((Y0 + mj * cell) / cell)}` };
}

/**
 * The layer whose regions around sized footings' labels match the schedule's L × W (within 10%), and the strip the raster
 * loses along an outline on that drawing (median of (scheduled − measured) / perimeter): a measured area is corrected by
 * that strip × its own perimeter, so small and large footings both come out right.
 */
export function outlineLayer(
  segs: OutlineSeg[],
  sized: { x: number; y: number; area: number }[],
): { layer: string; strip: number } | null {
  const byLayer = new Map<string, OutlineSeg[]>();
  for (const s of segs) (byLayer.get(s.layer) || byLayer.set(s.layer, []).get(s.layer)!).push(s);
  let best: { layer: string; ratios: number[] } | null = null;
  for (const [layer, list] of byLayer) {
    if (list.length < 8) continue;
    const ratios: number[] = [];
    let measured = 0;
    for (const f of sized) {
      const r = regionAt(list, f);
      if (!r) continue;
      measured++;
      if (Math.abs(r.area / f.area - 1) <= 0.1 && r.perimeter > 0) ratios.push((f.area - r.area) / r.perimeter);
    }
    if (ratios.length >= 3 && ratios.length >= 0.6 * measured && (!best || ratios.length > best.ratios.length)) best = { layer, ratios };
  }
  if (!best) return null;
  const s = [...best.ratios].sort((a, b) => a - b);
  return { layer: best.layer, strip: s[Math.floor(s.length / 2)] };
}
