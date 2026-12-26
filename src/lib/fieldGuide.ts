import { LibraryFindingItem, NotesLibraryData, SpaceType } from '../types/mudawwin';
import {
  getAllLibraryComponentNames,
  getComponentsForSpaceType,
  getFindingsForComponent,
  normalizeArabicSearch,
} from '../data/notesLibraryV5';

/** One stop of the guided walk: what to shoot now, and the ready notes offered there. */
export interface GuideStep {
  label: string;
  components: string[];
  /** Notes per item; `idx` is the note's place in the library, used as its key. */
  notes: Record<string, { finding: LibraryFindingItem; idx: number }[]>;
}

/** What the room really is. Finer than the library's space types: only some dry rooms have wardrobes. */
type RoomKind = 'bath' | 'kitchen' | 'laundry' | 'bedroom' | 'living' | 'hall' | 'stairs' | 'site' | 'roof';

const has = (text: string, words: string[]) => words.some((w) => text.includes(normalizeArabicSearch(w)));

function roomKind(room: string, spaceType: SpaceType): RoomKind {
  if (spaceType === 'الموقع العام') return 'site';
  if (spaceType === 'السطح') return 'roof';
  if (spaceType === 'دورات المياه') return 'bath';
  const r = normalizeArabicSearch(room);
  if (has(r, ['دورة مياه', 'دورات مياه', 'حمام', 'مغاسل'])) return 'bath';
  if (has(r, ['غسيل'])) return 'laundry';
  if (has(r, ['مطبخ', 'بوفيه', 'تحضير']) || spaceType === 'المطبخ والغسيل') return 'kitchen';
  // Before the stairs: «غرفة النوم مقابل الدرج» is a bedroom
  // Staff rooms rarely have built-in wardrobes
  if (has(r, ['خادم', 'عامل', 'سائق', 'حارس'])) return 'living';
  if (has(r, ['نوم', 'ماستر', 'ملابس', 'جناح'])) return 'bedroom';
  if (has(r, ['درج', 'سلم'])) return 'stairs';
  if (has(r, ['صالة', 'مخزن', 'مستودع']) || spaceType === 'المدخل والممرات والدرج') return 'hall';
  return 'living';
}

type Plan = [label: string, components: string[]][];

const POWER = ['المفاتيح والأفياش', 'الإنارة', 'الأسلاك والتمديدات', 'التأريض والحماية'];
const CEILING_AC: Plan[number] = ['السقف والتكييف', ['الأسقف', 'التكييف']];

/**
 * The walk follows the eye: around the room at eye level (walls, windows, doors, cupboards, sockets),
 * then up, then down to the floor on the way out.
 */
