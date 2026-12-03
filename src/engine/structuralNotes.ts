import { BlueprintSheet } from "../types";
import { t as tr } from "../i18n";

export interface DetectedStructural { storeyHeight?: number; slabThickness?: number; source: string[] }

const num = (s: string) => Number(s.replace(",", "."));

/** Storey height (m) and slab thickness (m) written on the drawings: notes like "SLAB THK 200 mm", "T=20 cm",
 *  "ارتفاع الدور 3.2", or the spacing between level marks (+0.00, +3.20, +6.40). Returns only what is actually found. */
export function detectStructural(sheets: BlueprintSheet[]): DetectedStructural {
  const out: DetectedStructural = { source: [] };
  const levels: number[] = [];
  const slabVotes: [number, string, string][] = [];
  for (const s of sheets) {
    // PDF text tokens, and for CAD files the TEXT / MTEXT notes of the drawing.
    const tokens = [...(s.visualTokens || []).map((t) => t.text || ""), ...(((s as any).dxfData?.textNotes as string[] | undefined) || [])].map((t) => t.trim()).filter(Boolean);
    const text = tokens.join("\n");
    // Slab thickness: only an explicit "thick 200mm" / "SLAB THK 20 cm" / "سمك البلاطة 20 سم" counts (a bare number after the word
    // "slab" is often a span ratio such as "depth = L/15"). The value written most often across the sheets wins.
    for (const m of text.matchAll(/\bthick(?:ness)?\.?\s*[:=]?\s*(\d{2,3}(?:[.,]\d)?)\s*(mm|cm|مم|سم)\b/gi)) slabVotes.push([num(m[1]), (m[2] || "").toLowerCase(), s.code || tr("لوحة")]);
    for (const m of text.matchAll(/(?:slab|بلاطة|البلاطة)[^\d\n/]{0,12}(?:thk\.?|thick(?:ness)?|سمك)[^\d\n/]{0,6}(\d{2,3}(?:[.,]\d)?)\s*(mm|cm|مم|سم)?/gi)) slabVotes.push([num(m[1]), (m[2] || "").toLowerCase(), s.code || tr("لوحة")]);
    for (const m of text.matchAll(/(?:سمك)[^\d\n]{0,14}(\d{2,3}(?:[.,]\d)?)\s*(mm|cm|مم|سم)?/g)) slabVotes.push([num(m[1]), (m[2] || "").toLowerCase(), s.code || tr("لوحة")]);
    for (const m of text.matchAll(/\bT\s*=\s*(\d{2,3})\s*(mm|cm|مم|سم)/g)) slabVotes.push([num(m[1]), (m[2] || "").toLowerCase(), s.code || tr("لوحة")]);
    if (out.storeyHeight == null) {
      const m = /(?:(?:storey|story|floor|typical)\s*(?:to\s*(?:storey|floor)\s*)?height|ارتفاع\s*(?:الدور|الطابق))[^\d\n]{0,6}(\d+(?:[.,]\d+)?)\s*(mm|cm|m|مم|سم|م)?/i.exec(text);
      if (m) {
        let v = num(m[1]);
        const unit = (m[2] || "").toLowerCase();
        if (unit === "mm" || unit === "مم" || (!unit && v > 100)) v /= 1000;
        else if (unit === "cm" || unit === "سم") v /= 100;
        if (v >= 2.2 && v <= 8) { out.storeyHeight = Math.round(v * 100) / 100; out.source.push(tr("ارتفاع الدور {0} م ({1})", [out.storeyHeight, s.code || tr("لوحة")])); }
      }
    }
    for (const t of tokens) {
      const m = /^(?:EL\.?|L\.?|LEVEL)?\s*([+\-±])\s*(\d{1,2}[.,]\d{2,3})$/i.exec(t);
      if (m) levels.push(m[1] === "-" ? -num(m[2]) : num(m[2]));
    }
  }
  const tally = new Map<number, { n: number; code: string }>();
  for (const [raw, unit, code] of slabVotes) {
    let v = raw;
    if (unit === "mm" || unit === "مم" || (!unit && v >= 100)) v /= 10;
    if (v < 10 || v > 60) continue;
    const k = Math.round(v);
    const cur = tally.get(k) || { n: 0, code };
    cur.n++; tally.set(k, cur);
  }
  let bestK = 0, bestN = 0;
  tally.forEach((t, k) => { if (t.n > bestN) { bestN = t.n; bestK = k; } });
  if (bestK) { out.slabThickness = bestK / 100; out.source.push(tr("سمك البلاطة {0} سم ({1})", [bestK, tally.get(bestK)!.code])); }
  if (out.storeyHeight == null && levels.length >= 3) {
    const u = [...new Set(levels.map((l) => Math.round(l * 100) / 100))].sort((a, b) => a - b);
    const counts = new Map<number, number>();
    for (let i = 1; i < u.length; i++) {
      const d = Math.round((u[i] - u[i - 1]) * 20) / 20;
      if (d >= 2.4 && d <= 6) counts.set(d, (counts.get(d) || 0) + 1);
    }
    let best = 0, bc = 0;
    counts.forEach((c, d) => { if (c > bc) { bc = c; best = d; } });
    if (bc >= 1) { out.storeyHeight = best; out.source.push(tr("ارتفاع الدور {0} م من مناسيب المخطط", [best])); }
  }
  return out;
}
