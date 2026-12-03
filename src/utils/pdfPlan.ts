import { PdfPath } from "./pdfVector";
import { PdfVectorGroupSummary, PdfVectorSummary, TakeoffItem } from "../types";
import { t as tr } from "../i18n";

/**
 * Turns raw PDF vector paths into reviewable groups, finds/validates the drawing scale,
 * and builds takeoff items. Pure functions, unit-tested with real PDF.js output.
 */

export const PT_TO_MM = 25.4 / 72;

/** Points on the PDF -> metres in the real world, for a drawing at 1:denominator. */
export const ptToMetres = (pt: number, denominator: number, userUnit = 1) =>
  (pt * userUnit * PT_TO_MM * denominator) / 1000;

export const COMMON_SCALES = [1, 2, 5, 10, 20, 25, 30, 40, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 1000];

/* ------------------------------------------------------------------ */
/* Grouping                                                            */
/* ------------------------------------------------------------------ */

export interface SizeCluster {
  wPt: number;
  hPt: number;
  count: number;
}

export type PdfGroup = PdfVectorGroupSummary & { paths: PdfPath[] };

export interface PdfAnalysis {
  groups: PdfGroup[];
  excluded: { frame: number; duplicates: number; background: number; hairline: number };
  warnings: string[];
}

const keyPt = (v: number) => Math.round(v * 20) / 20; // 0.05 pt

function dupKey(p: PdfPath): string {
  const pts = p.points.map(([x, y]) => `${keyPt(x)},${keyPt(y)}`);
  const fwd = pts.join(";");
  const rev = [...pts].reverse().join(";");
  const ring = p.closed ? "c" : "o";
  // Orientation-insensitive for open paths; ring start is ignored for rectangles via sorted points.
  if (p.closed) return `${ring}|${[...pts].sort().join(";")}`;
  return `${ring}|${fwd < rev ? fwd : rev}`;
}

export function analyzePdfPaths(
  paths: PdfPath[],
  page: { width: number; height: number },
  opts: { removeDuplicates?: boolean } = {}
): PdfAnalysis {
  const removeDup = opts.removeDuplicates !== false;
  const excluded = { frame: 0, duplicates: 0, background: 0, hairline: 0 };
  const warnings: string[] = [];
  const seen = new Set<string>();
  const map = new Map<string, PdfGroup>();

  for (const p of paths) {
    // white fills are masks/backgrounds, never quantities
    if (p.filled && !p.stroked && p.color === "FFFFFF") {
      excluded.background++;
      continue;
    }
    if (p.length < 0.2) {
      excluded.hairline++;
      continue;
    }
    // sheet border / title-block frame
    const bw = p.bbox[2] - p.bbox[0];
    const bh = p.bbox[3] - p.bbox[1];
    // compare long/short sides so a /Rotate-d page (view may be swapped) still matches its border
    const longP = Math.max(page.width, page.height), shortP = Math.min(page.width, page.height);
    if (p.closed && Math.max(bw, bh) >= longP * 0.8 && Math.min(bw, bh) >= shortP * 0.8) {
      excluded.frame++;
      continue;
    }
    if (removeDup) {
      const k = dupKey(p) + (p.stroked ? "s" : "f");
      if (seen.has(k)) {
        excluded.duplicates++;
        continue;
      }
      seen.add(k);
    }

    const lwBucket = Math.round(p.lineWidth * PT_TO_MM * 20) / 20; // 0.05 mm
    const dashCode = p.isDashed ? "dashed" : "solid";
    const key = p.layer ? `L:${p.layer}|${dashCode}` : `C:${p.color}|${lwBucket}|${p.stroked ? "s" : "f"}|${dashCode}`;
    let g = map.get(key);
    if (!g) {
      g = {
        id: `pdfg-${map.size + 1}`,
        label: p.layer ? tr("طبقة {0}{1}", [p.layer, p.isDashed ? tr(" (متقطع)") : '']) : tr("لون #{0} · سُمك {1} مم{2}{3}", [p.color, lwBucket.toFixed(2), p.stroked ? "" : tr(" · تعبئة"), p.isDashed ? tr(" · متقطع") : '']),
        layer: p.layer,
        color: p.color,
        lineWidthMm: lwBucket,
        pathCount: 0,
        lengthPt: 0,
        closedCount: 0,
        areaPt2: 0,
        rectCount: 0,
        filledCount: 0,
        sizeClusters: [],
        maxPathPt: 0,
        paths: [],
      };
      map.set(key, g);
    }
    g.pathCount++;
    g.lengthPt += p.length;
    g.maxPathPt = Math.max(g.maxPathPt, p.length);
    if (p.closed) {
      g.closedCount++;
      g.areaPt2 += p.area;
    }
    if (p.isRect) {
      g.rectCount++;
      const w = Math.min(bw, bh);
      const h = Math.max(bw, bh);
      const c = g.sizeClusters.find((s) => Math.abs(s.wPt - w) <= Math.max(0.3, w * 0.02) && Math.abs(s.hPt - h) <= Math.max(0.3, h * 0.02));
      if (c) c.count++;
      else g.sizeClusters.push({ wPt: w, hPt: h, count: 1 });
    }
    if (p.filled) g.filledCount++;
    g.paths.push(p);
  }

  const groups = [...map.values()].sort((a, b) => b.lengthPt - a.lengthPt);
  groups.forEach((g) => g.sizeClusters.sort((a, b) => b.count - a.count));

  if (excluded.duplicates > 0) warnings.push(tr("تم تجاهل {0} عنصراً مكرراً (خطوط مرسومة فوق بعضها) حتى لا تُحسب الكمية مرتين.", [excluded.duplicates]));
  if (excluded.frame > 0) warnings.push(tr("تم استبعاد {0} إطار/حدود لوحة من الحصر.", [excluded.frame]));
  if (groups.length === 0) warnings.push(tr("لم يُعثر على رسم متجهي في هذه الصفحة. غالباً الملف صورة ممسوحة ضوئياً؛ استخدم المعايرة اليدوية والقياس بالنقر."));
  if (paths.length > 0 && groups.length > 40) warnings.push(tr("عدد المجموعات كبير؛ الملف غالباً مُصدَّر بدون طبقات. ركّز على أكبر المجموعات طولاً."));

  return { groups, excluded, warnings };
}

