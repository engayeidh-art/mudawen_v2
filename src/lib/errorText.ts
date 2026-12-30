/** What the user reads for each error the server or the network can return. */
const KNOWN: Array<[RegExp, string]> = [
  [/conflict_retry/, 'تغيّرت بيانات التقرير أثناء الإصدار. حدّث الصفحة وتحقق من حالة التقرير قبل إعادة المحاولة.'],
  [/payment_request_already_processed/, 'سبقت معالجة طلب الدفع هذا. حدّث الصفحة لعرض حالته.'],
  [/verify_code_collision/, 'تعذر إنشاء رمز التحقق. أعد المحاولة.'],
  [/missing_engineer_profile/, 'أكمل بيانات الهوية المهنية قبل إصدار التقرير.'],
  [/report_not_found/, 'التقرير غير موجود. حدّث الصفحة.'],
  [/payload_too_large/, 'حجم البيانات أكبر من المسموح.'],
  [/insufficient permissions|permission-denied/i, 'لا تملك صلاحية تنفيذ هذه العملية. سجّل الدخول من جديد ثم أعد المحاولة.'],
  [/failed to fetch|load failed|networkerror|network request failed|offline|unavailable/i, 'تعذر الاتصال بالخادم. تحقق من الإنترنت ثم أعد المحاولة.'],
];

export const GENERIC_ERROR = 'تعذر تنفيذ العملية. حدّث الصفحة ثم أعد المحاولة.';

/** A clear Arabic message for any error; technical text never reaches the screen. */
export function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const known = KNOWN.find(([re]) => re.test(raw));
  if (known) return known[1];
  // The server already words some errors in Arabic, such as having no credits left
  return /^[\u0600-\u06FF]/.test(raw.trim()) ? raw : GENERIC_ERROR;
}
