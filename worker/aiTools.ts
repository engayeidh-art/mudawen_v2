// مدوّن — the tools a connected AI assistant gets. Same rules as the office page (src/lib/officeNotes.ts):
// photos and notes that leave a report stay in «المحذوفة», and any note it touches needs the engineer's approval again.
// There is no tool to approve, issue, withdraw or delete a report, on purpose.

import type { ActionType, DefectItem, FindingType, InspectionReport, LibraryFindingItem, NotesLibraryData } from '../src/types/mudawwin';
import {
  ACTION_TYPES,
  DEFAULT_NOTES_LIBRARY_V5,
  FINDING_TYPES,
  PICKER_TAB_META,
  actionTypeToLegacySeverity,
  buildFloorRoomTree,
  getAllLibraryComponentNames,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
  getPickerTab,
  loadSavedLibraryWithUpdates,
  normalizeArabicSearch,
} from '../src/data/notesLibraryV5';
import { withApprovedLists } from '../src/data/approvedLists';
import { libraryTitleOf, withMyNotes } from '../src/lib/myLibrary';
import { withFieldNotes } from '../src/data/fieldNotes';
import { withTourNotes } from '../src/data/tourNotes';
import { MAX_DEFECT_PHOTOS, getDefectPhotos } from '../src/lib/defectPhotos';
import { defectLocationLabel, defectLocations, photoLocationLabel } from '../src/lib/defectLocations';
import {
  OfficeState,
  applyFinding,
  componentSection,
  diffStates,
  isUnwritten,
  mergeNotes,
  noteComponent,
  noteTab,
  noteTitle,
  photoKey,
  removeNotes,
  removePhotos,
  sendPhotos,
  sortNotes,
} from '../src/lib/officeNotes';
import { ANSWER_CHARS, PhotoDetail, loadPhoto } from './aiPhotos';
import { AiError, CONFLICT, isDraft, listChanges, memberWorkspaces, ownReport, ownReports, recentChangeTimes, reportNotes, saveChange, undoChange } from './aiStore.js';

export interface Caller {
  uid: string;
  clientName: string;
  canWrite: boolean;
}
type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type Args = Record<string, any>;
interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  write?: boolean;
  /** Takes something out of the report. */
  destructive?: boolean;
  run: (env: any, who: Caller, a: Args) => Promise<Content[]>;
}

const MAX_TRASH = 150; // the office page keeps this many
const PHONE_MS = 60000; // a note the phone wrote less than this ago may still be in its hands
const text = (v: unknown): Content[] => [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }];
const LIMITS = { title: 180, description: 2000, recommendation: 1500, reference: 200 } as const;

// ---- Reading ----

interface Row {
  path: string;
  id: string;
  data: any;
  updated_at: number;
}
interface Loaded {
  report: Row & { workspace_id: string; data: InspectionReport };
  rows: Map<string, Row>; // by path
  notes: DefectItem[]; // in report order, numbered as the office shows them
  version: Map<string, number>; // by note id
  ours: Set<number>; // when this feature itself last wrote here
}

async function load(env: any, who: Caller, reportId: string): Promise<Loaded> {
  const report = (await ownReport(env.DB, who.uid, reportId)) as Loaded['report'];
  const list = (await reportNotes(env.DB, report.path)) as Row[];
  return {
    report,
    rows: new Map([[report.path, report], ...list.map((r) => [r.path, r] as const)]),
    notes: sortNotes(list.map((r) => ({ ...r.data, id: r.id }) as DefectItem)),
    version: new Map(list.map((r) => [r.id, r.updated_at])),
    ours: await recentChangeTimes(env.DB, report.id, Date.now() - PHONE_MS),
  };
}

let libraryMemo: { at: number; library: NotesLibraryData } | null = null;

async function sharedLibrary(env: any): Promise<NotesLibraryData> {
  const head = await env.DB.prepare("SELECT updated_at FROM docs WHERE path = 'platformSettings/notes_library'").first();
  const at = head?.updated_at ?? 0;
  if (libraryMemo?.at !== at) {
    const row = head && (await env.DB.prepare("SELECT data FROM docs WHERE path = 'platformSettings/notes_library'").first());
    const stored = row ? loadSavedLibraryWithUpdates(JSON.parse(row.data)) : DEFAULT_NOTES_LIBRARY_V5;
    libraryMemo = { at, library: withApprovedLists(withTourNotes(withFieldNotes(stored))) };
  }
  return libraryMemo!.library;
}

