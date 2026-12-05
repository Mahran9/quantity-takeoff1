import React, { useEffect, useState } from "react";
import { RefreshCw, CheckCircle2, ArrowUpCircle, WifiOff } from "lucide-react";
import { APP_BUILD, APP_VERSION } from "./Nav";
import { t } from "../i18n";

type Deployed = { version: string; build?: string; date?: string };
type State = "checking" | "latest" | "newer" | "unknown";

/** 8.10.2 vs 8.9.0: compares the numbers, not the text. */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0), pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

/**
 * Drops the offline copy of the app (service worker and its caches) and reloads from the server, so the version
 * deployed on Cloudflare Workers is the one that runs. Saved projects (IndexedDB, local storage) are not touched.
 */
export async function refreshApp() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = (await caches?.keys?.()) || [];
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    /* reload anyway */
  }
  window.location.reload();
}

/**
 * The version running on this device, checked against the deployed one (version.json, never cached), with the button
 * that brings the deployed version in. `compact`: one line for a footer.
 */
export const AppUpdateCard: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const [state, setState] = useState<State>("checking");
  const [deployed, setDeployed] = useState<Deployed | null>(null);
  const [busy, setBusy] = useState(false);

  const check = async () => {
    setState("checking");
    try {
      const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
      const d = (await r.json()) as Deployed;
      if (!r.ok || !d?.version) throw new Error("no version");
      setDeployed(d);
      setState(isNewer(d.version, APP_VERSION) ? "newer" : "latest");
    } catch {
      setState("unknown"); // offline, or a local build without version.json
    }
  };
  useEffect(() => { void check(); }, []);

  const update = () => { setBusy(true); void refreshApp(); };
  const status =
    state === "checking" ? <span className="text-slate-500">{t("جارٍ التحقق من آخر إصدار…")}</span>
    : state === "latest" ? <span className="flex items-center gap-1 font-bold text-teal-700"><CheckCircle2 className="h-3.5 w-3.5" />{t("هذا أحدث إصدار منشور")}</span>
    : state === "newer" ? <span className="flex items-center gap-1 font-bold text-amber-800"><ArrowUpCircle className="h-3.5 w-3.5" />{t("يتوفر الإصدار {0}", [deployed!.version])}</span>
    : <span className="flex items-center gap-1 text-slate-500"><WifiOff className="h-3.5 w-3.5" />{t("تعذّر التحقق الآن (بلا إنترنت؟)")}</span>;

  const button = (
    <button onClick={update} disabled={busy}
      className={`flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-3 text-[13px] font-bold disabled:opacity-60 ${state === "newer" ? "qto-cta" : "border border-slate-300 text-slate-700"}`}>
      <RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />
      {busy ? t("جارٍ التحديث…") : state === "newer" ? t("تحديث الآن") : t("تحديث التطبيق")}
    </button>
  );

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
        <span className="font-bold text-slate-700">{t("الإصدار")} <span className="font-mono" dir="ltr">{APP_VERSION}</span></span>
        {status}
        {button}
      </div>
    );
  }
  return (
    <section className={`rounded-2xl border p-3.5 ${state === "newer" ? "border-amber-400 bg-amber-50" : "border-slate-200"}`} aria-label={t("إصدار التطبيق")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[15px] font-extrabold text-slate-900">{t("الإصدار")} <span className="font-mono" dir="ltr">{APP_VERSION}</span></div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-500" dir="ltr">{APP_BUILD}</div>
          <div className="mt-1 text-[12.5px]">{status}</div>
        </div>
        {button}
      </div>
      <p className="mt-2 text-[11.5px] leading-5 text-slate-500">{t("التحديث يمسح النسخة المحفوظة من التطبيق على هذا الجهاز ويحمّل المنشورة الآن. مشاريعك المحفوظة لا تتأثر.")}</p>
    </section>
  );
};
