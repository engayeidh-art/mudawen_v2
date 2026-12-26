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

/** An item, or part of one: only the notes with one of the `only` words, or without the `not` words. */
type Pick = string | { c: string; part?: string; only?: string[]; not?: string[] };
type Plan = [label: string, picks: Pick[]][];
const itemOf = (p: Pick) => (typeof p === 'string' ? p : p.c);

const POWER = ['المفاتيح والأفياش', 'الإنارة', 'الأسلاك والتمديدات', 'التأريض والحماية'];
const WALLS: Plan[number] = ['الجدران', ['الجدران']];
const WINDOWS: Plan[number] = ['النوافذ', ['النوافذ']];
const DOORS: Plan[number] = ['الأبواب', ['الأبواب']];
const CEILING_AC: Plan[number] = ['السقف والتكييف', ['الأسقف', 'التكييف']];
const FLOOR: Plan[number] = ['الأرضيات', ['الأرضيات']];
const FLOOR_DRAIN: Plan[number] = ['الأرضيات والصفايات', ['الأرضيات', 'الصفايات']];
const PAVING = ['الإنترلوك'];

/**
 * The walk follows the eye: around the room at eye level (walls, windows, doors, cupboards, sockets),
 * then up, then down to the floor on the way out. Outdoors it follows the feet: from the street in,
 * and on the roof along the parapet and then across the floor.
 */