/** The same lists the engineer picks from, in his wording: the assistant comes with «محترف», as his own library does. */
async function library(env: any, who: Caller, workspaceId?: string): Promise<NotesLibraryData> {
  let ws = workspaceId;
  if (!ws) {
    const mine: { id: string }[] = await memberWorkspaces(env.DB, who.uid);
    const user = await env.DB.prepare('SELECT data FROM docs WHERE path = ?').bind(`users/${who.uid}`).first();
    const active = user && JSON.parse(user.data).activeWorkspaceId;
    ws = (mine.find((w) => w.id === active) || mine[0])?.id;
  }
  const shared = await sharedLibrary(env);
  if (!ws) return shared;
  const res = await env.DB.prepare("SELECT id, data FROM docs WHERE parent = ? AND col = 'phrasebook' LIMIT 500").bind(`workspaces/${ws}`).all();
  return withMyNotes(shared, res.results.map((r: { id: string; data: string }) => ({ ...JSON.parse(r.data), id: r.id })));
}

function reportHead(r: { id: string; updated_at: number; data: InspectionReport }) {
  const d = r.data;
  return {
    report_id: r.id,
    title: d.title,
    client: d.clientName || '',
    city: d.city || '',
    district: d.district || '',
    inspection_date: d.inspectionDate || '',
    state: isDraft(d) ? 'مسودة' : 'صادر (قراءة فقط)',
    updated_at: new Date(r.updated_at).toISOString(),
  };
}

function noteView(l: Loaded, d: DefectItem) {
  const several = defectLocations(d).length > 1;
  return {
    number: l.notes.indexOf(d) + 1,
    note_id: d.id,
    version: l.version.get(d.id),
    title: noteTitle(d),
    ...(isUnwritten(d) ? { unwritten: true } : {}),
    place: defectLocationLabel(d),
    section: PICKER_TAB_META[noteTab(d)].label,
    item: noteComponent(d),
    action_type: getDefectActionType(d),
    finding_type: getDefectFindingType(d),
    description: d.description || '',
    recommendation: d.recommendation || '',
    reference: d.sbcCode || '',
    photos: getDefectPhotos(d).map((p) => (several ? { photo_id: p.id, place: photoLocationLabel(d, p) } : p.id)),
    approved: d.approved === true,
    ...(d.voiceNote ? { voice_note: true } : {}),
    ...(d.annotations?.length ? { marks_on_first_photo: marks(d) } : {}),
    ...(d.resolutionStatus && d.resolutionStatus !== 'open' ? { follow_up: d.resolutionStatus } : {}),
  };
}

const MARK: Record<string, string> = { arrow: 'سهم', circle: 'دائرة', rect: 'مربع', pin: 'علامة', text: 'نص' };
/** The engineer's marks are drawn over the photo by the app, so they are told in words: percent from the left and top. */
function marks(d: DefectItem): string[] {
  const pct = (n: number) => Math.round((Number(n) || 0) * 100) + '%';
  return (d.annotations || []).slice(0, 12).map((a) => {
    // An arrow points at its end; anything else is about its middle
    const [x, y] = a.type === 'arrow' ? [a.x2, a.y2] : a.type === 'circle' || a.type === 'rect' ? [(a.x1 + a.x2) / 2, (a.y1 + a.y2) / 2] : [a.x1, a.y1];
    return `${MARK[a.type] || a.type} عند ${pct(x)} من اليسار و${pct(y)} من الأعلى${a.label ? `: ${a.label}` : ''}`;
  });
}

function need(l: Loaded, id: unknown): DefectItem {
  const d = l.notes.find((n) => n.id === id);
  if (!d) throw new AiError(`لا توجد في هذا التقرير ملاحظة بالمعرّف ${String(id).slice(0, 60)}.`);
  return d;
}

// ---- Writing ----

function mustEdit(l: Loaded) {
  if (!isDraft(l.report.data)) throw new AiError('هذا التقرير صادر للعميل، وتعديله للمهندس فقط من التطبيق.');
}

/** Notes of a follow-up visit are answered one by one, so they can't be merged, split or removed. */
function mustRearrange(l: Loaded, touched: DefectItem[]) {
  mustEdit(l);
  if (l.report.data.followUpVisits?.length) {
    throw new AiError('في هذا التقرير زيارة متابعة مرتبطة بملاحظاته، فلا تُدمج ملاحظاته ولا تُفصل ولا تُحذف. يمكن تعديل النصوص فقط.');
  }
  for (const d of touched) {
    const at = l.version.get(d.id) || 0;
    if (!l.ours.has(at) && Date.now() - at < PHONE_MS) throw new AiError(`الملاحظة ${l.notes.indexOf(d) + 1} حُفظت قبل لحظات. انتظر دقيقة ثم أعد المحاولة.`);
    if (getDefectPhotos(d).some((p) => p.syncState !== 'synced' && p.syncState !== 'fallback_synced')) {
      throw new AiError(`في الملاحظة ${l.notes.indexOf(d) + 1} صور لم يكتمل رفعها من الجوال بعد.`);
    }
  }
}

