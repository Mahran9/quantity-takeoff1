import { Candidate } from "./candidate";
import { pairSpans, Seg, Span } from "./cadMembers";
import { explodeDxf } from "../utils/dxfGeometry";

/**
 * Block walls from a CAD plan. A wall is drawn as its two faces, its thickness apart; reading the raw line length on
 * a wall layer counts every wall twice (and its ends and openings besides). Here the faces are paired, so each wall
 * counts once, at its own thickness. Blocks are expanded (architects often draw floors as blocks).
 *
 * An architectural set repeats a plan on several sheets (layout, furniture, finishes) and can hold design
 * alternatives side by side; the walls are grouped per plan, exact repeats are dropped, and when the file still
 * holds several different plans none is ticked: the person picks the plans that are real floors in «راجع». Everything goes for review: the wall height is the storey height
 * the person gave (or the default), and door and window openings are not deducted.
 */
const CAT = "أعمال المباني والبلوك";
const WALL_LAYER = /wall|جدار|حوائط|مباني|block|cmu|masonry/i;
const NOT_WALL = /curtain|hatch|dim|text|furn|axis|grid|cladd|tile|finish/i;
const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Thickness classes a mason quotes: 10, 15, 20, 25, 30, 40 cm. */
const CLASSES = [0.1, 0.15, 0.2, 0.25, 0.3, 0.4];
const classOf = (w: number) => CLASSES.reduce((b, c) => (Math.abs(c - w) < Math.abs(b - w) ? c : b), CLASSES[0]);

interface Plan { spans: Span[]; bb: [number, number, number, number]; byClass: Map<number, number>; total: number }

function groupPlans(spans: Span[], gap = 6): Plan[] {
  const groups: Span[][] = [];
  const near = (a: Span, b: Span) => {
    const pa = [[a.x0, a.y0], [a.x1, a.y1], [(a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2]], pb = [[b.x0, b.y0], [b.x1, b.y1], [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]];
    return pa.some((p) => pb.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < gap));
  };
  for (const s of spans) {
    const hits = groups.filter((g) => g.some((q) => near(q, s)));
    if (!hits.length) { groups.push([s]); continue; }
    hits[0].push(s);
    for (const h of hits.slice(1)) { hits[0].push(...h); groups.splice(groups.indexOf(h), 1); }
  }
  return groups.map((g) => {
    const xs = g.flatMap((s) => [s.x0, s.x1]), ys = g.flatMap((s) => [s.y0, s.y1]);
    const byClass = new Map<number, number>();
    for (const s of g) byClass.set(classOf(s.width), (byClass.get(classOf(s.width)) || 0) + s.length);
    return { spans: g, bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as Plan["bb"], byClass, total: g.reduce((a, s) => a + s.length, 0) };
  });
}

/** The same plan drawn again (another sheet): same size and the same wall lengths per thickness, within 3%. */
function samePlan(a: Plan, b: Plan): boolean {
  const close = (x: number, y: number) => Math.abs(x - y) <= 0.03 * Math.max(x, y) + 0.5;
  if (!close(a.bb[2] - a.bb[0], b.bb[2] - b.bb[0]) || !close(a.bb[3] - a.bb[1], b.bb[3] - b.bb[1])) return false;
  const keys = new Set([...a.byClass.keys(), ...b.byClass.keys()]);
  return [...keys].every((c) => close(a.byClass.get(c) || 0, b.byClass.get(c) || 0));
}

export function readCadWalls(dxf: any, a: { storeyHeight?: number } = {}): Candidate[] {
  if (!dxf?.parsedData?.entities?.length) return [];
  const k: number = dxf?.unitInfo?.toMeters || 1;
  let prims: { pts: { x: number; y: number }[]; closed: boolean; layer: string }[];
  try { prims = explodeDxf(dxf.parsedData).prims; } catch { return []; }
  const segs: Seg[] = [];
  for (const p of prims) {
    if (!WALL_LAYER.test(p.layer) || NOT_WALL.test(p.layer)) continue;
    const v = p.pts.map((q) => ({ x: q.x * k, y: q.y * k }));
    const n = v.length + (p.closed && v.length > 2 ? 1 : 0);
    for (let i = 1; i < n; i++) {
      const s = v[i - 1], e = v[i % v.length];
      if (Math.hypot(e.x - s.x, e.y - s.y) > 0.2) segs.push({ ax: s.x, ay: s.y, bx: e.x, by: e.y, layer: p.layer });
    }
  }
  if (segs.length < 8 || segs.length > 60000) return [];
  const spans = pairSpans(segs, 0.08, 0.45);
  // A plan has walls both ways; a row of parallel pairs only (a roof or wall seen in elevation) is not a plan.
  let plans = groupPlans(spans).filter((p) => p.total >= 15 && Math.min(p.bb[2] - p.bb[0], p.bb[3] - p.bb[1]) >= 3);
  if (!plans.length) return [];
  plans.sort((p, q) => q.total - p.total);
  // A detail drawn alone at another place (a stair, a shaft) repeats part of a plan: keep the real plans only.
  plans = plans.filter((p) => p.total >= 0.25 * plans[0].total);
  const unique: Plan[] = [];
  let repeats = 0;
  for (const p of plans) (unique.some((u) => samePlan(u, p)) ? repeats++ : unique.push(p));
  plans = unique;

  const H = a.storeyHeight && a.storeyHeight > 0 ? a.storeyHeight : 0;
  const out: Candidate[] = [];
  const several = plans.length > 1;
  plans.forEach((p, i) => {
    const where = several ? `مخطط جدران ${i + 1} (${r1(p.bb[2] - p.bb[0])}×${r1(p.bb[3] - p.bb[1])} م)` : "مخطط الجدران";
    for (const [c, L] of [...p.byClass].sort((x, y) => y[1] - x[1])) {
      if (L < 3) continue;
      const cm = Math.round(c * 100);
      out.push({
        id: `wall-${i}-${cm}`,
        description: H ? `مباني بلوك سمك ${cm} سم — ${where}` : `أطوال جدران بلوك سمك ${cm} سم — ${where}`,
        category: CAT, dim: H ? "area" : "linear", unit: H ? "م²" : "م.ط",
        quantity: r3(H ? L * H : L), sources: ["cad"], confidence: "medium",
        evidence: `أطوال الجدران مقاسة مرة واحدة لكل جدار (وجهاه مقترنان بعرض ${cm} سم): ${r1(L)} م${H ? ` × ارتفاع ${H.toFixed(2)} م` : ""}`,
        checks: [
          ...(H ? [`الارتفاع ${H.toFixed(2)} م هو ارتفاع الدور المُدخل؛ جدران المستودع والدروة قد تكون أعلى أو أقل`] : ["أدخل ارتفاع الدور ليصبح البند بالمتر المربع"]),
          "فتحات الأبواب والشبابيك لا تُطرح تلقائياً",
          ...(several ? [`لم يُضف تلقائياً: الملف فيه ${plans.length} مخططات جدران مختلفة${repeats ? ` (وحُذف ${repeats} مكرر)` : ""}: تأكد أنها أدوار مختلفة وليست بدائل تصميم أو نفس الدور بتفاصيل أخرى قبل جمعها`] : repeats ? [`حُذف ${repeats} تكرار لنفس المخطط`] : []),
        ],
        // Several different plans may be floors or design alternatives: none is added on its own, the person picks.
        selected: !several, layer: [...new Set(p.spans.map((s) => s.layer))].join("، "),
        formula: H ? "الطول × الارتفاع" : "الطول", length: r3(L), width: c, ...(H ? { height: H } : {}),
        review: true,
      });
    }
  });
  return out;
}
