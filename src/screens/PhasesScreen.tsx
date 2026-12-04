import React, { useState } from "react";
import { Plus, Pencil, Trash2, ChevronUp, ChevronDown, TrendingUp, ListPlus, CalendarDays } from "lucide-react";
import { ProjectContract, ProjectMetadata, ProjectPhase } from "../types";
import {
  contractEnd, contractMoney, makePhase, movePhase, overallProgress, phaseState, PHASE_STATE_LABEL, PhaseState,
  recordProgress, removeUpdate, suggestedPhases, today, totalWeight,
} from "../utils/projectExecution";
import { BottomSheet, SubScreenHeader } from "../components/BottomSheet";
import { t, td, isEn } from "../i18n";

interface Props {
  metadata: ProjectMetadata;
  phases?: ProjectPhase[];
  contract?: ProjectContract;
  onChange: (update: (phases: ProjectPhase[]) => ProjectPhase[]) => void;
  onBack: () => void;
  onContract: () => void;
}

const TONE: Record<PhaseState, string> = {
  not_started: "border-slate-300 text-slate-600 bg-white",
  active: "border-sky-300 text-sky-800 bg-sky-50",
  late: "border-rose-300 text-rose-800 bg-rose-50",
  done: "border-teal-300 text-teal-800 bg-teal-50",
};
const BAR: Record<PhaseState, string> = { not_started: "bg-slate-300", active: "bg-sky-500", late: "bg-rose-500", done: "bg-teal-600" };
const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const dateAr = (iso?: string) => {
  if (!iso) return "";
  try { return new Date(`${iso}T00:00:00`).toLocaleDateString(isEn() ? "en-GB" : "ar-SA-u-nu-latn-ca-gregory", { day: "numeric", month: "short", year: "numeric" }); } catch { return iso; }
};

const Bar: React.FC<{ value: number; tone: string; big?: boolean }> = ({ value, tone, big }) => (
  <div className={`w-full overflow-hidden rounded-full bg-slate-200 ${big ? "h-3" : "h-2"}`} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
    <div className={`h-full rounded-full ${tone} transition-[width] duration-300`} style={{ width: `${Math.min(100, value)}%` }} />
  </div>
);