function checkVersions(l: Loaded, list: { note_id: string; version: number }[]) {
  for (const x of list) {
    need(l, x.note_id);
    if (l.version.get(x.note_id) !== x.version) throw new AiError(CONFLICT);
  }
}

async function save(
  env: any,
  who: Caller,
  l: Loaded,
  next: OfficeState | null,
  summary: string,
  fields: Partial<InspectionReport> = {},
  quiet = false // order only: the text the engineer approved is the same
): Promise<{ saved: boolean; notes: { note_id: string; version: number }[] }> {
  const now = Date.now();
  const stamp = quiet ? {} : { aiEditedAt: new Date(now).toISOString() };
  const base = `${l.report.path}/defects/`;
  const d = next ? diffStates({ notes: l.notes, trash: l.report.data.photoTrash || [] }, next) : null;
  if (d?.trashChanged && next!.trash.length >= MAX_TRASH) {
    throw new AiError('امتلأت «المحذوفة» في هذا التقرير. اطلب من المهندس مراجعتها من التطبيق أولاً.');
  }
  const reportPatch = { ...fields, ...(d?.trashChanged ? { photoTrash: next!.trash } : {}) };
  const change = {
    now,
    update: [
      ...(d?.update || []).map((u) => ({ path: base + u.id, patch: { ...u.patch, ...stamp } as Record<string, unknown> })),
      ...(Object.keys(reportPatch).length ? [{ path: l.report.path, patch: reportPatch as Record<string, unknown> }] : []),
    ],
    remove: (d?.remove || []).map((id) => base + id),
    create: (d?.set || []).map(({ id, createdAt: _c, updatedAt: _u, ...data }) => ({
      path: base + id,
      data: { ...data, ...stamp, workspaceId: l.report.workspace_id, reportId: l.report.id },
    })),
  };
  const id = await saveChange(env.DB, who, l.report, l.rows, change, summary);
  return {
    saved: Boolean(id),
    notes: [...(d?.update || []).map((u) => u.id), ...(d?.set || []).map((n) => n.id)].map((n) => ({ note_id: n, version: now })),
  };
}

function oneOf<T extends string>(v: unknown, list: readonly T[], label: string): T {
  if (!list.includes(v as T)) throw new AiError(`${label} يجب أن يكون أحد: ${list.join('، ')}.`);
  return v as T;
}

function words(v: unknown, max: number, label: string): string {
  const s = String(v ?? '').trim();
  if (s.length > max) throw new AiError(`${label} أطول من ${max} حرفًا.`);
  return s;
}

function findReady(lib: NotesLibraryData, title: string): { component: string; finding: LibraryFindingItem } {
  const q = normalizeArabicSearch(title);
  for (const c of lib.components) {
    const finding = c.findings.find((f) => [f.title, libraryTitleOf(f)].some((t) => normalizeArabicSearch(t) === q));
    if (finding) return { component: c.component, finding };
  }
  throw new AiError(`لا توجد في المكتبة ملاحظة بعنوان «${title.slice(0, 100)}». ابحث في المكتبة وانسخ العنوان كما هو.`);
}

/** The note with the texts the assistant gave; what it left out stays. */
function withTexts(d: DefectItem, a: Args, lib: NotesLibraryData): DefectItem {
  let next: DefectItem = { ...d };
  if (a.library_title) {
    const { component, finding } = findReady(lib, String(a.library_title));
    next = applyFinding({ ...next, description: '', recommendation: '', sbcCode: '' }, component, finding);
  }
  if (a.item !== undefined) {
    const item = String(a.item).trim();
    const names = getAllLibraryComponentNames(lib);
    if (item && !names.includes(item)) throw new AiError(`البند «${item.slice(0, 60)}» غير موجود. البنود: ${names.join('، ')}.`);
    const section = componentSection(lib, item, getDefectSection(next));
    next = { ...next, component: item, section, category: section };
  }
  if (a.title !== undefined) {
    const title = words(a.title, LIMITS.title, 'العنوان');
    if (!title) throw new AiError('العنوان فارغ.');
    next = { ...next, title, isCustom: true };
  }
  if (a.action_type !== undefined) {
    const actionType = oneOf<ActionType>(a.action_type, ACTION_TYPES, 'نوع الإجراء');
    next = { ...next, actionType, severity: actionTypeToLegacySeverity(actionType) };
  }
  if (a.finding_type !== undefined) next = { ...next, findingType: oneOf<FindingType>(a.finding_type, FINDING_TYPES, 'نوع الملاحظة') };
  if (a.description !== undefined) next = { ...next, description: words(a.description, LIMITS.description, 'الوصف') };
  if (a.recommendation !== undefined) next = { ...next, recommendation: words(a.recommendation, LIMITS.recommendation, 'التوصية') };
  if (a.reference !== undefined) next = { ...next, sbcCode: words(a.reference, LIMITS.reference, 'المرجع') };
  return JSON.stringify(next) === JSON.stringify(d) ? d : { ...next, approved: false, approvedAt: '' };
}

