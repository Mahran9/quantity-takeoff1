/**
 * Audit trail for takeoff items: the current item lives in the project; every change is ALSO written here as an
 * event that is only ever appended (never updated or deleted). A correction is a new event, not an edit of an old one.
 *
 * Storage: IndexedDB database "qto_audit_db", object store "auditEvents", indexed by project+time and item+time.
 * Honest limits (shown in the UI): this log lives in this browser on this device. The person is a local, unverified
 * user; there is no server clock and no shared log between users. Official sign-off needs accounts and a server.
 */
import { ReviewStatus, TakeoffItem } from "../types";
import { t, td, isEn } from "../i18n";

export type AuditAction =
  | "item.created"
  | "items.extracted"
  | "quantity.updated"
  | "measurement.updated"
  | "price.updated"
  | "description.updated"
  | "item.updated"
  | "item.approved"
  | "item.rejected"
  | "item.status_changed"
  | "item.returned_to_review"
  | "item.deleted"
  | "item.restored";

/** The fields that make up a measurement: changing any of them makes it a new version of the quantity. */
export const MEASUREMENT_FIELDS = ["quantity", "unit", "count", "length", "width", "height", "deduction", "formula", "dimensionType"] as const;
const TRACKED = [...MEASUREMENT_FIELDS, "description", "category", "itemCode", "location", "unitPrice", "reviewStatus", "sheetId"] as const;
type Tracked = (typeof TRACKED)[number];

export interface AuditEvent {
  id: string;
  projectId: string;
  targetType: "takeoff_item";
  targetId: string;
  action: AuditAction;
  /** ISO time from this device's clock (there is no server). */
  at: string;
  actor: { kind: "local"; label: string };
  versionBefore?: number;
  versionAfter?: number;
  before?: Partial<Record<Tracked, unknown>>;
  after?: Partial<Record<Tracked, unknown>>;
  reason?: string;
  /** Where the number comes from: sheet, page, how it was read, what was read. */
  source?: { sheetId?: string; sheetCode?: string; page?: number; method?: string; evidence?: string; formula?: string; confidence?: string };
  /** Events written together (one auto takeoff, one bulk delete) share this id. */
  correlationId?: string;
}

export const LOCAL_ACTOR = { kind: "local" as const, label: t("مستخدم هذا الجهاز (غير موثّق)") };

