import { BlueprintSheet } from "../types";
import { Candidate } from "./candidate";
import { t as tr } from "../i18n";

const ROOM = /(room|bed\s*room|bedroom|living|hall|kitchen|bath(?:room)?|toilet|office|store|majlis|غرفة|غرفه|صالة|صاله|صالون|مجلس|مطبخ|حمام|دورة\s*مياه|مكتب|مستودع|مخزن|ممر|نوم|معيشة|استقبال)/i;
const SIZE = /(\d{1,3}(?:[.,]\d{1,3})?)\s*[x×X*]\s*(\d{1,3}(?:[.,]\d{1,3})?)\s*(mm|cm|m|مم|سم|م)?(?![\w؀-ۿ])/;

const toM = (v: number, unit: string, decimals: boolean) => {
  const u = unit.toLowerCase();
  if (u === "mm" || u === "مم") return v / 1000;
  if (u === "cm" || u === "سم") return v / 100;
  if (u === "m" || u === "م") return v;
  // no unit: "4.00 x 5.00" is metres; "400 x 500" is centimetres; "4000 x 5000" is millimetres
  if (decimals || v < 50) return v;
  return v >= 1000 ? v / 1000 : v / 100;
};

/**
 * Room sizes written as text next to a room name: "Room A 4.00 x 5.00 m", "غرفة نوم 4×5 م".
 * Only a size that sits in the same text as a room word counts (a bare "30x60" is a beam or tile size).
 * The area arrives as «needs review»: a written size may be the clear inside size or include walls.
 */
export function readWrittenSizes(sheet: BlueprintSheet): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const tok of sheet.visualTokens || []) {
    const t = (tok.text || "").trim();
    const room = ROOM.exec(t);
    const m = SIZE.exec(t);
    if (!room || !m) continue;
    const decimals = /[.,]/.test(m[1] + m[2]);
    const a = toM(Number(m[1].replace(",", ".")), m[3] || "", decimals);
    const b = toM(Number(m[2].replace(",", ".")), m[3] || "", decimals);
    if (!(a >= 0.8 && a <= 60 && b >= 0.8 && b <= 60)) continue;
    const label = t.slice(0, m.index).replace(/[:：\-–]+\s*$/, "").trim() || room[1];
    const key = `${label}|${a}|${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const area = +(a * b).toFixed(3);
    out.push({
      id: `wsz-${out.length}`,
      description: tr("مساحة {0} ({1} × {2} م)", [label, a, b]),
      category: "أعمال متنوعة أخرى",
      dim: "area",
      unit: "م²",
      quantity: area,
      length: a,
      width: b,
      sources: ["pdf"],
      confidence: "medium",
      evidence: tr("النص المكتوب على اللوحة: «{0}»", [t]),
      checks: [tr("مقاس مكتوب بجانب اسم الغرفة: تأكد هل هو المقاس الداخلي الصافي أم يشمل الجدران")],
      selected: true,
      review: true,
    });
  }
  return out;
}
