import { sectionLabel } from '../data/notesLibraryV5';
import {
  ActionType,
  DefectItem,
  FindingType,
  NotesLibraryData,
  SectionName,
} from '../types/mudawwin';
import {
  ACTION_TYPES,
  FINDING_TYPES,
  SECTIONS,
  actionTypeToLegacySeverity,
  getAllLibraryComponentNames,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
  isValidComponentName,
} from '../data/notesLibraryV5';
import { getDefectPhotos } from './mudawwinService';

export type AiUpdatableFieldKey =
  | 'title'
  | 'component'
  | 'section'
  | 'actionType'
  | 'findingType'
  | 'description'
  | 'recommendation'
  | 'sbcCode';

export const AI_FIELD_LABELS: Record<AiUpdatableFieldKey, string> = {
  title: 'العنوان',
  component: 'المكوّن',
  section: 'القسم',
  actionType: 'نوع الإجراء',
  findingType: 'نوع الملاحظة',
  description: 'الوصف',
  recommendation: 'التوصية',
  sbcCode: 'المرجع',
};

export interface AiFieldDiff {
  field: AiUpdatableFieldKey;
  label: string;
  oldValue: string;
  newValue: string;
}

export interface AiUnmatchedField {
  field: AiUpdatableFieldKey;
  label: string;
  rawValue: string;
  reason: string;
}

export interface AiDefectProposal {
  /** 1-based defect number shown in prompt */
  noteNumber: number;
  defect: DefectItem;
  updates: Partial<DefectItem>;
  diffs: AiFieldDiff[];
  unmatchedFields: AiUnmatchedField[];
  hasAnyChange: boolean;
}

export interface AiParseResult {
  proposals: AiDefectProposal[];
  missingNoteNumbers: number[];
  unrecognizedBlocksCount: number;
}

export interface AiUndoSnapshotEntry {
  defectId: string;
  previous: Partial<DefectItem>;
}

