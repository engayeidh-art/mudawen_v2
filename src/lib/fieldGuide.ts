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
  /** The notes, under the name of the thing they are about when the stop holds several. */
  groups: { name: string; notes: GuideNote[] }[];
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
 * A stop: the items a client project's own notes can come from (a free note goes under the first),
 * then the notes offered, grouped by the thing they are about. A visit is one hour, so a stop is one
 * look: what is seen from the same spot goes together, and only the notes that recur in past reports
 * are listed. Rarer ones are found by the search above them.
 */
type Group = [name: string, titles: string[]];
type Stop = [label: string, components: string[], groups: Group[]];

const PLUG_ITEMS = ['المفاتيح والأفياش', 'الأسلاك والتمديدات', 'التأريض والحماية'];
const EXPOSED = 'أسلاك كهربائية مكشوفة';
const PLATE = 'غطاء مقبس أو مفتاح مكسور أو غير مثبت';
const DEAD_PLUG = 'عدم عمل المقبس أو المفتاح الكهربائي';
const EMPTY_BOX = 'عدم تركيب المقبس أو المفتاح في العلبة الكهربائية';
const PLUGS: Group = ['الأفياش والمفاتيح', [EXPOSED, PLATE, DEAD_PLUG, EMPTY_BOX, 'فراغ خلف غطاء المقبس أو المفتاح']];
const WET_PLUGS: Group = ['الأفياش والمفاتيح', [EXPOSED, PLATE, DEAD_PLUG, 'قرب المقبس الكهربائي من مصدر المياه']];
const LIGHT: Group = ['الإنارة', ['عدم عمل وحدة الإنارة', 'عدم تثبيت وحدة الإنارة']];
const LOW_CURRENT: Group = ['التيار الخفيف', ['كيابل تيار خفيف غير مسحوبة']];
const AC: Group = ['التكييف', ['ضعف في تبريد وحدة التكييف', 'فراغ حول وحدة التكييف', 'تسرب مياه من وحدة التكييف']];
const POWER: Stop = [
  'الكهرباء والتكييف',
  [...PLUG_ITEMS, 'الإنارة', 'التيار الخفيف', 'التكييف'],
  [PLUGS, LIGHT, LOW_CURRENT, AC],
];

const DOOR_NOTES = [
  'صعوبة فتح وإغلاق الأبواب',
  'عدم تركيب مصدات الأبواب',
  'خلل في قفل الباب',
  'فراغ حول إطار الباب',
  'صدأ في مسامير الباب أو إكسسواراته',
  'بقع واتساخات على الأبواب',
];
const LOOSE = 'خلخلة في الباب وهو مغلق';
const DUST = 'عدم تركيب مانع الأتربة أسفل الأبواب';
const WINDOW: Group = [
  'النافذة',
  [
    'عدم تركيب أو تلف شبك الحشرات',
    'صعوبة فتح وإغلاق النوافذ',
    'خلل في قفل النافذة',
    'نقص السيليكون أو فراغ حول النافذة',
  ],
];
const DOOR_WINDOW: Stop = ['الباب والنافذة', ['الأبواب', 'النوافذ'], [['الباب', [...DOOR_NOTES, LOOSE]], WINDOW]];

const WALLS: Group = [
  'الجدران',
  [
    'تشققات في الجدران',
    'بقع واتساخات على الجدران',
    'تموجات وعدم استواء الجدران',
    'ثقوب وأضرار في الجدران',
    'اختلاف ألوان الدهانات',
    'آثار رطوبة وتسربات بالجدران',
  ],
];
const TILES: Group = [
  'بلاط الجدران',
  [
    'تطبيل في بلاط الجدران',
    'كسر في بلاط الجدران',
    'بقع واتساخات على الجدران',
    'نقص أو سوء ترويب بلاط الجدران',
    'كسر أو سوء قص البلاط حول الوصلات',
    'آثار رطوبة وتسربات بالجدران',
  ],
];
const CEILING: Group = ['السقف', ['تشققات في الأسقف', 'عدم تركيب فتحات الصيانة', 'عدم اكتمال تشطيب زوايا الظل']];
const WALLS_CEILING: Stop = ['الجدران والسقف', ['الجدران', 'الأسقف'], [WALLS, CEILING]];
const WET_DOOR_WALLS: Stop = [
  'الباب والجدران والنافذة',
  ['الجدران', 'الأبواب', 'النوافذ'],
  [['الباب', [...DOOR_NOTES.slice(0, 3), DOOR_NOTES[4]]], TILES, [WINDOW[0], WINDOW[1].slice(0, 2)]],
];

