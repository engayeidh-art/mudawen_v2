import { getDefectReference, sectionLabel } from '../data/notesLibraryV5';
import {
  ActionType,
  DefectItem,
  DefectPhoto,
  FindingType,
  FollowUpDefectRecord,
  FollowUpItemStatus,
  FollowUpVisit,
  GroupingMode,
  InspectionReport,
  PhotoAnnotation,
  PublicReport,
  ReportTextDefaults,
  SectionName,
  UserProfile,
} from '../types/mudawwin';
import { DEFAULT_FLOOR_ROOMS, getFollowUpStatusLabel } from '../data/sbcCatalog';
import {
  SECTIONS,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
} from '../data/notesLibraryV5';
import { getDefectPhotos, groupCleanRoomsByFloor } from './mudawwinService';
import { formatLocationLabel, reportLocationsLabel, orderRank, photoLocation } from './defectLocations';
import { resolvePhotoDisplayUrl } from './photoVault';

export interface NormalizedReportMeta {
  id: string;
  workspaceId: string;
  title: string;
  propertyType: string;
  city: string;
  district: string;
  deedNumber: string;
  buildingAgeYears?: number;
  areaSqm?: number;
  clientName: string;
  inspectionDate: string;
  followUpDate?: string;
  groupingMode: GroupingMode;
  inspectedCleanRooms: string[];
  floorOrder?: string[];
  roomOrder?: string[];
  summaryNote: string;
  verifyCode: string;
  revisionNumber: number;
  firstIssuedAt: string;
  lastReissuedAt?: string;
  engineerName: string;
  engineerSceNumber: string;
  engineerPhone: string;
  engineerSpecialty: string;
  reportTextDefaults?: ReportTextDefaults;
  /** Company logo + name on the cover (subscribers only). */
  companyLogoUrl?: string;
  companyName?: string;
}

export interface NumberedPhoto {
  id: string;
  url: string;
  photoIndex: number; // 1-based within defect (1, 2, 3...)
  code: string; // e.g. "2.1", "2.5"
  annotations?: PhotoAnnotation[];
  isAfterPhoto?: boolean;
  floor: string; // where this photo was taken (a merged note has several places)
  room: string; // '' when the floor is one space
}

export interface NumberedDefect {
  defectNumber: number; // 1-based global sequential number
  defect: DefectItem;
  groupKey: string;
  groupLabel: string;
  floor: string;
  room: string;
  locationLabel: string; // one place, or every place of a merged note
  component: string;
  section: SectionName;
  actionType: ActionType;
  findingType: FindingType;
  reference: string;
  allPhotos: NumberedPhoto[];
  mainPhoto: NumberedPhoto | null;
  inlineRowPhotos: NumberedPhoto[]; // up to 3 photos in a single row below text
  overflowPhotos: NumberedPhoto[]; // remaining photos sent to Photo Appendix
  followUpStatus?: FollowUpItemStatus;
  followUpStatusLabel?: string;
  followUpNote?: string;
  followUpAfterPhoto?: NumberedPhoto | null;
}

export interface FollowUpBucketStats {
  total: number;
  done: number;
  partial: number;
  notDone: number;
  percent: number;
}

export interface FollowUpStats {
  overall: FollowUpBucketStats;
  byActionType: Record<ActionType, FollowUpBucketStats>;
}

export interface ContentsRow {
  key: string;
  label: string;
  urgentCount: number;
  requiredCount: number;
  complementaryCount: number;
  totalCount: number;
  numberRange: string;
  isClean: boolean;
}

export interface PhotoAppendixItem {
  defectNumber: number;
  defectTitle: string;
  locationLabel: string;
  actionType: ActionType;
  photo: NumberedPhoto;
}

export interface BuiltReportDocument {
  meta: NormalizedReportMeta;
  groupingMode: GroupingMode;
  numberedDefects: NumberedDefect[];
  contentsRows: ContentsRow[];
  urgentHighlights: NumberedDefect[];
  counts: {
    total: number;
    urgent: number;
    required: number;
    complementary: number;
    cleanRooms: number;
  };
  cleanRoomGroups: { floor: string; rooms: string[] }[];
  appendixItems: PhotoAppendixItem[];
  defaultCoverPhoto: { id: string; url: string; annotations?: PhotoAnnotation[] } | null;
  allReportPhotos: { id: string; url: string; label: string; annotations?: PhotoAnnotation[] }[];
  followUpVisit?: FollowUpVisit;
  followUpStats?: FollowUpStats;
  remainingRepairs: NumberedDefect[];
}

