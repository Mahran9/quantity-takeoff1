import { onPaperColor } from "./paperColor";
import { explodeDxf, textPose } from "./dxfGeometry";
import { fixArabicCadTexts } from "./arabicCadFont";
import { pairedLineFraction, Seg } from "./parallelLines";
import DxfParser from "dxf-parser";
import { DxfLayerInfo, ExtractedCadQuantity, TradeCategory } from "../types";
import { t as tr, isEn } from "../i18n";



/**
 * Decode AutoCAD escape sequences that survive in ASCII DXF text:
 *   \U+XXXX (unicode), %%c -> Ø, %%d -> °, %%p -> ±, %%u / %%o (underline / overline toggles) are dropped,
 *   %%nnn (decimal char code).
 */
export function decodeCadCodes(raw: string): string {
  if (!raw) return "";
  return String(raw)
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%[cC]/g, "Ø")
    .replace(/%%[dD]/g, "°")
    .replace(/%%[pP]/g, "±")
    .replace(/%%[uUoO]/g, "")
    .replace(/%%([0-9]{3})/g, (_m, d) => String.fromCharCode(Number(d)));
}

/**
 * Strip AutoCAD MTEXT formatting codes (e.g. {\fArial|b1;...}, \P, \H0.5x;) and decode
 * \U+XXXX / %%c / %%d / %%p so schedule & thickness parsers read clean text reliably.
 */
export function cleanDxfText(raw: string): string {
  if (!raw) return "";
  return decodeCadCodes(raw)
    .replace(/\\P/gi, " ")
    .replace(/\\[A-Za-z][^;]*;/g, "")
    .replace(/\\[LlOoKk]/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}


export interface PolylineVertex {
  x: number;
  y: number;
  bulge?: number;
}

/**
 * Compute exact length and area of a 2D polyline including DXF arc segments (bulge).
 * Bulge = tan(included_angle / 4). Positive bulge = CCW arc, negative = CW arc.
 */
export function computePolylineGeometry(
  vertices: PolylineVertex[],
  isClosed: boolean
): { length: number; area: number } {
  if (!vertices || vertices.length < 2) return { length: 0, area: 0 };

  const segCount = isClosed ? vertices.length : vertices.length - 1;
  let totalLength = 0;
  let shoelaceSigned = 0;
  let bulgeAreaSigned = 0;

  for (let i = 0; i < segCount; i++) {
    const v1 = vertices[i];
    const v2 = vertices[(i + 1) % vertices.length];
    if (!v1 || !v2) continue;

    const dx = v2.x - v1.x;
    const dy = v2.y - v1.y;
    const chord = Math.hypot(dx, dy);
    const bulge = Number(v1.bulge || 0);

    if (isClosed) {
      shoelaceSigned += v1.x * v2.y - v2.x * v1.y;
    }

    if (Math.abs(bulge) > 1e-6 && chord > 1e-9) {
      const theta = 4 * Math.atan(Math.abs(bulge));
      const sinHalf = Math.sin(theta / 2);
      if (sinHalf > 1e-9) {
        const radius = chord / (2 * sinHalf);
        totalLength += radius * theta;
        if (isClosed) {
          const segArea = 0.5 * radius * radius * (theta - Math.sin(theta));
          bulgeAreaSigned += bulge > 0 ? segArea : -segArea;
        }
      } else {
        totalLength += chord;
      }
    } else {
      totalLength += chord;
    }
  }

  const area = isClosed ? Math.abs(0.5 * shoelaceSigned + bulgeAreaSigned) : 0;
  return {
    length: isFinite(totalLength) ? totalLength : 0,
    area: isFinite(area) ? area : 0,
  };
}


function isPointInPolygon(pt: { x: number; y: number }, poly: PolylineVertex[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Compute net area of a DXF HATCH entity by subtracting internal hole loops (islands/openings)
 * from their containing outer boundary loops.
 */
export interface BBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PolylineFootprint {
  area: number;
  bbox: BBox2D;
}

export function computeVerticesBBox(vertices: PolylineVertex[]): BBox2D {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i];
    if (!v) continue;
    if (v.x < minX) minX = v.x;
    if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    // Expand bbox slightly if segment has a bulge arc (e.g. 2-vertex circle)
    const bulge = Number(v.bulge || 0);
    if (Math.abs(bulge) > 1e-6 && vertices.length >= 2) {
      const next = vertices[(i + 1) % vertices.length];
      if (next) {
        const chord = Math.hypot(next.x - v.x, next.y - v.y);
        const sagitta = (chord / 2) * Math.abs(bulge);
        const midX = (v.x + next.x) / 2;
        const midY = (v.y + next.y) / 2;
        if (midX - sagitta < minX) minX = midX - sagitta;
        if (midX + sagitta > maxX) maxX = midX + sagitta;
        if (midY - sagitta < minY) minY = midY - sagitta;
        if (midY + sagitta > maxY) maxY = midY + sagitta;
      }
    }
  }
  if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { minX, minY, maxX, maxY };
}

export function computeBBoxIoU(a: BBox2D, b: BBox2D): number {
  const interMinX = Math.max(a.minX, b.minX);
  const interMinY = Math.max(a.minY, b.minY);
  const interMaxX = Math.min(a.maxX, b.maxX);
  const interMaxY = Math.min(a.maxY, b.maxY);

  const interW = Math.max(0, interMaxX - interMinX);
  const interH = Math.max(0, interMaxY - interMinY);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;

  const areaA = Math.max(0, (a.maxX - a.minX) * (a.maxY - a.minY));
  const areaB = Math.max(0, (b.maxX - b.minX) * (b.maxY - b.minY));
  const unionArea = areaA + areaB - interArea;
  return unionArea > 0 ? interArea / unionArea : 0;
}

/**
 * Compute net area of a DXF HATCH entity by subtracting internal hole loops (including
 * nested islands and circular openings) from their containing outer boundary loops.
 */
export function computeHatchNetArea(
  boundaryPaths: any[]
): { netArea: number; outerPerimeter: number; holeCount: number; outerBBox: BBox2D | null } {
  if (!Array.isArray(boundaryPaths) || boundaryPaths.length === 0) {
    return { netArea: 0, outerPerimeter: 0, holeCount: 0, outerBBox: null };
  }

  const loops: {
    pts: PolylineVertex[];
    area: number;
    perimeter: number;
    samplePt: { x: number; y: number };
    bbox: BBox2D;
    circle?: { cx: number; cy: number; r: number };
  }[] = [];

  for (const p of boundaryPaths) {
    // Support explicit circle boundary inside HATCH (center + radius)
    if (p?.center && typeof p?.radius === "number" && p.radius > 0) {
      const cx = Number(p.center.x || 0);
      const cy = Number(p.center.y || 0);
      const r = Number(p.radius);
      const area = Math.PI * r * r;
      const perimeter = 2 * Math.PI * r;
      // Approximate 12-gon for point-in-polygon nesting checks
      const approxPts: PolylineVertex[] = [];
      for (let k = 0; k < 12; k++) {
        const ang = (k / 12) * Math.PI * 2;
        approxPts.push({ x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) });
      }
      loops.push({
        pts: approxPts,
        area,
        perimeter,
        samplePt: { x: cx, y: cy },
        bbox: { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r },
        circle: { cx, cy, r },
      });
      continue;
    }

    const pts: PolylineVertex[] = p?.polylineVertices || p?.vertices || [];
    if (Array.isArray(pts) && pts.length >= 2) {
      const { length, area } = computePolylineGeometry(pts, true);
      if (area > 0.01) {
        const bbox = computeVerticesBBox(pts);
        const samplePt = {
          x: pts.reduce((s, v) => s + v.x, 0) / pts.length,
          y: pts.reduce((s, v) => s + v.y, 0) / pts.length,
        };
        loops.push({ pts, area, perimeter: length, samplePt, bbox });
      }
    }
  }
  if (loops.length === 0) {
    return { netArea: 0, outerPerimeter: 0, holeCount: 0, outerBBox: null };
  }

  // Sort descending by area so outer boundaries come before holes and nested islands
  loops.sort((a, b) => b.area - a.area);

  let netArea = 0;
  let outerPerimeter = 0;
  let holeCount = 0;
  let outerBBox: BBox2D | null = null;

  const isInsideLoop = (pt: { x: number; y: number }, container: (typeof loops)[number]): boolean => {
    if (container.circle) {
      return Math.hypot(pt.x - container.circle.cx, pt.y - container.circle.cy) < container.circle.r;
    }
    return isPointInPolygon(pt, container.pts);
  };

  for (let i = 0; i < loops.length; i++) {
    const current = loops[i];
    let depth = 0;
    for (let j = 0; j < i; j++) {
      if (isInsideLoop(current.samplePt, loops[j])) {
        depth++;
      }
    }
    if (depth % 2 === 1) {
      // Odd nesting depth = internal hole/opening -> subtract
      netArea -= current.area;
      holeCount++;
    } else {
      // Even nesting depth = outer boundary or island inside a hole -> add
      netArea += current.area;
      outerPerimeter += current.perimeter;
      if (!outerBBox) {
        outerBBox = { ...current.bbox };
      } else {
        outerBBox = {
          minX: Math.min(outerBBox.minX, current.bbox.minX),
          minY: Math.min(outerBBox.minY, current.bbox.minY),
          maxX: Math.max(outerBBox.maxX, current.bbox.maxX),
          maxY: Math.max(outerBBox.maxY, current.bbox.maxY),
        };
      }
    }
  }

  return {
    netArea: Math.max(0, netArea),
    outerPerimeter,
    holeCount,
    outerBBox,
  };
}

/**
 * Spatial + Area deduplication guard:
 * Prevents double-counting ONLY when a HATCH and a closed LWPOLYLINE on the SAME layer
 * match in BOTH area (within tolerance) AND spatial location (BBox IoU >= minBBoxIoU).
 * Two identical slabs in different locations on the same layer will NOT be deduplicated.
 */
export interface DeduplicatedHatchRecord {
  id: string;
  layer: string;
  netAreaRaw: number;
  outerPerimeterRaw: number;
  holeCount: number;
  matchedPolylineAreaRaw: number;
  areaDiffPercent: number;
  bboxIoU: number;
  reason: string;
}

export interface SpatialDuplicateMatch {
  isDuplicate: boolean;
  matchedPolylineArea?: number;
  areaDiffRatio?: number;
  iou?: number;
}

export function findHatchSpatialDuplicateMatch(
  hatchArea: number,
  hatchBBox: BBox2D | null,
  existingPolylines: PolylineFootprint[],
  options: { areaToleranceRatio?: number; minBBoxIoU?: number } = {}
): SpatialDuplicateMatch {
  const { areaToleranceRatio = 0.02, minBBoxIoU = 0.85 } = options;
  if (!existingPolylines || existingPolylines.length === 0 || hatchArea <= 0 || !hatchBBox) {
    return { isDuplicate: false };
  }
  for (const poly of existingPolylines) {
    if (poly.area <= 0) continue;
    const areaDiffRatio = Math.abs(hatchArea - poly.area) / Math.max(hatchArea, poly.area);
    if (areaDiffRatio > areaToleranceRatio) continue;
    const iou = computeBBoxIoU(hatchBBox, poly.bbox);
    if (iou >= minBBoxIoU) {
      return {
        isDuplicate: true,
        matchedPolylineArea: poly.area,
        areaDiffRatio,
        iou,
      };
    }
  }
  return { isDuplicate: false };
}

export function isHatchSpatialDuplicateOfPolyline(
  hatchArea: number,
  hatchBBox: BBox2D | null,
  existingPolylines: PolylineFootprint[],
  options: { areaToleranceRatio?: number; minBBoxIoU?: number } = {}
): boolean {
  return findHatchSpatialDuplicateMatch(hatchArea, hatchBBox, existingPolylines, options).isDuplicate;
}

/**
 * Legacy area-only check retained for backward compatibility.
 */
export function isAreaDuplicateOfPolyline(
  hatchArea: number,
  existingPolylineAreas: number[],
  toleranceRatio = 0.02
): boolean {
  if (!existingPolylineAreas || existingPolylineAreas.length === 0 || hatchArea <= 0) return false;
  return existingPolylineAreas.some((polyArea) => {
    if (polyArea <= 0) return false;
    return Math.abs(hatchArea - polyArea) / Math.max(hatchArea, polyArea) <= toleranceRatio;
  });
}

// ---------------------------------------------------------------------------
// Layer-name classification helpers (token based — no blind substring matching)
// ---------------------------------------------------------------------------

export type LayerRuleKind = "area" | "linear" | "count" | "ignore";

export interface LayerRule {
  /** Case-insensitive token / substring matched against the layer (or block) name. */
  match: string;
  /** Trade category assigned to the matched layer. */
  category: string;
  /** Force how the layer is measured; "ignore" drops it from the results. */
  kind?: LayerRuleKind;
}

const LAYER_RULES_STORAGE_KEY = "qto_layer_rules_v1";

export function loadLayerRules(): LayerRule[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(LAYER_RULES_STORAGE_KEY) : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is LayerRule => !!r && typeof r.match === "string" && r.match.trim() !== "")
      .map((r) => ({
        match: String(r.match).trim(),
        category: typeof r.category === "string" ? r.category : "",
        kind: r.kind === "area" || r.kind === "linear" || r.kind === "count" || r.kind === "ignore" ? r.kind : undefined,
      }));
  } catch {
    return [];
  }
}

export function saveLayerRules(rules: LayerRule[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LAYER_RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    /* storage may be unavailable (private mode / quota) — rules just stay in memory */
  }
}

/** Upper-cases a layer name and joins its tokens with "_" (separators: _ - space . $ | : /). */
export function normalizeLayerName(name: string): string {
  return String(name || "")
    .toUpperCase()
    .split(/[_\-\s.$|:/\\]+/)
    .filter(Boolean)
    .join("_");
}

