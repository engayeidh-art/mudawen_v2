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
  /** The few seen at once, most frequent first. */
  notes: GuideNote[];
  /** The rest, one tap away. */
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
 * A stop: what is there, the notes it can hold, and the few recorded there most, in the order they
 * come up. The few are picked by hand from the team's library and from the notes of past visits, so
 * they fit one screen and are read at a glance; the rest of the items' notes wait under «المزيد».
 */
type Stop = [label: string, components: string[], titles: string[]];

const PLUG_NOTES = [
  'غطاء مقبس أو مفتاح مكسور أو غير مثبت',
  'عدم عمل المقبس أو المفتاح الكهربائي',
  'توصيل المفتاح معكوس',
  'استجابة متقطعة لمفتاح الإنارة',
  'آثار دهان على المقابس أو المفاتيح',
  'عدم تركيب المقبس أو المفتاح في العلبة الكهربائية',
  'أسلاك كهربائية مكشوفة',
  'غياب التأريض في المقابس الكهربائية',
];
const PLUG_ITEMS = ['المفاتيح والأفياش', 'الأسلاك والتمديدات', 'التأريض والحماية'];

const WALLS: Stop = [
  'الجدران',
  ['الجدران'],
  [
    'تشققات في الجدران',
    'بقع واتساخات على الجدران',
    'ثقوب وأضرار في الجدران',
    'تموجات وعدم استواء الجدران',
    'تطبيل في لياسة الجدران',
    'اختلاف ألوان الدهانات',
    'تقشر وانتفاخ الدهانات',
    'آثار رطوبة وتسربات بالجدران',
  ],
];
const TILED_WALLS: Stop = [
  'الجدران',
  ['الجدران'],
  [
    'تطبيل أو كسر في بلاط الجدران',
    'نقص أو سوء ترويب بلاط الجدران',
    'كسر أو سوء قص البلاط حول الوصلات',
    'فراغ بين بلاط الجدار والسقف',
    'آثار رطوبة وتسربات بالجدران',
    'بقع واتساخات على الجدران',
  ],
];
const WINDOWS: Stop = [
  'النوافذ',
  ['النوافذ'],
  [
    'عدم تركيب أو تلف شبك الحشرات',
    'صعوبة فتح وإغلاق النوافذ',
    'خلل في قفل النافذة',
    'غطاء فتحة تصريف النافذة مفقود',
    'فراغات في بلاط جلسة النافذة',
    'نقص أو تلف الجلدة بين الزجاج والألمنيوم',
    'اتساخات وآثار أعمال التنفيذ على النوافذ',
    'كسر في زجاج النافذة',
  ],
];
const DOORS: Stop = [
  'الأبواب',
  ['الأبواب'],
  [
    'صعوبة فتح وإغلاق الأبواب',
    'عدم تركيب مصدات الأبواب',
    'صدأ في مسامير الباب أو إكسسواراته',
    'خلل في قفل الباب',
    'ضعف في مغناطيس إغلاق الباب',
    'عدم اتزان الأبواب وإغلاقها تلقائيًا',
    'فراغات بين الباب والإطار',
    'اهتزاز في مقبض الباب',
  ],
];
const BATH_DOOR: Stop = [
  'الباب',
  ['الأبواب'],
  [
    'صعوبة فتح وإغلاق الأبواب',
    'عدم تركيب مصدات الأبواب',
    'خلل في قفل الباب',
    'ضعف في مغناطيس إغلاق الباب',
    'عدم عزل الجزء السفلي لأبواب دورات المياه',
    'صدأ في مسامير الباب أو إكسسواراته',
  ],
];
const PLUGS: Stop = [
  'الأفياش والمفاتيح',
  [...PLUG_ITEMS, 'التيار الخفيف'],
  [...PLUG_NOTES, 'كيابل تيار خفيف غير مسحوبة', 'نقص مخارج الإنترنت'],
];
const WET_PLUGS: Stop = [
  'الأفياش والمفاتيح',
  PLUG_ITEMS,
  ['قرب المقبس الكهربائي من مصدر المياه', ...PLUG_NOTES.filter((t) => !t.includes('متقطعة'))],
];
const PANEL: Stop = [
  'لوحة التوزيع',
  ['لوحات التوزيع', 'التأريض والحماية'],
  [
    'عدم تسمية القواطع في لوحة التوزيع',
    'توصيل أكثر من سلك في القاطع الواحد',
    'فراغات حول لوحة التوزيع أو غطائها',
    'نحاس ظاهر أو أسلاك دون أطراف توصيل',
    'توصيلات عشوائية أو مخلفات داخل اللوحة',
    'سعات قواطع غير مناسبة للأحمال',
    'عدم وجود قاطع تسرب أرضي',
  ],
];
const CEILING: Stop = [
  'السقف والإنارة',
  ['الأسقف', 'الإنارة'],
  [
    'تشققات في الأسقف',
    'عدم تركيب فتحات الصيانة',
    'عدم اكتمال تشطيب زوايا الظل',
    'آثار رطوبة وتسربات بالأسقف',
    'اختلاف ألوان دهانات الأسقف',
    'عدم عمل وحدة الإنارة',
    'عدم تثبيت وحدة الإنارة',
    'آثار دهان على وحدة الإنارة',
  ],
];
const FAN_CEILING: Stop = [
  'السقف والإنارة والشفاط',
  ['الشفاط', 'الأسقف', 'الإنارة'],
  [
    'ضوضاء أو اهتزاز في مروحة الشفط',
    'عدم عمل مروحة الشفط',
    'آثار دهان على غطاء مروحة الشفط',
    'عدم تركيب فتحات الصيانة',
    'آثار رطوبة وتسربات بالأسقف',
    'تشققات في الأسقف',
    'عدم عمل وحدة الإنارة',
    'عدم تثبيت وحدة الإنارة',
  ],
];
const AC: Stop = [
  'التكييف',
  ['التكييف'],
  [
    'ضعف في تبريد وحدة التكييف',
    'فراغ حول وحدة التكييف',
    'صوت أو اهتزاز في وحدة التكييف',
    'تسرب مياه من وحدة التكييف',
  ],
];
const FLOOR: Stop = [
  'الأرضيات',
  ['الأرضيات'],
  [
    'تطبيل في بلاط الأرضيات',
    'نقص ترويبة بلاط الأرضيات',
    'نقص الوزرة أو انفصالها',
    'بقع واتساخات على البلاط',
    'كسر في بلاط الأرضيات',
    'اختلاف ألوان البلاط',
    'بقايا فواصل بلاستيكية في فواصل البلاط',
    'تفاوت مناسيب البلاط',
  ],
];
const WET_FLOOR: Stop = [
  'الأرضية والصفاية',
  ['الأرضيات', 'الصفايات'],
  [
    'ميول عكسية في الأرضيات',
    'كسر في بلاط الأرضيات',
    'تطبيل في بلاط الأرضيات',
    'نقص ترويبة بلاط الأرضيات',
    'بقايا فواصل بلاستيكية في فواصل البلاط',
    'صدأ في الصفايات',
    'ضعف تصريف المياه في الصفايات',
    'عدم استكمال أغطية الصفايات',
    'أتربة ومخلفات داخل الصفايات',
    'عدم وجود مانع للروائح في الصفايات',
  ],
];
const WARDROBES: Stop = [
  'الدواليب',
  ['الدواليب'],
  [
    'فراغ بين الدولاب والجدار',
    'ضلفة دولاب غير مضبوطة أو لا تُغلق جيدًا',
    'كسور في حواف الدولاب',
    'صدأ في مفصلات الدولاب',
    'آثار دهان على الدولاب',
    'نقص أغطية مسامير الدولاب',
  ],
];
const CABINETS: Stop = [
  'الدواليب والرخام',
  ['الدواليب'],
  [
    'فراغ بين الدولاب والجدار',
    'كسر في رخام المطبخ',
    'خلل في الإغلاق الهادئ للدولاب',
    'ضلفة دولاب غير مضبوطة أو لا تُغلق جيدًا',
    'كسور في حواف الدولاب',
    'عدم تركيب ضلفة الدولاب',
    'صدأ في مفصلات الدولاب',
    'نقص السيليكون بين رخام المطبخ والجدار',
  ],
];
const SINK: Stop = [
  'المغسلة',
  ['الأدوات الصحية'],
  [
    'خلل في فتحة الفائض بالمغسلة',
    'تسرب المياه من الأدوات الصحية',
    'ضعف تصريف المغسلة',
    'نقص السيليكون حول المغسلة',
    'عدم ثبات الأدوات الصحية',
    'فراغات بين الجدار والأرضية أسفل المغسلة',
    'خلاط المغسلة غير مثبت',
    'كسر في المغسلة أو رخامها',
  ],
];
const TOILET: Stop = [
  'المرحاض والشطاف',
  ['الأدوات الصحية'],
  [
    'نقص السيليكون حول كرسي المرحاض',
    'عدم ثبات الأدوات الصحية',
    'تسريب في خرطوم الشطاف',
    'عدم عمل سيفون كرسي المرحاض',
    'مقعد المرحاض أو غطاؤه مكسور أو غير مثبت',
    'حامل الشطاف غير مثبت أو مائل',
    'تسرب المياه من الأدوات الصحية',
    'لوحة ضغط السيفون غير ملاصقة للجدار',
  ],
];
const SHOWER: Stop = [
  'الدش وحوض الاستحمام',
  ['الأدوات الصحية'],
  [
    'خلل في محوّل الدش أو سدادة الحوض',
    'زجاج الدش غير مثبت أو يسرّب المياه',
    'انسداد فتحات خروج المياه في الشاور أو الشطاف',
    'تسرب المياه من الأدوات الصحية',
    'عدم ثبات الأدوات الصحية',
    'نقص السيليكون حول قاعدة خلاط الدش',
    'سوء تنفيذ مجرى التصريف الطولي',
  ],
];
const WATER: Stop = [
  'المحابس والسخان',
  ['شبكة المياه والتغذية', 'السخانات'],
  [
    'عدم وجود محبس مستقل',
    'أغطية محابس غير ملاصقة للجدار',
    'ضعف ضغط المياه',
    'عدم توفر المياه عند نقاط التغذية',
    'عدم عمل سخان المياه',
    'السخان غير مثبت بإحكام',
    'صمام أمان السخان غير موصول بخط التصريف',
    'تسرب مياه من السخان',
  ],
];
const KITCHEN_WATER: Stop = [
  'المغسلة والمياه',
  ['الأدوات الصحية', 'شبكة المياه والتغذية', 'السخانات'],
  [
    'تسرب المياه من الأدوات الصحية',
    'ضعف تصريف المغسلة',
    'نقص السيليكون حول المغسلة',
    'خلاط المغسلة غير مثبت',
    'عدم وجود محبس مستقل',
    'ضعف ضغط المياه',
    'عدم توفر المياه عند نقاط التغذية',
    'عدم عمل سخان المياه',
  ],
];
const STAIRS: Stop = [
  'الدرج والدرابزين',
  ['الدرج'],
  [
    'كسور وأضرار في بلاط الدرج',
    'فراغات في فواصل الدرج',
    'تفاوت ارتفاعات درجات السلم',
    'عدم ملاءمة ارتفاع الدرابزين',
    'عدم تركيب أو عدم ثبات درابزين الدرج',
    'انخفاض ارتفاع السقف فوق الدرج',
    'خدوش واتساخات على الدرج',
    'عدم تركيب أو تلف شرائح مانع الانزلاق',
  ],
];

