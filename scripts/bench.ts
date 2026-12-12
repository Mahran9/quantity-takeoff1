/**
 * bench — run the app's takeoff on real projects and score it against the estimator's own takeoff.
 * Usage: npx tsx scripts/bench.ts <benchDir> [project] [--lines] [--save-baseline]
 * <benchDir>/<project>/truth.json: { name, files: [abs paths], items: [{ key, label, unit, qty, match, file? }], measures? }
 * Optional `measures`: [{ key, label, page, from: [x, y], to: [x, y], metres }] — a written dimension whose drawn line runs
 * between two PDF points. It is measured as the app's distance tool would: page image fitted into the stage, stage
 * pixels turned into metres with the scale the reader found. ✓ within 1%, ≈ within 5%; a wrong length shown with a
 * scale is ✗! (nothing flags a measurement for review).
 * A measure may instead give `poly: [[x, y], …]` (PDF points) and `m2`: an area drawn with the area tool's corners.
 * `match` is a regex on the line description; `file` limits the item to lines read from that file name.
 * Optional `calibrate`: { "<pdf page>": { pt, metres } } stands for the one calibration the person makes in the app on a
 * sheet whose scale cannot be read (a known dimension of `metres` spanning `pt` PDF points).
 * Optional `steelBaseMark`: the mark the person says stands for one steel column base (the app's structural input).
 * Optional `ocr`: true runs OCR as the app does (pages with almost no numbers in their text layer), cached in
 * <benchDir>/.ocr-cache. Optional `stripText`: PDF page numbers whose text layer is removed before reading, so a sheet
 * whose answer is known from its text stands for the same sheet drawn as outlines (checks the OCR route, not OCR luck).
 * Real client drawings stay OUTSIDE this public repo; only the scorer lives here.
 *
 * Grades per truth item: ✓ within 5%, ≈ within 15%, ✗ wrong, — not produced. A wrong item whose lines arrive without
 * «يحتاج مراجعة» and with medium/high confidence is a CONFIDENT WRONG (✗!): the one failure that must be zero.
 * Errors are also reported per item type (count / length / area / volume / weight) and per file type, so a good
 * average cannot hide a bad family. With <benchDir>/baseline.json present, any item that grades worse than the
 * baseline is a REGRESSION and the run exits 1; --save-baseline records the current run as the new baseline.
 */
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadSheets } from "./lib/loadSheets";
import { benchOcrReader } from "./lib/benchOcr";
import { nodeStrokeReader } from "./lib/strokeNode";
import { ocrLanguageFor, sheetTexts } from "../src/utils/ocrLabels";
import { runTakeoff } from "../src/engine/pipeline";
import { detectStructural } from "../src/engine/structuralNotes";
import { stagePxPerPt, ptToMetres } from "../src/utils/pdfPlan";
import { pdfScaleDenominator } from "../src/utils/sheetScale";

const args = process.argv.slice(2);
const dir = args[0];
const only = args[1] && !args[1].startsWith("--") ? args[1] : undefined;
const showLines = args.includes("--lines");
const saveBaseline = args.includes("--save-baseline");
const projects = readdirSync(dir).filter((p) => existsSync(join(dir, p, "truth.json")) && (!only || p === only));

const UNIT_KIND: Record<string, string> = { "عدد": "عدد", "م.ط": "أطوال", "م": "أطوال", "م²": "مساحات", "م³": "أحجام", "طن": "أوزان", "كجم": "أوزان" };
/**
 * Ordered best → worst, so a regression is a move to a larger index. A wrong number that arrives flagged for review
 * (✗) is ranked above no number (—): the reviewer sees it with its evidence. Only a CONFIDENT wrong (✗!) is worst.
 */
const GRADES = ["✓", "≈", "✗", "—", "✗!"];

