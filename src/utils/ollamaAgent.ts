/**
 * The assistant on the person's own Ollama (local models on their computer, e.g. qwen2.5:7b and their own agents built
 * on it). Questions and project data go only to that local server; nothing leaves the computer. Ollama answers a page
 * only from origins it allows: a page served from localhost is allowed by default; the published site needs
 * OLLAMA_ORIGINS to include it (the panel shows the one command).
 */
export const DEFAULT_OLLAMA_URL = "http://localhost:11434";
const URL_KEY = "qto-ollama-url", MODEL_KEY = "qto-ollama-model";

export const ollamaUrl = () => { try { return (localStorage.getItem(URL_KEY) || DEFAULT_OLLAMA_URL).replace(/\/+$/, ""); } catch { return DEFAULT_OLLAMA_URL; } };
export const setOllamaUrl = (u: string) => { try { localStorage.setItem(URL_KEY, u.trim() || DEFAULT_OLLAMA_URL); } catch { /* private mode */ } };
export const savedOllamaModel = () => { try { return localStorage.getItem(MODEL_KEY) || ""; } catch { return ""; } };
export const saveOllamaModel = (m: string) => { try { localStorage.setItem(MODEL_KEY, m); } catch { /* private mode */ } };

export interface OllamaModel { name: string; size: number; params?: string }

/** Models on the local Ollama, or null when it does not answer this page (not running, or this origin not allowed). */
export async function ollamaModels(timeoutMs = 2500): Promise<OllamaModel[] | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${ollamaUrl()}/api/tags`, { signal: ctl.signal });
    if (!r.ok) return null;
    const j = await r.json();
    return (j.models || []).map((m: { name: string; size: number; details?: { parameter_size?: string } }) => ({ name: m.name, size: m.size, params: m.details?.parameter_size }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The model the assistant uses: the one chosen before if still there, else a general instruct model (qwen2.5:7b or
 * the person's general agent), else the first. Coding agents (coder / builder) are used only if nothing else exists.
 */
export function pickOllamaModel(models: OllamaModel[], saved = savedOllamaModel()): string {
  const names = models.map((m) => m.name);
  if (saved && names.includes(saved)) return saved;
  const pref = ["qwen2.5:7b", "my-agent:latest", "qwen2.5:14b", "qwen2.5:3b", "llama3.1:8b"];
  for (const p of pref) if (names.includes(p)) return p;
  return names.find((n) => !/coder|builder|checker/i.test(n)) || names[0] || "";
}

let controller: AbortController | null = null;

/** Streams an answer from the local model; `onText` gets the whole answer so far. */
export async function askOllama(model: string, messages: { role: string; content: string }[], onText: (soFar: string) => void): Promise<string> {
  controller?.abort();
  controller = new AbortController();
  const r = await fetch(`${ollamaUrl()}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, stream: true, options: { temperature: 0.2, top_p: 0.9, num_predict: 400, num_ctx: 8192 } }),
    signal: controller.signal,
  });
  if (!r.ok || !r.body) throw new Error(`Ollama ${r.status}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "", out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const j = JSON.parse(line);
        if (j.error) throw new Error(j.error);
        out += j.message?.content || "";
        onText(out);
      } catch (e) {
        if ((e as Error).message && !/JSON/.test((e as Error).message)) throw e;
      }
    }
  }
  return out;
}

export function stopOllama() { controller?.abort(); controller = null; }

/** The command that lets the published site reach the local Ollama (Windows), with the origin of this page. */
export const ollamaOriginsCommand = (origin: string) => `setx OLLAMA_ORIGINS "${origin},http://localhost:*,http://127.0.0.1:*"`;

/** Whether the browser can reach huggingface.co (the browser model's download source): some browsers or blockers stop it. */
export async function huggingFaceReachable(timeoutMs = 6000): Promise<boolean> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch("https://huggingface.co/api/models/mlc-ai/Qwen2.5-1.5B-Instruct-q4f16_1-MLC", { signal: ctl.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
