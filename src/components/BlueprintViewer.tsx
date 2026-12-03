import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  ZoomIn,
  ZoomOut,
  MousePointer,
  Hash,
  Ruler,
  Square,
  Layers,
  ScanSearch,
  Eye,
  EyeOff,
  MapPin,
  CheckCircle2,
  SlidersHorizontal,
  PlusCircle,
  X,
  Calculator,
  ShieldCheck,
  AlertTriangle,
  XCircle,
  History,
  Undo2,
  Copy,
  Type,
  Spline,
  Pentagon,
  Expand,
  Maximize2,
  Minimize2,
  Contrast,
  Search,
  Crosshair,
} from "lucide-react";
import {
  BlueprintSheet,
  MeasurementPin,
  SheetCalibration,
  VisualSearchToken,
  TakeoffItem,
  ReviewStatus,
} from "../types";
import { sampleDrawingsSvg } from "../data/sampleBlueprints";
import { renderDxfToCanvas, dxfMetersPerCanvasPixel, ParsedDxfResult, DXF_DARK_BG, getLayerColor } from "../utils/dxfParser";
import { onPaperColor } from "../utils/paperColor";
import { ptToMetres, stagePxPerPt } from "../utils/pdfPlan";
import { pdfScaleDenominator, staleScale } from "../utils/sheetScale";
import { loadGeometry, pageGeometryKey, PageGeometry } from "../utils/sheetGeometry";
import { closedShapeAt, similarLines, similarSymbols, textMatches } from "../utils/smartTakeoff";
import { buildDxfToolData, sameBlockInserts, pickPrim } from "../utils/dxfGeometry";
import { t as tr, dir, td } from "../i18n";

interface BlueprintViewerProps {
  sheet: BlueprintSheet;
  onAddMeasurementPin: (pin: MeasurementPin) => void;
  onRemoveMeasurementPin: (pinId: string) => void;
  onConvertPinToItem: (pin: MeasurementPin) => void;
  onCalibrateSheet: (calibration: SheetCalibration) => void;
  onOpenVisualSearch: () => void;
  onOpenExtractionModal?: () => void;
  highlightedTokens?: VisualSearchToken[];
  highlightLabel?: string;
  onClearHighlights?: () => void;
  focusedItem?: TakeoffItem | null;
  onCloseFocusedItem?: () => void;
  onUpdateFocusedItemStatus?: (item: TakeoffItem, status: ReviewStatus, reason?: string) => void;
}

type ToolMode = "select" | "calibrate" | "count" | "length" | "area" | SmartMode;
/** Tools that read the drawn geometry: tap one thing, the app finds the rest. */
type SmartMode = "symbols" | "lines" | "shape" | "text";
const SMART_MODES: string[] = ["symbols", "lines", "shape", "text"];
const SMART_HINT: Record<SmartMode, string> = {
  symbols: tr("اضغط على رمز واحد (عمود، قاعدة، نقطة إنارة…) فيُعدّ كل رمز مطابق له في اللوحة"),
  lines: tr("اضغط على خط واحد فيُجمع طول كل الخطوط المرسومة بنفس اللون والنوع"),
  shape: tr("اضغط داخل شكل مغلق مرسوم (غرفة، بلاطة، تهشير) فتُحسب مساحته"),
  text: tr("اضغط على علامة مكتوبة (مثل C2 أو D1) فيُعدّ كل مكان كُتبت فيه في اللوحة"),
};
/** What a smart tool found (stage fractions), waiting for the person to name and add it. */
interface SmartResult {
  kind: SmartMode;
  type: "length" | "area" | "count";
  value: number;
  unit: string;
  label: string;
  note: string;
  points: { x: number; y: number }[];
  segs?: string;
  poly?: { x: number; y: number }[];
}

/** Short Arabic unit name for the scale chip (e.g. "مم"), marked when it was inferred rather than written in the file. */
function dxfUnitShort(d: ParsedDxfResult): string {
  const u = d.unitInfo;
  const name = u?.code === 4 ? td("مم") : u?.code === 5 ? td("سم") : u?.code === 6 ? td("م") : u?.code === 1 ? tr("بوصة") : u?.code === 2 ? tr("قدم") : tr("؟");
  return u?.guessed ? tr("{0}، مستنتج", [name]) : name;
}

const STAGE_W = 1000;
const STAGE_H = 700;

/** Quick names for a measurement, with the BOQ section each one belongs to. */
const QUICK: Record<"length" | "area" | "count", { name: string; category: string }[]> = {
  length: [
    { name: tr("جدار بلوك"), category: "أعمال المباني والبلوك" },
    { name: tr("ميدة خرسانية"), category: "أعمال خرسانية مسلحة وعادية" },
    { name: tr("أنبوب صرف"), category: "أعمال التغذية والصرف الصحي" },
    { name: tr("تمديد كهرباء"), category: "أعمال التمديدات الكهربائية والإنارة" },
  ],
  area: [
    { name: tr("أرضية"), category: "أعمال الأرضيات والرخام والبورسلين" },
    { name: tr("لياسة"), category: "أعمال البياض والتشطيبات الداخلية" },
    { name: tr("دهان"), category: "أعمال الدهانات والديكورات" },
    { name: tr("بلاطة سقف"), category: "أعمال خرسانية مسلحة وعادية" },
  ],
  count: [
    { name: tr("باب"), category: "أعمال الأبواب والشبابيك والألمنيوم" },
    { name: tr("نافذة"), category: "أعمال الأبواب والشبابيك والألمنيوم" },
    { name: tr("نقطة إنارة"), category: "أعمال التمديدات الكهربائية والإنارة" },
    { name: tr("عمود"), category: "أعمال خرسانية مسلحة وعادية" },
  ],
};
const TYPE_LABEL = { length: tr("مسافة"), area: tr("مساحة"), count: tr("عدّ") } as const;

