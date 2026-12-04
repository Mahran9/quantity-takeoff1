/// <reference lib="webworker" />
// The on-device model runs here, off the page's thread, so the app stays responsive while it answers.
import { WebWorkerMLCEngineHandler } from "@mlc-ai/web-llm";

const handler = new WebWorkerMLCEngineHandler();
self.onmessage = (msg: MessageEvent) => handler.onmessage(msg);