const nNotes = (k: number) => (k === 1 ? 'ملاحظة' : k === 2 ? 'ملاحظتين' : `${k} ${k < 11 ? 'ملاحظات' : 'ملاحظة'}`);
const nPhotos = (k: number) => (k === 1 ? 'صورة' : k === 2 ? 'صورتين' : `${k} ${k < 11 ? 'صور' : 'صورة'}`);

// ---- Schemas ----

const str = (description: string, maxLength?: number) => ({ type: 'string', description, ...(maxLength ? { maxLength } : {}) });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const list = (items: unknown, maxItems: number, description = '') => ({ type: 'array', items, minItems: 1, maxItems, description });
const REPORT = str('report_id من list_inspections');
const NOTE_REF = { note_id: str('معرّف الملاحظة'), version: { type: 'integer', description: 'version كما قرأته في الملاحظة' } };
const TEXTS = {
  library_title: str('عنوان ملاحظة من search_library كما هو: يأخذ عنوانها وبندها ونوعيها ونصها ومرجعها'),
  title: str('العنوان', LIMITS.title),
  item: str('البند، من بنود المكتبة'),
  action_type: { type: 'string', enum: ACTION_TYPES },
  finding_type: { type: 'string', enum: FINDING_TYPES },
  description: str('الوصف', LIMITS.description),
  recommendation: str('التوصية', LIMITS.recommendation),
  reference: str('المرجع. لا تكتبه إلا إذا كنت متأكدًا منه', LIMITS.reference),
};
const PHOTO_REFS = list(obj({ note_id: str('الملاحظة التي فيها الصورة'), photo_id: str('معرّف الصورة') }, ['note_id', 'photo_id']), 100);

const DETAILS: Record<string, [keyof InspectionReport, 'text' | 'number', number, string]> = {
  title: ['title', 'text', 180, 'عنوان التقرير'],
  property_type: ['propertyType', 'text', 60, 'نوع العقار'],
  city: ['city', 'text', 60, 'المدينة'],
  district: ['district', 'text', 80, 'الحي'],
  deed_number: ['deedNumber', 'text', 60, 'رقم الصك'],
  building_age_years: ['buildingAgeYears', 'number', 200, 'عمر المبنى بالسنوات'],
  area_sqm: ['areaSqm', 'number', 1000000, 'المساحة بالمتر المربع'],
  client_name: ['clientName', 'text', 120, 'اسم العميل'],
  client_phone: ['clientPhone', 'text', 30, 'جوال العميل'],
  summary_note: ['summaryNote', 'text', 4000, 'الملخص التنفيذي'],
};

// ---- Tools ----

