/**
 * The building model (first slice of the «Building Graph»): one picture of the project built from what the app has
 * already read and measured — the sheets and what each is (foundation plan, beam plan, schedule, section …), the grid
 * each sheet is drawn on and which sheets share it, the building's elements (footings, beams, columns, steel members,
 * doors …) with their marks, quantities and source sheets, and where each mark is drawn and where its size is written.
 * It holds no number of its own: every quantity is the sum of takeoff lines, so the assistant answering from it quotes
 * exactly what the bill of quantities holds. It is rebuilt whenever it is asked for (cheap; nothing is stored).
 */
import type { BlueprintSheet, TakeoffItem } from "../types";
import { foldText } from "../utils/assistantContext";
import { t, td } from "../i18n";

export type ElementKind =
  | "blinding" | "footing" | "neck" | "column" | "tieBeam" | "groundBeam" | "beam" | "slab" | "wall"
  | "steelColumn" | "rafter" | "steelSection" | "purlin" | "bracing" | "door" | "window" | "other";

export type SheetKind = "foundation" | "beams" | "columns" | "framing" | "schedule" | "sectionDetail" | "architectural" | "other";

export interface ModelElement {
  kind: ElementKind;
  /** Marks read for it (F1, GB2, IPE220 …), with the count written in the line where the line gives one. */
  marks: { mark: string; count?: number }[];
  /** Totals per unit (م³, طن, م.ط, عدد …). */
  totals: { unit: string; quantity: number }[];
  sheetIds: string[];
  itemIds: string[];
  /** Lines approved by the person / all lines. */
  approved: number;
  /** Drawn length of linear members (beams, rods …) when the lines give it, in metres. */
  length?: number;
}

export interface ModelSheet { id: string; code: string; kind: SheetKind; title?: string; grid?: string; /** The floor level a plan is drawn at (m). */ level?: number; /** The floor its title names («GROUND FLOOR»). */ floorName?: string }

/** A room named on a plan: the name as written and how many times it appears on that plan. */
export interface ModelRoom { name: string; type: RoomType; count: number; sheetId: string; /** Where each copy of the name is written on the sheet (0–1 of the sheet image). */ at?: { x: number; y: number; id?: string }[] }

/** A room's floor area measured by the person in the viewer (an area drawn around it), linked to the room it encloses. */
export interface ModelRoomArea { sheetId: string; name: string; type: RoomType; area: number; pinId: string; /** The outline's length in metres, at the area's own scale. */ perimeter: number; /** Door and window marks written inside or beside the outline (one per copy). */ openings: string[]; /** The room name the area encloses (its text on the sheet). */ tokenId?: string }

/** A door or window type's size in metres: read beside its mark on a drawing, or given by the person. */
export interface OpeningSize { mark: string; w: number; h: number; source: "drawing" | "entered" }

/** «D-6», «W02», «SD 1» → «D6», «W2», «SD1»; null when the text is not a door or window mark. */
export function openingMark(text: string): string | null {
  const m = /^(D|W|SD|WD|DW|GD)[-\s]?0*(\d{1,2})$/i.exec(text.trim());
  return m ? `${m[1].toUpperCase()}${m[2]}` : null;
}

/** «900x2100», «0.90 × 2.10», «90*210» → metres; null when not a plausible opening (0.3–4 m wide, 0.3–3.5 m high). */
export function openingSize(text: string): { w: number; h: number } | null {
  const m = /(\d+(?:[.,]\d+)?)\s*[xX×*]\s*(\d+(?:[.,]\d+)?)/.exec(text);
  if (!m) return null;
  const a = parseFloat(m[1].replace(",", ".")), b = parseFloat(m[2].replace(",", "."));
  // One unit for both numbers, from the larger: 900x2100 mm, 90x210 cm, 0.9x2.1 m.
  const div = Math.max(a, b) >= 300 ? 1000 : Math.max(a, b) >= 30 ? 100 : 1;
  const w = a / div, h = b / div;
  return w >= 0.3 && w <= 4 && h >= 0.3 && h <= 3.5 ? { w: Math.round(w * 1000) / 1000, h: Math.round(h * 1000) / 1000 } : null;
}

/**
 * Opening sizes written on the drawings: a mark with its size in one text («D1 900x2100») or a size written right beside
 * a mark. A mark given two different sizes has none (it is asked, not chosen). Sizes the person gave win.
 */
