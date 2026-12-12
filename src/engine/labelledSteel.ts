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
 * The page's own scale, else the scale of another sheet of the same file drawn on the very same grid: same page size and
 * the grid-axis labels (A, B … 1, 2 …) at the same places. Structural sets draw the footing, column and beam plans on one
 * grid, and only some of them carry dimension numbers the reader can match.
 * A detected scale must also make the grid itself possible: neighbouring axes 1 m to 30 m apart. A scale read from a
 * detail drawn on the same sheet fails that (Rawafid P14: 1:29 from the decking details puts the axes 15 cm apart; the
 * plan is at 1:597): it is not used, and the grid sibling's scale is taken instead, saying so.
 */
export function pageMetresPerPtInSet(sheet: BlueprintSheet, sheets: BlueprintSheet[]): { mpp: number; how: string; borrowed?: string } | null {
  const own = pageMetresPerPt(sheet);
  if (own && sheet.calibration?.metersPerPixel) return own;
  // Plans of one building on the same grid share one scale. A sister sheet with stronger evidence (a calibration, a higher
  // confidence, or far more dimension numbers matched) that disagrees by more than 3% wins over this sheet's own reading
  // (warehouse P6 read 1:220 from 12 numbers; its sister P5, same grid, 1:271 from 143 — the grid itself says ≈1:279).
  const conf = (s: BlueprintSheet) => ({ high: 2, medium: 1, low: 0 }[s.pdfVector?.scaleConfidence || "low"] ?? 0);
  const nums = (s: BlueprintSheet) => s.pdfVector?.dimensionNumbers?.length || 0;
  if (own && gridPlausible(sheet, own.mpp) && sheet.pdfVector?.scaleConfidence !== "high") {
    const stronger = gridSiblingScale(sheet, sheets, (o) => !!o.calibration?.metersPerPixel || conf(o) > conf(sheet) || (conf(o) === conf(sheet) && nums(o) >= 2 * Math.max(1, nums(sheet))));
    if (stronger && Math.abs(stronger.mpp / own.mpp - 1) > 0.03)
      return { ...stronger, how: tr("{0} (مقياس اللوحة نفسها {1} يخالفها وأدلته أضعف)", [stronger.how, own.how]) };
  }
  if (own && gridPlausible(sheet, own.mpp)) return own;
  const sib = gridSiblingScale(sheet, sheets);
  if (sib) return own ? { ...sib, how: tr("{0} (مقياس اللوحة نفسها {1} يخص تفصيلة أخرى عليها)", [sib.how, own.how]) } : sib;
  return null;
}

/** Median distance between neighbouring numbered axis labels (n, n+1), in PDF points; null when the sheet has no grid. */
function gridSpacingPt(sheet: BlueprintSheet): number | null {
  const v = sheet.pdfVector;
  if (!v?.pageWidthPt || !v.pageHeightPt) return null;
  const turned = Math.abs(v.pageRotate || 0) % 180 === 90;
  const W = turned ? v.pageHeightPt : v.pageWidthPt, H = turned ? v.pageWidthPt : v.pageHeightPt;
  const digits = (sheet.visualTokens || []).filter((t) => t.source === "pdf_text" && /^\d{1,2}$/.test(t.text.trim()));
  const at = new Map<number, { x: number; y: number }[]>();
  for (const t of digits) {
    // A table repeats its numbers in cells side by side (the revision box of a title block: 1 1 1 1 / 2 2 2 2, ~1 cm
    // apart); an axis number is never written twice that close (AlUlyaan P4: the box read as axes 0.3 m apart and the
    // sheet's own 1:92.5 scale was refused).
    if (digits.some((o) => o !== t && o.text.trim() === t.text.trim() && Math.hypot((o.x - t.x) * W, (o.y - t.y) * H) < 0.05 * W)) continue;
    const n = +t.text.trim();
    (at.get(n) || at.set(n, []).get(n)!).push({ x: t.x * W, y: t.y * H });
  }
  const d: number[] = [];
  for (const [n, ps] of at) {
    const qs = at.get(n + 1);
    if (!qs) continue;
    d.push(Math.min(...ps.flatMap((p) => qs.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))));
  }
  if (d.length < 4) return null;
  return d.sort((a, b) => a - b)[Math.floor(d.length / 2)];
}

