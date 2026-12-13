import React, { useEffect, useRef, useState } from "react";
import { Sparkles, Send, Square, Trash2, Download, ShieldCheck, CheckCircle2, Settings2 } from "lucide-react";
import { BottomSheet } from "./BottomSheet";
import { AuditCard } from "./AuditCard";
import { t } from "../i18n";
import { contextFor, directAnswer, foldText, systemPrompt, type AssistantProject } from "../utils/assistantContext";
import { auditOf, modelQuestion, routeQuestion, viewerFacts, type AgentAction, type AgentState, type ToolResult } from "../utils/agentTools";
import { AGENT_TOOLS, agentById, agentToolFor, rebarKgPerM, routeAgent, steelWeight, wantsSteelCalculator, type AgentId } from "../utils/agents";
import { auditCardText, type AuditFocus, type TakeoffAudit } from "../utils/takeoffAudit";
import { REBAR_DIAMETERS } from "../utils/steelCatalog";
import { parseLatinNumber } from "../utils/viewerSheet";
import type { PriceBook } from "../utils/priceBook";
import { askOllama, huggingFaceReachable, ollamaModels, ollamaOriginsCommand, pickOllamaModel, saveOllamaModel, stopOllama, type OllamaModel } from "../utils/ollamaAgent";
import { agentSupport, askAgent, deleteAgentModel, isModelDownloaded, loadAgent, stopAgent, modelDownloadMb, type AgentSupport } from "../utils/localAgent";

/**
 * A failed model download or start, in words a person can act on. The raw message is kept for «التفاصيل».
 * Network (Failed to fetch, stall, offline), storage (quota, phone full), graphics (WebGPU device), anything else.
 */
export function agentErrorText(raw: string): { title: string; hint: string } {
  const e = raw.toLowerCase();
  if (/huggingface blocked/.test(e))
    return { title: t("المتصفح يمنع الوصول إلى huggingface.co"), hint: t("هذا المتصفح (مثل متصفح داخل تطبيق آخر) أو مانع إعلانات يحجب خادم النماذج. افتح التطبيق في Chrome أو Edge عادي، أو أوقف مانع الإعلانات لهذا الموقع، أو اربط Ollama الذي على جهازك (أدناه).") };
  if (/failed to fetch|networkerror|network|load failed|err_|stall|offline|timed? ?out|fetch/.test(e))
    return { title: t("تعذّر تنزيل ملفات النموذج"), hint: t("انقطع الاتصال بخادم ملفات النماذج (Hugging Face) أو حُجب. ما نُزّل يُكمَل من حيث توقف عند إعادة المحاولة؛ يُفضَّل واي فاي.") };
  if (/quota|storage|space|full/.test(e))
    return { title: t("لا توجد مساحة كافية لحفظ النموذج"), hint: t("يحتاج النموذج نحو 1 جيجا على الجهاز. حرّر مساحة أو احذف بيانات مواقع أخرى ثم أعد المحاولة.") };
  if (/webgpu|gpu|adapter|device/.test(e))
    return { title: t("تعذّر تشغيل النموذج على معالج الرسوميات"), hint: t("أغلق التبويبات الثقيلة وأعد المحاولة، أو استعمل Chrome أو Edge حديثاً.") };
  return { title: t("تعذّر تشغيل المساعد على هذا الجهاز"), hint: t("أعد المحاولة بعد قليل.") };
}

type Msg = {
  role: "user" | "assistant";
  text: string;
  action?: ToolResult["action"];
  done?: boolean;
  /** The takeoff audit card shown under the answer (any answer that states a total). */
  audit?: TakeoffAudit;
  auditFocus?: AuditFocus;
  /** The steel weight calculator, opened inside the answer («احسب وزن حديد»). */
  calc?: boolean;
};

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

/** Questions about totals, quantities, steel, pricing or gaps carry the audit card even when the model words the answer. */
const needsAudit = (question: string, who: AgentId) =>
  who === "steel" || who === "pricing" || who === "audit" || /(اجمالي|مجموع|كم|كميه|كميات|قيمه|تكلفه)|total|sum|how much|quantit|cost/.test(foldText(question));

