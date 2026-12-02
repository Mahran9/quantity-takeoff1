/**
 * The drawn geometry of a PDF page, kept after upload so the takeoff tools in the drawing viewer can work on the real
 * vector lines (count every identical symbol, total the length of similar lines, take the area of a closed shape).
 * Coordinates are fractions (0–1) of the rendered page image, so they line up with what the person sees, rotation
 * included. Stored in IndexedDB under a key computed from the page's own content, so the viewer finds it again from the
 * sheet alone.
 */
import type { PdfPath } from "./pdfVector";

export interface PageGeometry {
  key: string;
  /** Rendered page size at scale 1, PDF points (after /Rotate): a fraction × this = points. */
  vpW: number;
  vpH: number;
  /** Path i owns coords[starts[i]*2 … starts[i+1]*2). */
  coords: Float32Array;
  starts: Uint32Array;
  color: Uint32Array;
  width: Float32Array;
  /** bit0 stroked, bit1 filled, bit2 dashed, bit3 closed. */
  flags: Uint8Array;
}

export const F_STROKED = 1, F_FILLED = 2, F_DASHED = 4, F_CLOSED = 8;

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/** Same key from the upload (page + its summary + its text) and from a saved sheet. */
export function pageGeometryKey(
  page: number,
  vector: { pageWidthPt: number; pageHeightPt: number; pageRotate?: number; groups?: unknown[] } | undefined | null,
  tokens: { text: string; source?: string }[] | undefined
): string {
  const texts = (tokens || []).filter((t) => !t.source || t.source === "pdf_text").map((t) => t.text).join("\u0001");
  const v = vector ? `${Math.round(vector.pageWidthPt)}x${Math.round(vector.pageHeightPt)}r${vector.pageRotate || 0}g${vector.groups?.length ?? 0}` : "nov";
  return `p${page}-${v}-${texts.length}-${fnv1a(texts)}`;
}

/** Build the page geometry from extracted paths and the page viewport transform at scale 1. */
export function buildPageGeometry(key: string, paths: PdfPath[], vpTransform: number[], vpW: number, vpH: number): PageGeometry {
  const [a, b, c, d, e, f] = vpTransform;
  let total = 0;
  for (const p of paths) total += p.points.length;
  const coords = new Float32Array(total * 2);
  const starts = new Uint32Array(paths.length + 1);
  const color = new Uint32Array(paths.length), width = new Float32Array(paths.length), flags = new Uint8Array(paths.length);
  let k = 0;
  paths.forEach((p, i) => {
    starts[i] = k;
    for (const [x, y] of p.points) {
      coords[k * 2] = (a * x + c * y + e) / vpW;
      coords[k * 2 + 1] = (b * x + d * y + f) / vpH;
      k++;
    }
    color[i] = parseInt(p.color || "0", 16) >>> 0;
    width[i] = p.lineWidth || 0;
    flags[i] = (p.stroked ? F_STROKED : 0) | (p.filled ? F_FILLED : 0) | (p.isDashed ? F_DASHED : 0) | (p.closed || p.isRect ? F_CLOSED : 0);
  });
  starts[paths.length] = k;
  return { key, vpW, vpH, coords, starts, color, width, flags };
}

const DB = "qto-geometry", STORE = "pages";
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    if (typeof indexedDB === "undefined") return rej(new Error("no indexedDB"));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: "key" }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export async function saveGeometry(g: PageGeometry): Promise<void> {
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(g);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

export async function loadGeometry(key: string): Promise<PageGeometry | null> {
  try {
    const db = await open();
    const g = await new Promise<PageGeometry | null>((res, rej) => {
      const r = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      r.onsuccess = () => res((r.result as PageGeometry) || null);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return g;
  } catch {
    return null;
  }
}