const pick = (it: Partial<TakeoffItem> | undefined, keys: readonly Tracked[]) => {
  const o: Partial<Record<Tracked, unknown>> = {};
  if (it) for (const k of keys) if ((it as any)[k] !== undefined) o[k] = (it as any)[k];
  return o;
};
const same = (a: unknown, b: unknown) => (typeof a === "number" || typeof b === "number" ? Number(a || 0) === Number(b || 0) : (a ?? "") === (b ?? ""));
const isApproved = (it: Partial<TakeoffItem>) => it.reviewStatus === "approved" || Boolean(it.isVerified);
let seq = 0;
export const newEventId = () => `evt_${Date.now().toString(36)}_${(++seq).toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function sourceOf(it: Partial<TakeoffItem>): AuditEvent["source"] {
  return {
    sheetId: it.sheetId,
    sheetCode: it.sheetCode,
    page: (it as any).pdfPageNumber,
    method: it.extractionSource || "manual_input",
    evidence: it.sourceEvidence?.slice(0, 300),
    formula: it.formula,
    confidence: (it as any).confidence ?? (it.reviewFlags?.length ? "low" : undefined),
  };
}

/**
 * The rules applied to every edit, before it is saved:
 * - any change to a tracked field makes a new version of the item;
 * - changing the measurement, unit or description of an APPROVED item sends it back to «needs review»
 *   (an approval covers the version that was approved, not whatever the item becomes later).
 * Returns the item to save and the events describing the change (empty when nothing tracked changed).
 */
export function planItemEdit(
  projectId: string,
  before: TakeoffItem,
  after: TakeoffItem,
  opts: { reason?: string; at?: string; correlationId?: string } = {}
): { item: TakeoffItem; events: AuditEvent[] } {
  const at = opts.at || new Date().toISOString();
  const changed = TRACKED.filter((k) => !same((before as any)[k], (after as any)[k]));
  if (!changed.length) return { item: after, events: [] };
  const vBefore = before.version || 1;
  let item: TakeoffItem = { ...after, version: vBefore + 1 };
  const measurementChanged = changed.some((k) => (MEASUREMENT_FIELDS as readonly string[]).includes(k) || k === "description");
  const statusChangedByPerson = changed.includes("reviewStatus");
  const events: AuditEvent[] = [];
  const base = (action: AuditAction, keys: readonly Tracked[], reason = opts.reason): AuditEvent => ({
    id: newEventId(), projectId, targetType: "takeoff_item", targetId: before.id, action, at, actor: LOCAL_ACTOR,
    versionBefore: vBefore, versionAfter: vBefore + 1, before: pick(before, keys), after: pick(item, keys), reason,
    source: sourceOf(item), correlationId: opts.correlationId,
  });

  const content = changed.filter((k) => k !== "reviewStatus");
  if (content.length) {
    const action: AuditAction =
      content.every((k) => k === "quantity") ? "quantity.updated"
      : content.every((k) => k === "unitPrice") ? "price.updated"
      : content.every((k) => k === "description") ? "description.updated"
      : content.some((k) => (MEASUREMENT_FIELDS as readonly string[]).includes(k)) ? "measurement.updated"
      : "item.updated";
    events.push(base(action, content));
  }

  if (measurementChanged && isApproved(before) && !statusChangedByPerson) {
    item = { ...item, reviewStatus: "needs_review", isVerified: false };
    events.push(base("item.returned_to_review", ["reviewStatus"], t("تغيّر القياس أو الوصف بعد الاعتماد: الإصدار الجديد يحتاج اعتماداً من جديد")));
  } else if (statusChangedByPerson) {
    const st = item.reviewStatus as ReviewStatus;
    if (st === "approved") item = { ...item, isVerified: true, reviewedAt: at };
    else if (isApproved(before)) item = { ...item, isVerified: false };
    events.push(base(st === "approved" ? "item.approved" : st === "rejected" ? "item.rejected" : "item.status_changed", ["reviewStatus"]));
  }
  return { item, events };
}

export function createdEvent(projectId: string, it: TakeoffItem, action: "item.created" | "items.extracted" | "item.restored" = "item.created", correlationId?: string, at = new Date().toISOString()): AuditEvent {
  return {
    id: newEventId(), projectId, targetType: "takeoff_item", targetId: it.id, action, at, actor: LOCAL_ACTOR,
    versionAfter: it.version || 1, after: pick(it, TRACKED), source: sourceOf(it), correlationId,
  };
}

export function deletedEvent(projectId: string, it: TakeoffItem, reason?: string, correlationId?: string, at = new Date().toISOString()): AuditEvent {
  return {
    id: newEventId(), projectId, targetType: "takeoff_item", targetId: it.id, action: "item.deleted", at, actor: LOCAL_ACTOR,
    versionBefore: it.version || 1, before: pick(it, TRACKED), reason, source: sourceOf(it), correlationId,
  };
}

/* ------------------------------------------------------------------ */
/* Append-only store                                                   */
/* ------------------------------------------------------------------ */

const DB = "qto_audit_db";
const STORE = "auditEvents";
const memory: AuditEvent[] = []; // tests / browsers without IndexedDB
let dbp: Promise<IDBDatabase | null> | null = null;

function openAuditDb(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore(STORE, { keyPath: "id" });
      s.createIndex("by_project_time", ["projectId", "at"]);
      s.createIndex("by_target_time", ["targetId", "at"]);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  return dbp;
}

/** Appends events. `add` (never `put`): an existing event id is never overwritten. */
export async function appendAuditEvents(events: AuditEvent[]): Promise<void> {
  if (!events.length) return;
  const db = await openAuditDb();
  if (!db) { memory.push(...events); return; }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    const s = tx.objectStore(STORE);
    for (const e of events) s.add(e);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve(); // a duplicate id is refused, which is the point
    tx.onabort = () => resolve();
  });
}

async function byIndex(index: string, lower: unknown[], upper: unknown[]): Promise<AuditEvent[]> {
  const db = await openAuditDb();
  if (!db) return [];
  return new Promise((resolve) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).index(index).getAll(IDBKeyRange.bound(lower, upper));
    req.onsuccess = () => resolve(req.result as AuditEvent[]);
    req.onerror = () => resolve([]);
  });
}

/** Events of one item, oldest first. */
export async function listItemEvents(projectId: string, itemId: string): Promise<AuditEvent[]> {
  const db = await openAuditDb();
  const list = db ? await byIndex("by_target_time", [itemId, ""], [itemId, "￿"]) : memory.filter((e) => e.targetId === itemId);
  return list.filter((e) => e.projectId === projectId).sort((a, b) => a.at.localeCompare(b.at));
}

/** Every event of a project, oldest first (for backups). */
export async function listProjectEvents(projectId: string): Promise<AuditEvent[]> {
  const db = await openAuditDb();
  const list = db ? await byIndex("by_project_time", [projectId, ""], [projectId, "￿"]) : memory.filter((e) => e.projectId === projectId);
  return list.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Removes the history of a project the person deleted. The log stays append-only for a project that
 * exists; a deleted project's history has nothing left to explain and only takes space.
 */
export async function deleteProjectEvents(projectId: string): Promise<void> {
  const db = await openAuditDb();
  if (!db) {
    for (let i = memory.length - 1; i >= 0; i--) if (memory[i].projectId === projectId) memory.splice(i, 1);
    return;
  }
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const req = store.index("by_project_time").openKeyCursor(IDBKeyRange.bound([projectId, ""], [projectId, "￿"]));
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      store.delete(c.primaryKey);
      c.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

/* ------------------------------------------------------------------ */
/* Words for the history view                                          */
/* ------------------------------------------------------------------ */

export const ACTION_LABEL: Record<AuditAction, string> = {
  "item.created": t("إنشاء البند"),
  "items.extracted": t("قراءة آلية من المخطط"),
  "quantity.updated": t("تعديل الكمية"),
  "measurement.updated": t("تعديل القياس"),
  "price.updated": t("تعديل السعر"),
  "description.updated": t("تعديل الوصف"),
  "item.updated": t("تعديل البند"),
  "item.approved": t("اعتماد"),
  "item.rejected": t("رفض"),
  "item.status_changed": t("تغيير الحالة"),
  "item.returned_to_review": t("أُعيد للمراجعة"),
  "item.deleted": t("حذف"),
  "item.restored": t("استعادة"),
};

export const FIELD_LABEL: Record<string, string> = {
  quantity: t("الكمية"), unit: td("الوحدة"), count: t("العدد"), length: t("الطول"), width: t("العرض"), height: t("الارتفاع"), deduction: t("الخصم"),
  formula: t("المعادلة"), dimensionType: t("نوع القياس"), description: t("الوصف"), category: "التصنيف", itemCode: t("الرمز"), location: t("الموقع"),
  unitPrice: t("سعر الوحدة"), reviewStatus: t("الحالة"), sheetId: t("اللوحة"),
};

const STATUS_LABEL: Record<string, string> = { approved: t("معتمد"), rejected: t("مرفوض"), needs_review: t("يحتاج مراجعة"), extracted: t("مستخرج"), draft: t("مسودة"), reviewed: t("تمت مراجعته") };

/** "الكمية: 18.2 ← 17.6" lines for one event. */
export function describeChanges(e: AuditEvent): string[] {
  const keys = new Set([...Object.keys(e.before || {}), ...Object.keys(e.after || {})]);
  const show = (k: string, v: unknown) => (v === undefined || v === "" ? "—" : k === "reviewStatus" ? STATUS_LABEL[String(v)] || String(v) : k === "unit" || k === "category" ? td(String(v)) : String(v));
  if (e.action === "item.created" || e.action === "items.extracted" || e.action === "item.restored") {
    const a = e.after || {};
    return [`${a.quantity ?? "—"} ${td(String(a.unit ?? ""))}${a.formula ? ` — ${a.formula}` : ""}`.trim()];
  }
  if (e.action === "item.deleted") return [`${(e.before || {}).quantity ?? "—"} ${td(String((e.before || {}).unit ?? ""))}`.trim()];
  return [...keys].map((k) => `${FIELD_LABEL[k] || k}: ${show(k, (e.before || {})[k as Tracked])} ${isEn() ? "→" : "←"} ${show(k, (e.after || {})[k as Tracked])}`);
}

/**
 * Undo puts earlier item states back. That is a change too: it is logged as «item.restored» (or a deletion of an
 * item the undo removes), and the restored state gets a NEW version number so versions only ever go up.
 */
export function planUndo(projectId: string, current: TakeoffItem[], restored: TakeoffItem[], at = new Date().toISOString()): { items: TakeoffItem[]; events: AuditEvent[] } {
  const cur = new Map(current.map((i) => [i.id, i]));
  const keep = new Set(restored.map((i) => i.id));
  const corr = newEventId();
  const events: AuditEvent[] = [];
  const items = restored.map((r) => {
    const c = cur.get(r.id);
    if (!c) {
      events.push({ ...createdEvent(projectId, r, "item.restored", corr, at), reason: t("تراجع عن آخر تعديل") });
      return r;
    }
    const changed = TRACKED.filter((k) => !same((c as any)[k], (r as any)[k]));
    if (!changed.length) return r;
    const v = (c.version || 1) + 1;
    const item = { ...r, version: v };
    events.push({
      id: newEventId(), projectId, targetType: "takeoff_item", targetId: r.id, action: "item.restored", at, actor: LOCAL_ACTOR,
      versionBefore: c.version || 1, versionAfter: v, before: pick(c, changed), after: pick(item, changed), reason: t("تراجع عن آخر تعديل"),
      source: sourceOf(item), correlationId: corr,
    });
    return item;
  });
  for (const c of current) if (!keep.has(c.id)) events.push(deletedEvent(projectId, c, t("تراجع عن آخر تعديل"), corr, at));
  return { items, events };
}

/** Backups carry the project's log, so the history survives a cleared browser or a move to another device. */
export async function projectEventsForBackup(projectId: string): Promise<AuditEvent[]> {
  try { return await listProjectEvents(projectId); } catch { return []; }
}

/** On import the project gets a new id: its events are re-keyed to it (ids stay unique) and appended. */
export async function importAuditEvents(raw: unknown, newProjectId: string): Promise<number> {
  if (!Array.isArray(raw)) return 0;
  const ok = raw.filter((e: any) => e && typeof e.id === "string" && typeof e.targetId === "string" && typeof e.action === "string" && typeof e.at === "string");
  await appendAuditEvents(ok.map((e: any) => ({ ...e, id: `${e.id}@${newProjectId}`, projectId: newProjectId })));
  return ok.length;
}
