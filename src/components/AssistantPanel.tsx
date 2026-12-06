import React, { useEffect, useRef, useState } from "react";
import { Sparkles, Send, Square, Trash2, Download, ShieldCheck, Wrench, CheckCircle2, Bot } from "lucide-react";
import { BottomSheet } from "./BottomSheet";
import { t } from "../i18n";
import { contextFor, directAnswer, systemPrompt, type AssistantProject } from "../utils/assistantContext";
import { routeQuestion, viewerFacts, type AgentAction, type AgentState, type ToolResult } from "../utils/agentTools";
import { AGENTS, AGENT_TOOLS, agentById, agentToolFor, rebarKgPerM, routeAgent, steelWeight, type AgentId, type AnyToolId } from "../utils/agents";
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

type Msg = { role: "user" | "assistant"; text: string; action?: ToolResult["action"]; done?: boolean; agent?: string };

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
  /** The agent in charge: «auto» lets the coordinator send each question to the right specialist. */
  const [agentSel, setAgentSel] = useState<"auto" | AgentId>("auto");
  // steel agent's calculator (Latin digits)
  const [stL, setStL] = useState("12"), [stN, setStN] = useState("10"), [stD, setStD] = useState("16"), [stKg, setStKg] = useState(""), [stW, setStW] = useState("5");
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
    // The coordinator picks the specialist (or the person did); its tools answer exactly, with or without the model.
    const who = agentSel === "auto" ? routeAgent(question) : agentSel;
    const label = agentById(who).name();
    const toolId = agentToolFor(question, who);
    const tool = toolId ? AGENT_TOOLS[toolId].run(agent) : routeQuestion(question, agent);
    if (tool) {
      setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: tool.text, action: tool.action, agent: label }]);
      return;
    }
    if (stage !== "ready") {
      setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: t("الأسئلة الحرة تحتاج نموذج المساعد على جهازك. الأدوات أعلاه تعمل بدونه.") }]);
      return;
    }
    const history = msgs.slice(-4);
    setMsgs((m) => [...m, { role: "user", text: question }, { role: "assistant", text: "", agent: label }]);
    setBusy(true);
    try {
      // Each agent answers from its own tools' exact results (its task), then the project facts.
      const own = agentById(who).tools.map((id) => AGENT_TOOLS[id].run(agent).text);
      const messages = [
        { role: "system" as const, content: `${systemPrompt()}\n${agentById(who).instruction()}\n\n${contextFor(question, project, engine === "ollama" ? 12000 : 6200, [...viewerFacts(agent), "", ...own])}` },
        ...history.map((m) => ({ role: m.role, content: m.text })),
        { role: "user" as const, content: question },
      ];
      const onText = (soFar: string) => setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: soFar, agent: label }]);
      if (engine === "ollama") await askOllama(olModel, messages, onText);
      else await askAgent(messages, onText);
    } catch (e) {
      setMsgs((m) => [...m.slice(0, -1), { role: "assistant", text: t("تعذّر الحصول على إجابة: {0}", [String((e as Error)?.message || e).slice(0, 200)]) }]);
    } finally {
      setBusy(false);
    }
  };

  const runTool = (id: AnyToolId) => {
    const tool = AGENT_TOOLS[id];
    const r = tool.run(agent);
    const owner = agentSel !== "auto" ? agentSel : (AGENTS.find((a) => a.id !== "coordinator" && a.tools.includes(id))?.id || "coordinator");
    setMsgs((m) => [...m, { role: "user", text: tool.label() }, { role: "assistant", text: r.text, action: r.action, agent: agentById(owner).name() }]);
  };
  /** Tool buttons: the chosen agent's own, or (auto) the coordinator's guide and each specialist's main tool. */
  const toolIds: AnyToolId[] = agentSel === "auto" ? ["next", "measures", "export", "review", "pricing", "steel", "quote"] : agentById(agentSel).tools;
  const steelCalc = (() => {
    const kg = stKg.trim() ? parseLatinNumber(stKg) : rebarKgPerM(Number(stD));
    const r = steelWeight({ length: parseLatinNumber(stL) || 0, count: parseLatinNumber(stN) || 0, kgPerM: kg || 0, wastePct: parseLatinNumber(stW) || 0 });
    return { ...r, kg };
  })();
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
          <p className="qto-note-ok mb-3 flex items-start gap-2 rounded-xl p-3 text-[13px] font-semibold">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {t("يعمل على جهازك فقط: لا يُرسل سؤالك ولا مشروعك لأي جهة، بلا رسوم ولا حساب. يقرأ المخطط المفتوح والحصر ويقترح، ولا يغيّر شيئاً إلا بزر تضغطه أنت.")}
          </p>

          <div className="mb-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-extrabold text-slate-500"><Bot className="h-3.5 w-3.5" />{t("الوكلاء")}</div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t("الوكلاء")}>
              {([["auto", t("تلقائي (المنسق يوجّه)")], ...AGENTS.filter((a) => a.id !== "coordinator").map((a) => [a.id, a.name()])] as [string, string][]).map(([id, name]) => (
                <button key={id} role="radio" aria-checked={agentSel === id} onClick={() => setAgentSel(id as "auto" | AgentId)}
                  className={`rounded-full border px-3 py-1.5 text-[12.5px] font-bold ${agentSel === id ? "border-teal-600 bg-teal-500 text-slate-900" : "border-slate-300 text-slate-700"}`}>{name}</button>
              ))}
            </div>
            <p className="mt-1.5 text-[12px] leading-5 text-slate-500">{agentSel === "auto" ? agentById("coordinator").task() : agentById(agentSel).task()}</p>
          </div>

          <div className="mb-3">
            <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-extrabold text-slate-500"><Wrench className="h-3.5 w-3.5" />{t("أدوات العارض والحصر (تعمل بدون النموذج)")}</div>
            <div className="flex flex-wrap gap-1.5">
              {toolIds.map((id) => (
                <button key={id} onClick={() => runTool(id)} className={`rounded-full border px-3 py-1.5 text-[13px] font-bold ${id === "next" ? "border-teal-600 bg-teal-50 text-teal-900" : "border-teal-500 text-teal-800"}`}>{AGENT_TOOLS[id].label()}</button>
              ))}
            </div>
          </div>

          {agentSel === "steel" && (
            <div className="mb-3 rounded-xl border border-slate-200 p-3">
              <div className="mb-2 text-[12.5px] font-extrabold text-slate-700">{t("حاسبة وزن الحديد")}</div>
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
                {steelCalc.kg ? `${steelCalc.kg.toFixed(3)} kg/m · net ${steelCalc.netKg.toFixed(1)} kg · +waste ${steelCalc.grossKg.toFixed(1)} kg = ${steelCalc.grossTon.toFixed(3)} t` : "—"}
              </p>
              <button disabled={!(steelCalc.grossTon > 0) || !onAction}
                onClick={() => {
                  const desc = stKg.trim() ? t("حديد {0} كجم/م", [stKg.trim()]) : t("حديد تسليح قطر {0} مم", [stD]);
                  const formula = t("{0} م × {1} × {2} كجم/م + هدر {3}% = {4} طن", [stL, stN, steelCalc.kg.toFixed(3), stW || "0", steelCalc.grossTon.toFixed(3)]);
                  setMsgs((m) => [...m, { role: "assistant", agent: agentById("steel").name(), text: `${desc}\n${formula}`, action: { kind: "steel", description: desc, tons: Number(steelCalc.grossTon.toFixed(3)), formula, count: 1 } }]);
                }}
                className="qto-cta mt-2 h-10 w-full rounded-xl text-[13px] disabled:opacity-40">{t("اقترح إضافته للحصر")}</button>
            </div>
          )}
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

          {stage === "ready" && engine === "ollama" && (
            <div className="qto-note-ok mb-3 flex flex-wrap items-center gap-2 rounded-xl p-2.5 text-[12.5px] font-bold">
              <span>{t("يعمل على Ollama في جهازك بنموذج:")}</span>
              <select value={olModel} onChange={(e) => { setOlModel(e.target.value); saveOllamaModel(e.target.value); }} className="h-8 rounded-lg border border-slate-300 px-2 font-mono text-[12.5px]" style={{ background: "var(--surface)" }} dir="ltr">
                {olModels.map((m) => <option key={m.name} value={m.name}>{m.name}{m.params ? ` (${m.params})` : ""}</option>)}
              </select>
            </div>
          )}

          {stage !== "checking" && engine !== "ollama" && (
            <details className="mb-3 rounded-xl border border-slate-200 p-2.5 text-[12.5px]">
              <summary className="cursor-pointer font-bold text-slate-700">{t("عندك Ollama على جهازك؟ اربطه بالمساعد (أقوى وبلا تنزيل)")}</summary>
              <p className="mt-1.5 leading-6 text-slate-600">{t("شغّل Ollama، ثم نفّذ هذا الأمر مرة واحدة في PowerShell وأعد تشغيل Ollama، ثم اضغط «إعادة الفحص». يبقى كل شيء على جهازك.")}</p>
              <code className="mt-1.5 block select-all break-all rounded-lg border border-slate-200 p-2 font-mono text-[11.5px]" dir="ltr">{ollamaOriginsCommand(location.origin)}</code>
              <button onClick={() => setStage("checking")} className="mt-2 h-9 rounded-lg border border-teal-600 px-3 text-[12.5px] font-bold text-teal-800">{t("إعادة الفحص")}</button>
            </details>
          )}

          {stage === "unsupported" && (
            <p className="qto-note-warn rounded-xl p-3 text-sm font-semibold">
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
              <div className="qto-note-warn rounded-xl p-3" role="alert">
                <p className="text-sm font-extrabold">{e.title}</p>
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
              {msgs.length > 0 && <p className="text-[11px] text-slate-500">{engine === "ollama" ? t("إجابة من {0} على جهازك: راجع الأرقام مع البنود قبل الاعتماد عليها.", [olModel]) : t("إجابة من نموذج صغير على جهازك: راجع الأرقام مع البنود قبل الاعتماد عليها.")}</p>}
              <form onSubmit={(e) => { e.preventDefault(); ask(input); }} className="flex items-center gap-2">
                <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t("اسأل عن البنود والكميات والأسعار…")}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm" aria-label={t("سؤالك")} />
                {busy ? (
                  <button type="button" onClick={() => (engine === "ollama" ? stopOllama() : stopAgent())} aria-label={t("إيقاف")} className="grid h-11 w-11 place-items-center rounded-xl bg-slate-800 text-white"><Square className="h-4 w-4" /></button>
                ) : (
                  <button type="submit" aria-label={t("إرسال")} className="grid h-11 w-11 place-items-center rounded-xl bg-teal-600 text-white"><Send className="h-4 w-4 rtl:-scale-x-100" /></button>
                )}
              </form>
              {engine !== "ollama" && <button onClick={remove} className="flex items-center gap-1 self-start text-[12px] font-bold text-slate-500">
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> {t("حذف النموذج من الجهاز")}
              </button>}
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
  if (a.kind === "steel") return t("سيُضاف بند «{0}» بكمية {1} طن إلى جدول الحصر في اللوحة المفتوحة.", [a.description, a.tons]);
  return t("ستتغير حالة {0} بند إلى «معتمد».", [a.count]);
}