/** Column layer names: COL, COLS, COL1, COLUMN(S), COLUM2, COLMN… — but not COLD, COLOR, COLLAR. */
export const COLUMN_WORDS = ["COL", "COL#", "COLUM*", "COLMN*"];

export function tokenizeLayerName(name: string): string[] {
  return normalizeLayerName(name).split("_").filter(Boolean);
}

const ARABIC_RE = /[؀-ۿ]/;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRegexCache = new Map<string, RegExp>();

/**
 * Word forms (applied on a normalized "A_B_C" name):
 *   "WALL"  -> whole token WALL (optionally plural: WALLS)
 *   "FOOT*" -> any token starting with FOOT (FOOTING, FOOTINGS)
 *   "IPE#"  -> token IPE followed by optional digits (IPE, IPE300)
 *   Arabic words are matched as substrings.
 *   Multi-token words contain "_" (e.g. "SLAB_ON_GRADE").
 */
export function layerHasWord(norm: string, word: string): boolean {
  if (ARABIC_RE.test(word)) return norm.includes(word);
  let re = wordRegexCache.get(word);
  if (!re) {
    let body: string;
    if (word.endsWith("*")) body = `${escapeRe(word.slice(0, -1))}[A-Z0-9]*`;
    else if (word.endsWith("#")) body = `${escapeRe(word.slice(0, -1))}[0-9]*`;
    else body = `${escapeRe(word)}S?`;
    re = new RegExp(`(?:^|_)${body}(?:_|$)`);
    wordRegexCache.set(word, re);
  }
  return re.test(norm);
}

const layerHasAny = (norm: string, words: string[]) => words.some((w) => layerHasWord(norm, w));

const IGNORE_WORDS = [
  "TITLE", "TITLEBLOCK", "BORDER", "GRID", "AXIS", "AXES", "DIM", "DIMS", "DIM*", "DIMENSION*",
  "CEN", "CENTER*", "CENTRE*", "CENTERLINE*", "FURN*", "FURNITURE", "FIRNTUR", "TEMP*", "CONSTRUCTION*",
  "DEFPOINTS", "TEXT", "TXT", "ANNO", "ANNOTATION*", "VIEWPORT*", "VPORT*", "VP", "NOTE", "NOTES",
  "SHEET_FRAME", "DRAWING_FRAME", "PAPER_FRAME", "VIEW_FRAME", "LEGEND", "SYMBOL", "SYMBOLS",
  "عنوان", "ملاحظات", "أبعاد", "ابعاد", "محاور",
];
const HATCH_HELPER_WORDS = ["HATCH", "HATCHES", "PATTERN", "FILL", "SOLID", "POCHE", "تهشير"];

/** True for annotation / drawing-sheet helper layers that never carry quantities. */
export function isIgnoredLayer(name: string): boolean {
  const norm = normalizeLayerName(name);
  if (!norm) return false;
  if (layerHasAny(norm, IGNORE_WORDS)) return true;
  const core = norm.split("_").filter((t) => t.length > 2 || ARABIC_RE.test(t));
  if (core.length > 0 && core.every((t) => HATCH_HELPER_WORDS.some((h) => t === h))) return true;
  return false;
}

/** First user rule whose pattern matches the name (case-insensitive token/substring). */
export function matchLayerRule(name: string, rules?: LayerRule[]): LayerRule | undefined {
  if (!rules || rules.length === 0) return undefined;
  const norm = normalizeLayerName(name);
  const lower = String(name || "").toUpperCase();
  return rules.find((r) => {
    const m = normalizeLayerName(r.match);
    if (!m) return false;
    return norm === m || norm.includes(m) || lower.includes(String(r.match).toUpperCase().trim());
  });
}

// ---------------------------------------------------------------------------
// Extra geometry helpers (ELLIPSE / SPLINE)
// ---------------------------------------------------------------------------

export function ellipsePerimeterRamanujan(a: number, b: number): number {
  if (!(a > 0) || !(b > 0)) return 0;
  const h = ((a - b) * (a - b)) / ((a + b) * (a + b));
  return Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
}

/** Arc length of ellipse between parameters t0..t1 (Simpson integration). */
function ellipseArcLength(a: number, b: number, t0: number, t1: number): number {
  const n = 400;
  const h = (t1 - t0) / n;
  const f = (t: number) => Math.sqrt(a * a * Math.sin(t) ** 2 + b * b * Math.cos(t) ** 2);
  let sum = f(t0) + f(t1);
  for (let i = 1; i < n; i++) sum += f(t0 + i * h) * (i % 2 === 0 ? 2 : 4);
  return (sum * h) / 3;
}

export function computeEllipseGeometry(entity: any): { length: number; area: number; isFull: boolean } {
  const mx = Number(entity?.majorAxisEndPoint?.x ?? 0);
  const my = Number(entity?.majorAxisEndPoint?.y ?? 0);
  const ratio = Number(entity?.axisRatio ?? 1);
  const a = Math.hypot(mx, my);
  const b = a * ratio;
  if (!(a > 0) || !(b > 0) || !isFinite(a) || !isFinite(b)) return { length: 0, area: 0, isFull: false };
  const start = Number(entity?.startAngle ?? 0);
  let end = Number(entity?.endAngle ?? Math.PI * 2);
  const twoPi = Math.PI * 2;
  const isFull = Math.abs(end - start) < 1e-6 || Math.abs(Math.abs(end - start) - twoPi) < 1e-3;
  if (isFull) return { length: ellipsePerimeterRamanujan(a, b), area: Math.PI * a * b, isFull: true };
  if (end <= start) end += twoPi;
  return { length: ellipseArcLength(a, b, start, end), area: 0, isFull: false };
}

/** Length of a B-spline sampled with de Boor; falls back to the fit/control polygon length. */
export function approximateSplineLength(entity: any): number {
  const polyLen = (pts: { x: number; y: number }[]) => {
    let s = 0;
    for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return s;
  };
  const fit: { x: number; y: number }[] = Array.isArray(entity?.fitPoints) ? entity.fitPoints : [];
  const ctrl: { x: number; y: number }[] = Array.isArray(entity?.controlPoints) ? entity.controlPoints : [];
  if (fit.length >= 2) return polyLen(fit);
  if (ctrl.length < 2) return 0;
  const p = Number(entity?.degreeOfSplineCurve ?? 3);
  const knots: number[] = Array.isArray(entity?.knotValues) ? entity.knotValues : [];
  const n = ctrl.length;
  if (!(p >= 1) || knots.length !== n + p + 1) return polyLen(ctrl);

  const lo = knots[p];
  const hi = knots[n];
  if (!(hi > lo)) return polyLen(ctrl);
  const evalAt = (u: number) => {
    let k = p;
    while (k < n - 1 && u >= knots[k + 1]) k++;
    const d = ctrl.slice(k - p, k + 1).map((c) => ({ x: c.x, y: c.y }));
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i = k - p + j;
        const denom = knots[i + p - r + 1] - knots[i];
        const alpha = denom === 0 ? 0 : (u - knots[i]) / denom;
        d[j] = { x: (1 - alpha) * d[j - 1].x + alpha * d[j].x, y: (1 - alpha) * d[j - 1].y + alpha * d[j].y };
      }
    }
    return d[p];
  };
  const samples = Math.max(64, n * 24);
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= samples; i++) {
    const u = lo + ((hi - lo) * i) / samples - (i === samples ? 1e-9 * (hi - lo) : 0);
    pts.push(evalAt(u));
  }
  const len = polyLen(pts);
  return isFinite(len) && len > 0 ? len : polyLen(ctrl);
}

// ---------------------------------------------------------------------------
// Block instance expansion (nested INSERT + MINSERT arrays)
// ---------------------------------------------------------------------------

const MAX_BLOCK_DEPTH = 6;

function insertMultiplier(entity: any): number {
  const rows = Math.max(1, Math.floor(Number(entity?.rowCount) || 1));
  const cols = Math.max(1, Math.floor(Number(entity?.columnCount) || 1));
  return rows * cols;
}

/**
 * Counts every INSERT instance reachable from model space, expanding nested block
 * definitions (depth limit 6, cycle-safe) and MINSERT rows × columns.
 */
export function expandBlockInstanceCounts(
  topLevelInserts: any[],
  blocks: Record<string, any> | undefined
): { counts: Record<string, number>; nestedExpanded: number; truncated: boolean } {
  const counts: Record<string, number> = {};
  let nestedExpanded = 0;
  let truncated = false;
  const memo = new Map<string, Record<string, number>>();

  const descendants = (blockName: string, stack: string[]): Record<string, number> => {
    if (memo.has(blockName)) return memo.get(blockName)!;
    const out: Record<string, number> = {};
    const def = blocks?.[blockName];
    if (!def || !Array.isArray(def.entities)) return out;
    if (stack.includes(blockName) || stack.length >= MAX_BLOCK_DEPTH) {
      truncated = true;
      return out;
    }
    const nextStack = [...stack, blockName];
    for (const e of def.entities) {
      if (e?.type !== "INSERT" || !e.name) continue;
      const m = insertMultiplier(e);
      out[e.name] = (out[e.name] || 0) + m;
      const sub = descendants(e.name, nextStack);
      for (const [k, v] of Object.entries(sub)) out[k] = (out[k] || 0) + v * m;
    }
    if (nextStack.length === 1) memo.set(blockName, out);
    return out;
  };

  for (const ins of topLevelInserts) {
    if (!ins?.name) continue;
    const m = insertMultiplier(ins);
    counts[ins.name] = (counts[ins.name] || 0) + m;
    const sub = descendants(ins.name, []);
    for (const [k, v] of Object.entries(sub)) {
      counts[k] = (counts[k] || 0) + v * m;
      nestedExpanded += v * m;
    }
  }
  return { counts, nestedExpanded, truncated };
}

export interface DxfUnitInfo {
  code: number;
  name: string;
  toMeters: number; // Multiply raw DXF length by this to get meters
  /** True when $INSUNITS was missing and the unit was guessed from the drawing span. */
  guessed?: boolean;
}

export function detectDxfUnits(parsed: any): DxfUnitInfo {
  const code = Number(parsed?.header?.$INSUNITS ?? 0);
  switch (code) {
    case 1: return { code: 1, name: tr("بوصة (Inches)"), toMeters: 0.0254 };
    case 2: return { code: 2, name: tr("قدم (Feet)"), toMeters: 0.3048 };
    case 4: return { code: 4, name: tr("مليمتر (mm)"), toMeters: 0.001 };
    case 5: return { code: 5, name: tr("سنتيمتر (cm)"), toMeters: 0.01 };
    case 6: return { code: 6, name: tr("متر (m)"), toMeters: 1.0 };
    default: return { code: 0, name: tr("غير محدد (يفترض متر)"), toMeters: 1.0 };
  }
}

/**
 * Bounds of the main body of a drawing. Each entity contributes one anchor point; entities whose anchor is more than
 * 4× the 90th-percentile distance from the median anchor (and at least 1% of the full extent away) are treated as strays.
 * Returns the full bounds unchanged when nothing is far away.
 */
export function mainClusterBounds(
  entities: any[],
  full: { minX: number; minY: number; maxX: number; maxY: number }
): { bounds: { minX: number; minY: number; maxX: number; maxY: number }; stray: number } {
  const anchors: { x: number; y: number; e: any }[] = [];
  for (const e of entities || []) {
    if (e?.inPaperSpace === true) continue;
    const v = e?.vertices?.[0] || e?.position || e?.center || e?.startPoint || (typeof e?.x === "number" ? { x: e.x, y: e.y } : null);
    if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) anchors.push({ x: v.x, y: v.y, e });
  }
  if (anchors.length < 20) return { bounds: full, stray: 0 };
  const med = (a: number[]) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const mx = med(anchors.map((a) => a.x)), my = med(anchors.map((a) => a.y));
  const dist = anchors.map((a) => Math.hypot(a.x - mx, a.y - my));
  const sorted = [...dist].sort((p, q) => p - q);
  const p90 = sorted[Math.floor(0.9 * (sorted.length - 1))];
  const fullSpan = Math.max(full.maxX - full.minX, full.maxY - full.minY);
  const limit = Math.max(4 * p90, 0.01 * fullSpan, 1e-9);
  const keep = anchors.filter((_, i) => dist[i] <= limit);
  const stray = anchors.length - keep.length;
  if (!stray) return { bounds: full, stray: 0 };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const take = (x?: number, y?: number) => {
    if (typeof x === "number" && Number.isFinite(x)) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
    if (typeof y === "number" && Number.isFinite(y)) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
  };
  for (const { e } of keep) {
    if (Array.isArray(e.vertices)) for (const v of e.vertices) take(v?.x, v?.y);
    else {
      take(e.x, e.y); take(e.x1, e.y1); take(e.x2, e.y2);
      if (e.position) take(e.position.x, e.position.y);
      if (e.center) { const r = e.radius || 0; take(e.center.x - r, e.center.y - r); take(e.center.x + r, e.center.y + r); }
    }
  }
  if (!(maxX > minX) || !(maxY > minY)) return { bounds: full, stray: 0 };
  return { bounds: { minX, minY, maxX, maxY }, stray };
}

