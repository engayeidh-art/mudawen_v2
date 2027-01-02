import React, { useEffect, useState } from 'react';
import { Download, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { isIosApp } from '../lib/nativeApp';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';

export const PWAInstallButton: React.FC<{
  compact?: boolean;
  variant?: 'desktop' | 'field';
}> = ({ compact = false, variant = 'desktop' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled || isIosApp) return null;

  const isField = variant === 'field';
  const installLabel = isField
    ? isIOS
      ? 'تثبيت على الآيفون'
      : 'تثبيت التطبيق على الجوال'
    : 'تثبيت على الكمبيوتر';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`flex items-center justify-center gap-2 rounded-xl border border-[#0F5C4D]/30 bg-[#0F5C4D]/10 dark:bg-[#0F5C4D]/25 text-[#0F5C4D] dark:text-[#34D399] hover:bg-[#0F5C4D]/15 transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'px-3 py-1.5 min-h-[38px] text-xs font-medium' : 'w-full px-4 py-3 min-h-[44px] text-xs font-semibold'
        }`}
      >
        {isField ? <Smartphone className="w-4 h-4 shrink-0" /> : <Download className="w-3.5 h-3.5 shrink-0" />}
        <span>{installLabel}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`flex items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] dark:border-[#243240] bg-white dark:bg-[#131C24] text-[#334155] dark:text-[#CBD5E1] hover:text-[#0F172A] dark:hover:text-white hover:border-[#CBD5E1] transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'px-3 py-1.5 min-h-[38px] text-xs font-medium' : 'w-full px-4 py-2.5 min-h-[44px] text-xs font-medium'
        }`}
      >
        {isField ? <Smartphone className="w-4 h-4 shrink-0 text-[#0F5C4D] dark:text-[#34D399]" /> : <Download className="w-3.5 h-3.5 shrink-0" />}
        <span>{isField ? (isIOS ? 'تثبيت على الآيفون' : 'تثبيت على الجوال') : 'تثبيت كتطبيق مكتبي'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-t-3xl sm:rounded-2xl max-w-md w-full p-6 pb-safe-3">
            <div className="w-10 h-1.5 bg-[#CBD5E1] dark:bg-[#334155] rounded-full mx-auto mb-4 sm:hidden" />
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-display font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                {isField ? 'تثبيت «مدوّن — الميدان» على الجوال' : 'تثبيت «مدوّن» للعمل بدون إنترنت'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#475569] dark:text-[#94A3B8] hover:bg-[#F1F4F6] dark:hover:bg-[#1E293B]"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS || isField ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#0B1117] border border-[#E2E8F0] dark:border-[#243240] space-y-2">
                  <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9] flex items-center gap-2">
                    <Share className="w-4 h-4 text-[#0F5C4D] dark:text-[#34D399]" />
                    <span>للآيفون والآيباد (متصفح Safari)</span>
                  </div>
                  <ol className="text-xs text-[#475569] dark:text-[#94A3B8] space-y-2 leading-relaxed list-decimal list-inside">
                    <li>افتح هذا الرابط في متصفح <strong>Safari</strong> على الآيفون.</li>
                    <li>اضغط على أيقونة <strong>المشاركة (Share)</strong> في أسفل الشاشة.</li>
                    <li>اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong> ثم اضغط <strong>إضافة</strong>.</li>
                  </ol>
                </div>

                {!isIOS && (
                  <div className="p-3.5 rounded-xl bg-[#F8F9FA] dark:bg-[#0B1117] border border-[#E2E8F0] dark:border-[#243240] space-y-2">
                    <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9] flex items-center gap-2">
                      <Smartphone className="w-4 h-4 text-[#0F5C4D] dark:text-[#34D399]" />
                      <span>لأجهزة أندرويد (متصفح Chrome)</span>
                    </div>
                    <ol className="text-xs text-[#475569] dark:text-[#94A3B8] space-y-2 leading-relaxed list-decimal list-inside">
                      <li>اضغط على قائمة النقاط الثلاث <strong>(⋮)</strong> أعلى متصفح Chrome.</li>
                      <li>اختر <strong>تثبيت التطبيق (Install App)</strong> أو <strong>إضافة إلى الشاشة الرئيسية</strong>.</li>
                    </ol>
                  </div>
                )}

                <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                  بعد التثبيت يعمل «مدوّن — الميدان» بملء الشاشة بدون شريط المتصفح ويحفظ جميع الصور والملاحظات بدون إنترنت.
                </p>
              </div>
            ) : (
              <ol className="text-sm text-[#475569] dark:text-[#94A3B8] space-y-2.5 leading-relaxed list-decimal list-inside">
                <li>افتح التطبيق في متصفح Chrome أو Edge على الكمبيوتر.</li>
                <li>اضغط على أيقونة التثبيت في شريط العنوان أو قائمة المتصفح ثم اختر <strong>تثبيت مدوّن</strong>.</li>
                <li>سيفتح البرنامج في نافذة مستقلة ويعمل بالكامل بدون إنترنت مع مزامنة تلقائية فور عودة الاتصال.</li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[46px] rounded-xl bg-[#0F5C4D] text-white text-sm font-semibold hover:bg-[#0B463B] transition-colors"
            >
              فهمت
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC<{ positionedForMobile?: boolean }> = ({
  positionedForMobile = false,
}) => {
  const isOnline = useOnlineStatus();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (isOnline) {
      setDismissed(false);
      return;
    }
    setDismissed(false);
    if (!positionedForMobile) return;
    const timer = window.setTimeout(() => {
      setDismissed(true);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [isOnline, positionedForMobile]);

  if (isOnline || dismissed) return null;

  return (
    <div
      className={`fixed z-50 no-print flex items-center gap-2 rounded-xl border border-[#D97706]/40 bg-[#FFFBEB] dark:bg-[#291C0B] px-3 py-2 text-xs font-medium text-[#92400E] dark:text-[#FCD34D] shadow-md ${
        positionedForMobile
          ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 right-3 justify-between'
          : 'bottom-4 left-4 max-w-md'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <WifiOff className="w-4 h-4 shrink-0 text-[#D97706] dark:text-[#FBBF24]" />
        <span className="truncate">
          {positionedForMobile
            ? 'وضع عدم الاتصال — صورك وملاحظاتك تُحفظ محلياً وتُرفع تلقائياً'
            : 'وضع عدم الاتصال نشط — جميع تعديلاتك وصورك محفوظة محلياً وستتم مزامنتها تلقائياً عند عودة الشبكة'}
        </span>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0 text-[#92400E]/80 dark:text-[#FCD34D]/80 hover:bg-[#FDE68A]/50 dark:hover:bg-[#78350F]/50 transition-colors"
        aria-label="إخفاء الإشعار"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
