/** Save a file the person asked for. In a browser it is a normal download; inside the Android app (Capacitor) a blob link
 *  does nothing, so the file is written to the app's cache and handed to the phone's share sheet (save to Files, WhatsApp, email…). */
import { t, dir } from "../i18n";
type CapacitorGlobal = { isNativePlatform?: () => boolean; registerPlugin?: (name: string) => any };

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** A small message at the bottom of the screen, so a save never looks like "nothing happened". */
export function notify(text: string, bad = false) {
  try {
    let el = document.getElementById("qto-save-note");
    if (!el) {
      el = document.createElement("div");
      el.id = "qto-save-note";
      el.setAttribute("dir", dir());
      el.style.cssText = "position:fixed;left:12px;right:12px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:99999;padding:12px 14px;border-radius:12px;font:600 14px/1.6 system-ui,sans-serif;color:#fff;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.35)";
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.background = bad ? "#b3261e" : "#0f766e";
    el.style.display = "block";
    const node = el;
    window.setTimeout(() => { if (node.textContent === text) node.style.display = "none"; }, bad ? 12000 : 3500);
  } catch { /* no DOM */ }
}

export async function saveBlob(blob: Blob, fileName: string): Promise<void> {
  notify(t("جارٍ تجهيز الملف…"));
  const cap = (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (cap?.isNativePlatform?.() && cap.registerPlugin) {
    const Filesystem = cap.registerPlugin("Filesystem");
    const Share = cap.registerPlugin("Share");
    const safe = fileName.replace(/[\\/:*?"<>|]+/g, "_");
    try {
      const written = await Filesystem.writeFile({ path: safe, data: await toBase64(blob), directory: "CACHE", recursive: true });
      await Share.share({ title: safe, text: safe, url: written.uri, dialogTitle: t("حفظ أو إرسال الملف") });
    } catch (e) {
      const msg = String((e as { message?: string })?.message || e);
      if (/cancel/i.test(msg)) return;
      notify(t("تعذّر حفظ الملف: ") + msg, true);
      return;
    }
    notify(t("تم تجهيز الملف"));
    return;
  }
  notify(t("تم تجهيز الملف"));
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