const PANEL: Group = [
  'لوحة التوزيع',
  [
    'عدم تسمية القواطع في لوحة التوزيع',
    'توصيل أكثر من سلك في القاطع الواحد',
    'فراغات حول لوحة التوزيع أو غطائها',
    'نحاس ظاهر أو أسلاك دون أطراف توصيل',
    'توصيلات عشوائية أو مخلفات داخل اللوحة',
    'عدم وجود قاطع تسرب أرضي',
  ],
];
const PANEL_STOP: Stop = ['لوحة التوزيع', ['لوحات التوزيع'], [PANEL]];

const FAN: Group = [
  'الشفاط',
  ['عدم عمل مروحة الشفط', 'ضوضاء أو اهتزاز في مروحة الشفط', 'فراغ حول غطاء مروحة الشفط أو عدم تركيبه'],
];
const WET_CEILING: Stop = [
  'السقف والكهرباء',
  ['الأسقف', 'الشفاط', ...PLUG_ITEMS, 'الإنارة', 'التيار الخفيف', 'التكييف'],
  [FAN, CEILING, WET_PLUGS, LIGHT],
];

const FLOOR_NOTES = [
  'تطبيل في بلاط الأرضيات',
  'بقع واتساخات على البلاط',
  'نقص ترويبة بلاط الأرضيات',
  'كسر في بلاط الأرضيات',
  'نقص الوزرة أو انفصالها',
];
const DRAIN: Group = [
  'الصفاية',
  [
    'عدم وجود مانع للروائح في الصفايات',
    'أتربة ومخلفات داخل الصفايات',
    'غطاء الصفاية غير مركّب أو غير ثابت',
    'صدأ في الصفايات',
  ],
];
const FLOOR: Stop = ['الأرضية', ['الأرضيات'], [['الأرضية', FLOOR_NOTES]]];
const WET_FLOOR: Stop = [
  'الأرضية والصفاية',
  ['الأرضيات', 'الصفايات'],
  [['الأرضية', ['ميول عكسية في الأرضيات', ...FLOOR_NOTES.slice(0, 4)]], DRAIN],
];

const WARDROBE: Group = [
  'الدواليب',
  ['فراغ بين الدولاب والجدار', 'ضلفة دولاب غير مضبوطة أو لا تُغلق جيدًا', 'كسور في حواف الدولاب', 'عدم تركيب الدولاب'],
];
const MARBLE: Group = ['الرخام', ['كسر في رخام المطبخ', 'نقص السيليكون بين رخام المطبخ والجدار']];

const WATER_ITEMS = ['الأدوات الصحية', 'شبكة المياه والتغذية', 'السخانات'];
const SINK: Group = [
  'المغسلة',
  [
    'نقص السيليكون حول المغسلة',
    'كسر في المغسلة أو رخامها',
    'تسريب أسفل المغسلة',
    'عدم ثبات المغسلة',
    'ضعف تصريف المغسلة',
  ],
];
const WATER: Group = [
  'المياه والسخان',
  ['عدم عمل سخان المياه', 'ضعف ضغط المياه', 'أغطية محابس غير ملاصقة للجدار', 'انعكاس خطي المياه الحارة والباردة'],
];
const TOILET: Group = [
  'المرحاض والشطاف',
  [
    'نقص السيليكون حول كرسي المرحاض',
    'لوحة ضغط السيفون غير ملاصقة للجدار',
    'عدم عمل سيفون كرسي المرحاض',
    'تسريب في خرطوم الشطاف',
    'حامل الشطاف غير مثبت أو مائل',
    'عدم ثبات المرحاض',
  ],
];
const SHOWER: Group = [
  'الدش',
  [
    'تسريب من خلاط الدش أو رأسه',
    'خلل في محوّل الدش',
    'زجاج الدش غير مثبت أو يسرّب المياه',
    'ضعف تصريف الدش',
    'خلل في سدادة أو صفاية حوض الاستحمام',
  ],
];
const SINK_STOP: Stop = ['المغسلة والسخان', WATER_ITEMS, [[SINK[0], [...SINK[1], 'خلل في فتحة الفائض بالمغسلة']], WATER]];
const TOILET_STOP: Stop = ['المرحاض والدش', ['الأدوات الصحية'], [TOILET, SHOWER]];
const KITCHEN_STOP: Stop = [
  'الدواليب والمغسلة',
  ['الدواليب', ...WATER_ITEMS],
  [[WARDROBE[0], [...WARDROBE[1].slice(0, 3), 'خلل في الإغلاق الهادئ للدولاب']], MARBLE, SINK],
];
const STAIRS: Stop = [
  'الدرج والدرابزين',
  ['الدرج'],
  [
    ['الدرج', ['كسور وأضرار في بلاط الدرج', 'فراغات في فواصل الدرج', 'تفاوت ارتفاعات درجات السلم', 'خدوش واتساخات على الدرج']],
    ['الدرابزين', ['عدم تركيب أو عدم ثبات درابزين الدرج', 'عدم ملاءمة ارتفاع الدرابزين']],
  ],
];

