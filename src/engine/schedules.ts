import { BlueprintSheet } from "../types";
import { Candidate } from "./candidate";
import { t as tr } from "../i18n";
import { pageMetresPerPtInSet } from "./labelledSteel";

/**
 * Structural design sheets give member SIZES in schedules and member COUNTS as marks on the plans.
 * The quantity a QS needs (m³ of concrete) is the product of the two: this module reads the schedules
 * and joins them with the counted marks.
 *
 * Text positions come from the PDF text layer (normalised 0..1, y from the top), so a schedule drawn
 * as a grid of text can be read back as a table without OCR.
 */

export interface Tok { text: string; x: number; y: number; w?: number }
export interface Box { L: number; W: number; H: number }
export interface FootingRow { rc?: Partial<Box>; pc?: Partial<Box> }

const RC_CAT = "أعمال خرسانية مسلحة وعادية";
/** Clear storey height assumed for columns when the drawings carry no levels (shown on the line, editable). */
export const DEFAULT_COLUMN_HEIGHT = 3.4;
/** Footing depth assumed when neither the drawing nor the person gives one: the line says so and waits for review. */
export const DEFAULT_FOOTING_DEPTH = 0.5;
/** Height of a neck (pedestal) from the footing top to the ground beams, assumed when the excavation depth is not known. */
export const DEFAULT_NECK_HEIGHT = 1.0;

const tokensOf = (sheet: Pick<BlueprintSheet, "visualTokens">): Tok[] =>
  // OCR words of a page drawn as outlines read as the text layer does (lines built from them arrive as «needs review»).
  (sheet.visualTokens || []).filter((t) => t.source === "pdf_text" || t.source === "ocr_text").map((t) => ({ text: t.text.trim(), x: t.x, y: t.y, w: t.w }));
const centre = (t: Tok) => t.x + (t.w ?? 0) / 2;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** "C1 (20x50)", "C8 (20 X 100)", "C3(30*60)" → C1: 0.20 × 0.50 m. Values in cm (≥ 10) or m (< 3). */
export function parseColumnSchedule(texts: string[]): Record<string, { b: number; h: number }> {
  const out: Record<string, { b: number; h: number }> = {};
  const joined = texts.join("  ");
  for (const m of joined.matchAll(/\b(C\d{1,2})\s*\(\s*(\d+(?:\.\d+)?)\s*[xX×*]\s*(\d+(?:\.\d+)?)\s*\)/g)) {
    const a = Number(m[2]), b = Number(m[3]);
    const k = a >= 10 || b >= 10 ? 0.01 : 1;
    if (a * k > 0.1 && b * k > 0.1 && a * k < 3 && b * k < 3) out[m[1]] = { b: r3(a * k), h: r3(b * k) };
  }
  return out;
}

/**
 * Footing schedule drawn as a grid: one column per mark (F1 … F20) and rows labelled L / W / H under
 * "P.C DIMENSIONS" (plain concrete / blinding) and "R.C DIMENSIONS" (reinforced). Also reads the transposed
 * layout (one row per mark, L/W/H as column headings). Cells reading "as PLAN" stay empty.
 */