function openingSizesOf(sheets: BlueprintSheet[], entered: Record<string, { w: number; h: number }> = {}): OpeningSize[] {
  const found = new Map<string, Set<string>>();
  const add = (mark: string, s: { w: number; h: number }) => (found.get(mark) || found.set(mark, new Set()).get(mark)!).add(`${s.w}×${s.h}`);
  for (const sh of sheets) {
    const toks = (sh.visualTokens || []).map((x) => ({ text: x.text.trim(), x: x.x + x.w / 2, y: x.y + x.h / 2 }));
    const sizes = toks.map((x) => ({ ...x, size: /^[\d.,\s]+[xX×*][\d.,\s]+$/.test(x.text) ? openingSize(x.text) : null })).filter((x) => x.size);
    for (const x of toks) {
      const one = /^((?:D|W|SD|WD|DW|GD)[-\s]?\d{1,2})\s*[:(\-–]?\s*(.+)$/i.exec(x.text);
      if (one && openingMark(one[1]) && openingSize(one[2])) { add(openingMark(one[1])!, openingSize(one[2])!); continue; }
      const mark = openingMark(x.text);
      if (!mark) continue;
      const near = sizes.filter((s) => Math.hypot(s.x - x.x, s.y - x.y) < 0.03);
      if (near.length === 1) add(mark, near[0].size!);
    }
  }
  const out: OpeningSize[] = [];
  for (const [mark, set] of found) if (set.size === 1 && !entered[mark]) { const [w, h] = [...set][0].split("×").map(Number); out.push({ mark, w, h, source: "drawing" }); }
  for (const [mark, s] of Object.entries(entered)) if (s && s.w > 0 && s.h > 0) out.push({ mark, w: s.w, h: s.h, source: "entered" });
  return out.sort((a, b) => a.mark.localeCompare(b.mark, "en", { numeric: true }));
}
export type RoomType = "bedroom" | "living" | "majlis" | "dining" | "kitchen" | "bath" | "store" | "laundry" | "maid" | "driver" | "entrance" | "corridor" | "stair" | "office" | "other";

export interface BuildingModel {
  sheets: ModelSheet[];
  /** Grids: the axis names drawn on a group of sheets (one building drawn on several sheets shares one grid). */
  grids: { signature: string; axes: { letters: string[]; numbers: string[] }; sheetIds: string[] }[];
  elements: ModelElement[];
  /** Per mark: the sheets whose lines carry it, and the schedule sheets that write it (where its size comes from). */
  marks: { mark: string; kind: ElementKind; plans: string[]; schedules: string[] }[];
  /** Every level written on the drawings (+0.65, +4.75 …), with the sheets that write it. */
  levels: { value: number; sheetIds: string[] }[];
  /** The floors: levels at least 2.5 m apart (the steps and kerbs near a floor are the same floor), lowest first. */
  floors: { level: number; sheetIds: string[] }[];
  rooms: ModelRoom[];
  /** Rooms whose area was drawn in the viewer; a room named on a plan but not drawn has no area yet. */
  roomAreas: ModelRoomArea[];
  /** Door and window sizes known (from the drawings or given by the person). */
  openingSizes: OpeningSize[];
}

const ROOM_TYPES: { type: RoomType; re: RegExp }[] = [
  { type: "bedroom", re: /bed ?room|\bbed\b|غرفه نوم|نوم/ },
  { type: "majlis", re: /majlis|مجلس/ },
  { type: "living", re: /living|family|sitting|hall\b|صاله|معيشه/ },
  { type: "dining", re: /dining|طعام/ },
  { type: "kitchen", re: /kitchen|pantry|مطبخ/ },
  { type: "bath", re: /toilet|bath|\bw\.?c\b|حمام|دوره مياه|مياه/ },
  { type: "laundry", re: /laundry|غسيل/ },
  { type: "maid", re: /maid|خادمه/ },
  { type: "driver", re: /driver|سائق/ },
  { type: "store", re: /store|storage|مستودع|مخزن/ },
  { type: "entrance", re: /entrance|lobby|مدخل/ },
  { type: "corridor", re: /corridor|passage|ممر/ },
  { type: "stair", re: /stair|درج|سلم/ },
  { type: "office", re: /office|study|مكتب/ },
];
const roomType = (name: string): RoomType | null => { const q = foldText(name); return ROOM_TYPES.find((r) => r.re.test(q))?.type ?? null; };

/** Room names written on a plan: short labels (three words at most) naming a room, not a detail's or a schedule's title. */
function roomsOf(s: BlueprintSheet): ModelRoom[] {
  const counts = new Map<string, { type: RoomType; n: number; at: { x: number; y: number; id?: string }[] }>();
  for (const tok of s.visualTokens || []) {
    const w = tok.text.trim();
    if (!w) continue;
    if (w.split(/\s+/).length > 3 || /schedule|detail|section|holder|counter|accessor|mounting|shall|typ\.|lvl|conc|جدول|تفصيل|قطاع/i.test(w)) continue;
    const type = roomType(w);
    if (!type) continue;
    const name = w.replace(/\s+/g, " ").trim().toUpperCase();
    const cur = counts.get(name) || { type, n: 0, at: [] };
    cur.n++;
    cur.at.push({ x: tok.x + tok.w / 2, y: tok.y + tok.h / 2, id: tok.id });
    counts.set(name, cur);
  }
  const rooms = [...counts].map(([name, v]) => ({ name, type: v.type, count: v.n, sheetId: s.id, at: v.at }));
  // A plan names several rooms; one or two room words on a sheet are a note or a title, not a floor plan.
  return rooms.reduce((n, r) => n + r.count, 0) >= 3 ? rooms : [];
}

const inside = (p: { x: number; y: number }, poly: { x: number; y: number }[]) => {
  let inn = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inn = !inn;
  }
  return inn;
};

/**
 * Room areas drawn in the viewer: each calibrated area measurement on a plan is the room whose name is written inside
 * it (one name inside, or the one the measurement's own label names). An area enclosing several room names that its
 * label does not choose between is left unlinked — it is not split or guessed.
 */
function roomAreasOf(s: BlueprintSheet, rooms: ModelRoom[]): ModelRoomArea[] {
  const out: ModelRoomArea[] = [];
  // Measurements are kept on the viewer's 1000×700 stage; names on the page image, which the stage shows centred at its own
  // proportions (object-fit: contain). Each point is brought to the page image as the viewer does (stageToFrac).
  const v = s.pdfVector;
  const turned = !!v && Math.abs(v.pageRotate || 0) % 180 === 90;
  const aspect = (s as any).renderWidth && (s as any).renderHeight ? (s as any).renderWidth / (s as any).renderHeight
    : v?.pageWidthPt && v.pageHeightPt ? (turned ? v.pageHeightPt / v.pageWidthPt : v.pageWidthPt / v.pageHeightPt) : 1000 / 700;
  const imgW = Math.min(1000, 700 * aspect), imgH = imgW / aspect, ox = (1000 - imgW) / 2, oy = (700 - imgH) / 2;
  const toPage = (p: { x: number; y: number }) => ({ x: (p.x * 1000 - ox) / imgW, y: (p.y * 700 - oy) / imgH });
  for (const p of s.measurementPins || []) {
    if (p.type !== "area" || p.calibrated === false || !(p.calculatedValue > 0) || !/م²|م2|m²|m2/i.test(p.unit || "") || p.points.length < 3) continue;
    const named = roomType(p.label || "");
    const poly = p.points.map(toPage);
    const hitAt = rooms.flatMap((r) => (r.at || []).filter((q) => inside(q, poly)).map((q) => ({ r, q })));
    const hits = hitAt.map((h) => h.r);
    const pickAt = named ? hitAt.filter((h) => h.r.type === named) : hitAt;
    // Exactly one room name inside: two copies of «TOILET» inside one area are two toilets, not one big one.
    const room = pickAt.length === 1 ? pickAt[0].r : null;
    const tokenId = pickAt.length === 1 ? pickAt[0].q.id : undefined;
    // The perimeter at the measurement's own scale: metres per stage pixel = √(area m² ÷ area px²).
    const px = p.points.map((q) => ({ x: q.x * 1000, y: q.y * 700 }));
    let a2 = 0, len = 0;
    for (let i = 0; i < px.length; i++) { const a = px[i], b = px[(i + 1) % px.length]; a2 += a.x * b.y - b.x * a.y; len += Math.hypot(b.x - a.x, b.y - a.y); }
    const mPerPx = Math.abs(a2) > 0 ? Math.sqrt(p.calculatedValue / (Math.abs(a2) / 2)) : 0;
    const perimeter = Math.round(len * mPerPx * 100) / 100;
    // Door and window marks inside the outline or within 0.6 m of it (a tag is drawn beside its opening, on either side
    // of the wall): a door between two measured rooms counts on both rooms' walls, as both faces are finished.
    const openings: string[] = [];
    if (mPerPx > 0) for (const tok of s.visualTokens || []) {
      const mark = openingMark(tok.text);
      if (!mark) continue;
      const q = { x: ox + (tok.x + tok.w / 2) * imgW, y: oy + (tok.y + tok.h / 2) * imgH };
      let d = Infinity;
      for (let i = 0; i < px.length; i++) {
        const a = px[i], b = px[(i + 1) % px.length], vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy;
        const k = l2 ? Math.max(0, Math.min(1, ((q.x - a.x) * vx + (q.y - a.y) * vy) / l2)) : 0;
        d = Math.min(d, Math.hypot(q.x - a.x - k * vx, q.y - a.y - k * vy));
      }
      if (inside(q, px) || d * mPerPx <= 0.6) openings.push(mark);
    }
    if (room) out.push({ sheetId: s.id, name: room.name, type: room.type, area: p.calculatedValue, pinId: p.id, perimeter, openings, tokenId });
    else if (named && !hits.length) out.push({ sheetId: s.id, name: (p.label || "").trim().toUpperCase(), type: named, area: p.calculatedValue, pinId: p.id, perimeter, openings });
  }
  return out;
}

