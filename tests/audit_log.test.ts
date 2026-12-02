/**
 * Audit trail rules (outside review, 2026-12-02): every change is an appended event with before/after;
 * an approved item that is changed returns to review as a new version; undo is logged too.
 */
import { strict as assert } from "node:assert";
import { appendAuditEvents, describeChanges, listItemEvents, listProjectEvents, planItemEdit, planUndo, createdEvent, importAuditEvents } from "../src/utils/auditLog";

const item = { id: "it1", sheetId: "s1", sheetCode: "PDF-01", itemCode: "1.01", description: "بلاط أرضيات", category: "x", dimensionType: "area", count: 1, length: 4, width: 4.55, height: 0, formula: "4 × 4.55", deduction: 0, quantity: 18.2, unit: "م²", unitPrice: 50, totalPrice: 910, location: "", notes: "", reviewStatus: "approved", isVerified: true, version: 2, extractionSource: "manual_input" } as any;

// 1) Quantity 18.2 → 17.6 on an approved item: both values kept, new version, back to review.
let plan = planItemEdit("P", item, { ...item, quantity: 17.6, width: 4.4, formula: "4 × 4.4" });
const q = plan.events.find((e) => e.action === "measurement.updated")!;
assert.ok(q, plan.events.map((e) => e.action).join());
assert.equal(q.before!.quantity, 18.2);
assert.equal(q.after!.quantity, 17.6);
assert.equal(q.versionBefore, 2);
assert.equal(q.versionAfter, 3);
assert.equal(plan.item.version, 3);
assert.equal(plan.item.reviewStatus, "needs_review", "a changed approved item is no longer approved");
assert.equal(plan.item.isVerified, false);
assert.ok(plan.events.some((e) => e.action === "item.returned_to_review" && e.reason));
assert.ok(describeChanges(q).some((t) => t.includes("18.2") && t.includes("17.6")));

// 2) A price change alone does not undo the approval (the quantity that was approved is unchanged).
plan = planItemEdit("P", item, { ...item, unitPrice: 55 });
assert.deepEqual(plan.events.map((e) => e.action), ["price.updated"]);
assert.equal(plan.item.reviewStatus, "approved");

// 3) Rejection is an event with its reason; approval sets isVerified.
plan = planItemEdit("P", { ...item, reviewStatus: "needs_review", isVerified: false }, { ...item, reviewStatus: "rejected", isVerified: false }, { reason: "مكرر مع بند 1.02" });
assert.equal(plan.events[0].action, "item.rejected");
assert.equal(plan.events[0].reason, "مكرر مع بند 1.02");
plan = planItemEdit("P", { ...item, reviewStatus: "needs_review", isVerified: false }, { ...item, reviewStatus: "approved" });
assert.equal(plan.events[0].action, "item.approved");
assert.equal(plan.item.isVerified, true);

// 4) Nothing tracked changed → no event, no new version.
plan = planItemEdit("P", item, { ...item, notes: "ملاحظة" });
assert.equal(plan.events.length, 0);

// 5) Undo is logged as a restore and gets a new (higher) version.
const edited = { ...item, quantity: 17.6, version: 3, reviewStatus: "needs_review", isVerified: false };
const u = planUndo("P", [edited], [item]);
assert.equal(u.events[0].action, "item.restored");
assert.equal(u.items[0].version, 4, "versions only go up");
assert.equal(planUndo("P", [item, { ...item, id: "it2" }], [item]).events[0].action, "item.deleted");

// 6) Append-only store (memory fallback under Node): events come back per item and per project, oldest first.
await appendAuditEvents([createdEvent("P", item, "item.created", undefined, "2026-12-02T10:00:00Z"), { ...q, at: "2026-12-02T11:00:00Z" }]);
await appendAuditEvents([{ ...q, id: "other", projectId: "Q", at: "2026-12-02T12:00:00Z" }]);
const evs = await listItemEvents("P", "it1");
assert.deepEqual(evs.map((e) => e.action), ["item.created", "measurement.updated"]);
assert.equal((await listProjectEvents("Q")).length, 1);
// Import re-keys events to the new project.
assert.equal(await importAuditEvents(evs, "P2"), 2);
assert.equal((await listItemEvents("P2", "it1")).length, 2);

console.log("PASS audit_log");