/** At this scale the grid's neighbouring axes are a building's bay apart (1–30 m), or the sheet carries no grid to judge. */
function gridPlausible(sheet: BlueprintSheet, mpp: number): boolean {
  const g = gridSpacingPt(sheet);
  if (g == null) return true;
  const m = g * mpp;
  return m >= 1 && m <= 30;
}

function gridSiblingScale(
  sheet: BlueprintSheet,
  sheets: BlueprintSheet[],
  accept: (o: BlueprintSheet) => boolean = (o) => !!o.calibration?.metersPerPixel || o.pdfVector?.scaleConfidence === "high",
): { mpp: number; how: string; borrowed: string } | null {
  const v = sheet.pdfVector;
  if (!v?.pageWidthPt || !v.pageHeightPt || !sheet.fileName) return null;
  const axes = (s: BlueprintSheet) => {
    const m = new Map<string, { x: number; y: number }[]>();
    for (const t of s.visualTokens || []) if (t.source === "pdf_text" && /^([A-Z]|\d{1,2})$/.test(t.text.trim())) (m.get(t.text.trim()) || m.set(t.text.trim(), []).get(t.text.trim())!).push({ x: t.x, y: t.y });
    return m;
  };
  const mine = axes(sheet);
  for (const o of [...sheets].sort((p, q) => Number(!!q.calibration?.metersPerPixel) - Number(!!p.calibration?.metersPerPixel))) {
    if (o.id === sheet.id || o.fileName !== sheet.fileName) continue;
    const ov = o.pdfVector;
    if (!ov || Math.abs((ov.pageWidthPt || 0) - v.pageWidthPt) > 1 || Math.abs((ov.pageHeightPt || 0) - v.pageHeightPt) > 1) continue;
    if (!accept(o)) continue;
    // The same grid may sit shifted, or drawn a little larger or smaller, on the page: pair each label with its namesake,
    // fit one scale factor and shift, and require every label to agree with the fit.
    const theirs = axes(o);
    const pairs: { p: { x: number; y: number }; q: { x: number; y: number } }[] = [];
    for (const [k, ps] of mine) {
      const qs = theirs.get(k);
      if (!qs || qs.length !== ps.length) continue;
      const order = (l: { x: number; y: number }[]) => [...l].sort((u, w) => u.x - w.x || u.y - w.y);
      const [sp, sq] = [order(ps), order(qs)];
      sp.forEach((p, i) => pairs.push({ p, q: sq[i] }));
    }
    if (pairs.length < 10) continue;
    const mean = (f: (x: (typeof pairs)[0]) => number) => pairs.reduce((t, x) => t + f(x), 0) / pairs.length;
    const px = mean((x) => x.p.x), py = mean((x) => x.p.y), qx = mean((x) => x.q.x), qy = mean((x) => x.q.y);
    const num = pairs.reduce((t, x) => t + (x.p.x - px) * (x.q.x - qx) + (x.p.y - py) * (x.q.y - qy), 0);
    const den = pairs.reduce((t, x) => t + (x.q.x - qx) ** 2 + (x.q.y - qy) ** 2, 0);
    if (!(den > 0)) continue;
    const k = num / den; // this sheet's drawing = k × the sibling's
    if (!(k > 0.5 && k < 2)) continue;
    const fits = pairs.filter((x) => Math.abs(px + k * (x.q.x - qx) - x.p.x) < 0.002 && Math.abs(py + k * (x.q.y - qy) - x.p.y) < 0.002).length;
    if (fits < 10 || fits < pairs.length * 0.9) continue;
    const sc = pageMetresPerPt(o);
    if (sc && (o.calibration?.metersPerPixel || gridPlausible(o, sc.mpp))) return {
      mpp: sc.mpp / k, borrowed: o.code,
      how: Math.abs(k - 1) < 0.003 ? tr("{0} للوحة {1} المرسومة على نفس شبكة المحاور", [sc.how, o.code])
        : tr("{0} للوحة {1} المرسومة على نفس شبكة المحاور (هنا بحجم {2}٪ منها)", [sc.how, o.code, Math.round(k * 1000) / 10]),
    };
  }
  return null;
}

/**
 * Steel weight from the sections written along members on a framing plan: the drawn length of the distinct lines that
 * carry each label × the section's standard kg/m. Always a line for review: the reviewer sees how many labels were
 * matched to a drawn line, the length, the scale used and the unit mass.
 */