/**
 * The private assistant: one clean chat. Each question goes, in code and out of sight, to the specialist for it
 * (drawing, steel, pricing, audit, or the coordinator); the answer appears as one reply. Every total is checked by the
 * takeoff audit first and comes with its card (raw vs verified, blockers, top lines). Nothing changes until the person
 * confirms a proposed change on its button. The model (local Ollama or the browser model) only words free answers.
 */
export const AssistantPanel: React.FC<Props> = ({ project, openSheetId, book, onAction, launcher = true, open: openProp, onOpenChange }) => {
  const [openOwn, setOpenOwn] = useState(false);
  const open = openProp ?? openOwn;
  const setOpen = (v: boolean) => { setOpenOwn(v); onOpenChange?.(v); };
  const agent: AgentState = { project, openSheetId, book };
  const [stage, setStage] = useState<Stage>("checking");
  /** The engine: the person's local Ollama (preferred when it answers) or the model in the browser. */
  const [engine, setEngine] = useState<"ollama" | "web">("web");
  const [olModels, setOlModels] = useState<OllamaModel[]>([]);
  const [olModel, setOlModel] = useState("");
  const [sup, setSup] = useState<AgentSupport | null>(null);
  const [progress, setProgress] = useState<{ f: number; text: string }>({ f: 0, text: "" });
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || stage !== "checking") return;
    (async () => {
      // The local Ollama first: stronger models already on the computer, nothing to download, nothing leaves it.
      const ol = await ollamaModels();
      if (ol && ol.length) {
        setOlModels(ol);
        setOlModel(pickOllamaModel(ol));
        setEngine("ollama");
        return setStage("ready");
      }
      setEngine("web");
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
      // A browser or blocker that stops huggingface.co makes every part fail: say so plainly instead of retrying.
      if (!(await huggingFaceReachable())) throw new Error("huggingface blocked: the browser cannot reach huggingface.co");
      await loadAgent(sup.model, (f, text) => setProgress({ f, text }));
      setStage("ready");
    } catch (e) {
      setErr(String((e as Error)?.message || e).slice(0, 300));
      setStage("error");
    }
  };

  const say = (question: string, reply: Msg) => setMsgs((m) => [...m, { role: "user", text: question }, reply]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setInput("");
    // A list the app holds exactly (sheets without a scale, unpriced or unapproved items) is answered from the data, in full.
    const exact = directAnswer(question, project);
    if (exact) return say(question, { role: "assistant", text: exact });
    if (wantsSteelCalculator(question)) return say(question, { role: "assistant", text: t("حاسبة وزن الحديد: أدخل الطول والعدد والقطر (أو وزن المتر) ونسبة الهدر."), calc: true });
    // A question about the building itself (how many footings, where GB2 is, the grid) is answered from the building model.
    const fromModel = modelQuestion(question, agent);
    if (fromModel) return say(question, { role: "assistant", text: fromModel.text });
    // Silent routing: the specialist is chosen here; its tools answer exactly, with or without the model.
    const who = routeAgent(question);
    const toolId = agentToolFor(question, who);
    const tool = toolId ? AGENT_TOOLS[toolId].run(agent) : routeQuestion(question, agent);
    if (tool) return say(question, { role: "assistant", text: tool.text, action: tool.action, audit: tool.audit, auditFocus: tool.auditFocus });
    const audit = needsAudit(question, who) ? auditOf(agent) : undefined;
    if (stage !== "ready") {
      return say(question, {
        role: "assistant",
        text: t("هذا سؤال حر يحتاج نموذج المساعد، وهو غير مفعّل على هذا الجهاز بعد (من «إعدادات المساعد» أسفل المحادثة). أسئلة الكميات والحديد والتسعير والنواقص تُجاب بدونه."),
        audit, auditFocus: "all",
      });
    }
    const history = msgs.slice(-4).filter((m) => m.text);
    setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: "" }]);
    setBusy(true);
    try {
      // The specialist's own tools' exact results, the audit card (computed in code), then the project facts.
      const own = agentById(who).tools.map((id) => AGENT_TOOLS[id].run(agent).text);
      const card = auditCardText(audit || auditOf(agent));
      const messages = [
        { role: "system" as const, content: `${systemPrompt()}\n${agentById(who).instruction()}\n\n${contextFor(question, project, engine === "ollama" ? 12000 : 6200, [card, "", ...viewerFacts(agent), "", ...own])}` },
        ...history.map((m) => ({ role: m.role, content: m.text })),
        { role: "user" as const, content: question },
      ];
      const onText = (soFar: string) => setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: soFar }]);
      const final = engine === "ollama" ? await askOllama(olModel, messages, onText) : await askAgent(messages, onText);
      // A free answer that names a total, a weight or an amount gets the card too: no figure leaves without its audit.
      setMsgs((m) => {
        const text = final || m[m.length - 1]?.text || "";
        const card = audit || (/(اجمالي|مجموع|طن|م³|م3|ر\.س|ريال|قيمه)|\btotal|\btons?\b|m³|\bsar\b|\bvalue/.test(foldText(text)) ? auditOf(agent) : undefined);
        return [...m.slice(0, -1), { role: "assistant", text, audit: card, auditFocus: "all" }];
      });
    } catch (e) {
      setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: t("تعذّر الحصول على إجابة: {0}", [String((e as Error)?.message || e).slice(0, 200)]), audit, auditFocus: "all" }]);
    } finally {
      setBusy(false);
    }
  };

  /** The changes the assistant proposes run only on this press, one undo step each. */
  const confirm = (k: number) => {
    const m = msgs[k];
    if (!m?.action || m.done || !onAction) return;
    const text = onAction(m.action);
    setMsgs((all) => [...all.map((x, i) => (i === k ? { ...x, done: true } : x)), { role: "assistant", text }]);
  };
  const propose = (reply: Msg) => setMsgs((m) => [...m, reply]);

  const remove = async () => {
    if (!sup?.ok || !window.confirm(t("حذف نموذج المساعد من هذا الجهاز؟ يحرّر نحو {0} ميجا، ويمكن تنزيله مرة أخرى لاحقاً.", [modelDownloadMb(sup.model)]))) return;
    await deleteAgentModel(sup.model);
    setStage("absent");
  };

  const examples = [t("ما إجمالي الحديد؟"), t("دقق الحصر: ما الناقص؟"), t("ما إجمالي عرض السعر؟")];

  return (
    <>
      {launcher && <button onClick={() => setOpen(true)} aria-label={t("المساعد")} title={t("المساعد")}
        className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] end-4 z-40 flex items-center gap-2 qto-cta rounded-full px-4 py-3 text-sm font-extrabold lg:bottom-6 lg:end-6">
        <Sparkles className="h-5 w-5" aria-hidden="true" />
        <span>{t("المساعد")}</span>
      </button>}
      {open && (
        <BottomSheet label={t("المساعد الخاص")} onClose={() => setOpen(false)} wide>
          <div className="flex flex-col gap-3">
            <div className="max-h-[58dvh] min-h-[10rem] space-y-2 overflow-y-auto" aria-live="polite">
              {msgs.length === 0 && (
                <div className="space-y-2">
                  <p className="text-[13px] leading-6 text-slate-600">{t("اسأل عن الكميات أو الحديد أو التسعير أو النواقص. كل إجمالي يصل مع بطاقة تدقيق: الخام والمدقق القابل للاعتماد.")}</p>
                  <div className="flex flex-wrap gap-2">
                    {examples.map((x) => (
                      <button key={x} onClick={() => ask(x)} className="rounded-full border border-slate-300 px-3 py-1.5 text-[13px] font-semibold text-slate-700">{x}</button>
                    ))}
                  </div>
                </div>
              )}
              {msgs.map((m, i) => <Bubble key={i} m={m} onConfirm={() => confirm(i)} canAct={!!onAction} pending={busy && i === msgs.length - 1} onPropose={propose} />)}
              <div ref={endRef} />
            </div>
            <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="flex items-center gap-2">
              <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t("اكتب سؤالك أو طلبك…")}
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm" aria-label={t("سؤالك")} />
              {busy ? (
                <button type="button" onClick={() => (engine === "ollama" ? stopOllama() : stopAgent())} aria-label={t("إيقاف")} className="grid h-11 w-11 place-items-center rounded-xl bg-slate-800 text-white"><Square className="h-4 w-4" /></button>
              ) : (
                <button type="submit" aria-label={t("إرسال")} className="qto-cta qto-cta-compact grid h-11 w-11 place-items-center rounded-xl"><Send className="h-4 w-4 rtl:-scale-x-100" /></button>
              )}
            </form>

            <details open={settingsOpen} onToggle={(e) => setSettingsOpen((e.target as HTMLDetailsElement).open)} className="text-[12.5px]">
              <summary className="flex cursor-pointer items-center gap-1.5 font-bold text-slate-500">
                <Settings2 className="h-3.5 w-3.5" />{t("إعدادات المساعد")}
                <span className="font-semibold text-slate-400">· {stage === "ready" ? (engine === "ollama" ? `Ollama ${olModel}` : t("النموذج على الجهاز جاهز")) : stage === "checking" ? t("جارٍ الفحص…") : t("الإجابات الحرة غير مفعّلة")}</span>
              </summary>
              <div className="mt-2 space-y-2">
                <p className="flex items-start gap-1.5 text-slate-600"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />{t("يعمل على جهازك فقط: لا يُرسل سؤالك ولا مشروعك لأي جهة، بلا رسوم ولا حساب. لا يغيّر شيئاً إلا بزر تضغطه أنت.")}</p>
                {stage === "ready" && engine === "ollama" && (
                  <label className="flex flex-wrap items-center gap-2 font-bold text-slate-700">{t("النموذج:")}
                    <select value={olModel} onChange={(e) => { setOlModel(e.target.value); saveOllamaModel(e.target.value); }} className="h-8 rounded-lg border border-slate-300 px-2 font-mono text-[12.5px]" style={{ background: "var(--surface)" }} dir="ltr">
                      {olModels.map((m) => <option key={m.name} value={m.name}>{m.name}{m.params ? ` (${m.params})` : ""}</option>)}
                    </select>
                  </label>
                )}
                {stage !== "checking" && engine !== "ollama" && (
                  <div className="rounded-lg border border-slate-200 p-2">
                    <p className="leading-6 text-slate-600">{t("عندك Ollama على جهازك؟ شغّله، ثم نفّذ هذا الأمر مرة واحدة في PowerShell وأعد تشغيل Ollama، ثم اضغط «إعادة الفحص».")}</p>
                    <code className="mt-1 block select-all break-all rounded-lg border border-slate-200 p-2 font-mono text-[11.5px]" dir="ltr">{ollamaOriginsCommand(location.origin)}</code>
                    <button onClick={() => setStage("checking")} className="mt-2 h-9 rounded-lg border border-teal-600 px-3 font-bold text-teal-800">{t("إعادة الفحص")}</button>
                  </div>
                )}
                {stage === "unsupported" && <p className="qto-note-warn rounded-lg p-2 font-semibold">{t("هذا المتصفح لا يدعم تشغيل النموذج على معالج الرسوميات (WebGPU). افتح التطبيق في Chrome أو Edge حديث على الكمبيوتر أو على جوال أندرويد حديث.")}</p>}
                {stage === "absent" && (
                  <button onClick={start} className="flex w-full items-center justify-center gap-2 rounded-xl border border-teal-600 px-4 py-2.5 font-bold text-teal-800">
                    <Download className="h-4 w-4" aria-hidden="true" /> {t("تنزيل نموذج الإجابات الحرة (نحو {0} ميجا، مرة واحدة)", [sup?.ok ? modelDownloadMb(sup.model) : 1000])}
                  </button>
                )}
                {stage === "loading" && (
                  <div className="space-y-1">
                    <p className="font-bold text-slate-800">{t("تجهيز المساعد… {0}%", [Math.round(progress.f * 100)])}</p>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-teal-600 transition-all" style={{ width: `${Math.round(progress.f * 100)}%` }} /></div>
                  </div>
                )}
                {stage === "error" && (() => {
                  const e = agentErrorText(err);
                  return (
                    <div className="qto-note-warn rounded-lg p-2" role="alert">
                      <p className="font-extrabold">{e.title}</p>
                      <p className="mt-0.5 leading-5">{e.hint}</p>
                      <div className="mt-1.5 flex items-center gap-3">
                        <button onClick={start} className="qto-cta h-9 rounded-lg px-3">{t("إعادة المحاولة")}</button>
                        <details className="min-w-0 text-[11px] text-slate-500"><summary className="cursor-pointer font-bold">{t("التفاصيل")}</summary><span dir="ltr" className="break-all">{err}</span></details>
                      </div>
                    </div>
                  );
                })()}
                {stage === "ready" && engine !== "ollama" && (
                  <button onClick={remove} className="flex items-center gap-1 font-bold text-slate-500"><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> {t("حذف النموذج من الجهاز")}</button>
                )}
                {msgs.length > 0 && <button onClick={() => setMsgs([])} className="font-bold text-slate-500">{t("مسح المحادثة")}</button>}
              </div>
            </details>
          </div>
        </BottomSheet>
      )}
    </>
  );
};

