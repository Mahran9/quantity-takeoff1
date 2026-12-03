import { PhaseUpdate, ProjectContract, ProjectFileRef, ProjectPhase, SavedTable } from "../types";
import { t, t as tr } from "../i18n";

/* Contract and execution phases of a project: pure logic, used by the screens, storage and tests. */

export const today = () => new Date().toISOString().slice(0, 10);
const clampPct = (n: unknown) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v * 10) / 10)) : 0;
};
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** A typical building contract, in execution order. Weights add up to 100; every name and weight can be changed. */
export const SUGGESTED_PHASES: [string, number][] = [
  [t("استلام الموقع والتجهيز"), 5],
  [t("الأعمال الإنشائية (الهيكل)"), 35],
  [t("أعمال المباني واللياسة"), 15],
  [t("الأعمال الكهربائية والميكانيكية"), 20],
  [t("أعمال التشطيبات"), 20],
  [t("الاختبارات والتسليم"), 5],
];

export function makePhase(name: string, weight = 0): ProjectPhase {
  return { id: newId("ph"), name: name.trim() || t("مرحلة جديدة"), weight: clampPct(weight), progress: 0, updates: [] };
}

export function suggestedPhases(): ProjectPhase[] {
  return SUGGESTED_PHASES.map(([n, w]) => makePhase(n, w));
}

export function totalWeight(phases: ProjectPhase[]): number {
  return Math.round(phases.reduce((s, p) => s + p.weight, 0) * 10) / 10;
}

/** Whole-project progress: each phase counts by its weight. Weights need not add up to 100 (they are scaled);
 *  with no weights at all every phase counts the same. */
export function overallProgress(phases: ProjectPhase[]): number {
  if (!phases.length) return 0;
  const tw = phases.reduce((s, p) => s + p.weight, 0);
  const v = tw > 0 ? phases.reduce((s, p) => s + p.weight * p.progress, 0) / tw : phases.reduce((s, p) => s + p.progress, 0) / phases.length;
  return Math.round(v * 10) / 10;
}

export type PhaseState = "not_started" | "active" | "late" | "done";
export const PHASE_STATE_LABEL: Record<PhaseState, string> = { not_started: t("لم تبدأ"), active: t("جارية"), late: t("متأخرة"), done: t("مكتملة") };

export function phaseState(p: ProjectPhase, on = today()): PhaseState {
  if (p.progress >= 100) return "done";
  if (p.plannedEnd && on > p.plannedEnd) return "late";
  return p.progress > 0 ? "active" : "not_started";
}

/** Records progress on a phase: the update is kept in its log (newest last) and becomes its current progress. */
export function recordProgress(p: ProjectPhase, progress: number, note: string, date = today()): ProjectPhase {
  const u: PhaseUpdate = { id: newId("up"), date: isDate(date) ? date : today(), progress: clampPct(progress), note: note.trim() };
  const updates = [...p.updates, u].sort((a, b) => a.date.localeCompare(b.date));
  // The latest dated update sets the progress, so a late entry for an earlier day does not undo newer work.
  return { ...p, updates, progress: updates[updates.length - 1].progress };
}

export function removeUpdate(p: ProjectPhase, updateId: string): ProjectPhase {
  const updates = p.updates.filter((u) => u.id !== updateId);
  return { ...p, updates, progress: updates.length ? updates[updates.length - 1].progress : 0 };
}