export function parseFootingSchedule(toks: Tok[]): { marks: Record<string, FootingRow>; unit: "mm" | "cm" | "m" } | null {
  // Isolated (F1) and combined (CF1) footings share one schedule.
  // A starred type (F2*) has its own row: it is a mark like the others.
  const marks = toks.filter((t) => /^C?F\d{1,2}\*?$/.test(t.text));
  if (marks.length < 4) return null;
  const num = (t: Tok) => /^\d{1,4}(?:\.\d{1,3})?$/.test(t.text);
  const nums = toks.filter(num);
  const labelOf = (t: Tok): "L" | "W" | "H" | null =>
    /^(L|LENGTH|LONG)$/i.test(t.text) ? "L" : /^(W|B|WIDTH|SHORT)$/i.test(t.text) ? "W" : /^(H|D|T|DEPTH|THK|THICKNESS|HEIGHT)$/i.test(t.text) ? "H" : null;
  const labels = toks.filter((t) => labelOf(t));
  const heads = toks
    // «REINF.» alone is the heading when each word of the table is its own token (read from line-drawn text).
    .map((t) => ({ t, kind: /\bR\.?\s?C\b|REINF\w*\.?\s*(?:CONC|DIM)|^REINF(?:ORCED)?\.?$/i.test(t.text) ? "rc" : /\bP\.?\s?C\b|PLAIN|LEAN|BLINDING/i.test(t.text) ? "pc" : null }))
    .filter((h) => h.kind) as { t: Tok; kind: "rc" | "pc" }[];
  const cmHint = toks.some((t) => /\(\s*CM\s*\)|\bCM\b/i.test(t.text));

  // Try both orientations: marks across (header row) or marks down (header column).
  for (const across of [true, false]) {
    const along = (t: Tok) => (across ? centre(t) : t.y); // position along the mark axis
    const cross = (t: Tok) => (across ? t.y : centre(t)); // position across it (rows)
    // The mark headers: the largest set of F-marks lying on one line (staggered labels allowed).
    const lines = new Map<number, Tok[]>();
    for (const m of marks) {
      const key = [...lines.keys()].find((k) => Math.abs(k - cross(m)) < 0.012) ?? cross(m);
      (lines.get(key) || lines.set(key, []).get(key)!).push(m);
    }
    // The schedule column holds the most DIFFERENT marks (plan labels repeat one mark many times).
    const distinct = (l: Tok[]) => new Set(l.map((m) => m.text)).size;
    const header = [...lines.values()].sort((a, b) => distinct(b) - distinct(a) || b.length - a.length)[0];
    if (!header || new Set(header.map((m) => m.text)).size < 4) continue;
    // A schedule lists each mark once. Plan labels (F2 written 200 times along a grid line) are not a schedule:
    // reading them as one gave footings of 1.4 × 2.6 × 1.4 m on a real project.
    if (new Set(header.map((m) => m.text)).size < header.length * 0.8) continue;
    const cols = [...header].sort((a, b) => along(a) - along(b));
    const gaps = cols.slice(1).map((c, i) => along(c) - along(cols[i])).filter((g) => g > 0.002);
    const tol = gaps.length ? Math.min(...gaps) * 0.48 : 0.01;
    const at = (t: Tok) => {
      let best: Tok | null = null, d = Infinity;
      for (const c of cols) { const e = Math.abs(along(c) - along(t)); if (e < d) { d = e; best = c; } }
      return d <= tol ? best : null;
    };
    // Rows of numbers aligned with the mark columns.
    const rows = new Map<number, Tok[]>();
    for (const n of nums) {
      if (!at(n)) continue;
      const key = [...rows.keys()].find((k) => Math.abs(k - cross(n)) < 0.004) ?? cross(n);
      (rows.get(key) || rows.set(key, []).get(key)!).push(n);
    }
    const out: Record<string, FootingRow> = {};
    let used = 0;
    const values: number[] = [];
    // Each line of numbers gets its L / W / H label (labels and numbers use different font sizes, so their
    // positions differ by a few points: take the nearest label).
    const valueLines: { pos: number; cells: Tok[]; label: Tok; lab: "L" | "W" | "H" }[] = [];
    for (const [pos, cells] of rows) {
      if (cells.length < Math.max(3, cols.length * 0.35)) continue;
      // Bar counts under SHORT / LONG DIRECTION (3, 3, 3 …) are single digits: never a footing side or depth (metres carry
      // decimals, a depth in cm is 10 and up). Taken as sizes they made a third W/L group (AlUlyaan P10).
      if (cells.every((c) => /^\d$/.test(c.text))) continue;
      const label = labels
        .filter((l) => Math.abs(cross(l) - pos) < 0.012 && !at(l))
        .sort((a, b) => Math.abs(cross(a) - pos) - Math.abs(cross(b) - pos))[0];
      if (label) valueLines.push({ pos, cells, label, lab: labelOf(label)! });
    }
    // Section heading per line. The labels repeat in groups (L W H for plain concrete, then L W H for reinforced),
    // and the headings over those groups come in the same order, whether a heading is centred over its group,
    // starts at its edge, or sits on its own line above it. So: number the label groups along the table and give
    // group k the k-th heading near the labels. Distance alone fails when a heading is offset from its columns.
    valueLines.sort((a, b) => a.pos - b.pos);
    let group = -1;
    let seenInGroup = new Set<string>();
    const groupOf = new Map<(typeof valueLines)[number], number>();
    for (const ln of valueLines) {
      if (group < 0 || seenInGroup.has(ln.lab)) { group++; seenInGroup = new Set(); }
      seenInGroup.add(ln.lab);
      groupOf.set(ln, group);
    }
    const lo = Math.min(...valueLines.map((l) => l.pos)), hi = Math.max(...valueLines.map((l) => l.pos));
    const labelAlong = valueLines.length ? valueLines.reduce((s, l) => s + along(l.label), 0) / valueLines.length : 0;
    const nearHeads = heads
      .filter((h) => cross(h.t) >= lo - 0.05 && cross(h.t) <= hi + 0.05 && Math.abs(along(h.t) - labelAlong) < 0.06)
      .sort((a, b) => cross(a.t) - cross(b.t));
    const groups = group + 1;
    for (const ln of valueLines) {
      const g = groupOf.get(ln)!;
      // A schedule with no PLAIN / REINFORCED headings holds reinforced dimensions only.
      const head =
        nearHeads.length === 0
          ? { t: ln.label, kind: "rc" as const }
          : nearHeads.length === groups
            ? nearHeads[g]
            : nearHeads.filter((h) => cross(h.t) <= ln.pos + 0.006).sort((a, b) => cross(b.t) - cross(a.t))[0];
      if (!head) continue;
      const { cells, lab } = ln;
      for (const c of cells) {
        const m = at(c)!.text;
        const v = Number(c.text);
        const row = (out[m] ||= {});
        const box = (row[head.kind] ||= {});
        if (box[lab] === undefined) { box[lab] = v; values.push(v); }
      }
      used++;
    }
    if (used < 2) continue;
    // A footing written in cm always has a side of 20 or more; a schedule in metres never does (15.20 m is the
    // longest combined footing seen). The "(CM)" note only confirms it.
    // Millimetres: every value, depth included, is at least 200 (a 20 cm footing is the thinnest in practice).
    const unit: "mm" | "cm" | "m" = values.length && Math.min(...values) >= 200 ? "mm" : values.some((v) => v >= 20) || (cmHint && values.every((v) => v >= 5)) ? "cm" : "m";
    const k = unit === "mm" ? 0.001 : unit === "cm" ? 0.01 : 1;
    for (const row of Object.values(out)) for (const kind of ["rc", "pc"] as const) {
      const b = row[kind];
      if (b) for (const d of ["L", "W", "H"] as const) if (b[d] !== undefined) b[d] = r3(b[d]! * k);
    }
    return { marks: out, unit };
  }
  return null;
}