/** The floor a sheet's title names: «GROUND FLOOR PLAN» → «GROUND FLOOR», «مسقط الدور الأول» → «الدور الأول». */
function floorPlanName(s: BlueprintSheet): string | null {
  for (const w of words(s)) {
    const m = /^(.*?\bFLOOR)\s+PLAN\b/i.exec(w) || /^مسقط\s+((?:الدور|الطابق)\s+\S+)/.exec(w);
    if (m && !/DOOR|WINDOW|DETAIL/i.test(w)) return m[1].trim().toUpperCase();
  }
  return null;
}
/** A sheet titled as a section or an elevation (rooms named inside a section are not a floor's rooms). */
const isSectionSheet = (s: BlueprintSheet) => words(s).some((w) => /^(SECTION|[A-Z]+\s+(SIDE\s+)?ELEVATION|ELEVATIONS?)\b|^(قطاع|واجهه|واجهة)/i.test(w));

/** Levels written on a sheet: «+4.75», «-1.50», «±0.00», «EL. +3.20», «F.F.L +0.65». */
function levelsOf(s: BlueprintSheet): number[] {
  const out: number[] = [];
  for (const w of words(s)) {
    const m = /^(?:EL\.?|L\.?|LEVEL|F\.?F\.?L\.?|N\.?G\.?L\.?|T\.?O\.?S\.?)?\s*([+\-±])\s*(\d{1,2}[.,]\d{2,3})$/i.exec(w);
    if (m) { const v = parseFloat(m[2].replace(",", ".")); out.push(m[1] === "-" ? -v : v); }
  }
  return out;
}

const KINDS: { kind: ElementKind; re: RegExp }[] = [
  { kind: "blinding", re: /نظافه|عاديه|blinding|lean concrete|plain concrete/ },
  { kind: "neck", re: /رقاب|رقبه|neck|pedestal/ },
  // «tie beams between the footings» is a tie beam: beams are named before footings.
  { kind: "tieBeam", re: /شدادات|شداد|tie beam|strap/ },
  { kind: "groundBeam", re: /ميدات|ميده|ground beam|grade beam/ },
  { kind: "footing", re: /قواعد|قاعده|اساسات|footing|foundation/ },
  { kind: "steelColumn", re: /عمود (هيكل )?معدني|عمدان|steel column/ },
  { kind: "column", re: /اعمده|عمود|column/ },
  { kind: "beam", re: /كمرات|جسور|كمره|beam/ },
  { kind: "slab", re: /بلاطه|بلاطات|سقف|اسقف|slab|roof deck/ },
  { kind: "wall", re: /جدران|جدار|بلوك|طابوق|مباني|wall|block/ },
  { kind: "bracing", re: /قضبان|تكتيف|rod|bracing/ },
  { kind: "purlin", re: /مدادات|tube|purlin|z ?section|zz\d/ },
  { kind: "rafter", re: /جمالون|rafter/ },
  { kind: "steelSection", re: /\b(ipe|hea|heb|upn|shs|rhs)\s?\d|حديد هيكل|steel/ },
  { kind: "door", re: /ابواب|باب|door/ },
  { kind: "window", re: /شبابيك|شباك|نوافذ|نافذه|window/ },
];

export const kindOfText = (text: string): ElementKind => {
  const q = foldText(text);
  return KINDS.find((k) => k.re.test(q))?.kind || "other";
};

export const KIND_NAME: Record<ElementKind, () => string> = {
  blinding: () => t("خرسانة النظافة"), footing: () => t("القواعد"), neck: () => t("رقاب الأعمدة"), column: () => t("الأعمدة"),
  tieBeam: () => t("الشدادات"), groundBeam: () => t("الميدات"), beam: () => t("الكمرات"), slab: () => t("البلاطات"),
  wall: () => t("الجدران"), steelColumn: () => t("أعمدة الهيكل المعدني"), rafter: () => t("الجمالونات"), steelSection: () => t("الحديد الإنشائي"),
  purlin: () => t("المدادات"), bracing: () => t("التكتيف"), door: () => t("الأبواب"), window: () => t("الشبابيك"), other: () => t("بنود أخرى"),
};

// A mark, not a sheet code («F1-P11» is file 1, page 11).
const MARK = /\b(C?F\d{1,2}\*?(?!-P)|GB\d{1,2}|TB\d{1,2}|SF\d{0,2}|GW\d{1,2}|DB\d{1,2}|C\d{1,2}|IPE\s?\d{3}|HEA\s?\d{3}|HEB\s?\d{3}|ROD\s?\d{2}|D\d{1,2}|W\d{1,2})\b/g;

