/**
 * The assistant's agents (merged from the dwg-fastview-ar app's roles, on this app's working tools): four specialists
 * and a coordinator. Each knows its task, has its own tools, and its own instruction for the on-device model. The
 * coordinator sends a question to the right specialist and suggests the next step. As before, the app computes every
 * number; nothing changes until the person confirms the change on its button (two presses), and each change is one
 * undo step. Runs without the model; the model only adds free answers in the chosen agent's voice.
 */
import { t, td } from "../i18n";
import { foldText } from "./assistantContext";
import { checkTool, exportTool, layersTool, measuresTool, openSheet, pricingTool, reviewTool, viewerTool, type AgentState, type ToolId, type ToolResult } from "./agentTools";
import { planSheetExport } from "./drawingTakeoff";
import { applyBook, isLaborItem } from "./priceBook";
import { hasFile, isCalibrated, scaleStatus } from "./viewerSheet";
import { rebarKgPerM } from "./steelCatalog";

export type AgentId = "coordinator" | "drawing" | "steel" | "pricing" | "audit";
export type AnyToolId = ToolId | "steel" | "quote" | "next";

export interface AgentDef {
  id: AgentId;
  name: () => string;
  /** What this agent is for, in one sentence (shown in the panel). */
  task: () => string;
  /** Added to the model's instruction when this agent answers. */
  instruction: () => string;
  tools: AnyToolId[];
}

const n2 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const live = (st: AgentState) => st.project.items.filter((i) => i.reviewStatus !== "rejected" && !isLaborItem(i));

/** Steel weight: length (m) × count × kg per metre, plus a waste allowance (%). */
export function steelWeight(o: { length: number; count: number; kgPerM: number; wastePct: number }) {
  const net = Math.max(0, o.length) * Math.max(0, o.count) * Math.max(0, o.kgPerM);
  const gross = net * (1 + Math.max(0, o.wastePct) / 100);
  return { netKg: net, grossKg: gross, grossTon: gross / 1000 };
}
export { rebarKgPerM };

const isSteel = (i: { unit: string; category: string; description: string }) =>
  ["طن", "كجم"].includes((i.unit || "").trim()) || /حديد|تسليح|هياكل|معدن|steel|rebar/i.test(`${i.category} ${i.description}`);

/** Steel lines of the takeoff: tonnage by section and the lines with no weight yet. */
export function steelTool(st: AgentState): ToolResult {
  const items = live(st).filter(isSteel);
  if (!items.length) return { tool: "layers", text: t("لا بنود حديد في الحصر بعد. احسب الوزن بالحاسبة أدناه أو اقرأ جدول الحديد من المخطط.") };
  const ton = (i: { unit: string; quantity: number }) => (i.unit.trim() === "طن" ? i.quantity : i.unit.trim() === "كجم" ? i.quantity / 1000 : 0);
  const byCat = new Map<string, number>();
  for (const i of items) byCat.set(td(i.category), (byCat.get(td(i.category)) || 0) + ton(i));
  const noWeight = items.filter((i) => !["طن", "كجم"].includes(i.unit.trim()));
  const total = items.reduce((a, i) => a + ton(i), 0);
  const lines = [
    t("الحديد في الحصر: {0} بند، المجموع {1} طن.", [items.length, n2(total)]),
    ...[...byCat].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([c, v]) => `• ${c}: ${n2(v)} ${td("طن")}`),
  ];
  if (noWeight.length) lines.push(t("بنود حديد بلا وزن ({0}): {1}. حوّلها إلى طن بالحاسبة أدناه.", [noWeight.length, noWeight.slice(0, 5).map((i) => `[${i.itemCode}]`).join("، ")]));
  return { tool: "layers", text: lines.join("\n") };
}

