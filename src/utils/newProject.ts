import { PROJECT_SCHEMA_VERSION, ProjectRecord } from "../types";
import { overallProgress } from "./projectExecution";
import { t } from "../i18n";
import { getSettings } from "./appSettings";

/** An empty project: the first thing it asks for is the drawing. Client, currency and tax are set later in its settings. */
export function newProjectRecord(existingCount: number, name = "", client = ""): ProjectRecord {
  const today = new Date().toISOString().split("T")[0];
  return {
    id: `prj-${Date.now()}`,
    metadata: {
      projectName: name.trim() || t("مشروع جديد"),
      projectCode: `PRJ-${new Date().getFullYear()}-${String(existingCount + 1).padStart(2, "0")}`,
      clientName: client.trim(),
      contractorName: "",
      consultantName: "",
      currency: getSettings().newCurrency as ProjectRecord["metadata"]["currency"],
      currencySymbol: getSettings().newCurrencySymbol, // stored in Arabic, shown through td()
      date: today,
      taxRate: getSettings().newTaxRate,
      notes: "",
    },
    sheets: [],
    takeoffItems: [],
    updatedAt: new Date().toISOString(),
    schemaVersion: PROJECT_SCHEMA_VERSION,
  };
}

export type ProjectState = "empty" | "to_read" | "review" | "pricing" | "done" | "executing" | "built";

/** Where a project stands, said in words on its card. */
export function projectState(p: ProjectRecord): { state: ProjectState; label: string; pending: number } {
  const sheets = p.sheets.filter((s) => s.fileName !== "لم يتم رفع ملف بعد");
  const live = p.takeoffItems.filter((i) => i.reviewStatus !== "rejected");
  const pending = live.filter((i) => !(i.reviewStatus === "approved" || i.isVerified)).length;
  // A project typed in or imported from a quotation has items but no drawing: it is not empty.
  if (!sheets.length && !live.length) return { state: "empty", label: t("بلا مخططات"), pending };
  if (!live.length) return { state: "to_read", label: t("جاهز للحصر"), pending };
  if (pending) return { state: "review", label: t("قيد المراجعة ({0})", [pending]), pending };
  if (live.some((i) => !(i.unitPrice > 0))) return { state: "pricing", label: t("بانتظار التسعير"), pending };
  // Priced and approved: from here the project is about execution, once its phases are set.
  if (p.phases?.length) {
    const pr = overallProgress(p.phases);
    return pr >= 100 ? { state: "built", label: t("تم التنفيذ"), pending } : { state: "executing", label: t("قيد التنفيذ"), pending };
  }
  return { state: "done", label: t("مكتمل"), pending };
}