/* ------------------------------------------------------------------ */
/* Scale detection / calibration                                       */
/* ------------------------------------------------------------------ */

export interface ScaleCandidate {
  denominator: number;
  /** unit the dimension numbers are written in */
  unit: "m" | "cm" | "mm";
  matches: number;
  total: number;
  /** Long dimensions (whole bays, overall sizes) explained by this scale: short ones match small lines by chance. */
  longMatches?: number;
  longTotal?: number;
}

export interface ScaleResult {
  textScale?: number;
  best?: ScaleCandidate;
  candidates: ScaleCandidate[];
  /** high: text scale and dimensions agree; medium: one source; low: nothing reliable */
  confidence: "high" | "medium" | "low";
  message: string;
}

const UNIT_TO_M = { m: 1, cm: 0.01, mm: 0.001 } as const;

export function parseDimensionNumbers(texts: string[]): number[] {
  const out: number[] = [];
  for (const raw of texts) {
    const t = raw
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))) // i18n-keep
      .replace(/٫/g, ".")
      .replace(/٬/g, "")
      .trim();
    if (!/^\d{1,6}([.,]\d{1,3})?$/.test(t)) continue;
    const v = parseFloat(t.replace(",", "."));
    if (Number.isFinite(v) && v > 0) out.push(v);
  }
  return out;
}

export function extractTextScale(text: string): number | undefined {
  const m = text.match(/(?:scale|مقياس(?:\s*الرسم)?|م\.?ر)?\s*[:：]?\s*1\s*[:/]\s*(\d{1,4})\b/i);
  if (!m) return undefined;
  const d = parseInt(m[1], 10);
  return d >= 1 && d <= 5000 ? d : undefined;
}

