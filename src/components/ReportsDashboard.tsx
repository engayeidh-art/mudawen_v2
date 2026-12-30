import { publicUrl } from '../lib/publicUrl';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  FilePlus2,
  FileText,
  FileX2,
  FolderArchive,
  Loader2,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  ClientRecord,
  InspectionReport,
  NotesLibraryData,
  ReportStage,
  UserProfile,
  Workspace,
} from '../types/mudawwin';
import { PROPERTY_TYPES, REPORT_STATUS_META, SAUDI_CITIES } from '../data/sbcCatalog';
import { ReportStateAction, createInspectionReport, setReportState, updateReportFields } from '../lib/mudawwinService';
import { useAccountCustomization } from '../lib/customization';
import { getSubscriptionStatus, useIsSubscriber } from '../lib/subscription';
import {
  LegacyImportProgress,
  LegacyImportResult,
  LegacyZipValidationError,
  importLegacyMudawwinZip,
} from '../lib/legacyZipImporter';
import { STAGES, reportStage } from '../lib/reportStage';
import { ConfirmDialog } from './ConfirmDialog';
import { StageFilter, StageTabs } from './StageTabs';

interface ReportsDashboardProps {
  workspace: Workspace;
  profile: UserProfile;
  reports: InspectionReport[];
  clients: ClientRecord[];
  notesLibrary?: NotesLibraryData;
  onOpenReport: (reportId: string) => void;
  onOpenPublicReport: (verifyCode: string) => void;
  onNavigateBilling: () => void;
  onToast: (msg: string) => void;
}