/**
 * Plans often label every footing with its mark and plan size («F2» over «1.80» «1.40»). Reads, per mark, the size
 * most labels agree on. The two numbers nearest each mark label (within a label's reach) are its L and W.
 * Returns only marks where at least 60% of the labelled instances agree, so a stray dimension cannot win.
 */
export function readTaggedSizes(toks: Tok[], markRe = /^C?F\d{1,2}$/): Record<string, { L: number; W: number; n: number; agree: number }> {
  const marks = toks.filter((t) => markRe.test(t.text));
  const nums = toks.filter((t) => /^\d\.\d{1,2}$/.test(t.text) && +t.text >= 0.4 && +t.text <= 8);
  if (marks.length < 3 || nums.length < 6) return {};
  const votes = new Map<string, Map<string, number>>();
  const seen = new Map<string, number>();
  for (const m of marks) {
    seen.set(m.text, (seen.get(m.text) || 0) + 1);
    const near = nums
      .map((n) => ({ n, d: Math.hypot((n.x - m.x) * 1.41, n.y - m.y) }))
      .filter((x) => x.d < 0.014)
      .sort((a, b) => a.d - b.d)
      .slice(0, 2);
    if (near.length < 2) continue;
    const [a, b] = near.map((x) => +x.n.text).sort((p, q) => q - p);
    const key = `${a}x${b}`;
    const v = votes.get(m.text) || votes.set(m.text, new Map()).get(m.text)!;
    v.set(key, (v.get(key) || 0) + 1);
  }
  const out: Record<string, { L: number; W: number; n: number; agree: number }> = {};
  for (const [mark, v] of votes) {
    const [key, k] = [...v].sort((a, b) => b[1] - a[1])[0];
    const total = seen.get(mark) || k;
    if (k / total < 0.6) continue;
    const [L, W] = key.split("x").map(Number);
    out[mark] = { L, W, n: total, agree: k };
  }
  return out;
}