export function calibrateScale(
  paths: PdfPath[],
  numbers: number[],
  page: { width: number; height: number },
  textScale?: number,
  /** Numbers with their position: when given, each is paired with the dimension line drawn beside it. */
  placed?: PlacedNumber[]
): ScaleResult {
  // Strongest evidence first: a number and the dimension line it sits on. Matching numbers against lines of the same
  // length anywhere on the sheet found 1:476 on a footing plan whose 29800 bay is drawn 367.7 pt long (1:229.7).
  const dl = placed && placed.length >= 4 ? scaleFromDimensionLines(paths, placed) : undefined;
  if (dl && dl.agree >= 6 && dl.agree >= 1.3 * dl.rival) {
    const vals = placed!.map((p) => p.v);
    const maxV = Math.max(...vals);
    const decimals = vals.filter((v) => !Number.isInteger(v)).length > vals.length * 0.3;
    const denOf = (u: keyof typeof UNIT_TO_M) => (dl.unitsPerPt * UNIT_TO_M[u] * 1000) / PT_TO_MM;
    const plausible = (u: keyof typeof UNIT_TO_M) => denOf(u) >= 1 && denOf(u) <= 2000;
    const order: (keyof typeof UNIT_TO_M)[] = decimals && maxV < 1000 ? ["m", "cm", "mm"] : maxV >= 1000 ? ["mm", "cm", "m"] : ["cm", "mm", "m"];
    const byText = textScale ? order.find((u) => Math.abs(denOf(u) - textScale) <= textScale * 0.01) : undefined;
    const unit = byText || order.find(plausible);
    if (unit) {
      const raw = denOf(unit);
      const common = COMMON_SCALES.find((d) => Math.abs(raw - d) <= d * 0.006);
      const den = common ?? Math.round(raw * 10) / 10;
      const best: ScaleCandidate = { denominator: den, unit, matches: dl.agree, total: dl.paired };
      const reduced = !common ? tr(" (مقياس غير قياسي: غالباً لوحة صُغّرت عند الطباعة)") : "";
      const textNote = textScale && Math.abs(textScale - den) > den * 0.01 ? tr(" المكتوب 1:{0} لا يطابق خطوط الأبعاد (غالباً لتفصيلة أو قبل التصغير).", [textScale]) : "";
      return {
        textScale,
        best,
        candidates: [best],
        confidence: byText || (dl.agree >= 12 && dl.agree >= 2 * dl.rival) ? "high" : "medium",
        message: tr("المقياس 1:{0}{1} من {2} بُعداً يطابق كلٌّ منها خط البعد المرسوم بجانبه.{3} تحقق بقياس بُعد معروف.", [den, reduced, dl.agree, textNote]),
      };
    }
  }
  // edge lengths (points) bucketed to 0.1 pt
  const edges = new Map<number, number>();
  for (const p of paths) {
    const n = p.closed ? p.points.length : p.points.length - 1;
    for (let i = 0; i < n; i++) {
      const a = p.points[i];
      const b = p.points[(i + 1) % p.points.length];
      const l = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (l < 4) continue;
      const k = Math.round(l * 10);
      edges.set(k, (edges.get(k) || 0) + 1);
    }
  }
  const edgeKeys = [...edges.keys()].sort((a, b) => a - b);
  const has = (lenPt: number): boolean => {
    const tol = Math.max(0.6, lenPt * 0.012);
    const lo = Math.round((lenPt - tol) * 10);
    const hi = Math.round((lenPt + tol) * 10);
    // binary search first key >= lo
    let l = 0, r = edgeKeys.length;
    while (l < r) {
      const m = (l + r) >> 1;
      if (edgeKeys[m] < lo) l = m + 1;
      else r = m;
    }
    return l < edgeKeys.length && edgeKeys[l] <= hi;
  };

  // Grid bubbles (1, 2, 3 … 49) are written twice around a plan and look like dimensions: a dense run of small whole
  // numbers starting near 1 is the axis numbering, and matching it against drawn lengths "found" 1:100 on a 1:600 plan.
  const smallInts = [...new Set(numbers.filter((v) => Number.isInteger(v) && v >= 1 && v < 100))].sort((a, b) => a - b);
  const gridLike = smallInts.length >= 10 && smallInts[0] <= 3 && smallInts.length >= 0.6 * (smallInts[smallInts.length - 1] - smallInts[0] + 1);
  const usable = [...new Set(numbers)].filter((v) => v >= 0.2 && !(gridLike && Number.isInteger(v) && v < 100)).slice(0, 400);
  const maxSide = Math.max(page.width, page.height);
  // A dimension drawn this long on the sheet is rarely matched by coincidence; 1000 / 1005 / 1500 next to footings are.
  const LONG_PT = Math.max(60, maxSide * 0.05);
  const cands: ScaleCandidate[] = [];
  // length-weighted agreement: a long dimension matching is far stronger evidence than a short one
  const weight = new Map<ScaleCandidate, number>();
  for (const d of COMMON_SCALES) {
    for (const unit of ["m", "cm", "mm"] as const) {
      let matches = 0;
      let total = 0;
      let wMatch = 0;
      let wTotal = 0;
      let longMatches = 0;
      let longTotal = 0;
      for (const v of usable) {
        const metres = v * UNIT_TO_M[unit];
        const lenPt = (metres * 1000) / (PT_TO_MM * d);
        if (lenPt < 8 || lenPt > maxSide) continue;
        total++;
        wTotal += lenPt;
        const long = lenPt >= LONG_PT;
        if (long) longTotal++;
        if (has(lenPt)) {
          matches++;
          wMatch += lenPt;
          if (long) longMatches++;
        }
      }
      if (total >= 3 && matches > 0) {
        const c: ScaleCandidate = { denominator: d, unit, matches, total, longMatches, longTotal };
        weight.set(c, wMatch / wTotal + wMatch / (maxSide * 40));
        cands.push(c);
      }
    }
  }
  cands.sort((a, b) => (weight.get(b) || 0) - (weight.get(a) || 0) || b.matches - a.matches);

  // (1:100, metres) and (1:1, centimetres) predict identical lengths; physically only a plausible plan
  // scale is kept (largest denominator <= 500) so a building is not read as 20 cm wide.
  const ratioKey = (c: ScaleCandidate) => (UNIT_TO_M[c.unit] / c.denominator).toExponential(6);
  const byRatio = new Map<string, ScaleCandidate>();
  for (const c of cands) {
    const k = ratioKey(c);
    const cur = byRatio.get(k);
    const score = (x: ScaleCandidate) => (x.denominator <= 500 ? x.denominator : -x.denominator);
    if (!cur || score(c) > score(cur)) byRatio.set(k, c);
  }
  const allCands = cands;
  cands.splice(0, cands.length, ...[...byRatio.values()].sort((a, b) => (weight.get(b) || 0) - (weight.get(a) || 0) || b.matches - a.matches));

  // Non-standard scale (sheet shrunk to fit the paper, e.g. 1:157): when no common scale is convincing,
  // search a free pt-per-metre ratio proposed by (dimension value, long edge) pairs and keep it only if
  // it explains most of the dimension numbers (metres only).
  // Long dimensions decide between scales that both explain the short ones: on a footing plan 1000 / 1005 / 1500 matched
  // small lines at 1:200 and 1:250 alike, the "ambiguity" sent the sheet to the free search and it read 1:476 where the
  // 29800 bay, drawn 422 pt long, says 1:200.
  const ratio = (c: ScaleCandidate) => c.matches / c.total;
  const longOk = (c: ScaleCandidate) => (c.longMatches || 0) >= 2 && (c.longMatches || 0) >= 0.75 * (c.longTotal || 0);
  const lead = cands[0];
  const longLed =
    !!lead && lead.matches >= 6 && ratio(lead) >= 0.85 && longOk(lead) &&
    !cands.slice(1).some((c) => ratio(c) >= ratio(lead) - 0.15 && (c.longMatches || 0) >= (lead.longMatches || 0) - 1);
  const convincing =
    longLed ||
    (!!cands[0] &&
      cands[0].matches >= 3 &&
      cands[0].matches / cands[0].total >= 0.5 &&
      !cands.slice(1).some((c) => c.matches * 1.5 > cands[0].matches));
  // A scale written on the sheet often belongs to one detail ("SCALE 1:20" under a footing detail) while the plan
  // itself is drawn — or printed shrunk — at another. Trust the text only when no other scale explains clearly
  // more of the drawing's dimensions (a real villa sheet: "1:20" matched 8 numbers, the plan's scale 40).
  const textCand = textScale ? cands.find((c) => c.denominator === textScale) : undefined;
  const rival = textScale ? cands.find((c) => c.denominator !== textScale && c.matches >= Math.max(9, (textCand?.matches || 0) * 2)) : undefined;
  const trustText = !!textScale && !rival;
  if (!convincing && !trustText) {
    const longEdges = [...new Set(edgeKeys.filter((k) => k >= 600).map((k) => Math.round(k / 2) / 5))].slice(-200);
    let top: { r: number; matches: number; total: number; unit: "m" | "cm" | "mm"; lm: number; lt: number } | undefined;
    for (const unit of ["m", "mm", "cm"] as const) {
      // values in metres; bubble numbers (1..9) and tiny values are noise, keep plausible plan dimensions
      const vals = [...new Set(usable.map((v) => Math.round(v * UNIT_TO_M[unit] * 1000) / 1000))].filter((v) => v >= 1 && v <= 200).slice(0, 60);
      if (vals.length < 12) continue;
      const seen = new Set<number>();
      for (const v of vals) {
        for (const L of longEdges) {
          const r = L / v; // pt per metre
          const den = 1000 / (PT_TO_MM * r);
          if (den < 20 || den > 1000) continue;
          const rk = Math.round(r * 20) / 20;
          if (seen.has(rk)) continue;
          seen.add(rk);
          let m = 0;
          let t = 0;
          let lm = 0;
          let lt = 0;
          for (const w of vals) {
            const l = w * rk;
            if (l < 20 || l > maxSide) continue;
            t++;
            if (l >= LONG_PT) lt++;
            if (has(l)) { m++; if (l >= LONG_PT) lm++; }
          }
          if (t >= 12 && (!top || m > top.matches || (m === top.matches && t < top.total))) top = { r: rk, matches: m, total: t, unit, lm, lt };
        }
      }
    }
    // A ratio found this way must also explain the long dimensions: short ones fit almost any ratio somewhere.
    if (top && top.matches >= 9 && top.matches / top.total >= 0.7 && top.lm >= 2 && top.lm >= 0.75 * top.lt) {
      const den = Math.round((1000 / (PT_TO_MM * top.r)) * 10) / 10;
      const free: ScaleCandidate = { denominator: den, unit: top.unit, matches: top.matches, total: top.total };
      return {
        textScale,
        best: free,
        candidates: [free, ...cands.slice(0, 4)],
        confidence: "medium",
        message: tr("مقياس غير قياسي ≈1:{0} من مطابقة {1} من {2} بُعداً مع الرسم (اللوحة مصغّرة على الورقة).{3} تحقق بقياس بُعد معروف.", [Math.round(den), top.matches, top.total, textScale ? tr(" المكتوب 1:{0} يخص تفصيلة على اللوحة لا المسقط.", [textScale]) : ""]),
      };
    }
  }

  const best = cands[0];
  const second = cands.find((c) => c.denominator !== best?.denominator);
  const dimsAgree = (longLed && best === lead) || (!!best && best.matches >= 3 && (best.matches / best.total >= 0.3) && (!second || best.matches >= second.matches * 1.5));
  const textMatches = textScale ? allCands.find((c) => c.denominator === textScale) : undefined;

  if (trustText && textMatches && textMatches.matches >= 3) {
    return { textScale, best: textMatches, candidates: cands.slice(0, 5), confidence: "high", message: tr("المقياس 1:{0} مكتوب في اللوحة ومطابق للأبعاد المقروءة ({1} بُعداً).", [textScale, textMatches.matches]) };
  }
  if (textScale && best && dimsAgree && best.denominator !== textScale) {
    return { textScale, best, candidates: cands.slice(0, 5), confidence: "low", message: tr("تحذير: مكتوب 1:{0} لكن الأبعاد المرسومة تطابق 1:{1}. تحقق من المقياس قبل الاعتماد.", [textScale, best.denominator]) };
  }
  if (dimsAgree) {
    return { textScale, best, candidates: cands.slice(0, 5), confidence: "medium", message: tr("المقياس المحتمل 1:{0} من مطابقة {1} بُعداً مع الرسم{2}.", [best!.denominator, best!.matches, textScale ? "" : tr(" (لم يُكتب مقياس في اللوحة)")]) };
  }
  if (textScale) {
    return { textScale, candidates: cands.slice(0, 5), confidence: "medium", message: tr("المقياس 1:{0} مكتوب في اللوحة ولم يمكن التحقق منه بالأبعاد. عاير بقياس بُعد معروف.", [textScale]) };
  }
  return { candidates: cands.slice(0, 5), confidence: "low", message: tr("تعذر تحديد المقياس تلقائياً. أدخله يدوياً أو عاير بقياس بُعد معروف.") };
}

