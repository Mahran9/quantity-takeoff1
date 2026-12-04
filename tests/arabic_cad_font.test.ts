/**
 * Arabic typed with keyboard-mapped CAD fonts (sosa.shx, JADID.shx…): decoded to Arabic letters, by the style's font
 * (DWG) or by the text itself (DXF), without touching English text, numbers or CAD codes. Strings are real texts
 * from a structural DWG.
 */
import { strict as assert } from "node:assert";
import { decodeKeyboardArabic, looksKeyboardArabic, isKeyboardArabicFont, fixArabicCadTexts } from "../src/utils/arabicCadFont";
import { dwgDatabaseToDxfObject } from "../src/utils/dwgConvert";
import { buildDxfToolData, textPose, explodeDxf } from "../src/utils/dxfGeometry";

const cases: [string, string][] = [
  ["Hgp]d] HgstgD Hgrwdv", "الحديد السفلي القصير"],
  ["Hgrhu]M Hguh}dm", "القاعدة العادية"],
  ["kl,`[ jsgdP", "نموذج تسليح"],
  ["HvjthU Hg{sv", "ارتفاع الجسر"],
  [":hkhJ r'V  8   lL", "كانات قطر  8   مم"],
  [",>K Hgljv Hg',gD", "وزن المتر الطولي"],
  ["djL ulG {sv lrg,F lU srT Hg],v Hgld>HkdK", "يتم عمل جسر مقلوب مع سقف الدور الميزانين"],
  ["Xfuh] HBs',Hkm", "أبعاد الاسطوانة"],
  ["lbp/\\\\\\\\hJ", "ملاحظات"], // kashida run dropped
  ["6   è   8  \\  L", "6   Ø   8  /  م"],
  ["%%u fsl;  0.20 l", "%%u بسمك  0.20 م"], // %%u kept for the cleaner; 0.20 stays a number
];
for (const [k, ar] of cases) assert.equal(decodeKeyboardArabic(k), ar, k);

// Bytes above 127 (read as Windows-1256), brackets typed mirrored, the closing 0 as a full stop
assert.equal(decodeKeyboardArabic("d,L lK jhvdO Hkjihî"), "يوم من تاريخ انتهاء");
assert.equal(decodeKeyboardArabic("sl; Hgy'hî HgovshkD B drG uK  7   sL g{ldU ukhwV H%%146shshJ 0"), "سمك الغطاء الخرساني لا يقل عن  7   سم لجميع عناصر الأساسات.");
assert.equal(decodeKeyboardArabic("wllJ H’ul]M"), "صممت الأعمدة");
assert.equal(decodeKeyboardArabic("%%u l}M luhg[m HgukhwV Hوkahçdm fhgldhي ) ugD HBrG ( 0"), "%%u مدة معالجة العناصر الإنشائية بالمياه ( علي الاقل ).");
// JADID stores numbers backwards ("82" is drawn as 28)
assert.equal(decodeKeyboardArabic("fu}  82  d<L lK jhVdO HgwF 0", false, true), "بعد  28  يوم من تاريخ الصب.");

// MTEXT: codes kept, a group switched to Arial stays Latin
assert.equal(decodeKeyboardArabic("\\A1;{\\H0.7x;Hgrhu]M}\\P{\\fArial|b0;C3}", true), "\\A1;{\\H0.7x;القاعدة}\\P{\\fArial|b0;C3}");

// recognised from the text itself
for (const k of ["Hgp]d] HgstgD Hgrwdv", "kl,`[ jsgdP", "fhg:{L", "HvjthU Hg{sv", "ul,] l>v,U"]) assert.ok(looksKeyboardArabic(k), k);
for (const en of ["Cross Rib", "DB = DROP BEAM.", "5%%C8mm/m BOTH WAYS", "TYPICAL DETAIL OF SOLID PART & CROSS RIB", "5 kN/m2",
  "{\\fArial|b1|i0|c0|p34;SCHEDULE OF FOOTINGS}", "Office Should Be Referred To Any Discrep", "DON'T SCALE", "McGraw HB1",
  "Bot.%%C14@140C/C", "C3", "GB5", "1-  All Dimensions And Levels In Structural Drawings", "e.g. 3.00 m x 2.00 m"]) assert.ok(!looksKeyboardArabic(en), en);