/** Marks named on a line, with the count the line gives for each («F1×2», «C2×372»). */
function marksOf(item: TakeoffItem): { mark: string; count?: number }[] {
  const out = new Map<string, number | undefined>();
  for (const m of item.sourceDetails?.marks || []) out.set(m.replace(/\s+/g, ""), undefined);
  const text = `${item.description} ${item.formula || ""} ${item.sourceEvidence || ""}`;
  for (const m of text.matchAll(/\b([A-Z]{1,3}\d{1,3}\*?)\s?[×x]\s?(\d{1,4})\b/g)) out.set(m[1], Number(m[2]));
  for (const k of [...out.keys()]) if (new RegExp(`\\b${k.replace("*", "\\*")}-P\\d`).test(text) && !new RegExp(`\\b${k.replace("*", "\\*")}(?!-P)\\b`).test(text.replace(/\b[A-Z]{1,2}\d{1,2}-P\d+/g, ""))) out.delete(k);
  for (const m of text.matchAll(MARK)) { const k = m[1].replace(/\s+/g, ""); if (!out.has(k)) out.set(k, undefined); }
  return [...out].map(([mark, count]) => (count ? { mark, count } : { mark }));
}

const words = (s: BlueprintSheet) => (s.visualTokens || []).map((x) => x.text.trim()).filter(Boolean);

/**
 * Axis names of a sheet. Axis bubbles stand in a line along the plan's edge: the letters share one x (a column of
 * bubbles), the numbers one y (a row of bubbles). The largest such line of distinct names is the grid; letters and
 * digits elsewhere (a title block's revision box) are not axes.
 */
function gridOf(s: BlueprintSheet): { letters: string[]; numbers: string[] } | null {
  const toks = (s.visualTokens || []).map((x) => ({ w: x.text.trim(), x: x.x + x.w / 2, y: x.y + x.h / 2 }));
  const line = (re: RegExp, along: "x" | "y") => {
    const list = toks.filter((k) => re.test(k.w));
    // Axes run in order (A, B, C … / 1, 2, 3 …): the line with the longest consecutive run wins over letters stacked in a
    // logo («A L T A M H A L») or a revision box.
    const ord = (w: string) => (/^\d/.test(w) ? parseInt(w, 10) : w.charCodeAt(0));
    const runs = (names: string[]) => { const v = new Set(names.map(ord)); return [...v].filter((n) => v.has(n - 1)).length; };
    let best: string[] = [], score = -1;
    const across = along === "x" ? "y" : "x";
    for (const a of list) {
      const group = list.filter((b) => Math.abs(b[along] - a[along]) < 0.012);
      // Axis bubbles spread over the plan (a fifth of the sheet at least); a table's cells sit close together.
      const spread = Math.max(...group.map((b) => b[across])) - Math.min(...group.map((b) => b[across]));
      if (spread < 0.2) continue;
      const names = [...new Set(group.map((b) => b.w))];
      const sc = runs(names) * 10 + names.length;
      if (sc > score) { score = sc; best = names; }
    }
    if (runs(best) < 2) return [];
    // Keep the axes themselves: the longest run of consecutive names (a stray letter on the same line is not an axis).
    const sorted = [...new Set(best)].sort((p, q) => ord(p) - ord(q));
    let run: string[] = [], cur: string[] = [];
    // An axis name the reader missed (9 between 8 and 10) does not cut the run: gaps of up to two names are bridged.
    for (const w of sorted) { if (cur.length && ord(w) - ord(cur[cur.length - 1]) > 3) cur = []; cur.push(w); if (cur.length > run.length) run = [...cur]; }
    return run;
  };
  const letters = line(/^[A-Z]\*?$/, "x").sort();
  const numbers = line(/^\d{1,2}\*?$/, "y").sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
  return letters.length >= 3 && numbers.length >= 3 ? { letters, numbers } : null;
}

function sheetKind(s: BlueprintSheet, kinds: Set<ElementKind>, rooms = 0): SheetKind {
  if (rooms > 0) return "architectural";
  if (kinds.has("footing") || kinds.has("blinding")) return "foundation";
  if (kinds.has("groundBeam") || kinds.has("tieBeam") || kinds.has("beam")) return "beams";
  if (kinds.has("rafter") || kinds.has("purlin") || kinds.has("bracing") || kinds.has("steelSection") || kinds.has("steelColumn")) return "framing";
  if (kinds.has("column") || kinds.has("neck")) return "columns";
  const text = foldText(words(s).join(" ") + " " + (s.title || ""));
  if (/schedule|جدول/.test(text) && !/plan|مسقط/.test(text)) return "schedule";
  if (/elevation|section|detail|واجهه|قطاع|مقطع|تفصيل|تفاصيل/.test(text)) return "sectionDetail";
  // «ARCH.: name» in a title block is the architect, not the sheet: the word must say architectural.
  if (kinds.has("wall") || kinds.has("door") || kinds.has("window") || /architectural|معماري|المعماريه/.test(text)) return "architectural";
  return "other";
}

