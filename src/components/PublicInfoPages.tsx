import React, { useEffect, useMemo, useState } from 'react';
import { collection, db, getDocs, limit, query } from '../lib/db';
import {
  ArrowRight,
  Check,
  Copy,
  FileText,
  Mail,
  RefreshCw,
  ShieldCheck,
  Tag,
} from 'lucide-react';
import { PromoOffer, SubscriptionPlan } from '../types/mudawwin';
import { CONTACT_EMAIL, SELLING_PAGES, SiteFooter } from './SiteFooter';

export type PublicInfoPageId = 'pricing' | 'terms' | 'refund' | 'privacy' | 'contact';

interface PublicInfoPagesProps {
  page: PublicInfoPageId;
  plans?: SubscriptionPlan[];
  offers?: PromoOffer[];
  isAuthenticated?: boolean;
  onBack: () => void;
  onNavigatePage: (page: PublicInfoPageId) => void;
}

const PUBLIC_NAV_ITEMS: { id: PublicInfoPageId; label: string }[] = [
  { id: 'pricing', label: 'الأسعار' },
  { id: 'terms', label: 'الشروط والأحكام' },
  { id: 'refund', label: 'سياسة الاسترجاع' },
  { id: 'privacy', label: 'سياسة الخصوصية' },
  { id: 'contact', label: 'تواصل معنا' },
].filter((i) => !SELLING_PAGES.includes(i.id)) as { id: PublicInfoPageId; label: string }[];

