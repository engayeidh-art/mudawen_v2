import { publicUrl } from '../lib/publicUrl';
import { sectionLabel } from '../data/notesLibraryV5';
import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { defectLocations, formatLocationLabel, hasNamedPlaces } from '../lib/defectLocations';
import { ActionType, FollowUpItemStatus } from '../types/mudawwin';
import { DEFAULT_REPORT_TEXT_DEFAULTS } from '../data/sbcCatalog';
import {
  BuiltReportDocument,
  ContentsRow,
  NumberedDefect,
  NumberedPhoto,
  PhotoAppendixItem,
} from '../lib/reportDocumentBuilder';

interface ReportA4DocumentProps {
  document: BuiltReportDocument;
  photoDataMap: Map<string, string>;
  coverPhotoDataUrl?: string | null;
  /** The engineer's public page, '' when there is none to show. */
  engineerPageUrl?: string;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

const ACTION_COLORS: Record<ActionType, { border: string; text: string; softBg: string; label: string }> = {
  طارئ: { border: '#DC2626', text: '#DC2626', softBg: '#FEF2F2', label: 'طارئ' },
  لازم: { border: '#EA580C', text: '#C2410C', softBg: '#FFF7ED', label: 'لازم' },
  تكميلي: { border: '#2563EB', text: '#1D4ED8', softBg: '#EFF6FF', label: 'تكميلي' },
};

function chunkArray<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function getAdaptiveTitleClass(text: string, variant: 'header' | 'footer'): string {
  const len = (text || '').trim().length;
  if (variant === 'header') {
    if (len <= 52) return 'text-[11px] leading-[1.3]';
    if (len <= 78) return 'text-[9.5px] leading-[1.25]';
    if (len <= 105) return 'text-[8.5px] leading-[1.2]';
    return 'text-[8px] leading-[1.15]';
  }
  if (len <= 58) return 'text-[10px] leading-[1.3]';
  if (len <= 85) return 'text-[9px] leading-[1.25]';
  return 'text-[8px] leading-[1.15]';
}

function estimateContentsRowHeight(row: ContentsRow): number {
  const len = (row.label || '').length;
  if (len > 84) return 54;
  if (len > 42) return 40;
  return 28;
}

/**
 * Height-based pagination for 02 المحتويات (A4 usable inner height = 981px):
 * - Header + thead + margins ≈ 90px
 * - Legend at bottom of last page ≈ 140px
 * - Fills page 1 to the bottom; if spilling to another page, guarantees at least 3 rows
 *   on the final page together with the Action Type Legend.
 */
function paginateContentsRows(rows: ContentsRow[]): ContentsRow[][] {
  if (rows.length === 0) return [[]];

  const MAX_HEIGHT_NO_LEGEND = 880;
  const MAX_HEIGHT_WITH_LEGEND = 740;
  const sumHeight = (list: ContentsRow[]) =>
    list.reduce((acc, r) => acc + estimateContentsRowHeight(r), 0);

  if (sumHeight(rows) <= MAX_HEIGHT_WITH_LEGEND) {
    return [rows];
  }

  const pages: ContentsRow[][] = [];
  let current: ContentsRow[] = [];
  let currentHeight = 0;

  for (const row of rows) {
    const rh = estimateContentsRowHeight(row);
    if (current.length > 0 && currentHeight + rh > MAX_HEIGHT_NO_LEGEND) {
      pages.push(current);
      current = [row];
      currentHeight = rh;
    } else {
      current.push(row);
      currentHeight += rh;
    }
  }
  if (current.length > 0) {
    pages.push(current);
  }

  // Ensure the last page has room for the legend
  while (pages.length > 0 && sumHeight(pages[pages.length - 1]) > MAX_HEIGHT_WITH_LEGEND) {
    const last = pages[pages.length - 1];
    if (last.length <= 1) break;
    const moved: ContentsRow[] = [];
    while (last.length > 1 && sumHeight(last) > MAX_HEIGHT_WITH_LEGEND) {
      moved.unshift(last.pop()!);
    }
    pages.push(moved);
  }

  // Guarantee at least 3 rows on the last page alongside the legend when possible
  if (pages.length >= 2) {
    const prev = pages[pages.length - 2];
    const last = pages[pages.length - 1];
    while (last.length < 3 && prev.length > 3) {
      const candidate = prev[prev.length - 1];
      if (sumHeight(last) + estimateContentsRowHeight(candidate) > MAX_HEIGHT_WITH_LEGEND) {
        break;
      }
      last.unshift(prev.pop()!);
    }
  }

  return pages;
}

const PageFrame: React.FC<{
  pageNumber: number;
  totalPages: number;
  headerTitle?: string;
  reportTitle: string;
  verifyCode: string;
  isCover?: boolean;
  children: React.ReactNode;
}> = ({ pageNumber, totalPages, headerTitle, reportTitle, verifyCode, isCover, children }) => {
  const resolvedHeaderText = headerTitle || reportTitle;
  const headerSizeClass = getAdaptiveTitleClass(resolvedHeaderText, 'header');
  const footerSizeClass = getAdaptiveTitleClass(reportTitle, 'footer');

  return (
    <section
      data-pdf-page="true"
      dir="rtl"
      className="w-[794px] h-[1123px] bg-[#FFFFFF] text-[#0F172A] relative flex flex-col overflow-hidden shrink-0 shadow-md border border-[#E2E8F0] print:shadow-none print:border-none"
      style={{ fontFamily: '"IBM Plex Sans Arabic", "Tajawal", sans-serif' }}
    >
      {!isCover && (
        <header className="h-[52px] px-[40px] border-b border-[#E2E8F0] flex items-center justify-between gap-3 shrink-0 bg-[#FFFFFF]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1 whitespace-nowrap">
            <span className="text-[11px] font-bold tracking-wide text-[#0F5C4D] shrink-0">مدوّن</span>
            <span className="text-[#CBD5E1] shrink-0">|</span>
            <span className={`min-w-0 flex-1 truncate pb-[3px] -mb-[3px] font-semibold text-[#334155] ${headerSizeClass}`}>
              {resolvedHeaderText}
            </span>
          </div>
          <div className="text-[10px] font-mono text-[#64748B] shrink-0" dir="ltr">
            {verifyCode || 'DRAFT'}
          </div>
        </header>
      )}

      <div className={`flex-1 min-h-0 flex flex-col ${isCover ? 'p-[42px]' : 'px-[40px] py-[24px]'}`}>
        {children}
      </div>

      {!isCover && (
        <footer className="h-[42px] px-[40px] border-t border-[#E2E8F0] flex items-center justify-between gap-4 text-[#64748B] shrink-0 bg-[#FFFFFF]">
          <span className={`flex-1 min-w-0 break-words ${footerSizeClass}`}>{reportTitle}</span>
          <span className="text-[10px] font-mono tabular-nums shrink-0 whitespace-nowrap">
            صفحة {pageNumber} من {totalPages}
          </span>
        </footer>
      )}
    </section>
  );
};

const FOLLOWUP_BADGE_COLORS: Record<FollowUpItemStatus, { bg: string; border: string; text: string }> = {
  done: { bg: '#DCFCE7', border: '#16A34A', text: '#15803D' },
  partial: { bg: '#FEF3C7', border: '#D97706', text: '#B45309' },
  not_done: { bg: '#FEE2E2', border: '#DC2626', text: '#B91C1C' },
};

/** A photo that fills its frame. Landscape and marked-up photos are shown whole so nothing is cut off. */
const FramedPhoto: React.FC<{
  photo: NumberedPhoto;
  src: string;
  label: string;
  className: string;
  small?: boolean;
}> = ({ photo, src, label, className, small }) => {
  const [whole, setWhole] = useState(false);
  const marked = Boolean(photo.annotations?.length);
  return (
    <div className={`relative rounded-[8px] overflow-hidden border border-[#CBD5E1] bg-[#F1F3F5] ${className}`}>
      <img
        src={src}
        alt={`صورة ${photo.code}`}
        onLoad={(e) => setWhole(e.currentTarget.naturalWidth > e.currentTarget.naturalHeight)}
        className={`w-full h-full block ${whole || marked ? 'object-contain' : 'object-cover'}`}
      />
      <div className="absolute bottom-0 inset-x-0 px-[7px] py-[3px] bg-[#0F172A]/85 text-[#FFFFFF] flex items-center justify-between gap-[6px]">
        <span className={`min-w-0 font-semibold leading-[1.35] ${small ? 'text-[8.5px] line-clamp-2' : 'text-[9.5px]'}`}>
          {label}
        </span>
        <span dir="ltr" className={`shrink-0 font-mono font-bold ${small ? 'text-[9px]' : 'text-[10px]'}`}>
          {photo.code}
        </span>
      </div>
    </div>
  );
};

/** Finding card of the first report: one-line header, text with no gap, a large photo and up to three beside it. */
const FindingCard: React.FC<{
  item: NumberedDefect;
  photoDataMap: Map<string, string>;
  appendixPages?: [number, number];
}> = ({ item, photoDataMap, appendixPages }) => {
  const colors = ACTION_COLORS[item.actionType];
  const mainSrc = item.mainPhoto ? photoDataMap.get(item.mainPhoto.id) || '' : '';
  const others = item.inlineRowPhotos
    .map((ph) => ({ ph, src: photoDataMap.get(ph.id) || '' }))
    .filter((p) => Boolean(p.src));
  const rest = item.overflowPhotos;
  const description = (item.defect.description || '').trim();
  const recommendation =
    (item.defect.recommendation || '').trim();
  const long = description.length + recommendation.length > 380;
  const places = defectLocations(item.defect).length;
  const named = hasNamedPlaces(item.defect);

  return (
    <article className="h-[480px] border border-[#CBD5E1] rounded-[10px] bg-[#FFFFFF] px-[16px] py-[14px] flex flex-col overflow-hidden">
      <div className="flex items-center gap-[10px] pb-[9px] border-b border-[#E2E8F0] shrink-0">
        <div
          className="w-[30px] h-[30px] rounded-[7px] flex items-center justify-center font-mono font-bold text-[13px] tabular-nums shrink-0"
          style={{ border: `2px solid ${colors.border}`, color: colors.text, backgroundColor: colors.softBg }}
        >
          {item.defectNumber}
        </div>
        <h3
          className={`flex-1 min-w-0 font-bold text-[#0F172A] leading-[1.45] line-clamp-2 pb-[5px] -mb-[5px] ${
            item.defect.title.length > 48 ? 'text-[12px]' : 'text-[14px]'
          }`}
        >
          {item.defect.title}
        </h3>
        <span className="text-[11px] text-[#475569] truncate max-w-[270px] shrink-0">
          {named ? (places === 2 ? 'مكانان' : `${places} أماكن`) : item.locationLabel}
          {item.component ? ` › ${item.component}` : ''}
        </span>
        <span
          className="text-[11px] font-bold px-[8px] py-[2px] rounded-[4px] shrink-0"
          style={{ color: colors.text, backgroundColor: colors.softBg, border: `1px solid ${colors.border}` }}
        >
          {colors.label}
        </span>
      </div>

      <div className="flex-1 min-h-0 pt-[11px] flex gap-[14px]">
        <div className="flex-1 min-w-0 min-h-0 flex flex-col">
          <div className="shrink-0">
            {description && (
              <>
            <div className="text-[10px] font-bold text-[#64748B] mb-[2px]">الوصف</div>
            <p
              className={`text-[#1E293B] whitespace-pre-line ${
                long ? 'text-[10.5px] leading-[1.55] line-clamp-6' : 'text-[12px] leading-[1.65] line-clamp-5'
              }`}
            >
              {description}
            </p>
              </>
            )}
            <div className="mt-[8px] rounded-[7px] bg-[#F8FAFC] border border-[#E2E8F0] px-[11px] py-[8px]">
              {recommendation && (
                <>
              <div className="text-[10px] font-bold text-[#0F5C4D] mb-[2px]">التوصية</div>
              <p
                className={`text-[#334155] ${
                  long ? 'text-[10.5px] leading-[1.5] line-clamp-5' : 'text-[11.5px] leading-[1.6] line-clamp-5'
                }`}
              >
                {recommendation}
              </p>
                </>
              )}
              <div className="mt-[6px] pt-[5px] border-t border-[#E2E8F0] flex items-center justify-between gap-2 text-[10px] font-semibold text-[#334155]">
                <span className="shrink-0 whitespace-nowrap">
                  القسم: <span className="text-[#0F172A]">{sectionLabel(item.section)}</span>
                </span>
                <span className="min-w-0 truncate text-[#475569]">
                  المرجع: <span className="text-[#0F5C4D]">{item.reference || '—'}</span>
                </span>
              </div>
            </div>
            {named && (
              <div className="mt-[7px] text-[10.5px] leading-[1.6] text-[#334155]">
                <span className="font-bold text-[#0F172A]">الأماكن:</span> {item.locationLabel}
              </div>
            )}
            {rest.length > 0 && (
              <div className="mt-[6px] text-[10.5px] font-semibold text-[#0F5C4D]">
                {rest.length > 1 ? (
                  <>
                    بقية الصور ({rest.length}): من <bdi className="font-bold">{rest[0].code}</bdi> إلى{' '}
                    <bdi className="font-bold">{rest[rest.length - 1].code}</bdi>
                  </>
                ) : (
                  <>
                    بقية الصور: صورة <bdi className="font-bold">{rest[0].code}</bdi>
                  </>
                )}{' '}
                — راجع ملحق الصور
                {appendixPages
                  ? appendixPages[0] === appendixPages[1]
                    ? `، صفحة ${appendixPages[0]}`
                    : `، الصفحات ${appendixPages[0]} إلى ${appendixPages[1]}`
                  : ''}
              </div>
            )}
          </div>

          {others.length > 0 && (
            <div className="flex-1 min-h-0 mt-[9px] flex items-end">
              <div
                className={`w-full h-full grid gap-[8px] ${
                  others.length > 2 ? 'max-h-[186px] grid-cols-3' : 'max-h-[250px] grid-cols-2'
                }`}
              >
                {others.map(({ ph, src }) => (
                  <FramedPhoto
                    key={ph.id}
                    photo={ph}
                    src={src}
                    label={ph.room || ph.floor}
                    className="h-full min-h-0"
                    small
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {item.mainPhoto && mainSrc && (
          <FramedPhoto
            photo={item.mainPhoto}
            src={mainSrc}
            label={formatLocationLabel(item.mainPhoto.floor, item.mainPhoto.room)}
            className={`shrink-0 h-full ${others.length > 0 ? 'w-[248px]' : 'w-[292px]'}`}
          />
        )}
      </div>
    </article>
  );
};

const FixedDefectCard: React.FC<{
  item: NumberedDefect;
  photoDataMap: Map<string, string>;
  isFollowUp?: boolean;
  followUpReason?: string;
}> = ({ item, photoDataMap, isFollowUp, followUpReason }) => {
  const colors = ACTION_COLORS[item.actionType];
  const mainSrc = item.mainPhoto ? photoDataMap.get(item.mainPhoto.id) || '' : '';
  const hasMainPhoto = Boolean(item.mainPhoto && mainSrc);
  const afterSrc = item.followUpAfterPhoto ? photoDataMap.get(item.followUpAfterPhoto.id) || '' : '';
  const fuStatus = item.followUpStatus || 'not_done';
  const fuBadge = FOLLOWUP_BADGE_COLORS[fuStatus];

  return (
    <article className="h-[472px] border border-[#CBD5E1] rounded-[10px] bg-[#FFFFFF] p-[16px] flex flex-col justify-between overflow-hidden">
      {/* Top Row: Bordered Number Box + Action/Finding Labels + Location (+ Follow-Up Status Badge) */}
      <div className="flex items-center justify-between gap-3 pb-[10px] border-b border-[#E2E8F0] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            className="w-[34px] h-[34px] rounded-[7px] flex items-center justify-center font-mono font-bold text-[14px] tabular-nums shrink-0"
            style={{
              border: `2px solid ${colors.border}`,
              color: colors.text,
              backgroundColor: colors.softBg,
            }}
          >
            {item.defectNumber}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[11px] leading-tight">
              <span
                className="font-bold px-[7px] py-[2px] rounded-[4px]"
                style={{
                  color: colors.text,
                  backgroundColor: colors.softBg,
                  border: `1px solid ${colors.border}`,
                }}
              >
                {colors.label}
              </span>
              <span className="font-semibold text-[#334155]">{item.findingType}</span>
              <span className="text-[#CBD5E1]">·</span>
              <span className="text-[#475569] truncate">
                {item.locationLabel}
                {item.component ? ` › ${item.component}` : ''}
              </span>
            </div>
            <h3 className="text-[13.5px] font-bold text-[#0F172A] mt-[4px] truncate">
              {item.defect.title}
            </h3>
          </div>
        </div>

        {isFollowUp && item.followUpStatusLabel && (
          <div className="shrink-0 text-left max-w-[210px]">
            <div
              className="inline-block px-[11px] py-[5px] rounded-[6px] text-[12px] font-extrabold leading-tight"
              style={{
                backgroundColor: fuBadge.bg,
                border: `1.5px solid ${fuBadge.border}`,
                color: fuBadge.text,
              }}
            >
              {item.followUpStatusLabel}
            </div>
            {fuStatus !== 'done' && (followUpReason || item.followUpNote) && (
              <div
                className="text-[10px] font-semibold mt-[3px] truncate"
                style={{ color: fuBadge.text }}
              >
                السبب: {followUpReason || item.followUpNote}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Follow-Up Mode: Side-by-Side Before & After Photos (NO slider) + Concise Text */}
      {isFollowUp ? (
        <div className="flex-1 min-h-0 py-[10px] flex flex-col justify-between gap-[10px]">
          <div className="grid grid-cols-2 gap-[12px] h-[220px] shrink-0">
            {/* Before Photo */}
            <div className="flex flex-col min-h-0 rounded-[8px] border border-[#CBD5E1] overflow-hidden bg-[#F8FAFC]">
              <div className="px-[8px] py-[4px] bg-[#F1F5F9] border-b border-[#E2E8F0] text-[10px] font-bold text-[#334155] flex items-center justify-between">
                <span>قبل المعالجة (الفحص الأول)</span>
                {item.mainPhoto && <span className="font-mono text-[#64748B]" dir="ltr">{item.mainPhoto.code}</span>}
              </div>
              <div className="flex-1 min-h-0 bg-[#F1F5F9]">
                {hasMainPhoto ? (
                  <img src={mainSrc} alt="قبل المعالجة" className="w-full h-full object-cover block" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[10.5px] text-[#94A3B8]">
                    لا توجد صورة سابقة
                  </div>
                )}
              </div>
            </div>

            {/* After Photo */}
            <div className="flex flex-col min-h-0 rounded-[8px] border border-[#CBD5E1] overflow-hidden bg-[#F8FAFC]">
              <div className="px-[8px] py-[4px] bg-[#ECFDF5] border-b border-[#A7F3D0] text-[10px] font-bold text-[#0F5C4D] flex items-center justify-between">
                <span>بعد المتابعة</span>
                {item.followUpStatusLabel && <span>{item.followUpStatusLabel}</span>}
              </div>
              <div className="flex-1 min-h-0 bg-[#F1F5F9]">
                {afterSrc ? (
                  <img src={afterSrc} alt="بعد المتابعة" className="w-full h-full object-cover block" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[10.5px] text-[#94A3B8]">
                    لم تُرفق صورة بعد المتابعة
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-0 flex flex-col justify-between gap-[6px]">
            <div className="overflow-hidden">
              <div className="text-[10px] font-bold text-[#64748B] mb-[2px]">وصف الملاحظة الأصلية</div>
              <p className="text-[11px] leading-[1.55] text-[#1E293B] line-clamp-2">
                {item.defect.description || item.defect.title}
              </p>
            </div>
            <div className="rounded-[7px] bg-[#F8FAFC] border border-[#E2E8F0] px-[10px] py-[7px] flex items-center justify-between gap-3 text-[10.5px]">
              <div className="min-w-0 flex-1 truncate text-[#334155]">
                <strong className="text-[#0F5C4D]">
                  {fuStatus !== 'done' && followUpReason ? 'السبب / ملاحظة المتابعة: ' : 'ملاحظة المتابعة: '}
                </strong>
                {followUpReason && item.followUpNote && item.followUpNote !== followUpReason
                  ? `${followUpReason} — ${item.followUpNote}`
                  : followUpReason ||
                    item.followUpNote ||
                    (fuStatus === 'done'
                      ? 'تم التحقق ميدانياً من اكتمال المعالجة.'
                      : 'الملاحظة لا تزال قائمة وتحتاج استكمال المعالجة.')}
              </div>
              <span className="text-[#475569] shrink-0">القسم: <strong>{sectionLabel(item.section)}</strong></span>
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
};

export const ReportA4Document: React.FC<ReportA4DocumentProps> = ({
  document: docModel,
  photoDataMap,
  coverPhotoDataUrl,
  engineerPageUrl,
  containerRef,
}) => {
  const { meta } = docModel;
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  const verifyUrl = meta.verifyCode
    ? publicUrl(`verify/${meta.verifyCode}`)
    : publicUrl('verify');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(verifyUrl, {
      width: 240,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [verifyUrl]);

  const resolvedCoverSrc =
    coverPhotoDataUrl ||
    (docModel.defaultCoverPhoto ? photoDataMap.get(docModel.defaultCoverPhoto.id) || '' : '');

  const isFollowUp = Boolean(docModel.followUpVisit);

  // Paginate Contents dynamically based on actual available A4 height
  const contentsChunks: ContentsRow[][] = paginateContentsRows(docModel.contentsRows);

  // Paginate Remaining Repairs (ONLY in Follow-Up report — 18 rows per page)
  const remainingRepairsPages: NumberedDefect[][] =
    isFollowUp && docModel.remainingRepairs.length > 0
      ? chunkArray(docModel.remainingRepairs, 16)
      : [];

  // Paginate Defects: FIXED 2 defects per page
  const defectPages: NumberedDefect[][] = chunkArray(docModel.numberedDefects, 2);

  // Clean rooms page (optional — shown when at least 1 clean room exists in initial report)
  const hasCleanRoomsPage = !isFollowUp && docModel.cleanRoomGroups.length > 0;

  // Paginate Photo Appendix: 6 photos per page (2 cols x 3 rows — initial report only)
  const appendixPages: PhotoAppendixItem[][] = isFollowUp ? [] : chunkArray(docModel.appendixItems, 6);

  // Calculate exact total page count
  const totalPages =
    1 + // Cover
    1 + // 01 Executive Summary
    contentsChunks.length + // 02 Contents
    remainingRepairsPages.length + // Remaining Repairs (Follow-up ONLY)
    defectPages.length + // Findings (2 per page)
    (hasCleanRoomsPage ? 1 : 0) + // Clean Rooms
    appendixPages.length + // Photo Appendix
    1; // Terms & End of Report

  // First and last photo-appendix pages that hold a finding's remaining photos
  const appendixPagesOf = (item: NumberedDefect): [number, number] | undefined => {
    const first = item.overflowPhotos[0];
    const at = first
      ? docModel.appendixItems.findIndex(
          (ap) => ap.defectNumber === item.defectNumber && ap.photo.code === first.code
        )
      : -1;
    if (at < 0 || appendixPages.length === 0) return undefined;
    const start = totalPages - appendixPages.length;
    return [start + Math.floor(at / 6), start + Math.floor((at + item.overflowPhotos.length - 1) / 6)];
  };

  let currentPageNo = 0;
  const nextPage = () => {
    currentPageNo += 1;
    return currentPageNo;
  };

  const propertySummaryLine = [
    meta.propertyType || 'مبنى سكني',
    meta.areaSqm ? `المساحة ${meta.areaSqm} م²` : '',
    meta.buildingAgeYears !== undefined && meta.buildingAgeYears > 0
      ? `عمر المبنى ${meta.buildingAgeYears} سنة`
      : '',
  ]
    .filter(Boolean)
    .join(' — ');

  const addressSummaryLine = [
    meta.city,
    meta.district ? `حي ${meta.district}` : '',
    meta.deedNumber ? `صك رقم ${meta.deedNumber}` : '',
  ]
    .filter(Boolean)
    .join(' — ');

  const issueDateStr = meta.firstIssuedAt ? meta.firstIssuedAt.slice(0, 10) : meta.inspectionDate || '—';

  return (
    <div ref={containerRef} className="keep-light flex flex-col items-center gap-6">
      {/* ==================== PAGE 1: COVER ==================== */}
      {(() => {
        const pNo = nextPage();
        return (
          <PageFrame
            key="page-cover"
            pageNumber={pNo}
            totalPages={totalPages}
            reportTitle={meta.title}
            verifyCode={meta.verifyCode}
            isCover
          >
            {/* Top Architectural Accent Bar */}
            <div className="flex items-center justify-between pb-[20px] border-b-2 border-[#0F5C4D]">
              <div className="flex items-center gap-[14px]">
                {meta.companyLogoUrl && (
                  <img
                    src={meta.companyLogoUrl}
                    alt={meta.companyName || 'شعار الشركة'}
                    className="max-h-[54px] max-w-[150px] object-contain block"
                  />
                )}
                <div>
                <div className="text-[13px] font-bold text-[#0F5C4D] tracking-wide">
                  {meta.companyLogoUrl || meta.companyName ? meta.companyName || '' : 'مدوّن'}
                </div>
                <div className="text-[11px] text-[#64748B] mt-[2px]">
                  {docModel.followUpVisit
                    ? `تقرير زيارة المتابعة رقم ${docModel.followUpVisit.visitNumber}`
                    : 'تقرير فحص مبنى سكني'}
                </div>
                </div>
              </div>
              <div className="text-left text-[11px] text-[#475569] font-mono">
                <div>
                  {docModel.followUpVisit
                    ? `تاريخ المتابعة: ${docModel.followUpVisit.date}`
                    : `الإصدار رقم ${meta.revisionNumber || 1}`}
                </div>
                <div className="text-[#64748B]">{issueDateStr}</div>
              </div>
            </div>

            {/* Cover Title */}
            <div className="pt-[28px] pb-[20px] space-y-[12px]">
              <div className="text-[12px] font-semibold text-[#0F5C4D]">
                {meta.propertyType || 'مبنى سكني'}
                {meta.city ? ` · ${meta.city}` : ''}
                {meta.district ? `، ${meta.district}` : ''}
              </div>
              <h1 className="text-[30px] font-bold text-[#0F172A] leading-[1.35]">
                {docModel.followUpVisit
                  ? `تقرير متابعة #${docModel.followUpVisit.visitNumber} — ${meta.title}`
                  : meta.title}
              </h1>
            </div>

            {/* Facade / Cover Hero Photo */}
            <div className="flex-1 min-h-0 py-[10px]">
              {resolvedCoverSrc ? (
                <div className="w-full h-full rounded-[12px] overflow-hidden border border-[#CBD5E1] bg-[#F8FAFC]">
                  <img
                    src={resolvedCoverSrc}
                    alt="صورة واجهة العقار"
                    className="w-full h-full object-cover block"
                  />
                </div>
              ) : (
                <div className="w-full h-full rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] flex flex-col items-center justify-center text-center p-10">
                  <div className="w-[64px] h-[3px] bg-[#0F5C4D] mb-4" />
                  <div className="text-[15px] font-bold text-[#0F172A]">{meta.title}</div>
                  <div className="text-[12px] text-[#64748B] mt-2">
                    {addressSummaryLine || 'تقرير فحص'}
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Property & Verification QR Strip (Engineer details live in Page 2 & Final Page) */}
            <div className="pt-[22px] mt-[12px] border-t border-[#CBD5E1] flex items-end justify-between gap-6">
              <div className="space-y-[5px] text-[12px] min-w-0 flex-1">
                <div className="text-[10.5px] font-semibold text-[#0F5C4D]">بيانات العقار</div>
                <div className="text-[14px] font-bold text-[#0F172A]">{propertySummaryLine || meta.propertyType || 'مبنى سكني'}</div>
                {addressSummaryLine && <div className="text-[#475569]">{addressSummaryLine}</div>}
              </div>

              <div className="flex items-center gap-[14px] p-[10px] rounded-[10px] border border-[#E2E8F0] bg-[#F8FAFC]">
                <div className="text-left space-y-[3px]">
                  <div className="text-[10px] font-semibold text-[#0F5C4D]">امسح للتحقق</div>
                  <div className="text-[10.5px] font-mono font-bold text-[#0F172A]" dir="ltr">
                    {meta.verifyCode || '—'}
                  </div>
                </div>
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="QR Verification"
                    className="w-[82px] h-[82px] rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] block"
                  />
                ) : (
                  <div className="w-[82px] h-[82px] rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF]" />
                )}
              </div>
            </div>
          </PageFrame>
        );
      })()}

      {/* ==================== PAGE 2: 01 ملخص النتائج ==================== */}
      {(() => {
        const pNo = nextPage();
        return (
          <PageFrame
            key="page-summary"
            pageNumber={pNo}
            totalPages={totalPages}
            headerTitle="01 ملخص النتائج"
            reportTitle={meta.title}
            verifyCode={meta.verifyCode}
          >
            <div className="flex items-baseline gap-3 pb-[14px] border-b-2 border-[#0F172A]">
              <span className="text-[24px] font-mono font-bold text-[#0F5C4D]">01</span>
              <h2 className="text-[20px] font-bold text-[#0F172A]">ملخص النتائج</h2>
            </div>

            {/* KPI Counts Strip (4 cards: Total, Urgent, Required, Complementary) */}
            <div className="grid grid-cols-4 gap-[12px] mt-[18px]">
              <div className="p-[12px] rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] text-center">
                <div className="text-[10.5px] text-[#475569]">إجمالي الملاحظات</div>
                <div className="text-[24px] font-mono font-bold text-[#0F172A] mt-[4px]">{docModel.counts.total}</div>
              </div>
              <div className="p-[12px] rounded-[8px] border border-[#DC2626]/40 bg-[#FEF2F2] text-center">
                <div className="text-[10.5px] font-semibold text-[#DC2626]">طارئ</div>
                <div className="text-[24px] font-mono font-bold text-[#DC2626] mt-[4px]">{docModel.counts.urgent}</div>
              </div>
              <div className="p-[12px] rounded-[8px] border border-[#EA580C]/40 bg-[#FFF7ED] text-center">
                <div className="text-[10.5px] font-semibold text-[#C2410C]">لازم</div>
                <div className="text-[24px] font-mono font-bold text-[#C2410C] mt-[4px]">{docModel.counts.required}</div>
              </div>
              <div className="p-[12px] rounded-[8px] border border-[#2563EB]/40 bg-[#EFF6FF] text-center">
                <div className="text-[10.5px] font-semibold text-[#1D4ED8]">تكميلي</div>
                <div className="text-[24px] font-mono font-bold text-[#1D4ED8] mt-[4px]">{docModel.counts.complementary}</div>
              </div>
            </div>

            {/* Project & Engineer Metadata Table */}
            <div className="mt-[20px]">
              <div className="text-[12px] font-bold text-[#0F172A] mb-[8px]">بيانات العقار والفحص</div>
              <table className="w-full border-collapse text-[12px] border border-[#CBD5E1]">
                <tbody>
                  <tr className="border-b border-[#E2E8F0]">
                    <td className="w-[150px] bg-[#F8FAFC] px-[14px] py-[9px] font-bold text-[#334155] border-l border-[#E2E8F0]">
                      العقار
                    </td>
                    <td className="px-[14px] py-[9px] text-[#0F172A]">{propertySummaryLine || '—'}</td>
                  </tr>
                  <tr className="border-b border-[#E2E8F0]">
                    <td className="bg-[#F8FAFC] px-[14px] py-[9px] font-bold text-[#334155] border-l border-[#E2E8F0]">
                      العنوان
                    </td>
                    <td className="px-[14px] py-[9px] text-[#0F172A]">{addressSummaryLine || '—'}</td>
                  </tr>
                  <tr className="border-b border-[#E2E8F0]">
                    <td className="bg-[#F8FAFC] px-[14px] py-[9px] font-bold text-[#334155] border-l border-[#E2E8F0]">
                      المشروع
                    </td>
                    <td className="px-[14px] py-[9px] text-[#0F172A] font-semibold">{meta.title}</td>
                  </tr>
                  <tr className="border-b border-[#E2E8F0]">
                    <td className="bg-[#F8FAFC] px-[14px] py-[9px] font-bold text-[#334155] border-l border-[#E2E8F0]">
                      المهندس
                    </td>
                    <td className="px-[14px] py-[9px] text-[#0F172A]">
                      م. {meta.engineerName}
                      {meta.engineerSpecialty ? ` — ${meta.engineerSpecialty}` : ''}
                    </td>
                  </tr>
                  <tr className="border-b border-[#E2E8F0]">
                    <td className="bg-[#F8FAFC] px-[14px] py-[9px] font-bold text-[#334155] border-l border-[#E2E8F0]">
                      تاريخ الفحص
                    </td>
                    <td className="px-[14px] py-[9px] font-mono text-[#0F172A]">{meta.inspectionDate || '—'}</td>
                  </tr>
                  <tr>
                    <td className="bg-[#F8FAFC] px-[14px] py-[9px] font-bold text-[#334155] border-l border-[#E2E8F0]">
                      رقم العضوية
                    </td>
                    <td className="px-[14px] py-[9px] font-mono font-semibold text-[#0F5C4D]">
                      {meta.engineerSceNumber || '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Follow-Up Completion Percentage Summary (Follow-Up Report ONLY) */}
            {docModel.followUpVisit && docModel.followUpStats ? (
              <div className="mt-[16px] p-[14px] rounded-[10px] border-2 border-[#0F5C4D]/35 bg-[#F0FDF4]/60 space-y-[10px]">
                <div className="flex items-center justify-between">
                  <div className="text-[12.5px] font-bold text-[#0F5C4D]">
                    نسبة إنجاز المعالجة — زيارة المتابعة #{docModel.followUpVisit.visitNumber} ({docModel.followUpVisit.date})
                  </div>
                  <div className="text-[18px] font-mono font-bold text-[#15803D]">
                    {docModel.followUpStats.overall.percent}% ({docModel.followUpStats.overall.done}/{docModel.followUpStats.overall.total})
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-[10px] text-[11px]">
                  {(['طارئ', 'لازم', 'تكميلي'] as ActionType[]).map((at) => {
                    const b = docModel.followUpStats!.byActionType[at];
                    const c = ACTION_COLORS[at];
                    return (
                      <div
                        key={at}
                        className="p-[9px] rounded-[7px] bg-[#FFFFFF] border"
                        style={{ borderColor: `${c.border}55` }}
                      >
                        <div className="flex items-center justify-between mb-[4px]">
                          <span className="font-bold" style={{ color: c.text }}>{at}</span>
                          <span className="font-mono font-bold text-[#0F172A]">{b.percent}%</span>
                        </div>
                        <div className="text-[10px] text-[#475569] font-mono">
                          تمت: {b.done} · جزئياً: {b.partial} · متبقية: {b.notDone}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {docModel.followUpVisit.summaryNote && (
                  <p className="text-[11px] text-[#334155] leading-[1.6] pt-[6px] border-t border-[#16A34A]/20">
                    {docModel.followUpVisit.summaryNote}
                  </p>
                )}
              </div>
            ) : (
              <>
                {/* Custom Introduction or Executive Summary Note */}
                {(meta.summaryNote || meta.reportTextDefaults?.introduction) && (
                  <div className="mt-[20px] p-[14px] rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="text-[11.5px] font-bold text-[#0F5C4D] mb-[4px]">
                      {meta.summaryNote ? 'الملخص' : 'المقدمة'}
                    </div>
                    <p className="text-[11.5px] leading-[1.7] text-[#334155] whitespace-pre-line">
                      {meta.summaryNote || meta.reportTextDefaults?.introduction}
                    </p>
                  </div>
                )}
              </>
            )}
          </PageFrame>
        );
      })()}

      {/* ==================== PAGE 3+: 02 المحتويات ==================== */}
      {contentsChunks.map((rows, chunkIdx) => {
        const pNo = nextPage();
        const isLastContentsChunk = chunkIdx === contentsChunks.length - 1;
        return (
          <PageFrame
            key={`page-contents-${chunkIdx}`}
            pageNumber={pNo}
            totalPages={totalPages}
            headerTitle="02 المحتويات"
            reportTitle={meta.title}
            verifyCode={meta.verifyCode}
          >
            <div className="flex items-baseline justify-between gap-3 pb-[12px] border-b-2 border-[#0F172A]">
              <div className="flex items-baseline gap-3 min-w-0">
                <span className="text-[24px] font-mono font-bold text-[#0F5C4D] shrink-0">02</span>
                <h2 className="text-[20px] font-bold text-[#0F172A] whitespace-nowrap">
                  المحتويات {contentsChunks.length > 1 ? `(${chunkIdx + 1}/${contentsChunks.length})` : ''}
                </h2>
              </div>
            </div>

            <div className="mt-[14px] flex-1 min-h-0">
              <table className="w-full border-collapse text-[11px] leading-[1.35] border border-[#CBD5E1]">
                <thead>
                  <tr className="bg-[#F1F5F9] text-[#334155] border-b border-[#CBD5E1] h-[30px]">
                    <th className="text-right px-[10px] py-[6px] font-bold">
                      {docModel.groupingMode === 'room' ? 'الدور › الفراغ' : 'القسم الهندسي'}
                    </th>
                    <th className="w-[62px] text-center px-[6px] py-[6px] font-bold text-[#DC2626]">طارئ</th>
                    <th className="w-[62px] text-center px-[6px] py-[6px] font-bold text-[#C2410C]">لازم</th>
                    <th className="w-[62px] text-center px-[6px] py-[6px] font-bold text-[#1D4ED8]">تكميلي</th>
                    <th className="w-[96px] text-center px-[6px] py-[6px] font-bold text-[#0F172A]">أرقام الملاحظات</th>
                    <th className="w-[60px] text-center px-[6px] py-[6px] font-bold text-[#15803D]">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center py-[24px] text-[#64748B]">
                        لا توجد ملاحظات مسجلة في هذا التقرير.
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => (
                      <tr key={row.key} className="border-b border-[#E2E8F0] h-[28px]">
                        <td className="px-[10px] py-[4px] font-semibold text-[#0F172A]">{row.label}</td>
                        <td className="text-center px-[6px] py-[4px] font-mono font-bold text-[#DC2626]">
                          {row.urgentCount > 0 ? row.urgentCount : '—'}
                        </td>
                        <td className="text-center px-[6px] py-[4px] font-mono font-bold text-[#C2410C]">
                          {row.requiredCount > 0 ? row.requiredCount : '—'}
                        </td>
                        <td className="text-center px-[6px] py-[4px] font-mono font-bold text-[#1D4ED8]">
                          {row.complementaryCount > 0 ? row.complementaryCount : '—'}
                        </td>
                        <td className="text-center px-[6px] py-[4px] font-mono text-[#334155]">
                          {row.isClean ? '—' : row.numberRange}
                        </td>
                        <td className="text-center px-[6px] py-[4px] font-bold text-[#15803D]">
                          {row.isClean ? '✓' : `${row.totalCount}`}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Action Type Legend (bottom of Contents) */}
            {isLastContentsChunk && (
              <div className="mt-[16px] pt-[14px] border-t border-[#CBD5E1] shrink-0">
                <div className="text-[12px] font-bold text-[#0F172A] mb-[10px]">دليل نوع الإجراء</div>
                <div className="grid grid-cols-3 gap-[10px] text-[10.5px]">
                  <div className="p-[10px] rounded-[7px] border border-[#DC2626]/40 bg-[#FEF2F2]">
                    <div className="font-bold text-[#DC2626] mb-[3px]">طارئ</div>
                    <p className="text-[#475569] leading-[1.5]">
                      خطر على السلامة أو المبنى، ويُعالج فورًا.
                    </p>
                  </div>
                  <div className="p-[10px] rounded-[7px] border border-[#EA580C]/40 bg-[#FFF7ED]">
                    <div className="font-bold text-[#C2410C] mb-[3px]">لازم</div>
                    <p className="text-[#475569] leading-[1.5]">
                      عيب يلزم إصلاحه قبل الاستلام أو السكن.
                    </p>
                  </div>
                  <div className="p-[10px] rounded-[7px] border border-[#2563EB]/40 bg-[#EFF6FF]">
                    <div className="font-bold text-[#1D4ED8] mb-[3px]">تكميلي</div>
                    <p className="text-[#475569] leading-[1.5]">
                      تحسين لجودة التشطيب.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </PageFrame>
        );
      })}

      {/* ==================== REMAINING REPAIRS LIST (FOLLOW-UP REPORT ONLY — SORTED طارئ -> لازم -> تكميلي) ==================== */}
      {remainingRepairsPages.map((remList, remIdx) => {
        const pNo = nextPage();
        return (
          <PageFrame
            key={`page-remaining-${remIdx}`}
            pageNumber={pNo}
            totalPages={totalPages}
            headerTitle="قائمة الإصلاحات المتبقية"
            reportTitle={meta.title}
            verifyCode={meta.verifyCode}
          >
            <div className="flex items-baseline justify-between pb-[12px] border-b-2 border-[#DC2626]">
              <h2 className="text-[19px] font-bold text-[#0F172A]">
                قائمة الإصلاحات المتبقية {remainingRepairsPages.length > 1 ? `(${remIdx + 1}/${remainingRepairsPages.length})` : ''}
              </h2>
              <span className="text-[11px] font-semibold text-[#DC2626]">
                مرتّبة حسب الأولوية: طارئ → لازم → تكميلي ({docModel.remainingRepairs.length} ملاحظة)
              </span>
            </div>

            <div className="mt-[16px] flex-1 min-h-0">
              <table className="w-full border-collapse text-[11px] border border-[#CBD5E1]">
                <thead>
                  <tr className="bg-[#FEF2F2] text-[#0F172A] border-b border-[#CBD5E1]">
                    <th className="w-[46px] text-center px-[6px] py-[9px] font-bold">#</th>
                    <th className="w-[68px] text-center px-[6px] py-[9px] font-bold">الأولوية</th>
                    <th className="text-right px-[10px] py-[9px] font-bold">الملاحظة والموقع</th>
                    <th className="w-[125px] text-center px-[8px] py-[9px] font-bold">حالة المتابعة</th>
                  </tr>
                </thead>
                <tbody>
                  {remList.map((item) => {
                    const ac = ACTION_COLORS[item.actionType];
                    const fb = FOLLOWUP_BADGE_COLORS[item.followUpStatus || 'not_done'];
                    return (
                      <tr key={item.defect.id} className="border-b border-[#E2E8F0]">
                        <td className="text-center px-[6px] py-[8px] font-mono font-bold text-[#0F172A]">
                          {item.defectNumber}
                        </td>
                        <td className="text-center px-[6px] py-[8px]">
                          <span
                            className="inline-block px-[6px] py-[2px] rounded-[4px] font-bold text-[10px]"
                            style={{ color: ac.text, backgroundColor: ac.softBg, border: `1px solid ${ac.border}` }}
                          >
                            {ac.label}
                          </span>
                        </td>
                        <td className="px-[10px] py-[8px]">
                          <div className="font-bold text-[#0F172A]">{item.defect.title}</div>
                          <div className="text-[10px] text-[#64748B]">
                            {item.locationLabel} · {sectionLabel(item.section)}
                          </div>
                        </td>
                        <td className="text-center px-[8px] py-[8px]">
                          <span
                            className="inline-block px-[7px] py-[2px] rounded-[4px] font-extrabold text-[10px]"
                            style={{ color: fb.text, backgroundColor: fb.bg, border: `1px solid ${fb.border}` }}
                          >
                            {item.followUpStatusLabel}
                          </span>
                          {(docModel.followUpVisit?.records?.[item.defect.id]?.reason || item.followUpNote) && (
                            <div className="text-[9.5px] text-[#475569] mt-[3px] truncate max-w-[130px] mx-auto">
                              {docModel.followUpVisit?.records?.[item.defect.id]?.reason || item.followUpNote}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </PageFrame>
        );
      })}

      {/* ==================== FINDINGS PAGES (FIXED 2 DEFECTS PER PAGE) ==================== */}
      {defectPages.map((pair, pairIdx) => {
        const pNo = nextPage();
        const headerGroup =
          pair.length === 2 && pair[0].groupLabel !== pair[1].groupLabel
            ? `${pair[0].groupLabel} · ${pair[1].groupLabel}`
            : pair[0]?.groupLabel || 'الملاحظات الهندسية';

        return (
          <PageFrame
            key={`page-defects-${pairIdx}`}
            pageNumber={pNo}
            totalPages={totalPages}
            headerTitle={isFollowUp ? `متابعة الملاحظات — ${headerGroup}` : headerGroup}
            reportTitle={meta.title}
            verifyCode={meta.verifyCode}
          >
            <div className={`flex-1 flex flex-col ${isFollowUp ? 'gap-[16px]' : 'gap-[14px]'}`}>
              {pair.map((item) =>
                isFollowUp ? (
                  <FixedDefectCard
                    key={item.defect.id}
                    item={item}
                    photoDataMap={photoDataMap}
                    isFollowUp
                    followUpReason={docModel.followUpVisit?.records?.[item.defect.id]?.reason}
                  />
                ) : (
                  <FindingCard
                    key={item.defect.id}
                    item={item}
                    photoDataMap={photoDataMap}
                    appendixPages={appendixPagesOf(item)}
                  />
                )
              )}
            </div>
          </PageFrame>
        );
      })}

      {/* ==================== CLEAN INSPECTED ROOMS PAGE ==================== */}
      {hasCleanRoomsPage &&
        (() => {
          const pNo = nextPage();
          return (
            <PageFrame
              key="page-clean-rooms"
              pageNumber={pNo}
              totalPages={totalPages}
              headerTitle="فراغات فُحصت بدون ملاحظات"
              reportTitle={meta.title}
              verifyCode={meta.verifyCode}
            >
              <div className="flex items-baseline justify-between pb-[14px] border-b-2 border-[#0F5C4D]">
                <h2 className="text-[20px] font-bold text-[#0F172A]">فراغات فُحصت بدون ملاحظات</h2>
                <span className="text-[12px] font-mono font-bold text-[#15803D]">
                  {docModel.counts.cleanRooms} فراغ سليم ✓
                </span>
              </div>

              <p className="text-[12px] text-[#475569] leading-[1.7] mt-[14px] mb-[18px]">
                لم تظهر في هذه الفراغات ملاحظات وقت الزيارة.
              </p>

              <div className="grid grid-cols-2 gap-[14px]">
                {docModel.cleanRoomGroups.map((grp) => (
                  <div
                    key={grp.floor}
                    className="p-[14px] rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] space-y-[8px]"
                  >
                    <div className="text-[13px] font-bold text-[#0F172A] pb-[6px] border-b border-[#E2E8F0]">
                      {grp.floor}
                    </div>
                    <ul className="space-y-[5px] text-[12px] text-[#334155]">
                      {grp.rooms.map((rm) => (
                        <li key={rm} className="flex items-center justify-between">
                          <span>{rm}</span>
                          <span className="font-bold text-[#15803D]">✓</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </PageFrame>
          );
        })()}

      {/* ==================== PHOTO APPENDIX PAGES (OVERFLOW PHOTOS ONLY — ZERO DUPLICATION) ==================== */}
      {appendixPages.map((pageItems, apIdx) => {
        const pNo = nextPage();
        return (
          <PageFrame
            key={`page-appendix-${apIdx}`}
            pageNumber={pNo}
            totalPages={totalPages}
            headerTitle={`ملحق الصور ${appendixPages.length > 1 ? `(${apIdx + 1}/${appendixPages.length})` : ''}`}
            reportTitle={meta.title}
            verifyCode={meta.verifyCode}
          >
            <div className="flex items-baseline justify-between pb-[12px] border-b-2 border-[#0F172A] mb-[16px]">
              <h2 className="text-[18px] font-bold text-[#0F172A]">ملحق الصور</h2>
            </div>

            <div className="grid grid-cols-2 grid-rows-3 gap-[14px] flex-1 min-h-0">
              {pageItems.map((ap) => {
                const src = photoDataMap.get(ap.photo.id) || '';
                const colors = ACTION_COLORS[ap.actionType];
                return (
                  <div
                    key={ap.photo.id}
                    className="border border-[#CBD5E1] rounded-[8px] overflow-hidden flex flex-col bg-[#FFFFFF]"
                  >
                    <div className="relative flex-1 min-h-0 bg-[#F1F5F9]">
                      {src ? (
                        <img
                          src={src}
                          alt={`صورة ${ap.photo.code}`}
                          className="w-full h-full object-cover block"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[11px] text-[#94A3B8]">
                          صورة {ap.photo.code}
                        </div>
                      )}
                      <span
                        dir="ltr"
                        className="absolute bottom-[6px] left-[6px] px-[7px] py-[2px] rounded-[4px] bg-[#0F172A]/85 text-[#FFFFFF] text-[10.5px] font-mono font-bold"
                      >
                        {ap.photo.code}
                      </span>
                    </div>
                    <div className="px-[10px] py-[7px] border-t border-[#E2E8F0] flex items-center gap-[8px] bg-[#F8FAFC]">
                      <span
                        className="px-[6px] py-[1px] rounded-[4px] font-mono font-bold text-[10.5px] shrink-0"
                        style={{
                          border: `1.5px solid ${colors.border}`,
                          color: colors.text,
                          backgroundColor: colors.softBg,
                        }}
                      >
                        #{ap.defectNumber}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[10.5px] font-bold text-[#0F172A] truncate">{ap.defectTitle}</div>
                        <div className="text-[9.5px] text-[#64748B] truncate">{ap.locationLabel}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </PageFrame>
        );
      })}

      {/* ==================== FINAL PAGE: شروط التقرير ونهاية التقرير ==================== */}
      {(() => {
        const pNo = nextPage();
        return (
          <PageFrame
            key="page-terms-end"
            pageNumber={pNo}
            totalPages={totalPages}
            headerTitle="شروط التقرير"
            reportTitle={meta.title}
            verifyCode={meta.verifyCode}
          >
            <div className="pb-[14px] border-b-2 border-[#0F172A]">
              <h2 className="text-[20px] font-bold text-[#0F172A]">شروط التقرير</h2>
            </div>

            <div className="mt-[18px] space-y-[12px] text-[12px] leading-[1.8] text-[#334155]">
              {(meta.reportTextDefaults?.termsAndScope || DEFAULT_REPORT_TEXT_DEFAULTS.termsAndScope)
                .split(/\n+/)
                .map((line) => line.trim())
                .filter(Boolean)
                .slice(0, 6)
                .map((paragraph, idx) => (
                  <div key={idx} className="p-[13px] rounded-[8px] bg-[#F8FAFC] border border-[#E2E8F0]">
                    <p>
                      <span className="font-bold text-[#0F172A] ml-[6px]">{idx + 1}.</span>
                      {paragraph}
                    </p>
                  </div>
                ))}

              {(meta.reportTextDefaults?.closingNote || DEFAULT_REPORT_TEXT_DEFAULTS.closingNote) && (
                <div className="p-[13px] rounded-[8px] bg-[#ECFDF5]/60 border border-[#0F5C4D]/25">
                  <div className="font-bold text-[#0F5C4D] mb-[3px] text-[11.5px]">الخاتمة</div>
                  <p className="text-[#1E293B]">
                    {meta.reportTextDefaults?.closingNote || DEFAULT_REPORT_TEXT_DEFAULTS.closingNote}
                  </p>
                </div>
              )}
            </div>

            {/* Sign-off Card */}
            <div className="mt-[28px] p-[20px] rounded-[10px] border border-[#CBD5E1] bg-[#FFFFFF] flex items-center justify-between gap-6">
              <div className="space-y-[6px] text-[12px] min-w-0 flex-1">
                <div className="text-[11px] text-[#64748B]">المهندس الفاحص</div>
                <div className="text-[16px] font-bold text-[#0F172A]">م. {meta.engineerName}</div>
                <div className="text-[#475569]">
                  التخصص: <span className="text-[#0F172A]">{meta.engineerSpecialty || 'هندسة مدنية'}</span>
                </div>
                <div className="text-[#475569]">
                  رقم العضوية الهندسية:{' '}
                  <span className="font-mono font-semibold text-[#0F5C4D]">{meta.engineerSceNumber}</span>
                </div>
                {meta.engineerPhone && (
                  <div className="text-[#475569]">
                    الجوال: <span className="font-mono text-[#0F172A]" dir="ltr">{meta.engineerPhone}</span>
                  </div>
                )}
                {engineerPageUrl && (
                  <div className="text-[#475569]">
                    صفحة المهندس:{' '}
                    <span className="font-semibold text-[#0F5C4D]" dir="ltr">{engineerPageUrl.replace(/^https?:\/\//, '')}</span>
                  </div>
                )}
              </div>

              <div className="text-left space-y-[6px] text-[11.5px]">
                <div className="text-[#64748B]">رمز التحقق</div>
                <div className="font-mono font-bold text-[#0F5C4D]" dir="ltr">{meta.verifyCode || '—'}</div>
                <div className="text-[#64748B]">تاريخ الإصدار: <span className="font-mono text-[#0F172A]">{issueDateStr}</span></div>
                <div className="text-[#64748B]">رقم الإصدار: <span className="font-mono text-[#0F172A]">{meta.revisionNumber || 1}</span></div>
              </div>
            </div>

            {/* End of Report Marker */}
            <div className="mt-auto pt-[32px] pb-[12px] flex flex-col items-center justify-center gap-[10px]">
              <div className="w-[120px] h-[2px] bg-[#0F5C4D]" />
              <div className="w-full text-center text-[14px] font-bold text-[#0F172A]">نهاية التقرير</div>
              <div className="w-full text-center text-[10.5px] text-[#64748B]">
                صدر عبر مدوّن، والمحتوى الفني مسؤولية المهندس الفاحص
              </div>
            </div>
          </PageFrame>
        );
      })()}
    </div>
  );
};
