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
  FolderOpen,
  FileStack,
  PanelLeftOpen,
  ScanLine,
  Triangle,
  LocateFixed,
  FileSpreadsheet,
  ListTree,
  Send,
  Save,
  Shapes,
  BrickWall,
  MoveHorizontal,
  RefreshCw,
  BarChart3,
  Settings2,
  Columns2,
  Rows2,
  BoxSelect,
  Map as MapIcon,
} from "lucide-react";
import {
  BlueprintSheet,
  MeasurementPin,
  SheetCalibration,
  VisualSearchToken,
  TakeoffItem,
  ReviewStatus,
  SheetMarkup,
  TakeoffItem as TItem,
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
import { effectiveTheme, toggleTheme } from "../theme";
import { ViewerStatusBar } from "./viewer/ViewerStatusBar";
import { ViewerSidePanel, SideTab } from "./viewer/ViewerSidePanel";
import { isPinExported, pinBlockReason, pinItemId, type SheetExportPlan } from "../utils/drawingTakeoff";
import { entityProps, loadLayerStates, primsInBox, primsPath, saveLayerStates, selectionSummary, type EntityProps, type LayerStates, type SelectionSummary } from "../utils/cadSelect";
import { MiniMap } from "./viewer/MiniMap";
import { blockCounts, formatArea, formatLength, loadDimPrefs, measurementStats, saveDimPrefs, wallArea, type DimPrefs } from "../utils/viewerSheet";
import { STAGE_W, STAGE_H, measurementsCsv, polygonPerimeter, angleAt, calibrationFromRatio, centreOf, isCalibrated, looksUnscaled, parseLatinNumber, parseScaleRatio, releaseCanvas, scaleStatus, scaleText } from "../utils/viewerSheet";
import { siblingScale } from "../utils/sheetScale";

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
  /** The project's sheets that have a file: counted in the status bar; a page without a scale offers its sister pages' one. */
  siblings?: BlueprintSheet[];
  onSelectSheet?: (id: string) => void;
  /** Delete the current sheet (asks first). */
  onDeleteSheet?: () => void;
  /** Remove every measurement drawn on the current sheet (items already in the table stay). */
  onClearPins?: () => void;
  /** Open a drawing file (PDF, DWG, DXF, image). */
  onOpenFile?: () => void;
  /** The takeoff items of this sheet: tells which measurements are already in the table. */
  sheetItems?: TItem[];
  /** «تصدير الكميات من المخطط»: the sheet's measurements not yet in the table go into it; returns the message to show. */
  onExportQuantities?: () => { added: number; message: string; plan?: SheetExportPlan };
  /** What the export would do now (priced from the price list, units checked), shown before it runs. */
  onPlanExport?: () => SheetExportPlan;
  /** Changes when the top bar's export button is pressed: the review opens. */
  openExportKey?: number;
  /** Go to the takeoff table after an export. */
  onOpenTakeoff?: () => void;
  /** Split screen: this pane takes the keyboard while active; a press anywhere in it makes it active. */
  active?: boolean;
  onActivate?: () => void;
  /** The split now (side by side «row», one above the other «col», or none) and the buttons that change it. */
  split?: "row" | "col" | null;
  onSplit?: (d: "row" | "col" | null) => void;
  /** Start with the side panel folded (the second pane of a split). */
  startSideClosed?: boolean;
}

