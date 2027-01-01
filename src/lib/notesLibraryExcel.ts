import { sectionLabel } from '../data/notesLibraryV5';
import * as XLSX from 'xlsx';
import {
  DEFAULT_NOTES_LIBRARY_V5,
  SPACE_TYPES,
  normalizeActionType,
  normalizeFindingType,
  normalizeLoadedLibrary,
  normalizeSection,
} from '../data/notesLibraryV5';
import {
  LibraryComponentEntry,
  LibraryFindingItem,
  LibrarySpaceTypeEntry,
  NotesLibraryData,
  SpaceType,
} from '../types/mudawwin';

/**
 * Exports the active NotesLibraryData to a 2-sheet Arabic Excel (.xlsx) workbook:
 * - Sheet 1 (الملاحظات): المكوّن | الاسم المختصر | عنوان الملاحظة | القسم | نوع الإجراء | نوع الملاحظة | الوصف | التوصية | المرجع
 * - Sheet 2 (أنواع الفراغات): نوع الفراغ | المكوّن
 */
export function exportNotesLibraryToExcel(library: NotesLibraryData): void {
  const findingsRows: Record<string, string>[] = [];
  for (const comp of library.components) {
    for (const f of comp.findings) {
      findingsRows.push({
        'المكوّن': comp.component,
        'الاسم المختصر': f.shortTitle || '',
        'عنوان الملاحظة': f.title,
        'القسم': sectionLabel(f.section),
        'نوع الإجراء': f.actionType,
        'نوع الملاحظة': f.findingType,
        'الوصف': f.description || '',
        'التوصية': f.recommendation || '',
        'المرجع': f.reference || '',
      });
    }
  }

  const spaceRows: Record<string, string>[] = [];
  for (const st of library.spaceTypes) {
    for (const compName of st.components) {
      spaceRows.push({
        'نوع الفراغ': st.type,
        'المكوّن': compName,
      });
    }
  }

  const wb = XLSX.utils.book_new();
  const wsFindings = XLSX.utils.json_to_sheet(findingsRows);
  wsFindings['!cols'] = [
    { wch: 24 },
    { wch: 20 },
    { wch: 30 },
    { wch: 20 },
    { wch: 12 },
    { wch: 12 },
    { wch: 48 },
    { wch: 48 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, wsFindings, 'الملاحظات');

  const wsSpaces = XLSX.utils.json_to_sheet(spaceRows);
  wsSpaces['!cols'] = [{ wch: 26 }, { wch: 26 }];
  XLSX.utils.book_append_sheet(wb, wsSpaces, 'أنواع الفراغات');

  const stamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `mudawwin-notes-library-${stamp}.xlsx`);
}

function getCell(row: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const val = row[k];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  // Fuzzy trimmed key lookup
  const normalizedEntries = Object.entries(row).map(([k, v]) => [k.trim().replace(/\s+/g, ' '), v] as const);
  for (const target of keys) {
    const found = normalizedEntries.find(([k]) => k === target);
    if (found && found[1] !== undefined && found[1] !== null && String(found[1]).trim() !== '') {
      return String(found[1]).trim();
    }
  }
  return '';
}

function normalizeSpaceTypeName(raw: string): SpaceType | null {
  const s = raw.trim();
  if (!s) return null;
  if ((SPACE_TYPES as string[]).includes(s)) return s as SpaceType;
  if (/موقع|خارج|فناء|حوش/.test(s)) return 'الموقع العام';
  if (/سطح/.test(s)) return 'السطح';
  if (/جاف|غرف/.test(s)) return 'الغرف الجافة';
  if (/مدخل|ممر|درج/.test(s)) return 'المدخل والممرات والدرج';
  if (/دورة|دورات|حمام|مياه/.test(s)) return 'دورات المياه';
  if (/مطبخ|غسيل/.test(s)) return 'المطبخ والغسيل';
  return null;
}

export interface ParsedLibraryPreview {
  library: NotesLibraryData;
  componentsCount: number;
  findingsCount: number;
  spaceTypesCount: number;
  warnings: string[];
}

