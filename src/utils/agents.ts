/**
 * The assistant's specialists (coordinator, drawing & measurement, steel & weights, pricing & quotation, audit & review),
 * routed silently behind one chat. The app computes every number and audits the takeoff in code before anything is
 * summed (utils/takeoffAudit); nothing changes until the person confirms the change on its button (two presses), and
 * each change is one undo step. Runs without the model; the model only words free answers under the specialist's rules.
 */
import { t, td } from "../i18n";
import { foldText } from "./assistantContext";
import { checkTool, exportTool, layersTool, measuresTool, modelTool, openSheet, pricingTool, reviewTool, viewerTool, type AgentState, type ToolId, type ToolResult } from "./agentTools";
import { planSheetExport } from "./drawingTakeoff";
import { applyBook, isLaborItem } from "./priceBook";
import { hasFile, isCalibrated, scaleStatus } from "./viewerSheet";
import { rebarKgPerM } from "./steelCatalog";
import { auditOf } from "./agentTools";
import { isConcreteLine, isSteelLine, tonsOf } from "./takeoffAudit";

export type AgentId = "coordinator" | "drawing" | "steel" | "pricing" | "audit";
export type AnyToolId = ToolId | "steel" | "concrete" | "quote" | "next";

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

/**
 * Steel lines: the raw tonnage as stored and the verified tonnage the audit lets through, by section, and the heaviest
 * lines to look at by hand. Never one «total» on its own.
 */
export function steelTool(st: AgentState): ToolResult {
  const items = live(st).filter(isSteelLine);
  if (!items.length) return { tool: "layers", text: t("لا بنود حديد في الحصر بعد. اكتب «احسب وزن حديد» لحاسبة الوزن، أو اقرأ جدول الحديد من المخطط.") };
  const a = auditOf(st);
  const byCat = new Map<string, number>();
  for (const i of items) byCat.set(td(i.category), (byCat.get(td(i.category)) || 0) + tonsOf(i));
  const lines = [
    t("الحديد: {0} بند. الإجمالي الخام {1} طن، والمدقق القابل للاعتماد {2} طن.", [items.length, n2(a.raw.steelTon), n2(a.verified.steelTon)]),
    ...[...byCat].filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([c, v]) => `• ${c}: ${n2(v)} ${td("طن")}`),
  ];
  if (a.topSteel.length) lines.push(t("أثقل البنود (راجعها بنفسك قبل الاعتماد):"), ...a.topSteel.map((x) => `• [${x.item.itemCode}] ${td(x.item.description).slice(0, 40)}: ${n2(x.ton)} ${td("طن")} (${x.share}%)`));
  return { tool: "layers", text: lines.join("\n"), audit: a, auditFocus: "steel" };
}

/** Concrete: raw and verified cubic metres, by section, with the audit. */
export function concreteTool(st: AgentState): ToolResult {
  const items = live(st).filter(isConcreteLine);
  if (!items.length) return { tool: "check", text: t("لا بنود خرسانة بالمتر المكعب في الحصر بعد.") };
  const a = auditOf(st);
  const byCat = new Map<string, number>();
  for (const i of items) byCat.set(td(i.category), (byCat.get(td(i.category)) || 0) + i.quantity);
  return {
    tool: "check",
    text: [
      t("الخرسانة: {0} بند. الإجمالي الخام {1} م³، والمدقق القابل للاعتماد {2} م³.", [items.length, n2(a.raw.concreteM3), n2(a.verified.concreteM3)]),
      ...[...byCat].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([c, v]) => `• ${c}: ${n2(v)} ${td("م³")}`),
    ].join("\n"),
    audit: a, auditFocus: "concrete",
  };
}

/** The full audit on its own («دقق الحصر», «ما الناقص؟»): the same card every total carries. */
export const auditTool = checkTool;

