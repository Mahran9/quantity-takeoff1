/**
 * App-wide settings kept on this device (not in any project): how drawings are read at upload and what a new project
 * starts with. The theme and the language keep their own keys (theme.ts, i18n.ts).
 */
export interface AppSettings {
  /** Read text drawn as lines (CAD SHX fonts) at upload: marks, schedules and dimension numbers of PDFs with no text. */
  strokeReading: boolean;
  /** Seconds one sheet may spend on that reading (longer finds more on dense sheets; the upload waits for it). */
  strokeSeconds: 20 | 45 | 90;
  /** A new project's currency (ISO code), its stored symbol, and its tax rate (%). */
  newCurrency: string;
  newCurrencySymbol: string;
  newTaxRate: number;
}

const KEY = "qto-app-settings";
export const DEFAULT_SETTINGS: AppSettings = { strokeReading: true, strokeSeconds: 45, newCurrency: "SAR", newCurrencySymbol: "ر.س", newTaxRate: 15 };

export function getSettings(): AppSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    const s = { ...DEFAULT_SETTINGS, ...(raw && typeof raw === "object" ? raw : {}) } as AppSettings;
    if (![20, 45, 90].includes(s.strokeSeconds)) s.strokeSeconds = 45;
    if (!(s.newTaxRate >= 0 && s.newTaxRate <= 100)) s.newTaxRate = DEFAULT_SETTINGS.newTaxRate;
    return s;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const next = { ...getSettings(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: kept for this session only */ }
  return next;
}
