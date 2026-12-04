import React, { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { t } from "../i18n";

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 end-4 z-50 flex items-center gap-2 rounded-xl bg-slate-900 border border-amber-500/40 px-3.5 py-2 text-xs font-medium text-amber-300 shadow-xl shadow-black/40 animate-in slide-in-from-bottom-2">
      <WifiOff className="w-4 h-4 text-amber-400 animate-pulse" />
      <span>{t("وضع عدم الاتصال — يتم تشغيل التطبيق من الذاكرة المحلية المخزنة (PWA Cache).")}</span>
    </div>
  );
};