/** Manual calibration: user says "this measured length is really X metres". */
export function denominatorFromKnownLength(lengthPt: number, realMetres: number): number {
  if (!(lengthPt > 0) || !(realMetres > 0)) return NaN;
  return (realMetres * 1000) / (lengthPt * PT_TO_MM);
}

/* ------------------------------------------------------------------ */
/* Quantities                                                          */
/* ------------------------------------------------------------------ */

export type GroupMode = "skip" | "length" | "area" | "count";

export interface GroupAssignment {
  groupId: string;
  mode: GroupMode;
  category: string;
  description: string;
  /** for length mode: multiply by height (m) to get a wall/formwork area instead of metres */
  height?: number;
  /** for count mode: only closed rectangles of this size cluster index; undefined = all closed shapes */
  clusterIndex?: number;
  /** for area mode: only closed shapes (default true) */
  unitPrice?: number;
}

export interface MeasuredGroup {
  lengthM: number;
  areaM2: number;
  count: number;
}

export function measureGroup(g: PdfVectorGroupSummary, denominator: number, userUnit = 1, clusterIndex?: number): MeasuredGroup {
  const k = ptToMetres(1, denominator, userUnit);
  if (clusterIndex != null && g.sizeClusters[clusterIndex]) {
    const c = g.sizeClusters[clusterIndex];
    return { lengthM: 2 * (c.wPt + c.hPt) * c.count * k, areaM2: c.wPt * c.hPt * c.count * k * k, count: c.count };
  }
  return { lengthM: g.lengthPt * k, areaM2: g.areaPt2 * k * k, count: g.closedCount };
}

