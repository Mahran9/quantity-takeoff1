/**
 * bench — run the app's takeoff on real projects and score it against the estimator's own takeoff.
 * Usage: npx tsx scripts/bench.ts <benchDir> [project] [--lines]
 * <benchDir>/<project>/truth.json: { name, files: [abs paths], items: [{ key, label, unit, qty, match }] }
 * `match` is a regex on the line description. Real client drawings stay OUTSIDE this public repo; only the scorer lives here.
 * Grades per truth item: ✓ within 5%, ≈ within 15%, ✗ wrong, — not produced. A wrong line that arrives without
 * «يحتاج مراجعة» and with medium/high confidence is a CONFIDENT WRONG (✗!): the one failure that must be zero.
 */
import { readFileSync, readdirSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadSheets } from "./lib/loadSheets";
import { runTakeoff } from "../src/engine/pipeline";
import { detectStructural } from "../src/engine/structuralNotes";

const args = process.argv.slice(2);
const dir = args[0];
const only = args[1] && !args[1].startsWith("--") ? args[1] : undefined;
const showLines = args.includes("--lines");
const projects = readdirSync(dir).filter((p) => existsSync(join(dir, p, "truth.json")) && (!only || p === only));
const summary: any[] = [];
for (const p of projects) {
  const truth = JSON.parse(readFileSync(join(dir, p, "truth.json"), "utf8"));
  const t0 = Date.now();
  const sheets = await loadSheets(truth.files);
  const det = detectStructural(sheets);
  const run = await runTakeoff(sheets, sheets, { storeyHeight: truth.storeyHeight ?? det.storeyHeight, slabThickness: truth.slabThickness ?? det.slabThickness, footingDepth: truth.footingDepth });
  const lines = run.perSheet.flatMap((f) => f.cands.map((c) => ({ ...c, sheetId: f.sheetId })));
  const used = new Set<any>();
  let exact = 0, close = 0, wrong = 0, missing = 0, confWrong = 0;
  const rows: string[] = [];
  for (const t of truth.items) {
    const re = new RegExp(t.match, "i");
    const hit = lines.filter((l) => l.unit === t.unit && re.test(l.description) && !used.has(l));
    const ticked = hit;
    ticked.forEach((l) => used.add(l));
    const got = ticked.reduce((s, l) => s + l.quantity, 0);
    const err = ticked.length ? (got - t.qty) / t.qty : NaN;
    let g = "—";
    if (!ticked.length) missing++;
    else if (Math.abs(err) <= 0.05) { g = "✓"; exact++; }
    else if (Math.abs(err) <= 0.15) { g = "≈"; close++; }
    else {
      g = "✗"; wrong++;
      if (ticked.some((l) => !l.review && l.confidence !== "low")) { confWrong++; g = "✗!"; }
    }
    rows.push(`  ${g.padEnd(3)} ${t.label.padEnd(28)} truth ${String(t.qty).padStart(9)} ${t.unit}   app ${ticked.length ? got.toFixed(2).padStart(9) : "        —"}${ticked.length ? `  (${(err * 100).toFixed(0)}%)` : ""}`);
  }
  const extras = lines.filter((l) => !used.has(l) && !l.review && l.confidence !== "low");
  console.log(`\n=== ${p}: ${truth.name}  (${sheets.length} sheets, ${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  rows.forEach((r) => console.log(r));
  console.log(`  extra CONFIDENT lines not in the estimator's takeoff: ${extras.length}`);
  for (const l of extras) console.log(`     + ${l.description} = ${l.quantity} ${l.unit}${l.review ? " (يحتاج مراجعة)" : ""}`);
  if (showLines)
    for (const l of lines)
      console.log(`     · [${l.sheetId}] ${l.description} = ${l.quantity} ${l.unit} ${l.confidence}${l.review ? " review" : ""}${l.selected === false ? " unticked" : ""}\n         ${l.evidence}${l.checks?.length ? "\n         ! " + l.checks.join(" ; ") : ""}`);
  const n = truth.items.length;
  console.log(`  SCORE ${p}: ✓ ${exact}/${n}  ≈ ${close}  ✗ ${wrong}  — ${missing}   CONFIDENT-WRONG ${confWrong}   extras ${extras.length}`);
  summary.push({ project: p, items: n, exact, close, wrong, missing, confidentWrong: confWrong, extras: extras.length });
}
console.log("\nSUMMARY");
console.table(summary);
writeFileSync(join(dir, "last-run.json"), JSON.stringify({ at: new Date().toISOString(), summary }, null, 2));
