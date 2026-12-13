import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  ActionType,
  DefectPhoto,
  FindingType,
  NotesLibraryData,
  ResolutionStatus,
  SectionName,
  SpaceType,
  UserProfile,
} from '../types/mudawwin';
import {
  SAUDI_CITIES,
} from '../data/sbcCatalog';
import {
  actionTypeToLegacySeverity,
  getDefaultFloorsForPropertyType,
  inferSpaceTypeFromRoom,
  normalizeSection,
} from '../data/notesLibraryV5';
import {
  MAX_DEFECT_PHOTOS,
  addDefectToReport,
  createInspectionReport,
  updateReportFields,
} from './mudawwinService';
import { saveAndUploadPhotoSynced } from './photoVault';

export const INVALID_LEGACY_ZIP_MESSAGE = 'هذا الملف ليس تصديراً من مدوّن (القديم أو حزمة مدوّن)';

export class LegacyZipValidationError extends Error {
  constructor(message = INVALID_LEGACY_ZIP_MESSAGE) {
    super(message);
    this.name = 'LegacyZipValidationError';
  }
}

export interface LegacyImportProgress {
  phase: 'reading' | 'creating_report' | 'importing';
  currentDefect: number;
  totalDefects: number;
  uploadedPhotos: number;
  totalPhotos: number;
  currentDefectTitle?: string;
}

export interface LegacyImportFailedPhoto {
  fileName: string;
  defectTitle: string;
  legacyNo?: string | number;
  reason: string;
}

export interface LegacyImportResult {
  reportId: string;
  reportTitle: string;
  importedDefects: number;
  importedPhotos: number;
  totalPhotos: number;
  failedPhotos: LegacyImportFailedPhoto[];
}

interface ParsedLegacyDefect {
  legacyNo?: string | number;
  floor: string;
  room: string;
  title: string;
  description: string;
  recommendation: string;
  sbcCode: string;
  section: SectionName;
  component?: string;
  findingType?: FindingType;
  actionType?: ActionType;
  legacyAction?: string;
  resolutionStatus: ResolutionStatus;
  photoEntries: { entry: JSZip.JSZipObject; fileName: string }[];
}

function normalizePath(p: string): string {
  return p.normalize('NFC').replace(/\\/g, '/').replace(/^(\.\/|\/)+/, '');
}

function normalizeText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).normalize('NFC').trim();
}

function normalizeHeaderKey(v: unknown): string {
  return normalizeText(v).replace(/\s+/g, ' ').replace(/[:：]+$/, '');
}

function normalizeMatchKey(v: string): string {
  return v
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

function isMacMetaPath(path: string): boolean {
  const norm = normalizePath(path);
  return (
    norm.startsWith('__MACOSX/') ||
    norm.includes('/__MACOSX/') ||
    norm.endsWith('.DS_Store') ||
    /(^|\/)\._[^/]+$/.test(norm)
  );
}

function isImageFileName(name: string): boolean {
  return /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(name);
}

function inferMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function extractTrailingNumber(fileName: string): number | null {
  const base = fileName.replace(/\.[^.]+$/, '');
  const underscoreIdx = base.lastIndexOf('_');
  if (underscoreIdx >= 0) {
    const tail = base.slice(underscoreIdx + 1);
    if (/^\d+$/.test(tail)) {
      return Number.parseInt(tail, 10);
    }
  }
  const trailingDigits = base.match(/(\d+)$/);
  if (trailingDigits) {
    return Number.parseInt(trailingDigits[1], 10);
  }
  return null;
}

function sortPhotoEntries(
  entries: { entry: JSZip.JSZipObject; fileName: string }[]
): { entry: JSZip.JSZipObject; fileName: string }[] {
  return [...entries].sort((a, b) => {
    const numA = extractTrailingNumber(a.fileName);
    const numB = extractTrailingNumber(b.fileName);
    if (numA !== null && numB !== null && numA !== numB) {
      return numA - numB;
    }
    return a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: 'base' });
  });
}

function parseExcelDateToIso(raw: unknown): string {
  const today = new Date().toISOString().slice(0, 10);
  if (raw === null || raw === undefined || raw === '') return today;

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    // Excel serial date
    const utcDays = Math.floor(raw - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }

  const str = normalizeText(raw);
  const isoMatch = str.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const dmyMatch = str.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return today;
}