type ToolMode = "select" | "calibrate" | "count" | "length" | "area" | "angle" | "point" | "zoomwin" | "winselect" | "entity" | "markup" | SmartMode;
/** CAD entity type in words (properties panel, statistics). */
const KIND_NAME: Record<string, string> = { LINE: tr("خط"), LWPOLYLINE: tr("خط متعدد"), POLYLINE: tr("خط متعدد"), CIRCLE: tr("دائرة"), ARC: tr("قوس"), HATCH: tr("تهشير"), PATH: tr("مسار"), "PATH (closed)": tr("مسار مغلق") };
const kindName = (k: string) => KIND_NAME[k] || k;
/** Tools that place points on the drawing: they snap to it and show the magnifier under a finger. */
const POINT_MODES: string[] = ["calibrate", "count", "length", "area", "angle", "point"];
type Ribbon = "file" | "view" | "measure" | "layers" | "markup" | "export";
/** The ribbon's tabs, by job: file, view, measure, layers and sheets, review markups, export and share. */
const RIBBONS: [Ribbon, string][] = [["file", tr("ملف")], ["view", tr("عرض اللوحة")], ["measure", tr("قياس")], ["layers", tr("الطبقات")], ["markup", tr("مراجعة")], ["export", tr("تصدير")]];
/** Calibration units: the real distance between the two points can be typed in metres, centimetres or millimetres. */
const CALIB_UNITS: [string, number][] = [["م", 1], ["سم", 0.01], ["مم", 0.001]];
const MARKUP_TOOLS: [MarkupKind | "eraser", string, React.ComponentType<{ className?: string }>][] = [
  ["cloud", tr("سحابة"), Cloud], ["rect", tr("مستطيل"), RectangleHorizontal], ["ellipse", tr("بيضاوي"), Circle], ["line", tr("خط"), Minus],
  ["arrow", tr("سهم"), MoveUpRight], ["pen", tr("قلم حر"), Pencil], ["text", tr("نص"), Type], ["dim", tr("بُعد"), MoveHorizontal], ["eraser", tr("ممحاة"), Eraser],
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
  siblings = [],
  onSelectSheet,
  onDeleteSheet,
  onClearPins,
  onOpenFile,
  sheetItems = [],
  onExportQuantities,
  onPlanExport,
  openExportKey = 0,
  onOpenTakeoff,
  active = true,
  onActivate,
  split = null,
  onSplit,
  startSideClosed = false,
}) => {
  const activeRef = useRef(active);
  activeRef.current = active;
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
  const [draft, setDraft] = useState<{ type: "length" | "area" | "count"; value: number; unit: string; points: { x: number; y: number }[]; wall?: { length: number; height: number; openings: number } } | null>(null);
  /** Wall face on a measured length: height and openings typed in (Latin digits). */
  const [wallH, setWallH] = useState("3.0");
  const [wallO, setWallO] = useState("0");
  /** «قياس عنصر»: the drawn entity under the tap, measured (stage px path, fractions for the measurement). */
  const [entity, setEntity] = useState<{ length: number; area: number; closed: boolean; d: string; points: { x: number; y: number }[]; layer?: string } | null>(null);
  /** Dimension settings (shown units and decimals), kept on this device. */
  const [dim, setDim] = useState<DimPrefs>(() => loadDimPrefs());
  const [dimOpen, setDimOpen] = useState(false);
  useEffect(() => saveDimPrefs(dim), [dim]);
  /** «إعادة الرسم»: bumps to redraw the CAD canvas and reload the page geometry (as Regen in CAD programs). */
  const [regen, setRegen] = useState(0);
  const [draftName, setDraftName] = useState("");
  const [draftCat, setDraftCat] = useState("");
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [dxfLayerState, setDxfLayerState] = useState<Record<string, boolean>>({});

  // Calibration prompt state
  const [pendingCalibPts, setPendingCalibPts] = useState<{ x: number; y: number }[] | null>(null);
  const [calibMetersInput, setCalibMetersInput] = useState<string>("5.0");
  /** Typed print scale (1:N) for a PDF page, the other way to calibrate. */
  const [ratioInput, setRatioInput] = useState("");
  const [calibUnit, setCalibUnit] = useState(1);
  /** The export review: open, and the message after the export ran. */
  const [exportOpen, setExportOpen] = useState(false);
  const [exportResult, setExportResult] = useState<{ message: string; plan?: SheetExportPlan } | null>(null);
  useEffect(() => { if (openExportKey) { setExportResult(null); setExportOpen(true); } }, [openExportKey]);
  // Side panel (sheets, layers, measurements and markups): open beside the drawing on wide screens, folded on phones.
  const [sideOpen, setSideOpen] = useState(() => { if (startSideClosed) return false; try { return window.innerWidth >= 1280 && localStorage.getItem("qto-viewer-side") !== "0"; } catch { return false; } });
  const [sideTab, setSideTab] = useState<SideTab>("sheets");
  const openSide = (tab: SideTab) => { setSideTab(tab); setSideOpen(true); try { localStorage.setItem("qto-viewer-side", "1"); } catch { /* private mode */ } };
  const closeSide = () => { setSideOpen(false); try { localStorage.setItem("qto-viewer-side", "0"); } catch { /* private mode */ } };
  /** Zoom window: the box being dragged, stage px. */
  const [zoomBox, setZoomBox] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const zoomBoxRef = useRef<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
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
  const [picked, setPicked] = useState<{ layer: string; length: number; area: number; closed: boolean; d: string; props?: EntityProps } | null>(null);
  /** Window selection: the entities inside the dragged box and their totals. */
  const [winSel, setWinSel] = useState<{ idx: number[]; sum: SelectionSummary; d: string; box: { x: number; y: number }[] } | null>(null);
  /** Saved layer states of this sheet (on this device). */
  const [layerStates, setLayerStates] = useState<LayerStates>(() => loadLayerStates(sheet.id));
  useEffect(() => { setLayerStates(loadLayerStates(sheet.id)); }, [sheet.id]);
  const [showMini, setShowMini] = useState(() => { try { return localStorage.getItem("qto-minimap") !== "0"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("qto-minimap", showMini ? "1" : "0"); } catch { /* private mode */ } }, [showMini]);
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
  const [ribbon, setRibbon] = useState<Ribbon>(() => { try { const r = localStorage.getItem("qto-ribbon") as Ribbon; return RIBBONS.some((x) => x[0] === r) ? r : "measure"; } catch { return "measure"; } });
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
    setDxfLayerState({});
    setRatioInput("");
    // Free the previous sheet's drawing canvas and magnifier now: a large DXF view is tens of MB on a phone.
    const dxfCanvas = dxfCanvasRef.current, loupeCanvas = loupeCanvasRef.current;
    return () => { releaseCanvas(dxfCanvas); releaseCanvas(loupeCanvas); };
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
  /** A PDF page with no scale of its own (3-D view, perspective, table): lengths on it are not real until calibrated. */
  const unscaledPage = looksUnscaled(sheet);
  const sib = scaleState === "none" ? siblingScale(sheet, siblings) : undefined;
  /** A typed 1:N needs the page size in points: PDF pages only (an image has no print size, a DXF has its own units). */
  const canRatio = sheet.fileType === "pdf" && !!sheet.pdfVector?.pageWidthPt && !!sheet.pdfVector?.pageHeightPt;
  const applyRatio = (den: number | undefined) => {
    const c = den ? calibrationFromRatio(den, sheet.pdfVector, imageAspect) : undefined;
    if (!c) { setNote(tr("اكتب المقياس هكذا: 1:100")); return; }
    onCalibrateSheet(c);
    setNote(tr("اعتُمد المقياس 1:{0} لهذه اللوحة", [Number(den!.toFixed(1))]));
    setRatioInput("");
    setActivePoints([]);
    setPendingCalibPts(null);
    setToolMode("length");
  };
  /** Display mode: the drawing and the app together, dark (the default, as in CAD programs) or light. */
  const toggleMode = () => {
    const next = !cadDark;
    setCadDark(next);
    if ((effectiveTheme() === "dark") !== next) toggleTheme();
  };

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
  }, [sheet, dxfView, dxfLayerState, focusedItem, zoom, pan, size, cadDark, stageOx, stageOy, rot, regen]);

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

  /** Zoom window: fit the dragged box (stage px) to the screen; a box too small to mean anything zooms in a step there. */
  const zoomToBox = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const r = containerRef.current?.getBoundingClientRect();
    if (!r) return;
    const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (w * viewRef.current.zoom < 8 || h * viewRef.current.zoom < 8) { centreOn(mid, viewRef.current.zoom * 2); return; }
    const odd = viewRef.current.rot % 2 === 1;
    centreOn(mid, 0.95 * Math.min(r.width / (odd ? h : w), r.height / (odd ? w : h)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      // a second finger means pinch: drop the stroke or the magnifier the first one started
      mkRef.current = null; setMkDraft(null);
      loupeRef.current = null; setLoupe(null);
    }
    if (pointersRef.current.size === 1 && (toolMode === "zoomwin" || toolMode === "winselect") && e.button === 0 && !e.altKey) {
      const sp = stagePxAt(e.clientX, e.clientY);
      zoomBoxRef.current = { a: sp, b: sp };
      setZoomBox(zoomBoxRef.current);
      e.currentTarget.setPointerCapture?.(e.pointerId);
      return;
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
    if (zoomBoxRef.current && pointersRef.current.size === 1) {
      zoomBoxRef.current = { a: zoomBoxRef.current.a, b: stagePxAt(e.clientX, e.clientY) };
      setZoomBox(zoomBoxRef.current);
      return;
    }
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
    const zb = zoomBoxRef.current;
    if (zb) {
      zoomBoxRef.current = null;
      setZoomBox(null);
      if (e.type === "pointerup") { if (toolMode === "winselect") runWindowSelect(zb.a, zb.b); else zoomToBox(zb.a, zb.b); }
      suppressClickRef.current = true;
    }
    const mk = mkRef.current;
    if (mk && pointersRef.current.size === 1) {
      mkRef.current = null;
      setMkDraft(null);
      const a = mk.points[0], b = mk.points[mk.points.length - 1];
      let moved = 0;
      for (const q of mk.points) moved = Math.max(moved, Math.hypot((q.x - a.x) * STAGE_W, (q.y - a.y) * STAGE_H));
      if (e.type === "pointerup" && moved * zoom > 4 && b) {
        const dimText = mk.kind === "dim" ? (scaleState === "none" ? "?" : formatLength(Math.hypot((b.x - a.x) * STAGE_W, (b.y - a.y) * STAGE_H) * metersPerPixel, dim)) : undefined;
        saveMarkups([...markups, mk.kind === "pen" ? { ...mk, points: thinStroke(mk.points, 1.5 / zoom, STAGE_W, STAGE_H) } : dimText ? { ...mk, text: dimText } : mk]);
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

  /** Saves the measurement; `toTable` also puts it in the takeoff table now (otherwise «تصدير الكميات من المخطط» does later). */
  const saveDraft = (toTable = true) => {
    if (!draft) return;
    const name = draftName.trim() || tr("{0} مقاسة", [TYPE_LABEL[draft.type]]);
    const pin: MeasurementPin = {
      id: `pin-${Date.now()}`,
      sheetId: sheet.id,
      type: draft.type,
      label: name,
      color: draft.type === "length" ? "#0d9488" : draft.type === "area" ? "#0f766e" : "#b58216",
      points: draft.points,
      calculatedValue: draft.value,
      unit: draft.unit,
      category: draftCat || undefined,
      calibrated: draft.type === "count" || scaleState !== "none",
      ...(draft.wall ? { wall: draft.wall } : {}),
    };
    pin.linkedItemId = pinItemId(pin);
    onAddMeasurementPin(pin);
    if (toTable) onConvertPinToItem(pin);
    else setNote(tr("حُفظ القياس على اللوحة: رحّله مع غيره بزر «تصدير الكميات من المخطط»"));
    setDraft(null);
    setActivePoints([]);
  };

  const confirmCalibration = () => {
    if (!pendingCalibPts || pendingCalibPts.length !== 2) return;
    const realMeters = parseLatinNumber(calibMetersInput) * calibUnit;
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
      source: "points",
    });
    setNote(tr("اعتُمدت المعايرة: {0} م بين النقطتين", [Number(realMeters.toFixed(4))]));
    setPendingCalibPts(null);
    setActivePoints([]);
    setToolMode("length");
  };

  /**
   * «قياس عنصر»: the drawn line, polyline, circle or arc under the tap (DWG/DXF entities or the PDF page's vector paths;
   * arcs and circles are already split into short segments), with its length and, when closed, its area and perimeter.
   */
  const measureEntity = (sp: { x: number; y: number }) => {
    if (!toolGeom) { setEntity(null); setNote(toolGeom === undefined ? tr("جارٍ تحميل خطوط اللوحة…") : tr("هذه الأداة تحتاج خطوط اللوحة: ارفع ملف PDF من جديد (اللوحات المرفوعة قبل الإصدار 8.63 لم تُحفظ خطوطها)")); return; }
    const g = toolGeom;
    const tap = dxfTool ? { x: sp.x / STAGE_W, y: sp.y / STAGE_H } : stageToFrac({ x: sp.x / STAGE_W, y: sp.y / STAGE_H });
    const r = pickPrim(g, tap, (10 / zoom) * (g.vpW / (dxfTool ? STAGE_W : imgW)));
    if (!r) { setEntity(null); setNote(tr("لا يوجد عنصر مرسوم هنا؛ اضغط على الخط نفسه")); return; }
    const mPerPt = metersPerPixel * ((dxfTool ? STAGE_W : imgW) / g.vpW);
    const toStage = (fx: number, fy: number) => (dxfTool ? { x: fx, y: fy } : fracToStage({ x: fx, y: fy }));
    const pts: { x: number; y: number }[] = [];
    let d = "";
    for (let k = g.starts[r.index]; k < g.starts[r.index + 1]; k++) {
      const q = toStage(g.coords[k * 2], g.coords[k * 2 + 1]);
      pts.push(q);
      d += `${d ? "L" : "M"}${(q.x * STAGE_W).toFixed(1)} ${(q.y * STAGE_H).toFixed(1)}`;
    }
    if (r.closed) d += "Z";
    // a measurement keeps at most ~200 points (a circle is many short segments)
    const step = Math.max(1, Math.ceil(pts.length / 200));
    const kept = pts.filter((_, i) => i % step === 0);
    setEntity({ length: r.lengthPt * mPerPt, area: r.areaPt2 * mPerPt * mPerPt, closed: r.closed, d, points: kept, layer: dxfTool?.primLayer[r.index] });
  };

  /** «تصفح»: the entity under the tap (DWG/DXF entity or PDF path) and its properties, as a CAD properties panel. */
  const pickAt = (tapStage: { x: number; y: number }) => {
    const g = toolGeom;
    if (!g) return;
    const tap = dxfTool ? tapStage : stageToFrac(tapStage);
    const fitW = dxfTool ? STAGE_W : imgW;
    const r = pickPrim(g, tap, (10 / zoom) * (g.vpW / fitW));
    if (!r) { setPicked(null); return; }
    const mPerPt = metersPerPixel * (fitW / g.vpW);
    const toStage = (fx: number, fy: number) => (dxfTool ? { x: fx, y: fy } : fracToStage({ x: fx, y: fy }));
    const d = primsPath(g, [r.index], STAGE_W, STAGE_H, toStage);
    const layer = dxfTool ? dxfTool.primLayer[r.index] : "";
    setPicked({ layer, length: r.lengthPt * mPerPt, area: r.areaPt2 * mPerPt * mPerPt, closed: r.closed, d, props: entityProps(g, r.index, mPerPt, dxfTool?.primInfo[r.index], layer || undefined) });
  };

  /** «تحديد بنافذة»: every entity inside the box (stage px corners) with its totals. */
  const runWindowSelect = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const g = toolGeom;
    if (!g) { setNote(tr("هذه الأداة تحتاج خطوط اللوحة: ارفع ملف PDF من جديد (اللوحات المرفوعة قبل الإصدار 8.63 لم تُحفظ خطوطها)")); return; }
    const fa = dxfTool ? { x: a.x / STAGE_W, y: a.y / STAGE_H } : stageToFrac({ x: a.x / STAGE_W, y: a.y / STAGE_H });
    const fb = dxfTool ? { x: b.x / STAGE_W, y: b.y / STAGE_H } : stageToFrac({ x: b.x / STAGE_W, y: b.y / STAGE_H });
    const idx = primsInBox(g, { x0: fa.x, y0: fa.y, x1: fb.x, y1: fb.y });
    if (!idx.length) { setWinSel(null); setNote(tr("لا عناصر بالكامل داخل المستطيل؛ اسحب مستطيلاً يحيط بالعناصر")); return; }
    const fitW = dxfTool ? STAGE_W : imgW;
    const mPerPt = metersPerPixel * (fitW / g.vpW);
    const toStage = (fx: number, fy: number) => (dxfTool ? { x: fx, y: fy } : fracToStage({ x: fx, y: fy }));
    const x0 = Math.min(a.x, b.x) / STAGE_W, x1 = Math.max(a.x, b.x) / STAGE_W, y0 = Math.min(a.y, b.y) / STAGE_H, y1 = Math.max(a.y, b.y) / STAGE_H;
    setWinSel({ idx, sum: selectionSummary(g, idx, mPerPt, dxfTool?.primInfo, dxfTool?.primLayer), d: primsPath(g, idx, STAGE_W, STAGE_H, toStage), box: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });
  };
  /** Layer states: save the current visibility under a name, bring one back, delete one. */
  const saveLayerState = (name: string) => {
    const next = { ...layerStates, [name]: Object.fromEntries((sheet.dxfLayers || []).map((l) => [l.name, dxfLayerState[l.name] !== false])) };
    setLayerStates(next); saveLayerStates(sheet.id, next); setNote(tr("حُفظت حالة الطبقات «{0}»", [name]));
  };
  const applyLayerState = (name: string) => { const st = layerStates[name]; if (st) { setDxfLayerState({ ...st }); setNote(tr("استُرجعت حالة الطبقات «{0}»", [name])); } };
  const deleteLayerState = (name: string) => { const next = { ...layerStates }; delete next[name]; setLayerStates(next); saveLayerStates(sheet.id, next); };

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
    if (toolMode === "entity") { measureEntity(sp); return; }
    if (toolMode === "select") {
      pickAt({ x: sp.x / STAGE_W, y: sp.y / STAGE_H });
      return;
    }
    if (toolMode === "winselect") return;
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

    if (toolMode === "point") { setActivePoints([{ x: normX, y: normY }]); return; }
    if (toolMode === "angle") { setActivePoints((prev) => (prev.length >= 3 ? [{ x: normX, y: normY }] : [...prev, { x: normX, y: normY }])); return; }

    if (toolMode === "count" || toolMode === "length" || toolMode === "area") {
      setSelectedPinId(null);
      setActivePoints((prev) => [...prev, { x: normX, y: normY }]);
    }
  };

  const pickTool = (mode: ToolMode) => {
    setToolMode(mode); setActivePoints([]); setDraft(null); setSelectedPinId(null); setSmart(null); setSmartMsg(""); setPicked(null);
    setHover(null); setTextDraft(null); setEntity(null); setDimOpen(false); setWinSel(null);
  };

  // Snap lookup, built when a point tool is in use (a large DWG takes a fraction of a second, once).
  const pointTool = POINT_MODES.includes(toolMode);
  const snapIdx = useMemo(() => (snapOn && pointTool && toolGeom ? buildSnapIndex(toolGeom) : null), [toolGeom, snapOn, pointTool]);

  // Keys as in CAD programs: Esc cancels, Enter finishes, F3 snap, F8 ortho, Ctrl+Z / Backspace takes back the last
  // point, Ctrl+F finds text. Listened in the capture phase so the app's own Ctrl+Z (project undo) waits its turn.
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyRef.current = (e: KeyboardEvent) => {
    // In a split screen only the pane in use answers the keyboard.
    if (!activeRef.current) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === "F3") { stop(); setSnapOn((v) => !v); }
    else if (e.key === "F8") { stop(); setOrthoOn((v) => !v); }
    else if ((e.ctrlKey || e.metaKey) && k === "f") { stop(); setSearchOpen(true); }
    else if (e.key === "Escape") {
      if (zoomBoxRef.current) { zoomBoxRef.current = null; setZoomBox(null); }
      else if (textDraft) setTextDraft(null);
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

  /** A dimension label on the drawing: upright whatever the view's turn, with a halo that reads on black or white. */
  const dimLabel = (key: string, x: number, y: number, text: string, tone: "teal" | "violet" | "amber") => (
    <text key={key} x={x} y={y} transform={`rotate(${-rot * 90} ${x} ${y})`} fontSize={14 / zoom} fontWeight={800}
      fill={(cadDark ? { teal: "#5eead4", violet: "#e9d5ff", amber: "#f1daa3" } : { teal: "#0f766e", violet: "#6b21a8", amber: "#764f0f" })[tone]}
      stroke={cadDark ? "#000000" : "#ffffff"} strokeWidth={4.5 / zoom} paintOrder="stroke" strokeLinejoin="round" textAnchor="middle" dominantBaseline="middle"
      fontFamily="system-ui, sans-serif" direction="ltr" style={{ direction: "ltr" }}>{text}</text>
  );
  /** Units on the drawing are written as CAD programs write them (Latin), so a label reads the same in Arabic and English. */
  const cadUnit = (u: string) => ({ "م.ط": "m", "م": "m", "م²": "m²", "م³": "m³", "عدد": "pcs" } as Record<string, string>)[u] || td(u); // i18n-keep
  /** A point's coordinates: drawing units of a DXF/DWG, metres from the page corner once the scale is known, else px. */
  const pointText = (q: { x: number; y: number }) => {
    const sx = q.x * STAGE_W, sy = q.y * STAGE_H;
    if (dxfTool) { const w = dxfTool.toWorld(sx, sy); return `X ${fmt2(w.x)}  Y ${fmt2(w.y)}`; }
    if (scaleState !== "none") return `X ${fmt2((sx - imgOx) * metersPerPixel)} m  Y ${fmt2((sy - imgOy) * metersPerPixel)} m`;
    return `X ${Math.round(sx - imgOx)}  Y ${Math.round(sy - imgOy)} px`;
  };

  /** A measurement or annotation picked in the side list: centred on screen (a measurement is also selected). */
  const focusOn = (id: string) => {
    const pin = sheet.measurementPins?.find((q) => q.id === id);
    const mk = pin ? undefined : markups.find((m) => m.id === id);
    const c = centreOf(pin?.points || mk?.points || []);
    if (!c) return;
    if (pin) { pickTool("select"); setSelectedPinId(pin.id); }
    centreOn({ x: c.x * STAGE_W, y: c.y * STAGE_H }, Math.max(viewRef.current.zoom, dxfView ? 4 : 2));
    if (window.innerWidth < 768) setSideOpen(false);
  };
  /** Measurements of this sheet as a CSV table (opens in Excel with Arabic intact). */
  const exportCsv = () => {
    const pins = sheet.measurementPins || [];
    if (!pins.length) { setNote(tr("لا قياسات في هذه اللوحة لتصديرها")); return; }
    downloadBlob(new Blob(["\ufeff" + measurementsCsv(sheet)], { type: "text/csv;charset=utf-8" }), `${(sheet.code || "sheet").replace(/[\\/:*?"<>|]/g, "-")}-measurements.csv`);
    setNote(tr("حُفظ جدول القياسات"));
  };

  return (
    <div ref={rootRef} onPointerDownCapture={() => { if (!active) onActivate?.(); }}
      className={`flex flex-col h-full w-full overflow-hidden relative ${split ? (active ? "ring-2 ring-inset ring-teal-500" : "opacity-95") : ""}`} style={{ background: "var(--surface)" }}>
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
              <span className="truncate">{scaleState === "manual" ? tr("المقياس: معاير ✓") : scaleState === "auto" ? (dxfSummary ? tr("المقياس من الملف ({0})", [dxfUnitShort(dxfSummary)]) : tr("المقياس 1:{0} (من الرسم)", [Number((pdfScaleDenominator(sheet.pdfVector) || 0).toFixed(1))])) : staleScale(sheet.pdfVector) && sheet.pdfVector?.detectedDenominator ? tr("مقياس قديم: أعد رفع الملف أو عايره") : unscaledPage ? tr("بلا مقياس: عايرها") : tr("المقياس غير معاير")}</span>
            </button>
            <button onClick={handleZoomOut} className="hidden sm:grid h-7 w-7 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" title={tr("تصغير")} aria-label={tr("تصغير")}><ZoomOut className="w-4 h-4" /></button>
            <button onClick={handleResetView} className="h-7 min-w-[2.75rem] px-1 rounded-lg font-mono font-bold text-slate-700 hover:bg-slate-100" title={tr("ملاءمة الشاشة")}>{Math.round(zoom * 100)}%</button>
            <button onClick={handleZoomIn} className="hidden sm:grid h-7 w-7 place-items-center rounded-lg text-slate-600 hover:bg-slate-100" title={tr("تكبير")} aria-label={tr("تكبير")}><ZoomIn className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="flex items-stretch overflow-x-auto px-1 py-1" role="toolbar" aria-label={RIBBONS.find((r) => r[0] === ribbon)?.[1]}>
          {ribbon === "file" && [
            rbGroup(tr("ملف"), <>
              {onOpenFile && <button onClick={onOpenFile} className={rbBtn(false)}><FolderOpen className="w-5 h-5" />{tr("فتح ملف")}</button>}
              <button onClick={() => openSide("sheets")} className={rbBtn(sideOpen && sideTab === "sheets")}><FileStack className="w-5 h-5" />{tr("اللوحات {0}", [Math.max(siblings.length, 1)])}</button>
              {onDeleteSheet && <button onClick={onDeleteSheet} className={rbBtn(false)}><X className="w-5 h-5" />{tr("حذف اللوحة")}</button>}
            </>, "file"),
            rbGroup(tr("الشاشة"), <>
              <button onClick={() => (sideOpen ? closeSide() : openSide(sideTab))} className={rbBtn(sideOpen)} aria-pressed={sideOpen}><PanelLeftOpen className="w-5 h-5 flip-ltr" />{tr("اللوحة الجانبية")}</button>
              <button onClick={toggleFull} className={`${rbBtn(isFull)} hidden sm:flex`}>{isFull ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}{isFull ? tr("خروج") : tr("ملء الشاشة")}</button>
            </>, "screen"),
          ]}
          {ribbon === "layers" && [
            rbGroup(tr("الطبقات"), <>
              <button onClick={() => openSide("layers")} className={rbBtn(sideOpen && sideTab === "layers")}><Layers className="w-5 h-5" />{tr("الطبقات {0}", [sheet.dxfLayers?.length || 0])}</button>
              <button disabled={!sheet.dxfLayers?.length} onClick={() => setAllLayers(true)} className={`${rbBtn(false)} disabled:opacity-40`}><Eye className="w-5 h-5" />{tr("إظهار الكل")}</button>
              <button disabled={!sheet.dxfLayers?.length} onClick={() => setAllLayers(false)} className={`${rbBtn(false)} disabled:opacity-40`}><EyeOff className="w-5 h-5" />{tr("إخفاء الكل")}</button>
            </>, "layers"),
            rbGroup(tr("اللوحات والسجل"), <>
              <button onClick={() => openSide("sheets")} className={rbBtn(sideOpen && sideTab === "sheets")}><FileStack className="w-5 h-5" />{tr("اللوحات")}</button>
              <button onClick={() => openSide("marks")} className={rbBtn(sideOpen && sideTab === "marks")}><ListTree className="w-5 h-5" />{tr("السجل")}</button>
              <button onClick={() => openSide("stats")} className={rbBtn(sideOpen && sideTab === "stats")}><BarChart3 className="w-5 h-5" />{tr("الإحصاء")}</button>
            </>, "lists"),
          ]}
          {ribbon === "view" && [
            rbGroup(tr("تنقل"), <>
              <button onClick={() => pickTool("select")} className={rbBtn(toolMode === "select")}><Hand className="w-5 h-5" />{tr("تحريك")}</button>
              <button onClick={() => fitView()} className={rbBtn(false)}><Expand className="w-5 h-5" />{tr("عرض الكل")}</button>
              <button onClick={() => { setRegen((n) => n + 1); setNote(tr("أُعيد رسم اللوحة")); }} className={rbBtn(false)} title={tr("إعادة رسم اللوحة من بياناتها")}><RefreshCw className="w-5 h-5" />{tr("إعادة الرسم")}</button>
              <button onClick={() => pickTool("zoomwin")} className={rbBtn(toolMode === "zoomwin")}><ScanLine className="w-5 h-5" />{tr("نافذة تكبير")}</button>
              <button onClick={() => pickTool("winselect")} className={rbBtn(toolMode === "winselect")}><BoxSelect className="w-5 h-5" />{tr("تحديد بنافذة")}</button>
              <button onClick={() => setShowMini((v) => !v)} className={`${rbBtn(showMini)} hidden sm:flex`} aria-pressed={showMini}><MapIcon className="w-5 h-5" />{tr("الخريطة المصغّرة")}</button>
              <button onClick={handleZoomIn} className={rbBtn(false)}><ZoomIn className="w-5 h-5" />{tr("تكبير")}</button>
              <button onClick={handleZoomOut} className={rbBtn(false)}><ZoomOut className="w-5 h-5" />{tr("تصغير")}</button>
              <button onClick={rotateView} className={rbBtn(rot !== 0)}><RotateCw className="w-5 h-5" />{tr("تدوير {0}", [rot ? `${rot * 90}°` : ""])}</button>
            </>, "nav"),
            rbGroup(tr("العرض"), <>
              {sheet.dxfLayers && sheet.dxfLayers.length > 0 && (
                <button onClick={() => openSide("layers")} className={rbBtn(sideOpen && sideTab === "layers")}><Layers className="w-5 h-5" />{tr("الطبقات {0}", [sheet.dxfLayers.length])}</button>
              )}
              <button onClick={() => setCadDark((v) => !v)} className={rbBtn(false)} title={tr("خلفية الرسم: داكنة كبرامج الأوتوكاد أو ورق أبيض")}><Contrast className="w-5 h-5" />{cadDark ? tr("خلفية داكنة") : tr("ورق أبيض")}</button>
              <button onClick={() => setSearchOpen((v) => !v)} className={rbBtn(searchOpen)}><Search className="w-5 h-5" />{tr("بحث نص")}</button>
              <button onClick={toggleFull} className={`${rbBtn(isFull)} hidden sm:flex`}>{isFull ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}{isFull ? tr("خروج") : tr("ملء الشاشة")}</button>
            </>, "show"),
            onSplit ? rbGroup(tr("تقسيم الشاشة"), <>
              <button onClick={() => onSplit(split === "row" ? null : "row")} className={rbBtn(split === "row")} aria-pressed={split === "row"}><Columns2 className="w-5 h-5" />{tr("جنباً إلى جنب")}</button>
              <button onClick={() => onSplit(split === "col" ? null : "col")} className={rbBtn(split === "col")} aria-pressed={split === "col"}><Rows2 className="w-5 h-5" />{tr("فوق وتحت")}</button>
              {split && <button onClick={() => onSplit(null)} className={rbBtn(false)}><X className="w-5 h-5" />{tr("إغلاق التقسيم")}</button>}
            </>, "split") : null,
          ]}
          {ribbon === "measure" && [
            rbGroup(tr("قياس يدوي"), <>
              {(([
                ["select", tr("تصفح"), MousePointer],
                ["length", tr("مسافة"), Ruler],
                ["area", tr("مساحة"), Square],
                ["count", tr("عدّ"), Hash],
                ["entity", tr("قياس عنصر"), Shapes],
                ["winselect", tr("تحديد بنافذة"), BoxSelect],
                ["angle", tr("زاوية"), Triangle],
                ["point", tr("إحداثيات"), LocateFixed],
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
            onExportQuantities ? rbGroup(tr("الحصر"), <>
              <button onClick={() => { setExportResult(null); setExportOpen(true); }} className={`${rbBtn(false)} min-w-[96px] border border-teal-500`}><Send className="w-5 h-5 text-teal-600 flip-ltr" />{tr("تصدير الكميات من المخطط")}</button>
            </>, "takeoff") : null,
            rbGroup(tr("الإحصاء والإعدادات"), <>
              <button onClick={() => openSide("stats")} className={rbBtn(sideOpen && sideTab === "stats")}><BarChart3 className="w-5 h-5" />{tr("الإحصاء")}</button>
              <button onClick={() => setDimOpen((v) => !v)} className={rbBtn(dimOpen)} aria-expanded={dimOpen}><Settings2 className="w-5 h-5" />{tr("إعدادات الأبعاد")}</button>
            </>, "stats"),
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
              <button onClick={() => openSide("marks")} className={rbBtn(sideOpen && sideTab === "marks")}><ListTree className="w-5 h-5" />{tr("السجل")}</button>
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
            rbGroup(tr("بيانات"), <>
              {onExportQuantities && <button onClick={() => { setExportResult(null); setExportOpen(true); }} className={`${rbBtn(false)} min-w-[96px] border border-teal-500`}><Send className="w-5 h-5 text-teal-600 flip-ltr" />{tr("تصدير الكميات من المخطط")}</button>}
              <button onClick={exportCsv} className={rbBtn(false)}><FileSpreadsheet className="w-5 h-5" />{tr("جدول القياسات CSV")}</button>
            </>, "data"),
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

      {unscaledPage && scaleState === "none" && (
        <div className="qto-note-warn border-x-0 border-t-0 px-3 py-1.5 flex flex-wrap items-center gap-2 text-[12.5px] font-bold z-10" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <span className="min-w-0 flex-1">{tr("هذه الصفحة بلا مقياس واضح (منظور أو جدول): الأطوال والمساحات عليها ليست حقيقية حتى تعايرها.")}</span>
          {sib && canRatio && (
            <button onClick={() => applyRatio(sib.den)} className="h-8 shrink-0 rounded-lg border border-amber-500 px-2.5 text-[12px] font-bold text-amber-900">{tr("استعمل 1:{0} من صفحات الملف الأخرى", [sib.den])}</button>
          )}
          <button onClick={() => { setRibbon("measure"); pickTool("calibrate"); }} className="h-8 shrink-0 rounded-lg border border-amber-500 px-2.5 text-[12px] font-bold text-amber-900">{tr("معايرة")}</button>
        </div>
      )}

      <div className="relative flex flex-1 min-h-0">
      {sideOpen && (
        <>
          <div className="md:hidden absolute inset-0 z-40 bg-slate-900/30" onClick={closeSide} aria-hidden="true" />
          <div className="absolute md:static inset-y-0 start-0 z-40 w-[min(300px,85vw)] md:w-72 shrink-0 border-e border-slate-200 shadow-2xl md:shadow-none">
            <ViewerSidePanel
              tab={sideTab}
              onTab={setSideTab}
              onClose={closeSide}
              sheets={siblings.length ? siblings : [sheet]}
              sheet={sheet}
              onSelectSheet={onSelectSheet}
              onOpenFile={onOpenFile}
              onDeleteSheet={onDeleteSheet}
              onCalibrate={() => { setRibbon("measure"); pickTool("calibrate"); }}
              layers={sheet.dxfLayers || []}
              layerOn={(n) => dxfLayerState[n] !== false}
              layerColor={(n) => getLayerColor(n, sheet.dxfLayers || [], cadDark)}
              onToggleLayer={toggleLayer}
              onIsolateLayer={isolateLayer}
              onAllLayers={setAllLayers}
              selectedId={selectedPinId}
              onFocus={focusOn}
              onRemovePin={(id) => { onRemoveMeasurementPin(id); if (selectedPinId === id) setSelectedPinId(null); }}
              onClearPins={onClearPins}
              onSaveMarkups={onSaveMarkups}
              stats={measurementStats(sheet.measurementPins || [])}
              blocks={dxfTool ? blockCounts(dxfTool.inserts) : []}
              onCountBlock={(name) => {
                const b = dxfTool ? blockCounts(dxfTool.inserts).find((x) => x.name === name) : undefined;
                if (!b) return;
                pickTool("count");
                setDraft({ type: "count", value: b.count, unit: "عدد", points: b.points });
                setDraftName(name);
                setDraftCat("");
                if (window.innerWidth < 768) setSideOpen(false);
              }}
              fmtLen={(m) => formatLength(m, dim)}
              layerStateNames={Object.keys(layerStates)}
              onSaveLayerState={sheet.dxfLayers?.length ? saveLayerState : undefined}
              onApplyLayerState={applyLayerState}
              onDeleteLayerState={deleteLayerState}
              cadStats={dxfTool ? dxfTool.stats : null}
              kindName={kindName}
              pinState={(pin) => (isPinExported(pin, sheet, sheetItems) ? "done" : pinBlockReason(pin, sheet) ? "blocked" : "new")}
              onExport={onExportQuantities ? () => { setExportResult(null); setExportOpen(true); } : undefined}
            />
          </div>
        </>
      )}
      {showMini && (dxfView || sheet.imageUrl) && (() => {
        // the part of the stage on screen: the four screen corners taken back through pan, zoom and turn
        const { zoom: z, pan: p, rot: q } = viewRef.current;
        const back = (lx: number, ly: number) => { const u = unrotP({ x: (lx - p.x) / z, y: (ly - p.y) / z }, q); return { x: u.x - stageOx, y: u.y - stageOy }; };
        const cs = [back(0, 0), back(size.w, 0), back(0, size.h), back(size.w, size.h)];
        const view = { x0: Math.min(...cs.map((c) => c.x)), y0: Math.min(...cs.map((c) => c.y)), x1: Math.max(...cs.map((c) => c.x)), y1: Math.max(...cs.map((c) => c.y)) };
        return <MiniMap dxf={dxfView ? (sheet.dxfRawSummary as ParsedDxfResult) : undefined} imageUrl={dxfView ? undefined : sheet.imageUrl} layerState={dxfLayerState} dark={cadDark} view={view} onJump={(pt) => centreOn(pt, viewRef.current.zoom)} />;
      })()}
      {!sideOpen && (
        <button onClick={() => openSide(sideTab)} className="absolute top-2 start-2 z-30 flex h-9 items-center gap-1.5 rounded-xl border border-slate-300 px-2.5 text-[12px] font-bold text-slate-700 shadow-md" style={{ background: "var(--surface)" }} title={tr("اللوحات والطبقات والسجل")}>
          <PanelLeftOpen className="w-4 h-4 flip-ltr" /><span className="hidden sm:inline">{tr("اللوحات والطبقات")}</span>
        </button>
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
          toolMode === "select" ? (isDragging ? "cursor-grabbing" : "cursor-grab") : toolMode === "zoomwin" ? "cursor-zoom-in" : toolMode === "winselect" ? "cursor-crosshair" : POINT_MODES.includes(toolMode) && hover ? "cursor-none" : "cursor-crosshair"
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
              return pin.type === "area" && !pin.wall
                ? <polygon key={pin.id} points={pts} fill={pin.color} fillOpacity={on ? 0.35 : 0.2} stroke={pin.color} strokeWidth={(on ? 4 : 2.5) / zoom} vectorEffect="non-scaling-stroke" />
                : <polyline key={pin.id} points={pts} fill="none" stroke={pin.color} strokeWidth={(on ? 5 : 3.5) / zoom} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
            })}
            {activePoints.length >= 2 && (toolMode === "area"
              ? <polygon points={activePoints.map((q) => `${q.x * STAGE_W},${q.y * STAGE_H}`).join(" ")} fill="#2dd4bf" fillOpacity={0.18} stroke="#0d9488" strokeWidth={(3) / zoom} strokeDasharray={`${8 / zoom} ${5 / zoom}`} vectorEffect="non-scaling-stroke" />
              : toolMode === "length"
                ? <polyline points={activePoints.map((q) => `${q.x * STAGE_W},${q.y * STAGE_H}`).join(" ")} fill="none" stroke="#0d9488" strokeWidth={(3.5) / zoom} strokeDasharray={`${8 / zoom} ${5 / zoom}`} vectorEffect="non-scaling-stroke" />
                : null)}
            {winSel && toolMode === "winselect" && <path d={winSel.d} fill="none" stroke="#22d3ee" strokeWidth={3 / zoom} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
            {picked && toolMode === "select" && <path d={picked.d} fill={picked.closed ? "#22d3ee" : "none"} fillOpacity={0.15} stroke="#22d3ee" strokeWidth={(3.5) / zoom} vectorEffect="non-scaling-stroke" />}
            {smart?.segs && <path d={smart.segs} fill="none" stroke="#f59e0b" strokeWidth={(3) / zoom} strokeOpacity={0.85} vectorEffect="non-scaling-stroke" />}
            {smart?.poly && <polygon points={smart.poly.map((q) => `${q.x * STAGE_W},${q.y * STAGE_H}`).join(" ")} fill="#f59e0b" fillOpacity={0.25} stroke="#d97706" strokeWidth={(2.5) / zoom} vectorEffect="non-scaling-stroke" />}
            {smart && !smart.poly && smart.points.map((q, i) => (
              <circle key={i} cx={q.x * STAGE_W} cy={q.y * STAGE_H} r={5 / zoom} fill="none" stroke="#d97706" strokeWidth={(2.5) / zoom} vectorEffect="non-scaling-stroke" />
            ))}
            {focusHits.map((t, i) => {
              const b = tokBox(t), pad = 4 / zoom;
              return <rect key={`f${i}`} x={b.x - pad} y={b.y - pad} width={b.w + 2 * pad} height={b.h + 2 * pad} rx={3 / zoom} fill="#2dd4bf" fillOpacity={0.22} stroke="#0d9488" strokeWidth={2 / zoom} />;
            })}
            {searchOpen && searchHits.map((t, i) => {
              const b = tokBox(t), on = i === searchIdx, pad = 3 / zoom;
              return <rect key={`s${i}`} x={b.x - pad} y={b.y - pad} width={b.w + 2 * pad} height={b.h + 2 * pad} fill="#facc15" fillOpacity={on ? 0.35 : 0.15} stroke={on ? "#f59e0b" : "#facc15"} strokeWidth={(on ? 2.5 : 1.2) / zoom} />;
            })}
            {[...markups, ...(mkDraft ? [mkDraft] : [])].map((m) => m.kind === "text"
              ? <text key={m.id} x={m.points[0].x * STAGE_W} y={m.points[0].y * STAGE_H} fill={m.color} fontSize={m.size || 14} fontWeight={700} fontFamily="sans-serif" direction="ltr" textAnchor="start" style={{ direction: "ltr" }}>{m.text}</text>
              : <path key={m.id} d={markupPath(m, STAGE_W, STAGE_H, m.size || 14, m.size || 18)} fill="none" stroke={m.color} strokeWidth={2.5 / zoom} strokeLinejoin="round" strokeLinecap="round" />)}
            {entity && toolMode === "entity" && <path d={entity.d} fill={entity.closed ? "#2dd4bf" : "none"} fillOpacity={0.18} stroke="#0d9488" strokeWidth={3.5 / zoom} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />}
            {markups.filter((m) => m.kind === "dim" && m.text && m.points.length >= 2).map((m) => {
              const a = m.points[0], b = m.points[m.points.length - 1];
              return dimLabel(`dm${m.id}`, ((a.x + b.x) / 2) * STAGE_W, ((a.y + b.y) / 2) * STAGE_H - 12 / zoom, m.text!, "teal");
            })}
            {zoomBox && <rect x={Math.min(zoomBox.a.x, zoomBox.b.x)} y={Math.min(zoomBox.a.y, zoomBox.b.y)} width={Math.abs(zoomBox.b.x - zoomBox.a.x)} height={Math.abs(zoomBox.b.y - zoomBox.a.y)} fill="#22d3ee" fillOpacity={0.1} stroke="#06b6d4" strokeWidth={1.5 / zoom} strokeDasharray={`${6 / zoom} ${4 / zoom}`} />}
            {/* Dimension labels on the drawing: saved measurements, then the one being drawn (angle, point, area with its perimeter). */}
            {sheet.measurementPins?.map((pin) => {
              if (pin.type === "count" || pin.points.length < 2) return null;
              const at = pin.type === "area" ? centreOf(pin.points)! : (() => { const i = Math.floor((pin.points.length - 1) / 2); const a = pin.points[i], b = pin.points[i + 1]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; })();
              const txt = pin.wall ? `${formatArea(pin.calculatedValue, dim)} (${formatLength(pin.wall.length, dim)} × ${pin.wall.height})` : pin.type === "length" ? formatLength(pin.calculatedValue, dim) : pin.type === "area" ? formatArea(pin.calculatedValue, dim) : `${fmt2(pin.calculatedValue)} ${cadUnit(pin.unit)}`;
              return dimLabel(`l${pin.id}`, at.x * STAGE_W, at.y * STAGE_H - (pin.type === "length" || pin.wall ? 14 / zoom : 0), txt, "teal");
            })}
            {(toolMode === "length" || toolMode === "area") && activePoints.length >= minPoints && (() => {
              const a = activePoints[activePoints.length - 2], b = activePoints[activePoints.length - 1];
              const at = toolMode === "area" ? centreOf(activePoints)! : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
              const txt = scaleState === "none" ? "?" : toolMode === "area"
                ? `${formatArea(polyAreaM2(activePoints), dim)}  ·  P ${formatLength(polygonPerimeter(activePoints, metersPerPixel), dim)}`
                : formatLength(polyLengthM(activePoints), dim);
              return dimLabel("live", at.x * STAGE_W, at.y * STAGE_H - (toolMode === "length" ? 14 / zoom : 0), txt, "teal");
            })()}
            {toolMode === "angle" && activePoints.length >= 2 && (
              <polyline points={activePoints.map((q) => `${q.x * STAGE_W},${q.y * STAGE_H}`).join(" ")} fill="none" stroke="#a855f7" strokeWidth={3 / zoom} strokeLinejoin="round" />
            )}
            {toolMode === "angle" && activePoints.length === 3 && dimLabel("ang", activePoints[1].x * STAGE_W, activePoints[1].y * STAGE_H - 16 / zoom, `${angleAt(activePoints[0], activePoints[1], activePoints[2]).toFixed(1)}°`, "violet")}
            {toolMode === "point" && activePoints.length === 1 && (() => {
              const q = activePoints[0], x = q.x * STAGE_W, y = q.y * STAGE_H, r = 9 / zoom;
              return <g><path d={`M${x - r} ${y}H${x + r}M${x} ${y - r}V${y + r}`} stroke="#f59e0b" strokeWidth={2 / zoom} />{dimLabel("pt", x, y - 16 / zoom, pointText(q), "amber")}</g>;
            })()}
            {textDraft && <circle cx={textDraft.p.x * STAGE_W} cy={textDraft.p.y * STAGE_H} r={4 / zoom} fill={markupColor} />}
            {(() => {
              const h = loupe || hover;
              if (!h || !POINT_MODES.includes(toolMode)) return null;
              const last = activePoints[activePoints.length - 1], first = activePoints[0];
              const w = 1.5 / zoom, r = 7 / zoom, { x, y } = h.p;
              return (
                <g>
                  {last && toolMode !== "count" && <line x1={last.x * STAGE_W} y1={last.y * STAGE_H} x2={x} y2={y} stroke="#2dd4bf" strokeWidth={2 / zoom} strokeDasharray={`${6 / zoom} ${4 / zoom}`} />}
                  {first && toolMode === "area" && activePoints.length >= 2 && <line x1={first.x * STAGE_W} y1={first.y * STAGE_H} x2={x} y2={y} stroke="#2dd4bf" strokeOpacity={0.5} strokeWidth={1.5 / zoom} strokeDasharray={`${6 / zoom} ${4 / zoom}`} />}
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
          <div className="keep-dark absolute top-14 start-2 end-2 sm:end-auto sm:max-w-md z-40 rounded-xl px-3 py-2 text-[13px] font-bold shadow-xl" style={{ background: "var(--ink)", color: "var(--surface)" }} dir={dir()} role="status">{note}</div>
        )}

        {exportOpen && (() => {
          const pins = sheet.measurementPins || [];
          const plan = exportResult ? undefined : onPlanExport?.();
          const rows = pins.map((pin) => {
            const item = plan?.add.find((i) => i.sourceDetails?.pinId === pin.id);
            const held = plan?.blocked.find((b) => b.pin.id === pin.id)?.reason;
            return { pin, done: isPinExported(pin, sheet, sheetItems), why: held || pinBlockReason(pin, sheet), price: item?.unitPrice || 0, unitWarn: plan?.unitWarnings.find((w) => w.item.id === item?.id)?.expected, inList: !!plan?.unitWarnings.find((w) => w.item.id === item?.id)?.fromList, dupWarn: plan?.dupWarnings.find((w) => w.item.id === item?.id)?.reason };
          });
          const ready = rows.filter((r) => !r.done && !r.why).length;
          const res = exportResult?.plan;
          return (
            <div onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} className="absolute inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3" dir={dir()}>
              <div role="dialog" aria-label={tr("تصدير الكميات من المخطط")} className="flex max-h-full w-full max-w-md flex-col rounded-2xl border border-slate-300 shadow-2xl text-start" style={{ background: "var(--surface)" }}>
                <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
                  <Send className="w-5 h-5 text-teal-600 flip-ltr" />
                  <h3 className="flex-1 text-[15px] font-extrabold text-slate-900">{tr("تصدير الكميات من المخطط")}</h3>
                  <button onClick={() => setExportOpen(false)} aria-label={tr("إغلاق")} className="grid h-9 w-9 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"><X className="w-4 h-4" /></button>
                </div>
                <div className="border-b border-slate-200 px-4 py-2 text-[12.5px] text-slate-600 space-y-0.5">
                  <div><b className="text-slate-800">{tr("اللوحة:")}</b> <span className="font-mono">{sheet.code}</span> — {td(sheet.title)}{sheet.pdfPageNumber ? ` · ${tr("صفحة {0}", [sheet.pdfPageNumber])}` : ""}</div>
                  <div className="flex items-center gap-1.5"><b className="text-slate-800">{tr("المقياس:")}</b>
                    <span className={`qto-chip text-[11.5px] ${isCalibrated(scaleStatus(sheet)) ? "qto-chip-solid" : "qto-chip-solid-warn"}`}>{isCalibrated(scaleStatus(sheet)) ? tr("معاير") : tr("غير معاير")}</span>
                    <span>{scaleText(sheet)}</span>
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
                  {rows.length === 0 && <p className="p-3 text-[13px] text-slate-500">{tr("لا قياسات على هذه اللوحة بعد: قِس بأدوات «مسافة» و«مساحة» و«عدّ» أو أدوات الحصر الذكي ثم صدّرها.")}</p>}
                  {rows.map(({ pin, done, why }) => (
                    <div key={pin.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[13px]">
                      <span className="min-w-0 flex-1 truncate font-bold text-slate-800">{td(pin.label)}</span>
                      <span className="shrink-0 font-mono text-slate-700" dir="ltr">{fmt2(pin.calculatedValue)} {td(pin.unit)}</span>
                      <span className={`qto-chip shrink-0 text-[11px] ${done ? "qto-chip-ok" : why ? "qto-chip-warn" : "qto-chip-solid"}`}>{done ? tr("في الجدول") : why || tr("جديد")}</span>
                    </div>
                  )).flatMap((el, k) => {
                    const r = rows[k];
                    if (r.done || r.why) return [el];
                    // Three plain checks per new line: scale, unit, price list. Teal is fine, amber needs a look.
                    const chip = (ok: boolean | null, text: string) =>
                      <span className={`qto-chip ${ok === null ? "" : ok ? "qto-chip-ok" : "qto-chip-warn"}`}>{text}</span>;
                    const want = r.unitWarn?.split(" / ").map(td).join(" / ");
                    return [el, <div key={`${r.pin.id}-i`} className="-mt-0.5 mb-1.5 flex flex-wrap gap-1.5 px-2 text-[11px]">
                      {r.pin.type === "count" ? chip(null, tr("عدّ: لا يحتاج مقياساً")) : chip(true, tr("معاير"))}
                      {r.unitWarn ? chip(false, tr("الوحدة {0} ← يُسعّر بـ {1}", [td(r.pin.unit), want!])) : chip(true, tr("الوحدة {0} ✓", [td(r.pin.unit)]))}
                      {r.price > 0 ? chip(true, tr("في قائمة الأسعار: {0}", [fmt2(r.price)])) : r.inList ? chip(false, tr("القائمة تسعّره بـ {0}", [want!])) : chip(null, tr("ليس في قائمة الأسعار"))}
                      {r.dupWarn && chip(false, tr("قد يكون مكرراً"))}
                    </div>];
                  })}
                </div>
                {!exportResult && plan && ready > 0 && (
                  <p className="mx-3 mb-2 text-[12px] font-bold text-slate-600">
                    {tr("جديد {0} · في قائمة الأسعار {1} · وحدة تحتاج مراجعة {2} · قد تكون مكررة {3} · موقوفة {4}", [ready, plan.priced, plan.unitWarnings.length, plan.dupWarnings.length, plan.blocked.length])}
                  </p>
                )}
                {!exportResult && plan && (plan.unitWarnings.length > 0 || plan.dupWarnings.length > 0 || rows.some((r) => r.why)) && (
                  <p className="qto-note-warn mx-3 mb-2 rounded-lg p-2 text-[12px] font-bold leading-5" role="alert">
                    {[rows.some((r) => r.why) ? tr("القياسات الموقوفة لا تدخل الحصر حتى تُعاير اللوحة وتُعاد.") : "", plan.unitWarnings.length ? tr("{0} بند ستدخل الحصر بملاحظة «راجع الوحدة»: راجعها قبل الاعتماد والتسعير.", [plan.unitWarnings.length]) : "", plan.dupWarnings.length ? tr("{0} بند قد يكون مكرراً: سيدخل بملاحظة لتراجعه.", [plan.dupWarnings.length]) : "", plan.blocked.some((b) => b.reason === tr("مكرر: نفس القياس في نفس المكان")) ? tr("القياسات المكررة في نفس المكان لا تُصدَّر.") : ""].filter(Boolean).join(" ")}
                  </p>
                )}
                {exportResult && (
                  <div className="qto-note-ok mx-3 mb-2 rounded-xl p-3" role="status">
                    <div className="text-[13.5px] font-extrabold">{res && res.add.length ? tr("تم التصدير إلى جدول الحصر") : tr("لم يُضف شيء")}</div>
                    {res ? (
                      <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[12.5px]">
                        <span>{tr("أُضيف:")}</span><b className="font-mono">{res.add.length}</b>
                        <span>{tr("مسعّر من القائمة:")}</span><b className="font-mono">{res.priced}{res.value > 0 ? ` (${fmt2(res.value)})` : ""}</b>
                        <span>{tr("بلا سعر بعد:")}</span><b className="font-mono">{res.add.length - res.priced}</b>
                        <span>{tr("تحتاج مراجعة الوحدة:")}</span><b className={`font-mono ${res.unitWarnings.length ? "text-amber-800" : ""}`}>{res.unitWarnings.length}</b>
                        <span>{tr("في الجدول من قبل:")}</span><b className="font-mono">{res.already.length}</b>
                        <span>{tr("موقوفة (بلا مقياس أو مكررة):")}</span><b className={`font-mono ${res.blocked.length ? "text-amber-800" : ""}`}>{res.blocked.length}</b>
                        <span>{tr("قد تكون مكررة:")}</span><b className={`font-mono ${res.dupWarnings.length ? "text-amber-800" : ""}`}>{res.dupWarnings.length}</b>
                        <span>{tr("حالة المقياس:")}</span><b className={isCalibrated(scaleStatus(sheet)) ? "" : "text-amber-800"}>{isCalibrated(scaleStatus(sheet)) ? tr("معاير — {0}", [scaleText(sheet)]) : tr("غير معاير")}</b>
                        {res.byUnit.length > 0 && <><span>{tr("الكميات المضافة:")}</span><b className="font-mono" dir="ltr">{res.byUnit.map((u) => `${fmt2(u.quantity)} ${td(u.unit)}`).join(" · ")}</b></>}
                      </div>
                    ) : <p className="mt-1 text-[12.5px]">{exportResult.message}</p>}
                  </div>
                )}
                <div className="grid grid-cols-[1fr_auto] gap-2 border-t border-slate-200 p-3">
                  {exportResult && onOpenTakeoff ? (
                    <button onClick={() => { setExportOpen(false); onOpenTakeoff(); }} className="qto-cta h-11 rounded-xl text-sm">{tr("فتح جدول الكميات")}</button>
                  ) : (
                    <button disabled={!ready} onClick={() => { const r = onExportQuantities?.(); if (r) setExportResult({ message: r.message, plan: r.plan }); }} className="qto-cta h-11 rounded-xl text-sm disabled:opacity-40">
                      {ready ? tr("ترحيل {0} بند إلى جدول الحصر", [ready]) : tr("لا جديد للترحيل")}
                    </button>
                  )}
                  <button onClick={() => setExportOpen(false)} className="h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700">{tr("إغلاق")}</button>
                </div>
              </div>
            </div>
          );
        })()}

        {dimOpen && (
          <div className="absolute top-2 end-2 z-40 w-[min(300px,calc(100%-16px))] rounded-2xl border border-slate-200 p-3 shadow-xl" style={{ background: "var(--surface)" }} dir={dir()} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-teal-700" />
              <h3 className="flex-1 text-[14px] font-extrabold text-slate-900">{tr("إعدادات الأبعاد")}</h3>
              <button onClick={() => setDimOpen(false)} aria-label={tr("إغلاق")} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            <div className="text-[12px] font-bold text-slate-600">{tr("وحدة عرض الأطوال")}</div>
            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {(["m", "cm", "mm"] as const).map((u) => (
                <button key={u} onClick={() => setDim({ ...dim, unit: u })} aria-pressed={dim.unit === u} className={`h-9 rounded-lg border text-[13px] font-bold ${dim.unit === u ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-300 text-slate-700"}`}>{td(u === "m" ? "م" : u === "cm" ? "سم" : "مم")}</button>
              ))}
            </div>
            <div className="mt-2.5 text-[12px] font-bold text-slate-600">{tr("المنازل العشرية")}</div>
            <div className="mt-1 grid grid-cols-4 gap-1.5">
              {[0, 1, 2, 3].map((n) => (
                <button key={n} onClick={() => setDim({ ...dim, decimals: n })} aria-pressed={dim.decimals === n} className={`h-9 rounded-lg border font-mono text-[13px] font-bold ${dim.decimals === n ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-300 text-slate-700"}`}>{n}</button>
              ))}
            </div>
            <p className="mt-2.5 font-mono text-[12px] text-slate-600" dir="ltr">{formatLength(12.3456, dim)} · {formatArea(48.765, dim)}</p>
            <p className="mt-1 text-[11.5px] leading-5 text-slate-500">{tr("تغيّر طريقة العرض فقط؛ الكميات تُحفظ وتُصدَّر بالمتر.")}</p>
          </div>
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
                {tr("أدخل البعد الحقيقي واختر وحدته (مثال: المسافة بين محورين = 5.0 م أو 5000 مم) لمعايرة جميع القياسات على هذه اللوحة.")}
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  lang="en"
                  onKeyDown={(e) => { if (e.key === "Enter") confirmCalibration(); }}
                  value={calibMetersInput}
                  onChange={(e) => setCalibMetersInput(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-slate-300 font-mono text-sm text-slate-900"
                  autoFocus
                />
                <select value={calibUnit} onChange={(e) => setCalibUnit(Number(e.target.value))} aria-label={tr("وحدة الطول")}
                  className="h-10 rounded-xl border border-slate-300 px-2 text-sm font-bold text-slate-800" style={{ background: "var(--surface)" }}>
                  {CALIB_UNITS.map(([u, f]) => <option key={u} value={f}>{td(u)}</option>)}
                </select>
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
              const blocked = draft.type !== "count" && scaleState === "none";
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-bold text-slate-500">{TYPE_LABEL[draft.type]}</span>
                    {blocked
                      ? <span className="font-mono text-2xl font-extrabold text-slate-400">—</span>
                      : <span className="font-mono text-2xl font-extrabold text-slate-900">{draft.value.toLocaleString("en-US")} <span className="text-sm text-slate-500">{td(draft.unit)}</span></span>}
                  </div>
                  {draft.type === "length" && !blocked && !draft.wall && (
                    <details className="mt-2 rounded-lg border border-slate-200 p-2 text-[12.5px]">
                      <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-slate-700"><BrickWall className="w-4 h-4" />{tr("حوّلها إلى مساحة واجهة جدار")}</summary>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <label className="text-[11.5px] font-bold text-slate-600">{tr("الارتفاع (م)")}
                          <input value={wallH} onChange={(e) => setWallH(e.target.value)} inputMode="decimal" dir="ltr" lang="en" className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 font-mono text-[14px]" style={{ background: "var(--surface)" }} />
                        </label>
                        <label className="text-[11.5px] font-bold text-slate-600">{tr("خصم الفتحات (م²)")}
                          <input value={wallO} onChange={(e) => setWallO(e.target.value)} inputMode="decimal" dir="ltr" lang="en" className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 font-mono text-[14px]" style={{ background: "var(--surface)" }} />
                        </label>
                      </div>
                      {(() => {
                        const h = parseLatinNumber(wallH), o = parseLatinNumber(wallO) || 0;
                        const ok = h > 0;
                        const area = ok ? Number(wallArea(draft.value, h, o).toFixed(2)) : 0;
                        return (
                          <button disabled={!ok} onClick={() => { setDraft({ ...draft, type: "area", unit: "م²", value: area, wall: { length: draft.value, height: h, openings: Math.max(0, o) } }); if (!draftName) { setDraftName(tr("لياسة")); setDraftCat("أعمال البياض والتشطيبات الداخلية"); } }}
                            className="mt-2 h-9 w-full rounded-lg border border-teal-600 text-[12.5px] font-bold text-teal-800 disabled:opacity-40">
                            {ok ? tr("{0} م × {1} م − {2} م² = {3} م²", [fmt2(draft.value), fmt2(h), fmt2(Math.max(0, o)), fmt2(area)]) : tr("اكتب الارتفاع")}
                          </button>
                        );
                      })()}
                    </details>
                  )}
                  {draft.wall && <div className="text-end text-[12px] font-bold text-slate-500">{tr("واجهة جدار: {0} م × {1} م − فتحات {2} م²", [fmt2(draft.wall.length), fmt2(draft.wall.height), fmt2(draft.wall.openings)])}</div>}
                  {draft.type === "area" && !draft.wall && !blocked && draft.points.length >= 3 && (
                    <div className="text-end text-[12px] font-bold text-slate-500">{tr("المحيط {0} م", [fmt2(polygonPerimeter(draft.points, metersPerPixel))])}</div>
                  )}
                  {blocked && (
                    <button onClick={() => { setDraft(null); setActivePoints([]); setToolMode("calibrate"); }} className="qto-note-warn mt-1.5 w-full rounded-lg p-2 text-start text-[12.5px] font-bold leading-5">
                      {tr("المقياس غير معاير: لا يُضاف طول أو مساحة للجدول قبل المعايرة حتى لا تدخل كمية خاطئة. اضغط هنا للمعايرة.")}
                    </button>
                  )}
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {quick.map((q) => (
                      <button key={q.name} onClick={() => { setDraftName(q.name); setDraftCat(q.category); }}
                        className={`rounded-full border px-3 py-1.5 text-[13px] font-bold ${draftName === q.name ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-300 text-slate-700"}`}>{q.name}</button>
                    ))}
                  </div>
                  <input value={draftName} onChange={(e) => { setDraftName(e.target.value); setDraftCat(""); }} placeholder={tr("أو اكتب اسم البند")}
                    className="mt-2.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-[15px]" style={{ background: "var(--surface)" }} />
                  <div className="mt-2.5 grid grid-cols-[1fr_auto] gap-2">
                    <button onClick={() => saveDraft(true)} disabled={blocked} className="qto-cta h-12 rounded-xl text-[15px] flex items-center justify-center gap-2 disabled:opacity-40"><PlusCircle className="w-5 h-5" /> {tr("إضافة للجدول")}</button>
                    <button onClick={() => setDraft(null)} className="h-12 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700">{tr("رجوع")}</button>
                  </div>
                  <button onClick={() => saveDraft(false)} className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 py-2 text-[13px] font-bold text-slate-700">
                    <Save className="w-4 h-4" />{tr("حفظ القياس فقط (أرحّله لاحقاً)")}
                  </button>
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
                    {isPinExported(pin, sheet, sheetItems)
                      ? <div className="col-span-2 grid h-11 place-items-center rounded-xl border border-teal-300 text-sm font-bold text-teal-800">{tr("في جدول الحصر ✓")}</div>
                      : pinBlockReason(pin, sheet)
                        ? <button onClick={() => { setSelectedPinId(null); pickTool("calibrate"); }} className="col-span-2 h-11 rounded-xl border border-amber-400 text-[13px] font-bold text-amber-800">{pinBlockReason(pin, sheet)}</button>
                        : <button onClick={() => { onConvertPinToItem(pin); setSelectedPinId(null); }} className="qto-cta h-11 rounded-xl text-sm col-span-2">{tr("إضافة للجدول")}</button>}
                    <button onClick={() => { onRemoveMeasurementPin(pin.id); setSelectedPinId(null); }} className="h-11 rounded-xl border border-rose-300 text-sm font-bold text-rose-700">{tr("حذف")}</button>
                  </div>
                </div>
              );
            }
            if (picked && toolMode === "select") {
              const pr = picked.props;
              const unscaled = scaleState === "none";
              const row = (k: string, v: React.ReactNode) => <div className="flex items-center justify-between gap-2 border-t border-slate-200 py-1 first:border-t-0"><span className="text-[12px] font-bold text-slate-500">{k}</span><span className="min-w-0 truncate text-[12.5px] font-bold text-slate-900">{v}</span></div>;
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[13px] font-extrabold text-slate-900">{tr("خصائص العنصر")}</span>
                    <span className="qto-chip text-[11px]">{kindName(pr?.kind || "")}</span>
                  </div>
                  {picked.layer && row(tr("الطبقة"), <span dir="ltr" className="font-mono">{picked.layer}</span>)}
                  {pr?.colorRaw && row(tr("اللون"), <span className="flex items-center gap-1.5" dir="ltr">{pr.colorCss && <span className="h-3 w-3 rounded-sm border border-slate-300" style={{ backgroundColor: pr.colorCss }} />}<span className="font-mono">{pr.colorCss || `ACI ${pr.colorRaw}`}</span></span>)}
                  {pr?.lineMm !== undefined && row(tr("سماكة الخط"), <span className="font-mono" dir="ltr">{pr.lineMm.toFixed(2)} mm</span>)}
                  {row(picked.closed ? tr("المحيط") : tr("الطول"), <span className="font-mono" dir="ltr">{unscaled ? "—" : formatLength(picked.length, dim)}</span>)}
                  {picked.closed && row(tr("المساحة"), <span className="font-mono" dir="ltr">{unscaled ? "—" : formatArea(picked.area, dim)}</span>)}
                  {pr?.radius ? row(tr("نصف القطر"), <span className="font-mono" dir="ltr">{unscaled ? "—" : formatLength(pr.radius, dim)}</span>) : null}
                  {pr && row(tr("عدد النقاط"), <span className="font-mono">{pr.vertices}</span>)}
                  <div className="mt-2.5 grid grid-cols-3 gap-2">
                    {picked.layer ? <button onClick={() => { isolateLayer(picked.layer); }} className="h-10 rounded-xl border border-slate-300 text-[12.5px] font-bold text-slate-700">{tr("عزل الطبقة")}</button> : null}
                    {picked.layer ? <button onClick={() => { toggleLayer(picked.layer); setPicked(null); }} className="h-10 rounded-xl border border-slate-300 text-[12.5px] font-bold text-slate-700">{tr("إخفاء الطبقة")}</button> : null}
                    <button onClick={() => setPicked(null)} className={`h-10 rounded-xl border border-slate-300 text-[12.5px] font-bold text-slate-700 ${picked.layer ? "" : "col-span-3"}`}>{tr("إغلاق")}</button>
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
              const st = scaleStatus(sheet);
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className={`mb-2 flex items-center gap-1.5 text-[12px] font-bold ${isCalibrated(st) ? "text-teal-800" : "text-amber-800"}`}>
                    {isCalibrated(st) ? <ShieldCheck className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
                    <span className="min-w-0 truncate">{tr("الحالة الآن: {0}", [scaleText(sheet)])}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="flex-1 text-[13.5px] font-bold text-slate-800 leading-6">{activePoints.length === 0 ? tr("١) بنقطتين: اضغط طرفي بُعد مكتوب على اللوحة (مثلاً 28.00 م)") : tr("الآن اضغط الطرف الثاني")}</span>
                    <button onClick={() => { setToolMode("select"); setActivePoints([]); }} className="h-10 rounded-xl border border-slate-300 px-3.5 text-sm font-bold text-slate-700">{tr("إلغاء")}</button>
                  </div>
                  {canRatio && activePoints.length === 0 && (
                    <form className="mt-2.5 flex items-center gap-2 border-t border-slate-200 pt-2.5" onSubmit={(e) => { e.preventDefault(); applyRatio(parseScaleRatio(ratioInput)); }}>
                      <label htmlFor="qto-ratio" className="shrink-0 text-[13px] font-bold text-slate-700">{tr("٢) أو اكتب مقياس الطباعة")}</label>
                      <input id="qto-ratio" value={ratioInput} onChange={(e) => setRatioInput(e.target.value)} placeholder="1:100" inputMode="decimal" dir="ltr" lang="en"
                        className="h-10 min-w-0 flex-1 rounded-xl border border-slate-300 px-3 font-mono text-[15px]" style={{ background: "var(--surface)" }} />
                      <button type="submit" disabled={!ratioInput.trim()} className="qto-cta h-10 shrink-0 rounded-xl px-3.5 text-sm disabled:opacity-40">{tr("اعتماد")}</button>
                    </form>
                  )}
                  {sib && canRatio && activePoints.length === 0 && (
                    <button onClick={() => applyRatio(sib.den)} className="mt-2 text-[12px] font-bold text-teal-800 underline">{tr("صفحات هذا الملف الأخرى مقياسها 1:{0} ({1} صفحات): استعمله", [sib.den, sib.pages])}</button>
                  )}
                </div>
              );
            }
            if (toolMode === "select") return null;
            if (toolMode === "entity") {
              if (!entity) return (
                <div className={`${card} flex items-center gap-2`} style={{ background: "var(--surface)" }}>
                  <span className="flex-1 text-[13.5px] font-bold text-slate-800 leading-6">{tr("اضغط على خط أو دائرة أو قوس أو مضلع مرسوم لقياسه")}</span>
                  <button onClick={() => pickTool("select")} className="h-10 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700">{tr("إنهاء")}</button>
                </div>
              );
              const unscaled = scaleState === "none";
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 text-[12px] font-bold text-slate-500">{entity.closed ? tr("عنصر مغلق") : tr("عنصر مفتوح")}{entity.layer ? ` · ${entity.layer}` : ""}</div>
                    <div className="text-end font-mono" dir="ltr">
                      <div className="text-lg font-extrabold text-slate-900">{unscaled ? "—" : formatLength(entity.length, dim)}</div>
                      {entity.closed && !unscaled && <div className="text-sm font-bold text-slate-700">{formatArea(entity.area, dim)}</div>}
                    </div>
                  </div>
                  {unscaled && <p className="qto-note-warn mt-1.5 rounded-lg p-2 text-[12px] font-bold">{tr("المقياس غير معاير: عايره أولاً")}</p>}
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <button disabled={unscaled} onClick={() => { setDraft({ type: "length", value: Number(entity.length.toFixed(2)), unit: "م.ط", points: entity.points }); setDraftName(""); setDraftCat(""); }} className="qto-cta h-10 rounded-xl text-[13px] disabled:opacity-40">{entity.closed ? tr("أضف المحيط كطول") : tr("أضف كطول")}</button>
                    {entity.closed
                      ? <button disabled={unscaled} onClick={() => { setDraft({ type: "area", value: Number(entity.area.toFixed(2)), unit: "م²", points: entity.points }); setDraftName(""); setDraftCat(""); }} className="qto-cta h-10 rounded-xl text-[13px] disabled:opacity-40">{tr("أضف كمساحة")}</button>
                      : <button onClick={() => setEntity(null)} className="h-10 rounded-xl border border-slate-300 text-[13px] font-bold text-slate-700">{tr("مسح")}</button>}
                  </div>
                </div>
              );
            }
            if (toolMode === "winselect") {
              if (!winSel) return (
                <div className={`${card} flex items-center gap-2`} style={{ background: "var(--surface)" }}>
                  <span className="flex-1 text-[13.5px] font-bold text-slate-800 leading-6">{tr("اسحب مستطيلاً حول العناصر لتحديدها وجمع أطوالها ومساحاتها")}</span>
                  <button onClick={() => pickTool("select")} className="h-10 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700">{tr("إنهاء")}</button>
                </div>
              );
              const sm = winSel.sum, unscaled = scaleState === "none";
              return (
                <div className={card} style={{ background: "var(--surface)" }}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-extrabold text-slate-900">{tr("{0} عنصر محدد", [sm.count])}</span>
                    {sm.layers.length > 0 && <span className="text-[11.5px] font-bold text-slate-500">{tr("الطبقات {0}", [sm.layers.length])}</span>}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {Object.entries(sm.byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => <span key={k} className="qto-chip text-[11px]">{kindName(k)} {v}</span>)}
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-center">
                    <div className="rounded-xl border border-slate-200 p-1.5"><div className="font-mono text-[14px] font-extrabold text-slate-900" dir="ltr">{unscaled ? "—" : formatLength(sm.length, dim)}</div><div className="text-[11px] font-bold text-slate-500">{tr("مجموع الأطوال")}</div></div>
                    <div className="rounded-xl border border-slate-200 p-1.5"><div className="font-mono text-[14px] font-extrabold text-slate-900" dir="ltr">{unscaled ? "—" : formatArea(sm.area, dim)}</div><div className="text-[11px] font-bold text-slate-500">{tr("مساحات {0} شكل مغلق", [sm.closed])}</div></div>
                  </div>
                  {unscaled && <p className="qto-note-warn mt-1.5 rounded-lg p-2 text-[12px] font-bold">{tr("المقياس غير معاير: عايره أولاً")}</p>}
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <button disabled={unscaled} onClick={() => { setDraft({ type: "length", value: Number(sm.length.toFixed(2)), unit: "م.ط", points: winSel.box }); setDraftName(""); setDraftCat(""); }} className="qto-cta h-10 rounded-xl text-[12.5px] disabled:opacity-40">{tr("أضف مجموع الأطوال")}</button>
                    <button disabled={unscaled || !sm.closed} onClick={() => { setDraft({ type: "area", value: Number(sm.area.toFixed(2)), unit: "م²", points: winSel.box }); setDraftName(""); setDraftCat(""); }} className="qto-cta h-10 rounded-xl text-[12.5px] disabled:opacity-40">{tr("أضف مجموع المساحات")}</button>
                  </div>
                </div>
              );
            }
            if (toolMode === "zoomwin") {
              return (
                <div className={`${card} flex items-center gap-2`} style={{ background: "var(--surface)" }}>
                  <span className="flex-1 text-[13.5px] font-bold text-slate-800 leading-6">{tr("اسحب مستطيلاً حول الجزء الذي تريد تكبيره")}</span>
                  <button onClick={() => fitView()} className="h-10 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700">{tr("عرض الكل")}</button>
                  <button onClick={() => pickTool("select")} className="h-10 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700">{tr("إنهاء")}</button>
                </div>
              );
            }
            if (toolMode === "angle" || toolMode === "point") {
              const n = activePoints.length;
              const done = toolMode === "angle" ? n === 3 : n === 1;
              const value = !done ? "" : toolMode === "angle" ? `${angleAt(activePoints[0], activePoints[1], activePoints[2]).toFixed(1)}°` : pointText(activePoints[0]);
              const hint = toolMode === "point" ? tr("اضغط أي نقطة لقراءة إحداثياتها") : n === 0 ? tr("اضغط نقطة على الضلع الأول") : n === 1 ? tr("اضغط رأس الزاوية") : tr("اضغط نقطة على الضلع الثاني");
              return (
                <div className={`${card} flex items-center gap-2`} style={{ background: "var(--surface)" }}>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-bold text-slate-600 leading-5">{done ? (toolMode === "angle" ? tr("الزاوية") : tr("الإحداثيات")) : hint}</div>
                    {done && <div className="font-mono text-lg font-extrabold text-slate-900 truncate" dir="ltr">{value}</div>}
                  </div>
                  {done && <button onClick={() => { void navigator.clipboard?.writeText(value).then(() => setNote(tr("نُسخ ✓")), () => undefined); }} className="h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700">{tr("نسخ")}</button>}
                  <button onClick={() => pickTool("select")} className="h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700">{tr("إنهاء")}</button>
                </div>
              );
            }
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
                  {n >= minPoints && (toolMode === "count" || scaleState !== "none") && <div className="font-mono text-lg font-extrabold text-slate-900">{liveValue().toLocaleString("en-US", { maximumFractionDigits: 2 })} <span className="text-xs text-slate-500">{td(toolMode === "length" ? "م.ط" : toolMode === "area" ? "م²" : "عدد")}</span>{toolMode === "area" && <span className="ms-2 text-xs text-slate-500">{tr("المحيط {0} م", [fmt2(polygonPerimeter(activePoints, metersPerPixel))])}</span>}</div>}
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

      </div>
      </div>

      <ViewerStatusBar
        coordRef={coordRef}
        sheetCount={Math.max(siblings.length, 1)}
        measurements={(sheet.measurementPins || []).length}
        annotations={markups.length}
        dark={cadDark}
        onToggleDark={toggleMode}
        snapOn={snapOn}
        onSnap={() => setSnapOn((v) => !v)}
        orthoOn={orthoOn}
        onOrtho={() => setOrthoOn((v) => !v)}
        seg={seg}
        snapName={(hover || loupe)?.kind ? SNAP_NAME[(hover || loupe)!.kind!] : undefined}
        zoom={zoom}
        scaleLabel={dxfSummary ? tr("الوحدة: {0}", [dxfUnitShort(dxfSummary)]) : scaleState === "none" ? scaleText(sheet) : scaleState === "manual" ? scaleText(sheet) : `1:${Number((pdfScaleDenominator(sheet.pdfVector) || 0).toFixed(1))}`}
        calibrated={scaleState !== "none"}
        layers={sheet.dxfLayers && sheet.dxfLayers.length > 0 ? { on: sheet.dxfLayers.filter((l) => dxfLayerState[l.name] !== false).length, total: sheet.dxfLayers.length } : undefined}
        toolLabel={toolMode === "markup" ? tr("تعليق: {0}", [MARKUP_TOOLS.find((t) => t[0] === markupKind)?.[1]]) : ({ select: tr("تصفح"), entity: tr("قياس عنصر"), winselect: tr("تحديد بنافذة"), calibrate: tr("معايرة"), count: tr("عدّ"), length: tr("مسافة"), area: tr("مساحة"), symbols: tr("عدّ المتشابه"), lines: tr("أطوال متشابهة"), shape: tr("مساحة شكل"), text: tr("عدّ نص") } as Record<string, string>)[toolMode]}
      />
    </div>
  );
};