const OUTDOOR_PLUGS: Group = [
  'الأفياش والأسلاك',
  ['مقبس أو مفتاح غير محمي من المياه', EXPOSED, EMPTY_BOX, 'مواسير كهربائية مفتوحة', 'تمديدات كهربائية دون مواسير'],
];

/** The walk of each kind of room, as it is really done: in through the door, around, then the floor on the way out. */
const PLANS: Record<RoomKind | 'floor', Stop[]> = {
  living: [DOOR_WINDOW, POWER, WALLS_CEILING, FLOOR],
  hall: [DOOR_WINDOW, POWER, PANEL_STOP, WALLS_CEILING, FLOOR],
  bedroom: [
    DOOR_WINDOW,
    POWER,
    WALLS_CEILING,
    ['الأرضية والدواليب', ['الأرضيات', 'الدواليب'], [['الأرضية', FLOOR_NOTES], WARDROBE]],
  ],
  stairs: [
    [
      'الجدران والإنارة',
      ['الجدران', 'النوافذ', 'الأسقف', ...PLUG_ITEMS, 'الإنارة'],
      [
        WALLS,
        ['السقف', ['انخفاض ارتفاع السقف فوق الدرج', 'تشققات في الأسقف']],
        ['الكهرباء', [EXPOSED, EMPTY_BOX, ...LIGHT[1]]],
      ],
    ],
    STAIRS,
  ],
  bath: [
    WET_DOOR_WALLS,
    SINK_STOP,
    TOILET_STOP,
    WET_CEILING,
    WET_FLOOR,
  ],
  kitchen: [WET_DOOR_WALLS, KITCHEN_STOP, WET_CEILING, WET_FLOOR],
  laundry: [
    WET_DOOR_WALLS,
    ['المغسلة والغسالة', WATER_ITEMS, [SINK, [WATER[0], ['عدم توفر المياه عند نقاط التغذية', ...WATER[1]]]]],
    WET_CEILING,
    WET_FLOOR,
  ],
  // A whole floor inspected as one space: its rooms first, then the kitchen, the bathrooms and the stairs
  floor: [
    ['الأبواب والنوافذ', ['الأبواب', 'النوافذ'], [['الأبواب', [...DOOR_NOTES, LOOSE, DUST]], ['النوافذ', WINDOW[1]]]],
    POWER,
    PANEL_STOP,
    WALLS_CEILING,
    ['الأرضية والدواليب', ['الأرضيات', 'الدواليب'], [['الأرضية', FLOOR_NOTES], WARDROBE]],
    ['المطبخ', ['الدواليب'], KITCHEN_STOP[2].slice(0, 2)],
    SINK_STOP,
    TOILET_STOP,
    [
      'بلاط دورات المياه والشفاط',
      ['الصفايات', 'الشفاط'],
      [
        [TILES[0], TILES[1].filter((t) => t.includes('بلاط') || t.includes('البلاط'))],
        ['الأرضية', ['ميول عكسية في الأرضيات']],
        DRAIN,
        FAN,
      ],
    ],
    STAIRS,
  ],
  // The outdoor units and their pipes are on the roof, so air conditioning has no place here
  site: [
    [
      'الواجهة والسور',
      ['الواجهات', 'الجدران', 'النوافذ'],
      [
        [
          'الواجهة',
          [
            'اختلاف لون دهان الواجهة أو تقشره',
            'آثار دهان على الحجر أو الألمنيوم',
            'فراغات في فواصل الجدران أو الحجر',
            'فراغ غير معالج في فاصل التمدد',
            'تشققات في الواجهة',
          ],
        ],
        ['النوافذ من الخارج', ['غطاء فتحة تصريف النافذة مفقود', 'نقص السيليكون أو فراغ حول النافذة']],
        ['السور', ['تشققات في الجدران', 'اختلاف ألوان الدهانات', 'بقع واتساخات على الجدران']],
      ],
    ],
    [
      'البوابة والكراج',
      ['الأبواب', 'باب الكراج', 'موقف السيارة', 'التيار الخفيف'],
      [
        [
          'البوابة',
          ['خلل في قفل الباب', 'صعوبة فتح وإغلاق الأبواب', LOOSE, 'عدم تركيب مصدات الأبواب', 'عدم عمل البوابة أو قفلها الكهربائي'],
        ],
        ['الاتصال الداخلي', ['عيوب في جهاز الاتصال الداخلي']],
        ['باب الكراج', ['نقص مسامير تثبيت ذراع باب الكراج', 'عدم عمل باب الكراج', 'فراغ أسفل باب الكراج']],
        ['الموقف', ['تطبيل أو كسر في بلاط موقف السيارة', 'ميول غير صحيحة في موقف السيارة']],
      ],
    ],
    [
      'العدادات والكهرباء',
      ['العدادات والتأريض', 'لوحات التوزيع', ...PLUG_ITEMS, 'الإنارة'],
      [
        [
          'العدادات والتأريض',
          ['تعذّر إغلاق غطاء عداد المياه', 'مواسير مفتوحة عند عداد الكهرباء', 'عدم وجود قضيب التأريض', 'عدم توصيل سلك التأريض'],
        ],
        ['اللوحة الخارجية', ['توصيلات عشوائية أو مخلفات داخل اللوحة', 'نحاس ظاهر أو أسلاك دون أطراف توصيل']],
        [OUTDOOR_PLUGS[0], OUTDOOR_PLUGS[1].slice(0, 3)],
        LIGHT,
      ],
    ],
    [
      'أرضية الحوش والزراعة',
      ['الأرضيات', 'الصفايات', 'منطقة الزراعة'],
      [
        [
          'الأرضية',
          [
            'فراغات في بلاط الإنترلوك',
            'تطبيل في بلاط الأرضيات',
            'نقص ترويبة بلاط الأرضيات',
            'ميول عكسية في الأرضيات',
            'مخلفات بناء في الموقع',
          ],
        ],
        ['الصفاية', ['أتربة ومخلفات داخل الصفايات', 'غطاء الصفاية غير مركّب أو غير ثابت']],
        ['الزراعة', ['عدم تركيب محبس الزراعة', 'أسلاك أو مواسير مكشوفة في منطقة الزراعة']],
      ],
    ],
    [
      'الخزان الأرضي وغرف التفتيش',
      ['الخزانات', 'المضخات', 'شبكة المياه والتغذية', 'البيارة وغرف التفتيش'],
      [
        [
          'الخزان الأرضي',
          [
            'عدم اكتمال عزل رقبة الخزان الأرضي',
            'غطاء الخزان الأرضي غير محكم',
            'عدم اكتمال توصيلات الكهرباء للخزان',
            'اتساخات ومخلفات داخل الخزان الأرضي',
          ],
        ],
        ['المضخة', ['عدم عمل المضخة', 'أسلاك مضخة مكشوفة دون مواسير حماية']],
        [
          'غرف التفتيش',
          ['غطاء غرفة التفتيش مغطى ببقايا مواد التشطيب', 'مخلفات داخل غرفة التفتيش', 'غطاء البيارة أو غرفة التفتيش غير محكم أو مكسور'],
        ],
      ],
    ],
  ],
  roof: [
    [
      'الباب والسترة والجدران',
      ['الجدران', 'الأبواب', 'سترة السطح', 'الواجهات'],
      [
        ['باب السطح', ['صعوبة فتح وإغلاق الأبواب', 'فراغ حول إطار الباب', DUST, 'عدم تركيب مصدات الأبواب']],
        ['السترة', ['تشققات في سترة السطح', 'كسور في أعلى سترة السطح', 'فتحات غير مغلقة في السترة']],
        ['الجدران', ['تشققات في الجدران', 'بقع واتساخات على الجدران', 'اختلاف ألوان الدهانات']],
      ],
    ],
    [
      'الأرضية وتصريف الأمطار',
      ['الأرضيات', 'الصفايات'],
      [
        [
          'الأرضية',
          [
            'نقص ترويبة بلاط الأرضيات',
            'بقع واتساخات على البلاط',
            'تطبيل في بلاط الأرضيات',
            'كسر في بلاط الأرضيات',
            'نقص الوزرة أو انفصالها',
            'ميول عكسية في الأرضيات',
          ],
        ],
        [
          'تصريف الأمطار',
          ['أتربة ومخلفات داخل الصفايات', 'غطاء الصفاية غير مركّب أو غير ثابت', 'منسوب فتحة تصريف الأمطار غير مناسب'],
        ],
      ],
    ],
    [
      'الخزان والمضخة والمواسير',
      ['الخزانات', 'المضخات', 'مواسير السطح والتهوية', 'شبكة المياه والتغذية'],
      [
        [
          'الخزان العلوي',
          ['عدم تركيب أو إحكام غطاء الخزان العلوي', 'كسور في قاعدة الخزان العلوي', 'عدم رفع الخزان العلوي عن سطح الأرضية'],
        ],
        ['المضخة', ['عدم عمل المضخة', 'عدم ثبات المضخة على القاعدة', 'أسلاك مضخة مكشوفة دون مواسير حماية']],
        [
          'المواسير والتهوية',
          [
            'مواسير مفتوحة في السطح',
            'عدم تثبيت مواسير المياه',
            'تسربات في تمديدات المياه',
            'انخفاض ارتفاع ماسورة التهوية',
            'فتحات مراوح الشفط دون أغطية',
          ],
        ],
      ],
    ],
    [
      'الكهرباء والتكييف والمظلة',
      ['الأسلاك والتمديدات', 'المفاتيح والأفياش', 'التأريض والحماية', 'الإنارة', 'لوحات التوزيع', 'التكييف', 'مظلة السطح وسلمه'],
      [
        OUTDOOR_PLUGS,
        LIGHT,
        [
          'التكييف الخارجي',
          [
            'عدم تثبيت وحدة التكييف الخارجية',
            'عدم وجود قواعد لوحدات التكييف الخارجية',
            'تلف عزل مواسير التكييف أو انكشافه',
            'قاطع التكييف الخارجي غير محمي',
          ],
        ],
        ['المظلة', ['انفصال جزء من مظلة السطح']],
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
  'المغسلة والسخان': ['المغسلة', 'الفائض'],
  'المغسلة والغسالة': ['المغسلة'],
  'الدواليب والمغسلة': ['المغسلة'],
  'المرحاض والدش': ['المرحاض', 'الشطاف', 'السيفون', 'الدش', 'الشاور', 'حوض الاستحمام'],
};
function onThisFixture(label: string, finding: LibraryFindingItem): boolean {
  if (!PARTS[label]) return true;
  const title = normalizeArabicSearch(finding.title);
  const named = Object.keys(PARTS).filter((k) => has(title, PARTS[k]));
  return named.length === 0 || named.includes(label);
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
  const placed = new Set(plan.flatMap(([, , groups]) => groups.flatMap(([, titles]) => titles.map(normalizeArabicSearch))));

  const steps = plan.map(([label, components, groups]): GuideStep => {
    const shown = groups.map(([name, titles]) => ({
      name,
      notes: titles.flatMap((t) => byTitle.get(normalizeArabicSearch(t)) || []),
    }));
    // The client project's own notes are the reason for this visit: in sight, after the usual ones.
    // Its file often words a usual note its own way: the library's wording is enough then.
    const own = all.filter(
      (n) =>
        n.finding.fromProject &&
        components.includes(n.component) &&
        !placed.has(n.key) &&
        onThisFixture(label, n.finding) &&
        (!kind || fits(n.component, n.finding, kind)) &&
        !all.some((x) => !x.finding.fromProject && sameMeaning(x.finding.title, n.finding.title))
    );
    return {
      label,
      component: components[0],
      groups: [...shown, { name: 'ملاحظات المشروع', notes: own }].filter((g) => g.notes.length > 0),
    };
  });
  // An item added to the library later, that no plan knows, gets its own stop where the library puts it
  const known = new Set(Object.values(PLANS).flatMap((p) => p.flatMap(([, c]) => c)));
  const here = new Set(wholeFloor && !outdoor ? [] : getComponentsForSpaceType(library, spaceType));
  for (const c of getAllLibraryComponentNames(library)) {
    if (known.has(c) || !here.has(c)) continue;
    steps.push({ label: c, component: c, groups: [{ name: c, notes: all.filter((n) => n.component === c) }] });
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
const key = (reportId: string) => `mudawwin_guide7_${reportId}`;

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
