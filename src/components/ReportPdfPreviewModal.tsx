import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Home, ImagePlus, Layers, Loader2, X } from 'lucide-react';
import { DefectItem, FollowUpVisit, GroupingMode } from '../types/mudawwin';
import {
  NormalizedReportMeta,
  buildReportDocument,
  resolveAllDocumentPhotos,
  sanitizeZipSegment,
} from '../lib/reportDocumentBuilder';
import { exportReportPagesToPdf } from '../lib/reportExporters';
import { pageUrlOfReport } from '../lib/engineerPage';
import { compressImageFile } from '../lib/photoVault';
import { askForFeedback } from '../lib/feedback';
import { ReportA4Document } from './ReportA4Document';

interface ReportPdfPreviewModalProps {
  meta: NormalizedReportMeta;
  defects: DefectItem[];
  photoContext: { workspaceId?: string; reportId?: string; publicVerifyCode?: string };
  initialGrouping?: GroupingMode;
  followUpVisit?: FollowUpVisit;
  autoDownloadOnReady?: boolean;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

export const ReportPdfPreviewModal: React.FC<ReportPdfPreviewModalProps> = ({
  meta,
  defects,
  photoContext,
  initialGrouping,
  followUpVisit,
  autoDownloadOnReady = false,
  onClose,
  onToast,
}) => {
  const [grouping, setGrouping] = useState<GroupingMode>(initialGrouping || meta.groupingMode || 'room');
  const [photoDataMap, setPhotoDataMap] = useState<Map<string, string>>(new Map());
  const [loadingPhotos, setLoadingPhotos] = useState(true);
  const [photoProgress, setPhotoProgress] = useState({ done: 0, total: 0 });
  const [coverPhotoDataUrl, setCoverPhotoDataUrl] = useState<string | null>(null);
  const [selectedCoverId, setSelectedCoverId] = useState<string>('AUTO');
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfProgress, setPdfProgress] = useState<{ current: number; total: number } | null>(null);
  const [autoTriggered, setAutoTriggered] = useState(false);

  const [engineerPage, setEngineerPage] = useState('');

  const exportContainerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const docModel = useMemo(
    () => buildReportDocument(meta, defects, grouping, followUpVisit),
    [meta, defects, grouping, followUpVisit]
  );

  useEffect(() => {
    let active = true;
    setLoadingPhotos(true);
    Promise.all([
      resolveAllDocumentPhotos(docModel, photoContext, (done, total) => {
        if (active) setPhotoProgress({ done, total });
      }),
      pageUrlOfReport(docModel.meta.verifyCode),
    ])
      .then(([map, pageUrl]) => {
        if (active) {
          setEngineerPage(pageUrl);
          setPhotoDataMap(map);
          setLoadingPhotos(false);
        }
      })
      .catch(() => {
        if (active) setLoadingPhotos(false);
      });
    return () => {
      active = false;
    };
  }, [docModel, photoContext.workspaceId, photoContext.reportId, photoContext.publicVerifyCode]);

  const effectiveCoverDataUrl = useMemo(() => {
    if (selectedCoverId === 'CUSTOM' && coverPhotoDataUrl) return coverPhotoDataUrl;
    if (selectedCoverId !== 'AUTO' && selectedCoverId !== 'CUSTOM') {
      return photoDataMap.get(selectedCoverId) || null;
    }
    return null;
  }, [selectedCoverId, coverPhotoDataUrl, photoDataMap]);