export function buildModel(sheets: BlueprintSheet[], items: TakeoffItem[], opts: { openingSizes?: Record<string, { w: number; h: number }> } = {}): BuildingModel {
  const live = items.filter((i) => i.quantity > 0);
  // Elements: lines grouped by what they are.
  const byKind = new Map<ElementKind, TakeoffItem[]>();
  // The line's own words decide; the trade category only when they say nothing (a category like «reinforced and plain
  // concrete works» would make every footing «plain»).
  for (const it of live) {
    const own = kindOfText(it.description);
    const k = own !== "other" ? own : kindOfText(String(it.category || ""));
    (byKind.get(k) || byKind.set(k, []).get(k)!).push(it);
  }
  const elements: ModelElement[] = [...byKind].map(([kind, list]) => {
    const totals = new Map<string, number>();
    for (const it of list) totals.set(it.unit, (totals.get(it.unit) || 0) + it.quantity);
    const marks = new Map<string, number | undefined>();
    for (const it of list) for (const m of marksOf(it)) marks.set(m.mark, m.count ?? marks.get(m.mark));
    return {
      kind,
      marks: [...marks].map(([mark, count]) => (count ? { mark, count } : { mark })).sort((a, b) => a.mark.localeCompare(b.mark, "en", { numeric: true })),
      totals: [...totals].map(([unit, quantity]) => ({ unit, quantity: Math.round(quantity * 1000) / 1000 })),
      sheetIds: [...new Set(list.map((i) => i.sheetId))],
      itemIds: list.map((i) => i.id),
      approved: list.filter((i) => i.reviewStatus === "approved" || i.isVerified).length,
      ...(() => { const L = list.reduce((s, i) => s + (i.unit !== "م.ط" && i.length && i.length > 0 ? i.length : 0), 0); return L > 0 ? { length: Math.round(L * 100) / 100 } : {}; })(),
    };
  }).sort((a, b) => KINDS.findIndex((k) => k.kind === a.kind) - KINDS.findIndex((k) => k.kind === b.kind));

  // Sheets: what each is, and its grid.
  const kindsOn = (id: string) => new Set(elements.filter((e) => e.sheetIds.includes(id)).map((e) => e.kind));
  // Rooms are read on floor plans: when the set has sheets titled «… FLOOR PLAN», only those; otherwise any sheet naming
  // rooms that is not a section or an elevation.
  const floorPlans = new Map(sheets.map((s) => [s.id, floorPlanName(s)] as const));
  const anyTitled = [...floorPlans.values()].some(Boolean);
  const roomsBySheet = new Map(sheets.map((s) => [s.id, (anyTitled ? floorPlans.get(s.id) : !isSectionSheet(s)) ? roomsOf(s) : []] as const));
  const grids: BuildingModel["grids"] = [];
  const modelSheets: ModelSheet[] = sheets.map((s) => {
    const g = gridOf(s);
    let signature: string | undefined;
    if (g) {
      const sig = `${g.letters.join("")}|${g.numbers.join(",")}`;
      // One building on several sheets: the same axes (80% of the names) are one grid.
      const same = grids.find((x) => {
        const a = new Set([...x.axes.letters, ...x.axes.numbers]), b = [...g.letters, ...g.numbers];
        return b.filter((w) => a.has(w)).length / Math.max(a.size, b.length) >= 0.8;
      });
      if (same) { same.sheetIds.push(s.id); signature = same.signature; }
      else { grids.push({ signature: sig, axes: g, sheetIds: [s.id] }); signature = sig; }
    }
    const fp = floorPlans.get(s.id);
    return { id: s.id, code: s.code, kind: isSectionSheet(s) && !fp && !kindsOn(s.id).size ? "sectionDetail" as SheetKind : sheetKind(s, kindsOn(s.id), (roomsBySheet.get(s.id)?.length || 0) + (fp ? 1 : 0)), title: s.title, ...(signature ? { grid: signature } : {}), ...(fp ? { floorName: fp } : {}) };
  });

  // A building's grid is drawn on its plans: a «grid» found only on schedules and details is their tables and keys.
  const PLAN: SheetKind[] = ["foundation", "beams", "columns", "framing", "architectural"];
  const onPlan = (g: BuildingModel["grids"][number]) => g.sheetIds.some((id) => PLAN.includes(modelSheets.find((m) => m.id === id)!.kind));
  if (grids.some(onPlan)) for (let i = grids.length - 1; i >= 0; i--) if (!onPlan(grids[i])) {
    for (const s of modelSheets) if (s.grid === grids[i].signature) delete s.grid;
    grids.splice(i, 1);
  }

  // Marks: where drawn (the sheets of their lines) and where written in a schedule.
  const scheduleSheets = sheets.filter((s) => modelSheets.find((m) => m.id === s.id)?.kind === "schedule" || /schedule|جدول/i.test(words(s).join(" ")));
  const marks: BuildingModel["marks"] = [];
  // A mark belongs to the member it names: the footing F1, not the blinding poured under it.
  const firstFor = [...elements].sort((a, b) => Number(a.kind === "blinding") - Number(b.kind === "blinding"));
  for (const e of firstFor) for (const m of e.marks) {
    if (marks.some((x) => x.mark === m.mark)) continue;
    const plans = [...new Set(live.filter((i) => marksOf(i).some((x) => x.mark === m.mark)).map((i) => i.sheetId))];
    const schedules = scheduleSheets.filter((s) => words(s).some((w) => w.replace(/\s+/g, "") === m.mark) && !plans.includes(s.id)).map((s) => s.id);
    marks.push({ mark: m.mark, kind: e.kind, plans, schedules });
  }
  // Levels and floors. Floors are the written levels at least 2.5 m apart; a floor takes the highest level of its group
  // (the floor finish above the steps and kerbs written near it). A plan's level is the floor level written on it.
  const lv = new Map<number, Set<string>>();
  for (const s of sheets) for (const v of levelsOf(s)) (lv.get(v) || lv.set(v, new Set()).get(v)!).add(s.id);
  const levels = [...lv].map(([value, ids]) => ({ value, sheetIds: [...ids] })).sort((a, b) => a.value - b.value);
  const floors: BuildingModel["floors"] = [];
  let base = -Infinity;
  for (const l of levels) {
    const last = floors[floors.length - 1];
    // Measured from the group's first level, so a chain of close levels (0.65, 3.10, 3.70, 4.50 …) does not creep up.
    if (last && l.value - base < 2.5) { last.level = l.value; last.sheetIds = [...new Set([...last.sheetIds, ...l.sheetIds])]; }
    else { floors.push({ level: l.value, sheetIds: [...l.sheetIds] }); base = l.value; }
  }
  const rooms = [...roomsBySheet.values()].flat();
  for (const ms of modelSheets) {
    if (!(roomsBySheet.get(ms.id)?.length || PLAN.includes(ms.kind))) continue;
    const own = levelsOf(sheets.find((s) => s.id === ms.id)!);
    const floor = floors.find((f) => own.some((v) => Math.abs(v - f.level) < 0.01)) || floors.find((f) => own.some((v) => v <= f.level && f.level - v < 2.5));
    if (floor) ms.level = floor.level;
  }
  const roomAreas = sheets.flatMap((s) => (roomsBySheet.get(s.id)?.length ? roomAreasOf(s, roomsBySheet.get(s.id)!) : []));
  return { sheets: modelSheets, grids, elements, marks, levels, floors, rooms, roomAreas, openingSizes: openingSizesOf(sheets, opts.openingSizes) };
}

const n2 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const SHEET_KIND: Record<SheetKind, () => string> = {
  foundation: () => t("مسقط أساسات"), beams: () => t("مسقط ميدات/كمرات"), columns: () => t("مسقط أعمدة"), framing: () => t("مسقط هيكل معدني"),
  schedule: () => t("جداول"), sectionDetail: () => t("قطاعات وتفاصيل"), architectural: () => t("معماري"), other: () => t("أخرى"),
};