const COL_IDS = ["mrk-C", "mrk-N", "mrk-PD"];
interface ColPart { mark: string; n: number; b: number; h: number; from: "schedule" | "drawn" }

/**
 * Column sections drawn on a plan: the small rectangle beside each mark (utils/markedSections), in metres at the page
 * scale, rounded to 5 cm. A mark is read only when most of its labels found a rectangle and their sizes agree.
 */
export function drawnColumnSections(sheet: BlueprintSheet, sheets: BlueprintSheet[] = [sheet]): Record<string, { b: number; h: number }> {
  const list = sheet.pdfVector?.markedRects;
  const scale = list?.length ? pageMetresPerPtInSet(sheet, sheets) : null;
  const out: Record<string, { b: number; h: number }> = {};
  if (!list || !scale) return out;
  const r5 = (v: number) => Math.round(v * 20) / 20;
  for (const m of list) {
    const sizes = Object.entries(m.sizes).map(([k, n]) => { const [w, h] = k.split("×").map(Number); return { w, h, n }; });
    const found = sizes.reduce((t, x) => t + x.n, 0);
    if (found < Math.max(1, m.labels * 0.5)) continue;
    // Sizes within a quarter of the commonest one: the column; others are a neighbour or a symbol.
    const top = [...sizes].sort((x, y) => y.n - x.n)[0];
    const near = sizes.filter((x) => Math.abs(x.w - top.w) <= top.w * 0.25 && Math.abs(x.h - top.h) <= top.h * 0.25);
    const k = near.reduce((t, x) => t + x.n, 0);
    if (k < found * 0.6) continue;
    const b = r5((near.reduce((t, x) => t + x.w * x.n, 0) / k) * scale.mpp), h = r5((near.reduce((t, x) => t + x.h * x.n, 0) / k) * scale.mpp);
    // A column is between 15 cm and 2.5 m a side: anything else is not what the mark labels (or the scale is wrong).
    if (b < 0.15 || h > 2.5) continue;
    out[m.mark] = { b, h };
  }
  return out;
}

const full = (b?: Partial<Box>): b is Box => !!b && b.L! > 0 && b.W! > 0 && b.H! > 0;

/**
 * Joins schedules with counted marks across a set of sheets and returns concrete volume lines:
 * reinforced footings, blinding under them, and columns per floor sheet. Also returns the ids of the
 * count-only candidates the volume lines replace (they stay available for review).
 */
