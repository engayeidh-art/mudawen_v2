import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import {
  PLATFORM_FORMS,
  PLATFORM_GROUPS,
  PlatformForm,
  PlatformGroup,
  PlatformItem,
  PlatformKind,
  platformGroupFor,
  platformItemFor,
} from '../data/platformItems';
import { PlatformEntryState } from '../types/mudawwin';
import { defectLocations, locationsLabel } from './defectLocations';
import { BuiltReportDocument, NumberedDefect, sanitizeZipSegment } from './reportDocumentBuilder';
import { dataUrlToUint8Array, deliverFiles, ensureJpegDataUrl } from './reportExporters';

export interface PlatformNote {
  nd: NumberedDefect;
  note: string;
  recommendation: string;
  room: string; // the platform's own list value
  floor: string;
  action: string;
  places: string; // where it really is, as written in Mudawen
  group: PlatformGroup; // floors or walls, in the items that hold both
  check: boolean; // the item is a guess: the engineer should look at it
}

export interface PlatformItemEntry {
  item: PlatformItem;
  tabId: string;
  tabName: string;
  status: string;
  notes: PlatformNote[];
}

/** What the platform expects for an item with nothing recorded on it. */
export const SOUND_VALUES = {
  status: 'لا توجد ملاحظة ظاهرة',
  note: 'لا توجد ملاحظة',
  room: 'الجميع',
  floor: 'جميع الأدوار',
  action: 'لا يحتاج إجراء',
  recommendation: 'لا توجد ملاحظة',
};

function platformRoom(kind: PlatformKind, floor: string, room: string): string {
  const det = kind === 'detailed';
  const r = (room || floor || '').trim();
  if (/حمام|دور(ة|ات) ?(ال)?مياه/.test(r)) return 'دورة مياه';
  if (/مطبخ/.test(r)) return 'مطبخ';
  if (/درج|ممر|مدخل/.test(r)) return det ? 'ممر' : 'الممرات';
  if (/سطح/.test(r)) return 'سطح';
  if (/سور/.test(r)) return det ? 'السور' : 'المناطق الخارجية';
  if (/الموقع العام/.test(r)) return det ? 'الموقع العام' : 'المناطق الخارجية';
  if (/بلكون|شرف|مواقف|كراج|فناء|حوش|واجه|حديقة|مسبح/.test(r)) return 'المناطق الخارجية';
  if (/صالة|مجلس|طعام|معيشة/.test(r)) return det ? 'الصالة' : 'صالة';
  if (/نوم|خادمة|ماستر/.test(r)) return 'غرفة نوم';
  return 'الجميع';
}

/** The platform takes one floor and one room per note: a note in several places becomes «جميع الأدوار» / «الجميع». */
function platformPlace(kind: PlatformKind, nd: NumberedDefect): { floor: string; room: string } {
  const locs = defectLocations(nd.defect);
  const floors = [...new Set(locs.map((l) => (/الموقع العام/.test(l.floor) ? 'الدور الأرضي' : l.floor || 'الدور الأرضي')))];
  const rooms = [...new Set(locs.map((l) => platformRoom(kind, l.floor, l.room)))];
  return { floor: floors.length > 1 ? 'جميع الأدوار' : floors[0], room: rooms.length > 1 ? 'الجميع' : rooms[0] };
}

const moveKey = (kind: PlatformKind, id: string) => `${kind}:${id}`;

export function buildPlatformEntries(
  kind: PlatformKind,
  docModel: BuiltReportDocument,
  state?: PlatformEntryState
): PlatformItemEntry[] {
  const form: PlatformForm = PLATFORM_FORMS[kind];
  const entries = form.tabs.flatMap((t) =>
    t.items.map<PlatformItemEntry>((item) => ({ item, tabId: t.id, tabName: t.name, status: SOUND_VALUES.status, notes: [] }))
  );
  const byId = new Map(entries.map((e) => [e.item.id, e]));

  for (const nd of docModel.numberedDefects) {
    const moved = state?.moved?.[moveKey(kind, nd.defect.id)];
    const auto = platformItemFor(kind, { component: nd.defect.component || '', title: nd.defect.title, section: nd.section });
    const target = (moved && byId.get(moved)) || byId.get(auto.itemId)!;
    target.notes.push({
      nd,
      note: (nd.defect.description || '').trim() || nd.defect.title,
      recommendation: (nd.defect.recommendation || '').trim(),
      ...platformPlace(kind, nd),
      action: nd.actionType === 'تكميلي' ? 'اجراء تكميلي' : 'اجراء لازم',
      places: locationsLabel(defectLocations(nd.defect)),
      group: platformGroupFor(kind, target.item.id, {
        component: nd.defect.component || '',
        title: nd.defect.title,
        description: nd.defect.description || '',
      }),
      check: auto.check && !(moved && byId.has(moved)),
    });
  }
  for (const e of entries) {
    if (e.notes.length) {
      e.notes.sort((a, b) => PLATFORM_GROUPS.indexOf(a.group) - PLATFORM_GROUPS.indexOf(b.group));
      e.status = e.notes.some((n) => n.nd.actionType === 'طارئ') ? 'ملاحظة رئيسية' : 'ملاحظة ثانوية';
    }
  }
  return entries;
}

