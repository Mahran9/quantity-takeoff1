import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X, Printer, FileSpreadsheet, AlertTriangle } from "lucide-react";
import { CompanyProfile, ProjectMetadata, ProjectQuotation, TakeoffItem } from "../types";
import { buildQuotation, QUOTATION_LABELS, QuotationData, QuotationMeta, sectionName } from "../utils/quotation";
import { defaultQuotationMeta, exportQuotationExcel } from "../utils/boqExporter";
import { quotationChanges, seedQuotation } from "../utils/projectQuotation";
import "../quotation.css";
import { t as tr, inLang, td } from "../i18n";
import { auditTakeoff, confirmDespiteGaps, type AuditInput } from "../utils/takeoffAudit";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  metadata: ProjectMetadata;
  company: CompanyProfile;
  items: TakeoffItem[];
  onOpenSettings: () => void;
  /** What the person changed on this project's quotation last time (number, subject, validity, language, terms). */
  saved?: ProjectQuotation;
  /** Keeps those changes inside the project. Only fields that differ from the defaults are stored. */
  onSave?: (q: ProjectQuotation | undefined) => void;
  /** The project's takeoff, audited before the quotation is printed or exported (critical gaps need a go-ahead). */
  audit?: AuditInput;
}

const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

interface SheetProps {
  data: QuotationData;
  metadata: ProjectMetadata;
  company: CompanyProfile;
  meta: QuotationMeta;
  terms: string[];
}


