/**
 * 8.89: the assistant inside the Android app runs on the app's native plugin (WebGPU in the Android WebView is not
 * reliable); the prompt is written in Qwen's chat format by the app.
 */
import { strict as assert } from "node:assert";

// Inside the Android app that includes the plugin: the native engine and its 1.6 GB build are chosen.
const calls: string[] = [];
(globalThis as any).Capacitor = {
  isNativePlatform: () => true,
  getPlatform: () => "android",
  isPluginAvailable: (n: string) => n === "LocalLlm",
  registerPlugin: (n: string) => { calls.push(n); return { status: async () => ({ downloaded: true, partBytes: 0, loaded: false, backend: "", freeBytes: 9e9 }) }; },
};
const m = await import("../src/utils/localAgent");
const s = await m.agentSupport();
assert.deepEqual(s, { ok: true, model: m.MODEL_NATIVE });
assert.equal(m.modelDownloadMb(m.MODEL_NATIVE), 1600);
assert.equal(m.modelDownloadMb(m.MODEL_F16), 1000);
assert.equal(await m.isModelDownloaded(m.MODEL_NATIVE), true);
assert.deepEqual(calls, ["LocalLlm"], "plugin registered once");

// Qwen chat format: each message framed, the answer opened for the model.
assert.equal(
  m.chatMlPrompt([{ role: "system", content: "قواعد" }, { role: "user", content: "سؤال" }]),
  "<|im_start|>system\nقواعد<|im_end|>\n<|im_start|>user\nسؤال<|im_end|>\n<|im_start|>assistant\n",
);
console.log("local_agent ok");