export { formatLocationLabel };

export function normalizeInspectionReportMeta(
  report: InspectionReport,
  profile: UserProfile,
  branding?: { companyLogoUrl?: string; companyName?: string }
): NormalizedReportMeta {
  return {
    id: report.id,
    workspaceId: report.workspaceId,
    title: report.title || 'تقرير فحص مبنى سكني',
    propertyType: report.propertyType || 'مبنى سكني',
    city: report.city || '',
    district: report.district || '',
    deedNumber: report.deedNumber || '',
    buildingAgeYears: report.buildingAgeYears,
    areaSqm: report.areaSqm,
    clientName: report.clientName || '',
    inspectionDate: report.inspectionDate || new Date().toISOString().slice(0, 10),
    followUpDate: report.followUpDate,
    groupingMode: report.groupingMode || 'room',
    inspectedCleanRooms: report.inspectedCleanRooms || [],
    floorOrder: report.floorOrder,
    roomOrder: report.roomOrder,
    summaryNote: report.summaryNote || '',
    verifyCode: report.verifyCode || '',
    revisionNumber: report.revisionNumber || 1,
    firstIssuedAt: report.firstIssuedAt || new Date().toISOString(),
    lastReissuedAt: report.lastReissuedAt,
    engineerName: report.engineerSnapshot?.fullName || profile.fullName,
    engineerSceNumber: report.engineerSnapshot?.sceNumber || profile.sceNumber,
    engineerPhone: report.engineerSnapshot?.phone || profile.phone,
    engineerSpecialty: report.engineerSnapshot?.specialty || profile.specialty || 'هندسة مدنية',
    reportTextDefaults: report.reportTextDefaults,
    companyLogoUrl: branding?.companyLogoUrl || undefined,
    companyName: branding?.companyName || undefined,
  };
}

export function normalizePublicReportMeta(report: PublicReport): NormalizedReportMeta {
  return {
    id: report.reportId,
    workspaceId: report.workspaceId,
    title: report.title || 'تقرير فحص مبنى سكني',
    propertyType: report.propertyType || 'مبنى سكني',
    city: report.city || '',
    district: report.district || '',
    deedNumber: report.deedNumber || '',
    buildingAgeYears: report.buildingAgeYears,
    areaSqm: report.areaSqm,
    clientName: report.clientName || '',
    inspectionDate: report.inspectionDate || '',
    followUpDate: report.followUpDate,
    groupingMode: report.groupingMode || 'room',
    inspectedCleanRooms: report.inspectedCleanRooms || [],
    floorOrder: report.floorOrder,
    roomOrder: report.roomOrder,
    summaryNote: report.summaryNote || '',
    verifyCode: report.verifyCode,
    revisionNumber: report.revisionNumber || 1,
    firstIssuedAt: report.firstIssuedAt || '',
    lastReissuedAt: report.lastReissuedAt,
    engineerName: report.engineerName,
    engineerSceNumber: report.engineerSceNumber,
    engineerPhone: report.engineerPhone || '',
    engineerSpecialty: report.engineerSpecialty || 'هندسة مدنية',
    reportTextDefaults: report.reportTextDefaults,
    companyLogoUrl: report.companyLogoDataUrl || undefined,
    companyName: report.companyName || undefined,
  };
}

function photoPlace(d: DefectItem, p?: DefectPhoto): { floor: string; room: string } {
  const { floor, room } = p ? photoLocation(d, p) : { floor: d.floor || '', room: d.room || '' };
  return { floor, room: room === floor || room === 'غير محدد' ? '' : room };
}

function collectDefectAllPhotos(d: DefectItem, defectNumber: number): NumberedPhoto[] {
  const base = getDefectPhotos(d);
  const out: NumberedPhoto[] = base.map((p, idx) => ({
    id: p.id,
    url: p.url,
    photoIndex: idx + 1,
    code: `${defectNumber}.${idx + 1}`,
    annotations: idx === 0 && d.annotations && d.annotations.length > 0 ? d.annotations : undefined,
    ...photoPlace(d, p),
  }));

  if (d.afterPhotoUrl || d.afterPhotoId) {
    const afterId = d.afterPhotoId || `after_${d.id}`;
    const alreadyExists = out.some((p) => p.id === afterId);
    if (!alreadyExists) {
      const nextIdx = out.length + 1;
      out.push({
        id: afterId,
        url: d.afterPhotoUrl || `local://${afterId}`,
        photoIndex: nextIdx,
        code: `${defectNumber}.${nextIdx}`,
        isAfterPhoto: true,
        ...photoPlace(d),
      });
    }
  }
  return out;
}

