import { publicUrl } from '../lib/publicUrl';
import { sectionLabel } from '../data/notesLibraryV5';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  Home,
  Layers,
  Phone,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ActionType, DefectItem, GroupingMode, PublicReport, PublicVerification } from '../types/mudawwin';
import { RESOLUTION_META } from '../data/sbcCatalog';
import {
  ACTION_TYPE_META,
  SECTIONS,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
} from '../data/notesLibraryV5';
import {
  fetchPublicReportByCode,
  fetchPublicVerificationByCode,
  getDefectPhotos,
  groupCleanRoomsByFloor,
} from '../lib/mudawwinService';
import { reportLocationsLabel, photoLocationLabel } from '../lib/defectLocations';
import { pageUrlOfReport } from '../lib/engineerPage';
import { normalizePublicReportMeta } from '../lib/reportDocumentBuilder';
import { AnnotatedImage } from './AnnotatedImage';
import { LightboxPhotoItem, PhotoLightboxModal } from './PhotoLightboxModal';
import { QRCodeBox } from './QRCodeBox';
import { ReportPdfPreviewModal } from './ReportPdfPreviewModal';
import { SiteFooter } from './SiteFooter';

interface PublicPortalViewProps {
  mode: 'report' | 'verify';
  initialCode?: string;
  onExitPublic: () => void;
  onSwitchMode: (mode: 'report' | 'verify', code?: string) => void;
}

