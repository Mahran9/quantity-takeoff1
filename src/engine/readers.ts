import { BlueprintSheet } from "../types";
import { extractEngineeringQuantitiesFromDxf, isIgnoredLayer } from "../utils/dxfParser";
import { LabelledQty } from "../utils/ocrLabels";
import { Candidate } from "./candidate";
import { readCadMembers } from "./cadMembers";
import { readCadWalls } from "./walls";
import { measureGroup, ptToMetres, suggestRole } from "../utils/pdfPlan";
import { pdfScaleDenominator } from "../utils/sheetScale";
import { t, isEn } from "../i18n";

/** CAD geometry reader: layers, closed shapes, blocks (already parsed when the file was uploaded). */
export interface CadAssumptions { wallHeight?: number; footingDepth?: number; slabThickness?: number; floorSlabThickness?: number; storeyHeight?: number;
  /** The mark the person said stands for one steel column base (e.g. C2): counts base plates and anchors. */
  steelBaseMark?: string;
  /** Natural ground to the underside of the blinding (m): excavation and backfill. */
  excavationDepth?: number;
  /** The wall plan that was built, numbered as the walls reader lists the file's plans (largest first). */
  wallPlan?: number }

export function readCad(sheet: BlueprintSheet, a: CadAssumptions = {}): Candidate[] {
  const dxf = sheet.dxfData;
  if (!dxf) return [];
  const members = readCadMembers(dxf, { storeyHeight: a.storeyHeight, slabThickness: a.slabThickness });
  const memberLayers = new Set(members.flatMap((m) => (m.layer || "").split("، ")));
  const generic: Candidate[] = extractEngineeringQuantitiesFromDxf(dxf, {
    defaultWallHeight: a.wallHeight || a.storeyHeight || 0,
    defaultFootingDepth: a.footingDepth || 0,
    defaultSlabThickness: a.slabThickness || 0,
    defaultFloorSlabThickness: a.floorSlabThickness || 0,
    includeClosedPerimeter: true,
  }).map((q: any) => {
    // The caveat after "؛" ("thickness not given", "size comes from the schedule"…) belongs in the evidence line,
    // not in the BOQ description that ends up in the quotation.
    const m = /^(.*?)\s*؛\s*(.*(?:غير محدد|يؤخذ|يحتاج|غير مستنتج).*)$/.exec(String(q.description || ""));
    const description = m ? m[1] : q.description;
    const caveat = m ? m[2] : "";
    return {
    id: `cad-${q.id}`,
    description,
    category: q.suggestedCategory,
    dim: q.type,
    unit: q.unit,
    quantity: q.value,
    sources: ["cad"],
    confidence: q.selected === false ? "low" : "medium",
    evidence: t("هندسة الملف — الطبقة {0}{1}{2}", [q.layer, q.formula ? `: ${q.formula}` : "", caveat ? ` — ${caveat}` : ""]),
    checks: [],
    selected: q.selected !== false,
    layer: q.layer,
    formula: q.formula,
    count: q.count,
    length: q.length,
    width: q.width,
    height: q.height,
  };
  });
  // The beam outlines are now measured as beams (m³); the same layer's raw line length would be a second count.
  for (const c of generic)
    if (c.layer && memberLayers.has(c.layer) && c.selected) {
      c.selected = false;
      c.checks = [...c.checks, t("خطوط هذه الطبقة حُسبت كمرات بالمتر المكعب في بند الكمرات")];
    }
  // Once the members are measured from schedules × plans, layer totals for concrete (a stray outline on a footing
  // layer, a count of column rectangles) and bar lengths drawn in details are not quantities beside them.
  if (members.length)
    for (const c of generic)
      if (c.selected && (/خرسان/.test(c.category) || /حديد التسليح/.test(c.category) || /colum|عمود|أعمدة/i.test(`${c.layer} ${c.description}`)) && !(isEn() ? /معدني|steel (structure|purlin)|I-beam|HEA|IPE/i : /معدني|HEA|IPE/i).test(c.description)) {
        c.selected = false;
        c.checks = [...c.checks, t("الخرسانة محسوبة من جداول المقاسات وعلامات المخططات في بنود أدق؛ هذا مجموع طبقة فقط")];
      }
  // A unit inferred from the drawing's size (no header, or a header the geometry contradicts) is a guess, not a
  // verified scale: every measured line waits for the person to confirm the unit. Counts do not depend on it.
  const u = dxf.unitInfo;
  if (u?.guessed)
    for (const c of [...members, ...generic])
      if (c.dim !== "count" && c.unit !== "عدد") {
        c.review = true;
        if (c.confidence === "high") c.confidence = "medium";
        const why = t("وحدة الرسم مستنتجة وليست مؤكدة ({0})؛ أكدها من «وحدة الملف» عند الرفع قبل الاعتماد", [u.name]);
        if (!c.checks.includes(why)) c.checks = [...c.checks, why];
      }
  // Walls measured once per wall (faces paired, by thickness). When the layer reader already found the two faces and
  // halved its length («÷ 2»), its line stands and these are not added; when it took the raw length of both faces,
  // its line is unticked and the paired walls replace it.
  const isWall = (c: Candidate) => /مباني|بلوك|جدران/.test(c.category || "");
  const halved = (c: Candidate) => /÷ 2/.test(`${c.formula || ""} ${c.evidence || ""}`);
  let walls = readCadWalls(dxf, { storeyHeight: a.wallHeight || a.storeyHeight, wallPlan: a.wallPlan });
  if (walls.length && generic.some((c) => c.selected && isWall(c) && halved(c))) walls = [];
  if (walls.length)
    for (const c of generic)
      if (c.selected && isWall(c)) {
        c.selected = false;
        c.checks = [...c.checks, "طول الخطوط الخام على طبقة الجدران يعدّ وجهي كل جدار؛ الجدران مقاسة مرة واحدة بسمكها في بنود المباني"];
      }
  return [...members, ...walls, ...generic];
}

