/** An older Android app without the native plugin, or a browser without WebGPU: no native engine is used. */
import { strict as assert } from "node:assert";
(globalThis as any).Capacitor = { isNativePlatform: () => true, getPlatform: () => "android", isPluginAvailable: () => false, registerPlugin: () => { throw new Error("must not register"); } };
const m = await import("../src/utils/localAgent");
const s = await m.agentSupport();
assert.deepEqual(s, { ok: false, reason: "no-webgpu" }, "node has no navigator.gpu: the WebGPU path reports it");
console.log("local_agent_web ok");