/** Execution phases: overall progress, each phase with its weight, dates and the log of recorded progress. */
export const PhasesScreen: React.FC<Props> = ({ metadata, phases = [], contract, onChange, onBack, onContract }) => {
  const [editing, setEditing] = useState<ProjectPhase | "new" | null>(null);
  const [recording, setRecording] = useState<ProjectPhase | null>(null);
  const [deleting, setDeleting] = useState<ProjectPhase | null>(null);
  const [openLog, setOpenLog] = useState<string>("");

  const progress = overallProgress(phases);
  const tw = totalWeight(phases);
  const m = contractMoney(contract, progress);
  const end = contractEnd(contract);
  const done = phases.filter((p) => p.progress >= 100).length;
  const late = phases.filter((p) => phaseState(p) === "late").length;
  const update = (id: string, fn: (p: ProjectPhase) => ProjectPhase) => onChange((list) => list.map((p) => (p.id === id ? fn(p) : p)));

  return (
    <div className="flex flex-col gap-4">
      <SubScreenHeader title={t("مراحل التنفيذ")} projectName={metadata.projectName} onBack={onBack}
        sub={phases.length ? t("{0} مرحلة · {1} مكتملة{2}", [phases.length, done, late ? t(" · {0} متأخرة", [late]) : ""]) : t("قسّم المشروع إلى مراحل وسجّل الإنجاز في كل مرحلة")}
        action={phases.length > 0 && (
          <button onClick={() => setEditing("new")} className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-[13px] font-bold text-slate-800">
            <Plus className="h-4 w-4" /> {t("مرحلة")}
          </button>
        )} />

      {phases.length === 0 ? (
        <section className="card p-5 text-center">
          <TrendingUp className="mx-auto h-8 w-8 text-teal-600" />
          <h2 className="mt-2 text-lg font-extrabold text-slate-900">{t("لا مراحل بعد")}</h2>
          <p className="mt-1 text-[13px] font-semibold leading-6 text-slate-500">{t("ابدأ بمراحل مقترحة لمشروع مبنى (تعدّلها كما تريد)، أو أضف مراحلك بنفسك.")}</p>
          <button onClick={() => onChange(() => suggestedPhases())} className="qto-cta mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm">
            <ListPlus className="h-5 w-5" /> {t("ابدأ بالمراحل المقترحة")}
          </button>
          <button onClick={() => setEditing("new")} className="mt-2 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 text-sm font-bold text-slate-800">
            <Plus className="h-4 w-4" /> {t("أضف مرحلة")}
          </button>
        </section>
      ) : (
        <>
          <section className="card p-4">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[13px] font-bold text-slate-500">{t("الإنجاز الكلي للمشروع")}</span>
              <span className="font-mono text-[30px] font-extrabold leading-none text-slate-900">{progress}%</span>
            </div>
            <div className="mt-3"><Bar value={progress} tone="bg-teal-600" big /></div>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] font-semibold text-slate-600">
              {m.value > 0 && <span>{t("قيمة المنجز {0} من {1} {2}", [money(m.done), money(m.value), td(metadata.currencySymbol)])}</span>}
              {end && <span>{t("نهاية العقد {0}", [dateAr(end)])}</span>}
              {!contract?.value && <button onClick={onContract} className="font-bold text-teal-700">{t("أدخل قيمة العقد لحساب قيمة المنجز")}</button>}
            </div>
            {Math.abs(tw - 100) > 0.05 && (
              <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] font-semibold leading-6 text-amber-900">
                {t("مجموع أوزان المراحل {0}% وليس 100%. النسبة الكلية تُحسب بنسبة كل وزن إلى المجموع.", [tw])}
              </p>
            )}
          </section>

          <ol className="flex flex-col gap-3">
            {phases.map((p, i) => {
              const st = phaseState(p);
              const log = [...p.updates].reverse();
              const shown = openLog === p.id ? log : log.slice(0, 2);
              return (
                <li key={p.id} className="card p-4">
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-100 text-[12px] font-extrabold text-slate-700">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-[15px] font-extrabold text-slate-900">{p.name}</h3>
                        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${TONE[st]}`}>{PHASE_STATE_LABEL[st]}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-[12px] font-semibold text-slate-500">
                        <span>{t("الوزن {0}%", [p.weight])}</span>
                        {(p.plannedStart || p.plannedEnd) && (
                          <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{dateAr(p.plannedStart) || "—"} ← {dateAr(p.plannedEnd) || "—"}</span>
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-[18px] font-extrabold text-slate-900">{p.progress}%</span>
                  </div>
                  <div className="mt-3"><Bar value={p.progress} tone={BAR[st]} /></div>

                  {shown.length > 0 && (
                    <ul className="mt-3 flex flex-col gap-1.5 border-s-2 border-slate-200 ps-3">
                      {shown.map((u) => (
                        <li key={u.id} className="flex items-start gap-2 text-[12.5px]">
                          <span className="shrink-0 font-semibold text-slate-500">{dateAr(u.date)}</span>
                          <span className="shrink-0 font-mono font-bold text-slate-800">{u.progress}%</span>
                          <span className="min-w-0 flex-1 font-semibold text-slate-700">{u.note || "—"}</span>
                          <button onClick={() => update(p.id, (x) => removeUpdate(x, u.id))} aria-label={t("حذف هذا التسجيل")} className="shrink-0 text-slate-400 hover:text-rose-700"><Trash2 className="h-3.5 w-3.5" /></button>
                        </li>
                      ))}
                      {log.length > 2 && (
                        <button onClick={() => setOpenLog(openLog === p.id ? "" : p.id)} className="self-start text-[12px] font-bold text-teal-700">
                          {openLog === p.id ? t("إخفاء السجل") : t("السجل كاملاً ({0})", [log.length])}
                        </button>
                      )}
                    </ul>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-1 border-t border-slate-200 pt-2">
                    <button onClick={() => setRecording(p)} className="qto-cta flex h-9 items-center gap-1.5 rounded-lg px-3 text-[12.5px]">
                      <TrendingUp className="h-4 w-4" /> {t("تسجيل إنجاز")}
                    </button>
                    <button onClick={() => setEditing(p)} aria-label={t("تعديل {0}", [p.name])} className="flex h-9 items-center gap-1 rounded-lg px-2 text-[12.5px] font-bold text-slate-600 hover:bg-slate-100">
                      <Pencil className="h-4 w-4" /> {t("تعديل")}
                    </button>
                    <span className="ms-auto flex items-center">
                      <button onClick={() => onChange((l) => movePhase(l, p.id, -1))} disabled={i === 0} aria-label={t("تقديم المرحلة")} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30"><ChevronUp className="h-4 w-4" /></button>
                      <button onClick={() => onChange((l) => movePhase(l, p.id, 1))} disabled={i === phases.length - 1} aria-label={t("تأخير المرحلة")} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-30"><ChevronDown className="h-4 w-4" /></button>
                      <button onClick={() => setDeleting(p)} aria-label={t("حذف {0}", [p.name])} className="grid h-9 w-9 place-items-center rounded-lg text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
          <button onClick={() => setEditing("new")} className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 text-sm font-bold text-slate-700">
            <Plus className="h-4 w-4" /> {t("أضف مرحلة")}
          </button>
        </>
      )}

      {editing && (
        <PhaseForm phase={editing === "new" ? null : editing} remaining={Math.max(0, 100 - tw)} onCancel={() => setEditing(null)}
          onSave={(v) => {
            if (editing === "new") onChange((l) => [...l, { ...makePhase(v.name, v.weight), plannedStart: v.plannedStart, plannedEnd: v.plannedEnd }]);
            else update(editing.id, (p) => ({ ...p, name: v.name.trim() || p.name, weight: v.weight, plannedStart: v.plannedStart, plannedEnd: v.plannedEnd }));
            setEditing(null);
          }} />
      )}
      {recording && (
        <ProgressForm phase={recording} onCancel={() => setRecording(null)}
          onSave={(progress, note, date) => { update(recording.id, (p) => recordProgress(p, progress, note, date)); setRecording(null); }} />
      )}
      {deleting && (
        <BottomSheet label={t("حذف المرحلة")} onClose={() => setDeleting(null)}>
          <p className="text-[13.5px] font-semibold leading-6 text-slate-700">
            {t("تُحذف مرحلة «{0}» مع {1} تسجيل إنجاز. لا يمكن التراجع.", [deleting.name, deleting.updates.length])}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button onClick={() => { onChange((l) => l.filter((x) => x.id !== deleting.id)); setDeleting(null); }} className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-rose-600 text-sm font-bold text-white"><Trash2 className="h-4 w-4" /> {t("حذف المرحلة")}</button>
            <button onClick={() => setDeleting(null)} autoFocus className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">{t("إلغاء")}</button>
          </div>
        </BottomSheet>
      )}
    </div>
  );
};

const field = "mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900";
const lbl = "block text-xs font-bold text-slate-600";

const PhaseForm: React.FC<{
  phase: ProjectPhase | null;
  remaining: number;
  onCancel: () => void;
  onSave: (v: { name: string; weight: number; plannedStart?: string; plannedEnd?: string }) => void;
}> = ({ phase, remaining, onCancel, onSave }) => {
  const [name, setName] = useState(phase?.name ?? "");
  const [weight, setWeight] = useState(String(phase?.weight ?? remaining));
  const [start, setStart] = useState(phase?.plannedStart ?? "");
  const [end, setEnd] = useState(phase?.plannedEnd ?? "");
  const w = Number(weight);
  const badDates = !!start && !!end && end < start;
  const ok = name.trim().length > 0 && Number.isFinite(w) && w >= 0 && w <= 100 && !badDates;
  return (
    <BottomSheet label={phase ? t("تعديل المرحلة") : t("مرحلة جديدة")} onClose={onCancel}>
      <form className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) onSave({ name, weight: Math.round(w * 10) / 10, plannedStart: start || undefined, plannedEnd: end || undefined }); }}>
        <label className={`${lbl} col-span-2`}>{t("اسم المرحلة")}
          <input autoFocus className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("مثال: أعمال اللياسة")} />
        </label>
        <label className={`${lbl} col-span-2`}>{t("الوزن من المشروع %")}
          <input type="number" inputMode="decimal" min={0} max={100} className={field} value={weight} onChange={(e) => setWeight(e.target.value)} />
        </label>
        <label className={lbl}>{t("بداية مخطّطة")}
          <input type="date" className={field} value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className={lbl}>{t("نهاية مخطّطة")}
          <input type="date" className={field} value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        {badDates && <p className="col-span-2 text-[12.5px] font-bold text-rose-700">{t("النهاية قبل البداية.")}</p>}
        <button type="submit" disabled={!ok} className="qto-cta h-11 rounded-xl text-sm disabled:opacity-60">{phase ? t("حفظ") : t("إضافة المرحلة")}</button>
        <button type="button" onClick={onCancel} className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">{t("إلغاء")}</button>
      </form>
    </BottomSheet>
  );
};

const ProgressForm: React.FC<{ phase: ProjectPhase; onCancel: () => void; onSave: (progress: number, note: string, date: string) => void }> = ({ phase, onCancel, onSave }) => {
  const [value, setValue] = useState(phase.progress);
  const [note, setNote] = useState("");
  const [date, setDate] = useState(today());
  return (
    <BottomSheet label={t("تسجيل إنجاز: {0}", [phase.name])} onClose={onCancel}>
      <form onSubmit={(e) => { e.preventDefault(); onSave(value, note, date); }}>
        <div className="flex items-baseline justify-between">
          <span className={lbl}>{t("نسبة إنجاز المرحلة الآن")}</span>
          <span className="font-mono text-[26px] font-extrabold text-slate-900">{value}%</span>
        </div>
        <input type="range" min={0} max={100} step={5} value={value} onChange={(e) => setValue(Number(e.target.value))}
          className="mt-2 w-full accent-teal-600" aria-label={t("نسبة الإنجاز")} />
        <div className="mt-2 grid grid-cols-5 gap-1.5">
          {[25, 50, 75, 90, 100].map((v) => (
            <button key={v} type="button" onClick={() => setValue(v)}
              className={`h-9 rounded-lg border text-[12.5px] font-bold ${value === v ? "border-teal-600 bg-teal-50 text-teal-800" : "border-slate-300 text-slate-700"}`}>{v}%</button>
          ))}
        </div>
        <p className="mt-1 text-[12px] font-semibold text-slate-500">{t("كانت {0}%.", [phase.progress])}</p>
        <label className={`${lbl} mt-3`}>{t("ما الذي أُنجز؟")}
          <textarea rows={2} className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("مثال: صب سقف الدور الأرضي")} />
        </label>
        <label className={`${lbl} mt-3`}>{t("التاريخ")}
          <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="submit" className="qto-cta h-11 rounded-xl text-sm">{t("حفظ الإنجاز")}</button>
          <button type="button" onClick={onCancel} className="h-11 rounded-xl border border-slate-300 text-sm font-bold text-slate-700">{t("إلغاء")}</button>
        </div>
      </form>
    </BottomSheet>
  );
};
