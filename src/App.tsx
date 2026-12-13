import React, { useState, useEffect, useRef } from "react";
import { finishName } from "./engine/buildingModel";
import { DraftingCompass, FolderOpen } from "lucide-react";
import { hasFile } from "./utils/viewerSheet";
import { exportMessage, isPinExported, pinToItem, planSheetExport, type SheetExportPlan } from "./utils/drawingTakeoff";
import type { AgentAction } from "./utils/agentTools";
import { BlueprintViewer } from "./components/BlueprintViewer";
import { TakeoffTable } from "./components/TakeoffTable";
import { BOQView } from "./components/BOQView";
import { BottomNav, SideNav, Tab, APP_VERSION, APP_BUILD } from "./components/Nav";
import { useScrollReveal } from "./hooks/useScrollReveal";
import { HomeScreen } from "./screens/HomeScreen";
import { ProjectsScreen } from "./screens/ProjectsScreen";
import { ContractScreen } from "./screens/ContractScreen";
import { buildQuotation, isExportable } from "./utils/quotation";
import { DrawingsLibraryScreen } from "./screens/DrawingsLibraryScreen";
import { TablesLibraryScreen } from "./screens/TablesLibraryScreen";
import { buildBoqWorkbookBytes, safeFileName } from "./utils/boqExporter";
import { downloadXlsx } from "./utils/xlsxWriter";
import { projectFileIds } from "./utils/projectExecution";
import { notify } from "./utils/saveFile";
import { PhasesScreen } from "./screens/PhasesScreen";
import { ProjectSettingsModal } from "./components/ProjectSettingsModal";
import { newProjectRecord } from "./utils/newProject";
import { SheetsScreen } from "./screens/SheetsScreen";
import { DrawingScreen } from "./screens/DrawingScreen";
import { ItemsScreen } from "./screens/ItemsScreen";
import { UploadModal } from "./components/UploadModal";
import { VisualSearchModal } from "./components/VisualSearchModal";
import { QuantityExtractionModal } from "./components/QuantityExtractionModal";
import { PdfVectorModal } from "./components/PdfVectorModal";
import { AnalyzeSheetModal } from "./components/AnalyzeSheetModal";
import { ItemHistoryModal } from "./components/ItemHistoryModal";
import { CompanySettingsModal } from "./components/CompanySettingsModal";
import { AppSettingsModal } from "./components/AppSettingsModal";
import { QuotationModal } from "./components/QuotationModal";
import { SheetItemsPanel } from "./components/SheetItemsPanel";
import { SaveStatusBar, StorageNotice } from "./components/SaveStatusBar";
import { ProjectManagerModal } from "./components/ProjectManagerModal";
import { ExportPickerModal } from "./components/ExportPickerModal";
import { OfflineIndicator } from "./components/OfflineIndicator";
import {
  BlueprintSheet,
  TakeoffItem,
  ProjectMetadata,
  MeasurementPin,
  ProjectRecord,
  SheetCalibration,
  VisualSearchToken,
  ReviewStatus,
  CompanyProfile,
  EMPTY_COMPANY_PROFILE,
  PROJECT_SCHEMA_VERSION,
  SavedTable,
  SheetMarkup,
} from "./types";
import { initialProjectMetadata, LEGACY_DEMO_SHEET_IDS } from "./data/sampleBlueprints";
import { saveBlob } from "./utils/saveFile";
import { readTitleBlockNames, isUnsetName } from "./utils/titleBlock";
import { PriceBook, loadBook, saveBook, applyBook, syncLabor } from "./utils/priceBook";
import { pricingLines, usesStandardTable } from "./utils/tablePricing";
import { PriceBookModal } from "./components/PriceBookModal";
import { fromOcr, readCad, readPdf } from "./engine/readers";
import { readMarks } from "./engine/marks";
import { readOpeningSets } from "./engine/openingSets";
import { ocrLanguageFor, readPrintedLabels, sheetTexts } from "./utils/ocrLabels";
import { AssistantPanel } from "./components/AssistantPanel";
import { confirmDespiteGaps } from "./utils/takeoffAudit";
import { importWithRecovery } from "./utils/lazyImport";
import { reconcile } from "./engine/reconcile";
import { Candidate, candidatesToTakeoff, mergeRepeatedMarks } from "./engine/candidate";
import { scheduleVolumes } from "./engine/schedules";
import { steelTonnage } from "./engine/steelTonnage";
import { runTakeoff } from "./engine/pipeline";
import { detectStructural } from "./engine/structuralNotes";
import { appendAuditEvents, createdEvent, deleteProjectEvents, deletedEvent, newEventId, planItemEdit, planUndo, projectEventsForBackup, ACTION_LABEL, type AuditEvent } from "./utils/auditLog";
import { getSheetVisualTokens, searchSheetTokens } from "./utils/visualSearchEngine";
import {
  loadProjectsFromStorage,
  saveProjectsToStorage,
  loadCompanyProfile,
  saveCompanyProfile,
  requestPersistentStorage,
  getStorageUsage,
  pruneOrphanAssets,
  serializeProjectForBackup,
  getLastBackup,
  markBackupDone,
  purgeProjectFromStorage,
  projectFilesForBackup,
  copyProjectFiles,
  saveProjectFile,
  loadProjectFile,
  deleteProjectFile,
} from "./utils/projectStorage";
import { t as tr, dir, td, projectTitle } from "./i18n";


// Persistent high-capacity storage powered by IndexedDB (src/utils/projectStorage.ts)

const DEFAULT_PROJECT_ID = "prj-default-sample"; // id kept so browsers that saved the old demo project upgrade in place

function createInitialProject(): ProjectRecord {
  return {
    id: DEFAULT_PROJECT_ID,
    metadata: { ...initialProjectMetadata, date: new Date().toISOString().slice(0, 10) },
    sheets: [],
    takeoffItems: [],
    updatedAt: new Date().toISOString(),
  };
}

/** Removes the demo drawings/items that older versions saved into the browser. */
function stripLegacyDemo(p: ProjectRecord): ProjectRecord {
  const demo = new Set(LEGACY_DEMO_SHEET_IDS);
  if (!p.sheets.some((s) => demo.has(s.id))) return p;
  const isDemoName = /تجريبي|DEMO-01/.test(`${p.metadata.projectName} ${p.metadata.projectCode}`);
  return {
    ...p,
    sheets: p.sheets.filter((s) => !demo.has(s.id)),
    takeoffItems: p.takeoffItems.filter((i) => !demo.has(i.sheetId)),
    metadata: isDemoName
      ? { ...p.metadata, projectName: tr("مشروع جديد"), projectCode: "", clientName: p.metadata.clientName === "العميل (مثال)" ? "" : p.metadata.clientName, notes: "" }
      : p.metadata,
  };
}

// Snapshots hold references only: every state update in this app is immutable, so a reference is a
// complete, free snapshot (the old deep JSON clone copied every drawing image 20 times).
interface HistorySnapshot {
  sheets: BlueprintSheet[];
  takeoffItems: TakeoffItem[];
  metadata: ProjectMetadata;
}

const HISTORY_LIMIT = 30;

