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
 * A stop: the items a client project's own notes can come from, then the notes offered, grouped by
 * the thing they are about. The notes were chosen one stop after another with the engineer, from the
 * team's library and from what past visits recorded, most frequent first. That is all a stop shows;
 * rarer notes are found by the search above them.
 */
type Group = [name: string, titles: string[]];
type Stop = [label: string, components: string[], groups: Group[]];

const PLUG_ITEMS = ['المفاتيح والأفياش', 'الأسلاك والتمديدات', 'التأريض والحماية'];
const PLUG_NOTES = [
  'أسلاك كهربائية مكشوفة',
  'غطاء مقبس أو مفتاح مكسور أو غير مثبت',
  'عدم عمل المقبس أو المفتاح الكهربائي',
  'آثار دهان على المقابس أو المفاتيح',
  'عدم تركيب المقبس أو المفتاح في العلبة الكهربائية',
  'توصيل المفتاح معكوس',
  'استجابة متقطعة لمفتاح الإنارة',
  'فراغ خلف غطاء المقبس أو المفتاح',
  'غياب التأريض في المقابس الكهربائية',
];
const NEAR_WATER = 'قرب المقبس الكهربائي من مصدر المياه';
const LIGHT_NOTES = ['عدم عمل وحدة الإنارة', 'عدم تثبيت وحدة الإنارة'];
const DIM = 'ضعف الإنارة في الموقع';
const LOW_CURRENT: Group = ['التيار الخفيف', ['كيابل تيار خفيف غير مسحوبة', 'نقص مخارج الإنترنت']];
const power = (plugs: string[], lights: string[], ...rest: Group[]): Stop => [
  'الكهرباء',
  [...PLUG_ITEMS, 'الإنارة', ...rest.map(([name]) => name)],
  [['الأفياش والمفاتيح', plugs], ['الإنارة', lights], ...rest],
];
const POWER = power(PLUG_NOTES, LIGHT_NOTES, LOW_CURRENT);
const HALL_POWER = power(PLUG_NOTES, [...LIGHT_NOTES, DIM], LOW_CURRENT);
const WET_POWER = power([...PLUG_NOTES, NEAR_WATER], LIGHT_NOTES);
const LAUNDRY_POWER = power([...PLUG_NOTES, NEAR_WATER], [...LIGHT_NOTES, DIM]);

const DOOR_NOTES = [
  'صعوبة فتح وإغلاق الأبواب',
  'عدم تركيب مصدات الأبواب',
  'فراغ حول إطار الباب',
  'خلل في قفل الباب',
  'صدأ في مسامير الباب أو إكسسواراته',
  'بقع واتساخات على الأبواب',
  'عدم اتزان الأبواب وإغلاقها تلقائيًا',
  'اهتزاز في مقبض الباب',
  'خدوش وأضرار في الأبواب',
];
const LOOSE = 'خلخلة في الباب وهو مغلق';
const MAGNET = 'ضعف في مغناطيس إغلاق الباب';
const DUST = 'عدم تركيب مانع الأتربة أسفل الأبواب';
const BOTTOM = 'عدم عزل الجزء السفلي لأبواب دورات المياه';
const door = (...extra: string[]): Stop => ['الباب', ['الأبواب'], [['الباب', [...DOOR_NOTES, ...extra]]]];

