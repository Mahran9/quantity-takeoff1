export type DisciplineType =
  | "إنشائي"
  | "معماري"
  | "صحي وتغذية"
  | "كهرباء وإنارة"
  | "ميكانيك وتكييف"
  | "تشطيبات وديكور"
  | "أعمال الموقع العام";

export type TradeCategory =
  | "أعمال الحفر والردم والأساسات"
  | "أعمال خرسانية مسلحة وعادية"
  | "أعمال حديد التسليح"
  | "أعمال الهياكل المعدنية والهناجر"
  | "أعمال الساندوتش بانل والكلادينج"
  | "أعمال المباني والبلوك"
  | "أعمال العزل المائي والحراري"
  | "أعمال البياض والتشطيبات الداخلية"
  | "أعمال الأرضيات والرخام والبورسلين"
  | "أعمال الدهانات والديكورات"
  | "أعمال الأبواب والشبابيك والألمنيوم"
  | "أعمال التغذية والصرف الصحي"
  | "أعمال التمديدات الكهربائية والإنارة"
  | "أعمال التكييف والتهوية"
  | "أعمال متنوعة أخرى";

export type ReviewStatus =
  | "draft"
  | "extracted"
  | "needs_review"
  | "reviewed"
  | "approved"
  | "rejected";

export interface AuditEntry {
  timestamp: string;
  action: string;
  by?: string;
  reason?: string;
  previousQty?: number;
  newQty?: number;
  status?: ReviewStatus;
}

export type DimensionType = "volume" | "area" | "linear" | "count";

export interface VisualSearchToken {
  id: string;
  text: string;
  x: number; // Normalized 0-1
  y: number; // Normalized 0-1
  w: number; // Normalized 0-1
  h: number; // Normalized 0-1
  source: "pdf_text" | "dxf_text" | "dxf_block" | "svg_text" | "ocr_text";
  layer?: string;
  /** Text written turned 90° (read bottom to top), as a mark along a vertical beam: x/y/w/h still bound it on the page. */
  vertical?: boolean;
}

export interface TakeoffItem {
  id: string;
  sheetId: string; // Crucial for non-mixing segregation
  sheetCode?: string;
  sheetTitle?: string;
  itemCode: string;
  description: string;
  category: TradeCategory | string;
  dimensionType?: DimensionType; // volume (م³), area (م²), linear (م.ط), count (عدد)
  location: string;
  count: number;
  length?: number;
  width?: number;
  height?: number; // or depth
  formula?: string;
  deduction?: number; // خصم فتحات
  wastagePercent?: number; // نسبة الهالك %
  quantity: number; // الصافي
  unit: string; // م³، م²، م.ط، عدد، طن، كجم، نقطة
  unitPrice: number;
  totalPrice: number;
  notes?: string;
  isVerified?: boolean;
  reviewStatus?: ReviewStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  lastModifiedReason?: string;
  auditLog?: AuditEntry[];
  /** Bumped on every tracked change; an approval covers the version that was approved (see utils/auditLog). */
  version?: number;
  extractionSource?: "cad_geometry" | "pdf_vector" | "visual_search" | "manual_pin" | "manual_input" | "excel_import" | "ai_vision" | "structural_model";
  sourceEvidence?: string;
  restoredDeduplicatedId?: string;
  reviewFlags?: string[];
  sourceDetails?: {
    layer?: string;
    blockName?: string;
    entityType?: string;
    pageNumber?: number;
    rawDimensionText?: string;
    /** The written marks the quantity was read from (C2, IPE220 …): the viewer highlights them on the sheet. */
    marks?: string[];
    /** The measurement drawn in the viewer this item was made from (one item per measurement). */
    pinId?: string;
    /** For a measured length or area: whether the sheet had a real scale, and that scale in words (shown on the line). */
    calibrated?: boolean;
    scale?: string;
  };
}

export interface ExtractedCadQuantity {
  id: string;
  type: DimensionType;
  layer: string;
  name: string;
  value: number;
  unit: string;
  formula: string;
  count: number;
  length?: number;
  width?: number;
  height?: number;
  suggestedCategory: TradeCategory | string;
  entityCount: number;
  description: string;
  selected?: boolean;
}

/** A markup drawn on a sheet in the viewer (revision cloud, arrow, note…), in fractions of the 1000 × 700 stage. */
export type MarkupKind = "cloud" | "rect" | "line" | "arrow" | "ellipse" | "pen" | "text" | "dim";
export interface SheetMarkup {
  id: string;
  kind: MarkupKind;
  color: string;
  points: { x: number; y: number }[];
  /** Text notes: the words and their height in stage px. */
  text?: string;
  size?: number;
}

