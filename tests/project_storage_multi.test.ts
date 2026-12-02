import { strict as assert } from "node:assert";
import { installFakeBrowserStorage, fakeKeys } from "./helpers/fakeIdb";
import { appendAuditEvents, createdEvent, deleteProjectEvents, listProjectEvents } from "../src/utils/auditLog";
import { EMPTY_COMPANY_PROFILE, ProjectRecord, TakeoffItem } from "../src/types";
import { seedQuotation, quotationChanges } from "../src/utils/projectQuotation";
import { defaultQuotationMeta } from "../src/utils/boqExporter";

const item = (id: string, sheetId: string, quantity: number): TakeoffItem => ({
  id, sheetId, itemCode: "", description: `بند ${id}`, category: "خرسانة", unit: "م3", count: 1, quantity, unitPrice: 0, totalPrice: 0,
} as unknown as TakeoffItem);

const project = (id: string, name: string, sheetIds: string[]): ProjectRecord => ({
  id,
  metadata: { projectName: name, projectCode: `PRJ-${id}`, clientName: "", contractorName: "", consultantName: "", currency: "SAR", currencySymbol: "ر.س", date: "2026-12-02", taxRate: 15 },
  sheets: sheetIds.map((s) => ({ id: s, code: s, title: s, discipline: "إنشائي", fileName: `${s}.pdf`, imageUrl: `data:image/png;base64,${id}-${s}`, measurementPins: [] } as any)),
  takeoffItems: sheetIds.map((s, i) => item(`${id}-i${i}`, s, 10 + i)),
  updatedAt: "2026-12-01T00:00:00.000Z",
  schemaVersion: 2,
});