/** What a proposed change will do, in one sentence (shown before the second, confirming press). */
function changeText(a: NonNullable<Msg["action"]>): string {
  if (a.kind === "export") return t("سيُضاف {0} بند إلى جدول الحصر من اللوحة المفتوحة، مسعّرة من قائمة الأسعار حيث وُجد السعر.", [a.count]);
  if (a.kind === "price") return t("سيُكتب سعر الوحدة لـ {0} بند بلا سعر من قائمة الأسعار. البنود المسعّرة لا تتغير.", [a.count]);
  if (a.kind === "openingSizes") return t("ستُحفظ مقاسات {0} فتحة في إعدادات المشروع، وتُخصم من الجدران في حساب التشطيبات التالي.", [a.count]);
  if (a.kind === "finishes") return t("سيُضاف {0} بند تشطيب (أرضيات وأسقف وجدران) إلى جدول الحصر بحالة «يحتاج مراجعة»، بلا سعر حتى تسعّرها.", [a.count]);
  if (a.kind === "steel") return t("سيُضاف بند «{0}» بكمية {1} طن إلى جدول الحصر في اللوحة المفتوحة.", [a.description, a.tons]);
  return t("ستتغير حالة {0} بند إلى «معتمد».", [a.count]);
}

/** The steel weight calculator inside an answer; its result is proposed as a takeoff line (two presses to add). */
const SteelCalc: React.FC<{ onPropose: (m: Msg) => void; canAct: boolean }> = ({ onPropose, canAct }) => {
  const [stL, setStL] = useState("12"), [stN, setStN] = useState("10"), [stD, setStD] = useState("16"), [stKg, setStKg] = useState(""), [stW, setStW] = useState("5");
  const kg = stKg.trim() ? parseLatinNumber(stKg) : rebarKgPerM(Number(stD));
  const r = steelWeight({ length: parseLatinNumber(stL) || 0, count: parseLatinNumber(stN) || 0, kgPerM: kg || 0, wastePct: parseLatinNumber(stW) || 0 });
  return (
    <div className="mt-2 rounded-xl border border-slate-200 bg-white/60 p-2.5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {([[t("الطول (م)"), stL, setStL], [t("العدد"), stN, setStN], [t("كجم/م (اختياري)"), stKg, setStKg], [t("الهدر %"), stW, setStW]] as [string, string, (v: string) => void][]).map(([lb, v, set]) => (
          <label key={lb} className="text-[11.5px] font-bold text-slate-600">{lb}
            <input value={v} onChange={(e) => set(e.target.value)} inputMode="decimal" dir="ltr" lang="en" className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 font-mono text-[14px]" />
          </label>
        ))}
        <label className="text-[11.5px] font-bold text-slate-600">{t("القطر (مم)")}
          <select value={stD} onChange={(e) => setStD(e.target.value)} disabled={!!stKg.trim()} className="mt-1 h-9 w-full rounded-lg border border-slate-300 px-2 font-mono text-[14px] disabled:opacity-50">
            {REBAR_DIAMETERS.map((d) => <option key={d} value={d}>Ø{d}</option>)}
          </select>
        </label>
      </div>
      <p className="mt-2 font-mono text-[12.5px] text-slate-700" dir="ltr">
        {kg ? `${kg.toFixed(3)} kg/m · net ${r.netKg.toFixed(1)} kg · +waste ${r.grossKg.toFixed(1)} kg = ${r.grossTon.toFixed(3)} t` : "—"}
      </p>
      <button disabled={!(r.grossTon > 0) || !canAct}
        onClick={() => {
          const desc = stKg.trim() ? t("حديد {0} كجم/م", [stKg.trim()]) : t("حديد تسليح قطر {0} مم", [stD]);
          const formula = t("{0} م × {1} × {2} كجم/م + هدر {3}% = {4} طن", [stL, stN, kg.toFixed(3), stW || "0", r.grossTon.toFixed(3)]);
          onPropose({ role: "assistant", text: `${desc}\n${formula}`, action: { kind: "steel", description: desc, tons: Number(r.grossTon.toFixed(3)), formula, count: 1 } });
        }}
        className="qto-cta mt-2 h-10 w-full rounded-xl text-[13px] disabled:opacity-40">{t("اقترح إضافته للحصر")}</button>
    </div>
  );
};