function codeOf(model: BuildingModel, id: string) { return model.sheets.find((s) => s.id === id)?.code || id; }

/** One element in a line: name, total(s), marks with counts, source sheets, approval. */
export function describeElement(model: BuildingModel, e: ModelElement): string {
  const totals = e.totals.map((x) => `${n2(x.quantity)} ${td(x.unit)}`).join(t("، ")) + (e.length ? t("، الطول {0} م", [n2(e.length)]) : "");
  const marks = e.marks.length ? ` (${e.marks.slice(0, 10).map((m) => (m.count ? `${m.mark}×${m.count}` : m.mark)).join(t("، "))}${e.marks.length > 10 ? " …" : ""})` : "";
  const counted = e.marks.reduce((s, m) => s + (m.count || 0), 0);
  return t("{0}: {1}{2}{3} — من {4}؛ معتمد {5} من {6} بند", [KIND_NAME[e.kind](), totals, counted ? t(" — {0} عنصراً", [counted]) : "", marks, e.sheetIds.map((id) => codeOf(model, id)).join(t("، ")), e.approved, e.itemIds.length]);
}

/** The whole model in a few lines (the assistant's context and the answer to «what is in this building?»). */
export function modelSummary(model: BuildingModel): string[] {
  const lines: string[] = [];
  const byKind = new Map<SheetKind, string[]>();
  for (const s of model.sheets) (byKind.get(s.kind) || byKind.set(s.kind, []).get(s.kind)!).push(s.code);
  if (!model.sheets.length) return [t("لا توجد لوحات في المشروع بعد: ارفع المخططات أولاً.")];
  lines.push(t("اللوحات: {0}", [[...byKind].map(([k, codes]) => `${SHEET_KIND[k]()} (${codes.join(t("، "))})`).join(t("؛ "))]));
  // A grid read on a single detail sheet is usually its own small key: shown only when it is the one grid there is.
  for (const g of model.grids.filter((x) => x.sheetIds.length >= 2 || model.grids.length === 1)) lines.push(t("شبكة محاور {0}–{1} × {2}–{3} على {4}", [g.axes.letters[0], g.axes.letters[g.axes.letters.length - 1], g.axes.numbers[0], g.axes.numbers[g.axes.numbers.length - 1], g.sheetIds.map((id) => codeOf(model, id)).join(t("، "))]));
  lines.push(...floorLines(model));
  if (model.rooms.length) lines.push(...roomLines(model));
  for (const e of model.elements) if (e.kind !== "other") lines.push(describeElement(model, e));
  if (!model.elements.length) lines.push(t("لا توجد عناصر بعد: استخرج الكميات من اللوحات أولاً."));
  return lines;
}

const fmtLevel = (v: number) => (v === 0 ? "±0.00" : `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}`);

/** The floors in a line, with the height between them, and the levels written on the drawings. */
export function floorLines(model: BuildingModel): string[] {
  if (!model.floors.length) return [];
  const heights = model.floors.slice(1).map((f, i) => Math.round((f.level - model.floors[i].level) * 100) / 100);
  return [
    t("المناسيب: {0} منسوباً مكتوباً ({1})", [model.levels.length, model.levels.map((l) => fmtLevel(l.value)).join(t("، "))]),
    t("الأدوار: {0} ({1}){2}", [model.floors.length, model.floors.map((f) => fmtLevel(f.level)).join(" ← "), heights.length ? t("؛ الارتفاع بين الأدوار {0} م", [heights.join(t("، "))]) : ""]),
  ];
}

const ROOM_NAME: Record<RoomType, () => string> = {
  bedroom: () => t("غرف النوم"), living: () => t("الصالات"), majlis: () => t("المجالس"), dining: () => t("الطعام"), kitchen: () => t("المطابخ"),
  bath: () => t("دورات المياه"), store: () => t("المستودعات"), laundry: () => t("الغسيل"), maid: () => t("غرف الخادمة"), driver: () => t("غرف السائق"),
  entrance: () => t("المداخل"), corridor: () => t("الممرات"), stair: () => t("السلالم"), office: () => t("المكاتب"), other: () => t("أخرى"),
};

/** Rooms per plan: how many of each type, as written on the drawing. */
export function roomLines(model: BuildingModel, type?: RoomType): string[] {
  const out: string[] = [];
  const bySheet = new Map<string, ModelRoom[]>();
  for (const r of model.rooms) if (!type || r.type === type) (bySheet.get(r.sheetId) || bySheet.set(r.sheetId, []).get(r.sheetId)!).push(r);
  // Two plans of one floor (the floor plan and its furniture or finishes plan) name the same rooms: the floor counts once,
  // from the plan naming the most rooms; the other is mentioned.
  const all = model.rooms.reduce((m, r) => m.set(r.sheetId, (m.get(r.sheetId) || 0) + r.count), new Map<string, number>());
  const levelOf = (id: string) => model.sheets.find((x) => x.id === id)?.level;
  const also = new Map<string, string[]>();
  for (const id of [...bySheet.keys()]) {
    const lv = levelOf(id);
    if (lv == null) continue;
    const twin = [...bySheet.keys()].find((o) => o !== id && levelOf(o) === lv && ((all.get(o) || 0) > (all.get(id) || 0) || ((all.get(o) || 0) === (all.get(id) || 0) && o < id)));
    if (twin) { bySheet.delete(id); also.set(twin, [...(also.get(twin) || []), model.sheets.find((x) => x.id === id)?.code || id]); }
  }
  let total = 0;
  for (const [id, list] of bySheet) {
    const s = model.sheets.find((x) => x.id === id);
    const n = list.reduce((a, r) => a + r.count, 0);
    total += n;
    const types = new Map<RoomType, number>();
    for (const r of list) types.set(r.type, (types.get(r.type) || 0) + r.count);
    const measured = model.roomAreas.filter((a) => a.sheetId === id && (!type || a.type === type));
    out.push(t("{0}{1}: {2} — {3}", [s?.floorName ? `${s.floorName} — ${s.code}` : s?.code || id, s?.level != null ? ` (${fmtLevel(s.level)})` : "", n, [...types].map(([k, v]) => `${ROOM_NAME[k]()} ${v}`).join(t("، "))])
      + (also.get(id) ? t(" (نفس الدور مرسوم أيضاً في {0})", [also.get(id)!.join(t("، "))]) : "")
      + (measured.length ? t("؛ مقاس {0} منها: {1} م²", [measured.length, n2(measured.reduce((a, x) => a + x.area, 0))]) : ""));
  }
  if (!out.length) return [];
  return [type ? t("{0}: {1} على المساقط", [ROOM_NAME[type](), total]) : t("الغرف المسماة على المساقط: {0}", [total]), ...out];
}