const CANONICAL_FLOOR_ORDER = DEFAULT_FLOOR_ROOMS.map((g) => g.floor);

function floorRank(floor: string): number {
  const idx = CANONICAL_FLOOR_ORDER.indexOf(floor);
  return idx >= 0 ? idx : 100;
}

const ACTION_SORT_PRIORITY: Record<ActionType, number> = {
  طارئ: 0,
  لازم: 1,
  تكميلي: 2,
};

function computeBucketStats(items: NumberedDefect[]): FollowUpBucketStats {
  const total = items.length;
  const done = items.filter((i) => i.followUpStatus === 'done').length;
  const partial = items.filter((i) => i.followUpStatus === 'partial').length;
  const notDone = total - done - partial;
  const percent = total > 0 ? Math.round((done / total) * 100) : 100;
  return { total, done, partial, notDone, percent };
}

export function buildReportDocument(
  meta: NormalizedReportMeta,
  defects: DefectItem[],
  groupingOverride?: GroupingMode,
  followUpVisit?: FollowUpVisit
): BuiltReportDocument {
  const groupingMode = groupingOverride || meta.groupingMode || 'room';
  // The engineer's own order of places (field «ترتيب») comes first, then the usual order
  const comparePlaces = (a: { floor: string; room: string }, b: { floor: string; room: string }): number => {
    const byFloor =
      orderRank(meta.floorOrder, a.floor) - orderRank(meta.floorOrder, b.floor) ||
      floorRank(a.floor) - floorRank(b.floor) ||
      (a.floor !== b.floor ? a.floor.localeCompare(b.floor, 'ar') : 0);
    if (byFloor) return byFloor;
    return (
      orderRank(meta.roomOrder, `${a.floor}::${a.room}`) - orderRank(meta.roomOrder, `${b.floor}::${b.room}`) ||
      (a.room !== b.room ? a.room.localeCompare(b.room, 'ar') : 0)
    );
  };
  const cleanRoomGroups = groupCleanRoomsByFloor(meta.inspectedCleanRooms);
  const orderedDefects: { defect: DefectItem; groupKey: string; groupLabel: string }[] = [];

  if (groupingMode === 'room') {
    // Group by floor (in canonical order) then room
    const roomOrderKeys: string[] = [];
    const byRoom = new Map<string, DefectItem[]>();

    const sortedDefects = [...defects].sort(
      (a, b) => comparePlaces(a, b) || (a.orderIndex ?? 0) - (b.orderIndex ?? 0)
    );

    for (const d of sortedDefects) {
      const key = `${d.floor}::${d.room}`;
      if (!byRoom.has(key)) {
        byRoom.set(key, []);
        roomOrderKeys.push(key);
      }
      byRoom.get(key)!.push(d);
    }

    for (const key of roomOrderKeys) {
      const [floor, room] = key.split('::');
      const list = byRoom.get(key) || [];
      for (const d of list) {
        orderedDefects.push({
          defect: d,
          groupKey: key,
          groupLabel: `${floor} › ${room}`,
        });
      }
    }
  } else {
    // Group by the 4 canonical engineering sections
    for (const sec of SECTIONS) {
      const list = defects
        .filter((d) => getDefectSection(d) === sec)
        .sort((a, b) => {
          const byFloor =
            orderRank(meta.floorOrder, a.floor) - orderRank(meta.floorOrder, b.floor) ||
            floorRank(a.floor) - floorRank(b.floor);
          if (byFloor) return byFloor;
          return (a.orderIndex ?? 0) - (b.orderIndex ?? 0);
        });
      for (const d of list) {
        orderedDefects.push({
          defect: d,
          groupKey: sec,
          groupLabel: sectionLabel(sec),
        });
      }
    }
  }

  // Assign global sequential 1-based defect numbers and photo splits
  const numberedDefects: NumberedDefect[] = orderedDefects.map((entry, idx) => {
    const defectNumber = idx + 1;
    const d = entry.defect;
    const allPhotos = collectDefectAllPhotos(d, defectNumber);
    const mainPhoto = allPhotos[0] || null;
    const inlineRowPhotos = allPhotos.slice(1, 4); // up to 3 photos in one row beside the main one
    const overflowPhotos = allPhotos.slice(4); // overflow -> Photo Appendix without duplication

    const findingType = getDefectFindingType(d);
    let followUpStatus: FollowUpItemStatus | undefined;
    let followUpStatusLabel: string | undefined;
    let followUpNote: string | undefined;
    let followUpAfterPhoto: NumberedPhoto | null = null;

    if (followUpVisit) {
      const rec: FollowUpDefectRecord | undefined = followUpVisit.records?.[d.id];
      followUpStatus = rec?.status || 'not_done';
      followUpStatusLabel = getFollowUpStatusLabel(findingType, followUpStatus);
      followUpNote = rec?.note || '';
      const afterId = rec?.afterPhotoId || d.afterPhotoId;
      const afterUrl = rec?.afterPhotoUrl || d.afterPhotoUrl;
      if (afterId || afterUrl) {
        followUpAfterPhoto = {
          id: afterId || `fu_after_${d.id}`,
          url: afterUrl || `local://${afterId}`,
          photoIndex: 0,
          code: `${defectNumber}.بعد`,
          isAfterPhoto: true,
          ...photoPlace(d),
        };
      }
    }

    return {
      defectNumber,
      defect: d,
      groupKey: entry.groupKey,
      groupLabel: entry.groupLabel,
      floor: d.floor || 'غير محدد',
      room: d.room || 'غير محدد',
      locationLabel: reportLocationsLabel(d),
      component: d.component || '',
      section: getDefectSection(d),
      actionType: getDefectActionType(d),
      findingType,
      reference: getDefectReference(d),
      allPhotos,
      mainPhoto,
      inlineRowPhotos,
      overflowPhotos,
      followUpStatus,
      followUpStatusLabel,
      followUpNote,
      followUpAfterPhoto,
    };
  });

  // Build Contents rows
  const contentsRows: ContentsRow[] = [];
  if (groupingMode === 'room') {
    const seenRooms = new Set<string>();
    const combinedEntries: { floor: string; room: string; key: string }[] = [];

    for (const nd of numberedDefects) {
      if (!seenRooms.has(nd.groupKey)) {
        seenRooms.add(nd.groupKey);
        combinedEntries.push({ floor: nd.floor, room: nd.room, key: nd.groupKey });
      }
    }
    for (const grp of cleanRoomGroups) {
      for (const rm of grp.rooms) {
        const key = `${grp.floor}::${rm}`;
        if (!seenRooms.has(key)) {
          seenRooms.add(key);
          combinedEntries.push({ floor: grp.floor, room: rm, key });
        }
      }
    }

    combinedEntries.sort(comparePlaces);

    for (const item of combinedEntries) {
      const list = numberedDefects.filter((nd) => nd.groupKey === item.key);
      const urgentCount = list.filter((n) => n.actionType === 'طارئ').length;
      const requiredCount = list.filter((n) => n.actionType === 'لازم').length;
      const complementaryCount = list.filter((n) => n.actionType === 'تكميلي').length;
      const nums = list.map((n) => n.defectNumber);
      const numberRange =
        nums.length === 0
          ? '—'
          : nums.length === 1
          ? `${nums[0]}`
          : `${nums[0]} – ${nums[nums.length - 1]}`;

      contentsRows.push({
        key: item.key,
        label: formatLocationLabel(item.floor, item.room),
        urgentCount,
        requiredCount,
        complementaryCount,
        totalCount: list.length,
        numberRange,
        isClean: list.length === 0,
      });
    }
  } else {
    for (const sec of SECTIONS) {
      const list = numberedDefects.filter((nd) => nd.section === sec);
      const urgentCount = list.filter((n) => n.actionType === 'طارئ').length;
      const requiredCount = list.filter((n) => n.actionType === 'لازم').length;
      const complementaryCount = list.filter((n) => n.actionType === 'تكميلي').length;
      const nums = list.map((n) => n.defectNumber);
      const numberRange =
        nums.length === 0
          ? '—'
          : nums.length === 1
          ? `${nums[0]}`
          : `${nums[0]} – ${nums[nums.length - 1]}`;

      contentsRows.push({
        key: sec,
        label: sectionLabel(sec),
        urgentCount,
        requiredCount,
        complementaryCount,
        totalCount: list.length,
        numberRange,
        isClean: list.length === 0,
      });
    }
    if (meta.inspectedCleanRooms.length > 0) {
      contentsRows.push({
        key: '__clean_rooms__',
        label: `فراغات فُحصت بدون ملاحظات (${meta.inspectedCleanRooms.length} فراغ)`,
        urgentCount: 0,
        requiredCount: 0,
        complementaryCount: 0,
        totalCount: 0,
        numberRange: '✓',
        isClean: true,
      });
    }
  }

  // Build Photo Appendix items (only overflow photos beyond card's 5 photos — zero duplication)
  const appendixItems: PhotoAppendixItem[] = [];
  for (const nd of numberedDefects) {
    for (const ph of nd.overflowPhotos) {
      appendixItems.push({
        defectNumber: nd.defectNumber,
        defectTitle: nd.defect.title,
        locationLabel: formatLocationLabel(ph.floor, ph.room) || nd.locationLabel,
        actionType: nd.actionType,
        photo: ph,
      });
    }
  }

  // Collect all photos for cover selection & auto-pick facade photo
  const allReportPhotos: { id: string; url: string; label: string; annotations?: PhotoAnnotation[] }[] = [];
  let defaultCoverPhoto: { id: string; url: string; annotations?: PhotoAnnotation[] } | null = null;

  for (const nd of numberedDefects) {
    for (const ph of nd.allPhotos) {
      const item = {
        id: ph.id,
        url: ph.url,
        label: `ملاحظة ${nd.defectNumber} (${ph.code}) — ${formatLocationLabel(ph.floor, ph.room) || nd.locationLabel}`,
        annotations: ph.annotations,
      };
      allReportPhotos.push(item);

      if (
        !defaultCoverPhoto &&
        (nd.floor.includes('الموقع العام') ||
          nd.room.includes('واجهة') ||
          nd.room.includes('الواجه') ||
          nd.component.includes('واجهة') ||
          nd.defect.title.includes('واجهة'))
      ) {
        defaultCoverPhoto = { id: ph.id, url: ph.url, annotations: ph.annotations };
      }
    }
  }

  if (!defaultCoverPhoto && allReportPhotos.length > 0) {
    defaultCoverPhoto = {
      id: allReportPhotos[0].id,
      url: allReportPhotos[0].url,
      annotations: allReportPhotos[0].annotations,
    };
  }

  const urgentHighlights = numberedDefects.filter((n) => n.actionType === 'طارئ').slice(0, 6);

  const followUpStats: FollowUpStats | undefined = followUpVisit
    ? {
        overall: computeBucketStats(numberedDefects),
        byActionType: {
          طارئ: computeBucketStats(numberedDefects.filter((n) => n.actionType === 'طارئ')),
          لازم: computeBucketStats(numberedDefects.filter((n) => n.actionType === 'لازم')),
          تكميلي: computeBucketStats(numberedDefects.filter((n) => n.actionType === 'تكميلي')),
        },
      }
    : undefined;

  // Remaining Repairs list — ONLY populated for Follow-Up reports, strictly ordered طارئ → لازم → تكميلي
  const remainingRepairs: NumberedDefect[] = followUpVisit
    ? numberedDefects
        .filter((n) => n.followUpStatus !== 'done')
        .sort((a, b) => {
          const pa = ACTION_SORT_PRIORITY[a.actionType];
          const pb = ACTION_SORT_PRIORITY[b.actionType];
          if (pa !== pb) return pa - pb;
          return a.defectNumber - b.defectNumber;
        })
    : [];

  return {
    meta,
    groupingMode,
    numberedDefects,
    contentsRows,
    urgentHighlights,
    counts: {
      total: numberedDefects.length,
      urgent: numberedDefects.filter((n) => n.actionType === 'طارئ').length,
      required: numberedDefects.filter((n) => n.actionType === 'لازم').length,
      complementary: numberedDefects.filter((n) => n.actionType === 'تكميلي').length,
      cleanRooms: meta.inspectedCleanRooms.length,
    },
    cleanRoomGroups,
    appendixItems,
    defaultCoverPhoto,
    allReportPhotos,
    followUpVisit,
    followUpStats,
    remainingRepairs,
  };
}