/** The quotation in numbers: raw and verified, before and with tax. The verified figure is the one to approve. */
export function quoteTool(st: AgentState): ToolResult {
  const items = st.project.items.filter((i) => i.reviewStatus !== "rejected");
  if (!items.length) return { tool: "check", text: t("لا بنود في الحصر بعد.") };
  const a = auditOf(st);
  const cur = a.currency;
  const lines = [
    t("الإجمالي الخام (كل البنود كما هي): {0} {2} قبل الضريبة، {1} {2} شاملها.", [n2(a.raw.value), n2(a.raw.valueWithTax), cur]),
    t("الإجمالي المدقق القابل للاعتماد: {0} {2} قبل الضريبة، {1} {2} شامل ضريبة {3}%.", [n2(a.verified.value), n2(a.verified.valueWithTax), cur, a.taxRate]),
  ];
  if (a.critical) lines.push(t("لا تعتمد عرض السعر قبل معالجة العوائق الحرجة في البطاقة."));
  if (a.top.length) lines.push(t("أكبر 5 بنود تأثيراً في القيمة:"), ...a.top.map((x) => `• [${x.item.itemCode}] ${td(x.item.description).slice(0, 40)}: ${n2(x.value)} ${cur} (${x.share}%)`));
  return { tool: "pricing", text: lines.join("\n"), audit: a, auditFocus: "value" };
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

/**
 * The specialists behind the one chat. The person never picks one and never sees which answered: each question is
 * routed here in code (routeAgent), the specialist's tools answer exactly, and its instruction binds the model when it
 * words a free answer. Every specialist that states a total quotes the raw and the verified figure from the audit.
 */
const AUDIT_RULE = () => t("قاعدة صارمة: البيانات فيها «بطاقة تدقيق الحصر» محسوبة بالكود. لا تقل عن أي إجمالي إنه نهائي أو معتمد: اذكر الإجمالي الخام والإجمالي المدقق القابل للاعتماد كما هما في البطاقة، واذكر العوائق الحرجة إن وُجدت. لا تحسب ولا تقدّر أرقاماً بنفسك، ولا تتجاهل البنود الناقصة أو المكررة أو المنسية المذكورة في البطاقة.");

export const AGENTS: AgentDef[] = [
  {
    id: "coordinator",
    name: () => t("المنسق"),
    task: () => t("يفهم السؤال ويوجّهه داخلياً للمختص، ويقترح الخطوة التالية، ولا يغيّر شيئاً قبل التأكيد."),
    instruction: () => [t("أجب عن سؤال عام عن المشروع: لخّص الحالة في سطرين، ثم الخطوة التالية من البيانات."), AUDIT_RULE()].join("\n"),
    tools: ["next", "viewer", "check", "model"],
  },
  {
    id: "drawing",
    name: () => t("المخطط والقياس"),
    task: () => t("يقرأ الملف المفتوح واللوحات والطبقات والمعايرة والقياسات، ويلخصها ويرحّلها إلى الحصر."),
    instruction: () => [t("أجب عن المخطط فقط: الملف، اللوحة، المقياس وحالة المعايرة، الطبقات، القياسات وهل رُحّلت. نبّه صراحة إلى أي لوحة غير معايرة أو لوحة فيها 0 قياسات، فالأطوال والمساحات عليها ليست كميات."), AUDIT_RULE()].join("\n"),
    tools: ["viewer", "measures", "layers", "export", "check", "model"],
  },
  {
    id: "steel",
    name: () => t("الحديد والأوزان"),
    task: () => t("يجمع بنود الحديد بالطن، ويحسب الأوزان من الطول والعدد والقطر مع نسبة الهدر."),
    instruction: () => [t("أجب عن الحديد فقط: الأطنان والكيلوجرامات والأقطار والمقاطع ونسبة الهدر. بند حديد بلا وزن بالطن لا يدخل في أي إجمالي. نبّه إلى كيلوجرامات كُتبت أطناناً، وإلى المدادات والتكتيف والبليتات والجوايط والوصلات والدهان إن كانت ناقصة."), AUDIT_RULE()].join("\n"),
    tools: ["steel", "check"],
  },
  {
    id: "pricing",
    name: () => t("التسعير وعرض السعر"),
    task: () => t("يراجع الأسعار والوحدات مقابل قائمة الأسعار، ويحسب المجموع والضريبة والإجمالي، ويقترح تسعير ما له سعر في القائمة."),
    instruction: () => [t("أجب عن التسعير فقط: أسعار الوحدات، البنود بلا سعر، الوحدات المخالفة، المجموع والضريبة. القيمة المدققة وحدها قابلة للاعتماد في عرض السعر، ولا تخترع أسعاراً. اذكر أكبر البنود تأثيراً في القيمة للمراجعة."), AUDIT_RULE()].join("\n"),
    tools: ["pricing", "quote", "check"],
  },
  {
    id: "audit",
    name: () => t("التدقيق والمراجعة"),
    task: () => t("يكشف النواقص والتكرار والوحدات المخالفة واللوحات غير المعايرة والبنود المنسية، ويقترح اعتماد البنود السليمة فقط."),
    instruction: () => [t("أجب عن التدقيق: انقل العوائق الحرجة ثم التنبيهات من البطاقة كما هي، برموز البنود، ثم البنود المكملة المنسية وفجوات الترقيم. لا تقل «لا مشاكل» إلا إذا قالت البطاقة ذلك."), AUDIT_RULE()].join("\n"),
    tools: ["check", "review"],
  },
];

export const agentById = (id: AgentId) => AGENTS.find((a) => a.id === id) || AGENTS[0];

/** Every tool the specialists use (run by routing, never shown as buttons). */
export const AGENT_TOOLS: Record<AnyToolId, { label: () => string; run: (st: AgentState) => ToolResult }> = {
  viewer: { label: () => t("حالة العارض"), run: viewerTool },
  measures: { label: () => t("لخّص قياسات المخطط"), run: measuresTool },
  layers: { label: () => t("طبقات المخطط"), run: layersTool },
  export: { label: () => t("رحّل القياسات إلى الحصر"), run: exportTool },
  check: { label: () => t("دقق الحصر"), run: checkTool },
  review: { label: () => t("راجع الكميات"), run: reviewTool },
  pricing: { label: () => t("راجع التسعير"), run: pricingTool },
  steel: { label: () => t("ملخص الحديد"), run: steelTool },
  concrete: { label: () => t("ملخص الخرسانة"), run: concreteTool },
  quote: { label: () => t("مجاميع عرض السعر"), run: quoteTool },
  model: { label: () => t("نموذج المبنى"), run: (st) => modelTool(st) },
  next: { label: () => t("ماذا أفعل الآن؟"), run: nextTool },
};

/** Which specialist a question is for: strict word rules, the coordinator for anything general. */
export function routeAgent(question: string): AgentId {
  const q = foldText(question);
  if (/(تدقيق|دقق|راجع الكميات|تكرار|مكرر|نواقص|ناقص|منسي|نسيت|فجوه|اخطاء|خطا|اعتماد|اعتمد)|audit|duplicate|missing|forgot|verify|review quantities|approve/.test(q)) return "audit";
  if (/(حديد|تسليح|وزن|اوزان|طن|كيلو|قطر|مقطع|مداد|تكتيف|بليت|جوايط)|steel|rebar|weight|\bton|\bkg|diameter|purlin|bracing/.test(q)) return "steel";
  if (/(سعر|اسعار|تسعير|عرض السعر|ضريبه|تكلفه|مبلغ|قيمه)|price|pricing|quote|vat|cost|value/.test(q)) return "pricing";
  if (/(مخطط|لوحه|لوحات|طبق|معاير|مقياس|قياس|قياسات|ملف|رحل|ترحيل|تصدير)|drawing|sheet|layer|scale|calibrat|measure|export|file/.test(q)) return "drawing";
  return "coordinator";
}

/** The tool that answers a question exactly, when its words name one. */
export function agentToolFor(question: string, agent: AgentId): AnyToolId | null {
  const q = foldText(question);
  if (/(ماذا افعل|الخطوه التاليه|من اين ابدا|ابدا)|what next|next step|where do i start/.test(q)) return "next";
  if (/(خرسان|صبه|م3|م³|متر مكعب)|concrete|cubic/.test(q) && agent !== "pricing") return "concrete";
  if (agent === "steel") return "steel";
  if (agent === "pricing") return /(ضريبه|اجمالي|مجموع|عرض السعر|قيمه)|vat|total|quote|value/.test(q) ? "quote" : "pricing";
  if (agent === "audit") return /(راجع الكميات|اعتماد|اعتمد)|review quantities|approve/.test(q) ? "review" : "check";
  if (/(اجمالي|مجموع|كم المجموع)|total|sum/.test(q)) return "quote";
  return null;
}

/** A steel weight question asks for the calculator («احسب وزن حديد»), which opens inside the answer. */
export const wantsSteelCalculator = (question: string) => /(احسب|حاسبه|حساب) (ال)?(وزن|حديد)|steel (weight )?calculator|calculate (steel )?weight/.test(foldText(question));
