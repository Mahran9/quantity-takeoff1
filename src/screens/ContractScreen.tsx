import React, { useRef, useState } from "react";
import { FileText, Paperclip, Trash2, ExternalLink, Loader2, Wand2 } from "lucide-react";
import { ProjectContract, ProjectFileRef, ProjectMetadata, ProjectPhase } from "../types";
import { contractEnd, contractMoney, fmtSize, overallProgress } from "../utils/projectExecution";
import { deleteProjectFile, loadProjectFile, saveProjectFile } from "../utils/projectStorage";
import { saveBlob } from "../utils/saveFile";
import { BottomSheet, SubScreenHeader } from "../components/BottomSheet";
import { t, td, isEn } from "../i18n";

interface Props {
  projectId: string;
  metadata: ProjectMetadata;
  contract?: ProjectContract;
  phases?: ProjectPhase[];
  /** Approved quotation total before VAT, offered as the contract value. */
  quotationSubtotal: number;
  /** Functional update: file saves finish later than typing, so each change applies to the latest contract. */
  onChange: (update: (c: ProjectContract) => ProjectContract) => void;
  onBack: () => void;
  onPhases: () => void;
}

const MAX_FILE = 25 * 1024 * 1024;
const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const dateAr = (iso?: string) => {
  if (!iso) return "";
  try { return new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(isEn() ? "en-GB" : "ar-SA-u-nu-latn-ca-gregory", { day: "numeric", month: "long", year: "numeric" }); } catch { return iso; }
};

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

