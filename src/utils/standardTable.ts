// i18n-keep-file
/**
 * الجدول الأساسي: the contractor's own price table for a steel warehouse with its concrete works (8.73). Its sections,
 * items, units and unit prices are stored in Arabic (data keys); English names live in src/i18n/en.ts and are shown
 * with td() / inLang(). The price list (utils/priceBook) starts with these entries and every price stays editable.
 */
export interface StandardItem { code: string; section: number; name: string; unit: string; price: number }

/** Numbered like the typed quotation, so exports keep this order and the person's item numbers (1.1, 1.2 …). */
export const STANDARD_SECTIONS: { n: number; name: string }[] = [
  { n: 1, name: "أعمال الهيكل الحديدي" },
  { n: 2, name: "أعمال التكسية" },
  { n: 3, name: "أعمال الملحقات" },
  { n: 4, name: "أعمال التركيب شاملة المعدات" },
  { n: 5, name: "أعمال الحفر والردم والبيس كورس" },
  { n: 6, name: "الأعمال الخرسانية" },
  { n: 7, name: "أعمال العزل" },
  { n: 8, name: "أعمال البلوك" },
];

export const sectionTitle = (n: number) => `${n}. ${STANDARD_SECTIONS.find((s) => s.n === n)?.name ?? ""}`;

export const STANDARD_ITEMS: StandardItem[] = [
  { code: "1.1", section: 1, name: "توريد وتصنيع الأعمدة الرئيسية للهنجر قطاع ايبيم IPE 350 حسب المخططات الإنشائية", unit: "طن", price: 4200 },
  { code: "1.2", section: 1, name: "توريد وتصنيع أعمدة الواجهات للهنجر قطاع ايبيم IPE 300 حسب المخططات الإنشائية", unit: "طن", price: 4200 },
  { code: "1.3", section: 1, name: "توريد وتصنيع الجمالونات للهنجر قطاع ايبيم IPE 400 شاملة الهاونشات حسب المخططات الإنشائية", unit: "طن", price: 4200 },
  { code: "1.4", section: 1, name: "توريد وتصنيع المدادات للسقف من التيوب حسب المخططات الإنشائية", unit: "طن", price: 4200 },
  { code: "1.5", section: 1, name: "توريد وتصنيع التربيط للسقف من الزوايا المزدوجة 2L 60×60×5 شاملة مساند الشفة", unit: "طن", price: 4200 },
  { code: "1.6", section: 1, name: "توريد وتصنيع بليتات القواعد والوصلات والمقويات للهيكل الحديدي", unit: "طن", price: 4200 },
  { code: "1.7", section: 1, name: "توريد الجوايط للقواعد M24 شاملة الصواميل والوردات", unit: "طن", price: 4200 },
  { code: "1.8", section: 1, name: "توريد وتصنيع المزاريب للهنجر من الصاج المجلفن", unit: "طن", price: 4200 },
  { code: "1.9", section: 1, name: "توريد وتصنيع الفلاشنج للتاج وحواف الواجهات من الصاج المجلفن", unit: "طن", price: 4200 },
  { code: "1.10", section: 1, name: "دهان الهيكل الحديدي طبقة أساس مانع للصدأ وطبقة وجه نهائي", unit: "مقطوعية", price: 10000 },
  { code: "2.1", section: 2, name: "توريد ألواح التكسية للسقف من الصاج المعرج (الشينكو)", unit: "م²", price: 35 },
  { code: "2.2", section: 2, name: "توريد العزل الحراري للسقف (العزل الكويتي)", unit: "م²", price: 10 },
  { code: "3.1", section: 3, name: "توريد وتركيب مواسير تصريف مياه الأمطار للمزاريب", unit: "عدد", price: 350 },
  { code: "4.1", section: 4, name: "تركيب الهيكل الحديدي وألواح التكسية والعزل والملحقات شامل الرافعات والمعدات", unit: "م²", price: 50 },
  { code: "5.1", section: 5, name: "حفر القواعد والميدات وقاعدة السور حتى منسوب التأسيس شامل ترحيل الفائض", unit: "م³", price: 20 },
  { code: "5.2", section: 5, name: "ردم ودك على طبقات لا تزيد عن 25 سم بناتج الحفر حول القواعد والميدات شامل الرش", unit: "م³", price: 25 },
  { code: "5.3", section: 5, name: "توريد وفرش ودك طبقة بيس كورس سماكة 20 سم تحت البلاطة الأرضية على طبقات بنسبة دمك لا تقل عن 95%", unit: "م³", price: 55 },
  { code: "6.1", section: 6, name: "توريد خرسانة عادية للنظافة تحت القواعد سماكة 10 سم", unit: "م³", price: 250 },
  { code: "6.2", section: 6, name: "توريد خرسانة مسلحة للقواعد والرقاب والأعمدة والميدات وكمرات الربط والبلاطة الأرضية والسور", unit: "م³", price: 285 },
  { code: "6.3", section: 6, name: "توريد حديد التسليح حسب جداول التسليح في المخططات الإنشائية", unit: "طن", price: 3500 },
  { code: "6.4", section: 6, name: "أعمال التنفيذ للخرسانات شاملة النجارة والحدادة والصب والمعالجة (م² مسطح)", unit: "م²", price: 180 },
  { code: "7.1", section: 7, name: "توريد ودهان عزل بيتوميني طبقتين للقواعد والرقاب والميدات وأساسات السور", unit: "م²", price: 10 },
  { code: "8.1", section: 8, name: "توريد بلوك معزول حرارياً سماكة 20 سم للجدران الخارجية", unit: "م²", price: 55 },
  { code: "8.2", section: 8, name: "توريد بلوك أسمنتي مفرغ سماكة 20 سم للفواصل الداخلية والمكاتب والسور", unit: "م²", price: 30 },
  { code: "8.3", section: 8, name: "أعمال تنفيذ البلوك شاملة المونة والتشريك", unit: "م²", price: 15 },
];

/** The one-price groups of the price list, from the same table (filled only where the person has not set one). */
export const STANDARD_RATES = { concrete: 285, rebar: 3500, frame: 4200, purlin: 4200, cladding: 35, masonry: 30, masonryInsulated: 55 } as const;