/**
 * Room areas: each measured room with its area, the total per plan, and the named rooms not measured yet with the way to
 * measure them (an area drawn around the room in the viewer). Only drawn areas are summed — nothing is estimated.
 */
export function areaLines(model: BuildingModel, type?: RoomType): string[] {
  const rooms = model.rooms.filter((r) => !type || r.type === type);
  if (!rooms.length) return [t("لا توجد غرف مسماة على المساقط المرفوعة.")];
  const out: string[] = [];
  const named = rooms.reduce((a, r) => a + r.count, 0);
  const areas = model.roomAreas.filter((a) => !type || a.type === type);
  for (const id of [...new Set(areas.map((a) => a.sheetId))]) {
    const s = model.sheets.find((x) => x.id === id);
    const list = areas.filter((a) => a.sheetId === id);
    out.push(t("{0}: {1} — المجموع {2} م²", [s?.floorName ? `${s.floorName} — ${s.code}` : s?.code || id, list.map((a) => `${a.name} ${n2(a.area)} م²`).join(t("، ")), n2(list.reduce((x, a) => x + a.area, 0))]));
  }
  const left = Math.max(0, named - areas.length);
  return [
    areas.length
      ? t("{0}: مقاس {1} من {2} غرفة مسماة، مجموعها {3} م²", [type ? ROOM_NAME[type]() : t("مساحات الغرف"), areas.length, named, n2(areas.reduce((x, a) => x + a.area, 0))])
      : t("لم تُقس مساحة أي غرفة بعد ({0} غرفة مسماة على المساقط).", [named]),
    ...out,
    ...(left ? [t("بقي {0} غرفة بلا مساحة: في العارض اختر أداة «مساحة» وارسم حدود الغرفة حول اسمها؛ تُربط بها تلقائياً.", [left])] : []),
  ];
}

/**
 * The plan to measure next and the room names on it that no area encloses yet: the measured plan with the most rooms
 * left (so a furniture copy of a measured floor is not chosen), or, before any measuring, the plan naming the most rooms.
 */
export function unmeasuredRooms(model: BuildingModel): { sheetId: string; tokenIds: string[] } | null {
  const done = new Set(model.roomAreas.map((a) => a.tokenId).filter(Boolean));
  const measured = new Set(model.roomAreas.map((a) => a.sheetId));
  const bySheet = new Map<string, string[]>();
  for (const r of model.rooms) for (const q of r.at || []) if (q.id && !done.has(q.id)) (bySheet.get(r.sheetId) || bySheet.set(r.sheetId, []).get(r.sheetId)!).push(q.id);
  const pool = [...bySheet].filter(([id, l]) => l.length && (!measured.size || measured.has(id)));
  const best = (pool.length ? pool : [...bySheet].filter(([, l]) => l.length)).sort((a, b) => b[1].length - a[1].length)[0];
  return best ? { sheetId: best[0], tokenIds: best[1] } : null;
}

/** A finishing quantity worked out from the measured rooms of one plan. */
export interface FinishLine { sheetId: string; sheetCode: string; work: "floor" | "ceiling" | "wallPaint" | "wallWet"; floorName?: string; quantity: number; unit: "م²"; rooms: number; formula: string }

const WET: RoomType[] = ["bath", "kitchen", "laundry"];
const FINISH_NAME: Record<FinishLine["work"], () => string> = {
  floor: () => t("أرضيات"), ceiling: () => t("أسقف (دهان أو جبس)"), wallPaint: () => t("دهان جدران"), wallWet: () => t("جدران المناطق الرطبة (بلاط عادة)"),
};
export const finishName = (w: FinishLine["work"]) => FINISH_NAME[w]();

/**
 * Floors, ceilings and walls from the rooms measured in the viewer. Floors and ceilings are the rooms' areas; walls are
 * the perimeter × the height from this floor's level to the next one written on the drawings (gross: doors and windows
 * not deducted). A plan whose floor height is not known gets no wall line, rather than an assumed height.
 */
export function finishLines(model: BuildingModel): { lines: FinishLine[]; noHeight: string[]; unsized: Map<string, number> } {
  const lines: FinishLine[] = [];
  const noHeight: string[] = [];
  const unsized = new Map<string, number>();
  const sizeOf = new Map(model.openingSizes.map((o) => [o.mark, o]));
  for (const id of [...new Set(model.roomAreas.map((a) => a.sheetId))]) {
    const s = model.sheets.find((x) => x.id === id);
    const code = s?.code || id;
    const list = model.roomAreas.filter((a) => a.sheetId === id);
    const area = Math.round(list.reduce((x, a) => x + a.area, 0) * 100) / 100;
    lines.push({ sheetId: id, sheetCode: code, floorName: s?.floorName, work: "floor", quantity: area, unit: "م²", rooms: list.length, formula: t("مجموع مساحات {0} غرفة مقاسة", [list.length]) });
    lines.push({ sheetId: id, sheetCode: code, floorName: s?.floorName, work: "ceiling", quantity: area, unit: "م²", rooms: list.length, formula: t("مجموع مساحات {0} غرفة مقاسة", [list.length]) });
    const i = s?.level != null ? model.floors.findIndex((f) => Math.abs(f.level - s.level!) < 0.01) : -1;
    const h = i >= 0 && model.floors[i + 1] ? Math.round((model.floors[i + 1].level - model.floors[i].level) * 100) / 100 : 0;
    if (!h) { noHeight.push(code); continue; }
    for (const [work, part] of [["wallPaint", list.filter((a) => !WET.includes(a.type))], ["wallWet", list.filter((a) => WET.includes(a.type))]] as const) {
      const per = part.reduce((x, a) => x + a.perimeter, 0);
      if (!part.length || !(per > 0)) continue;
      let off = 0, n = 0, missing = 0;
      for (const a of part) for (const mk of a.openings) {
        const o = sizeOf.get(mk);
        if (o) { off += o.w * Math.min(o.h, h); n++; } else { missing++; unsized.set(mk, (unsized.get(mk) || 0) + 1); }
      }
      const gross = per * h;
      const net = Math.round(Math.max(0, gross - off) * 100) / 100;
      const formula = n
        ? t("محيط {0} م × ارتفاع الدور {1} م − {2} فتحة ({3} م²)", [n2(per), h, n, n2(off)]) + (missing ? t("؛ {0} فتحة بلا مقاس لم تُخصم", [missing]) : "")
        : missing ? t("محيط {0} م × ارتفاع الدور {1} م؛ {2} فتحة بلا مقاس لم تُخصم", [n2(per), h, missing]) : t("محيط {0} م × ارتفاع الدور {1} م (لا فتحات معلَّمة حول الغرف)", [n2(per), h]);
      lines.push({ sheetId: id, sheetCode: code, floorName: s?.floorName, work, quantity: net, unit: "م²", rooms: part.length, formula });
    }
  }
  return { lines, noHeight, unsized };
}