export interface ParsedDxfResult {
  unitInfo?: DxfUnitInfo;
  skippedPaperSpaceCount?: number;
  deduplicatedHatchCount?: number;
  deduplicatedHatches?: DeduplicatedHatchRecord[];
  layers: DxfLayerInfo[];
  entityCounts: Record<string, number>;
  totalEntities: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  /** Extent of the main body of the drawing (stray far-away objects left out); used for display and span checks. */
  viewBounds?: { minX: number; minY: number; maxX: number; maxY: number };
  /** Objects left out of viewBounds because they sit far away from the rest of the drawing. */
  strayEntityCount?: number;
  parsedData: any;
  summaryText: string;
  detectedBlocks: { name: string; count: number }[];
  textNotes: string[];
  detectedDimensions?: { text?: string; measurement?: number; layer?: string }[];
  closedAreas?: { layer: string; area: number; perimeter: number }[];
  /** Arabic notices about approximations / skipped content (shown to the user before import). */
  warnings?: string[];
  /** Largest drawing extent in raw DXF units (used to help the user confirm the unit). */
  drawingSpan?: number;
  /** Layers that are frozen / switched off in the file (their entities are excluded unless includeHiddenLayers). */
  hiddenLayers?: HiddenLayerRecord[];
  hiddenLayersIncluded?: boolean;
  /** Exact duplicate geometry (same layer, identical coordinates) that was counted once. */
  duplicates?: DuplicateRecord[];
  /** Closed shapes nested inside / overlapping other shapes on the same layer. */
  overlaps?: { layer: string; nested: number; duplicates: number }[];
  /** True when the file header had no $INSUNITS (unit missing). */
  insunitsMissing?: boolean;
  /** Samples of text/layer names that look like a wrong-encoding read (U+FFFD or Latin-1 mojibake). */
  encodingSuspects?: string[];
}

export interface HiddenLayerRecord {
  name: string;
  entityCount: number;
  reason: string;
}

export interface DuplicateRecord {
  layer: string;
  kind: string;
  /** Number of redundant copies that were dropped. */
  count: number;
}

export interface AnalyzeOptions {
  /** Keep entities of frozen / off layers (default false: they are excluded). */
  includeHiddenLayers?: boolean;
}

const q6 = (n: number) => Math.round((Number(n) || 0) * 1e6);
const ptKey = (v: any) => `${q6(v?.x)},${q6(v?.y)}`;

/** Canonical key for exact-duplicate detection (null = entity type not de-duplicated). */
function exactGeometryKey(entity: any, type: string): string | null {
  switch (type) {
    case "LINE": {
      const a = ptKey(entity.vertices?.[0] ?? { x: entity.x1, y: entity.y1 });
      const b = ptKey(entity.vertices?.[1] ?? { x: entity.x2, y: entity.y2 });
      return a < b ? `${a}>${b}` : `${b}>${a}`;
    }
    case "LWPOLYLINE":
    case "POLYLINE": {
      const vs: any[] = entity.vertices || [];
      if (vs.length < 2) return null;
      const hasBulge = vs.some((v) => Math.abs(Number(v?.bulge) || 0) > 1e-9);
      const fwd = vs.map((v) => ptKey(v) + (hasBulge ? `b${q6(v?.bulge)}` : "")).join(";");
      const rev = hasBulge ? fwd : vs.map(ptKey).reverse().join(";");
      return `${fwd < rev ? fwd : rev}|${entity.shape || ((entity.flags || 0) & 1) ? "C" : "O"}`;
    }
    case "CIRCLE":
      return `${ptKey(entity.center)}r${q6(entity.radius)}`;
    case "ARC":
      return `${ptKey(entity.center)}r${q6(entity.radius)}a${q6(entity.startAngle)}-${q6(entity.endAngle)}`;
    case "INSERT":
      return `${entity.name}@${ptKey(entity.position ?? { x: entity.x, y: entity.y })}#${entity.rowCount || 1}x${entity.columnCount || 1}s${q6(entity.xScale ?? 1)},${q6(entity.yScale ?? 1)}r${q6(entity.rotation)}`;
    default:
      return null;
  }
}

const MOJIBAKE_RE = /\uFFFD|[ØÙ][\u0080-\u00BF]|Ã[\u0080-\u00BF]/;

export function parseDxfContent(dxfString: string): ParsedDxfResult {
  const parser = new DxfParser();
  let parsed: any;
  try {
    parsed = parser.parseSync(dxfString);
  } catch (err: any) {
    console.error("Failed to parse DXF:", err);
    throw new Error(tr("تعذر قراءة ملف DXF: ") + (err?.message || tr("تنسيق غير صالح")));
  }
  // Arabic typed with keyboard-mapped CAD fonts (sosa.shx…): the styles are not read here, so it is recognised by
  // the text itself.
  fixArabicCadTexts(parsed);
  return analyzeParsedDxfObject(parsed);
}

/**
 * Core DXF entity analyzer operating on a parsed DXF object (separated for direct integration testing).
 */
