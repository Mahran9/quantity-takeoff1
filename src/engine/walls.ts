import { Candidate } from "./candidate";
import { pairSpans, Seg, Span, cleanCadText } from "./cadMembers";
import { explodeDxf } from "../utils/dxfGeometry";
import { t } from "../i18n";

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
const FIN = "أعمال التشطيبات";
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

/** A wall is exterior when a ray from its middle, square to it, meets no other wall on one side. */
function exterior(s: Span, all: Span[]): boolean {
  const mx = (s.x0 + s.x1) / 2, my = (s.y0 + s.y1) / 2, L = Math.hypot(s.x1 - s.x0, s.y1 - s.y0) || 1;
  const nx = -(s.y1 - s.y0) / L, ny = (s.x1 - s.x0) / L;
  const hits = (dir: number) => all.some((o) => {
    if (o === s) return false;
    // Intersection of the ray mid + u·n (u > 0.3 m) with segment o.
    const ex = o.x1 - o.x0, ey = o.y1 - o.y0, den = (dir * nx) * ey - (dir * ny) * ex;
    if (Math.abs(den) < 1e-9) return false;
    const wx = o.x0 - mx, wy = o.y0 - my;
    const u = (wx * ey - wy * ex) / den, v = (wx * dir * ny - wy * dir * nx) / den;
    return u > 0.3 && v >= -0.05 && v <= 1.05;
  });
  return !hits(1) || !hits(-1);
}

/** «AREA = 1,474.08 m²» → 1474.08 (0 when the text holds no written area). */
export function writtenArea(s: string): number {
  const m = /AREA\s*[=:]\s*([\d,]+(?:\.\d+)?)|المساحة\s*[=:]?\s*([\d,]+(?:\.\d+)?)/i.exec(s);
  const v = m ? Number((m[1] || m[2]).replace(/,/g, "")) : 0;
  return Number.isFinite(v) && v > 0 && v < 1e5 ? v : 0;
}
const roomName = (s: string) => s.replace(/\s*(AREA|المساحة)\s*[=:][\s\S]*$/i, "").trim() || "—";