/** The project's contract: its terms, and the signed copy and annexes kept on this device. */
export const ContractScreen: React.FC<Props> = ({ projectId, metadata, contract, phases, quotationSubtotal, onChange, onBack, onPhases }) => {
  const c: ProjectContract = contract ?? { files: [] };
  const set = (patch: Partial<ProjectContract>) => onChange((prev) => ({ ...prev, ...patch }));
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [removing, setRemoving] = useState<ProjectFileRef | null>(null);

  const progress = overallProgress(phases ?? []);
  const m = contractMoney(c, progress);
  const end = contractEnd(c);
  const sym = td(metadata.currencySymbol);

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    setErr("");
    setBusy(true);
    const added: ProjectFileRef[] = [];
    try {
      for (const f of Array.from(list)) {
        if (f.size > MAX_FILE) { setErr(t("«{0}» أكبر من 25 م.ب. صغّره أو احفظه بدقة أقل.", [f.name])); continue; }
        const id = `fl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        await saveProjectFile(projectId, id, await readAsDataUrl(f));
        added.push({ id, name: f.name, type: f.type || "application/octet-stream", size: f.size, addedAt: new Date().toISOString() });
      }
    } catch {
      setErr(t("تعذر حفظ الملف على هذا الجهاز. قد تكون مساحة التخزين ممتلئة."));
    } finally {
      if (added.length) onChange((prev) => ({ ...prev, files: [...prev.files, ...added] }));
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const openFile = async (f: ProjectFileRef) => {
    setErr("");
    const url = await loadProjectFile(projectId, f.id).catch(() => null);
    if (!url) { setErr(t("لم يُعثر على «{0}» على هذا الجهاز.", [f.name])); return; }
    const blob = await dataUrlToBlob(url);
    const native = (globalThis as any).Capacitor?.isNativePlatform?.();
    if (!native && /^(application\/pdf|image\/)/.test(f.type)) {
      const href = URL.createObjectURL(blob);
      const w = window.open(href, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
      if (w) return;
    }
    void saveBlob(blob, f.name);
  };

  const removeFile = async (f: ProjectFileRef) => {
    onChange((prev) => ({ ...prev, files: prev.files.filter((x) => x.id !== f.id) }));
    setRemoving(null);
    await deleteProjectFile(projectId, f.id).catch(() => undefined);
  };

  const field = "mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900";
  const lbl = "block text-xs font-bold text-slate-600";
  const numVal = (v?: number) => (v === undefined ? "" : String(v));
  const numIn = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? undefined : Math.max(0, Number(v)));

  return (
    <div className="flex flex-col gap-4">
      <SubScreenHeader title={t("العقد")} projectName={metadata.projectName} onBack={onBack}
        sub={c.number ? t("عقد رقم {0}{1}", [c.number, c.signedDate ? t(" · وُقّع {0}", [dateAr(c.signedDate)]) : ""]) : t("بيانات العقد ونسخته الموقّعة، محفوظة داخل المشروع")} />

      <section className="card p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-extrabold text-slate-900">{t("ملفات العقد")}</h2>
          <span className="text-[12px] font-semibold text-slate-500">{t("{0} ملف", [c.files.length])}</span>
        </div>
        <input ref={fileInput} type="file" multiple accept="application/pdf,image/*,.doc,.docx,.xls,.xlsx" className="hidden" onChange={(e) => addFiles(e.target.files)} />
        {c.files.length > 0 && (
          <ul className="mb-3 flex flex-col divide-y divide-slate-200 rounded-xl border border-slate-200">
            {c.files.map((f) => (
              <li key={f.id} className="flex items-center gap-2 px-3 py-2.5">
                <FileText className="h-5 w-5 shrink-0 text-slate-400" />
                <button onClick={() => openFile(f)} className="min-w-0 flex-1 text-start">
                  <span className="block truncate text-[13.5px] font-bold text-slate-900">{f.name}</span>
                  <span className="block text-[11.5px] font-semibold text-slate-500">{t("{0} · أضيف {1}", [fmtSize(f.size), dateAr(f.addedAt.slice(0, 10))])}</span>
                </button>
                <button onClick={() => openFile(f)} aria-label={t("فتح {0}", [f.name])} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"><ExternalLink className="h-4 w-4" /></button>
                <button onClick={() => setRemoving(f)} aria-label={t("حذف {0}", [f.name])} className="grid h-9 w-9 place-items-center rounded-lg text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        )}
        <button onClick={() => fileInput.current?.click()} disabled={busy}
          className={`${c.files.length ? "border border-slate-300 text-slate-800" : "qto-cta"} flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-bold disabled:opacity-60`}>
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Paperclip className="h-5 w-5" />}
          {busy ? t("جارٍ الحفظ…") : c.files.length ? t("إرفاق ملف آخر") : t("إرفاق العقد الموقّع")}
        </button>
        <p className="mt-2 text-[12px] font-semibold leading-5 text-slate-500">{t("PDF أو صورة أو Word، حتى 25 م.ب للملف. يُحفظ على هذا الجهاز ويدخل في النسخة الاحتياطية للمشروع.")}</p>
        {err && <p role="alert" className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-[13px] font-bold text-rose-800">{err}</p>}
      </section>

      <section className="card p-4">
        <h2 className="mb-3 text-[15px] font-extrabold text-slate-900">{t("بيانات العقد")}</h2>
        <div className="grid grid-cols-2 gap-3">
          <label className={`${lbl} col-span-2`}>{t("رقم العقد")}
            <input className={`${field} font-mono`} dir="ltr" value={c.number ?? ""} onChange={(e) => set({ number: e.target.value || undefined })} />
          </label>
          <label className={lbl}>{t("تاريخ التوقيع")}
            <input type="date" className={field} value={c.signedDate ?? ""} onChange={(e) => set({ signedDate: e.target.value || undefined })} />
          </label>
          <label className={lbl}>{t("تاريخ البدء")}
            <input type="date" className={field} value={c.startDate ?? ""} onChange={(e) => set({ startDate: e.target.value || undefined })} />
          </label>
          <label className={lbl}>{t("مدة التنفيذ (يوم)")}
            <input type="number" inputMode="numeric" min={0} className={field} value={numVal(c.durationDays)} onChange={(e) => set({ durationDays: numIn(e.target.value) })} />
          </label>
          <div className={lbl}>{t("تاريخ الانتهاء")}
            <div className="mt-1 flex h-11 items-center rounded-xl bg-slate-50 px-3 text-sm font-bold text-slate-800">{end ? dateAr(end) : "—"}</div>
          </div>
          <label className={`${lbl} col-span-2`}>{t("قيمة العقد قبل الضريبة ({0})", [sym])}
            <input type="number" inputMode="decimal" min={0} className={`${field} font-mono`} dir="ltr" value={numVal(c.value)} onChange={(e) => set({ value: numIn(e.target.value) })} />
          </label>
          {quotationSubtotal > 0 && c.value !== quotationSubtotal && (
            <button onClick={() => set({ value: quotationSubtotal })} className="col-span-2 -mt-1 flex items-center gap-1.5 self-start text-[12.5px] font-bold text-teal-700">
              <Wand2 className="h-4 w-4" /> {t("استخدم إجمالي عرض السعر المعتمد: {0} {1}", [money(quotationSubtotal), sym])}
            </button>
          )}
          <label className={lbl}>{t("الدفعة المقدمة %")}
            <input type="number" inputMode="decimal" min={0} max={100} className={field} value={numVal(c.advancePercent)} onChange={(e) => set({ advancePercent: numIn(e.target.value) })} />
          </label>
          <label className={lbl}>{t("المحتجز (ضمان) %")}
            <input type="number" inputMode="decimal" min={0} max={100} className={field} value={numVal(c.retentionPercent)} onChange={(e) => set({ retentionPercent: numIn(e.target.value) })} />
          </label>
          <label className={`${lbl} col-span-2`}>{t("ملاحظات وشروط خاصة")}
            <textarea rows={3} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" value={c.notes ?? ""} onChange={(e) => set({ notes: e.target.value || undefined })} />
          </label>
        </div>
      </section>

      {m.value > 0 && (
        <section className="card p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-extrabold text-slate-900">{t("قيمة المنجز")}</h2>
            <button onClick={onPhases} className="text-[12.5px] font-bold text-teal-700">{t("مراحل التنفيذ ←")}</button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-center">
            {([
              [t("نسبة الإنجاز"), `${progress}%`],
              [t("قيمة المنجز"), `${money(m.done)} ${sym}`],
              [t("المتبقي"), `${money(m.remaining)} ${sym}`],
              [m.retention > 0 ? t("المحتجز على المنجز") : t("الدفعة المقدمة"), `${money(m.retention > 0 ? m.retention : m.advance)} ${sym}`],
            ] as const).map(([k, v]) => (
              <div key={k} className="rounded-xl bg-slate-50 px-2 py-2.5">
                <span className="block text-[11.5px] font-bold text-slate-500">{k}</span>
                <span className="block font-mono text-[15px] font-extrabold text-slate-900">{v}</span>
              </div>
            ))}
          </div>
          {!phases?.length && <p className="mt-2 text-[12px] font-semibold text-slate-500">{t("حدّد مراحل التنفيذ لتُحسب نسبة الإنجاز.")}</p>}
        </section>
      )}

      {removing && (
        <BottomSheet label={t("حذف ملف من العقد")} onClose={() => setRemoving(null)}>
          <p className="text-[13.5px] font-semibold leading-6 text-slate-700">{t("يُحذف «{0}» من هذا الجهاز ولا يمكن استرجاعه إلا من نسخة احتياطية.", [removing.name])}</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button onClick={() => removeFile(removing)} className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-sm font-bold text-white"><Trash2 className="h-4 w-4" /> {t("حذف الملف")}</button>
            <button onClick={() => setRemoving(null)} autoFocus className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">{t("إلغاء")}</button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
};
