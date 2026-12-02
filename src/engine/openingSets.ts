import { BlueprintSheet } from "../types";
import { Candidate } from "./candidate";

type Tok = { text: string; x: number; y: number };
const dist = (a: Tok, b: Tok) => Math.hypot(a.x - b.x, a.y - b.y);
const nearest = (from: Tok, list: Tok[], max: number, skip?: Tok) => {
  let best: Tok | undefined, bd = max;
  for (const t of list) { if (t === skip) continue; const d = dist(from, t); if (d < bd) { bd = d; best = t; } }
  return best;
};

/** Door and window schedules: each type is drawn as a "D 1" / "W 1" tag with the printed "NO. OF SETS 48" beside it.
 *  Returns one confirmed line per type with the count the schedule states. */
export function readOpeningSets(sheet: BlueprintSheet): Candidate[] {
  const toks: Tok[] = (sheet.visualTokens || []).map((t) => ({ text: (t.text || "").trim(), x: t.x, y: t.y })).filter((t) => t.text);
  const labels = toks.filter((t) => /^NO\.?\s*OF\s*SETS$/i.test(t.text));
  if (!labels.length) return [];
  const nums = toks.filter((t) => /^\d{1,4}$/.test(t.text));
  const letters = toks.filter((t) => /^[DW]$/.test(t.text));
  const specs = toks.filter((t) => /SHUTTER|METAL DOOR|PANEL|GLASS|WINDOW|ALUMIN|WOOD|PVC/i.test(t.text) && !/^SPECS/i.test(t.text));
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const lab of labels) {
    const tag = nearest(lab, letters, 0.12);
    if (!tag) continue;
    const digit = nearest(tag, nums, 0.03);
    const qtyTok = nearest(lab, nums, 0.12, digit);
    if (!digit || !qtyTok) continue;
    const mark = `${tag.text}${digit.text}`;
    if (seen.has(mark)) continue;
    seen.add(mark);
    const qty = Number(qtyTok.text);
    if (!(qty > 0)) continue;
    const spec = nearest(lab, specs, 0.25)?.text;
    const isDoor = tag.text === "D";
    out.push({
      id: `sched-${mark}`, description: `${isDoor ? "باب" : "نافذة"} ${mark}${spec ? ` (${spec.toLowerCase()})` : ""} — جدول ${isDoor ? "الأبواب" : "النوافذ"}`,
      category: "أعمال الأبواب والشبابيك والألمنيوم", dim: "count", unit: "عدد", quantity: qty, count: qty, sources: ["mark"], confidence: "high", selected: true,
      evidence: `«NO. OF SETS ${qty}» مكتوب في جدول ${isDoor ? "الأبواب" : "النوافذ"} للنوع ${mark} على اللوحة ${sheet.code}`,
      checks: ["العدد منقول من الجدول المكتوب"], layer: `جدول ${mark}`,
    });
  }
  return out;
}
