/**
 * The private assistant's model: an open model (Qwen2.5 1.5B Instruct) run on the device itself. No question, project or
 * answer leaves the device, and there is no account, key or fee; the only network use is the one-time model download.
 *
 * Two engines behind one interface:
 * - Browser: WebLLM on the device's GPU (WebGPU), 4-bit build (~1 GB), kept in IndexedDB.
 * - Android app: WebGPU in the Android WebView is not reliable (absent on many phones, 2026), so the app's own native
 *   plugin (native/local-llm: Google's on-device runtime, GPU or CPU) runs the 8-bit build of the same model (~1.6 GB),
 *   downloaded into the app's storage with resume.
 */
import type { MLCEngineInterface, ChatCompletionMessageParam } from "@mlc-ai/web-llm";

/** Half-precision build where the GPU supports it (smaller, faster); full-precision build otherwise. */
export const MODEL_F16 = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
export const MODEL_F32 = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";
/** The Android app's build of the same model, pinned to one published revision so the file never changes under the app. */
export const MODEL_NATIVE = "native:qwen2.5-1.5b-q8";
const NATIVE_FILE = "Qwen2.5-1.5B-Instruct_multi-prefill-seq_q8_ekv4096.task";
const NATIVE_BYTES = 1_598_556_720;
const NATIVE_URL = `https://huggingface.co/litert-community/Qwen2.5-1.5B-Instruct/resolve/60257f9f1d00ca1f24cc5ce3b829b4139be1ca2b/${NATIVE_FILE}`;

/** Approximate one-time download shown before asking (MB). */
export const modelDownloadMb = (model: string) => (model === MODEL_NATIVE ? 1600 : 1000);
/** No download or load progress for this long → the attempt is treated as stuck and started again (saved parts kept). */
const STALL_MS = 90_000;

export type AgentSupport = { ok: true; model: string } | { ok: false; reason: "no-webgpu" | "no-adapter" };

/* ------------------------------------------------------------------ */
/* Android app: native plugin                                          */
/* ------------------------------------------------------------------ */

type Listener = { remove: () => Promise<void> | void };
interface LocalLlmPlugin {
  status(o: { file: string; bytes: number }): Promise<{ downloaded: boolean; partBytes: number; loaded: boolean; backend: string; freeBytes: number }>;
  download(o: { url: string; file: string; bytes: number }): Promise<void>;
  stopDownload(): Promise<void>;
  load(o: { file: string; maxTokens: number }): Promise<{ backend: string }>;
  generate(o: { prompt: string; temperature: number }): Promise<{ text: string; stopped?: boolean }>;
  stop(): Promise<void>;
  remove(o: { file: string }): Promise<void>;
  addListener(event: "progress" | "token", cb: (e: any) => void): Promise<Listener>;
}

let plugin: LocalLlmPlugin | null | undefined;
/** The native plugin when running inside the Android app that includes it (an older APK without it uses WebGPU). */
function nativeLlm(): LocalLlmPlugin | null {
  if (plugin !== undefined) return plugin;
  const cap = (globalThis as any).Capacitor;
  plugin = cap?.isNativePlatform?.() && cap.getPlatform?.() === "android" && cap.isPluginAvailable?.("LocalLlm") ? cap.registerPlugin("LocalLlm") : null;
  return plugin;
}

/** Qwen's chat format, written by the app (the native runtime is told to add no markers of its own). */
export function chatMlPrompt(messages: { role: string; content: string }[]): string {
  return messages.map((m) => `<|im_start|>${m.role}\n${m.content}<|im_end|>\n`).join("") + "<|im_start|>assistant\n";
}
const cleanAnswer = (s: string) => s.replace(/<\|im_end\|>[\s\S]*$/, "").replace(/<\|im_start\|>assistant\n?/g, "").trimStart();

/* ------------------------------------------------------------------ */
/* Choice of engine                                                    */
/* ------------------------------------------------------------------ */

let support: Promise<AgentSupport> | null = null;

/** Whether this device can run the model, and which build fits it. */
export function agentSupport(): Promise<AgentSupport> {
  if (!support)
    support = (async (): Promise<AgentSupport> => {
      if (nativeLlm()) return { ok: true, model: MODEL_NATIVE };
      const gpu = (navigator as any).gpu;
      if (!gpu) return { ok: false, reason: "no-webgpu" };
      try {
        const adapter = await gpu.requestAdapter();
        if (!adapter) return { ok: false, reason: "no-adapter" };
        return { ok: true, model: adapter.features?.has?.("shader-f16") ? MODEL_F16 : MODEL_F32 };
      } catch {
        return { ok: false, reason: "no-adapter" };
      }
    })();
  return support;
}

const lib = () => import("@mlc-ai/web-llm");

/**
 * Model parts are kept in IndexedDB: with the Cache API, parts already saved went missing when a dropped download was
 * retried (24 of 30 saved → 9 after a retry, 8.88 test), so a slow connection never finished.
 */
const appConfig = async () => ({ ...(await lib()).prebuiltAppConfig, cacheBackend: "indexeddb" as const });

export async function isModelDownloaded(model: string): Promise<boolean> {
  try {
    if (model === MODEL_NATIVE) return (await nativeLlm()!.status({ file: NATIVE_FILE, bytes: NATIVE_BYTES })).downloaded;
    return await (await lib()).hasModelInCache(model, await appConfig());
  } catch {
    return false;
  }
}

let engine: Promise<MLCEngineInterface | "native"> | null = null;
let loadedModel = "";

