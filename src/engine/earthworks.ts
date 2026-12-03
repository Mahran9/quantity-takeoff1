import { Candidate } from "./candidate";

/**
 * Earthworks for a building on footings: excavation, backfill around the foundations and the area of the soil
 * replacement layers under them. Drawings rarely state the natural ground level, so the excavation depth is the
 * person's input; without it only the area is given.
 *
 * Footprint = the floor enclosed by the outer ground beams (the slab-on-grade area line, with its outline length),
 * widened by a working margin all round. Backfill = excavation − the concrete buried in it (blinding, footings,
 * necks, ground and tie beams). Every line goes for review: the margin and the depth are assumptions stated on it.
 */
export const WORK_MARGIN = 1.0; // m of working space beyond the outer ground beams
const CAT = "أعمال الحفر والردم والأساسات";
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Concrete that sits inside the excavation, recognised by its line description. */
const BURIED: { re: RegExp; name: string }[] = [
  { re: /نظافة/, name: "النظافة" },
  { re: /للقواعد/, name: "القواعد" },
  { re: /رقاب/, name: "رقاب الأعمدة" },
  { re: /للميدات|الكمرات الأرضية/, name: "الميدات" },
  { re: /للشدادات|الربط بين القواعد/, name: "الشدادات" },
];

export interface EarthworkInput { excavationDepth?: number }

export function earthworks(
  final: { sheetId: string; cands: Candidate[] }[],
  a: EarthworkInput = {}
): { sheetId: string; cand: Candidate }[] {
  const out: { sheetId: string; cand: Candidate }[] = [];
  const floors = final.flatMap((f) => f.cands.filter((c) => /-SOG$/.test(c.id) && c.unit === "م²" && c.quantity > 0).map((c) => ({ sheetId: f.sheetId, c })));
  if (!floors.length) return out;
  // One building: the largest ground-beam floor (other plans in the file redraw parts of it).
  const { sheetId, c: floor } = floors.sort((p, q) => q.c.quantity - p.c.quantity)[0];
  const A = floor.quantity, P = floor.length && floor.length > 0 ? floor.length : 4 * Math.sqrt(A);
  const m = WORK_MARGIN;
  const Aex = A + P * m + 4 * m * m;
  const basis = `مساحة الأرضية داخل الميدات ${r1(A)} م² + هامش عمل ${m.toFixed(1)} م حول محيطها ${r1(P)} م`;
  out.push({ sheetId, cand: {
    id: "earth-area",
    description: "مساحة الحفر وطبقات الإحلال تحت المبنى",
    category: CAT, dim: "area", unit: "م²", quantity: r3(Aex), sources: ["cad"], confidence: "medium",
    evidence: `${basis} = ${r1(Aex)} م². لطبقات الإحلال والدك تحت الأساسات (رمل، بيس كورس): اضربها في سمك كل طبقة`,
    checks: ["هامش العمل حول المبنى مفترض؛ عدّله حسب طريقة الحفر وتقرير التربة"],
    selected: true, formula: "المساحة + المحيط × الهامش + 4 × الهامش²", review: true,
  } });

  const D = a.excavationDepth;
  if (!D || D < 0.3 || D > 8) return out;
  const vol = Aex * D;
  out.push({ sheetId, cand: {
    id: "earth-excavation",
    description: `حفر في جميع أنواع التربة حتى منسوب التأسيس (عمق ${D.toFixed(2)} م)`,
    category: CAT, dim: "volume", unit: "م³", quantity: r3(vol), sources: ["cad"], confidence: "medium",
    evidence: `${basis} = ${r1(Aex)} م² × عمق الحفر ${D.toFixed(2)} م`,
    checks: ["عمق الحفر من إدخالك (من سطح الأرض الطبيعية إلى أسفل النظافة)؛ تأكد منه من المناسيب وتقرير التربة"],
    selected: true, formula: "مساحة الحفر × العمق", review: true,
  } });

  // Concrete buried in the excavation, taken from the lines already read (each line counted once).
  let buried = 0;
  const parts: string[] = [];
  const used = new Set<Candidate>();
  for (const b of BURIED) {
    let q = 0;
    for (const f of final) for (const c of f.cands)
      if (!used.has(c) && c.unit === "م³" && c.selected && b.re.test(c.description) && !/حديد/.test(c.description) && c.category !== CAT) {
        used.add(c); q += c.quantity;
      }
    if (q > 0) { buried += q; parts.push(`${b.name} ${r1(q)}`); }
  }
  const fill = vol - buried;
  if (fill > 0) out.push({ sheetId, cand: {
    id: "earth-backfill",
    description: "ردم حول الأساسات بالدك على طبقات حتى منسوب أسفل الأرضيات",
    category: CAT, dim: "volume", unit: "م³", quantity: r3(fill), sources: ["cad"], confidence: "medium",
    evidence: `الحفر ${r1(vol)} م³ − الخرسانة المدفونة ${r1(buried)} م³ (${parts.join("، ") || "لا شيء مقروء"})`,
    checks: [
      "الردم فوق منسوب الأرض الطبيعية حتى منسوب الأرضيات غير محسوب (يحتاج منسوب الأرضيات)",
      "طبقات الإحلال تحت النظافة (رمل، بيس كورس) خارج هذا العمق: حفرها إضافي = مساحة الحفر × سمكها",
      ...(parts.length < 3 ? ["لم تُقرأ كل خرسانات الأساسات؛ الردم قد يكون أكبر من الحقيقي"] : []),
    ],
    selected: true, formula: "الحفر − (النظافة + القواعد + الرقاب + الميدات + الشدادات)", review: true,
  } });
  return out;
}