export const TOOLS: Tool[] = [
  {
    name: 'list_inspections',
    title: 'عرض الفحوصات',
    description: 'فحوصات المهندس، الأحدث أولاً. ابدأ من هنا لمعرفة report_id.',
    inputSchema: obj({
      query: str('بحث في العنوان والعميل والحي'),
      state: { type: 'string', enum: ['draft', 'issued', 'all'], description: 'المسودات أو الصادرة. الافتراضي all' },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
    }),
    run: async (env, who, a) => {
      const q = normalizeArabicSearch(String(a.query || ''));
      const all = ((await ownReports(env.DB, who.uid)) as Loaded['report'][])
        .filter((r) => !a.state || a.state === 'all' || isDraft(r.data) === (a.state === 'draft'))
        .filter((r) => !q || normalizeArabicSearch(`${r.data.title} ${r.data.clientName || ''} ${r.data.district || ''} ${r.id}`).includes(q))
        .sort((x, y) => y.updated_at - x.updated_at);
      return text({ total: all.length, inspections: all.slice(0, a.limit || 30).map(reportHead) });
    },
  },
  {
    name: 'get_inspection',
    title: 'قراءة تقرير',
    description:
      'بيانات التقرير وأماكنه وملاحظاته بترتيبها. unwritten تعني أن المهندس صوّر ولم يكتب. اقرأ كل الصفحات بـ offset حتى تنتهي next_offset.',
    inputSchema: obj(
      {
        report_id: REPORT,
        only: { type: 'string', enum: ['all', 'unwritten', 'unapproved'] },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 60, description: 'الافتراضي 40' },
      },
      ['report_id']
    ),
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      const r = l.report.data;
      const wanted = l.notes.filter((d) => (a.only === 'unwritten' ? isUnwritten(d) : a.only === 'unapproved' ? !d.approved : true));
      const from = a.offset || 0;
      const page: unknown[] = [];
      let size = 0;
      for (const d of wanted.slice(from, from + (a.limit || 40))) {
        const v = noteView(l, d);
        size += JSON.stringify(v).length;
        if (page.length && size > ANSWER_CHARS - 20000) break;
        page.push(v);
      }
      const next = from + page.length;
      return text({
        ...reportHead(l.report),
        ...(from
          ? {}
          : {
              details: Object.fromEntries(Object.entries(DETAILS).map(([k, [f]]) => [k, r[f] ?? ''])),
              places: buildFloorRoomTree(r, l.notes).map((g) => (g.isSingleSpace ? g.floor : { floor: g.floor, rooms: g.rooms })),
              counts: {
                notes: l.notes.length,
                unwritten: l.notes.filter(isUnwritten).length,
                approved: l.notes.filter((d) => d.approved).length,
                photos: new Set(l.notes.flatMap((d) => getDefectPhotos(d).map((p) => p.id))).size,
              },
              ...(r.followUpVisits?.length ? { follow_up_visits: r.followUpVisits.length } : {}),
            }),
        notes: page,
        ...(next < wanted.length ? { next_offset: next } : {}),
      });
    },
  },
  {
    name: 'view_photos',
    title: 'مشاهدة صور ملاحظة',
    description:
      'صور ملاحظة واحدة. تأتي على دفعات: أعد الطلب بـ photo_ids الباقية في remaining. استخدم detail=large للتفاصيل الدقيقة مثل قراءة جهاز أو شرخ رفيع.',
    inputSchema: obj(
      {
        report_id: REPORT,
        note_id: str('معرّف الملاحظة'),
        photo_ids: list({ type: 'string' }, 100, 'صور محددة. بدونه كل صور الملاحظة'),
        detail: { type: 'string', enum: ['small', 'large'], description: 'الافتراضي small' },
      },
      ['report_id', 'note_id']
    ),
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      const d = need(l, a.note_id);
      const photos = getDefectPhotos(d).filter((p) => !a.photo_ids || a.photo_ids.includes(p.id));
      if (!photos.length) throw new AiError('لا توجد صور في هذه الملاحظة.');
      const out: Content[] = [];
      let size = 0;
      let i = 0;
      for (; i < photos.length && i < 8; i++) {
        const p = photos[i];
        const b = await loadPhoto(env, d, p, (a.detail || 'small') as PhotoDetail);
        if (b && out.length && size + b.data.length > ANSWER_CHARS) break;
        out.push({ type: 'text', text: `${p.id} · ${photoLocationLabel(d, p)}${b ? '' : ' · غير متاحة: لم يكتمل رفعها من الجوال'}` });
        if (b) out.push({ type: 'image', ...b });
        size += b?.data.length || 0;
      }
      const remaining = photos.slice(i).map((p) => p.id);
      return [
        ...text({ number: l.notes.indexOf(d) + 1, title: noteTitle(d), ...(d.annotations?.length ? { marks_on_first_photo: marks(d) } : {}), remaining }),
        ...out,
      ];
    },
  },
  {
    name: 'search_library',
    title: 'البحث في مكتبة الملاحظات',
    description: 'الملاحظات المعتمدة بنصوصها. بدون query ولا item تظهر البنود وعناوينها.',
    inputSchema: obj({ query: str('كلمات من العنوان أو الوصف، مثل: تشققات جدار'), item: str('بند واحد، مثل: الأبواب') }),
    run: async (env, who, a) => {
      const lib = await library(env, who);
      const q = normalizeArabicSearch(String(a.query || '')).split(/\s+/).filter(Boolean);
      const item = String(a.item || '').trim();
      if (!q.length && !item) {
        return text(
          lib.components.map((c) => ({
            item: c.component,
            section: PICKER_TAB_META[getPickerTab(c.component, c.findings[0]?.section)].label,
            titles: c.findings.map((f) => f.title),
          }))
        );
      }
      const hits = lib.components
        .filter((c) => !item || c.component === item)
        .flatMap((c) => c.findings.map((f) => ({ c, f })))
        .filter(({ c, f }) => {
          const t = normalizeArabicSearch(`${f.title} ${f.shortTitle || ''} ${c.component} ${f.description}`);
          return q.every((w) => t.includes(w));
        });
      return text({
        total: hits.length,
        notes: hits.slice(0, 60).map(({ c, f }) => ({
          library_title: f.title,
          item: c.component,
          action_type: f.actionType,
          finding_type: f.findingType,
          description: f.description,
          recommendation: f.recommendation,
          reference: f.reference || '',
        })),
      });
    },
  },
  {
    name: 'update_notes',
    title: 'كتابة الملاحظات وتعديلها',
    description:
      'يكتب نصوص ملاحظة أو أكثر. ما لا تذكره يبقى كما هو. إن كان في المكتبة ما يناسب العيب فاستخدم library_title. أي ملاحظة تعدلها تعود «غير معتمدة» ليراجعها المهندس.',
    inputSchema: obj({ report_id: REPORT, notes: list(obj({ ...NOTE_REF, ...TEXTS }, ['note_id', 'version']), 30) }, ['report_id', 'notes']),
    write: true,
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      mustEdit(l);
      checkVersions(l, a.notes);
      const lib = await library(env, who, l.report.workspace_id);
      const by = new Map<string, Args>(a.notes.map((n: Args) => [n.note_id, n]));
      const notes = l.notes.map((d) => (by.has(d.id) ? withTexts(d, by.get(d.id)!, lib) : d));
      const n = notes.filter((d, i) => d !== l.notes[i]).length;
      return text(await save(env, who, l, { notes, trash: l.report.data.photoTrash || [] }, `تعديل نص ${nNotes(n)}`));
    },
  },
  {
    name: 'merge_notes',
    title: 'دمج ملاحظات متشابهة',
    description:
      'يجمع ملاحظات العيب الواحد في ملاحظة واحدة بكل صورها وأماكنها. main_note_id هي الباقية، والنصوص التي تكتبها تصير نصها.',
    inputSchema: obj({ report_id: REPORT, notes: list(obj(NOTE_REF, ['note_id', 'version']), 60), main_note_id: str('الملاحظة الباقية، وهي من notes'), ...TEXTS }, [
      'report_id',
      'notes',
      'main_note_id',
    ]),
    write: true,
    destructive: true,
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      checkVersions(l, a.notes);
      const ids = [...new Set<string>(a.notes.map((n: Args) => n.note_id))];
      if (ids.length < 2 || !ids.includes(a.main_note_id)) throw new AiError('حدد ملاحظتين أو أكثر، ومنها main_note_id.');
      const all = ids.map((id) => need(l, id));
      mustRearrange(l, all);
      if (all.filter((d) => d.voiceNote).length > 1) throw new AiError('في أكثر من ملاحظة منها تسجيل صوتي، ودمجها يُبقي تسجيلاً واحدًا. اتركها للمهندس.');
      if (new Set(all.flatMap((d) => getDefectPhotos(d).map((p) => p.id))).size > MAX_DEFECT_PHOTOS) {
        throw new AiError(`مجموع الصور يتجاوز ${MAX_DEFECT_PHOTOS} صورة، وهو حد الملاحظة الواحدة.`);
      }
      const lib = await library(env, who, l.report.workspace_id);
      const main = withTexts(need(l, a.main_note_id), a, lib);
      const merged = mergeNotes(
        { notes: l.notes.map((d) => (d.id === main.id ? main : d)), trash: l.report.data.photoTrash || [] },
        ids,
        main.id,
        {
          title: main.title,
          component: noteComponent(main),
          findingType: getDefectFindingType(main),
          actionType: getDefectActionType(main),
          description: main.description || '',
          recommendation: main.recommendation || '',
          hidden: all.flatMap((d) => d.hiddenLocations || []),
          approve: false,
        },
        lib
      );
      return text(await save(env, who, l, merged, `دمج ${nNotes(ids.length)} في «${noteTitle(main).slice(0, 80)}»`));
    },
  },
  {
    name: 'move_photos',
    title: 'نقل صور أو فصلها',
    description:
      'ينقل صورًا إلى ملاحظة أخرى، أو إلى ملاحظة جديدة بـ to_note_id=new مع كتابة نصها. copy=true يُبقي الصورة في مكانها أيضًا، لصورة فيها أكثر من عيب. الملاحظة التي تخلو من الصور تزول.',
    inputSchema: obj(
      { report_id: REPORT, photos: PHOTO_REFS, to_note_id: str('معرّف ملاحظة، أو new'), copy: { type: 'boolean' }, ...TEXTS },
      ['report_id', 'photos', 'to_note_id']
    ),
    write: true,
    destructive: true,
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      const isNew = a.to_note_id === 'new';
      const from = [...new Set<string>(a.photos.map((p: Args) => p.note_id))].map((id) => need(l, id));
      mustRearrange(l, isNew ? from : [...from, need(l, a.to_note_id)]);
      for (const p of a.photos) {
        if (!getDefectPhotos(need(l, p.note_id)).some((x) => x.id === p.photo_id)) throw new AiError(`الصورة ${String(p.photo_id).slice(0, 60)} ليست في هذه الملاحظة.`);
      }
      const r = sendPhotos(
        { notes: l.notes, trash: l.report.data.photoTrash || [] },
        a.photos.map((p: Args) => photoKey(p.note_id, p.photo_id)),
        a.to_note_id,
        a.copy === true
      );
      if (!r) throw new AiError('الصور موجودة في هذه الملاحظة من قبل.');
      if (r.full) throw new AiError(`الملاحظة لا تتسع لأكثر من ${MAX_DEFECT_PHOTOS} صورة.`);
      const left = new Set(r.state.notes.map((d) => d.id));
      if (from.some((d) => d.voiceNote && !left.has(d.id))) throw new AiError('ملاحظة منها ستخلو من الصور وفيها تسجيل صوتي للمهندس. أبقِ فيها صورة.');
      const lib = await library(env, who, l.report.workspace_id);
      const notes = r.state.notes.map((d) => (d.id === r.targetId ? withTexts(d, a, lib) : d));
      const to = notes.find((d) => d.id === r.targetId)!;
      const done = await save(env, who, l, { ...r.state, notes }, `${a.copy ? 'نسخ' : 'نقل'} ${nPhotos(r.count)} إلى ${isNew ? 'ملاحظة جديدة' : 'ملاحظة'} «${noteTitle(to).slice(0, 80)}»`);
      return text({ ...done, target_note_id: r.targetId });
    },
  },
  {
    name: 'remove_from_report',
    title: 'إزالة صور أو ملاحظات',
    description: 'للصور المكررة أو التي لا تفيد التقرير. تنتقل إلى «المحذوفة» في التقرير ويستطيع المهندس إعادتها.',
    inputSchema: obj({ report_id: REPORT, photos: PHOTO_REFS, notes: list(obj(NOTE_REF, ['note_id', 'version']), 50, 'ملاحظات كاملة بصورها') }, ['report_id']),
    write: true,
    destructive: true,
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      const photos: Args[] = a.photos || [];
      const whole: Args[] = a.notes || [];
      checkVersions(l, whole as { note_id: string; version: number }[]);
      const touched = [...new Set([...photos, ...whole].map((x) => x.note_id))].map((id) => need(l, id));
      if (!touched.length) throw new AiError('حدد صورًا أو ملاحظات.');
      mustRearrange(l, touched);
      const s = removePhotos(
        { notes: l.notes, trash: l.report.data.photoTrash || [] },
        photos.map((p) => photoKey(p.note_id, p.photo_id))
      );
      const next = whole.length ? removeNotes(s, whole.map((n) => n.note_id)) : s;
      const what = [photos.length ? nPhotos(photos.length) : '', whole.length ? nNotes(whole.length) : ''].filter(Boolean).join(' و');
      return text(await save(env, who, l, next, `إزالة ${what} إلى «المحذوفة»`));
    },
  },
  {
    name: 'arrange_notes',
    title: 'ترتيب الملاحظات',
    description: 'يرتب الملاحظات المذكورة بالتسلسل الذي تكتبه، في مواضعها نفسها. ما لا تذكره يبقى في موضعه.',
    inputSchema: obj({ report_id: REPORT, note_ids: list({ type: 'string' }, 400) }, ['report_id', 'note_ids']),
    write: true,
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      mustEdit(l);
      const ids = [...new Set<string>(a.note_ids)];
      const moving = ids.map((id) => need(l, id));
      const set = new Set(ids);
      const order = l.notes.map((d) => (set.has(d.id) ? moving.shift()! : d));
      const slots = l.notes.map((d) => d.orderIndex ?? 0);
      const clean = slots.every((s, i) => !i || s > slots[i - 1]);
      const notes = order.map((d, i) => {
        const orderIndex = clean ? slots[i] : i + 1;
        return d.orderIndex === orderIndex ? d : { ...d, orderIndex };
      });
      return text(await save(env, who, l, { notes, trash: l.report.data.photoTrash || [] }, 'ترتيب الملاحظات', {}, true));
    },
  },
  {
    name: 'update_details',
    title: 'تعبئة بيانات العقار والعميل',
    description: 'بيانات التقرير والملخص التنفيذي. لا تكتب إلا ما ذكره المهندس أو ثبت في التقرير.',
    inputSchema: obj(
      {
        report_id: REPORT,
        ...Object.fromEntries(
          Object.entries(DETAILS).map(([k, [, kind, max, label]]) => [k, kind === 'number' ? { type: 'number', minimum: 0, maximum: max, description: label } : str(label, max)])
        ),
      },
      ['report_id']
    ),
    write: true,
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      mustEdit(l);
      const patch: Record<string, unknown> = {};
      const names: string[] = [];
      for (const [k, [field, kind, max, label]] of Object.entries(DETAILS)) {
        if (a[k] === undefined) continue;
        const v = kind === 'number' ? Number(a[k]) : words(a[k], max, label);
        if (kind === 'number' && !(Number.isFinite(v) && (v as number) >= 0 && (v as number) <= max)) throw new AiError(`${label} غير صحيح.`);
        if (k === 'title' && !v) throw new AiError('عنوان التقرير فارغ.');
        if (l.report.data[field] === v) continue;
        patch[field] = v;
        names.push(label);
      }
      if (!names.length) return text({ saved: false });
      return text(await save(env, who, l, null, `تعبئة ${names.join('، ')}`, patch as Partial<InspectionReport>));
    },
  },
  {
    name: 'finish_preparation',
    title: 'تسليم التقرير للتدقيق',
    description:
      'آخر خطوة: يظهر للمهندس أعلى التقرير ملخص ما فعلته، وأسئلتك عن كل ما لم تتأكد منه أو استنتجته. لا يعتمد التقرير ولا يصدره.',
    inputSchema: obj(
      {
        report_id: REPORT,
        summary: str('ملخص قصير لما تغيّر', 1000),
        questions: {
          type: 'array',
          maxItems: 60,
          items: obj({ note_id: str('الملاحظة المعنية إن وجدت'), text: str('السؤال، أو الاستنتاج الذي يحتاج تأكيدًا', 400) }, ['text']),
        },
      },
      ['report_id', 'summary']
    ),
    write: true,
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      mustEdit(l);
      const questions = (a.questions || []).map((q: Args) => ({
        ...(q.note_id ? { noteId: need(l, q.note_id).id } : {}),
        text: words(q.text, 400, 'السؤال'),
      }));
      const aiReview = { at: new Date().toISOString(), by: who.clientName, summary: words(a.summary, 1000, 'الملخص'), questions };
      const done = await save(env, who, l, null, 'تسليم التقرير للتدقيق', { aiReview });
      return text({ ...done, unwritten_left: l.notes.filter(isUnwritten).length });
    },
  },
  {
    name: 'undo_last_change',
    title: 'التراجع عن آخر تعديل',
    description: 'يعيد التقرير إلى ما كان قبل آخر تعديل عبر الذكاء الاصطناعي. كرره للتراجع عن الذي قبله.',
    inputSchema: obj({ report_id: REPORT }, ['report_id']),
    write: true,
    run: async (env, who, a) => {
      const l = await load(env, who, a.report_id);
      const last = (await listChanges(env.DB, who.uid)).find((c: { reportId: string; undone: boolean }) => c.reportId === l.report.id && !c.undone);
      if (!last) throw new AiError('لا يوجد تعديل للتراجع عنه.');
      return text({ undone: (await undoChange(env.DB, who.uid, last.id)).summary });
    },
  },
];