const PLANS: Record<RoomKind, Plan> = {
  living: [WALLS, WINDOWS, DOORS, ['الكهرباء', [...POWER, 'التيار الخفيف']], CEILING_AC, FLOOR],
  hall: [WALLS, WINDOWS, DOORS, ['الكهرباء', [...POWER, 'لوحات التوزيع', 'التيار الخفيف']], CEILING_AC, FLOOR],
  bedroom: [
    WALLS,
    WINDOWS,
    DOORS,
    ['الدواليب', ['الدواليب']],
    ['الكهرباء', [...POWER, 'التيار الخفيف']],
    CEILING_AC,
    FLOOR,
  ],
  stairs: [WALLS, WINDOWS, ['الكهرباء', [...POWER, 'لوحات التوزيع']], ['السقف', ['الأسقف']], ['الدرج', ['الدرج']]],
  bath: [
    WALLS,
    WINDOWS,
    DOORS,
    ['المغسلة', [{ c: 'الأدوات الصحية', part: 'المغسلة' }]],
    ['المرحاض والشطاف', [{ c: 'الأدوات الصحية', part: 'المرحاض' }]],
    ['الدش', [{ c: 'الأدوات الصحية', part: 'الدش' }]],
    ['المياه والسخان', ['شبكة المياه والتغذية', 'السخانات']],
    ['الكهرباء', POWER],
    ['السقف والشفاط', ['الأسقف', 'الشفاط']],
    FLOOR_DRAIN,
  ],
  kitchen: [
    WALLS,
    WINDOWS,
    DOORS,
    ['الدواليب والرخام', ['الدواليب']],
    ['المغسلة والمياه', [{ c: 'الأدوات الصحية', part: 'المغسلة' }, 'شبكة المياه والتغذية', 'السخانات']],
    ['الكهرباء', [...POWER, 'لوحات التوزيع']],
    ['السقف والتكييف', ['الأسقف', 'التكييف', 'الشفاط']],
    FLOOR_DRAIN,
  ],
  laundry: [
    WALLS,
    WINDOWS,
    DOORS,
    ['المغسلة والمياه', [{ c: 'الأدوات الصحية', part: 'المغسلة' }, 'شبكة المياه والتغذية', 'السخانات']],
    ['الكهرباء', [...POWER, 'لوحات التوزيع']],
    ['السقف والشفاط', ['الأسقف', 'التكييف', 'الشفاط']],
    FLOOR_DRAIN,
  ],
  site: [
    ['الواجهة', [{ c: 'الواجهات', not: PAVING }, 'النوافذ']],
    ['السور', ['الجدران']],
    ['العدادات والتأريض', ['العدادات والتأريض', 'لوحات التوزيع']],
    ['البوابة الخارجية', ['الأبواب', { c: 'التيار الخفيف', only: ['الاتصال الداخلي'] }]],
    ['باب الكراج', ['باب الكراج']],
    ['موقف السيارة', ['موقف السيارة']],
    ['أرضيات الحوش', [{ c: 'الواجهات', only: PAVING }, 'الأرضيات', 'الصفايات']],
    ['منطقة الزراعة', ['منطقة الزراعة']],
    ['الخزان والمضخة', ['الخزانات', 'المضخات', 'شبكة المياه والتغذية']],
    ['البيارة وغرف التفتيش', ['البيارة وغرف التفتيش']],
    ['كهرباء الحوش', [...POWER, { c: 'التيار الخفيف', not: ['الاتصال الداخلي'] }]],
    ['التكييف الخارجي', ['التكييف']],
  ],
  roof: [
    ['باب السطح', ['الأبواب']],
    ['سترة السطح', ['سترة السطح']],
    ['جدران السطح', ['الجدران', { c: 'الواجهات', not: PAVING }]],
    ['أرضية السطح والعزل', ['الأرضيات']],
    ['تصريف الأمطار', ['الصفايات']],
    ['المواسير والتهوية', ['مواسير السطح والتهوية', 'الشفاط']],
    ['الخزان العلوي والمضخة', ['الخزانات', 'المضخات']],
    ['المياه والسخان', ['شبكة المياه والتغذية', 'السخانات']],
    ['التكييف الخارجي', ['التكييف']],
    ['كهرباء السطح', [...POWER, 'لوحات التوزيع']],
    ['المظلة والسلم', ['مظلة السطح وسلمه']],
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
  [['لأبواب دورات المياه'], ['bath']],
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
  ['الجدران', ['roof'], ['سور']],
  // From outside, only what the facade shows of the windows
  ['النوافذ', ['site'], ['الحشرات', 'صعوبة', 'إحكام', 'الجلدة', 'انثناء']],
  ['الشفاط', ['roof'], ['ضوضاء', 'دهان']],
  ['لوحات التوزيع', ['site', 'roof'], ['سعات']],
];

function fits(component: string, finding: LibraryFindingItem, kind: RoomKind): boolean {
  if (finding.where) return finding.where.includes(kind);
  const title = normalizeArabicSearch(finding.title);
  return (
    ONLY_IN.every(([words, kinds]) => kinds.includes(kind) || !has(title, words)) &&
    HIDE.every(([c, kinds, words]) => c !== component || !kinds.includes(kind) || !has(title, words))
  );
}

/** Sanitary notes that name one fixture; the rest («عدم الثبات»، «تسرب»…) suit every fixture. */
const PARTS: Record<string, string[]> = {
  المغسلة: ['المغسلة', 'الفائض'],
  المرحاض: ['المرحاض', 'الشطاف', 'السيفون'],
  الدش: ['الدش', 'الشاور', 'حوض الاستحمام'],
};

function picked(pick: Pick, finding: LibraryFindingItem): boolean {
  if (typeof pick === 'string') return true;
  const title = normalizeArabicSearch(finding.title);
  if (pick.only && !has(title, pick.only)) return false;
  if (pick.not && has(title, pick.not)) return false;
  if (!pick.part) return true;
  if (finding.part) return finding.part === pick.part;
  const named = Object.keys(PARTS).filter((k) => has(title, PARTS[k]));
  return named.length === 0 || named.includes(pick.part);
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
  // «الموقع العام» and «السطح» are one space each in every report, so they keep their own walk
  const outdoor = spaceType === 'الموقع العام' || spaceType === 'السطح';
  const kind = wholeFloor && !outdoor ? null : roomKind(room, spaceType);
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
  const known = new Set(Object.values(PLANS).flatMap((p) => p.flatMap(([, picks]) => picks.map(itemOf))));
  const here = new Set(wholeFloor ? all : getComponentsForSpaceType(library, spaceType));
  for (const c of all) if (!known.has(c) && here.has(c)) plan.push([c, [c]]);

  const steps: GuideStep[] = [];
  for (const [label, wanted] of plan) {
    const notes: GuideStep['notes'] = {};
    for (const pick of wanted) {
      const c = itemOf(pick);
      const list = getFindingsForComponent(library, c)
        .map((finding, idx) => ({ finding, idx }))
        .filter(({ finding }) => picked(pick, finding) && (!kind || fits(c, finding, kind)));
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

/** The first stop after `at` not finished yet, else the first one skipped earlier, else the end. */
export function nextOpenStop(steps: GuideStep[], finished: string[], at: number): number {
  const open = steps.map((_, i) => i).filter((i) => i !== at && !finished.includes(steps[i].label));
  return open.find((i) => i > at) ?? open[0] ?? steps.length;
}

/** Kept on this phone, by room ("floor::room"): the stop it is at, and the stops finished with «تم». */
export interface GuideProgress {
  on: boolean;
  at: Record<string, number>;
  finished: Record<string, string[]>;
}

// The number changes with the stops, when progress counted on the old ones no longer means the same
const key = (reportId: string) => `mudawwin_guide4_${reportId}`;

export function readGuide(reportId: string): GuideProgress {
  try {
    const v = JSON.parse(localStorage.getItem(key(reportId)) || 'null');
    if (v && typeof v === 'object') return { on: Boolean(v.on), at: v.at || {}, finished: v.finished || {} };
  } catch {
    // unreadable: start fresh
  }
  return { on: false, at: {}, finished: {} };
}

export function writeGuide(reportId: string, value: GuideProgress): void {
  try {
    localStorage.setItem(key(reportId), JSON.stringify(value));
  } catch {
    // storage blocked: the guide still works until the screen closes
  }
}