/** One chat line, with its audit card; a proposed change takes two presses: the first shows what changes, the second does it. */
const Bubble: React.FC<{ m: Msg; onConfirm: () => void; canAct: boolean; pending?: boolean; onPropose: (m: Msg) => void }> = ({ m, onConfirm, canAct, pending, onPropose }) => {
  const [asking, setAsking] = useState(false);
  return (
  <div className={`whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${m.role === "user" ? "ms-8 bg-teal-600 text-white" : "me-8 bg-slate-100 text-slate-900"}`}>
    {m.text || (pending ? "…" : "")}
    {m.audit && <div className="whitespace-normal"><AuditCard audit={m.audit} focus={m.auditFocus} /></div>}
    {m.calc && <div className="whitespace-normal"><SteelCalc onPropose={onPropose} canAct={canAct} /></div>}
    {m.action && canAct && (
      m.done
        ? <div className="mt-2 flex items-center gap-1 text-[12.5px] font-bold text-teal-800"><CheckCircle2 className="h-4 w-4" />{t("تم")}</div>
        : m.action.kind === "show"
          // Showing a mark changes nothing: one press.
          ? <button onClick={onConfirm} className="qto-cta mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl text-[13px]">
              {t("اعرض {0} على المخطط ({1}، {2} موضع)", [m.action.mark, m.action.sheetCode, m.action.count])}
            </button>
        : !asking
          ? <button onClick={() => setAsking(true)} className="mt-2 flex h-10 w-full items-center justify-center rounded-xl border border-teal-600 text-[13px] font-bold text-teal-800">
              {m.action.kind === "export" ? t("ترحيل {0} بند إلى جدول الحصر", [m.action.count]) : m.action.kind === "price" ? t("تسعير {0} بند من قائمة الأسعار", [m.action.count]) : m.action.kind === "steel" ? t("أضف {0} طن إلى الحصر", [m.action.tons]) : m.action.kind === "finishes" ? t("أضف {0} بند تشطيب إلى الحصر", [m.action.count]) : m.action.kind === "openingSizes" ? t("احفظ مقاسات {0} فتحة", [m.action.count]) : t("اعتماد {0} بند", [m.action.count])}…
            </button>
          : <div className="qto-note-warn mt-2 rounded-xl p-2.5" role="alertdialog" aria-label={t("تأكيد التغيير")}>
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
