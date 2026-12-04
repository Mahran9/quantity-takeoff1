import { ProjectMetadata, TakeoffItem } from "../types";
import { STANDARD_ITEMS, StandardItem, sectionTitle } from "./standardTable";
import { PriceBook, groupOf, isLaborItem } from "./priceBook";

/**
 * التسعير على الجدول الأساسي (8.86): the pricing, the quotation and the exported Excel are laid out as the person's own price
 * table. A takeoff line that is one of the table's items is priced under that item (its section, number and name), the
 * table's items the takeoff has no line for are still listed (quantity to type in), and the lines the table has no item
 * for follow in their own sections. Nothing here changes the takeoff: the detailed sheet keeps every line as it was read.
 */

/** Rows the takeoff has no line for: a typed quantity makes them real lines. */
export const TABLE_ROW_PREFIX = "table-row-";
export const isTableRow = (id: string) => id.startsWith(TABLE_ROW_PREFIX);
export const tableRowCode = (id: string) => id.slice(TABLE_ROW_PREFIX.length);

const byCode = new Map(STANDARD_ITEMS.map((m) => [m.code, m]));
const SECTION_TITLES = new Set(STANDARD_ITEMS.map((m) => sectionTitle(m.section)));

/** Which table item a takeoff line is (its number, «6.2»), or null when the table has no item for it. */
export function tableCodeOf(it: TakeoffItem): string | null {
  if (isLaborItem(it)) return null;
  const code = (it.itemCode || "").trim();
  // A line added from the table (or typed with the table's section and number) is that item.
  if (byCode.has(code) && SECTION_TITLES.has((it.category || "").trim())) return code;
  const d = `${it.description || ""} ${it.category || ""}`;
  const u = (it.unit || "").trim();
  const g = groupOf(it);
  if (g === "rebar") return "6.3";
  // Blinding by the line's own name: a section like «أعمال خرسانية مسلحة وعادية» holds both.
  const blinding = /نظافة|خرسانة عادية|blinding|plain concrete|lean concrete/i.test(it.description || "");
  if (g === "concrete") return blinding ? "6.1" : "6.2";
  if (u === "م³" && blinding) return "6.1";
  if (g === "purlin") return "1.4";
  if (g === "frame") {
    if (/جوايط|anchor/i.test(d)) return "1.7";
    if (/بليت|plate|وصلات|مقويات|stiffen/i.test(d)) return "1.6";
    if (/تربيط|تكتيف|brac/i.test(d)) return "1.5";
    if (/مزراب|مزاريب|gutter/i.test(d)) return "1.8";
    if (/فلاشنج|flashing/i.test(d)) return "1.9";
    if (/رفتر|جملون|جمالون|rafter|truss/i.test(d)) return "1.3";
    if (/واجه|facade|gable|wind column/i.test(d)) return "1.2";
    if (/عمود|أعمدة|column/i.test(d)) return "1.1";
    return null;
  }
  if (g === "cladding") return /جدار|جدران|wall/i.test(d) ? null : "2.1";
  if (g === "masonryInsulated") return "8.1";
  if (g === "masonry") return "8.2";
  if (u === "م²" && /عزل\s*(?:حراري|كويتي)|صوف|thermal insulation|roof insulation/i.test(d) && /سقف|roof|هنجر|شنكو/i.test(d)) return "2.2";
  if (u === "م²" && /بيتومين|bitum/i.test(d)) return "7.1";
  if (u === "عدد" && /تصريف.*(?:أمطار|مطر)|down\s*pipe|rain\s*water/i.test(d)) return "3.1";
  if (u === "م³") {
    if (/بيس\s*كورس|base\s*course|طبقة أساس/i.test(d)) return "5.3";
    // By the line's own name first: «حجم الحفر» sits in «أعمال الحفر والردم».
    const own = it.description || "";
    if (/ردم|backfill/i.test(own)) return "5.2";
    if (/حفر|excavat/i.test(own)) return "5.1";
    if (/ردم|backfill/i.test(d)) return "5.2";
    if (/حفر|excavat/i.test(d)) return "5.1";
  }
  return null;
}