/** Loads the model (downloading it the first time); `onProgress` gets 0..1 and a status text. */
export function loadAgent(model: string, onProgress: (fraction: number, text: string) => void): Promise<unknown> {
  if (engine && loadedModel === model) return engine;
  loadedModel = model;
  engine = model === MODEL_NATIVE ? loadNative(onProgress) : loadWeb(model, onProgress);
  engine.catch(() => { engine = null; loadedModel = ""; });
  return engine;
}

async function loadNative(onProgress: (fraction: number, text: string) => void): Promise<"native"> {
  const p = nativeLlm()!;
  const st = await p.status({ file: NATIVE_FILE, bytes: NATIVE_BYTES });
  if (!st.downloaded) {
    if (st.freeBytes && st.freeBytes < NATIVE_BYTES - st.partBytes + 200 * 1024 * 1024) throw new Error("not enough storage on the phone");
    onProgress(st.partBytes / NATIVE_BYTES, "");
    const sub = await p.addListener("progress", (e: { loaded: number; total: number }) =>
      onProgress(Math.min(0.99, e.loaded / (e.total || NATIVE_BYTES)), `${Math.round(e.loaded / 1e6)} / ${Math.round((e.total || NATIVE_BYTES) / 1e6)} MB`));
    try {
      await p.download({ url: NATIVE_URL, file: NATIVE_FILE, bytes: NATIVE_BYTES });
    } finally {
      await sub.remove();
    }
  }
  onProgress(0.99, "loading model…");
  await p.load({ file: NATIVE_FILE, maxTokens: 4096 });
  onProgress(1, "");
  return "native";
}

async function loadWeb(model: string, onProgress: (fraction: number, text: string) => void): Promise<MLCEngineInterface> {
  // Ask the browser to keep the 1 GB model: without it storage pressure could silently evict it.
  try { await navigator.storage?.persist?.(); } catch { /* not granted: still works, may need a new download later */ }
  const { CreateWebWorkerMLCEngine } = await lib();
  // The model comes in ~30 parts and each finished part stays in storage: when the connection drops mid-download
  // (common on phones), trying again continues from the parts already saved instead of failing the whole download.
  // Only attempts that saved nothing new count: a slow, dropping connection that keeps advancing is never given up on.
  let best = 0, fruitless = 0;
  for (;;) {
    const worker = new Worker(new URL("../workers/agentWorker.ts", import.meta.url), { type: "module" });
    // A part request can hang without failing (seen: stuck at 85% for minutes). No progress for a while → this attempt
    // is dropped and a new one continues from the saved parts.
    let last = Date.now(), reached = 0;
    let watchdog: ReturnType<typeof setInterval> | undefined;
    const stalled = new Promise<never>((_, reject) => {
      watchdog = setInterval(() => { if (Date.now() - last > STALL_MS) reject(new Error("network stall: no download progress")); }, 5000);
    });
    try {
      return await Promise.race([
        CreateWebWorkerMLCEngine(worker, model, {
          appConfig: await appConfig(),
          initProgressCallback: (r: { progress: number; text: string }) => {
            last = Date.now();
            reached = Math.max(reached, r.progress ?? 0);
            onProgress(r.progress ?? 0, r.text ?? "");
          },
        }),
        stalled,
      ]);
    } catch (e) {
      worker.terminate();
      const network = /network|fetch|cache\.add|load failed|stall/i.test(String((e as Error)?.message || e));
      if (reached > best + 0.005) { best = reached; fruitless = 0; } else fruitless++;
      if (!network || fruitless >= 4) throw e;
      onProgress(best, `retry…`);
      await new Promise((r) => setTimeout(r, 2000 * (fruitless + 1)));
    } finally {
      clearInterval(watchdog);
    }
  }
}

/** Streams an answer; `onText` gets the whole answer so far. Low temperature: it reads data, it does not write stories. */
export async function askAgent(messages: ChatCompletionMessageParam[], onText: (soFar: string) => void): Promise<string> {
  if (!engine) throw new Error("agent not loaded");
  const e = await engine;
  if (e === "native") {
    const p = nativeLlm()!;
    const sub = await p.addListener("token", (t: { text: string }) => onText(cleanAnswer(t.text || "")));
    try {
      const r = await p.generate({ prompt: chatMlPrompt(messages as { role: string; content: string }[]), temperature: 0.2 });
      const out = cleanAnswer(r.text || "");
      onText(out);
      return out;
    } finally {
      await sub.remove();
    }
  }
  const chunks = await e.chat.completions.create({ messages, stream: true, temperature: 0.2, top_p: 0.9, max_tokens: 400 });
  let out = "";
  for await (const c of chunks) {
    out += c.choices[0]?.delta?.content || "";
    onText(out);
  }
  return out;
}

export async function stopAgent() {
  try {
    const e = await engine;
    if (e === "native") await nativeLlm()!.stop();
    else e?.interruptGenerate();
  } catch { /* nothing running */ }
}

/** Removes the model from this device; it can be downloaded again later. */
export async function deleteAgentModel(model: string) {
  if (model === MODEL_NATIVE) {
    try { await nativeLlm()!.stopDownload(); } catch { /* none */ }
    await nativeLlm()!.remove({ file: NATIVE_FILE });
  } else {
    try { const e = await engine; if (e && e !== "native") await e.unload(); } catch { /* not loaded */ }
    await (await lib()).deleteModelAllInfoInCache(model, await appConfig());
  }
  engine = null;
  loadedModel = "";
}