const PLANS: Record<RoomKind, Plan> = {
  living: [
    ['الجدران', ['الجدران']],
    ['النوافذ', ['النوافذ']],
    ['الأبواب', ['الأبواب']],
    ['الكهرباء', [...POWER, 'التيار الخفيف']],
    CEILING_AC,
    ['الأرضيات', ['الأرضيات']],
  ],
  hall: [
    ['الجدران', ['الجدران']],
    ['النوافذ', ['النوافذ']],
    ['الأبواب', ['الأبواب']],
    ['الكهرباء', [...POWER, 'لوحات التوزيع', 'التيار الخفيف']],
    CEILING_AC,
    ['الأرضيات', ['الأرضيات']],
  ],
  bedroom: [
    ['الجدران', ['الجدران']],
    ['النوافذ', ['النوافذ']],
    ['الأبواب', ['الأبواب']],
    ['الدواليب', ['الدواليب']],
    ['الكهرباء', [...POWER, 'التيار الخفيف']],
    CEILING_AC,
    ['الأرضيات', ['الأرضيات']],
  ],
  stairs: [
    ['الجدران', ['الجدران']],
    ['النوافذ', ['النوافذ']],
    ['الكهرباء', [...POWER, 'لوحات التوزيع']],
    ['السقف', ['الأسقف']],
    ['الدرج', ['الدرج']],
  ],
  bath: [
    ['الجدران', ['الجدران']],
    ['النوافذ', ['النوافذ']],
    ['الأبواب', ['الأبواب']],
    ['الأدوات الصحية', ['الأدوات الصحية']],
    ['المياه والسخان', ['شبكة المياه والتغذية', 'السخانات']],
    ['الكهرباء', POWER],
    ['السقف والشفاط', ['الأسقف', 'الشفاط']],
    ['الأرضيات والصفايات', ['الأرضيات', 'الصفايات']],
  ],
  kitchen: [
    ['الجدران', ['الجدران']],
    ['النوافذ', ['النوافذ']],
    ['الأبواب', ['الأبواب']],
    ['الدواليب', ['الدواليب']],
    ['المغسلة والمياه', ['الأدوات الصحية', 'شبكة المياه والتغذية', 'السخانات']],
    ['الكهرباء', [...POWER, 'لوحات التوزيع']],
    ['السقف والتكييف', ['الأسقف', 'التكييف', 'الشفاط']],
    ['الأرضيات والصفايات', ['الأرضيات', 'الصفايات']],
  ],
  laundry: [
    ['الجدران', ['الجدران']],
    ['النوافذ', ['النوافذ']],
    ['الأبواب', ['الأبواب']],
    ['المغسلة والمياه', ['الأدوات الصحية', 'شبكة المياه والتغذية', 'السخانات']],
    ['الكهرباء', [...POWER, 'لوحات التوزيع']],
    ['السقف والشفاط', ['الأسقف', 'التكييف', 'الشفاط']],
    ['الأرضيات والصفايات', ['الأرضيات', 'الصفايات']],
  ],
  site: [
    ['الواجهات والأسوار', ['الواجهات', 'الجدران']],
    ['الأبواب والبوابات', ['الأبواب']],
    ['الكهرباء', [...POWER, 'لوحات التوزيع', 'التيار الخفيف']],
    ['الخزان والمضخة', ['الخزانات', 'المضخات']],
    ['المياه والصفايات', ['شبكة المياه والتغذية', 'الصفايات']],
    ['الأرضيات', ['الأرضيات']],
  ],
  roof: [
    ['الجدران والدروة', ['الجدران', 'الواجهات']],
    ['الأبواب', ['الأبواب']],
    ['الخزان والمضخة', ['الخزانات', 'المضخات']],
    ['المياه والسخان', ['شبكة المياه والتغذية', 'السخانات']],
    ['التكييف', ['التكييف']],
    ['الكهرباء', [...POWER, 'لوحات التوزيع']],
    ['الأرضيات والصفايات', ['الأرضيات', 'الصفايات']],
  ],
};

/** A note that names a place or fixture shows only where that thing is. */
const ONLY_IN: [words: string[], kinds: RoomKind[]][] = [
  [['دورات المياه', 'دورة المياه', 'المرحاض', 'الشطاف', 'الشاور', 'الدش', 'حوض الاستحمام'], ['bath']],
  [['المغسلة'], ['bath', 'kitchen', 'laundry']],
  [['المطبخ', 'الطباخ'], ['kitchen']],
  [['المستودع'], ['hall']],
  [['الإنترلوك', 'منهل', 'عداد المياه', 'الخزان الأرضي', 'تسليح الخزان', 'محبس الزراعة'], ['site']],
  [['الخزان العلوي', 'أرضية السطح', 'بلاط السطح'], ['roof']],
  [['وحدة التكييف الخارجية', 'عزل مواسير التكييف'], ['site', 'roof']],
];

const DRY: RoomKind[] = ['living', 'hall', 'bedroom', 'stairs'];
const WET: RoomKind[] = ['bath', 'kitchen', 'laundry'];
const OUT: RoomKind[] = ['site', 'roof'];

/** Notes of an item that don't suit a kind of room (by words in their title). */
const HIDE: [component: string, kinds: RoomKind[], words: string[]][] = [
  // Painted walls have no tile notes; tiled walls have no paint and plaster notes
  ['الجدران', [...DRY, ...OUT], ['بلاط']],
  ['الجدران', ['bath'], ['دهان', 'لياسة', 'تموج', 'تشققات', 'حواف الجدران', 'الوزرة']],
  ['الأسقف', ['bath'], ['دهانات', 'زوايا الظل']],
  ['الأرضيات', DRY, ['ميول', 'هبوط']],
  ['الأرضيات', WET, ['هبوط']],
  ['الأرضيات', ['bath'], ['الوزرة']],
  ['الأبواب', ['bath'], ['مانع الأتربة']],
  ['المفاتيح والأفياش', DRY, ['المياه']],
  ['التأريض والحماية', ['living', 'bedroom', 'bath'], ['قاطع تسرب']],
  ['شبكة المياه والتغذية', WET, ['عزل مواسير']],
  ['التكييف', OUT, ['فراغ حول', 'تبريد']],
];

