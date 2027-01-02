import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import { Check, Lock, Search, ShieldCheck } from 'lucide-react';
import { hasAppleSignIn, isIosApp } from '../lib/nativeApp';
import { signIn, type SignInProvider } from '../lib/signIn';
import { completeEngineerOnboarding } from '../lib/mudawwinService';
import { TRIAL } from '../lib/planRules';
import { useCatalog } from '../lib/subscription';
import { SAMPLE_IMAGES } from '../data/sbcCatalog';
import { UserProfile, Workspace } from '../types/mudawwin';
import { PWAInstallButton } from './PWAControls';
import { SiteFooter } from './SiteFooter';

interface AuthScreenProps {
  onOpenVerify: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onOpenVerify }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSignIn = async (provider: SignInProvider) => {
    setError('');
    setLoading(true);
    try {
      await signIn(provider);
    } catch (err) {
      console.error('Sign-in failed', err);
      setError(
        isIosApp
          ? 'تعذر تسجيل الدخول. تأكد من اتصال الجوال بالإنترنت وحاول مرة أخرى.'
          : 'تعذر تسجيل الدخول بحساب Google. تأكد من السماح بالنوافذ المنبثقة وحاول مجدداً.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col">
      <header className="w-full max-w-[1360px] mx-auto px-6 md:px-10 h-16 flex items-center justify-between gap-8 border-b border-[#E2E8F0]">
        <div className="text-lg font-display font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0">
          مدوّن — المكتب
        </div>
        <nav className="hidden md:flex items-center gap-6 text-sm text-[#475569]">
          <button
            type="button"
            onClick={onOpenVerify}
            className="hover:text-[#0F172A] transition-colors whitespace-nowrap shrink-0"
          >
            التحقق من صحة تقرير
          </button>
          <PWAInstallButton compact />
        </nav>
        {!isIosApp && (
          <button
            type="button"
            onClick={() => void handleSignIn('google')}
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {loading ? 'جاري الدخول...' : 'دخول المهندسين'}
          </button>
        )}
      </header>

      <main className="flex-1 w-full max-w-[1360px] mx-auto px-6 md:px-10 py-10 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
        <div className="lg:col-span-5 flex flex-col justify-center">
          <p className="text-xs font-medium text-[#0F5C4D] mb-3">
            منصة فحص المباني السكنية في المملكة العربية السعودية
          </p>
          <h1 className="text-3xl md:text-4xl font-display font-bold text-[#0F172A] leading-[1.3] mb-5">
            منصة ميدانية ومكتبية لإعداد تقارير فحص المباني السكنية
          </h1>
          <p className="text-[15px] text-[#475569] leading-relaxed mb-8">
            حوّل جولة الفحص الميدانية غرفةً بغرفة إلى تقرير هندسي منظّم بالصور المؤشّرة، وبوابة عميل تفاعلية برمز تحقق QR — مع عمل كامل بدون إنترنت ومزامنة سحابية تلقائية.
          </p>

          <div className="space-y-3 mb-8 text-sm text-[#334155]">
            <div className="flex items-start gap-3">
              <Check className="w-4 h-4 text-[#0F5C4D] mt-1 shrink-0" />
              <span>تجميع ثنائي مرن: استعرض الملاحظات حسب الدور والغرفة أو الأقسام الأربعة بضغطة واحدة.</span>
            </div>
            <div className="flex items-start gap-3">
              <Check className="w-4 h-4 text-[#0F5C4D] mt-1 shrink-0" />
              <span>محرر تأشير غير متلف على الصور، مع رفع خلفي تلقائي للسحابة.</span>
            </div>
            {!isIosApp && (
              <div className="flex items-start gap-3">
                <Check className="w-4 h-4 text-[#0F5C4D] mt-1 shrink-0" />
                <span>خصم رصيد لمرة واحدة عند أول إصدار، وتعديل التقرير وإعادة إصداره مجانًا.</span>
              </div>
            )}
          </div>

          {error && (
            <div className="mb-4 p-3.5 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/20 text-xs text-[#DC2626]">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleSignIn('google')}
              disabled={loading}
              className="flex items-center justify-center gap-3 px-6 py-3 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{loading ? 'جاري التحقق من الحساب...' : 'تسجيل الدخول بحساب Google'}</span>
            </button>
            {hasAppleSignIn && (
              <button
                type="button"
                onClick={() => void handleSignIn('apple')}
                disabled={loading}
                className="flex items-center justify-center gap-3 px-6 py-3 rounded-xl bg-black text-white text-sm font-medium whitespace-nowrap disabled:opacity-60"
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor" aria-hidden="true">
                  <path d="M16.37 12.9c.02 2.6 2.28 3.47 2.3 3.48-.02.06-.36 1.23-1.19 2.44-.72 1.05-1.46 2.09-2.63 2.11-1.15.02-1.52-.68-2.84-.68-1.31 0-1.73.66-2.82.7-1.13.04-1.99-1.13-2.71-2.18-1.48-2.14-2.61-6.04-1.09-8.68a4.2 4.2 0 0 1 3.55-2.15c1.11-.02 2.16.75 2.84.75.68 0 1.95-.92 3.29-.79.56.02 2.13.23 3.14 1.7-.08.05-1.87 1.1-1.84 3.3M14.21 6.5c.6-.73 1-1.74.89-2.75-.86.03-1.91.58-2.53 1.3-.55.64-1.04 1.67-.91 2.66.96.07 1.95-.49 2.55-1.21" />
                </svg>
                <span>تسجيل الدخول بحساب Apple</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenVerify}
              className="flex items-center justify-center gap-2 px-5 py-3 rounded-xl border border-[#CBD5E1] bg-white text-[#0F172A] text-sm font-medium hover:bg-[#F1F4F6] transition-colors whitespace-nowrap"
            >
              <Search className="w-4 h-4 text-[#475569]" />
              <span>التحقق من تقرير عميل</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-7 flex flex-col">
          <div className="relative flex-1 min-h-[380px] rounded-2xl overflow-hidden border border-[#E2E8F0] bg-[#E2E8F0]">
            <img
              src={SAMPLE_IMAGES.villaHero}
              alt="فيلا سكنية سعودية حديثة"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0F172A]/85 via-[#0F172A]/45 to-transparent p-6 md:p-8 text-white">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/80 mb-1.5">
                <span>الهيكل الإنشائي</span>
                <span aria-hidden="true">·</span>
                <span>الكهرباء والسباكة والتكييف</span>
                <span aria-hidden="true">·</span>
                <span>العزل والواجهات</span>
                <span aria-hidden="true">·</span>
                <span>كود البناء السعودي SBC</span>
              </div>
              <p className="text-base md:text-lg font-display font-semibold">
                مصمم على إيقاع عمل المهندس السعودي في الموقع والمكتب
              </p>
            </div>
          </div>
        </div>
      </main>
      <SiteFooter maxWidthClass="max-w-[1360px]" />
    </div>
  );
};

interface OnboardingScreenProps {
  user: User;
  onComplete: (profile: UserProfile, workspace: Workspace) => void;
}

export const OnboardingScreen: React.FC<OnboardingScreenProps> = ({ user, onComplete }) => {
  const catalog = useCatalog();
  const [fullName, setFullName] = useState(user.displayName || '');
  const [sceNumber, setSceNumber] = useState('');
  const [phone, setPhone] = useState('05');
  const [specialty, setSpecialty] = useState('هندسة مدنية — فحص مباني سكنية');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (fullName.trim().length < 2) {
      setError('يرجى إدخال الاسم الكامل للمهندس كما يظهر في التقارير.');
      return;
    }
    if (sceNumber.trim().length < 3) {
      setError('يرجى إدخال رقم عضوية الهيئة السعودية للمهندسين بشكل صحيح.');
      return;
    }
    if (phone.trim().length < 9) {
      setError('يرجى إدخال رقم الجوال السعودي بشكل صحيح.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await completeEngineerOnboarding({
        uid: user.uid,
        email: user.email || '',
        fullName,
        sceNumber,
        phone,
        specialty,
      });
      onComplete(result.profile, result.workspace);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ بيانات الهوية المهنية.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col">
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-2xl bg-white border border-[#E2E8F0] rounded-2xl p-8 md:p-10">
        <div className="mb-7">
          <p className="text-xs font-medium text-[#0F5C4D] mb-2">إعداد بيانات المهندس لمرة واحدة</p>
          <h1 className="text-2xl font-display font-bold text-[#0F172A] mb-2">
            إعداد بيانات المهندس
          </h1>
          <p className="text-sm text-[#475569] leading-relaxed">
            تظهر هذه البيانات تلقائياً على جميع تقاريرك الصادرة وصفحة التحقق للعملاء.
          </p>
        </div>

        <div className="mb-6 p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-start gap-3">
          <Lock className="w-4 h-4 text-[#0F5C4D] mt-0.5 shrink-0" />
          <p className="text-xs text-[#334155] leading-relaxed">
            <strong>ملاحظة مهمة:</strong> بعد حفظ البيانات، يتم إقفال <strong>الاسم الكامل، رقم العضوية، ورقم الجوال</strong> تلقائياً ولا يمكن تعديلها لاحقاً إلا بطلب عبر إدارة المنصة للحفاظ على ثبات بيانات المهندس في التقارير الصادرة.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                الاسم الكامل للمهندس *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="مثال: عايض بن محمد القحطاني"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                رقم عضوية الهيئة السعودية للمهندسين (SCE) *
              </label>
              <input
                type="text"
                required
                dir="ltr"
                value={sceNumber}
                onChange={(e) => setSceNumber(e.target.value)}
                placeholder="e.g. 412890"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono tabular-nums text-left focus:outline-none focus:border-[#0F5C4D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                رقم الجوال المهني *
              </label>
              <input
                type="tel"
                required
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="05XXXXXXXX"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono tabular-nums text-left focus:outline-none focus:border-[#0F5C4D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#334155] mb-1.5">
                التخصص الهندسي
              </label>
              <input
                type="text"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
              />
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/20 text-xs text-[#DC2626]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between pt-3">
            <span className="text-xs text-[#475569]">
              {catalog.live ? (
                `كل مهندس جديد يبدأ بشهر «محترف» مجاني فيه ${TRIAL.reports} تقارير`
              ) : (
                <>
                  يحصل حسابك الجديد تلقائياً على <strong className="font-mono tabular-nums text-[#0F172A]">2</strong> رصيد تقارير تجريبي
                </>
              )}
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {submitting ? 'جاري الحفظ...' : 'حفظ البيانات وبدء العمل'}
            </button>
          </div>
        </form>
        </div>
      </div>
      <SiteFooter maxWidthClass="max-w-2xl" />
    </div>
  );
};
