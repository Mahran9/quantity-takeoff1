import React, { useState } from "react";
import {
  FileSpreadsheet,
  Download,
  Printer,
  Layers,
  Search,
  Filter,
  DollarSign,
  ShieldCheck,
  Building2,
  FileCheck,
  CheckCircle2,
  Box,
  Square,
  Ruler,
  Hash,
} from "lucide-react";
import { BlueprintSheet, TakeoffItem, ProjectMetadata, CompanyProfile } from "../types";
import { exportBoqToExcel, exportBoqToCsv, getExportWarnings } from "../utils/boqExporter";
import { buildQuotation, sectionName, QuotationRow } from "../utils/quotation";
import { PriceBook, upsertPrice } from "../utils/priceBook";
import { pricingLines, usesStandardTable, isTableRow, tableRowCode, lineFromTableRow } from "../utils/tablePricing";
import { LaborCard } from "./LaborCard";
import { sheetScaleLabel } from "../utils/sheetScale";
import { t, td, isEn, projectTitle } from "../i18n";

interface BOQViewProps {
  metadata: ProjectMetadata;
  setMetadata: React.Dispatch<React.SetStateAction<ProjectMetadata>>;
  sheets: BlueprintSheet[];
  takeoffItems: TakeoffItem[];
  onUpdateItem: (item: TakeoffItem) => void;
  onAddItem?: (item: TakeoffItem) => void;
  company: CompanyProfile;
  onOpenQuotation: () => void;
  onOpenSettings: () => void;
  onOpenPriceBook?: () => void;
  /** Exports and keeps a copy in the project; without it the file is only downloaded. */
  onExportExcel?: () => void;
  /** The price list: الجدول الأساسي's items and prices for the pricing layout; a price typed on a table row is saved there. */
  priceBook?: PriceBook;
  onPriceBookChange?: (b: PriceBook) => void;
}

