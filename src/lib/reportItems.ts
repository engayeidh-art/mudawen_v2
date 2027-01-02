import { APPROVED_ITEMS, currentItem } from '../data/approvedLists';
import { normalizeArabicSearch } from '../data/notesLibraryV5';
import { DefectItem } from '../types/mudawwin';
import { OLD_ITEM_NAMES } from './clientProjects';
import { NumberedDefect } from './reportDocumentBuilder';

/** Item names of older reports that the other lists of old names don't cover. Titles come normalized. */
const OLDER: Record<string, string | ((title: string, text: string) => string)> = {
  'البلاط (أرضيات وجدران)': (title, text) => {
    for (const t of [title, text]) {
      const floor = /ارضي/.test(t);
      const wall = /جدار|جدران|حايط|حائط/.test(t);
      if (floor !== wall) return floor ? 'الأرضيات' : 'بلاط الجدران';
    }
    return 'البلاط (أرضيات وجدران)'; // The note doesn't say which: it keeps its own folder
  },
  الأسوار: 'الفناء والسور',
  'المنطقة الزراعية': 'الفناء والسور',
  'مظلات المواقف': 'الفناء والسور',
  'البوابات وباب الكراج': 'البوابة والكراج',
  'حاجز السطح (البرابيت)': 'السطح',
  'العزل وتصريف الأمطار': (title) => (/عزل/.test(title) ? 'السطح' : 'تصريف الأمطار والتهوية'),
  'الباب الرئيسي': 'الأبواب',
  الدرابزين: 'الدرج',
  'الأفياش (خارجي)': 'الأفياش والمفاتيح',
  'الإنارة (خارجي)': 'الإنارة',
  'التمديدات الظاهرة (خارجي)': 'الأسلاك والتمديدات',
  'الجرس والإنتركم والتمديدات': 'التيار الخفيف',
  'الإنتركم (الشاشة الداخلية)': 'التيار الخفيف',
  'العداد ولوحة التوزيع': (title) => (/عداد|تاريض/.test(title) ? 'العدادات والتأريض' : 'لوحة الكهرباء'),
  'المغسلة وخلاطها': 'المغسلة',
  'الدش وحوض الاستحمام': 'الدش',
  'نقطة الغسالة': 'شبكة المياه',
  'الخزان العلوي ومضخته': (title) => (/مضخ/.test(title) ? 'المضخات' : 'الخزان العلوي'),
  'وحدات التكييف الخارجية': 'التكييف',
};

/** The library item a note is filed under, whatever library it was recorded with. */
export function reportItem(d: Pick<DefectItem, 'component' | 'title' | 'description'>): string {
  const name = (d.component || '').trim();
  if (!name || name === 'أخرى') return 'أخرى';
  if (APPROVED_ITEMS.includes(name)) return currentItem(name, d.title);
  const title = normalizeArabicSearch(d.title);
  const old = OLDER[name] || OLD_ITEM_NAMES[name];
  return currentItem(typeof old === 'function' ? old(title, normalizeArabicSearch(d.description || '')) : old || name, d.title);
}

/** The notes under their items: the library's order, then items it doesn't have, then «أخرى». */
export function groupByItem(list: NumberedDefect[]): { item: string; notes: NumberedDefect[] }[] {
  const groups = new Map<string, NumberedDefect[]>();
  for (const n of list) {
    const item = reportItem(n.defect);
    groups.set(item, [...(groups.get(item) || []), n]);
  }
  const rank = (item: string) => {
    const at = APPROVED_ITEMS.indexOf(item);
    return item === 'أخرى' ? 1000 : at < 0 ? 999 : at;
  };
  return [...groups].map(([item, notes]) => ({ item, notes })).sort((a, b) => rank(a.item) - rank(b.item));
}
