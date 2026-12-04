/**
 * Arabic written with keyboard-mapped CAD fonts (sosa.shx, JADID.shx, xarb.shx… common in Gulf drawings).
 *
 * The file does not hold Arabic letters: it holds the Latin keys pressed on an Arabic keyboard, and the font draws
 * an Arabic shape for each key. Read without that font the text is gibberish ("Hgp]d] HgstgD" for «الحديد السفلي»).
 * Each key stands for the letter printed on it in the Arabic (101) layout; with Shift the font draws the same letter
 * in another form (end of word, wide), so a shifted key reads as its unshifted letter. Exceptions seen in real
 * drawings: X = أ, B / b = لا. Runs of backslashes are kashida (stretching) and are dropped.
 */

const LOWER: Record<string, string> = {
  q: "ض", w: "ص", e: "ث", r: "ق", t: "ف", y: "غ", u: "ع", i: "ه", o: "خ", p: "ح", "[": "ج", "]": "د",
  a: "ش", s: "س", d: "ي", f: "ب", g: "ل", h: "ا", j: "ت", k: "ن", l: "م", ";": "ك", "'": "ط",
  z: "ئ", x: "ء", c: "ؤ", v: "ر", b: "لا", n: "ى", m: "ة", ",": "و", ".": "ز", "/": "ظ", "`": "ذ",
};
/** Shifted symbol keys and the unshifted key they share. */
const SHIFTED: Record<string, string> = { "{": "[", "}": "]", ":": ";", '"': "'", "<": ",", ">": ".", "?": "/", "~": "`" };
/**
 * Keys outside the keyboard rows, and bytes above 127 (they reach us read as Windows-1256 characters), each checked
 * on real words: î الغطاء/البدء, ’ الأعمدة/الأبعاد, چ رشه, ç الإنشائية, and in JADID ق أوزان, و الإنشائية, ي بالمياه.
 */
const SPECIAL: Record<string, string> = {
  X: "أ", B: "لا", "è": "Ø", "|": "و",
  "î": "ء", "’": "لأ", "چ": "ه", "ç": "ئ", "ق": "أ", "و": "لإ", "ي": "ه",
};

function letterOf(ch: string): string | null {
  if (SPECIAL[ch]) return SPECIAL[ch];
  if (LOWER[ch]) return LOWER[ch];
  if (SHIFTED[ch]) return LOWER[SHIFTED[ch]];
  if (ch >= "A" && ch <= "Z") return LOWER[ch.toLowerCase()] ?? null;
  return null;
}

const isDigit = (c: string | undefined) => !!c && c >= "0" && c <= "9";

/** Decodes plain characters (no CAD codes inside). `.`, `,`, `/` between two digits stay numbers (0.20, 1/50). */
function decodePlain(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") {
      let j = i;
      while (s[j + 1] === "\\") j++;
      out += j > i ? "" : "/"; // kashida run dropped; a lone backslash is the slash of "8 / م"
      i = j;
      continue;
    }
    if ((ch === "." || ch === "," || ch === "/") && isDigit(s[i - 1]) && isDigit(s[i + 1])) { out += ch; continue; }
    // drawn as-is right to left, so brackets were typed mirrored ") … ("; real Arabic text mirrors them itself
    if (ch === "(" || ch === ")") { out += ch === "(" ? ")" : "("; continue; }
    const a = letterOf(ch);
    out += a ?? ch;
  }
  return out;
}

/** Font files that map Arabic onto keyboard keys. */
const AR_FONT = /^(sosa|jadid|xarb|araby|arabic|arb|arab|naskh|nasx|kufi|farsi|diwani|thuluth|ruqaa)/i;
export function isKeyboardArabicFont(fontFile: string | undefined | null): boolean {
  if (!fontFile) return false;
  const base = String(fontFile).split(/[\\/]/).pop() || "";
  return AR_FONT.test(base);
}

/** CAD codes that are not text: %%c-style specials in TEXT; \X…; codes, \P etc. in MTEXT. */
function stripCodes(s: string): string {
  // Braces group formatting only in a string that has MTEXT codes; elsewhere { and } are the keys ج and د.
  const mtext = /\\[ACcFfHhQqTtWwpSPLlOoKkNX~]/.test(s);
  const out = s
    .replace(/%%(\d{3}|[a-zA-Z%])/g, " ")
    .replace(/\\[ACcFfHhQqTtWwpS][^;]*;/g, " ")
    .replace(/\\[PLlOoKkNX~]/g, " ");
  return mtext ? out.replace(/[{}]/g, " ") : out;
}

/**
 * Text that reads as keyboard-mapped Arabic even without knowing its font (DXF files, or a style whose font was
 * swapped to Arial): most of its words start with "Hg" (ال), carry an end-form capital after small letters
 * ("HgsrT"), or have key symbols inside the word ("ul,]", "{sv", "sl;"). English text has none of these.
 */