function fileKind(sheet: any): string {
  if (!sheet) return "؟";
  if (sheet.fileType === "dxf") return /\.dwg$/i.test(sheet.fileName || "") ? "DWG" : "DXF";
  if (sheet.fileType === "pdf") return (sheet.pdfTextContent || "").trim().length > 40 ? "PDF نصي" : "PDF بلا طبقة نص";
  return sheet.fileType || "؟";
}

type ItemResult = { project: string; key: string; label: string; unit: string; kind: string; file: string; grade: string; err: number; confidentQty: number; got: number; truth: number };
const summary: any[] = [];
const results: ItemResult[] = [];
for (const p of projects) {
  const truth = JSON.parse(readFileSync(join(dir, p, "truth.json"), "utf8"));
  const t0 = Date.now();
  // Text drawn as lines is read at upload in the app; the bench does the same (cached in <benchDir>/.ocr-cache).
  const stroke = nodeStrokeReader(join(dir, ".ocr-cache"));
  const sheets = await loadSheets(truth.files, stroke);
  await stroke.done();
  // The OCR language is chosen from the drawings as uploaded, before any text layer is stripped.
  const ocrLang = ocrLanguageFor(sheets.flatMap(sheetTexts));
  for (const s of sheets) if ((truth.stripText || []).includes(s.pdfPageNumber)) { s.visualTokens = []; s.pdfTextContent = ""; }
  const ocrReader = truth.ocr ? benchOcrReader(dir, truth.files, ocrLang) : null;
  for (const [page, c] of Object.entries((truth.calibrate || {}) as Record<string, { pt: number; metres: number }>)) {
    const s = sheets.find((x: any) => String(x.pdfPageNumber) === page);
    const v = s?.pdfVector;
    if (!v) continue;
    // The person clicks on the page image as drawn (turned by /Rotate), so stage pixels follow the rendered size.
    s.calibration = { metersPerPixel: c.metres / (c.pt * stagePxPerPt(v, 1000, 700)), referenceMeters: c.metres, p1: { x: 0, y: 0 }, p2: { x: 0, y: 0 }, calibratedAt: "bench" };
  }
  const sheetById = new Map(sheets.map((s: any) => [s.id, s]));
  const kindCount = new Map<string, number>();
  for (const s of sheets) kindCount.set(fileKind(s), (kindCount.get(fileKind(s)) || 0) + 1);
  const majorityKind = [...kindCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "؟";
  const det = detectStructural(sheets);
  const run = await runTakeoff(sheets, sheets, { storeyHeight: truth.storeyHeight ?? det.storeyHeight, slabThickness: truth.slabThickness ?? det.slabThickness, footingDepth: truth.footingDepth, steelBaseMark: truth.steelBaseMark, excavationDepth: truth.excavationDepth, wallPlan: truth.wallPlan }, ocrReader ? (sh) => ocrReader.read(sh) : undefined);
  await ocrReader?.done();
  const lines = run.perSheet.flatMap((f) => f.cands.map((c) => ({ ...c, sheetId: f.sheetId })));
  const used = new Set<any>();
  let exact = 0, close = 0, wrong = 0, missing = 0, confWrong = 0, reviewLines = 0;
  const rows: string[] = [];
  for (const t of truth.items || []) {
    const re = new RegExp(t.match, "i");
    // Only lines that reach the bill: an unticked line (a repeat view, a raw layer total) is not counted in any total.
    const hit = lines.filter((l) => l.selected !== false && l.unit === t.unit && re.test(l.description) && !used.has(l)
      && (!t.file || (sheetById.get(l.sheetId) as any)?.fileName === t.file));
    hit.forEach((l) => used.add(l));
    const got = hit.reduce((s, l) => s + l.quantity, 0);
    const sure = hit.filter((l) => !l.review && l.confidence !== "low");
    const confidentQty = sure.reduce((s, l) => s + l.quantity, 0);
    reviewLines += hit.length - sure.length;
    const err = hit.length ? (got - t.qty) / t.qty : NaN;
    let g = "—";
    if (!hit.length) missing++;
    else if (Math.abs(err) <= 0.05) { g = "✓"; exact++; }
    else if (Math.abs(err) <= 0.15) { g = "≈"; close++; }
    else {
      g = "✗"; wrong++;
      if (sure.length) { confWrong++; g = "✗!"; }
    }
    const kinds = [...new Set(hit.map((l) => fileKind(sheetById.get(l.sheetId))))];
    const file = kinds.join("+") || (t.file ? fileKind(sheets.find((s: any) => s.fileName === t.file)) : majorityKind);
    results.push({ project: p, key: t.key, label: t.label, unit: t.unit, kind: UNIT_KIND[t.unit] || t.unit, file, grade: g, err, confidentQty, got, truth: t.qty });
    const split = sure.length && sure.length < hit.length ? `  [مؤكد ${confidentQty.toFixed(2)} + للمراجعة ${(got - confidentQty).toFixed(2)}]` : "";
    rows.push(`  ${g.padEnd(3)} ${t.label.padEnd(28)} truth ${String(t.qty).padStart(9)} ${t.unit}   app ${hit.length ? got.toFixed(2).padStart(9) : "        —"}${hit.length ? `  (${(err * 100).toFixed(0)}%)` : ""}${split}`);
  }
  for (const m of (truth.measures || []) as { key: string; label: string; page: number; from?: [number, number]; to?: [number, number]; metres?: number; poly?: [number, number][]; m2?: number }[]) {
    const s: any = sheets.find((x: any) => x.pdfPageNumber === m.page);
    const v = s?.pdfVector;
    const isArea = !!m.poly;
    const want = (isArea ? m.m2 : m.metres) as number;
    // Length in PDF points, or for an area the shoelace area in square points.
    const lenPt = isArea
      ? Math.abs(m.poly!.reduce((a, p, i) => { const q = m.poly![(i + 1) % m.poly!.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2
      : Math.hypot(m.to![0] - m.from![0], m.to![1] - m.from![1]);
    const den = pdfScaleDenominator(v);
    let g = "—", got = NaN, err = NaN;
    const mpp = s?.calibration?.metersPerPixel;
    if (v && (mpp || den)) {
      // Stage pixels the person's two clicks span: the rendered image (rotated as drawn) fitted into 1000 x 700.
      const rw = s.renderWidth || v.pageWidthPt, rh = s.renderHeight || v.pageHeightPt;
      const fit = Math.min(1000, (700 * rw) / rh) / rw;
      const stagePx = lenPt * (isArea ? fit * fit : fit);
      // Metres per stage pixel exactly as the viewer computes it (it passes the drawn image's aspect).
      const perPx = mpp || ptToMetres(1, den!, v.userUnit || 1) / stagePxPerPt(v, 1000, 700, rw / rh);
      got = stagePx * (isArea ? perPx * perPx : perPx);
      err = (got - want) / want;
      if (Math.abs(err) <= 0.01) { g = "✓"; exact++; }
      else if (Math.abs(err) <= 0.05) { g = "≈"; close++; }
      else { g = "✗!"; wrong++; confWrong++; }
    } else missing++;
    results.push({ project: p, key: m.key, label: m.label, unit: isArea ? "م2" : "م", kind: isArea ? "مساحة بالأداة" : "قياس بالأداة", file: fileKind(s), grade: g, err, confidentQty: got, got, truth: want });
    rows.push(`  ${g.padEnd(3)} ${m.label.padEnd(28)} truth ${String(want).padStart(9)} ${isArea ? "م²" : "م"}   app ${Number.isFinite(got) ? got.toFixed(2).padStart(9) : "        —"}${Number.isFinite(err) ? `  (${(err * 100).toFixed(1)}%)` : ""}  [1:${v?.detectedDenominator ?? "—"}]`);
  }
  const extras = lines.filter((l) => !used.has(l) && !l.review && l.confidence !== "low");
  console.log(`\n=== ${p}: ${truth.name}  (${sheets.length} sheets, ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  rows.forEach((r) => console.log(r));
  console.log(`  extra CONFIDENT lines not in the estimator's takeoff: ${extras.length}`);
  for (const l of extras) console.log(`     + ${l.description} = ${l.quantity} ${l.unit}${l.review ? " (يحتاج مراجعة)" : ""}`);
  if (showLines)
    for (const l of lines)
      console.log(`     · [${l.sheetId}] ${l.description} = ${l.quantity} ${l.unit} ${l.confidence}${l.review ? " review" : ""}${l.selected === false ? " unticked" : ""}\n         ${l.evidence}${l.checks?.length ? "\n         ! " + l.checks.join(" ; ") : ""}`);
  const n = (truth.items || []).length + (truth.measures || []).length;
  console.log(`  SCORE ${p}: ✓ ${exact}/${n}  ≈ ${close}  ✗ ${wrong}  — ${missing}   CONFIDENT-WRONG ${confWrong}   extras ${extras.length}   lines needing review ${reviewLines}`);
  summary.push({ project: p, items: n, exact, close, wrong, missing, confidentWrong: confWrong, extras: extras.length, needsReview: reviewLines });
}

/** Error per family: a mean over everything would hide one family that is badly off. */
function breakdown(by: (r: ItemResult) => string) {
  const m = new Map<string, ItemResult[]>();
  for (const r of results) (m.get(by(r)) || m.set(by(r), []).get(by(r))!).push(r);
  return [...m.entries()].map(([k, list]) => {
    const errs = list.filter((r) => Number.isFinite(r.err)).map((r) => Math.abs(r.err) * 100);
    return {
      group: k, items: list.length,
      exact: list.filter((r) => r.grade === "✓").length,
      missing: list.filter((r) => r.grade === "—").length,
      confidentWrong: list.filter((r) => r.grade === "✗!").length,
      "mean |err| %": errs.length ? +(errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(1) : "-",
      "max |err| %": errs.length ? +Math.max(...errs).toFixed(1) : "-",
    };
  });
}
console.log("\nSUMMARY");
console.table(summary);
console.log("BY ITEM TYPE");
console.table(breakdown((r) => r.kind));
console.log("BY FILE TYPE");
console.table(breakdown((r) => r.file));

// Regression gate against the recorded baseline (only for the projects run now).
const basePath = join(dir, "baseline.json");
let regressions = 0;
if (existsSync(basePath) && !saveBaseline) {
  const base: Record<string, { grade: string; err: number | null }> = JSON.parse(readFileSync(basePath, "utf8")).items || {};
  for (const r of results) {
    const b = base[`${r.project}/${r.key}`];
    if (!b) continue;
    if (GRADES.indexOf(r.grade) > GRADES.indexOf(b.grade)) {
      regressions++;
      console.log(`  REGRESSION ${r.project}/${r.key} (${r.label}): ${b.grade} → ${r.grade}`);
    }
  }
  console.log(regressions ? `\n${regressions} REGRESSION(S) against baseline.json` : "\nno regression against baseline.json");
}
if (saveBaseline) {
  const prev = existsSync(basePath) ? JSON.parse(readFileSync(basePath, "utf8")).items || {} : {};
  for (const r of results) prev[`${r.project}/${r.key}`] = { grade: r.grade, err: Number.isFinite(r.err) ? +r.err.toFixed(4) : null };
  writeFileSync(basePath, JSON.stringify({ at: new Date().toISOString(), items: prev }, null, 2));
  console.log(`baseline saved: ${basePath}`);
}
writeFileSync(join(dir, "last-run.json"), JSON.stringify({ at: new Date().toISOString(), summary, items: results }, null, 2));
if (regressions) process.exit(1);