/** The table item as the person keeps it in the price list (their name and price), or as the table has it. */
function tableEntry(m: StandardItem, book?: PriceBook) {
  const e = book?.entries.find((x) => x.code === m.code && x.id === `std-${m.code}`) || book?.entries.find((x) => x.code === m.code);
  return { name: e?.name || m.name, price: e && e.price >= 0 ? e.price : m.price };
}

/** On unless the person turned it off; a project with nothing the table prices starts off. */
export function usesStandardTable(meta: Pick<ProjectMetadata, "priceTable"> | undefined, items: TakeoffItem[]): boolean {
  // Any saved choice other than «off» (including the value earlier versions saved) means on.
  if (meta?.priceTable === "off") return false;
  if (meta?.priceTable) return true;
  return items.some((i) => i.reviewStatus !== "rejected" && tableCodeOf(i) !== null);
}

/**
 * The lines the pricing shows and exports. Each table line keeps the id of the takeoff line it came from (so a price
 * typed on it goes back to that line); a line with no price takes the table's. The table's items with no line follow as
 * rows of their own (ids «table-row-6.4»), and «8.3» (laying the blocks) takes the block area when it has no line.
 */
export function pricingLines(items: TakeoffItem[], book: PriceBook | undefined, on: boolean): TakeoffItem[] {
  if (!on) return items;
  const found = new Set<string>();
  const out = items.map((it) => {
    if (it.reviewStatus === "rejected") return it;
    const code = tableCodeOf(it);
    const m = code ? byCode.get(code) : undefined;
    if (!m) return it;
    found.add(m.code);
    const e = tableEntry(m, book);
    const unitPrice = it.unitPrice > 0 ? it.unitPrice : e.price;
    return { ...it, category: sectionTitle(m.section), itemCode: m.code, description: e.name, unit: m.unit, unitPrice, totalPrice: Math.round((Number(it.quantity) || 0) * unitPrice * 100) / 100 };
  });
  const blocks = out.filter((i) => i.reviewStatus !== "rejected" && (i.itemCode === "8.1" || i.itemCode === "8.2") && SECTION_TITLES.has(i.category)).reduce((a, i) => a + (Number(i.quantity) || 0), 0);
  for (const m of STANDARD_ITEMS) {
    if (found.has(m.code)) continue;
    const e = tableEntry(m, book);
    const quantity = m.code === "8.3" ? Math.round(blocks * 100) / 100 : 0;
    out.push({
      id: `${TABLE_ROW_PREFIX}${m.code}`, sheetId: "", itemCode: m.code, description: e.name, category: sectionTitle(m.section),
      dimensionType: m.unit === "م³" ? "volume" : m.unit === "م²" ? "area" : "count", location: "", count: 1, quantity, unit: m.unit,
      unitPrice: e.price, totalPrice: Math.round(quantity * e.price * 100) / 100, extractionSource: "manual_input", isVerified: true, reviewStatus: "approved",
    } as TakeoffItem);
  }
  return out;
}

/** A real line for a table row whose quantity the person typed in pricing. */
export function lineFromTableRow(code: string, quantity: number, unitPrice: number, book?: PriceBook): TakeoffItem | null {
  const m = byCode.get(code);
  if (!m) return null;
  const e = tableEntry(m, book);
  return {
    id: `table-line-${m.code}-${Date.now()}`, sheetId: "", itemCode: m.code, description: e.name, category: sectionTitle(m.section),
    dimensionType: m.unit === "م³" ? "volume" : m.unit === "م²" ? "area" : "count", location: "", count: 1, quantity, unit: m.unit,
    unitPrice, totalPrice: Math.round(quantity * unitPrice * 100) / 100, extractionSource: "manual_input", reviewStatus: "approved", isVerified: true,
  } as TakeoffItem;
}