export default function App() {
  const [projects, setProjects] = useState<ProjectRecord[]>(() => [createInitialProject()]);
  const [activeProjectId, setActiveProjectId] = useState<string>(DEFAULT_PROJECT_ID);
  const [storageReady, setStorageReady] = useState<boolean>(false);
  const [company, setCompany] = useState<CompanyProfile>(EMPTY_COMPANY_PROFILE);
  const [storageNotice, setStorageNotice] = useState<StorageNotice | null>(null);
  const [noticeDismissed, setNoticeDismissed] = useState<string>(() => {
    // a dismissed backup/storage reminder stays quiet for 3 days instead of coming back on every launch
    try {
      for (const k of ["backup", "quota"]) {
        if (Number(localStorage.getItem(`qto-snooze-${k}`) || 0) > Date.now()) return k;
      }
    } catch { /* storage unavailable */ }
    return "";
  });

  // Hydrate projects asynchronously from IndexedDB (migrates legacy localStorage automatically)
  useEffect(() => {
    let cancelled = false;
    Promise.all([loadProjectsFromStorage(), loadCompanyProfile()])
      .then(([{ projects: loadedRaw, activeProjectId: loadedId }, profile]) => {
        let loaded = loadedRaw;
        if (cancelled) return;
        setCompany(profile);
        if (loaded && loaded.length > 0) {
          loaded = loaded.map(stripLegacyDemo);
          setProjects(loaded);
          if (loadedId && loaded.some((p) => p.id === loadedId)) {
            setActiveProjectId(loadedId);
          } else {
            setActiveProjectId(loaded[0].id);
          }
          pruneOrphanAssets(loaded);
        }
        setStorageReady(true);
        requestPersistentStorage();
      })
      .catch((err) => {
        console.error("Storage hydration failed:", err);
        if (!cancelled) {
          setStorageNotice({ kind: "failed", quotaExceeded: false });
          setStorageReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0];
  const { metadata, sheets, takeoffItems } = activeProject;

  const [activeSheetId, setActiveSheetId] = useState<string>(() => sheets[0]?.id || "");
  const [tab, setTab] = useState<Tab>("projects");
  /** The assistant: its own button on every screen, a button in the viewer's top bar there. */
  const [assistantOpen, setAssistantOpen] = useState(false);
  /** Bumped by the top bar's «تصدير الكميات من المخطط»: the viewer opens its export review. */
  const [exportKey, setExportKey] = useState(0);
  /** Split screen in the viewer: the second pane's sheet, the layout, and which pane is in use. */
  const [split, setSplit] = useState<"row" | "col" | null>(null);
  const [splitSheetId, setSplitSheetId] = useState<string | null>(null);
  const [activePane, setActivePane] = useState<"a" | "b">("a");
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(false);
  const [drawingOpen, setDrawingOpen] = useState(false);
  /** The upload was started from «العارض»: show the new drawing there once it is read. */
  const openInViewerRef = useRef(false);

  // Undo history stack (up to 20 snapshots for current session)
  const [historyStack, setHistoryStack] = useState<HistorySnapshot[]>([]);

  // Modals
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isVisualSearchOpen, setIsVisualSearchOpen] = useState(false);
  const [isAnalyzeOpen, setIsAnalyzeOpen] = useState(false);
  const [historyItem, setHistoryItem] = useState<TakeoffItem | null>(null);
  const [isExtractionModalOpen, setIsExtractionModalOpen] = useState(false);
  const [isProjectsOpen, setIsProjectsOpen] = useState(false);
  const [exportPickerOpen, setExportPickerOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** Quantities screen: one table for every sheet (default) or a single sheet the person picked. */
  const [itemsAllSheets, setItemsAllSheets] = useState(true);
  /** Result of the automatic read after an upload, shown above the quantities table. */
  const [readMsg, setReadMsg] = useState("");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAppSettingsOpen, setIsAppSettingsOpen] = useState(false);
  const [priceBook, setPriceBookState] = useState<PriceBook>(() => loadBook());
  const [priceBookOpen, setPriceBookOpen] = useState(false);
  const setPriceBook = (b: PriceBook) => { setPriceBookState(b); saveBook(b); };
  const [isQuotationOpen, setIsQuotationOpen] = useState(false);

  // Visual Search Highlights & Review-on-Blueprint state
  const [highlightedTokens, setHighlightedTokens] = useState<VisualSearchToken[]>([]);
  const [highlightLabel, setHighlightLabel] = useState<string>("");
  const [focusedItem, setFocusedItem] = useState<TakeoffItem | null>(null);
  const viewerSectionRef = useRef<HTMLDivElement>(null);
  // Screen cards rise into view as they scroll in (Metals Calculator style motion).
  const mainRef = useRef<HTMLElement>(null);
  useScrollReveal(mainRef, tab);

  // Keep a valid active sheet (e.g. after deleting one) without disturbing highlights.
  useEffect(() => {
    if (!sheets.some((s) => s.id === activeSheetId)) {
      setActiveSheetId(sheets[0]?.id || "");
    }
  }, [sheets, activeSheetId]);

  // Client / project name written in the drawing's title block fills the empty fields (never overwrites what the person typed).
  useEffect(() => {
    if (!sheets.length) return;
    const need = isUnsetName(metadata.clientName) || !metadata.projectName || [ "مشروع جديد", tr("مشروع جديد") ].includes(metadata.projectName); // i18n-keep
    if (!need) return;
    const found = readTitleBlockNames(sheets);
    if (!found.client && !found.project) return;
    setMetadata((m) => ({
      ...m,
      clientName: isUnsetName(m.clientName) && found.client ? found.client : m.clientName,
      projectName: (!m.projectName || [ "مشروع جديد", tr("مشروع جديد") ].includes(m.projectName)) && found.project ? found.project : m.projectName, // i18n-keep
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheets]);

  // New / unpriced lines take the saved price of their kind, and the two workmanship lines follow the quantities.
  useEffect(() => {
    const sid = sheets[0]?.id;
    if (!sid) return;
    let its = takeoffItems, ch = false;
    if (priceBook.autoFill) { const r = applyBook(its, priceBook, "empty"); if (r.changed) { its = r.items; ch = true; } }
    const sl = syncLabor(its, priceBook, sid);
    if (sl.changed) { its = sl.items; ch = true; }
    if (ch) updateActiveProject((p) => ({ ...p, takeoffItems: its }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeoffItems, priceBook, sheets]);

  const applyPricesToAllProjects = (book: PriceBook = priceBook) => {
    setProjects((prev) => prev.map((p) => {
      const r = applyBook(p.takeoffItems, book, "all");
      const sl = p.sheets[0] ? syncLabor(r.items, book, p.sheets[0].id) : { items: r.items, changed: false };
      return r.changed || sl.changed ? { ...p, takeoffItems: sl.items, updatedAt: new Date().toISOString() } : p;
    }));
  };
  const changePriceBook = (b: PriceBook) => {
    const ratesChanged = JSON.stringify(b.rates || {}) !== JSON.stringify(priceBook.rates || {});
    setPriceBook(b);
    if (ratesChanged) applyPricesToAllProjects(b);
  };

  // Highlights belong to a sheet: clear them only when the project or sheet really changes.
  // Opening an item on its own sheet changes the sheet too: that item and its highlights stay.
  const focusedRef = useRef<TakeoffItem | null>(null);
  focusedRef.current = focusedItem;
  /** A sheet opened to show marks the assistant named: its highlight is kept when the sheet changes to it. */
  const keepHighlightRef = useRef<string | null>(null);
  useEffect(() => {
    if (focusedRef.current && focusedRef.current.sheetId === activeSheetId) return;
    if (keepHighlightRef.current === activeSheetId) { keepHighlightRef.current = null; return; }
    setHighlightedTokens([]);
    setHighlightLabel("");
    setFocusedItem(null);
  }, [activeProjectId, activeSheetId]);

  // Debounced autosave + immediate flush when the page is hidden/closed.
  const latestRef = useRef({ projects, activeId: activeProject.id });
  latestRef.current = { projects, activeId: activeProject.id };

  const runSave = React.useCallback(async () => {
    const { projects: ps, activeId } = latestRef.current;
    const result = await saveProjectsToStorage(ps, activeId);
    if (result.status === "failed") {
      setStorageNotice({ kind: "failed", quotaExceeded: result.quotaExceeded });
    } else if (result.status === "fallback") {
      setStorageNotice((n) => (n?.kind === "failed" ? n : { kind: "fallback" }));
    } else {
      setStorageNotice((n) => (n?.kind === "failed" || n?.kind === "fallback" ? null : n));
    }
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    const timer = setTimeout(runSave, 400);
    return () => clearTimeout(timer);
  }, [projects, activeProject.id, storageReady, runSave]);

  useEffect(() => {
    if (!storageReady) return;
    const flush = () => {
      if (document.visibilityState === "hidden") runSave();
    };
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", runSave);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", runSave);
    };
  }, [storageReady, runSave]);

  // Gentle reminders: storage pressure and stale backups (data lives only on this device).
  useEffect(() => {
    if (!storageReady) return;
    let cancelled = false;
    (async () => {
      const usage = await getStorageUsage();
      if (cancelled) return;
      if (usage && usage.ratio > 0.8) {
        setStorageNotice((n) => n || { kind: "quota", percent: Math.round(usage.ratio * 100) });
        return;
      }
      const last = getLastBackup(activeProject.id);
      const hasWork = takeoffItems.length > 0 && activeProject.id !== "prj-default-sample";
      const stale = !last || Date.now() - last > 7 * 24 * 3600 * 1000;
      if (hasWork && stale) setStorageNotice((n) => n || { kind: "backup" });
    })();
    return () => {
      cancelled = true;
    };
    // Evaluate on project switch / after hydration only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageReady, activeProject.id]);

  const pushUndoSnapshot = () => {
    setHistoryStack((prev) => {
      // A batch action (select all, merge prices) calls this once per line with the same state: keep one step,
      // so each press of «تراجع» visibly undoes something.
      const top = prev[prev.length - 1];
      if (top && top.sheets === sheets && top.takeoffItems === takeoffItems && top.metadata === metadata) return prev;
      return [...prev.slice(-(HISTORY_LIMIT - 1)), { sheets, takeoffItems, metadata }];
    });
  };

  // Rapid edits of the same field (typing a price) collapse into one undo step.
  const lastCoalesceRef = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const pushUndoCoalesced = (key: string) => {
    const now = Date.now();
    if (lastCoalesceRef.current.key === key && now - lastCoalesceRef.current.at < 2000) {
      lastCoalesceRef.current.at = now;
      return;
    }
    lastCoalesceRef.current = { key, at: now };
    pushUndoSnapshot();
  };

  const handleUndo = () => {
    if (historyStack.length === 0) return;
    const last = historyStack[historyStack.length - 1];
    setHistoryStack((prev) => prev.slice(0, -1));
    lastCoalesceRef.current = { key: "", at: 0 };
    void flushAudit();
    const undone = planUndo(activeProject.id, takeoffItems, last.takeoffItems);
    void appendAuditEvents(undone.events);
    updateActiveProject((p) => ({
      ...p,
      sheets: last.sheets,
      takeoffItems: undone.items,
      metadata: last.metadata,
    }));
    setFocusedItem(null);
    setNotice(tr("تم التراجع عن آخر تعديل."));
    window.setTimeout(() => setNotice((n) => (n === tr("تم التراجع عن آخر تعديل.") ? null : n)), 2500);
  };

  // Ctrl+Z / ⌘Z undoes the last change, except while typing in a field (the field keeps its own undo).
  const undoRef = useRef(handleUndo);
  undoRef.current = handleUndo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleSaveCompany = (profile: CompanyProfile) => {
    setCompany(profile);
    saveCompanyProfile(profile).then((ok) => {
      if (!ok) setStorageNotice({ kind: "failed", quotaExceeded: false });
    });
  };

  const handleBackupActive = async () => {
    try {
      await flushAudit(); // the last edit belongs in the backup too
      const blob = new Blob([serializeProjectForBackup(activeProject, await projectEventsForBackup(activeProject.id), await projectFilesForBackup(activeProject))], { type: "application/json" });
      const safe = (activeProject.metadata.projectCode || "project").replace(/[^a-zA-Z0-9_-]/g, "_");
      void saveBlob(blob, `QTO_${safe}_${new Date().toISOString().slice(0, 10)}.json`);
      markBackupDone(activeProject.id);
      setStorageNotice((n) => (n?.kind === "failed" || n?.kind === "fallback" ? n : null));
    } catch (e) {
      console.error("Backup failed", e);
    }
  };

  const updateActiveProject = (updater: (prj: ProjectRecord) => ProjectRecord) => {
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id ? { ...updater(p), updatedAt: new Date().toISOString() } : p
      )
    );
  };

  /** Audit trail: events are written to the append-only log first, then the item is saved. A rejection needs a reason. */
  const askRejectReason = (it: TakeoffItem): string | null => {
    const r = window.prompt(tr("سبب رفض البند «{0}»؟ (يُحفظ في سجل التعديلات)", [it.description.slice(0, 60)]), "");
    return r && r.trim() ? r.trim() : null;
  };
  const summarize = (events: ReturnType<typeof planItemEdit>["events"]) =>
    events.map((e) => ({ timestamp: e.at, action: ACTION_LABEL[e.action], reason: e.reason, by: e.actor.label,
      previousQty: e.before?.quantity as number | undefined, newQty: e.after?.quantity as number | undefined, status: e.after?.reviewStatus as ReviewStatus | undefined }));
  /** Created / removed in bulk (auto takeoff, imports): one correlation id ties the events of one run together. */
  const logBulk = (created: TakeoffItem[], removed: TakeoffItem[], action: "items.extracted" | "item.created" = "items.extracted", reason?: string) => {
    void flushAudit();
    const corr = newEventId();
    void appendAuditEvents([...removed.map((it) => deletedEvent(activeProject.id, it, reason, corr)), ...created.map((it) => createdEvent(activeProject.id, it, action, corr))]);
  };

  const setMetadata: React.Dispatch<React.SetStateAction<ProjectMetadata>> = (val) => {
    updateActiveProject((p) => ({
      ...p,
      metadata: typeof val === "function" ? val(p.metadata) : val,
    }));
  };

  const currentSheet = sheets.find((s) => s.id === activeSheetId) || sheets[0];
  // The viewer shows a sheet that has a file; when the active one is the empty starter sheet, the viewer's sheet becomes
  // the active one, so measurements, calibration and markups are saved on the sheet on screen.
  const viewerSheet = hasFile(currentSheet) ? currentSheet : sheets.find(hasFile);
  useEffect(() => {
    if (tab === "viewer" && viewerSheet && viewerSheet.id !== currentSheet?.id) setActiveSheetId(viewerSheet.id);
  }, [tab, viewerSheet?.id, currentSheet?.id]);

  // These tools add items to a drawing, so with no drawing yet we send the user to "add drawing" instead of doing nothing.
  const needSheet = (open: () => void, what: string) => () => {
    if (!currentSheet) {
      setNotice(tr("أضف مخططاً أولاً لتستخدم {0}", [what]));
      setIsUploadOpen(true);
      window.setTimeout(() => setNotice(null), 4000);
      return;
    }
    open();
  };
  const openExtraction = needSheet(() => setIsExtractionModalOpen(true), tr("حصر الكميات"));
  const openAnalyze = needSheet(() => setIsAnalyzeOpen(true), tr("تحليل اللوحة"));
  const openVisualSearch = needSheet(() => setIsVisualSearchOpen(true), tr("البحث البصري"));
  const currentSheetItems = takeoffItems.filter((item) => item.sheetId === currentSheet?.id);

  // Item handlers with Audit Trail & Undo support
  const handleAddItem = (newItem: TakeoffItem) => {
    // An item names its sheet (a measurement in the second pane of a split screen); otherwise it goes on the active one.
    const target = sheets.find((s) => s.id === newItem.sheetId) || currentSheet;
    if (!target) return;
    pushUndoSnapshot();
    const now = new Date().toISOString();
    const initialStatus: ReviewStatus =
      newItem.reviewStatus ||
      (newItem.extractionSource === "cad_geometry" || newItem.extractionSource === "visual_search"
        ? "extracted"
        : "draft");

    const guaranteedItem: TakeoffItem = {
      ...newItem,
      sheetId: target.id,
      sheetCode: target.code,
      sheetTitle: target.title,
      reviewStatus: initialStatus,
      auditLog: newItem.auditLog || [
        {
          timestamp: now,
          action: tr("إنشاء البند"),
          newQty: newItem.quantity,
          status: initialStatus,
        },
      ],
    };
    void appendAuditEvents([createdEvent(activeProject.id, guaranteedItem, newItem.extractionSource && newItem.extractionSource !== "manual_input" ? "items.extracted" : "item.created")]);
    updateActiveProject((p) => ({
      ...p,
      takeoffItems: [guaranteedItem, ...p.takeoffItems],
    }));
  };

  /** Typing a number fires one edit per keystroke: edits of the same item within a few seconds become ONE event
   *  (first value → last value) and one version, written when the person pauses or does anything else. */
  const auditDraft = useRef<{ itemId: string; base: TakeoffItem; events: AuditEvent[]; timer?: number } | null>(null);
  const flushAudit = (): Promise<void> => {
    const d = auditDraft.current;
    if (!d) return Promise.resolve();
    auditDraft.current = null;
    window.clearTimeout(d.timer);
    return appendAuditEvents(d.events);
  };
  useEffect(() => {
    const onHide = () => { void flushAudit(); };
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => { window.removeEventListener("pagehide", onHide); document.removeEventListener("visibilitychange", onHide); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUpdateItem = (updatedItem: TakeoffItem, editReason?: string) => {
    const prev = takeoffItems.find((i) => i.id === updatedItem.id);
    let reason: string | undefined = editReason;
    if (prev && updatedItem.reviewStatus === "rejected" && prev.reviewStatus !== "rejected") {
      const r = askRejectReason(prev);
      if (!r) return; // no reason, no rejection
      reason = r;
    }
    pushUndoCoalesced(`item:${updatedItem.id}`);
    let finalItem: TakeoffItem = updatedItem;
    if (prev) {
      // A committed quantity with its reason is a finished edit: logged at once, like a status change.
      const statusChange = updatedItem.reviewStatus !== prev.reviewStatus || editReason !== undefined;
      const draft = auditDraft.current;
      const continuing = !statusChange && draft?.itemId === prev.id;
      if (!continuing) flushAudit();
      const base = continuing ? draft!.base : prev;
      const plan = planItemEdit(activeProject.id, base, updatedItem, { reason });
      if (!plan.events.length) {
        // edited back to where it was: nothing happened
        finalItem = continuing ? { ...updatedItem, version: base.version, reviewStatus: base.reviewStatus, isVerified: base.isVerified, auditLog: base.auditLog } : updatedItem;
        if (continuing) { window.clearTimeout(draft!.timer); auditDraft.current = null; }
      } else {
        finalItem = { ...plan.item, auditLog: [...(base.auditLog || []), ...summarize(plan.events)], lastModifiedReason: reason ?? plan.item.lastModifiedReason };
        if (statusChange) void appendAuditEvents(plan.events);
        else {
          if (continuing) window.clearTimeout(draft!.timer);
          auditDraft.current = { itemId: prev.id, base, events: plan.events, timer: window.setTimeout(flushAudit, 2500) };
        }
      }
    }
    updateActiveProject((p) => ({
      ...p,
      takeoffItems: p.takeoffItems.map((i) => (i.id === finalItem.id ? finalItem : i)),
    }));
    if (focusedItem?.id === finalItem.id) {
      setFocusedItem(finalItem);
    }
  };

  const handleUpdateItemStatus = (item: TakeoffItem, status: ReviewStatus, reason?: string) => {
    void flushAudit();
    if (status === "rejected" && !reason?.trim()) {
      const r = askRejectReason(item);
      if (!r) return;
      reason = r;
    }
    pushUndoSnapshot();
    const plan = planItemEdit(activeProject.id, item, { ...item, reviewStatus: status, isVerified: status === "approved" }, { reason });
    if (!plan.events.length) return;
    void appendAuditEvents(plan.events);
    const updated: TakeoffItem = { ...plan.item, reviewedAt: new Date().toISOString(), lastModifiedReason: reason, auditLog: [...(item.auditLog || []), ...summarize(plan.events)] };
    updateActiveProject((p) => ({
      ...p,
      takeoffItems: p.takeoffItems.map((i) => (i.id === updated.id ? updated : i)),
    }));
    if (focusedItem?.id === updated.id) {
      setFocusedItem(updated);
    }
  };

  const handleDeleteItem = (itemId: string) => {
    void flushAudit();
    pushUndoSnapshot();
    const gone = takeoffItems.find((i) => i.id === itemId);
    if (gone) void appendAuditEvents([deletedEvent(activeProject.id, gone)]);
    updateActiveProject((p) => ({
      ...p,
      takeoffItems: p.takeoffItems.filter((i) => i.id !== itemId),
    }));
    if (focusedItem?.id === itemId) setFocusedItem(null);
  };

  const handleDeleteMany = (ids: string[]) => {
    if (!ids.length) return;
    const gone = new Set(ids);
    pushUndoSnapshot();
    logBulk([], takeoffItems.filter((i) => gone.has(i.id)), "items.extracted", tr("حذف جماعي"));
    updateActiveProject((p) => ({ ...p, takeoffItems: p.takeoffItems.filter((i) => !gone.has(i.id)) }));
    if (focusedItem && gone.has(focusedItem.id)) setFocusedItem(null);
  };

  const handleApplyExtractedItems = (newItems: TakeoffItem[], opts?: { replaceSheetId?: string }) => {
    const dedupedRestores = newItems.filter((item) => {
      if (!item.restoredDeduplicatedId) return true;
      return !takeoffItems.some(
        (existing) =>
          existing.sheetId === item.sheetId &&
          existing.restoredDeduplicatedId === item.restoredDeduplicatedId
      );
    });
    if (dedupedRestores.length === 0) return;
    newItems = dedupedRestores;
    pushUndoSnapshot();
    const now = new Date().toISOString();
    const stamped = newItems.map((item) => ({
      ...item,
      reviewStatus: item.reviewStatus || ("extracted" as ReviewStatus),
      auditLog: item.auditLog || [
        {
          timestamp: now,
          action: tr("استخراج/استيراد مجمع"),
          newQty: item.quantity,
          status: item.reviewStatus || ("extracted" as ReviewStatus),
        },
      ],
    }));
    logBulk(stamped, takeoffItems.filter((it) => opts?.replaceSheetId && it.sheetId === opts.replaceSheetId && (it.extractionSource === "cad_geometry" || it.extractionSource === "pdf_vector")), "items.extracted", tr("استُبدل بقراءة جديدة للوحة"));
    updateActiveProject((p) => ({
      ...p,
      takeoffItems: [
        ...stamped,
        ...p.takeoffItems.filter(
          (it) => !(opts?.replaceSheetId && it.sheetId === opts.replaceSheetId && (it.extractionSource === "cad_geometry" || it.extractionSource === "pdf_vector"))
        ),
      ],
    }));
  };

  /** Read CAD geometry, vector hints, marked quantities, and printed quantity labels. */
  /** «تصدير Excel» opens a list where the person picks all lines, a section, or just a few. */
  const exportSelectedToExcel = () => {
    if (!takeoffItems.length) {
      window.alert(tr("لا توجد بنود بعد. شغّل «اقرأ واحصر» أو أضف بنداً ثم صدّر."));
      return;
    }
    setExportPickerOpen(true);
  };

  const autoTakeoffAll = async (
    onlySheetId?: string,
    sheetList: BlueprintSheet[] = sheets,
    structural: ProjectMetadata["structural"] = metadata.structural
  ): Promise<string> => {
    const fresh: TakeoffItem[] = [];
    const replaced = new Set<string>();
    const base = takeoffItems.length;
    let readSheets = 0;
    let toReview = 0;
    let ocrLabels = 0;
    let ocrFailures = 0;
    const scope = onlySheetId ? sheetList.filter((x) => x.id === onlySheetId) : sheetList;
    // Storey height / slab thickness: what the person typed wins; otherwise what the drawings state.
    const det = detectStructural(sheetList);
    const eff = {
      storeyHeight: structural?.storeyHeight ?? det.storeyHeight,
      slabThickness: structural?.slabThickness ?? det.slabThickness,
      footingDepth: structural?.footingDepth,
      steelBaseMark: structural?.steelBaseMark,
      excavationDepth: structural?.excavationDepth,
      wallPlan: structural?.wallPlan,
    };
    if ((eff.storeyHeight !== structural?.storeyHeight || eff.slabThickness !== structural?.slabThickness) && (det.storeyHeight || det.slabThickness)) {
      setMetadata((m) => ({ ...m, structural: { ...m.structural, storeyHeight: m.structural?.storeyHeight ?? det.storeyHeight, slabThickness: m.structural?.slabThickness ?? det.slabThickness } }));
    }
    // English drawings are read by OCR in English alone (fewer misread marks); Arabic is added when the drawings show Arabic.
    const ocrLang = ocrLanguageFor(sheetList.flatMap(sheetTexts));
    // OCR reads the printed numbers of pages with no text layer, as before. Reading outlined schedules word by word is
    // measured in the bench only (8.79): on real drawings it still misses too many marks and cells to run here.
    const run = await runTakeoff(sheetList, scope, eff, async (sh) => {
      if (!sh.imageUrl || (sh.visualTokens?.length ?? 0) >= 20) return null;
      return (await readPrintedLabels(sh.imageUrl, () => importWithRecovery(() => import("tesseract.js")), undefined, ocrLang)).quantities;
    });
    const finalPerSheet = run.perSheet;
    toReview += run.toReview;
    ocrLabels += run.ocrLabels;
    ocrFailures += run.ocrFailures;
    for (const id of run.touched) replaced.add(id);
    for (const { sheetId, cands } of finalPerSheet) {
      if (!cands.length) continue;
      const sh = scope.find((x) => x.id === sheetId)!;
      readSheets++;
      fresh.push(...candidatesToTakeoff(cands, sh, base + fresh.length));
    }
    // From the drawing screen the button reads only the open sheet: say so, and where the whole file is read.
    if (!fresh.length && onlySheetId && sheetList.length > 1)
      return tr("هذه اللوحة وحدها لا تحوي كمية مؤكدة (الكميات تأتي من جمع علامات المخططات مع جداول المقاسات في لوحات أخرى). لقراءة الملف كله اضغط «اقرأ واحصر» في شاشة «الكميات» مع اختيار «كل اللوحات».");
    // Say what WAS read, so "no quantities" is not mistaken for "the file was not read".
    const readChars = scope.reduce((n, x) => n + (x.pdfTextContent?.length || ((x.dxfData as any)?.textNotes || []).join(" ").length || 0), 0);
    const readNote = `${det.source.length ? tr(" قرأت من المخطط: {0}، ووضعته في خانتي الارتفاع والسمك.", [det.source.join(tr(" و "))]) : ""}${readChars ? tr(" قُرئ {0} حرف من نص اللوحة؛ تراه في «راجع».", [readChars.toLocaleString("en-US")]) : ""}`;
    if (!fresh.length) return (toReview
      ? tr("لم أجد كمية مؤكدة أضيفها وحدي. في «راجع» قراءات غير مؤكدة (أطوال خطوط وعلامات) يمكنك أن تختار منها ما تعرف أنه صحيح.{0}", [ocrFailures ? tr(" تعذرت قراءة النص آلياً في {0} لوحة.", [ocrFailures]) : ""])
      : tr("لم أجد كميات يمكن قراءتها آلياً في هذا الملف (لا أبعاد أو جداول مكتوبة يمكن تحويلها لبنود). {0}يمكنك إضافة بند يدوياً، أو فتح اللوحة من «اللوحات» والقياس عليها.{1}", [ocrLabels ? tr("قُرئ {0} رقم، لكن لم ينتج بنداً صالحاً. ", [ocrLabels]) : "", ocrFailures ? tr(" تعذرت قراءة النص آلياً في {0} لوحة.", [ocrFailures]) : ""])) + readNote;
    pushUndoSnapshot();
    const now = new Date().toISOString();
    const stamped = fresh.map((it, i) => {
      const status: ReviewStatus = it.reviewStatus || "extracted"; // lines built on an assumption arrive as «needs_review»
      return { ...it, id: `${it.id}-${i}`, reviewStatus: status, auditLog: [{ timestamp: now, action: tr("حصر تلقائي لكل اللوحات"), newQty: it.quantity, status }] };
    });
    const isAutoLine = (it: TakeoffItem) => it.extractionSource === "cad_geometry" || it.extractionSource === "pdf_vector" ||
      (it.extractionSource === "visual_search" && Boolean(it.sourceEvidence?.match(/^(السطر المقروء:|Line read:)/)));
    logBulk(stamped, takeoffItems.filter((it) => replaced.has(it.sheetId) && isAutoLine(it)), "items.extracted", tr("استُبدل بحصر تلقائي جديد"));
    updateActiveProject((p) => ({
      ...p,
      takeoffItems: [
        ...stamped,
        ...p.takeoffItems.filter((it) => !(replaced.has(it.sheetId) && (
          it.extractionSource === "cad_geometry" || it.extractionSource === "pdf_vector" ||
          (it.extractionSource === "visual_search" && it.sourceEvidence?.match(/^(السطر المقروء:|Line read:)/))
        ))),
      ],
    }));
    // The raw number of unconfirmed readings (often 100+ line totals and labels) only alarms; say what to do instead.
    const flagged = fresh.filter((i) => i.reviewStatus === "needs_review").length;
    const n = fresh.length === 1 ? tr("بند واحد") : fresh.length === 2 ? tr("بندان") : tr("{0} بنود", [fresh.length]);
    return tr("أُضيف {0} من الجداول والمخططات.{1}{2}{3} {4} ما لم يُضف (أطوال خطوط وعلامات غير مؤكدة) تجده في «راجع» إن احتجته.", [n, flagged ? tr(" {0} منها «يحتاج مراجعة»: قراءة ناقصة أو مبنية على افتراض، والسبب مكتوب تحت البند.", [flagged]) : "", ocrLabels ? tr(" تم التقاط {0} رقم مطبوع.", [ocrLabels]) : "", ocrFailures ? tr(" تعذرت قراءة النص في {0} لوحة.", [ocrFailures]) : "", det.source.length ? tr("قرأت من المخطط: {0}.", [det.source.join(tr(" و "))]) : '']);
  };

  // Reverse Link: Inspect a takeoff item on its blueprint
  const handleInspectItemOnSheet = (item: TakeoffItem) => {
    const targetSheet = sheets.find((s) => s.id === item.sheetId) || currentSheet;
    if (targetSheet && targetSheet.id !== activeSheetId) {
      setActiveSheetId(targetSheet.id);
    }
    setFocusedItem(item);

    // Highlight matching visual tokens on blueprint if found
    if (targetSheet) {
      const tokens = getSheetVisualTokens(targetSheet);
      const searchKey = item.sourceDetails?.blockName || item.itemCode || "";
      if (searchKey && tokens.length > 0) {
        const matches = searchSheetTokens(tokens, searchKey);
        if (matches.length > 0) {
          setHighlightedTokens(matches);
          setHighlightLabel(searchKey);
        }
      }
    }

    setTab("viewer");
  };

  // Sheet handlers
  /**
   * After an upload the person wants quantities, not a drawing and a tool bar: read the new sheets at once and land on
   * the quantities table (all sheets together). The drawing stays one tap away from any row.
   */
  const readNewSheetsIntoTable = async (newSheets: BlueprintSheet[]) => {
    setActiveSheetId(newSheets[0].id);
    setItemsAllSheets(true);
    setDrawingOpen(false);
    setTab(openInViewerRef.current ? "viewer" : "items");
    openInViewerRef.current = false;
    setNotice(newSheets.length > 1 ? tr("جارٍ قراءة {0} لوحات وحصر الكميات…", [newSheets.length]) : tr("جارٍ قراءة المخطط وحصر الكميات…"));
    setReadMsg("");
    let msg: string;
    try { msg = await autoTakeoffAll(undefined, newSheets); }
    catch { msg = tr("تعذرت قراءة المخطط آلياً. اضغط «راجع» لاختيار الكميات بنفسك."); }
    setNotice(null);
    setReadMsg(msg); // stays above the table until the next read
  };

  /**
   * The same file uploaded twice doubled every count (two sets of identical sheets with identical codes).
   * Ask once: replace the old copy (its sheets and lines go) or skip the upload. Returns the old sheet ids to drop,
   * or null when the person chose not to add the file again. Also gives every incoming sheet a code no other sheet uses.
   */
  const settleIncoming = (incoming: BlueprintSheet[]): { drop: Set<string>; sheets: BlueprintSheet[] } | null => {
    const same = sheets.filter((s) => incoming.some((n) => n.fileName === s.fileName && n.fileSize === s.fileSize));
    const drop = new Set(same.map((s) => s.id));
    if (same.length) {
      const lines = takeoffItems.filter((i) => drop.has(i.sheetId));
      const priced = lines.filter((i) => i.unitPrice > 0).length;
      const ok = window.confirm(
        tr("الملف «{0}» مرفوع من قبل في هذا المشروع ({1} لوحة، {2} بند{3}).\n\n", [same[0].fileName, same.length, lines.length, priced ? tr("، منها {0} مسعّر", [priced]) : ""]) +
        tr("موافق: استبدال النسخة القديمة وبنودها بهذه وإعادة القراءة.\nإلغاء: عدم إضافة الملف مرة ثانية.")
      );
      if (!ok) return null;
    }
    const used = new Set(sheets.filter((s) => !drop.has(s.id)).map((s) => s.code));
    const renamed = incoming.map((s) => {
      let code = s.code;
      for (let k = 2; used.has(code); k++) code = `${s.code}-${k}`;
      used.add(code);
      return code === s.code ? s : { ...s, code };
    });
    return { drop, sheets: renamed };
  };

  const handleSheetCreated = (newSheet: BlueprintSheet) => {
    const settled = settleIncoming([newSheet]);
    if (!settled) return;
    pushUndoSnapshot();
    updateActiveProject((p) => ({
      ...p,
      sheets: [...p.sheets.filter((s) => !settled.drop.has(s.id)), ...settled.sheets],
      takeoffItems: p.takeoffItems.filter((i) => !settled.drop.has(i.sheetId)),
    }));
    void readNewSheetsIntoTable(settled.sheets);
  };

  /** ETABS / SAFE model: adds the model sheet and its concrete quantities in one step, then shows the table. */
  const handleModelImported = (incomingSheet: BlueprintSheet, items: TakeoffItem[], message: string) => {
    const settled = settleIncoming([incomingSheet]);
    if (!settled) return;
    const newSheet = settled.sheets[0];
    pushUndoSnapshot();
    const now = new Date().toISOString();
    const stamped = items.map((it) => {
      const status: ReviewStatus = it.reviewStatus || "extracted";
      return { ...it, sheetCode: newSheet.code, reviewStatus: status, auditLog: [{ timestamp: now, action: tr("قراءة نموذج إنشائي"), newQty: it.quantity, status }] };
    });
    updateActiveProject((p) => ({
      ...p,
      sheets: [...p.sheets.filter((s) => !settled.drop.has(s.id)), newSheet],
      takeoffItems: [...stamped, ...p.takeoffItems.filter((i) => !settled.drop.has(i.sheetId))],
    }));
    logBulk(stamped, takeoffItems.filter((i) => settled.drop.has(i.sheetId)), "items.extracted", tr("استُبدل بقراءة نموذج إنشائي"));
    setActiveSheetId(newSheet.id);
    setItemsAllSheets(true);
    setDrawingOpen(false);
    setTab("items");
    setNotice(message);
    window.setTimeout(() => setNotice(null), 7000);
  };

  const handleMultipleSheetsCreated = (newSheets: BlueprintSheet[]) => {
    if (newSheets.length === 0) return;
    const settled = settleIncoming(newSheets);
    if (!settled) return;
    pushUndoSnapshot();
    updateActiveProject((p) => ({
      ...p,
      sheets: [...p.sheets.filter((s) => !settled.drop.has(s.id)), ...settled.sheets],
      takeoffItems: p.takeoffItems.filter((i) => !settled.drop.has(i.sheetId)),
    }));
    void readNewSheetsIntoTable(settled.sheets);
  };

  const handleDeleteSheet = (sheetId: string) => {
    if (sheets.length <= 1) return;
    const target = sheets.find((s) => s.id === sheetId);
    const linkedCount = takeoffItems.filter((i) => i.sheetId === sheetId).length;
    const ok = window.confirm(
      tr("هل أنت متأكد من حذف اللوحة \"{0}\"؟ سيتم حذف ({1}) بند مرتبط بها (يمكنك التراجع لاحقاً من زر تراجع).", [target?.code || "", linkedCount])
    );
    if (!ok) return;

    pushUndoSnapshot();
    const remaining = sheets.filter((s) => s.id !== sheetId);
    updateActiveProject((p) => ({
      ...p,
      sheets: remaining,
      takeoffItems: p.takeoffItems.filter((i) => i.sheetId !== sheetId),
    }));
    if (activeSheetId === sheetId) setActiveSheetId(remaining[0].id);
  };

  const handleCalibrateSheet = (calibration: SheetCalibration, sheetId: string | undefined = currentSheet?.id) => {
    if (!sheetId) return;
    pushUndoSnapshot();
    updateActiveProject((p) => ({
      ...p,
      sheets: p.sheets.map((s) => (s.id === sheetId ? { ...s, calibration } : s)),
    }));
  };

  /** Markups drawn in the viewer are saved with their sheet (undo covers them like any other edit). */
  const handleSaveMarkups = (sheetId: string, markups: SheetMarkup[]) => {
    pushUndoSnapshot();
    updateActiveProject((p) => ({ ...p, sheets: p.sheets.map((s) => (s.id === sheetId ? { ...s, markups } : s)) }));
  };

  const handleAddMeasurementPin = (newPin: MeasurementPin) => {
    const sid = newPin.sheetId || currentSheet?.id;
    if (!sid) return;
    pushUndoSnapshot();
    updateActiveProject((p) => ({
      ...p,
      sheets: p.sheets.map((s) =>
        s.id === sid
          ? { ...s, measurementPins: [...(s.measurementPins || []), newPin] }
          : s
      ),
    }));
  };

  /** Clears every measurement drawn on a sheet; the items already added to the table stay (undo brings them back). */
  const handleClearPins = (sheetId: string) => {
    pushUndoSnapshot();
    updateActiveProject((p) => ({ ...p, sheets: p.sheets.map((s) => (s.id === sheetId ? { ...s, measurementPins: [] } : s)) }));
  };

  const handleRemoveMeasurementPin = (pinId: string) => {
    pushUndoSnapshot();
    updateActiveProject((p) => ({
      ...p,
      sheets: p.sheets.map((s) =>
        (s.measurementPins || []).some((pin) => pin.id === pinId)
          ? { ...s, measurementPins: (s.measurementPins || []).filter((pin) => pin.id !== pinId) }
          : s
      ),
    }));
  };

  /** One measurement into the table (from the viewer's «إضافة للجدول»); a measurement already there is not added twice. */
  const handleConvertPinToItem = (pin: MeasurementPin) => {
    const sheet = sheets.find((s) => s.id === pin.sheetId) || currentSheet;
    if (!sheet || isPinExported(pin, sheet, takeoffItems)) return;
    const seq = takeoffItems.filter((i) => i.sheetId === sheet.id && i.extractionSource === "manual_pin").length + 1;
    handleAddItem(pinToItem(pin, sheet, seq));
  };

  /**
   * «تصدير الكميات من المخطط»: every measurement of the sheet not yet in the table becomes an item (sheet, scale and unit
   * on it); lengths and areas of a sheet without a real scale are held back. One undo step; the totals update at once.
   */
  const handleExportSheetQuantities = (sheetId: string): { added: number; message: string; plan?: SheetExportPlan } => {
    const sheet = sheets.find((s) => s.id === sheetId);
    if (!sheet) return { added: 0, message: tr("لا توجد لوحة مفتوحة") };
    // Priced from the price list as it goes in (same matching as the takeoff), units checked against it.
    const plan = planSheetExport(sheet, takeoffItems, undefined, priceBook);
    if (plan.add.length) {
      pushUndoSnapshot();
      updateActiveProject((p) => ({ ...p, takeoffItems: [...plan.add, ...p.takeoffItems] }));
      logBulk(plan.add, [], "items.extracted", tr("ترحيل من المخطط"));
    }
    return { added: plan.add.length, message: exportMessage(plan, sheet), plan };
  };

  /** Approves several items at once (the assistant's proposal, after the person presses its button): one undo step. */
  const handleApproveMany = (ids: string[], reason: string): number => {
    const want = new Set(ids);
    const targets = takeoffItems.filter((i) => want.has(i.id) && i.reviewStatus !== "approved");
    if (!targets.length) return 0;
    void flushAudit();
    pushUndoSnapshot();
    const at = new Date().toISOString();
    const done = new Map<string, TakeoffItem>();
    for (const item of targets) {
      const plan = planItemEdit(activeProject.id, item, { ...item, reviewStatus: "approved", isVerified: true }, { reason });
      if (!plan.events.length) continue;
      void appendAuditEvents(plan.events);
      done.set(item.id, { ...plan.item, reviewedAt: at, lastModifiedReason: reason, auditLog: [...(item.auditLog || []), ...summarize(plan.events)] });
    }
    updateActiveProject((p) => ({ ...p, takeoffItems: p.takeoffItems.map((i) => done.get(i.id) || i) }));
    return done.size;
  };

  /** The assistant's actions, run only when the person presses the button it shows. */
  const handleAgentAction = (a: AgentAction): string => {
    if (a.kind === "export") return handleExportSheetQuantities(a.sheetId).message;
    if (a.kind === "openingSizes") {
      pushUndoSnapshot();
      updateActiveProject((p) => ({ ...p, metadata: { ...p.metadata, openingSizes: { ...(p.metadata.openingSizes || {}), ...a.sizes } } }));
      return tr("حُفظت مقاسات {0} فتحة. اسأل «كم الدهانات؟» لترى الجدران بعد الخصم.", [a.count]);
    }
    if (a.kind === "finishes") {
      const CAT = { floor: "أعمال الأرضيات والرخام والبورسلين", ceiling: "أعمال الدهانات والديكورات", wallPaint: "أعمال الدهانات والديكورات", wallWet: "أعمال الأرضيات والرخام والبورسلين" } as const;
      const now = new Date().toISOString();
      const fresh: TakeoffItem[] = a.lines.flatMap((l, i) => {
        const sh = sheets.find((s) => s.id === l.sheetId);
        if (!sh) return [];
        const item: TakeoffItem = {
          id: `item-fin-${Date.now()}-${i}`, sheetId: sh.id, sheetCode: sh.code, sheetTitle: sh.title,
          itemCode: `FIN-${String(takeoffItems.filter((x) => x.id.startsWith("item-fin-")).length + i + 1).padStart(2, "0")}`,
          description: `${finishName(l.work)} — ${l.floorName || sh.code}`, category: CAT[l.work], dimensionType: "area", location: sh.title, count: 1,
          quantity: l.quantity, unit: "م²", unitPrice: 0, totalPrice: 0, formula: l.formula,
          extractionSource: "manual_input", reviewStatus: "needs_review", sourceEvidence: tr("من مساحات الغرف المقاسة في العارض ({0} غرفة)", [l.rooms]),
          auditLog: [{ timestamp: now, action: tr("إنشاء البند"), newQty: l.quantity, status: "needs_review" }],
        };
        return [item];
      });
      if (!fresh.length) return tr("اللوحة غير موجودة في المشروع.");
      pushUndoSnapshot();
      void appendAuditEvents(fresh.map((it) => createdEvent(activeProject.id, it, "item.created")));
      updateActiveProject((p) => ({ ...p, takeoffItems: [...fresh, ...p.takeoffItems] }));
      return tr("أُضيف {0} بند تشطيب إلى الحصر بحالة «يحتاج مراجعة». يمكنك التراجع من زر التراجع.", [fresh.length]);
    }
    if (a.kind === "show") {
      const sh = sheets.find((s) => s.id === a.sheetId);
      if (!sh) return tr("اللوحة غير موجودة في المشروع.");
      const tokens = getSheetVisualTokens(sh);
      const ids = a.tokenIds ? new Set(a.tokenIds) : null;
      const exact = ids ? tokens.filter((x) => ids.has(x.id)) : tokens.filter((x) => x.text.replace(/\s+/g, "").toUpperCase() === a.mark);
      const matches = exact.length || ids ? exact : searchSheetTokens(tokens, a.mark);
      if (sh.id !== activeSheetId) { keepHighlightRef.current = sh.id; setActiveSheetId(sh.id); }
      setFocusedItem(null);
      setHighlightedTokens(matches);
      setHighlightLabel(a.mark);
      setAssistantOpen(false);
      setTab("viewer");
      return tr("عُرضت {0} علامة «{1}» على اللوحة {2}.", [matches.length, a.mark, sh.code]);
    }
    if (a.kind === "price") {
      const r = applyBook(takeoffItems, priceBook, "empty");
      if (!r.changed) return tr("لا بنود جديدة تأخذ سعراً من قائمة الأسعار.");
      pushUndoSnapshot();
      updateActiveProject((p) => ({ ...p, takeoffItems: applyBook(p.takeoffItems, priceBook, "empty").items }));
      return tr("سُعّر {0} بند من قائمة الأسعار. يمكنك التراجع من زر التراجع.", [r.changed]);
    }
    if (a.kind === "steel") {
      const sheet = viewerSheet || currentSheet;
      if (!sheet) return tr("لا توجد لوحة مفتوحة");
      handleAddItem({
        id: `item-steel-${Date.now()}`, sheetId: sheet.id, sheetCode: sheet.code, sheetTitle: sheet.title,
        itemCode: `STL-${String(takeoffItems.filter((i) => i.id.startsWith("item-steel-")).length + 1).padStart(2, "0")}`,
        description: a.description, category: "أعمال حديد التسليح", dimensionType: "count", location: sheet.title, count: 1,
        quantity: a.tons, unit: "طن", unitPrice: 0, totalPrice: 0, formula: a.formula,
        extractionSource: "manual_input", reviewStatus: "needs_review", sourceEvidence: tr("من حاسبة وكيل الحديد"),
      });
      return tr("أُضيف «{0}» بكمية {1} طن إلى الحصر. يمكنك التراجع من زر التراجع.", [a.description, a.tons]);
    }
    const n = handleApproveMany(a.ids, tr("اعتماد من المساعد بعد المراجعة"));
    return n ? tr("اعتُمد {0} بند. يمكنك التراجع من زر التراجع.", [n]) : tr("لا بنود تغيّرت.");
  };

  // Project Manager handlers
  const handleCreateProject = (prj: ProjectRecord) => {
    if (!prj.metadata.contractorName && company.name) {
      prj = { ...prj, metadata: { ...prj.metadata, contractorName: company.name } };
    }
    setProjects((prev) => [prj, ...prev]);
    setActiveProjectId(prj.id);
    setActiveSheetId(prj.sheets[0]?.id || "");
    setHistoryStack([]);
    setDrawingOpen(false);
    setTab("home");
  };
  /** «+ مشروع جديد»: an empty project, opened, with the upload window already up — the drawings come first. */
  const startNewProject = () => {
    handleCreateProject(newProjectRecord(projects.length));
    setIsUploadOpen(true);
  };
  const openProject = (id: string) => {
    if (id !== activeProjectId) { void flushAudit(); setActiveProjectId(id); setHistoryStack([]); setActiveSheetId(projects.find((p) => p.id === id)?.sheets[0]?.id || ""); }
    setDrawingOpen(false);
    setTab("home");
  };
  /** Review happens beside the drawing: open the first sheet that still has items under review. */
  const openReview = () => {
    const pend = takeoffItems.find((i) => i.reviewStatus !== "rejected" && !(i.reviewStatus === "approved" || i.isVerified));
    const sh = sheets.find((x) => x.id === pend?.sheetId) || currentSheet;
    if (!sh) return;
    setActiveSheetId(sh.id);
    setTab("viewer");
  };

  const handleDuplicateProject = (prjId: string) => {
    const src = projects.find((p) => p.id === prjId);
    if (!src) return;
    // Immutable data can be shared by reference between the original and the copy.
    const copy: ProjectRecord = {
      ...src,
      id: `prj-copy-${Date.now()}`,
      metadata: { ...src.metadata, projectName: tr("{0} (نسخة)", [src.metadata.projectName]) },
      updatedAt: new Date().toISOString(),
      schemaVersion: PROJECT_SCHEMA_VERSION,
    };
    setProjects((prev) => [copy, ...prev]);
    setActiveProjectId(copy.id);
    // The contract files are stored per project: the copy gets its own.
    void copyProjectFiles(src.id, copy.id, projectFileIds(src));
  };

  /** Deletes a project after the person confirmed it on screen; its drawings and history are freed from the device. */
  /** Builds a project's quantity table (all lines, or the ones picked), downloads it and keeps a copy in the project. */
  const exportTable = async (projectId: string, chosen?: TakeoffItem[]) => {
    const p = projects.find((x) => x.id === projectId);
    if (!p) return;
    const all = p.takeoffItems.filter(isExportable);
    const items = (chosen ?? p.takeoffItems).filter(isExportable);
    if (!items.length) {
      window.alert(tr("لا توجد بنود حصر لتصديرها. أضف الكميات أو اقرأ اللوحات أولاً، ثم أعد تصدير Excel."));
      return;
    }
    // The takeoff audit first: with critical gaps the table goes out only on the person's explicit go-ahead.
    if (!confirmDespiteGaps({ items: p.takeoffItems, sheets: p.sheets, taxRate: p.metadata.taxRate, currency: p.metadata.currencySymbol, book: priceBook })) return;
    // The quotation sheets are the pricing as it is shown (الجدول الأساسي with its missing items); the detail sheet keeps every takeoff line.
    const priced = pricingLines(items, priceBook, usesStandardTable(p.metadata, p.takeoffItems));
    let bytes: Uint8Array;
    try {
      bytes = buildBoqWorkbookBytes(p.metadata, p.sheets, items, company, priced);
    } catch (e) {
      notify(tr("تعذّر إنشاء ملف Excel: ") + String((e as { message?: string })?.message || e), true);
      return;
    }
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    // Local date and time, so a table made after midnight is not named with yesterday's date.
    const when = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
    const name = `${safeFileName(`BOQ_${p.metadata.projectCode || p.metadata.projectName}`)}_${when}.xlsx`;
    downloadXlsx(bytes, name);
    const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const id = `tb-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsDataURL(new Blob([bytes as BlobPart], { type }));
      });
      await saveProjectFile(p.id, id, dataUrl);
    } catch {
      notify(tr("نُزّل الجدول، لكن تعذّر حفظ نسخة منه على هذا الجهاز."), true);
      return;
    }
    const table: SavedTable = {
      id, name, type, size: bytes.length, addedAt: now.toISOString(), items: items.length,
      total: Math.round(priced.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.unitPrice) || 0), 0) * 100) / 100,
      scope: items.length < all.length ? "selection" : "all",
    };
    setProjects((prev) => prev.map((x) => (x.id === p.id ? { ...x, tables: [...(x.tables ?? []), table] } : x)));
  };
  const downloadTable = async (projectId: string, t: SavedTable) => {
    const url = await loadProjectFile(projectId, t.id).catch(() => null);
    if (!url) { notify(tr("لم يُعثر على «{0}» على هذا الجهاز.", [t.name]), true); return; }
    void saveBlob(await (await fetch(url)).blob(), t.name);
  };
  const deleteTable = (projectId: string, t: SavedTable) => {
    setProjects((prev) => prev.map((x) => (x.id === projectId ? { ...x, tables: (x.tables ?? []).filter((y) => y.id !== t.id) } : x)));
    void deleteProjectFile(projectId, t.id).catch(() => undefined);
  };
  /** Opens a project (if not open yet) on one of its screens or drawings. */
  const goToProject = (projectId: string, to: Tab, sheetId?: string) => {
    if (projectId !== activeProjectId) {
      void flushAudit();
      setActiveProjectId(projectId);
      setHistoryStack([]);
      setItemsAllSheets(true);
    }
    const p = projects.find((x) => x.id === projectId);
    setActiveSheetId(sheetId || (projectId !== activeProjectId ? p?.sheets[0]?.id || "" : activeSheetId));
    setDrawingOpen(false);
    setTab(to);
  };

  const handleDeleteProject = (prjId: string) => {
    if (!projects.some((p) => p.id === prjId)) return;
    void flushAudit();
    // The app always has one open project: deleting the last one leaves a fresh empty project.
    const remaining = projects.length > 1 ? projects.filter((p) => p.id !== prjId) : [newProjectRecord(0)];
    setProjects(remaining);
    if (activeProject.id === prjId) {
      setActiveProjectId(remaining[0].id);
      setActiveSheetId(remaining[0].sheets[0]?.id || "");
      setHistoryStack([]);
      setDrawingOpen(false);
    }
    void purgeProjectFromStorage(prjId);
    void deleteProjectEvents(prjId);
  };
  const handleRenameProject = (prjId: string, name: string) => {
    const projectName = name.trim();
    if (!projectName) return;
    setProjects((prev) => prev.map((p) => (p.id === prjId && p.metadata.projectName !== projectName
      ? { ...p, metadata: { ...p.metadata, projectName }, updatedAt: new Date().toISOString() } : p)));
  };

  if (!storageReady) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-600" style={{ background: "var(--paper)" }} dir={dir()} role="status">
        <div className="flex flex-col items-center gap-4 qto-fade-in">
          <div className="qto-spinner" aria-hidden="true" />
          <span className="text-sm">{tr("جارٍ فتح مشاريعك…")}</span>
        </div>
      </div>
    );
  }

  // Contract and phases belong to the open project: the menu shows it as «الرئيسية».
  // The project's own screens (reached from its folder on «الرئيسية») light up «الرئيسية»; the menu's
  // «المخططات» and «الكميات» are the libraries of every project.
  const navTab: Tab = tab === "projects" || tab === "contract" || tab === "phases" || tab === "sheets" || tab === "items" ? "home" : tab;
  // «الرئيسية» in the menu always lands on the list of projects.
  const goTab = (t: Tab) => { setDrawingOpen(false); setTab(t === "home" ? "projects" : t); };
  // Menu badges count the libraries: drawings and tables of every project.
  const libraryCounts = {
    drawings: projects.reduce((n, p) => n + p.sheets.filter((x) => x.fileName !== "لم يتم رفع ملف بعد").length, 0),
    tables: projects.reduce((n, p) => n + (p.tables?.length ?? 0), 0),
  };
  const approvedSubtotal = buildQuotation(takeoffItems.filter((i) => i.reviewStatus === "approved" || !!i.isVerified), metadata.taxRate).subtotal;

  return (
    <div className="app-shell min-h-screen text-slate-900 flex flex-col font-sans" dir={dir()}>
      <SideNav
        tab={navTab}
        onTab={goTab}
        counts={libraryCounts}
        projectName={projectTitle(metadata.projectName)}
        onPriceBook={() => setPriceBookOpen(true)}
        onSettings={() => setIsAppSettingsOpen(true)}
      />

      <main key={tab} ref={mainRef} className="flex-1 w-full md:ps-64 pt-4 pb-28 md:pb-10 qto-view-in print:p-0">
        <div className={`mx-auto w-full px-4 md:px-8 md:pt-4 ${tab === "home" || tab === "sheets" || tab === "contract" || tab === "phases" ? "max-w-3xl" : tab === "projects" ? "max-w-4xl" : "max-w-3xl md:max-w-6xl"}`}>
          {tab === "projects" && (
            <ProjectsScreen
              projects={projects}
              activeId={activeProject.id}
              onOpen={openProject}
              onNew={startNewProject}
              onManage={() => setIsProjectsOpen(true)}
              onRename={handleRenameProject}
              onDelete={handleDeleteProject}
              onPriceBook={() => setPriceBookOpen(true)}
              onSettings={() => setIsAppSettingsOpen(true)}
            />
          )}
          {tab === "contract" && (
            <ContractScreen
              projectId={activeProject.id}
              metadata={metadata}
              contract={activeProject.contract}
              phases={activeProject.phases}
              quotationSubtotal={approvedSubtotal}
              onChange={(fn) => updateActiveProject((p) => ({ ...p, contract: fn(p.contract ?? { files: [] }) }))}
              onBack={() => setTab("home")}
              onPhases={() => setTab("phases")}
            />
          )}
          {tab === "phases" && (
            <PhasesScreen
              metadata={metadata}
              phases={activeProject.phases}
              contract={activeProject.contract}
              onChange={(fn) => updateActiveProject((p) => ({ ...p, phases: fn(p.phases ?? []) }))}
              onBack={() => setTab("home")}
              onContract={() => setTab("contract")}
            />
          )}
          {tab === "home" && (
            <HomeScreen
              contract={activeProject.contract}
              phases={activeProject.phases}
              metadata={metadata}
              sheets={sheets.filter((x) => x.fileName !== "لم يتم رفع ملف بعد")}
              items={takeoffItems}
              onTab={setTab}
              onUpload={() => setIsUploadOpen(true)}
              onQuotation={() => setIsQuotationOpen(true)}
              onExcel={exportSelectedToExcel}
              onAutoAll={autoTakeoffAll}
              onProjectSettings={() => setProjectSettingsOpen(true)}
              onReview={openReview}
              onBack={() => setTab("projects")}
              projectId={activeProject.id}
            />
          )}

          {tab === "drawings" && (
            <DrawingsLibraryScreen
              projects={projects}
              activeId={activeProject.id}
              onOpenSheet={(pid, sid) => goToProject(pid, "viewer", sid)}
              onOpenProject={(pid) => goToProject(pid, "sheets")}
              onUpload={() => setIsUploadOpen(true)}
            />
          )}
          {tab === "tables" && (
            <TablesLibraryScreen
              projects={projects}
              activeId={activeProject.id}
              onOpenTable={(pid) => goToProject(pid, "items")}
              onExport={(pid) => exportTable(pid)}
              onDownload={downloadTable}
              onDelete={deleteTable}
            />
          )}
          {tab === "sheets" && (
            <SheetsScreen
              sheets={sheets.filter((x) => x.fileName !== "لم يتم رفع ملف بعد")}
              items={takeoffItems}
              currencySymbol={td(metadata.currencySymbol)}
              onOpen={(id) => {
                setActiveSheetId(id);
                setTab("viewer");
              }}
              onDelete={handleDeleteSheet}
              onUpload={() => setIsUploadOpen(true)}
              onProjects={() => setIsProjectsOpen(true)}
            />
          )}

          {tab === "items" && (
            <ItemsScreen
              sheets={sheets}
              items={takeoffItems}
              activeSheetId={itemsAllSheets ? "" : currentSheet?.id || ""}
              onSelectSheet={(id) => { if (id) { setActiveSheetId(id); setItemsAllSheets(false); } else setItemsAllSheets(true); }}
              onAnalyze={openAnalyze}
              onAuto={() => autoTakeoffAll(itemsAllSheets ? undefined : currentSheet?.id)}
              onAddItems={(its) => its.forEach(handleAddItem)}
              onReplaceItems={(ids, its) => { its.forEach(handleAddItem); if (ids.length) updateActiveProject((p) => ({ ...p, takeoffItems: p.takeoffItems.filter((x) => !ids.includes(x.id)) })); }}
              onGoSheets={() => setTab("sheets")}
              readMsg={readMsg}
              onExcel={exportSelectedToExcel}
              onUndo={historyStack.length ? handleUndo : undefined}
              structural={sheets.length ? metadata.structural || {} : undefined}
              onStructural={(v) => {
                setMetadata((m) => ({ ...m, structural: v }));
                return autoTakeoffAll(itemsAllSheets ? undefined : currentSheet?.id, sheets, v);
              }}
            >
              {currentSheet && (
                <TakeoffTable
                  sheet={itemsAllSheets && sheets.length > 1
                    ? { ...currentSheet, code: tr("الكل"), title: metadata.projectName || tr("كل اللوحات"), fileName: tr("{0} لوحة", [sheets.length]) }
                    : currentSheet}
                  combined={itemsAllSheets && sheets.length > 1}
                  items={itemsAllSheets ? takeoffItems : currentSheetItems}
                  onAddItem={handleAddItem}
                  onUpdateItem={handleUpdateItem}
                  onDeleteItem={handleDeleteItem}
                  onDeleteMany={handleDeleteMany}
                  currencySymbol={td(metadata.currencySymbol)}
                  onOpenVisualSearch={openVisualSearch}
                  onOpenExtractionModal={openExtraction}
                  onInspectItemOnSheet={handleInspectItemOnSheet}
                  onImportExcelItems={handleApplyExtractedItems}
                  onUpdateStatus={handleUpdateItemStatus}
                  onShowHistory={setHistoryItem}
                />
              )}
            </ItemsScreen>
          )}

          {tab === "price" && (
            <div className="flex flex-col gap-4">
              <header className="pt-1">
                <h1 className="text-[26px] leading-tight font-extrabold text-slate-900">{tr("التسعير")}</h1>
                <p className="mt-0.5 text-[13px] text-slate-500 font-semibold">{tr("أسعار الوحدات والإجماليات وعرض السعر")}</p>
              </header>
              <BOQView
                metadata={metadata}
                setMetadata={setMetadata}
                sheets={sheets}
                takeoffItems={takeoffItems}
                onUpdateItem={handleUpdateItem}
                onAddItem={handleAddItem}
                company={company}
                onOpenQuotation={() => setIsQuotationOpen(true)}
                onOpenSettings={() => setIsSettingsOpen(true)}
                onOpenPriceBook={() => setPriceBookOpen(true)}
                onExportExcel={() => void exportTable(activeProject.id)}
                priceBook={priceBook}
                onPriceBookChange={changePriceBook}
              />
            </div>
          )}
        </div>
      </main>

      <BottomNav
        tab={navTab}
        onTab={goTab}
        counts={libraryCounts}
      />

      {tab === "viewer" && (
        <DrawingScreen
          embedded
          onAssistant={() => setAssistantOpen(true)}
          exportPending={viewerSheet ? planSheetExport(viewerSheet, takeoffItems).add.length : 0}
          onExport={() => setExportKey((k) => k + 1)}
          onOpenFile={() => { openInViewerRef.current = true; setIsUploadOpen(true); }}
          sheet={viewerSheet || null}
          sheets={sheets}
          itemCount={currentSheetItems.length}
          onBack={() => setTab("sheets")}
          onSelectSheet={setActiveSheetId}
          onAnalyze={() => setIsAnalyzeOpen(true)}
          onAuto={() => autoTakeoffAll(viewerSheet!.id)}
          focusedId={focusedItem?.id}
          side={
            <SheetItemsPanel
              className="flex h-full w-full"
              sheets={sheets}
              activeSheetId={viewerSheet?.id || ""}
              onSelectSheet={(id) => { setFocusedItem(null); setActiveSheetId(id); }}
              allItems={takeoffItems}
              focusedId={focusedItem?.id}
              onSelect={handleInspectItemOnSheet}
              onSetStatus={(it, st) => handleUpdateItemStatus(it, st, st === "rejected" ? undefined : tr("من لوحة المخطط"))}
              onDetails={setHistoryItem}
            />
          }
        >
          {viewerSheet && (() => {
            const files = sheets.filter(hasFile);
            const sheetB = split ? files.find((x) => x.id === splitSheetId) || files.find((x) => x.id !== viewerSheet.id) || viewerSheet : null;
            const setSplitMode = (d: "row" | "col" | null) => {
              setSplit(d);
              if (d && !splitSheetId) setSplitSheetId((files.find((x) => x.id !== viewerSheet.id) || viewerSheet).id);
              if (!d) setActivePane("a");
            };
            const paneB = sheetB && (
              <BlueprintViewer
                key={`b-${sheetB.id}`}
                sheet={sheetB}
                siblings={files}
                startSideClosed
                active={activePane === "b"}
                onActivate={() => setActivePane("b")}
                split={split}
                onSplit={setSplitMode}
                onSelectSheet={(id) => setSplitSheetId(id)}
                onClearPins={() => handleClearPins(sheetB.id)}
                onSaveMarkups={(m) => handleSaveMarkups(sheetB.id, m)}
                onAddMeasurementPin={handleAddMeasurementPin}
                onRemoveMeasurementPin={handleRemoveMeasurementPin}
                onConvertPinToItem={handleConvertPinToItem}
                sheetItems={takeoffItems.filter((i) => i.sheetId === sheetB.id)}
                onExportQuantities={() => handleExportSheetQuantities(sheetB.id)}
                onPlanExport={() => planSheetExport(sheetB, takeoffItems, undefined, priceBook)}
                onOpenTakeoff={() => setTab("items")}
                onCalibrateSheet={(c) => handleCalibrateSheet(c, sheetB.id)}
                onOpenVisualSearch={openVisualSearch}
              />
            );
            const paneA = <BlueprintViewer
            active={!split || activePane === "a"}
            onActivate={() => setActivePane("a")}
            split={split}
            onSplit={setSplitMode}
            sheet={viewerSheet}
            siblings={sheets.filter(hasFile)}
            onSelectSheet={(id) => { setFocusedItem(null); setActiveSheetId(id); }}
            onDeleteSheet={sheets.length > 1 ? () => handleDeleteSheet(viewerSheet.id) : undefined}
            onClearPins={() => handleClearPins(viewerSheet.id)}
            onOpenFile={() => { openInViewerRef.current = true; setIsUploadOpen(true); }}
            onSaveMarkups={(m) => handleSaveMarkups(viewerSheet.id, m)}
            onAddMeasurementPin={handleAddMeasurementPin}
            onRemoveMeasurementPin={handleRemoveMeasurementPin}
            onConvertPinToItem={handleConvertPinToItem}
            sheetItems={takeoffItems.filter((i) => i.sheetId === viewerSheet.id)}
            onExportQuantities={() => handleExportSheetQuantities(viewerSheet.id)}
            onPlanExport={() => planSheetExport(viewerSheet, takeoffItems, undefined, priceBook)}
            openExportKey={exportKey}
            onOpenTakeoff={() => setTab("items")}
            onCalibrateSheet={handleCalibrateSheet}
            onOpenVisualSearch={openVisualSearch}
            onOpenExtractionModal={openExtraction}
            highlightedTokens={highlightedTokens}
            highlightLabel={highlightLabel}
            onClearHighlights={() => {
              setHighlightedTokens([]);
              setHighlightLabel("");
            }}
            focusedItem={focusedItem}
            onCloseFocusedItem={() => setFocusedItem(null)}
            onUpdateFocusedItemStatus={handleUpdateItemStatus}
          />;
            if (!paneB) return paneA;
            // Side by side on wide screens (one above the other on phones), or one above the other.
            return (
              <div className={`flex h-full w-full gap-1 ${split === "row" ? "flex-col md:flex-row" : "flex-col"}`} style={{ background: "var(--line)" }}>
                <div className="relative min-h-0 min-w-0 flex-1">{paneA}</div>
                <div className="relative min-h-0 min-w-0 flex-1">{paneB}</div>
              </div>
            );
          })()}
        </DrawingScreen>
      )}

      <UploadModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onSheetCreated={handleSheetCreated}
        onMultipleSheetsCreated={handleMultipleSheetsCreated}
        onModelImported={handleModelImported}
        existingItemCount={takeoffItems.length}
        existingCodes={sheets.map((s) => s.code)}
      />

      {currentSheet && (
        <VisualSearchModal
          isOpen={isVisualSearchOpen}
          onClose={() => setIsVisualSearchOpen(false)}
          activeSheet={currentSheet}
          onAddTakeoffItem={handleAddItem}
          onHighlightTokens={(tokens, label) => {
            setHighlightedTokens(tokens);
            setHighlightLabel(label);
          }}
        />
      )}

      {currentSheet && currentSheet.fileType === "pdf" && (
        <PdfVectorModal
          isOpen={isExtractionModalOpen}
          onClose={() => setIsExtractionModalOpen(false)}
          sheet={currentSheet}
          siblings={sheets}
          onAddItems={handleApplyExtractedItems}
        />
      )}

      {currentSheet && (
        <AnalyzeSheetModal
          key={currentSheet.id}
          isOpen={isAnalyzeOpen}
          onClose={() => setIsAnalyzeOpen(false)}
          sheet={currentSheet}
          existingItemsCount={takeoffItems.length}
          previousCadCount={takeoffItems.filter((it) => it.sheetId === currentSheet.id && (it.extractionSource === "cad_geometry" || it.extractionSource === "pdf_vector")).length}
          onAddItems={handleApplyExtractedItems}
          onOpenAdvanced={openExtraction}
        />
      )}

      {currentSheet && currentSheet.fileType !== "pdf" && (
        <QuantityExtractionModal
          isOpen={isExtractionModalOpen}
          onClose={() => setIsExtractionModalOpen(false)}
          activeSheet={currentSheet}
          existingTakeoffItems={takeoffItems}
          onAddExtractedItems={handleApplyExtractedItems}
        />
      )}

      {exportPickerOpen && (
        <ExportPickerModal
          items={takeoffItems}
          onClose={() => setExportPickerOpen(false)}
          onExport={(chosen) => void exportTable(activeProject.id, chosen)}
        />
      )}


      {historyItem && (
        <ItemHistoryModal projectId={activeProject.id} item={takeoffItems.find((i) => i.id === historyItem.id) || historyItem} onClose={() => setHistoryItem(null)} />
      )}

      {notice && (
        <div className="fixed inset-x-3 bottom-24 sm:bottom-6 z-[60] mx-auto max-w-sm rounded-xl bg-slate-900 text-white text-sm font-semibold px-4 py-3 shadow-2xl text-center qto-fade-in print:hidden" role="status">
          {notice}
        </div>
      )}

      <ProjectManagerModal
        isOpen={isProjectsOpen}
        onClose={() => setIsProjectsOpen(false)}
        projects={projects}
        activeProjectId={activeProject.id}
        onSelectProject={openProject}
        onCreateProject={handleCreateProject}
        onDuplicateProject={handleDuplicateProject}
        onDeleteProject={handleDeleteProject}
        onImportProject={handleCreateProject}
      />

      {projectSettingsOpen && <ProjectSettingsModal metadata={metadata} setMetadata={setMetadata} onClose={() => setProjectSettingsOpen(false)} />}

      {priceBookOpen && (
        <PriceBookModal book={priceBook} onChange={changePriceBook} projects={projects} activeProject={activeProject} onApplyAll={() => applyPricesToAllProjects()} onAddItems={currentSheet ? (its) => its.forEach(handleAddItem) : undefined} onClose={() => setPriceBookOpen(false)} />
      )}

      <AppSettingsModal
        isOpen={isAppSettingsOpen}
        onClose={() => setIsAppSettingsOpen(false)}
        onCompany={() => { setIsAppSettingsOpen(false); setIsSettingsOpen(true); }}
        appVersion={APP_VERSION}
        appBuild={APP_BUILD}
      />
      <CompanySettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        profile={company}
        onSave={handleSaveCompany}
        appVersion={APP_VERSION}
      />
      <QuotationModal
        isOpen={isQuotationOpen}
        onClose={() => setIsQuotationOpen(false)}
        metadata={metadata}
        company={company}
        items={pricingLines(takeoffItems, priceBook, usesStandardTable(metadata, takeoffItems))}
        audit={{ items: takeoffItems, sheets, taxRate: metadata.taxRate, currency: metadata.currencySymbol, book: priceBook }}
        saved={activeProject.quotation}
        onSave={(q) => setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? { ...p, quotation: q } : p)))}
        onOpenSettings={() => {
          setIsQuotationOpen(false);
          setIsSettingsOpen(true);
        }}
      />
      {tab !== "viewer" && <SaveStatusBar
        notice={storageNotice && `${storageNotice.kind}` !== noticeDismissed ? storageNotice : null}
        onBackup={handleBackupActive}
        onDismiss={() => {
          if (!storageNotice) return;
          setNoticeDismissed(storageNotice.kind);
          try { localStorage.setItem(`qto-snooze-${storageNotice.kind}`, String(Date.now() + 3 * 24 * 3600 * 1000)); } catch { /* ignore */ }
        }}
      />}
      {/* The private on-device assistant: reads the open project and suggests; off the viewer so it never covers the drawing tools. */}
      {activeProject && <AssistantPanel project={{ metadata, sheets, items: takeoffItems }} openSheetId={tab === "viewer" ? viewerSheet?.id : currentSheet?.id}
        book={priceBook} onAction={handleAgentAction} launcher={tab !== "viewer"} open={assistantOpen} onOpenChange={setAssistantOpen} />}
      <OfflineIndicator />
    </div>
  );
}
