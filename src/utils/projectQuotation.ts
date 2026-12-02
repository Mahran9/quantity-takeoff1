import { CompanyProfile, ProjectMetadata, ProjectQuotation } from "../types";
import { QuotationMeta } from "./quotation";
import { defaultQuotationMeta } from "./boqExporter";

/* A quotation's number, subject, validity, language and terms belong to its project: they are stored
   in ProjectRecord.quotation, and only where the person changed them, so untouched fields keep
   following the project (a new project code still gives a new default number). */

/** Defaults of this project, overlaid with what was saved in it. */
export function seedQuotation(metadata: ProjectMetadata, company: CompanyProfile, saved?: ProjectQuotation): { meta: QuotationMeta; terms: string } {
  const d = defaultQuotationMeta(metadata, company);
  const meta: QuotationMeta = {
    number: saved?.number ?? d.number,
    subject: saved?.subject ?? d.subject,
    validityDays: saved?.validityDays ?? d.validityDays,
    lang: saved?.lang ?? d.lang,
  };
  return { meta, terms: saved?.terms ?? (meta.lang === "en" ? company.termsTextEn : company.termsText) };
}

/** The part of the quotation that differs from the defaults, or undefined when nothing does. */
export function quotationChanges(metadata: ProjectMetadata, company: CompanyProfile, meta: QuotationMeta, terms: string): ProjectQuotation | undefined {
  const d = defaultQuotationMeta(metadata, company);
  const out: ProjectQuotation = {};
  if (meta.number !== d.number) out.number = meta.number;
  if (meta.subject !== d.subject) out.subject = meta.subject;
  if (meta.validityDays !== d.validityDays) out.validityDays = meta.validityDays;
  if (meta.lang !== d.lang) out.lang = meta.lang;
  if (terms !== (meta.lang === "en" ? company.termsTextEn : company.termsText)) out.terms = terms;
  return Object.keys(out).length ? out : undefined;
}
