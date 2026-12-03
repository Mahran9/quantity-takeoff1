/** Steel weights used by the manual item form (formerly the separate steel calculator). */
import { t } from "../i18n";
export interface SteelSectionSpec {
  name: string;
  weightPerMeter: number;
  group: string;
}

export const STEEL_SECTIONS: SteelSectionSpec[] = [
  { name: "IPE 140", weightPerMeter: 12.9, group: "كمرات IPE" },
  { name: "IPE 160", weightPerMeter: 15.8, group: "كمرات IPE" },
  { name: "IPE 180", weightPerMeter: 18.8, group: "كمرات IPE" },
  { name: "IPE 200", weightPerMeter: 22.4, group: "كمرات IPE" },
  { name: "IPE 220", weightPerMeter: 26.2, group: "كمرات IPE" },
  { name: "IPE 240", weightPerMeter: 30.7, group: "كمرات IPE" },
  { name: "IPE 270", weightPerMeter: 36.1, group: "كمرات IPE" },
  { name: "IPE 300", weightPerMeter: 42.2, group: "كمرات IPE" },
  { name: "IPE 330", weightPerMeter: 49.1, group: "كمرات IPE" },
  { name: "IPE 360", weightPerMeter: 57.1, group: "كمرات IPE" },
  { name: "IPE 400", weightPerMeter: 66.3, group: "كمرات IPE" },
  { name: "HEA 100", weightPerMeter: 16.7, group: "أعمدة وكمرات HEA" },
  { name: "HEA 120", weightPerMeter: 19.9, group: "أعمدة وكمرات HEA" },
  { name: "HEA 140", weightPerMeter: 24.7, group: "أعمدة وكمرات HEA" },
  { name: "HEA 160", weightPerMeter: 30.4, group: "أعمدة وكمرات HEA" },
  { name: "HEA 180", weightPerMeter: 35.5, group: "أعمدة وكمرات HEA" },
  { name: "HEA 200", weightPerMeter: 42.3, group: "أعمدة وكمرات HEA" },
  { name: "HEA 220", weightPerMeter: 50.5, group: "أعمدة وكمرات HEA" },
  { name: "HEA 240", weightPerMeter: 60.3, group: "أعمدة وكمرات HEA" },
  { name: "HEA 260", weightPerMeter: 68.2, group: "أعمدة وكمرات HEA" },
  { name: "HEA 280", weightPerMeter: 76.4, group: "أعمدة وكمرات HEA" },
  { name: "HEA 300", weightPerMeter: 88.3, group: "أعمدة وكمرات HEA" },
  { name: "HEA 320", weightPerMeter: 97.6, group: "أعمدة وكمرات HEA" },
  { name: "HEA 340", weightPerMeter: 105, group: "أعمدة وكمرات HEA" },
  { name: "HEA 360", weightPerMeter: 112, group: "أعمدة وكمرات HEA" },
  { name: "HEA 400", weightPerMeter: 125, group: "أعمدة وكمرات HEA" },
  { name: "HEB 160", weightPerMeter: 42.6, group: "أعمدة HEB" },
  { name: "HEB 200", weightPerMeter: 61.3, group: "أعمدة HEB" },
  { name: "HEB 240", weightPerMeter: 83.2, group: "أعمدة HEB" },
  { name: "HEB 300", weightPerMeter: 117.0, group: "أعمدة HEB" },
  { name: "UPN 100", weightPerMeter: 10.6, group: "مجرى UPN" },
  { name: "UPN 120", weightPerMeter: 13.4, group: "مجرى UPN" },
  { name: "UPN 160", weightPerMeter: 18.8, group: "مجرى UPN" },
  { name: "UPN 200", weightPerMeter: 25.3, group: "مجرى UPN" },
  { name: "C-Purlin 150×50×2.0mm", weightPerMeter: 4.1, group: "مدادات Purlin" },
  { name: "C-Purlin 200×65×2.0mm", weightPerMeter: 5.4, group: "مدادات Purlin" },
  { name: "Z-Purlin 200×65×2.5mm", weightPerMeter: 6.7, group: "مدادات Purlin" },
  { name: t("تيوب مربع 50×50×2mm"), weightPerMeter: 2.95, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مربع 80×80×3mm"), weightPerMeter: 7.09, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مربع 100×100×4mm"), weightPerMeter: 11.73, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مستطيل 100×50×3mm"), weightPerMeter: 6.62, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مستطيل 120×60×3mm"), weightPerMeter: 8.03, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مستطيل 40×80×1.5mm"), weightPerMeter: 2.75, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مستطيل 40×60×2mm"), weightPerMeter: 2.89, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مستطيل 50×100×2mm"), weightPerMeter: 4.43, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مستطيل 60×120×3mm"), weightPerMeter: 8.03, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مربع 40×40×2mm"), weightPerMeter: 2.31, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مربع 60×60×3mm"), weightPerMeter: 5.19, group: "تيوبات SHS/RHS" },
  { name: t("تيوب مربع 120×120×5mm"), weightPerMeter: 17.5, group: "تيوبات SHS/RHS" },
];

export const REBAR_DIAMETERS = [8, 10, 12, 14, 16, 18, 20, 22, 25, 32];

/** Rebar kg per metre: d² / 162.2 (d in mm). */
export const rebarKgPerM = (d: number) => (d * d) / 162.2;
/** Steel plate kg: L (m) × W (m) × t (mm) × 7.85. */
export const plateKg = (L: number, W: number, tMm: number) => L * W * tMm * 7.85;