const n2 = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const BOQView: React.FC<BOQViewProps> = ({
  metadata,
  setMetadata,
  sheets,
  takeoffItems,
  onUpdateItem,
  onAddItem,
  company,
  onOpenQuotation,
  onOpenSettings,
  onOpenPriceBook,
  onExportExcel,
  priceBook,
  onPriceBookChange,
}) => {
  const [displayMode, setDisplayMode] = useState<"quotation" | "by-sheet" | "consolidated">("quotation");
  const [searchQuery, setSearchQuery] = useState("");
  const [filterDiscipline, setFilterDiscipline] = useState("all");

  const isItemApproved = (item: TakeoffItem): boolean =>
    item.reviewStatus === "approved" || Boolean(item.isVerified);

  // The pricing as it is shown, printed and exported: the takeoff laid out on الجدول الأساسي, with the table's missing items.
  const onTable = usesStandardTable(metadata, takeoffItems);
  const priced = pricingLines(takeoffItems, priceBook, onTable);
  const approvedItems = priced.filter(
    (item) => isItemApproved(item) && item.reviewStatus !== "rejected"
  );
  const pendingReviewItems = priced.filter(
    (item) => !isItemApproved(item) && item.reviewStatus !== "rejected"
  );

  const approvedSubtotal = approvedItems.reduce(
    (sum, item) => sum + item.quantity * (item.unitPrice || 0),
    0
  );
  const pendingSubtotal = pendingReviewItems.reduce(
    (sum, item) => sum + item.quantity * (item.unitPrice || 0),
    0
  );

  // Single source of truth shared with Excel / print: rejected lines never count anywhere.
  const quotation = buildQuotation(priced, metadata.taxRate);
  /** One price for a quotation line applies to every takeoff row merged into it; a table row's price is kept in the price list. */
  const setRowPrice = (ids: string[], price: number) => {
    for (const id of ids) {
      const row = isTableRow(id) ? priced.find((i) => i.id === id) : undefined;
      if (row) { if (priceBook && onPriceBookChange) onPriceBookChange(upsertPrice(priceBook, row.description, row.unit, price)); continue; }
      const it = takeoffItems.find((i) => i.id === id);
      if (it) onUpdateItem({ ...it, unitPrice: price, totalPrice: Number((it.quantity * price).toFixed(2)) });
    }
  };
  /** A table row, or a line typed from one, takes its quantity here (the takeoff has no line for it). */
  const qtyEditable = (row: QuotationRow) =>
    onTable && !!onAddItem && sheets.length > 0 && row.ids.length === 1 && (isTableRow(row.ids[0]) || /^[a-z]+-line-\d/.test(row.ids[0]));
  const setRowQty = (row: QuotationRow, v: string) => {
    const q = Math.max(0, Number(v) || 0);
    if (q === row.quantity) return;
    const id = row.ids[0];
    if (isTableRow(id)) { const line = q > 0 ? lineFromTableRow(tableRowCode(id), q, row.unitPrice, priceBook) : null; if (line && onAddItem) onAddItem(line); return; }
    const it = takeoffItems.find((i) => i.id === id);
    if (it) onUpdateItem({ ...it, quantity: q, totalPrice: Number((q * (it.unitPrice || 0)).toFixed(2)) });
  };
  const qtyCell = (row: QuotationRow, cls: string) => qtyEditable(row)
    ? <input key={`${row.id}-${row.quantity}`} type="number" min={0} step="any" inputMode="decimal" defaultValue={row.quantity || ""} placeholder="0" aria-label={t("الكمية")}
        onBlur={(e) => setRowQty(row, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
        className={`${cls} rounded-lg border text-center font-mono focus:outline-none focus:border-amber-500 print:border-none print:bg-transparent ${row.quantity > 0 ? "border-slate-300" : "border-amber-400 bg-amber-50"}`} />
    : null;
  const exportWarnings = getExportWarnings(takeoffItems);
  const totalCostBeforeTax = quotation.subtotal;
  const taxAmount = quotation.tax;
  const grandTotal = quotation.grandTotal;
  const approvedGrandTotal = approvedSubtotal + (approvedSubtotal * metadata.taxRate) / 100;
  // While some lines are not approved, the headline is the approved total; the all-lines figure is shown as provisional.
  const hasPending = pendingReviewItems.length > 0;
  const headline = hasPending ? approvedGrandTotal : grandTotal;

  // Filter items (rejected lines are hidden here exactly as they are excluded from totals/exports)
  const filteredItems = takeoffItems.filter((item) => {
    if (item.reviewStatus === "rejected") return false;
    const parentSheet = sheets.find((s) => s.id === item.sheetId);
    const matchesSearch =
      item.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.itemCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (parentSheet?.code || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
      (parentSheet?.title || "").toLowerCase().includes(searchQuery.toLowerCase());

    const matchesDiscipline =
      filterDiscipline === "all" || parentSheet?.discipline === filterDiscipline;

    return matchesSearch && matchesDiscipline;
  });

  // Group by category for consolidated view
  const categoriesMap: Record<string, TakeoffItem[]> = {};
  filteredItems.forEach((item) => {
    const cat = item.category || "أعمال متنوعة أخرى";
    if (!categoriesMap[cat]) categoriesMap[cat] = [];
    categoriesMap[cat].push(item);
  });

  return (
    <div className="space-y-6">
      {/* Project Financial Summary Card (Screen & Print) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-6 print:border-none print:shadow-none print:p-0">
        {/* Engineering Header (appears cleanly in Print) */}
        <div className="border-b border-slate-200 pb-4 sm:pb-5 mb-4 sm:mb-5 flex flex-wrap items-start justify-between gap-3 sm:gap-4">
          <div>
            <div className="hidden sm:flex items-center gap-2 text-amber-600 font-bold text-xs">
              <Building2 className="w-4 h-4" />
              <span><span className="sm:hidden">{t("جدول الكميات (BOQ)")}</span><span className="hidden sm:inline">{t("جدول الكميات والمواصفات المعتمد (Bill of Quantities - BOQ)")}</span></span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 mt-1">
              {projectTitle(metadata.projectName)}
            </h1>
            <p className="text-xs text-slate-500 mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
              {metadata.projectCode && <span>{t("كود المشروع:")} <span className="font-mono font-bold text-slate-700">{metadata.projectCode}</span></span>}
              {metadata.clientName && <span>{t("المالك:")} <span className="text-slate-700">{metadata.clientName}</span></span>}
              {metadata.consultantName && <span>{t("الاستشاري:")} <span className="text-slate-700">{metadata.consultantName}</span></span>}
            </p>
          </div>

          {/* Action Toolbar (hidden on print) */}
          <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto print:hidden">
            <button
              onClick={onOpenQuotation}
              className="flex items-center justify-center gap-2 whitespace-nowrap px-4 py-3 sm:py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-xl text-sm sm:text-xs font-bold transition-all"
              title={t("معاينة عرض السعر وطباعته على الورق الرسمي أو حفظه PDF")}
            >
              <FileCheck className="w-4 h-4" />
              <span>{t("عرض السعر / PDF")}</span>
            </button>

            <button
              onClick={() => (onExportExcel ? onExportExcel() : exportBoqToExcel(metadata, sheets, takeoffItems, company))}
              className="flex items-center justify-center gap-2 whitespace-nowrap order-first sm:order-none px-3.5 py-3 sm:py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-sm sm:text-xs font-bold transition-all"
              title={t("تصدير ملف Excel شامل (عرض السعر + الموحد + صفحة لكل مخطط)")}
            >
              <Download className="w-4 h-4" />
              <span>Excel</span>
            </button>

            <button
              onClick={() => exportBoqToCsv(metadata, sheets, takeoffItems)}
              className="hidden sm:flex items-center justify-center gap-2 whitespace-nowrap px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-all border border-slate-200"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{t("تصدير CSV")}</span>
            </button>

            <button
              onClick={() => window.print()}
              className="hidden sm:flex items-center justify-center gap-2 whitespace-nowrap px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold transition-all"
              title={t("طباعة جدول الكميات الظاهر على الشاشة")}
            >
              <Printer className="w-4 h-4" />
              <span>{t("طباعة BOQ")}</span>
            </button>
          </div>
        </div>

        {/* Financial KPI Dashboard Cards */}
        <div className="sm:hidden rounded-xl bg-slate-50 border border-slate-200/80 p-4">
          <span className="text-xs text-slate-500">{hasPending ? t("الإجمالي المعتمد شامل الضريبة") : t("الإجمالي شامل الضريبة")}</span>
          <div key={headline} className="qto-tick mt-0.5 text-2xl font-black font-mono text-slate-900">
            {headline.toLocaleString("en-US", { maximumFractionDigits: 1 })}{" "}
            <span className="text-xs font-normal text-slate-500">{td(metadata.currencySymbol)}</span>
          </div>
          <div className="mt-1.5 text-[12px] text-slate-500 font-mono">
            {hasPending
              ? <>{t("مع {0} بند غير معتمد: {1} — رقم غير نهائي", [pendingReviewItems.length, grandTotal.toLocaleString("en-US", { maximumFractionDigits: 1 })])}</>
              : <>{t("قبل الضريبة {0} · الضريبة {1}", [totalCostBeforeTax.toLocaleString("en-US", { maximumFractionDigits: 1 }), taxAmount.toLocaleString("en-US", { maximumFractionDigits: 1 })])}</>}
          </div>
        </div>
        <div className="hidden sm:grid grid-cols-4 gap-4 qto-stagger">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
            <span className="text-xs text-slate-500 block">{t("إجمالي الكميات قبل الضريبة")}</span>
            <span key={totalCostBeforeTax} className="qto-tick text-lg sm:text-xl font-bold font-mono text-slate-900 mt-1 block">
              {totalCostBeforeTax.toLocaleString("en-US", { maximumFractionDigits: 1 })}{" "}
              <span className="text-xs font-normal text-slate-500">{td(metadata.currencySymbol)}</span>
            </span>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80">
            <span className="text-xs text-slate-500 block">
              {t("ضريبة القيمة المضافة ({0}%)", [metadata.taxRate])}
            </span>
            <span className="text-lg sm:text-xl font-bold font-mono text-slate-900 mt-1 block">
              {taxAmount.toLocaleString("en-US", { maximumFractionDigits: 1 })}{" "}
              <span className="text-xs font-normal text-slate-500">{td(metadata.currencySymbol)}</span>
            </span>
          </div>

          <div className="p-4 rounded-lg bg-amber-50">
            <span className="text-xs text-amber-800 font-medium block">
              {hasPending ? t("الإجمالي المعتمد شامل الضريبة") : t("الإجمالي العام شامل الضريبة")}
            </span>
            <span key={headline} className="qto-tick text-lg sm:text-xl font-black font-mono text-amber-900 mt-1 block">
              {headline.toLocaleString("en-US", { maximumFractionDigits: 1 })}{" "}
              <span className="text-xs font-normal text-amber-700">{td(metadata.currencySymbol)}</span>
            </span>
            {hasPending && (
              <span className="text-[11px] text-amber-800 block mt-0.5">{t("مع غير المعتمد: {0} (غير نهائي)", [grandTotal.toLocaleString("en-US", { maximumFractionDigits: 1 })])}</span>
            )}
          </div>

          <div className="p-4 rounded-lg bg-slate-100">
            <span className="text-xs text-emerald-800 font-medium block">{t("المعتمد مقابل قيد المراجعة")}</span>
            <div className="text-xs font-mono text-emerald-950 font-bold mt-1">
              {t("معتمد: {0} {1} ({2})", [approvedSubtotal.toLocaleString("en-US", { maximumFractionDigits: 1 }), td(metadata.currencySymbol), approvedItems.length])}
            </div>
            <div className="text-[11px] font-mono text-amber-800 mt-0.5">
              {t("قيد المراجعة: {0} {1} ({2})", [pendingSubtotal.toLocaleString("en-US", { maximumFractionDigits: 1 }), td(metadata.currencySymbol), pendingReviewItems.length])}
            </div>
          </div>
        </div>

        {(quotation.zeroPriceCount > 0 || exportWarnings.rejectedExcluded > 0) && (
          <div className="mt-4 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex flex-wrap items-center gap-x-4 gap-y-1 print:hidden">
            {quotation.zeroPriceCount > 0 && (
              <span>{t("⚠ {0} بند في العرض بلا سعر وحدة، وسيظهر بقيمة 0.", [quotation.zeroPriceCount])}</span>
            )}
            {exportWarnings.rejectedExcluded > 0 && (
              <span>{t("{0} بند مرفوض مستبعد من الأرقام والملفات.", [exportWarnings.rejectedExcluded])}</span>
            )}
          </div>
        )}

        {pendingReviewItems.length > 0 && (
          <div className="mt-4 p-3 rounded-lg bg-amber-50 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span className="sm:hidden">
              <strong>{pendingReviewItems.length}</strong> {t("بند لم يُعتمد بعد · المعتمد حالياً{0}", [" "])}
              <strong className="font-mono">{approvedGrandTotal.toLocaleString("en-US", { maximumFractionDigits: 1 })} {td(metadata.currencySymbol)}</strong>
            </span>
            <span className="hidden sm:inline">
              {t("تنبيه اعتماد: يوجد")} <strong>{pendingReviewItems.length}</strong> {t("بند غير معتمد بعد (أو مستعاد للمراجعة) بقيمة تقديرية{0}", [" "])}
              <strong className="font-mono">{pendingSubtotal.toLocaleString("en-US", { maximumFractionDigits: 1 })} {td(metadata.currencySymbol)}</strong> {t("— الإجمالي المعتمد حالياً:{0}", [" "])}
              <strong className="font-mono text-emerald-800">{approvedGrandTotal.toLocaleString("en-US", { maximumFractionDigits: 1 })} {td(metadata.currencySymbol)}</strong> {t("شامل الضريبة.")}
            </span>
          </div>
        )}
      </div>

      {onOpenPriceBook && (
        <button onClick={onOpenPriceBook} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white text-sm font-extrabold text-slate-800 print:hidden">{t("قائمة الأسعار المحفوظة")}</button>
      )}
      {onAddItem && sheets.length > 0 && <LaborCard items={takeoffItems} currencySymbol={td(metadata.currencySymbol)} onAdd={onAddItem} />}

      {/* Mode Switcher & Filter Bar (hidden on print) */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-2xs print:hidden">
        {/* Toggle between per-sheet vs consolidated */}
        <div className="grid grid-cols-3 sm:flex items-center bg-slate-100 p-1 rounded-xl w-full sm:w-auto">
          <button
            onClick={() => setDisplayMode("quotation")}
            className={`flex items-center gap-2 justify-center px-2 sm:px-3.5 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              displayMode === "quotation"
                ? "bg-amber-500 text-slate-950 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <FileCheck className="w-3.5 h-3.5" />
            <span>{t("عرض السعر")}</span>
          </button>

          <button
            onClick={() => setDisplayMode("by-sheet")}
            className={`flex items-center gap-2 justify-center px-2 sm:px-3.5 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              displayMode === "by-sheet"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span><span className="sm:hidden">{t("حسب المخطط")}</span><span className="hidden sm:inline">{t("حسب كل مخطط منفصل (معزول)")}</span></span>
          </button>

          <button
            onClick={() => setDisplayMode("consolidated")}
            className={`flex items-center gap-2 justify-center px-2 sm:px-3.5 py-2 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
              displayMode === "consolidated"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Layers className="w-4 h-4 text-blue-600" />
            <span><span className="sm:hidden">{t("مجمّع")}</span><span className="hidden sm:inline">{t("مجمع حسب تصنيف الأعمال مع كود المخطط")}</span></span>
          </button>
        </div>

        {/* Search & Discipline Filter (the quotation always shows the complete list) */}
        <div className={`flex items-center gap-2 w-full sm:w-auto ${displayMode === "quotation" ? "hidden" : ""}`}>
          <div className="relative flex-1 sm:flex-none">
            <Search className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder={t("بحث في جدول الكميات...")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="ps-9 pe-3 py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:border-amber-500 w-full sm:w-52"
            />
          </div>

          <select
            value={filterDiscipline}
            onChange={(e) => setFilterDiscipline(e.target.value)}
            className="bg-slate-50 border border-slate-200 text-slate-700 rounded-xl px-3 py-1.5 text-xs focus:outline-none focus:border-amber-500"
          >
            <option value="all">{t("جميع التخصصات")}</option>
            <option value="إنشائي">{t("إنشائي")}</option>
            <option value="معماري">{t("معماري")}</option>
            <option value="صحي وتغذية">{t("صحي وتغذية")}</option>
            <option value="كهرباء وإنارة">{t("كهرباء وإنارة")}</option>
          </select>
        </div>
      </div>

      {/* Main BOQ Presentation Tables */}
      {displayMode === "quotation" ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden print:border-none print:shadow-none qto-fade-in">
          <div className="px-4 py-2.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="hidden sm:block text-xs font-bold text-slate-700">
              {t("عرض السعر — مقسّم إلى أقسام حسب تسلسل التنفيذ بالموقع، وهو نفس ما يُطبع ويُصدَّر")}
            </div>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <input type="checkbox" checked={onTable} onChange={(e) => setMetadata((m) => ({ ...m, priceTable: e.target.checked ? "table" : "off" }))} className="h-4 w-4" />
              {t("التسعير على الجدول الأساسي")}
            </label>
            <button
              onClick={onOpenSettings}
              className="text-xs font-semibold text-amber-700 hover:text-amber-600 underline underline-offset-4"
            >
              {company.name || company.nameEn ? t("تعديل بيانات الشركة والورق الرسمي") : t("أدخل بيانات شركتك وورقك الرسمي")}
            </button>
          </div>

                    {/* Phone: one card per line so quantity, price and total are all visible */}
          <div className="sm:hidden print:hidden">
            {quotation.sections.length === 0 && (
              <p className="py-10 text-center text-slate-400 text-sm">{t("لا توجد بنود بعد. أضف بنوداً من شاشة «المخططات والحصر».")}</p>
            )}
            {quotation.sections.map((section) => (
              <div key={section.title}>
                <div className="border-y border-slate-300 text-slate-900 px-4 py-2.5 text-[13px] font-extrabold">{td(section.title)}</div>
                {section.rows.map((row) => {
                  const item = priced.find((i) => i.id === row.id);
                  return (
                    <div key={row.id} className="px-4 py-3 border-b border-slate-100">
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 font-mono text-[11px] text-slate-400 w-5 shrink-0">{row.code ?? row.index}</span>
                        <span className="font-semibold text-slate-900 text-sm leading-snug">{td(row.description)}</span>
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2 items-end text-center">
                        <div>
                          <div className="text-[10px] text-slate-500">{t("الكمية")}</div>
                          {qtyCell(row, "w-full px-2 py-1.5 text-sm") ?? <div className="font-mono font-bold text-slate-900 text-sm">{n2(row.quantity)}</div>}
                          <div className="text-[11px] text-slate-500">{td(row.unit)}</div>
                        </div>
                        <label>
                          <div className="text-[10px] text-slate-500">{t("سعر الوحدة")}</div>
                          <input
                            type="number" min={0} step="any" inputMode="decimal" value={row.unitPrice} aria-label={t("سعر الوحدة")}
                            onChange={(e) => {
                              if (!item) return;
                              setRowPrice(row.ids, Math.max(0, Number(e.target.value) || 0));
                            }}
                            className={`w-full px-2 py-1.5 rounded-lg border text-center font-mono text-sm focus:outline-none focus:border-amber-500 ${row.unitPrice > 0 ? "border-slate-300" : "border-amber-400 bg-amber-50"}`}
                          />
                        </label>
                        <div>
                          <div className="text-[10px] text-slate-500">{t("الإجمالي")}</div>
                          <div className="font-mono font-bold text-slate-900 text-sm">{n2(row.total)}</div>
                          <div className="text-[11px] text-slate-500">{td(metadata.currencySymbol)}</div>
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div className="flex items-center justify-between bg-blue-50/70 px-4 py-2 text-xs font-bold text-slate-800 border-b border-slate-200">
                  <span>{t("الإجمالي الفرعي")}</span>
                  <span className="font-mono">{n2(section.subtotal)} {td(metadata.currencySymbol)}</span>
                </div>
              </div>
            ))}
            <div className="border-t-2 border-slate-300 bg-slate-100 px-4 py-3 flex justify-between text-sm font-bold text-slate-900">
              <span>{t("إجمالي قيمة الأعمال")}</span><span className="font-mono">{n2(totalCostBeforeTax)} {td(metadata.currencySymbol)}</span>
            </div>
            <div className="bg-slate-50 px-4 py-2.5 flex justify-between text-sm text-slate-700">
              <span>{t("ضريبة القيمة المضافة ({0}%)", [metadata.taxRate])}</span><span className="font-mono">{n2(taxAmount)} {td(metadata.currencySymbol)}</span>
            </div>
            <div className="bg-amber-50 border-t border-amber-300 px-4 py-3.5 flex justify-between text-base font-black text-amber-950">
              <span>{t("الإجمالي شامل الضريبة")}</span><span className="font-mono">{n2(grandTotal)} {td(metadata.currencySymbol)}</span>
            </div>
          </div>

          <div className="overflow-x-auto hidden sm:block print:block">
            <table className="w-full text-start text-sm border-collapse">
              <thead>
                <tr className="border-b-2 border-slate-900 text-slate-900 text-xs">
                  <th className="py-3 px-3 font-bold text-center w-12">{isEn() ? "No." : "م"}</th>
                  <th className="py-3 px-4 font-bold">{t("البيان")}</th>
                  <th className="py-3 px-3 font-bold text-center w-24">{t("الوحدة")}</th>
                  <th className="py-3 px-3 font-bold text-center w-28">{t("الكمية")}</th>
                  <th className="py-3 px-3 font-bold text-center w-32">{t("سعر الوحدة ({0})", [td(metadata.currencySymbol)])}</th>
                  <th className="py-3 px-4 font-bold text-end w-36">{t("الإجمالي ({0})", [td(metadata.currencySymbol)])}</th>
                </tr>
              </thead>
              <tbody>
                {quotation.sections.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400 text-sm">
                      {t("لا توجد بنود بعد. أضف بنوداً من شاشة «المخططات والحصر».")}
                    </td>
                  </tr>
                )}
                {quotation.sections.map((section) => (
                  <React.Fragment key={section.title}>
                    <tr className="border-y border-slate-300 text-slate-900">
                      <td colSpan={6} className="py-2.5 px-4 text-[13px] font-extrabold">{td(section.title)}</td>
                    </tr>
                    {section.rows.map((row) => {
                      const item = priced.find((i) => i.id === row.id);
                      return (
                        <tr key={row.id} className="hover:bg-slate-50 border-b border-slate-100">
                          <td className="py-2.5 px-3 text-center text-slate-400 font-mono text-xs">{row.code ?? row.index}</td>
                          <td className="py-2.5 px-4 font-medium text-slate-900">{td(row.description)}</td>
                          <td className="py-2.5 px-3 text-center text-slate-600">{td(row.unit)}</td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-900">
                            {qtyCell(row, "w-24 px-2 py-1 text-xs") ?? row.quantity.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={row.unitPrice}
                              aria-label={t("سعر الوحدة")}
                              onChange={(e) => {
                                if (!item) return;
                                setRowPrice(row.ids, Math.max(0, Number(e.target.value) || 0));
                              }}
                              className={`w-24 px-2 py-1 rounded-lg border text-center font-mono text-xs focus:outline-none focus:border-amber-500 print:border-none print:bg-transparent ${
                                row.unitPrice > 0 ? "border-slate-300" : "border-amber-400 bg-amber-50"
                              }`}
                            />
                          </td>
                          <td className="py-2.5 px-4 text-end font-mono font-bold text-slate-900">
                            {row.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="bg-blue-50/70 font-bold text-slate-800 border-b border-slate-200">
                      <td colSpan={5} className="py-2 px-4 text-end text-xs">{t("الإجمالي الفرعي - {0}", [sectionName(section.title)])}</td>
                      <td className="py-2 px-4 text-end font-mono text-xs">
                        {section.subtotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  </React.Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                  <td colSpan={5} className="py-3 px-4 text-end">{t("إجمالي قيمة الأعمال")}</td>
                  <td className="py-3 px-4 text-end font-mono">
                    {totalCostBeforeTax.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {td(metadata.currencySymbol)}
                  </td>
                </tr>
                <tr className="bg-slate-50 text-slate-700">
                  <td colSpan={5} className="py-2.5 px-4 text-end">{t("ضريبة القيمة المضافة ({0}%)", [metadata.taxRate])}</td>
                  <td className="py-2.5 px-4 text-end font-mono">
                    {taxAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {td(metadata.currencySymbol)}
                  </td>
                </tr>
                <tr className="bg-amber-50 font-black text-amber-950 text-base border-t border-amber-300">
                  <td colSpan={5} className="py-3.5 px-4 text-end">{t("الإجمالي الكلي شامل الضريبة")}</td>
                  <td className="py-3.5 px-4 text-end font-mono">
                    {grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {td(metadata.currencySymbol)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      ) : displayMode === "by-sheet" ? (
        /* MODE 1: Strictly isolated by sheet */
        <div className="space-y-6">
          {sheets.map((sheet) => {
            const sheetItems = filteredItems.filter((i) => i.sheetId === sheet.id);
            if (sheetItems.length === 0 && searchQuery) return null;

            const sheetTotal = sheetItems.reduce(
              (sum, item) => sum + item.quantity * (item.unitPrice || 0),
              0
            );

            return (
              <div
                key={sheet.id}
                className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden page-break-inside-avoid"
              >
                {/* Sheet Section Header */}
                <div className="border-b-2 border-slate-900 text-slate-900 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 font-mono font-bold text-xs">
                      {sheet.code}
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                        {td(sheet.title)}
                      </h3>
                      <span className="text-[11px] text-slate-400">
                        {t("التخصص: {0} | المقياس: {1} | الملف: {2}", [td(sheet.discipline), sheetScaleLabel(sheet), sheet.fileName])}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-xs font-mono">
                    <span className="text-slate-400">
                      {t("عدد البنود:")} <span className="text-white font-bold">{sheetItems.length}</span>
                    </span>
                    <span className="text-slate-600">|</span>
                    <span className="text-amber-400 font-bold">
                      {t("إجمالي اللوحة: {0}{1} {2}", [sheetTotal.toLocaleString("en-US", { maximumFractionDigits: 1 }), " ", td(metadata.currencySymbol)])}
                    </span>
                  </div>
                </div>

                {/* Items Table for this Sheet */}
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 font-semibold border-b border-slate-200">
                        <th className="py-2.5 px-3 w-10 text-center">#</th>
                        <th className="py-2.5 px-3 w-20">{t("كود البند")}</th>
                        <th className="py-2.5 px-2 text-center w-24">{t("نوع القياس")}</th>
                        <th className="py-2.5 px-3 min-w-[200px]">{t("الوصف الهندسي والمواصفات الفنية")}</th>
                        <th className="py-2.5 px-3 min-w-[120px]">{t("الموقع والمحاور")}</th>
                        <th className="py-2.5 px-3 min-w-[130px]">{t("معادلة الحساب والأبعاد")}</th>
                        <th className="py-2.5 px-3 text-center">{t("الخصومات")}</th>
                        <th className="py-2.5 px-3 text-center font-bold text-slate-900">{t("الكمية الصافية")}</th>
                        <th className="py-2.5 px-3 text-center">{t("الوحدة")}</th>
                        <th className="py-2.5 px-3 text-center">{t("سعر الوحدة ({0})", [td(metadata.currencySymbol)])}</th>
                        <th className="py-2.5 px-3 text-center font-bold text-slate-900">{t("الإجمالي ({0})", [td(metadata.currencySymbol)])}</th>
                        <th className="py-2.5 px-3 min-w-[120px]">{t("ملاحظات ومصدر الحصر")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {sheetItems.length === 0 ? (
                        <tr>
                          <td colSpan={12} className="py-6 text-center text-slate-400">
                            {t("لا توجد بنود حصر في هذا المخطط")}
                          </td>
                        </tr>
                      ) : (
                        sheetItems.map((item, idx) => {
                          const itemTotal = item.quantity * (item.unitPrice || 0);

                          return (
                            <tr key={item.id} className="hover:bg-slate-50/70">
                              <td className="py-2 px-3 text-center text-slate-400 font-mono">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-3 font-mono font-bold text-slate-700">
                                {item.itemCode}
                              </td>
                              <td className="py-2 px-2 text-center">
                                {item.dimensionType === "volume" || item.unit === "م³" ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-semibold">
                                    <Box className="w-2.5 h-2.5" /> {t("حجم")}
                                  </span>
                                ) : item.dimensionType === "area" || item.unit === "م²" ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold">
                                    <Square className="w-2.5 h-2.5" /> {t("مساحة")}
                                  </span>
                                ) : item.dimensionType === "linear" || item.unit === "م.ط" ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                    <Ruler className="w-2.5 h-2.5" /> {t("طول")}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                                    <Hash className="w-2.5 h-2.5" /> {t("عدد")}
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 font-medium text-slate-800">
                                <div>{td(item.description)}</div>
                                <span className="text-[10px] text-slate-400 block mt-0.5">
                                  {td(item.category)}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-slate-600">{item.location}</td>
                              <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                                {td(item.formula) || "-"}
                              </td>
                              <td className="py-2 px-3 text-center font-mono text-rose-600">
                                {item.deduction || 0}
                              </td>
                              <td className="py-2 px-3 text-center font-mono font-bold text-slate-900 bg-slate-50/50">
                                {item.quantity}
                              </td>
                              <td className="py-2 px-3 text-center text-slate-600">
                                {td(item.unit)}
                              </td>
                              <td className="py-2 px-3 text-center font-mono">
                                <input
                                  type="number"
                                  value={item.unitPrice || 0}
                                  onChange={(e) =>
                                    onUpdateItem({
                                      ...item,
                                      unitPrice: Math.max(0, Number(e.target.value) || 0),
                                      totalPrice: item.quantity * Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-16 text-center px-1 py-0.5 border border-slate-200 rounded font-mono text-xs focus:outline-none focus:border-amber-500"
                                />
                              </td>
                              <td className="py-2 px-3 text-center font-mono font-bold text-slate-900 bg-amber-50/20">
                                {itemTotal.toLocaleString("en-US", { maximumFractionDigits: 1 })}
                              </td>
                              <td className="py-2 px-3 text-[11px] text-slate-500">
                                {item.extractionSource === "cad_geometry" && (
                                  <span className="block text-[10px] text-blue-700 font-semibold mb-0.5">
                                    CAD: {item.sourceDetails?.layer || "Geometry"}
                                  </span>
                                )}
                                <span>{td(item.notes) || "-"}</span>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-800">
                        <td colSpan={10} className="py-2.5 px-4 text-end">
                          {t("إجمالي لوحة {0}:", [sheet.code])}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-amber-900">
                          {sheetTotal.toLocaleString("en-US", { maximumFractionDigits: 1 })}{" "}
                          <span className="text-[10px] font-normal">{td(metadata.currencySymbol)}</span>
                        </td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* MODE 2: Consolidated by trade with sheet origin tags */
        <div className="space-y-6">
          {Object.entries(categoriesMap).map(([category, catItems]) => {
            const catTotal = catItems.reduce(
              (sum, item) => sum + item.quantity * (item.unitPrice || 0),
              0
            );

            return (
              <div
                key={category}
                className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden"
              >
                <div className="border-b border-slate-300 text-slate-900 px-5 py-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                    <h3 className="text-sm font-extrabold text-slate-900">{td(category)}</h3>
                    <span className="text-xs text-slate-400 font-mono">
                      {t("({0} بنود)", [catItems.length])}
                    </span>
                  </div>

                  <div className="font-mono text-xs text-amber-400 font-bold">
                    {t("المجموع: {0}{1} {2}", [catTotal.toLocaleString("en-US", { maximumFractionDigits: 1 }), " ", td(metadata.currencySymbol)])}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                        <th className="py-2.5 px-3 w-10 text-center">#</th>
                        <th className="py-2.5 px-3 w-20">{t("كود البند")}</th>
                        <th className="py-2.5 px-3 w-24 text-center">{t("المخطط المصدري")}</th>
                        <th className="py-2.5 px-2 text-center w-24">{t("نوع القياس")}</th>
                        <th className="py-2.5 px-3 min-w-[220px]">{t("الوصف الهندسي والمواصفات")}</th>
                        <th className="py-2.5 px-3 min-w-[120px]">{t("الموقع / المحاور")}</th>
                        <th className="py-2.5 px-3 text-center font-bold text-slate-900">{t("الكمية الصافية")}</th>
                        <th className="py-2.5 px-3 text-center">{t("الوحدة")}</th>
                        <th className="py-2.5 px-3 text-center">{t("سعر الوحدة")}</th>
                        <th className="py-2.5 px-3 text-center font-bold text-slate-900">{t("الإجمالي ({0})", [td(metadata.currencySymbol)])}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {catItems.map((item, idx) => {
                        const parentSheet = sheets.find((s) => s.id === item.sheetId);
                        const itemTotal = item.quantity * (item.unitPrice || 0);

                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 text-center text-slate-400 font-mono">
                              {idx + 1}
                            </td>
                            <td className="py-2 px-3 font-mono font-bold text-slate-700">
                              {item.itemCode}
                            </td>
                            <td className="py-2 px-3 text-center">
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[10px] font-bold border border-slate-200">
                                {parentSheet?.code || item.sheetCode || "-"}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-center">
                              {item.dimensionType === "volume" || item.unit === "م³" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 text-[10px] font-semibold">
                                  <Box className="w-2.5 h-2.5" /> {t("حجم")}
                                </span>
                              ) : item.dimensionType === "area" || item.unit === "م²" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold">
                                  <Square className="w-2.5 h-2.5" /> {t("مساحة")}
                                </span>
                              ) : item.dimensionType === "linear" || item.unit === "م.ط" ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                                  <Ruler className="w-2.5 h-2.5" /> {t("طول")}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                                  <Hash className="w-2.5 h-2.5" /> {t("عدد")}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-800">
                              <div>{td(item.description)}</div>
                              {item.extractionSource === "cad_geometry" && (
                                <span className="text-[10px] text-blue-700 font-mono">
                                  CAD Layer: {item.sourceDetails?.layer || "Geometry"}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-600">{item.location}</td>
                            <td className="py-2 px-3 text-center font-mono font-bold text-slate-900">
                              {item.quantity}
                            </td>
                            <td className="py-2 px-3 text-center text-slate-600">{td(item.unit)}</td>
                            <td className="py-2 px-3 text-center font-mono">
                              <input
                                type="number"
                                value={item.unitPrice || 0}
                                onChange={(e) =>
                                  onUpdateItem({
                                    ...item,
                                    unitPrice: Math.max(0, Number(e.target.value) || 0),
                                    totalPrice: item.quantity * Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                className="w-16 text-center px-1 py-0.5 border border-slate-200 rounded font-mono text-xs focus:outline-none"
                              />
                            </td>
                            <td className="py-2 px-3 text-center font-mono font-bold text-slate-900 bg-amber-50/20">
                              {itemTotal.toLocaleString("en-US", { maximumFractionDigits: 1 })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Engineering Signatures Block (Standard in official engineering BOQs) */}
      <div className="hidden sm:block print:block bg-white rounded-xl border border-slate-200 p-6 print:border-t-2 print:border-slate-800 print:mt-8">
        <div className="text-xs font-bold text-slate-800 mb-6 border-b border-slate-100 pb-2">
          {t("اعتمادات وتواقيع جدول الكميات الهندسي:")}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-8 text-center text-xs text-slate-600">
          <div className="space-y-4">
            <div className="font-semibold text-slate-800">{t("مهندس حصر الكميات والمكتب الفني")}</div>
            <div className="h-16 border-b border-dashed border-slate-300 flex items-center justify-center text-slate-400 italic">
              {t("التوقيع والختم")}
            </div>
            <div>{t("التاريخ: {0}", [metadata.date])}</div>
          </div>

          <div className="space-y-4">
            <div className="font-semibold text-slate-800">{t("مدير المشروع - المقاول العام")}</div>
            <div className="h-16 border-b border-dashed border-slate-300 flex items-center justify-center text-slate-400 italic">
              {t("التوقيع والختم")}
            </div>
            <div>{t("الاعتماد: {0}", [metadata.contractorName])}</div>
          </div>

          <div className="space-y-4">
            <div className="font-semibold text-slate-800">{t("المهندس الاستشاري المشرف")}</div>
            <div className="h-16 border-b border-dashed border-slate-300 flex items-center justify-center text-slate-400 italic">
              {t("التوقيع والختم المعتمد")}
            </div>
            <div>{t("المكتب: {0}", [metadata.consultantName])}</div>
          </div>
        </div>
      </div>
    </div>
  );
};
