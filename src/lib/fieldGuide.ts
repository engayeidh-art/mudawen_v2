import { LibraryFindingItem, NotesLibraryData, SpaceType } from '../types/mudawwin';
import {
  getAllLibraryComponentNames,
  getComponentsForSpaceType,
  getFindingsForComponent,
  normalizeArabicSearch,
} from '../data/notesLibraryV5';

export interface GuideNote {
  component: string;
  finding: LibraryFindingItem;
}
/** One stop of the guided walk: what to shoot now, and the ready notes offered there. */
export interface GuideStep {
  label: string;
  /** What a free note taken here is filed under. */
  component: string;
  /** The items of the stop: their usual notes, and the rarer ones behind «مزيد». */
  groups: GuideGroup[];
}
export interface GuideGroup {
  name: string;
  /** What «أخرى» of this item is filed under. */
  component: string;
  notes: GuideNote[];
  more: GuideNote[];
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

/**
 * An item of a stop: its name, what a free note on it is filed under, the notes that recur in past
 * reports, and the rarer ones, which open with «مزيد». A visit is one hour, so a stop is one look:
 * what is seen from the same spot goes together. The titles are those of tourNotes.ts.
 */
type Group = [name: string, component: string, titles: string[], more: string[]];
type Stop = [label: string, groups: Group[]];

const WALL_MAIN = [
  'تشققات في الجدران',
  'بقع واتساخات على الجدران',
  'تموجات وعدم استواء الجدران',
  'خدوش وثقوب في الجدران',
  'اختلاف لون دهان الجدران',
  'تقشر أو نقص دهان الجدران',
  'رطوبة في الجدران',
];
const WALL_MORE = ['شرخ عميق في الجدار', 'تطبيل في لياسة الجدران'];
const PAINT: Group = ['دهان الجدران', 'الجدران', WALL_MAIN, WALL_MORE];
const TILES: Group = [
  'بلاط الجدران',
  'الجدران',
  [
    'تطبيل في بلاط الجدران',
    'كسر في بلاط الجدران',
    'سوء قص بلاط الجدران',
    'نقص الترويب في بلاط الجدران',
    'بقع واتساخات على بلاط الجدران',
  ],
  [],
];
const CEILING_RARE = ['اختلاف أو نقص دهان الأسقف', 'كسر في ألواح السقف الجبسية', 'بقع واتساخات على الأسقف'];
const CEILING: Group = [
  'السقف',
  'الأسقف',
  ['تشققات في الأسقف', 'رطوبة في الأسقف', 'عيوب في زوايا الظل', 'عيب في غطاء فتحة الصيانة', 'عدم تركيب فتحات الصيانة'],
  CEILING_RARE,
];
/** Under a crowded stop: the shadow line and the missing hatch are one tap away. */
const SHORT_CEILING: Group = [
  'السقف',
  'الأسقف',
  ['تشققات في الأسقف', 'رطوبة في الأسقف', 'عيب في غطاء فتحة الصيانة', 'عدم تركيب فتحات الصيانة'],
  ['عيوب في زوايا الظل', ...CEILING_RARE],
];

const SKEWED = 'صعوبة فتح وإغلاق الأبواب';
const LOCK = 'خلل في قفل الباب أو مقبضه';
const LOOSE = 'خلخلة في الباب وهو مغلق';
const STOPPER = 'عدم تركيب مصدات الأبواب';
const FRAME = 'فراغ حول إطار الباب';
const RUST = 'صدأ في مسامير الباب أو إكسسواراته';
const DOOR_DIRT = 'بقع واتساخات على الأبواب';
const DUST = 'عدم تركيب مانع الأتربة أسفل الأبواب';
const DOOR_RARE = ['نقص أو تلف إكسسوارات الأبواب', 'عدم اتزان الأبواب', 'خدوش وأضرار في الأبواب', 'صوت عند حركة الباب'];
const door = (...extra: string[]): Group => [
  'الباب',
  'الأبواب',
  [SKEWED, LOCK, LOOSE, STOPPER, FRAME, RUST, DOOR_DIRT],
  [...DOOR_RARE, DUST, ...extra],
];
const WINDOW: Group = [
  'النافذة',
  'النوافذ',
  [
    'صعوبة فتح وإغلاق النوافذ',
    'خلل في قفل النافذة',
    'عدم تركيب أو تلف شبك الحشرات',
    'نقص السيليكون أو فراغ حول النافذة',
    'عدم ثبات إطار النافذة أو زجاجها',
  ],
  [
    'عدم إحكام إغلاق النوافذ',
    'نقص أو تلف جلدة النافذة',
    'بقع واتساخات على النوافذ',
    'خدوش وأضرار في إطارات النوافذ',
    'كسر في زجاج النافذة',
    'عيوب في فتحات تصريف النافذة',
    'فراغات في جلسة النافذة',
  ],
];
const DOOR_WINDOW: Stop = ['الباب والنافذة', [door(), WINDOW]];
const BATH_DOOR: Stop = ['الباب والنافذة', [door('عدم عزل الجزء السفلي لأبواب دورات المياه'), WINDOW]];

const EXPOSED = 'أسلاك كهربائية مكشوفة';
const BROKEN = 'كسر أو ارتخاء المقبس أو المفتاح';
const DEAD = 'عدم عمل المقبس أو المفتاح الكهربائي';
const EMPTY_BOX = 'عدم تركيب المقبس أو المفتاح في العلبة الكهربائية';
const GAP = 'فراغ خلف غطاء المقبس أو المفتاح';
const NOT_WATERPROOF = 'مقبس أو مفتاح غير محمي من المياه';
const CABLES = 'كيابل تيار خفيف غير موصلة';
const PLUG_RARE = [
  'آثار دهان على المقابس أو المفاتيح',
  'توصيل المقبس أو المفتاح معكوس',
  'غياب التأريض في المقابس الكهربائية',
  'تمديدات كهربائية دون مواسير',
];
const PLUG = 'المفاتيح والأفياش';
const PLUGS: Group = ['الأفياش والمفاتيح', PLUG, [EXPOSED, BROKEN, DEAD, EMPTY_BOX, GAP, CABLES], PLUG_RARE];
const WET_PLUGS: Group = ['الأفياش والمفاتيح', PLUG, [EXPOSED, BROKEN, DEAD, NOT_WATERPROOF], [EMPTY_BOX, GAP, CABLES, ...PLUG_RARE]];
const OUTDOOR_PLUGS: Group = [
  'الأفياش والأسلاك',
  PLUG,
  [EXPOSED, NOT_WATERPROOF, EMPTY_BOX, 'مواسير كهربائية مفتوحة'],
  [BROKEN, DEAD, ...PLUG_RARE],
];
const LIGHT: Group = [
  'الإنارة',
  'الإنارة',
  ['عدم عمل وحدة الإنارة', 'عدم تثبيت وحدة الإنارة'],
  ['وميض في وحدة الإنارة', 'ضعف الإنارة في الموقع', 'آثار دهان على وحدة الإنارة'],
];
const AC: Group = [
  'التكييف',
  'التكييف',
  [
    'ضعف في تبريد وحدة التكييف',
    'فراغ حول وحدة التكييف',
    'تسرب مياه من وحدة التكييف',
    'صوت أو اهتزاز في وحدة التكييف',
  ],
  ['تعارض فتح الباب مع وحدة التكييف'],
];
const POWER: Stop = ['الكهرباء والتكييف', [PLUGS, LIGHT, AC]];
const PANEL_NOTES = [
  'عدم تسمية القواطع في لوحة التوزيع',
  'توصيل أكثر من سلك في القاطع الواحد',
  'فراغات حول لوحة التوزيع أو غطائها',
  'أسلاك مكشوفة داخل اللوحة',
  'توصيلات غير مرتبة داخل اللوحة',
  'عدم وجود قاطع تسرب أرضي',
];
const LOADS = 'سعات قواطع غير مناسبة للأحمال';
const PANEL: Stop = ['لوحة التوزيع', [['لوحة التوزيع', 'لوحات التوزيع', PANEL_NOTES, [LOADS]]]];
const FAN: Group = [
  'الشفاط',
  'الشفاط',
  ['عدم عمل مروحة الشفط', 'ضوضاء أو اهتزاز في مروحة الشفط', 'فراغ حول غطاء مروحة الشفط', 'اتساخ غطاء مروحة الشفط'],
  [],
];

const FLOOR_MAIN = [
  'تطبيل في بلاط الأرضيات',
  'كسر في بلاط الأرضيات',
  'نقص الترويب في بلاط الأرضيات',
  'بقع واتساخات على بلاط الأرضيات',
];
const SKIRTING = 'نقص الوزرة أو انفصالها';
const SLOPE = 'ميول عكسية في الأرضيات';
const FLOOR_MORE = ['اختلاف ألوان البلاط', 'تفاوت مناسيب البلاط'];
const FLOOR: Group = ['الأرضية', 'الأرضيات', [...FLOOR_MAIN, SKIRTING], [...FLOOR_MORE, 'هبوط في الأرضيات']];
const WET_FLOOR: Group = ['الأرضية', 'الأرضيات', [SLOPE, ...FLOOR_MAIN], FLOOR_MORE];
const KITCHEN_FLOOR: Group = ['الأرضية', 'الأرضيات', [SLOPE, ...FLOOR_MAIN, SKIRTING], FLOOR_MORE];
const NO_TRAP = 'عدم وجود مانع للروائح في الصفايات';
const DRAIN_DIRT = 'مخلفات داخل الصفايات';
const DRAIN_COVER = 'عدم تركيب أو ثبات غطاء الصفاية';
const SLOW_DRAIN = 'ضعف تصريف المياه في الصفايات';
const BROKEN_DRAIN = 'كسر أو فراغ في الصفايات';
const DRAIN: Group = [
  'الصفاية',
  'الصفايات',
  [NO_TRAP, DRAIN_DIRT, DRAIN_COVER, 'صدأ في الصفايات'],
  [SLOW_DRAIN, BROKEN_DRAIN, 'سوء تنفيذ مجرى التصريف الطولي'],
];

const WARDROBE: Group = [
  'الدواليب',
  'الدواليب',
  ['فراغ بين الدولاب والجدار', 'ضلفة دولاب لا تغلق جيدًا', 'كسور في حواف الدولاب', 'عدم تركيب الدولاب أو ضلفته'],
  ['صدأ في مفصلات الدولاب', 'آثار دهان على الدولاب', 'نقص أغطية مسامير الدولاب'],
];
const MARBLE: Group = [
  'الرخام',
  'الدواليب',
  ['كسر في رخام المطبخ', 'نقص السيليكون بين رخام المطبخ والجدار'],
  ['عدم تركيب سطح خزائن المطبخ'],
];

const SANITARY = 'الأدوات الصحية';
const NOT_INSTALLED = 'عدم استكمال تركيب الأدوات الصحية';
const DIRTY_WARE = 'اتساخات على الأدوات الصحية';
const SINK_MAIN = [
  'نقص السيليكون حول المغسلة',
  'كسر في المغسلة أو رخامها',
  'تسرب مياه أسفل المغسلة',
  'عدم ثبات المغسلة أو خلاطها',
];
const SINK_MORE = ['ضعف تصريف المغسلة', 'عدم وصول المياه إلى خلاط المغسلة', NOT_INSTALLED, DIRTY_WARE];
const OVERFLOW = 'خلل في فتحة الفائض بالمغسلة';
const SINK: Group = ['المغسلة', SANITARY, [...SINK_MAIN, SINK_MORE[0], OVERFLOW], SINK_MORE.slice(1)];
const KITCHEN_SINK: Group = ['المغسلة', SANITARY, SINK_MAIN, SINK_MORE];
const HEATER_MORE = ['عدم ثبات السخان أو توصيلاته', 'صمام أمان السخان غير موصول بخط التصريف', 'عدم استكمال تركيب السخان'];
const PIPES_MORE = [
  'انعكاس خطي المياه الحارة والباردة',
  'تسرب في تمديدات المياه',
  'عدم توفر المياه عند نقاط التغذية',
  'عدم استكمال توصيلات التغذية',
  'عدم وجود محبس مستقل',
];
const WATER: Group = [
  'المياه والسخان',
  'شبكة المياه والتغذية',
  ['عدم عمل سخان المياه', 'تسرب مياه من السخان', 'ضعف ضغط المياه', 'أغطية محابس غير ملاصقة للجدار'],
  [...HEATER_MORE, ...PIPES_MORE],
];
const TOILET: Group = [
  'المرحاض والشطاف',
  SANITARY,
  [
    'نقص السيليكون حول كرسي المرحاض',
    'عدم تثبيت لوحة السيفون',
    'عدم عمل سيفون كرسي المرحاض',
    'تسرب مياه من المرحاض أو الشطاف',
    'عدم ثبات المرحاض',
    'عدم ثبات حامل الشطاف',
  ],
  ['عيب في مقعد المرحاض أو غطائه', DIRTY_WARE, NOT_INSTALLED],
];
const SHOWER: Group = [
  'الدش',
  SANITARY,
  ['تسرب مياه من الدش', 'خلل في محوّل الدش', 'عيب في زجاج الدش', 'ضعف تصريف الدش', 'خلل في رأس الدش', 'خلل في سدادة حوض الاستحمام'],
  ['عدم ثبات عمود الدش', 'نقص السيليكون حول خلاط الدش', 'عدم وصول المياه إلى الدش', NOT_INSTALLED],
];
const SINK_STOP: Stop = ['المغسلة والسخان', [SINK, WATER]];
const TOILET_STOP: Stop = ['المرحاض والدش', [TOILET, SHOWER]];
const WET_CEILING: Stop = ['السقف والكهرباء', [FAN, SHORT_CEILING, WET_PLUGS, LIGHT]];
const WET_WALLS: Stop = ['الجدران', [TILES, PAINT]];

const STAIRS: Stop = [
  'الدرج والدرابزين',
  [
    [
      'الدرج',
      'الدرج',
      [
        'كسور وأضرار في بلاط الدرج',
        'نقص الترويب في بلاط الدرج',
        'تفاوت ارتفاعات درجات السلم',
        'خدوش واتساخات على الدرج',
        'انخفاض ارتفاع السقف فوق الدرج',
      ],
      ['ميول غير منتظمة في درجات السلم', 'عدم تركيب أو تلف شرائح مانع الانزلاق'],
    ],
    ['الدرابزين', 'الدرج', ['عدم تركيب أو عدم ثبات درابزين الدرج', 'انخفاض ارتفاع الدرابزين'], []],
  ],
];

/** The walk of each kind of room, as it is really done: in through the door, around, then the floor on the way out. */
const PLANS: Record<RoomKind | 'floor', Stop[]> = {
  living: [DOOR_WINDOW, POWER, ['الجدران والسقف', [PAINT, CEILING]], ['الأرضية', [FLOOR]]],
  hall: [DOOR_WINDOW, POWER, PANEL, ['الجدران والسقف', [PAINT, CEILING]], ['الأرضية', [FLOOR]]],
  bedroom: [DOOR_WINDOW, POWER, ['الجدران والسقف', [PAINT, CEILING]], ['الأرضية والدواليب', [FLOOR, WARDROBE]]],
  stairs: [
    ['الجدران والسقف', [PAINT, CEILING]],
    ['الكهرباء والنافذة', [PLUGS, LIGHT, WINDOW]],
    STAIRS,
  ],
  bath: [BATH_DOOR, WET_WALLS, SINK_STOP, TOILET_STOP, WET_CEILING, ['الأرضية والصفاية', [WET_FLOOR, DRAIN]]],
  kitchen: [
    DOOR_WINDOW,
    WET_WALLS,
    ['الدواليب والمغسلة', [WARDROBE, MARBLE, KITCHEN_SINK, ['المياه والسخان', WATER[1], [], [...WATER[2], ...WATER[3]]]]],
    WET_CEILING,
    ['الأرضية والصفاية', [KITCHEN_FLOOR, DRAIN]],
  ],
  laundry: [
    DOOR_WINDOW,
    WET_WALLS,
    ['المغسلة والغسالة', [KITCHEN_SINK, WATER]],
    WET_CEILING,
    ['الأرضية والصفاية', [KITCHEN_FLOOR, DRAIN]],
  ],
  // A whole floor inspected as one space: its rooms first, then the kitchen, the bathrooms and the stairs
  floor: [
    ['الأبواب والنوافذ', [door('عدم عزل الجزء السفلي لأبواب دورات المياه'), WINDOW]],
    POWER,
    PANEL,
    ['الجدران والسقف', [PAINT, CEILING]],
    ['الأرضية والدواليب', [FLOOR, WARDROBE]],
    ['بلاط الجدران والمطبخ', [TILES, MARBLE]],
    SINK_STOP,
    TOILET_STOP,
    ['أرضية دورات المياه والشفاط', [['الميول', 'الأرضيات', [SLOPE], []], DRAIN, FAN]],
    STAIRS,
  ],
  // The outdoor units and their pipes are on the roof, so air conditioning has no place here
  site: [
    [
      'الواجهة والسور',
      [
        [
          'الواجهة',
          'الواجهات',
          [
            'اختلاف لون دهان الواجهة أو تقشره',
            'آثار دهان على الحجر أو الألمنيوم',
            'فراغات في فواصل الحجر',
            'تشققات في الواجهة',
            'بقع واتساخات على الواجهة',
            'فراغ غير معالج في فاصل التمدد',
          ],
          ['كسر في حجر الواجهة'],
        ],
        [
          'النوافذ من الخارج',
          'النوافذ',
          ['سوء تشطيب حول النوافذ من الخارج', 'نقص السيليكون أو فراغ حول النافذة', 'عيوب في فتحات تصريف النافذة'],
          ['فراغات في جلسة النافذة', 'بقع واتساخات على النوافذ', 'كسر في زجاج النافذة'],
        ],
        [
          'السور',
          'الجدران',
          ['تشققات في الجدران', 'اختلاف لون دهان الجدران', 'بقع واتساخات على الجدران', 'تقشر أو نقص دهان الجدران'],
          ['فراغات في فواصل السور', 'كسر أو انفصال في حجر السور', 'رطوبة أسفل السور', 'خدوش وثقوب في الجدران', ...WALL_MORE],
        ],
      ],
    ],
    [
      'البوابة والكراج',
      [
        [
          'البوابة',
          'الأبواب',
          [LOCK, SKEWED, LOOSE, STOPPER, 'عدم عمل البوابة أو قفلها الكهربائي', 'عيوب في جهاز الاتصال الداخلي'],
          ['تقشر أو صدأ في دهان البوابة', 'تشطيب غير مكتمل حول إطار البوابة', FRAME, DOOR_DIRT, DUST],
        ],
        [
          'باب الكراج',
          'باب الكراج',
          ['عدم عمل باب الكراج', 'نقص مسامير تثبيت ذراع باب الكراج', 'فراغ أسفل باب الكراج', 'احتكاك باب الكراج أو عدم استقامة مساره'],
          ['ضجيج من محرك باب الكراج', 'عدم عمل حساس الأمان في باب الكراج', 'خدوش وأضرار في باب الكراج'],
        ],
        [
          'موقف السيارة',
          'موقف السيارة',
          [
            'تطبيل في بلاط موقف السيارة',
            'كسر في بلاط موقف السيارة',
            'نقص ترويب بلاط موقف السيارة',
            'ميول غير صحيحة في موقف السيارة',
          ],
          ['هبوط في أرضية موقف السيارة', 'عيوب في منحدر دخول السيارة', 'عدم تثبيت مظلة السيارة'],
        ],
      ],
    ],
    [
      'العدادات والكهرباء',
      [
        [
          'العدادات والتأريض',
          'العدادات والتأريض',
          ['تعذّر إغلاق غطاء عداد المياه', 'مواسير مفتوحة عند عداد الكهرباء', 'عدم وجود قضيب التأريض', 'عدم توصيل سلك التأريض'],
          [
            'عيوب في صندوق عداد الكهرباء',
            'مخلفات أو حشرات في غرفة التأريض',
            'كيبل الاتصالات مكشوف وغير مثبت',
            'فتحات دخول مواسير الخدمات غير مغلقة',
          ],
        ],
        [
          'لوحة الكهرباء الخارجية',
          'لوحات التوزيع',
          [PANEL_NOTES[3], PANEL_NOTES[4]],
          [PANEL_NOTES[0], PANEL_NOTES[1], PANEL_NOTES[2], PANEL_NOTES[5], LOADS],
        ],
        OUTDOOR_PLUGS,
        LIGHT,
      ],
    ],
    [
      'أرضية الحوش والزراعة',
      [
        [
          'الأرضية',
          'الأرضيات',
          ['فراغات في بلاط الإنترلوك', ...FLOOR_MAIN.slice(0, 3), SLOPE, 'مخلفات بناء في الموقع'],
          [FLOOR_MAIN[3], 'هبوط في الأرضيات', ...FLOOR_MORE],
        ],
        ['الصفاية', 'الصفايات', [DRAIN_DIRT, DRAIN_COVER], [NO_TRAP, SLOW_DRAIN, BROKEN_DRAIN]],
        [
          'الزراعة',
          'منطقة الزراعة',
          ['عدم تركيب محبس الزراعة', 'أسلاك أو مواسير مكشوفة في منطقة الزراعة'],
          [
            'عدم اكتمال أعمال الزراعة والري',
            'عدم عزل حوض الزراعة عن الجدار',
            'ارتفاع منسوب التربة عن عزل الجدار',
            'تسرب مياه من شبكة الري',
            'مخلفات بناء في أحواض الزراعة',
          ],
        ],
      ],
    ],
    [
      'الخزان الأرضي وغرف التفتيش',
      [
        [
          'الخزان الأرضي',
          'الخزانات',
          [
            'عدم اكتمال عزل رقبة الخزان الأرضي',
            'عدم إحكام غطاء الخزان الأرضي',
            'توصيلات كهربائية مكشوفة عند الخزان',
            'اتساخات داخل الخزان الأرضي',
          ],
          [
            'عدم عزل الخزان الأرضي من الداخل',
            'كسر في رقبة الخزان الأرضي',
            'صدأ في حديد الخزان',
            'عدم عمل عوامة الخزان',
            'قرب الخزان الأرضي من البيارة',
            'ارتفاع نسبة الأملاح الذائبة في المياه',
          ],
        ],
        [
          'المضخة',
          'المضخات',
          ['عدم عمل المضخة', 'عدم ثبات المضخة على القاعدة', 'أسلاك مضخة مكشوفة', 'تسرب مياه من المضخة أو توصيلاتها'],
          ['صوت أو اهتزاز في المضخة', 'عدم رفع المضخة عن منسوب الأرضية', 'عدم تثبيت توصيلات المضخة'],
        ],
        [
          'غرف التفتيش والبيارة',
          'البيارة وغرف التفتيش',
          [
            'غطاء غرفة التفتيش مغطى ببقايا مواد التشطيب',
            'غطاء البيارة أو غرفة التفتيش غير محكم أو مكسور',
            'مخلفات داخل غرفة التفتيش',
            'روائح من غرفة التفتيش',
          ],
          ['عدم عزل البيارة', 'عدم عزل غرفة التفتيش', 'سوء تشطيب غطاء غرفة التفتيش'],
        ],
      ],
    ],
  ],
  roof: [
    [
      'الباب والسترة والجدران',
      [
        [
          'باب السطح',
          'الأبواب',
          [SKEWED, FRAME, DUST, STOPPER],
          [LOCK, LOOSE, RUST, DOOR_DIRT, 'عدم وجود عتبة تمنع دخول المياه من السطح', ...DOOR_RARE],
        ],
        [
          'السترة',
          'سترة السطح',
          ['تشققات في سترة السطح', 'كسور في أعلى سترة السطح', 'فتحات غير مغلقة في السترة', 'اتساخات على سترة السطح'],
          [
            'رطوبة أو تقشر دهان السترة',
            'عدم تركيب غطاء أعلى السترة',
            'فراغ في وصلات الغطاء المعدني للسترة',
            'انخفاض ارتفاع سترة السطح',
            'عدم معالجة التقاء السترة بأرضية السطح',
          ],
        ],
        [
          'الجدران',
          'الجدران',
          ['تشققات في الجدران', 'بقع واتساخات على الجدران', 'اختلاف لون دهان الجدران', 'رطوبة في الجدران'],
          ['تقشر أو نقص دهان الجدران', 'خدوش وثقوب في الجدران', 'تموجات وعدم استواء الجدران', ...WALL_MORE],
        ],
      ],
    ],
    [
      'الأرضية وتصريف الأمطار',
      [
        [
          'الأرضية',
          'الأرضيات',
          [...FLOOR_MAIN, SKIRTING, SLOPE],
          [
            'فراغات بين بلاط السطح والسترة',
            'تلف مادة فواصل التمدد في السطح',
            'تلف أو عدم اكتمال العزل المائي',
            'هبوط في الأرضيات',
            ...FLOOR_MORE,
          ],
        ],
        [
          'تصريف الأمطار',
          'الصفايات',
          [DRAIN_DIRT, DRAIN_COVER, 'منسوب فتحة تصريف الأمطار غير مناسب', 'فراغ حول فتحة تصريف الأمطار'],
          ['ماسورة تصريف الأمطار غير مكتملة', SLOW_DRAIN, BROKEN_DRAIN],
        ],
      ],
    ],
    [
      'الخزان والمضخة والمواسير',
      [
        [
          'الخزان العلوي',
          'الخزانات',
          [
            'عدم تركيب أو إحكام غطاء الخزان العلوي',
            'كسور في قاعدة الخزان العلوي',
            'عدم رفع الخزان العلوي عن سطح الأرضية',
            'تسرب من الخزان العلوي أو وصلاته',
          ],
          ['اتساخات داخل الخزان العلوي', 'عدم عمل عوامة الخزان', 'توصيلات كهربائية مكشوفة عند الخزان'],
        ],
        [
          'المضخة',
          'المضخات',
          ['عدم عمل المضخة', 'عدم ثبات المضخة على القاعدة', 'أسلاك مضخة مكشوفة', 'تسرب مياه من المضخة أو توصيلاتها'],
          ['صوت أو اهتزاز في المضخة', 'عدم رفع المضخة عن منسوب الأرضية', 'عدم تثبيت توصيلات المضخة'],
        ],
        [
          'المواسير والتهوية',
          'مواسير السطح والتهوية',
          ['مواسير مفتوحة في السطح', 'عدم تثبيت مواسير المياه', 'انخفاض ارتفاع ماسورة التهوية', 'فتحات مراوح الشفط دون أغطية'],
          ['تسرب في تمديدات المياه', 'عدم عزل مواسير المياه', 'كسر في أطراف مواسير السطح', 'عدم عزل محيط المواسير النافذة'],
        ],
      ],
    ],
    [
      'الكهرباء والتكييف والمظلة',
      [
        OUTDOOR_PLUGS,
        LIGHT,
        [
          'التكييف الخارجي',
          'التكييف',
          [
            'عدم تثبيت وحدة التكييف الخارجية',
            'عدم وجود قواعد لوحدات التكييف الخارجية',
            'تلف عزل مواسير التكييف أو انكشافه',
            'قاطع التكييف الخارجي غير محمي',
          ],
          ['تصريف مياه التكييف غير موصول', 'صوت أو اهتزاز في وحدة التكييف'],
        ],
        [
          'المظلة والسلم',
          'مظلة السطح وسلمه',
          ['انفصال جزء من مظلة السطح', 'السلم المعدني غير مثبت أو غير آمن'],
          ['عدم توفر وصول آمن إلى السطح العلوي'],
        ],
      ],
    ],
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
  [['وحدة التكييف الخارجية', 'عزل مواسير التكييف'], ['roof']],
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
  ['الجدران', OUT, ['الوزرة', 'لياسة']],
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
  'المرحاض والشطاف': ['المرحاض', 'الشطاف', 'السيفون'],
  الدش: ['الدش', 'الشاور', 'حوض الاستحمام'],
};
function onThisFixture(name: string, finding: LibraryFindingItem): boolean {
  if (!PARTS[name]) return true;
  const title = normalizeArabicSearch(finding.title);
  const named = Object.keys(PARTS).filter((k) => has(title, PARTS[k]));
  return named.length === 0 || named.includes(name);
}

const ONE: Record<string, string> = { جدران: 'جدار', ابواب: 'باب', نوافذ: 'نافذ', اسلاك: 'سلك', اسقف: 'سقف', كيابل: 'كيبل', ارضيات: 'ارضيه', صفايات: 'صفايه' };
const SMALL = new Set(['عدم', 'في', 'من', 'او', 'على', 'غير', 'بين', 'مع', 'عند', 'نقص', 'خلل', 'ضعف', 'سوء', 'وجود', 'اعلي', 'اسفل', 'حول']);
const words = (title: string) =>
  new Set(
    normalizeArabicSearch(title)
      .split(/[^\u0621-\u064a0-9]+/)
      .map((w) => w.replace(/^(وال|بال|لل|ال|و(?=.{4}))/, ''))
      .map((w) => (ONE[w] || w).replace(/(ات|ها|ه|ي)$/, ''))
      .filter((w) => w.length > 2 && !SMALL.has(w))
  );
/** Two titles for the same thing, worded differently. */
export function sameMeaning(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  const both = [...x].filter((w) => y.has(w)).length;
  return both >= 2 && both / Math.min(x.size, y.size) >= 0.5;
}

/** Stops for one room, or for a floor inspected as one space. */
export function buildGuideSteps(
  library: NotesLibraryData,
  room: string,
  spaceType: SpaceType,
  wholeFloor: boolean
): GuideStep[] {
  // «الموقع العام» and «السطح» are one space each in every report, so they keep their own walk
  const outdoor = spaceType === 'الموقع العام' || spaceType === 'السطح';
  const kind = wholeFloor && !outdoor ? null : roomKind(room, spaceType);
  const plan = PLANS[kind || 'floor'];

  const all = getAllLibraryComponentNames(library).flatMap((component) =>
    getFindingsForComponent(library, component).map((finding) => ({ component, finding, key: normalizeArabicSearch(finding.title) }))
  );
  const byTitle = new Map<string, GuideNote>();
  // The library's own note wins over a client project's of the same name
  for (const n of all) if (!byTitle.has(n.key) || byTitle.get(n.key)!.finding.fromProject) byTitle.set(n.key, n);
  const placed = new Set(
    plan.flatMap(([, groups]) => groups.flatMap(([, , titles, more]) => [...titles, ...more].map(normalizeArabicSearch)))
  );
  const find = (titles: string[]) => titles.flatMap((t) => byTitle.get(normalizeArabicSearch(t)) || []);

  const taken = new Set<string>();
  const steps = plan.map(([label, groups]): GuideStep => {
    const items = groups.map(([name, component, titles, more]): GuideGroup => {
      const notes = find(titles);
      return { name, component, notes, more: find(more) };
    });
    // The client project's own notes are the reason for this visit: in sight, after the usual ones.
    // Its file often words a usual note its own way: the library's wording is enough then.
    const own = groups.flatMap(([name, component, titles, more]) => {
      const about = new Set([component, ...find([...titles, ...more]).map((n) => n.component)]);
      return all.filter(
        (n) =>
          n.finding.fromProject &&
          about.has(n.component) &&
          !taken.has(n.key) &&
          !placed.has(n.key) &&
          onThisFixture(name, n.finding) &&
          (!kind || fits(n.component, n.finding, kind)) &&
          !all.some((x) => !x.finding.fromProject && sameMeaning(x.finding.title, n.finding.title)) &&
          Boolean(taken.add(n.key))
      );
    });
    if (own.length) items.push({ name: 'ملاحظات المشروع', component: own[0].component, notes: own, more: [] });
    return { label, component: groups[0][1], groups: items };
  });
  // An item added to the library later, that no plan knows, gets its own stop where the library puts it
  const known = new Set([
    ...Object.values(PLANS).flatMap((p) => p.flatMap(([, groups]) => groups.map(([, c]) => c))),
    ...['السخانات', 'الأسلاك والتمديدات', 'التأريض والحماية', 'التيار الخفيف'],
  ]);
  const here = new Set(wholeFloor && !outdoor ? [] : getComponentsForSpaceType(library, spaceType));
  for (const c of getAllLibraryComponentNames(library)) {
    if (known.has(c) || !here.has(c)) continue;
    const notes = all.filter((n) => n.component === c);
    if (notes.length) steps.push({ label: c, component: c, groups: [{ name: c, component: c, notes, more: [] }] });
  }
  return steps.filter((s) => s.groups.length > 0);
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
const key = (reportId: string) => `mudawwin_guide8_${reportId}`;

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