const WALL_NOTES = [
  'تشققات في الجدران',
  'تشقق عميق أو مائل في الجدار',
  'بقع واتساخات على الجدران',
  'كتابات على الجدار',
  'تموجات وعدم استواء الجدران',
  'ثقوب وأضرار في الجدران',
  'آثار رطوبة وتسربات بالجدران',
  'تطبيل في لياسة الجدران',
  'اختلاف ألوان الدهانات',
  'عدم اكتمال أعمال الدهانات',
  'كسور أو عدم استقامة في حواف الجدران',
];
const TILE_NOTES = [
  'بقع واتساخات على الجدران',
  'كتابات على الجدار',
  'كسر في بلاط الجدران',
  'تطبيل في بلاط الجدران',
  'آثار رطوبة وتسربات بالجدران',
  'نقص أو سوء ترويب بلاط الجدران',
  'كسر أو سوء قص البلاط حول الوصلات',
];
const WINDOW_NOTES = [
  'عدم تركيب أو تلف شبك الحشرات',
  'صعوبة فتح وإغلاق النوافذ',
  'خلل في قفل النافذة',
  'نقص السيليكون أو فراغ حول النافذة',
  'عدم إحكام إغلاق النوافذ',
  'نقص أو تلف الجلدة بين الزجاج والألمنيوم',
  'اتساخات وآثار أعمال التنفيذ على النوافذ',
];
const walls = (notes: string[]): Stop => [
  'الجدران والنوافذ',
  ['الجدران', 'النوافذ'],
  [['الجدران', notes], ['النوافذ', WINDOW_NOTES]],
];
const WALLS = walls(WALL_NOTES);
const TILED_WALLS = walls(TILE_NOTES);
// Half tiled, half painted
const KITCHEN_WALLS = walls([...TILE_NOTES, 'تشققات في الجدران']);

const PANEL_NOTES = [
  'عدم تسمية القواطع في لوحة التوزيع',
  'فراغات حول لوحة التوزيع أو غطائها',
  'توصيل أكثر من سلك في القاطع الواحد',
  'نحاس ظاهر أو أسلاك دون أطراف توصيل',
  'توصيلات عشوائية أو مخلفات داخل اللوحة',
  'سعات قواطع غير مناسبة للأحمال',
  'عدم وجود قاطع تسرب أرضي',
];
const PANEL: Stop = ['لوحة التوزيع', ['لوحات التوزيع'], [['لوحة التوزيع', PANEL_NOTES]]];

const CEILING_NOTES = [
  'تشققات في الأسقف',
  'عدم تركيب فتحات الصيانة',
  'عدم اكتمال تشطيب زوايا الظل',
  'آثار رطوبة وتسربات بالأسقف',
  'صعوبة فتح غطاء فتحة الصيانة',
];
const AC: Group = [
  'التكييف',
  [
    'ضعف في تبريد وحدة التكييف',
    'فراغ حول وحدة التكييف',
    'صوت أو اهتزاز في وحدة التكييف',
    'تسرب مياه من وحدة التكييف',
  ],
];
const FAN: Group = [
  'الشفاط',
  [
    'ضوضاء أو اهتزاز في مروحة الشفط',
    'عدم عمل مروحة الشفط',
    'فراغ حول غطاء مروحة الشفط أو عدم تركيبه',
    'آثار دهان على غطاء مروحة الشفط',
  ],
];
const CEILING: Stop = [
  'السقف والتكييف',
  ['الأسقف', 'التكييف'],
  [['السقف', [...CEILING_NOTES, 'اختلاف ألوان دهانات الأسقف']], AC],
];
const FAN_CEILING: Stop = ['السقف والشفاط', ['الشفاط', 'الأسقف'], [FAN, ['السقف', CEILING_NOTES]]];

const FLOOR_NOTES = [
  'بقع واتساخات على البلاط',
  'تطبيل في بلاط الأرضيات',
  'نقص ترويبة بلاط الأرضيات',
  'كسر في بلاط الأرضيات',
  'نقص الوزرة أو انفصالها',
  'اختلاف ألوان البلاط',
  'بقايا فواصل بلاستيكية في فواصل البلاط',
  'تفاوت مناسيب البلاط',
];
const WET_FLOOR_NOTES = [
  'بقع واتساخات على البلاط',
  'ميول عكسية في الأرضيات',
  'تطبيل في بلاط الأرضيات',
  'كسر في بلاط الأرضيات',
  'نقص ترويبة بلاط الأرضيات',
  'بقايا فواصل بلاستيكية في فواصل البلاط',
];
const DRAIN: Group = [
  'الصفاية',
  [
    'غطاء الصفاية غير مركّب أو غير ثابت',
    'صدأ في الصفايات',
    'أتربة ومخلفات داخل الصفايات',
    'عدم وجود مانع للروائح في الصفايات',
    'ضعف تصريف المياه في الصفايات',
  ],
];
const FLOOR: Stop = ['الأرضية', ['الأرضيات'], [['الأرضية', FLOOR_NOTES]]];
const wetFloor = (...extra: string[]): Stop => [
  'الأرضية والصفاية',
  ['الأرضيات', 'الصفايات'],
  [['الأرضية', [...WET_FLOOR_NOTES, ...extra]], DRAIN],
];

