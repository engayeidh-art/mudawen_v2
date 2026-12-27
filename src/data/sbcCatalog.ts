import {
  ActionType,
  DefectSeverity,
  FindingType,
  FollowUpItemStatus,
  InspectionCategoryId,
  PhrasebookTemplate,
  PlatformBillingSettings,
  ReportStatus,
  ReportTextDefaults,
  ResolutionStatus,
  SectionName,
  SubscriptionPlan,
} from '../types/mudawwin';
import {
  ACTION_TYPE_META,
  DEFAULT_FLOOR_ROOMS_V5,
  DEFAULT_NOTES_LIBRARY_V5,
  SECTIONS,
  SECTION_META,
  flattenLibraryToTemplates,
  normalizeSection,
} from './notesLibraryV5';

export interface SectionDescriptor {
  id: SectionName;
  code: string;
  name: string;
  shortName: string;
  shortcut: string;
}

// The 4 canonical engineering sections
export const INSPECTION_CATEGORIES: SectionDescriptor[] = [
  { id: 'إنشاء', code: 'STR', name: 'إنشاء', shortName: 'إنشاء', shortcut: '1' },
  { id: 'تشطيبات', code: 'ARC', name: 'تشطيبات', shortName: 'تشطيبات', shortcut: '2' },
  { id: 'كهرباء', code: 'ELC', name: 'كهرباء', shortName: 'كهرباء', shortcut: '3' },
  { id: 'سباكة', code: 'MEP', name: 'سباكة', shortName: 'سباكة', shortcut: '4' },
];

// Supports looking up canonical 4 sections, previous 4-section labels, AND legacy 7-axis keys seamlessly
export const CATEGORY_MAP: Record<InspectionCategoryId, SectionDescriptor> = {
  إنشاء: INSPECTION_CATEGORIES[0],
  تشطيبات: INSPECTION_CATEGORIES[1],
  كهرباء: INSPECTION_CATEGORIES[2],
  سباكة: INSPECTION_CATEGORIES[3],
  'الإنشاء والعزل': INSPECTION_CATEGORIES[0],
  'معماري / تشطيبات': INSPECTION_CATEGORIES[1],
  'الكهرباء والسلامة': INSPECTION_CATEGORIES[2],
  'السباكة والتكييف': INSPECTION_CATEGORIES[3],
  // Legacy 7-axis automatic mapping
  structural: INSPECTION_CATEGORIES[0],
  envelope: INSPECTION_CATEGORIES[0],
  finishes: INSPECTION_CATEGORIES[1],
  stairs_roof: INSPECTION_CATEGORIES[1],
  electrical: INSPECTION_CATEGORIES[2],
  plumbing: INSPECTION_CATEGORIES[3],
  hvac: INSPECTION_CATEGORIES[3],
};

export function getSectionDescriptor(categoryOrSection?: string): SectionDescriptor {
  const sec = normalizeSection(categoryOrSection);
  return CATEGORY_MAP[sec] || INSPECTION_CATEGORIES[1];
}

// Default villa floors (5 standard levels, NO basement by default)
export const DEFAULT_FLOOR_ROOMS = DEFAULT_FLOOR_ROOMS_V5;

export const PROPERTY_TYPES = ['فيلا سكنية', 'دوبلكس', 'شقة سكنية', 'دور مستقل', 'عمارة سكنية'];

export const SAUDI_CITIES = ['الرياض', 'جدة', 'الدمام', 'الخبر', 'مكة المكرمة', 'المدينة المنورة', 'أبها', 'بريدة', 'الأحساء', 'الطائف', 'تبوك', 'حائل'];

// Mapped to the 3 Action Types (طارئ / لازم / تكميلي) so any legacy reference to SEVERITY_META shows updated labels & colors
export const SEVERITY_META: Record<
  DefectSeverity,
  { label: ActionType; textClass: string; borderClass: string; bgClass: string; hex: string }
> = {
  critical: {
    label: 'طارئ',
    textClass: ACTION_TYPE_META['طارئ'].textClass,
    borderClass: ACTION_TYPE_META['طارئ'].borderClass,
    bgClass: ACTION_TYPE_META['طارئ'].bgClass,
    hex: ACTION_TYPE_META['طارئ'].hex,
  },
  medium: {
    label: 'لازم',
    textClass: ACTION_TYPE_META['لازم'].textClass,
    borderClass: ACTION_TYPE_META['لازم'].borderClass,
    bgClass: ACTION_TYPE_META['لازم'].bgClass,
    hex: ACTION_TYPE_META['لازم'].hex,
  },
  note: {
    label: 'تكميلي',
    textClass: ACTION_TYPE_META['تكميلي'].textClass,
    borderClass: ACTION_TYPE_META['تكميلي'].borderClass,
    bgClass: ACTION_TYPE_META['تكميلي'].bgClass,
    hex: ACTION_TYPE_META['تكميلي'].hex,
  },
};

export const RESOLUTION_META: Record<ResolutionStatus, { label: string; textClass: string }> = {
  open: { label: 'مفتوح', textClass: 'text-[#DC2626]' },
  partial: { label: 'إصلاح جزئي', textClass: 'text-[#EA580C]' },
  resolved: { label: 'تم الإصلاح', textClass: 'text-[#16A34A]' },
  rejected: { label: 'معالجة غير مطابقة', textClass: 'text-[#991B1B]' },
};

export const REPORT_STATUS_META: Record<ReportStatus, { label: string; textClass: string }> = {
  draft: { label: 'لم يصدر', textClass: 'text-[#475569]' },
  in_review: { label: 'لم يصدر', textClass: 'text-[#475569]' },
  changes_requested: { label: 'لم يصدر', textClass: 'text-[#475569]' },
  approved: { label: 'لم يصدر', textClass: 'text-[#475569]' },
  published: { label: 'صادر للعميل', textClass: 'text-[#16A34A]' },
};