/**
 * Parses an uploaded Excel (.xlsx / .xls), CSV (.csv), or JSON (.json) notes library file.
 * Supports:
 * 1) 2-sheet Excel exported by Mudawwin (الملاحظات + أنواع الفراغات)
 * 2) Single-sheet Excel / CSV with columns: المكوّن, عنوان الملاحظة, القسم, نوع الإجراء, نوع الملاحظة, الوصف, التوصية, [المرجع], [نوع الفراغ]
 * 3) Structured JSON matching NotesLibraryData / v5 format
 */
export async function parseNotesLibraryFromFile(
  file: File,
  fallbackLibrary: NotesLibraryData = DEFAULT_NOTES_LIBRARY_V5
): Promise<ParsedLibraryPreview> {
  const warnings: string[] = [];
  const lowerName = file.name.toLowerCase();

  // Case A: JSON file
  if (lowerName.endsWith('.json') || lowerName.endsWith('.txt')) {
    const text = await file.text();
    const parsed = JSON.parse(text);
    // Support raw v5 structure with Arabic keys or canonical English keys
    if (parsed && Array.isArray(parsed.spaceTypes) && Array.isArray(parsed.components)) {
      const normalized = normalizeLoadedLibrary({
        ...parsed,
        version: parsed.version || `custom-${new Date().toISOString().slice(0, 10)}`,
      });
      return {
        library: normalized,
        componentsCount: normalized.components.length,
        findingsCount: normalized.components.reduce((s, c) => s + c.findings.length, 0),
        spaceTypesCount: normalized.spaceTypes.length,
        warnings,
      };
    }
    throw new Error('ملف JSON لا يطابق بنية مكتبة الملاحظات المطلوبة.');
  }

  // Case B: Excel (.xlsx, .xls) or CSV
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  if (!wb.SheetNames || wb.SheetNames.length === 0) {
    throw new Error('الملف فارغ ولا يحتوي على أوراق عمل.');
  }

  // Identify findings sheet
  const findingsSheetName =
    wb.SheetNames.find((n) => /ملاحظ|findings|notes/i.test(n)) || wb.SheetNames[0];
  const findingsSheet = wb.Sheets[findingsSheetName];
  const rawFindingRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(findingsSheet, { defval: '' });

  if (rawFindingRows.length === 0) {
    throw new Error('ورقة الملاحظات فارغة. يرجى التأكد من وجود صفوف بيانات.');
  }

  const componentMap = new Map<string, LibraryFindingItem[]>();
  const spaceMap = new Map<SpaceType, Set<string>>();

  // Initialize space map with the 6 standard space types
  for (const st of SPACE_TYPES) {
    spaceMap.set(st, new Set<string>());
  }

  let skippedRows = 0;
  let inlineSpaceTypesFound = false;

  for (const row of rawFindingRows) {
    const compName = getCell(row, ['المكوّن', 'المكون', 'component', 'Component']);
    const title = getCell(row, ['عنوان الملاحظة', 'الملاحظة', 'العنوان', 'title', 'Title']);

    if (!compName || !title) {
      skippedRows++;
      continue;
    }

    const shortTitle = getCell(row, ['الاسم المختصر', 'shortTitle']);
    const sectionRaw = getCell(row, ['القسم', 'section', 'Section', 'المحور']);
    const actionRaw = getCell(row, ['نوع الإجراء', 'نوع الاجراء', 'الإجراء', 'actionType', 'action']);
    const findingTypeRaw = getCell(row, ['نوع الملاحظة', 'النوع', 'findingType', 'type']);
    const description = getCell(row, ['الوصف', 'الوصف الفني', 'description', 'Description']);
    const recommendation = getCell(row, ['التوصية', 'توصية المعالجة', 'recommendation', 'Recommendation']);
    const reference = getCell(row, ['المرجع', 'مرجع الكود', 'sbcCode', 'reference', 'Reference']);
    const spaceRaw = getCell(row, ['نوع الفراغ', 'الفراغ', 'spaceType', 'SpaceType']);

    const item: LibraryFindingItem = {
      title: title.slice(0, 180),
      ...(shortTitle ? { shortTitle: shortTitle.slice(0, 40) } : {}),
      section: normalizeSection(sectionRaw),
      actionType: normalizeActionType(actionRaw),
      findingType: normalizeFindingType(findingTypeRaw),
      description: description.slice(0, 1500),
      recommendation: recommendation.slice(0, 1500),
      reference: reference ? reference.slice(0, 60) : '',
    };

    if (!componentMap.has(compName)) {
      componentMap.set(compName, []);
    }
    componentMap.get(compName)!.push(item);

    if (spaceRaw) {
      const parts = spaceRaw.split(/[،,|\/]+/);
      for (const p of parts) {
        const st = normalizeSpaceTypeName(p);
        if (st) {
          inlineSpaceTypesFound = true;
          spaceMap.get(st)!.add(compName);
        }
      }
    }
  }

  if (skippedRows > 0) {
    warnings.push(`تم تجاهل ${skippedRows} صف غير مكتمل (ينقصه اسم المكوّن أو عنوان الملاحظة).`);
  }

  if (componentMap.size === 0) {
    throw new Error('لم يتم العثور على ملاحظات صالحة. تأكد من وجود الأعمدة: «المكوّن» و«عنوان الملاحظة».');
  }

  // Check optional Sheet 2 for space types mapping
  const spaceSheetName = wb.SheetNames.find(
    (n) => n !== findingsSheetName && /فراغ|space/i.test(n)
  );
  let sheet2SpaceTypesFound = false;

  if (spaceSheetName) {
    const spaceSheet = wb.Sheets[spaceSheetName];
    const rawSpaceRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(spaceSheet, { defval: '' });
    for (const row of rawSpaceRows) {
      const stRaw = getCell(row, ['نوع الفراغ', 'الفراغ', 'spaceType', 'type']);
      const compName = getCell(row, ['المكوّن', 'المكون', 'component']);
      const st = normalizeSpaceTypeName(stRaw);
      if (st && compName && componentMap.has(compName)) {
        sheet2SpaceTypesFound = true;
        spaceMap.get(st)!.add(compName);
      }
    }
  }

  // Fallback: map components using fallbackLibrary if no space type sheet or column was provided
  if (!sheet2SpaceTypesFound && !inlineSpaceTypesFound) {
    warnings.push('لم يتضمن الملف ورقة «أنواع الفراغات»، فتم ربط المكونات تلقائياً وفق توزيع المكتبة القياسي.');
    for (const stEntry of fallbackLibrary.spaceTypes) {
      const set = spaceMap.get(stEntry.type) || new Set<string>();
      for (const c of stEntry.components) {
        if (componentMap.has(c)) set.add(c);
      }
      spaceMap.set(stEntry.type, set);
    }
  }

  // Ensure any newly introduced component that wasn't mapped to any space type appears under 'الغرف الجافة'
  const mappedComponents = new Set<string>();
  spaceMap.forEach((set) => set.forEach((c) => mappedComponents.add(c)));
  let unmappedCount = 0;
  for (const compName of componentMap.keys()) {
    if (!mappedComponents.has(compName)) {
      spaceMap.get('الغرف الجافة')!.add(compName);
      unmappedCount++;
    }
  }
  if (unmappedCount > 0) {
    warnings.push(`تمت إضافة ${unmappedCount} مكوّن جديد غير مربوط بنوع فراغ تحت «الغرف الجافة» افتراضياً.`);
  }

  const components: LibraryComponentEntry[] = Array.from(componentMap.entries()).map(([component, findings]) => ({
    component,
    findings,
  }));

  const spaceTypes: LibrarySpaceTypeEntry[] = SPACE_TYPES.map((type) => ({
    type,
    components: Array.from(spaceMap.get(type) || []),
  }));

  const library: NotesLibraryData = {
    about: `مكتبة قاموس الملاحظات (محدّثة من ملف ${file.name})`,
    version: `excel-${new Date().toISOString().slice(0, 10)}`,
    spaceTypes,
    components,
    updatedAt: null,
  };

  return {
    library,
    componentsCount: components.length,
    findingsCount: components.reduce((s, c) => s + c.findings.length, 0),
    spaceTypesCount: spaceTypes.length,
    warnings,
  };
}
