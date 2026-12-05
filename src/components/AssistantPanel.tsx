import React, { useEffect, useRef, useState } from "react";
import { Sparkles, Send, Square, Trash2, Download, ShieldCheck, Wrench, CheckCircle2 } from "lucide-react";
import { BottomSheet } from "./BottomSheet";
import { t } from "../i18n";
import { contextFor, directAnswer, systemPrompt, type AssistantProject } from "../utils/assistantContext";
import { routeQuestion, TOOLS, viewerFacts, type AgentAction, type AgentState, type ToolResult } from "../utils/agentTools";
import type { PriceBook } from "../utils/priceBook";
import { agentSupport, askAgent, deleteAgentModel, isModelDownloaded, loadAgent, stopAgent, modelDownloadMb, type AgentSupport } from "../utils/localAgent";

/**
 * A failed model download or start, in words a person can act on. The raw message is kept for «التفاصيل».
 * Network (Failed to fetch, stall, offline), storage (quota, phone full), graphics (WebGPU device), anything else.
 */
export function agentErrorText(raw: string): { title: string; hint: string } {
  const e = raw.toLowerCase();
  if (/failed to fetch|networkerror|network|load failed|err_|stall|offline|timed? ?out|fetch/.test(e))
    return { title: t("تعذّر تنزيل ملفات النموذج"), hint: t("انقطع الاتصال بخادم ملفات النماذج (Hugging Face) أو حُجب. ما نُزّل يُكمَل من حيث توقف عند إعادة المحاولة؛ يُفضَّل واي فاي.") };
  if (/quota|storage|space|full/.test(e))
    return { title: t("لا توجد مساحة كافية لحفظ النموذج"), hint: t("يحتاج النموذج نحو 1 جيجا على الجهاز. حرّر مساحة أو احذف بيانات مواقع أخرى ثم أعد المحاولة.") };
  if (/webgpu|gpu|adapter|device/.test(e))
    return { title: t("تعذّر تشغيل النموذج على معالج الرسوميات"), hint: t("أغلق التبويبات الثقيلة وأعد المحاولة، أو استعمل Chrome أو Edge حديثاً.") };
  return { title: t("تعذّر تشغيل المساعد على هذا الجهاز"), hint: t("أعد المحاولة بعد قليل.") };
}

type Msg = { role: "user" | "assistant"; text: string; action?: ToolResult["action"]; done?: boolean };

interface Props {
  project: AssistantProject;
  /** The sheet open in the viewer (the tools read it). */
  openSheetId?: string;
  book?: PriceBook;
  /** Runs a proposed change (export, fill prices, approve), only when the person presses the button that names it. */
  onAction?: (a: AgentAction) => string;
  /** Its own floating button (off in the viewer, which has a button in its top bar). */
  launcher?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}
type Stage = "checking" | "unsupported" | "absent" | "loading" | "ready" | "error";

/**
 * The private assistant: an open model running on this device. It reads the open project (items, sheets, totals the
 * app computed) and answers and suggests; it never changes the project. Nothing is sent anywhere; the chat is not kept.
 */