export function movePhase(phases: ProjectPhase[], id: string, dir: -1 | 1): ProjectPhase[] {
  const i = phases.findIndex((p) => p.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= phases.length) return phases;
  const out = [...phases];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** End date of the contract from its start and duration, or undefined. */
export function contractEnd(c?: ProjectContract): string | undefined {
  if (!c?.startDate || !isDate(c.startDate) || !(Number(c.durationDays) > 0)) return undefined;
  const d = new Date(`${c.startDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(c.durationDays));
  return d.toISOString().slice(0, 10);
}

/** Money side of the progress: value of the work done, the advance, and the retention held on it. */
export function contractMoney(c: ProjectContract | undefined, progress: number) {
  const value = Number(c?.value) > 0 ? Number(c!.value) : 0;
  const done = (value * progress) / 100;
  const retention = (done * (Number(c?.retentionPercent) || 0)) / 100;
  return { value, done, remaining: value - done, advance: (value * (Number(c?.advancePercent) || 0)) / 100, retention };
}

/* ------------------------------------------------------------------ */
/* Validation of stored / imported data                                */
/* ------------------------------------------------------------------ */

const num = (v: unknown, min = 0) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? undefined : Math.max(min, Number(v)));
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);

export function normalizeFileRef(f: any): ProjectFileRef | null {
  if (!f || typeof f.id !== "string" || !f.id) return null;
  return {
    id: f.id,
    name: String(f.name || t("ملف")),
    type: String(f.type || "application/octet-stream"),
    size: Math.max(0, Number(f.size) || 0),
    addedAt: String(f.addedAt || new Date().toISOString()),
  };
}

export function normalizeContract(raw: any): ProjectContract | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const c: ProjectContract = { files: Array.isArray(raw.files) ? raw.files.map(normalizeFileRef).filter(Boolean) as ProjectFileRef[] : [] };
  if (str(raw.number)) c.number = String(raw.number);
  if (isDate(raw.signedDate)) c.signedDate = raw.signedDate;
  if (isDate(raw.startDate)) c.startDate = raw.startDate;
  const dur = num(raw.durationDays);
  if (dur !== undefined) c.durationDays = Math.round(dur);
  const value = num(raw.value);
  if (value !== undefined) c.value = value;
  const adv = num(raw.advancePercent);
  if (adv !== undefined) c.advancePercent = Math.min(100, adv);
  const ret = num(raw.retentionPercent);
  if (ret !== undefined) c.retentionPercent = Math.min(100, ret);
  if (str(raw.notes)) c.notes = String(raw.notes);
  return c;
}

export function normalizePhases(raw: any): ProjectPhase[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((p) => p && typeof p.id === "string")
    .map((p): ProjectPhase => {
      const updates: PhaseUpdate[] = (Array.isArray(p.updates) ? p.updates : [])
        .filter((u: any) => u && typeof u.id === "string")
        .map((u: any) => ({ id: u.id, date: isDate(u.date) ? u.date : today(), progress: clampPct(u.progress), note: String(u.note ?? "") }))
        .sort((a: PhaseUpdate, b: PhaseUpdate) => a.date.localeCompare(b.date));
      return {
        id: p.id,
        name: String(p.name || t("مرحلة")),
        weight: clampPct(p.weight),
        progress: clampPct(p.progress),
        ...(isDate(p.plannedStart) ? { plannedStart: p.plannedStart } : {}),
        ...(isDate(p.plannedEnd) ? { plannedEnd: p.plannedEnd } : {}),
        updates,
      };
    });
}

export const fmtSize = (b: number) => (b >= 1048576 ? tr("{0} م.ب", [(b / 1048576).toFixed(1)]) : tr("{0} ك.ب", [Math.max(1, Math.round(b / 1024))]));

export function normalizeTables(raw: any): SavedTable[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((t): SavedTable[] => {
    const f = normalizeFileRef(t);
    if (!f) return [];
    return [{ ...f, items: Math.max(0, Math.round(Number(t.items) || 0)), total: Math.max(0, Number(t.total) || 0), scope: t.scope === "selection" ? "selection" : "all" }];
  });
}

/** Every file a project keeps in storage (contract files and saved quantity tables). */
export function projectFileIds(p: { contract?: ProjectContract; tables?: SavedTable[] }): string[] {
  return [...(p.contract?.files ?? []), ...(p.tables ?? [])].map((f) => f.id);
}