export const ReportsDashboard: React.FC<ReportsDashboardProps> = ({
  workspace,
  profile,
  reports,
  clients,
  notesLibrary,
  onOpenReport,
  onOpenPublicReport,
  onNavigateBilling,
  onToast,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<StageFilter>('active');
  const [showNewModal, setShowNewModal] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // New report modal form state
  const [title, setTitle] = useState(() => profile.reportTextDefaults?.defaultTitle || '');
  const [propertyType, setPropertyType] = useState(PROPERTY_TYPES[0]);
  const [city, setCity] = useState(SAUDI_CITIES[0]);
  const [district, setDistrict] = useState('');
  const [deedNumber, setDeedNumber] = useState('');
  const [buildingAgeYears, setBuildingAgeYears] = useState('2');
  const [areaSqm, setAreaSqm] = useState('375');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [inspectionDate, setInspectionDate] = useState(new Date().toISOString().slice(0, 10));
  const [withSampleDefects, setWithSampleDefects] = useState(false);
  // Customization (projects without rooms) is for monthly subscribers
  const accountCustom = useAccountCustomization();
  const isSubscriber = useIsSubscriber();
  const subStatus = getSubscriptionStatus(workspace);
  const [noRooms, setNoRooms] = useState(() => Boolean(accountCustom.newProjectsWithoutRooms));
  // Follow the account setting (الإعدادات ← تخصيص) each time it changes
  useEffect(() => {
    setNoRooms(Boolean(accountCustom.newProjectsWithoutRooms));
  }, [accountCustom.newProjectsWithoutRooms]);
  const [creating, setCreating] = useState(false);

  // Legacy ZIP import state
  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const [importingZip, setImportingZip] = useState(false);
  const [importProgress, setImportProgress] = useState<LegacyImportProgress | null>(null);
  const [importResultWithFailures, setImportResultWithFailures] = useState<LegacyImportResult | null>(null);
  const [importErrorMessage, setImportErrorMessage] = useState<string | null>(null);

  // The search looks everywhere; the tabs then show where its results are
  const foundReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        (r.clientName || '').toLowerCase().includes(q) ||
        (r.district || '').toLowerCase().includes(q) ||
        (r.city || '').toLowerCase().includes(q) ||
        (r.deedNumber || '').toLowerCase().includes(q) ||
        (r.verifyCode || '').toLowerCase().includes(q)
      );
    });
  }, [reports, searchQuery]);
  const filteredReports = foundReports.filter((r) => stageFilter === 'all' || reportStage(r) === stageFilter);

  const metrics = useMemo(() => {
    const activeCount = reports.filter((r) => reportStage(r) === 'active').length;
    const publishedCount = reports.filter((r) => r.status === 'published' && !r.withdrawnAt).length;
    const followUpCount = reports.filter((r) => Boolean(r.followUpDate)).length;
    return { activeCount, publishedCount, followUpCount };
  }, [reports]);

  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId);
    const found = clients.find((c) => c.id === clientId);
    if (found) {
      setClientName(found.name);
      setClientPhone(found.phone || '');
      if (found.city) setCity(found.city);
    }
  };

  const handleCreateReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    try {
      const reportId = await createInspectionReport(workspace.id, profile, {
        title,
        propertyType,
        city,
        district,
        deedNumber,
        buildingAgeYears: Number(buildingAgeYears) || 0,
        areaSqm: Number(areaSqm) || 0,
        clientId: selectedClientId,
        clientName,
        clientPhone,
        inspectionDate,
        withSampleDefects,
        noRooms: isSubscriber && noRooms,
      });
      setShowNewModal(false);
      setTitle(profile.reportTextDefaults?.defaultTitle || '');
      setDistrict('');
      setDeedNumber('');
      onToast('تم إنشاء التقرير بنجاح');
      onOpenReport(reportId);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر إنشاء التقرير');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyLink = (verifyCode: string) => {
    const link = publicUrl(`report/${verifyCode}`);
    navigator.clipboard.writeText(link).catch(() => {});
    setCopiedCode(verifyCode);
    onToast('تم نسخ رابط بوابة العميل');
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const moveTo = async (report: InspectionReport, stage: ReportStage) => {
    try {
      await updateReportFields(workspace.id, report.id, { stage });
      onToast(`نُقل «${report.title}» إلى: ${STAGES.find((x) => x.id === stage)!.tab}`);
    } catch {
      onToast('تعذر نقل المشروع. تحقق من الاتصال وأعد المحاولة.');
    }
  };

  const [withdrawing, setWithdrawing] = useState<InspectionReport | null>(null);
  const [stateBusy, setStateBusy] = useState(false);
  const [deleted, setDeleted] = useState<InspectionReport | null>(null);
  useEffect(() => {
    if (!deleted) return;
    const t = setTimeout(() => setDeleted(null), 10000);
    return () => clearTimeout(t);
  }, [deleted]);

  const changeState = async (report: InspectionReport, action: ReportStateAction, done?: string) => {
    setStateBusy(true);
    try {
      await setReportState(report, action);
      setDeleted(action === 'trash' ? report : null);
      setWithdrawing(null);
      if (done) onToast(done);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setStateBusy(false);
    }
  };

  const handleLegacyZipSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || importingZip) return;

    setImportingZip(true);
    setImportErrorMessage(null);
    setImportResultWithFailures(null);
    setImportProgress({
      phase: 'reading',
      currentDefect: 0,
      totalDefects: 0,
      uploadedPhotos: 0,
      totalPhotos: 0,
    });

    try {
      const result = await importLegacyMudawwinZip(
        file,
        workspace.id,
        profile,
        notesLibrary,
        (prog) => setImportProgress(prog)
      );

      setImportingZip(false);
      setImportProgress(null);

      if (result.failedPhotos.length > 0) {
        setImportResultWithFailures(result);
        onToast(`تم استيراد ${result.importedDefects} ملاحظة و${result.importedPhotos} صورة`);
      } else {
        onToast(`تم استيراد ${result.importedDefects} ملاحظة و${result.importedPhotos} صورة`);
        onOpenReport(result.reportId);
      }
    } catch (err) {
      setImportingZip(false);
      setImportProgress(null);
      const msg =
        err instanceof LegacyZipValidationError
          ? err.message
          : err instanceof Error && err.message
            ? err.message
            : 'تعذر استيراد الملف، يرجى المحاولة مرة أخرى';
      setImportErrorMessage(msg);
      onToast(msg);
    }
  };

  const importPercent = useMemo(() => {
    if (!importProgress) return 0;
    const totalSteps = importProgress.totalDefects + importProgress.totalPhotos;
    if (totalSteps <= 0) return importProgress.phase === 'creating_report' ? 12 : 5;
    const doneSteps = importProgress.currentDefect + importProgress.uploadedPhotos;
    return Math.min(100, Math.max(5, Math.round((doneSteps / totalSteps) * 100)));
  }, [importProgress]);

  return (
    <div className="space-y-8">
      {/* Hidden ZIP File Input */}
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        onChange={handleLegacyZipSelect}
        className="hidden"
      />

      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-[#0F172A]">تقارير الفحص</h1>
          <p className="text-sm text-[#475569] mt-1">
            م. {profile.fullName} · عضوية الهيئة <span className="font-mono tabular-nums">{profile.sceNumber}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            disabled={importingZip}
            onClick={() => zipInputRef.current?.click()}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#CBD5E1] bg-white text-[#0F172A] text-sm font-medium hover:bg-[#F8F9FA] hover:border-[#94A3B8] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <FolderArchive className="w-4 h-4 text-[#0F5C4D]" />
            <span>استيراد تقرير (ZIP)</span>
          </button>
          <button
            type="button"
            disabled={importingZip}
            onClick={() => setShowNewModal(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            <FilePlus2 className="w-4 h-4" />
            <span>تقرير فحص جديد</span>
          </button>
        </div>
      </div>

      {/* 4-Column Tabular KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5">
          <div className="text-xs text-[#64748B] mb-2">المشاريع القائمة</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-[#0F172A]">{metrics.activeCount}</div>
          <div className="text-xs text-[#64748B] mt-1">مفتوحة وقيد العمل</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5">
          <div className="text-xs text-[#64748B] mb-2">التقارير الصادرة</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-[#16A34A]">{metrics.publishedCount}</div>
          <div className="text-xs text-[#64748B] mt-1">صادرة ومتاحة للعميل</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5">
          <div className="text-xs text-[#64748B] mb-2">زيارات المتابعة</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-[#0F172A]">{metrics.followUpCount}</div>
          <div className="text-xs text-[#64748B] mt-1">عقارات مجدولة للمتابعة</div>
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <div className="text-xs text-[#64748B] mb-2">رصيد التقارير المتبقي</div>
            <div className="text-2xl font-mono font-semibold tabular-nums text-[#0F5C4D]">{subStatus.usableCredits}</div>
            {subStatus.isSubscriber && (
              <div className="text-[11px] text-[#64748B] mt-1">
                {subStatus.monthlyCredits} شهري (باقي {subStatus.daysLeft} يوم) · {subStatus.packCredits} حزم
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onNavigateBilling}
            className="text-xs font-medium text-[#0F5C4D] hover:underline text-right mt-1"
          >
            {workspace.planName} · شحن أو ترقية
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white border border-[#E2E8F0] rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-4">
          <StageTabs reports={foundReports} value={stageFilter} onChange={setStageFilter} />

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالعقار، العميل، الحي، رمز التحقق..."
              className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#E2E8F0] bg-[#F8F9FA] text-xs focus:bg-white focus:outline-none focus:border-[#0F5C4D]"
            />
          </div>
        </div>

        {/* High-Density Reports Table */}
        {filteredReports.length === 0 ? (
          <div className="p-14 text-center">
            <FileText className="w-9 h-9 text-[#CBD5E1] mx-auto mb-3" />
            <h3 className="text-sm font-semibold text-[#0F172A] mb-1">
              {reports.length === 0 ? 'لا توجد تقارير فحص بعد' : searchQuery.trim() ? 'لا توجد نتائج هنا' : 'لا توجد مشاريع هنا'}
            </h3>
            <p className="text-xs text-[#64748B] mb-5 max-w-md mx-auto">
              {reports.length === 0
                ? 'ابدأ بإنشاء أول تقرير فحص سكني وتوثيق الملاحظات غرفة بغرفة مع الصور المؤشّرة.'
                : 'جرّب تبويبًا آخر أو كلمات بحث أخرى.'}
            </p>
            {reports.length === 0 && (
              <button
                type="button"
                onClick={() => setShowNewModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>إنشاء أول تقرير فحص</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8F9FA] text-[11px] font-medium text-[#64748B]">
                  <th className="py-3 px-5">التقرير والعقار</th>
                  <th className="py-3 px-4">العميل</th>
                  <th className="py-3 px-4">الملاحظات</th>
                  <th className="py-3 px-4">الحالة والإصدار</th>
                  <th className="py-3 px-4">تاريخ الفحص</th>
                  <th className="py-3 px-5 text-left">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {filteredReports.map((r) => {
                  const st = REPORT_STATUS_META[r.status] || REPORT_STATUS_META.draft;
                  return (
                    <tr
                      key={r.id}
                      onClick={() => onOpenReport(r.id)}
                      className="hover:bg-[#F8F9FA] transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-5">
                        <div className="font-medium text-[#0F172A]">{r.title}</div>
                        <div className="text-xs text-[#64748B] mt-0.5 flex items-center gap-1.5 flex-wrap">
                          <span>{r.propertyType || 'عقار سكني'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{r.city || '—'}{r.district ? `، ${r.district}` : ''}</span>
                          {r.verifyCode && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-[#0F5C4D]">{r.verifyCode}</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-xs font-medium text-[#0F172A]">{r.clientName || 'غير محدد'}</div>
                        {r.followUpDate && (
                          <div className="text-[11px] text-[#B45309] mt-0.5 flex items-center gap-1">
                            <CalendarClock className="w-3 h-3" />
                            <span>متابعة {r.followUpDate}</span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-[#334155]">
                        <span>{r.defectCount || 0} ملاحظة</span>
                        {(r.criticalCount || 0) > 0 && (
                          <span className="text-[#DC2626] mr-2">({r.criticalCount} طارئ)</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className={`text-xs font-medium ${r.withdrawnAt ? 'text-[#B45309]' : st.textClass}`}>
                          {r.withdrawnAt ? 'مسحوب من العميل' : st.label}
                        </div>
                        <div className="text-[11px] text-[#64748B] mt-0.5">
                          {r.creditConsumed
                            ? `الإصدار ${r.revisionNumber || 1} · إعادة الإصدار مجانية`
                            : 'لم يُخصم رصيد'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-mono tabular-nums text-[#475569]">
                        {r.inspectionDate || '—'}
                      </td>
                      <td
                        className="py-3.5 px-5 text-left"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-end gap-2">
                          <select
                            aria-label={`حالة المشروع: ${r.title}`}
                            value={reportStage(r)}
                            onChange={(e) => moveTo(r, e.target.value as ReportStage)}
                            className="h-8 px-2 rounded-lg border border-[#CBD5E1] bg-white text-xs font-semibold text-[#334155] focus:outline-none focus:border-[#0F5C4D]"
                          >
                            {STAGES.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.one}
                              </option>
                            ))}
                          </select>
                          {r.verifyCode && !r.withdrawnAt && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleCopyLink(r.verifyCode!)}
                                className="p-1.5 rounded-lg text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A]"
                                title="نسخ رابط العميل"
                              >
                                {copiedCode === r.verifyCode ? (
                                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => onOpenPublicReport(r.verifyCode!)}
                                className="p-1.5 rounded-lg text-[#0F5C4D] hover:bg-[#0F5C4D]/10"
                                title="فتح بوابة العميل"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {workspace.ownerId === profile.uid && (
                            <>
                              {r.creditConsumed && (
                                <button
                                  type="button"
                                  disabled={stateBusy}
                                  onClick={() =>
                                    r.withdrawnAt
                                      ? changeState(r, 'reinstate', 'عاد التقرير ساريًا، ورابط العميل يعمل')
                                      : setWithdrawing(r)
                                  }
                                  className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#FFFBEB] hover:text-[#B45309] disabled:opacity-50"
                                  title={r.withdrawnAt ? 'إعادة تفعيل التقرير' : 'سحب التقرير من العميل'}
                                >
                                  {r.withdrawnAt ? <Undo2 className="w-3.5 h-3.5" /> : <FileX2 className="w-3.5 h-3.5" />}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={stateBusy}
                                onClick={() => changeState(r, 'trash')}
                                className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626] disabled:opacity-50"
                                title="نقل إلى المشاريع المحذوفة"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {deleted && (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[92vw] bg-[#0F172A] text-white text-xs font-medium ps-4 pe-2 py-2 rounded-xl shadow-lg flex items-center gap-3"
        >
          <span className="truncate">نُقل «{deleted.title}» إلى المشاريع المحذوفة في الإعدادات</span>
          <button
            type="button"
            disabled={stateBusy}
            onClick={() => changeState(deleted, 'restore', 'تمت استعادة المشروع')}
            className="shrink-0 h-8 px-3 rounded-lg bg-white/15 hover:bg-white/25 font-semibold disabled:opacity-50"
          >
            تراجع
          </button>
        </div>
      )}
      {withdrawing && (
        <ConfirmDialog
          title="سحب التقرير من العميل؟"
          text={`سيتوقف رابط «${withdrawing.title}» ورمز التحقق، ويظهر للعميل أن المهندس سحب التقرير. ملاحظاتك وصورك تبقى، ويمكنك إعادة تفعيله في أي وقت. لا يُعاد رصيد الإصدار.`}
          confirmLabel="سحب التقرير"
          busy={stateBusy}
          onClose={() => setWithdrawing(null)}
          onConfirm={() => changeState(withdrawing, 'withdraw', 'تم سحب التقرير، ورابط العميل متوقف')}
        />
      )}

      {/* New Report Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 md:p-7">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h2 className="text-lg font-display font-bold text-[#0F172A]">إنشاء تقرير فحص سكني جديد</h2>
                <p className="text-xs text-[#64748B] mt-0.5">إنشاء المسودة مجاني — يُخصم 1 رصيد فقط عند أول إصدار للعميل.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="p-1.5 rounded-lg text-[#475569] hover:bg-[#F1F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateReport} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#334155] mb-1">عنوان التقرير *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="مثال: فحص فيلا سكنية — حي الملقا، الرياض"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">نوع العقار</label>
                  <select
                    value={propertyType}
                    onChange={(e) => setPropertyType(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm bg-white focus:outline-none focus:border-[#0F5C4D]"
                  >
                    {PROPERTY_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">المدينة</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm bg-white focus:outline-none focus:border-[#0F5C4D]"
                  >
                    {SAUDI_CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">الحي</label>
                  <input
                    type="text"
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="الملقا / النرجس / الشاطئ"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">رقم الصك</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={deedNumber}
                    onChange={(e) => setDeedNumber(e.target.value)}
                    placeholder="310118049210"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">المساحة (م²)</label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={areaSqm}
                    onChange={(e) => setAreaSqm(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">عمر المبنى (سنوات)</label>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={buildingAgeYears}
                    onChange={(e) => setBuildingAgeYears(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] grid grid-cols-1 md:grid-cols-3 gap-3">
                {clients.length > 0 && (
                  <div className="md:col-span-3">
                    <label className="block text-xs font-medium text-[#334155] mb-1">اختيار عميل مسجل (اختياري)</label>
                    <select
                      value={selectedClientId}
                      onChange={(e) => handleSelectClient(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs bg-white focus:outline-none focus:border-[#0F5C4D]"
                    >
                      <option value="">— إدخال بيانات عميل جديد يدوياً —</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>{c.name} ({c.phone || 'بدون جوال'})</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">اسم العميل</label>
                  <input
                    type="text"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="أ. فهد العتيبي"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">جوال العميل</label>
                  <input
                    type="tel"
                    dir="ltr"
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="05XXXXXXXX"
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">تاريخ الفحص</label>
                  <input
                    type="date"
                    dir="ltr"
                    value={inspectionDate}
                    onChange={(e) => setInspectionDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
              </div>

              {isSubscriber && (
              <label className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] cursor-pointer">
                <input
                  type="checkbox"
                  checked={noRooms}
                  onChange={(e) => setNoRooms(e.target.checked)}
                  className="accent-[#0F5C4D] w-4 h-4 mt-0.5"
                />
                <span className="text-xs text-[#334155] leading-relaxed">
                  <span className="font-semibold">مشروع بدون غرف</span> — تُسجَّل الملاحظات على الدور مباشرة، وتظهر كل
                  البنود والمكونات بكل الفراغات
                </span>
              </label>
              )}

              <label className="flex items-center gap-2.5 p-3.5 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] cursor-pointer">
                <input
                  type="checkbox"
                  checked={withSampleDefects}
                  onChange={(e) => setWithSampleDefects(e.target.checked)}
                  className="accent-[#0F5C4D] w-4 h-4"
                />
                <span className="text-xs text-[#334155]">
                  تضمين ملاحظتين نموذجيتين بصور حقيقية لاستعراض الاستوديو فوراً
                </span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2.5 rounded-xl border border-[#E2E8F0] text-sm text-[#475569] hover:bg-[#F1F4F6]"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] disabled:opacity-60"
                >
                  {creating ? 'جاري الإنشاء...' : 'إنشاء وفتح الاستوديو'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Non-dismissible Legacy ZIP Import Progress Modal */}
      {importingZip && importProgress && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="تقدم استيراد الفحص"
        >
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-md p-6 space-y-5 shadow-xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#0F5C4D]/10 text-[#0F5C4D] flex items-center justify-center shrink-0">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-display font-bold text-[#0F172A]">استيراد تقرير من ملف ZIP</h2>
                <p className="text-xs text-[#64748B] mt-0.5">يرجى إبقاء الصفحة مفتوحة حتى اكتمال الاستيراد</p>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-sm font-medium text-[#0F172A] tabular-nums">
                {importProgress.phase === 'reading'
                  ? 'جارٍ فحص محتويات ملف ZIP…'
                  : importProgress.phase === 'creating_report'
                    ? `جارٍ إنشاء مسودة الفحص… (${importProgress.totalDefects} ملاحظة و${importProgress.totalPhotos} صورة)`
                    : `جارٍ الاستيراد… ملاحظة ${importProgress.currentDefect} من ${importProgress.totalDefects} — صور ${importProgress.uploadedPhotos} من ${importProgress.totalPhotos}`}
              </div>

              <div className="w-full h-2.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                <div
                  className="h-full bg-[#0F5C4D] transition-all duration-200 rounded-full"
                  style={{ width: `${importPercent}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-xs text-[#64748B]">
                <span className="truncate max-w-[75%]">
                  {importProgress.currentDefectTitle || 'جاري المعالجة…'}
                </span>
                <span className="font-mono tabular-nums font-medium text-[#0F5C4D]">{importPercent}%</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Import Validation / Error Modal */}
      {importErrorMessage && !importingZip && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-display font-bold text-[#0F172A]">تعذر استيراد الملف</h2>
                <p className="text-sm text-[#334155] mt-1 leading-relaxed">{importErrorMessage}</p>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setImportErrorMessage(null)}
                className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B]"
              >
                حسناً
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Partial Failure Summary Modal (when some photos failed to upload) */}
      {importResultWithFailures && !importingZip && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-lg max-h-[85vh] flex flex-col p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FFF7ED] text-[#EA580C] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-base font-display font-bold text-[#0F172A]">
                  اكتمل الاستيراد مع تعذر رفع بعض الصور
                </h2>
                <p className="text-xs text-[#475569] mt-1 tabular-nums">
                  تم استيراد {importResultWithFailures.importedDefects} ملاحظة و{importResultWithFailures.importedPhotos} من أصل {importResultWithFailures.totalPhotos} صورة.
                </p>
              </div>
            </div>

            <div className="border border-[#E2E8F0] rounded-xl overflow-y-auto max-h-60 divide-y divide-[#E2E8F0] bg-[#F8F9FA]">
              {importResultWithFailures.failedPhotos.map((fp, idx) => (
                <div key={`${fp.fileName}-${idx}`} className="px-3.5 py-2.5 text-xs">
                  <div className="font-medium text-[#0F172A] flex items-center justify-between gap-2">
                    <span className="truncate">{fp.defectTitle}</span>
                    <span className="font-mono text-[#DC2626] shrink-0" dir="ltr">{fp.fileName}</span>
                  </div>
                  <div className="text-[11px] text-[#64748B] mt-0.5">{fp.reason}</div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setImportResultWithFailures(null)}
                className="px-4 py-2 rounded-xl border border-[#E2E8F0] text-sm text-[#475569] hover:bg-[#F1F4F6]"
              >
                إغلاق
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = importResultWithFailures.reportId;
                  setImportResultWithFailures(null);
                  onOpenReport(id);
                }}
                className="px-5 py-2 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B]"
              >
                فتح الفحص المستورد
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
