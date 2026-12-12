import { BlueprintSheet } from "../types";
import { Candidate } from "./candidate";
import { pageMetresPerPtInSet } from "./labelledSteel";
import { t as tr } from "../i18n";

const RC_CAT = "أعمال خرسانية مسلحة وعادية";
/** Tie/ground beam section assumed when no size is written: the line says so and waits for review. */
export const DEFAULT_BEAM_SECTION = { b: 0.3, h: 0.5 };
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const NAME: Record<string, string> = {
  SF: "شدادات بين القواعد", TB: "شدادات (ميدات ربط)", GB: "ميدات أرضية", GW: "ميدات تحت الجدران/السور", SB: "ميدات ربط ثانوية",
};

/**
 * Beam sizes written as text anywhere in the set: "GB1 (30x60)", "SF 30*50", "TB2 30X70" (cm when ≥ 10, else m).
 * Outlined schedules give nothing here; the line then says the section is assumed.
 */
export function writtenBeamSections(sheets: BlueprintSheet[]): Record<string, { b: number; h: number; code: string }> {
  const out: Record<string, { b: number; h: number; code: string }> = {};
  // Beam schedules written as a table (MARK | WIDTH | DEPTH …): each row is read first, a size written inside a label
  // only where no table names the beam.
  for (const sh of sheets) for (const [k, v] of Object.entries(tableBeamSections(sh))) out[k] ??= { ...v, code: sh.code };
  for (const sh of sheets)
    for (const t of sh.visualTokens || []) {
      const m = /^(SF|GB|TB|GW|SB)\s?(\d{0,2})\s*\(?\s*(\d+(?:\.\d+)?)\s*[xX×*]\s*(\d+(?:\.\d+)?)\s*\)?$/.exec(t.text.trim().toUpperCase());
      if (!m) continue;
      const v = [+m[3], +m[4]].map((x) => (x >= 10 ? x / 100 : x));
      if (v.some((x) => !(x >= 0.1 && x <= 2))) continue;
      out[`${m[1]}${m[2]}`] ??= { b: Math.min(...v), h: Math.max(...v), code: sh.code };
    }
  return out;
}

/**
 * A beam schedule drawn as a table: a mark (GB1, TB2 …) followed on its row by the width then the depth, in metres or
 * centimetres, on a sheet that carries the WIDTH / DEPTH (or SECTION) headings. Two schedules side by side share rows,
 * so a row stops at the next mark. Width and depth keep the order written under the headings.
 */
export function tableBeamSections(sheet: BlueprintSheet): Record<string, { b: number; h: number }> {
  const toks = (sheet.visualTokens || []).filter((t) => t.source === "pdf_text" || t.source === "ocr_text");
  const out: Record<string, { b: number; h: number }> = {};
  // A schedule sheet: a SCHEDULE title and both WIDTH and DEPTH headings (a plan's «SECTION B-B» is not one), or the same
  // in Arabic — «جدول», «العرض», «العمق» — read right to left (Rawafid P11). PDFs stretch Arabic words with filler letters
  // (ـ, ѧ): they are taken out before matching.
  const plain = (s: string) => s.replace(/[\u0640\u0467]/g, "").replace(/\s+/g, " ").trim();
  const has = (re: RegExp) => toks.some((t) => re.test(plain(t.text)));
  const english = has(/SCHEDULE/i) && has(/^WIDTH$/i) && has(/^DEPTH$/i);
  const arabic = !english && has(/جدول/) && has(/^العرض$/) && has(/^العمق$/);
  if (!english && !arabic) return out;
  const MARK = /^(SF|GB|TB|GW|SB)\s?(\d{1,2})$/;
  const marks = toks.filter((t) => MARK.test(t.text.trim().toUpperCase()));
  const cy = (t: { y: number; h: number }) => t.y + t.h / 2;
  for (const m of marks) {
    const key = m.text.trim().toUpperCase().replace(/\s+/g, "");
    const rowTol = Math.max(0.004, m.h * 0.6);
    // Width then depth follow the mark in the table's reading direction: to its right (also in Arabic tables drawn left to
    // right, Rawafid P11), else to its left (a table drawn right to left). A row stops at the next mark.
    const side = (right: boolean) => {
      const row = toks
        .filter((t) => t !== m && Math.abs(cy(t) - cy(m)) < rowTol && (right ? t.x > m.x && t.x - m.x < 0.12 : t.x < m.x && m.x - t.x < 0.12))
        .sort((a, b) => (right ? a.x - b.x : b.x - a.x));
      const nextMark = row.findIndex((t) => MARK.test(t.text.trim().toUpperCase()));
      return (nextMark >= 0 ? row.slice(0, nextMark) : row).filter((t) => /^\d+(?:\.\d+)?$/.test(t.text.trim())).slice(0, 2).map((t) => +t.text.trim());
    };
    let cells = side(true);
    if (cells.length < 2 && arabic) cells = side(false);
    if (cells.length < 2) continue;
    const v = cells.map((x) => (x >= 10 ? x / 100 : x));
    if (v.some((x) => !(x >= 0.1 && x <= 2))) continue;
    out[key] ??= { b: v[0], h: v[1] };
  }
  return out;
}