export const AssistantPanel: React.FC<Props> = ({ project, openSheetId, book, onAction, launcher = true, open: openProp, onOpenChange }) => {
  const [openOwn, setOpenOwn] = useState(false);
  const open = openProp ?? openOwn;
  const setOpen = (v: boolean) => { setOpenOwn(v); onOpenChange?.(v); };
  const agent: AgentState = { project, openSheetId, book };
  const [stage, setStage] = useState<Stage>("checking");
  const [sup, setSup] = useState<AgentSupport | null>(null);
  const [progress, setProgress] = useState<{ f: number; text: string }>({ f: 0, text: "" });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || stage !== "checking") return;
    (async () => {
      const s = await agentSupport();
      setSup(s);
      if (!s.ok) return setStage("unsupported");
      setStage((await isModelDownloaded(s.model)) ? "loading" : "absent");
    })();
  }, [open, stage]);

  // A model already on the device is loaded as soon as the panel opens (from storage: no download).
  useEffect(() => {
    if (stage === "loading" && sup?.ok) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs]);

  const start = async () => {
    if (!sup?.ok) return;
    setStage("loading");
    setErr("");
    try {
      await loadAgent(sup.model, (f, text) => setProgress({ f, text }));
      setStage("ready");
    } catch (e) {
      setErr(String((e as Error)?.message || e).slice(0, 300));
      setStage("error");
    }
  };

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setInput("");
    // A list the app holds exactly (sheets without a scale, unpriced or unapproved items) is answered from the data, in full.
    const exact = directAnswer(question, project);
    if (exact) {
      setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: exact }]);
      return;
    }
    // The viewer and takeoff tools answer their questions exactly, with or without the model.
    const tool = routeQuestion(question, agent);
    if (tool) {
      setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: tool.text, action: tool.action }]);
      return;
    }
    if (stage !== "ready") {
      setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: t("الأسئلة الحرة تحتاج نموذج المساعد على جهازك. الأدوات أعلاه تعمل بدونه.") }]);
      return;
    }
    const history = msgs.slice(-4);
    setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: "" }]);
    setBusy(true);
    try {
      await askAgent(
        [
          { role: "system", content: `${systemPrompt()}\n\n${contextFor(question, project, 6200, viewerFacts(agent))}` },
          ...history.map((m) => ({ role: m.role, content: m.text })),
          { role: "user", content: question },
        ],
        (soFar) => setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: soFar }]),
      );
    } catch (e) {
      setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: t("تعذّر الحصول على إجابة: {0}", [String((e as Error)?.message || e).slice(0, 200)]) }]);
    } finally {
      setBusy(false);
    }
  };

  const runTool = (i: number) => {
    const tool = TOOLS[i];
    const r = tool.run(agent);
    setMsgs((m) => [...m, { role: "user", text: tool.label() }, { role: "assistant", text: r.text, action: r.action }]);
  };
  /** The changes the assistant proposes run only on this press, one undo step each. */
  const confirm = (k: number) => {
    const m = msgs[k];
    if (!m?.action || m.done || !onAction) return;
    const text = onAction(m.action);
    setMsgs((all) => [...all.map((x, i) => (i === k ? { ...x, done: true } : x)), { role: "assistant", text }]);
  };

  const remove = async () => {
    if (!sup?.ok || !window.confirm(t("حذف نموذج المساعد من هذا الجهاز؟ يحرّر نحو {0} ميجا، ويمكن تنزيله مرة أخرى لاحقاً.", [modelDownloadMb(sup.model)]))) return;
    await deleteAgentModel(sup.model);
    setMsgs([]);
    setStage("absent");
  };

  const examples = [t("ما إجمالي الخرسانة في المشروع؟"), t("ما البنود التي تحتاج مراجعة ولماذا؟"), t("ما البنود التي ليس لها سعر؟"), t("من أين جاءت كمية القواعد؟")];

  return (
    <>
      {launcher && <button onClick={() => setOpen(true)} aria-label={t("المساعد")} title={t("المساعد")}
        className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] end-4 z-40 flex items-center gap-2 rounded-full bg-teal-600 px-4 py-3 text-sm font-extrabold text-white shadow-lg lg:bottom-6 lg:end-6">
        <Sparkles className="h-5 w-5" aria-hidden="true" />
        <span>{t("المساعد")}</span>
      </button>}
      {open && (
        <BottomSheet label={t("المساعد الخاص")} onClose={() => setOpen(false)} wide>
          <p className="mb-3 flex items-start gap-2 rounded-xl bg-teal-50 p-3 text-[13px] font-semibold text-teal-900">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t("يعمل على جهازك فقط: لا يُرسل سؤالك ولا مشروعك لأي جهة، بلا رسوم ولا حساب. يقرأ المخطط المفتوح والحصر ويقترح، ولا يغيّر شيئاً إلا بزر تضغطه أنت.")}
          </p>

          <div className="mb-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-extrabold text-slate-500"><Wrench className="h-3.5 w-3.5" />{t("أدوات العارض والحصر (تعمل بدون النموذج)")}</div>
            <div className="flex flex-wrap gap-1.5">
              {TOOLS.map((x, i) => (
                <button key={x.id} onClick={() => runTool(i)} className="rounded-full border border-teal-500 px-3 py-1.5 text-[13px] font-bold text-teal-800">{x.label()}</button>
              ))}
            </div>
          </div>
          {stage !== "ready" && msgs.length > 0 && (
            <div className="mb-3 max-h-[40dvh] space-y-2 overflow-y-auto" aria-live="polite">
              {msgs.map((m, i) => <Bubble key={i} m={m} onConfirm={() => confirm(i)} canAct={!!onAction} />)}
            </div>
          )}
          {stage !== "ready" && stage !== "checking" && (
            <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="mb-3 flex items-center gap-2">
              <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t("اكتب: راجع الكميات، راجع التسعير، افحص النواقص…")}
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm" aria-label={t("سؤالك")} />
              <button type="submit" aria-label={t("إرسال")} className="grid h-11 w-11 place-items-center rounded-xl bg-teal-600 text-white"><Send className="h-4 w-4 rtl:-scale-x-100" /></button>
            </form>
          )}

          {stage === "checking" && <p className="text-sm text-slate-600">{t("جارٍ فحص الجهاز…")}</p>}

          {stage === "unsupported" && (
            <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
              {t("هذا المتصفح لا يدعم تشغيل النموذج على معالج الرسوميات (WebGPU). افتح التطبيق في Chrome أو Edge حديث على الكمبيوتر أو على جوال أندرويد حديث.")}
            </p>
          )}

          {stage === "absent" && (
            <div className="space-y-3">
              <p className="text-sm text-slate-700">{t("يحتاج المساعد تنزيل نموذج ذكاء اصطناعي مفتوح مرة واحدة (نحو {0} ميجا) من خادم ملفات النماذج العام. بعد التنزيل يعمل بلا إنترنت. يُفضَّل شبكة واي فاي.", [sup?.ok ? modelDownloadMb(sup.model) : 1000])}</p>
              <button onClick={start} className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 py-3 text-sm font-extrabold text-white">
                <Download className="h-5 w-5" aria-hidden="true" /> {t("تنزيل المساعد")}
              </button>
            </div>
          )}

          {stage === "loading" && (
            <div className="space-y-2">
              <p className="text-sm font-bold text-slate-800">{t("تجهيز المساعد… {0}%", [Math.round(progress.f * 100)])}</p>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-teal-600 transition-all" style={{ width: `${Math.round(progress.f * 100)}%` }} /></div>
              <p className="text-[12px] text-slate-500" dir="ltr">{progress.text.slice(0, 120)}</p>
            </div>
          )}

          {stage === "error" && (() => {
            const e = agentErrorText(err);
            return (
              <div className="rounded-xl border border-amber-400 bg-amber-50 p-3" role="alert">
                <p className="text-sm font-extrabold text-amber-900">{e.title}</p>
                <p className="mt-1 text-[12.5px] leading-5 text-amber-900">{e.hint}</p>
                <p className="mt-1 text-[12.5px] font-bold leading-5 text-teal-800">{t("أدوات المراجعة أعلاه تعمل الآن بدون النموذج.")}</p>
                <div className="mt-2 flex items-center gap-3">
                  <button onClick={start} className="qto-cta h-10 rounded-xl px-4 text-sm">{t("إعادة المحاولة")}</button>
                  <details className="min-w-0 text-[11px] text-slate-500"><summary className="cursor-pointer font-bold">{t("التفاصيل")}</summary><span dir="ltr" className="break-all">{err}</span></details>
                </div>
              </div>
            );
          })()}

          {stage === "ready" && (
            <div className="flex flex-col gap-3">
              <div className="max-h-[50dvh] min-h-[8rem] space-y-2 overflow-y-auto" aria-live="polite">
                {msgs.length === 0 && (
                  <div className="flex flex-wrap gap-2">
                    {examples.map((x) => (
                      <button key={x} onClick={() => ask(x)} className="rounded-full border border-slate-300 px-3 py-1.5 text-[13px] font-semibold text-slate-700">{x}</button>
                    ))}
                  </div>
                )}
                {msgs.map((m, i) => <Bubble key={i} m={m} onConfirm={() => confirm(i)} canAct={!!onAction} pending={busy && i === msgs.length - 1} />)}
                <div ref={endRef} />
              </div>
              {msgs.length > 0 && <p className="text-[11px] text-slate-500">{t("إجابة من نموذج صغير على جهازك: راجع الأرقام مع البنود قبل الاعتماد عليها.")}</p>}
              <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="flex items-center gap-2">
                <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t("اسأل عن البنود والكميات والأسعار…")}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm" aria-label={t("سؤالك")} />
                {busy ? (
                  <button type="button" onClick={stopAgent} aria-label={t("إيقاف")} className="grid h-11 w-11 place-items-center rounded-xl bg-slate-800 text-white"><Square className="h-4 w-4" /></button>
                ) : (
                  <button type="submit" aria-label={t("إرسال")} className="grid h-11 w-11 place-items-center rounded-xl bg-teal-600 text-white"><Send className="h-4 w-4 rtl:-scale-x-100" /></button>
                )}
              </form>
              <button onClick={remove} className="flex items-center gap-1 self-start text-[12px] font-bold text-slate-500">
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> {t("حذف النموذج من الجهاز")}
              </button>
            </div>
          )}
        </BottomSheet>
      )}
    </>
  );
};

