import { strict as assert } from "node:assert";
import { pdfScaleDenominator, sheetScaleLabel, staleScale } from "../src/utils/sheetScale";

// A sheet read before 8.61 (no page rotation recorded) kept the old reader's scale: Steel work p2 read 1:476 for 1:229.7.
const old: any = { pageWidthPt: 1191, pageHeightPt: 842, userUnit: 1, detectedDenominator: 476.4, scaleConfidence: "medium" };
const fresh: any = { ...old, detectedDenominator: 229.71, pageRotate: 270 };
assert.equal(staleScale(old), true);
assert.equal(pdfScaleDenominator(old), undefined, "an old reader's scale is not used for lengths or areas");
assert.equal(sheetScaleLabel({ fileType: "pdf", pdfVector: old } as any), "قديم، أعد رفع الملف");
assert.equal(pdfScaleDenominator(fresh), 229.71);
assert.equal(sheetScaleLabel({ fileType: "pdf", pdfVector: fresh } as any), "1:229.7");
assert.equal(pdfScaleDenominator({ ...fresh, scaleConfidence: "low" }), undefined);
// The person's own calibration always wins, old sheet or not.
assert.equal(sheetScaleLabel({ fileType: "pdf", pdfVector: old, calibration: { metersPerPixel: 0.05 } } as any), "معاير");
console.log("   PASS [stale_scale]: old-reader scales are refused, fresh ones and calibrations kept.");