/** The quotation in numbers: subtotal, tax at the project's rate, total; the approved part alone. */
export function quoteTool(st: AgentState): ToolResult {
  const items = st.project.items.filter((i) => i.reviewStatus !== "rejected");
  if (!items.length) return { tool: "check", text: t("لا بنود في الحصر بعد.") };
  const cur = td(st.project.metadata.currencySymbol);
  const rate = Number(st.project.metadata.taxRate) || 0;
  const val = (xs: typeof items) => xs.reduce((a, i) => a + (i.totalPrice || i.unitPrice * i.quantity || 0), 0);
  const sub = val(items), appr = val(items.filter((i) => i.reviewStatus === "approved" || i.isVerified));
  const unpriced = items.filter((i) => !(i.unitPrice > 0)).length;
  const lines = [
    t("قبل الضريبة: {0} {1}", [n2(sub), cur]),
    t("الضريبة {0}%: {1} {2}", [rate, n2((sub * rate) / 100), cur]),
    t("الإجمالي: {0} {1}", [n2(sub * (1 + rate / 100)), cur]),
    t("المعتمد فقط قبل الضريبة: {0} {1}", [n2(appr), cur]),
  ];
  if (unpriced) lines.push(t("تنبيه: {0} بند بلا سعر لا يدخل في هذه المبالغ.", [unpriced]));
  return { tool: "pricing", text: lines.join("\n") };
}

/** The coordinator's «ماذا أفعل الآن؟»: the next steps in order, the first one with its button when there is one. */
export function nextTool(st: AgentState): ToolResult {
  const files = st.project.sheets.filter(hasFile);
  if (!files.length) return { tool: "viewer", text: t("الخطوة التالية: افتح مخططاً (PDF أو DWG أو DXF) من زر «فتح ملف» في العارض.") };
  const steps: string[] = [];
  let action: ToolResult["action"];
  const unscaled = files.filter((s) => !isCalibrated(scaleStatus(s)));
  if (unscaled.length) steps.push(t("عاير اللوحات بلا مقياس: {0} (شريط «قياس» ← «معايرة»).", [unscaled.map((s) => s.code).slice(0, 5).join("، ")]));
  const open = openSheet(st);
  if (open) {
    const plan = planSheetExport(open, st.project.items, undefined, st.book);
    if (plan.add.length) {
      steps.push(t("رحّل {0} قياس من اللوحة {1} إلى الحصر.", [plan.add.length, open.code]));
      action = action || { kind: "export", sheetId: open.id, count: plan.add.length };
    }
  }
  const fill = st.book ? applyBook(st.project.items, st.book, "empty").changed : 0;
  if (fill) { steps.push(t("سعّر {0} بند من قائمة الأسعار.", [fill])); action = action || { kind: "price", count: fill }; }
  const pending = live(st).filter((i) => i.reviewStatus !== "approved" && !i.isVerified).length;
  if (pending) steps.push(t("راجع {0} بند غير معتمد (اكتب «راجع الكميات»).", [pending]));
  const unpriced = live(st).filter((i) => !(i.unitPrice > 0)).length;
  if (unpriced && !fill) steps.push(t("أكمل أسعار {0} بند من «قائمة الأسعار» أو من جدول التسعير.", [unpriced]));
  if (!steps.length) steps.push(t("كل شيء جاهز: افتح «التسعير» لإعداد عرض السعر وتصديره."));
  return { tool: "check", text: [t("الخطوات التالية:"), ...steps.slice(0, 4).map((s, i) => `${i + 1}. ${s}`)].join("\n"), ...(action ? { action } : {}) };
}