function fits(component: string, finding: LibraryFindingItem, kind: RoomKind): boolean {
  const title = normalizeArabicSearch(finding.title);
  return (
    ONLY_IN.every(([words, kinds]) => kinds.includes(kind) || !has(title, words)) &&
    HIDE.every(([c, kinds, words]) => c !== component || !kinds.includes(kind) || !has(title, words))
  );
}

/** Notes about tile come first on a tiled wall: they are what the engineer looks for there. */
const FIRST: Partial<Record<RoomKind, Record<string, string[]>>> = {
  bath: { الجدران: ['بلاط'], الأرضيات: ['ميول'] },
};

/**
 * Stops for one room. A floor inspected as one space gets every item with all its notes. Items the
 * plans don't know (added to the library later) get their own stop where the library puts them.
 */
export function buildGuideSteps(
  library: NotesLibraryData,
  room: string,
  spaceType: SpaceType,
  wholeFloor: boolean
): GuideStep[] {
  const kind = wholeFloor ? null : roomKind(room, spaceType);
  const all = getAllLibraryComponentNames(library);
  const plan: Plan = kind
    ? [...PLANS[kind]]
    : [
        ...PLANS.bedroom,
        ['الدرج', ['الدرج']],
        ['لوحات التوزيع', ['لوحات التوزيع']],
        ['الأدوات الصحية', ['الأدوات الصحية']],
        ['المياه والصفايات', ['شبكة المياه والتغذية', 'السخانات', 'الصفايات', 'الشفاط']],
        ['الخزان والمضخة', ['الخزانات', 'المضخات']],
        ['الواجهات', ['الواجهات']],
      ];
  const known = new Set(Object.values(PLANS).flatMap((p) => p.flatMap(([, comps]) => comps)));
  const here = new Set(wholeFloor ? all : getComponentsForSpaceType(library, spaceType));
  for (const c of all) if (!known.has(c) && here.has(c)) plan.push([c, [c]]);

  const steps: GuideStep[] = [];
  for (const [label, wanted] of plan) {
    const notes: GuideStep['notes'] = {};
    for (const c of wanted) {
      const list = getFindingsForComponent(library, c)
        .map((finding, idx) => ({ finding, idx }))
        .filter(({ finding }) => !kind || fits(c, finding, kind));
      const first = (kind && FIRST[kind]?.[c]) || [];
      const rank = (f: LibraryFindingItem) => (has(normalizeArabicSearch(f.title), first) ? 0 : 1);
      list.sort((a, b) => rank(a.finding) - rank(b.finding) || a.idx - b.idx);
      if (list.length > 0) notes[c] = list;
    }
    const components = Object.keys(notes);
    if (components.length > 0) steps.push({ label, components, notes });
  }
  return steps;
}

/** Kept on this phone: guide on/off, and how far each room of the report got ("floor::room" → stops done). */
export interface GuideProgress {
  on: boolean;
  done: Record<string, number>;
}

// v2: the stops changed order, so progress counted on the old ones no longer means the same
const key = (reportId: string) => `mudawwin_guide2_${reportId}`;

export function readGuide(reportId: string): GuideProgress {
  try {
    const v = JSON.parse(localStorage.getItem(key(reportId)) || 'null');
    if (v && typeof v === 'object') return { on: Boolean(v.on), done: v.done && typeof v.done === 'object' ? v.done : {} };
  } catch {
    // unreadable: start fresh
  }
  return { on: false, done: {} };
}

export function writeGuide(reportId: string, value: GuideProgress): void {
  try {
    localStorage.setItem(key(reportId), JSON.stringify(value));
  } catch {
    // storage blocked: the guide still works until the screen closes
  }
}