// Default built-in phrasebook flattened from v5 notes library
export const BUILTIN_SBC_PHRASEBOOK: PhrasebookTemplate[] = flattenLibraryToTemplates(DEFAULT_NOTES_LIBRARY_V5);

export { SECTIONS, SECTION_META };

export const DEFAULT_PLANS_SEED: Omit<SubscriptionPlan, 'updatedAt'>[] = [
  {
    id: 'solo_monthly',
    name: 'الباقة الشهرية للمهندس',
    audience: 'للمهندسين الفاحصين المستقلين',
    priceSar: 249,
    billingPeriod: 'monthly',
    creditsIncluded: 12,
    maxMembers: 1,
    features: [
      '12 تقرير فحص سكني شهرياً',
      'إعادة إصدار غير محدودة للتقرير بعد التعديل (0 رصيد)',
      'محرر تأشير هندسي غير متلف على الصور',
      'بوابة عميل تفاعلية + رمز تحقق QR',
      'حزمة تصدير منظمة لمنصات الفحص',
      'مزامنة سحابية للصور وعمل كامل بدون إنترنت',
    ],
    active: true,
    sortOrder: 1,
  },
  {
    id: 'pack_10',
    name: 'حزمة 10 تقارير إضافية',
    audience: 'شحن رصيد مرن بدون التزام شهري',
    priceSar: 190,
    billingPeriod: 'pack',
    creditsIncluded: 10,
    maxMembers: 1,
    features: [
      '10 تقارير فحص تضاف فوراً لرصيدك',
      'الرصيد لا تنتهي صلاحيته',
      'شامل بوابة العميل ورمز التحقق وحزمة التصدير',
    ],
    active: true,
    sortOrder: 2,
  },
];

export const DEFAULT_BILLING_SETTINGS: Omit<PlatformBillingSettings, 'updatedAt'> = {
  bankName: 'مصرف الراجحي',
  accountHolder: 'مؤسسة مدوّن لتقنية المعلومات الهندسية',
  iban: 'SA0380000000608010167519',
  accountNumber: '608010167519',
  transferInstructions: 'يرجى إجراء الحوالة البنكية بالمبلغ النهائي وإدخال رقم المرجع واسم المحوّل أدناه. يتم تأكيد الحوالة وتفعيل الرصيد تلقائياً من إدارة المنصة.',
  onlineGatewayEnabled: false,
};

export const DEFAULT_REPORT_TEXT_DEFAULTS: ReportTextDefaults = {
  defaultTitle: 'تقرير فحص فني شامل',
  introduction:
    'أُعد هذا التقرير بناءً على فحص ميداني للأجزاء الظاهرة من العقار، مع استخدام أجهزة القياس عند الحاجة. ويوثق الملاحظات بالصور، ويصنفها حسب الأولوية، ويقدم توصية لمعالجة كل منها.',
  closingNote:
    'يعكس هذا التقرير ما تمت معاينته في تاريخ الفحص. نوصي بمعالجة الملاحظات الطارئة فورًا، ثم اللازمة، وإعادة الفحص بعد الإصلاح للتأكد من سلامة التنفيذ.',
  termsAndScope: [
    'يقتصر هذا التقرير على العناصر الظاهرة والمتاحة وقت الزيارة الميدانية، ولا يشمل الفحوصات الإتلافية أو الاختبارات المخبرية للتربة أو الخرسانة أو التمديدات المخفية خلف الجدران والأسقف ما لم يُذكر خلاف ذلك صراحة.',
    'تُعد التوصيات الواردة في التقرير مرشداً فنياً للمعالجة، ويتحمل المقاول المنفذ مسؤولية تنفيذ الإصلاحات وفق الأصول الفنية واشتراطات كود البناء السعودي.',
    'البيانات والصور الموثقة في هذا التقرير تعكس الحالة الفعلية للعقار في تاريخ الزيارة الميدانية فقط، ويحق للعميل التحقق من صحة وسلامة التقرير عبر رمز الاستجابة السريعة (QR) المرفق.',
    'لا يُعد التقرير ضمانًا للعقار ولا شهادة استلام، ولا يغني عن الفحوصات المتخصصة، ولا يتحمل المهندس الفاحص مسؤولية العيوب المخفية أو التي تظهر بعد تاريخ الفحص.',
    'التقرير خاص بالعميل، ولا يحق لطرف ثالث الاعتماد عليه دون موافقة المهندس الفاحص.',
    'تُقدم ملاحظات العميل على التقرير خلال 7 أيام من استلامه.',
  ].join('\n'),
};

export function getFollowUpStatusLabel(findingType: FindingType | undefined, status: FollowUpItemStatus): string {
  if (status === 'partial') return 'تمت جزئياً';
  const ft = findingType || 'عيب';
  if (ft === 'خلل') {
    return status === 'done' ? 'تم الإصلاح' : 'لم يتم الإصلاح';
  }
  if (ft === 'نقص') {
    return status === 'done' ? 'تم التركيب' : 'لم يتم التركيب';
  }
  return status === 'done' ? 'تمت المعالجة' : 'لم تتم المعالجة';
}

export const SAMPLE_IMAGES = {
  villaHero: '/src/assets/images/saudi_villa_atelier_1797003027789.jpg',
  crackBefore: '/src/assets/images/defect_wall_crack_1797003029460.jpg',
  moistureBefore: '/src/assets/images/defect_moisture_ceiling_1797003030497.jpg',
  repairedAfter: '/src/assets/images/repaired_wall_clean_1797003031504.jpg',
};
