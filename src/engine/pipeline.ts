import { BlueprintSheet } from "../types";
import { fromOcr, readCad, readPdf, CadAssumptions } from "./readers";
import { readMarks } from "./marks";
import { readOpeningSets } from "./openingSets";
import { reconcile } from "./reconcile";
import { Candidate, mergeRepeatedMarks } from "./candidate";
import { scheduleVolumes } from "./schedules";
import { steelTonnage } from "./steelTonnage";
import { applyTrustGates } from "./trustGates";
import { readWrittenSizes } from "./writtenSizes";
import { crossCheckLabelledSteel, readLabelledSteel, readPurlinFamily } from "./labelledSteel";
import { LabelledQty } from "../utils/ocrLabels";
import { needsOcrTokens, OcrPage, ocrWordsToTokens } from "../utils/ocrTokens";
import { readBasePlates } from "./basePlates";
import { earthworks } from "./earthworks";
import { readLabelledBeams } from "./rcBeams";
import { dropCrossFileCopies } from "./crossFile";
import { t } from "../i18n";

export interface TakeoffRun {
  perSheet: { sheetId: string; cands: Candidate[] }[];
  /** Readings that were not certain enough to be ticked (wait in «راجع»). */
  toReview: number;
  ocrLabels: number;
  ocrFailures: number;
  /** Sheets that gave at least one ticked reading: their earlier automatic lines are replaced by this run. */
  touched: string[];
  /** Words read by OCR on pages drawn as outlines, kept on the sheet so the next run does not read them again. */
  ocrTokens: { sheetId: string; tokens: NonNullable<BlueprintSheet["visualTokens"]> }[];
}

/**
 * Reads one page by OCR (browser: the page image; bench: the PDF page rendered in node). Returns null when the sheet has
 * no image to read. An older caller may return the printed-number labels alone.
 */
export type OcrReader = (sheet: BlueprintSheet, wantWords: boolean) => Promise<OcrPage | LabelledQty[] | null>;

/**
 * The whole "read and take off" chain, free of React so the app, the tests and the real-project benchmark run the
 * very same code: per-sheet readers → reconcile → one line per mark family → schedule volumes → steel tonnage.
 * `ocr` is optional (browser only): it reads printed numbers on sheets that have no text layer.
 */
