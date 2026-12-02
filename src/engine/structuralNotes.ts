import { BlueprintSheet } from "../types";

export interface DetectedStructural { storeyHeight?: number; slabThickness?: number; source: string[] }

const num = (s: string) => Number(s.replace(",", "."));

/** Storey height (m) and slab thickness (m) written on the drawings: notes like "SLAB THK 200 mm", "T=20 cm",
 *  "ارتفاع الدور 3.2", or the spacing between level marks (+0.00, +3.20, +6.40). Returns only what is actually found. */
export function detectStructural(sheets: BlueprintSheet[]): DetectedStructural {
  const out: DetectedStructural = { source: [] };
  const levels: number[] = [];
  for (const s of sheets) {
    const tokens = (s.visualTokens || []).map((t) => (t.text || "").trim()).filter(Boolean);
    const text = tokens.join("\n");
    if (out.slabThickness == null) {
      const m =
        /(?:slab|بلاطة|البلاطة|سقف)[^\d\n]{0,25}?(?:thk\.?|thickness|سمك)?[^\d\n]{0,6}?(\d{2,3}(?:[.,]\d)?)\s*(mm|cm|مم|سم)?/i.exec(text) ||
        /(?:thk\.?|thickness|سمك)[^\d\n]{0,8}(\d{2,3}(?:[.,]\d)?)\s*(mm|cm|مم|سم)?/i.exec(text) ||
        /\bT\s*=\s*(\d{2,3})\s*(mm|cm|مم|سم)?/.exec(text);
      if (m) {
        let v = num(m[1]);
        const unit = (m[2] || "").toLowerCase();
        if (unit === "mm" || unit === "مم" || (!unit && v >= 100)) v /= 10;
        if (v >= 10 && v <= 60) { out.slabThickness = Math.round(v) / 100; out.source.push(`سمك البلاطة ${Math.round(v)} سم (${s.code || "لوحة"})`); }
      }
    }
    if (out.storeyHeight == null) {
      const m = /(?:(?:storey|story|floor|typical)\s*(?:to\s*(?:storey|floor)\s*)?height|ارتفاع\s*(?:الدور|الطابق))[^\d\n]{0,6}(\d+(?:[.,]\d+)?)\s*(mm|cm|m|مم|سم|م)?/i.exec(text);
      if (m) {
        let v = num(m[1]);
        const unit = (m[2] || "").toLowerCase();
        if (unit === "mm" || unit === "مم" || (!unit && v > 100)) v /= 1000;
        else if (unit === "cm" || unit === "سم") v /= 100;
        if (v >= 2.2 && v <= 8) { out.storeyHeight = Math.round(v * 100) / 100; out.source.push(`ارتفاع الدور ${out.storeyHeight} م (${s.code || "لوحة"})`); }
      }
    }
    for (const t of tokens) {
      const m = /^(?:EL\.?|L\.?|LEVEL)?\s*([+\-±])\s*(\d{1,2}[.,]\d{2,3})$/i.exec(t);
      if (m) levels.push(m[1] === "-" ? -num(m[2]) : num(m[2]));
    }
  }
  if (out.storeyHeight == null && levels.length >= 3) {
    const u = [...new Set(levels.map((l) => Math.round(l * 100) / 100))].sort((a, b) => a - b);
    const counts = new Map<number, number>();
    for (let i = 1; i < u.length; i++) {
      const d = Math.round((u[i] - u[i - 1]) * 20) / 20;
      if (d >= 2.4 && d <= 6) counts.set(d, (counts.get(d) || 0) + 1);
    }
    let best = 0, bc = 0;
    counts.forEach((c, d) => { if (c > bc) { bc = c; best = d; } });
    if (bc >= 1) { out.storeyHeight = best; out.source.push(`ارتفاع الدور ${best} م من مناسيب المخطط`); }
  }
  return out;
}
