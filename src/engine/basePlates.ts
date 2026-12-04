import { BlueprintSheet } from "../types";
import { Candidate } from "./candidate";
import { rebarKgPerM } from "../utils/steelCatalog";
import { t as tr } from "../i18n";

const STEEL_CAT = "أعمال الهياكل المعدنية والهناجر";
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PlateRow {
  /** Plate a × b × t, mm. */
  a: number; b: number; t: number;
  /** Anchors per base: count, bar diameter (mm), length (mm). */
  n: number; d: number; l: number;
  sheetId: string; code: string;
}

const PLATE = /^PL\s?(\d{2,4})\s?[*xX×]\s?(\d{2,4})\s?[*xX×]\s?(\d{1,3})$/i;
const ANCHOR = /^(\d{1,2})\s?(?:D|Ø|M)\s?(\d{2})\s?L\s?=\s?(\d{3,4})\s?(?:mm)?$/i;

/**
 * Rows of a base-plate table: a plate size written in millimetres followed, on the same sheet, by its anchor spec
 * («PL 200*300*20» then «6 D 24 L= 500 mm»). A plate without an anchor spec after it (a detail note) is not a row.
 */
export function readPlateTable(sheet: BlueprintSheet): PlateRow[] {
  const texts = (sheet.visualTokens || []).filter((t) => t.source === "pdf_text").map((t) => t.text.trim());
  const rows: PlateRow[] = [];
  for (let i = 0; i < texts.length; i++) {
    const p = PLATE.exec(texts[i]);
    if (!p) continue;
    const a = +p[1], b = +p[2], t = +p[3];
    if (a < 100 || b < 100 || t < 6 || t > 80) continue; // millimetres of a real base plate
    for (let j = i + 1; j < Math.min(texts.length, i + 4); j++) {
      const m = ANCHOR.exec(texts[j]);
      if (m) { rows.push({ a, b, t, n: +m[1], d: +m[2], l: +m[3], sheetId: sheet.id, code: sheet.code }); break; }
      if (PLATE.test(texts[j])) break;
    }
  }
  return rows;
}

/** How many times the mark is written on the one sheet that carries it most (views of a set are not added). */
export function countMark(sheetList: BlueprintSheet[], mark: string): { n: number; code: string } {
  const want = mark.trim().toUpperCase();
  let best = { n: 0, code: "" };
  for (const s of sheetList) {
    const n = (s.visualTokens || []).filter((t) => t.source === "pdf_text" && t.text.trim().toUpperCase() === want).length;
    if (n > best.n) best = { n, code: s.code };
  }
  return best;
}

const plateKg = (r: PlateRow) => r.a * r.b * r.t * 7.85e-6;
const anchorKg = (r: PlateRow) => r.n * (r.l / 1000) * rebarKgPerM(r.d);
const plateName = (r: PlateRow) => `PL ${r.a}×${r.b}×${r.t}`;
const anchorName = (r: PlateRow) => `${r.n} D${r.d} L=${r.l}`;

/**
 * Column base plates and anchor bolts: the plate table's first row (the typical base) × the number of column bases.
 * The count is the mark the person said stands for one steel column base (no drawing says which pedestal carries a
 * steel column). Always for review; other table rows are shown as the totals they would give.
 */
export function readBasePlates(sheetList: BlueprintSheet[], baseMark?: string): { sheetId: string; cand: Candidate }[] {
  if (!baseMark?.trim()) return [];
  const rows = sheetList.flatMap(readPlateTable);
  if (!rows.length) return [];
  const { n, code } = countMark(sheetList, baseMark);
  if (!n) return [];
  const [r] = rows;
  const others = rows.slice(1);
  const base = {
    category: STEEL_CAT, dim: "count" as const, unit: "طن", count: n, sources: ["pdf" as const], confidence: "medium" as const,
    selected: true, review: true, layer: "base-plates",
  };
  const why = tr("{0} قاعدة = عدد علامة «{1}» في اللوحة {2} (أنت حددت أنها قاعدة عمود حديد)", [n, baseMark.trim(), code]);
  const alt = (kg: (x: PlateRow) => number, name: (x: PlateRow) => string) =>
    others.length ? [tr("صفوف أخرى في جدول {0}: {1}؛ وزّع العدد عليها إن عرفت عدد كل نوع", [r.code, others.map((o) => tr("{0} → {1} طن لو كانت كل القواعد منها", [name(o), r2((n * kg(o)) / 1000)])).join(tr("، "))])] : [];
  const pk = plateKg(r), ak = anchorKg(r);
  return [
    { sheetId: r.sheetId, cand: { ...base, id: "bp-plates", description: tr("بليتات قواعد الأعمدة {0}", [plateName(r)]), quantity: r2((n * pk) / 1000),
      evidence: tr("{0} × {1} كجم للبليت {2} مم من جدول {3}", [why, r2(pk), plateName(r), r.code]),
      checks: [...alt(plateKg, plateName), tr("العدد من علامة الرقاب لا من علامات البليت على المسقط؛ إن كان على المسقط علامات بليت فعدّها وقارن"), tr("لا يشمل الدعامات (stiffeners) ولا صفائح التسوية")],
      formula: `${n} × ${r2(pk)} ÷ 1000` } },
    { sheetId: r.sheetId, cand: { ...base, id: "bp-anchors", description: tr("انكر بولت قواعد الأعمدة {0}", [anchorName(r)]), quantity: r2((n * ak) / 1000),
      evidence: tr("{0} × {1} مم من جدول {2} = {3} كجم للقاعدة", [why, anchorName(r), r.code, r2(ak)]),
      checks: [...alt(anchorKg, anchorName), tr("قارن قطر المسامير وعددها بتفصيلة قاعدة العمود؛ إن اختلفت عن الجدول فالتفصيلة غالباً الأحدث"), tr("وزن القضيب فقط؛ الصواميل والوردات غير محسوبة")],
      formula: tr("{0} × {1} × {2} م × {3} كجم/م ÷ 1000", [n, r.n, r.l / 1000, r2(rebarKgPerM(r.d))]) } },
  ];
}
