import React from "react";
import { House, Layers, ListChecks, Receipt, Sun, Moon, BookOpen, Settings, DraftingCompass } from "lucide-react";
import { toggleTheme, effectiveTheme } from "../theme";
import { t as tr, getLang, setLang } from "../i18n";

declare const __APP_BUILD__: string;
export const APP_BUILD = typeof __APP_BUILD__ === "string" ? __APP_BUILD__ : "dev";
declare const __APP_VERSION__: string;
/** The app's version (package.json), shown with the build and compared with the deployed one. */
export const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";

/** «الرئيسية» is the list of projects ("projects"); opening one shows its folder ("home") inside «الرئيسية».
 *  sheets, items, contract and phases are screens of the open project, reached from its folder on «الرئيسية».
 *  The menu's «المخططات» (drawings) and «الكميات» (tables) are the libraries of every project. */
export type Tab = "projects" | "home" | "drawings" | "sheets" | "viewer" | "tables" | "items" | "price" | "contract" | "phases";

const TABS: { id: Tab; label: string; Icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "home", label: tr("الرئيسية"), Icon: House },
  { id: "drawings", label: tr("المخططات"), Icon: Layers },
  { id: "viewer", label: tr("العارض"), Icon: DraftingCompass },
  { id: "tables", label: tr("الكميات"), Icon: ListChecks },
  { id: "price", label: tr("التسعير"), Icon: Receipt },
];

interface NavProps {
  tab: Tab;
  onTab: (t: Tab) => void;
  counts: Partial<Record<Tab, number>>;
}

/** Phone: the destinations at the bottom. The active one sits in a turquoise pill. */
export const BottomNav: React.FC<NavProps> = ({ tab, onTab, counts }) => (
  <nav className="nav-bottom print:hidden" aria-label={tr("التنقل")}>
    {TABS.map(({ id, label, Icon }) => (
      <button key={id} onClick={() => onTab(id)} className={tab === id ? "is-active" : ""} aria-current={tab === id ? "page" : undefined}>
        <span className="pill relative">
          <Icon className="w-[22px] h-[22px]" />
          {!!counts[id] && tab !== id && (
            <span className="absolute -top-0.5 start-2 min-w-[16px] h-4 px-1 rounded-full bg-slate-900 text-white text-[10px] leading-4 font-mono">{counts[id]}</span>
          )}
        </span>
        {label}
      </button>
    ))}
  </nav>
);

interface SideProps extends NavProps {
  projectName: string;
  onPriceBook: () => void;
  onSettings: () => void;
}

/** Tablet / desktop: a fixed rail on the right with the project switcher and the same four destinations. */
export const SideNav: React.FC<SideProps> = ({ tab, onTab, counts, projectName, onPriceBook, onSettings }) => (
  <aside className="hidden md:flex fixed inset-y-0 start-0 w-64 flex-col bg-white border-e border-slate-200 p-4 gap-5 z-30 print:hidden">
    <div className="flex items-center gap-2.5 px-1 pt-1">
      <img src="/icon.svg" alt="" width={36} height={36} className="w-9 h-9 rounded-xl" />
      <div className="leading-tight">
        <div className="font-extrabold text-slate-900">{tr("حصر الكميات")}</div>
        <div className="text-[11px] text-slate-500 font-semibold">{tr("للمقاولين والمقدّرين")}</div>
      </div>
    </div>
    <nav className="flex flex-col gap-1" aria-label={tr("التنقل")}>
      {TABS.map(({ id, label, Icon }) => (
        <React.Fragment key={id}>
        <button
          onClick={() => onTab(id)}
          aria-current={tab === id ? "page" : undefined}
          className={`flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-bold ${tab === id ? "bg-teal-100 text-teal-800" : "text-slate-600 hover:bg-slate-100"}`}
        >
          <Icon className="w-5 h-5" />
          <span className="flex-1 text-start">{label}</span>
          {!!counts[id] && <span className="text-[11px] font-mono text-slate-400">{counts[id]}</span>}
        </button>
        </React.Fragment>
      ))}
    </nav>
    <div className="flex flex-col gap-1 border-t border-slate-200 pt-3">
      <button onClick={onPriceBook} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100"><BookOpen className="w-5 h-5" /><span className="flex-1 text-start">{tr("قائمة الأسعار")}</span></button>
      <button onClick={onSettings} className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100"><Settings className="w-5 h-5" /><span className="flex-1 text-start">{tr("الإعدادات")}</span></button>
    </div>
    <div className="mt-auto flex items-center justify-between px-1">
      <div className="flex items-center gap-2"><ThemeToggle /><LangToggle /></div>
      <span className="text-end text-[10px] font-mono leading-4 text-slate-400" dir="ltr"><b className="text-slate-600">v{APP_VERSION}</b><br />{APP_BUILD}</span>
    </div>
  </aside>
);

/** Day / night switch: sun and moon swap with a turn (the colour change itself cross-fades). */
export const ThemeToggle: React.FC<{ className?: string }> = ({ className = "" }) => {
  const [dark, setDark] = React.useState(() => effectiveTheme() === "dark");
  React.useEffect(() => {
    const on = () => setDark(effectiveTheme() === "dark");
    window.addEventListener("qto-theme", on);
    return () => window.removeEventListener("qto-theme", on);
  }, []);
  return (
    <button onClick={toggleTheme} className={`theme-toggle ${className}`} aria-label={dark ? tr("الوضع النهاري") : tr("الوضع الليلي")} title={dark ? tr("الوضع النهاري") : tr("الوضع الليلي")}>
      <Sun className="t-sun" /><Moon className="t-moon" />
    </button>
  );
};

/** Each language named in itself, whatever the app language. */
export const LANG_NAMES = { ar: "العربية", en: "English" } as const; // i18n-keep

/** Arabic / English switch: the button names the other language, in that language. The choice is saved and the app reloads. */
export const LangToggle: React.FC<{ className?: string }> = ({ className = "" }) => {
  const en = getLang() === "en";
  const name = en ? LANG_NAMES.ar : LANG_NAMES.en;
  const aria = en ? "العربية — لغة التطبيق" : "English — app language"; // i18n-keep
  return (
    <button onClick={() => setLang(en ? "ar" : "en")} className={`lang-toggle ${className}`} lang={en ? "ar" : "en"} aria-label={aria} title={name}>
      {name}
    </button>
  );
};

/** Large screen title with an optional action on the opposite side. */
export const ScreenHeader: React.FC<{ title: string; sub?: string; action?: React.ReactNode }> = ({ title, sub, action }) => (
  <header className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 pt-1">
    <div className="min-w-0 flex-1 basis-44">
      <h1 className="text-[26px] leading-tight font-extrabold text-slate-900 truncate">{title}</h1>
      {sub && <p className="mt-0.5 text-[13px] text-slate-500 font-semibold">{sub}</p>}
    </div>
    <div className="flex items-center gap-2 shrink-0 flex-wrap">
      {action}
      <LangToggle />
      <ThemeToggle />
    </div>
  </header>
);