/** One chat line; a proposed change takes two presses: the first shows exactly what changes, the second does it. */
const Bubble: React.FC<{ m: Msg; onConfirm: () => void; canAct: boolean; pending?: boolean }> = ({ m, onConfirm, canAct, pending }) => {
  const [asking, setAsking] = useState(false);
  return (
  <div className={`whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${m.role === "user" ? "ms-8 bg-teal-600 text-white" : "me-8 bg-slate-100 text-slate-900"}`}>
    {m.role === "assistant" && m.agent && <div className="mb-1 flex items-center gap-1 text-[11px] font-extrabold text-teal-700"><Bot className="h-3 w-3" />{m.agent}</div>}
    {m.text || (pending ? "…" : "")}
    {m.action && canAct && (
      m.done
        ? <div className="mt-2 flex items-center gap-1 text-[12.5px] font-bold text-teal-800"><CheckCircle2 className="h-4 w-4" />{t("تم")}</div>
        : !asking
          ? <button onClick={() => setAsking(true)} className="mt-2 flex h-10 w-full items-center justify-center rounded-xl border border-teal-600 text-[13px] font-bold text-teal-800">
              {m.action.kind === "export" ? t("ترحيل {0} بند إلى جدول الحصر", [m.action.count]) : m.action.kind === "price" ? t("تسعير {0} بند من قائمة الأسعار", [m.action.count]) : m.action.kind === "steel" ? t("أضف {0} طن إلى الحصر", [m.action.tons]) : t("اعتماد {0} بند", [m.action.count])}…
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
