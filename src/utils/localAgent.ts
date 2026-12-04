/**
 * The private assistant's model: an open model (Qwen2.5 1.5B Instruct, 4-bit) run in the browser on the device's GPU
 * (WebGPU) by WebLLM. It is downloaded once (public model files, about 1 GB) and kept in the browser's storage; after that
 * it works offline. No question, project or answer leaves the device, and there is no account, key or fee.
 */
import type { MLCEngineInterface, ChatCompletionMessageParam } from "@mlc-ai/web-llm";

/** Half-precision build where the GPU supports it (smaller, faster); full-precision build otherwise. */
export const MODEL_F16 = "Qwen2.5-1.5B-Instruct-q4f16_1-MLC";
export const MODEL_F32 = "Qwen2.5-1.5B-Instruct-q4f32_1-MLC";
/** Approximate one-time download, shown before asking (MB). */
export const MODEL_DOWNLOAD_MB = 1000;
/** No download or load progress for this long → the attempt is treated as stuck and started again (saved parts kept). */
const STALL_MS = 90_000;

export type AgentSupport = { ok: true; model: string } | { ok: false; reason: "no-webgpu" | "no-adapter" };

let support: Promise<AgentSupport> | null = null;

/** Whether this device can run the model (a WebGPU adapter), and which build fits it. */
export function agentSupport(): Promise<AgentSupport> {
  if (!support)
    support = (async (): Promise<AgentSupport> => {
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
    return await (await lib()).hasModelInCache(model, await appConfig());
  } catch {
    return false;
  }
}

let engine: Promise<MLCEngineInterface> | null = null;
let loadedModel = "";

/** Loads the model (downloading it the first time); `onProgress` gets 0..1 and the library's status text. */
export function loadAgent(model: string, onProgress: (fraction: number, text: string) => void): Promise<MLCEngineInterface> {
  if (engine && loadedModel === model) return engine;
  loadedModel = model;
  engine = (async () => {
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
  })();
  engine.catch(() => { engine = null; loadedModel = ""; });
  return engine;
}

/** Streams an answer; `onText` gets the whole answer so far. Low temperature: it reads data, it does not write stories. */
export async function askAgent(messages: ChatCompletionMessageParam[], onText: (soFar: string) => void): Promise<string> {
  if (!engine) throw new Error("agent not loaded");
  const e = await engine;
  const chunks = await e.chat.completions.create({ messages, stream: true, temperature: 0.2, top_p: 0.9, max_tokens: 700 });
  let out = "";
  for await (const c of chunks) {
    out += c.choices[0]?.delta?.content || "";
    onText(out);
  }
  return out;
}

export async function stopAgent() {
  try { (await engine)?.interruptGenerate(); } catch { /* nothing running */ }
}

/** Removes the model from this device (frees about 1 GB); it can be downloaded again later. */
export async function deleteAgentModel(model: string) {
  try { await (await engine)?.unload(); } catch { /* not loaded */ }
  engine = null;
  loadedModel = "";
  await (await lib()).deleteModelAllInfoInCache(model, await appConfig());
}