export function readCadWalls(dxf: any, a: { storeyHeight?: number; wallPlan?: number; texts?: { s: string; x: number; y: number }[] } = {}): Candidate[] {
  if (!dxf?.parsedData?.entities?.length) return [];
  const k: number = dxf?.unitInfo?.toMeters || 1;
  let prims: { pts: { x: number; y: number }[]; closed: boolean; layer: string }[];
  let written: { s: string; x: number; y: number }[] = [];
  try {
    const ex = explodeDxf(dxf.parsedData);
    prims = ex.prims;
    written = ex.texts.map((x: any) => ({ s: cleanCadText(x.raw ?? x.text), x: x.x * k, y: x.y * k }));
  } catch { return []; }
  for (const e of dxf.parsedData.entities as any[]) {
    const p = e.startPoint ?? e.position;
    if ((e.type === "TEXT" || e.type === "MTEXT") && p && Number.isFinite(p.x)) written.push({ s: cleanCadText(e.text), x: p.x * k, y: p.y * k });
  }
  if (!a.texts) a = { ...a, texts: written };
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
  // The person may name the plan that was built (its number as the plans are listed, largest first).
  const pick = a.wallPlan && Number.isInteger(a.wallPlan) && a.wallPlan >= 1 && a.wallPlan <= plans.length ? a.wallPlan : 0;
  const several = plans.length > 1 && !pick;
  const shown = pick ? [plans[pick - 1]] : plans;
  shown.forEach((p) => {
    const i = plans.indexOf(p);
    const where = plans.length > 1 ? t("مخطط جدران {0} ({1}×{2} م)", [i + 1, r1(p.bb[2] - p.bb[0]), r1(p.bb[3] - p.bb[1])]) : t("مخطط الجدران");
    const planNote = several
      ? [t("لم يُضف تلقائياً: الملف فيه {0} مخططات جدران مختلفة. اكتب رقم المخطط المنفذ في «مخطط الجدران المنفذ» أو اختر بنوده من «راجع»", [plans.length])]
      : pick ? [t("المخطط المنفذ الذي اخترته: {0} من {1}", [pick, plans.length])] : [];
    const repeatNote = repeats ? [t("حُذف {0} تكرار لنفس المخطط", [repeats])] : [];
    const layer = [...new Set(p.spans.map((s) => s.layer))].join("، ");
    for (const [c, L] of [...p.byClass].sort((x, y) => y[1] - x[1])) {
      if (L < 3) continue;
      const cm = Math.round(c * 100);
      out.push({
        id: `wall-${i}-${cm}`,
        description: H ? t("مباني بلوك سمك {0} سم — {1}", [cm, where]) : t("أطوال جدران بلوك سمك {0} سم — {1}", [cm, where]),
        category: CAT, dim: H ? "area" : "linear", unit: H ? "م²" : "م.ط",
        quantity: r3(H ? L * H : L), sources: ["cad"], confidence: "medium",
        evidence: H
          ? t("أطوال الجدران مقاسة مرة واحدة لكل جدار (وجهاه مقترنان بعرض {0} سم): {1} م × ارتفاع {2} م", [cm, r1(L), H.toFixed(2)])
          : t("أطوال الجدران مقاسة مرة واحدة لكل جدار (وجهاه مقترنان بعرض {0} سم): {1} م", [cm, r1(L)]),
        checks: [
          H ? t("الارتفاع {0} م هو ارتفاع الدور المُدخل؛ جدران المستودع والدروة قد تكون أعلى أو أقل", [H.toFixed(2)]) : t("أدخل ارتفاع الدور ليصبح البند بالمتر المربع"),
          t("فتحات الأبواب والشبابيك لا تُطرح تلقائياً"),
          ...planNote, ...repeatNote,
        ],
        // Several different plans may be floors or design alternatives: none is added on its own, the person picks.
        selected: !several, layer,
        formula: H ? t("الطول × الارتفاع") : t("الطول"), length: r3(L), width: c, ...(H ? { height: H } : {}),
        review: true,
      });
    }
    if (several) return;
    // Finishes on the walls of the plan that stands: an exterior wall has nothing beyond it on one side.
    const ext = p.spans.filter((s) => exterior(s, p.spans));
    const extL = ext.reduce((v, s) => v + s.length, 0), intL = p.total - extL;
    if (H) {
      const inside = (2 * intL + extL) * H, outside = extL * H;
      const fin = (id: string, description: string, q: number, evidence: string, formula: string): Candidate => ({
        id, description, category: FIN, dim: "area", unit: "م²", quantity: r3(q), sources: ["cad"], confidence: "medium",
        evidence, checks: [t("فتحات الأبواب والشبابيك لا تُطرح تلقائياً"), t("الارتفاع {0} م هو ارتفاع الدور المُدخل؛ جدران المستودع والدروة قد تكون أعلى أو أقل", [H.toFixed(2)]), ...planNote],
        selected: true, formula, review: true, layer,
      });
      out.push(fin("wall-plaster-in", t("لياسة داخلية للحوائط — {0}", [where]), inside,
        t("الجدران الداخلية {0} م × وجهين + الوجه الداخلي للجدران الخارجية {1} م، × ارتفاع {2} م", [r1(intL), r1(extL), H.toFixed(2)]),
        t("(2 × الداخلية + الخارجية) × الارتفاع")));
      if (extL > 0) out.push(fin("wall-plaster-out", t("لياسة خارجية للحوائط — {0}", [where]), outside,
        t("الوجه الخارجي للجدران الخارجية {0} م × ارتفاع {1} م", [r1(extL), H.toFixed(2)]), t("الخارجية × الارتفاع")));
      out.push(fin("wall-paint-in", t("دهانات داخلية للحوائط — {0}", [where]), inside,
        t("نفس مساحة اللياسة الداخلية؛ دهان الأسقف غير داخل فيها"), t("(2 × الداخلية + الخارجية) × الارتفاع")));
    }
    // Room areas the architect wrote on the plan («AREA = 107.90 m²»): floors and ceilings start from them.
    const rooms = (a.texts || []).filter((x) => x.x >= p.bb[0] - 3 && x.x <= p.bb[2] + 3 && x.y >= p.bb[1] - 3 && x.y <= p.bb[3] + 3)
      .map((x) => ({ ...x, v: writtenArea(x.s) })).filter((x) => x.v > 0);
    const seen = new Set<string>();
    const uniq = rooms.filter((x) => { const key = `${Math.round(x.x)},${Math.round(x.y)},${x.v}`; if (seen.has(key)) return false; seen.add(key); return true; });
    if (uniq.length) out.push({
      id: "room-areas", description: t("مساحات الغرف المكتوبة على المخطط — {0}", [where]),
      category: FIN, dim: "area", unit: "م²", quantity: r3(uniq.reduce((v, x) => v + x.v, 0)), sources: ["cad"], confidence: "medium",
      evidence: uniq.map((x) => `${roomName(x.s)} ${x.v}`).join("، "),
      checks: [t("مساحات كتبها المصمم على المخطط؛ للأرضيات والأسقف حسب نوع كل غرفة"), ...planNote],
      selected: true, formula: t("مجموع المساحات المكتوبة"), review: true,
    });
  });
  return out;
}