// ---- Input check: the small part of JSON Schema used above ----

export function checkArgs(schema: any, v: any, at = ''): string | null {
  const name = at || 'المدخلات';
  switch (schema.type) {
    case 'object': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return `${name}: كائن مطلوب`;
      for (const k of schema.required) if (v[k] === undefined) return `${at ? at + '.' : ''}${k}: مطلوب`;
      for (const k of Object.keys(v)) {
        if (!Object.prototype.hasOwnProperty.call(schema.properties, k)) return `${at ? at + '.' : ''}${k}: غير معروف`;
        const e = checkArgs(schema.properties[k], v[k], `${at ? at + '.' : ''}${k}`);
        if (e) return e;
      }
      return null;
    }
    case 'array':
      if (!Array.isArray(v)) return `${name}: قائمة مطلوبة`;
      if (v.length < (schema.minItems || 0) || v.length > schema.maxItems) return `${name}: العدد المسموح حتى ${schema.maxItems}`;
      for (let i = 0; i < v.length; i++) {
        const e = checkArgs(schema.items, v[i], `${name}[${i}]`);
        if (e) return e;
      }
      return null;
    case 'string':
      if (typeof v !== 'string') return `${name}: نص مطلوب`;
      if (schema.enum && !schema.enum.includes(v)) return `${name}: أحد ${schema.enum.join('، ')}`;
      return schema.maxLength && v.length > schema.maxLength ? `${name}: أطول من ${schema.maxLength} حرفًا` : null;
    case 'boolean':
      return typeof v === 'boolean' ? null : `${name}: true أو false`;
    default:
      if (typeof v !== 'number' || (schema.type === 'integer' && !Number.isInteger(v))) return `${name}: رقم مطلوب`;
      return v < (schema.minimum ?? -Infinity) || v > (schema.maximum ?? Infinity) ? `${name}: خارج الحد المسموح` : null;
  }
}