const WARDROBES: Stop = [
  'الدواليب',
  ['الدواليب'],
  [
    [
      'الدواليب',
      [
        'فراغ بين الدولاب والجدار',
        'ضلفة دولاب غير مضبوطة أو لا تُغلق جيدًا',
        'كسور في حواف الدولاب',
        'صدأ في مفصلات الدولاب',
        'آثار دهان على الدولاب',
        'نقص أغطية مسامير الدولاب',
        'عدم تركيب الدولاب',
      ],
    ],
  ],
];
const CABINETS: Stop = [
  'دواليب المطبخ ورخامه',
  ['الدواليب'],
  [
    [
      'الدواليب',
      [
        'فراغ بين الدولاب والجدار',
        'خلل في الإغلاق الهادئ للدولاب',
        'ضلفة دولاب غير مضبوطة أو لا تُغلق جيدًا',
        'كسور في حواف الدولاب',
        'عدم تركيب ضلفة الدولاب',
        'صدأ في مفصلات الدولاب',
        'نقص أغطية مسامير الدولاب',
      ],
    ],
    ['الرخام', ['كسر في رخام المطبخ', 'نقص السيليكون بين رخام المطبخ والجدار']],
  ],
];

const SINK_NOTES = [
  'نقص السيليكون حول المغسلة',
  'كسر في المغسلة أو رخامها',
  'عدم ثبات المغسلة',
  'تسريب أسفل المغسلة',
  'ضعف تصريف المغسلة',
  'عدم تركيب المغسلة',
];
const TAPS: Group = [
  'المياه',
  ['ضعف ضغط المياه', 'أغطية محابس غير ملاصقة للجدار', 'انعكاس خطي المياه الحارة والباردة'],
];
const HEATER: Group = ['السخان', ['عدم عمل سخان المياه', 'صمام أمان السخان غير موصول بخط التصريف']];
const WATER_ITEMS = ['الأدوات الصحية', 'شبكة المياه والتغذية', 'السخانات'];
const SINK: Stop = ['المغسلة', WATER_ITEMS, [['المغسلة', ['خلل في فتحة الفائض بالمغسلة', ...SINK_NOTES]], TAPS, HEATER]];
const KITCHEN_SINK: Stop = ['المغسلة', WATER_ITEMS, [['المغسلة', SINK_NOTES], TAPS, HEATER]];
const LAUNDRY_SINK: Stop = [
  'المغسلة والغسالة',
  WATER_ITEMS,
  [['المغسلة', SINK_NOTES], [TAPS[0], ['عدم توفر المياه عند نقاط التغذية', ...TAPS[1]]], HEATER],
];
const TOILET: Stop = [
  'المرحاض والشطاف',
  ['الأدوات الصحية'],
  [
    [
      'المرحاض والشطاف',
      [
        'نقص السيليكون حول كرسي المرحاض',
        'حامل الشطاف غير مثبت أو مائل',
        'تسريب في خرطوم الشطاف',
        'لوحة ضغط السيفون غير ملاصقة للجدار',
        'عدم عمل سيفون كرسي المرحاض',
        'مقعد المرحاض أو غطاؤه مكسور أو غير مثبت',
        'عدم ثبات المرحاض',
        'تسريب من المرحاض',
        'عدم تركيب المرحاض أو الشطاف',
      ],
    ],
  ],
];
const SHOWER: Stop = [
  'الدش وحوض الاستحمام',
  ['الأدوات الصحية'],
  [
    [
      'الدش وحوض الاستحمام',
      [
        'خلل في سدادة أو صفاية حوض الاستحمام',
        'أوساخ داخل مجرى تصريف الدش',
        'زجاج الدش غير مثبت أو يسرّب المياه',
        'عدم انتظام خروج المياه من رأس الدش',
        'تسريب من خلاط الدش أو رأسه',
        'خلل في محوّل الدش',
        'اهتزاز عمود الدش أو نقص غطائه',
        'ضعف تصريف الدش',
        'نقص السيليكون حول قاعدة خلاط الدش',
        'عدم وصول المياه إلى الدش',
        'عدم تركيب الدش أو حوض الاستحمام',
      ],
    ],
  ],
];
const STAIRS: Stop = [
  'الدرج والدرابزين',
  ['الدرج'],
  [
    [
      'الدرج',
      [
        'كسور وأضرار في بلاط الدرج',
        'فراغات في فواصل الدرج',
        'تفاوت ارتفاعات درجات السلم',
        'خدوش واتساخات على الدرج',
        'عدم تركيب أو تلف شرائح مانع الانزلاق',
      ],
    ],
    [
      'الدرابزين',
      ['عدم تركيب أو عدم ثبات درابزين الدرج', 'عدم ملاءمة ارتفاع الدرابزين', 'فراغ بين الدرابزين والدرج'],
    ],
  ],
];

