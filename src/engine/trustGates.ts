import { Candidate } from "./candidate";
import { CadAssumptions } from "./readers";
import { t, isEn } from "../i18n";

/**
 * Last word before a line reaches the table. A line arrives as «extracted» only when the engine stands behind it;
 * anything doubtful arrives as «يحتاج مراجعة» with low confidence and the reason written on it. A confident wrong
 * number is the one failure that costs the estimator's trust, so every rule here errs towards asking.
 */
const RC = /خرسان/;
const flag = (c: Candidate, why: string): Candidate => ({
  ...c,
  review: true,
  confidence: "low",
  checks: c.checks.includes(why) ? c.checks : [...c.checks, why],
});

export function applyTrustGates(c: Candidate, eff: CadAssumptions = {}): Candidate {
  let out = c;
  if (!Number.isFinite(out.quantity) || out.quantity <= 0 || out.quantity > 1e6)
    out = flag(out, t("رقم خارج أي حد معقول؛ لا يُعتمد قبل فحصه على اللوحة"));
  // A reader that did not stand behind its line (estimate, alternative reading) never arrives as plain «extracted».
  if (out.selected === false) out = flag(out, t("قراءة غير مؤكدة أو تقدير بطريقة حساب؛ راجعها قبل الاعتماد"));
  // Counting concrete member labels (C1 × 372) is evidence, not a priced quantity: concrete is bought by the m³.
  if (RC.test(out.category) && out.unit === "عدد" && out.id.startsWith("mrk-"))
    out = flag(out, t("عدد علامات وليس كمية تسعير؛ حجم الخرسانة يحتاج مقاس كل علامة من جدولها"));
  // Assumptions the person typed (or the drawing stated) outside what buildings use: probably a unit slip (cm for m).
  if ((isEn() ? /بلاط|slab/i : /بلاط/).test(out.description) && out.unit === "م³" && eff.slabThickness && (eff.slabThickness < 0.08 || eff.slabThickness > 0.6))
    out = flag(out, t("سمك البلاطة {0} م غير معقول (المعتاد 0.10–0.40 م)؛ تأكد من الوحدة", [eff.slabThickness]));
  if ((isEn() ? /أعمدة|عمود|column/i : /أعمدة|عمود/).test(out.description) && out.unit === "م³" && eff.storeyHeight && (eff.storeyHeight < 2.4 || eff.storeyHeight > 12))
    out = flag(out, t("ارتفاع الدور {0} م غير معقول؛ تأكد منه", [eff.storeyHeight]));
  // Rebar ratio written on the line (kg per m³ of its concrete): outside 40–250 the bar reading is suspect.
  const ratio = (isEn() ? /(\d+(?:\.\d+)?)\s*(?:كجم لكل م³|kg per m³)/ : /(\d+(?:\.\d+)?)\s*كجم لكل م³/).exec(`${out.evidence} ${out.checks.join(" ")}`);
  if (ratio && out.unit === "طن" && (+ratio[1] < 40 || +ratio[1] > 250))
    out = flag(out, t("نسبة الحديد {0} كجم/م³ خارج المعتاد (40–250)؛ راجع قراءة جدول التسليح", [ratio[1]]));
  return out;
}
