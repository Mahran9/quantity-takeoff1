import React from "react";
import { ShieldAlert, ShieldCheck, TriangleAlert, Info } from "lucide-react";
import { t, td } from "../i18n";
import type { AuditFocus, TakeoffAudit } from "../utils/takeoffAudit";

const n2 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * «بطاقة تدقيق الحصر» under any answer that states a total: the raw total beside the verified one, the share of
 * complete data, the blockers and warnings found in code, and the five lines that weigh most (to check by hand).
 */
export const AuditCard: React.FC<{ audit: TakeoffAudit; focus?: AuditFocus }> = ({ audit: a, focus = "all" }) => {
  const crit = a.findings.filter((f) => f.level === "critical");
  const warn = a.findings.filter((f) => f.level === "warning");
  const info = a.findings.filter((f) => f.level === "info");
  // [label, raw, verified, unit]: the number in Latin digits, the unit beside it in the app's direction.
  const rows: [string, number, number, string][] = [];
  if (focus === "steel" || focus === "all") rows.push([t("الحديد"), a.raw.steelTon, a.verified.steelTon, td("طن")]);
  if (focus === "concrete" || focus === "all") rows.push([t("الخرسانة"), a.raw.concreteM3, a.verified.concreteM3, td("م³")]);
  if (focus === "value" || focus === "all") rows.push([t("القيمة قبل الضريبة"), a.raw.value, a.verified.value, a.currency]);
  const amount = (v: number, unit: string) => <><bdi className="font-mono" dir="ltr">{n2(v)}</bdi> <span className="text-[11px]">{unit}</span></>;
  const tone = a.critical ? "border-rose-300 bg-rose-50" : warn.length ? "border-amber-300 bg-amber-50" : "border-teal-300 bg-teal-50";
  return (
    <section className={`mt-2 rounded-xl border p-2.5 text-[12.5px] leading-5 text-slate-800 ${tone}`} aria-label={t("بطاقة تدقيق الحصر")}>
      <div className="mb-1.5 flex items-center gap-1.5 font-extrabold">
        {a.critical ? <ShieldAlert className="h-4 w-4 text-rose-700" /> : <ShieldCheck className="h-4 w-4 text-teal-700" />}
        {t("بطاقة تدقيق الحصر")}
      </div>
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="text-slate-500"><th className="text-start font-bold" /><th className="text-end font-bold">{t("الخام")}</th><th className="text-end font-bold">{t("المدقق القابل للاعتماد")}</th></tr>
        </thead>
        <tbody>
          {rows.map(([k, raw, ver, unit]) => (
            <tr key={k} className="border-t border-black/5">
              <td className="py-1 font-bold">{k}</td>
              <td className="py-1 text-end">{amount(raw, unit)}</td>
              <td className="py-1 text-end font-extrabold">{amount(ver, unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center gap-2">
        <span className="shrink-0 font-bold">{t("اكتمال البيانات")}</span>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/10"><div className="h-full rounded-full bg-teal-600" style={{ width: `${a.completeness}%` }} /></div>
        <span className="font-mono font-bold" dir="ltr">{a.completeness}%</span>
      </div>
      <p className="mt-1 text-[11.5px] text-slate-600">{t("من المخطط {0} بند · يدوي أو بلا لوحة {1}", [a.linked, a.unlinked])}</p>
      {crit.length > 0 && (
        <div className="mt-2">
          <div className="flex items-center gap-1 font-extrabold text-rose-800"><ShieldAlert className="h-3.5 w-3.5" />{t("عوائق حرجة ({0})", [crit.length])}</div>
          <ul className="mt-0.5 list-disc space-y-0.5 ps-4 text-rose-900">{crit.map((f, i) => <li key={i}>{f.text}</li>)}</ul>
        </div>
      )}
      {warn.length > 0 && (
        <details className="mt-2" open={!crit.length}>
          <summary className="cursor-pointer font-extrabold text-amber-900"><TriangleAlert className="me-1 inline h-3.5 w-3.5" />{t("تنبيهات ({0})", [warn.length])}</summary>
          <ul className="mt-0.5 list-disc space-y-0.5 ps-4 text-amber-950">{warn.map((f, i) => <li key={i}>{f.text}</li>)}</ul>
        </details>
      )}
      {a.top.length > 0 && (
        <details className="mt-2">
          <summary className="cursor-pointer font-extrabold">{t("أعلى 5 بنود تأثيراً (راجعها بنفسك)")}</summary>
          <ol className="mt-0.5 list-decimal space-y-0.5 ps-4">
            {(focus === "steel" && a.topSteel.length ? a.topSteel.map((x) => ({ item: x.item, text: `${n2(x.ton)} ${td("طن")}`, share: x.share })) : a.top.map((x) => ({ item: x.item, text: `${n2(x.value)} ${a.currency}`, share: x.share }))).map((x) => (
              <li key={x.item.id}>[{x.item.itemCode}] {td(x.item.description).slice(0, 50)} — <span className="font-mono" dir="ltr">{x.text}</span> ({x.share}%)</li>
            ))}
          </ol>
        </details>
      )}
      {info.length > 0 && (
        <details className="mt-2 text-slate-600">
          <summary className="cursor-pointer font-bold"><Info className="me-1 inline h-3.5 w-3.5" />{t("ملاحظات ({0})", [info.length])}</summary>
          <ul className="mt-0.5 list-disc space-y-0.5 ps-4">{info.map((f, i) => <li key={i}>{f.text}</li>)}</ul>
        </details>
      )}
    </section>
  );
};
