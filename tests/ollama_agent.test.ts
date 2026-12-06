/** 8.102: the assistant on the local Ollama — model choice, streamed answers, the origins command. */
import { strict as assert } from "node:assert";
import { askOllama, ollamaModels, ollamaOriginsCommand, pickOllamaModel } from "../src/utils/ollamaAgent";
import { agentErrorText } from "../src/components/AssistantPanel";

const M = (n: string) => ({ name: n, size: 1 });
assert.equal(pickOllamaModel([M("my-coder:latest"), M("qwen2.5:7b"), M("my-agent:latest")], ""), "qwen2.5:7b", "a general model first");
assert.equal(pickOllamaModel([M("my-coder:latest"), M("planner-agent:latest")], ""), "planner-agent:latest", "coding agents only as a last resort");
assert.equal(pickOllamaModel([M("my-coder:latest")], ""), "my-coder:latest");
assert.equal(pickOllamaModel([M("qwen2.5:7b"), M("my-agent:latest")], "my-agent:latest"), "my-agent:latest", "the person's choice is kept");
assert.equal(pickOllamaModel([], ""), "");
assert.ok(ollamaOriginsCommand("https://quantity-takeoff1.steelflow.workers.dev").includes("OLLAMA_ORIGINS"));

// a streamed /api/chat answer (NDJSON), split across chunks
const g = globalThis as any;
g.localStorage = { getItem: () => null, setItem: () => undefined };
const lines = ['{"message":{"content":"مجموع "}}\n{"message":{"con', 'tent":"الحديد 2.5 طن"}}\n', '{"done":true}\n'];
g.fetch = async (url: string) => {
  if (url.endsWith("/api/tags")) return new Response(JSON.stringify({ models: [{ name: "qwen2.5:7b", size: 4.7e9, details: { parameter_size: "7.6B" } }] }));
  const body = new ReadableStream({ start(c) { for (const l of lines) c.enqueue(new TextEncoder().encode(l)); c.close(); } });
  return new Response(body);
};
(async () => {
  const models = await ollamaModels();
  assert.equal(models?.[0].params, "7.6B");
  const seen: string[] = [];
  const out = await askOllama("qwen2.5:7b", [{ role: "user", content: "?" }], (s) => seen.push(s));
  assert.equal(out, "مجموع الحديد 2.5 طن");
  assert.ok(seen.length >= 2, "streamed");
  g.fetch = async () => { throw new TypeError("Failed to fetch"); };
  assert.equal(await ollamaModels(), null, "not reachable → null");
  assert.ok(agentErrorText("huggingface blocked: the browser cannot reach huggingface.co").title.includes("huggingface"));
  console.log("ollama agent ok");
})();