/** The finishing quantities in a few lines, with what is not covered. */
export function finishAnswer(model: BuildingModel): string {
  const { lines, noHeight, unsized } = finishLines(model);
  if (!lines.length) return areaLines(model).concat(t("التشطيبات تُحسب من مساحات الغرف المقاسة: قِس الغرف أولاً.")).join("\n");
  const out = lines.map((l) => t("{0} — {1}: {2} م² ({3})", [l.sheetCode, finishName(l.work), n2(l.quantity), l.formula]));
  if (noHeight.length) out.push(t("لم تُحسب الجدران في {0}: ارتفاع الدور غير مقروء من المناسيب.", [noHeight.join(t("، "))]));
  const left = model.rooms.reduce((a, r) => a + r.count, 0) - model.roomAreas.length;
  if (left > 0) out.push(t("الكميات تشمل الغرف المقاسة فقط؛ بقي {0} غرفة بلا مساحة.", [left]));
  if (unsized.size) {
    const list = [...unsized].sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }));
    out.push(t("فتحات بلا مقاس لم تُخصم: {0}. أعطني مقاساتها بالمتر بهذا الشكل: {1}", [list.map(([m, k]) => `${m}×${k}`).join(t("، ")), list.slice(0, 2).map(([m]) => `${m} = 0.9×2.1`).join(t("، "))]));
  }
  const used = model.openingSizes.filter((o) => model.roomAreas.some((a) => a.openings.includes(o.mark)));
  if (used.length) out.push(t("مقاسات الفتحات المستخدمة: {0}", [used.map((o) => `${o.mark} ${o.w}×${o.h}${o.source === "entered" ? t(" (مُدخل)") : ""}`).join(t("، "))]));
  out.push(t("تُخصم الفتحات المعلَّمة داخل الغرفة أو بجوار حدودها؛ الفتحة غير المعلَّمة لا تُخصم. راجع الجدران قبل الاعتماد."));
  return out.join("\n");
}

/**
 * A question about the building answered from the model: which element it names (footings, beams …), the sheets, the
 * grid, or where a mark (GB2, F1 …) is drawn and where its size is written. Null when it names none of these.
 */
export function answerFromModel(question: string, model: BuildingModel): string | null {
  const q = foldText(question);
  const mark = /(?<![\w])([a-z]{1,3}\d{1,3}\*?)(?![\w*])/i.exec(question)?.[1]?.toUpperCase();
  const m = mark ? model.marks.find((x) => x.mark === mark) : undefined;
  if (m) {
    const e = model.elements.find((x) => x.kind === m.kind);
    const c = e?.marks.find((x) => x.mark === m.mark)?.count;
    return [
      t("{0} من {1}{2}.", [m.mark, KIND_NAME[m.kind](), c ? t("، عددها {0}", [c]) : ""]),
      m.plans.length ? t("مرسومة في: {0}.", [m.plans.map((id) => codeOf(model, id)).join(t("، "))]) : "",
      m.schedules.length ? t("مقاسها مكتوب في جدول اللوحة: {0}.", [m.schedules.map((id) => codeOf(model, id)).join(t("، "))]) : "",
    ].filter(Boolean).join("\n");
  }
  if (/(لوحات|لوحه|اللوحات)|sheets?\b/.test(q)) return modelSummary(model)[0];
  // «دور» as a word (a floor), not inside «دوره مياه» (a toilet).
  if (/(^|\s)(منسوب|مناسيب|المناسيب|دور|ادوار|الادوار|طابق|طوابق|ارتفاع)(\s|$)|level|floor|storey|story|height/.test(q) && !ROOM_TYPES.some((x) => x.re.test(q)) && !/(غرف|غرفه)|room/.test(q))
    return model.floors.length ? floorLines(model).join("\n") : t("لم تُقرأ مناسيب من اللوحات.");
  if (/(تشطيب|تشطيبات|ارضيات|بلاط|دهان|دهانات|اسقف|سقف|لياسه|بياض)|finish|tiles?\b|paint|ceiling|flooring/.test(q)) return finishAnswer(model);
  const room = ROOM_TYPES.find((x) => x.re.test(q))?.type;
  if ((/(مساحه|مساحات|مسطح|مسطحات)|\barea|floor area/.test(q) && (room || /(غرف|غرفه|ارضيات|الارضيات)|rooms?\b|floors?\b/.test(q))) || /(غير (ال)?مقاس|لم تقس|بلا مساحه)|unmeasured/.test(q)) return areaLines(model, room).join("\n");
  if (room || /(غرف|غرفه)|rooms?\b/.test(q)) {
    const lines = roomLines(model, room);
    return lines.length ? lines.join("\n") : t("لا توجد غرف مسماة على المساقط المرفوعة.");
  }
  if (/(محاور|محور|شبكه)|grid|axes/.test(q)) return model.grids.length ? modelSummary(model).filter((l) => /شبكة|grid/i.test(l)).join("\n") : t("لم تُقرأ شبكة محاور من اللوحات.");
  const kind = KINDS.find((k) => k.re.test(q))?.kind;
  if (kind) {
    const e = model.elements.find((x) => x.kind === kind);
    return e ? describeElement(model, e) : t("لا توجد بنود {0} في الحصر بعد.", [KIND_NAME[kind]()]);
  }
  if (/(المبني|النموذج|ملخص|ماذا في|عناصر)|building|model|summary|elements/.test(q)) return modelSummary(model).join("\n");
  return null;
}