/** Convert Arabic-Indic (٠-٩) and Persian (۰-۹) digits to Western ASCII (0-9) */
export function normalizeDigits(input: string): string {
  return input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/** Normalize Arabic & Latin text for fuzzy matching (strips diacritics, unifies Alef/Ta-Marbuta/Ya) */
function normalizeForMatch(input: string): string {
  return normalizeDigits(input || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Arabic diacritics & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[«»"'`*_~#•●▪▫\-–—:：()[\]{}،,./\\|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripMarkdownWrapper(value: string): string {
  return value
    .replace(/^\s*[-*•▪●]+\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .replace(/^`+|`+$/g, '')
    .trim();
}

function isEmptyPlaceholder(value: string): boolean {
  const clean = normalizeForMatch(value);
  return (
    !clean ||
    clean === 'لا يوجد' ||
    clean === 'غير محدد' ||
    clean === 'بدون' ||
    clean === 'فارغ' ||
    clean === 'n a' ||
    clean === 'na' ||
    clean === 'none' ||
    clean === 'null' ||
    clean === '-'
  );
}

/** Build the copy-paste Arabic prompt for ChatGPT / Gemini (Zero API cost) */
export function buildAiFillPrompt(
  defects: DefectItem[],
  notesLibrary: NotesLibraryData
): string {
  const validComponents = getAllLibraryComponentNames(notesLibrary);

  const lines: string[] = [
    'أنت مهندس فحص مباني سكنية في السعودية. أعد صياغة كل ملاحظة صياغة هندسية مختصرة، واكتب لكل ملاحظة الحقول التالية بنفس الأسماء والترتيب:',
    '',
    'القيم المسموحة (التزم بها حرفياً):',
    `- القسم: ${SECTIONS.map(sectionLabel).join(' / ')}`,
    `- نوع الإجراء: ${ACTION_TYPES.join(' / ')}`,
    `- نوع الملاحظة: ${FINDING_TYPES.join(' / ')}`,
    `- المكوّن (اختر الأقرب من هذه القائمة): ${validComponents.join('، ')}`,
    '',
    'صيغة الرد المطلوبة لكل ملاحظة:',
    'الملاحظة 1',
    'العنوان: ...',
    'المكوّن: ...',
    'القسم: ...',
    'نوع الإجراء: ...',
    'نوع الملاحظة: ...',
    'الوصف: ...',
    'التوصية: ...',
    'المرجع: ...',
    '',
    'ملاحظة مهمة: إذا لم يتوفر مرجع محدد من كود البناء السعودي اترك سطر المرجع فارغاً أو اكتب رقم بند حقيقي ومطابق فقط دون تخمين.',
    '',
    'الملاحظات المطلوب صياغتها:',
    '',
  ];

  defects.forEach((d, idx) => {
    const num = idx + 1;
    const locationText =
      d.room && d.room !== d.floor ? `${d.floor} › ${d.room}` : d.floor || d.room || 'غير محدد';
    const photoCount = getDefectPhotos(d).length;
    const currentTextParts = [
      d.title?.trim(),
      d.description?.trim() && d.description.trim() !== d.title?.trim()
        ? d.description.trim()
        : '',
      d.recommendation?.trim() ? `توصية حالية: ${d.recommendation.trim()}` : '',
    ].filter(Boolean);

    lines.push(`الملاحظة ${num}`);
    lines.push(`الموقع: ${locationText}`);
    lines.push(`المكوّن الحالي: ${d.component?.trim() || 'غير محدد'}`);
    lines.push(`النص الميداني: ${currentTextParts.join(' — ') || 'بدون نص'}`);
    lines.push(`عدد الصور: ${photoCount}`);
    lines.push('');
  });

  return lines.join('\n').trim();
}

const FIELD_ALIAS_MAP: Record<string, AiUpdatableFieldKey> = {
  // Title
  العنوان: 'title',
  عنوان: 'title',
  'عنوان الملاحظه': 'title',
  البند: 'title',
  بند: 'title',
  title: 'title',
  heading: 'title',
  subject: 'title',
  item: 'title',

  // Component
  المكون: 'component',
  مكون: 'component',
  العنصر: 'component',
  عنصر: 'component',
  component: 'component',
  element: 'component',

  // Section
  القسم: 'section',
  قسم: 'section',
  التخصص: 'section',
  تخصص: 'section',
  التصنيف: 'section',
  section: 'section',
  category: 'section',
  discipline: 'section',
  trade: 'section',

  // Action Type
  'نوع الاجراء': 'actionType',
  الاجراء: 'actionType',
  اجراء: 'actionType',
  الاولويه: 'actionType',
  اولويه: 'actionType',
  الخطوره: 'actionType',
  خطوره: 'actionType',
  'درجه الخطوره': 'actionType',
  'مستوي الخطوره': 'actionType',
  action: 'actionType',
  'action type': 'actionType',
  severity: 'actionType',
  priority: 'actionType',
  urgency: 'actionType',

  // Finding Type
  'نوع الملاحظه': 'findingType',
  'نوع العيب': 'findingType',
  النوع: 'findingType',
  نوع: 'findingType',
  'finding type': 'findingType',
  'defect type': 'findingType',
  type: 'findingType',
  nature: 'findingType',

  // Description
  الوصف: 'description',
  وصف: 'description',
  'وصف الملاحظه': 'description',
  'وصف العيب': 'description',
  'الوصف الفني': 'description',
  الملاحظه: 'description',
  ملاحظه: 'description',
  'نص الملاحظه': 'description',
  'الملاحظه الفنيه': 'description',
  التفاصيل: 'description',
  الشرح: 'description',
  description: 'description',
  note: 'description',
  notes: 'description',
  details: 'description',
  observation: 'description',
  finding: 'description',

  // Recommendation
  التوصيه: 'recommendation',
  توصيه: 'recommendation',
  توصيات: 'recommendation',
  'التوصيه الفنيه': 'recommendation',
  المعالجه: 'recommendation',
  معالجه: 'recommendation',
  'توصيه المعالجه': 'recommendation',
  'طريقه المعالجه': 'recommendation',
  'الاجراء المقترح': 'recommendation',
  الحل: 'recommendation',
  حل: 'recommendation',
  'الحل المقترح': 'recommendation',
  recommendation: 'recommendation',
  recommendations: 'recommendation',
  remediation: 'recommendation',
  fix: 'recommendation',
  solution: 'recommendation',
  'action required': 'recommendation',

  // Reference / SBC Code
  المرجع: 'sbcCode',
  مرجع: 'sbcCode',
  الكود: 'sbcCode',
  كود: 'sbcCode',
  'كود البناء': 'sbcCode',
  'كود البناء السعودي': 'sbcCode',
  'المرجع sbc': 'sbcCode',
  reference: 'sbcCode',
  ref: 'sbcCode',
  code: 'sbcCode',
  sbc: 'sbcCode',
  'sbc code': 'sbcCode',
  standard: 'sbcCode',
};

function matchSectionStrict(raw: string): SectionName | null {
  const norm = normalizeForMatch(raw);
  if (!norm) return null;

  if (
    norm === 'انشاء' ||
    norm.includes('انشاء') ||
    norm.includes('انشائ') ||
    norm.includes('عزل') ||
    norm.includes('هيكل') ||
    norm.includes('خرسان') ||
    /\b(structural|structure|envelope|waterproof|civil)\b/.test(norm)
  ) {
    return 'إنشاء';
  }
  if (
    norm === 'كهرباء' ||
    norm.includes('كهرب') ||
    norm.includes('سلامه') ||
    norm.includes('انذار') ||
    norm.includes('حريق') ||
    /\b(electrical|electric|power|lighting|safety)\b/.test(norm)
  ) {
    return 'كهرباء';
  }
  if (
    norm === 'سباكه' ||
    norm.includes('سباك') ||
    norm.includes('صحي') ||
    norm.includes('صرف') ||
    norm.includes('تكييف') ||
    norm.includes('مياه') ||
    norm.includes('ميكانيك') ||
    /\b(plumbing|sanitary|hvac|water|drainage|mechanical)\b/.test(norm)
  ) {
    return 'سباكة';
  }
  if (
    norm === 'تشطيبات' ||
    norm.includes('تشطيب') ||
    norm.includes('معماري') ||
    norm.includes('دهان') ||
    norm.includes('بلاط') ||
    norm.includes('ارضيات') ||
    norm.includes('جبس') ||
    norm.includes('نجار') ||
    norm.includes('الالمنيوم') ||
    norm.includes('المنيوم') ||
    /\b(finishes|finishing|architectural|architecture|interior|paint)\b/.test(norm)
  ) {
    return 'تشطيبات';
  }

  return null;
}

function matchActionTypeStrict(raw: string): ActionType | null {
  const norm = normalizeForMatch(raw);
  if (!norm) return null;

  if (
    norm.includes('طارئ') ||
    norm.includes('عاجل') ||
    norm.includes('فوري') ||
    norm.includes('حرج') ||
    norm.includes('خطير') ||
    norm.includes('خطر') ||
    norm.includes('عال') ||
    norm.includes('مرتفع') ||
    /\b(urgent|critical|emergency|immediate|high|severe)\b/.test(norm)
  ) {
    return 'طارئ';
  }
  if (
    norm.includes('لازم') ||
    norm.includes('مهم') ||
    norm.includes('ضروري') ||
    norm.includes('مطلوب') ||
    norm.includes('متوسط') ||
    norm.includes('اساسي') ||
    /\b(required|necessary|medium|moderate|important|essential|standard)\b/.test(norm)
  ) {
    return 'لازم';
  }
  if (
    norm.includes('تكميلي') ||
    norm.includes('تحسين') ||
    norm.includes('بسيط') ||
    norm.includes('منخفض') ||
    norm.includes('ثانوي') ||
    norm.includes('اختياري') ||
    norm.includes('جمالي') ||
    norm.includes('ملاحظه') ||
    /\b(complementary|optional|cosmetic|minor|low|note|enhancement|advisory)\b/.test(norm)
  ) {
    return 'تكميلي';
  }

  return null;
}

function matchFindingTypeStrict(raw: string): FindingType | null {
  const norm = normalizeForMatch(raw);
  if (!norm) return null;

  if (
    norm.includes('نقص') ||
    norm.includes('ناقص') ||
    norm.includes('غياب') ||
    norm.includes('مفقود') ||
    norm.includes('غير موجود') ||
    norm.includes('عدم وجود') ||
    norm.includes('غير مكتمل') ||
    /\b(missing|omission|incomplete|absent|lack|shortage)\b/.test(norm)
  ) {
    return 'نقص';
  }
  if (
    norm.includes('خلل') ||
    norm.includes('عطل') ||
    norm.includes('لا يعمل') ||
    norm.includes('فشل') ||
    norm.includes('تشغيل') ||
    /\b(malfunction|fault|failure|functional|broken|inoperative)\b/.test(norm)
  ) {
    return 'خلل';
  }
  if (
    norm.includes('عيب') ||
    norm.includes('عيوب') ||
    norm.includes('تلف') ||
    norm.includes('ضرر') ||
    norm.includes('تشوه') ||
    norm.includes('رداءه') ||
    /\b(defect|flaw|damage|poor|imperfection)\b/.test(norm)
  ) {
    return 'عيب';
  }

  return null;
}

function matchComponentStrict(raw: string, validComponents: string[]): string | null {
  const cleanRaw = stripMarkdownWrapper(raw);
  if (!isValidComponentName(cleanRaw)) return null;
  const normRaw = normalizeForMatch(cleanRaw);
  if (!normRaw) return null;

  // 1. Exact normalized match
  for (const comp of validComponents) {
    if (normalizeForMatch(comp) === normRaw) {
      return comp;
    }
  }

  // 2. Substring match (prefer tightest length match)
  let bestSubMatch: { comp: string; score: number } | null = null;
  for (const comp of validComponents) {
    const normComp = normalizeForMatch(comp);
    if (!normComp) continue;
    if (normComp.includes(normRaw) || normRaw.includes(normComp)) {
      const ratio =
        Math.min(normComp.length, normRaw.length) / Math.max(normComp.length, normRaw.length);
      if (ratio >= 0.4 && (!bestSubMatch || ratio > bestSubMatch.score)) {
        bestSubMatch = { comp, score: ratio };
      }
    }
  }
  if (bestSubMatch) return bestSubMatch.comp;

  // 3. Token overlap match (e.g. "أرضية" vs "الأرضيات" or "باب الغرفة" vs "الأبواب")
  const rawTokens = normRaw
    .split(' ')
    .filter((t) => t.length >= 2)
    .map((t) => (t.startsWith('ال') && t.length > 3 ? t.slice(2) : t));

  if (rawTokens.length === 0) return null;

  let bestTokenMatch: { comp: string; score: number } | null = null;
  for (const comp of validComponents) {
    const compTokens = normalizeForMatch(comp)
      .split(' ')
      .filter((t) => t.length >= 2)
      .map((t) => (t.startsWith('ال') && t.length > 3 ? t.slice(2) : t));
    if (compTokens.length === 0) continue;

    let hits = 0;
    for (const rt of rawTokens) {
      if (
        compTokens.some(
          (ct) => ct === rt || (rt.length >= 3 && ct.length >= 3 && (ct.includes(rt) || rt.includes(ct)))
        )
      ) {
        hits += 1;
      }
    }
    const score = hits / Math.max(rawTokens.length, compTokens.length);
    if (hits > 0 && score >= 0.5 && (!bestTokenMatch || score > bestTokenMatch.score)) {
      bestTokenMatch = { comp, score };
    }
  }

  return bestTokenMatch ? bestTokenMatch.comp : null;
}

/** Detect if a line is a block header such as "الملاحظة 1", "ملاحظة رقم ٢", "Note #3", "Defect 4:" */
function extractBlockNumber(rawLine: string): number | null {
  const line = normalizeDigits(stripMarkdownWrapper(rawLine))
    .replace(/^#+\s*/, '')
    .trim();
  if (!line) return null;

  // Must NOT be a field line like "نوع الملاحظة: عيب" or "الملاحظة: يوجد كسر"
  const explicitMatch = line.match(
    /^(?:الملاحظ[ةه]|ملاحظ[ةه]|البند|بند|note|defect|finding|item)\s*(?:رقم|#|:|-)?\s*(\d{1,3})\s*(?:[:.\-–—)\]]\s*.*)?$/i
  );
  if (explicitMatch) {
    const n = Number.parseInt(explicitMatch[1], 10);
    return Number.isFinite(n) && n >= 1 ? n : null;
  }

  // Standalone "#1" or "1)" or "1." header with nothing else or short separator
  const hashMatch = line.match(/^#\s*(\d{1,3})\s*[:.\-–—]?$/);
  if (hashMatch) {
    const n = Number.parseInt(hashMatch[1], 10);
    return Number.isFinite(n) && n >= 1 ? n : null;
  }

  return null;
}

/**
 * Parse a line as "Field Label: value", "Field Label - value", or standalone "Field Label" (newline-separated)
 * if the label matches a known Arabic/English alias.
 */
function extractFieldLine(rawLine: string): { key: AiUpdatableFieldKey; value: string } | null {
  const cleaned = rawLine
    .replace(/^\s*[-*•▪●]+\s*/, '')
    .replace(/^#+\s*/, '')
    .trim();
  if (!cleaned) return null;

  // 1. Colon separator (":" or "：")
  const colonIdx = cleaned.search(/[:：]/);
  if (colonIdx > 0) {
    const rawKey = cleaned.slice(0, colonIdx);
    const rawVal = cleaned.slice(colonIdx + 1);
    const normKey = normalizeForMatch(rawKey);
    const mapped = FIELD_ALIAS_MAP[normKey];
    if (mapped) {
      return {
        key: mapped,
        value: stripMarkdownWrapper(rawVal),
      };
    }
  }

  // 2. Dash / en-dash / em-dash separator (" - ", " – ", " — ", or "Label- value")
  const dashMatch = cleaned.match(/^(.+?)\s*[-–—]\s+(.+)$/);
  if (dashMatch) {
    const normKey = normalizeForMatch(dashMatch[1]);
    const mapped = FIELD_ALIAS_MAP[normKey];
    if (mapped) {
      return {
        key: mapped,
        value: stripMarkdownWrapper(dashMatch[2]),
      };
    }
  }

  // 3. Standalone label on its own line (value comes on the following line)
  const standaloneNorm = normalizeForMatch(cleaned);
  const standaloneMapped = FIELD_ALIAS_MAP[standaloneNorm];
  if (standaloneMapped) {
    return {
      key: standaloneMapped,
      value: '',
    };
  }

  return null;
}

interface RawParsedBlock {
  noteNumber: number;
  fields: Partial<Record<AiUpdatableFieldKey, string>>;
}

function splitIntoBlocks(rawText: string, singleTargetFallback: boolean): {
  blocks: RawParsedBlock[];
  unrecognizedBlocksCount: number;
} {
  const lines = normalizeDigits(rawText || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: RawParsedBlock[] = [];
  let current: RawParsedBlock | null = null;
  let lastFieldKey: AiUpdatableFieldKey | null = null;
  let unrecognizedBlocksCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      lastFieldKey = null;
      continue;
    }

    // Divider lines like "---" or "==="
    if (/^[-=_*─━]{3,}$/.test(trimmed)) {
      lastFieldKey = null;
      continue;
    }

    const headerNum = extractBlockNumber(trimmed);
    if (headerNum !== null) {
      current = { noteNumber: headerNum, fields: {} };
      blocks.push(current);
      lastFieldKey = null;
      continue;
    }

    const fieldMatch = extractFieldLine(trimmed);
    if (fieldMatch) {
      if (!current) {
        if (singleTargetFallback) {
          current = { noteNumber: 1, fields: {} };
          blocks.push(current);
        } else {
          // Even for multiple targets, if first block has fields before any header, assume Note 1
          if (blocks.length === 0) {
            current = { noteNumber: 1, fields: {} };
            blocks.push(current);
          } else {
            unrecognizedBlocksCount += 1;
            continue;
          }
        }
      }
      current.fields[fieldMatch.key] = fieldMatch.value;
      lastFieldKey = fieldMatch.key;
      continue;
    }

    // Continuation line for multi-line description / recommendation / title
    if (
      current &&
      lastFieldKey &&
      (lastFieldKey === 'description' ||
        lastFieldKey === 'recommendation' ||
        lastFieldKey === 'title')
    ) {
      const prev = current.fields[lastFieldKey] || '';
      const cont = stripMarkdownWrapper(trimmed);
      if (cont) {
        current.fields[lastFieldKey] = prev ? `${prev}\n${cont}` : cont;
      }
    }
  }

  return { blocks, unrecognizedBlocksCount };
}

/**
 * Flexibly parses an AI response (Arabic/English labels, Arabic/English digits, fuzzy option matching)
 * and builds diff previews per defect without modifying any approval status.
 */
export function parseAiFillResponse(
  rawText: string,
  targetDefects: DefectItem[],
  notesLibrary: NotesLibraryData
): AiParseResult {
  const validComponents = getAllLibraryComponentNames(notesLibrary);
  const { blocks, unrecognizedBlocksCount } = splitIntoBlocks(
    rawText,
    targetDefects.length === 1
  );

  // Deduplicate by noteNumber (keep latest if AI repeated a block)
  const blockByNum = new Map<number, RawParsedBlock>();
  let extraOutOfRange = 0;
  for (const blk of blocks) {
    if (blk.noteNumber >= 1 && blk.noteNumber <= targetDefects.length) {
      blockByNum.set(blk.noteNumber, blk);
    } else {
      extraOutOfRange += 1;
    }
  }

  const proposals: AiDefectProposal[] = [];
  const missingNoteNumbers: number[] = [];

  targetDefects.forEach((defect, idx) => {
    const noteNumber = idx + 1;
    const block = blockByNum.get(noteNumber);
    if (!block) {
      missingNoteNumbers.push(noteNumber);
      return;
    }

    const updates: Partial<DefectItem> = {};
    const diffs: AiFieldDiff[] = [];
    const unmatchedFields: AiUnmatchedField[] = [];

    const pushDiff = (field: AiUpdatableFieldKey, oldValue: string, newValue: string) => {
      if ((oldValue || '').trim() !== (newValue || '').trim()) {
        diffs.push({
          field,
          label: AI_FIELD_LABELS[field],
          oldValue: oldValue || '',
          newValue: newValue || '',
        });
      }
    };

    // 1. Title
    if (block.fields.title !== undefined) {
      const cleanTitle = block.fields.title.trim().slice(0, 180);
      if (!isEmptyPlaceholder(cleanTitle)) {
        updates.title = cleanTitle;
        pushDiff('title', defect.title || '', cleanTitle);
      }
    }

    // 2. Component (fuzzy match against library components; unmatched -> left empty & flagged)
    if (block.fields.component !== undefined) {
      const rawComp = block.fields.component.trim();
      if (!isEmptyPlaceholder(rawComp)) {
        const matchedComp = matchComponentStrict(rawComp, validComponents);
        if (matchedComp) {
          updates.component = matchedComp;
          pushDiff('component', defect.component || '', matchedComp);
        } else {
          // Unmatched component: leave empty & alert engineer
          if (defect.component) {
            updates.component = '';
            pushDiff('component', defect.component, '');
          }
          unmatchedFields.push({
            field: 'component',
            label: AI_FIELD_LABELS.component,
            rawValue: rawComp,
            reason: 'غير موجود في قائمة مكوّنات القاموس — تُرك فارغاً لاختيارك اليدوي',
          });
        }
      }
    }

    // 3. Section (strictly one of the 4 canonical sections; unmatched -> left unchanged/flagged)
    if (block.fields.section !== undefined) {
      const rawSec = block.fields.section.trim();
      if (!isEmptyPlaceholder(rawSec)) {
        const matchedSec = matchSectionStrict(rawSec);
        if (matchedSec) {
          updates.section = matchedSec;
          updates.category = matchedSec;
          pushDiff('section', sectionLabel(getDefectSection(defect)), sectionLabel(matchedSec));
        } else {
          unmatchedFields.push({
            field: 'section',
            label: AI_FIELD_LABELS.section,
            rawValue: rawSec,
            reason: `لم يطابق الأقسام الأربعة (${SECTIONS.map(sectionLabel).join(' / ')}) — لم يُطبّق`,
          });
        }
      }
    }

    // 4. Action Type (طارئ / لازم / تكميلي)
    if (block.fields.actionType !== undefined) {
      const rawAct = block.fields.actionType.trim();
      if (!isEmptyPlaceholder(rawAct)) {
        const matchedAct = matchActionTypeStrict(rawAct);
        if (matchedAct) {
          updates.actionType = matchedAct;
          updates.severity = actionTypeToLegacySeverity(matchedAct);
          pushDiff('actionType', getDefectActionType(defect), matchedAct);
        } else {
          unmatchedFields.push({
            field: 'actionType',
            label: AI_FIELD_LABELS.actionType,
            rawValue: rawAct,
            reason: `لم يطابق (${ACTION_TYPES.join(' / ')}) — لم يُطبّق`,
          });
        }
      }
    }

    // 5. Finding Type (عيب / خلل / نقص)
    if (block.fields.findingType !== undefined) {
      const rawFt = block.fields.findingType.trim();
      if (!isEmptyPlaceholder(rawFt)) {
        const matchedFt = matchFindingTypeStrict(rawFt);
        if (matchedFt) {
          updates.findingType = matchedFt;
          pushDiff('findingType', getDefectFindingType(defect), matchedFt);
        } else {
          unmatchedFields.push({
            field: 'findingType',
            label: AI_FIELD_LABELS.findingType,
            rawValue: rawFt,
            reason: `لم يطابق (${FINDING_TYPES.join(' / ')}) — لم يُطبّق`,
          });
        }
      }
    }

    // 6. Description
    if (block.fields.description !== undefined) {
      const cleanDesc = block.fields.description.trim().slice(0, 2000);
      if (!isEmptyPlaceholder(cleanDesc)) {
        updates.description = cleanDesc;
        pushDiff('description', defect.description || '', cleanDesc);
      }
    }

    // 7. Recommendation
    if (block.fields.recommendation !== undefined) {
      const cleanRec = block.fields.recommendation.trim().slice(0, 1500);
      if (!isEmptyPlaceholder(cleanRec)) {
        updates.recommendation = cleanRec;
        pushDiff('recommendation', defect.recommendation || '', cleanRec);
      }
    }

    // 8. Reference / SBC Code
    if (block.fields.sbcCode !== undefined) {
      const rawRef = block.fields.sbcCode.trim().slice(0, 60);
      if (!isEmptyPlaceholder(rawRef)) {
        updates.sbcCode = rawRef;
        pushDiff('sbcCode', defect.sbcCode || '', rawRef);
      }
    }

    proposals.push({
      noteNumber,
      defect,
      updates,
      diffs,
      unmatchedFields,
      hasAnyChange: diffs.length > 0,
    });
  });

  return {
    proposals,
    missingNoteNumbers,
    unrecognizedBlocksCount: unrecognizedBlocksCount + extraOutOfRange,
  };
}

/** Snapshot current fields before applying an AI proposal so Undo restores exact previous state */
export function buildUndoSnapshotForProposals(
  proposals: AiDefectProposal[]
): AiUndoSnapshotEntry[] {
  return proposals
    .filter((p) => p.hasAnyChange)
    .map((p) => {
      const d = p.defect;
      const previous: Partial<DefectItem> = {};
      if ('title' in p.updates) previous.title = d.title || '';
      if ('component' in p.updates) previous.component = d.component || '';
      if ('section' in p.updates) {
        previous.section = d.section;
        previous.category = d.category;
      }
      if ('actionType' in p.updates) {
        previous.actionType = d.actionType;
        previous.severity = d.severity;
      }
      if ('findingType' in p.updates) previous.findingType = d.findingType;
      if ('description' in p.updates) previous.description = d.description || '';
      if ('recommendation' in p.updates) previous.recommendation = d.recommendation || '';
      if ('sbcCode' in p.updates) previous.sbcCode = d.sbcCode || '';
      return {
        defectId: d.id,
        previous,
      };
    });
}

export interface SingleDefectPromptContext {
  floor: string;
  room: string;
  component?: string;
  title?: string;
  description?: string;
  recommendation?: string;
}

/** Build a concise copy-paste prompt for a single defect inside the defect editor */
export function buildSingleDefectSmartPrompt(
  ctx: SingleDefectPromptContext,
  notesLibrary: NotesLibraryData
): string {
  const validComponents = getAllLibraryComponentNames(notesLibrary);
  const locationText =
    ctx.room && ctx.room !== ctx.floor
      ? `${ctx.floor} › ${ctx.room}`
      : ctx.floor || ctx.room || 'غير محدد';

  const currentParts = [
    ctx.title?.trim(),
    ctx.description?.trim() && ctx.description.trim() !== ctx.title?.trim()
      ? ctx.description.trim()
      : '',
    ctx.recommendation?.trim() ? `التوصية الحالية: ${ctx.recommendation.trim()}` : '',
  ].filter(Boolean);

  return [
    'أنت مهندس فحص مباني سكنية في السعودية. أعد صياغة هذه الملاحظة صياغة هندسية مختصرة وواضحة، واكتب الرد بنفس أسماء الحقول التالية فقط:',
    '',
    'العنوان: ...',
    'المكوّن: ...',
    'القسم: ...',
    'نوع الإجراء: ...',
    'نوع الملاحظة: ...',
    'الوصف: ...',
    'التوصية: ...',
    'المرجع: ...',
    '',
    'القيم المسموحة:',
    `- القسم: ${SECTIONS.map(sectionLabel).join(' / ')}`,
    `- نوع الإجراء: ${ACTION_TYPES.join(' / ')}`,
    `- نوع الملاحظة: ${FINDING_TYPES.join(' / ')}`,
    `- المكوّن (اختر الأقرب): ${validComponents.join('، ')}`,
    '- المرجع: اكتب بند كود البناء السعودي (SBC) المطابق إن وُجد وإلا اتركه فارغاً دون تخمين.',
    '',
    'بيانات الملاحظة الحالية:',
    `المكان: ${locationText}`,
    `المكوّن الحالي: ${ctx.component?.trim() || 'غير محدد'}`,
    `النص الحالي: ${currentParts.join(' — ') || 'بدون نص'}`,
  ].join('\n');
}

export interface SingleDefectSmartParseResult {
  title?: string;
  component?: string;
  section?: SectionName;
  actionType?: ActionType;
  findingType?: FindingType;
  description?: string;
  recommendation?: string;
  sbcCode?: string;
  filledFields: AiUpdatableFieldKey[];
  usedFallback: boolean;
}

/**
 * Flexibly parses freeform or AI-generated text for a single defect editor.
 * - Accepts Arabic/English labels separated by ":", "-", "—", or newline.
 * - Matches section, actionType, findingType, component against allowed values.
 * - Leaves unfound/unmatched fields undefined (untouched).
 * - If no field labels exist in the text: line 1 -> title, remaining lines -> description.
 */
export function parseSingleDefectSmartText(
  rawText: string,
  notesLibrary: NotesLibraryData
): SingleDefectSmartParseResult {
  const validComponents = getAllLibraryComponentNames(notesLibrary);
  const lines = normalizeDigits(rawText || '').replace(/\r\n/g, '\n').split('\n');

  const extracted: Partial<Record<AiUpdatableFieldKey, string>> = {};
  let activeKey: AiUpdatableFieldKey | null = null;
  let foundAnyLabel = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (activeKey && extracted[activeKey]) {
        activeKey = null;
      }
      continue;
    }

    // Skip pure divider lines
    if (/^[-=_*─━]{3,}$/.test(trimmed)) {
      activeKey = null;
      continue;
    }

    // Ignore block headers like "الملاحظة 1" if pasted from multi-note AI reply
    if (extractBlockNumber(trimmed) !== null) {
      activeKey = null;
      continue;
    }

    const fieldMatch = extractFieldLine(trimmed);
    if (fieldMatch) {
      foundAnyLabel = true;
      activeKey = fieldMatch.key;
      if (fieldMatch.value) {
        extracted[fieldMatch.key] = fieldMatch.value;
      }
      continue;
    }

    // Continuation line (also captures value right below a standalone label line)
    if (activeKey) {
      const cont = stripMarkdownWrapper(trimmed);
      if (cont) {
        const prev = extracted[activeKey] || '';
        extracted[activeKey] = prev ? `${prev}\n${cont}` : cont;
      }
    }
  }

  const result: SingleDefectSmartParseResult = {
    filledFields: [],
    usedFallback: false,
  };

  // Fallback when no recognized field labels were found: first line -> title, rest -> description
  if (!foundAnyLabel) {
    const cleanLines = lines
      .map((l) => stripMarkdownWrapper(l.trim()))
      .filter((l) => l && !/^[-=_*─━]{3,}$/.test(l) && extractBlockNumber(l) === null);

    if (cleanLines.length === 0) return result;

    result.title = cleanLines[0].slice(0, 180);
    result.filledFields.push('title');

    if (cleanLines.length > 1) {
      result.description = cleanLines.slice(1).join('\n').slice(0, 2000);
      result.filledFields.push('description');
    }
    result.usedFallback = true;
    return result;
  }

  if (extracted.title && !isEmptyPlaceholder(extracted.title)) {
    result.title = extracted.title.trim().slice(0, 180);
    result.filledFields.push('title');
  }

  if (extracted.component && !isEmptyPlaceholder(extracted.component)) {
    const matchedComp = matchComponentStrict(extracted.component, validComponents);
    if (matchedComp) {
      result.component = matchedComp;
      result.filledFields.push('component');
    }
  }

  if (extracted.section && !isEmptyPlaceholder(extracted.section)) {
    const matchedSec = matchSectionStrict(extracted.section);
    if (matchedSec) {
      result.section = matchedSec;
      result.filledFields.push('section');
    }
  }

  if (extracted.actionType && !isEmptyPlaceholder(extracted.actionType)) {
    const matchedAct = matchActionTypeStrict(extracted.actionType);
    if (matchedAct) {
      result.actionType = matchedAct;
      result.filledFields.push('actionType');
    }
  }

  if (extracted.findingType && !isEmptyPlaceholder(extracted.findingType)) {
    const matchedFt = matchFindingTypeStrict(extracted.findingType);
    if (matchedFt) {
      result.findingType = matchedFt;
      result.filledFields.push('findingType');
    }
  }

  if (extracted.description && !isEmptyPlaceholder(extracted.description)) {
    result.description = extracted.description.trim().slice(0, 2000);
    result.filledFields.push('description');
  }

  if (extracted.recommendation && !isEmptyPlaceholder(extracted.recommendation)) {
    result.recommendation = extracted.recommendation.trim().slice(0, 1500);
    result.filledFields.push('recommendation');
  }

  if (extracted.sbcCode && !isEmptyPlaceholder(extracted.sbcCode)) {
    result.sbcCode = extracted.sbcCode.trim().slice(0, 60);
    result.filledFields.push('sbcCode');
  }

  return result;
}