export async function runTakeoff(
  sheetList: BlueprintSheet[],
  scope: BlueprintSheet[],
  eff: CadAssumptions,
  ocr?: OcrReader
): Promise<TakeoffRun> {
  let toReview = 0, ocrLabels = 0, ocrFailures = 0;
  const touched: string[] = [];
  // OCR first, once per page: printed-number labels where the page has (almost) no text layer at all (scans), and words
  // with their positions where schedules and dimensions are outlines, so the schedule and mark readers below see them.
  const ocrTokens: TakeoffRun["ocrTokens"] = [];
  const labelsBySheet = new Map<string, LabelledQty[]>();
  if (ocr) {
    const augmented = new Map<string, BlueprintSheet>();
    for (const sh of scope) {
      if (sh.dxfData) continue;
      const wantLabels = (sh.visualTokens?.length ?? 0) < 20;
      const wantWords = needsOcrTokens(sh);
      if (!wantLabels && !wantWords) continue;
      try {
        const r = await ocr(sh, wantWords);
        if (!r) continue;
        const page: OcrPage = Array.isArray(r) ? { labels: r } : r;
        if (wantLabels) { labelsBySheet.set(sh.id, page.labels); ocrLabels += page.labels.length; }
        if (wantWords && page.words?.length && page.width && page.height) {
          const tokens = ocrWordsToTokens({ words: page.words, width: page.width, height: page.height }, sh.visualTokens || []);
          if (tokens.length) {
            augmented.set(sh.id, { ...sh, visualTokens: [...(sh.visualTokens || []), ...tokens] });
            ocrTokens.push({ sheetId: sh.id, tokens });
          }
        }
      } catch {
        ocrFailures++;
      }
    }
    if (augmented.size) {
      sheetList = sheetList.map((s) => augmented.get(s.id) || s);
      scope = scope.map((s) => augmented.get(s.id) || s);
    }
  }
  const perSheet: { sheetId: string; code: string; cands: Candidate[] }[] = [];
  for (const sh of scope) {
    let cands: Candidate[] = [];
    try {
      if (sh.dxfData) {
        cands = readCad(sh, eff);
        // Block walls are measured and priced by area: when a wall layer has its area line, its running length is not ticked.
        const areaLayers = new Set(cands.filter((c) => c.unit === "م²" && /مباني|بلوك/.test(c.category || "")).map((c) => c.layer));
        cands = cands.map((c) => (c.unit === "م.ط" && /مباني|بلوك/.test(c.category || "") && areaLayers.has(c.layer) ? { ...c, selected: false } : c));
      } else {
        cands = [...(sh.pdfVector ? readPdf(sh) : []), ...readMarks(sh), ...readOpeningSets(sh), ...readWrittenSizes(sh), ...readLabelledSteel(sh, sheetList), ...readPurlinFamily(sh, sheetList), ...readLabelledBeams(sh, sheetList)];
        const labels = labelsBySheet.get(sh.id);
        if (labels) cands.push(...fromOcr(labels));
      }
    } catch { cands = []; }
    const all = reconcile(cands).filter((c) => c.quantity > 0);
    // Only what the readers marked certain is ticked; the rest waits for the person in «راجع».
    const chosen = all.filter((c) => c.selected);
    toReview += all.length - chosen.length;
    perSheet.push({ sheetId: sh.id, code: sh.code, cands: chosen });
    if (chosen.length) touched.push(sh.id);
  }
  // Plan, sections and schedules repeat the same marks: one line per family, never the sum of the sheets.
  const merged = mergeRepeatedMarks(perSheet);
  const vol = scheduleVolumes(sheetList, merged, { footingDepth: eff.footingDepth, storeyHeight: eff.storeyHeight, excavationDepth: eff.excavationDepth, steelBaseMark: eff.steelBaseMark });
  const final = merged.map(({ sheetId, cands }) => ({
    sheetId,
    cands: [
      ...vol.lines.filter((l) => l.sheetId === sheetId).map((l) => l.cand),
      ...cands.filter((c) => !vol.replaced.some((r) => r.sheetId === sheetId && r.id === c.id)),
    ],
  }));
  toReview += vol.replaced.length;
  // Section names × standard kg/m × lengths from the drawing: member counts become tonnage.
  const stl = steelTonnage(sheetList, final);
  for (const f of final)
    f.cands = [
      ...stl.lines.filter((l) => l.sheetId === f.sheetId).map((l) => l.cand),
      ...f.cands.filter((c) => !stl.replaced.some((r) => r.sheetId === f.sheetId && r.id === c.id)),
    ];
  // Section labels measured on a plan are the same members a steel-tonnage line already priced: that line wins.
  const stlSections = new Set(stl.lines.map((l) => (/(IPE|HEA|HEB|UPN)\s?\d{2,3}/.exec(l.cand.description)?.[0] || "").replace(/\s/g, "")).filter(Boolean));
  for (const f of final)
    for (const c of f.cands)
      if (c.id.startsWith("lbl-") && stlSections.has(c.id.slice(4))) {
        c.selected = false;
        c.checks = [...c.checks, t("نفس المقطع محسوب في بند حديد آخر من مخطط التثبيت والمناسيب؛ لا يُجمع معه")];
      }
  crossCheckLabelledSteel(final.map((f) => ({ ...f, code: sheetList.find((s) => s.id === f.sheetId)?.code || f.sheetId })));
  // Base plates and anchors: the plate table × the count of the mark the person named as one steel column base.
  for (const { sheetId, cand } of readBasePlates(sheetList, eff.steelBaseMark)) {
    const f = final.find((x) => x.sheetId === sheetId) || (final.push({ sheetId, cands: [] }), final[final.length - 1]);
    f.cands.push(cand);
  }
  // Excavation, backfill and the replacement-layer area, from the ground-beam floor and the buried concrete read above.
  for (const { sheetId, cand } of earthworks(final, { excavationDepth: eff.excavationDepth })) {
    const f = final.find((x) => x.sheetId === sheetId);
    if (f) f.cands.push(cand);
  }
  // The same drawing uploaded as DWG/DXF and as a PDF printed from it: each item once, from the CAD file.
  toReview += dropCrossFileCopies(sheetList, final);
  for (const f of final) f.cands = f.cands.map((c) => applyTrustGates(c, eff));
  return { perSheet: final, toReview, ocrLabels, ocrFailures, touched, ocrTokens };
}