function parseCityAndDistrict(location: string): { city: string; district: string } {
  const cleaned = normalizeText(location);
  if (!cleaned) return { city: '', district: '' };

  for (const saudiCity of SAUDI_CITIES) {
    if (cleaned === saudiCity) {
      return { city: saudiCity, district: '' };
    }
    if (cleaned.includes(saudiCity)) {
      const rest = cleaned
        .replace(saudiCity, '')
        .replace(/^[\s،,\-—/]+|[\s،,\-—/]+$/g, '')
        .trim();
      return { city: saudiCity, district: rest };
    }
  }

  const parts = cleaned
    .split(/[،,\-—/]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    return { city: parts[0], district: parts.slice(1).join(' - ') };
  }

  // Single location name (e.g. "الصفا") — keep as district without guessing city
  return { city: '', district: cleaned };
}

function parseFindingTypeStrict(raw: string): FindingType | undefined {
  const s = normalizeText(raw);
  if (s === 'عيب' || s === 'خلل' || s === 'نقص') return s;
  return undefined;
}

function parseActionTypeStrict(raw: string): ActionType | undefined {
  const s = normalizeText(raw);
  if (s === 'طارئ' || s === 'لازم' || s === 'تكميلي') return s;
  return undefined;
}

function parseResolutionStatus(raw: string): ResolutionStatus {
  const s = normalizeText(raw);
  if (!s) return 'open';
  if (/تم الإصلاح|تم الاصلاح|مصلح|مغلق|منتهي|resolved/i.test(s)) return 'resolved';
  if (/جزئي|partial/i.test(s)) return 'partial';
  if (/مرفوض|غير مطابق|rejected/i.test(s)) return 'rejected';
  return 'open';
}

function resolveSectionFromExcel(rawSection: string, rawSpecialty: string): SectionName {
  const sec = normalizeText(rawSection);
  const spec = normalizeText(rawSpecialty);
  if (sec) {
    if (sec === 'إنشاء' || sec === 'تشطيبات' || sec === 'كهرباء' || sec === 'سباكة') {
      return sec;
    }
    if (/إنشاء|انشاء|إنشائ|انشائ|عزل|هيكل|خرسان/.test(sec)) return 'إنشاء';
    if (/كهرب|سلامة|انذار|إنذار|حريق/.test(sec)) return 'كهرباء';
    if (/سباك|تكييف|صحي|صرف|تهوية|مياه|ميكانيك/.test(sec)) return 'سباكة';
    if (/معمار|تشطيب|دهان|بلاط|أبواب|ابواب|نوافذ|جبس|ألمنيوم|المنيوم|نجار/.test(sec)) {
      return 'تشطيبات';
    }
  }
  if (spec) {
    return normalizeSection(spec);
  }
  return normalizeSection(sec);
}

function buildLibraryExactMatcher(notesLibrary?: NotesLibraryData): Map<string, string> {
  const titleToComponent = new Map<string, string>();
  if (!notesLibrary) return titleToComponent;
  for (const comp of notesLibrary.components) {
    const exactComp = normalizeText(comp.component);
    if (exactComp && !titleToComponent.has(exactComp)) {
      titleToComponent.set(exactComp, comp.component);
    }
    for (const finding of comp.findings) {
      const exactKey = normalizeText(finding.title);
      if (exactKey && !titleToComponent.has(exactKey)) {
        titleToComponent.set(exactKey, comp.component);
      }
      const softKey = normalizeMatchKey(finding.title);
      if (softKey && !titleToComponent.has(softKey)) {
        titleToComponent.set(softKey, comp.component);
      }
    }
  }
  return titleToComponent;
}

function findSheetByName(workbook: XLSX.WorkBook, targetName: string): XLSX.WorkSheet | null {
  const target = normalizeHeaderKey(targetName);
  for (const sheetName of workbook.SheetNames) {
    if (normalizeHeaderKey(sheetName) === target) {
      return workbook.Sheets[sheetName];
    }
  }
  return null;
}

function parseMetadataSheet(sheet: XLSX.WorkSheet | null): Record<string, string> {
  const meta: Record<string, string> = {};
  if (!sheet) return meta;
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const key = normalizeHeaderKey(row[0]);
    const val = normalizeText(row[1]);
    if (!key || key === 'البند') continue;
    meta[key] = val;
  }
  return meta;
}