export function withMovedNote(state: PlatformEntryState, kind: PlatformKind, defectId: string, itemId: string): PlatformEntryState {
  return { ...state, moved: { ...state.moved, [moveKey(kind, defectId)]: itemId } };
}

export function isItemDone(state: PlatformEntryState | undefined, kind: PlatformKind, itemId: string): boolean {
  return Boolean(state?.done?.includes(`${kind}:${itemId}`));
}

export function withItemDone(state: PlatformEntryState, kind: PlatformKind, itemId: string, done: boolean): PlatformEntryState {
  const key = `${kind}:${itemId}`;
  const rest = (state.done || []).filter((k) => k !== key);
  return { ...state, done: done ? [...rest, key] : rest };
}

async function jpegBytes(dataUrl?: string): Promise<Uint8Array | null> {
  return dataUrl ? dataUrlToUint8Array(await ensureJpegDataUrl(dataUrl)) : null;
}

/** One note's photos as separate files. Returns how many were saved. */
export async function savePlatformNotePhotos(note: PlatformNote, photoMap: Map<string, string>): Promise<number> {
  const files: File[] = [];
  for (const ph of note.nd.allPhotos) {
    const bytes = await jpegBytes(photoMap.get(ph.id));
    if (bytes) files.push(new File([bytes as BlobPart], `${ph.code}.jpg`, { type: 'image/jpeg' }));
  }
  if (files.length) await deliverFiles(files);
  return files.length;
}

/** All photos in folders named after the platform's tabs and items, with one Excel row per item and note. Returns the photos left out. */
export async function exportPlatformEntryZip(
  kind: PlatformKind,
  docModel: BuiltReportDocument,
  entries: PlatformItemEntry[],
  photoMap: Map<string, string>
): Promise<number> {
  const form = PLATFORM_FORMS[kind];
  const zip = new JSZip();
  const rows: Record<string, string | number>[] = [];
  let missing = 0;
  const two = (n: number) => String(n).padStart(2, '0');
  const seg = (s: string) => sanitizeZipSegment(s).slice(0, 50).trim();

  for (const e of entries) {
    const base = { القسم: e.tabName, 'رقم البند': e.item.order, البند: e.item.name, 'حالة البند': e.status };
    if (!e.notes.length) {
      rows.push({
        ...base,
        'أرضيات / جدران': '',
        'رقم الملاحظة': '',
        الملاحظة: SOUND_VALUES.note,
        'نوع الغرفة': SOUND_VALUES.room,
        الطابق: SOUND_VALUES.floor,
        التوصية: SOUND_VALUES.action,
        'التوصية (يوصى بها)': SOUND_VALUES.recommendation,
        'المكان في التقرير': '',
        'ملفات الصور': '',
      });
      continue;
    }
    const tabNo = form.tabs.findIndex((t) => t.id === e.tabId) + 1;
    const dir = `${two(tabNo)} ${seg(e.tabName)}/${two(e.item.order)} ${seg(e.item.name.replace(/\(.*/, ''))}`;
    for (const n of e.notes) {
      const noteDir = n.group ? `${dir}/${n.group}` : dir;
      const names: string[] = [];
      for (const ph of n.nd.allPhotos) {
        const bytes = await jpegBytes(photoMap.get(ph.id));
        if (!bytes) {
          missing += 1;
          continue;
        }
        zip.file(`${noteDir}/${ph.code}.jpg`, bytes);
        names.push(`${ph.code}.jpg`);
      }
      rows.push({
        ...base,
        'أرضيات / جدران': n.group,
        'رقم الملاحظة': n.nd.defectNumber,
        الملاحظة: n.note,
        'نوع الغرفة': n.room,
        الطابق: n.floor,
        التوصية: n.action,
        'التوصية (يوصى بها)': n.recommendation,
        'المكان في التقرير': n.places,
        'ملفات الصور': names.join('، '),
      });
    }
  }

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = [26, 9, 44, 20, 14, 12, 46, 16, 14, 16, 46, 28, 26].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, ws, form.name);
  zip.file('ملاحظات_حسب_بنود_المنصة.xlsx', XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));

  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  const code = sanitizeZipSegment(docModel.meta.verifyCode || docModel.meta.id, 'report');
  await deliverFiles([new File([blob], `بنود_المنصة_${seg(form.name)}_${code}.zip`, { type: 'application/zip' })]);
  return missing;
}