  const handleUploadCustomCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { dataUrl } = await compressImageFile(file, 1400, 0.85);
      setCoverPhotoDataUrl(dataUrl);
      setSelectedCoverId('CUSTOM');
    } catch {
      onToast?.('تعذر قراءة صورة الواجهة المختارة');
    } finally {
      e.target.value = '';
    }
  };

  const handleDownloadPdf = async () => {
    if (!exportContainerRef.current || exportingPdf || loadingPhotos) return;
    setExportingPdf(true);
    setPdfProgress({ current: 1, total: 1 });
    try {
      const codePart = sanitizeZipSegment(meta.verifyCode || meta.id, 'report');
      const fileName = followUpVisit
        ? `تقرير_متابعة_${followUpVisit.visitNumber}_مدون_${codePart}.pdf`
        : `تقرير_مدون_${codePart}.pdf`;
      await exportReportPagesToPdf(
        exportContainerRef.current,
        fileName,
        (current, total) => setPdfProgress({ current, total })
      );
      onToast?.('تم توليد وتحميل ملف التقرير PDF بنجاح');
      // The client's public page opens this too, without a workspace: only the engineer is asked
      const { workspaceId, reportId } = photoContext;
      if (workspaceId && reportId) askForFeedback({ workspaceId, reportId, source: 'pdf' });
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF');
    } finally {
      setExportingPdf(false);
      setPdfProgress(null);
    }
  };

  useEffect(() => {
    if (autoDownloadOnReady && !loadingPhotos && !autoTriggered && exportContainerRef.current) {
      const timer = setTimeout(() => {
        // Marked only now: marking it earlier re-ran this effect, whose cleanup cancelled the download
        setAutoTriggered(true);
        handleDownloadPdf();
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [autoDownloadOnReady, loadingPhotos, autoTriggered]);

  return (
    <div className="fixed inset-0 z-50 bg-[#0F172A]/80 backdrop-blur-xs flex flex-col">
      {/* Top Modal Bar */}
      <div className="bg-white border-b border-[#E2E8F0] px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl border border-[#E2E8F0] text-[#475569] hover:bg-[#F1F4F6] hover:text-[#0F172A]"
            title="إغلاق المعاينة"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-sm font-display font-bold text-[#0F172A] truncate">
              {followUpVisit
                ? `معاينة تقرير زيارة المتابعة رقم ${followUpVisit.visitNumber} (${followUpVisit.date})`
                : 'معاينة التقرير النهائي (صفحات A4 مطابقة لملف PDF)'}
            </h2>
            <div className="text-[11px] text-[#64748B]">
              {docModel.counts.total} ملاحظة
              {followUpVisit && docModel.followUpStats
                ? ` · نسبة الإنجاز ${docModel.followUpStats.overall.percent}% · المتبقية ${docModel.remainingRepairs.length} · `
                : docModel.appendixItems.length > 0
                  ? ` · ${docModel.appendixItems.length} صورة بملحق الصور · `
                  : ' · '}
              رمز التحقق: <span className="font-mono text-[#0F5C4D]">{meta.verifyCode || '—'}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Grouping Switcher (Room vs Section) */}
          <div className="flex items-center gap-1 p-1 bg-[#F1F4F6] rounded-xl">
            <button
              type="button"
              onClick={() => setGrouping('room')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                grouping === 'room' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#475569]'
              }`}
            >
              <Home className="w-3.5 h-3.5" />
              <span>حسب الفراغ</span>
            </button>
            <button
              type="button"
              onClick={() => setGrouping('category')}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                grouping === 'category' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#475569]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>حسب القسم</span>
            </button>
          </div>

          {/* Facade Cover Photo Picker */}
          <select
            value={selectedCoverId}
            onChange={(e) => setSelectedCoverId(e.target.value)}
            className="px-2.5 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs text-[#334155] max-w-[190px]"
            title="صورة الغلاف (الواجهة)"
          >
            <option value="AUTO">صورة الواجهة (تلقائي)</option>
            {coverPhotoDataUrl && <option value="CUSTOM">صورة واجهة مرفوعة</option>}
            {docModel.allReportPhotos.slice(0, 30).map((ph) => (
              <option key={ph.id} value={ph.id}>
                {ph.label}
              </option>
            ))}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={handleUploadCustomCover}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6]"
            title="اختيار صورة واجهة من الجهاز للغلاف"
          >
            <ImagePlus className="w-3.5 h-3.5 text-[#0F5C4D]" />
            <span className="hidden sm:inline">صورة الواجهة</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={loadingPhotos || exportingPdf}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-50"
          >
            {exportingPdf ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  {pdfProgress
                    ? `جاري تصدير صفحة ${pdfProgress.current} من ${pdfProgress.total}...`
                    : 'جاري إنشاء PDF...'}
                </span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                <span>تحميل ملف PDF</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Scrollable A4 Preview Canvas */}
      <div className="flex-1 overflow-auto bg-[#E2E8F0] py-8 px-4">
        {loadingPhotos ? (
          <div className="max-w-md mx-auto mt-20 bg-white border border-[#CBD5E1] rounded-2xl p-8 text-center space-y-3">
            <Loader2 className="w-7 h-7 text-[#0F5C4D] animate-spin mx-auto" />
            <div className="text-sm font-semibold text-[#0F172A]">جاري تجهيز صفحات التقرير والصور...</div>
            {photoProgress.total > 0 && (
              <div className="text-xs font-mono text-[#64748B]">
                {photoProgress.done} / {photoProgress.total} صورة
              </div>
            )}
          </div>
        ) : (
          <div className="mx-auto w-fit">
            <ReportA4Document
              document={docModel}
              photoDataMap={photoDataMap}
              coverPhotoDataUrl={effectiveCoverDataUrl}
              engineerPageUrl={engineerPage}
              containerRef={exportContainerRef}
            />
          </div>
        )}
      </div>
    </div>
  );
};