/** What a proposed change will do, in one sentence (shown before the second, confirming press). */
function changeText(a: NonNullable<Msg["action"]>): string {
  if (a.kind === "export") return t("سيُضاف {0} بند إلى جدول الحصر من اللوحة المفتوحة، مسعّرة من قائمة الأسعار حيث وُجد السعر.", [a.count]);
  if (a.kind === "price") return t("سيُكتب سعر الوحدة لـ {0} بند بلا سعر من قائمة الأسعار. البنود المسعّرة لا تتغير.", [a.count]);
  return t("ستتغير حالة {0} بند إلى «معتمد».", [a.count]);
}

/** One chat line; a proposed change takes two presses: the first shows exactly what changes, the second does it. */
const Bubble: React.FC<{ m: Msg; onConfirm: () => void; canAct: boolean; pending?: boolean }> = ({ m, onConfirm, canAct, pending }) => {
  const [asking, setAsking] = useState(false);
  return (
  <div className={`whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${m.role === "user" ? "ms-8 bg-teal-600 text-white" : "me-8 bg-slate-100 text-slate-900"}`}>
    {m.text || (pending ? "…" : "")}
    {m.action && canAct && (
      m.done
        ? <div className="mt-2 flex items-center gap-1 text-[12.5px] font-bold text-teal-800"><CheckCircle2 className="h-4 w-4" />{t("تم")}</div>
        : !asking
          ? <button onClick={() => setAsking(true)} className="mt-2 flex h-10 w-full items-center justify-center rounded-xl border border-teal-600 text-[13px] font-bold text-teal-800">
              {m.action.kind === "export" ? t("ترحيل {0} بند إلى جدول الحصر", [m.action.count]) : m.action.kind === "price" ? t("تسعير {0} بند من قائمة الأسعار", [m.action.count]) : t("اعتماد {0} بند", [m.action.count])}…
            </button>
          : <div className="mt-2 rounded-xl border border-amber-400 bg-amber-50 p-2.5" role="alertdialog" aria-label={t("تأكيد التغيير")}>
              <p className="text-[12.5px] font-bold leading-5 text-amber-900">{changeText(m.action)} {t("يمكن التراجع بزر التراجع. هل تؤكد؟")}</p>
              <div className="mt-2 grid grid-cols-[1fr_auto] gap-2">
                <button onClick={() => { setAsking(false); onConfirm(); }} className="qto-cta h-10 rounded-xl text-[13px]">{t("نعم، نفّذ")}</button>
                <button onClick={() => setAsking(false)} className="h-10 rounded-xl border border-slate-300 px-4 text-[13px] font-bold text-slate-700">{t("إلغاء")}</button>
              </div>
            </div>
    )}
  </div>
  );
};
