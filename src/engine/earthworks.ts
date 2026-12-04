import { Candidate } from "./candidate";
import { t, isEn } from "../i18n";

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
  { re: isEn() ? /نظافة|blinding/i : /نظافة/, name: t("النظافة") },
  { re: isEn() ? /للقواعد|for footings/i : /للقواعد/, name: t("القواعد") },
  { re: isEn() ? /رقاب|neck/i : /رقاب/, name: t("رقاب الأعمدة") },
  { re: isEn() ? /للميدات|الكمرات الأرضية|grade beams|ground beams/i : /للميدات|الكمرات الأرضية/, name: t("الميدات") },
  { re: isEn() ? /للشدادات|الربط بين القواعد|tie beams/i : /للشدادات|الربط بين القواعد/, name: t("الشدادات") },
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
  const basis = t("مساحة الأرضية داخل الميدات {0} م² + هامش عمل {1} م حول محيطها {2} م", [r1(A), m.toFixed(1), r1(P)]);
  out.push({ sheetId, cand: {
    id: "earth-area",
    description: t("مساحة الحفر وطبقات الإحلال تحت المبنى"),
    category: CAT, dim: "area", unit: "م²", quantity: r3(Aex), sources: ["cad"], confidence: "medium",
    evidence: t("{0} = {1} م². لطبقات الإحلال والدك تحت الأساسات (رمل، بيس كورس): اضربها في سمك كل طبقة", [basis, r1(Aex)]),
    checks: [t("هامش العمل حول المبنى مفترض؛ عدّله حسب طريقة الحفر وتقرير التربة")],
    selected: true, formula: t("المساحة + المحيط × الهامش + 4 × الهامش²"), review: true,
  } });

  const D = a.excavationDepth;
  if (!D || D < 0.3 || D > 8) return out;
  const vol = Aex * D;
  out.push({ sheetId, cand: {
    id: "earth-excavation",
    description: t("حفر في جميع أنواع التربة حتى منسوب التأسيس (عمق {0} م)", [D.toFixed(2)]),
    category: CAT, dim: "volume", unit: "م³", quantity: r3(vol), sources: ["cad"], confidence: "medium",
    evidence: t("{0} = {1} م² × عمق الحفر {2} م", [basis, r1(Aex), D.toFixed(2)]),
    checks: [t("عمق الحفر من إدخالك (من سطح الأرض الطبيعية إلى أسفل النظافة)؛ تأكد منه من المناسيب وتقرير التربة")],
    selected: true, formula: t("مساحة الحفر × العمق"), review: true,
  } });

  // Concrete buried in the excavation, taken from the lines already read (each line counted once).
  let buried = 0;
  const parts: string[] = [];
  const used = new Set<Candidate>();
  for (const b of BURIED) {
    let q = 0;
    for (const f of final) for (const c of f.cands)
      if (!used.has(c) && c.unit === "م³" && c.selected && b.re.test(c.description) && !(isEn() ? /حديد|steel|reinforcement/i : /حديد/).test(c.description) && c.category !== CAT) {
        used.add(c); q += c.quantity;
      }
    if (q > 0) { buried += q; parts.push(`${b.name} ${r1(q)}`); }
  }
  const fill = vol - buried;
  if (fill > 0) out.push({ sheetId, cand: {
    id: "earth-backfill",
    description: t("ردم حول الأساسات بالدك على طبقات حتى منسوب أسفل الأرضيات"),
    category: CAT, dim: "volume", unit: "م³", quantity: r3(fill), sources: ["cad"], confidence: "medium",
    evidence: t("الحفر {0} م³ − الخرسانة المدفونة {1} م³ ({2})", [r1(vol), r1(buried), parts.join(t("، ")) || "لا شيء مقروء"]),
    checks: [
      t("الردم فوق منسوب الأرض الطبيعية حتى منسوب الأرضيات غير محسوب (يحتاج منسوب الأرضيات)"),
      t("طبقات الإحلال تحت النظافة (رمل، بيس كورس) خارج هذا العمق: حفرها إضافي = مساحة الحفر × سمكها"),
      ...(parts.length < 3 ? [t("لم تُقرأ كل خرسانات الأساسات؛ الردم قد يكون أكبر من الحقيقي")] : []),
    ],
    selected: true, formula: t("الحفر − (النظافة + القواعد + الرقاب + الميدات + الشدادات)"), review: true,
  } });
  return out;
}
