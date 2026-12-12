/** 8.118: app settings kept on the device — defaults, bad values corrected, and new projects start with them. */
import { strict as assert } from "node:assert";
const store = new Map<string, string>();
(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
const { getSettings, saveSettings, DEFAULT_SETTINGS } = await import("../src/utils/appSettings");
const { newProjectRecord } = await import("../src/utils/newProject");
assert.deepEqual(getSettings(), DEFAULT_SETTINGS);
assert.equal(newProjectRecord(0).metadata.taxRate, 15);
saveSettings({ newCurrency: "AED", newCurrencySymbol: "د.إ", newTaxRate: 5, strokeSeconds: 90 });
const p = newProjectRecord(0).metadata;
assert.equal(p.currency, "AED"); assert.equal(p.currencySymbol, "د.إ"); assert.equal(p.taxRate, 5);
store.set("qto-app-settings", JSON.stringify({ strokeSeconds: 7, newTaxRate: 500 }));
assert.equal(getSettings().strokeSeconds, 45, "an unknown reading time falls back");
assert.equal(getSettings().newTaxRate, 15, "an impossible tax rate falls back");
store.set("qto-app-settings", "not json");
assert.deepEqual(getSettings(), DEFAULT_SETTINGS);
console.log("app_settings ok");
