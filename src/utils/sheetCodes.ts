/** First free `${prefix}-NN` (PDF-01, CAD-01, IMG-01…). */
export function nextFreeCode(prefix: string, taken: Iterable<string>): string {
  const t = new Set(taken);
  for (let i = 1; ; i++) {
    const c = `${prefix}-${String(i).padStart(2, "0")}`;
    if (!t.has(c)) return c;
  }
}

/** Keeps every sheet code unique within the project: a taken code gets the next free number. */
export function uniquifyCodes<T extends { code: string }>(sheets: T[], taken: Iterable<string>): T[] {
  const t = new Set(taken);
  return sheets.map((s) => {
    let code = s.code;
    if (t.has(code)) {
      const base = code.replace(/-\d+$/, "");
      code = nextFreeCode(base, t);
    }
    t.add(code);
    return code === s.code ? s : { ...s, code };
  });
}
