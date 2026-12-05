/**
 * Loads a lazily-built chunk. After a new deployment, an old cached page may still point to a chunk that no longer
 * exists ("Failed to fetch dynamically imported module"). In that case we clear the offline cache once and reload
 * so the user gets the new version instead of a raw browser error.
 */
import { t } from "../i18n";
/**
 * The page belongs to an older deployment (a file it needs is gone from the server): clear the offline cache and reload
 * once, so the current version loads. Returns false when that was already tried in this tab (nothing is done then).
 */
export async function recoverStaleBuild(): Promise<boolean> {
  const key = "qto-chunk-recovery";
  let already = false;
  try {
    already = sessionStorage.getItem(key) === "1";
    sessionStorage.setItem(key, "1");
  } catch {
    /* storage unavailable */
  }
  if (already || typeof window === "undefined") return false;
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = (await caches?.keys?.()) || [];
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    /* ignore */
  }
  window.location.reload();
  return true;
}

export async function importWithRecovery<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch (err) {
    if (await recoverStaleBuild()) return new Promise<T>(() => undefined); // page is reloading
    throw new Error(t("تعذر تحميل جزء من التطبيق. أغلق التطبيق وافتحه من جديد (أو امسح بيانات الموقع) ثم أعد المحاولة."));
  }
}
