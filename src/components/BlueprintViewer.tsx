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
  RotateCw,
  Printer,
  Share2,
  Magnet,
  Cloud,
  MoveUpRight,
  Circle,
  Minus,
  Pencil,
  Eraser,
  ChevronUp,
  ChevronDown,
  ImageDown,
  RectangleHorizontal,
  Hand,
  CornerDownLeft,
} from "lucide-react";
import {
  BlueprintSheet,
  MeasurementPin,
  SheetCalibration,
  VisualSearchToken,
  TakeoffItem,
  ReviewStatus,
  SheetMarkup,
  MarkupKind,
} from "../types";
import { sampleDrawingsSvg } from "../data/sampleBlueprints";
import { renderDxfToCanvas, dxfMetersPerCanvasPixel, ParsedDxfResult, DXF_DARK_BG, getLayerColor } from "../utils/dxfParser";
import { onPaperColor } from "../utils/paperColor";
import { ptToMetres, stagePxPerPt } from "../utils/pdfPlan";
import { pdfScaleDenominator, staleScale } from "../utils/sheetScale";
import { loadGeometry, pageGeometryKey, PageGeometry } from "../utils/sheetGeometry";
import { closedShapeAt, markHits, similarLines, similarSymbols, textMatches } from "../utils/smartTakeoff";
import { buildDxfToolData, sameBlockInserts, pickPrim } from "../utils/dxfGeometry";
import { buildSnapIndex, snapAt } from "../utils/snap";
import { MARKUP_COLOURS, markupPath, markupAt, thinStroke } from "../utils/markups";
import { renderSheetForExport, canvasToBlob, downloadBlob, printBlob, shareBlob } from "../utils/viewerExport";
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
  /** Saves the sheet's markups (clouds, arrows, notes…) drawn in the viewer. */
  onSaveMarkups?: (markups: SheetMarkup[]) => void;
}