export const PublicInfoPages: React.FC<PublicInfoPagesProps> = ({
  page,
  plans: propPlans = [],
  offers: propOffers = [],
  isAuthenticated = false,
  onBack,
  onNavigatePage,
}) => {
  const [fetchedPlans, setFetchedPlans] = useState<SubscriptionPlan[]>([]);
  const [fetchedOffers, setFetchedOffers] = useState<PromoOffer[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);

  // Read live plans & offers directly from Firestore collections
  useEffect(() => {
    if (page !== 'pricing') return;
    if (propPlans.length > 0 && propOffers.length > 0) return;

    let active = true;
    setLoadingCatalog(true);
    Promise.all([
      getDocs(query(collection(db, 'plans'), limit(30))),
      getDocs(query(collection(db, 'offers'), limit(50))),
    ])
      .then(([plansSnap, offersSnap]) => {
        if (!active) return;
        setFetchedPlans(
          plansSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPlan, 'id'>) }))
        );
        setFetchedOffers(
          offersSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PromoOffer, 'id'>) }))
        );
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingCatalog(false);
      });

    return () => {
      active = false;
    };
  }, [page, propPlans.length, propOffers.length]);

  const activePlans = useMemo(() => {
    const source = propPlans.length > 0 ? propPlans : fetchedPlans;
    return [...source]
      .filter((p) => p.active !== false)
      .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
  }, [propPlans, fetchedPlans]);

  const activeOffers = useMemo(() => {
    const source = propOffers.length > 0 ? propOffers : fetchedOffers;
    const today = new Date().toISOString().slice(0, 10);
    return source.filter((o) => {
      if (o.active === false) return false;
      if (o.expiresAt && o.expiresAt < today) return false;
      if (o.maxUses > 0 && o.usedCount >= o.maxUses) return false;
      return true;
    });
  }, [propOffers, fetchedOffers]);

  const handleCopyEmail = () => {
    navigator.clipboard?.writeText(CONTACT_EMAIL).catch(() => {});
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2200);
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#0F172A] flex flex-col">
      {/* Clean Public Header */}
      <header className="w-full bg-white border-b border-[#E2E8F0] sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-5 md:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#CBD5E1] text-xs font-medium text-[#334155] hover:bg-[#F1F4F6] hover:text-[#0F172A] transition-colors shrink-0"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>{isAuthenticated ? 'العودة للتطبيق' : 'الرئيسية'}</span>
            </button>
            <span className="text-base font-display font-bold tracking-tight text-[#0F172A] truncate">
              مدوّن
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-1 text-xs">
            {PUBLIC_NAV_ITEMS.map((item) => {
              const isCurrent = item.id === page;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigatePage(item.id)}
                  className={`px-3 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    isCurrent
                      ? 'bg-[#0F5C4D] text-white'
                      : 'text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F4F6]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Mobile Quick Nav Row */}
        <div className="md:hidden border-t border-[#E2E8F0] px-4 py-2 flex items-center gap-1.5 overflow-x-auto">
          {PUBLIC_NAV_ITEMS.map((item) => {
            const isCurrent = item.id === page;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigatePage(item.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  isCurrent
                    ? 'bg-[#0F5C4D] text-white'
                    : 'bg-[#F8F9FA] text-[#475569] border border-[#E2E8F0]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-5 md:px-8 py-8 md:py-12">
        {page === 'pricing' && (
          <div className="space-y-8">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-semibold text-[#0F5C4D]">الباقات والحزم</p>
              <h1 className="text-2xl md:text-3xl font-display font-bold text-[#0F172A]">
                أسعار واضحة لرصيد تقارير فحص المباني
              </h1>
              <p className="text-sm text-[#475569] leading-relaxed">
                يحصل كل حساب مهندس جديد على رصيدين تجريبيين مجانيين. يُخصم رصيد واحد عند أول إصدار للتقرير فقط، وتبقى إعادة الإصدار بعد التعديل أو زيارات المتابعة مجانية بالكامل.
              </p>
            </div>

            {loadingCatalog && activePlans.length === 0 ? (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center text-sm text-[#64748B]">
                جاري تحميل الباقات والحزم...
              </div>
            ) : activePlans.length === 0 ? (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-10 text-center text-sm text-[#64748B]">
                لا توجد باقات متاحة حالياً.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {activePlans.map((plan) => (
                  <div
                    key={plan.id}
                    className="bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col justify-between gap-5"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h2 className="text-lg font-display font-bold text-[#0F172A]">
                            {plan.name}
                          </h2>
                          {plan.audience && (
                            <p className="text-xs text-[#64748B] mt-0.5">{plan.audience}</p>
                          )}
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-[#ECFDF5] text-[#0F5C4D] text-[11px] font-semibold whitespace-nowrap">
                          {plan.billingPeriod === 'monthly' ? 'اشتراك شهري' : 'حزمة رصيد'}
                        </span>
                      </div>

                      <div className="flex items-baseline gap-1.5 pt-1">
                        <span className="text-3xl font-mono font-bold tabular-nums text-[#0F172A]">
                          {plan.priceSar}
                        </span>
                        <span className="text-xs font-medium text-[#475569]">
                          ريال سعودي {plan.billingPeriod === 'monthly' ? '/ شهرياً' : '/ دفعة واحدة'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#334155] pt-2 border-t border-[#E2E8F0]">
                        <span>
                          الرصيد المشمول:{' '}
                          <strong className="font-mono text-[#0F5C4D]">{plan.creditsIncluded}</strong> تقرير
                        </span>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                        <span>
                          الأعضاء:{' '}
                          <strong className="font-mono">{plan.maxMembers}</strong>
                        </span>
                      </div>

                      {plan.features && plan.features.length > 0 && (
                        <ul className="space-y-2 pt-2 text-xs text-[#334155]">
                          {plan.features.map((feat, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <Check className="w-4 h-4 text-[#0F5C4D] shrink-0 mt-0.5" />
                              <span className="leading-relaxed">{feat}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={onBack}
                      className="w-full py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold hover:bg-[#0B463B] transition-colors"
                    >
                      {isAuthenticated ? 'الانتقال للاشتراك والشحن' : 'ابدأ الآن بتسجيل الدخول'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Active Promo Offers from offers collection (when available) */}
            {activeOffers.length > 0 && (
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
                <div className="flex items-center gap-2 text-sm font-display font-bold text-[#0F172A]">
                  <Tag className="w-4 h-4 text-[#0F5C4D]" />
                  <span>العروض المتاحة حالياً</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeOffers.map((offer) => (
                    <div
                      key={offer.id}
                      className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3"
                    >
                      <div className="space-y-0.5">
                        <div className="text-xs font-bold text-[#0F172A]">{offer.title}</div>
                        <div className="text-[11px] text-[#475569]">
                          {offer.discountType === 'percent'
                            ? `خصم ${offer.value}%`
                            : offer.discountType === 'fixed'
                              ? `خصم ${offer.value} ريال`
                              : `+${offer.value} تقرير مجاني إضافي`}
                          {offer.expiresAt ? ` · ساري حتى ${offer.expiresAt}` : ''}
                        </div>
                      </div>
                      <span
                        dir="ltr"
                        className="px-2.5 py-1 rounded-lg bg-[#0F5C4D]/10 text-[#0F5C4D] font-mono text-xs font-bold shrink-0"
                      >
                        {offer.code}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="p-4 rounded-xl bg-white border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3 text-xs text-[#475569]">
              <span>تخضع جميع المشتريات لسياسة الاسترجاع الواضحة خلال 7 أيام للرصيد غير المستخدم.</span>
              <button
                type="button"
                onClick={() => onNavigatePage('refund')}
                className="font-semibold text-[#0F5C4D] hover:underline"
              >
                اطّلع على سياسة الاسترجاع
              </button>
            </div>
          </div>
        )}

        {page === 'terms' && (
          <article className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-10 space-y-6 max-w-3xl mx-auto">
            <div className="space-y-2 pb-4 border-b border-[#E2E8F0]">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F5C4D]">
                <FileText className="w-4 h-4" />
                <span>اتفاقية الاستخدام</span>
              </div>
              <h1 className="text-2xl font-display font-bold text-[#0F172A]">الشروط والأحكام</h1>
              <p className="text-xs text-[#64748B]">
                باستخدامك منصة «مدوّن» فإنك توافق على الشروط والأحكام الموضحة أدناه.
              </p>
            </div>

            <section className="space-y-2">
              <h2 className="text-base font-display font-bold text-[#0F172A]">1. وصف الخدمة</h2>
              <p className="text-sm text-[#334155] leading-relaxed">
                «مدوّن» منصة سحابية وميدانية تساعد المهندسين المختصين على توثيق جولات فحص المباني السكنية، وإرفاق الصور والتأشيرات، وتنظيم الملاحظات وإخراج تقارير فحص PDF وبوابة عرض وتحقق للعميل عبر رمز تحقق (QR).
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-display font-bold text-[#0F172A]">2. الحساب والهوية المهنية</h2>
              <ul className="list-disc pr-5 space-y-1.5 text-sm text-[#334155] leading-relaxed">
                <li>يتم التسجيل عبر حساب Google الخاص بالمستخدم، ويلتزم المهندس بإدخال بيانات صحيحة ومطابقة لهويته المهنية (الاسم الكامل، رقم عضوية الهيئة السعودية للمهندسين، ورقم الجوال).</li>
                <li>تُقفل بيانات الهوية المهنية بعد الإعداد الأول لضمان ثبات ومصداقية التقارير الصادرة، ولا تُعدّل إلا عبر طلب مراجعة من إدارة المنصة.</li>
                <li>يتحمل صاحب الحساب كامل المسؤولية عن الحفاظ على سرية الدخول وجميع الأنشطة التي تتم من خلال حسابه.</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-display font-bold text-[#0F172A]">3. الرصيد والتقارير</h2>
              <ul className="list-disc pr-5 space-y-1.5 text-sm text-[#334155] leading-relaxed">
                <li>يعتمد إصدار التقارير على نظام الرصيد؛ حيث يُخصم رصيد واحد فقط عند أول إصدار للتقرير للعميل وتوليد رمز التحقق.</li>
                <li>بعد أول إصدار، تُقفل بيانات العقار والعميل الأساسية في التقرير، وتبقى إعادة الإصدار بعد التعديل أو إضافة زيارات المتابعة مجانية (0 رصيد).</li>
                {!SELLING_PAGES.includes('refund') && <li>تُحكم عمليات الشراء والاسترجاع بما ورد في{' '}
                  <button
                    type="button"
                    onClick={() => onNavigatePage('refund')}
                    className="text-[#0F5C4D] font-semibold hover:underline"
                  >
                    سياسة الاسترجاع
                  </button>
                  .
                </li>}
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-display font-bold text-[#0F172A]">
                4. مسؤولية المهندس عن المحتوى الفني
              </h2>
              <p className="text-sm text-[#334155] leading-relaxed">
                يتحمل المهندس الفاحص وحده المسؤولية المهنية والفنية والقانونية الكاملة عن دقة المعاينة الميدانية، وصحة الملاحظات والصور والتصنيفات والتوصيات والمرجعيات الهندسية الواردة في تقاريره. يقتصر دور منصة «مدوّن» على توفير أداة تقنية للتوثيق والتنظيم والإخراج، ولا تُعد المنصة طرفاً في التقييم الهندسي أو في العلاقة التعاقدية بين المهندس وعميله.
              </p>
            </section>

            <section className="space-y-2 pt-2 border-t border-[#E2E8F0]">
              <p className="text-xs text-[#64748B]">
                لأي استفسار حول الشروط والأحكام، يُرجى مراسلتنا على{' '}
                <a href={`mailto:${CONTACT_EMAIL}`} dir="ltr" className="font-mono text-[#0F5C4D] font-semibold hover:underline">
                  {CONTACT_EMAIL}
                </a>
                .
              </p>
            </section>
          </article>
        )}

        {page === 'refund' && (
          <article className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-10 space-y-6 max-w-3xl mx-auto">
            <div className="space-y-2 pb-4 border-b border-[#E2E8F0]">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F5C4D]">
                <RefreshCw className="w-4 h-4" />
                <span>الشفافية في الفوترة</span>
              </div>
              <h1 className="text-2xl font-display font-bold text-[#0F172A]">سياسة الاسترجاع</h1>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[#F0FDF4] border border-[#16A34A]/30 space-y-1.5">
                <div className="text-sm font-bold text-[#15803D]">الرصيد غير المستخدم</div>
                <p className="text-xs text-[#334155] leading-relaxed">
                  يحق للمستخدم طلب استرجاع قيمة الرصيد غير المستخدم خلال <strong>7 أيام</strong> من تاريخ الشراء.
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/25 space-y-1.5">
                <div className="text-sm font-bold text-[#B91C1C]">الرصيد المستخدم</div>
                <p className="text-xs text-[#334155] leading-relaxed">
                  الرصيد الذي تم استخدامه فعلياً في إصدار التقارير <strong>لا يُسترجع</strong>.
                </p>
              </div>
            </div>

            <section className="space-y-2">
              <h2 className="text-base font-display font-bold text-[#0F172A]">كيفية تقديم طلب الاسترجاع</h2>
              <p className="text-sm text-[#334155] leading-relaxed">
                لتقديم طلب استرجاع للرصيد غير المستخدم خلال مدة 7 أيام من تاريخ الشراء، يرجى إرسال رسالة عبر البريد الإلكتروني الرسمي:
              </p>
              <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
                <a
                  href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('طلب استرجاع رصيد — مدوّن')}`}
                  dir="ltr"
                  className="inline-flex items-center gap-2 text-sm font-mono font-bold text-[#0F5C4D] hover:underline"
                >
                  <Mail className="w-4 h-4 shrink-0" />
                  <span>{CONTACT_EMAIL}</span>
                </a>
                <span className="text-xs text-[#64748B]">
                  أرفق بريد الحساب ومرجع الحوالة أو الشراء
                </span>
              </div>
            </section>
          </article>
        )}

        {page === 'privacy' && (
          <article className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-10 space-y-6 max-w-3xl mx-auto">
            <div className="space-y-2 pb-4 border-b border-[#E2E8F0]">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F5C4D]">
                <ShieldCheck className="w-4 h-4" />
                <span>حماية بياناتك</span>
              </div>
              <h1 className="text-2xl font-display font-bold text-[#0F172A]">سياسة الخصوصية</h1>
            </div>

            <section className="space-y-2">
              <h2 className="text-base font-display font-bold text-[#0F172A]">1. البيانات التي نحفظها</h2>
              <ul className="list-disc pr-5 space-y-1.5 text-sm text-[#334155] leading-relaxed">
                <li><strong>بيانات حساب المهندس:</strong> الاسم الكامل، البريد الإلكتروني، رقم عضوية الهيئة السعودية للمهندسين، رقم الجوال المهني، التخصص، وتفضيلات نصوص التقرير.</li>
                <li><strong>بيانات العمل والتقارير:</strong> بيانات العقارات والعملاء التي يدخلها المهندس، والملاحظات والصور والتأشيرات وسجلات زيارات المتابعة اللازمة لإصدار التقرير.</li>
                <li><strong>بيانات التحقق العامة:</strong> عند إصدار تقرير للعميل، يُتاح فقط ما يلزم للتحقق من صحة التقرير وعرضه لحامل رابط ورمز التحقق (QR).</li>
              </ul>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-display font-bold text-[#0F172A]">2. عدم بيع أو مشاركة البيانات</h2>
              <p className="text-sm text-[#334155] leading-relaxed">
                نحترم خصوصية المهندسين وعملائهم بالكامل؛ تُستخدم البيانات المحفوظة لتشغيل الخدمة وتقديمها لك فقط، <strong>ولا تُباع ولا تُؤجَّر ولا تُشارك</strong> مع أي جهات خارجية أو أطراف ثالثة لأغراض تسويقية أو تجارية.
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-display font-bold text-[#0F172A]">3. حذف الحساب</h2>
              <p className="text-sm text-[#334155] leading-relaxed">
                احذف حسابك في أي وقت من «الإعدادات» في المكتب أو «الحساب» في الميدان، ثم «حذف الحساب». تُحذف نهائياً
                بياناتك وتقاريرك وصورها وعملاؤك، وتتوقف روابط التقارير التي أصدرتها. يبقى سجل الحوالات البنكية فقط
                لأغراض المحاسبة. وإن تعذر عليك الدخول فأرسل الطلب من بريد حسابك إلى{' '}
                <a
                  href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('طلب حذف حساب — مدوّن')}`}
                  dir="ltr"
                  className="font-mono font-semibold text-[#0F5C4D] hover:underline"
                >
                  {CONTACT_EMAIL}
                </a>
                ، وسنقوم بتنفيذ الطلب وتأكيده لك.
              </p>
            </section>
          </article>
        )}

        {page === 'contact' && (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-10 space-y-6 max-w-2xl mx-auto">
            <div className="space-y-2 pb-4 border-b border-[#E2E8F0]">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F5C4D]">
                <Mail className="w-4 h-4" />
                <span>الدعم والتواصل</span>
              </div>
              <h1 className="text-2xl font-display font-bold text-[#0F172A]">تواصل معنا</h1>
              <p className="text-sm text-[#475569] leading-relaxed">
                يسعدنا تواصلك لأي استفسار تقني، {SELLING_PAGES.length ? '' : 'أو طلبات الباقات والاسترجاع، '}أو طلبات تعديل أو حذف الحساب.
              </p>
            </div>

            <div className="p-5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs text-[#64748B]">البريد الإلكتروني الرسمي</div>
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  dir="ltr"
                  className="text-lg font-mono font-bold text-[#0F5C4D] hover:underline block"
                >
                  {CONTACT_EMAIL}
                </a>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyEmail}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#334155] hover:border-[#0F5C4D] hover:text-[#0F5C4D] transition-colors"
                >
                  {copiedEmail ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedEmail ? 'تم النسخ' : 'نسخ البريد'}</span>
                </button>
                <a
                  href={`mailto:${CONTACT_EMAIL}`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold hover:bg-[#0B463B] transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>إرسال رسالة</span>
                </a>
              </div>
            </div>
          </div>
        )}
      </main>

      <SiteFooter maxWidthClass="max-w-5xl" />
    </div>
  );
};