/**
 * Loads an image URL and renders it (with any normalized engineering annotations baked in)
 * onto an offscreen canvas, returning a guaranteed CORS-safe JPEG data URL for PDF & ZIP export.
 */
export async function renderAnnotatedPhotoToDataUrl(
  rawSrc: string,
  annotations?: PhotoAnnotation[],
  quality = 0.88
): Promise<string> {
  if (!rawSrc) return '';
  const hasAnnotations = Boolean(annotations && annotations.length > 0);

  // Fast path: already a data URL with no annotations
  if (rawSrc.startsWith('data:image/jpeg') && !hasAnnotations) {
    return rawSrc;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      if (!rawSrc.startsWith('data:')) {
        el.crossOrigin = 'anonymous';
      }
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = rawSrc;
    });

    const w = img.naturalWidth || img.width || 1200;
    const h = img.naturalHeight || img.height || 900;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return rawSrc;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    if (hasAnnotations && annotations) {
      drawAnnotationsOnCanvas(ctx, w, h, annotations);
    }

    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return rawSrc;
  }
}

function drawAnnotationsOnCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  annotations: PhotoAnnotation[]
) {
  const scale = Math.max(w, h) / 1000;
  for (const ann of annotations) {
    const x1 = ann.x1 * w;
    const y1 = ann.y1 * h;
    const x2 = ann.x2 * w;
    const y2 = ann.y2 * h;
    const lw = Math.max(3, ann.strokeWidth * 2.4) * scale;

    ctx.save();
    ctx.strokeStyle = ann.color || '#DC2626';
    ctx.fillStyle = ann.color || '#DC2626';
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (ann.type === 'arrow') {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(16, lw * 3.8);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    } else if (ann.type === 'rect') {
      const rx = Math.min(x1, x2);
      const ry = Math.min(y1, y2);
      ctx.strokeRect(rx, ry, Math.abs(x2 - x1), Math.abs(y2 - y1));
    } else if (ann.type === 'circle') {
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const rx = Math.max(10 * scale, Math.abs(x2 - x1) / 2);
      const ry = Math.max(10 * scale, Math.abs(y2 - y1) / 2);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (ann.type === 'pin') {
      const radius = 24 * scale;
      ctx.beginPath();
      ctx.arc(x1, y1, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4 * scale;
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${Math.round(24 * scale)}px "IBM Plex Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ann.pinNumber || 1), x1, y1 + 1 * scale);
    } else if (ann.type === 'text' && ann.label) {
      const fontSize = Math.round(22 * scale);
      ctx.font = `600 ${fontSize}px "IBM Plex Sans Arabic", sans-serif`;
      const textWidth = ctx.measureText(ann.label).width;
      const padX = 12 * scale;
      const boxH = fontSize + 16 * scale;
      ctx.fillStyle = ann.color || '#DC2626';
      ctx.fillRect(x1 - padX / 2, y1 - boxH + 6 * scale, textWidth + padX * 2, boxH);
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(ann.label, x1 + padX / 2, y1 - boxH / 2 + 6 * scale);
    }

    ctx.restore();
  }
}

/**
 * Resolves all photos across a built report document into ready-to-render JPEG data URLs
 * (with annotations baked cleanly onto annotated photos), keyed by photoId.
 */
export async function resolveAllDocumentPhotos(
  docModel: BuiltReportDocument,
  context: { workspaceId?: string; reportId?: string; publicVerifyCode?: string },
  onProgress?: (done: number, total: number) => void
): Promise<Map<string, string>> {
  const uniquePhotos = new Map<string, { id: string; url: string; annotations?: PhotoAnnotation[] }>();
  for (const nd of docModel.numberedDefects) {
    for (const ph of nd.allPhotos) {
      if (!uniquePhotos.has(ph.id)) {
        uniquePhotos.set(ph.id, { id: ph.id, url: ph.url, annotations: ph.annotations });
      }
    }
    if (nd.followUpAfterPhoto && !uniquePhotos.has(nd.followUpAfterPhoto.id)) {
      uniquePhotos.set(nd.followUpAfterPhoto.id, {
        id: nd.followUpAfterPhoto.id,
        url: nd.followUpAfterPhoto.url,
      });
    }
  }

  const entries = Array.from(uniquePhotos.values());
  const resolvedMap = new Map<string, string>();
  const total = entries.length;
  let done = 0;

  // Resolve in small parallel batches of 6 for speed without blocking UI
  const BATCH = 6;
  for (let i = 0; i < entries.length; i += BATCH) {
    const slice = entries.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (item) => {
        try {
          const displayUrl = await resolvePhotoDisplayUrl(item.url, item.id, context);
          if (displayUrl) {
            const baked = await renderAnnotatedPhotoToDataUrl(displayUrl, item.annotations);
            if (baked) resolvedMap.set(item.id, baked);
          }
        } catch {
          // Skip unreadable photo gracefully
        } finally {
          done += 1;
          if (onProgress) onProgress(done, total);
        }
      })
    );
  }

  return resolvedMap;
}

export function sanitizeZipSegment(name: string, fallback = 'عام'): string {
  const clean = (name || '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return clean || fallback;
}