export function readLabelledSteel(sheet: BlueprintSheet, sheets: BlueprintSheet[] = [sheet]): Candidate[] {
  const list = sheet.pdfVector?.labelledMembers;
  if (!list?.length) return [];
  const scale = pageMetresPerPtInSet(sheet, sheets);
  const out: Candidate[] = [];
  for (const m of list) {
    const kg = labelKgPerM(m.section);
    if (!kg) continue;
    if (!scale) continue;
    const drawn = m.lengthPt * scale.mpp;
    const missed = m.labels - m.matched;
    // Members labelled one by one (each label found its own line: bracing rods, Rawafid P13 — 332 lines for 332 of 463
    // labels): a label whose line was not found is one more member of the typical length. Estimated and said, never
    // when most labels are unmatched or labels share long lines (a rafter row carries many labels).
    const oneEach = m.matched >= 10 && m.lines >= 0.9 * m.matched;
    const estimated = oneEach && missed > 0 && missed <= m.matched ? missed * (drawn / m.lines) : 0;
    const metres = drawn + estimated;
    const tons = r2((metres * kg) / 1000);
    if (!(tons > 0)) continue;
    const name = m.section.replace(/^ROD(\d+)$/, tr("قضبان Ø$1")).replace(/^TUBE/, "TUBE ").replace(/^(IPE|HEA|HEB|UPN)/, "$1 ");
    out.push({
      id: `lbl-${m.section}`,
      description: tr("حديد {0} — من علاماته على المخطط", [name]),
      category: STEEL_CAT, dim: "count", unit: "طن", quantity: tons, count: 1,
      sources: ["pdf"], confidence: "medium", selected: true, review: true,
      evidence: tr("{0} من {1} علامة «{2}» وُجد بجانبها خط مرسوم؛ {3} خطاً مميزاً طولها {4} م بـ{5} × {6} كجم/م", [m.matched, m.labels, name, m.lines, r2(metres), scale.how, kg]),
      checks: [
        ...(estimated > 0
          ? [tr("{0} علامة بلا خط موجود حُسبت تقديراً بمتوسط طول القطعة المقاسة ({1} م لكل قطعة، {2} م في المجموع)؛ تحقق منها على المخطط", [missed, r2(drawn / m.lines), r2(estimated)])]
          : missed > 0 ? [tr("{0} علامة بلا خط موازٍ قريب لم تُحسب أطوالها", [missed])] : []),
        tr("الطول المرسوم بين المحاور؛ لا يشمل الوصلات والصفائح والتراكب"),
      ],
      formula: `${r2(metres)} × ${kg} ÷ 1000`, length: r2(metres), layer: m.section, marks: [m.section],
    });
  }
  return out;
}

/**
 * Across sheets: two plans carrying the same section with nearly the same number of labels are usually the same members
 * drawn twice (a roof plan and its copy with another layer). Same weight too: the later one is dropped (in the table it
 * would be priced twice). Different weight: both stay, the later one says so and is not ticked — the gap says one of the
 * two readings is wrong.
 */
export function crossCheckLabelledSteel(perSheet: { sheetId: string; code: string; cands: Candidate[] }[]) {
  const seen = new Map<string, { code: string; n: number; q: number }>();
  for (const s of perSheet)
    for (const c of [...s.cands]) {
      if (!c.id.startsWith("lbl-") && !c.id.startsWith("prl-")) continue;
      // Labelled members compare by label count; a purlin family by its drawn length.
      const n = c.id.startsWith("prl-") ? Math.round(c.length || 0) : Number(/من (\d+) علامة|of (\d+) “/.exec(c.evidence)?.slice(1).find(Boolean) || 0);
      const prev = seen.get(c.id);
      if (prev && n && Math.abs(prev.n - n) <= 0.1 * Math.max(prev.n, n)) {
        if (Math.abs(prev.q - c.quantity) <= 0.1 * Math.max(prev.q, c.quantity)) { s.cands.splice(s.cands.indexOf(c), 1); continue; }
        c.selected = false;
        c.confidence = "low";
        c.checks = [...c.checks, tr("اللوحة {0} تحمل نفس المقطع بمقدار قريب ({1})؛ غالباً نفس الأعضاء مرسومة مرتين فلا تُجمع", [prev.code, prev.n])];
      } else if (!prev) seen.set(c.id, { code: s.code, n, q: c.quantity });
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
  const scale = pageMetresPerPtInSet(sheet, sheetList);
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
