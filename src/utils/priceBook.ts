import { TakeoffItem } from "../types";
import { t, isEn } from "../i18n";
import { EN } from "../i18n/en";
import { STANDARD_ITEMS, STANDARD_RATES, StandardItem, sectionTitle } from "./standardTable";

/** A saved unit price for one kind of item, with the earlier prices kept so any of them can be brought back. */
export interface PriceEntry {
  id: string;
  name: string;
  unit: string;
  price: number;
  updatedAt: string;
  history: { price: number; at: string }[];
  /** Section of the price table it comes from («1. أعمال الهيكل الحديدي») and its item number there («1.3»). */
  section?: string;
  code?: string;
  /** The name typed in English (the Arabic name stays the key prices are matched by). */
  nameEn?: string;
}
export type RateGroup = "concrete" | "rebar" | "frame" | "purlin" | "cladding" | "masonry" | "masonryInsulated";
export type LaborBasis = "m3" | "ton" | "m2" | "lump";
export interface LaborRate { price: number; basis: LaborBasis; }
/** One price for a whole group of lines: every concrete line, every rebar line, the three steel-frame groups, and the two labour lines. */
export interface Rates { concrete?: number; rebar?: number; frame?: number; purlin?: number; cladding?: number; masonry?: number; masonryInsulated?: number; laborBone?: LaborRate; laborMasonry?: LaborRate; laborSteel?: LaborRate; }
export interface PriceBook {
  entries: PriceEntry[];
  autoFill: boolean;
  rates?: Rates;
  /** Built-in tables already added once (so an entry the person deleted does not come back by itself). */
  seeded?: string[];
}
/** Stored data (shown with td()): never translated, or an English-mode run would not know a line saved in Arabic. */
export const LABOR_CATEGORY = "أعمال الأجور (شغل اليد)"; // i18n-keep
/** A workmanship line: one of the automatic lines, or a line in the labour section under either name (8.69–8.76 saved
 *  the English name for lines added in English). Its quantity is never counted in the group it is priced from. */
export const isLaborItem = (i: Pick<TakeoffItem, "id" | "category">) =>
  (i.id || "").startsWith("auto-labor-") || [LABOR_CATEGORY, EN[LABOR_CATEGORY]].includes((i.category || "").trim());

const KEY = "qto_pricebook_v1";
const r2 = (n: number) => Math.round(n * 100) / 100;

