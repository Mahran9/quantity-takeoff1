// App language (Arabic, the default, or English).
// The Arabic text itself is the key: t("نص") returns it unchanged in Arabic and its English entry in English,
// so Arabic output stays exactly as it was. Placeholders are written {0}, {1}… (or {name}) in both languages.
import { EN } from "./i18n/en";

export type Lang = "ar" | "en";
const KEY = "qto-lang";

function readLang(): Lang {
  try {
    if (typeof window !== "undefined" && window.localStorage?.getItem(KEY) === "en") return "en";
    // Scripts (bench) can run in English to check that quantities do not depend on the language.
    if (typeof window === "undefined" && typeof process !== "undefined" && process.env?.QTO_LANG === "en") return "en";
  } catch { /* private mode / node */ }
  return "ar";
}

let lang: Lang = readLang();

export function getLang(): Lang {
  return lang;
}
export const isEn = () => lang === "en";
export const dir = () => (lang === "en" ? "ltr" : "rtl");

/** Only for tests and scripts: change the language without saving or reloading. */
export function setLangForTests(l: Lang) {
  lang = l;
}

/** The app's name in the browser tab, in the language of the interface. */
export const APP_TITLE = { ar: "حصر الكميات — جداول الكميات من المخططات", en: "Quantity Takeoff — BOQ from drawings" } as const;

/** Sets <html lang/dir> and the tab title to the current language. */
export function applyLang() {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("lang", lang);
  document.documentElement.setAttribute("dir", dir());
  document.title = APP_TITLE[lang];
}

/** Saves the choice and reloads, so every screen, list and generated label is built in the new language. */
export function setLang(l: Lang) {
  try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
  lang = l;
  applyLang();
  window.location.reload();
}

type Params = Record<string, string | number> | (string | number)[];

function fill(s: string, params?: Params): string {
  if (!params) return s;
  const p = params as Record<string, string | number>;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in p ? String(p[k]) : m));
}

/** Nouns written after a count in the English strings: "1 sheets" reads "1 sheet". */
const PLURALS = new Set("items times elements sheets lines columns marks frames files dimensions footings bays bars points phases openings matches layers characters bolts warnings units texts sets rows projects plates parts pages numbers notes necks errors entries entities corners copies areas tables rods sections members days labels beams symbols shapes paths blocks values steps rooms doors windows measurements markups".split(" "));
const singular = (w: string) => (/ies$/.test(w) ? w.slice(0, -3) + "y" : /(ch|sh|x|ss)es$/.test(w) ? w.slice(0, -2) : w.slice(0, -1));

/** English fill: a placeholder equal to 1 makes the listed plural noun right after it singular. */
function fillEn(s: string, params?: Params): string {
  if (!params) return s;
  const p = params as Record<string, string | number>;
  return s.replace(/\{(\w+)\}(?: ([a-z]+)\b)?/g, (m, k: string, w?: string) => {
    if (!(k in p)) return m;
    const v = String(p[k]);
    if (!w) return v;
    return `${v} ${v === "1" && PLURALS.has(w) ? singular(w) : w}`;
  });
}

/** Translate an Arabic UI string. */
export function t(ar: string, params?: Params): string {
  if (lang === "en") {
    const en = EN[ar];
    if (en !== undefined) return fillEn(en, params);
  }
  return fill(ar, params);
}

const AR_LETTER = /[ء-ي]/;
const AR_LETTERS = /[ء-ي]/g;

/**
 * Sentences the app wrote while it was in Arabic (an item's description, formula and evidence, a drawing's warnings and
 * scale note) are stored as filled-in text. Each English entry with placeholders becomes a pattern over its Arabic key,
 * so «تم تجاهل 311 عنصراً مكرراً …» is shown as «311 duplicate elements …». Only keys with enough Arabic words of their
 * own take part, the most specific first, so a bare «{0} {1}» never matches anything.
 */
type Template = { re: RegExp; names: string[]; en: string; probe: string; lit: number };
let TEMPLATES: Template[] | null = null;
function templates(): Template[] {
  if (TEMPLATES) return TEMPLATES;
  const out: Template[] = [];
  for (const [ar, en] of Object.entries(EN)) {
    if (!/\{\w+\}/.test(ar)) continue;
    const chunks = ar.split(/\{\w+\}/);
    const lit = (chunks.join("").match(AR_LETTERS) || []).length;
    if (lit < 4) continue;
    const names = [...ar.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const body = chunks.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)");
    const probe = chunks.reduce((a, c) => (c.trim().length > a.length ? c.trim() : a), "");
    out.push({ re: new RegExp(`^${body}$`), names, en, probe, lit });
  }
  out.sort((a, b) => b.lit - a.lit);
  TEMPLATES = out;
  return out;
}

const fromStored = new Map<string, string>();
function enOfSentence(value: string, depth: number): string {
  const cached = fromStored.get(value);
  if (cached !== undefined) return cached;
  let res = value;
  for (const tp of templates()) {
    if (tp.probe && !value.includes(tp.probe)) continue;
    const m = tp.re.exec(value);
    if (!m) continue;
    const p: Record<string, string> = {};
    tp.names.forEach((n, i) => { p[n] = enOf(m[i + 1], depth + 1); });
    res = fillEn(tp.en, p);
    break;
  }
  // Several sentences joined into one line («…؛ …»): each part on its own.
  if (res === value && depth < 2) {
    for (const [sep, out] of [["؛ ", "; "], [" · ", " · "], [" — ", " — "]] as const) {
      if (!value.includes(sep)) continue;
      const parts = value.split(sep).map((x) => enOf(x, depth + 1));
      const joined = parts.join(out);
      if (joined !== value.split(sep).join(out)) { res = joined; break; }
    }
  }
  if (fromStored.size > 5000) fromStored.clear();
  fromStored.set(value, res);
  return res;
}

/** English of a stored value; a numbered section title («1. أعمال الهيكل الحديدي») keeps its number. */
function enOf(value: string, depth = 0): string {
  const hit = EN[value];
  if (hit !== undefined) return hit;
  const m = /^(\s*\d{1,3}\s*[.\-)]\s*)(.+)$/.exec(value);
  if (m && EN[m[2].trim()] !== undefined) return m[1] + EN[m[2].trim()];
  if (depth > 2 || !AR_LETTER.test(value)) return value;
  return enOfSentence(value, depth);
}

/** Translate a value that may be stored data (a category, a unit, a saved label): unknown text is returned unchanged. */
export function td(value: string | undefined | null): string {
  if (value == null) return "";
  if (lang !== "en") return value;
  return enOf(value);
}

/** A stored value in a document's own language (a quotation can be Arabic or English whatever the app language). */
export function inLang(docLang: Lang, value: string | undefined | null): string {
  if (value == null) return "";
  return docLang === "en" ? enOf(value) : value;
}

/** Date locale: Arabic month names with Latin digits (as before), or English. */
export const dateLocale = () => (lang === "en" ? "en-GB" : "ar-SA-u-nu-latn");
/** Number locale for the few places that wrote Arabic-Indic digits. */
export const arNumLocale = () => (lang === "en" ? "en-US" : "ar-SA");

/**
 * A project's name as shown: the default name given at creation («مشروع جديد», or «New project» when it was created in
 * English) follows the interface language; a name the person typed is shown as typed.
 */
export function projectTitle(name?: string): string {
  const n = (name || "").trim();
  return !n || n === "مشروع جديد" || n === "New project" ? t("مشروع جديد") : n; // i18n-keep
}
