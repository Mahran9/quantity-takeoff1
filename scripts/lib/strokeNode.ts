/** The app's upload-time stroke-text reader (src/utils/strokeOcr) run in node for the bench, cached per page on disk. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { MARK_ALPHABET, readStrokePage, type PageFrame } from "../../src/utils/strokeOcr";
import type { PdfPath } from "../../src/utils/pdfVector";

export function nodeStrokeReader(cacheDir: string) {
  mkdirSync(cacheDir, { recursive: true });
  let worker: any = null;
  return {
    async read(fileKey: string, page: number, paths: PdfPath[], frame: PageFrame) {
      const f = join(cacheDir, `stroke-${createHash("sha1").update(`${fileKey}|${page}|v17`).digest("hex").slice(0, 16)}.json`);
      if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
      const { createCanvas } = await import("@napi-rs/canvas");
      if (!worker) {
        const T = (await import("tesseract.js")).default;
        worker = await T.createWorker("eng", 1, { cachePath: cacheDir });
        await worker.setParameters({ tessedit_pageseg_mode: "7" });
      }
      const r = await readStrokePage(paths, frame, (w, h) => createCanvas(w, h) as any, async (c: any, mode?: "mark") => {
        if (mode === "mark") await worker.setParameters({ tessedit_char_whitelist: MARK_ALPHABET });
        try {
          const res = await worker.recognize(c.toBuffer("image/png"));
          return { text: res.data.text || "", confidence: res.data.confidence };
        } finally {
          if (mode === "mark") await worker.setParameters({ tessedit_char_whitelist: "" });
        }
      });
      writeFileSync(f, JSON.stringify(r));
      return r;
    },
    async done() { if (worker) await worker.terminate(); worker = null; },
  };
}
