/** Save a file the person asked for. In a browser it is a normal download; inside the Android app (Capacitor) a blob link
 *  does nothing, so the file is written to the app's cache and handed to the phone's share sheet (save to Files, WhatsApp, email…). */
type CapacitorGlobal = { isNativePlatform?: () => boolean; registerPlugin?: (name: string) => any };

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function saveBlob(blob: Blob, fileName: string): Promise<void> {
  const cap = (globalThis as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (cap?.isNativePlatform?.() && cap.registerPlugin) {
    const Filesystem = cap.registerPlugin("Filesystem");
    const Share = cap.registerPlugin("Share");
    const safe = fileName.replace(/[\\/:*?"<>|]+/g, "_");
    try {
      const written = await Filesystem.writeFile({ path: safe, data: await toBase64(blob), directory: "CACHE", recursive: true });
      await Share.share({ title: safe, text: safe, url: written.uri, dialogTitle: "حفظ أو إرسال الملف" });
    } catch (e) {
      const msg = String((e as { message?: string })?.message || e);
      if (/cancel/i.test(msg)) return;
      globalThis.alert?.("تعذّر حفظ الملف: " + msg);
    }
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