export function analyzeParsedDxfObject(parsed: any, options: AnalyzeOptions = {}): ParsedDxfResult {
  const includeHiddenLayers = options.includeHiddenLayers === true;
  const cleanLayer = (n: any) => decodeCadCodes(String(n ?? "0")).trim() || "0";
  const hiddenInfo = new Map<string, HiddenLayerRecord>();
  const duplicateMap = new Map<string, DuplicateRecord>();
  const seenGeometry = new Set<string>();

  const unitInfo = detectDxfUnits(parsed);
  const layersMap: Record<string, DxfLayerInfo> = {};
  const entityCounts: Record<string, number> = {};
  const topLevelInserts: any[] = [];
  const textNotes: string[] = [];
  const detectedDimensions: { text?: string; measurement?: number; layer?: string }[] = [];
  const closedAreas: { layer: string; area: number; perimeter: number }[] = [];
  const segsByLayer: Record<string, Seg[]> = {};
  const pushSeg = (layer: string, x1: number, y1: number, x2: number, y2: number) => {
    const arr = (segsByLayer[layer] ||= []);
    if (arr.length < 2500 && [x1, y1, x2, y2].every(Number.isFinite)) arr.push([x1, y1, x2, y2]);
  };

  // Register layers from tables
  if (parsed.tables && parsed.tables.layer && parsed.tables.layer.layers) {
    for (const [rawName, layerData] of Object.entries(parsed.tables.layer.layers) as any) {
      const name = cleanLayer(rawName);
      const colorNum = Number(layerData?.colorIndex ?? layerData?.color);
      const frozen = layerData?.frozen === true;
      const off = layerData?.visible === false || (Number.isFinite(colorNum) && colorNum < 0 && layerData?.visible !== true);
      if (frozen || off) {
        hiddenInfo.set(name, { name, entityCount: 0, reason: frozen ? tr("مجمّدة (Frozen)") : tr("مطفأة (Off)") });
      }
      layersMap[name] = {
        name,
        color: typeof layerData.color === "number" ? getCadColorHex(Math.abs(layerData.color)) : "#38bdf8",
        entityCount: 0,
        visible: !(frozen || off),
        lineLength: 0,
        areaSum: 0,
        closedPolylinesCount: 0,
      };
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const updateBounds = (x?: number, y?: number) => {
    if (typeof x === "number" && !isNaN(x) && isFinite(x)) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    if (typeof y === "number" && !isNaN(y) && isFinite(y)) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  };

  const entities = parsed.entities || [];
  let skippedPaperSpaceCount = 0;
  let deduplicatedHatchCount = 0;
  let splineCount = 0;
  const deduplicatedHatches: DeduplicatedHatchRecord[] = [];
  const polylineFootprintsByLayer: Record<string, PolylineFootprint[]> = {};
  const pendingHatches: { layer: string; paths: any[] }[] = [];
  for (const entity of entities) {
    // Exclude Paper Space / Layout entities so title blocks & viewports do not duplicate Model Space quantities
    if (entity.inPaperSpace === true) {
      skippedPaperSpaceCount++;
      continue;
    }
    const type = entity.type || "UNKNOWN";
    const layerName = cleanLayer(entity.layer);

    const hidden = hiddenInfo.get(layerName);
    if (hidden) {
      hidden.entityCount++;
      if (!includeHiddenLayers) continue;
    }

    // Exact duplicate geometry (same layer, identical coordinates): count once only.
    const geoKey = exactGeometryKey(entity, type);
    if (geoKey !== null) {
      const full = `${layerName}|${type}|${geoKey}`;
      if (seenGeometry.has(full)) {
        const dk = `${layerName}|${type}`;
        const rec = duplicateMap.get(dk) || { layer: layerName, kind: type, count: 0 };
        rec.count++;
        duplicateMap.set(dk, rec);
        continue;
      }
      seenGeometry.add(full);
    }

    entityCounts[type] = (entityCounts[type] || 0) + 1;
    if (!layersMap[layerName]) {
      layersMap[layerName] = {
        name: layerName,
        color: "#38bdf8",
        entityCount: 0,
        visible: true,
        lineLength: 0,
        areaSum: 0,
        closedPolylinesCount: 0,
      };
    }
    layersMap[layerName].entityCount++;

    // Calculate linear length for LINE
    if (type === "LINE") {
      const x1 = entity.vertices?.[0]?.x ?? entity.x1 ?? 0;
      const y1 = entity.vertices?.[0]?.y ?? entity.y1 ?? 0;
      const x2 = entity.vertices?.[1]?.x ?? entity.x2 ?? 0;
      const y2 = entity.vertices?.[1]?.y ?? entity.y2 ?? 0;
      const segLength = Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
      if (isFinite(segLength)) {
        layersMap[layerName].lineLength = (layersMap[layerName].lineLength || 0) + segLength;
        pushSeg(layerName, x1, y1, x2, y2);
      }
    }

    // Calculate length and area for POLYLINE and LWPOLYLINE (with Bulge arc support)
    if (type === "LWPOLYLINE" || type === "POLYLINE") {
      const rawVertices: PolylineVertex[] = entity.vertices || [];
      const firstVertex = rawVertices[0];
      const lastVertex = rawVertices[rawVertices.length - 1];
      const repeatsFirst = Boolean(
        rawVertices.length > 2 &&
          firstVertex &&
          lastVertex &&
          Math.abs(firstVertex.x - lastVertex.x) < 0.001 &&
          Math.abs(firstVertex.y - lastVertex.y) < 0.001
      );
      const isClosed = Boolean(
        entity.shape || entity.closed || ((entity.flags || 0) & 1) || repeatsFirst
      );
      const cleanVertices = repeatsFirst ? rawVertices.slice(0, -1) : rawVertices;
      const { length: polyLength, area: calcArea } = computePolylineGeometry(cleanVertices, isClosed);

      if (isClosed && cleanVertices.length >= 2 && calcArea > 0.01) {
        layersMap[layerName].areaSum = (layersMap[layerName].areaSum || 0) + calcArea;
        layersMap[layerName].closedPolylinesCount = (layersMap[layerName].closedPolylinesCount || 0) + 1;
        layersMap[layerName].closedPerimeterSum = (layersMap[layerName].closedPerimeterSum || 0) + polyLength;
        closedAreas.push({ layer: layerName, area: calcArea, perimeter: polyLength });
        if (!polylineFootprintsByLayer[layerName]) polylineFootprintsByLayer[layerName] = [];
        polylineFootprintsByLayer[layerName].push({
          area: calcArea,
          bbox: computeVerticesBBox(cleanVertices),
        });
      }

      // Closed outlines are area boundaries, not independent linear work items.
      if (isFinite(polyLength) && !isClosed) {
        layersMap[layerName].lineLength = (layersMap[layerName].lineLength || 0) + polyLength;
        for (let k = 0; k + 1 < cleanVertices.length; k++) pushSeg(layerName, cleanVertices[k].x, cleanVertices[k].y, cleanVertices[k + 1].x, cleanVertices[k + 1].y);
      }
    }

    // Defer HATCH area evaluation until after all LWPOLYLINEs are scanned (prevents double counting)
    if (type === "HATCH") {
      pendingHatches.push({ layer: layerName, paths: entity.boundaryPaths || entity.boundaries || [] });
      for (const path of entity.boundaryPaths || entity.boundaries || []) {
        for (const v of path?.vertices || []) updateBounds(v?.x, v?.y);
        for (const e of path?.edges || []) {
          updateBounds(e?.start?.x, e?.start?.y);
          updateBounds(e?.end?.x, e?.end?.y);
          if (e?.center && typeof e.radius === "number") {
            updateBounds(e.center.x - e.radius, e.center.y - e.radius);
            updateBounds(e.center.x + e.radius, e.center.y + e.radius);
          }
        }
      }
    }


    // Calculate area & circumference for CIRCLE (e.g. circular columns, manholes)
    if (type === "CIRCLE" && typeof entity.radius === "number" && entity.radius > 0) {
      const r = entity.radius;
      const cArea = Math.PI * r * r;
      const cPerim = 2 * Math.PI * r;
      if (isFinite(cArea) && cArea > 0.001) {
        layersMap[layerName].areaSum = (layersMap[layerName].areaSum || 0) + cArea;
        layersMap[layerName].closedPolylinesCount = (layersMap[layerName].closedPolylinesCount || 0) + 1;
        layersMap[layerName].closedPerimeterSum = (layersMap[layerName].closedPerimeterSum || 0) + cPerim;
        closedAreas.push({ layer: layerName, area: cArea, perimeter: cPerim });
      }
    }

    // ELLIPSE: full ellipse = closed area (Ramanujan perimeter); partial = arc length
    if (type === "ELLIPSE") {
      const geo = computeEllipseGeometry(entity);
      if (geo.isFull && geo.area > 0.001) {
        layersMap[layerName].areaSum = (layersMap[layerName].areaSum || 0) + geo.area;
        layersMap[layerName].closedPolylinesCount = (layersMap[layerName].closedPolylinesCount || 0) + 1;
        layersMap[layerName].closedPerimeterSum = (layersMap[layerName].closedPerimeterSum || 0) + geo.length;
        closedAreas.push({ layer: layerName, area: geo.area, perimeter: geo.length });
      } else if (geo.length > 0) {
        layersMap[layerName].lineLength = (layersMap[layerName].lineLength || 0) + geo.length;
      }
    }

    // SPLINE: approximate length (de Boor sampling / fit-point polygon)
    if (type === "SPLINE") {
      const splineLen = approximateSplineLength(entity);
      if (isFinite(splineLen) && splineLen > 0) {
        layersMap[layerName].lineLength = (layersMap[layerName].lineLength || 0) + splineLen;
        splineCount++;
      }
      for (const cp of entity.controlPoints || entity.fitPoints || []) updateBounds(cp?.x, cp?.y);
    }

    // Calculate arc length for ARC (e.g. curved walls, pipes)
    if (type === "ARC" && typeof entity.radius === "number" && entity.radius > 0) {
      const startA = Number(entity.startAngle || 0);
      const endA = Number(entity.endAngle || 0);
      let delta = endA - startA;
      if (delta <= 0) delta += Math.PI * 2;
      // Handle degrees vs radians (dxf-parser returns radians, safeguard if > 2*PI)
      const rad = delta > Math.PI * 2 + 0.01 ? (delta * Math.PI) / 180 : delta;
      const arcLen = entity.radius * rad;
      if (isFinite(arcLen) && arcLen > 0) {
        layersMap[layerName].lineLength = (layersMap[layerName].lineLength || 0) + arcLen;
      }
    }

    // Check Dimensions
    if (type === "DIMENSION") {
      const measurement = entity.actualMeasurement || entity.measurement;
      const text = entity.text || "";
      detectedDimensions.push({
        text,
        measurement: typeof measurement === "number" ? measurement : undefined,
        layer: layerName,
      });
    }

    // Check block insertions
    if (type === "INSERT" && entity.name) {
      topLevelInserts.push(entity);
    }

    // Check text (clean MTEXT formatting & support large drawings up to 2500 notes)
    if ((type === "TEXT" || type === "MTEXT") && (entity.text || entity.string)) {
      const cleaned = cleanDxfText(String(entity.text || entity.string || ""));
      if (textNotes.length < 2500 && cleaned) {
        textNotes.push(cleaned);
      }
    }

    // Compute bounding box
    if (entity.vertices && Array.isArray(entity.vertices)) {
      for (const v of entity.vertices) {
        updateBounds(v.x, v.y);
      }
    } else {
      updateBounds(entity.x, entity.y);
      updateBounds(entity.x1, entity.y1);
      updateBounds(entity.x2, entity.y2);
      if (entity.center) {
        const r = entity.radius || 0;
        updateBounds(entity.center.x - r, entity.center.y - r);
        updateBounds(entity.center.x + r, entity.center.y + r);
      }
    }
  }

  // Evaluate HATCH entities with hole subtraction and spatial+area deduplication against closed LWPOLYLINEs
  for (let hIdx = 0; hIdx < pendingHatches.length; hIdx++) {
    const h = pendingHatches[hIdx];
    const { netArea, outerPerimeter, holeCount, outerBBox } = computeHatchNetArea(h.paths);
    if (netArea <= 0.01) continue;
    const existingPolys = polylineFootprintsByLayer[h.layer] || [];
    const dupMatch = findHatchSpatialDuplicateMatch(netArea, outerBBox, existingPolys);
    if (dupMatch.isDuplicate) {
      deduplicatedHatchCount++;
      const diffPct = Number(((dupMatch.areaDiffRatio || 0) * 100).toFixed(2));
      const iouPct = Number(((dupMatch.iou || 0) * 100).toFixed(1));
      deduplicatedHatches.push({
        id: `dedup-hatch-${hIdx}-${h.layer}`,
        layer: h.layer,
        netAreaRaw: netArea,
        outerPerimeterRaw: outerPerimeter,
        holeCount,
        matchedPolylineAreaRaw: dupMatch.matchedPolylineArea || netArea,
        areaDiffPercent: diffPct,
        bboxIoU: iouPct,
        reason: tr("تطابق مع حدود LWPOLYLINE مغلقة على نفس الطبقة (فرق المساحة {0}%، تداخل مكاني {1}%)", [diffPct, iouPct]),
      });
      continue;
    }
    if (!layersMap[h.layer]) {
      layersMap[h.layer] = {
        name: h.layer,
        color: "#38bdf8",
        entityCount: 1,
        visible: true,
        lineLength: 0,
        areaSum: 0,
        closedPolylinesCount: 0,
      };
    }
    layersMap[h.layer].areaSum = (layersMap[h.layer].areaSum || 0) + netArea;
    layersMap[h.layer].closedPolylinesCount = (layersMap[h.layer].closedPolylinesCount || 0) + 1;
    closedAreas.push({ layer: h.layer, area: netArea, perimeter: outerPerimeter });
  }

  // Fallback bounds if empty or single point
  if (!isFinite(minX) || !isFinite(maxX) || minX === maxX) {
    minX = 0;
    maxX = 1000;
  }
  if (!isFinite(minY) || !isFinite(maxY) || minY === maxY) {
    minY = 0;
    maxY = 1000;
  }

  // Where the drawing actually is: stray objects far from it (often left at the origin) must not shrink the view to a dot
  // or fake a 100 km span. Quantities still include everything; only framing, span and unit guessing use the main cluster.
  const main = mainClusterBounds(entities, { minX, minY, maxX, maxY });
  const viewBounds = main.bounds;

  // Smart unit inference when $INSUNITS is 0 (Unitless) based on drawing span — and when the stated unit is impossible:
  // simple exporters write "metres" in the header of a drawing drawn in millimetres, so 45 m² became 45,000,000 m².
  // A header is not believed when it makes the drawing wider than 20 km, or wider than 2 km with closed shapes averaging
  // over 5 ha each (a 2–20 km file with normal-sized rooms is many sheets laid side by side, and its unit stays).
  let resolvedUnitInfo = unitInfo;
  const maxSpan = Math.max(Math.abs(viewBounds.maxX - viewBounds.minX), Math.abs(viewBounds.maxY - viewBounds.minY));
  const statedSpanM = maxSpan * (unitInfo.toMeters || 1);
  const closedN = Object.values(layersMap).reduce((n: number, l: any) => n + (l.closedPolylinesCount || 0), 0);
  const meanClosedM2 = closedN ? (Object.values(layersMap).reduce((n: number, l: any) => n + (l.areaSum || 0), 0) / closedN) * (unitInfo.toMeters || 1) ** 2 : 0;
  const headerImplausible = unitInfo.code !== 0 && (statedSpanM > 20000 || (statedSpanM > 2000 && meanClosedM2 > 50000));
  if (unitInfo.code === 0 || headerImplausible) {
    const stated = headerImplausible ? tr("؛ الملف يقول {0} لكن الرسم يصير {1}", [unitInfo.name, statedSpanM >= 1000 ? tr("{0} كم", [(statedSpanM / 1000).toFixed(1)]) : tr("{0} م", [statedSpanM.toFixed(2)])]) : "";
    if (maxSpan >= 5000) {
      resolvedUnitInfo = { code: 4, name: tr("مليمتر (مستنتج من أبعاد اللوحة{0})", [stated]), toMeters: 0.001, guessed: true };
    } else if (maxSpan >= 500) {
      resolvedUnitInfo = { code: 5, name: tr("سنتيمتر (مستنتج من أبعاد اللوحة{0})", [stated]), toMeters: 0.01, guessed: true };
    } else {
      resolvedUnitInfo = { code: 6, name: tr("متر (مستنتج من أبعاد اللوحة{0})", [stated]), toMeters: 1.0, guessed: true };
    }
    if (headerImplausible && resolvedUnitInfo.toMeters === unitInfo.toMeters) resolvedUnitInfo = unitInfo;
  }

  // Double-line walls: how much of each layer's line length has a parallel partner 6–60 cm away.
  const toM = resolvedUnitInfo.toMeters || 1;
  for (const [ln, segs] of Object.entries(segsByLayer)) {
    if (!layersMap[ln] || segs.length < 4) continue;
    const f = pairedLineFraction(segs, 0.06 / toM, 0.6 / toM);
    if (f > 0) layersMap[ln].pairedLineFraction = Number(f.toFixed(3));
  }

  const blockExpansion = expandBlockInstanceCounts(topLevelInserts, parsed.blocks);
  const detectedBlocks = Object.entries(blockExpansion.counts).map(([name, count]) => ({
    name,
    count,
  }));

  // ---- Warnings (Arabic) shown to the user before importing quantities ----
  const warnings: string[] = [];
  if (main.stray > 0) {
    warnings.push(tr("{0} عنصر بعيد جداً عن بقية الرسم (غالباً بقايا عند نقطة الأصل) — أُخفي من العرض. إن كانت تحمل كميات فراجع طبقاتها.", [main.stray]));
  }
  const overlaps: { layer: string; nested: number; duplicates: number }[] = [];
  const drawingSpan = Math.max(Math.abs(viewBounds.maxX - viewBounds.minX), Math.abs(viewBounds.maxY - viewBounds.minY));
  if (resolvedUnitInfo.guessed) {
    warnings.push(
      tr("وحدة الرسم غير محددة داخل الملف وتم تخمينها: {0} (أكبر بُعد في الرسم ≈ {1} وحدة). تأكد من الوحدة الصحيحة قبل الاستخراج وإلا ستكون الكميات خاطئة بعشرة أضعاف أو أكثر.", [resolvedUnitInfo.name, Math.round(drawingSpan).toLocaleString("en-US")])
    );
  }
  for (const [layer, fps] of Object.entries(polylineFootprintsByLayer)) {
    if (fps.length < 2) continue;
    if (fps.length > 2000) {
      warnings.push(tr("الطبقة {0}: {1} شكل مغلق — لم يُفحص التداخل بسبب كثرة العناصر.", [layer, fps.length]));
      continue;
    }
    let nested = 0;
    let duplicates = 0;
    const eps = 1e-6;
    for (let i = 0; i < fps.length; i++) {
      for (let j = 0; j < fps.length; j++) {
        if (i === j) continue;
        const A = fps[i];
        const B = fps[j];
        const contains =
          A.bbox.minX <= B.bbox.minX + eps && A.bbox.minY <= B.bbox.minY + eps &&
          A.bbox.maxX >= B.bbox.maxX - eps && A.bbox.maxY >= B.bbox.maxY - eps;
        if (!contains) continue;
        if (Math.abs(A.area - B.area) / Math.max(A.area, B.area) < 0.01) {
          if (i < j) duplicates++;
        } else if (B.area < A.area) {
          nested++;
        }
      }
    }
    if (nested > 0 || duplicates > 0) {
      overlaps.push({ layer, nested, duplicates });
      warnings.push(
        tr("الطبقة {0}: {1}{2}{3} — قد تتكرر المساحة في الإجمالي، راجع الطبقة.", [layer, nested > 0 ? tr("{0} شكل مغلق داخل شكل آخر", [nested]) : "", nested > 0 && duplicates > 0 ? tr(" و") : "", duplicates > 0 ? tr("{0} شكل مكرر", [duplicates]) : ""])
      );
    }
  }
  if (splineCount > 0) {
    warnings.push(tr("تم حساب أطوال {0} منحنى SPLINE بالتقريب العددي (قد يختلف الطول الفعلي قليلاً).", [splineCount]));
  }
  const UNSUPPORTED_GEOMETRY = ["3DFACE", "3DSOLID", "SOLID", "REGION", "IMAGE", "MLINE", "WIPEOUT", "LEADER", "MESH", "SURFACE", "BODY", "TRACE", "RAY", "XLINE"];
  for (const t of UNSUPPORTED_GEOMETRY) {
    if (entityCounts[t]) warnings.push(tr("تم تجاهل {0} كيان من نوع {1} (غير مدعوم في الحساب).", [entityCounts[t], t]));
  }
  if (blockExpansion.nestedExpanded > 0) {
    warnings.push(tr("تم احتساب {0} بلوك متداخل داخل تعريفات بلوكات أخرى (مع ضرب صفوف/أعمدة MINSERT).", [blockExpansion.nestedExpanded]));
  }
  if (blockExpansion.truncated) {
    warnings.push(tr("تم إيقاف توسعة البلوكات المتداخلة عند 6 مستويات أو عند اكتشاف دورة (بلوك يحتوي نفسه)."));
  }

  const hiddenLayers = [...hiddenInfo.values()].filter((h) => h.entityCount > 0);
  if (hiddenLayers.length > 0) {
    const names = hiddenLayers.map((h) => tr("{0} ({1}، {2} عنصر)", [h.name, h.reason, h.entityCount])).join(tr("، "));
    warnings.push(
      includeHiddenLayers
        ? tr("تم تضمين طبقات مجمّدة/مطفأة حسب اختيارك: {0}.", [names])
        : tr("تم استبعاد طبقات مجمّدة/مطفأة في الملف: {0}. فعّل «تضمين الطبقات المخفية» إن كانت مطلوبة.", [names])
    );
  }
  const duplicates = [...duplicateMap.values()];
  if (duplicates.length > 0) {
    const total = duplicates.reduce((s, d) => s + d.count, 0);
    warnings.push(
      tr("تم حذف {0} عنصر مكرر تماماً (نفس الإحداثيات على نفس الطبقة) حتى لا تُحسب الكمية مرتين: ", [total]) +
        duplicates.map((d) => `${d.layer} — ${d.kind} ×${d.count}`).join(tr("، ")) + "."
    );
  }
  const encodingSuspects: string[] = [];
  for (const cand of [...Object.keys(layersMap), ...textNotes, ...Object.keys(parsed.blocks || {})]) {
    if (MOJIBAKE_RE.test(cand)) {
      encodingSuspects.push(cand.slice(0, 40));
      if (encodingSuspects.length >= 5) break;
    }
  }
  if (encodingSuspects.length > 0) {
    warnings.push(tr("نصوص أو أسماء طبقات تبدو مقروءة بترميز خاطئ (رموز غريبة). أعد حفظ الملف بصيغة DXF بترميز UTF-8 أو ASCII."));
  }

  const layersList = Object.values(layersMap);

  const summaryText = tr("ملف أوتوكاد DXF: إجمالي {0} عنصر هندسي عبر {1} طبقة. تم رصد {2} نوع بلوك تكرار و {3} مسطح مغلق.", [entities.length, layersList.length, detectedBlocks.length, closedAreas.length]);

  return {
    unitInfo: resolvedUnitInfo,
    skippedPaperSpaceCount,
    deduplicatedHatchCount,
    deduplicatedHatches,
    layers: layersList,
    entityCounts,
    totalEntities: entities.length,
    bounds: { minX, minY, maxX, maxY },
    viewBounds,
    strayEntityCount: main.stray,
    parsedData: parsed,
    summaryText,
    detectedBlocks,
    textNotes,
    detectedDimensions,
    closedAreas,
    warnings,
    drawingSpan,
    hiddenLayers,
    hiddenLayersIncluded: includeHiddenLayers,
    duplicates,
    overlaps,
    insunitsMissing: unitInfo.code === 0,
    encodingSuspects,
  };
}

/**
 * Automatically convert CAD entities into structured Engineering Takeoff Items:
 * - Linear Dimensions (Walls, Beams, Pipes, Boundaries in م.ط)
 * - Areas (Floors, Rooms, Slabs, Waterproofing in م²)
 * - Volumes (Concrete slabs/footings: Area × depth in م³)
 * - Counts (Columns, Doors, Windows, Plumbing/Electrical fixtures in عدد)
 */
export function extractEngineeringQuantitiesFromDxf(
  parsedDxf: ParsedDxfResult,
  options: {
    defaultWallHeight?: number; // e.g. 3.0 m
    defaultFootingDepth?: number; // e.g. 0.6 m
    defaultSlabThickness?: number; // e.g. 0.16 m (roof slab)
    defaultFloorSlabThickness?: number; // e.g. 0.15 m (SOG / خرسانة الأرضية)
    defaultBlindingThickness?: number; // e.g. 0.10 m (صبة النظافة)
    unitScaleFactor?: number; // 1 if drawing in meters, 0.001 if in mm
    /** User rules (layer/block pattern -> category / kind); they win over built-in token matching. */
    layerRules?: LayerRule[];
    /** 2 when walls are drawn as two parallel lines (halves masonry line lengths). */
    wallLineDivisor?: 1 | 2;
    /** Add the perimeter of closed polylines on wall / beam / mida layers to their linear length. */
    includeClosedPerimeter?: boolean;
  } = {}
): ExtractedCadQuantity[] {
  const {
    defaultWallHeight = 0,
    defaultFootingDepth = 0,
    defaultSlabThickness = 0,
    defaultFloorSlabThickness = 0,
    defaultBlindingThickness = 0,
    unitScaleFactor,
    layerRules,
    wallLineDivisor,
    includeClosedPerimeter = false,
  } = options;

  const effectiveScale = typeof unitScaleFactor === "number" && unitScaleFactor > 0 ? unitScaleFactor : (parsedDxf.unitInfo?.toMeters ?? 1);
  const results: ExtractedCadQuantity[] = [];
  // Every quantity says which drawing unit it was converted from, so a wrong unit is visible on the line itself.
  const unitNote = tr(" (وحدة الرسم: {0}، الطول × {1}، المساحة × {2}²)", [typeof unitScaleFactor === "number" && unitScaleFactor > 0 ? tr("معامل {0} م", [unitScaleFactor]) : parsedDxf.unitInfo?.name || tr("متر"), effectiveScale, effectiveScale]);

  // Read only explicit thickness annotations from CAD text. Do not infer missing
  // dimensions from drawing appearance or use generic construction defaults.
  const annotationText = (parsedDxf.textNotes || []).join(" ").toUpperCase();
  const findThicknessM = (pattern: RegExp): number => {
    const match = annotationText.match(pattern);
    if (!match) return 0;
    const value = Number(match[1]);
    if (!Number.isFinite(value) || value <= 0 || !match[2]) return 0;
    const unit = match[2].toUpperCase();
    if (unit === "MM") return value / 1000;
    if (unit === "CM") return value / 100;
    return value;
  };
  const annotatedSlabThickness = findThicknessM(/(?:ROOF\s+)?SLAB\s*(?:THK|THICKNESS)\s*[=:]?\s*([0-9]+(?:\.[0-9]+)?)\s*(MM|CM|M)?/i);
  const annotatedFloorSlabThickness = findThicknessM(/(?:SOG|GROUND\s*SLAB|FLOOR\s*(?:SLAB|CONC(?:RETE)?))\s*(?:THK|THICKNESS)?\s*[=:]?\s*([0-9]+(?:\.[0-9]+)?)\s*(MM|CM|M)/i);
  const annotatedBlindingThickness = findThicknessM(/(?:BLINDING|LEAN\s*CONC(?:RETE)?|PC)\s*(?:THK|THICKNESS)?\s*[=:]?\s*([0-9]+(?:\.[0-9]+)?)\s*(MM|CM|M)/i);
  const annotatedFootingDepth = findThicknessM(/FOOTING\s*(?:THK|THICKNESS|DEPTH)\s*[=:]?\s*([0-9]+(?:\.[0-9]+)?)\s*(MM|CM|M)?/i);
  const slabDepthM = defaultSlabThickness > 0 ? defaultSlabThickness : annotatedSlabThickness;
  const floorSlabDepthM = defaultFloorSlabThickness > 0 ? defaultFloorSlabThickness : annotatedFloorSlabThickness;
  const blindingDepthM = defaultBlindingThickness > 0 ? defaultBlindingThickness : annotatedBlindingThickness;
  const footingDepthM = defaultFootingDepth > 0 ? defaultFootingDepth : annotatedFootingDepth;

  // 1. Process Blocks (Counts / أعداد وبلوكات)
  // Drawings often hold hundreds of anonymous / annotation / symbol blocks. Only blocks we can
  // classify (or that the user ruled on) are listed and pre-selected; unknown ones are capped
  // and left unselected so an export never fills up with "بلوك أوتوكاد" lines.
  const NOISE_BLOCK = /^(\*|\$|A\$C|_)|(^|[_\-\s|])(DIM|ARROW|TICK|HATCH|XREF|NORTH|TITLE|FRAME|BORDER|LEGEND|REV|SECTION|ELEV|GRID|AXIS|BUBBLE|TAG|SYMBOL|LOGO|STAMP)([_\-\s|0-9]|$)|\|/i;
  let unknownListed = 0;
  const unknownCap = 12;
  [...parsedDxf.detectedBlocks].sort((a, b) => b.count - a.count).forEach((block, idx) => {
    const blockRule = matchLayerRule(block.name, layerRules);
    if (blockRule?.kind === "ignore") return;
    if (!blockRule && NOISE_BLOCK.test(block.name.trim())) return;
    const blockUpper = block.name.trim().toUpperCase();
    const token = blockUpper.replace(/[\s-]+/g, "_");
    let category: TradeCategory = "أعمال متنوعة أخرى";
    let desc = tr("بلوك أوتوكاد ({0})؛ التصنيف يحتاج مراجعة", [block.name]);

    // Strictly separate Steel I-Beam columns from Reinforced Concrete columns
    if (
      /^(SC[0-9]{0,2}|ST_?COL|STEEL_?COL|H_?COL|H_?BEAM|HBEAM|IPE|HEB|HEA|UPN)(_|$|[0-9])/.test(token) ||
      /(عمود.*حديد|عمود.*ايبيم|عمود.*أيبيم|ايبيم|أيبيم|ستيل)/.test(blockUpper)
    ) {
      category = "أعمال الهياكل المعدنية والهناجر";
      desc = tr("عمود هيكل معدني (أيبيم) نموذج ({0}) — مفصول عن الأعمدة الخرسانية؛ الارتفاع ووزن المتر يؤخذ من الجدول", [block.name]);
    } else if (
      /^(BP|BASE_?PLATE|ANCHOR|BOLT|AB)(_|$|[0-9])/.test(token) ||
      /(بيس.*بليت|جاويط|مسمار.*تثبيت)/.test(blockUpper)
    ) {
      category = "أعمال الهياكل المعدنية والهناجر";
      desc = tr("بيس بليت / جاويط تثبيت هيكل معدني نموذج ({0})", [block.name]);
    } else if (
      /^(RS|ROLL|SHUTTER|HANGAR_?DOOR)(_|$|[0-9])/.test(token) ||
      /(رول.*شتر|باب.*هنجر|باب.*مستودع)/.test(blockUpper)
    ) {
      category = "أعمال الأبواب والشبابيك والألمنيوم";
      desc = tr("باب رول شتر / باب مستودع نموذج ({0})", [block.name]);
    } else if (/^(RC_?COL|COL(UMN)?(_|$)|C[0-9]{1,2}$)|عمود/.test(token)) {
      category = "أعمال خرسانية مسلحة وعادية";
      desc = tr("عمود خرساني مسلح نموذج ({0}) — مفصول عن عمدان الأيبيم؛ القطاع والارتفاع يؤخذان من الجدول", [block.name]);
    } else if (/^(DOOR(_|$)|D[0-9]{1,2}$)|باب/.test(token)) {
      category = "أعمال الأبواب والشبابيك والألمنيوم";
      desc = tr("باب معماري نموذج ({0})؛ المقاس يؤخذ من الجدول أو الأبعاد", [block.name]);
    } else if (/^(WIN(DOW)?(_|$)|W[0-9]{1,2}$)|شباك/.test(token)) {
      category = "أعمال الأبواب والشبابيك والألمنيوم";
      desc = tr("شباك معماري نموذج ({0})؛ المقاس يؤخذ من الجدول أو الأبعاد", [block.name]);
    } else if (/^(LIGHT|LAMP|SWITCH|SOCKET)(_|$)|إنارة/.test(token)) {
      category = "أعمال التمديدات الكهربائية والإنارة";
      desc = tr("عنصر كهربائي نموذج ({0})؛ النوع يحتاج مطابقة الرمز", [block.name]);
    } else if (/^(MH|MANHOLE|VALVE)(_|$)|غرفة|صحي/.test(token)) {
      category = "أعمال التغذية والصرف الصحي";
      desc = tr("عنصر صحي/غرفة تفتيش نموذج ({0})؛ المقاسات غير مستنتجة من الاسم", [block.name]);
    }

    if (blockRule?.category) {
      category = blockRule.category as TradeCategory;
      desc = tr("بلوك أوتوكاد ({0}) — تصنيف حسب قاعدتك ({1})", [block.name, blockRule.match]);
    }

    const recognized = Boolean(blockRule) || category !== "أعمال متنوعة أخرى";
    if (!recognized) {
      if (unknownListed >= unknownCap) return;
      unknownListed++;
    }
    results.push({
      id: `cad-count-${idx}`,
      type: "count",
      layer: "BLOCK_INSERTS",
      name: block.name,
      value: block.count,
      unit: "عدد",
      formula: tr("تكرار البلوك في المخطط = {0} عدد", [block.count]),
      count: block.count,
      suggestedCategory: category,
      entityCount: block.count,
      description: desc,
      selected: recognized,
    });
  });

  // 2. Process Layer Areas (المساحات والمسطحات ومكعبات الخرسانة)
  const CONCRETE: TradeCategory = "أعمال خرسانية مسلحة وعادية";
  const STEEL_WORKS: TradeCategory = "أعمال الهياكل المعدنية والهناجر";
  parsedDxf.layers.forEach((layer, idx) => {
    const rule = matchLayerRule(layer.name, layerRules);
    if (rule?.kind === "ignore") return;
    if (!rule && isIgnoredLayer(layer.name)) return;
    if (rule?.kind === "linear" || rule?.kind === "count") return;
    const area = (layer.areaSum || 0) * (effectiveScale ** 2);
    if (area > 0.5) {
      const norm = normalizeLayerName(layer.name);
      const has = (...words: string[]) => layerHasAny(norm, words);
      let category: TradeCategory | string = "أعمال الأرضيات والرخام والبورسلين";
      let desc = tr("مسطح ومساحة طبقة ({0})", [layer.name]);
      let isVolumeCandidate = false;
      let depth = 0;

      if (rule && rule.category) {
        category = rule.category;
        desc = tr("مسطح طبقة ({0}) — تصنيف حسب قاعدتك ({1})", [layer.name, rule.match]);
      } else if (has("SHINKO", "PANEL", "SANDWICH", "CLAD*", "SHEETING", "SHEET", "شينكو", "شنكو", "بانل", "ساندوتش", "صاج")) {
        category = "أعمال الساندوتش بانل والكلادينج";
        desc = tr("توريد وتركيب شينكو / ساندوتش بانل مسطح طبقة ({0})", [layer.name]);
      } else if (has("EXCAV*", "BACKFILL", "حفر", "ردم")) {
        category = "أعمال الحفر والردم والأساسات";
        desc = tr("مسطح حفر / ردم للأساسات ({0})", [layer.name]);
      } else if (has("BLIND*", "LEAN", "PC", "نظافة", "نظافه", "خرسانة عادية")) {
        category = CONCRETE;
        desc = tr("خرسانة نظافة (صبة عادية) أسفل القواعد ({0})؛ السمك غير محدد، لا يمكن حساب حجم الخرسانة", [layer.name]);
        isVolumeCandidate = true;
        depth = blindingDepthM;
      } else if (
        has("SOG", "SLAB_ON_GRADE", "GROUND_SLAB", "FLOOR_SLAB", "FLOOR_CONC*", "صبة أرضية", "صبة ارضية", "خرسانة أرضية", "خرسانة ارضية", "أرضية خرسانية")
      ) {
        category = CONCRETE;
        desc = tr("خرسانة الأرضية (Slab on Grade) بطبقة ({0})؛ السمك غير محدد، لا يمكن حساب حجم الخرسانة", [layer.name]);
        isVolumeCandidate = true;
        depth = floorSlabDepthM;
      } else if (has("STEEL_COL*", "ST_COL*", "H_COL*", "IPE_COL*", "عمدان حديد", "أعمدة حديد")) {
        category = STEEL_WORKS;
        desc = tr("مواقع عمدان الهيكل المعدني (أيبيم) بطبقة ({0})", [layer.name]);
      } else if (has("BASE_PLATE", "BASEPLATE", "BP#", "ANCHOR*", "بيس بليت")) {
        category = STEEL_WORKS;
        desc = tr("بيس بليت / جاويط تثبيت هيكل معدني بطبقة ({0})", [layer.name]);
      } else if (has("NECK", "PEDESTAL", "رقاب")) {
        category = CONCRETE;
        desc = tr("رقاب أعمدة خرسانية ({0})", [layer.name]);
      } else if (has("SLAB", "ROOF", "بلاطة", "سقف")) {
        category = CONCRETE;
        desc = tr("مسطح بلاطة سقف ({0})؛ السمك غير محدد، لا يمكن حساب حجم الخرسانة", [layer.name]);
        isVolumeCandidate = true;
        depth = slabDepthM;
      } else if (has("FOOT*", "FOUND*", "FND", "BASE", "قاعدة", "قواعد")) {
        category = CONCRETE;
        desc = tr("مسطح قواعد/أساسات ({0})؛ العمق غير محدد، لا يمكن حساب حجم الخرسانة", [layer.name]);
        isVolumeCandidate = true;
        depth = footingDepthM;
      } else if (has("INSUL*", "WATERPROOF*", "WATER_PROOF*", "DAMP*", "MEMBRANE", "عزل")) {
        category = "أعمال العزل المائي والحراري";
        desc = tr("عزل مائي وحراري مسطح طبقة ({0})", [layer.name]);
      } else if (has("FINISH*", "TILE*", "ROOM", "FLOORING", "أرضيات", "بلاط")) {
        category = "أعمال الأرضيات والرخام والبورسلين";
        desc = tr("أرضيات وتشطيبات مسطحات الغرف ({0})", [layer.name]);
      }

      // Nothing recognised this layer. Don't call it "floors" (that put wall/column outlines into the
      // marble section): skip plan areas of wall/column layers (they are counted by length / number
      // elsewhere) and leave any other unknown layer unticked under "other" for the user to decide.
      const DEFAULT_CAT = "أعمال الأرضيات والرخام والبورسلين";
      const unrecognised = !rule && category === DEFAULT_CAT && (desc.startsWith("مسطح ومساحة طبقة") || (isEn() && desc.startsWith("Layer surface area")));
      if (unrecognised) {
        if (has("WALL*", ...COLUMN_WORDS, "جدار", "جدران", "حائط", "عمود", "اعمدة", "أعمدة", "عمدان")) return;
        category = "أعمال متنوعة أخرى";
      }

      // If it's a structural element with thickness, generate both Volume and Area
      if (rule?.kind !== "area" && isVolumeCandidate && depth > 0) {
        const volume = area * depth;
        results.push({
          id: `cad-vol-${idx}`,
          type: "volume",
          layer: layer.name,
          name: tr("{0} (حجم خرسانة)", [layer.name]),
          value: Number(volume.toFixed(2)),
          unit: "م³",
          formula: tr("المساحة ({0} م²) × السُمك ({1} م) = {2} م³", [area.toFixed(2), depth.toFixed(2), volume.toFixed(2)]),
          count: layer.closedPolylinesCount || 1,
          height: depth,
          length: Number(Math.sqrt(area).toFixed(2)),
          width: Number(Math.sqrt(area).toFixed(2)),
          suggestedCategory: category,
          entityCount: layer.entityCount,
          description: desc.replace(isEn() ? /؛ (السمك|العمق) غير محدد، لا يمكن حساب حجم الخرسانة|; (thickness|depth) not set, the concrete volume cannot be calculated/ : /؛ (السمك|العمق) غير محدد، لا يمكن حساب حجم الخرسانة/, (_m, w, w2) => tr("؛ {0} {1} م (من إدخالك أو من ملاحظة اللوحة)", [w ?? w2, depth])),
          selected: true,
        });
      } else {
        results.push({
          id: `cad-area-${idx}`,
          type: "area",
          layer: layer.name,
          name: tr("{0} (مسطح)", [layer.name]),
          value: Number(area.toFixed(2)),
          unit: "م²",
          formula: tr("مجموع مساحات الأشكال المغلقة في الطبقة = {0} م²{1}", [area.toFixed(2), unitNote]),
          count: layer.closedPolylinesCount || 1,
          length: Number(Math.sqrt(area).toFixed(2)),
          width: Number(Math.sqrt(area).toFixed(2)),
          suggestedCategory: category,
          entityCount: layer.entityCount,
          description: desc,
          selected: !unrecognised,
        });
      }
    }
  });

  // 2a. Columns / footings drawn as closed shapes: also report their number (عدد)
  parsedDxf.layers.forEach((layer, idx) => {
    const rule = matchLayerRule(layer.name, layerRules);
    if (rule) return;
    if (isIgnoredLayer(layer.name)) return;
    const n = layer.closedPolylinesCount || 0;
    if (n < 2) return;
    const norm = normalizeLayerName(layer.name);
    const isCol = layerHasAny(norm, [...COLUMN_WORDS, tr("عمود"), tr("اعمدة"), tr("أعمدة"), tr("عمدان")]);
    const isFoot = layerHasAny(norm, ["FOOT*", "FOUND*", "FND", "قاعدة", "قواعد"]);
    if (!isCol && !isFoot) return;
    results.push({
      id: `cad-autocount-${idx}`,
      type: "count",
      layer: layer.name,
      name: tr("{0} (عدد)", [layer.name]),
      value: n,
      unit: "عدد",
      formula: tr("عدد الأشكال المغلقة في الطبقة = {0}", [n]),
      count: n,
      suggestedCategory: "أعمال خرسانية مسلحة وعادية",
      entityCount: layer.entityCount,
      description: isCol ? tr("عدد الأعمدة ({0})", [layer.name]) : tr("عدد القواعد ({0})", [layer.name]),
      selected: true,
    });
  });

  // 2b. Layers forced to "count" by a user rule: number of closed shapes (or entities)
  parsedDxf.layers.forEach((layer, idx) => {
    const rule = matchLayerRule(layer.name, layerRules);
    if (!rule || rule.kind !== "count") return;
    const n = layer.closedPolylinesCount || layer.entityCount || 0;
    if (n <= 0) return;
    results.push({
      id: `cad-layercount-${idx}`,
      type: "count",
      layer: layer.name,
      name: tr("{0} (عدد)", [layer.name]),
      value: n,
      unit: "عدد",
      formula: tr("عدد العناصر المغلقة في الطبقة = {0}", [n]),
      count: n,
      suggestedCategory: rule.category || "أعمال متنوعة أخرى",
      entityCount: layer.entityCount,
      description: tr("عدد عناصر طبقة ({0}) — حسب قاعدتك ({1})", [layer.name, rule.match]),
      selected: true,
    });
  });

  // 3. Process Linear Dimensions & Lengths (الأطوال والمسافات الخطية)
  parsedDxf.layers.forEach((layer, idx) => {
    const rule = matchLayerRule(layer.name, layerRules);
    if (rule?.kind === "ignore") return;
    if (!rule && isIgnoredLayer(layer.name)) return;
    if (rule?.kind === "area" || rule?.kind === "count") return;

    const norm = normalizeLayerName(layer.name);
    const has = (...words: string[]) => layerHasAny(norm, words);
    let category: TradeCategory | string = "أعمال متنوعة أخرى";
    let desc = tr("طول مسار عناصر طبقة ({0})", [layer.name]);
    let isWall = false;
    let acceptsClosedPerimeter = false;

    if (rule && rule.category) {
      category = rule.category;
      desc = tr("طول مسار طبقة ({0}) — تصنيف حسب قاعدتك ({1})", [layer.name, rule.match]);
      isWall = /مباني|بلوك/.test(rule.category);
    } else if (has("WALL", "BRICK*", "BLOCK", "CMU", "MASONRY", "مباني", "بلوك", "طابوق", "جدران", "جدار")) {
      isWall = true;
      acceptsClosedPerimeter = true;
      category = "أعمال المباني والبلوك";
    } else if (has("REBAR*", "REINF*", "تسليح")) {
      category = "أعمال حديد التسليح";
      desc = tr("أطوال أسياخ حديد التسليح ({0})", [layer.name]);
    } else if (has("TUBE*", "SHS#", "RHS#", "PURLIN*", "GIRT*", "تيوب", "مدادات")) {
      category = STEEL_WORKS;
      desc = tr("أطوال التيوبات / المدادات المعدنية ({0})", [layer.name]);
    } else if (
      has("STEEL", "IPE#", "HEB#", "HEA#", "UPN#", "RAFTER*", "TRUSS*", "HANGAR*", "هنجر", "هيكل", "أبيام", "ابيام")
    ) {
      category = STEEL_WORKS;
      desc = tr("أطوال الأبيام والهياكل المعدنية للمستودع ({0})", [layer.name]);
    } else if (
      has("MIDA*", "GROUND_BEAM*", "GRADE_BEAM*", "TIE_BEAM*", "GB#", "TB#", "ميدة", "ميدات", "ميده")
    ) {
      acceptsClosedPerimeter = true;
      category = CONCRETE;
      desc = tr("أطوال الميدات الخرسانية الأرضية ({0})", [layer.name]);
    } else if (has("BEAM*", "DROP_BEAM", "كمرات", "كمرة")) {
      acceptsClosedPerimeter = true;
      category = CONCRETE;
      desc = tr("أطوال الكمرات الساقطة والرابطة ({0})", [layer.name]);
    } else if (has("PIPE*", "DRAIN*", "SEWER*", "SEWAGE", "WATER_SUPPLY", "PLUMB*", "SANITARY", "مواسير")) {
      category = "أعمال التغذية والصرف الصحي";
      desc = tr("أطوال خطوط ومسارات التمديدات والمواسير ({0})", [layer.name]);
    } else if (has("CABLE*", "CONDUIT*", "كهرباء")) {
      category = "أعمال التمديدات الكهربائية والإنارة";
      desc = tr("أطوال مواسير ومسارات التمديدات الكهربائية ({0})", [layer.name]);
    }

    // An explicit choice wins; otherwise detect walls drawn as two parallel lines from the geometry itself.
    const autoDouble = isWall && wallLineDivisor === undefined && (layer.pairedLineFraction || 0) >= 0.8;
    const divisor = isWall && (wallLineDivisor === 2 || autoDouble) ? 2 : 1;
    const openLen = (layer.lineLength || 0) * effectiveScale;
    const closedLen =
      (includeClosedPerimeter && (acceptsClosedPerimeter || rule)) ||
      (!rule && acceptsClosedPerimeter && (layer.lineLength || 0) <= 0)
        ? (layer.closedPerimeterSum || 0) * effectiveScale
        : 0;
    const rawLen = (openLen + closedLen) / divisor;
    if (rawLen <= 1.0) return;

    const divisorNote = divisor === 2 ? (autoDouble ? tr(" ÷ 2 (اكتُشف أن الجدران مرسومة بخطين متوازيين)") : tr(" ÷ 2 (جدران بخطين متوازيين)")) : "";
    const closedNote = closedLen > 0 ? tr(" (شاملة محيط الأشكال المغلقة {0} م)", [closedLen.toFixed(2)]) : "";

    if (isWall) {
      desc = defaultWallHeight > 0
        ? tr("أطوال الجدران والطابوق/البلوك بطبقة ({0}) بارتفاع {1} م", [layer.name, defaultWallHeight])
        : tr("أطوال الجدران والطابوق/البلوك بطبقة ({0})؛ الارتفاع غير محدد", [layer.name]);
      if (defaultWallHeight > 0) {
        const wallArea = rawLen * defaultWallHeight;
        results.push({
          id: `cad-wall-area-${idx}`,
          type: "area",
          layer: layer.name,
          name: tr("{0} (مسطح جدران وطابوق)", [layer.name]),
          value: Number(wallArea.toFixed(2)),
          unit: "م²",
          formula: tr("الطول الكلي ({0} م.ط{1}) × الارتفاع ({2} م) = {3} م²", [rawLen.toFixed(2), divisorNote, defaultWallHeight, wallArea.toFixed(2)]),
          count: 1,
          length: Number(rawLen.toFixed(2)),
          height: defaultWallHeight,
          suggestedCategory: "أعمال المباني والبلوك",
          entityCount: layer.entityCount,
          description: desc,
          selected: true,
        });
      }
    }

    results.push({
      id: `cad-linear-${idx}`,
      type: "linear",
      layer: layer.name,
      name: tr("{0} (طول خطي)", [layer.name]),
      value: Number(rawLen.toFixed(2)),
      unit: "م.ط",
      formula: tr("إجمالي الأطوال الخطية لخطوط وبولي لاين الطبقة{0}{1} = {2} م.ط{3}", [divisorNote, closedNote, rawLen.toFixed(2), unitNote]),
      count: 1,
      length: Number(rawLen.toFixed(2)),
      suggestedCategory: category,
      entityCount: layer.entityCount,
      description: desc,
      // A layer nothing recognised (no rule, no known trade word) is offered but not ticked,
      // so one drawing with 300 layers cannot flood the table with 300 lines.
      selected: !((desc.startsWith("طول مسار عناصر طبقة") || (isEn() && desc.startsWith("Path length of layer elements"))) && !rule),
    });
  });

  return results;
}

// ---------------------------------------------------------------------------
// Extraction audit — makes wrong / doubtful results LOUD instead of silent
// ---------------------------------------------------------------------------

export type ExtractOptions = NonNullable<Parameters<typeof extractEngineeringQuantitiesFromDxf>[1]>;

export interface AuditOptions extends ExtractOptions {
  /** The user explicitly confirmed the drawing unit. When omitted, passing unitScaleFactor counts as confirmation. */
  unitConfirmed?: boolean;
  includeHiddenLayers?: boolean;
}

export interface AuditCheck {
  /** Stable machine id, e.g. "unit_guessed", "area_exceeds_bbox". */
  id: string;
  /** info = FYI only, warn = review needed, error = result is probably wrong. */
  level: "info" | "warn" | "error";
  message: string;
  detail?: string;
}

export interface UnclassifiedLayer {
  layer: string;
  entityCount: number;
  areaM2: number;
  lengthM: number;
}

export interface ExtractionAudit {
  level: "ok" | "warn" | "error";
  confidence: "high" | "medium" | "low";
  /** Share (0-100) of measured area/length that sits on layers the app could classify. */
  coveragePct: number;
  unclassified: UnclassifiedLayer[];
  checks: AuditCheck[];
}

/** One-line Arabic summary, e.g. "ثقة متوسطة — 2 تحذير". */
export function summarizeAudit(a: ExtractionAudit): string {
  const conf = a.confidence === "high" ? tr("عالية") : a.confidence === "medium" ? tr("متوسطة") : tr("منخفضة");
  const warns = a.checks.filter((c) => c.level === "warn").length;
  const errs = a.checks.filter((c) => c.level === "error").length;
  const parts: string[] = [];
  if (errs) parts.push(tr("{0} خطأ", [errs]));
  if (warns) parts.push(tr("{0} تحذير", [warns]));
  return tr("ثقة {0}{1} — تغطية {2}%", [conf, parts.length ? " — " + parts.join(tr("، ")) : "", Math.round(a.coveragePct)]);
}

export function auditExtraction(
  parsed: ParsedDxfResult,
  extracted: ExtractedCadQuantity[],
  options: AuditOptions = {}
): ExtractionAudit {
  const checks: AuditCheck[] = [];
  const add = (id: string, level: AuditCheck["level"], message: string, detail?: string) =>
    checks.push({ id, level, message, detail });

  const scale =
    typeof options.unitScaleFactor === "number" && options.unitScaleFactor > 0
      ? options.unitScaleFactor
      : parsed.unitInfo?.toMeters ?? 1;
  const unitConfirmed =
    typeof options.unitConfirmed === "boolean"
      ? options.unitConfirmed
      : typeof options.unitScaleFactor === "number" && options.unitScaleFactor > 0;
  const rules = options.layerRules;
  const b = parsed.bounds;
  const span = parsed.drawingSpan ?? Math.max(Math.abs(b.maxX - b.minX), Math.abs(b.maxY - b.minY));

  // --- units ---
  if (parsed.unitInfo?.guessed && !unitConfirmed) {
    add("unit_guessed", "warn", tr("وحدة الرسم مُخمَّنة ({0}) ولم تُؤكَّد. خطأ الوحدة يضرب الكميات بعشرة أو ألف.", [parsed.unitInfo.name]));
  }
  if (parsed.insunitsMissing) {
    add("insunits_missing", "info", tr("الملف لا يحدد وحدة الرسم ($INSUNITS غير موجود)."));
  }
  const spanM = span * scale;
  const explicitUnit = !parsed.unitInfo?.guessed && !parsed.insunitsMissing;
  if (explicitUnit && spanM > 2000 && spanM <= 20000) {
    // A unit written in the file plus a few-km extent is usually many sheets laid side by side, not a wrong unit.
    add(
      "implausible_span",
      "warn",
      tr("الرسم يمتد ≈ {0} م — غالباً عدة لوحات متجاورة في ملف واحد. الكميات تجمع كل اللوحات معاً؛ راجع كل طبقة قبل الاعتماد.", [spanM.toFixed(0)])
    );
  } else if (!(spanM >= 1) || spanM > 2000) {
    add(
      "implausible_span",
      "error",
      tr("أكبر بُعد في الرسم ≈ {0} م بعد تحويل الوحدة — غير معقول لمشروع إنشائي؛ غالباً الوحدة خاطئة.", [spanM >= 1000 ? spanM.toFixed(0) : spanM.toFixed(2)])
    );
  }

  // --- geometry sanity ---
  const bboxArea = Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY);
  const bigLayers = parsed.layers.filter((l) => (l.areaSum || 0) > 1.5 * bboxArea && bboxArea > 0);
  if (bigLayers.length > 0) {
    add(
      "area_exceeds_bbox",
      "error",
      tr("مساحة أشكال مغلقة على طبقة تتجاوز 1.5× مساحة حدود الرسم — يعني تكراراً أو أشكالاً متراكبة أو خطأ في الوحدة."),
      bigLayers.map((l) => l.name).join(tr("، "))
    );
  }
  if (parsed.overlaps && parsed.overlaps.length > 0) {
    add(
      "nested_overlap",
      "warn",
      tr("أشكال مغلقة متداخلة أو متقاربة جداً على نفس الطبقة قد تُحسب مساحتها مرتين."),
      parsed.overlaps.map((o) => tr("{0} (داخلي {1}، مكرر {2})", [o.layer, o.nested, o.duplicates])).join(tr("، "))
    );
  }

  // --- excluded content ---
  if (parsed.hiddenLayers && parsed.hiddenLayers.length > 0) {
    add(
      "hidden_layers",
      "warn",
      parsed.hiddenLayersIncluded
        ? tr("تم تضمين طبقات مجمّدة/مطفأة بناءً على اختيارك.")
        : tr("تم استبعاد طبقات مجمّدة/مطفأة — تأكد أنها فعلاً غير مطلوبة."),
      parsed.hiddenLayers.map((h) => `${h.name} (${h.entityCount})`).join(tr("، "))
    );
  }
  if (parsed.duplicates && parsed.duplicates.length > 0) {
    const total = parsed.duplicates.reduce((s, d) => s + d.count, 0);
    add(
      "duplicates_removed",
      "warn",
      tr("حُذف {0} عنصر مكرر تماماً (احتُسب مرة واحدة).", [total]),
      parsed.duplicates.map((d) => `${d.layer}/${d.kind}×${d.count}`).join(tr("، "))
    );
  }
  if ((parsed.skippedPaperSpaceCount || 0) > 0) {
    add("paper_space_skipped", "info", tr("تم تجاهل {0} عنصر من فراغ الورقة (Paper Space).", [parsed.skippedPaperSpaceCount]));
  }
  if (parsed.encodingSuspects && parsed.encodingSuspects.length > 0) {
    add(
      "text_encoding",
      "error",
      tr("نصوص/أسماء طبقات مقروءة بترميز خاطئ — التصنيف حسب الاسم لن يعمل. أعد حفظ الملف DXF بترميز UTF-8 أو ASCII."),
      parsed.encodingSuspects.join(" | ")
    );
  }

  // --- missing inputs ---
  const noThickness = extracted.filter((e) => e.type === "area" && (isEn() ? /(السمك|العمق) غير محدد|(thickness|depth) not set/ : /(السمك|العمق) غير محدد/).test(e.description || ""));
  if (noThickness.length > 0) {
    add(
      "missing_thickness",
      "warn",
      tr("طبقات خرسانية (بلاطة/قواعد/نظافة/أرضية) لها مساحة بلا سُمك — لن يظهر حجم الخرسانة (م³)."),
      noThickness.map((e) => e.layer).join(tr("، "))
    );
  }
  const noHeight = extracted.filter((e) => e.type === "linear" && (isEn() ? /الارتفاع غير محدد|height not set/ : /الارتفاع غير محدد/).test(e.description || ""));
  if (noHeight.length > 0) {
    add(
      "wall_no_height",
      "warn",
      tr("طبقات جدران بلا ارتفاع — لن تُحسب مساحة المباني/اللياسة (م²)."),
      noHeight.map((e) => e.layer).join(tr("، "))
    );
  }

  // --- classification coverage ---
  const FALLBACK = isEn() ? /^(مسطح ومساحة طبقة|طول مسار عناصر طبقة|Layer surface area|Path length of layer elements)/ : /^(مسطح ومساحة طبقة|طول مسار عناصر طبقة)/;
  const unclassSet = new Set<string>();
  for (const e of extracted) {
    if ((e.type === "area" || e.type === "linear") && FALLBACK.test(e.description || "")) unclassSet.add(e.layer);
  }
  let totalArea = 0, totalLen = 0, unArea = 0, unLen = 0;
  const unclassified: UnclassifiedLayer[] = [];
  for (const l of parsed.layers) {
    const rule = matchLayerRule(l.name, rules);
    if (rule?.kind === "ignore" || (!rule && isIgnoredLayer(l.name))) continue;
    const a = (l.areaSum || 0) * scale * scale;
    const len = (l.lineLength || 0) * scale;
    totalArea += a;
    totalLen += len;
    if (unclassSet.has(l.name) && !rule) {
      unArea += a;
      unLen += len;
      unclassified.push({ layer: l.name, entityCount: l.entityCount, areaM2: Number(a.toFixed(2)), lengthM: Number(len.toFixed(2)) });
    }
  }
  unclassified.sort((x, y) => y.areaM2 + y.lengthM - (x.areaM2 + x.lengthM));
  const shares: number[] = [];
  if (totalArea > 0) shares.push(1 - unArea / totalArea);
  if (totalLen > 0) shares.push(1 - unLen / totalLen);
  const coveragePct = shares.length ? (shares.reduce((s, v) => s + v, 0) / shares.length) * 100 : 100;
  const bigUnclassified = unclassified.filter(
    (u) => (totalArea > 0 && u.areaM2 / totalArea > 0.05) || (totalLen > 0 && u.lengthM / totalLen > 0.05)
  );
  if (bigUnclassified.length > 0) {
    add(
      "unclassified_large",
      "warn",
      tr("طبقات غير مصنّفة تحمل أكثر من 5% من إجمالي المساحة/الطول — صنّفها بقاعدة طبقة قبل الاعتماد."),
      bigUnclassified.map((u) => u.layer).join(tr("، "))
    );
  }
  if (extracted.length === 0) {
    add("nothing_extracted", "error", tr("لم تُستخرج أي كمية من هذا الملف — تحقق من الوحدة والطبقات وقواعد التصنيف."));
  }

  const hasErr = checks.some((c) => c.level === "error");
  const hasWarn = checks.some((c) => c.level === "warn");
  return {
    level: hasErr ? "error" : hasWarn ? "warn" : "ok",
    confidence: hasErr ? "low" : hasWarn ? "medium" : "high",
    coveragePct: Number(coveragePct.toFixed(1)),
    unclassified,
    checks,
  };
}

/** Padding (canvas px) that renderDxfToCanvas leaves around the drawing. */
export const DXF_CANVAS_PADDING = 40;

/**
 * Metres per canvas pixel for a DXF drawn by renderDxfToCanvas on a canvas of the given size.
 * Uses the file's own unit ($INSUNITS, or the unit inferred from the drawing span). Returns 0 when unknown.
 */
export function dxfMetersPerCanvasPixel(parsedDxf: ParsedDxfResult | undefined, width: number, height: number): number {
  if (!parsedDxf?.bounds || !parsedDxf.unitInfo || parsedDxf.unitInfo.code === 0) return 0;
  const toM = parsedDxf.unitInfo.toMeters;
  if (!(toM > 0)) return 0;
  const { minX, minY, maxX, maxY } = parsedDxf.viewBounds || parsedDxf.bounds;
  const dxfWidth = maxX - minX || 1;
  const dxfHeight = maxY - minY || 1;
  const scale = Math.min((width - DXF_CANVAS_PADDING * 2) / dxfWidth, (height - DXF_CANVAS_PADDING * 2) / dxfHeight);
  if (!(scale > 0) || !Number.isFinite(scale)) return 0;
  return toM / scale;
}

/** How the drawing sits on screen when it is drawn sharp at the current zoom (a CAD-style viewport). */
export interface DxfViewport {
  /** Stage size the drawing is fitted into (the viewer's 1000 × 700). */
  stageW: number;
  stageH: number;
  /** Screen (CSS px) = pan + (stageOffset + stage px) × zoom. */
  zoom: number;
  panX: number;
  panY: number;
  stageOx: number;
  stageOy: number;
  /** Device pixels per CSS pixel. */
  dpr: number;
  /** View turned by this many quarter turns clockwise: screen = pan + zoom × R(stageOffset + stage px). */
  rot?: number;
}

export interface DxfRenderOptions {
  /** Draw sharp into a canvas the size of the screen area, at this zoom and pan. Without it the canvas is the stage. */
  view?: DxfViewport;
  /** Black model space with the file's own colours (as in CAD programs) instead of paper with darkened colours. */
  dark?: boolean;
}

const blockPrimCache = new WeakMap<object, Map<string, ReturnType<typeof explodeDxf>>>();
/** Block contents expanded once per file and set of hidden layers: redrawing on every pan must not redo it. */
function blockPrims(parsedDxf: ParsedDxfResult, inserts: any[], hidden: Set<string>) {
  const key = [...hidden].sort().join("\u0001");
  const root = (parsedDxf.parsedData || parsedDxf) as object;
  let m = blockPrimCache.get(root);
  if (!m) { m = new Map(); blockPrimCache.set(root, m); }
  let out = m.get(key);
  if (!out) {
    out = explodeDxf({ entities: inserts, blocks: parsedDxf.parsedData?.blocks }, hidden);
    if (m.size > 8) m.clear();
    m.set(key, out);
  }
  return out;
}

export function renderDxfToCanvas(
  canvas: HTMLCanvasElement,
  parsedDxf: ParsedDxfResult,
  layerVisibility: Record<string, boolean> = {},
  highlightedLayer?: string,
  opts: DxfRenderOptions = {}
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const view = opts.view;
  const dark = !!opts.dark;
  // CAD text starts at its insertion point and runs right. A canvas inside the Arabic (RTL) page would otherwise end
  // each text at that point, shifting every label to the left of where the drawing puts it.
  ctx.direction = "ltr";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // The fit is always computed on the stage; a viewport only changes where the stage lands on screen.
  const width = view ? view.stageW : canvas.width;
  const height = view ? view.stageH : canvas.height;
  const zoom = view ? view.zoom : 1;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = dark ? DXF_DARK_BG : "#ffffff"; // paper: line colours are darkened to read on it
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let vis = { x0: 0, y0: 0, x1: width, y1: height };
  if (view) {
    const q = (((view.rot || 0) % 4) + 4) % 4;
    const cos = [1, 0, -1, 0][q], sin = [0, 1, 0, -1][q];
    const k = view.dpr * view.zoom;
    // R(stageOffset) then scale and pan
    const ox = view.stageOx * cos - view.stageOy * sin, oy = view.stageOx * sin + view.stageOy * cos;
    ctx.setTransform(k * cos, k * sin, -k * sin, k * cos, view.dpr * (view.panX + ox * view.zoom), view.dpr * (view.panY + oy * view.zoom));
    // Screen box in stage units (the four screen corners mapped back), to skip texts that are off screen.
    const cw = canvas.width / view.dpr, ch = canvas.height / view.dpr;
    const back = (sx: number, sy: number) => {
      const vx = (sx - view.panX) / view.zoom, vy = (sy - view.panY) / view.zoom;
      return { x: vx * cos + vy * sin - view.stageOx, y: -vx * sin + vy * cos - view.stageOy };
    };
    const c = [back(0, 0), back(cw, 0), back(0, ch), back(cw, ch)];
    vis = { x0: Math.min(...c.map((p) => p.x)), y0: Math.min(...c.map((p) => p.y)), x1: Math.max(...c.map((p) => p.x)), y1: Math.max(...c.map((p) => p.y)) };
  }

  const { minX, minY, maxX, maxY } = parsedDxf.viewBounds || parsedDxf.bounds;
  const dxfWidth = maxX - minX || 1;
  const dxfHeight = maxY - minY || 1;

  const padding = DXF_CANVAS_PADDING;
  const drawWidth = width - padding * 2;
  const drawHeight = height - padding * 2;

  const scale = Math.min(drawWidth / dxfWidth, drawHeight / dxfHeight);
  const offsetX = padding + (drawWidth - dxfWidth * scale) / 2;
  const offsetY = padding + (drawHeight - dxfHeight * scale) / 2;

  // Transform coordinates (AutoCAD Y is upwards, Canvas Y is downwards)
  const tx = (x: number) => offsetX + (x - minX) * scale;
  const ty = (y: number) => height - (offsetY + (y - minY) * scale);
  /** A line width in screen pixels, whatever the zoom. */
  const lw = (px: number) => px / zoom;

  const colourMap = new Map<string, string>();
  const colourOf = (layer: string) => {
    let c = colourMap.get(layer);
    if (!c) { c = getLayerColor(layer, parsedDxf.layers, dark); colourMap.set(layer, c); }
    return c;
  };
  const hlColour = dark ? "#5eead4" : "#0b8a7e";

  const allEntities = (parsedDxf.parsedData?.entities || []).filter(
    (e: any) => e.inPaperSpace !== true
  );
  const hlTarget = highlightedLayer ? highlightedLayer.trim().toUpperCase() : "";

  let textBudget = 1500; // hard cap so a text-heavy sheet can never freeze or blacken the canvas
  const drawEntity = (entity: any, isHighlighted: boolean) => {
    const layer = entity.layer || "0";
    if (layerVisibility[layer] === false) return;

    ctx.save();
    if (hlTarget) {
      ctx.globalAlpha = isHighlighted ? 1.0 : 0.2;
      ctx.lineWidth = lw(isHighlighted ? 3.2 : 1.0);
      ctx.strokeStyle = isHighlighted ? hlColour : colourOf(layer);
      ctx.fillStyle = isHighlighted ? "rgba(20, 184, 166, 0.28)" : ctx.strokeStyle;
    } else {
      ctx.globalAlpha = 1.0;
      ctx.lineWidth = lw(view ? 1 : 1.2);
      ctx.strokeStyle = colourOf(layer);
      ctx.fillStyle = ctx.strokeStyle;
    }

    const type = entity.type;

    if (type === "LINE") {
      ctx.beginPath();
      ctx.moveTo(tx(entity.vertices?.[0]?.x ?? entity.x1 ?? 0), ty(entity.vertices?.[0]?.y ?? entity.y1 ?? 0));
      ctx.lineTo(tx(entity.vertices?.[1]?.x ?? entity.x2 ?? 0), ty(entity.vertices?.[1]?.y ?? entity.y2 ?? 0));
      ctx.stroke();
    } else if (type === "LWPOLYLINE" || type === "POLYLINE") {
      const vertices = entity.vertices || [];
      if (vertices.length > 1) {
        ctx.beginPath();
        ctx.moveTo(tx(vertices[0].x), ty(vertices[0].y));
        for (let i = 1; i < vertices.length; i++) {
          ctx.lineTo(tx(vertices[i].x), ty(vertices[i].y));
        }
        const closed = Boolean(entity.shape || entity.closed || ((entity.flags || 0) & 1));
        if (closed) {
          ctx.closePath();
          if (isHighlighted) ctx.fill();
        }
        ctx.stroke();
      }
    } else if (type === "HATCH") {
      const paths = entity.boundaryPaths || entity.boundaries || [];
      if (Array.isArray(paths)) {
        for (const p of paths) {
          const pts = p?.polylineVertices || p?.vertices || [];
          if (Array.isArray(pts) && pts.length >= 3) {
            ctx.beginPath();
            ctx.moveTo(tx(pts[0].x), ty(pts[0].y));
            for (let i = 1; i < pts.length; i++) ctx.lineTo(tx(pts[i].x), ty(pts[i].y));
            ctx.closePath();
            if (isHighlighted) ctx.fill();
            ctx.stroke();
          }
        }
      }
    } else if (type === "CIRCLE" && entity.center) {
      const cx = tx(entity.center.x);
      const cy = ty(entity.center.y);
      const r = (entity.radius || 1) * scale;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(lw(1), r), 0, Math.PI * 2);
      if (isHighlighted) ctx.fill();
      ctx.stroke();
    } else if (type === "ARC" && entity.center) {
      const cx = tx(entity.center.x);
      const cy = ty(entity.center.y);
      const r = (entity.radius || 1) * scale;
      const startAngle = -((entity.endAngle || 0) * Math.PI) / 180;
      const endAngle = -((entity.startAngle || 0) * Math.PI) / 180;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(lw(1), r), startAngle, endAngle);
      ctx.stroke();
    } else if (type === "INSERT" && entity.position && isHighlighted) {
      const ix = tx(entity.position.x);
      const iy = ty(entity.position.y);
      ctx.beginPath();
      ctx.arc(ix, iy, lw(8), 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (type === "TEXT" || type === "MTEXT") {
      // dxf-parser puts TEXT at startPoint and MTEXT at position; reading x/y left every label stacked at the origin.
      const pos = entity.startPoint || entity.position || entity.insertionPoint || { x: entity.x || 0, y: entity.y || 0 };
      const worldH = Number(entity.textHeight ?? entity.height ?? 0);
      const px = worldH * scale; // stage units
      const onScreen = px * zoom;
      const sx = tx(pos.x || 0), sy = ty(pos.y || 0);
      const inView = sx > vis.x0 - 200 / zoom && sx < vis.x1 + 20 / zoom && sy > vis.y0 - 20 / zoom && sy < vis.y1 + 200 / zoom;
      // Labels smaller than ~5px on screen are unreadable and only smear the drawing: they appear once zoomed in.
      if (inView && (onScreen >= 5 || (isHighlighted && px > 0))) {
        const raw = String(entity.text ?? entity.string ?? "");
        const label = cleanDxfText(raw).replace(/\s+/g, " ").trim();
        if (label && textBudget-- > 0) {
          const fontPx = view ? Math.max(px, 6 / zoom) : Math.min(48, Math.max(6, px));
          ctx.font = `${fontPx}px sans-serif`;
          ctx.fillStyle = isHighlighted ? hlColour : colourOf(layer);
          const pose = textPose(entity); // mirror flags and the Arabic CAD fonts' right-to-left run
          if (pose.rtl) { ctx.direction = "rtl"; ctx.textAlign = "right"; }
          ctx.translate(sx, sy);
          const rot = pose.rot;
          if (rot) ctx.rotate(-(rot * Math.PI) / 180);
          ctx.fillText(label.slice(0, 80), 0, 0);
        }
      }
    }
    ctx.restore();
  };

  // Block contents (symbols, details) are drawn from their definitions: an INSERT alone was invisible.
  const hidden = new Set(Object.keys(layerVisibility).filter((k) => layerVisibility[k] === false));
  const blockInserts = allEntities.filter((e: any) => e.type === "INSERT");
  if (blockInserts.length) {
    const { prims, texts } = blockPrims(parsedDxf, blockInserts, hidden);
    ctx.save();
    ctx.lineWidth = lw(1.0);
    ctx.globalAlpha = hlTarget && hlTarget !== "BLOCK_INSERTS" ? 0.2 : 1;
    for (const p of prims) {
      if (p.pts.length < 2) continue;
      ctx.strokeStyle = colourOf(p.layer);
      ctx.beginPath();
      ctx.moveTo(tx(p.pts[0].x), ty(p.pts[0].y));
      for (let i = 1; i < p.pts.length; i++) ctx.lineTo(tx(p.pts[i].x), ty(p.pts[i].y));
      if (p.closed) ctx.closePath();
      ctx.stroke();
    }
    // Texts written inside blocks (details, title blocks, schedules), drawn like model-space texts.
    for (const t of texts) {
      const px = t.h * scale;
      if (px * zoom < 5) continue;
      const sx = tx(t.x), sy = ty(t.y);
      if (!(sx > vis.x0 - 200 / zoom && sx < vis.x1 + 20 / zoom && sy > vis.y0 - 20 / zoom && sy < vis.y1 + 200 / zoom)) continue;
      const label = cleanDxfText(t.raw).replace(/\s+/g, " ").trim();
      if (!label || textBudget-- <= 0) continue;
      ctx.save();
      ctx.font = `${view ? Math.max(px, 6 / zoom) : Math.min(48, Math.max(6, px))}px sans-serif`;
      ctx.fillStyle = colourOf(t.layer);
      if (t.rtl) { ctx.direction = "rtl"; ctx.textAlign = "right"; }
      ctx.translate(sx, sy);
      if (t.rot) ctx.rotate(-(t.rot * Math.PI) / 180);
      ctx.fillText(label.slice(0, 80), 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  // Pass 1: draw non-highlighted entities
  for (const entity of allEntities) {
    const layer = (entity.layer || "0").trim().toUpperCase();
    const blockMatch = entity.type === "INSERT" && entity.name && hlTarget === "BLOCK_INSERTS";
    const isMatch = Boolean(hlTarget && (layer === hlTarget || blockMatch));
    if (!isMatch) drawEntity(entity, false);
  }
  // Pass 2: draw highlighted layer entities on top
  if (hlTarget) {
    for (const entity of allEntities) {
      const layer = (entity.layer || "0").trim().toUpperCase();
      const blockMatch = entity.type === "INSERT" && entity.name && hlTarget === "BLOCK_INSERTS";
      const isMatch = layer === hlTarget || blockMatch;
      if (isMatch) drawEntity(entity, true);
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** Model-space background of the dark (CAD) view. */
export const DXF_DARK_BG = "#1c1c1b";

/** A layer's colour: the file's own on the dark model space (black lines turn white), darkened on paper. */
export function getLayerColor(layerName: string, layers: DxfLayerInfo[], dark = false): string {
  const match = layers.find((l) => l.name === layerName);
  const defaultPalettes = ["#38bdf8", "#34d399", "#f59e0b", "#f43f5e", "#a855f7", "#ec4899", "#60a5fa"];
  let raw = match?.color;
  if (!raw) {
    let hash = 0;
    for (let i = 0; i < layerName.length; i++) hash = layerName.charCodeAt(i) + ((hash << 5) - hash);
    raw = defaultPalettes[Math.abs(hash) % defaultPalettes.length];
  }
  return dark ? onDarkColor(raw) : onPaperColor(raw);
}

/** Colours authored for a black screen stay as they are; ones too dark to see on it are lifted (black becomes white). */
function onDarkColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex || "").trim());
  if (!m) return "#e5e7eb";
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum >= 0.3) return `#${m[1]}`;
  if (Math.max(r, g, b) - Math.min(r, g, b) < 30) return "#e5e7eb";
  const k = 0.3 / Math.max(lum, 0.02);
  const c = (v: number) => Math.min(255, Math.round(v * k + 40)).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

// AutoCAD color index (ACI) to standard RGB hex approximation
function getCadColorHex(colorIndex: number): string {
  const aciColors: Record<number, string> = {
    1: "#ef4444", // Red
    2: "#eab308", // Yellow
    3: "#22c55e", // Green
    4: "#06b6d4", // Cyan
    5: "#3b82f6", // Blue
    6: "#d946ef", // Magenta
    7: "#f8fafc", // White/Black
    8: "#64748b", // Gray
    9: "#94a3b8", // Light gray
  };
  return aciColors[colorIndex] || "#38bdf8";
}