const r2 = (n: number) => Math.round(Number((n * 100).toPrecision(12))) / 100;

export function buildPdfItems(args: {
  groups: PdfVectorGroupSummary[];
  assignments: GroupAssignment[];
  denominator: number;
  userUnit?: number;
  sheetId: string;
  sheetCode?: string;
  pageNumber: number;
  idFactory?: () => string;
}): TakeoffItem[] {
  const { groups, assignments, denominator, sheetId, pageNumber } = args;
  const mkId = args.idFactory || (() => `pdf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const items: TakeoffItem[] = [];
  for (const a of assignments) {
    if (a.mode === "skip") continue;
    const g = groups.find((x) => x.id === a.groupId);
    if (!g) continue;
    const m = measureGroup(g, denominator, args.userUnit || 1, a.clusterIndex);
    let quantity = 0;
    let unit = "";
    let dimensionType: TakeoffItem["dimensionType"] = "linear";
    let formula = "";
    if (a.mode === "length") {
      if (a.height && a.height > 0) {
        quantity = r2(m.lengthM * a.height);
        unit = "م²";
        dimensionType = "area";
        formula = tr("{0} م × {1} م", [r2(m.lengthM), a.height]);
      } else {
        quantity = r2(m.lengthM);
        unit = "م.ط";
        formula = tr("{0} م", [r2(m.lengthM)]);
      }
    } else if (a.mode === "area") {
      quantity = r2(m.areaM2);
      unit = "م²";
      dimensionType = "area";
      formula = tr("{0} م²", [r2(m.areaM2)]);
    } else {
      quantity = m.count;
      unit = "عدد";
      dimensionType = "count";
      formula = tr("{0} عدد", [m.count]);
    }
    if (!(quantity > 0)) continue;
    items.push({
      id: mkId(),
      sheetId,
      sheetCode: args.sheetCode,
      itemCode: `PDF-${items.length + 1}`,
      description: a.description || g.label,
      category: a.category,
      dimensionType,
      location: tr("صفحة {0}", [pageNumber]),
      count: a.mode === "count" ? m.count : 1,
      quantity,
      unit,
      unitPrice: a.unitPrice || 0,
      totalPrice: r2(quantity * (a.unitPrice || 0)),
      formula,
      notes: tr("مستخرج من رسم PDF المتجه بمقياس 1:{0} — يتطلب مراجعة هندسية", [denominator]),
      isVerified: false,
      reviewStatus: "needs_review",
      extractionSource: "pdf_vector",
      sourceEvidence: tr("{0} — {1} عنصر", [g.label, g.pathCount]),
      sourceDetails: { layer: g.layer || g.label, entityType: "pdf_path", pageNumber },
    } as TakeoffItem);
  }
  return items;
}

/** Heuristic suggestion only; the user always confirms. */
export function suggestRole(g: PdfVectorGroupSummary, denominator: number): { mode: GroupMode; hint: string } {
  const k = ptToMetres(1, denominator);
  const top = g.sizeClusters[0];

  // Categorise by the drawing's own layer name only (a colour bucket's label is our text, not the drawing's).
  // Whole-word "col" forms: COL, COLS, COL1, COLUMN — never COLD, COLOR, PROTOCOL.
  const layerName = (g.layer || "").toLowerCase();

  if (/(^|[^a-z])(cols?\d*|colum\w*|colmn\w*)([^a-z]|$)|أعمدة|قواعد|عمود/.test(layerName)) {
    return { mode: "count", hint: tr("يُصنف كأعمدة أو قواعد بناءً على اسم الطبقة (عدد/حجم)") };
  }
  if (/wall|جدار|حائط|جدران|مباني/.test(layerName)) {
    return { mode: "length", hint: tr("يُصنف كجدران بناءً على اسم الطبقة (طول/مساحة بناء)") };
  }
  if (/door|window|أبواب|شبابيك|نافذة|باب/.test(layerName)) {
    return { mode: "count", hint: tr("يُصنف كأبواب/شبابيك بناءً على اسم الطبقة (عدد)") };
  }
  if (/slab|floor|بلاط|سقف|أرضيات/.test(layerName)) {
    return { mode: "area", hint: tr("يُصنف كبلاطات/أرضيات بناءً على اسم الطبقة (مساحة)") };
  }

  // Geometric heuristics fallback
  if (top && top.count >= 2 && top.wPt * k >= 0.15 && top.hPt * k <= 1.5 && g.rectCount >= g.pathCount * 0.6) {
    return { mode: "count", hint: tr("يبدو أعمدة/قواعد: {0} عنصراً بمقاس {1}×{2} م", [top.count, (top.wPt * k).toFixed(2), (top.hPt * k).toFixed(2)]) };
  }
  if (g.closedCount >= g.pathCount * 0.6 && g.areaPt2 > 0) {
    return { mode: "area", hint: tr("أشكال مغلقة كبيرة — غالباً غرف/بلاطات (مساحة)") };
  }
  return { mode: "length", hint: tr("خطوط ممتدة — غالباً جدران/جسور/تمديدات (طول)") };
}

/** Compact, persistable summary of one page (no raw paths). */
/**
 * Stage pixels per PDF point. The page image is fitted (contain) into the stage; a page stored portrait with /Rotate 90
 * or 270 renders landscape, so its rendered width is the stored height. Without the rotation (sheets read before it was
 * kept) the rendered image's own aspect tells it. Using the stored size on a rotated page made lengths 16% long.
 */
export function stagePxPerPt(
  v: { pageWidthPt: number; pageHeightPt: number; pageRotate?: number },
  stageW: number,
  stageH: number,
  imageAspect?: number
): number {
  let w = v.pageWidthPt, h = v.pageHeightPt;
  const rotated = v.pageRotate !== undefined
    ? Math.abs(v.pageRotate) % 180 === 90
    : !!imageAspect && Math.abs(w - h) > 1 && imageAspect > 1 !== w / h > 1;
  if (rotated) [w, h] = [h, w];
  return Math.min(stageW, (stageH * w) / h) / w;
}

export function summarizePdfPage(args: {
  analysis: PdfAnalysis;
  page: { width: number; height: number };
  userUnit: number;
  truncated: boolean;
  scale: ScaleResult;
  numbers: number[];
}): PdfVectorSummary {
  const { analysis, scale } = args;
  return {
    pageWidthPt: args.page.width,
    pageHeightPt: args.page.height,
    userUnit: args.userUnit,
    groups: analysis.groups.slice(0, 60).map(({ paths, ...g }) => ({
      ...g,
      sizeClusters: g.sizeClusters.slice(0, 12),
      preview: buildPreview(paths, args.page),
    })),
    excluded: analysis.excluded,
    warnings: [...analysis.warnings, ...(args.truncated ? [tr("الرسم كبير جداً؛ قُرئ جزء منه فقط. قسّم المخطط أو صدّر طبقات أقل.")] : [])],
    truncated: args.truncated,
    textScale: scale.textScale,
    detectedDenominator: scale.best?.denominator,
    scaleConfidence: scale.confidence,
    scaleMessage: scale.message,
    dimensionNumbers: args.numbers.slice(0, 400),
  };
}

/** Evenly sampled segments (max ~300) normalised to page width, y from the top. */
export function buildPreview(paths: PdfPath[], page: { width: number; height: number }, maxSegs = 300): number[] {
  const segs: number[] = [];
  let total = 0;
  for (const p of paths) total += Math.max(0, p.closed ? p.points.length : p.points.length - 1);
  const stride = Math.max(1, Math.ceil(total / maxSegs));
  const r = (v: number) => Math.round(v * 1000) / 1000;
  let k = 0;
  for (const p of paths) {
    const n = p.closed ? p.points.length : p.points.length - 1;
    for (let i = 0; i < n; i++, k++) {
      if (k % stride) continue;
      const a = p.points[i];
      const b = p.points[(i + 1) % p.points.length];
      segs.push(r(a[0] / page.width), r(1 - a[1] / page.height) * (page.height / page.width), r(b[0] / page.width), r(1 - b[1] / page.height) * (page.height / page.width));
    }
  }
  return segs.map((v) => Math.round(v * 1000) / 1000);
}

/* ------------------------------------------------------------------ */
/* Scale from dimension lines: each number paired with the line drawn  */
/* right beside it, not with any line of that length on the sheet.     */
/* ------------------------------------------------------------------ */

/** A dimension-like number where it is written (PDF user space, same as the vector paths). */
export interface PlacedNumber { v: number; x: number; y: number; vertical: boolean; size: number }

/** Numbers from pdf.js text items, with their position and direction; `fix` undoes mirrored Arabic digits. */
export function placedNumbers(items: any[], fix?: (s: string) => string): PlacedNumber[] {
  const out: PlacedNumber[] = [];
  for (const it of items || []) {
    const raw = typeof it?.str === "string" ? it.str.trim() : "";
    if (!raw || !Array.isArray(it.transform)) continue;
    const [v] = parseDimensionNumbers([fix ? fix(raw) : raw]);
    if (!(v >= 0.2)) continue;
    const [a, b, , , e, f] = it.transform as number[];
    out.push({ v, x: e, y: f, vertical: Math.abs(b) > Math.abs(a), size: Math.hypot(a, b) || 2 });
  }
  return out;
}

export interface DimLineScale {
  /** written units per PDF point along the drawing */
  unitsPerPt: number;
  /** numbers whose own dimension line agrees with unitsPerPt */
  agree: number;
  /** numbers that had a dimension line beside them */
  paired: number;
  /** strongest other ratio, as numbers agreeing with it */
  rival: number;
}

export function scaleFromDimensionLines(paths: PdfPath[], placed: PlacedNumber[]): DimLineScale | undefined {
  if (placed.length < 4) return undefined;
  const segs: { h: boolean; c: number; lo: number; hi: number; len: number }[] = [];
  for (const p of paths) {
    if (!p.stroked && !p.filled) continue;
    const n = p.closed ? p.points.length : p.points.length - 1;
    for (let i = 0; i < n; i++) {
      const a = p.points[i];
      const b = p.points[(i + 1) % p.points.length];
      const dx = Math.abs(a[0] - b[0]);
      const dy = Math.abs(a[1] - b[1]);
      if (dy < 0.3 && dx >= 10) segs.push({ h: true, c: (a[1] + b[1]) / 2, lo: Math.min(a[0], b[0]), hi: Math.max(a[0], b[0]), len: dx });
      else if (dx < 0.3 && dy >= 10) segs.push({ h: false, c: (a[0] + b[0]) / 2, lo: Math.min(a[1], b[1]), hi: Math.max(a[1], b[1]), len: dy });
    }
  }
  if (!segs.length) return undefined;
  // Each number: lines parallel to its text, a few text heights from it, running past it on both sides.
  const per: number[][] = [];
  for (const t of placed) {
    const reach = Math.max(10, t.size * 3);
    const along = t.vertical ? t.y : t.x;
    const across = t.vertical ? t.x : t.y;
    const ks = new Set<number>();
    for (const s of segs) {
      if (s.h === t.vertical) continue;
      if (Math.abs(s.c - across) > reach) continue;
      if (along < s.lo - t.size || along > s.hi + t.size) continue;
      ks.add(t.v / s.len);
    }
    if (ks.size && ks.size <= 12) per.push([...ks]);
  }
  if (per.length < 4) return undefined;
  const agreeing = (k: number) => per.filter((ks) => ks.some((x) => Math.abs(x - k) <= k * 0.015)).length;
  let best = 0, bestK = 0;
  for (const ks of per) for (const k of ks) { const n = agreeing(k); if (n > best) { best = n; bestK = k; } }
  if (best < 4) return undefined;
  // Refine: median of the agreeing ratios.
  const close = per.map((ks) => ks.find((x) => Math.abs(x - bestK) <= bestK * 0.015)).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
  const k = close[Math.floor(close.length / 2)];
  let rival = 0;
  for (const ks of per) for (const x of ks) if (Math.abs(x - k) > k * 0.05) rival = Math.max(rival, agreeing(x));
  return { unitsPerPt: k, agree: best, paired: per.length, rival };
}