/** Printed numbers (area labels, summary tables) read by OCR. */
export function fromOcr(found: LabelledQty[]): Candidate[] {
  let seq = 0;
  return found.map((q, i) => ({
    id: `ocr-${i}`,
    description: q.kind === "area-label" ? t("{0} — مساحة مدوّنة رقم {1}", [q.label, ++seq]) : t("{0} (من جدول اللوحة)", [q.label]),
    category: "أعمال متنوعة أخرى",
    dim: q.unit === "م³" ? "volume" : q.unit === "م²" ? "area" : q.unit === "م.ط" ? "linear" : "count",
    unit: q.unit,
    quantity: q.value,
    sources: ["ocr"],
    confidence: "medium",
    evidence: t("السطر المقروء: «{0}»", [q.raw]),
    checks: [],
    selected: true,
  }));
}

/**
 * Vector PDF reader: line groups measured at the scale found by matching the drawing's own dimension
 * numbers. Only used when a scale was actually detected; a low-confidence scale yields nothing, because
 * a wrong scale would silently scale every quantity.
 */
export function readPdf(sheet: BlueprintSheet): Candidate[] {
  const v = sheet.pdfVector;
  const den = pdfScaleDenominator(v);
  if (!v || !den) return [];
  const sure = v.scaleConfidence === "high";
  const out: Candidate[] = [];
  // Keep every group found in the page summary. The old top-eight limit silently dropped
  // most takeoff candidates on busy drawings and made the result look like a successful read.
  const groups = [...v.groups].sort((a, b) => b.lengthPt - a.lengthPt);
  groups.forEach((g, i) => {
    const role = suggestRole(g, den);
    // A colour, line weight, or closed outline does not identify a construction item, so anonymous length/area
    // buckets stay review-only. Two things are safe to preselect: a layer the drawing itself named, and repeated
    // identical shapes (e.g. 8 squares of 1.50×1.50) measured at a scale verified from the dimension numbers.
    // Axes, dimensions, text, hatching, title blocks: the same helper layers DXF ignores never carry quantities.
    if (g.layer && isIgnoredLayer(g.layer)) return;
    // "0", "11", "ev" are not names that say what the lines are; a real name has a word in it.
    const named = Boolean(g.layer && /[A-Za-z؀-ۿ]{3,}/.test(g.layer) && !/^(0|default|layer\s*\d*)$/i.test(g.layer.trim()));
    // A named layer tells what the lines are, but adding up its lines is still not a BOQ length or area (both faces of
    // a wall, hatch borders, details drawn at another scale): lengths and areas wait for the person even when named.
    // Only counts of repeated identical shapes on a layer the drawing named are preselected: a colour bucket of equal
    // rectangles may be necks inside footings, symbols or a legend (Rawafid P5: 18 double necks read as «columns»), and a
    // count is never how concrete is priced. "trusted" keeps the readable description.
    const trusted = named || (sure && role.mode === "count");
    const preselect = sure && role.mode === "count" && named;
    const push = (q: number, mode: string, hint: string, idSuffix: string, count?: number) => {
      if (!(q > 0)) return;
      out.push({
        id: `pdf-${g.id}-${i}${idSuffix}`,
        // What the item is comes first; a colour/thickness label means nothing to the reader, so it goes last.
        description: !trusted
          ? t("خطوط غير مسمّاة ({0}) — مجموع كل الخطوط بهذا اللون والسمك", [g.label])
          : named ? `${g.label} — ${hint}` : `${hint} — ${g.label}`,
        category: "أعمال متنوعة أخرى",
        dim: mode === "count" ? "count" : mode === "area" ? "area" : "linear",
        unit: mode === "count" ? "عدد" : mode === "area" ? "م²" : "م.ط",
        quantity: Number(q.toFixed(2)),
        sources: ["pdf"],
        // A group named by the drawing's own layer is an element; a bare colour/thickness bucket is every line of that
        // look added together (hatching, text outlines, furniture) and must never reach the BOQ unless the person picks it.
        confidence: sure && trusted ? "medium" : "low",
        evidence: t("رسم PDF متجه بمقياس 1:{0} ({1}) — {2} عنصر", [den, sure ? t("مؤكَّد من أرقام الأبعاد") : t("تقدير يحتاج تأكيد"), g.pathCount]),
        checks: mode === "count" && !named ? [t("أشكال متساوية بنفس اللون والسمك فقط، لا طبقة تسمّيها: قد تكون رقاباً داخل القواعد أو رموزاً؛ وعدد الأعمدة والقواعد ليس كمية تسعير (الخرسانة بالمتر المكعب)")] : [],
        selected: preselect,
        layer: g.layer || g.label,
        named: !!g.layer,
        count,
      } as Candidate);
    };
    if (role.mode === "count") {
      // One line per size (F1, F2 …): footings/columns of different sizes are different items.
      const k = ptToMetres(1, den, v.userUnit || 1);
      g.sizeClusters.slice(0, 5).forEach((c, ci) => {
        if (c.count < 1) return;
        push(c.count, "count", t("أعمدة/قواعد بمقاس {0}×{1} م ({2} عنصراً)", [(c.wPt * k).toFixed(2), (c.hPt * k).toFixed(2), c.count]), `-c${ci}`, c.count);
      });
      return;
    }
    const m = measureGroup(g, den, v.userUnit || 1);
    push(role.mode === "area" ? m.areaM2 : m.lengthM, role.mode, role.hint, "");
  });
  return out;
}
