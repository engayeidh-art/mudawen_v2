import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'حدث خطأ غير متوقع في التطبيق.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Mudawwin ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      let friendly = 'تعذر إتمام العملية الحالية. تم حفظ مسوداتك المحلية بأمان.';
      if (this.state.errorMessage.includes('Missing or insufficient permissions')) {
        friendly = 'تم رفض العملية من خادم الأمان لعدم توفر الصلاحية المطلوبة.';
      }
      return (
        <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6" dir="rtl">
          <div className="max-w-md w-full bg-white border border-[#E2E8F0] rounded-2xl p-8 text-center">
            <div className="w-12 h-12 rounded-xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center mx-auto mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-semibold text-[#0F172A] mb-2">تنبيه في النظام</h2>
            <p className="text-sm text-[#475569] leading-relaxed mb-6">{friendly}</p>
            <button
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              إعادة تحميل البرنامج
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