export const BlueprintViewer: React.FC<BlueprintViewerProps> = ({
  sheet,
  onAddMeasurementPin,
  onRemoveMeasurementPin,
  onConvertPinToItem,
  onCalibrateSheet,
  onOpenVisualSearch,
  onOpenExtractionModal,
  highlightedTokens = [],
  highlightLabel = "",
  onClearHighlights,
  focusedItem = null,
  onCloseFocusedItem,
  onUpdateFocusedItemStatus,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dxfCanvasRef = useRef<HTMLCanvasElement>(null);

  const [toolMode, setToolMode] = useState<ToolMode>("select");
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const [activePoints, setActivePoints] = useState<{ x: number; y: number }[]>([]);
  const [size, setSize] = useState({ w: STAGE_W, h: STAGE_H });
  // Aspect of the page image as drawn: tells a rotated page apart on sheets read before the rotation was kept.
  const [loadedImage, setLoadedImage] = useState<{ url?: string; aspect: number } | null>(null);
  const imageAspect = loadedImage && loadedImage.url === sheet.imageUrl ? loadedImage.aspect : undefined;
  const [draft, setDraft] = useState<{ type: "length" | "area" | "count"; value: number; unit: string; points: { x: number; y: number }[] } | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftCat, setDraftCat] = useState("");
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [showLayersDropdown, setShowLayersDropdown] = useState<boolean>(false);
  const [dxfLayerState, setDxfLayerState] = useState<Record<string, boolean>>({});

  // Calibration prompt state
  const [pendingCalibPts, setPendingCalibPts] = useState<{ x: number; y: number }[] | null>(null);
  const [calibMetersInput, setCalibMetersInput] = useState<string>("5.0");
  const [geom, setGeom] = useState<PageGeometry | null | undefined>(undefined);
  const [smart, setSmart] = useState<SmartResult | null>(null);
  const [smartMsg, setSmartMsg] = useState("");
  const [sameDir, setSameDir] = useState(true);
  const lastTapRef = useRef<{ x: number; y: number } | null>(null);
  // CAD look: black model space by default (as in DWG programs); the choice is kept on this device.
  const [cadDark, setCadDark] = useState(() => { try { return localStorage.getItem("qto-cad-dark") !== "0"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("qto-cad-dark", cadDark ? "1" : "0"); } catch { /* private mode */ } }, [cadDark]);
  const [layerQuery, setLayerQuery] = useState("");
  /** A drawn line picked in «تصفح» (DXF): its layer and size, like a CAD properties panel. */
  const [picked, setPicked] = useState<{ layer: string; length: number; area: number; closed: boolean; d: string } | null>(null);
  const coordRef = useRef<HTMLSpanElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [isFull, setIsFull] = useState(false);
  useEffect(() => {
    const on = () => setIsFull(document.fullscreenElement === rootRef.current && !!rootRef.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined);
  };

  const viewStateBySheetRef = useRef<Record<string, { zoom: number; pan: { x: number; y: number } }>>({});

  // Restore last saved zoom & pan for this sheet
  useEffect(() => {
    const saved = viewStateBySheetRef.current[sheet.id];
    if (saved) {
      setZoom(saved.zoom);
      setPan(saved.pan);
    } else {
      fitView();
    }
    setActivePoints([]);
    setPendingCalibPts(null);
    setDraft(null);
    setSelectedPinId(null);
    setSmart(null);
    setSmartMsg("");
    setPicked(null);
  }, [sheet.id]);

  // The page's drawn lines, kept at upload (older uploads have none: the smart tools then ask for a new upload).
  useEffect(() => {
    let off = false;
    setGeom(undefined);
    if (sheet.fileType !== "pdf" || !sheet.pdfPageNumber) { setGeom(null); return; }
    loadGeometry(pageGeometryKey(sheet.pdfPageNumber, sheet.pdfVector, sheet.visualTokens)).then((g) => { if (!off) setGeom(g); });
    return () => { off = true; };
  }, [sheet.id]);

  // Save current zoom & pan whenever changed
  useEffect(() => {
    viewStateBySheetRef.current[sheet.id] = { zoom, pan };
  }, [sheet.id, zoom, pan]);


  // Stage pixel -> metres. A person's own calibration wins; otherwise the scale the PDF reader verified from the drawing's
  // own dimension numbers is used (stage = page fitted into 1000x700, so one stage pixel is a fixed number of PDF points).
  // A DXF carries real-world coordinates: the canvas fit transform plus the file's unit give the scale exactly.
  const dxfSummary = sheet.fileType === "dxf" && !sheet.imageUrl ?(sheet.dxfRawSummary as ParsedDxfResult | undefined) : undefined;
  // A DXF/DWG carries its lines, texts and blocks: the smart tools read them directly (hidden layers left out).
  const dxfTool = useMemo(() => {
    if (!dxfSummary) return null;
    const hidden = new Set(Object.keys(dxfLayerState).filter((k) => dxfLayerState[k] === false));
    return buildDxfToolData(dxfSummary as any, hidden);
  }, [dxfSummary, dxfLayerState]);
  const toolGeom = dxfTool ? dxfTool.geom : geom;
  const autoMpp = (() => {
    if (dxfSummary) return dxfMetersPerCanvasPixel(dxfSummary, STAGE_W, STAGE_H);
    const v = sheet.pdfVector;
    const den = pdfScaleDenominator(v);
    if (!v || !den || !v.pageWidthPt || !v.pageHeightPt) return 0;
    return ptToMetres(1, den, v.userUnit || 1) / stagePxPerPt(v, STAGE_W, STAGE_H, imageAspect);
  })();
  const metersPerPixel = sheet.calibration?.metersPerPixel ?? (autoMpp || 0.02);
  const scaleState: "manual" | "auto" | "none" = sheet.calibration ? "manual" : autoMpp ? "auto" : "none";

  // The stage is centred in the viewport; overlays live in a stage-sized layer at this offset.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const read = () => { const r = el.getBoundingClientRect(); if (r.width && r.height) setSize({ w: r.width, h: r.height }); };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sheet.id]);
  const stageOx = (size.w - STAGE_W) / 2;
  const stageOy = (size.h - STAGE_H) / 2;

  // A DXF/DWG is drawn like a CAD program: into a screen-sized canvas, re-drawn sharp at every zoom and pan.
  const dxfView = sheet.fileType === "dxf" && !!sheet.dxfRawSummary && !sheet.imageUrl;
  useEffect(() => {
    const c = dxfCanvasRef.current;
    if (!dxfView || !c) return;
    const id = requestAnimationFrame(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(size.w * dpr)), h = Math.max(1, Math.round(size.h * dpr));
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
      renderDxfToCanvas(c, sheet.dxfRawSummary as ParsedDxfResult, dxfLayerState, focusedItem?.sourceDetails?.layer, {
        dark: cadDark,
        view: { stageW: STAGE_W, stageH: STAGE_H, zoom, panX: pan.x, panY: pan.y, stageOx, stageOy, dpr },
      });
    });
    return () => cancelAnimationFrame(id);
  }, [sheet, dxfView, dxfLayerState, focusedItem, zoom, pan, size, cadDark, stageOx, stageOy]);

  const setAllLayers = (on: boolean) => setDxfLayerState(Object.fromEntries((sheet.dxfLayers || []).map((l) => [l.name, on])));
  const isolateLayer = (name: string) => setDxfLayerState(Object.fromEntries((sheet.dxfLayers || []).map((l) => [l.name, l.name === name])));

  const toggleLayer = (layerName: string) => {
    setDxfLayerState((prev) => ({
      ...prev,
      [layerName]: prev[layerName] === false ? true : false,
    }));
  };

  const zoomAbout = (k: number) => {
    const r = containerRef.current?.getBoundingClientRect();
    const { zoom: z0, pan: p0 } = viewRef.current;
    const nz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z0 * k));
    const mx = (r?.width ?? 0) / 2, my = (r?.height ?? 0) / 2;
    setZoom(nz);
    setPan({ x: mx - ((mx - p0.x) / z0) * nz, y: my - ((my - p0.y) / z0) * nz });
  };
  const handleZoomIn = () => zoomAbout(1.25);
  const handleZoomOut = () => zoomAbout(0.8);
  // Fit the whole sheet inside the stage (what a phone needs first); the stage is centred, so scale about its middle.
  const fitView = () => {
    const r = containerRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const z = Math.min(1, r.width / STAGE_W, r.height / STAGE_H);
    setZoom(z);
    setPan({ x: (r.width / 2) * (1 - z), y: (r.height / 2) * (1 - z) });
  };
  const handleResetView = fitView;

  // ── Pan / pinch / wheel (pointer events: one code path for mouse, touch and pen) ──
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{ dist: number; zoom: number; pan: { x: number; y: number }; mid: { x: number; y: number } } | null>(null);
  const suppressClickRef = useRef(false);
  const viewRef = useRef({ zoom, pan });
  viewRef.current = { zoom, pan };
  const MAX_ZOOM = sheet.fileType === "dxf" && !sheet.imageUrl ? 400 : 8;
  const MIN_ZOOM = 0.2;

  const localPoint = (clientX: number, clientY: number) => {
    const r = containerRef.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const [p1, p2] = [...pointersRef.current.values()];
      gestureRef.current = {
        dist: Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1,
        zoom: viewRef.current.zoom,
        pan: viewRef.current.pan,
        mid: localPoint((p1.x + p2.x) / 2, (p1.y + p2.y) / 2),
      };
      setIsDragging(false);
      suppressClickRef.current = true;
    } else if (pointersRef.current.size === 1 && (toolMode === "select" || e.button === 1 || e.altKey)) {
      setIsDragging(true);
      setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
    }
  };

  const showCoords = (clientX: number, clientY: number) => {
    const el = coordRef.current;
    const r = containerRef.current?.getBoundingClientRect();
    if (!el || !r) return;
    const { zoom: z, pan: p } = viewRef.current;
    const sx = (clientX - r.left - p.x) / z - stageOx, sy = (clientY - r.top - p.y) / z - stageOy;
    const n = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (dxfTool) { const w = dxfTool.toWorld(sx, sy); el.textContent = `X ${n(w.x)}  Y ${n(w.y)}`; }
    else if (scaleState !== "none") el.textContent = `X ${n((sx - imgOx) * metersPerPixel)} m  Y ${n((sy - imgOy) * metersPerPixel)} m`;
    else el.textContent = `X ${Math.round(sx - imgOx)}  Y ${Math.round(sy - imgOy)} px`;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") showCoords(e.clientX, e.clientY);
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gestureRef.current;
    if (pointersRef.current.size === 2 && g) {
      const [p1, p2] = [...pointersRef.current.values()];
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y) || 1;
      const nz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, g.zoom * (dist / g.dist)));
      const mid = localPoint((p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
      // keep the drawing point that was under the fingers at the start under the fingers now
      const cx = (g.mid.x - g.pan.x) / g.zoom;
      const cy = (g.mid.y - g.pan.y) / g.zoom;
      setZoom(nz);
      setPan({ x: mid.x - cx * nz, y: mid.y - cy * nz });
    } else if (isDragging) {
      const dx = e.clientX - dragStart.x - pan.x;
      const dy = e.clientY - dragStart.y - pan.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) suppressClickRef.current = true;
      setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    }
  };

  const endPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) gestureRef.current = null;
    if (pointersRef.current.size === 0) {
      setIsDragging(false);
      // a pinch or drag must not also drop a measuring point
      window.setTimeout(() => { suppressClickRef.current = false; }, 300);
    }
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const { zoom: z0, pan: p0 } = viewRef.current;
      const nz = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z0 * Math.exp(-ev.deltaY * 0.0015)));
      const r = el.getBoundingClientRect();
      const mx = ev.clientX - r.left;
      const my = ev.clientY - r.top;
      const cx = (mx - p0.x) / z0;
      const cy = (my - p0.y) / z0;
      setZoom(nz);
      setPan({ x: mx - cx * nz, y: my - cy * nz });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [sheet.id]);

  const polyLengthM = (pts: { x: number; y: number }[]) => {
    let px = 0;
    for (let i = 1; i < pts.length; i++) px += Math.hypot((pts[i].x - pts[i - 1].x) * STAGE_W, (pts[i].y - pts[i - 1].y) * STAGE_H);
    return px * metersPerPixel;
  };
  const polyAreaM2 = (pts: { x: number; y: number }[]) => {
    let a2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      a2 += pts[i].x * STAGE_W * pts[j].y * STAGE_H - pts[j].x * STAGE_W * pts[i].y * STAGE_H;
    }
    return (Math.abs(a2) / 2) * metersPerPixel * metersPerPixel;
  };
  /** Live value of the measurement being drawn. */
  const liveValue = () =>
    toolMode === "length" ? polyLengthM(activePoints) : toolMode === "area" ? polyAreaM2(activePoints) : activePoints.length;
  const minPoints = toolMode === "area" ? 3 : toolMode === "length" ? 2 : 1;

  // Page image inside the 1000×700 stage (object-fit: contain): page fraction <-> stage fraction.
  const pageAspect = dxfTool ? STAGE_W / STAGE_H : imageAspect || (geom ? geom.vpW / geom.vpH : STAGE_W / STAGE_H);
  const imgW = Math.min(STAGE_W, STAGE_H * pageAspect);
  const imgH = imgW / pageAspect;
  const imgOx = (STAGE_W - imgW) / 2;
  const imgOy = (STAGE_H - imgH) / 2;
  const fracToStage = (p: { x: number; y: number }) => ({ x: (imgOx + p.x * imgW) / STAGE_W, y: (imgOy + p.y * imgH) / STAGE_H });
  const stageToFrac = (p: { x: number; y: number }) => ({ x: (p.x * STAGE_W - imgOx) / imgW, y: (p.y * STAGE_H - imgOy) / imgH });
  const fmt2 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const miss = (msg: string) => { setSmart(null); setSmartMsg(msg); };

  const runSmart = (mode: SmartMode, tapStage: { x: number; y: number }, dirOnly = sameDir) => {
    lastTapRef.current = tapStage;
    const f = stageToFrac(tapStage);
    const tolStagePx = 14 / zoom;
    if (mode === "text") {
      const toks = dxfTool ? dxfTool.tokens : (sheet.visualTokens || []).filter((t) => t.source === "pdf_text");
      const r = textMatches(toks, f, tolStagePx / imgW);
      if (!r) return miss(tr("لا توجد كتابة هنا؛ اضغط على العلامة نفسها"));
      setSmartMsg("");
      setSmart({
        kind: mode, type: "count", value: r.hits.length, unit: "عدد", label: r.text,
        note: tr("«{0}» مكتوبة {1} مرة في هذه اللوحة", [r.text, r.hits.length]),
        points: r.hits.map((t) => fracToStage({ x: t.x + t.w / 2, y: t.y + t.h / 2 })),
      });
      return;
    }
    if (!toolGeom) return miss(toolGeom === undefined ? tr("جارٍ تحميل خطوط اللوحة…") : tr("هذه الأداة تحتاج خطوط اللوحة: ارفع ملف PDF من جديد (اللوحات المرفوعة قبل الإصدار 8.63 لم تُحفظ خطوطها)"));
    const mPerPt = metersPerPixel * (imgW / toolGeom.vpW);
    const tolPt = tolStagePx * (toolGeom.vpW / imgW);
    if (mode === "symbols") {
      // A DXF block (same block name) is the surest "same symbol": counted from the file itself.
      const b = dxfTool ? sameBlockInserts(dxfTool.inserts, f, tolStagePx / STAGE_W) : null;
      if (b) {
        setSmartMsg("");
        setSmart({ kind: mode, type: "count", value: b.hits.length, unit: "عدد", label: b.name, note: tr("{0} نسخة من البلوك «{1}» في الملف", [b.hits.length, b.name]), points: b.hits.map(fracToStage) });
        return;
      }
      const r = similarSymbols(toolGeom, f, tolPt);
      if (!r) return miss(tr("لا يوجد رمز صغير هنا؛ اضغط على خط من خطوط الرمز نفسه"));
      setSmartMsg("");
      setSmart({ kind: mode, type: "count", value: r.count, unit: "عدد", label: tr("رمز مكرر"), note: tr("{0} رمزاً مطابقاً: نفس اللون و{1} أجزاء بنفس الحجم", [r.count, r.pieces]), points: r.centres.map(fracToStage) });
    } else if (mode === "lines") {
      const r = similarLines(toolGeom, f, tolPt, dirOnly);
      if (!r) return miss(tr("لا يوجد خط هنا؛ اضغط على الخط نفسه"));
      setSmartMsg("");
      const d = r.segments
        .map(([a, b]) => { const p = fracToStage(a), q = fracToStage(b); return `M${(p.x * STAGE_W).toFixed(1)} ${(p.y * STAGE_H).toFixed(1)}L${(q.x * STAGE_W).toFixed(1)} ${(q.y * STAGE_H).toFixed(1)}`; })
        .join("");
      setSmart({
        kind: mode, type: "length", value: Number((r.lengthPt * mPerPt).toFixed(2)), unit: "م.ط", label: tr("خطوط متشابهة"),
        note: tr("{0} خطاً بنفس اللون والنوع{1}؛ الخط المكرر يُحسب مرة", [r.count, dirOnly ? tr(" وبنفس الاتجاه") : ""]), points: [], segs: d,
      });
    } else {
      const r = closedShapeAt(toolGeom, f);
      if (!r) return miss(tr("لا يوجد شكل مغلق مرسوم حول هذه النقطة؛ استعمل أداة «مساحة» واضغط الزوايا"));
      setSmartMsg("");
      const poly = r.outline.map(fracToStage);
      setSmart({ kind: mode, type: "area", value: Number((r.areaPt2 * mPerPt * mPerPt).toFixed(2)), unit: "م²", label: tr("مساحة شكل"), note: tr("أصغر شكل مغلق مرسوم حول النقطة ({0} زاوية)", [poly.length]), points: poly, poly });
    }
  };

  const addSmart = () => {
    if (!smart) return;
    setDraft({ type: smart.type, value: smart.value, unit: smart.unit, points: smart.points });
    setDraftName(smart.kind === "text" ? smart.label : "");
    setDraftCat("");
    setSmart(null);
  };

  const finishMeasure = () => {
    if ((toolMode !== "length" && toolMode !== "area" && toolMode !== "count") || activePoints.length < minPoints) return;
    const v = liveValue();
    setDraft({ type: toolMode, value: Number(v.toFixed(2)), unit: toolMode === "length" ? "م.ط" : toolMode === "area" ? "م²" : "عدد", points: activePoints });
    setDraftName("");
    setDraftCat("");
  };

  const saveDraft = () => {
    if (!draft) return;
    const name = draftName.trim() || tr("{0} مقاسة", [TYPE_LABEL[draft.type]]);
    const pin: MeasurementPin = {
      id: `pin-${Date.now()}`,
      sheetId: sheet.id,
      type: draft.type,
      label: name,
      color: draft.type === "length" ? "#0d9488" : draft.type === "area" ? "#0f766e" : "#d97706",
      points: draft.points,
      calculatedValue: draft.value,
      unit: draft.unit,
      category: draftCat || undefined,
    };
    onAddMeasurementPin(pin);
    onConvertPinToItem(pin);
    setDraft(null);
    setActivePoints([]);
  };

  const confirmCalibration = () => {
    if (!pendingCalibPts || pendingCalibPts.length !== 2) return;
    const realMeters = parseFloat(calibMetersInput);
    if (!realMeters || realMeters <= 0) return;

    const dxPx = (pendingCalibPts[1].x - pendingCalibPts[0].x) * STAGE_W;
    const dyPx = (pendingCalibPts[1].y - pendingCalibPts[0].y) * STAGE_H;
    const distPx = Math.hypot(dxPx, dyPx);
    if (distPx < 2) return;

    onCalibrateSheet({
      metersPerPixel: realMeters / distPx,
      referenceMeters: realMeters,
      p1: pendingCalibPts[0],
      p2: pendingCalibPts[1],
      calibratedAt: new Date().toISOString(),
    });
    setPendingCalibPts(null);
    setActivePoints([]);
    setToolMode("length");
  };

  const pickAt = (tapStage: { x: number; y: number }) => {
    if (!dxfTool) return;
    const g = dxfTool.geom;
    const r = pickPrim(g, tapStage, (10 / zoom) * (g.vpW / STAGE_W));
    if (!r) { setPicked(null); return; }
    const mPerPt = metersPerPixel * (STAGE_W / g.vpW);
    let d = "";
    for (let k = g.starts[r.index]; k < g.starts[r.index + 1]; k++) d += `${d ? "L" : "M"}${(g.coords[k * 2] * STAGE_W).toFixed(1)} ${(g.coords[k * 2 + 1] * STAGE_H).toFixed(1)}`;
    if (r.closed) d += "Z";
    setPicked({ layer: dxfTool.primLayer[r.index], length: r.lengthPt * mPerPt, area: r.areaPt2 * mPerPt * mPerPt, closed: r.closed, d });
  };

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDragging || suppressClickRef.current) return;
    if (toolMode === "select") {
      const rr = containerRef.current?.getBoundingClientRect();
      if (!rr || !dxfTool) return;
      pickAt({ x: ((e.clientX - rr.left - pan.x) / zoom - stageOx) / STAGE_W, y: ((e.clientY - rr.top - pan.y) / zoom - stageOy) / STAGE_H });
      return;
    }
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (draft) return;
    const rawX = (e.clientX - rect.left - pan.x) / zoom;
    const rawY = (e.clientY - rect.top - pan.y) / zoom;

    // viewport -> stage (the stage is centred in the viewport) -> 0..1 of the stage
    const normX = Math.max(0, Math.min(1, (rawX - stageOx) / STAGE_W));
    const normY = Math.max(0, Math.min(1, (rawY - stageOy) / STAGE_H));

    if (toolMode === "calibrate") {
      const nextPoints = [...activePoints, { x: normX, y: normY }];
      if (nextPoints.length === 2) {
        setPendingCalibPts(nextPoints);
        setActivePoints([]);
      } else {
        setActivePoints(nextPoints);
      }
      return;
    }

    if (SMART_MODES.includes(toolMode)) {
      setSelectedPinId(null);
      runSmart(toolMode as SmartMode, { x: normX, y: normY });
      return;
    }

    if (toolMode === "count" || toolMode === "length" || toolMode === "area") {
      setSelectedPinId(null);
      setActivePoints((prev) => [...prev, { x: normX, y: normY }]);
    }
  };

  const toolBtn = (on: boolean) =>
    `grid sm:flex h-8 min-w-8 place-items-center sm:items-center sm:gap-1.5 px-1.5 sm:px-2.5 shrink-0 rounded-lg ${
      on ? "bg-amber-500 text-slate-900" : "text-slate-600 hover:bg-slate-100"
    }`;
  const svgContent = sampleDrawingsSvg[sheet.id] || "";

  return (
    <div ref={rootRef} className="flex flex-col h-full w-full overflow-hidden relative" style={{ background: "var(--surface)" }}>
      {/* Toolbar: same paper as the page, a hairline under it */}
      <div className="px-2 sm:px-3 py-1.5 border-b border-slate-200 flex items-center justify-between gap-2 z-10" dir={dir()}>
        <button
          onClick={() => { setToolMode("calibrate"); setActivePoints([]); setDraft(null); }}
          className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-bold ${scaleState === "none" ? "border-amber-500 text-amber-800" : "border-slate-300 text-slate-700"}`}
          title={tr("معايرة مقياس الرسم بنقطتين معلومتي المسافة")}
        >
          <SlidersHorizontal className="w-4 h-4" />
          {scaleState === "manual" ? tr("المقياس: معاير ✓") : scaleState === "auto" ? (dxfSummary ? tr("المقياس من الملف ({0})", [dxfUnitShort(dxfSummary)]) : tr("المقياس 1:{0} (من الرسم)", [Number((pdfScaleDenominator(sheet.pdfVector) || 0).toFixed(1))])) : staleScale(sheet.pdfVector) && sheet.pdfVector?.detectedDenominator ? tr("مقياس قديم: أعد رفع الملف أو عايره") : tr("المقياس غير معاير")}
        </button>

        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          {sheet.dxfLayers && sheet.dxfLayers.length > 0 && (
            <div className="relative">
              <button
                onClick={() => setShowLayersDropdown(!showLayersDropdown)}
                className={`flex h-8 items-center gap-1.5 px-2.5 rounded-lg border text-xs font-bold ${showLayersDropdown ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-300 text-slate-700"}`}
              >
                <Layers className="w-4 h-4" />
                <span>{tr("طبقات {0}", [sheet.dxfLayers.length])}</span>
              </button>

            </div>
          )}
          <button onClick={() => setCadDark((v) => !v)} className="flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 text-xs font-bold text-slate-700" title={tr("خلفية الرسم: داكنة كبرامج الأوتوكاد أو ورق أبيض")}>
            <Contrast className="w-4 h-4" /><span className="hidden sm:inline">{cadDark ? tr("خلفية داكنة") : tr("ورق")}</span>
          </button>
          <button onClick={fitView} className="flex h-8 items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 text-xs font-bold text-slate-700" title={tr("عرض اللوحة كاملة")}>
            <Expand className="w-4 h-4" /><span className="hidden sm:inline">{tr("عرض الكل")}</span>
          </button>
          <button onClick={toggleFull} className="hidden sm:grid h-8 w-8 place-items-center rounded-lg border border-slate-300 text-slate-700" title={isFull ? tr("خروج من ملء الشاشة") : tr("ملء الشاشة")} aria-label={isFull ? tr("خروج من ملء الشاشة") : tr("ملء الشاشة")}>
            {isFull ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button onClick={handleZoomOut} className="hidden sm:grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" title={tr("تصغير")} aria-label={tr("تصغير")}>
            <ZoomOut className="w-4 h-4" />
          </button>
          <button onClick={handleResetView} className="h-8 min-w-[3rem] px-1 rounded-lg text-xs font-mono font-bold text-slate-700 hover:bg-slate-100" title={tr("ملاءمة الشاشة")}>
            {Math.round(zoom * 100)}%
          </button>
          <button onClick={handleZoomIn} className="hidden sm:grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" title={tr("تكبير")} aria-label={tr("تكبير")}>
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Active Visual Search Highlight Banner */}
      {highlightedTokens.length > 0 && (
        <div className="border-b border-slate-300 px-4 py-1.5 flex items-center justify-between text-xs text-slate-700 z-10">
          <div className="flex items-center gap-2">
            <ScanSearch className="w-4 h-4 text-amber-600" />
            <span>
              {tr("تم تحديد")} <strong>{highlightedTokens.length}</strong> {tr("تطابق بصري لـ{0}", [" "])}
              <strong className="text-amber-700">"{highlightLabel}"</strong> {tr("على المخطط")}
            </span>
          </div>
          {onClearHighlights && (
            <button
              onClick={onClearHighlights}
              className="flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 text-slate-700"
            >
              <X className="w-3 h-3" />
              <span>{tr("مسح التحديد")}</span>
            </button>
          )}
        </div>
      )}

      {/* Main Interactive Stage */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
        onClick={handleContainerClick}
        // The zoomed drawing overflows this box; focusing a field inside it (layer search) must not scroll it sideways.
        onScroll={(e) => { e.currentTarget.scrollLeft = 0; e.currentTarget.scrollTop = 0; }}
        style={{ touchAction: "none", background: cadDark ? DXF_DARK_BG : dxfView ? "#ffffff" : undefined }}
        className={`flex-1 relative w-full h-full overflow-hidden select-none ${
          toolMode === "select" ? (isDragging ? "cursor-grabbing" : "cursor-grab") : "cursor-crosshair"
        }`}
      >
        {dxfView && <canvas ref={dxfCanvasRef} className="absolute inset-0 pointer-events-none" style={{ width: "100%", height: "100%" }} />}
        <div
          className={`absolute inset-0 ${dxfView ? "" : "transition-transform"} origin-top-left flex items-center justify-center pointer-events-auto`}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          }}
        >
          {sheet.imageUrl ? (
            <img
              src={sheet.imageUrl}
              alt={sheet.title}
              className="max-w-none max-h-none shrink-0 pointer-events-none"
              style={{ width: `${STAGE_W}px`, height: `${STAGE_H}px`, objectFit: "contain", filter: cadDark ? "invert(0.9) hue-rotate(180deg)" : undefined }}
              onLoad={(e) => { const im = e.currentTarget; if (im.naturalWidth && im.naturalHeight) setLoadedImage({ url: sheet.imageUrl, aspect: im.naturalWidth / im.naturalHeight }); }}
            />
          ) : sheet.fileType === "dxf" && sheet.dxfRawSummary ? (
            <div style={{ width: STAGE_W, height: STAGE_H, flexShrink: 0 }} />
          ) : (
            <div
              className="w-[1000px] h-[700px]"
              style={{ filter: cadDark ? "invert(0.9) hue-rotate(180deg)" : undefined }}
              dangerouslySetInnerHTML={{ __html: svgContent }}
            />
          )}

          <div className="absolute pointer-events-none" style={{ left: stageOx, top: stageOy, width: STAGE_W, height: STAGE_H }}>
          {/* Visual Search Highlight Boxes */}
          {highlightedTokens.map((tok) => (
            <div
              key={tok.id}
              className="absolute z-20 pointer-events-none border-2 border-cyan-400 bg-cyan-400/25 rounded-sm shadow-[0_0_12px_rgba(34,211,238,0.8)] animate-pulse"
              style={{
                left: `${tok.x * STAGE_W}px`,
                top: `${tok.y * STAGE_H}px`,
                width: `${Math.max(24, tok.w * STAGE_W)}px`,
                height: `${Math.max(18, tok.h * STAGE_H)}px`,
              }}
            />
          ))}


          {/* Measurements: saved ones and the one being drawn */}
          <svg className="absolute inset-0 z-10 pointer-events-none" width={STAGE_W} height={STAGE_H} viewBox={`0 0 ${STAGE_W} ${STAGE_H}`}>
            {sheet.measurementPins?.map((pin) => {
              if (pin.points.length < 2 || pin.type === "count") return null;
              const pts = pin.points.map((q) => `${q.x * STAGE_W},${q.y * STAGE_H}`).join(" ");
              const on = pin.id === selectedPinId;
              return pin.type === "area"
                ? <polygon key={pin.id} points={pts} fill={pin.color} fillOpacity={on ? 0.35 : 0.2} stroke={pin.color} strokeWidth={(on ? 4 : 2.5) / zoom} vectorEffect="non-scaling-stroke" />
                : <polyline key={pin.id} points={pts} fill="none" stroke={pin.color} strokeWidth={(on ? 5 : 3.5) / zoom} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
            })}
            {activePoints.length >= 2 && (toolMode === "area"
              ? <polygon points={activePoints.map((q) => `${q.x * STAGE_W},${q.y * STAGE_H}`).join(" ")} fill="#14b8a6" fillOpacity={0.18} stroke="#0d9488" strokeWidth={(3) / zoom} strokeDasharray={`${8 / zoom} ${5 / zoom}`} vectorEffect="non-scaling-stroke" />
              : toolMode === "length"
                ? <polyline points={activePoints.map((q) => `${q.x * STAGE_W},${q.y * STAGE_H}`).join(" ")} fill="none" stroke="#0d9488" strokeWidth={(3.5) / zoom} strokeDasharray={`${8 / zoom} ${5 / zoom}`} vectorEffect="non-scaling-stroke" />
                : null)}
            {picked && toolMode === "select" && <path d={picked.d} fill={picked.closed ? "#22d3ee" : "none"} fillOpacity={0.15} stroke="#22d3ee" strokeWidth={(3.5) / zoom} vectorEffect="non-scaling-stroke" />}
            {smart?.segs && <path d={smart.segs} fill="none" stroke="#f59e0b" strokeWidth={(3) / zoom} strokeOpacity={0.85} vectorEffect="non-scaling-stroke" />}
            {smart?.poly && <polygon points={smart.poly.map((q) => `${q.x * STAGE_W},${q.y * STAGE_H}`).join(" ")} fill="#f59e0b" fillOpacity={0.25} stroke="#d97706" strokeWidth={(2.5) / zoom} vectorEffect="non-scaling-stroke" />}
            {smart && !smart.poly && smart.points.map((q, i) => (
              <circle key={i} cx={q.x * STAGE_W} cy={q.y * STAGE_H} r={5 / zoom} fill="none" stroke="#d97706" strokeWidth={(2.5) / zoom} vectorEffect="non-scaling-stroke" />
            ))}
          </svg>

          {activePoints.map((pt, idx) => (
            <div key={`a${idx}`} className="absolute z-20 w-3.5 h-3.5 rounded-full bg-teal-500 ring-2 ring-white pointer-events-none" style={{ left: pt.x * STAGE_W, top: pt.y * STAGE_H, transform: `translate(-50%, -50%) scale(${1 / zoom})` }} />
          ))}

          {sheet.measurementPins?.map((pin) => {
            if (!pin.points?.length) return null;
            const pts = pin.type === "count" ? pin.points : [pin.points[0]];
            return pts.map((q, i) => (
              <button
                key={`${pin.id}-${i}`}
                onClick={(e) => { e.stopPropagation(); setToolMode("select"); setActivePoints([]); setSelectedPinId(pin.id === selectedPinId ? null : pin.id); }}
                className={`absolute z-20 grid place-items-center rounded-full text-white shadow-lg ring-2 pointer-events-auto ${pin.id === selectedPinId ? "ring-teal-300 w-7 h-7" : "ring-white/80 w-5 h-5"}`}
                style={{ left: q.x * STAGE_W, top: q.y * STAGE_H, transform: `translate(-50%, -50%) scale(${1 / zoom})`, backgroundColor: pin.color || "#0d9488", minHeight: 0 }}
                aria-label={pin.label}
              >
                <MapPin className="w-3 h-3" />
              </button>
            ));
          })}
          </div>
        </div>

        {/* Calibration Modal Overlay */}
        {pendingCalibPts && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute inset-0 z-30 bg-slate-900/30 flex items-center justify-center p-4"
          >
            <div className="rounded-xl p-5 max-w-sm w-full border border-slate-300 text-start space-y-3 shadow-xl" style={{ background: "var(--surface)" }}>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-amber-700" />
                <span>{tr("أدخل المسافة الحقيقية بين النقطتين")}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {tr("أدخل البعد الحقيقي بالمتر (مثال: المسافة بين محورين = 5.0 م) لمعايرة جميع القياسات على هذه اللوحة.")}
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.01"
                  value={calibMetersInput}
                  onChange={(e) => setCalibMetersInput(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 font-mono text-sm text-slate-900"
                  autoFocus
                />
                <span className="text-xs font-bold text-slate-600">{tr("متر")}</span>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  onClick={() => setPendingCalibPts(null)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-100"
                >
                  {tr("إلغاء")}
                </button>
                <button
                  onClick={confirmCalibration}
                  className="px-4 py-1.5 rounded-lg qto-cta text-xs font-bold"
                >
                  {tr("اعتماد المعايرة")}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Bottom dock: what to do next, then the tools (always labelled, phone first) */}
        <div className="absolute inset-x-0 bottom-0 md:inset-x-auto md:start-0 md:w-[440px] z-30 flex flex-col gap-2 p-2.5 pointer-events-none" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
          {(() => {
            const card = "pointer-events-auto rounded-2xl border border-slate-200 p-3.5 shadow-xl text-start";
            const pin = sheet.measurementPins?.find((q) => q.id === selectedPinId);
            if (draft) {
              const quick = QUICK[draft.type];
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-bold text-slate-500">{TYPE_LABEL[draft.type]}{draft.type !== "count" && scaleState === "none" ? tr(" (المقياس غير معاير: تقريبي)") : ""}</span>
                    <span className="font-mono text-2xl font-extrabold text-slate-900">{draft.value.toLocaleString("en-US")} <span className="text-sm text-slate-500">{td(draft.unit)}</span></span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {quick.map((q) => (
                      <button key={q.name} onClick={() => { setDraftName(q.name); setDraftCat(q.category); }}
                        className={`rounded-full border px-3 py-1.5 text-[13px] font-bold ${draftName === q.name ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-300 text-slate-700"}`}>{q.name}</button>
                    ))}
                  </div>
                  <input value={draftName} onChange={(e) => { setDraftName(e.target.value); setDraftCat(""); }} placeholder={tr("أو اكتب اسم البند")}
                    className="mt-2.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-[15px]" style={{ background: "var(--surface)" }} />
                  <div className="mt-2.5 grid grid-cols-[1fr_auto] gap-2">
                    <button onClick={saveDraft} className="qto-cta h-12 rounded-xl text-[15px] flex items-center justify-center gap-2"><PlusCircle className="w-5 h-5" /> {tr("إضافة للجدول")}</button>
                    <button onClick={() => setDraft(null)} className="h-12 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700">{tr("رجوع")}</button>
                  </div>
                </div>
              );
            }
            if (pin && toolMode === "select") {
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-extrabold text-slate-900 truncate">{pin.label}</span>
                    <span className="font-mono text-lg font-extrabold text-slate-900">{pin.calculatedValue} <span className="text-sm text-slate-500">{td(pin.unit)}</span></span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-2">
                    <button onClick={() => { onConvertPinToItem(pin); setSelectedPinId(null); }} className="qto-cta h-11 rounded-xl text-sm col-span-2">{tr("إضافة للجدول")}</button>
                    <button onClick={() => { onRemoveMeasurementPin(pin.id); setSelectedPinId(null); }} className="h-11 rounded-xl border border-rose-300 text-sm font-bold text-rose-700">{tr("حذف")}</button>
                  </div>
                </div>
              );
            }
            if (picked && toolMode === "select") {
              const sq = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12px] font-bold text-slate-500">{tr("الطبقة")}</div>
                      <div className="truncate font-extrabold text-slate-900" dir="ltr" style={{ textAlign: "right" }}>{picked.layer}</div>
                    </div>
                    <div className="text-end font-mono shrink-0">
                      <div className="text-lg font-extrabold text-slate-900">{sq(picked.length)} <span className="text-xs text-slate-500">{tr("م.ط")}</span></div>
                      {picked.closed && <div className="text-sm font-bold text-slate-700">{sq(picked.area)} <span className="text-xs text-slate-500">{tr("م²")}</span></div>}
                    </div>
                  </div>
                  <div className="mt-2.5 grid grid-cols-3 gap-2">
                    <button onClick={() => { isolateLayer(picked.layer); }} className="h-10 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-700">{tr("عزل الطبقة")}</button>
                    <button onClick={() => { toggleLayer(picked.layer); setPicked(null); }} className="h-10 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-700">{tr("إخفاء الطبقة")}</button>
                    <button onClick={() => setPicked(null)} className="h-10 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-700">{tr("إغلاق")}</button>
                  </div>
                </div>
              );
            }
            if (toolMode === "calibrate") {
              return (
                <div className={`${card} flex items-center gap-3`} style={{ background: "var(--surface)" }}>
                  <span className="flex-1 text-[13.5px] font-bold text-slate-800 leading-6">{activePoints.length === 0 ? tr("عاير المقياس: اضغط طرفي بُعد مكتوب على اللوحة (مثلاً 28.00 م)") : tr("الآن اضغط الطرف الثاني")}</span>
                  <button onClick={() => { setToolMode("select"); setActivePoints([]); }} className="h-10 rounded-xl border border-slate-300 px-3.5 text-sm font-bold text-slate-700">{tr("إلغاء")}</button>
                </div>
              );
            }
            if (toolMode === "select") return null;
            if (SMART_MODES.includes(toolMode)) {
              const mode = toolMode as SmartMode;
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  {!smart ? (
                    <div className="text-[13.5px] font-bold text-slate-800 leading-6">{smartMsg || SMART_HINT[mode]}</div>
                  ) : (
                    <>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[13px] font-bold text-slate-600">{smart.note}</span>
                        <span className="font-mono text-2xl font-extrabold text-slate-900 shrink-0">{fmt2(smart.value)} <span className="text-sm text-slate-500">{td(smart.unit)}</span></span>
                      </div>
                      {smart.type !== "count" && scaleState === "none" && (
                        <button onClick={() => { setToolMode("calibrate"); setActivePoints([]); setSmart(null); }} className="mt-1 text-[12px] font-bold text-amber-800 underline">{tr("المقياس غير معاير: الرقم تقريبي، عايره أولاً")}</button>
                      )}
                      {mode === "lines" && (
                        <label className="mt-2 flex items-center gap-2 text-[13px] font-bold text-slate-700">
                          <input type="checkbox" checked={sameDir} onChange={(e) => { setSameDir(e.target.checked); if (lastTapRef.current) runSmart("lines", lastTapRef.current, e.target.checked); }} className="h-4 w-4" />
                          {tr("نفس اتجاه الخط المضغوط فقط")}
                        </label>
                      )}
                      <p className="mt-1.5 text-[12px] leading-5 text-slate-500">{tr("ما عُدّ أو قيس ملوّن على اللوحة؛ راجعه قبل الإضافة. اضغط شيئاً آخر لتغيير الاختيار.")}</p>
                      <div className="mt-2.5 grid grid-cols-[1fr_auto] gap-2">
                        <button onClick={addSmart} className="qto-cta h-11 rounded-xl text-sm flex items-center justify-center gap-2"><PlusCircle className="w-5 h-5" /> {tr("سمِّ البند وأضفه")}</button>
                        <button onClick={() => setSmart(null)} className="h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700">{tr("مسح")}</button>
                      </div>
                    </>
                  )}
                </div>
              );
            }
            const n = activePoints.length;
            return (
              <div className={`${card} flex items-center gap-2`} style={{ background: "var(--surface)" }}>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-bold text-slate-600 leading-5">
                    {n === 0
                      ? toolMode === "length" ? tr("اضغط نقاط الخط على اللوحة (يمكن أن ينعطف)") : toolMode === "area" ? tr("اضغط زوايا المساحة بالترتيب") : tr("اضغط على كل عنصر لتعدّه")
                      : toolMode === "count" ? tr("{0} عنصر", [n]) : tr("{0} نقطة", [n])}
                  </div>
                  {n >= minPoints && <div className="font-mono text-lg font-extrabold text-slate-900">{liveValue().toLocaleString("en-US", { maximumFractionDigits: 2 })} <span className="text-xs text-slate-500">{toolMode === "length" ? "م.ط" : toolMode === "area" ? "م²" : "عدد"}</span></div>}
                  {toolMode !== "count" && scaleState === "none" && (
                    <button onClick={() => { setToolMode("calibrate"); setActivePoints([]); }} className="text-[12px] font-bold text-amber-800 underline">{tr("المقياس غير معاير: عايره أولاً")}</button>
                  )}
                </div>
                {n > 0 && <button onClick={() => setActivePoints((p) => p.slice(0, -1))} aria-label={tr("تراجع")} className="grid h-11 w-11 place-items-center rounded-xl border border-slate-300 text-slate-700"><Undo2 className="w-5 h-5" /></button>}
                <button disabled={n < minPoints} onClick={finishMeasure} className="qto-cta h-11 rounded-xl px-4 text-sm disabled:opacity-40">{tr("إنهاء")}</button>
              </div>
            );
          })()}

          <div className="pointer-events-auto grid md:hidden grid-cols-4 gap-1 rounded-2xl border border-slate-200 p-1 shadow-xl" style={{ background: "var(--surface)" }}>
            {([
              ["select", tr("تصفح"), MousePointer],
              ["length", tr("مسافة"), Ruler],
              ["area", tr("مساحة"), Square],
              ["count", tr("عدّ"), Hash],
            ] as const).map(([mode, label, Icon]) => (
              <button
                key={mode}
                onClick={() => { setToolMode(mode); setActivePoints([]); setDraft(null); setSelectedPinId(null); setSmart(null); setSmartMsg(""); setPicked(null); }}
                className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[12px] font-bold ${toolMode === mode ? "bg-teal-500 text-slate-900" : "text-slate-600"}`}
              >
                <Icon className="w-[18px] h-[18px]" />
                {label}
              </button>
            ))}
          </div>
          {(sheet.fileType === "pdf" || dxfTool) && (
            <div className="pointer-events-auto grid md:hidden grid-cols-4 gap-1 rounded-2xl border border-slate-200 p-1 shadow-xl" style={{ background: "var(--surface)" }}>
              {([
                ["symbols", tr("عدّ المتشابه"), Copy],
                ["lines", tr("أطوال متشابهة"), Spline],
                ["shape", tr("مساحة شكل"), Pentagon],
                ["text", tr("عدّ نص"), Type],
              ] as const).map(([mode, label, Icon]) => (
                <button
                  key={mode}
                  onClick={() => { setToolMode(mode); setActivePoints([]); setDraft(null); setSelectedPinId(null); setSmart(null); setSmartMsg(""); setPicked(null); }}
                  className={`flex h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[12px] font-bold ${toolMode === mode ? "bg-teal-500 text-slate-900" : "text-slate-600"}`}
                >
                  <Icon className="w-[18px] h-[18px]" />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="hidden md:flex absolute end-2 top-2 z-30 flex-col gap-1 rounded-2xl border border-slate-200 p-1 shadow-xl" style={{ background: "var(--surface)" }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
          {(([
            ["select", tr("تصفح"), MousePointer],
            ["length", tr("مسافة"), Ruler],
            ["area", tr("مساحة"), Square],
            ["count", tr("عدّ"), Hash],
            ["calibrate", tr("معايرة"), Crosshair],
          ] as [ToolMode, string, React.ComponentType<{ className?: string }>][]).concat(sheet.fileType === "pdf" || dxfTool ? [
            ["symbols", tr("متشابه"), Copy],
            ["lines", tr("أطوال"), Spline],
            ["shape", tr("شكل"), Pentagon],
            ["text", tr("نص"), Type],
          ] : [])).map(([mode, label, Icon], i) => (
            <React.Fragment key={mode}>
              {i === 5 && <div className="mx-1.5 my-0.5 border-t border-slate-200" />}
              <button
                onClick={() => { setToolMode(mode); setActivePoints([]); setDraft(null); setSelectedPinId(null); setSmart(null); setSmartMsg(""); setPicked(null); }}
                title={label}
                className={`flex h-[52px] w-[60px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-bold ${toolMode === mode ? "bg-teal-500 text-slate-900" : "text-slate-600 hover:bg-slate-100"}`}
              >
                <Icon className="w-[18px] h-[18px]" />
                {label}
              </button>
            </React.Fragment>
          ))}
        </div>

        {showLayersDropdown && sheet.dxfLayers && sheet.dxfLayers.length > 0 && (
          <div className="absolute top-2 bottom-2 end-2 md:end-[84px] z-40 w-[min(300px,calc(100%-16px))] flex flex-col rounded-2xl border border-slate-200 shadow-xl text-xs" style={{ background: "var(--surface)" }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3 py-2.5">
              <span className="text-[13px] font-extrabold text-slate-900">{tr("الطبقات ({0}/{1})", [sheet.dxfLayers.filter((l) => dxfLayerState[l.name] !== false).length, sheet.dxfLayers.length])}</span>
              <button onClick={() => setShowLayersDropdown(false)} aria-label={tr("إغلاق")} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex items-center gap-1.5 px-2.5 pt-2.5">
              <label className="flex flex-1 items-center gap-1.5 rounded-lg border border-slate-300 px-2">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input value={layerQuery} onChange={(e) => setLayerQuery(e.target.value)} placeholder={tr("ابحث عن طبقة")} className="h-8 w-full bg-transparent text-xs outline-none" />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-1.5 px-2.5 py-2">
              <button onClick={() => setAllLayers(true)} className="h-8 rounded-lg border border-slate-300 font-bold text-slate-700">{tr("إظهار الكل")}</button>
              <button onClick={() => setAllLayers(false)} className="h-8 rounded-lg border border-slate-300 font-bold text-slate-700">{tr("إخفاء الكل")}</button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto px-1.5 pb-1.5">
              {sheet.dxfLayers.filter((l) => !layerQuery.trim() || l.name.toLowerCase().includes(layerQuery.trim().toLowerCase())).map((l) => {
                const on = dxfLayerState[l.name] !== false;
                return (
                  <div key={l.name} className="group flex items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-slate-100">
                    <button onClick={() => toggleLayer(l.name)} aria-label={on ? tr("إخفاء {0}", [l.name]) : tr("إظهار {0}", [l.name])} className="grid h-7 w-7 shrink-0 place-items-center rounded-md">
                      {on ? <Eye className="w-3.5 h-3.5 text-teal-700" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                    </button>
                    <span className="h-3 w-3 shrink-0 rounded-sm border border-slate-300" style={{ backgroundColor: getLayerColor(l.name, sheet.dxfLayers || [], cadDark) }} />
                    <span className={`flex-1 truncate font-mono ${on ? "text-slate-800" : "text-slate-400"}`} dir="ltr" style={{ textAlign: "right" }} title={l.name}>{l.name}</span>
                    <span className="font-mono text-[10px] text-slate-400">{l.entityCount}</span>
                    <button onClick={() => isolateLayer(l.name)} className="h-7 rounded-md px-1.5 text-[11px] font-bold text-teal-800 hover:bg-teal-50" title={tr("إظهار هذه الطبقة وحدها")}>{tr("عزل")}</button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Status bar: pointer coordinates in the drawing's own units, zoom, scale and the active tool (as in CAD programs) */}
      <div className="h-7 shrink-0 flex items-center gap-3 border-t border-slate-200 px-3 text-[11px] font-mono text-slate-500" dir="ltr">
        <span ref={coordRef} className="min-w-[180px] text-slate-700">X —  Y —</span>
        <span>{Math.round(zoom * 100)}%</span>
        <span className="hidden sm:inline">{dxfSummary ? `unit: ${dxfSummary.unitInfo?.name || "?"}` : scaleState === "none" ? "no scale" : `1 px = ${metersPerPixel.toPrecision(3)} m`}</span>
        {sheet.dxfLayers && sheet.dxfLayers.length > 0 && <span className="hidden sm:inline">layers {sheet.dxfLayers.filter((l) => dxfLayerState[l.name] !== false).length}/{sheet.dxfLayers.length}</span>}
        <span className="me-auto font-sans font-bold text-slate-600" dir={dir()}>{({ select: tr("تصفح"), calibrate: tr("معايرة"), count: tr("عدّ"), length: tr("مسافة"), area: tr("مساحة"), symbols: tr("عدّ المتشابه"), lines: tr("أطوال متشابهة"), shape: tr("مساحة شكل"), text: tr("عدّ نص") } as Record<string, string>)[toolMode]}</span>
      </div>
    </div>
  );
};


