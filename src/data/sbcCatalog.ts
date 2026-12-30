import {
  FindingType,
  FollowUpItemStatus,
  PlatformBillingSettings,
  ReportStatus,
  ReportTextDefaults,
  ResolutionStatus,
  SubscriptionPlan,
} from '../types/mudawwin';
import { DEFAULT_FLOOR_ROOMS_V5 } from './notesLibraryV5';

// Default villa floors (5 standard levels, NO basement by default)
export const DEFAULT_FLOOR_ROOMS = DEFAULT_FLOOR_ROOMS_V5;

export const PROPERTY_TYPES = ['فيلا سكنية', 'دوبلكس', 'شقة سكنية', 'دور مستقل', 'عمارة سكنية'];

export const SAUDI_CITIES = ['الرياض', 'جدة', 'الدمام', 'الخبر', 'مكة المكرمة', 'المدينة المنورة', 'أبها', 'بريدة', 'الأحساء', 'الطائف', 'تبوك', 'حائل'];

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

export const DEFAULT_PLANS_SEED: Omit<SubscriptionPlan, 'updatedAt'>[] = [
  {
    id: 'solo_monthly',
    name: 'الباقة الشهرية للمهندس',
    audience: 'للمهندسين الفاحصين المستقلين',
    priceSar: 249,
    billingPeriod: 'monthly',
    creditsIncluded: 12,
    maxMembers: 3,
    features: [
      '12 تقرير فحص سكني شهرياً (صالحة 30 يومًا)',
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
    'يوثق هذا التقرير ملاحظات الفحص الميداني بالصور، ويصنفها حسب الأولوية، مع توصية لمعالجة كل منها.',
  closingNote: 'نوصي بمعالجة الملاحظات الطارئة فورًا، ثم اللازمة، وإعادة الفحص بعد الإصلاح.',
  termsAndScope: [
    'يشمل الفحص العناصر الظاهرة والمتاحة وقت الزيارة، ولا يشمل ما خلف الجدران والأسقف ولا الاختبارات الإتلافية والمخبرية.',
    'تعكس النتائج حالة العقار في تاريخ الزيارة فقط.',
    'التوصيات إرشادية، وتنفيذ الإصلاحات مسؤولية المقاول وفق كود البناء السعودي.',
    'لا يُعد التقرير ضمانًا للعقار ولا شهادة استلام، ولا يغني عن الفحوصات المتخصصة، ولا يتحمل المهندس الفاحص مسؤولية العيوب المخفية أو التي تظهر بعد تاريخ الفحص.',
    'التقرير خاص بالعميل، ولا يحق لغيره الاعتماد عليه دون موافقة المهندس الفاحص.',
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
