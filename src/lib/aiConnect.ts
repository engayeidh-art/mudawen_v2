// «ربط الذكاء الاصطناعي»: the app's side of worker/aiAuth.js.
import { callWorkerApi } from './db';

export interface AiConnection {
  id: string;
  name: string;
  canWrite: boolean;
  createdAt: number;
  lastUsedAt: number;
}

export interface AiChange {
  id: string;
  name: string;
  reportId: string;
  reportTitle: string;
  summary: string;
  at: number;
  undone: boolean;
}

export const loadAiConnections = () =>
  callWorkerApi<{ url: string; connections: AiConnection[]; changes: AiChange[] }>('/api/ai/connections', {});

export const disconnectAi = (id: string) => callWorkerApi('/api/ai/disconnect', { id });

export const undoAiChange = (id: string) => callWorkerApi<{ summary: string }>('/api/ai/undo', { id });

const MESSAGES: Record<string, string> = {
  unknown_client: 'طلب الربط غير صحيح أو من برنامج غير مدعوم. ابدأ الربط من جديد من برنامج الذكاء الاصطناعي.',
  sign_in: 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى.',
  email_not_verified: 'بريد هذا الحساب غير موثّق.',
  no_profile: 'لا يوجد حساب مهندس بهذا البريد في مدوّن. أكمل التسجيل في التطبيق أولاً، ثم أعد الربط.',
  too_many: 'بلغت الحد الأعلى للبرامج المرتبطة. ألغِ ربط برنامج من الإعدادات ثم أعد المحاولة.',
  not_enabled: 'ربط الذكاء الاصطناعي غير مفعّل بعد.',
};

/** What to tell the engineer; the server's own Arabic text is shown as it is. */
export function aiErrorText(err: unknown): string {
  const m = err instanceof Error ? err.message : '';
  return MESSAGES[m] || (/[\u0600-\u06FF]/.test(m) ? m : 'تعذر الاتصال. تحقق من الشبكة وأعد المحاولة.');
}

export const isAiNotEnabled = (err: unknown) => err instanceof Error && err.message === 'not_enabled';