export interface MeasurementPin {
  id: string;
  sheetId: string;
  type: "count" | "length" | "area";
  label: string;
  color: string;
  points: { x: number; y: number }[]; // Normalized coordinates 0-1
  calculatedValue: number;
  unit: string;
  linkedItemId?: string;
  /** BOQ section chosen when the measurement was named. */
  category?: string;
  /** Whether the sheet had a real scale when it was measured (false: a length or area that must be measured again). */
  calibrated?: boolean;
  /** A wall face measured as a length: area = length × height − openings (the points are the wall's line, not a polygon). */
  wall?: { length: number; height: number; openings: number };
}

export interface SheetCalibration {
  metersPerPixel: number; // Real meters per 1px on the 1000x700 stage
  referenceMeters: number;
  p1: { x: number; y: number };
  p2: { x: number; y: number };
  calibratedAt: string;
  /** How it was set: two points a known distance apart (the default) or a typed 1:N print scale. */
  source?: "points" | "ratio";
  /** The typed print scale (N of 1:N) when source is "ratio". */
  ratio?: number;
}

export interface DxfLayerInfo {
  name: string;
  color?: string;
  entityCount: number;
  visible: boolean;
  lineLength?: number;
  areaSum?: number;
  closedPolylinesCount?: number;
  closedPerimeterSum?: number;
  /** Share (0..1) of this layer's line length that has a parallel partner a wall-thickness away (double-line walls). */
  pairedLineFraction?: number;
}

/** Compact result of reading a PDF page's vector drawing (no raw paths, safe to persist). */
export interface PdfVectorGroupSummary {
  id: string;
  label: string;
  layer?: string;
  color: string;
  lineWidthMm: number;
  pathCount: number;
  lengthPt: number;
  closedCount: number;
  areaPt2: number;
  rectCount: number;
  filledCount: number;
  sizeClusters: { wPt: number; hPt: number; count: number }[];
  maxPathPt: number;
  /** Sampled segments [x1,y1,x2,y2,...] normalised 0..1 of the page width (y measured from top), for the visual check. */
  preview?: number[];
}

export interface PdfVectorSummary {
  pageWidthPt: number;
  pageHeightPt: number;
  /** /Rotate of the page (0, 90, 180, 270): the rendered image is the page turned by it. */
  pageRotate?: number;
  userUnit: number;
  groups: PdfVectorGroupSummary[];
  excluded: { frame: number; duplicates: number; background: number; hairline: number };
  warnings: string[];
  truncated: boolean;
  textScale?: number;
  /** Best scale found by matching dimension text to drawn lengths. */
  detectedDenominator?: number;
  scaleConfidence: "high" | "medium" | "low";
  scaleMessage: string;
  /** Numeric dimension strings found on the page (for later re-calibration). */
  dimensionNumbers: number[];
  /** Evenly spaced long parallel lines (purlins) found in the page's vector drawing. */
  purlinLines?: { orientation: "v" | "h"; count: number; pitchPt: number; coveragePt: number };
  /** Section names written along members (IPE 220, ROD DIA 16 …) with the drawn lines they sit on (utils/labelledMembers). */
  labelledMembers?: { section: string; labels: number; matched: number; lines: number; lengthPt: number }[];
  /** Concrete beam marks written along beams (SF, GB1, GW1 …) with the drawn lines they sit on (utils/labelledMembers + markedSections.rcBeamKey). */
  labelledBeams?: { section: string; labels: number; matched: number; lines: number; lengthPt: number; unlabelled?: number }[];
  /** Column marks (C1, N2 …) with the small rectangle drawn beside each: sizes in points (utils/markedSections). */
  markedRects?: { mark: string; labels: number; sizes: Record<string, number> }[];
  /** The marks used by labelledBeams / markedRects were read from line-drawn text (no text layer). */
  marksFromStrokes?: boolean;
  /** On a labelled framing plan: the evenly spaced family of parallel lines of one colour (purlins), utils/purlinLines. */
  parallelFamily?: { orientation: "v" | "h"; count: number; pitchPt: number; totalPt: number; coveragePt: number };
}

export interface BlueprintSheet {
  id: string;
  code: string;
  title: string;
  discipline: DisciplineType;
  fileType: "pdf" | "dxf" | "image";
  fileName: string;
  fileSize?: string;
  scale: string;
  imageUrl?: string;
  pdfPageNumber?: number;
  pdfTotalPages?: number;
  pdfTextContent?: string;
  pdfVector?: PdfVectorSummary;
  visualTokens?: VisualSearchToken[];
  dxfLayers?: DxfLayerInfo[];
  dxfRawSummary?: any;
  dxfData?: any;
  calibration?: SheetCalibration;
  status: "new" | "analyzing" | "completed" | "review";
  summary?: string;
  measurementPins: MeasurementPin[];
  /** Markups drawn in the viewer (clouds, arrows, notes…). */
  markups?: SheetMarkup[];
  createdAt: string;
}