const OUTDOOR_POWER = (...extra: string[]): Group => [
  'الأفياش والمفاتيح',
  [
    'مقبس أو مفتاح غير محمي من المياه',
    'أسلاك كهربائية مكشوفة',
    ...extra,
    'غطاء مقبس أو مفتاح مكسور أو غير مثبت',
    'عدم عمل المقبس أو المفتاح الكهربائي',
    'عدم تركيب المقبس أو المفتاح في العلبة الكهربائية',
  ],
];
const OUTDOOR_AC: Group = [
  'التكييف الخارجي',
  [
    'عدم تثبيت وحدة التكييف الخارجية',
    'عدم وجود قواعد لوحدات التكييف الخارجية',
    'تلف عزل مواسير التكييف أو انكشافه',
    'تصريف مياه التكييف غير موصول',
    'قاطع التكييف الخارجي غير محمي',
  ],
];

/**
 * The walk of each kind of room, as it is really done: the door, the power beside it, around the
 * walls, the fixtures, up to the ceiling, then the floor on the way out. Outdoors from the street in.
 */
const PLANS: Record<RoomKind | 'floor', Stop[]> = {
  living: [door(LOOSE), POWER, WALLS, CEILING, FLOOR],
  hall: [door(LOOSE, MAGNET, DUST), HALL_POWER, PANEL, WALLS, CEILING, FLOOR],
  bedroom: [door(LOOSE), POWER, WALLS, WARDROBES, CEILING, FLOOR],
  stairs: [
    power(PLUG_NOTES.slice(0, 7), [...LIGHT_NOTES, DIM]),
    WALLS,
    ['السقف', ['الأسقف'], [['السقف', [...CEILING_NOTES, 'انخفاض ارتفاع السقف فوق الدرج']]]],
    STAIRS,
  ],
  bath: [door(BOTTOM), WET_POWER, TILED_WALLS, SINK, TOILET, SHOWER, FAN_CEILING, wetFloor()],
  kitchen: [
    door(LOOSE),
    WET_POWER,
    KITCHEN_WALLS,
    CABINETS,
    KITCHEN_SINK,
    FAN_CEILING,
    wetFloor('نقص الوزرة أو انفصالها'),
  ],
  laundry: [
    door(LOOSE, MAGNET),
    LAUNDRY_POWER,
    KITCHEN_WALLS,
    LAUNDRY_SINK,
    FAN_CEILING,
    wetFloor('نقص الوزرة أو انفصالها'),
  ],
  // A whole floor inspected as one space: its rooms first, then the kitchen, the bathrooms and the stairs
  floor: [
    ['الأبواب', ['الأبواب'], [['الأبواب', [...DOOR_NOTES, LOOSE, MAGNET, DUST, BOTTOM]]]],
    power([...PLUG_NOTES, NEAR_WATER], [...LIGHT_NOTES, DIM], LOW_CURRENT),
    PANEL,
    WALLS,
    WARDROBES,
    CEILING,
    FLOOR,
    CABINETS,
    ['جدران دورات المياه', ['الجدران'], [['بلاط الجدران', TILE_NOTES.slice(2)]]],
    SINK,
    TOILET,
    SHOWER,
    [
      'أرضية دورات المياه والشفاط',
      ['الأرضيات', 'الصفايات', 'الشفاط'],
      [['الأرضية', ['ميول عكسية في الأرضيات']], DRAIN, FAN],
    ],
    STAIRS,
  ],
  site: [
    [
      'الواجهة',
      ['الواجهات', 'النوافذ'],
      [
        [
          'الواجهة',
          [
            'اختلاف لون دهان الواجهة أو تقشره',
            'اتساخات وبقع على الواجهة',
            'آثار دهان على الحجر أو الألمنيوم',
            'فراغات في فواصل الجدران أو الحجر',
            'فراغ غير معالج في فاصل التمدد',
            'تشققات في الواجهة',
            'كسر في حجر الواجهة',
          ],
        ],
        [
          'النوافذ من الخارج',
          ['غطاء فتحة تصريف النافذة مفقود', 'فراغات في بلاط جلسة النافذة', 'نقص السيليكون أو فراغ حول النافذة'],
        ],
      ],
    ],
    [
      'السور',
      ['الجدران'],
      [
        [
          'السور',
          [
            'بقع واتساخات على الجدران',
            'اختلاف ألوان الدهانات',
            'تشققات في الجدران',
            'ثقوب وأضرار في الجدران',
            'تقشر وانتفاخ الدهانات',
            'فراغات في فواصل السور',
            'كسر أو انفصال في حجر السور',
            'رطوبة أسفل السور',
          ],
        ],
      ],
    ],
    [
      'العدادات والتأريض',
      ['العدادات والتأريض', 'لوحات التوزيع'],
      [
        [
          'العدادات والتأريض',
          [
            'تعذّر إغلاق غطاء عداد المياه',
            'عيوب في صندوق عداد الكهرباء',
            'مواسير مفتوحة عند عداد الكهرباء',
            'عدم توصيل سلك التأريض',
            'عدم وجود قضيب التأريض',
            'مخلفات أو حشرات في غرفة التأريض',
            'كيبل الاتصالات مكشوف وغير مثبت',
            'فتحات دخول مواسير الخدمات غير مغلقة',
          ],
        ],
        ['لوحة الكهرباء الخارجية', ['توصيلات عشوائية أو مخلفات داخل اللوحة', 'نحاس ظاهر أو أسلاك دون أطراف توصيل']],
      ],
    ],
    [
      'البوابة الخارجية',
      ['الأبواب'],
      [
        [
          'البوابة',
          [
            'خلل في قفل الباب',
            'صعوبة فتح وإغلاق الأبواب',
            LOOSE,
            'عدم تركيب مصدات الأبواب',
            'عدم عمل البوابة أو قفلها الكهربائي',
            'تقشر أو صدأ في دهان البوابة',
            'تشطيب غير مكتمل حول إطار البوابة',
          ],
        ],
        ['الاتصال الداخلي', ['عيوب في جهاز الاتصال الداخلي']],
      ],
    ],
    [
      'الكراج وموقف السيارة',
      ['باب الكراج', 'موقف السيارة'],
      [
        [
          'باب الكراج',
          [
            'نقص مسامير تثبيت ذراع باب الكراج',
            'عدم عمل باب الكراج',
            'ضجيج من محرك باب الكراج',
            'احتكاك باب الكراج أو عدم استقامة مساره',
            'فراغ أسفل باب الكراج',
            'عدم عمل حساس الأمان في باب الكراج',
          ],
        ],
        [
          'أرضية الموقف',
          [
            'تطبيل أو كسر في بلاط موقف السيارة',
            'نقص ترويب بلاط موقف السيارة',
            'ميول غير صحيحة في موقف السيارة',
            'هبوط في أرضية موقف السيارة',
          ],
        ],
      ],
    ],
    [
      'أرضية الحوش',
      ['الأرضيات', 'الصفايات'],
      [
        [
          'الأرضية',
          [
            'فراغات في بلاط الإنترلوك',
            'تطبيل في بلاط الأرضيات',
            'نقص ترويبة بلاط الأرضيات',
            'كسر في بلاط الأرضيات',
            'ميول عكسية في الأرضيات',
            'هبوط في الأرضيات',
            'عدم تعبئة فواصل أرضية الحوش',
            'مخلفات بناء في الموقع',
          ],
        ],
        ['الصفاية', ['أتربة ومخلفات داخل الصفايات', 'غطاء الصفاية غير مركّب أو غير ثابت']],
      ],
    ],
    [
      'منطقة الزراعة',
      ['منطقة الزراعة'],
      [
        [
          'منطقة الزراعة',
          [
            'عدم اكتمال أعمال الزراعة والري',
            'عدم تركيب محبس الزراعة',
            'أسلاك أو مواسير مكشوفة في منطقة الزراعة',
            'عدم عزل حوض الزراعة عن الجدار',
            'ارتفاع منسوب التربة عن عزل الجدار',
            'تسرب مياه من شبكة الري',
            'مخلفات بناء في أحواض الزراعة',
          ],
        ],
      ],
    ],
    [
      'الخزان الأرضي ومضخته',
      ['الخزانات', 'المضخات', 'شبكة المياه والتغذية'],
      [
        [
          'الخزان الأرضي',
          [
            'عدم اكتمال عزل رقبة الخزان الأرضي',
            'عدم عزل الخزان الأرضي من الداخل',
            'غطاء الخزان الأرضي غير محكم',
            'اتساخات ومخلفات داخل الخزان الأرضي',
            'عدم اكتمال توصيلات الكهرباء للخزان',
            'كسر في رقبة الخزان الأرضي',
          ],
        ],
        [
          'المضخة والمياه',
          [
            'عدم عمل المضخة',
            'أسلاك مضخة مكشوفة دون مواسير حماية',
            'عدم ثبات المضخة على القاعدة',
            'ارتفاع نسبة الأملاح الذائبة في المياه',
          ],
        ],
      ],
    ],
    [
      'البيارة وغرف التفتيش',
      ['البيارة وغرف التفتيش'],
      [
        [
          'البيارة وغرف التفتيش',
          [
            'غطاء غرفة التفتيش مغطى ببقايا مواد التشطيب',
            'عدم عزل البيارة',
            'مخلفات داخل غرفة التفتيش',
            'غطاء البيارة أو غرفة التفتيش غير محكم أو مكسور',
            'سوء تشطيب غطاء غرفة التفتيش',
            'عدم عزل غرفة التفتيش',
            'روائح من غرفة التفتيش',
          ],
        ],
      ],
    ],
    [
      'الكهرباء والتكييف الخارجي',
      [...PLUG_ITEMS, 'الإنارة', 'التيار الخفيف', 'التكييف'],
      [OUTDOOR_POWER('تمديدات كهربائية دون مواسير'), ['الإنارة', LIGHT_NOTES], OUTDOOR_AC],
    ],
  ],
  roof: [
    [
      'باب السطح',
      ['الأبواب'],
      [
        [
          'باب السطح',
          [
            'فراغ حول إطار الباب',
            'اهتزاز في مقبض الباب',
            'بقع واتساخات على الأبواب',
            'عدم تركيب مصدات الأبواب',
            'صعوبة فتح وإغلاق الأبواب',
            DUST,
            'عدم وجود عتبة تمنع دخول المياه من السطح',
            'صدأ في مسامير الباب أو إكسسواراته',
          ],
        ],
      ],
    ],
    [
      'السترة والجدران',
      ['سترة السطح', 'الجدران', 'الواجهات'],
      [
        [
          'السترة',
          [
            'تشققات في سترة السطح',
            'كسور في أعلى سترة السطح',
            'فراغ في وصلات الغطاء المعدني للسترة',
            'فتحات غير مغلقة في السترة',
            'عدم تركيب غطاء أعلى السترة',
            'انخفاض ارتفاع سترة السطح',
          ],
        ],
        [
          'الجدران',
          [
            'تشققات في الجدران',
            'بقع واتساخات على الجدران',
            'اختلاف ألوان الدهانات',
            'تقشر وانتفاخ الدهانات',
            'آثار رطوبة وتسربات بالجدران',
          ],
        ],
      ],
    ],
    [
      'أرضية السطح والعزل',
      ['الأرضيات'],
      [
        [
          'أرضية السطح',
          [
            'نقص ترويبة بلاط الأرضيات',
            'كسر في بلاط الأرضيات',
            'نقص الوزرة أو انفصالها',
            'تلف مادة فواصل التمدد في السطح',
            'ميول عكسية في الأرضيات',
            'فراغات بين بلاط السطح والسترة',
            'تطبيل في بلاط الأرضيات',
            'بقع واتساخات على البلاط',
            'تلف أو عدم اكتمال العزل المائي',
          ],
        ],
      ],
    ],
    [
      'تصريف الأمطار والمواسير',
      ['الصفايات', 'مواسير السطح والتهوية', 'شبكة المياه والتغذية'],
      [
        [
          'تصريف الأمطار',
          [
            'غطاء الصفاية غير مركّب أو غير ثابت',
            'أتربة ومخلفات داخل الصفايات',
            'منسوب فتحة تصريف الأمطار غير مناسب',
            'فراغ حول فتحة تصريف الأمطار',
            'ماسورة تصريف الأمطار غير مكتملة',
          ],
        ],
        [
          'المواسير والتهوية',
          [
            'مواسير مفتوحة في السطح',
            'انخفاض ارتفاع ماسورة التهوية',
            'فتحات مراوح الشفط دون أغطية',
            'عدم عزل محيط المواسير النافذة',
            'عدم تثبيت مواسير المياه',
            'تسربات في تمديدات المياه',
          ],
        ],
      ],
    ],
    [
      'الخزان العلوي ومضخته',
      ['الخزانات', 'المضخات'],
      [
        [
          'الخزان العلوي',
          [
            'عدم تركيب أو إحكام غطاء الخزان العلوي',
            'كسور في قاعدة الخزان العلوي',
            'عدم رفع الخزان العلوي عن سطح الأرضية',
            'اتساخات داخل الخزان العلوي',
            'تسرب من الخزان العلوي أو وصلاته',
            'عدم عمل عوامة الخزان',
          ],
        ],
        [
          'المضخة',
          ['عدم عمل المضخة', 'عدم ثبات المضخة على القاعدة', 'أسلاك مضخة مكشوفة دون مواسير حماية', 'صوت أو اهتزاز في المضخة'],
        ],
      ],
    ],
    [
      'الكهرباء والتكييف الخارجي',
      [...PLUG_ITEMS, 'الإنارة', 'لوحات التوزيع', 'التكييف'],
      [OUTDOOR_POWER('مواسير كهربائية مفتوحة', 'تمديدات كهربائية دون مواسير'), ['الإنارة', LIGHT_NOTES], OUTDOOR_AC],
    ],
    [
      'المظلة والسلم',
      ['مظلة السطح وسلمه'],
      [
        [
          'المظلة والسلم',
          ['انفصال جزء من مظلة السطح', 'السلم المعدني غير مثبت أو غير آمن', 'عدم توفر وصول آمن إلى السطح العلوي'],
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
  'الدش وحوض الاستحمام': ['الدش', 'الشاور', 'حوض الاستحمام'],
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
const key = (reportId: string) => `mudawwin_guide6_${reportId}`;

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