export const PublicPortalView: React.FC<PublicPortalViewProps> = ({
  mode,
  initialCode = '',
  onExitPublic,
  onSwitchMode,
}) => {
  const [codeInput, setCodeInput] = useState(initialCode);
  const [loading, setLoading] = useState(Boolean(initialCode));
  const [notFound, setNotFound] = useState(false);
  const [withdrawn, setWithdrawn] = useState(false);
  const [publicReport, setPublicReport] = useState<PublicReport | null>(null);
  const [verification, setVerification] = useState<PublicVerification | null>(null);
  const [defects, setDefects] = useState<DefectItem[]>([]);

  const [grouping, setGrouping] = useState<GroupingMode>('room');
  const [actionFilter, setActionFilter] = useState<'all' | ActionType | 'resolved'>('all');
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [pdfAutoDownload, setPdfAutoDownload] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    photos: LightboxPhotoItem[];
    initialIndex: number;
  } | null>(null);

  const openDefectLightbox = (d: DefectItem, initialIndex = 0) => {
    const beforePhotos = getDefectPhotos(d);
    const items: LightboxPhotoItem[] = beforePhotos.map((ph, idx) => ({
      id: ph.id,
      url: ph.url,
      alt: `${d.title} — صورة ${idx + 1}`,
      caption: `${photoLocationLabel(d, ph)} · ${d.title} (${idx === 0 ? 'الصورة الرئيسية' : `صورة ${idx + 1}`})`,
      annotations: idx === 0 ? d.annotations : undefined,
    }));
    if (d.afterPhotoUrl || d.afterPhotoId) {
      items.push({
        id: d.afterPhotoId || undefined,
        url: d.afterPhotoUrl || undefined,
        alt: `${d.title} — بعد الإصلاح`,
        caption: `${reportLocationsLabel(d)} · ${d.title} (بعد الإصلاح)`,
      });
    }
    if (items.length === 0) return;
    setLightboxState({ photos: items, initialIndex: Math.min(initialIndex, items.length - 1) });
  };

  const loadCode = async (code: string, targetMode: 'report' | 'verify' = mode) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setNotFound(false);
    setWithdrawn(false);
    try {
      if (targetMode === 'verify') {
        const vRes = await fetchPublicVerificationByCode(clean);
        setPublicReport(null);
        setDefects([]);
        if (!vRes || !vRes.isValid) {
          setVerification(null);
          setWithdrawn(Boolean(vRes));
          setNotFound(true);
        } else {
          setVerification(vRes);
        }
      } else {
        // A withdrawn report is closed; its code still tells that it was withdrawn
        const code = await fetchPublicVerificationByCode(clean).catch(() => null);
        const closed = Boolean(code && !code.isValid);
        setWithdrawn(closed);
        const res = closed ? null : await fetchPublicReportByCode(clean);
        setVerification(null);
        if (!res) {
          setPublicReport(null);
          setDefects([]);
          setNotFound(true);
        } else {
          setPublicReport(res.report);
          setDefects(res.defects);
          setGrouping(res.report.groupingMode || 'room');
        }
      }
    } catch {
      setVerification(null);
      setPublicReport(null);
      setDefects([]);
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialCode) {
      setCodeInput(initialCode);
      loadCode(initialCode, mode);
    } else {
      setVerification(null);
      setPublicReport(null);
      setDefects([]);
      setNotFound(false);
    }
  }, [initialCode, mode]);

  const [engineerPage, setEngineerPage] = useState('');
  useEffect(() => {
    let active = true;
    setEngineerPage('');
    pageUrlOfReport(publicReport?.verifyCode).then((url) => active && setEngineerPage(url));
    return () => {
      active = false;
    };
  }, [publicReport?.verifyCode]);

  const filteredDefects = useMemo(() => {
    return defects.filter((d) => {
      if (actionFilter === 'all') return true;
      if (actionFilter === 'resolved') return d.resolutionStatus === 'resolved';
      return getDefectActionType(d) === actionFilter;
    });
  }, [defects, actionFilter]);

  const groupedSections = useMemo(() => {
    const groups = new Map<string, DefectItem[]>();
    if (grouping === 'room') {
      for (const d of filteredDefects) {
        const key = `${d.floor} — ${d.room}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(d);
      }
    } else {
      for (const sec of SECTIONS) {
        const list = filteredDefects.filter((d) => getDefectSection(d) === sec);
        if (list.length > 0) groups.set(sec, list);
      }
    }
    return Array.from(groups.entries());
  }, [filteredDefects, grouping]);

  const verifyUrl = publicReport
    ? publicUrl(`verify/${publicReport.verifyCode}`)
    : '';

  const normalizedPublicMeta = useMemo(
    () => (publicReport ? normalizePublicReportMeta(publicReport) : null),
    [publicReport]
  );

  const cleanRoomGroups = useMemo(
    () => groupCleanRoomsByFloor(publicReport?.inspectedCleanRooms),
    [publicReport?.inspectedCleanRooms]
  );

  const closurePct =
    defects.length > 0
      ? Math.round((defects.filter((d) => d.resolutionStatus === 'resolved').length / defects.length) * 100)
      : 0;

  if (mode === 'verify') {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex flex-col">
        <header className="w-full max-w-5xl mx-auto px-6 h-16 flex items-center justify-between border-b border-[#E2E8F0]">
          <div className="text-base font-display font-bold text-[#0F172A]">مدوّن · التحقق من صحة التقارير</div>
          <button
            type="button"
            onClick={onExitPublic}
            className="flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A]"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة للبرنامج</span>
          </button>
        </header>

        <main className="flex-1 w-full max-w-2xl mx-auto px-6 py-12 space-y-6">
          <div className="text-center space-y-2">
            <h1 className="text-2xl font-display font-bold text-[#0F172A]">التحقق من صحة التقرير</h1>
            <p className="text-sm text-[#475569]">
              أدخل الرمز المطبوع على التقرير.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadCode(codeInput, 'verify');
            }}
            className="flex items-center gap-2 bg-white border border-[#CBD5E1] rounded-2xl p-2"
          >
            <Search className="w-4 h-4 text-[#94A3B8] mr-2 shrink-0" />
            <input
              type="text"
              dir="ltr"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="MDW-XXXX-XXXX-XXXX-XXXX"
              className="flex-1 px-2 py-2 text-sm font-mono text-left focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] whitespace-nowrap"
            >
              {loading ? 'جاري التحقق...' : 'تحقق الآن'}
            </button>
          </form>

          {notFound && (
            <div className="bg-white border border-[#DC2626]/30 rounded-2xl p-6 flex items-start gap-3">
              <XCircle className="w-5 h-5 text-[#DC2626] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  {withdrawn ? 'سحب المهندس هذا التقرير' : 'لم يتم العثور على تقرير بهذا الرمز'}
                </h3>
                <p className="text-xs text-[#64748B] mt-1">
                  {withdrawn
                    ? 'لم يعد هذا التقرير ساريًا. تواصل مع المهندس للحصول على النسخة المعتمدة.'
                    : 'تأكد من كتابة رمز التحقق بشكل صحيح كما يظهر في التقرير الصادر.'}
                </p>
              </div>
            </div>
          )}

          {verification && verification.isValid && (
            <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-8 space-y-6">
              <div className="flex items-start gap-3 pb-5 border-b border-[#E2E8F0]">
                <div className="w-10 h-10 rounded-xl bg-[#0F5C4D]/10 text-[#0F5C4D] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-[#16A34A]">التقرير مسجّل وصحيح</div>
                  <h2 className="text-lg font-display font-bold text-[#0F172A] mt-0.5">
                    تقرير فحص صادر عبر مدوّن
                  </h2>
                  <div className="text-xs text-[#64748B] mt-1">
                    رمز التحقق: <span className="font-mono text-[#0F172A]">{verification.verifyCode}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
                  <div className="text-[11px] text-[#64748B] mb-1">اسم المهندس الفاحص</div>
                  <div className="font-semibold text-[#0F172A]">م. {verification.engineerName}</div>
                </div>

                <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
                  <div className="text-[11px] text-[#64748B] mb-1">تاريخ الإصدار</div>
                  <div className="font-mono font-semibold text-[#0F172A]">
                    {verification.firstIssuedAt ? verification.firstIssuedAt.slice(0, 10) : '—'}
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-[#64748B] leading-relaxed">
                لا تُعرض هنا بيانات العميل أو العقار.
              </p>
            </div>
          )}
        </main>
        <SiteFooter maxWidthClass="max-w-5xl" />
      </div>
    );
  }

  // INTERACTIVE CLIENT REPORT PORTAL + A4 PRINTABLE DOCUMENT
  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col">
      {/* Sticky Top Action Bar (Hidden in Print) */}
      <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-[#E2E8F0]">
        <div className="max-w-5xl mx-auto px-6 h-15 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onExitPublic}
              className="p-1.5 rounded-lg text-[#475569] hover:bg-[#F1F4F6]"
              title="العودة"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <div className="text-sm font-display font-bold text-[#0F172A] truncate">
              بوابة العميل · {publicReport?.verifyCode || initialCode}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onSwitchMode('verify', publicReport?.verifyCode || initialCode)}
              className="px-3.5 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6] whitespace-nowrap"
            >
              التحقق من التقرير
            </button>
            {publicReport && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setPdfAutoDownload(false);
                    setShowPdfPreview(true);
                  }}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6] whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5 text-[#0F5C4D]" />
                  <span className="hidden sm:inline">معاينة A4</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPdfAutoDownload(true);
                    setShowPdfPreview(true);
                  }}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تحميل ملف PDF</span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-6 py-8 pb-12 space-y-6">
        {loading ? (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-14 text-center text-sm text-[#64748B]">
            جاري تحميل التقرير...
          </div>
        ) : notFound || !publicReport ? (
          <div className="bg-white border border-[#E2E8F0] rounded-2xl p-14 text-center space-y-3">
            <XCircle className="w-8 h-8 text-[#DC2626] mx-auto" />
            <h2 className="text-base font-semibold text-[#0F172A]">
              {withdrawn ? 'سحب المهندس هذا التقرير' : 'التقرير غير متوفر أو الرمز غير صحيح'}
            </h2>
            {withdrawn && (
              <p className="text-sm text-[#64748B]">لم يعد هذا التقرير ساريًا. تواصل مع المهندس للحصول على النسخة المعتمدة.</p>
            )}
            <button
              type="button"
              onClick={() => onSwitchMode('verify')}
              className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium"
            >
              البحث برمز تحقق آخر
            </button>
          </div>
        ) : (
          <>
            {/* Official Report Header Card */}
            <section className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-8 print-break-inside-avoid">
              <div className="flex flex-col md:flex-row items-start justify-between gap-6 pb-6 border-b border-[#E2E8F0]">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#0F5C4D]">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تقرير فحص مبنى سكني · الإصدار {publicReport.revisionNumber}</span>
                  </div>
                  <h1 className="text-2xl font-display font-bold text-[#0F172A]">{publicReport.title}</h1>
                  <div className="text-xs text-[#64748B] flex flex-wrap items-center gap-2">
                    <span>{publicReport.propertyType || 'مبنى سكني'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{publicReport.city}{publicReport.district ? `، ${publicReport.district}` : ''}</span>
                    {publicReport.deedNumber && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>صك رقم <span className="font-mono text-[#0F172A]">{publicReport.deedNumber}</span></span>
                      </>
                    )}
                    {publicReport.areaSqm ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{publicReport.areaSqm} م²</span>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <div className="text-left">
                    <div className="text-[11px] text-[#64748B]">رمز التحقق</div>
                    <div className="text-sm font-mono font-semibold text-[#0F5C4D]">{publicReport.verifyCode}</div>
                    <div className="text-[11px] text-[#64748B] mt-1 font-mono">
                      تاريخ الفحص: {publicReport.inspectionDate || '—'}
                    </div>
                  </div>
                  <QRCodeBox value={verifyUrl} size={86} />
                </div>
              </div>

              {/* Engineer Certified Credentials Strip */}
              <div className="pt-5 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-[#64748B] block mb-0.5">المهندس الفاحص</span>
                  <span className="font-semibold text-[#0F172A] text-sm">م. {publicReport.engineerName}</span>
                  {publicReport.engineerSpecialty && (
                    <span className="text-[#64748B] block mt-0.5">{publicReport.engineerSpecialty}</span>
                  )}
                  {engineerPage && (
                    <a href={engineerPage} target="_blank" rel="noopener" className="inline-block mt-1 font-semibold text-[#0F5C4D] underline underline-offset-4">
                      صفحة المهندس
                    </a>
                  )}
                </div>
                <div>
                  <span className="text-[#64748B] block mb-0.5">عضوية الهيئة السعودية للمهندسين</span>
                  <span className="font-mono tabular-nums font-semibold text-[#0F5C4D] text-sm">
                    {publicReport.engineerSceNumber}
                  </span>
                </div>
                <div>
                  <span className="text-[#64748B] block mb-0.5">العميل والتواصل</span>
                  <span className="font-semibold text-[#0F172A] text-sm">{publicReport.clientName || '—'}</span>
                  {publicReport.engineerPhone && (
                    <span className="text-[#475569] flex items-center gap-1 mt-0.5 font-mono">
                      <Phone className="w-3 h-3" />
                      <span dir="ltr">{publicReport.engineerPhone}</span>
                    </span>
                  )}
                </div>
              </div>

              {publicReport.summaryNote && (
                <div className="mt-5 pt-5 border-t border-[#E2E8F0]">
                  <div className="text-xs font-semibold text-[#0F172A] mb-1.5">الملخص</div>
                  <p className="text-sm text-[#334155] leading-relaxed whitespace-pre-line">
                    {publicReport.summaryNote}
                  </p>
                </div>
              )}
            </section>

            {/* 4-Column Summary Numbers */}
            <section className="grid grid-cols-2 md:grid-cols-4 gap-3 print-break-inside-avoid">
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
                <div className="text-xs text-[#64748B]">إجمالي الملاحظات</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-[#0F172A] mt-1">{defects.length}</div>
              </div>
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
                <div className="text-xs text-[#64748B]">ملاحظات طارئة</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-[#DC2626] mt-1">
                  {defects.filter((d) => getDefectActionType(d) === 'طارئ').length}
                </div>
              </div>
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
                <div className="text-xs text-[#64748B]">تم إصلاحها بالمتابعة</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-[#16A34A] mt-1">
                  {defects.filter((d) => d.resolutionStatus === 'resolved').length}
                </div>
              </div>
              <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
                <div className="text-xs text-[#64748B]">نسبة الإغلاق</div>
                <div className="text-xl font-mono font-semibold tabular-nums text-[#0F5C4D] mt-1">{closurePct}%</div>
              </div>
            </section>

            {/* Interactive Controls for Client (Grouping + ActionType Filter) */}
            <div className="no-print flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E8F0] rounded-xl">
                <button
                  type="button"
                  onClick={() => setGrouping('room')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                    grouping === 'room' ? 'bg-[#0F172A] text-white' : 'text-[#475569]'
                  }`}
                >
                  <Home className="w-3.5 h-3.5" />
                  <span>حسب الدور والغرفة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGrouping('category')}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                    grouping === 'category' ? 'bg-[#0F172A] text-white' : 'text-[#475569]'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>حسب القسم</span>
                </button>
              </div>

              <div className="flex items-center gap-1 p-1 bg-white border border-[#E2E8F0] rounded-xl overflow-x-auto">
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'طارئ', label: 'طارئ' },
                    { id: 'لازم', label: 'لازم' },
                    { id: 'تكميلي', label: 'تكميلي' },
                    { id: 'resolved', label: 'تم الإصلاح' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActionFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                      actionFilter === f.id ? 'bg-[#0F5C4D] text-white' : 'text-[#475569]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Grouped Findings Sections */}
            <div className="space-y-6">
              {groupedSections.map(([sectionTitle, sectionDefects]) => (
                <section key={sectionTitle} className="space-y-3">
                  <div className="flex items-center justify-between border-b border-[#CBD5E1] pb-2">
                    <h2 className="text-base font-display font-bold text-[#0F172A]">{sectionLabel(sectionTitle)}</h2>
                    <span className="text-xs font-mono text-[#64748B]">{sectionDefects.length} ملاحظة</span>
                  </div>

                  <div className="space-y-4">
                    {sectionDefects.map((d) => {
                      const allPhotos = getDefectPhotos(d);
                      const primaryPhoto = allPhotos[0];
                      const extraPhotos = allPhotos.slice(1);
                      const hasAfter = Boolean(d.afterPhotoUrl || d.afterPhotoId);
                      const hasBottomRow = extraPhotos.length > 0 || hasAfter;
                      const act = getDefectActionType(d);
                      const actMeta = ACTION_TYPE_META[act];
                      const fType = getDefectFindingType(d);
                      const sec = getDefectSection(d);
                      return (
                        <article
                          key={d.id}
                          className="bg-white border border-[#E2E8F0] rounded-2xl p-5 md:p-6 print-break-inside-avoid space-y-5"
                        >
                          {/* Top Row: Primary Photo on Right (in RTL) in Fixed 3:4 Contain Frame beside Text on Left */}
                          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                            {primaryPhoto && (
                              <div className="md:col-span-4">
                                <div className="aspect-[3/4] w-full rounded-xl border border-[#E2E8F0] bg-[#F1F3F5] flex items-center justify-center overflow-hidden">
                                  <AnnotatedImage
                                    photoUrl={primaryPhoto.url}
                                    photoId={primaryPhoto.id}
                                    annotations={d.annotations}
                                    alt={d.title}
                                    fit="contain"
                                    publicVerifyCode={publicReport.verifyCode}
                                    onClick={() => openDefectLightbox(d, 0)}
                                    className="w-full h-full [&_img]:max-h-full [&_img]:w-full [&_img]:h-full cursor-zoom-in hover:opacity-95 transition-opacity"
                                  />
                                </div>
                              </div>
                            )}

                            <div className={`${primaryPhoto ? 'md:col-span-8' : 'md:col-span-12'} space-y-3`}>
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className={`font-semibold ${actMeta.textClass}`}>
                                  {actMeta.label}
                                </span>
                                <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                <span className="text-[#334155] font-medium">{fType}</span>
                                <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                <span className="text-[#475569]">{sectionLabel(sec)}</span>
                                {d.component && (
                                  <>
                                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                    <span className="text-[#475569]">{d.component}</span>
                                  </>
                                )}
                                <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                <span className="text-[#475569]">{reportLocationsLabel(d)}</span>
                                {d.sbcCode && (
                                  <>
                                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                    <span className="font-mono text-[#0F5C4D]">{d.sbcCode}</span>
                                  </>
                                )}
                              </div>

                              <h3 className="text-base font-display font-semibold text-[#0F172A]">{d.title}</h3>

                              {d.description && (
                                <p className="text-sm text-[#334155] leading-relaxed whitespace-pre-line">{d.description}</p>
                              )}

                              {d.recommendation && (
                                <div className="p-3.5 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
                                  <div className="text-[11px] font-semibold text-[#0F5C4D] mb-1">التوصية</div>
                                  <p className="text-xs text-[#334155] leading-relaxed whitespace-pre-line">{d.recommendation}</p>
                                </div>
                              )}

                              <div className="text-xs pt-1">
                                <span className="text-[#64748B]">حالة المتابعة: </span>
                                <span className={`font-semibold ${RESOLUTION_META[d.resolutionStatus].textClass}`}>
                                  {RESOLUTION_META[d.resolutionStatus].label}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Bottom Row: Full Card Width Strip for All Remaining Photos (+ Follow-up After Photo) */}
                          {hasBottomRow && (
                            <div className="pt-4 border-t border-[#E2E8F0] space-y-2">
                              <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                                <span className="font-semibold text-[#334155]">
                                  صور إضافية للملاحظة ({extraPhotos.length + (hasAfter ? 1 : 0)})
                                </span>
                                <span className="no-print">اضغط على أي صورة لعرضها مكبّرة</span>
                              </div>
                              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                                {extraPhotos.map((ph, pIdx) => (
                                  <div
                                    key={ph.id}
                                    className="relative aspect-[3/4] w-full rounded-xl border border-[#E2E8F0] bg-[#F1F3F5] flex items-center justify-center overflow-hidden"
                                  >
                                    <AnnotatedImage
                                      photoUrl={ph.url}
                                      photoId={ph.id}
                                      alt={`${d.title} - صورة ${pIdx + 2}`}
                                      fit="contain"
                                      publicVerifyCode={publicReport.verifyCode}
                                      onClick={() => openDefectLightbox(d, pIdx + 1)}
                                      className="w-full h-full [&_img]:max-h-full [&_img]:w-full [&_img]:h-full cursor-zoom-in hover:opacity-95 transition-opacity"
                                    />
                                  </div>
                                ))}

                                {hasAfter && (
                                  <div className="relative aspect-[3/4] w-full rounded-xl border border-[#16A34A]/50 bg-[#F1F3F5] flex items-center justify-center overflow-hidden">
                                    <AnnotatedImage
                                      photoUrl={d.afterPhotoUrl}
                                      photoId={d.afterPhotoId}
                                      alt={`${d.title} - بعد الإصلاح`}
                                      fit="contain"
                                      publicVerifyCode={publicReport.verifyCode}
                                      onClick={() => openDefectLightbox(d, allPhotos.length)}
                                      className="w-full h-full [&_img]:max-h-full [&_img]:w-full [&_img]:h-full cursor-zoom-in hover:opacity-95 transition-opacity"
                                    />
                                    <span className="pointer-events-none absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-[#16A34A]/90 text-[10px] font-semibold text-white">
                                      بعد الإصلاح
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>

            {/* Official Section: Inspected Rooms With No Defects */}
            {cleanRoomGroups.length > 0 && (
              <section className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-7 space-y-4 print-break-inside-avoid">
                <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
                  <div>
                    <h2 className="text-base font-display font-bold text-[#0F172A]">
                      فراغات فُحصت بدون ملاحظات
                    </h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      لم تظهر في هذه الفراغات ملاحظات وقت الزيارة.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold text-[#16A34A] tabular-nums shrink-0">
                    {publicReport.inspectedCleanRooms?.length || 0} فراغ سليم
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {cleanRoomGroups.map((grp) => (
                    <div
                      key={grp.floor}
                      className="p-3.5 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] space-y-1"
                    >
                      <div className="font-semibold text-[#0F172A]">{grp.floor}</div>
                      <div className="text-[#334155] leading-relaxed">{grp.rooms.join(' · ')}</div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      <SiteFooter maxWidthClass="max-w-5xl" />

      {lightboxState && publicReport && (
        <PhotoLightboxModal
          photos={lightboxState.photos}
          initialIndex={lightboxState.initialIndex}
          publicVerifyCode={publicReport.verifyCode}
          onClose={() => setLightboxState(null)}
        />
      )}

      {showPdfPreview && normalizedPublicMeta && publicReport && (
        <ReportPdfPreviewModal
          meta={normalizedPublicMeta}
          defects={defects}
          photoContext={{ publicVerifyCode: publicReport.verifyCode }}
          initialGrouping={grouping}
          autoDownloadOnReady={pdfAutoDownload}
          onClose={() => {
            setShowPdfPreview(false);
            setPdfAutoDownload(false);
          }}
        />
      )}
    </div>
  );
};