export interface ProjectMetadata {
  projectName: string;
  projectCode: string;
  clientName: string;
  contractorName: string;
  consultantName: string;
  currency: "SAR" | "AED" | "USD" | "EGP" | "QAR" | "KWD";
  currencySymbol: string;
  date: string;
  taxRate: number;
  notes?: string;
  /** Structural assumptions the drawings don't carry, entered once per project (metres). */
  structural?: { storeyHeight?: number; slabThickness?: number; footingDepth?: number; steelBaseMark?: string; excavationDepth?: number; wallPlan?: number };
  /** Pricing laid out on الجدول الأساسي (on by default when the takeoff has its items) or as the takeoff reads. */
  priceTable?: "table" | "off";
  /** Door and window sizes (metres) the person gave, by mark («D1»), where the drawings do not write them as text. */
  openingSizes?: Record<string, { w: number; h: number }>;
}

export interface ProjectRecord {
  id: string;
  metadata: ProjectMetadata;
  sheets: BlueprintSheet[];
  takeoffItems: TakeoffItem[];
  /** This project's own quotation details (number, subject, validity, language, terms), kept between visits. */
  quotation?: ProjectQuotation;
  contract?: ProjectContract;
  /** Quantity tables exported from the app, kept as files (newest last). */
  tables?: SavedTable[];
  /** Execution phases in order; absent until the person sets them up. */
  phases?: ProjectPhase[];
  updatedAt: string;
  schemaVersion?: number;
}

export interface ProjectQuotation {
  number?: string;
  subject?: string;
  validityDays?: number;
  lang?: "ar" | "en";
  terms?: string;
}

/** A file kept inside a project (the signed contract, an annex…). Its bytes live in storage under file:<projectId>:<id>. */
export interface ProjectFileRef {
  id: string;
  name: string;
  type: string;
  size: number;
  addedAt: string;
}

/** An exported quantity table (Excel) kept in the project: what it held when it was made. */
export interface SavedTable extends ProjectFileRef {
  items: number;
  /** Value of the exported lines before VAT. */
  total: number;
  /** All lines of the project, or a selection the person picked. */
  scope: "all" | "selection";
}

/** The project's contract: the agreed terms and the signed copy. */
export interface ProjectContract {
  number?: string;
  /** ISO dates (yyyy-mm-dd). */
  signedDate?: string;
  startDate?: string;
  durationDays?: number;
  /** Contract value before VAT, in the project currency. */
  value?: number;
  advancePercent?: number;
  retentionPercent?: number;
  notes?: string;
  files: ProjectFileRef[];
}

/** One recorded step of progress on a phase. */
export interface PhaseUpdate {
  id: string;
  date: string;
  /** The phase's progress after this update, 0-100. */
  progress: number;
  note: string;
}

/** An execution phase: its weight in the whole project, its progress and the log of what was done. */
export interface ProjectPhase {
  id: string;
  name: string;
  /** Share of the whole project, in percent. */
  weight: number;
  progress: number;
  plannedStart?: string;
  plannedEnd?: string;
  updates: PhaseUpdate[];
}

export const PROJECT_SCHEMA_VERSION = 2;

/** Company profile entered by each user (never hard-coded). Used on quotations & print. */
export interface CompanyProfile {
  name: string;
  nameEn: string;
  address: string;
  phone: string;
  email: string;
  taxNumber: string;
  crNumber: string;
  logoDataUrl?: string;
  letterheadDataUrl?: string;
  stampDataUrl?: string;
  signatoryName: string;
  signatoryTitle: string;
  quotationPrefix: string;
  termsText: string;
  termsTextEn: string;
  letterheadTopCm: number;
  letterheadBottomCm: number;
  quotationLanguage: "ar" | "en";
}

export const EMPTY_COMPANY_PROFILE: CompanyProfile = {
  name: "",
  nameEn: "",
  address: "",
  phone: "",
  email: "",
  taxNumber: "",
  crNumber: "",
  signatoryName: "",
  signatoryTitle: "",
  quotationPrefix: "QT",
  termsText: "",
  termsTextEn: "",
  letterheadTopCm: 4,
  letterheadBottomCm: 2,
  quotationLanguage: "ar",
};

export interface LetterheadPrintSettings {
  topMarginCm: number;
  bottomMarginCm: number;
  showTerms: boolean;
  termsText: string;
}

export interface BOQSummaryItem {
  category: string;
  itemCount: number;
  totalCost: number;
  sheetsInvolved: string[];
}