export function looksKeyboardArabic(text: string): boolean {
  const found: string[] = stripCodes(text).match(/[A-Za-z\[\]{};'`~,<>:"]+/g) || [];
  const words = found.filter((w) => (w.match(/[A-Za-z]/g) || []).length >= 2);
  if (!words.length) return false;
  let m = 0;
  for (const w of words) {
    if (
      /^H[gB]/.test(w) || /[a-z][A-Z]$/.test(w) ||
      /[A-Za-z][\[\]{};'`~,<>:"][A-Za-z\[\]{}`~]/.test(w) || (w.match(/[\[\]{};`~<>]/g) || []).length >= 2 ||
      /^[\[\]{}`~][A-Za-z]/.test(w) || /[A-Za-z][\]};]$/.test(w)
    ) m++;
  }
  return m * 2 >= words.length && (m >= 2 || (words.length === 1 && words[0].length >= 3));
}

let cp1256: TextDecoder | null | undefined;
/** A %%nnn byte code (128–255) as the letter the Arabic font draws for it, or null. */
function byteLetter(code: number): string | null {
  if (code < 128 || code > 255) return null;
  if (cp1256 === undefined) { try { cp1256 = new TextDecoder("windows-1256"); } catch { cp1256 = null; } }
  if (!cp1256) return null;
  const ch = cp1256.decode(new Uint8Array([code]));
  return SPECIAL[ch] ?? null;
}

/** Decodes a TEXT string, keeping %%c, %%u… codes for the usual cleaner. */
function decodeText(s: string): string {
  let out = "", i = 0;
  while (i < s.length) {
    const m = /^%%(\d{3}|[a-zA-Z%])/.exec(s.slice(i));
    if (m) { const b = /^\d{3}$/.test(m[1]) ? byteLetter(Number(m[1])) : null; out += b ?? m[0]; i += m[0].length; continue; }
    let j = i;
    while (j < s.length && !s.startsWith("%%", j)) j++;
    if (j === i) j = i + 1;
    out += decodePlain(s.slice(i, j));
    i = j;
  }
  return out;
}

/**
 * Decodes an MTEXT string: formatting codes are kept, braces group, and a \f font switch inside the text decides
 * whether that group is keyboard Arabic (a group switched to Arial stays as written).
 */
function decodeMText(s: string, arabic: boolean): string {
  let out = "";
  const stack: boolean[] = [];
  let cur = arabic, buf = "";
  const flush = () => { if (buf) { out += cur ? decodeText(buf) : buf; buf = ""; } };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") {
      const n = s[i + 1];
      if (n === "\\" || n === "{" || n === "}") {
        // escaped literal: a backslash run is kashida; braces are the keys { } (ج د)
        buf += n; // one literal character
        i++;
        continue;
      }
      if (n && /[ACcFfHhQqTtWwpS]/.test(n)) {
        const end = s.indexOf(";", i);
        if (end < 0) { buf += s.slice(i); break; }
        flush();
        const code = s.slice(i, end + 1);
        if (n === "f" || n === "F") cur = isKeyboardArabicFont(code.slice(2).split("|")[0]); // a group switched to Arial stays Latin
        out += code;
        i = end;
        continue;
      }
      if (n && /[PLlOoKkNX~]/.test(n)) { flush(); out += ch + n; i++; continue; }
      buf += ch;
      continue;
    }
    if (ch === "{") { flush(); stack.push(cur); out += ch; continue; }
    if (ch === "}") { flush(); cur = stack.length ? stack.pop()! : arabic; out += ch; continue; }
    buf += ch;
  }
  flush();
  return out;
}

/** Numbers typed backwards (fonts such as JADID draw the whole line right to left, digits too): "82" → "28". */
function unreverseNumbers(s: string): string {
  // CAD codes (%%130, \H0.7x;) keep their digits
  return s.split(/(%%\d{3}|\\[A-Za-z][^;]*;)/).map((p, i) => (i % 2 ? p : p.replace(/\d+(?:\.\d+)*/g, (n) => n.split("").reverse().join("")))).join("");
}

/** Fonts that draw digits right to left too, so their numbers are stored backwards. */
const REVERSED_DIGITS = /^jadid/i;

/** A note's last "0" after the words is the font's full stop. */
const fullStop = (s: string) => s.replace(/([\u0600-\u06FF()])(\s+)0(\s*)$/, "$1.$3");

export function decodeKeyboardArabic(text: string, mtext = false, reverseDigits = false): string {
  const out = fullStop(mtext ? decodeMText(text, true) : decodeText(text));
  return reverseDigits ? unreverseNumbers(out) : out;
}

const TEXT_TYPES = new Set(["TEXT", "MTEXT", "ATTRIB", "ATTDEF"]);

/**
 * Turns keyboard-mapped Arabic texts of a parsed drawing (dxf-parser shape) into Arabic letters, in place.
 * `styleFonts`: text style name (lower case) → font file, when the reader knows the styles (DWG). Returns how many
 * texts were changed.
 */
export function fixArabicCadTexts(parsed: any, styleFonts: Map<string, string> = new Map()): number {
  let n = 0;
  const fix = (e: any) => {
    if (!e || !TEXT_TYPES.has(e.type)) return;
    const raw = e.text ?? e.string;
    if (typeof raw !== "string" || !/[A-Za-z\[\]{};',.<>`~\\]/.test(raw)) return;
    const font = e.styleName ? styleFonts.get(String(e.styleName).toLowerCase()) : undefined;
    const mt = e.type === "MTEXT";
    const byFont = isKeyboardArabicFont(font);
    // An MTEXT may switch to an Arabic font inline even when its style is Latin.
    const inline = mt && /\\f(sosa|jadid|xarb|araby|arabic|arb|arab|naskh|nasx|kufi|farsi|diwani|thuluth|ruqaa)/i.test(raw);
    if (!byFont && !inline && !looksKeyboardArabic(raw)) return;
    const base = String(font || "").split(/[\\/]/).pop() || "";
    let out = fullStop(mt ? decodeMText(raw, byFont || !inline) : decodeText(raw));
    if (byFont && REVERSED_DIGITS.test(base)) out = unreverseNumbers(out);
    // These fonts write right to left: the insertion point is where the Arabic starts, on its right.
    if (out !== raw) { if (e.text !== undefined) e.text = out; else e.string = out; e.rtl = true; n++; }
  };
  for (const e of parsed?.entities || []) fix(e);
  for (const b of Object.values(parsed?.blocks || {}) as any[]) for (const e of b?.entities || []) fix(e);
  return n;
}