assert.ok(isKeyboardArabicFont("SOSA.shx") && isKeyboardArabicFont("C:\\FONTS\\JADID.SHX") && isKeyboardArabicFont("xarb.shx"));
assert.ok(!isKeyboardArabicFont("arial.ttf") && !isKeyboardArabicFont("romans.shx") && !isKeyboardArabicFont(""));

// DWG: decided by the style's font (a short text the content test cannot tell), English styles untouched,
// block texts too; decoded texts run leftward from their point.
const { parsed, stats } = dwgDatabaseToDxfObject({
  tables: { STYLE: { entries: [{ name: "a_text", font: "sosa.shx" }, { name: "Standard", font: "arial.ttf" }] }, BLOCK_RECORD: { entries: [
    { name: "D", entities: [{ type: "TEXT", layer: "T", text: "lL", styleName: "a_text", startPoint: { x: 0, y: 0 }, textHeight: 1 }] },
  ] } },
  entities: [
    { type: "TEXT", layer: "T", text: "Hg{sv", styleName: "A_TEXT", startPoint: { x: 50, y: 50 }, textHeight: 1 },
    { type: "TEXT", layer: "T", text: "GB5", styleName: "a_text-not-a-style", startPoint: { x: 50, y: 50 }, textHeight: 1 },
    { type: "TEXT", layer: "T", text: "lL", styleName: "Standard", startPoint: { x: 70, y: 50 }, textHeight: 1 },
    { type: "INSERT", layer: "T", name: "D", insertionPoint: { x: 10, y: 10 } },
  ],
});
assert.equal(parsed.entities[0].text, "الجسر");
assert.equal(parsed.entities[0].rtl, true);
assert.equal(parsed.entities[1].text, "GB5");
assert.equal(parsed.entities[2].text, "lL", "an Arial style keeps a text that does not look Arabic");
assert.equal(parsed.blocks.D.entities[0].text, "مم");
assert.equal(stats.arabicTexts, 2);

// DXF (no styles): by the text itself
const dxf = { entities: [{ type: "TEXT", text: "Hgrhu]M Hguh}dm" }, { type: "TEXT", text: "SCHEDULE OF FOOTINGS" }] };
assert.equal(fixArabicCadTexts(dxf), 1);
assert.equal(dxf.entities[0].text, "القاعدة العادية");
assert.equal(dxf.entities[1].text, "SCHEDULE OF FOOTINGS");

// A right-to-left text's search box lies left of its point.
const td = buildDxfToolData({ bounds: { minX: 0, minY: 0, maxX: 100, maxY: 70 }, parsedData: parsed } as any)!;
const hit = td.searchTokens.find((t) => t.text === "الجسر")!;
const pt = td.searchTokens.find((t) => t.text === "GB5")!;
assert.ok(Math.abs(hit.x + hit.w - pt.x) < 1e-9, "ends at its point, where a left-to-right text at the same point starts");
// Mirror flags: rotation 180° + backward + upside down (flag 6) reads upright, as in the drawing's JADID notes.
const { parsed: fl } = dwgDatabaseToDxfObject({ entities: [{ type: "TEXT", layer: "T", text: "l}M", startPoint: { x: 0, y: 0 }, textHeight: 1, rotation: Math.PI, generationFlag: 6, styleName: "G" }],
  tables: { STYLE: { entries: [{ name: "G", font: "JADID.shx" }] } } });
assert.equal(fl.entities[0].generationFlag, 6);
const pose = textPose(fl.entities[0]);
assert.ok(Math.abs(((pose.rot % 360) + 360) % 360) < 1e-9, "upright: " + pose.rot);
assert.equal(pose.rtl, true, "still runs right to left");
assert.equal(textPose({ rotation: 0, generationFlag: 2 }).rtl, true, "backward Latin runs leftward");
const ex6 = explodeDxf(fl).texts[0];
assert.ok(Math.abs(((ex6.rot % 360) + 360) % 360) < 1e-9 && ex6.rtl === true);
console.log("PASS arabic_cad_font");
