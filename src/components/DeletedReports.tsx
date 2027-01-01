import React, { useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { InspectionReport } from '../types/mudawwin';
import { ReportStateAction, TRASH_DAYS, setReportState, trashDaysLeft } from '../lib/mudawwinService';
import { ConfirmDialog } from './ConfirmDialog';

const days = (n: number) =>
  n === 0 ? 'اليوم' : n === 1 ? 'بعد يوم' : n === 2 ? 'بعد يومين' : n <= 10 ? `بعد ${n} أيام` : `بعد ${n} يومًا`;

/** «المشاريع المحذوفة» in the settings: bring a report back, or delete it for good. */
export const DeletedReports: React.FC<{ reports: InspectionReport[]; canEdit: boolean; onToast: (msg: string) => void }> = ({
  reports,
  canEdit,
  onToast,
}) => {
  const [asking, setAsking] = useState<{ report: InspectionReport; action: 'purge' | 'withdraw' } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (report: InspectionReport, action: ReportStateAction, done: string) => {
    setBusy(report.id);
    try {
      await setReportState(report, action);
      onToast(done);
      setAsking(null);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-4">
      <div className="flex items-center gap-2 pb-4 border-b border-[#E2E8F0]">
        <Trash2 className="w-4 h-4 text-[#0F5C4D]" />
        <div>
          <h2 className="text-base font-display font-bold text-[#0F172A]">المشاريع المحذوفة</h2>
          <p className="text-xs text-[#64748B]">
            يبقى المشروع هنا {TRASH_DAYS} يومًا بكل ملاحظاته وصوره، ثم يُحذف نهائيًا. التقرير الصادر لا يُحذف ما دام رابط
            العميل يعمل.
          </p>
        </div>
      </div>
      {reports.length === 0 && <p className="text-sm text-[#64748B]">لا توجد مشاريع محذوفة.</p>}
      <ul className="divide-y divide-[#E2E8F0]">
        {reports.map((r) => {
          const left = trashDaysLeft(r);
          return (
            <li key={r.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#0F172A]">{r.title}</div>
                <div className="text-xs text-[#64748B] mt-0.5">
                  {r.clientName || 'دون عميل'} · الملاحظات: {r.defectCount || 0} · حُذف في{' '}
                  {new Date(r.trashedAt!).toLocaleDateString('en-CA')}
                </div>
                <div className={`text-xs mt-0.5 ${left === null ? 'text-[#B45309]' : 'text-[#64748B]'}`}>
                  {left === null ? 'صادر للعميل: رابطه ما زال يعمل' : `يُحذف نهائيًا ${days(left)}`}
                </div>
              </div>
              {canEdit && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => run(r, 'restore', 'تمت استعادة المشروع إلى قائمة التقارير')}
                    className="h-9 px-3 rounded-lg border border-[#CBD5E1] text-xs font-semibold text-[#0F172A] hover:bg-[#F8F9FA] flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    استعادة
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setAsking({ report: r, action: left === null ? 'withdraw' : 'purge' })}
                    className="h-9 px-3 rounded-lg text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-50"
                  >
                    {left === null ? 'سحب من العميل' : 'حذف نهائي'}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {asking && (
        <ConfirmDialog
          title={asking.action === 'purge' ? 'حذف المشروع نهائيًا؟' : 'سحب التقرير من العميل؟'}
          text={
            asking.action === 'purge'
              ? `سيُحذف «${asking.report.title}» بكل ملاحظاته وصوره، ولا يمكن استعادته.`
              : `سيتوقف رابط «${asking.report.title}» ورمز التحقق، ثم يُحذف المشروع نهائيًا بعد انتهاء مدته هنا.`
          }
          confirmLabel={asking.action === 'purge' ? 'حذف نهائي' : 'سحب التقرير'}
          busy={busy !== null}
          onClose={() => setAsking(null)}
          onConfirm={() =>
            run(asking.report, asking.action, asking.action === 'purge' ? 'تم حذف المشروع نهائيًا' : 'تم سحب التقرير')
          }
        />
      )}
    </div>
  );
};
