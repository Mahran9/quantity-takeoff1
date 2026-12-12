import { BlueprintSheet } from "../types";
import { Candidate } from "./candidate";
import { t as tr } from "../i18n";

/**
 * Reads what is WRITTEN on a drawing (not what is drawn): piece marks (C12, B3, PU5 …) and printed
 * bolt notes ("14 XM 20 X 70"). Steel erection / shop drawings carry their quantities this way and
 * have no scale at all, so line measuring can never work on them.
 */
const FAMILY: Record<string, string> = {
  C: tr("أعمدة"), B: tr("كمرات"), PU: tr("مدادات سقف (Purlins)"), RF: tr("رافترات / كمرات سقف"), SR: tr("شدادات (Sag rods)"),
  BR: tr("تكتيف (Bracing)"), GT: tr("كمرات جانبية"), EG: tr("كمرات حافة"), ST: tr("ستيفنرات"), P: tr("بلاطات / صفائح"), PL: tr("صفائح"),
};

/** Reinforced-concrete drawings use the same letters for other members. */
const RC_FAMILY: Record<string, string> = {
  C: tr("أعمدة خرسانية"), F: tr("قواعد"), PD: tr("أعناق/ركائز خرسانية (Pedestals)"), CF: tr("قواعد مشتركة"), N: tr("رقاب أعمدة"), GB: tr("ميدات"), TB: tr("ميدات ربط"), B: tr("كمرات خرسانية"),
  RB: tr("كمرات سقف"), R: tr("أنواع بلاطات هوردي (R)"), S: tr("أنواع بلاطات مصمتة (S)"), SB: tr("كمرات ثانوية"), W: tr("جدران خرسانية"), SW: tr("جدران قص"), ST: tr("درج"),
};
/**
 * In a concrete design set only a column or footing mark stands for one member. Beam, tie-beam and slab marks
 * label spans or slab types (one beam can carry its mark several times), so their counts are not quantities:
 * they are offered for review, not added to the BOQ.
 */
const RC_MEMBER_MARKS = new Set(["C", "F", "CF", "N", "PD"]);
const STEEL_CAT = "أعمال الهياكل المعدنية والهناجر";
const RC_CAT = "أعمال خرسانية مسلحة وعادية";

/**
 * Steel shop/erection drawings carry bolts, rolled sections and purlins; anything else with piece marks
 * (C1, F3, GB2, TB1 …) is a reinforced-concrete drawing and its members are concrete, not steel.
 */
export function isSteelDrawing(texts: string[], s: Pick<MarkStats, "bolts" | "sections">): boolean {
  if (s.bolts.length || s.sections.length) return true;
  const joined = texts.join(" ");
  const steel = (joined.match(/\b(IPE|HEA|HEB|HEM|UPN|SHS|RHS|CHS)\s?\d{2,4}|\bZZ\s?\d{3}-|\b(UB|UC|PURLINS?|RAFTERS?|ANCHOR\s?BOLTS?|BRACING|BASE\s?PLATE|HAUNCH|GIRTS?|SAGROD)\b/gi) || []).length;
  const rc = (joined.match(/Ø|\bT\d{2}\b|\bFOOTINGS?\b|\bBLINDING\b|\bSTIRRUPS?\b|\bCONCRETE\b|\bREINF|\bSLAB\b|\bTIE\s?BEAMS?\b|\bNECK\b|خرسان|قواعد|ميد|تسليح/gi) || []).length;
  return steel > rc;
}

export interface LabelCount { label: string; n: number }
export interface MarkStats {
  /** Section designations written on design drawings: "SHS 100x4", "Z200x50x16.5x1.8", "W200-300*5 / F150*6". */
  sections: LabelCount[];
  /** Beam marks written with a dot or space: "S.B 2", "M.B3". */
  beams: { prefix: string; total: number; marks: LabelCount[] }[];
  /** Bracing rods: "ROD 24 mm". */
  rods: LabelCount[];
  families: { prefix: string; total: number; marks: { mark: string; n: number }[] }[];
  bolts: { dia: number; len: number; n: number; notes: number }[];
  tokens: number;
}