/**
 * Ground and tie beams on a concrete plan: the drawn length of the distinct lines that carry each beam mark (SF, GB1 …)
 * × the beam section, in m³. The section comes from a size written in the set, else it is assumed and the line waits for
 * review naming the missing size. Always reviewed: the drawn length runs between what the drafter drew, which may stop at
 * the footing faces or run through them.
 */
export function readLabelledBeams(sheet: BlueprintSheet, sheets: BlueprintSheet[]): Candidate[] {
  const list = sheet.pdfVector?.labelledBeams;
  if (!list?.length) return [];
  const scale = pageMetresPerPtInSet(sheet, sheets);
  if (!scale) return [];
  const written = writtenBeamSections(sheets);
  // Marks listed in a beam schedule on another sheet of the set. This sheet must not be a schedule itself.
  const scheduled = new Set<string>();
  const isSchedule = Object.keys(tableBeamSections(sheet)).length > 0;
  if (!isSchedule) for (const sh of sheets) if (sh !== sheet) for (const k of Object.keys(tableBeamSections(sh))) scheduled.add(k);
  const out: Candidate[] = [];
  for (const m of list) {
    // A schedule row names each beam once (Rawafid P11: GB1 … GB4 in the table): a plan repeats the mark on every span.
    // A beam the schedule lists may still be short and labelled once or twice on its plan (GB6 at the end of a diagonal).
    if (m.labels < 3 && !scheduled.has(m.section)) continue;
    const metres = r2(m.lengthPt * scale.mpp);
    if (!(metres > 0)) continue;
    const prefix = m.section.replace(/\d+$/, "");
    const sec = written[m.section] || written[prefix];
    const { b, h } = sec || DEFAULT_BEAM_SECTION;
    const missed = m.labels - m.matched;
    // No size for this mark, but the schedule names a mark no plan carries that differs by one digit OCR confuses (3/5/8,
    // 1/7, 0/8): likely the same row read wrongly (AlUlyaan: plan GB3, schedule «GB5»). Said, never applied.
    const CONFUSED: Record<string, string> = { "3": "58", "5": "38", "8": "350", "1": "7", "7": "1", "0": "8" };
    const onPlans = new Set(sheets.flatMap((s) => (s.pdfVector?.labelledBeams || []).filter((x) => x.labels >= 2).map((x) => x.section)));
    const lookalike = sec ? undefined : Object.keys(written).find((k) => k !== m.section && !onPlans.has(k) && k.length === m.section.length
      && [...k].every((ch, i) => ch === m.section[i] || (CONFUSED[m.section[i]] || "").includes(ch)));
    out.push({
      id: `rcb-${m.section}`,
      description: sec
        ? tr("{0} {1} — {2} م.ط بمقطع {3}×{4} م", [tr(NAME[prefix] || "ميدات"), m.section, metres, b, h])
        : tr("{0} {1} — {2} م.ط، المقطع مفترض {3}×{4} م", [tr(NAME[prefix] || "ميدات"), m.section, metres, b, h]),
      category: RC_CAT, dim: "volume", unit: "م³", quantity: r3(metres * b * h), sources: ["pdf"],
      confidence: sec && !scale.borrowed && sheet.pdfVector?.scaleConfidence === "high" ? "medium" : "low", selected: true, review: true,
      evidence: tr("{0} من {1} علامة «{2}» وُجد بجانبها خط مرسوم؛ {3} خطاً مميزاً طولها {4} م بـ{5}", [m.matched, m.labels, m.section, m.lines, metres, scale.how])
        + (m.unlabelled ? tr("، منها {0} فتحة بلا علامة على امتداد نفس الخط بين القواعد", [m.unlabelled]) : ""),
      checks: [
        sec ? tr("المقطع {0}×{1} م مكتوب في اللوحة {2}", [b, h, sec.code])
          : tr("مقطع الميدة غير مقروء (جدول الميدات مرسوم خطوطاً أو غير موجود)؛ افتُرض {0}×{1} م. صحّحه من جدول الميدات: الكمية = {2} م.ط × العرض × العمق", [b, h, metres]),
        ...(missed > 0 ? [tr("{0} علامة بلا خط موازٍ قريب لم تُحسب أطوالها", [missed])] : []),
        ...(lookalike ? [tr("جدول الميدات فيه «{0}» ({1}×{2} م) ولا توجد هذه العلامة على المخططات: قد تكون هي «{3}» مقروءة خطأً. إن كانت كذلك فالكمية = {4} م.ط × {1} × {2}", [lookalike, written[lookalike].b, written[lookalike].h, m.section, metres])] : []),
        ...(sheet.pdfVector?.marksFromStrokes ? [tr("العلامات مقروءة من نص مرسوم خطوطاً (لا يوجد نص في الملف)؛ قد يُقرأ رقم خطأً (3 كـ5). طابق العلامات مع المخطط")] : []),
        tr("الطول المرسوم؛ إن كانت الميدة مرسومة فوق القواعد فاطرح ما يقع داخلها"),
      ],
      formula: tr("{0} م.ط × {1} × {2}", [metres, b, h]), length: metres, layer: m.section,
    });
  }
  return out;
}
