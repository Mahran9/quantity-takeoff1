/** 8.95: the version check compares numbers (8.10 is newer than 8.9) and the assistant's download errors read plainly. */
import { strict as assert } from "node:assert";
import { isNewer } from "../src/components/AppUpdateCard";
import { agentErrorText } from "../src/components/AssistantPanel";

assert.equal(isNewer("8.95.0", "8.94.0"), true);
assert.equal(isNewer("8.10.0", "8.9.0"), true, "numbers, not text");
assert.equal(isNewer("8.94.0", "8.94.0"), false);
assert.equal(isNewer("8.93.1", "8.94.0"), false);
assert.equal(isNewer("9.0", "8.99.9"), true);

const net = agentErrorText("TypeError: Failed to fetch");
assert.ok(net.title.includes("تنزيل"), "a network failure says the download failed");
assert.ok(agentErrorText("QuotaExceededError: storage full").title.includes("مساحة"));
assert.ok(agentErrorText("WebGPU device lost").title.includes("الرسوميات"));
assert.ok(agentErrorText("something odd").title.length > 0);
console.log("version check and assistant error texts ok");