export function readMarkStats(texts: string[]): MarkStats {
  const byMark = new Map<string, number>();
  const bolts = new Map<string, { dia: number; len: number; n: number; notes: number }>();
  // Bolt notes arrive split into separate text items ("14","XM","20","X","70"), so match on the joined stream.
  const joined = texts.join(" ").replace(/\s+/g, " ");
  for (const b of joined.matchAll(/(?<![\d.])(\d{1,3}) XM (\d{1,3}) X (\d{1,4})(?![\d.])/gi)) {
    const key = `${b[2]}x${b[3]}`;
    const cur = bolts.get(key) || { dia: +b[2], len: +b[3], n: 0, notes: 0 };
    cur.n += +b[1]; cur.notes += 1; bolts.set(key, cur);
  }
  for (const raw of texts) {
    const t = raw.trim();
    // «F2*» is its own type (a variant of F2 with its own schedule row), counted apart and never dropped: a mark with no
    // size is then named as missing instead of vanishing from the count (AlUlyaan P3: three F2* footings).
    if (/^([A-Z]{1,2})(\d{1,3})\*?$/.test(t)) byMark.set(t, (byMark.get(t) || 0) + 1);
  }
  const fam = new Map<string, { mark: string; n: number }[]>();
  for (const [mark, n] of byMark) {
    const p = /^[A-Z]+/.exec(mark)![0];
    (fam.get(p) || fam.set(p, []).get(p)!).push({ mark, n });
  }
  const num = (s: string) => parseInt(s.replace(/\D/g, ""), 10) || 0;
  const families = [...fam].map(([prefix, marks]) => ({
    prefix,
    total: marks.reduce((s, x) => s + x.n, 0),
    marks: marks.sort((a, b) => num(a.mark) - num(b.mark)),
  }))
    // a prefix with one or two stray hits is a grid label / note, not a piece family
    .filter((f) => f.total >= 3)
    .sort((a, b) => b.total - a.total);
  const tally = (re: RegExp, norm: (m: RegExpMatchArray) => string) => {
    const m = new Map<string, number>();
    for (const x of joined.matchAll(re)) { const k = norm(x); m.set(k, (m.get(k) || 0) + 1); }
    return [...m].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n);
  };
  const sections = [
    ...tally(/\b(SHS|RHS|CHS)\s?(\d{2,3})\s?[xX*]\s?(\d{1,3}(?:\.\d+)?)\b/g, (m) => `${m[1]} ${m[2]}x${m[3]}`),
    ...tally(/\bZ\s?(\d{2,3})\s?x\s?(\d{2,3})\s?x\s?([\d.]+)\s?x\s?([\d.]+)\b/gi, (m) => `Z${m[1]}x${m[2]}x${m[3]}x${m[4]}`),
    ...tally(/\b(IPE|HEA|HEB|HEM|UPN)\s?(\d{2,4})\b/g, (m) => `${m[1]}${m[2]}`),
    ...tally(/\bZZ\s?(\d{2,3})-(\d(?:\.\d+)?)-(\d+)-(\d+)\b/g, (m) => `ZZ${m[1]}-${m[2]}-${m[3]}-${m[4]}`),
    ...tally(/\bW\s?(\d{2,3}-?\d{0,3})\s?[x*]\s?(\d{1,2})\s?\/\s?F\s?(\d{2,3})\s?[x*]\s?(\d{1,2})\b/gi, (m) => `W${m[1]}*${m[2]} / F${m[3]}*${m[4]}`),
  ];
  const beamMap = new Map<string, Map<string, number>>();
  for (const x of joined.matchAll(/\b(S\.B|M\.B|ST\.B)\s?(\d{1,2})\b/g)) {
    const mk = `${x[1]} ${x[2]}`;
    const g = beamMap.get(x[1]) || beamMap.set(x[1], new Map()).get(x[1])!;
    g.set(mk, (g.get(mk) || 0) + 1);
  }
  const beams = [...beamMap].map(([prefix, g]) => ({ prefix, total: [...g.values()].reduce((a, b) => a + b, 0), marks: [...g].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n) }));
  const rods = tally(/\bROD\s?(\d{2})\s?mm/gi, (m) => tr("قضيب {0} مم", [m[1]]));
  // Sag rods (hanger rods between purlins; NOT the cladding, which the trade calls "الشنكو"): drawn with a "D12" tag per rod and a "ROD12" note.
  const sagD = new Map<number, number>();
  for (const t of texts) { const m = /^D(\d{1,2})$/.exec(t.trim()); if (m && +m[1] >= 8 && +m[1] <= 20) sagD.set(+m[1], (sagD.get(+m[1]) || 0) + 1); }
  const hasSag = /SAG\s?ROD|\bROD\s?\d{1,2}\b/i.test(joined);
  if (hasSag) for (const [d, n] of sagD) if (n >= 3) rods.push({ label: tr("قضبان تعليق Ø{0} مم", [d]), n });
  return { families, bolts: [...bolts.values()].sort((a, b) => b.n - a.n), tokens: texts.length, sections, beams, rods };
}

