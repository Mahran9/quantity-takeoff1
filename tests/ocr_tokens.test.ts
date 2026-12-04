/**
 * 8.79: words read by OCR from a page drawn as outlines become positioned tokens the schedule reader can read, and every
 * line built on them arrives as «needs review».
 */
import { strict as assert } from "node:assert";
import { cleanOcrWord, needsOcrTokens, ocrWordsToTokens, OcrWord } from "../src/utils/ocrTokens";
import { runTakeoff } from "../src/engine/pipeline";

// Frame lines and letters misread for digits.
assert.equal(cleanOcrWord("|F12]"), "F12");
assert.equal(cleanOcrWord("Fl"), "F1");
assert.equal(cleanOcrWord("B1O"), "B10");
assert.equal(cleanOcrWord("1.2O"), "1.20");
assert.equal(cleanOcrWord("l50"), "150");
assert.equal(cleanOcrWord("TO"), "TO", "a word stays a word");
assert.equal(cleanOcrWord("NO"), "NO");
assert.equal(cleanOcrWord("MARK:"), "MARK");

// Pixels → normalised top-left boxes; low confidence dropped; a word the text layer already holds is not doubled.
const toks = ocrWordsToTokens(
  { words: [
    { text: "F1", confidence: 91, bbox: { x0: 100, y0: 200, x1: 120, y1: 210 } },
    { text: "160", confidence: 30, bbox: { x0: 200, y0: 200, x1: 230, y1: 210 } },
    { text: "SCHEDULE", confidence: 95, bbox: { x0: 500, y0: 50, x1: 600, y1: 60 } },
  ], width: 1000, height: 500 },
  [{ id: "t", text: "SCHEDULE", x: 0.502, y: 0.098, w: 0.1, h: 0.02, source: "pdf_text" }],
);
assert.deepEqual(toks.map((t) => [t.text, t.x, t.y, t.source]), [["F1", 0.1, 0.4, "ocr_text"]]);

// Which pages are read by OCR: almost no numbers in the text layer (single digits of a title block do not count).
const tk = (text: string) => ({ id: text, text, x: 0, y: 0, w: 0.01, h: 0.01, source: "pdf_text" as const });
assert.equal(needsOcrTokens({ fileType: "pdf", visualTokens: [tk("SCHEDULE"), tk("1"), tk("2")] }), true);
assert.equal(needsOcrTokens({ fileType: "pdf", visualTokens: Array.from({ length: 20 }, (_, i) => tk(String(100 + i))) }), false);
assert.equal(needsOcrTokens({ fileType: "dxf", visualTokens: [] }), false);
assert.equal(needsOcrTokens({ fileType: "pdf", visualTokens: [{ ...tk("F1"), source: "ocr_text" }] }), false, "read once");

// End to end: footing plan with its marks as text, footing schedule drawn as outlines (no text layer) read by OCR.
const W = 2000, H = 1400;
const words: OcrWord[] = [];
const word = (text: string, x: number, y: number) => words.push({ text, confidence: 90, bbox: { x0: x * W, y0: y * H, x1: (x + 0.009) * W, y1: (y + 0.008) * H } });
word("P.C", 0.36, 0.40); word("R.C", 0.45, 0.40);
const xs = [0.3606, 0.3899, 0.4195, 0.4485, 0.4778, 0.5085];
["L", "W", "H", "L", "W", "H"].forEach((l, k) => word(l, xs[k], 0.42));
const rows: [string, number[]][] = [["F1", [160, 120, 10, 140, 110, 50]], ["F2", [190, 130, 10, 170, 120, 50]], ["F3", [210, 90, 10, 190, 80, 50]], ["F4", [170, 120, 10, 150, 110, 50]]];
rows.forEach(([m, v], i) => { const y = 0.45 + i * 0.027; word(m, 0.33, y); v.forEach((n, k) => word(String(n), xs[k], y)); });
const sheet = (id: string, texts: string[]): any => ({ id, code: id.toUpperCase(), title: id, fileType: "pdf",
  visualTokens: texts.map((t, i) => ({ id: `${id}${i}`, text: t, x: 0.1 + (i % 7) * 0.05, y: 0.1 + Math.floor(i / 7) * 0.05, w: 0.01, h: 0.01, source: "pdf_text" })) });
const plan = sheet("p3", ["F1", "F1", "F2", "F3", "F4", "F4", "FOOTING", "PLAN"]);
const sched = sheet("p12", []);
const asked: string[] = [];
const run = await runTakeoff([plan, sched], [plan, sched], {}, async (sh) => {
  asked.push(sh.id);
  return sh.id === "p12" ? { labels: [], words, width: W, height: H } : null;
});
assert.ok(asked.includes("p12"));
assert.equal(run.ocrTokens.find((o) => o.sheetId === "p12")?.tokens.length, words.length);
const rc = run.perSheet.flatMap((s) => s.cands).find((c) => c.id === "sch-footing-rc")!;
const want = 2 * 1.4 * 1.1 * 0.5 + 1.7 * 1.2 * 0.5 + 1.9 * 0.8 * 0.5 + 2 * 1.5 * 1.1 * 0.5;
assert.ok(rc && Math.abs(rc.quantity - Math.round(want * 1000) / 1000) < 1e-6, `footings from the OCR'd schedule: ${rc?.quantity} vs ${want}`);
assert.equal(rc.review, true, "a schedule read by OCR waits for the person");
assert.notEqual(rc.confidence, "high");
assert.ok(rc.checks.some((c) => /القراءة الضوئية/.test(c)));

// Without OCR the same set reads no footing volume (the schedule has no text).
const none = await runTakeoff([plan, sheet("p12", [])], [plan, sheet("p12", [])], {});
assert.ok(!none.perSheet.flatMap((s) => s.cands).some((c) => c.id === "sch-footing-rc"));
console.log("ocr_tokens ok");
