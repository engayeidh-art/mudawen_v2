import * as XLSX from 'xlsx';
import {
  collection,
  db,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from './db';
import {
  ClientProject,
  ClientProjectFinding,
  DefectItem,
  LibraryFindingItem,
  NotesLibraryData,
} from '../types/mudawwin';
import {
  normalizeActionType,
  normalizeArabicSearch,
  normalizeFindingType,
  normalizeSection,
} from '../data/notesLibraryV5';
import { currentItem, isApprovedTitle } from '../data/approvedLists';
import { libraryTitleOf } from './myLibrary';

/** Limits keep one project document well under Firestore's 1 MB. */
export const MAX_PROJECT_FINDINGS = 400;
const MAX_TITLE = 180;
const MAX_DESC = 500;
const MAX_REC = 350;

/**
 * A note that can be recorded again with one tap: either one already recorded in this
 * report («تم رصدها») or one from the client project's earlier reports («سابقة»).
 */
export interface ReuseNote {
  key: string;
  component: string;
  finding: LibraryFindingItem;
  count: number;
}

// ---------- Firestore (users/{uid}/clientProjects/{id}) ----------

export function subscribeClientProjects(
  uid: string,
  onChange: (projects: ClientProject[]) => void
): () => void {
  const q = query(collection(db, 'users', uid, 'clientProjects'), orderBy('name', 'asc'));
  return onSnapshot(
    q,
    (snap) => onChange(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientProject, 'id'>) }))),
    () => onChange([])
  );
}