/** Shrinks the A4 preview to the available width (phones) so the document stays readable and intact. */
const PreviewScaler: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const outer = React.useRef<HTMLDivElement>(null);
  const inner = React.useRef<HTMLDivElement>(null);
  const [scale, setScale] = React.useState(1);
  const [h, setH] = React.useState<number | undefined>(undefined);
  React.useLayoutEffect(() => {
    const measure = () => {
      if (!outer.current || !inner.current) return;
      const w = outer.current.clientWidth;
      const iw = inner.current.scrollWidth || 794;
      const sc = Math.min(1, w / iw);
      setScale(sc);
      setH(inner.current.offsetHeight * sc);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (outer.current) ro.observe(outer.current);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={outer} className="w-full flex justify-center" style={{ height: h }}>
      <div ref={inner} style={{ width: "fit-content", transform: `scale(${scale})`, transformOrigin: "top center" }} className="shadow-xl bg-white qt-paper">
        {children}
      </div>
    </div>
  );
};

/** One A4-width document; spacer rows repeat per printed page so text never touches the letterhead. */
const QuotationSheet: React.FC<SheetProps> = ({ data, metadata, company, meta, terms }) => {
  const L = QUOTATION_LABELS[meta.lang];
  const rtl = meta.lang === "ar";
  const sym = inLang(meta.lang, metadata.currencySymbol);
  const companyName = (rtl ? company.name || company.nameEn : company.nameEn || company.name) || "";
  const hasLetterhead = Boolean(company.letterheadDataUrl);

  return (
    <div className="qt-sheet" dir={rtl ? "rtl" : "ltr"}>
      {hasLetterhead && <img className="qt-letterhead" src={company.letterheadDataUrl} alt="" />}
      <table className="qt-flow">
        <thead>
          <tr><td><div className="qt-spacer-top" style={{ height: `${hasLetterhead ? company.letterheadTopCm : 1.2}cm` }} /></td></tr>
        </thead>
        <tfoot>
          <tr><td><div className="qt-spacer-bottom" style={{ height: `${hasLetterhead ? company.letterheadBottomCm : 1.2}cm` }} /></td></tr>
        </tfoot>
        <tbody>
          <tr>
            <td className="qt-pad">
              {!hasLetterhead && (companyName || company.logoDataUrl) && (
                <div className="qt-header">
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 14 }}>{companyName}</div>
                    <div style={{ color: "#475569", fontSize: 10 }}>
                      {[company.address, company.phone, company.email].filter(Boolean).join("  |  ")}
                    </div>
                    <div style={{ color: "#475569", fontSize: 10 }}>
                      {[company.crNumber && `${L.crNumber}: ${company.crNumber}`, company.taxNumber && `${L.taxNumber}: ${company.taxNumber}`]
                        .filter(Boolean)
                        .join("  |  ")}
                    </div>
                  </div>
                  {company.logoDataUrl && <img src={company.logoDataUrl} alt="" />}
                </div>
              )}

              <div className="qt-titlebar">{L.title}</div>
              <table className="qt-info">
                <tbody>
                  <tr>
                    <td className="k">{L.number}</td><td>{meta.number}</td>
                    <td className="k">{L.date}</td><td>{metadata.date}</td>
                  </tr>
                  <tr>
                    <td className="k">{L.to}</td><td colSpan={3}>{metadata.clientName} {L.respectfully}</td>
                  </tr>
                  <tr>
                    <td className="k">{L.project}</td><td>{metadata.projectName}</td>
                    <td className="k">{L.validity}</td><td>{meta.validityDays} {L.days}</td>
                  </tr>
                  {meta.subject && (
                    <tr><td className="k">{L.subject}</td><td colSpan={3}>{meta.subject}</td></tr>
                  )}
                </tbody>
              </table>

              <table className="qt-table">
                <thead>
                  <tr>
                    <th style={{ width: "6%" }}>{L.index}</th>
                    <th>{L.description}</th>
                    <th style={{ width: "9%" }}>{td(L.unit)}</th>
                    <th style={{ width: "11%" }}>{L.quantity}</th>
                    <th style={{ width: "15%" }}>{L.unitPrice} ({sym})</th>
                    <th style={{ width: "16%" }}>{L.total} ({sym})</th>
                  </tr>
                </thead>
                <tbody>
                  {data.sections.map((section) => (
                    <React.Fragment key={section.title}>
                      <tr className="sec"><td colSpan={6}>{inLang(meta.lang, section.title)}</td></tr>
                      {section.rows.map((row) => (
                        <tr key={row.index}>
                          <td className="qt-num">{row.code ?? row.index}</td>
                          <td>{inLang(meta.lang, row.description)}</td>
                          <td style={{ textAlign: "center" }}>{inLang(meta.lang, row.unit)}</td>
                          <td className="qt-num">{fmt(row.quantity)}</td>
                          <td className="qt-num">{fmt(row.unitPrice)}</td>
                          <td className="qt-num">{fmt(row.total)}</td>
                        </tr>
                      ))}
                      <tr className="sub">
                        <td colSpan={5}>{L.sectionSubtotal} - {sectionName(inLang(meta.lang, section.title))}</td>
                        <td className="qt-num">{fmt(section.subtotal)}</td>
                      </tr>
                    </React.Fragment>
                  ))}
                </tbody>
              </table>

              <table className="qt-summary">
                <tbody>
                  <tr><td>{L.subtotal}</td><td className="qt-num">{fmt(data.subtotal)} {sym}</td></tr>
                  <tr><td>{L.vat} ({data.taxRate}%)</td><td className="qt-num">{fmt(data.tax)} {sym}</td></tr>
                  <tr className="grand"><td>{L.grandTotal}</td><td className="qt-num">{fmt(data.grandTotal)} {sym}</td></tr>
                </tbody>
              </table>

              {terms.length > 0 && (
                <div className="qt-terms">
                  <h4>{L.terms}</h4>
                  <ol>{terms.map((t, i) => <li key={i}>{t}</li>)}</ol>
                </div>
              )}

              <div className="qt-signature">
                <div className="box">
                  {company.stampDataUrl && <img className="stamp" src={company.stampDataUrl} alt="" />}
                  <div className="line">
                    {[company.signatoryName, company.signatoryTitle].filter(Boolean).join(" — ") || L.signature}
                  </div>
                </div>
                <div className="box"><div className="line">{metadata.clientName}</div></div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
};

