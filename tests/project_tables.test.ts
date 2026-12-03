import { strict as assert } from "node:assert";
import { installFakeBrowserStorage, fakeKeys } from "./helpers/fakeIdb";
import { normalizeTables, projectFileIds } from "../src/utils/projectExecution";
import { ProjectRecord } from "../src/types";

(async () => {
  /* Saved quantity tables: checked on load / import. */
  const t = normalizeTables([
    { id: "tb1", name: "BOQ_PRJ-1_2026-12-03_1405.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 8100, addedAt: "2026-12-03T11:05:00.000Z", items: "12", total: "54000.5", scope: "selection" },
    { id: "tb2", name: "b.xlsx", items: -3, total: "x", scope: "weird" },
    { name: "no id" },
  ])!;
  assert.equal(t.length, 2);
  assert.deepEqual([t[0].items, t[0].total, t[0].scope], [12, 54000.5, "selection"]);
  assert.deepEqual([t[1].items, t[1].total, t[1].scope], [0, 0, "all"]);
  assert.equal(normalizeTables(undefined), undefined);

  const xlsx = "data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,UEsDBA==";
  const pdf = "data:application/pdf;base64,JVBERi0=";
  const project: ProjectRecord = {
    id: "pA",
    metadata: { projectName: "فيلا", projectCode: "PRJ-1", clientName: "", contractorName: "", consultantName: "", currency: "SAR", currencySymbol: "ر.س", date: "2026-12-03", taxRate: 15 },
    sheets: [], takeoffItems: [], updatedAt: "2026-12-03T00:00:00.000Z", schemaVersion: 2,
    contract: { files: [{ id: "f1", name: "عقد.pdf", type: "application/pdf", size: 9, addedAt: "2026-12-03T00:00:00.000Z" }] },
    tables: [t[0]],
  };
  assert.deepEqual(projectFileIds(project), ["f1", "tb1"], "contract files and saved tables are the project's files");

  /* Stored with the project, in its backup, restored on import, freed on delete. */
  installFakeBrowserStorage();
  const st = await import("../src/utils/projectStorage");
  await st.saveProjectsToStorage([project], "pA");
  await st.saveProjectFile("pA", "f1", pdf);
  await st.saveProjectFile("pA", "tb1", xlsx);
  const loaded = (await st.loadProjectsFromStorage()).projects![0];
  assert.equal(loaded.tables?.[0].name, "BOQ_PRJ-1_2026-12-03_1405.xlsx");

  const parsed = JSON.parse(st.serializeProjectForBackup(project, [], await st.projectFilesForBackup(project)));
  assert.deepEqual(parsed.attachments.map((a: any) => a.id), ["f1", "tb1"], "the saved table travels in the backup");
  const imported = st.normalizeProjectRecord(parsed, "pB");
  assert.equal(imported.tables?.length, 1);
  assert.equal(await st.restoreProjectFiles(imported, parsed.attachments), 2);
  assert.equal(await st.loadProjectFile("pB", "tb1"), xlsx);

  await st.copyProjectFiles("pA", "pC", projectFileIds(project));
  assert.equal(await st.loadProjectFile("pC", "tb1"), xlsx, "a duplicated project keeps its own copy of the tables");

  await st.saveProjectsToStorage([project, imported], "pA");
  await st.purgeProjectFromStorage("pA");
  assert.ok(!fakeKeys().some((k) => k.startsWith("file:pA:")), "deleting the project frees its saved tables");
  assert.ok(fakeKeys().includes("file:pB:tb1"));

  console.log("PASS [project_tables]: saved quantity tables checked, backed up, restored, copied and freed with their project.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