export async function saveClientProject(
  uid: string,
  project: { id?: string; name: string; fileName?: string; findings: ClientProjectFinding[] }
): Promise<string> {
  const id = project.id || `cp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await setDoc(
    doc(db, 'users', uid, 'clientProjects', id),
    {
      name: project.name.trim().slice(0, 80),
      fileName: (project.fileName || '').slice(0, 160),
      findings: project.findings.slice(0, MAX_PROJECT_FINDINGS),
      updatedAt: serverTimestamp(),
      ...(project.id ? {} : { createdAt: serverTimestamp() }),
    },
    { merge: true }
  );
  return id;
}

export async function deleteClientProject(uid: string, id: string): Promise<void> {
  await deleteDoc(doc(db, 'users', uid, 'clientProjects', id));
}

// ---------- Excel import ----------

const norm = (v: unknown): string => String(v ?? '').replace(/\s+/g, ' ').trim();
const headerKey = (v: unknown): string => normalizeArabicSearch(norm(v).replace(/[:：]+$/, ''));

const TITLE_HEADERS = ['العنوان', 'البند', 'الملاحظة', 'عنوان الملاحظة', 'نص الملاحظة', 'title'];
const SECTION_HEADERS = ['القسم', 'التخصص'];
const COMPONENT_HEADERS = ['المكوّن', 'المكون', 'العنصر'];
const DESC_HEADERS = ['الوصف الفني', 'الوصف', 'الشرح'];
const REC_HEADERS = ['التوصية والمعالجة', 'التوصية', 'توصية المعالجة', 'المعالجة'];
const REF_HEADERS = ['المرجع', 'المرجع (SBC)', 'كود البناء'];
const ACTION_HEADERS = ['نوع الإجراء', 'نوع الاجراء', 'الإجراء'];
const TYPE_HEADERS = ['نوع الملاحظة', 'النوع'];

function findCol(header: string[], names: string[]): number {
  for (const n of names) {
    const idx = header.indexOf(headerKey(n));
    if (idx >= 0) return idx;
  }
  return -1;
}

/**
 * Reads every sheet of an Excel/CSV file and collects the distinct notes (by title).
 * Works with the app's own «تقرير_الملاحظات.xlsx» and with simple sheets that only have
 * a title column. Missing details are filled from the built-in library when the title matches.
 */
export async function parseClientProjectExcel(
  file: File,
  library: NotesLibraryData
): Promise<ClientProjectFinding[]> {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });

  const libraryByTitle = new Map<string, { component: string; finding: LibraryFindingItem }>();
  for (const comp of library.components) {
    for (const f of comp.findings) {
      const k = normalizeArabicSearch(f.title);
      if (!libraryByTitle.has(k)) libraryByTitle.set(k, { component: comp.component, finding: f });
    }
  }

  const byTitle = new Map<string, ClientProjectFinding>();

  for (const sheetName of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, defval: '' });
    // Header row = first of the top 15 rows that has a title-like column
    let headerIdx = -1;
    let header: string[] = [];
    for (let i = 0; i < Math.min(rows.length, 15); i++) {
      const cells = (Array.isArray(rows[i]) ? rows[i] : []).map(headerKey);
      if (findCol(cells, TITLE_HEADERS) >= 0) {
        headerIdx = i;
        header = cells;
        break;
      }
    }
    if (headerIdx < 0) continue;

    const iTitle = findCol(header, TITLE_HEADERS);
    const iSection = findCol(header, SECTION_HEADERS);
    const iComp = findCol(header, COMPONENT_HEADERS);
    const iDesc = findCol(header, DESC_HEADERS);
    const iRec = findCol(header, REC_HEADERS);
    const iRef = findCol(header, REF_HEADERS);
    const iAction = findCol(header, ACTION_HEADERS);
    const iType = findCol(header, TYPE_HEADERS);
    const cell = (row: unknown[], i: number) => (i >= 0 ? norm(row[i]) : '');

    for (let r = headerIdx + 1; r < rows.length; r++) {
      const row = rows[r];
      if (!Array.isArray(row)) continue;
      const title = cell(row, iTitle).slice(0, MAX_TITLE);
      if (title.length < 2) continue;
      const key = normalizeArabicSearch(title);
      const existing = byTitle.get(key);
      if (existing) {
        existing.count = (existing.count || 1) + 1;
        continue;
      }
      const lib = libraryByTitle.get(key);
      const rawSection = cell(row, iSection) || lib?.finding.section || '';
      byTitle.set(key, {
        title,
        section: rawSection ? normalizeSection(rawSection) : undefined,
        component: (cell(row, iComp) || lib?.component || '').slice(0, 80) || undefined,
        description: (cell(row, iDesc) || lib?.finding.description || '').slice(0, MAX_DESC) || undefined,
        recommendation: (cell(row, iRec) || lib?.finding.recommendation || '').slice(0, MAX_REC) || undefined,
        reference: (cell(row, iRef) || lib?.finding.reference || '').slice(0, 60) || undefined,
        actionType: cell(row, iAction) || lib?.finding.actionType || undefined,
        findingType: cell(row, iType) || lib?.finding.findingType || undefined,
        count: 1,
      });
    }
  }

  // Most frequent first: the notes this client's buildings repeat the most
  return Array.from(byTitle.values())
    .sort((a, b) => (b.count || 1) - (a.count || 1))
    .slice(0, MAX_PROJECT_FINDINGS)
    .map((f) => {
      // Firestore rejects undefined values
      const clean: ClientProjectFinding = { title: f.title };
      (Object.keys(f) as (keyof ClientProjectFinding)[]).forEach((k) => {
        if (f[k] !== undefined && f[k] !== '') (clean as unknown as Record<string, unknown>)[k] = f[k];
      });
      return clean;
    });
}

// ---------- Reusable notes for the field pickers ----------

/**
 * The engineer's own notes recorded in this report, most recent first, one per title + component.
 * Ready library notes are left out: they are just as quick to reach from their section.
 */
export function buildRecordedNotes(defects: DefectItem[], library: NotesLibraryData): ReuseNote[] {
  const ready = new Set(
    library.components.flatMap((c) =>
      c.findings.flatMap((f) => [f.title, libraryTitleOf(f)]).map(normalizeArabicSearch)
    )
  );
  const map = new Map<string, ReuseNote>();
  const sorted = [...defects].sort((a, b) => (b.orderIndex || 0) - (a.orderIndex || 0));
  for (const d of sorted) {
    if (!d.title) continue;
    // Temporary titles of free / voice notes say nothing on their own: not worth reusing
    if (/^(ملاحظة|ملاحظة صوتية|أخرى) — /.test(d.title.trim())) continue;
    if (ready.has(normalizeArabicSearch(d.title))) continue;
    const comp = (d.component || '').trim();
    const key = `rec::${normalizeArabicSearch(d.title)}::${comp}`;
    const hit = map.get(key);
    if (hit) {
      hit.count += 1;
      continue;
    }
    const section = normalizeSection(d.section || d.category);
    map.set(key, {
      key,
      component: comp,
      count: 1,
      finding: {
        title: d.title,
        section,
        actionType: normalizeActionType(d.actionType, d.severity),
        findingType: normalizeFindingType(d.findingType),
        description: d.description || '',
        recommendation: d.recommendation || '',
        reference: d.sbcCode || '',
      },
    });
  }
  return Array.from(map.values());
}

/** Item names used before the current library, still found in files exported from older reports. */
export const OLD_ITEM_NAMES: Record<string, string | ((title: string) => string)> = {
  'الأرضيات والوزرات': 'الأرضيات',
  'البلاط (أرضيات وجدران)': (title) => (title.includes('ارضي') ? 'الأرضيات' : 'الجدران'),
  'أرضيات الفناء': 'الأرضيات',
  'أرضية السطح': 'الأرضيات',
  'الجدران والدهانات': 'الجدران',
  الأسوار: 'الجدران',
  'النوافذ والجلسات': 'النوافذ',
  'البوابات وباب الكراج': (title) => (/كراج|سيار|ذراع/.test(title) ? 'باب الكراج' : 'الأبواب'),
  'باب السطح': 'الأبواب',
  'المرحاض والشطاف': 'الأدوات الصحية',
  'الدش وحوض الاستحمام': 'الأدوات الصحية',
  'المغسلة وخلاطها': 'الأدوات الصحية',
  'التغذية والمحابس': 'شبكة المياه والتغذية',
  السخان: 'السخانات',
  'الخزان الأرضي': 'الخزانات',
  'الخزان العلوي': 'الخزانات',
  'غرف التفتيش (المناهل)': 'البيارة وغرف التفتيش',
  'الأفياش والمفاتيح': 'المفاتيح والأفياش',
  'لوحة التوزيع والقواطع': 'لوحات التوزيع',
  'التمديدات والتيار الخفيف': (title) =>
    /تلفزيون|شبكه|انتركم|اتصال/.test(title) ? 'التيار الخفيف' : 'الأسلاك والتمديدات',
  'دواليب المطبخ': 'الدواليب',
  'رخام المطبخ': 'الدواليب',
};

/**
 * The library as the field engineer sees it while a client project is linked: the project's notes
 * sit under their own item among the ready notes, marked `fromProject`. A note whose title is already
 * in the library is left out. `rest` are notes whose item the library doesn't have («سابقة»).
 */
export function mergeProjectNotes(
  library: NotesLibraryData,
  project: ClientProject | null | undefined
): { library: NotesLibraryData; rest: ReuseNote[] } {
  const past = buildPastNotes(project);
  if (past.length === 0) return { library, rest: [] };
  const has = (c: string) => library.components.some((x) => x.component === c);
  const seen = new Set(
    library.components.flatMap((c) => c.findings.flatMap((f) => [f.title, libraryTitleOf(f)]).map(normalizeArabicSearch))
  );
  const known = new Map(library.components.map((c) => [normalizeArabicSearch(c.component), c.component]));
  const added = new Map<string, LibraryFindingItem[]>();
  const rest: ReuseNote[] = [];
  for (const note of past) {
    const title = normalizeArabicSearch(note.finding.title);
    if (seen.has(title) || isApprovedTitle(note.finding.title)) continue;
    seen.add(title);
    const old = OLD_ITEM_NAMES[note.component.trim()];
    const named = typeof old === 'function' ? old(title) : old;
    const current = currentItem(named || note.component.trim(), title);
    const component = known.get(normalizeArabicSearch(note.component)) || (has(current) ? current : undefined);
    if (!component) rest.push(note);
    else added.set(component, [...(added.get(component) || []), { ...note.finding, fromProject: true }]);
  }
  return {
    library: {
      ...library,
      components: library.components.map((c) =>
        added.has(c.component) ? { ...c, findings: [...c.findings, ...added.get(c.component)!] } : c
      ),
    },
    rest,
  };
}

/** A client project's past notes in the same shape. */
export function buildPastNotes(project: ClientProject | null | undefined): ReuseNote[] {
  if (!project) return [];
  return (project.findings || []).map((f, idx) => ({
    key: `past::${project.id}::${idx}`,
    component: f.component || 'أخرى',
    count: f.count || 1,
    finding: {
      title: f.title,
      section: normalizeSection(f.section),
      actionType: normalizeActionType(f.actionType),
      findingType: normalizeFindingType(f.findingType),
      description: f.description || '',
      recommendation: f.recommendation || '',
      reference: f.reference || '',
    },
  }));
}

/** Optional text filter (2+ letters) shared by both lists. */
export function filterReuseNotes(items: ReuseNote[], text: string): ReuseNote[] {
  const q = normalizeArabicSearch(text);
  if (q.length < 2) return items;
  return items.filter(
    (it) =>
      normalizeArabicSearch(it.finding.title).includes(q) ||
      normalizeArabicSearch(it.component).includes(q)
  );
}