type ToolMode = "select" | "calibrate" | "count" | "length" | "area" | "markup" | SmartMode;
/** Tools that place points on the drawing: they snap to it and show the magnifier under a finger. */
const POINT_MODES: string[] = ["calibrate", "count", "length", "area"];
type Ribbon = "view" | "measure" | "markup" | "export";
const RIBBONS: [Ribbon, string][] = [["view", tr("عرض اللوحة")], ["measure", tr("قياس")], ["markup", tr("تعليق")], ["export", tr("تصدير")]];
const MARKUP_TOOLS: [MarkupKind | "eraser", string, React.ComponentType<{ className?: string }>][] = [
  ["cloud", tr("سحابة"), Cloud], ["rect", tr("مستطيل"), RectangleHorizontal], ["ellipse", tr("بيضاوي"), Circle], ["line", tr("خط"), Minus],
  ["arrow", tr("سهم"), MoveUpRight], ["pen", tr("قلم حر"), Pencil], ["text", tr("نص"), Type], ["eraser", tr("ممحاة"), Eraser],
];
/** cos, sin of 0–3 quarter turns clockwise (screen y points down). */
const CS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const rotP = (p: { x: number; y: number }, q: number) => { const [c, n] = CS[q]; return { x: p.x * c - p.y * n, y: p.x * n + p.y * c }; };
const unrotP = (p: { x: number; y: number }, q: number) => { const [c, n] = CS[q]; return { x: p.x * c + p.y * n, y: -p.x * n + p.y * c }; };
const SNAP_NAME: Record<string, string> = { end: tr("نهاية"), mid: tr("منتصف"), near: tr("على الخط"), ortho: tr("متعامد") };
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
  onSaveMarkups,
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

  const [rot, setRot] = useState(0);
  const [snapOn, setSnapOn] = useState(() => { try { return localStorage.getItem("qto-snap") !== "0"; } catch { return true; } });
  const [orthoOn, setOrthoOn] = useState(false);
  useEffect(() => { try { localStorage.setItem("qto-snap", snapOn ? "1" : "0"); } catch { /* private mode */ } }, [snapOn]);
  /** Where the next point would land (stage px), shown as a snap marker and a rubber band. */
  const [hover, setHover] = useState<{ p: { x: number; y: number }; kind: string | null } | null>(null);
  /** Touch magnifier: finger position in the stage box (px) and the point it will place. */
  const [loupe, setLoupe] = useState<{ cx: number; cy: number; p: { x: number; y: number }; kind: string | null } | null>(null);
  const loupeRef = useRef<{ id: number; p: { x: number; y: number } } | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [ribbon, setRibbon] = useState<Ribbon>(() => { try { return (localStorage.getItem("qto-ribbon") as Ribbon) || "measure"; } catch { return "measure"; } });
  useEffect(() => { try { localStorage.setItem("qto-ribbon", ribbon); } catch { /* private mode */ } }, [ribbon]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [searchIdx, setSearchIdx] = useState(0);
  const [markupKind, setMarkupKind] = useState<MarkupKind | "eraser">("cloud");
  const [markupColor, setMarkupColor] = useState<string>(MARKUP_COLOURS[0]);
  const [mkDraft, setMkDraft] = useState<SheetMarkup | null>(null);
  const mkRef = useRef<SheetMarkup | null>(null);
  const [textDraft, setTextDraft] = useState<{ p: { x: number; y: number }; text: string } | null>(null);
  const [note, setNote] = useState("");
  const markups = sheet.markups || [];
  const saveMarkups = (list: SheetMarkup[]) => onSaveMarkups?.(list);

  const viewStateBySheetRef = useRef<Record<string, { zoom: number; pan: { x: number; y: number }; rot: number }>>({});

  // Restore last saved zoom & pan for this sheet
  useEffect(() => {
    const saved = viewStateBySheetRef.current[sheet.id];
    if (saved) {
      setZoom(saved.zoom);
      setPan(saved.pan);
      setRot(saved.rot);
    } else {
      setRot(0);
      fitView(0);
    }
    setTextDraft(null);
    setMkDraft(null);
    setSearchQ("");
    setNote("");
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
    viewStateBySheetRef.current[sheet.id] = { zoom, pan, rot };
  }, [sheet.id, zoom, pan, rot]);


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
        view: { stageW: STAGE_W, stageH: STAGE_H, zoom, panX: pan.x, panY: pan.y, stageOx, stageOy, dpr, rot },
      });
    });
    return () => cancelAnimationFrame(id);
  }, [sheet, dxfView, dxfLayerState, focusedItem, zoom, pan, size, cadDark, stageOx, stageOy, rot]);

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
  // Turned a quarter, the sheet's width and height swap; the stage centre is the viewport centre before the turn.
  const fitView = (q: number = viewRef.current.rot) => {
    const r = containerRef.current?.getBoundingClientRect();
    if (!r || !r.width || !r.height) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const odd = q % 2 === 1;
    const z = Math.min(1, r.width / (odd ? STAGE_H : STAGE_W), r.height / (odd ? STAGE_W : STAGE_H));
    const c = rotP({ x: r.width / 2, y: r.height / 2 }, q);
    setZoom(z);
    setPan({ x: r.width / 2 - z * c.x, y: r.height / 2 - z * c.y });
  };
  const handleResetView = () => fitView();
  /** Turns the view a quarter clockwise about the middle of the screen (the drawing itself is not changed). */
  const rotateView = () => {
    const r = containerRef.current?.getBoundingClientRect();
    if (!r) return;
    const { zoom: z, pan: p, rot: q0 } = viewRef.current;
    const m = { x: r.width / 2, y: r.height / 2 };
    const L = unrotP({ x: (m.x - p.x) / z, y: (m.y - p.y) / z }, q0);
    const q1 = (q0 + 1) % 4;
    const c = rotP(L, q1);
    setRot(q1);
    setPan({ x: m.x - z * c.x, y: m.y - z * c.y });
  };

  // ── Pan / pinch / wheel (pointer events: one code path for mouse, touch and pen) ──
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{ dist: number; zoom: number; pan: { x: number; y: number }; mid: { x: number; y: number } } | null>(null);
  const suppressClickRef = useRef(false);
  const viewRef = useRef({ zoom, pan, rot });
  viewRef.current = { zoom, pan, rot };
  const MAX_ZOOM = sheet.fileType === "dxf" && !sheet.imageUrl ? 400 : 8;
  const MIN_ZOOM = 0.2;

  const localPoint = (clientX: number, clientY: number) => {
    const r = containerRef.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  };
  /** Screen point -> stage px (0..1000, 0..700), through pan, zoom and the view's turn. */
  const stagePxAt = (clientX: number, clientY: number) => {
    const l = localPoint(clientX, clientY);
    const { zoom: z, pan: p, rot: q } = viewRef.current;
    const u = unrotP({ x: (l.x - p.x) / z, y: (l.y - p.y) / z }, q);
    return { x: u.x - stageOx, y: u.y - stageOy };
  };
  /** Stage px -> point in the stage box on screen. */
  const screenOf = (sp: { x: number; y: number }) => {
    const { zoom: z, pan: p, rot: q } = viewRef.current;
    const v = rotP({ x: stageOx + sp.x, y: stageOy + sp.y }, q);
    return { x: p.x + z * v.x, y: p.y + z * v.y };
  };
  /** Centres a stage point on screen at zoom `nz`. */
  const centreOn = (sp: { x: number; y: number }, nz: number) => {
    const r = containerRef.current?.getBoundingClientRect();
    if (!r) return;
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nz));
    const c = rotP({ x: stageOx + sp.x, y: stageOy + sp.y }, viewRef.current.rot);
    setZoom(z);
    setPan({ x: r.width / 2 - z * c.x, y: r.height / 2 - z * c.y });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      // a second finger means pinch: drop the stroke or the magnifier the first one started
      mkRef.current = null; setMkDraft(null);
      loupeRef.current = null; setLoupe(null);
    }
    if (pointersRef.current.size === 1 && toolMode === "markup" && markupKind !== "eraser" && markupKind !== "text" && e.button === 0 && !e.altKey) {
      const sp = stagePxAt(e.clientX, e.clientY);
      const f0 = { x: sp.x / STAGE_W, y: sp.y / STAGE_H };
      mkRef.current = { id: `mk-${Date.now()}`, kind: markupKind, color: markupColor, points: [f0, f0], size: 16 / zoom };
      setMkDraft(mkRef.current);
      e.currentTarget.setPointerCapture?.(e.pointerId);
      return;
    }
    if (pointersRef.current.size === 1 && e.pointerType !== "mouse" && POINT_MODES.includes(toolMode) && !draft && !pendingCalibPts) {
      const sp = stagePxAt(e.clientX, e.clientY);
      const r = resolvePoint(sp);
      const l = localPoint(e.clientX, e.clientY);
      loupeRef.current = { id: e.pointerId, p: r.p };
      setLoupe({ cx: l.x, cy: l.y, p: r.p, kind: r.kind });
      return;
    }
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
    const { x: sx, y: sy } = stagePxAt(clientX, clientY);
    const n = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (dxfTool) { const w = dxfTool.toWorld(sx, sy); el.textContent = `X ${n(w.x)}  Y ${n(w.y)}`; }
    else if (scaleState !== "none") el.textContent = `X ${n((sx - imgOx) * metersPerPixel)} m  Y ${n((sy - imgOy) * metersPerPixel)} m`;
    else el.textContent = `X ${Math.round(sx - imgOx)}  Y ${Math.round(sy - imgOy)} px`;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") {
      showCoords(e.clientX, e.clientY);
      if (POINT_MODES.includes(toolMode) && !draft && !pendingCalibPts && !isDragging) setHover(resolvePoint(stagePxAt(e.clientX, e.clientY)));
    }
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const mk = mkRef.current;
    if (mk && pointersRef.current.size === 1) {
      const sp = stagePxAt(e.clientX, e.clientY);
      const f1 = { x: sp.x / STAGE_W, y: sp.y / STAGE_H };
      mkRef.current = { ...mk, points: mk.kind === "pen" ? [...mk.points, f1] : [mk.points[0], f1] };
      setMkDraft(mkRef.current);
      return;
    }
    if (loupeRef.current?.id === e.pointerId) {
      showCoords(e.clientX, e.clientY);
      const r = resolvePoint(stagePxAt(e.clientX, e.clientY));
      const l = localPoint(e.clientX, e.clientY);
      loupeRef.current = { id: e.pointerId, p: r.p };
      setLoupe({ cx: l.x, cy: l.y, p: r.p, kind: r.kind });
      return;
    }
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
    const mk = mkRef.current;
    if (mk && pointersRef.current.size === 1) {
      mkRef.current = null;
      setMkDraft(null);
      const a = mk.points[0], b = mk.points[mk.points.length - 1];
      let moved = 0;
      for (const q of mk.points) moved = Math.max(moved, Math.hypot((q.x - a.x) * STAGE_W, (q.y - a.y) * STAGE_H));
      if (e.type === "pointerup" && moved * zoom > 4 && b) {
        saveMarkups([...markups, mk.kind === "pen" ? { ...mk, points: thinStroke(mk.points, 1.5 / zoom, STAGE_W, STAGE_H) } : mk]);
      }
      suppressClickRef.current = true;
    }
    const lp = loupeRef.current;
    if (lp && lp.id === e.pointerId) {
      loupeRef.current = null;
      setLoupe(null);
      if (e.type === "pointerup") addPointAt(lp.p);
      suppressClickRef.current = true;
    }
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

  /**
   * Where a point lands: on the nearest drawn end, middle or line within 12 screen px (snap, F3), else straight
   * across or down from the last point (ortho, F8), else where the pointer is. Stage px in and out.
   */
  const resolvePoint = (sp: { x: number; y: number }): { p: { x: number; y: number }; kind: string | null } => {
    if (snapOn && snapIdx && toolGeom) {
      const z = viewRef.current.zoom;
      const pt = { x: ((sp.x - imgOx) / imgW) * toolGeom.vpW, y: ((sp.y - imgOy) / imgH) * toolGeom.vpH };
      const h = snapAt(snapIdx, pt, (12 / z) * (toolGeom.vpW / imgW));
      if (h) return { p: { x: imgOx + (h.x / toolGeom.vpW) * imgW, y: imgOy + (h.y / toolGeom.vpH) * imgH }, kind: h.kind };
    }
    const last = activePoints[activePoints.length - 1];
    if (orthoOn && last && toolMode !== "count") {
      const lx = last.x * STAGE_W, ly = last.y * STAGE_H;
      return { p: Math.abs(sp.x - lx) >= Math.abs(sp.y - ly) ? { x: sp.x, y: ly } : { x: lx, y: sp.y }, kind: "ortho" };
    }
    return { p: sp, kind: null };
  };

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isDragging || suppressClickRef.current) return;
    const sp = stagePxAt(e.clientX, e.clientY);
    if (toolMode === "markup") {
      const f0 = { x: sp.x / STAGE_W, y: sp.y / STAGE_H };
      if (markupKind === "text") setTextDraft({ p: f0, text: "" });
      else if (markupKind === "eraser") {
        const i = markupAt(markups, sp, 10 / zoom, STAGE_W, STAGE_H);
        if (i >= 0) saveMarkups(markups.filter((_, k) => k !== i));
      }
      return;
    }
    if (toolMode === "select") {
      if (dxfTool) pickAt({ x: sp.x / STAGE_W, y: sp.y / STAGE_H });
      return;
    }
    if (draft) return;
    if (SMART_MODES.includes(toolMode)) {
      setSelectedPinId(null);
      runSmart(toolMode as SmartMode, { x: Math.max(0, Math.min(1, sp.x / STAGE_W)), y: Math.max(0, Math.min(1, sp.y / STAGE_H)) });
      return;
    }
    addPointAt(resolvePoint(sp).p);
  };

  /** Adds a measuring point (stage px, already snapped). */
  const addPointAt = (p: { x: number; y: number }) => {
    if (draft || pendingCalibPts) return;
    // 0..1 of the stage
    const normX = Math.max(0, Math.min(1, p.x / STAGE_W));
    const normY = Math.max(0, Math.min(1, p.y / STAGE_H));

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

    if (toolMode === "count" || toolMode === "length" || toolMode === "area") {
      setSelectedPinId(null);
      setActivePoints((prev) => [...prev, { x: normX, y: normY }]);
    }
  };

  const pickTool = (mode: ToolMode) => {
    setToolMode(mode); setActivePoints([]); setDraft(null); setSelectedPinId(null); setSmart(null); setSmartMsg(""); setPicked(null);
    setHover(null); setTextDraft(null);
  };

  // Snap lookup, built when a point tool is in use (a large DWG takes a fraction of a second, once).
  const pointTool = POINT_MODES.includes(toolMode);
  const snapIdx = useMemo(() => (snapOn && pointTool && toolGeom ? buildSnapIndex(toolGeom) : null), [toolGeom, snapOn, pointTool]);

  // Keys as in CAD programs: Esc cancels, Enter finishes, F3 snap, F8 ortho, Ctrl+Z / Backspace takes back the last
  // point, Ctrl+F finds text. Listened in the capture phase so the app's own Ctrl+Z (project undo) waits its turn.
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === "F3") { stop(); setSnapOn((v) => !v); }
    else if (e.key === "F8") { stop(); setOrthoOn((v) => !v); }
    else if ((e.ctrlKey || e.metaKey) && k === "f") { stop(); setSearchOpen(true); }
    else if (e.key === "Escape") {
      if (textDraft) setTextDraft(null);
      else if (searchOpen) setSearchOpen(false);
      else if (draft) setDraft(null);
      else if (activePoints.length || smart || picked || pendingCalibPts) { setActivePoints([]); setSmart(null); setPicked(null); setPendingCalibPts(null); }
      else pickTool("select");
    }
    else if (e.key === "Enter" && !draft) finishMeasure();
    else if (((e.ctrlKey || e.metaKey) && k === "z" && !e.shiftKey) || e.key === "Backspace") {
      if (activePoints.length) { stop(); setActivePoints((p) => p.slice(0, -1)); }
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  // Find text on the sheet (CAD texts of a DWG/DXF, or the words of a PDF page).
  const searchTokens = useMemo(
    () => (dxfTool ? dxfTool.searchTokens : (sheet.visualTokens || []).filter((t) => t.source === "pdf_text")) as { x: number; y: number; w: number; h: number; text: string }[],
    [dxfTool, sheet.visualTokens],
  );
  const searchHits = useMemo(() => {
    const q = searchQ.trim().replace(/\s+/g, "").toUpperCase();
    if (!q) return [];
    return searchTokens.filter((t) => t.text.replace(/\s+/g, "").toUpperCase().includes(q)).slice(0, 2000);
  }, [searchQ, searchTokens]);
  // The item opened from the list: its written marks (C2, IPE220 …) light up on this sheet, so the engineer sees what was counted.
  const focusMarks = useMemo(() => {
    if (!focusedItem || (focusedItem.sheetId && focusedItem.sheetId !== sheet.id)) return [];
    const d = focusedItem.sourceDetails;
    if (d?.marks?.length) return d.marks;
    // Items read before the marks were kept: a steel section name on the layer is the label itself.
    return d?.layer && /^(IPE|HEA|HEB|UPN|UB|UC|TUBE|SHS|RHS|ROD)\s?\d/i.test(d.layer) ? [d.layer] : [];
  }, [focusedItem, sheet.id]);
  const focusHits = useMemo(() => (focusMarks.length ? markHits(searchTokens, focusMarks).slice(0, 3000) : []), [focusMarks, searchTokens]);
  const tokBox = (t: { x: number; y: number; w: number; h: number }) => ({ x: imgOx + t.x * imgW, y: imgOy + t.y * imgH, w: t.w * imgW, h: t.h * imgH });
  const goToHit = (i: number) => {
    if (!searchHits.length) return;
    const n = ((i % searchHits.length) + searchHits.length) % searchHits.length;
    setSearchIdx(n);
    const b = tokBox(searchHits[n]);
    // Letters about 22 px tall, the whole text still on screen.
    const nz = Math.min(22 / Math.max(Math.min(b.w, b.h), 1e-3), (0.8 * Math.min(size.w, size.h)) / Math.max(b.w, b.h, 1e-3));
    centreOn({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, nz);
  };
  useEffect(() => { setSearchIdx(0); if (searchHits.length) goToHit(0); }, [searchHits]);

  // Export: a sharp picture of the sheet with its measurements and markups.
  const exportSheet = async (how: "png" | "print" | "share") => {
    const c = renderSheetForExport({
      dark: how === "print" ? false : cadDark,
      dxf: dxfView ? (sheet.dxfRawSummary as ParsedDxfResult) : undefined,
      layerState: dxfLayerState,
      img: imgRef.current,
      imgBox: { ox: imgOx, oy: imgOy, w: imgW, h: imgH },
      pins: sheet.measurementPins || [],
      markups,
    });
    if (!c) { setNote(tr("هذه لوحة عرض تجريبية: ارفع ملفاً لتصديره")); return; }
    const blob = await canvasToBlob(c);
    const name = `${(sheet.code || "sheet").replace(/[\\/:*?"<>|]/g, "-")}.png`;
    if (how === "png") { downloadBlob(blob, name); setNote(tr("حُفظت صورة اللوحة")); }
    else if (how === "print") printBlob(blob, sheet.title);
    else { const r = await shareBlob(blob, name, sheet.title); setNote(r === "saved" ? tr("المشاركة غير متاحة هنا: حُفظت الصورة بدلاً منها") : r === "shared" ? tr("تمت المشاركة") : ""); }
  };
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(""), 4000); return () => clearTimeout(t); }, [note]);

  // Magnifier under a finger: the drawing around the point, 3× larger, with a crosshair where the point will go.
  const LOUPE = 128, LOUPE_K = 3;
  useEffect(() => {
    const c = loupeCanvasRef.current;
    if (!loupe || !c) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = LOUPE * dpr; c.height = LOUPE * dpr;
    const ctx = c.getContext("2d")!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = cadDark ? DXF_DARK_BG : "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    const at = screenOf(loupe.p);
    const src = dxfCanvasRef.current;
    if (dxfView && src) {
      const sd = src.width / Math.max(1, size.w); // canvas px per screen px
      const half = LOUPE / 2 / LOUPE_K;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(src, (at.x - half) * sd, (at.y - half) * sd, 2 * half * sd, 2 * half * sd, 0, 0, c.width, c.height);
    } else if (imgRef.current && imgRef.current.naturalWidth) {
      const { zoom: z, pan: p, rot: q } = viewRef.current;
      const [cs, sn] = CS[q];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(LOUPE / 2, LOUPE / 2);
      ctx.scale(LOUPE_K, LOUPE_K);
      ctx.translate(-at.x, -at.y);
      ctx.translate(p.x, p.y);
      ctx.scale(z, z);
      ctx.transform(cs, sn, -sn, cs, 0, 0);
      if (cadDark) ctx.filter = "invert(0.9) hue-rotate(180deg)";
      ctx.drawImage(imgRef.current, stageOx + imgOx, stageOy + imgOy, imgW, imgH);
      ctx.filter = "none";
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = loupe.kind && loupe.kind !== "ortho" ? "#22c55e" : "#f59e0b";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(LOUPE / 2, 8); ctx.lineTo(LOUPE / 2, LOUPE - 8); ctx.moveTo(8, LOUPE / 2); ctx.lineTo(LOUPE - 8, LOUPE / 2);
    ctx.stroke();
    if (loupe.kind && loupe.kind !== "ortho") ctx.strokeRect(LOUPE / 2 - 6, LOUPE / 2 - 6, 12, 12);
  }, [loupe, cadDark, dxfView, size.w]);

  const lastPt = activePoints[activePoints.length - 1];
  const seg = hover && lastPt && (toolMode === "length" || toolMode === "area" || toolMode === "calibrate")
    ? (() => {
        const dx = hover.p.x - lastPt.x * STAGE_W, dy = hover.p.y - lastPt.y * STAGE_H;
        let ang = (Math.atan2(-dy, dx) * 180) / Math.PI;
        if (ang < 0) ang += 360;
        return { len: Math.hypot(dx, dy) * metersPerPixel, dx: dx * metersPerPixel, dy: -dy * metersPerPixel, ang };
      })()
    : null;
  const rbBtn = (on: boolean) =>
    `flex h-[50px] md:h-[54px] min-w-[52px] md:min-w-[58px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-bold leading-none ${
      on ? "bg-teal-500 text-slate-900" : "text-slate-600 hover:bg-slate-100"
    }`;
  const rbGroup = (caption: string, children: React.ReactNode, key?: string) => (
    <div key={key || caption} className="flex shrink-0 flex-col items-stretch border-e border-slate-200 px-1 last:border-e-0">
      <div className="flex items-center gap-0.5">{children}</div>
      <div className="hidden md:block pt-0.5 text-center text-[10px] font-bold text-slate-400">{caption}</div>
    </div>
  );
  const svgContent = sampleDrawingsSvg[sheet.id] || "";

  return (
    <div ref={rootRef} className="flex flex-col h-full w-full overflow-hidden relative" style={{ background: "var(--surface)" }}>
      {/* Ribbon (as in DWG viewers): tabs, then big labelled tools in groups. Scale and zoom stay on the tab row. */}
      <div className="shrink-0 border-b border-slate-200 z-10" dir={dir()} style={{ background: "var(--surface)" }}>
        <div className="flex items-center gap-1 border-b border-slate-200 bg-slate-50 px-1.5">
          <div className="flex shrink-0 items-end gap-0.5 pt-1" role="tablist" aria-label={tr("أشرطة الأدوات")}>
            {RIBBONS.map(([k, label]) => (
              <button key={k} role="tab" aria-selected={ribbon === k} onClick={() => setRibbon(k)}
                className={`h-8 rounded-t-lg border border-b-0 px-2.5 sm:px-3.5 text-[13px] font-bold -mb-px ${ribbon === k ? "border-slate-200 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"}`}
                style={ribbon === k ? { background: "var(--surface)" } : undefined}>{label}</button>
            ))}
          </div>
          <div className="ms-auto flex min-w-0 items-center gap-1 py-1 text-xs">
            <button
              onClick={() => { setRibbon("measure"); pickTool("calibrate"); }}
              className={`flex h-7 min-w-0 items-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-bold ${scaleState === "none" ? "border-amber-500 text-amber-800" : "border-slate-300 text-slate-700"}`}
              title={tr("معايرة مقياس الرسم بنقطتين معلومتي المسافة")}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{scaleState === "manual" ? tr("المقياس: معاير ✓") : scaleState === "auto" ? (dxfSummary ? tr("المقياس من الملف ({0})", [dxfUnitShort(dxfSummary)]) : tr("المقياس 1:{0} (من الرسم)", [Number((pdfScaleDenominator(sheet.pdfVector) || 0).toFixed(1))])) : staleScale(sheet.pdfVector) && sheet.pdfVector?.detectedDenominator ? tr("مقياس قديم: أعد رفع الملف أو عايره") : tr("المقياس غير معاير")}</span>
            </button>
            <button onClick={handleZoomOut} className="hidden sm:grid h-7 w-7 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" title={tr("تصغير")} aria-label={tr("تصغير")}><ZoomOut className="w-4 h-4" /></button>
            <button onClick={handleResetView} className="h-7 min-w-[2.75rem] px-1 rounded-lg font-mono font-bold text-slate-700 hover:bg-slate-100" title={tr("ملاءمة الشاشة")}>{Math.round(zoom * 100)}%</button>
            <button onClick={handleZoomIn} className="hidden sm:grid h-7 w-7 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" title={tr("تكبير")} aria-label={tr("تكبير")}><ZoomIn className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="flex items-stretch overflow-x-auto px-1 py-1" role="toolbar" aria-label={RIBBONS.find((r) => r[0] === ribbon)?.[1]}>
          {ribbon === "view" && [
            rbGroup(tr("تنقل"), <>
              <button onClick={() => pickTool("select")} className={rbBtn(toolMode === "select")}><Hand className="w-5 h-5" />{tr("تحريك")}</button>
              <button onClick={() => fitView()} className={rbBtn(false)}><Expand className="w-5 h-5" />{tr("عرض الكل")}</button>
              <button onClick={handleZoomIn} className={rbBtn(false)}><ZoomIn className="w-5 h-5" />{tr("تكبير")}</button>
              <button onClick={handleZoomOut} className={rbBtn(false)}><ZoomOut className="w-5 h-5" />{tr("تصغير")}</button>
              <button onClick={rotateView} className={rbBtn(rot !== 0)}><RotateCw className="w-5 h-5" />{tr("تدوير {0}", [rot ? `${rot * 90}°` : ""])}</button>
            </>, "nav"),
            rbGroup(tr("العرض"), <>
              {sheet.dxfLayers && sheet.dxfLayers.length > 0 && (
                <button onClick={() => setShowLayersDropdown(!showLayersDropdown)} className={rbBtn(showLayersDropdown)}><Layers className="w-5 h-5" />{tr("الطبقات {0}", [sheet.dxfLayers.length])}</button>
              )}
              <button onClick={() => setCadDark((v) => !v)} className={rbBtn(false)} title={tr("خلفية الرسم: داكنة كبرامج الأوتوكاد أو ورق أبيض")}><Contrast className="w-5 h-5" />{cadDark ? tr("خلفية داكنة") : tr("ورق أبيض")}</button>
              <button onClick={() => setSearchOpen((v) => !v)} className={rbBtn(searchOpen)}><Search className="w-5 h-5" />{tr("بحث نص")}</button>
              <button onClick={toggleFull} className={`${rbBtn(isFull)} hidden sm:flex`}>{isFull ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}{isFull ? tr("خروج") : tr("ملء الشاشة")}</button>
            </>, "show"),
          ]}
          {ribbon === "measure" && [
            rbGroup(tr("قياس يدوي"), <>
              {(([
                ["select", tr("تصفح"), MousePointer],
                ["length", tr("مسافة"), Ruler],
                ["area", tr("مساحة"), Square],
                ["count", tr("عدّ"), Hash],
                ["calibrate", tr("معايرة"), Crosshair],
              ] as [ToolMode, string, React.ComponentType<{ className?: string }>][])).map(([mode, label, Icon]) => (
                <button key={mode} onClick={() => pickTool(mode)} className={rbBtn(toolMode === mode)}><Icon className="w-5 h-5" />{label}</button>
              ))}
            </>, "manual"),
            (sheet.fileType === "pdf" || dxfTool) ? rbGroup(tr("حصر ذكي"), <>
              {(([
                ["symbols", tr("عدّ المتشابه"), Copy],
                ["lines", tr("أطوال متشابهة"), Spline],
                ["shape", tr("مساحة شكل"), Pentagon],
                ["text", tr("عدّ نص"), Type],
              ] as [ToolMode, string, React.ComponentType<{ className?: string }>][])).map(([mode, label, Icon]) => (
                <button key={mode} onClick={() => pickTool(mode)} className={rbBtn(toolMode === mode)}><Icon className="w-5 h-5" />{label}</button>
              ))}
            </>, "smart") : null,
            rbGroup(tr("مساعدات الرسم"), <>
              <button onClick={() => setSnapOn((v) => !v)} className={rbBtn(snapOn)} title="F3" aria-pressed={snapOn}><Magnet className="w-5 h-5" />{tr("التقاط")}</button>
              <button onClick={() => setOrthoOn((v) => !v)} className={rbBtn(orthoOn)} title="F8" aria-pressed={orthoOn}><CornerDownLeft className="w-5 h-5" />{tr("متعامد")}</button>
            </>, "aids"),
          ]}
          {ribbon === "markup" && [
            rbGroup(tr("أدوات التعليق"), <>
              {MARKUP_TOOLS.map(([k, label, Icon]) => (
                <button key={k} onClick={() => { pickTool("markup"); setMarkupKind(k); }} className={rbBtn(toolMode === "markup" && markupKind === k)}><Icon className="w-5 h-5" />{label}</button>
              ))}
            </>, "tools"),
            rbGroup(tr("اللون"), <div className="grid grid-cols-3 gap-1 px-1">
              {MARKUP_COLOURS.map((c) => (
                <button key={c} onClick={() => setMarkupColor(c)} aria-label={tr("لون {0}", [c])} aria-pressed={markupColor === c}
                  className={`h-[22px] w-[22px] rounded-full border-2 ${markupColor === c ? "border-teal-600 ring-2 ring-teal-300" : "border-slate-300"}`} style={{ backgroundColor: c }} />
              ))}
            </div>, "colour"),
            rbGroup(tr("تعديل"), <>
              <button disabled={!markups.length} onClick={() => saveMarkups(markups.slice(0, -1))} className={`${rbBtn(false)} disabled:opacity-40`}><Undo2 className="w-5 h-5" />{tr("تراجع")}</button>
              <button disabled={!markups.length} onClick={() => { if (window.confirm(tr("حذف كل التعليقات ({0}) من هذه اللوحة؟", [markups.length]))) saveMarkups([]); }} className={`${rbBtn(false)} disabled:opacity-40`}><X className="w-5 h-5" />{tr("حذف الكل")}</button>
            </>, "edit"),
          ]}
          {ribbon === "export" && [
            rbGroup(tr("تصدير اللوحة مع القياسات والتعليقات"), <>
              <button onClick={() => void exportSheet("png")} className={rbBtn(false)}><ImageDown className="w-5 h-5" />{tr("حفظ صورة")}</button>
              <button onClick={() => void exportSheet("print")} className={rbBtn(false)}><Printer className="w-5 h-5" />{tr("طباعة")}</button>
              <button onClick={() => void exportSheet("share")} className={rbBtn(false)}><Share2 className="w-5 h-5" />{tr("مشاركة")}</button>
            </>, "out"),
          ]}
        </div>
      </div>

      {focusMarks.length > 0 && (
        <div className="border-b border-slate-300 px-4 py-1.5 flex items-center justify-between gap-2 text-xs text-slate-700 z-10">
          <span className="min-w-0 truncate">
            {focusHits.length
              ? tr("علامات البند «{0}» مميّزة على المخطط: {1}", [focusMarks.slice(0, 4).join("، "), focusHits.length])
              : tr("لم أجد «{0}» مكتوبة في هذه اللوحة", [focusMarks.slice(0, 4).join("، ")])}
          </span>
          {onCloseFocusedItem && (
            <button onClick={onCloseFocusedItem} className="flex shrink-0 items-center gap-1 px-2 py-0.5 rounded border border-slate-300 text-slate-700">
              <X className="w-3 h-3" /><span>{tr("إخفاء")}</span>
            </button>
          )}
        </div>
      )}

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
        onPointerLeave={(e) => { if (e.pointerType === "mouse") setHover(null); }}
        onClick={handleContainerClick}
        // The zoomed drawing overflows this box; focusing a field inside it (layer search) must not scroll it sideways.
        onScroll={(e) => { e.currentTarget.scrollLeft = 0; e.currentTarget.scrollTop = 0; }}
        style={{ touchAction: "none", background: cadDark ? DXF_DARK_BG : dxfView ? "#ffffff" : undefined }}
        className={`flex-1 relative w-full h-full overflow-hidden select-none ${
          toolMode === "select" ? (isDragging ? "cursor-grabbing" : "cursor-grab") : POINT_MODES.includes(toolMode) && hover ? "cursor-none" : "cursor-crosshair"
        }`}
      >
        {dxfView && <canvas ref={dxfCanvasRef} className="absolute inset-0 pointer-events-none" style={{ width: "100%", height: "100%" }} />}
        <div
          className={`absolute inset-0 ${dxfView ? "" : "transition-transform"} origin-top-left flex items-center justify-center pointer-events-auto`}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rot * 90}deg)`,
          }}
        >
          {sheet.imageUrl ? (
            <img
              ref={imgRef}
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
            {focusHits.map((t, i) => {
              const b = tokBox(t), pad = 4 / zoom;
              return <rect key={`f${i}`} x={b.x - pad} y={b.y - pad} width={b.w + 2 * pad} height={b.h + 2 * pad} rx={3 / zoom} fill="#14b8a6" fillOpacity={0.22} stroke="#0d9488" strokeWidth={2 / zoom} />;
            })}
            {searchOpen && searchHits.map((t, i) => {
              const b = tokBox(t), on = i === searchIdx, pad = 3 / zoom;
              return <rect key={`s${i}`} x={b.x - pad} y={b.y - pad} width={b.w + 2 * pad} height={b.h + 2 * pad} fill="#facc15" fillOpacity={on ? 0.35 : 0.15} stroke={on ? "#f59e0b" : "#facc15"} strokeWidth={(on ? 2.5 : 1.2) / zoom} />;
            })}
            {[...markups, ...(mkDraft ? [mkDraft] : [])].map((m) => m.kind === "text"
              ? <text key={m.id} x={m.points[0].x * STAGE_W} y={m.points[0].y * STAGE_H} fill={m.color} fontSize={m.size || 14} fontWeight={700} fontFamily="sans-serif" direction="ltr" textAnchor="start" style={{ direction: "ltr" }}>{m.text}</text>
              : <path key={m.id} d={markupPath(m, STAGE_W, STAGE_H, m.size || 14, m.size || 18)} fill="none" stroke={m.color} strokeWidth={2.5 / zoom} strokeLinejoin="round" strokeLinecap="round" />)}
            {textDraft && <circle cx={textDraft.p.x * STAGE_W} cy={textDraft.p.y * STAGE_H} r={4 / zoom} fill={markupColor} />}
            {(() => {
              const h = loupe || hover;
              if (!h || !POINT_MODES.includes(toolMode)) return null;
              const last = activePoints[activePoints.length - 1], first = activePoints[0];
              const w = 1.5 / zoom, r = 7 / zoom, { x, y } = h.p;
              return (
                <g>
                  {last && toolMode !== "count" && <line x1={last.x * STAGE_W} y1={last.y * STAGE_H} x2={x} y2={y} stroke="#14b8a6" strokeWidth={2 / zoom} strokeDasharray={`${6 / zoom} ${4 / zoom}`} />}
                  {first && toolMode === "area" && activePoints.length >= 2 && <line x1={first.x * STAGE_W} y1={first.y * STAGE_H} x2={x} y2={y} stroke="#14b8a6" strokeOpacity={0.5} strokeWidth={1.5 / zoom} strokeDasharray={`${6 / zoom} ${4 / zoom}`} />}
                  {h.kind === "end" && <rect x={x - r} y={y - r} width={2 * r} height={2 * r} fill="none" stroke="#22c55e" strokeWidth={2 * w} />}
                  {h.kind === "mid" && <path d={`M${x} ${y - r * 1.2}L${x + r * 1.1} ${y + r * 0.8}L${x - r * 1.1} ${y + r * 0.8}Z`} fill="none" stroke="#22c55e" strokeWidth={2 * w} />}
                  {h.kind === "near" && <path d={`M${x - r} ${y - r}L${x + r} ${y + r}L${x - r} ${y + r}L${x + r} ${y - r}Z`} fill="none" stroke="#22c55e" strokeWidth={2 * w} />}
                  {!h.kind || h.kind === "ortho" ? <circle cx={x} cy={y} r={3 / zoom} fill="#f59e0b" /> : null}
                </g>
              );
            })()}
          </svg>

          {activePoints.map((pt, idx) => (
            <div key={`a${idx}`} className="absolute z-20 w-3.5 h-3.5 rounded-full bg-teal-500 ring-2 ring-white pointer-events-none" style={{ left: pt.x * STAGE_W, top: pt.y * STAGE_H, transform: `translate(-50%, -50%) rotate(${-rot * 90}deg) scale(${1 / zoom})` }} />
          ))}

          {sheet.measurementPins?.map((pin) => {
            if (!pin.points?.length) return null;
            const pts = pin.type === "count" ? pin.points : [pin.points[0]];
            return pts.map((q, i) => (
              <button
                key={`${pin.id}-${i}`}
                onClick={(e) => { e.stopPropagation(); setToolMode("select"); setActivePoints([]); setSelectedPinId(pin.id === selectedPinId ? null : pin.id); }}
                className={`absolute z-20 grid place-items-center rounded-full text-white shadow-lg ring-2 pointer-events-auto ${pin.id === selectedPinId ? "ring-teal-300 w-7 h-7" : "ring-white/80 w-5 h-5"}`}
                style={{ left: q.x * STAGE_W, top: q.y * STAGE_H, transform: `translate(-50%, -50%) rotate(${-rot * 90}deg) scale(${1 / zoom})`, backgroundColor: pin.color || "#0d9488", minHeight: 0 }}
                aria-label={pin.label}
              >
                <MapPin className="w-3 h-3" />
              </button>
            ));
          })}
          </div>
        </div>

        {searchOpen && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-40 flex w-[min(420px,calc(100%-16px))] items-center gap-1 rounded-xl border border-slate-200 p-1 shadow-xl" dir={dir()} style={{ background: "var(--surface)" }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            <Search className="mx-1 w-4 h-4 shrink-0 text-slate-400" />
            <input autoFocus value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder={tr("ابحث عن نص في اللوحة (مثل C2)")}
              onKeyDown={(e) => { if (e.key === "Enter") goToHit(searchIdx + (e.shiftKey ? -1 : 1)); if (e.key === "Escape") setSearchOpen(false); }}
              className="h-9 min-w-0 flex-1 bg-transparent text-[14px] outline-none" />
            <span className="shrink-0 font-mono text-[12px] text-slate-500">{searchQ.trim() ? (searchHits.length ? `${searchIdx + 1}/${searchHits.length}` : "0") : ""}</span>
            <button disabled={!searchHits.length} onClick={() => goToHit(searchIdx - 1)} aria-label={tr("السابق")} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-40"><ChevronUp className="w-4 h-4" /></button>
            <button disabled={!searchHits.length} onClick={() => goToHit(searchIdx + 1)} aria-label={tr("التالي")} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 disabled:opacity-40"><ChevronDown className="w-4 h-4" /></button>
            <button onClick={() => setSearchOpen(false)} aria-label={tr("إغلاق البحث")} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"><X className="w-4 h-4" /></button>
          </div>
        )}
        {loupe && (
          <canvas ref={loupeCanvasRef} className="absolute z-40 pointer-events-none rounded-full border-2 border-teal-500 shadow-2xl"
            style={{ width: LOUPE, height: LOUPE, left: Math.min(Math.max(loupe.cx - LOUPE / 2, 4), size.w - LOUPE - 4), top: loupe.cy - LOUPE - 36 < 4 ? loupe.cy + 36 : loupe.cy - LOUPE - 36 }} />
        )}

        {note && (
          <div className="absolute top-2 start-2 z-40 rounded-xl bg-slate-900/90 px-3 py-2 text-[13px] font-bold text-white shadow-xl" dir={dir()}>{note}</div>
        )}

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
            if (textDraft) {
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className="text-[13px] font-bold text-slate-600">{tr("نص التعليق")}</div>
                  <input autoFocus value={textDraft.text} onChange={(e) => setTextDraft({ ...textDraft, text: e.target.value })}
                    onKeyDown={(e) => { if (e.key === "Enter" && textDraft.text.trim()) { saveMarkups([...markups, { id: `mk-${Date.now()}`, kind: "text", color: markupColor, points: [textDraft.p], text: textDraft.text.trim(), size: 16 / zoom }]); setTextDraft(null); } }}
                    placeholder={tr("مثال: يراجع مع المصمم")} className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-[15px]" style={{ background: "var(--surface)" }} />
                  <div className="mt-2.5 grid grid-cols-[1fr_auto] gap-2">
                    <button disabled={!textDraft.text.trim()} onClick={() => { saveMarkups([...markups, { id: `mk-${Date.now()}`, kind: "text", color: markupColor, points: [textDraft.p], text: textDraft.text.trim(), size: 16 / zoom }]); setTextDraft(null); }} className="qto-cta h-11 rounded-xl text-sm disabled:opacity-40">{tr("إضافة التعليق")}</button>
                    <button onClick={() => setTextDraft(null)} className="h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700">{tr("إلغاء")}</button>
                  </div>
                </div>
              );
            }
            if (toolMode === "markup") {
              const hint = markupKind === "text" ? tr("اضغط مكان التعليق ثم اكتب نصه") : markupKind === "eraser" ? tr("اضغط على تعليق لحذفه") : markupKind === "pen" ? tr("ارسم بإصبعك أو بالفأرة") : tr("اسحب على اللوحة لرسم الشكل");
              return (
                <div className={`${card} flex items-center gap-2`} style={{ background: "var(--surface)" }}>
                  <span className="h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: markupColor }} />
                  <span className="flex-1 text-[13.5px] font-bold text-slate-800 leading-6">{hint}{onSaveMarkups ? "" : tr(" (لا يُحفظ هنا)")}</span>
                  <button onClick={() => pickTool("select")} className="h-10 rounded-xl border border-slate-300 px-3.5 text-sm font-bold text-slate-700">{tr("إنهاء")}</button>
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
                  {n >= minPoints && <div className="font-mono text-lg font-extrabold text-slate-900">{liveValue().toLocaleString("en-US", { maximumFractionDigits: 2 })} <span className="text-xs text-slate-500">{td(toolMode === "length" ? "م.ط" : toolMode === "area" ? "م²" : "عدد")}</span></div>}
                  {toolMode !== "count" && scaleState === "none" && (
                    <button onClick={() => { setToolMode("calibrate"); setActivePoints([]); }} className="text-[12px] font-bold text-amber-800 underline">{tr("المقياس غير معاير: عايره أولاً")}</button>
                  )}
                </div>
                {n > 0 && <button onClick={() => setActivePoints((p) => p.slice(0, -1))} aria-label={tr("تراجع")} className="grid h-11 w-11 place-items-center rounded-xl border border-slate-300 text-slate-700"><Undo2 className="w-5 h-5" /></button>}
                <button disabled={n < minPoints} onClick={finishMeasure} className="qto-cta h-11 rounded-xl px-4 text-sm disabled:opacity-40">{tr("إنهاء")}</button>
              </div>
            );
          })()}

        </div>

        {showLayersDropdown && sheet.dxfLayers && sheet.dxfLayers.length > 0 && (
          <div className="absolute top-2 bottom-2 end-2 z-40 w-[min(300px,calc(100%-16px))] flex flex-col rounded-2xl border border-slate-200 shadow-xl text-xs" style={{ background: "var(--surface)" }} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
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

      {/* Status bar (as in CAD programs): the model tab, pointer coordinates in the drawing's units, snap and ortho
          toggles, the segment being drawn, zoom, scale and the active tool. */}
      <div className="h-8 shrink-0 flex items-center gap-2 border-t border-slate-200 bg-slate-50 px-2 text-[11px] text-slate-500 overflow-x-auto" dir="ltr">
        <span className="shrink-0 rounded-md border border-slate-300 px-2 py-0.5 font-sans font-bold text-slate-700" style={{ background: "var(--surface)" }}>{tr("النموذج")}</span>
        <span ref={coordRef} className="min-w-[150px] shrink-0 font-mono text-slate-700">X —  Y —</span>
        <button onClick={() => setSnapOn((v) => !v)} aria-pressed={snapOn} title="F3" className={`shrink-0 rounded-md px-2 py-0.5 font-sans font-bold ${snapOn ? "bg-teal-500 text-slate-900" : "border border-slate-300 text-slate-500"}`}>{tr("التقاط")}</button>
        <button onClick={() => setOrthoOn((v) => !v)} aria-pressed={orthoOn} title="F8" className={`shrink-0 rounded-md px-2 py-0.5 font-sans font-bold ${orthoOn ? "bg-teal-500 text-slate-900" : "border border-slate-300 text-slate-500"}`}>{tr("متعامد")}</button>
        {seg && <span className="shrink-0 font-mono text-slate-700">L {seg.len.toFixed(2)} m  ∠ {seg.ang.toFixed(1)}°  ΔX {seg.dx.toFixed(2)}  ΔY {seg.dy.toFixed(2)}</span>}
        {(hover || loupe)?.kind && <span className="shrink-0 font-sans font-bold text-green-600">{SNAP_NAME[(hover || loupe)!.kind!]}</span>}
        <span className="shrink-0 font-mono">{Math.round(zoom * 100)}%</span>
        <span className="hidden sm:inline shrink-0 font-mono">{dxfSummary ? `unit: ${dxfSummary.unitInfo?.name || "?"}` : scaleState === "none" ? "no scale" : `1 px = ${metersPerPixel.toPrecision(3)} m`}</span>
        {sheet.dxfLayers && sheet.dxfLayers.length > 0 && <span className="hidden sm:inline shrink-0 font-mono">layers {sheet.dxfLayers.filter((l) => dxfLayerState[l.name] !== false).length}/{sheet.dxfLayers.length}</span>}
        <span className="ml-auto shrink-0 font-sans font-bold text-slate-600" dir={dir()}>{toolMode === "markup" ? tr("تعليق: {0}", [MARKUP_TOOLS.find((t) => t[0] === markupKind)?.[1]]) : ({ select: tr("تصفح"), calibrate: tr("معايرة"), count: tr("عدّ"), length: tr("مسافة"), area: tr("مساحة"), symbols: tr("عدّ المتشابه"), lines: tr("أطوال متشابهة"), shape: tr("مساحة شكل"), text: tr("عدّ نص") } as Record<string, string>)[toolMode]}</span>
      </div>
    </div>
  );
};


