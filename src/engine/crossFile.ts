/**
 * One drawing set uploaded twice — as its DWG/DXF and as a PDF printed from it — must not be counted twice.
 *
 * A PDF page is the same drawing as a CAD file when its repeated member marks (F7 ×2, C3 ×6 …) are written at least as
 * often in that CAD file (see sameDrawingAs). For each item the CAD file gives (footings, blinding,
 * footing rebar, tie beams, ground beams, columns, necks), the PDF page's line for the same item is dropped: the CAD
 * geometry carries the true sizes. The CAD line says so and shows the PDF's figure for comparison. An item read only
 * from the PDF stays.
 */
import type { BlueprintSheet } from "../types";
import type { Candidate } from "./candidate";
import { t } from "../i18n";

/** A member mark written on a drawing: F7, CF2, C3, TB1, GB10, B12, NC1 … */
const MARK = /^[A-Z]{1,3}\d{1,3}$/;

/** The kind of item a line is, across the CAD and PDF readers (null: not compared). */
export function itemKind(c: Candidate): string | null {
  const id = c.id;
  if (/^cadf-\d+-rc$|^sch-footing-rc$/.test(id)) return "footing-rc";
  if (/^cadf-\d+-pc$|^sch-footing-pc$/.test(id)) return "footing-pc";
  if (/^cadfr-|^sch-footing-rebar/.test(id)) return "footing-rebar";
  if (/^cadm-\d+-(TB|SF)|^rcb-(TB|SF)\d*$/.test(id)) return "tie-beam";
  if (/^cadm-\d+-GB|^rcb-GB\d*$/.test(id)) return "ground-beam";
  if (/^cadm-\d+-C$|^sch-columns$/.test(id)) return "columns";
  if (/^cadm-\d+-N$|^sch-necks$/.test(id)) return "necks";
  return null;
}

/** Times each mark is written in a CAD drawing (model space and blocks). */
export function cadMarkCounts(sheet: BlueprintSheet): Map<string, number> {
  const out = new Map<string, number>();
  const parsed = sheet.dxfData?.parsedData;
  const add = (list: any[]) => {
    for (const e of list || []) {
      if (e?.type !== "TEXT" && e?.type !== "MTEXT") continue;
      const s = String(e.text ?? "").replace(/\\[A-Za-z][^;]*;|[{}]/g, "").trim().toUpperCase();
      if (MARK.test(s)) out.set(s, (out.get(s) || 0) + 1);
    }
  };
  add(parsed?.entities);
  for (const b of Object.values(parsed?.blocks || {}) as any[]) add(b?.entities);
  return out;
}

/** Times each mark is written on a PDF page. */
export function pageMarkCounts(sheet: BlueprintSheet): Map<string, number> {
  const out = new Map<string, number>();
  for (const tk of sheet.visualTokens || []) {
    const s = tk.text.trim().toUpperCase();
    if (MARK.test(s)) out.set(s, (out.get(s) || 0) + 1);
  }
  return out;
}

/**
 * The CAD drawing a PDF page was printed from. Every building has F1, C1 and GB1, and common sizes, so neither marks nor
 * dimensions alone tell two drawings apart; how often each mark is written does: the page's repeated marks (at least
 * three, each written twice or more, twelve labels in all) must, for 80% of them, be written at least as often in the
 * CAD file.
 */
export function sameDrawingAs(pdf: BlueprintSheet, cads: { sheet: BlueprintSheet; counts: Map<string, number> }[]): BlueprintSheet | null {
  const page = [...pageMarkCounts(pdf).entries()].filter(([, n]) => n >= 2);
  if (page.length < 3 || page.reduce((a, [, n]) => a + n, 0) < 12) return null;
  let best: { sheet: BlueprintSheet; share: number } | null = null;
  for (const c of cads) {
    const ok = page.filter(([m, n]) => (c.counts.get(m) || 0) >= n).length;
    const share = ok / page.length;
    if (share >= 0.8 && (!best || share > best.share)) best = { sheet: c.sheet, share };
  }
  return best?.sheet ?? null;
}

export function dropCrossFileCopies(sheets: BlueprintSheet[], perSheet: { sheetId: string; cands: Candidate[] }[]): number {
  const cads = sheets.filter((s) => s.dxfData).map((sheet) => ({ sheet, counts: cadMarkCounts(sheet) }));
  if (!cads.length) return 0;
  let dropped = 0;
  for (const pdf of sheets) {
    if (pdf.dxfData || pdf.fileType !== "pdf") continue;
    const cad = sameDrawingAs(pdf, cads);
    if (!cad) continue;
    const cadLines = perSheet.find((f) => f.sheetId === cad.id)?.cands || [];
    const page = perSheet.find((f) => f.sheetId === pdf.id);
    if (!page) continue;
    page.cands = page.cands.filter((c) => {
      const k = itemKind(c);
      const keep = k && cadLines.find((x) => itemKind(x) === k);
      if (!keep) return true;
      keep.checks = [...keep.checks, t("نفس المخطط مرفوع أيضاً PDF ({0}) وفيه {1} {2}؛ حُسب مرة واحدة من ملف CAD", [pdf.code, Math.round(c.quantity * 1000) / 1000, c.unit])];
      dropped++;
      return false;
    });
  }
  return dropped;
}
