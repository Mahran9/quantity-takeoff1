import { BlueprintSheet } from "../types";
import { Candidate } from "./candidate";
import { kgPerMetre } from "../utils/steelWeights";
import { rebarKgPerM } from "../utils/steelCatalog";
import { ptToMetres } from "../utils/pdfPlan";

const STEEL_CAT = "أعمال الهياكل المعدنية والهناجر";
/** The drawing stage the person calibrates on (BlueprintViewer): the page fitted into 1000 × 700 pixels. */
const STAGE_W = 1000, STAGE_H = 700;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Unit mass of a labelled section, kg per metre. */
export function labelKgPerM(section: string): number | null {
  const rod = /^ROD(\d{1,2})$/.exec(section);
  if (rod) return r2(rebarKgPerM(+rod[1]));
  const tube = /^(?:TUBE|SHS)(\d+)X(\d+)X(\d+(?:\.\d+)?)$/.exec(section);
  if (tube) { const a = +tube[1], b = +tube[2], t = +tube[3]; return r2(7.85e-3 * t * (2 * a + 2 * b - 4 * t)); }
  return kgPerMetre(section);
}

/**
 * Metres per PDF point for this page and how it was established: the person's own calibration first, else a scale the
 * reader matched against the drawing's dimension numbers. A weak or missing scale gives nothing — no length is guessed.
 */
export function pageMetresPerPt(sheet: BlueprintSheet): { mpp: number; how: string } | null {
  const v = sheet.pdfVector;
  if (!v?.pageWidthPt || !v.pageHeightPt) return null;
  if (sheet.calibration?.metersPerPixel) {
    const usedW = Math.min(STAGE_W, (STAGE_H * v.pageWidthPt) / v.pageHeightPt);
    return { mpp: sheet.calibration.metersPerPixel * (usedW / v.pageWidthPt), how: `معايرتك على اللوحة (${sheet.calibration.referenceMeters} م)` };
  }
  if (v.detectedDenominator && v.scaleConfidence !== "low")
    return { mpp: ptToMetres(1, v.detectedDenominator, v.userUnit || 1), how: `المقياس 1:${v.detectedDenominator} من مطابقة أبعاد اللوحة (${v.scaleConfidence === "high" ? "مؤكد" : "محتمل"})` };
  return null;
}

/**
 * Steel weight from the sections written along members on a framing plan: the drawn length of the distinct lines that
 * carry each label × the section's standard kg/m. Always a line for review: the reviewer sees how many labels were
 * matched to a drawn line, the length, the scale used and the unit mass.
 */
export function readLabelledSteel(sheet: BlueprintSheet): Candidate[] {
  const list = sheet.pdfVector?.labelledMembers;
  if (!list?.length) return [];
  const scale = pageMetresPerPt(sheet);
  const out: Candidate[] = [];
  for (const m of list) {
    const kg = labelKgPerM(m.section);
    if (!kg) continue;
    if (!scale) continue;
    const metres = m.lengthPt * scale.mpp;
    const tons = r2((metres * kg) / 1000);
    if (!(tons > 0)) continue;
    const name = m.section.replace(/^ROD(\d+)$/, "قضبان Ø$1").replace(/^TUBE/, "TUBE ").replace(/^(IPE|HEA|HEB|UPN)/, "$1 ");
    const missed = m.labels - m.matched;
    out.push({
      id: `lbl-${m.section}`,
      description: `حديد ${name} — من علاماته على المخطط`,
      category: STEEL_CAT, dim: "count", unit: "طن", quantity: tons, count: 1,
      sources: ["pdf"], confidence: "medium", selected: true, review: true,
      evidence: `${m.matched} من ${m.labels} علامة «${name}» وُجد بجانبها خط مرسوم؛ ${m.lines} خطاً مميزاً طولها ${r2(metres)} م بـ${scale.how} × ${kg} كجم/م`,
      checks: [
        ...(missed > 0 ? [`${missed} علامة بلا خط موازٍ قريب لم تُحسب أطوالها`] : []),
        "الطول المرسوم بين المحاور؛ لا يشمل الوصلات والصفائح والتراكب",
      ],
      formula: `${r2(metres)} × ${kg} ÷ 1000`, length: r2(metres), layer: m.section,
    });
  }
  return out;
}

/**
 * Across sheets: two plans carrying the same section with nearly the same number of labels are usually the same members
 * drawn twice (a roof plan and its copy with another layer). Both stay, the later one says so and is not ticked.
 */
export function crossCheckLabelledSteel(perSheet: { sheetId: string; code: string; cands: Candidate[] }[]) {
  const seen = new Map<string, { code: string; n: number }>();
  for (const s of perSheet)
    for (const c of s.cands) {
      if (!c.id.startsWith("lbl-")) continue;
      const n = Number(/من (\d+) علامة/.exec(c.evidence)?.[1] || 0);
      const prev = seen.get(c.id);
      if (prev && n && Math.abs(prev.n - n) <= 0.1 * Math.max(prev.n, n)) {
        c.selected = false;
        c.confidence = "low";
        c.checks = [...c.checks, `اللوحة ${prev.code} تحمل نفس المقطع بعدد علامات قريب (${prev.n})؛ غالباً نفس الأعضاء مرسومة مرتين فلا تُجمع`];
      } else if (!prev) seen.set(c.id, { code: s.code, n });
    }
}
