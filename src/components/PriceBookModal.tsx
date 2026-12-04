import React, { useEffect, useMemo, useState } from "react";
import { History, Plus, RefreshCw, Save, Trash2, X } from "lucide-react";
import { ProjectRecord } from "../types";
import { PriceBook, PriceEntry, Rates, RateGroup, LaborBasis, LABOR_BASES, applyBook, entriesFromItems, upsertPrice, addStandardTable, itemFromEntry } from "../utils/priceBook";
import { sectionNumber } from "../utils/quotation";
import { TakeoffItem } from "../types";
import { t, td, isEn } from "../i18n";

interface Props {
  book: PriceBook;
  onChange: (b: PriceBook) => void;
  projects: ProjectRecord[];
  activeProject: ProjectRecord;
  onApplyAll: () => void;
  onClose: () => void;
  /** Adds lines to the open project (absent when it has no sheet yet). */
  onAddItems?: (items: TakeoffItem[]) => void;
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-US");
const day = (iso: string) => { try { return new Date(iso).toLocaleDateString("en-GB"); } catch { return ""; } };
const RATE_ROWS: { key: RateGroup; label: string; unit: string; hint: string }[] = [
  { key: "concrete", label: t("الخرسانة"), unit: "ر.س / م³", hint: t("كل بند خرسانة في عرض السعر") },
  { key: "rebar", label: t("حديد التسليح"), unit: "ر.س / طن", hint: t("كل بند تسليح بالطن") },
  { key: "frame", label: t("الهيكل المعدني: أعمدة وجملونات"), unit: "ر.س / طن", hint: t("الأعمدة والرفترات والبليتات والتكتيف") },
  { key: "purlin", label: t("الهيكل المعدني: مدادات"), unit: "ر.س / طن", hint: t("حديد المدادات") },
  { key: "cladding", label: t("الهيكل المعدني: شنكو"), unit: "ر.س / م²", hint: t("تكسية السقف والجدران") },
  { key: "masonry", label: t("المباني: بلوك/طابوق عادي"), unit: "ر.س / م²", hint: t("كل جدران البلوك العادي بالمتر المربع") },
  { key: "masonryInsulated", label: t("المباني: بلوك/طابوق معزول"), unit: "ر.س / م²", hint: t("كل جدران البلوك المعزول بالمتر المربع") },
];
const UNITS = ["م³", "م²", "م.ط", "طن", "عدد", "نقطة", "مقطوعية", "كجم"];

/** The price list: one saved unit price per kind of item, kept apart from any project. Editing a price keeps the old one
 *  in the history; «تطبيق على كل العروض» writes the saved prices into every project's matching lines. */
export const PriceBookModal: React.FC<Props> = ({ book, onChange, projects, activeProject, onApplyAll, onClose, onAddItems }) => {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  // A note about the last action fades after a few seconds, so it never reads as news about the next one.
  useEffect(() => { if (!msg) return; const id = window.setTimeout(() => setMsg(""), 5000); return () => window.clearTimeout(id); }, [msg]);
  const [nn, setNn] = useState(""); const [nu, setNu] = useState("م²"); const [np, setNp] = useState("");
  const field = "rounded-xl border bg-white px-3 py-2.5 text-sm text-slate-900";

  const rates: Rates = book.rates || {};
  const setRate = (k: RateGroup, v: string) => {
    const n = Number(v);
    if (v.trim() !== "" && !(n >= 0)) return;
    const next = v.trim() === "" || n === 0 ? undefined : n;
    if (next === rates[k]) return; // leaving the box without a change saves nothing and says nothing
    onChange({ ...book, rates: { ...rates, [k]: v.trim() === "" || n === 0 ? undefined : n } });
    setMsg(n > 0 ? t("حُفظ السعر وطُبّق على كل العروض") : t("أُلغي السعر الموحّد لهذه المجموعة"));
  };
  const setLabor = (k: "laborBone" | "laborSteel" | "laborMasonry", patch: { price?: number; basis?: LaborBasis }) => {
    const kind = k === "laborBone" ? "bone" : k === "laborMasonry" ? "masonry" : "steel";
    const cur = rates[k] || { price: 0, basis: LABOR_BASES[kind][0].id };
    const next = { ...cur, ...patch };
    if (next.price === cur.price && next.basis === cur.basis && rates[k]) return;
    if (!rates[k] && !(next.price > 0) && patch.basis === undefined) return;
    onChange({ ...book, rates: { ...rates, [k]: { ...cur, ...patch } } });
    setMsg(t("حُفظ بند شغل اليد وطُبّق على كل العروض"));
  };
  const pending = useMemo(() => projects.reduce((a, p) => a + applyBook(p.takeoffItems, book, "all").changed, 0), [projects, book]);
  const needle = q.trim().toLowerCase();
  const enName = (e: PriceEntry) => e.nameEn || td(e.name);
  const list = book.entries.filter((e) => !needle || e.name.includes(q.trim()) || enName(e).toLowerCase().includes(needle));
  // Table items (الجدول الأساسي) by section and number, then the person's own entries.
  const groups = useMemo(() => {
    const secNo = (s?: string) => (s ? sectionNumber(s) ?? 999 : 1000);
    const codeNo = (c?: string) => (c || "").split(".").map(Number);
    const sorted = [...list].sort((a, b) => secNo(a.section) - secNo(b.section) || (codeNo(a.code)[1] || 0) - (codeNo(b.code)[1] || 0));
    const out: { title: string; entries: PriceEntry[] }[] = [];
    for (const e of sorted) {
      const title = e.section || "";
      const g = out.find((x) => x.title === title) || (out.push({ title, entries: [] }), out[out.length - 1]);
      g.entries.push(e);
    }
    return out;
  }, [list]);
  const addToProject = (es: PriceEntry[]) => {
    if (!onAddItems) return;
    onAddItems(es.map((e, i) => itemFromEntry(e, i)));
    setMsg(es.length === 1 ? t("أُضيف «{0}» إلى المشروع: أدخل كميته في الحصر", [enName(es[0])]) : t("أُضيف {0} بند إلى المشروع: أدخل كمياتها في الحصر", [es.length]));
  };
  const restoreStandard = () => {
    onChange(addStandardTable(book, true));
    setMsg(t("رجعت بنود وأسعار الجدول الأساسي؛ الأسعار السابقة في سجل كل بند"));
  };

  const setPrice = (e: PriceEntry, v: string) => {
    const p = Number(v);
    if (!(p >= 0) || v.trim() === "") return;
    onChange(upsertPrice(book, e.name, e.unit, p));
  };
  // In English the name box edits the English name; the Arabic name stays the key prices are matched by.
  const rename = (e: PriceEntry, name: string) =>
    onChange({ ...book, entries: book.entries.map((x) => (x.id === e.id ? (isEn() ? { ...x, nameEn: name } : { ...x, name }) : x)) });
  const remove = (e: PriceEntry) => { onChange({ ...book, entries: book.entries.filter((x) => x.id !== e.id) }); setOpen(null); };
  const restore = (e: PriceEntry, price: number) => onChange(upsertPrice(book, e.name, e.unit, price));
  const saveProject = () => {
    const r = entriesFromItems(book, activeProject.takeoffItems);
    onChange(r.book);
    setMsg(r.added + r.updated ? t("تم حفظ {0} صنف جديد وتحديث {1}", [r.added, r.updated]) : t("لا توجد أسعار جديدة في هذا المشروع"));
  };
  const add = () => {
    const p = Number(np);
    if (!nn.trim() || !(p > 0)) return;
    onChange(upsertPrice(book, nn.trim(), nu, p));
    setNn(""); setNp(""); setMsg(t("أُضيف الصنف"));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4" onClick={onClose}>
      <div className="flex max-h-[94dvh] w-full flex-col overflow-y-auto rounded-t-3xl bg-white text-start sm:max-w-xl sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pb-2 pt-5">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t("قائمة الأسعار")}</h2>
            <p className="text-[12.5px] font-semibold text-slate-500">{t("{0} صنف محفوظ، تُستعمل في كل عروض الأسعار", [book.entries.length])}</p>
          </div>
          <button onClick={onClose} aria-label={t("إغلاق")} className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200"><X className="h-5 w-5" /></button>
        </div>

        <div className="mx-5 mb-3 rounded-2xl border border-slate-200 p-3">
          <div className="mb-1 text-[14px] font-extrabold text-slate-900">{t("الأسعار الأساسية")}</div>
          <p className="mb-2 text-[12px] font-semibold text-slate-500">{t("اكتب السعر مرة واحدة فيُطبَّق على كل بنود مجموعته في كل عروض الأسعار.")}</p>
          {RATE_ROWS.map((r) => (
            <label key={r.key} className="flex items-center gap-2 border-t border-slate-100 py-2">
              <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-bold text-slate-900">{r.label}</span><span className="block text-[11.5px] text-slate-500">{r.hint}</span></span>
              <input key={String(rates[r.key])} inputMode="decimal" defaultValue={rates[r.key] ?? ""} placeholder="0" onBlur={(e) => setRate(r.key, e.target.value)} className={`${field} w-24 font-mono`} aria-label={r.label} />
              <span className="w-14 text-[11px] font-bold text-slate-500">{td(r.unit)}</span>
            </label>
          ))}
          {([["laborBone", t("بند شغل اليد: العظم"), "bone"], ["laborMasonry", t("بند شغل اليد: الطابوق"), "masonry"], ["laborSteel", t("بند شغل اليد: الهيكل المعدني"), "steel"]] as const).map(([k, label, kind]) => (
            <div key={k} className="border-t border-slate-100 py-2">
              <div className="mb-1.5 text-[13.5px] font-bold text-slate-900">{label}</div>
              <div className="flex items-center gap-2">
                <select value={rates[k]?.basis || LABOR_BASES[kind][0].id} onChange={(e) => setLabor(k, { basis: e.target.value as LaborBasis })} className={`${field} min-w-0 flex-1`}>
                  {LABOR_BASES[kind].map((b) => <option key={b.id} value={b.id}>{td(b.label)}</option>)}
                </select>
                <input key={String(rates[k]?.price)} inputMode="decimal" defaultValue={rates[k]?.price ?? ""} placeholder="0" onBlur={(e) => setLabor(k, { price: Number(e.target.value) || 0 })} className={`${field} w-24 font-mono`} aria-label={label} />
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2 px-5 pb-3">
          <button onClick={saveProject} className="qto-cta flex h-11 w-full items-center justify-center gap-2 text-sm"><Save className="h-4 w-4" /> {t("حفظ أسعار المشروع الحالي في القائمة")}</button>
          <button onClick={onApplyAll} disabled={!pending} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 text-sm font-bold text-slate-800 disabled:opacity-50">
            <RefreshCw className="h-4 w-4" /> {pending ? t("تطبيق الأسعار على كل العروض ({0} بند سيتغير)", [pending]) : t("كل العروض مطابقة للقائمة")}
          </button>
          <label className="flex items-center gap-2 text-[13px] font-bold text-slate-700">
            <input type="checkbox" checked={book.autoFill} onChange={(e) => onChange({ ...book, autoFill: e.target.checked })} className="h-5 w-5" />
            {t("تعبئة أسعار البنود الجديدة تلقائياً من القائمة")}
          </label>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("بحث في الأصناف")} className={`${field} w-full`} />
        </div>

        <div className="flex flex-col gap-2 px-5 pb-3">
          {list.length === 0 && <p className="py-6 text-center text-sm text-slate-400">{t("لا أسعار محفوظة بعد. أدخل أسعار مشروعك ثم اضغط «حفظ أسعار المشروع الحالي»، أو أضف صنفاً بالأسفل.")}</p>}
          {groups.map((g) => (
            <React.Fragment key={g.title || "own"}>
            <div className="mt-1 flex items-center gap-2 rounded-xl border border-teal-300 bg-teal-50 px-3 py-2 text-teal-900">
              <span className="min-w-0 flex-1 text-[13.5px] font-extrabold">{g.title ? td(g.title) : t("أصناف أخرى")}</span>
              {onAddItems && g.title && (
                <button onClick={() => addToProject(g.entries)} className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-teal-300 bg-white px-2.5 text-[12px] font-bold text-teal-800"><Plus className="h-3.5 w-3.5" /> {t("القسم للمشروع")}</button>
              )}
            </div>
          {g.entries.map((e) => (
            <div key={e.id} className="rounded-2xl border border-slate-200 p-3">
              <div className="flex items-center gap-2">
                {e.code && <span className="shrink-0 font-mono text-[12px] font-bold text-slate-500">{e.code}</span>}
                <input value={isEn() ? enName(e) : e.name} onChange={(ev) => rename(e, ev.target.value)} aria-label={t("اسم الصنف")} className={`${field} min-w-0 flex-1 font-bold`} />
                <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 text-[12px] font-bold text-slate-600">{td(e.unit)}</span>
              </div>
              {isEn() ? <p className="mt-1 px-1 text-[12px] font-semibold text-slate-500" dir="rtl" lang="ar">{e.name}</p>
                : enName(e) !== e.name && <p className="mt-1 px-1 text-[12px] font-semibold text-slate-500" dir="ltr" lang="en">{enName(e)}</p>}
              <div className="mt-2 flex items-center gap-2">
                <input key={e.price} inputMode="decimal" defaultValue={e.price} onBlur={(ev) => setPrice(e, ev.target.value)} className={`${field} w-32 font-mono`} aria-label={t("السعر")} />
                <span className="text-[12px] font-semibold text-slate-500">{t("آخر تعديل {0}", [day(e.updatedAt)])}</span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button onClick={() => setOpen(open === e.id ? null : e.id)} className="flex h-10 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 px-3 text-[12.5px] font-bold text-slate-700"><History className="h-4 w-4" /> {t("السجل{0}", [e.history.length ? ` (${e.history.length})` : ""])}</button>
                {onAddItems && <button onClick={() => addToProject([e])} aria-label={t("إضافة «{0}» إلى المشروع", [td(e.name)])} className="flex h-10 items-center gap-1 whitespace-nowrap rounded-xl border border-teal-300 px-3 text-[12.5px] font-bold text-teal-800"><Plus className="h-4 w-4" /> {t("للمشروع")}</button>}
                <button onClick={() => remove(e)} aria-label={t("حذف")} className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200 text-red-600"><Trash2 className="h-4 w-4" /></button>
              </div>
              {open === e.id && (
                <div className="mt-2 rounded-xl bg-slate-50 p-2">
                  {e.history.length === 0 && <p className="px-1 py-1 text-[12.5px] text-slate-500">{t("لا أسعار سابقة، هذا أول سعر.")}</p>}
                  {e.history.map((h, i) => (
                    <div key={i} className="flex items-center justify-between px-1 py-1.5 text-[13px]">
                      <span className="font-mono font-bold text-slate-800">{fmt(h.price)}</span>
                      <span className="text-slate-500">{day(h.at)}</span>
                      <button onClick={() => restore(e, h.price)} className="rounded-lg border border-slate-300 px-3 py-1 text-[12.5px] font-bold text-slate-700">{t("استرجاع")}</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
            </React.Fragment>
          ))}
          <button onClick={restoreStandard} className="mt-1 flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 text-[12.5px] font-bold text-slate-700">
            <RefreshCw className="h-4 w-4" /> {t("استعادة بنود وأسعار الجدول الأساسي")}
          </button>
        </div>

        <div className="border-t border-slate-200 px-5 pb-5 pt-3">
          <div className="mb-2 text-[13px] font-extrabold text-slate-900">{t("إضافة صنف")}</div>
          <div className="flex gap-2">
            <input value={nn} onChange={(e) => setNn(e.target.value)} placeholder={t("اسم الصنف")} className={`${field} min-w-0 flex-1`} />
            <select value={nu} onChange={(e) => setNu(e.target.value)} className={`${field} w-24`}>{UNITS.map((u) => <option key={u} value={u}>{td(u)}</option>)}</select>
          </div>
          <div className="mt-2 flex gap-2">
            <input inputMode="decimal" value={np} onChange={(e) => setNp(e.target.value)} placeholder={t("السعر")} className={`${field} min-w-0 flex-1 font-mono`} />
            <button onClick={add} disabled={!nn.trim() || !(Number(np) > 0)} className="qto-cta flex h-11 items-center gap-1 px-5 text-sm disabled:opacity-60"><Plus className="h-4 w-4" /> {t("إضافة")}</button>
          </div>
        </div>
        {/* What the last action did, kept in sight wherever the list is scrolled. */}
        {msg && (
          <div className="sticky bottom-0 border-t border-teal-300 bg-teal-50 px-5 py-2.5" role="status">
            <p className="text-[12.5px] font-bold text-teal-900">{msg}</p>
          </div>
        )}
      </div>
    </div>
  );
};