(async () => {
  /* 1. Audit history of a deleted project is removed; other projects keep theirs (in-memory log path). */
  await appendAuditEvents([createdEvent("pA", item("x", "s", 1)), createdEvent("pA", item("y", "s", 2)), createdEvent("pB", item("z", "s", 3))]);
  await deleteProjectEvents("pA");
  assert.equal((await listProjectEvents("pA")).length, 0, "deleted project's history is gone");
  assert.equal((await listProjectEvents("pB")).length, 1, "other project's history stays");

  /* 2. Migration: data saved by old builds in localStorage opens as projects and moves to IndexedDB. */
  const ls = installFakeBrowserStorage();
  const legacyA = project("a", "فيلا الدمام", ["s1", "s2"]);
  const legacyB = project("b", "مستودع الخبر", ["s1"]);
  ls.set("qto_projects_v4", JSON.stringify([legacyA, legacyB]));
  ls.set("qto_active_project_id_v4", "b");
  const st = await import("../src/utils/projectStorage");

  const first = await st.loadProjectsFromStorage();
  assert.equal(first.projects?.length, 2, "both legacy projects carried forward");
  assert.equal(first.activeProjectId, "b");
  assert.equal(first.projects![0].sheets[0].imageUrl, legacyA.sheets[0].imageUrl, "drawings come with them");

  const a = first.projects![0];
  const b = { ...first.projects![1], quotation: { number: "EMC-2026-07", terms: "الدفع 50% مقدماً" } };
  assert.equal((await st.saveProjectsToStorage([a, b], "b")).status, "ok");
  assert.deepEqual(fakeKeys(), ["asset:a:s1", "asset:a:s2", "asset:b:s1", "meta", "project:a", "project:b"].sort(), "each project and drawing stored under its own key");
  assert.ok(ls.has("qto_projects_v4"), "legacy copy left as a safety net");

  /* 3. Reopen: each project gets back only its own sheets, items and quotation. */
  const again = await st.loadProjectsFromStorage();
  assert.equal(again.storageEngine, "indexeddb");
  const [ra, rb] = again.projects!;
  assert.deepEqual(ra.sheets.map((s) => s.imageUrl), ["data:image/png;base64,a-s1", "data:image/png;base64,a-s2"]);
  assert.deepEqual(rb.sheets.map((s) => s.imageUrl), ["data:image/png;base64,b-s1"], "same sheet id in two projects never mixes");
  assert.deepEqual(ra.takeoffItems.map((i) => i.id), ["a-i0", "a-i1"]);
  assert.deepEqual(rb.takeoffItems.map((i) => i.id), ["b-i0"]);
  assert.equal(ra.quotation, undefined);
  assert.deepEqual(rb.quotation, { number: "EMC-2026-07", terms: "الدفع 50% مقدماً" });
  assert.equal(again.activeProjectId, "b");

  /* 4. Backups keep the quotation too. */
  const restored = st.normalizeProjectRecord(JSON.parse(st.serializeProjectForBackup(rb)), "b2");
  assert.deepEqual(restored.quotation, { number: "EMC-2026-07", terms: "الدفع 50% مقدماً" });
  assert.deepEqual(st.normalizeProjectRecord({ ...rb, quotation: { validityDays: "x", lang: "fr", number: 5 } }).quotation, {}, "bad quotation fields dropped");

  /* 5. Delete: the app removes the project from its list, then frees its stored drawings. */
  st.markBackupDone("a");
  assert.ok(st.getLastBackup("a"));
  const saving = st.saveProjectsToStorage([rb], "b");
  const purged = st.purgeProjectFromStorage("a");
  assert.equal((await saving).status, "ok");
  assert.equal(await purged, true);
  assert.deepEqual(fakeKeys(), ["asset:b:s1", "meta", "project:b"], "nothing of the deleted project is left");
  assert.equal(st.getLastBackup("a"), null, "its backup reminder is forgotten");
  const afterDelete = await st.loadProjectsFromStorage();
  assert.deepEqual(afterDelete.projects!.map((p) => p.id), ["b"]);
  assert.equal(afterDelete.projects![0].sheets[0].imageUrl, "data:image/png;base64,b-s1", "the other project is untouched");

  /* 6. Purge also frees drawings the save step never knew about (left by a crash), and the last project can go. */
  const c = project("c", "مشروع ثالث", ["s9"]);
  await st.saveProjectsToStorage([rb, c], "c");
  await st.purgeProjectFromStorage("c");
  assert.deepEqual(fakeKeys(), ["asset:b:s1", "meta", "project:b"], "purge alone frees the record and drawings");
  assert.deepEqual((await st.loadProjectsFromStorage()).projects!.map((p) => p.id), ["b"], "a meta list still naming it opens fine");
  await st.saveProjectsToStorage([rb], "b");
  assert.deepEqual(fakeKeys(), ["asset:b:s1", "meta", "project:b"]);
  const fresh = project("n", "مشروع جديد", []);
  await st.saveProjectsToStorage([fresh], "n");
  await st.purgeProjectFromStorage("b");
  assert.deepEqual(fakeKeys(), ["meta", "project:n"], "deleting the last real project leaves only the empty replacement");

  /* 7. Quotation details: only what the person changed is stored, the rest follows the project. */
  const company = { ...EMPTY_COMPANY_PROFILE, termsText: "شروط الشركة", termsTextEn: "Company terms" };
  const md = rb.metadata;
  const seeded = seedQuotation(md, company);
  assert.deepEqual(seeded.meta, defaultQuotationMeta(md, company));
  assert.equal(seeded.terms, "شروط الشركة");
  assert.equal(quotationChanges(md, company, seeded.meta, seeded.terms), undefined, "untouched quotation stores nothing");
  const changed = quotationChanges(md, company, { ...seeded.meta, number: "Q-77", validityDays: 15 }, "شروط خاصة");
  assert.deepEqual(changed, { number: "Q-77", validityDays: 15, terms: "شروط خاصة" });
  const back = seedQuotation(md, company, changed);
  assert.equal(back.meta.number, "Q-77");
  assert.equal(back.meta.subject, md.projectName, "subject still follows the project name");
  assert.equal(back.terms, "شروط خاصة");
  assert.equal(seedQuotation({ ...md, projectCode: "PRJ-99" }, company).meta.number !== seeded.meta.number, true, "default number follows a new project code");

  console.log("PASS [project_storage_multi]: legacy migration, per-project sheets/items/quotation, delete frees drawings and history.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