/** What makes two descriptions the same kind of item: no dimensions in brackets, no member codes (C1, B2, PD3). */
export function coreName(desc: string): string {
  return (desc || "")
    .replace(/[\(\[（][^\)\]）]*[\)\]）]/g, " ")
    .replace(/\b[A-Za-z]{1,2}\d{1,3}\b/g, " ")
    .replace(/[ً-ْـ]/g, "")
    .replace(/[×xX*]/g, " ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:[×xX*]\s*\d+(?:[.,]\d+)?\s*)+/g, " ")
    .replace(/[\-–—_/\\,:;،؛.+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
export const keyOf = (name: string, unit: string) => `${coreName(name).toLowerCase()}|${(unit || "").trim()}`;

export function emptyBook(): PriceBook { return { entries: [], autoFill: true }; }

export const STANDARD_SEED = "std-1";
const standardEntry = (m: StandardItem, at: string): PriceEntry => ({
  id: `std-${m.code}`, name: m.name, unit: m.unit, price: m.price, updatedAt: at, history: [], section: sectionTitle(m.section), code: m.code,
});

/**
 * الجدول الأساسي in the price list: missing items are added with their section and number, and the group prices the person
 * has not set are filled. With restore, the table's own prices come back too (the replaced price stays in the history).
 */
export function addStandardTable(book: PriceBook, restore = false, at = new Date().toISOString()): PriceBook {
  const entries = book.entries.slice();
  for (const m of STANDARD_ITEMS) {
    const k = keyOf(m.name, m.unit);
    const i = entries.findIndex((e) => keyOf(e.name, e.unit) === k);
    if (i < 0) { entries.push(standardEntry(m, at)); continue; }
    const e = entries[i];
    const tagged = { ...e, section: e.section || sectionTitle(m.section), code: e.code || m.code };
    entries[i] = restore && r2(e.price) !== m.price
      ? { ...tagged, price: m.price, updatedAt: at, history: [{ price: e.price, at: e.updatedAt }, ...e.history].slice(0, 20) }
      : tagged;
  }
  const rates: Rates = { ...(book.rates || {}) };
  for (const [k, v] of Object.entries(STANDARD_RATES) as [keyof typeof STANDARD_RATES, number][]) {
    if (restore || !(Number(rates[k]) > 0)) rates[k] = v;
  }
  return { ...book, entries, rates, seeded: [...new Set([...(book.seeded || []), STANDARD_SEED])] };
}

/** A line for the open project from a price-list entry: its section, number, unit and price; the quantity is typed in. */
export function itemFromEntry(e: PriceEntry, n = 0): TakeoffItem {
  const dim = e.unit === "م³" ? "volume" : e.unit === "م²" ? "area" : e.unit === "م.ط" ? "linear" : "count";
  const lump = e.unit === "مقطوعية";
  return {
    // A name typed in English is written as it is; a table item keeps its Arabic text (shown in English by td()).
    id: `pb-item-${Date.now()}-${n}`, sheetId: "", itemCode: e.code || "", description: isEn() && e.nameEn ? e.nameEn : e.name, category: e.section || "أعمال متنوعة أخرى",
    dimensionType: dim, location: "", count: 1, quantity: lump ? 1 : 0, unit: e.unit, unitPrice: e.price, totalPrice: lump ? e.price : 0,
    extractionSource: "manual_input", notes: t("من قائمة الأسعار — أدخل الكمية"),
  } as TakeoffItem;
}

export function loadBook(): PriceBook {
  let b: PriceBook;
  try {
    const raw = localStorage.getItem(KEY);
    const j = raw ? JSON.parse(raw) : null;
    b = j
      ? { entries: Array.isArray(j.entries) ? j.entries : [], autoFill: j.autoFill !== false, rates: j.rates && typeof j.rates === "object" ? j.rates : {}, seeded: Array.isArray(j.seeded) ? j.seeded : [] }
      : emptyBook();
  } catch { b = emptyBook(); }
  // The table is added once; a list from an earlier version (seeded under its old mark) is not seeded again.
  if ((b.seeded || []).length && !b.seeded!.includes(STANDARD_SEED)) { b = { ...b, seeded: [STANDARD_SEED] }; saveBook(b); }
  if (!(b.seeded || []).includes(STANDARD_SEED)) { b = addStandardTable(b); saveBook(b); }
  return b;
}
export function saveBook(b: PriceBook) { try { localStorage.setItem(KEY, JSON.stringify(b)); } catch { /* storage full or blocked */ } }

export function upsertPrice(book: PriceBook, name: string, unit: string, price: number, at = new Date().toISOString()): PriceBook {
  const k = keyOf(name, unit);
  const i = book.entries.findIndex((e) => keyOf(e.name, e.unit) === k);
  if (i < 0) {
    const e: PriceEntry = { id: `pb-${Date.now()}-${book.entries.length}`, name: coreName(name) || name.trim(), unit: unit.trim(), price: r2(price), updatedAt: at, history: [] };
    return { ...book, entries: [...book.entries, e] };
  }
  const old = book.entries[i];
  if (r2(price) === r2(old.price)) return book;
  const next = { ...old, price: r2(price), updatedAt: at, history: [{ price: old.price, at: old.updatedAt }, ...old.history].slice(0, 20) };
  return { ...book, entries: book.entries.map((e, j) => (j === i ? next : e)) };
}

/** Save the priced items of a project as entries; where two items share a kind, the last price wins. */
export function entriesFromItems(book: PriceBook, items: TakeoffItem[]): { book: PriceBook; added: number; updated: number } {
  let b = book, added = 0, updated = 0;
  for (const it of items) {
    if (it.reviewStatus === "rejected" || !(it.unitPrice > 0) || !it.unit) continue;
    const had = b.entries.find((e) => keyOf(e.name, e.unit) === keyOf(it.description, it.unit));
    const nb = upsertPrice(b, it.description, it.unit, it.unitPrice);
    if (nb !== b) { had ? updated++ : added++; b = nb; }
  }
  return { book: b, added, updated };
}

/** Put saved prices on matching items: 'empty' fills only unpriced items, 'all' also replaces existing prices. */
export function applyBook(items: TakeoffItem[], book: PriceBook, mode: "empty" | "all"): { items: TakeoffItem[]; changed: number } {
  const map = new Map(book.entries.flatMap((e) => [[keyOf(e.name, e.unit), e], ...(e.nameEn ? [[keyOf(e.nameEn, e.unit), e]] : [])] as [string, PriceEntry][]));
  let changed = 0;
  const out = items.map((it) => {
    if (it.reviewStatus === "rejected") return it;
    const g = groupOf(it);
    const rate = g ? book.rates?.[g] : undefined;
    const own = map.get(keyOf(it.description, it.unit));
    // An item of a priced table (الجدول الأساسي: blinding, base course, roof insulation…) keeps its own price over its group's.
    const p = own?.section ? own.price : rate && rate > 0 ? rate : own?.price;
    if (!(p && p > 0)) return it;
    if (mode === "empty" && it.unitPrice > 0) return it;
    if (it.unitPrice === p) return it;
    changed++;
    return { ...it, unitPrice: p, totalPrice: r2((Number(it.quantity) || 0) * p) };
  });
  return { items: out, changed };
}


/** Which one-price group a line belongs to (null: priced on its own). */
export function groupOf(it: TakeoffItem): RateGroup | null {
  const cat = it.category || "", d = it.description || "", u = (it.unit || "").trim();
  if (isLaborItem(it)) return null;
  const steelCat = /هياكل|معدن/.test(cat);
  if (u === "طن" && /تسليح|rebar/i.test(`${cat} ${d}`) && !steelCat) return "rebar";
  if (u === "طن" && steelCat) return /مداد|purlin|ZZ\d/i.test(d) ? "purlin" : "frame";
  if (u === "م²" && /تكسية|شنكو|clad|sheeting/i.test(`${cat} ${d}`)) return "cladding";
  if (u === "م²" && /مباني|بلوك|طابوق|block|masonry/i.test(`${cat} ${d}`)) return /معزول|عازل|insulat|thermal/i.test(d) ? "masonryInsulated" : "masonry";
  if (u === "م³" && !steelCat && (/خرسان/.test(cat) || (isEn() ? /خرسانة|قواعد|أعناق|رقاب|ميدة|ميدات|كمرات|بلاطة|concrete|footing|neck|grade beam|beams|slab/i : /خرسانة|قواعد|أعناق|رقاب|ميدة|ميدات|كمرات|بلاطة/).test(d))) return "concrete";
  return null;
}

const sumBy = (items: TakeoffItem[], g: RateGroup[]) =>
  r2(items.filter((i) => i.reviewStatus !== "rejected" && g.includes(groupOf(i) as RateGroup)).reduce((a, i) => a + (Number(i.quantity) || 0), 0));

export const LABOR_BASES: Record<"bone" | "steel" | "masonry", { id: LaborBasis; label: string; unit: string }[]> = {
  bone: [{ id: "m3", label: t("لكل م³ خرسانة"), unit: "م³" }, { id: "ton", label: t("لكل طن حديد تسليح"), unit: "طن" }, { id: "lump", label: "مقطوعية", unit: "مقطوعية" }],
  masonry: [{ id: "m2", label: t("لكل م² بلوك (عادي ومعزول)"), unit: "م²" }, { id: "lump", label: "مقطوعية", unit: "مقطوعية" }],
  steel: [{ id: "ton", label: t("لكل طن حديد الهيكل"), unit: "طن" }, { id: "m2", label: t("لكل م² شنكو"), unit: "م²" }, { id: "lump", label: "مقطوعية", unit: "مقطوعية" }],
};

/** Keep the two workmanship lines (عظم, هيكل معدني) in step with the project's quantities and the saved labour rates. */
export function syncLabor(items: TakeoffItem[], book: PriceBook, sheetId: string): { items: TakeoffItem[]; changed: boolean } {
  const rates = book.rates || {};
  const defs: { id: string; desc: string; rate?: LaborRate; kind: "bone" | "steel" | "masonry" }[] = [
    { id: "auto-labor-bone", desc: t("أجور شغل اليد - أعمال العظم (خرسانة وتسليح)"), rate: rates.laborBone, kind: "bone" },
    { id: "auto-labor-masonry", desc: t("أجور شغل اليد - أعمال الطابوق والبلوك"), rate: rates.laborMasonry, kind: "masonry" },
    { id: "auto-labor-steel", desc: t("أجور شغل اليد - الهيكل المعدني"), rate: rates.laborSteel, kind: "steel" },
  ];
  let out = items.slice(), changed = false;
  for (const d of defs) {
    const idx = out.findIndex((i) => i.id === d.id);
    const base = out.filter((i) => !isLaborItem(i));
    const b = d.rate ? LABOR_BASES[d.kind].find((x) => x.id === d.rate!.basis) : undefined;
    let qty = 0;
    if (b) qty = b.id === "lump" ? 1 : d.kind === "masonry" ? sumBy(base, ["masonry", "masonryInsulated"]) : d.kind === "bone" ? sumBy(base, [b.id === "m3" ? "concrete" : "rebar"]) : sumBy(base, b.id === "ton" ? ["frame", "purlin"] : ["cladding"]);
    const price = d.rate?.price || 0;
    if (!b || !(price > 0) || !(qty > 0)) { if (idx >= 0) { out.splice(idx, 1); changed = true; } continue; }
    const line = { quantity: qty, unit: b.unit, unitPrice: price, totalPrice: r2(qty * price) };
    if (idx >= 0) {
      const o = out[idx];
      if (o.quantity !== qty || o.unit !== b.unit || o.unitPrice !== price || o.category !== LABOR_CATEGORY) { out[idx] = { ...o, ...line, description: d.desc, category: LABOR_CATEGORY }; changed = true; }
    } else {
      out.push({ id: d.id, sheetId, itemCode: "L", description: d.desc, category: LABOR_CATEGORY, dimensionType: b.id === "m2" ? "area" : "count", location: "", count: 1, ...line,
        isVerified: true, reviewStatus: "approved", extractionSource: "manual_input", notes: b.id === "lump" ? t("مبلغ مقطوع") : b.label } as TakeoffItem);
      changed = true;
    }
  }
  return { items: out, changed };
}
