import { strict as assert } from "node:assert";
import { installFakeBrowserStorage, fakeKeys } from "./helpers/fakeIdb";
import {
  contractEnd, contractMoney, makePhase, movePhase, normalizeContract, normalizePhases, overallProgress, phaseState,
  recordProgress, removeUpdate, suggestedPhases, totalWeight,
} from "../src/utils/projectExecution";
import { ProjectRecord } from "../src/types";

(async () => {
  /* Phases: suggested set, weighted progress, recorded updates. */
  const s = suggestedPhases();
  assert.equal(s.length, 6);
  assert.equal(totalWeight(s), 100, "suggested weights add up to 100");
  assert.equal(overallProgress(s), 0);

  let [site, frame] = s;
  frame = recordProgress(frame, 50, "صب الأعمدة", "2026-11-10");
  frame = recordProgress(frame, 80, "صب السقف", "2026-11-20");
  assert.equal(frame.progress, 80);
  frame = recordProgress(frame, 60, "تسجيل متأخر ليوم سابق", "2026-11-15");
  assert.equal(frame.progress, 80, "an entry for an earlier day does not undo newer work");
  assert.deepEqual(frame.updates.map((u) => u.date), ["2026-11-10", "2026-11-15", "2026-11-20"]);
  site = recordProgress(site, 100, "تم الاستلام", "2026-11-01");
  const list = [site, frame, ...s.slice(2)];
  // 5% × 100 + 35% × 80 = 33
  assert.equal(overallProgress(list), 33);
  assert.equal(overallProgress([{ ...makePhase("أ"), progress: 50 }, { ...makePhase("ب"), progress: 100 }]), 75, "no weights: every phase counts the same");
  assert.equal(overallProgress([{ ...makePhase("أ", 30), progress: 100 }, { ...makePhase("ب", 30), progress: 0 }]), 50, "weights not adding to 100 are scaled");
  const last = frame.updates[frame.updates.length - 1];
  assert.equal(removeUpdate(frame, last.id).progress, 60, "removing the latest entry falls back to the one before");
  assert.equal(removeUpdate(removeUpdate(removeUpdate(frame, frame.updates[0].id), frame.updates[1].id), last.id).progress, 0);

  assert.equal(phaseState(site), "done");
  assert.equal(phaseState({ ...frame, plannedEnd: "2026-11-30" }, "2026-12-03"), "late");
  assert.equal(phaseState({ ...frame, plannedEnd: "2026-12-30" }, "2026-12-03"), "active");
  assert.equal(phaseState(s[2]), "not_started");
  assert.deepEqual(movePhase(list, frame.id, -1).slice(0, 2).map((p) => p.id), [frame.id, site.id]);
  assert.equal(movePhase(list, site.id, -1), list, "first phase cannot move up");

  /* Contract: dates and money. */
  assert.equal(contractEnd({ files: [], startDate: "2026-12-01", durationDays: 90 }), "2027-03-01");
  assert.equal(contractEnd({ files: [], startDate: "2026-12-01" }), undefined);
  const money = contractMoney({ files: [], value: 1_000_000, advancePercent: 10, retentionPercent: 5 }, 33);
  assert.deepEqual(money, { value: 1_000_000, done: 330_000, remaining: 670_000, advance: 100_000, retention: 16_500 });

  /* Stored / imported data is checked. */
  const c = normalizeContract({ number: "C-12", value: "250000", durationDays: "120.4", retentionPercent: 150, signedDate: "12/1/2026", files: [{ id: "f1", name: "عقد.pdf", size: "2048" }, { nope: 1 }] })!;
  assert.equal(c.value, 250000);
  assert.equal(c.durationDays, 120);
  assert.equal(c.retentionPercent, 100, "percent capped");
  assert.equal(c.signedDate, undefined, "non-ISO date dropped");
  assert.equal(c.files.length, 1);
  assert.equal(c.files[0].size, 2048);
  assert.equal(normalizeContract(null), undefined);
  const ph = normalizePhases([{ id: "p1", name: "هيكل", weight: 140, progress: -5, updates: [{ id: "u2", date: "2026-11-02", progress: 30, note: "ب" }, { id: "u1", date: "2026-11-01", progress: 10 }] }, null])!;
  assert.equal(ph.length, 1);
  assert.equal(ph[0].weight, 100);
  assert.equal(ph[0].progress, 0);
  assert.deepEqual(ph[0].updates.map((u) => u.id), ["u1", "u2"]);
  assert.equal(normalizePhases("x"), undefined);

  /* Files inside a project: saved, copied, backed up, restored and freed with the project. */
  installFakeBrowserStorage();
  const st = await import("../src/utils/projectStorage");
  const pdf = "data:application/pdf;base64,JVBERi0xLjQK";
  const project: ProjectRecord = {
    id: "pA",
    metadata: { projectName: "فيلا", projectCode: "PRJ-1", clientName: "", contractorName: "", consultantName: "", currency: "SAR", currencySymbol: "ر.س", date: "2026-12-03", taxRate: 15 },
    sheets: [], takeoffItems: [], updatedAt: "2026-12-03T00:00:00.000Z", schemaVersion: 2,
    contract: { number: "C-12", value: 250000, files: [{ id: "f1", name: "عقد.pdf", type: "application/pdf", size: 9, addedAt: "2026-12-03T00:00:00.000Z" }] },
    phases: [site, frame],
  };
  await st.saveProjectsToStorage([project], "pA");
  await st.saveProjectFile("pA", "f1", pdf);
  assert.equal(await st.loadProjectFile("pA", "f1"), pdf);

  const loaded = (await st.loadProjectsFromStorage()).projects![0];
  assert.equal(loaded.contract?.number, "C-12");
  assert.equal(loaded.phases?.length, 2, "phases saved with the project");
  assert.equal(loaded.phases?.[1].updates.length, 3);

  const json = st.serializeProjectForBackup(project, [], await st.projectFilesForBackup(project));
  const parsed = JSON.parse(json);
  assert.deepEqual(parsed.attachments, [{ id: "f1", dataUrl: pdf }], "the signed contract travels inside the backup");
  const imported = st.normalizeProjectRecord(parsed, "pB");
  assert.equal(imported.contract?.files[0].id, "f1");
  assert.equal(imported.phases?.[1].progress, 80);
  assert.equal(await st.restoreProjectFiles(imported, [...parsed.attachments, { id: "stranger", dataUrl: pdf }, { id: "f1", dataUrl: "javascript:x" }]), 1, "only listed data: files restored");
  assert.equal(await st.loadProjectFile("pB", "f1"), pdf);

  await st.copyProjectFiles("pA", "pC", ["f1", "missing"]);
  assert.equal(await st.loadProjectFile("pC", "f1"), pdf, "a duplicated project gets its own copy");

  await st.deleteProjectFile("pC", "f1");
  assert.equal(await st.loadProjectFile("pC", "f1"), null);

  await st.saveProjectsToStorage([project, { ...imported }], "pA");
  await st.purgeProjectFromStorage("pA");
  assert.ok(!fakeKeys().some((k) => k.includes(":pA:") || k === "project:pA"), "deleting a project frees its contract files");
  assert.ok(fakeKeys().includes("file:pB:f1"), "other project's file stays");

  await st.saveProjectFile("gone", "f9", pdf);
  await st.pruneOrphanAssets([imported]);
  assert.ok(!fakeKeys().includes("file:gone:f9"), "files of a project that no longer exists are pruned");
  assert.ok(fakeKeys().includes("file:pB:f1"));

  console.log("PASS [project_execution]: phases progress and log, contract dates/money, contract files saved, backed up, restored, freed.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