export function scheduleVolumes(
  sheets: BlueprintSheet[],
  counted: { sheetId: string; cands: Candidate[] }[],
  a: { footingDepth?: number; storeyHeight?: number; excavationDepth?: number; steelBaseMark?: string } = {}
): { lines: { sheetId: string; cand: Candidate }[]; replaced: { sheetId: string; id: string }[]; notes: string[] } {
  const lines: { sheetId: string; cand: Candidate }[] = [];
  const replaced: { sheetId: string; id: string }[] = [];
  const notes: string[] = [];
  const code = (id: string) => sheets.find((s) => s.id === id)?.code || id;

  // Schedules can sit on any sheet of the set.
  let cols: Record<string, { b: number; h: number }> = {};
  let colSheet = "";
  let colSheetId = "";
  let foot: ReturnType<typeof parseFootingSchedule> = null;
  let footSheet = "";
  let footSheetId = "";
  for (const sh of sheets) {
    const t = tokensOf(sh);
    const c = parseColumnSchedule(t.map((x) => x.text));
    if (Object.keys(c).length > Object.keys(cols).length) { cols = c; colSheet = sh.code; colSheetId = sh.id; }
    const f = parseFootingSchedule(t);
    if (f && Object.keys(f.marks).length > Object.keys(foot?.marks || {}).length) { foot = f; footSheet = sh.code; footSheetId = sh.id; }
  }

  // Footings: counts from the plan(s) × sizes — from the schedule, or from the size written beside each footing on
  // the plan (depth then from the schedule or from the person). A mark with no size is never guessed.
  const FOOT_IDS = ["mrk-F", "mrk-CF"];
  const footPlans = counted.filter((c) => c.cands.some((x) => FOOT_IDS.includes(x.id) && x.perMark));
  if (foot || footPlans.length) {
    // The schedule's own mark column (F1 … F20, each written once) is not a footing plan.
    // When the plan and its schedule share one sheet, the marks counted there are plan labels (more than one per
    // schedule row), so that sheet is a plan too.
    const nSched = Object.keys(foot?.marks || {}).length;
    const onlySchedule = (sheetId: string) => {
      if (!foot) return false;
      const c = counted.find((x) => x.sheetId === sheetId);
      const total = (c?.cands || []).filter((x) => FOOT_IDS.includes(x.id)).reduce((a, x) => a + x.quantity, 0);
      return total <= nSched;
    };
    for (const s of counted) if (s.sheetId === footSheetId && onlySchedule(footSheetId)) for (const c of s.cands) if (FOOT_IDS.includes(c.id)) replaced.push({ sheetId: footSheetId, id: c.id });
    const depthIn = a.footingDepth && a.footingDepth > 0.15 && a.footingDepth < 3 ? a.footingDepth : undefined;
    for (const { sheetId, cands } of counted) {
      if (sheetId === footSheetId && onlySchedule(footSheetId)) continue;
      const fams = cands.filter((c) => FOOT_IDS.includes(c.id) && c.perMark);
      if (!fams.length) continue;
      const perMark: Record<string, number> = Object.assign({}, ...fams.map((f) => f.perMark));
      const sh = sheets.find((s) => s.id === sheetId);
      const tags = sh ? readTaggedSizes(tokensOf(sh)) : {};
      let rc = 0, pc = 0, plan = 0;
      const rcParts: string[] = [], pcParts: string[] = [], missing: string[] = [], noDepth: string[] = [];
      let fromTags = 0, fromInput = 0;
      const order = (m: string) => (m.startsWith("CF") ? 1000 : 0) + parseInt(m.replace(/\D/g, ""), 10);
      for (const [mark, n] of Object.entries(perMark).sort((x, y) => order(x[0]) - order(y[0]))) {
        const row = foot?.marks[mark];
        const tag = tags[mark];
        if (full(row?.rc)) {
          const b = row!.rc!;
          // The plan label and the schedule disagree: the schedule is the design, but say so.
          if (tag && (Math.abs(tag.L - Math.max(b.L, b.W)) > 0.051 || Math.abs(tag.W - Math.min(b.L, b.W)) > 0.051)) notes.push(tr("{0}: المخطط يكتب {1}×{2} والجدول {3}×{4}", [mark, tag.L, tag.W, b.L, b.W]));
          rc += n * b.L * b.W * b.H; rcParts.push(`${mark}×${n} (${b.L}×${b.W}×${b.H})`);
        } else if (tag) {
          // Concrete is priced by the cubic metre: with no depth written or typed, a stated assumption gives the volume and
          // the line waits for review, naming the missing depth.
          const known = row?.rc?.H && row.rc.H > 0 ? row.rc.H : depthIn;
          const H = known ?? DEFAULT_FOOTING_DEPTH;
          plan += n * tag.L * tag.W;
          rc += n * tag.L * tag.W * H; fromTags++;
          if (!(row?.rc?.H && row.rc.H > 0)) { if (known) fromInput++; else noDepth.push(`${mark}×${n}`); }
          rcParts.push(`${mark}×${n} (${tag.L}×${tag.W}×${H})`);
        } else missing.push(mark);
        if (full(row?.pc)) { const b = row!.pc!; pc += n * b.L * b.W * b.H; pcParts.push(`${mark}×${n} (${b.L}×${b.W}×${b.H})`); }
      }
      const sheetNo = code(sheetId).replace(/^.*P(\d+)$/, "$1");
      const doubt = missing.length > 0 || noDepth.length > 0;
      if (rc > 0) {
        const src = fromTags ? (foot ? tr("من جدول القواعد ({0}) ومن المقاس المكتوب بجانب كل قاعدة على المخطط", [footSheet]) : tr("من المقاس المكتوب بجانب كل قاعدة على المخطط")) : tr("من جدول القواعد ({0})", [footSheet]);
        lines.push({ sheetId, cand: {
          id: "sch-footing-rc", description: noDepth.length ? tr("قواعد خرسانية (لوحة {0}) — العمق مفترض {1} م", [sheetNo, DEFAULT_FOOTING_DEPTH]) : tr("قواعد خرسانية (لوحة {0})", [sheetNo]), category: RC_CAT, dim: "volume", unit: "م³",
          quantity: r3(rc), sources: ["mark"],
          // A total that leaves out some footings is not a quantity to trust as it stands.
          confidence: doubt ? "low" : fromTags ? "medium" : "high", selected: true, review: doubt || undefined,
          evidence: tr("عدد كل قاعدة من مخطط القواعد ({0}) × أبعادها {1}: {2}", [code(sheetId), src, rcParts.join(tr("، "))]),
          checks: [
            ...(missing.length ? [tr("ناقص — قواعد بلا أبعاد مقروءة: {0}؛ أضفها يدوياً", [missing.join(tr("، "))])] : []),
            ...(noDepth.length ? [tr("العمق غير مقروء من المخطط ({0})؛ افتُرض {1} م. مساحة مسقط القواعد {2} م²: اكتب «عمق القواعد» في بيانات المشروع ليُحسب الحجم بالعمق الصحيح", [noDepth.join(tr("، ")), DEFAULT_FOOTING_DEPTH, r3(plan)])] : []),
            ...(fromInput ? [tr("العمق {0} م كما أدخلته، لا من المخطط", [depthIn])] : []),
            ...(!doubt ? [tr("كل القواعد المعلّمة على المخطط لها أبعاد")] : []),
          ],
          formula: noDepth.length ? tr("Σ عدد × الطول × العرض ({0} م²) × العمق", [r3(plan)]) : tr("Σ عدد × الطول × العرض × العمق"), layer: fromTags ? tr("مقاسات القواعد على المخطط") : tr("جدول القواعد"),
        } });
        for (const f of fams) replaced.push({ sheetId, id: f.id });
      }
      if (pc > 0) lines.push({ sheetId, cand: {
        id: "sch-footing-pc", description: tr("خرسانة عادية (نظافة) تحت القواعد (لوحة {0})", [sheetNo]), category: RC_CAT, dim: "volume", unit: "م³",
        quantity: r3(pc), sources: ["mark"], confidence: missing.length ? "low" : "high", selected: true, review: missing.length ? true : undefined,
        evidence: tr("أبعاد الخرسانة العادية من جدول القواعد ({0}) × عدد القواعد: {1}", [footSheet, pcParts.join(tr("، "))]),
        checks: missing.length ? [tr("ناقص — قواعد بلا أبعاد: {0}", [missing.join(tr("، "))])] : [], formula: tr("Σ عدد × الطول × العرض × السماكة"), layer: tr("جدول القواعد"),
      } });
      if (missing.length) notes.push(tr("قواعد بلا أبعاد مقروءة: {0}", [missing.join(tr("، "))]));
    }
  }

  // Columns and necks: each plan's marks × section (the column schedule, else the rectangle drawn beside each mark on the
  // plan) × height (the storey height for columns; footing top to ground for necks). Concrete is priced by the cubic metre,
  // so the mark counts stay only inside the evidence. A height or section that is assumed is said on the line.
  // In a steel-frame set, a column mark whose count matches the footings' (Rawafid C2 ×372 on 387 footings) marks the
  // concrete necks the steel columns stand on, not storey-high columns: read as necks unless the person named another mark.
  const footings = Math.max(0, ...counted.map((c) => c.cands.filter((x) => FOOT_IDS.includes(x.id)).reduce((t, x) => t + x.quantity, 0)));
  const steelSet = sheets.some((sh) => (sh.pdfVector?.labelledMembers || []).some((m) => /^(IPE|HEA|HEB|UPN)/.test(m.section) && m.matched >= 12));
  const likeFootings = (n: number) => !a.steelBaseMark && steelSet && footings >= 12 && Math.abs(n - footings) <= 0.1 * footings;
  for (const { sheetId, cands } of counted) {
    const fams = cands.filter((c) => COL_IDS.includes(c.id) && c.perMark);
    if (!fams.length) continue;
    // The footing plan repeats the ground-floor columns as necks: those are not a floor of columns.
    if (cands.some((c) => c.id === "mrk-F")) continue;
    const sh = sheets.find((x) => x.id === sheetId);
    const drawn = sh ? drawnColumnSections(sh, sheets) : {};
    const perMark: Record<string, number> = Object.assign({}, ...fams.map((x) => x.perMark));
    const groups = { neck: [] as ColPart[], col: [] as ColPart[] };
    const noSection: string[] = [];
    const guessedNecks: string[] = [];
    for (const [mark, k] of Object.entries(perMark).sort((x, y) => x[0].localeCompare(y[0], "en", { numeric: true }))) {
      const sec = cols[mark] ? { ...cols[mark], from: "schedule" as const } : drawn[mark] ? { ...drawn[mark], from: "drawn" as const } : null;
      if (!sec) { noSection.push(`${mark}×${k}`); continue; }
      const guessed = likeFootings(k);
      if (guessed) guessedNecks.push(`${mark}×${k}`);
      const neck = guessed || /^(N|PD)\d/.test(mark) || (!!a.steelBaseMark && mark.toUpperCase() === a.steelBaseMark.trim().toUpperCase());
      (neck ? groups.neck : groups.col).push({ mark, n: k, b: sec.b, h: sec.h, from: sec.from });
    }
    const sheetNo = code(sheetId).replace(/^.*P(\d+)$/, "$1");
    const neckH = a.excavationDepth && a.footingDepth && a.excavationDepth - a.footingDepth >= 0.2 ? r3(a.excavationDepth - a.footingDepth) : undefined;
    const colH = a.storeyHeight && a.storeyHeight > 0 ? a.storeyHeight : undefined;
    for (const kind of ["col", "neck"] as const) {
      const parts = groups[kind];
      if (!parts.length) continue;
      const known = kind === "neck" ? neckH : colH;
      const H = known ?? (kind === "neck" ? DEFAULT_NECK_HEIGHT : DEFAULT_COLUMN_HEIGHT);
      const area = parts.reduce((t, p) => t + p.n * p.b * p.h, 0);
      const n = parts.reduce((t, p) => t + p.n, 0);
      const drawnParts = parts.filter((p) => p.from === "drawn");
      const marks = parts.map((p) => p.mark).join(tr("، "));
      const sure = !!known && !drawnParts.length && !noSection.length;
      const scale = sh ? pageMetresPerPtInSet(sh, sheets) : null;
      lines.push({ sheetId, cand: {
        id: kind === "neck" ? "sch-necks" : "sch-columns",
        description: kind === "neck"
          ? tr("رقاب الأعمدة ({0}) — {1} رقبة (لوحة {2})", [marks, n, sheetNo])
          : tr("توريد وصب خرسانة مسلحة للأعمدة ({0}) — {1} عمود (لوحة {2})", [marks, n, sheetNo]),
        category: RC_CAT, dim: "volume", unit: "م³", quantity: r3(area * H), sources: ["mark"],
        confidence: sure ? "medium" : "low", selected: true, review: sure ? undefined : true,
        evidence: tr("عدد كل علامة على اللوحة {0} × مقطعها × الارتفاع {1} م: {2}", [code(sheetId), H, parts.map((p) => `${p.mark}×${p.n} (${p.b}×${p.h})`).join(tr("، "))]),
        checks: [
          ...(drawnParts.length ? [tr("مقطع {0} مقاس من المستطيل المرسوم بجانب العلامة ({1})، لا من جدول مكتوب؛ طابقه مع جدول الأعمدة", [drawnParts.map((p) => p.mark).join(tr("، ")), scale?.how || ""])] : []),
          ...(parts.some((p) => p.from === "schedule") ? [tr("المقطع من جدول الأعمدة ({0})", [colSheet])] : []),
          ...(known ? [kind === "neck" ? tr("ارتفاع الرقبة {0} م = عمق الحفر − عمق القواعد كما أدخلتهما", [H]) : tr("الارتفاع {0} م = ارتفاع الدور كما أدخلته", [H])]
            : [kind === "neck"
              ? tr("ارتفاع الرقبة غير مقروء؛ افتُرض {0} م. اكتب «عمق الحفر» و«عمق القواعد» في بيانات المشروع ليُحسب من الفرق", [H])
              : tr("ارتفاع العمود غير مقروء؛ افتُرض {0} م. اكتب «ارتفاع الدور» في بيانات المشروع؛ الكمية = {1} م² × الارتفاع", [H, r3(area)])]),
          ...(kind === "neck" && guessedNecks.length ? [tr("عُدّت {0} رقاباً لأن عددها قريب من عدد القواعد ({1}) واللوحات فيها هيكل حديد؛ إن كانت أعمدة بارتفاع الدور فاكتب علامة قاعدة عمود الحديد الصحيحة في بيانات المشروع", [guessedNecks.join(tr("، ")), footings])] : []),
          ...(kind === "col" && !a.steelBaseMark ? [tr("إن كانت إحدى هذه العلامات رقاباً تحت أعمدة حديد فارتفاعها من القاعدة إلى الأرض لا ارتفاع الدور؛ اكتبها في «علامة قاعدة عمود الحديد»")] : []),
          ...(noSection.length ? [tr("ناقص — علامات بلا مقطع مقروء: {0}؛ أضفها يدوياً", [noSection.join(tr("، "))])] : []),
        ],
        formula: tr("Σ عدد × مساحة المقطع ({0} م²) × {1} م", [r3(area), H]), layer: parts.some((p) => p.from === "schedule") ? tr("جدول الأعمدة") : tr("مقاطع الأعمدة المرسومة"),
        count: n, height: H,
      } });
    }
    if (groups.col.length || groups.neck.length) for (const x of fams) replaced.push({ sheetId, id: x.id });
  }
  // A schedule or a plan read by OCR (drawn as outlines): the numbers are only as sure as the OCR, so the line waits for
  // the person to compare it with the sheet, whatever the reader said.
  const ocrIds = new Set(sheets.filter((s) => (s.visualTokens || []).some((t) => t.source === "ocr_text")).map((s) => s.id));
  for (const l of lines) {
    const viaSchedule = l.cand.id.startsWith("sch-footing") ? footSheetId : l.cand.id === "sch-columns" || l.cand.id === "sch-necks" ? colSheetId : "";
    if (!ocrIds.has(l.sheetId) && !ocrIds.has(viaSchedule)) continue;
    l.cand.review = true;
    if (l.cand.confidence === "high") l.cand.confidence = "medium";
    l.cand.checks = [...l.cand.checks, tr("قُرئ بالقراءة الضوئية من جدول أو مخطط مرسوم خطوطاً بلا نص؛ طابق الأرقام مع اللوحة قبل الاعتماد")];
  }
  return { lines, replaced, notes };
}