export const QuotationModal: React.FC<Props> = ({ isOpen, onClose, metadata, company, items, onOpenSettings, saved, onSave, audit }) => {
  // Printing or exporting the quotation is approving it: the takeoff audit is checked first.
  const gate = () => !audit || confirmDespiteGaps(audit);
  const auditResult = useMemo(() => (audit && isOpen ? auditTakeoff(audit) : null), [audit, isOpen]);
  const [meta, setMeta] = useState<QuotationMeta>(() => defaultQuotationMeta(metadata, company));
  const [seeded, setSeeded] = useState(false);
  const [termsText, setTermsText] = useState("");
  const [mobileTab, setMobileTab] = useState<"preview" | "edit">("preview");
  // The quotation goes to a client: by default it carries only approved quantities.
  const [includePending, setIncludePending] = useState(false);
  const isApproved = (i: TakeoffItem) => i.reviewStatus === "approved" || !!i.isVerified;
  const pendingItems = useMemo(() => items.filter((i) => i.reviewStatus !== "rejected" && !isApproved(i)), [items]);
  const scoped = useMemo(() => (includePending ? items : items.filter(isApproved)), [items, includePending]);

  useEffect(() => {
    if (!isOpen) return;
    const s = seedQuotation(metadata, company, saved);
    setMeta(s.meta);
    setTermsText(s.terms);
    setIncludePending(false);
    setSeeded(true);
    // Re-seed only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) setSeeded(false);
  }, [isOpen]);

  // Every change is kept in the open project, so the next visit shows the same number, subject and terms.
  useEffect(() => {
    if (!isOpen || !seeded || !onSave) return;
    const next = quotationChanges(metadata, company, meta, termsText);
    if (JSON.stringify(next) !== JSON.stringify(saved)) onSave(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, termsText, seeded]);

  const data = useMemo(() => buildQuotation(scoped, metadata.taxRate), [scoped, metadata.taxRate]);
  const terms = useMemo(() => termsText.split("\n").map((t) => t.trim()).filter(Boolean), [termsText]);

  useEffect(() => {
    if (!isOpen) return;
    const cleanup = () => document.body.classList.remove("printing-quotation");
    window.addEventListener("afterprint", cleanup);
    return () => {
      window.removeEventListener("afterprint", cleanup);
      cleanup();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const changeLang = (lang: "ar" | "en") => {
    setMeta((m) => ({ ...m, lang }));
    setTermsText(lang === "en" ? company.termsTextEn : company.termsText);
  };

  const doPrint = () => {
    if (!gate()) return;
    document.body.classList.add("printing-quotation");
    // Let the print root paint before opening the dialog.
    setTimeout(() => window.print(), 60);
  };

  const noCompany = !company.name && !company.nameEn;

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-0 sm:p-6 qto-fade-in print:hidden">
        <div className="qto-pop-in bg-white sm:rounded-3xl shadow-2xl w-full max-w-6xl h-[100dvh] sm:h-auto sm:max-h-[94vh] flex flex-col overflow-hidden text-start">
          <div className="bg-slate-900 text-white px-5 py-3.5 flex items-center justify-between">
            <h2 className="text-base font-bold">{tr("عرض السعر — معاينة وطباعة")}</h2>
            <button onClick={onClose} aria-label={tr("إغلاق")} className="p-2 rounded-xl hover:bg-white/10"><X className="w-5 h-5" /></button>
          </div>

          <div className="lg:hidden grid grid-cols-2 gap-1 p-1.5 bg-slate-100 border-b border-slate-200">
            {([["preview", tr("المعاينة")], ["edit", tr("التعديل")]] as const).map(([id, label]) => (
              <button key={id} onClick={() => setMobileTab(id)}
                className={`py-2 rounded-xl text-sm font-bold transition ${mobileTab === id ? "bg-white shadow-sm text-slate-900" : "text-slate-500"}`}>
                {label}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 overflow-hidden grid grid-cols-1 lg:grid-cols-[320px_1fr]">
            <div className={`${mobileTab === "edit" ? "block" : "hidden"} lg:block overflow-y-auto p-4 space-y-3 border-b lg:border-b-0 lg:border-e border-slate-200 bg-slate-50 text-xs`}>
              {pendingItems.length > 0 && (
                <div className={`rounded-xl border p-3 space-y-2 leading-relaxed ${includePending ? "bg-rose-50 border-rose-300 text-rose-900" : "bg-emerald-50 border-emerald-200 text-emerald-900"}`}>
                  <p className="font-bold">
                    {includePending
                      ? tr("العرض يشمل {0} بند لم يُعتمد بعد — الكميات غير نهائية.", [pendingItems.length])
                      : tr("العرض يشمل البنود المعتمدة فقط. {0} بند قيد المراجعة غير مضمَّن.", [pendingItems.length])}
                  </p>
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input type="checkbox" checked={includePending}
                      onChange={(e) => {
                        if (e.target.checked && !window.confirm(tr("سيُضاف {0} بند لم تراجع كمياته بعد إلى عرض السعر الذي سيصل للعميل.\nالأفضل مراجعتها واعتمادها أولاً. هل تريد تضمينها على أي حال؟", [pendingItems.length]))) return;
                        setIncludePending(e.target.checked);
                      }} />
                    {tr("تضمين البنود غير المعتمدة")}
                  </label>
                </div>
              )}
              {auditResult?.critical && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-rose-900 space-y-1 leading-relaxed" role="alert">
                  <div className="flex items-center gap-1.5 font-bold"><AlertTriangle className="w-4 h-4" /> {tr("لا تعتمد هذا العرض قبل معالجة نواقص الحصر الحرجة")}</div>
                  {auditResult.findings.filter((f) => f.level === "critical").slice(0, 4).map((f, i) => <p key={i}>• {f.text}</p>)}
                  <p className="font-bold">{tr("الإجمالي الخام {0} مقابل المدقق القابل للاعتماد {1} {2}.", [auditResult.raw.value.toLocaleString("en-US", { maximumFractionDigits: 2 }), auditResult.verified.value.toLocaleString("en-US", { maximumFractionDigits: 2 }), auditResult.currency])}</p>
                </div>
              )}
              {(data.zeroPriceCount > 0 || data.pendingCount > 0 || noCompany) && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 text-amber-900 p-3 space-y-1 leading-relaxed">
                  <div className="flex items-center gap-1.5 font-bold"><AlertTriangle className="w-4 h-4" /> {tr("قبل الإرسال للعميل")}</div>
                  {data.zeroPriceCount > 0 && <p>{tr("• {0} بند بسعر وحدة صفر.", [data.zeroPriceCount])}</p>}
                  {data.pendingCount > 0 && <p>{tr("• {0} بند لم يُعتمد بعد.", [data.pendingCount])}</p>}
                  {noCompany && (
                    <p>
                      {tr("• لم تُدخل بيانات شركتك.{0}", [" "])}
                      <button className="underline font-bold" onClick={onOpenSettings}>{tr("افتح الإعدادات")}</button>
                    </p>
                  )}
                </div>
              )}

              <label className="block font-semibold text-slate-600">{tr("رقم العرض")}
                <input className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white" dir="ltr"
                  value={meta.number} onChange={(e) => setMeta({ ...meta, number: e.target.value })} />
              </label>
              <label className="block font-semibold text-slate-600">{tr("الموضوع")}
                <input className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  value={meta.subject} onChange={(e) => setMeta({ ...meta, subject: e.target.value })} />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block font-semibold text-slate-600">{tr("الصلاحية (يوم)")}
                  <input type="number" min={1} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    value={meta.validityDays}
                    onChange={(e) => setMeta({ ...meta, validityDays: Math.max(1, Number(e.target.value) || 1) })} />
                </label>
                <label className="block font-semibold text-slate-600">{tr("اللغة")}
                  <select className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    value={meta.lang} onChange={(e) => changeLang(e.target.value as "ar" | "en")}>
                    <option value="ar">{tr("العربية")}</option>
                    <option value="en">English</option>
                  </select>
                </label>
              </div>
              <label className="block font-semibold text-slate-600">{tr("الشروط والأحكام (سطر لكل بند)")}
                <textarea rows={6} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                  value={termsText} onChange={(e) => setTermsText(e.target.value)} />
              </label>

              <div className="hidden lg:flex flex-col gap-2 pt-1">
                <button onClick={doPrint}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold">
                  <Printer className="w-4 h-4" /> {tr("طباعة / حفظ PDF")}
                </button>
                <button onClick={() => gate() && exportQuotationExcel(metadata, company, scoped, meta)}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-bold">
                  <FileSpreadsheet className="w-4 h-4" /> {tr("تصدير Excel")}
                </button>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  {tr("لحفظ PDF اختر «حفظ كـ PDF» في نافذة الطباعة وفعّل «الرسومات الخلفية». في تطبيق الأندرويد قد لا تعمل الطباعة؛ استخدم المتصفح أو تصدير Excel.")}
                </p>
              </div>
            </div>

            <div className={`${mobileTab === "preview" ? "block" : "hidden"} lg:block overflow-auto bg-slate-200 p-2 sm:p-4`}>
              <PreviewScaler>
                <QuotationSheet data={data} metadata={metadata} company={company} meta={meta} terms={terms} />
              </PreviewScaler>
            </div>
          </div>

          <div className="lg:hidden grid grid-cols-2 gap-2 p-3 border-t border-slate-200 bg-white" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
            <button onClick={doPrint} className="flex items-center justify-center gap-2 py-3 rounded-xl bg-amber-500 text-slate-950 font-bold text-sm">
              <Printer className="w-4 h-4" /> {tr("طباعة / PDF")}
            </button>
            <button onClick={() => gate() && exportQuotationExcel(metadata, company, scoped, meta)} className="flex items-center justify-center gap-2 py-3 rounded-xl bg-emerald-700 text-white font-bold text-sm">
              <FileSpreadsheet className="w-4 h-4" /> Excel
            </button>
          </div>
        </div>
      </div>

      {createPortal(
        <div id="qt-print-root" className="qt-paper">
          <QuotationSheet data={data} metadata={metadata} company={company} meta={meta} terms={terms} />
        </div>,
        document.body
      )}
    </>
  );
};