/**
 * First what the place is made of, in the order it is walked: around the room at eye level, then up,
 * then down to the floor on the way out. Outdoors from the street in; on the roof along the parapet,
 * then across the floor.
 */
const PLANS: Record<RoomKind | 'floor', Stop[]> = {
  living: [WALLS, WINDOWS, DOORS, PLUGS, CEILING, AC, FLOOR],
  hall: [WALLS, WINDOWS, DOORS, PLUGS, PANEL, CEILING, AC, FLOOR],
  bedroom: [WALLS, WINDOWS, DOORS, WARDROBES, PLUGS, CEILING, AC, FLOOR],
  stairs: [WALLS, WINDOWS, CEILING, STAIRS],
  bath: [TILED_WALLS, WINDOWS, BATH_DOOR, SINK, TOILET, SHOWER, WATER, WET_PLUGS, FAN_CEILING, WET_FLOOR],
  kitchen: [TILED_WALLS, WINDOWS, DOORS, CABINETS, KITCHEN_WATER, WET_PLUGS, FAN_CEILING, WET_FLOOR],
  laundry: [TILED_WALLS, WINDOWS, DOORS, KITCHEN_WATER, WET_PLUGS, FAN_CEILING, WET_FLOOR],
  // A whole floor inspected as one space: what is inside a floor, and nothing of the yard or the roof
  floor: [
    WALLS,
    WINDOWS,
    DOORS,
    PLUGS,
    PANEL,
    CEILING,
    AC,
    FLOOR,
    WARDROBES,
    ['المطبخ', CABINETS[1], CABINETS[2]],
    ['جدران دورات المياه', TILED_WALLS[1], TILED_WALLS[2]],
    SINK,
    TOILET,
    SHOWER,
    WATER,
    ['الشفاط', ['الشفاط'], FAN_CEILING[2].slice(0, 3)],
    ['أرضية دورات المياه والصفايات', WET_FLOOR[1], WET_FLOOR[2]],
    STAIRS,
  ],
  site: [
    [
      'الواجهة',
      ['الواجهات'],
      [
        'اختلاف لون دهان الواجهة أو تقشره',
        'اتساخات وبقع على الواجهة',
        'تشققات في الواجهة',
        'فراغ غير معالج في فاصل التمدد',
        'فراغات في فواصل الجدران أو الحجر',
        'كسر في حجر الواجهة',
        // All that is looked at in a window from outside
        'غطاء فتحة تصريف النافذة مفقود',
        'فراغات في بلاط جلسة النافذة',
      ],
    ],
    [
      'السور',
      ['الجدران'],
      [
        'بقع واتساخات على الجدران',
        'تشققات في الجدران',
        'فراغات في فواصل السور',
        'اختلاف ألوان الدهانات',
        'تقشر وانتفاخ الدهانات',
        'كسر أو انفصال في حجر السور',
        'رطوبة أسفل السور',
      ],
    ],
    [
      'العدادات والتأريض',
      ['العدادات والتأريض', 'لوحات التوزيع'],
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
    [
      'البوابة الخارجية',
      ['الأبواب'],
      [
        'خلل في قفل الباب',
        'صعوبة فتح وإغلاق الأبواب',
        'خلخلة في الباب وهو مغلق',
        'عدم تركيب مصدات الأبواب',
        'عدم عمل البوابة أو قفلها الكهربائي',
        'تقشر أو صدأ في دهان البوابة',
        'تشطيب غير مكتمل حول إطار البوابة',
        'عيوب في جهاز الاتصال الداخلي',
      ],
    ],
    [
      'باب الكراج',
      ['باب الكراج'],
      [
        'نقص مسامير تثبيت ذراع باب الكراج',
        'عدم عمل باب الكراج',
        'ضجيج من محرك باب الكراج',
        'احتكاك باب الكراج أو عدم استقامة مساره',
        'فراغ أسفل باب الكراج',
        'عدم عمل حساس الأمان في باب الكراج',
        'خدوش وأضرار في باب الكراج',
      ],
    ],
    [
      'موقف السيارة',
      ['موقف السيارة'],
      [
        'تطبيل أو كسر في بلاط موقف السيارة',
        'نقص ترويب بلاط موقف السيارة',
        'ميول غير صحيحة في موقف السيارة',
        'هبوط في أرضية موقف السيارة',
        'عيوب في منحدر دخول السيارة',
        'عدم تثبيت مظلة السيارة',
      ],
    ],
    [
      'أرضيات الحوش',
      ['الأرضيات', 'الصفايات'],
      [
        'فراغات في بلاط الإنترلوك',
        'تطبيل في بلاط الأرضيات',
        'عدم تعبئة فواصل أرضية الحوش',
        'كسر في بلاط الأرضيات',
        'ميول عكسية في الأرضيات',
        'هبوط في الأرضيات',
        'مخلفات بناء في الموقع',
        'أتربة ومخلفات داخل الصفايات',
      ],
    ],
    [
      'منطقة الزراعة',
      ['منطقة الزراعة'],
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
    [
      'الخزان الأرضي ومضخته',
      ['الخزانات', 'المضخات', 'شبكة المياه والتغذية'],
      [
        'عدم اكتمال عزل رقبة الخزان الأرضي',
        'عدم عزل الخزان الأرضي من الداخل',
        'غطاء الخزان الأرضي غير محكم',
        'اتساخات ومخلفات داخل الخزان الأرضي',
        'عدم اكتمال توصيلات الكهرباء للخزان',
        'كسر في رقبة الخزان الأرضي',
        'عدم عمل المضخة',
        'أسلاك مضخة مكشوفة دون مواسير حماية',
      ],
    ],
    [
      'البيارة وغرف التفتيش',
      ['البيارة وغرف التفتيش'],
      [
        'غطاء غرفة التفتيش مغطى ببقايا مواد التشطيب',
        'عدم عزل البيارة',
        'غطاء البيارة أو غرفة التفتيش غير محكم أو مكسور',
        'مخلفات داخل غرفة التفتيش',
        'عدم عزل غرفة التفتيش',
        'سوء تشطيب غطاء غرفة التفتيش',
        'روائح من غرفة التفتيش',
      ],
    ],
    [
      'أفياش وإنارة الحوش',
      [...PLUG_ITEMS, 'الإنارة', 'التيار الخفيف'],
      [
        'مقبس أو مفتاح غير محمي من المياه',
        'غطاء مقبس أو مفتاح مكسور أو غير مثبت',
        'عدم عمل المقبس أو المفتاح الكهربائي',
        'عدم تركيب المقبس أو المفتاح في العلبة الكهربائية',
        'أسلاك كهربائية مكشوفة',
        'عدم عمل وحدة الإنارة',
        'عدم تثبيت وحدة الإنارة',
      ],
    ],
    [
      'التكييف الخارجي',
      ['التكييف'],
      [
        'عدم تثبيت وحدة التكييف الخارجية',
        'عدم وجود قواعد لوحدات التكييف الخارجية',
        'تلف عزل مواسير التكييف أو انكشافه',
        'تصريف مياه التكييف غير موصول',
      ],
    ],
  ],
  roof: [
    [
      'باب السطح',
      ['الأبواب'],
      [
        'فراغات بين الباب والإطار',
        'اهتزاز في مقبض الباب',
        'بقع واتساخات على الأبواب',
        'صعوبة فتح وإغلاق الأبواب',
        'عدم تركيب مصدات الأبواب',
        'عدم وجود عتبة تمنع دخول المياه من السطح',
        'عدم تركيب مانع الأتربة أسفل الأبواب',
        'صدأ في مسامير الباب أو إكسسواراته',
      ],
    ],
    [
      'سترة السطح',
      ['سترة السطح'],
      [
        'تشققات في سترة السطح',
        'كسور في أعلى سترة السطح',
        'فراغ في وصلات الغطاء المعدني للسترة',
        'عدم تركيب غطاء أعلى السترة',
        'فتحات غير مغلقة في السترة',
        'رطوبة أو تقشر دهان السترة',
        'عدم معالجة التقاء السترة بأرضية السطح',
        'انخفاض ارتفاع سترة السطح',
      ],
    ],
    [
      'جدران السطح',
      ['الجدران'],
      [
        'تشققات في الجدران',
        'بقع واتساخات على الجدران',
        'اختلاف ألوان الدهانات',
        'تقشر وانتفاخ الدهانات',
        'آثار رطوبة وتسربات بالجدران',
        'ثقوب وأضرار في الجدران',
      ],
    ],
    [
      'أرضية السطح والعزل',
      ['الأرضيات'],
      [
        'نقص ترويبة بلاط الأرضيات',
        'فراغات بين بلاط السطح والسترة',
        'ميول عكسية في الأرضيات',
        'تلف مادة فواصل التمدد في السطح',
        'كسر في بلاط الأرضيات',
        'تطبيل في بلاط الأرضيات',
        'نقص الوزرة أو انفصالها',
        'تلف أو عدم اكتمال العزل المائي',
      ],
    ],
    [
      'تصريف الأمطار',
      ['الصفايات'],
      [
        'عدم استكمال أغطية الصفايات',
        'أتربة ومخلفات داخل الصفايات',
        'منسوب فتحة تصريف الأمطار غير مناسب',
        'فراغ حول فتحة تصريف الأمطار',
        'انسداد الصفايات',
        'ماسورة تصريف الأمطار غير مكتملة',
      ],
    ],
    [
      'المواسير والتهوية',
      ['مواسير السطح والتهوية', 'شبكة المياه والتغذية'],
      [
        'مواسير مفتوحة في السطح',
        'انخفاض ارتفاع ماسورة التهوية',
        'فتحات مراوح الشفط دون أغطية',
        'عدم عزل محيط المواسير النافذة',
        'عدم تثبيت مواسير المياه',
        'عدم عزل مواسير المياه',
        'تسربات في تمديدات المياه',
      ],
    ],
    [
      'الخزان العلوي ومضخته',
      ['الخزانات', 'المضخات'],
      [
        'عدم تركيب أو إحكام غطاء الخزان العلوي',
        'كسور في قاعدة الخزان العلوي',
        'عدم رفع الخزان العلوي عن سطح الأرضية',
        'تسرب من الخزان العلوي أو وصلاته',
        'عدم عمل عوامة الخزان',
        'عدم ثبات المضخة على القاعدة',
        'أسلاك مضخة مكشوفة دون مواسير حماية',
      ],
    ],
    [
      'التكييف الخارجي',
      ['التكييف'],
      [
        'عدم تثبيت وحدة التكييف الخارجية',
        'عدم وجود قواعد لوحدات التكييف الخارجية',
        'تلف عزل مواسير التكييف أو انكشافه',
        'تصريف مياه التكييف غير موصول',
        'قاطع التكييف الخارجي غير محمي',
      ],
    ],
    [
      'كهرباء السطح',
      [...PLUG_ITEMS, 'الإنارة'],
      [
        'أسلاك كهربائية مكشوفة',
        'مواسير كهربائية مفتوحة',
        'تمديدات كهربائية دون مواسير',
        'مقبس أو مفتاح غير محمي من المياه',
        'عدم تركيب المقبس أو المفتاح في العلبة الكهربائية',
        'عدم عمل وحدة الإنارة',
      ],
    ],
    [
      'المظلة والسلم',
      ['مظلة السطح وسلمه'],
      [
        'انفصال جزء من مظلة السطح',
        'السلم المعدني غير مثبت أو غير آمن',
        'عدم توفر وصول آمن إلى السطح العلوي',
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
export function sameMeaning(a: string, b: string, share = 0.75): boolean {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  const both = [...x].filter((w) => y.has(w)).length;
  return both >= 2 && both / Math.min(x.size, y.size) >= share;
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
  const first = plan.map(([, , titles]) => titles.flatMap((t) => byTitle.get(normalizeArabicSearch(t)) || []));
  const placed = new Set(first.flat().map((n) => n.finding.title));

  const steps = plan.map(([label, components], i): GuideStep => {
    const notes = [...first[i]];
    const more: GuideNote[] = [];
    for (const n of all) {
      if (!components.includes(n.component) || placed.has(n.finding.title)) continue;
      if (!onThisFixture(label, n.finding) || (kind && !fits(n.component, n.finding, kind))) continue;
      if (n.finding.fromProject) {
        // A project's file often words a usual note its own way
        if (all.some((x) => !x.finding.fromProject && sameMeaning(x.finding.title, n.finding.title, 0.5))) continue;
      } else if ([...notes, ...more].some((x) => sameMeaning(x.finding.title, n.finding.title))) continue;
      // The client project's own notes are the reason for this visit: in sight, after the usual ones
      (n.finding.fromProject ? notes : more).push(n);
    }
    return { label, component: components[0], notes, more };
  });
  // An item added to the library later, that no plan knows, gets its own stop where the library puts it
  const known = new Set(Object.values(PLANS).flatMap((p) => p.flatMap(([, c]) => c)));
  const here = new Set(wholeFloor && !outdoor ? [] : getComponentsForSpaceType(library, spaceType));
  for (const c of getAllLibraryComponentNames(library)) {
    if (known.has(c) || !here.has(c)) continue;
    steps.push({ label: c, component: c, notes: all.filter((n) => n.component === c), more: [] });
  }
  return steps.filter((s) => s.notes.length + s.more.length > 0);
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
const key = (reportId: string) => `mudawwin_guide5_${reportId}`;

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
