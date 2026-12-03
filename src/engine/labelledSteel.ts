import { BlueprintSheet } from "../types";
import { Candidate } from "./candidate";
import { kgPerMetre } from "../utils/steelWeights";
import { rebarKgPerM } from "../utils/steelCatalog";
import { ptToMetres, stagePxPerPt } from "../utils/pdfPlan";
import { pdfScaleDenominator } from "../utils/sheetScale";
import { t as tr } from "../i18n";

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
    return { mpp: sheet.calibration.metersPerPixel * stagePxPerPt(v, STAGE_W, STAGE_H), how: tr("معايرتك على اللوحة ({0} م)", [sheet.calibration.referenceMeters]) };
  }
  const den = pdfScaleDenominator(v);
  if (den)
    return { mpp: ptToMetres(1, den, v.userUnit || 1), how: tr("المقياس 1:{0} من مطابقة أبعاد اللوحة ({1})", [Number(den.toFixed(1)), v.scaleConfidence === "high" ? tr("مؤكد") : tr("محتمل")]) };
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
    const name = m.section.replace(/^ROD(\d+)$/, tr("قضبان Ø$1")).replace(/^TUBE/, "TUBE ").replace(/^(IPE|HEA|HEB|UPN)/, "$1 ");
    const missed = m.labels - m.matched;
    out.push({
      id: `lbl-${m.section}`,
      description: tr("حديد {0} — من علاماته على المخطط", [name]),
      category: STEEL_CAT, dim: "count", unit: "طن", quantity: tons, count: 1,
      sources: ["pdf"], confidence: "medium", selected: true, review: true,
      evidence: tr("{0} من {1} علامة «{2}» وُجد بجانبها خط مرسوم؛ {3} خطاً مميزاً طولها {4} م بـ{5} × {6} كجم/م", [m.matched, m.labels, name, m.lines, r2(metres), scale.how, kg]),
      checks: [
        ...(missed > 0 ? [tr("{0} علامة بلا خط موازٍ قريب لم تُحسب أطوالها", [missed])] : []),
        tr("الطول المرسوم بين المحاور؛ لا يشمل الوصلات والصفائح والتراكب"),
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
      if (!c.id.startsWith("lbl-") && !c.id.startsWith("prl-")) continue;
      // Labelled members compare by label count; a purlin family by its drawn length.
      const n = c.id.startsWith("prl-") ? Math.round(c.length || 0) : Number(/من (\d+) علامة|of (\d+) “/.exec(c.evidence)?.slice(1).find(Boolean) || 0);
      const prev = seen.get(c.id);
      if (prev && n && Math.abs(prev.n - n) <= 0.1 * Math.max(prev.n, n)) {
        c.selected = false;
        c.confidence = "low";
        c.checks = [...c.checks, tr("اللوحة {0} تحمل نفس المقطع بمقدار قريب ({1})؛ غالباً نفس الأعضاء مرسومة مرتين فلا تُجمع", [prev.code, prev.n])];
      } else if (!prev) seen.set(c.id, { code: s.code, n });
    }
}

/** Light hollow sections (purlins, girts, joists) written anywhere in the set, most written first. */
function lightSections(sheetList: BlueprintSheet[]): { section: string; labels: number }[] {
  const n = new Map<string, number>();
  for (const s of sheetList)
    for (const m of s.pdfVector?.labelledMembers || [])
      if (/^(TUBE|SHS)/.test(m.section)) n.set(m.section, (n.get(m.section) || 0) + m.labels);
  return [...n.entries()].map(([section, labels]) => ({ section, labels })).sort((a, b) => b.labels - a.labels);
}

/**
 * Purlins on a labelled framing plan: they carry no label of their own but are drawn as one family of evenly spaced
 * parallel lines. Weight = the family's drawn length × the light hollow section written most often in the set (section
 * drawings and the member table name it). Only with a scale, only when the spacing is a believable purlin spacing
 * (0.6–2.5 m), and always for review: the section is chosen from the set, not read on the member.
 */
export function readPurlinFamily(sheet: BlueprintSheet, sheetList: BlueprintSheet[]): Candidate[] {
  const v = sheet.pdfVector;
  const fam = v?.parallelFamily;
  if (!fam || v?.purlinLines) return [];
  // A framing plan: its main members are labelled many times (a section drawing names a few).
  if ((v?.labelledMembers || []).reduce((t, m) => t + m.matched, 0) < 12) return [];
  const scale = pageMetresPerPt(sheet);
  if (!scale) return [];
  const pitch = fam.pitchPt * scale.mpp;
  if (pitch < 0.6 || pitch > 2.5) return [];
  const metres = fam.totalPt * scale.mpp;
  const secs = lightSections(sheetList);
  const name = (s: string) => s.replace(/^(TUBE|SHS)/, "$1 ");
  const others = secs.slice(1).map((s) => `${name(s.section)} (${s.labels})`);
  const base = {
    category: STEEL_CAT, dim: "count" as const, count: 1, sources: ["pdf" as const], confidence: "medium" as const,
    selected: true, review: true, layer: "purlins",
  };
  const how = tr("{0} خطاً متوازياً بتباعد {1} م، طولها المرسوم {2} م بـ{3}", [fam.count, r2(pitch), r2(metres), scale.how]);
  const checks = [
    tr("المدادات لا تحمل اسماً على المسقط: عُرفت من التباعد المنتظم للخطوط، فتأكد أنها المدادات لا التكسية أو الشبكة"),
    tr("الطول المرسوم؛ لا يشمل التراكب والوصلات"),
  ];
  if (!secs.length)
    return [{ ...base, dim: "linear", id: "prl-length", description: tr("مدادات السقف — أطوال من المخطط (المقطع غير مكتوب)"), unit: "م.ط", quantity: r2(metres),
      evidence: how, checks: [...checks, tr("لم يُكتب مقطع المداد في اللوحات؛ أدخل وزن المتر لتحويلها إلى طن")], formula: tr("{0} نقطة × {1} م/نقطة", [fam.totalPt, scale.mpp.toFixed(5)]), length: r2(metres) }];
  const sec = secs[0].section;
  const kg = labelKgPerM(sec)!;
  return [{
    ...base, id: `prl-${sec}`, description: tr("مدادات {0} — خطوط متوازية على المخطط", [name(sec)]), unit: "طن", quantity: r2((metres * kg) / 1000),
    evidence: tr("{0} × {1} كجم/م (المقطع الأكثر كتابة في اللوحات: {2} مرة)", [how, kg, secs[0].labels]),
    checks: [...checks, ...(others.length ? [tr("مقاطع خفيفة أخرى مكتوبة في اللوحات: {0} — قد تكون مدادات جانبية أو أجزاء بمقطع مختلف", [others.join(tr("، "))])] : [])],
    formula: `${r2(metres)} × ${kg} ÷ 1000`, length: r2(metres),
  }];
}