function findHeaderRowIndex(rows: unknown[][]): number {
  const maxScan = Math.min(rows.length, 12);
  for (let i = 0; i < maxScan; i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const cells = row.map((c) => normalizeHeaderKey(c));
    const hasFloor = cells.includes('الدور');
    const hasLocation = cells.includes('الموقع');
    const hasItem = cells.includes('البند') || cells.includes('نص الملاحظة');
    if ((hasFloor && hasLocation) || (hasFloor && hasItem) || (hasLocation && hasItem)) {
      return i;
    }
  }
  return 0;
}

function findZipStructure(zip: JSZip): {
  excelEntry: JSZip.JSZipObject;
  rootPrefix: string;
  allFileEntries: { normPath: string; entry: JSZip.JSZipObject }[];
} {
  const allFileEntries: { normPath: string; entry: JSZip.JSZipObject }[] = [];
  const allDirPaths: string[] = [];

  zip.forEach((relativePath, entry) => {
    if (isMacMetaPath(relativePath)) return;
    const normPath = normalizePath(relativePath);
    if (!normPath) return;
    if (entry.dir) {
      allDirPaths.push(normPath);
    } else {
      allFileEntries.push({ normPath, entry });
    }
  });

  // Candidate .xlsx files outside photos/ and not Office temp files (~$)
  const xlsxCandidates = allFileEntries.filter(({ normPath }) => {
    const fileName = normPath.split('/').pop() || '';
    if (!fileName.toLowerCase().endsWith('.xlsx')) return false;
    if (fileName.startsWith('~$')) return false;
    if (/(^|\/)photos\//i.test(normPath)) return false;
    // Allow root or single wrapper folder
    const depth = normPath.split('/').length - 1;
    return depth <= 1;
  });

  if (xlsxCandidates.length === 0) {
    throw new LegacyZipValidationError(INVALID_LEGACY_ZIP_MESSAGE);
  }

  // A package exported from the new Mudawen itself (حزمة مدوّن):
  // تقرير_الملاحظات.xlsx + الصور/<...>/<n>.<k>.jpg
  const packageXlsx = xlsxCandidates.find(({ normPath }) => {
    const fileName = normalizeText(normPath.split('/').pop() || '');
    return fileName === 'تقرير_الملاحظات.xlsx';
  });
  if (packageXlsx) {
    const slash = packageXlsx.normPath.lastIndexOf('/');
    return {
      excelEntry: packageXlsx.entry,
      rootPrefix: slash >= 0 ? packageXlsx.normPath.slice(0, slash + 1) : '',
      allFileEntries,
    };
  }

  // Prefer تقرير-شخصي.xlsx if present
  const preferred =
    xlsxCandidates.find(({ normPath }) => {
      const fileName = normalizeText(normPath.split('/').pop() || '');
      return fileName === 'تقرير-شخصي.xlsx';
    }) || xlsxCandidates[0];

  const lastSlash = preferred.normPath.lastIndexOf('/');
  const rootPrefix = lastSlash >= 0 ? preferred.normPath.slice(0, lastSlash + 1) : '';

  const photosPrefix = `${rootPrefix}photos/`;
  const hasPhotosDir =
    allDirPaths.some((d) => d.toLowerCase() === photosPrefix.toLowerCase() || d.toLowerCase().startsWith(photosPrefix.toLowerCase())) ||
    allFileEntries.some(({ normPath }) => normPath.toLowerCase().startsWith(photosPrefix.toLowerCase()));

  if (!hasPhotosDir) {
    throw new LegacyZipValidationError(INVALID_LEGACY_ZIP_MESSAGE);
  }

  return {
    excelEntry: preferred.entry,
    rootPrefix,
    allFileEntries,
  };
}

function collectPhotosForDefect(
  rawFolder: string,
  legacyNo: string | number | undefined,
  rootPrefix: string,
  allFileEntries: { normPath: string; entry: JSZip.JSZipObject }[]
): { entry: JSZip.JSZipObject; fileName: string }[] {
  const folderClean = normalizePath(rawFolder).replace(/\/+$/, '');
  const matched: { entry: JSZip.JSZipObject; fileName: string }[] = [];

  if (folderClean) {
    const candidatePrefixes = new Set<string>();
    candidatePrefixes.add(`${rootPrefix}${folderClean}/`.toLowerCase());
    candidatePrefixes.add(`${folderClean}/`.toLowerCase());
    if (!folderClean.toLowerCase().startsWith('photos/')) {
      candidatePrefixes.add(`${rootPrefix}photos/${folderClean}/`.toLowerCase());
      candidatePrefixes.add(`photos/${folderClean}/`.toLowerCase());
    }

    for (const item of allFileEntries) {
      const lowerPath = item.normPath.toLowerCase();
      let isInside = false;
      for (const pref of candidatePrefixes) {
        if (lowerPath.startsWith(pref)) {
          const rest = item.normPath.slice(pref.length);
          if (rest && !rest.includes('/') && isImageFileName(rest)) {
            isInside = true;
            matched.push({ entry: item.entry, fileName: rest });
            break;
          }
        }
      }
      if (isInside) continue;
    }
  }

  // Fallback by `${legacyNo}_` folder prefix inside photos/ ONLY if exact folder path had Unicode mismatch
  if (matched.length === 0 && legacyNo !== undefined && legacyNo !== '') {
    const photosBase = `${rootPrefix}photos/`.toLowerCase();
    const idPrefix = `${String(legacyNo).trim()}_`;
    for (const item of allFileEntries) {
      const lowerPath = item.normPath.toLowerCase();
      if (!lowerPath.startsWith(photosBase)) continue;
      const rel = item.normPath.slice(photosBase.length);
      const slashIdx = rel.indexOf('/');
      if (slashIdx <= 0) continue;
      const dirName = rel.slice(0, slashIdx);
      const fileName = rel.slice(slashIdx + 1);
      if (dirName.startsWith(idPrefix) && fileName && !fileName.includes('/') && isImageFileName(fileName)) {
        matched.push({ entry: item.entry, fileName });
      }
    }
  }

  return sortPhotoEntries(matched).slice(0, MAX_DEFECT_PHOTOS);
}

function collectPhotosByExplicitPaths(
  rawPaths: string,
  rootPrefix: string,
  allFileEntries: { normPath: string; entry: JSZip.JSZipObject }[]
): { entry: JSZip.JSZipObject; fileName: string }[] {
  const byPath = new Map<string, JSZip.JSZipObject>();
  for (const item of allFileEntries) byPath.set(item.normPath, item.entry);
  const out: { entry: JSZip.JSZipObject; fileName: string }[] = [];
  for (const raw of rawPaths.split('|')) {
    const rel = normalizePath(raw.trim());
    if (!rel) continue;
    const entry = byPath.get(`${rootPrefix}${rel}`) || byPath.get(rel);
    if (entry && isImageFileName(rel)) {
      out.push({ entry, fileName: rel.split('/').pop() || rel });
    }
  }
  return out.slice(0, MAX_DEFECT_PHOTOS);
}

function metaValue(v: string | undefined): string {
  const s = normalizeText(v);
  return s === '—' || s === '-' ? '' : s;
}

/**
 * Validates and imports a legacy Mudawwin ZIP archive into a brand-new draft report.
 * Does NOT deduct credits, does NOT modify Notes Library v5, and uses the exact same
 * photo compression & Firestore media upload pipeline as standard inspection uploads.
 */
export async function importLegacyMudawwinZip(
  file: File,
  workspaceId: string,
  profile: UserProfile,
  notesLibrary: NotesLibraryData | undefined,
  onProgress?: (progress: LegacyImportProgress) => void
): Promise<LegacyImportResult> {
  onProgress?.({
    phase: 'reading',
    currentDefect: 0,
    totalDefects: 0,
    uploadedPhotos: 0,
    totalPhotos: 0,
  });

  // 1. Open and validate ZIP structure BEFORE writing anything to Firestore
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new LegacyZipValidationError(INVALID_LEGACY_ZIP_MESSAGE);
  }

  const { excelEntry, rootPrefix, allFileEntries } = findZipStructure(zip);

  let workbook: XLSX.WorkBook;
  try {
    const excelBuffer = await excelEntry.async('arraybuffer');
    workbook = XLSX.read(excelBuffer, { type: 'array' });
  } catch {
    throw new LegacyZipValidationError(INVALID_LEGACY_ZIP_MESSAGE);
  }

  // Must contain "حسب الفراغ" sheet (explicitly ignore "حسب التخصص")
  const packageSheet = findSheetByName(workbook, 'الملاحظات');
  const isPackage = !findSheetByName(workbook, 'حسب الفراغ') && Boolean(packageSheet);
  const byRoomSheet = findSheetByName(workbook, 'حسب الفراغ') || packageSheet;
  if (!byRoomSheet) {
    throw new LegacyZipValidationError(INVALID_LEGACY_ZIP_MESSAGE);
  }

  // 2. Parse metadata from "بيانات الفحص"
  const metaSheet = findSheetByName(workbook, 'بيانات الفحص') || findSheetByName(workbook, 'بيانات التقرير');
  const meta = parseMetadataSheet(metaSheet);

  const clientName = metaValue(meta['العميل'] || meta['اسم العميل']);
  const propertyType = metaValue(meta['نوع العقار']);
  const rawLocation = metaValue(meta['الموقع'] || meta['العنوان']);
  const inspectionDate = parseExcelDateToIso(meta['تاريخ التصدير'] || meta['تاريخ الفحص']);
  const parsedLocation = parseCityAndDistrict(rawLocation);
  const city = isPackage ? metaValue(meta['المدينة']) : parsedLocation.city;
  const district = isPackage ? metaValue(meta['الحي']) : parsedLocation.district;

  const titleParts = [clientName, propertyType, rawLocation].filter(Boolean);
  const reportTitle =
    (isPackage && metaValue(meta['عنوان التقرير'])) ||
    (titleParts.length > 0
      ? titleParts.join(' — ')
      : file.name.replace(/\.zip$/i, '').trim() || 'فحص مستورد');

  // 3. Parse all rows from "حسب الفراغ"
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(byRoomSheet, { header: 1, defval: '' });
  const headerIdx = findHeaderRowIndex(rawRows);
  const headerRow = (rawRows[headerIdx] || []).map((c) => normalizeHeaderKey(c));

  const colIndex = (candidates: string[]): number => {
    for (const cand of candidates) {
      const target = normalizeHeaderKey(cand);
      const idx = headerRow.findIndex((h) => h === target);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const idxNo = colIndex(['#', 'م', 'رقم', 'رقم الملاحظة']);
  const idxFloor = colIndex(['الدور']);
  const idxLocation = colIndex(['الموقع', 'الفراغ']);
  const idxSpecialty = colIndex(['التخصص']);
  const idxItem = colIndex(['البند', 'العنوان']);
  const idxSbc = colIndex(['المرجع (SBC)', 'المرجع', 'كود البناء']);
  const idxNote = colIndex(['نص الملاحظة', 'الوصف', 'الملاحظة', 'الوصف الفني']);
  const idxType = colIndex(['النوع', 'نوع الملاحظة']);
  const idxSeverity = colIndex(['الخطورة']);
  const idxActionKind = colIndex(['نوع الإجراء', 'نوع الاجراء']);
  const idxRecommendation = colIndex(['التوصية', 'توصية المعالجة', 'التوصية والمعالجة']);
  const idxSection = colIndex(['القسم']);
  const idxReadings = colIndex(['القراءات']);
  const idxReinspection = colIndex(['حالة إعادة الفحص', 'حالة اعادة الفحص', 'حالة المتابعة']);
  const idxPhotoFolder = colIndex(['مجلد الصور']);
  const idxPhotoFiles = colIndex(['ملفات الصور']);
  const idxComponent = colIndex(['المكوّن', 'المكون']);

  const cell = (row: unknown[], idx: number): string => {
    if (idx < 0 || idx >= row.length) return '';
    return normalizeText(row[idx]);
  };

  const libraryMatcher = buildLibraryExactMatcher(notesLibrary);
  const templateFloors = getDefaultFloorsForPropertyType(propertyType);
  const defaultFloorNames = new Set(templateFloors.map((f) => f.floor));
  const defaultRoomPairs = new Set<string>();
  templateFloors.forEach((f) => {
    f.rooms.forEach((r) => defaultRoomPairs.add(`${f.floor}::${r}`));
  });

  const customFloorsSet = new Set<string>();
  const customRoomsSet = new Set<string>();
  const roomSpaceTypes: Record<string, SpaceType> = {};

  const parsedDefects: ParsedLegacyDefect[] = [];

  for (let r = headerIdx + 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (!Array.isArray(row)) continue;

    const rawFloor = cell(row, idxFloor);
    const rawLoc = cell(row, idxLocation);
    const rawTitle = cell(row, idxItem);
    const rawNote = cell(row, idxNote);
    const rawPhotoFolder = cell(row, idxPhotoFolder) || cell(row, idxPhotoFiles);

    // Skip completely empty trailing/spacer rows
    if (!rawFloor && !rawLoc && !rawTitle && !rawNote && !rawPhotoFolder) {
      continue;
    }

    const rawNoStr = cell(row, idxNo);
    const legacyNo: string | number | undefined = rawNoStr
      ? /^\d+$/.test(rawNoStr)
        ? Number.parseInt(rawNoStr, 10)
        : rawNoStr
      : undefined;

    const floor = rawFloor || 'الدور الأرضي';
    if (!defaultFloorNames.has(floor)) {
      customFloorsSet.add(floor);
    }

    // Multi-space rule: keep as ONE defect assigned to the first space,
    // and write all spaces in the description as "المواقع: ..."
    const spaces = rawLoc
      .split(/[،,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const room = spaces[0] || 'فراغ عام';
    const roomKey = `${floor}::${room}`;
    if (!defaultRoomPairs.has(roomKey)) {
      customRoomsSet.add(roomKey);
    }
    if (!roomSpaceTypes[roomKey]) {
      roomSpaceTypes[roomKey] = inferSpaceTypeFromRoom(floor, room);
    }

    const descParts: string[] = [];
    if (rawNote) {
      descParts.push(rawNote);
    }
    if (spaces.length > 1) {
      descParts.push(`المواقع: ${spaces.join('، ')}`);
    }
    const readings = cell(row, idxReadings);
    if (readings) {
      descParts.push(`القراءات: ${readings}`);
    }
    const description = descParts.join('\n');

    const title = rawTitle || (rawNote ? rawNote.slice(0, 80) : `ملاحظة ${legacyNo ?? parsedDefects.length + 1}`);
    const recommendation = cell(row, idxRecommendation);
    const sbcCode = cell(row, idxSbc);
    const section = resolveSectionFromExcel(cell(row, idxSection), cell(row, idxSpecialty));

    // Preserve classification strictly without guessing when blank
    const findingType = parseFindingTypeStrict(cell(row, idxType));
    const rawActionCell = cell(row, idxSeverity);
    const rawLegacyActionCell = cell(row, idxActionKind);
    const actionType =
      parseActionTypeStrict(rawActionCell) || parseActionTypeStrict(rawLegacyActionCell);
    const legacyAction =
      rawLegacyActionCell && !parseActionTypeStrict(rawLegacyActionCell)
        ? rawLegacyActionCell
        : undefined;

    const resolutionStatus = parseResolutionStatus(cell(row, idxReinspection));

    // Exact match against v5 library (read-only; never mutates library)
    const matchedComponent =
      cell(row, idxComponent) ||
      libraryMatcher.get(normalizeText(title)) ||
      libraryMatcher.get(normalizeMatchKey(title));

    const photoEntries =
      idxPhotoFiles >= 0
        ? collectPhotosByExplicitPaths(cell(row, idxPhotoFiles), rootPrefix, allFileEntries)
        : collectPhotosForDefect(rawPhotoFolder, legacyNo, rootPrefix, allFileEntries);

    parsedDefects.push({
      legacyNo,
      floor,
      room,
      title,
      description,
      recommendation,
      sbcCode,
      section,
      component: matchedComponent,
      findingType,
      actionType,
      legacyAction,
      resolutionStatus,
      photoEntries,
    });
  }

  const totalDefects = parsedDefects.length;
  const totalPhotos = parsedDefects.reduce((sum, d) => sum + d.photoEntries.length, 0);

  onProgress?.({
    phase: 'creating_report',
    currentDefect: 0,
    totalDefects,
    uploadedPhotos: 0,
    totalPhotos,
  });

  // 4. Create brand-new draft report (NO credit deduction)
  const reportId = await createInspectionReport(workspaceId, profile, {
    title: reportTitle,
    propertyType: propertyType || 'عقار سكني',
    city,
    district,
    deedNumber: isPackage ? metaValue(meta['رقم الصك']) : meta['رقم الفحص'] || '',
    buildingAgeYears: isPackage ? Number.parseInt(metaValue(meta['عمر المبنى (سنوات)']), 10) || 0 : 0,
    areaSqm: isPackage ? Number.parseFloat(metaValue(meta['المساحة (م²)'])) || 0 : 0,
    clientName,
    clientPhone: '',
    inspectionDate,
    withSampleDefects: false,
  });

  // Persist custom floors, custom rooms, and inferred space types so all imported spaces show cleanly
  const customFloors = Array.from(customFloorsSet);
  const customRooms = Array.from(customRoomsSet);
  if (customFloors.length > 0 || customRooms.length > 0 || Object.keys(roomSpaceTypes).length > 0) {
    await updateReportFields(workspaceId, reportId, {
      ...(customFloors.length > 0 ? { customFloors } : {}),
      ...(customRooms.length > 0 ? { customRooms } : {}),
      ...(Object.keys(roomSpaceTypes).length > 0 ? { roomSpaceTypes } : {}),
    });
  }

  // 5. Upload photos & create defects sequentially with live progress and per-photo fault tolerance
  let uploadedPhotos = 0;
  let criticalCount = 0;
  let resolvedCount = 0;
  const failedPhotos: LegacyImportFailedPhoto[] = [];

  for (let i = 0; i < parsedDefects.length; i++) {
    const item = parsedDefects[i];
    onProgress?.({
      phase: 'importing',
      currentDefect: i + 1,
      totalDefects,
      uploadedPhotos,
      totalPhotos,
      currentDefectTitle: item.title,
    });

    const savedPhotos: DefectPhoto[] = [];

    for (const photoEntry of item.photoEntries) {
      try {
        const blob = await photoEntry.entry.async('blob');
        const mime = inferMimeType(photoEntry.fileName);
        const photoFile = new File([blob], photoEntry.fileName, { type: mime });
        const uploadRes = await saveAndUploadPhotoSynced(workspaceId, reportId, photoFile);

        if (uploadRes.syncState === 'synced' || uploadRes.syncState === 'fallback_synced') {
          savedPhotos.push({
            id: uploadRes.photoId,
            url: uploadRes.downloadUrl,
            storagePath: uploadRes.storagePath,
            syncState: uploadRes.syncState,
            createdAt: Date.now(),
          });
          uploadedPhotos += 1;
        } else {
          failedPhotos.push({
            fileName: photoEntry.fileName,
            defectTitle: item.title,
            legacyNo: item.legacyNo,
            reason: 'تعذر رفع الصورة إلى السحابة',
          });
        }
      } catch (err) {
        failedPhotos.push({
          fileName: photoEntry.fileName,
          defectTitle: item.title,
          legacyNo: item.legacyNo,
          reason: err instanceof Error ? err.message : 'تعذر قراءة أو ضغط الصورة',
        });
      }

      onProgress?.({
        phase: 'importing',
        currentDefect: i + 1,
        totalDefects,
        uploadedPhotos,
        totalPhotos,
        currentDefectTitle: item.title,
      });
    }

    const primaryPhoto = savedPhotos[0];
    if (item.actionType === 'طارئ') criticalCount += 1;
    if (item.resolutionStatus === 'resolved') resolvedCount += 1;

    await addDefectToReport(workspaceId, reportId, {
      floor: item.floor,
      room: item.room,
      component: item.component,
      category: item.section,
      section: item.section,
      actionType: item.actionType,
      findingType: item.findingType,
      severity: item.actionType ? actionTypeToLegacySeverity(item.actionType) : undefined,
      title: item.title,
      description: item.description,
      sbcCode: item.sbcCode,
      recommendation: item.recommendation,
      resolutionStatus: item.resolutionStatus,
      legacyNo: item.legacyNo,
      legacyAction: item.legacyAction,
      photos: savedPhotos.length > 0 ? savedPhotos : undefined,
      photoId: primaryPhoto?.id,
      photoUrl: primaryPhoto?.url,
      photoStoragePath: primaryPhoto?.storagePath,
      photoSyncState: primaryPhoto?.syncState,
      orderIndex: i,
    });
  }

  await updateReportFields(workspaceId, reportId, {
    defectCount: parsedDefects.length,
    criticalCount,
    resolvedCount,
  });

  return {
    reportId,
    reportTitle,
    importedDefects: parsedDefects.length,
    importedPhotos: uploadedPhotos,
    totalPhotos,
    failedPhotos,
  };
}