export const AGENTS: AgentDef[] = [
  {
    id: "coordinator",
    name: () => t("المنسق"),
    task: () => t("يفهم سؤالك ويحوّله للوكيل المختص، ويقترح الخطوة التالية، ولا يغيّر شيئاً قبل تأكيدك."),
    instruction: () => t("أنت المنسق: لخّص الحالة باختصار، واقترح الخطوة التالية، واذكر الوكيل المختص إن كان السؤال عن الحديد أو التسعير أو التدقيق."),
    tools: ["next", "viewer", "check"],
  },
  {
    id: "drawing",
    name: () => t("وكيل المخطط والقياس"),
    task: () => t("يقرأ الملف المفتوح واللوحات والطبقات والمعايرة والقياسات، ويلخصها ويرحّلها إلى الحصر."),
    instruction: () => t("أنت وكيل المخطط والقياس: تكلّم عن الملف واللوحة والمقياس والطبقات والقياسات فقط، وانبّه إلى أي لوحة غير معايرة."),
    tools: ["viewer", "measures", "layers", "export"],
  },
  {
    id: "steel",
    name: () => t("وكيل الحديد والأوزان"),
    task: () => t("يجمع بنود الحديد بالطن، ويحسب الأوزان من الطول والعدد والقطر مع نسبة الهدر."),
    instruction: () => t("أنت وكيل الحديد والأوزان: ركّز على الأطنان والكيلوغرامات والأقطار والمقاطع ونسبة الهدر، وانسخ الأرقام من البيانات."),
    tools: ["steel"],
  },
  {
    id: "pricing",
    name: () => t("وكيل التسعير وعرض السعر"),
    task: () => t("يراجع الأسعار والوحدات مقابل قائمة الأسعار، ويحسب المجموع والضريبة والإجمالي، ويقترح تسعير ما له سعر في القائمة."),
    instruction: () => t("أنت وكيل التسعير وعرض السعر: تكلّم عن أسعار الوحدات والمجاميع والضريبة والبنود بلا سعر، ولا تخترع أسعاراً."),
    tools: ["pricing", "quote"],
  },
  {
    id: "audit",
    name: () => t("وكيل التدقيق والمراجعة"),
    task: () => t("يكشف النواقص والتكرار والوحدات المخالفة واللوحات غير المعايرة، ويقترح اعتماد البنود السليمة فقط."),
    instruction: () => t("أنت وكيل التدقيق والمراجعة: ابحث عن التكرار والنقص والوحدات المخالفة واللوحات بلا مقياس، واذكر رمز كل بند."),
    tools: ["check", "review"],
  },
];

export const agentById = (id: AgentId) => AGENTS.find((a) => a.id === id) || AGENTS[0];

/** Every tool the agents use, with its button label. */
export const AGENT_TOOLS: Record<AnyToolId, { label: () => string; run: (st: AgentState) => ToolResult }> = {
  viewer: { label: () => t("حالة العارض"), run: viewerTool },
  measures: { label: () => t("لخّص قياسات المخطط"), run: measuresTool },
  layers: { label: () => t("طبقات المخطط"), run: layersTool },
  export: { label: () => t("رحّل القياسات إلى الحصر"), run: exportTool },
  check: { label: () => t("افحص النواقص والمعايرة"), run: checkTool },
  review: { label: () => t("راجع الكميات"), run: reviewTool },
  pricing: { label: () => t("راجع التسعير"), run: pricingTool },
  steel: { label: () => t("ملخص الحديد"), run: steelTool },
  quote: { label: () => t("مجاميع عرض السعر"), run: quoteTool },
  next: { label: () => t("ماذا أفعل الآن؟"), run: nextTool },
};

/** Which specialist a question is for (the coordinator's routing); the coordinator itself for anything general. */
export function routeAgent(question: string): AgentId {
  const q = foldText(question);
  if (/(تدقيق|دقق|مراجعه|راجع الكميات|تكرار|مكرر|نواقص|ناقص|خطا|اخطاء|اعتماد|اعتمد)|audit|duplicate|missing|verify|review quantities|approve/.test(q)) return "audit";
  if (/(حديد|تسليح|وزن|اوزان|طن|كيلو|قطر|مقطع)|steel|rebar|weight|ton|kg|diameter/.test(q)) return "steel";
  if (/(سعر|اسعار|تسعير|عرض السعر|ضريبه|تكلفه|اجمالي|مبلغ)|price|pricing|quote|vat|cost|total/.test(q)) return "pricing";
  if (/(مخطط|لوحه|لوحات|طبق|معاير|مقياس|قياس|قياسات|ملف|رحل|ترحيل|تصدير)|drawing|sheet|layer|scale|calibrat|measure|export|file/.test(q)) return "drawing";
  return "coordinator";
}

/** A question answered by one of the agent's tools, when its words name one. */
export function agentToolFor(question: string, agent: AgentId): AnyToolId | null {
  const q = foldText(question);
  if (/(ماذا افعل|الخطوه التاليه|من اين ابدا|ابدا)|what next|next step|where do i start/.test(q)) return "next";
  if (agent === "steel") return "steel";
  if (agent === "pricing") return /(ضريبه|اجمالي|مجموع|عرض السعر)|vat|total|quote/.test(q) ? "quote" : "pricing";
  if (agent === "audit") return /(راجع|مراجعه|اعتماد|اعتمد)|review|approve/.test(q) ? "review" : "check";
  return null;
}