export function readMarks(sheet: BlueprintSheet): Candidate[] {
  // CAD exports often print the same label twice at the same spot (overprint): count it once.
  const seen = new Set<string>();
  // Marks drawn as lines (SHX fonts, no text layer) are read at upload into "stroke-" words: they count like text, and
  // every line built on them waits for review (a digit may be misread or a mark missed).
  const all = (sheet.visualTokens || []).filter((t) => t.source === "pdf_text" || (t.source === "ocr_text" && t.id.startsWith("stroke-")));
  const fromStrokes = all.some((t) => t.source === "ocr_text");
  const positioned = new Set(all.map((t) => `${Math.round(t.x / 0.004)}|${Math.round(t.y / 0.004)}`)).size > all.length * 0.3;
  const toks = all.filter((t) => {
    if (!positioned) return true;
    const k = `${t.text}|${Math.round(t.x / 0.004)}|${Math.round(t.y / 0.004)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const texts = toks.map((t) => t.text);
  if (texts.length < 5) return [];
  const s = readMarkStats(texts);
  const out: Candidate[] = [];
  const steel = isSteelDrawing(texts, s);
  // A sheet that carries the anchor-bolt plan beside a mezzanine and a roof plan: the columns are the labels inside the
  // anchor plan's own column of the page (between the neighbouring plan titles), not every label on the sheet.
  let band: { x0: number; x1: number; y1: number } | null = null;
  {
    const titles = toks.filter((t) => /^(ANCHOR BOLTS? PLAN|MEZZANINE PLAN|ROOF PLAN)$/i.test(t.text.trim()) && t.y > 0);
    const anchor = titles.find((t) => /ANCHOR/i.test(t.text));
    if (anchor && titles.length >= 2) {
      // A title's token starts at its left edge; the plan it names is centred on the title, about half a title wide further right.
      const c = (t: { x: number }) => t.x + 0.05;
      const xs = titles.map(c).sort((a, b) => a - b);
      const i = xs.indexOf(c(anchor));
      band = { x0: i === 0 ? 0 : (xs[i - 1] + c(anchor)) / 2, x1: i === xs.length - 1 ? 1 : (c(anchor) + xs[i + 1]) / 2, y1: anchor.y + 0.02 };
    }
  }
  // Only a sheet that is just the anchor-bolt plan: when it also holds a mezzanine/roof plan the labels are not all columns.
  const isAnchorPlan = texts.some((t) => /ANCHOR BOLTS? PLAN/i.test(t)) && (!!band || !texts.some((t) => /MEZZANINE|ROOF PLAN|FLOOR PLAN|FRAMING|ELEVATION/i.test(t)));
  const bandTexts = band ? toks.filter((t) => t.x >= band!.x0 && t.x <= band!.x1 && t.y <= band!.y1).map((t) => t.text) : null;
  const bandN = (label: string) => (bandTexts ? bandTexts.filter((t) => t.trim() === label).length : null);
  const hasSchedule = texts.some((t) => /SCHEDULE/i.test(t));
  // Architectural plans tag doors and windows with a bare "D" / "W". (On a steel set "D12" is a rod diameter.)
  if (!steel && texts.some((t) => /FLOOR PLAN|ROOF PLAN/i.test(t))) {
    // Some CAD fonts export the tag number as a control character ("D\u0014"), so accept a letter followed by one.
    const tags = texts.map((t) => /^([DW])([\u0000-\u001f]|\d{1,2})?$/.exec(t.trim())).filter(Boolean) as RegExpExecArray[];
    for (const [ch, name] of [["D", tr("أبواب")], ["W", tr("نوافذ")]] as const) {
      const mine = tags.filter((m) => m[1] === ch);
      const n = mine.length;
      const kinds = new Set(mine.map((m) => m[2] || "")).size;
      if (n >= 1) out.push({
        id: `mrk-tag-${ch}`, description: tr("{0} (علامة {1}) — {2}", [name, ch, sheet.code]), category: "أعمال الأبواب والشبابيك والألمنيوم",
        dim: "count", unit: "عدد", quantity: n, count: n, sources: ["mark"], confidence: "low", selected: false,
        evidence: tr("نص مكتوب على اللوحة {0}: علامة «{1}» مكتوبة {2} مرة ({3} نوع/رقم مختلف)", [sheet.code, ch, n, kinds]),
        checks: [tr("رقم النوع غير مقروء من الملف: طابق العدد والمقاسات مع جدول الأبواب والشبابيك على اللوحة")],
        layer: tr("علامات {0}", [ch]),
      });
    }
  }
  const where = tr("نص مكتوب على اللوحة {0}", [sheet.code]);
  const sample = (marks: { mark: string; n: number }[]) =>
    marks.slice(0, 12).map((m) => (m.n > 1 ? `${m.mark}×${m.n}` : m.mark)).join(tr("، ")) + (marks.length > 12 ? " …" : "");
  // Concrete plans: member marks are counted only on the drawing area above the schedule tables and typical details,
  // where each mark is repeated for the table row and the section detail as well.
  let planFamilies = s.families;
  if (!steel && hasSchedule) {
    const schedY = Math.min(...toks.filter((t) => /SCHEDULE/i.test(t.text)).map((t) => t.y));
    const above = toks.filter((t) => t.y < schedY - 0.005);
    // Tokens without real positions (y = 0) or a table at the very top: nothing to separate, keep every label.
    if (schedY > 0.15 && above.length >= 5) planFamilies = readMarkStats(above.map((t) => t.text)).families;
  }
  for (const f of planFamilies) {
    // A steel set also carries concrete marks (GB, F, PD …) on its elevations and base details: not steel quantities.
    if (steel && !FAMILY[f.prefix]) continue;
    const name = (steel ? FAMILY[f.prefix] : RC_FAMILY[f.prefix]) || tr("علامات {0}", [f.prefix]);
    out.push({
      id: `mrk-${f.prefix}`,
      description: steel
        ? tr("{0} ({1}) — {2} علامة مختلفة", [name, sheet.code, f.marks.length])
        : f.prefix === "PD" ? tr("أعناق القواعد {0}", [f.marks.map((m) => m.mark).join(tr("، "))])
        : tr("عدد {0} حسب العلامات ({1}{2})", [name, f.marks.map((m) => m.mark).slice(0, 8).join(tr("، ")), f.marks.length > 8 ? "…" : ""]),
      category: steel ? STEEL_CAT : RC_CAT,
      dim: "count", unit: "عدد", quantity: f.total, count: f.total,
      sources: ["mark"], confidence: "medium", selected: steel || RC_MEMBER_MARKS.has(f.prefix),
      evidence: tr("{0}: ظهرت علامات {1} {2} مرة ({3}){4}", [where, f.prefix, f.total, sample(f.marks), !steel && hasSchedule ? tr(" (فوق الجداول والتفاصيل النموذجية فقط)") : ""]),
      checks: steel
        ? [tr("العدد = عدد مرات ظهور العلامة في هذا المنظر؛ لا تجمعه مع لوحة تعرض نفس العناصر من زاوية أخرى")]
        : RC_MEMBER_MARKS.has(f.prefix)
          ? [tr("عدد العناصر فقط: حجم الخرسانة يحتاج مقاس كل علامة من جدول القواعد/الأعمدة على اللوحة")]
          : [tr("عدد مرات كتابة العلامة، لا عدد ولا طول العناصر: الكمرات والميدات تُحسب بالطول والبلاطات بالمساحة")],
      layer: tr("علامات {0}", [f.prefix]),
      // Per-mark counts so the same members shown on several sheets can be merged (largest per mark, never the sum).
      perMark: Object.fromEntries(f.marks.map((m) => [m.mark, m.n])),
    } as Candidate);
  }
  for (const b of s.bolts) {
    out.push({
      id: `mrk-bolt-${b.dia}x${b.len}`,
      description: tr("براغي/أنكر M{0}×{1} مم ({2})", [b.dia, b.len, sheet.code]),
      category: "أعمال الهياكل المعدنية والهناجر",
      dim: "count", unit: "عدد", quantity: b.n, count: b.n,
      sources: ["mark"], confidence: "medium", selected: true,
      evidence: tr("{0}: {1} ملاحظة مكتوبة بصيغة «عدد XM قطر X طول» مجموعها {2}", [where, b.notes, b.n]),
      checks: [tr("الرقم مكتوب صراحة على اللوحة، لكن تأكد أن كل مجموعة براغي لم تُذكر في منظرين")],
      layer: tr("براغي"),
    });
  }
  const lab = (id: string, description: string, n: number, evidence: string) =>
    out.push({
      id, description: `${description} (${sheet.code})`, category: "أعمال الهياكل المعدنية والهناجر",
      dim: "count", unit: "عدد", quantity: n, count: n, sources: ["mark"], confidence: "low", selected: false,
      evidence: `${where}: ${evidence}`,
      checks: [tr("رسم تصميمي: العدد = مرات كتابة التسمية، وليس بالضرورة عدد القطع (قد تُكتب مرة لعدة قطع). القياس الفعلي يحتاج المقياس أو قائمة المواد")],
      layer: tr("تسميات المقاطع"),
    });
  const ROLLED = /^(IPE|HEA|HEB|HEM|UPN)\d+$/;
  for (const x of s.sections) {
    const nCol = bandN(x.label) ?? x.n;
    if (ROLLED.test(x.label) && isAnchorPlan && nCol > 0) {
      out.push({
        id: `mrk-col-${x.label}`, description: tr("أعمدة {0} ({1})", [x.label, sheet.code]), category: STEEL_CAT,
        dim: "count", unit: "عدد", quantity: nCol, count: nCol, sources: ["mark"], confidence: "medium", selected: true,
        evidence: tr("{0}: على مخطط براغي التثبيت تُكتب تسمية المقطع «{1}» مرة عند كل قاعدة عمود، فظهرت {2} مرة{3}", [where, x.label, nCol, band ? tr(" داخل مخطط براغي التثبيت وحده من بين المخططات على اللوحة") : ""]),
        checks: [tr("كل تسمية = قاعدة عمود واحدة؛ طابقها مع عدد القواعد على المخطط")],
        layer: tr("أعمدة"),
      });
    } else if (ROLLED.test(x.label)) {
      lab(`mrk-sec-${x.label}`, tr("مقطع {0} (عمود أو جملون/رفتر أو كمرة حسب موضعه)", [x.label]), x.n, tr("التسمية «{0}» مكتوبة {1} مرة، بعضها في المناظر الجانبية أيضاً", [x.label, x.n]));
    } else if (/^ZZ/.test(x.label)) {
      lab(`mrk-sec-${x.label}`, tr("مدادات (Purlins) {0}", [x.label]), x.n, tr("النوع «{0}» مذكور {1} مرة في ملاحظات اللوحة، وطول المدادات غير مكتوب", [x.label, x.n]));
    } else if (/^(SHS|RHS|CHS)/.test(x.label)) {
      lab(`mrk-sec-${x.label}`, tr("تكتيف / أنابيب {0}", [x.label]), x.n, tr("التسمية «{0}» مكتوبة {1} مرة", [x.label, x.n]));
    } else lab(`mrk-sec-${x.label}`, tr("مقطع {0}", [x.label]), x.n, tr("التسمية «{0}» مكتوبة {1} مرة", [x.label, x.n]));
  }
  // Main portal frames: one frame = two columns on its two grid lines, confirmed against the grid numbers 1…N.
  if (isAnchorPlan) {
    const cols = s.sections.filter((x) => ROLLED.test(x.label)).reduce((a, x) => a + (bandN(x.label) ?? x.n), 0);
    const nums = new Set(texts.map((t) => (/^\d{1,2}$/.test(t.trim()) ? +t.trim() : 0)).filter(Boolean));
    let N = 0;
    while (nums.has(N + 1)) N++;
    if (N >= 3 && cols === 2 * N) {
      out.push({
        id: "mrk-frames", description: tr("جملونات (إطارات رئيسية) — {0} إطار ({1})", [N, sheet.code]), category: STEEL_CAT,
        dim: "count", unit: "عدد", quantity: N, count: N, sources: ["mark"], confidence: "medium", selected: true,
        evidence: tr("{0}: محاور الإطارات 1 إلى {1} و{2} عموداً = {3} × 2", [where, N, cols, N]),
        checks: [tr("عدد الأعمدة يساوي ضعف عدد المحاور المرقمة، فكل محور إطار بعمودين")],
        layer: tr("جملونات"),
      });
    }
  }
  for (const g of s.beams) lab(`mrk-beam-${g.prefix}`, tr("كمرات {0}", [g.prefix]), g.total, `${g.marks.map((m) => `${m.label}×${m.n}`).join(tr("، "))}`);
  for (const x of s.rods) lab(`mrk-rod-${x.label}`, /قضبان تعليق|Sag rods/.test(x.label) ? `${x.label} (Sag rods)` : tr("تكتيف {0}", [x.label]), x.n, /قضبان تعليق|Sag rods/.test(x.label) ? tr("الوسم «{0}» مكتوب {1} مرة، وهو يُكرَّر في المنظر والتفصيل", [x.label.replace(/.*Ø/, "D").replace(/ (مم|mm)$/, ""), x.n]) : tr("«{0}» مكتوب {1} مرة", [x.label, x.n]));
  const plates = readPlateList(texts);
  if (plates) {
    const ok = plates.printedTotal !== undefined;
    out.push({
      id: "mrk-plates", description: tr("ألواح فولاذية حسب قائمة الألواح ({0} سطر) — {1}", [plates.rows.length, sheet.code]),
      category: "أعمال الهياكل المعدنية والهناجر", dim: "count", unit: "طن", quantity: plates.tons,
      sources: ["mark"], confidence: ok ? "high" : "medium", selected: ok,
      evidence: tr("قائمة الألواح على اللوحة {0}: {1} سطراً، كل وزن = السماكة×العرض×الطول×7.85 {2}", [sheet.code, plates.rows.length, ok ? tr("والمجموع {0} طن مطبوع ويطابق", [plates.printedTotal]) : tr("(لا يوجد مجموع مطبوع للمقارنة)")]),
      checks: [ok ? tr("المجموع المحسوب يطابق المجموع المطبوع في القائمة") : tr("راجع المجموع مع القائمة المطبوعة")],
      layer: tr("قائمة الألواح"),
    });
  }
  if (fromStrokes) {
    const note = tr("العلامات مقروءة من نص مرسوم خطوطاً (لا يوجد نص في الملف)؛ قد يُقرأ رقم خطأً أو تفوت علامة. طابق العدد مع المخطط");
    for (const c of out) { c.review = true; c.confidence = "low"; c.checks = [...(c.checks || []), note]; }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Unified table of marks across all sheets                            */
/* ------------------------------------------------------------------ */

export interface MarkRow {
  kind: "علامة" | "براغي" | "مقطع" | "كمرة" | "قضيب";
  label: string;
  /** sheet code -> times written on that sheet */
  perSheet: Record<string, number>;
  /** The same label on several sheets is usually the same member in another view: take the largest, never the sum. */
  best: number;
  total: number;
  warning: string;
}

export function buildMarksTable(sheets: BlueprintSheet[]): { rows: MarkRow[]; codes: string[] } {
  const map = new Map<string, MarkRow>();
  const codes: string[] = [];
  const add = (kind: MarkRow["kind"], label: string, code: string, n: number) => {
    const key = `${kind}|${label}`;
    const r = map.get(key) || { kind, label, perSheet: {}, best: 0, total: 0, warning: "" };
    r.perSheet[code] = (r.perSheet[code] || 0) + n;
    map.set(key, r);
  };
  for (const sh of sheets) {
    const texts = (sh.visualTokens || []).filter((t) => t.source === "pdf_text").map((t) => t.text);
    if (texts.length < 5) continue;
    const s = readMarkStats(texts);
    const code = sh.code || sh.id;
    let any = false;
    for (const f of s.families) for (const m of f.marks) { add("علامة", m.mark, code, m.n); any = true; }
    for (const b of s.bolts) { add("براغي", `M${b.dia}×${b.len}`, code, b.n); any = true; }
    for (const x of s.sections) { add("مقطع", x.label, code, x.n); any = true; }
    for (const g of s.beams) for (const m of g.marks) { add("كمرة", m.label, code, m.n); any = true; }
    for (const x of s.rods) { add("قضيب", x.label, code, x.n); any = true; }
    if (any) codes.push(code);
  }
  const rows = [...map.values()].map((r) => {
    const v = Object.values(r.perSheet);
    r.total = v.reduce((a, b) => a + b, 0);
    r.best = Math.max(...v);
    if (v.length > 1) r.warning = tr("مكتوبة في {0} لوحات: غالباً نفس العناصر من منظر آخر، لا تجمعها (الأرجح {1})", [v.length, r.best]);
    return r;
  });
  rows.sort((a, b) => a.kind.localeCompare(b.kind, "ar") || a.label.localeCompare(b.label, undefined, { numeric: true }));
  return { rows, codes };
}

/* ------------------------------------------------------------------ */
/* Plate list (T, W, L, weight, qty, total) -> tonnage                 */
/* ------------------------------------------------------------------ */

export interface PlateRow { no: number; t: number; w: number; l: number; weight: number; qty: number; total: number }

/** Reads a printed plate list: rows of "No T W L Weight QTY Total(ton)". Rows that do not satisfy weight = T*W*L*7.85e-6 are dropped. */
export function readPlateList(texts: string[]): { rows: PlateRow[]; tons: number; printedTotal?: number; rejected: number } | null {
  const joined = texts.join(" ");
  if (!/\bT\b/.test(joined) || !/\bW\b/.test(joined) || !/\bL\b/.test(joined) || !/QTY/i.test(joined)) return null;
  const nums: number[] = [];
  for (const t of texts) for (const m of t.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/g) || []) nums.push(parseFloat(m));
  const rows: PlateRow[] = [];
  let rejected = 0;
  let i = 0;
  while (i + 7 <= nums.length) {
    const [no, t, w, l, weight, qty, total] = nums.slice(i, i + 7);
    const calc = t * w * l * 7.85e-6;
    const ok = Number.isInteger(no) && no === rows.length + 1 && t > 0 && w >= 50 && l >= 50 && Math.abs(weight - calc) <= Math.max(0.5, calc * 0.01) && qty > 0 && Math.abs(total - (weight * qty) / 1000) <= 0.02;
    if (ok) { rows.push({ no, t, w, l, weight, qty, total }); i += 7; }
    else if (rows.length === 0) i += 1; // still hunting for the first valid row
    else { rejected += 1; break; }
  }
  if (rows.length < 2) return null;
  const tons = Math.round(rows.reduce((a, r) => a + (r.weight * r.qty) / 1000, 0) * 100) / 100;
  const next = nums[i];
  const printedTotal = next !== undefined && Math.abs(next - tons) < 0.1 ? next : undefined;
  return { rows, tons, printedTotal, rejected };
}
