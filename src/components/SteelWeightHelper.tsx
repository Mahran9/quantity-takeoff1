import React, { useState } from "react";
import { REBAR_DIAMETERS, STEEL_SECTIONS, plateKg, rebarKgPerM } from "../utils/steelCatalog";
import { t as tr } from "../i18n";

type Kind = "rebar" | "section" | "plate";

export interface SteelWeightResult {
  quantity: number;
  unit: "طن" | "كجم";
  description: string;
  formula: string;
  count: number;
  length: number;
  width: number;
}

/**
 * Steel weight inside the manual item form: pieces × length × kg/m (rebar Ø, standard sections) or plate size × thickness,
 * plus waste. The result fills the item's quantity in tonnes or kg — one tool for the takeoff instead of a separate calculator.
 */
export const SteelWeightHelper: React.FC<{ unit: string; onUse: (r: SteelWeightResult) => void }> = ({ unit, onUse }) => {
  const [kind, setKind] = useState<Kind>("rebar");
  const [dia, setDia] = useState(16);
  const [section, setSection] = useState(STEEL_SECTIONS[7].name);
  const [count, setCount] = useState("");
  const [len, setLen] = useState("");
  const [width, setWidth] = useState("");
  const [thk, setThk] = useState("");
  const [waste, setWaste] = useState("5");
  const n = (s: string) => { const v = parseFloat(s.replace(",", ".")); return v > 0 ? v : 0; };
  const out: "طن" | "كجم" = unit === "كجم" ? "كجم" : "طن";

  const sec = STEEL_SECTIONS.find((s) => s.name === section) || STEEL_SECTIONS[0];
  const c = n(count), L = n(len), W = n(width), t = n(thk), w = Math.min(n(waste), 30);
  const netKg = kind === "rebar" ? rebarKgPerM(dia) * L * c : kind === "section" ? sec.weightPerMeter * L * c : plateKg(L, W, t) * c;
  const kg = netKg * (1 + w / 100);
  const qty = out === "طن" ? kg / 1000 : kg;
  const ready = kg > 0;

  const use = () => {
    if (!ready) return;
    const what = kind === "rebar" ? tr("حديد تسليح قطر {0} مم", [dia]) : kind === "section" ? tr("قطاع حديد {0}", [sec.name]) : tr("صاج / بليت حديد سماكة {0} مم", [t]);
    const per = kind === "rebar" ? tr("{0} كجم/م", [rebarKgPerM(dia).toFixed(3)]) : kind === "section" ? tr("{0} كجم/م", [sec.weightPerMeter]) : tr("{0} م × {1} مم × 7.85", [W, t]);
    onUse({
      quantity: +qty.toFixed(out === "طن" ? 3 : 1),
      unit: out,
      description: what,
      formula: tr("{0} × {1} م × {2}{3} = {4} كجم", [c, L, per, w ? tr(" + هالك {0}%", [w]) : "", kg.toFixed(1)]),
      count: c,
      length: L,
      width: kind === "plate" ? W : 0,
    });
  };

  const inp = "w-full px-2 py-1 bg-white border border-slate-300 rounded text-center font-mono";
  return (
    <div className="sm:col-span-2 lg:col-span-4 rounded-lg border border-teal-200 bg-teal-50/60 p-3">
      <div className="font-bold text-teal-900 mb-2">{tr("وزن الحديد")}</div>
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
        <label className="text-slate-600">{tr("النوع")}
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className="w-full px-2 py-1 bg-white border border-slate-300 rounded">
            <option value="rebar">{tr("سيخ تسليح")}</option>
            <option value="section">{tr("قطاع (IPE، HEA، تيوب…)")}</option>
            <option value="plate">{tr("صاج / بليت")}</option>
          </select>
        </label>
        {kind === "rebar" && (
          <label className="text-slate-600">{tr("القطر (مم)")}
            <select value={dia} onChange={(e) => setDia(Number(e.target.value))} className="w-full px-2 py-1 bg-white border border-slate-300 rounded font-mono">
              {REBAR_DIAMETERS.map((d) => <option key={d} value={d}>Ø{d}</option>)}
            </select>
          </label>
        )}
        {kind === "section" && (
          <label className="text-slate-600 col-span-2">{tr("القطاع")}
            <select value={section} onChange={(e) => setSection(e.target.value)} className="w-full px-2 py-1 bg-white border border-slate-300 rounded">
              {STEEL_SECTIONS.map((s) => <option key={s.name} value={s.name}>{tr("{0} — {1} كجم/م", [s.name, s.weightPerMeter])}</option>)}
            </select>
          </label>
        )}
        <label className="text-slate-600">{tr("العدد")}<input inputMode="decimal" value={count} onChange={(e) => setCount(e.target.value)} className={inp} /></label>
        <label className="text-slate-600">{kind === "plate" ? tr("الطول (م)") : tr("طول القطعة (م)")}<input inputMode="decimal" value={len} onChange={(e) => setLen(e.target.value)} className={inp} /></label>
        {kind === "plate" && <label className="text-slate-600">{tr("العرض (م)")}<input inputMode="decimal" value={width} onChange={(e) => setWidth(e.target.value)} className={inp} /></label>}
        {kind === "plate" && <label className="text-slate-600">{tr("السماكة (مم)")}<input inputMode="decimal" value={thk} onChange={(e) => setThk(e.target.value)} className={inp} /></label>}
        <label className="text-slate-600">{tr("هالك %")}<input inputMode="decimal" value={waste} onChange={(e) => setWaste(e.target.value)} className={inp} /></label>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <span className="font-mono font-bold text-slate-900">{ready ? `${qty.toLocaleString("en-US", { maximumFractionDigits: out === "طن" ? 3 : 1 })} ${out}` : "—"}</span>
        <button type="button" onClick={use} disabled={!ready} className="px-3 py-1.5 rounded-lg bg-teal-600 text-white font-bold disabled:opacity-40">
          {tr("استخدم هذه الكمية في البند")}
        </button>
      </div>
    </div>
  );
};
