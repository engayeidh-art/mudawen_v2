import {
  ActionType,
  DefectItem,
  DefectLocation,
  DefectPhoto,
  FindingType,
  LibraryFindingItem,
  NotesLibraryData,
  PhotoTrashEntry,
  SectionName,
} from '../types/mudawwin';
import {
  ACTION_TYPES,
  FINDING_TYPES,
  PICKER_TABS,
  PICKER_TAB_META,
  PickerTab,
  actionTypeToLegacySeverity,
  getAllLibraryComponentNames,
  getDefectSection,
  getPickerTab,
  normalizeActionType,
  normalizeArabicSearch,
  normalizeFindingType,
  normalizeSection,
  sectionForTab,
} from '../data/notesLibraryV5';
import { currentItem } from '../data/approvedLists';
import { parseSingleDefectSmartText } from './aiCopyPasteHelper';
import { defectLocationLabel, locationKey, photoLocation, uniqueLocations } from './defectLocations';
import { MAX_DEFECT_PHOTOS, getDefectPhotos, makeId } from './mudawwinService';

/**
 * Rules of the office photos page. Every function takes the note list and returns a new one, touching
 * only the notes it changes; the page saves the difference as one atomic batch.
 */
export interface OfficeState {
  notes: DefectItem[];
  trash: PhotoTrashEntry[];
}

/** «noteId|photoId»: the same photo can sit in several notes, so a selection names both. */
export type PhotoKey = string;
export const photoKey = (noteId: string, photoId: string): PhotoKey => `${noteId}|${photoId}`;
export const splitKey = (k: PhotoKey): [string, string] => {
  const i = k.indexOf('|');
  return [k.slice(0, i), k.slice(i + 1)];
};

/** A key whose note id starts with this points at a deleted photo. */
export const TRASH = 'trash:';
export const isTrashKey = (k: PhotoKey) => k.startsWith(TRASH);

const TEMP_TITLE = /^(ملاحظة|ملاحظة صوتية|أخرى) — /;
const MAX_TRASH = 150;

/** Recorded in the field without a real title yet: the engineer writes it in the office. */
export function isUnwritten(d: DefectItem): boolean {
  const t = (d.title || '').trim();
  return !t || TEMP_TITLE.test(t) || t === 'ملاحظة فحص جديدة';
}

export function noteComponent(d: DefectItem): string {
  const c = (d.component || '').trim();
  return c === 'أخرى' ? '' : c;
}

export function noteTab(d: DefectItem): PickerTab {
  return getPickerTab(noteComponent(d), getDefectSection(d));
}

export function noteTitle(d: DefectItem): string {
  if (!isUnwritten(d)) return d.title.trim();
  return `${d.voiceNote ? 'ملاحظة صوتية' : 'أخرى'} — ${noteComponent(d) || PICKER_TAB_META[noteTab(d)].label}`;
}

export function sortNotes(list: DefectItem[]): DefectItem[] {
  return [...list].sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0) || (a.id < b.id ? -1 : 1));
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The note with this photo list: main photo, markup, places and approval follow the photos. */
export function withPhotos(d: DefectItem, photos: DefectPhoto[], annotations?: DefectItem['annotations']): DefectItem {
  const before = getDefectPhotos(d);
  const first = photos[0];
  const keptMain = Boolean(first && before[0] && before[0].id === first.id);
  const places = uniqueLocations(photos.map((p) => photoLocation(d, p)));
  const several = places.length > 1;
  const hidden = new Set((d.hiddenLocations || []).map(locationKey));
  const shown = places.filter((l) => !hidden.has(locationKey(l)));
  const list = shown.length ? shown : places;
  const base = { floor: d.floor, room: d.room };
  const main = list.find((l) => locationKey(l) === locationKey(base)) || list[0] || base;
  const ordered = [main, ...list.filter((l) => l !== main)];
  return {
    ...d,
    // Stamp each photo with its place only once the note spans several, so the main place can change safely
    photos: photos.map((p) => {
      const l = photoLocation(d, p);
      const { floor: _f, room: _r, ...rest } = p;
      return several || locationKey(l) !== locationKey(main) ? { ...rest, floor: l.floor, room: l.room } : rest;
    }),
    floor: main.floor,
    room: main.room,
    locations: ordered.length > 1 ? ordered : [],
    photoId: first?.id || '',
    photoUrl: first?.url || '',
    photoStoragePath: first?.storagePath || '',
    photoSyncState: first?.syncState || 'synced',
    annotations: keptMain ? d.annotations || [] : annotations || [],
    approved: false,
    approvedAt: '',
  };
}

const placed = (d: DefectItem, p: DefectPhoto): DefectPhoto => ({ ...p, ...photoLocation(d, p) });

function orderAfter(notes: DefectItem[], after: DefectItem): number {
  const cur = after.orderIndex ?? 0;
  const next = notes.map((n) => n.orderIndex ?? 0).filter((o) => o > cur);
  return next.length ? (cur + Math.min(...next)) / 2 : cur + 1;
}

/** A new unwritten note taking its place and section from `source`. */
export function blankNote(notes: DefectItem[], source: DefectItem, photos: DefectPhoto[], after = source): DefectItem {
  const section = getDefectSection(source);
  const first = photos[0];
  const place = first ? photoLocation(source, first) : { floor: source.floor, room: source.room };
  const wasMain = Boolean(first && getDefectPhotos(source)[0]?.id === first.id);
  const note: DefectItem = {
    id: makeId('def'),
    reportId: source.reportId,
    workspaceId: source.workspaceId,
    floor: place.floor,
    room: place.room,
    component: noteComponent(source),
    section,
    category: section,
    actionType: 'لازم',
    findingType: 'عيب',
    severity: actionTypeToLegacySeverity('لازم'),
    title: '',
    description: '',
    recommendation: '',
    sbcCode: '',
    resolutionStatus: 'open',
    isCustom: true,
    orderIndex: orderAfter(notes, after),
  };
  note.title = noteTitle(note);
  return withPhotos(note, photos.map((p) => placed(source, p)), wasMain ? source.annotations : undefined);
}

function replace(notes: DefectItem[], changed: DefectItem[], added: DefectItem[] = []): DefectItem[] {
  const map = new Map(changed.map((n) => [n.id, n]));
  const out = notes.map((n) => map.get(n.id) || n);
  return added.length ? sortNotes([...out, ...added]) : out;
}

function trashed(trash: PhotoTrashEntry[], notes: DefectItem[], d: DefectItem, photos: DefectPhoto[], whole: boolean): PhotoTrashEntry[] {
  if (!photos.length && !whole) return trash;
  const kept = photos.map((p) => placed(d, p));
  const hit = trash.find((t) => t.note.id === d.id);
  const main = getDefectPhotos(d)[0]?.id;
  const markup = main && d.annotations?.length && kept.some((p) => p.id === main) ? main : '';
  const { createdAt: _c, updatedAt: _u, ...rest } = d;
  const bare = { ...rest, photos: [], photoId: '', photoUrl: '', photoStoragePath: '' };
  if (hit) {
    const have = new Set(hit.photos.map((p) => p.id));
    return trash.map((t) =>
      t === hit
        ? {
            ...t,
            // The latest text of the note, with the markup of the photo that is in here
            note: { ...bare, annotations: markup ? d.annotations : t.note.annotations },
            ...(markup ? { markupOf: markup } : {}),
            whole: t.whole || whole,
            photos: [...t.photos, ...kept.filter((p) => !have.has(p.id))],
          }
        : t
    );
  }
  const entry: PhotoTrashEntry = {
    note: bare,
    num: notes.indexOf(d) + 1,
    photos: kept,
    whole,
    at: new Date().toISOString(),
    markupOf: markup,
  };
  return [entry, ...trash].slice(0, MAX_TRASH);
}

function groupKeys(keys: PhotoKey[]): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const k of keys) {
    const [n, p] = splitKey(k);
    by.set(n, [...(by.get(n) || []), p]);
  }
  return by;
}

/** Takes photos out of their notes. A note left with no photos goes away by itself. */
function takeOut(s: OfficeState, keys: PhotoKey[], toTrash: boolean): OfficeState {
  let { trash } = s;
  const gone = new Set<string>();
  const changed: DefectItem[] = [];
  for (const [id, ids] of groupKeys(keys)) {
    const d = s.notes.find((n) => n.id === id);
    if (!d) continue;
    const all = getDefectPhotos(d);
    const out = all.filter((p) => ids.includes(p.id));
    if (!out.length) continue;
    const rest = all.filter((p) => !ids.includes(p.id));
    if (toTrash) trash = trashed(trash, s.notes, d, out, rest.length === 0);
    if (rest.length) changed.push(withPhotos(d, rest));
    else gone.add(id);
  }
  return { notes: replace(s.notes, changed).filter((n) => !gone.has(n.id)), trash };
}

export const removePhotos = (s: OfficeState, keys: PhotoKey[]): OfficeState => takeOut(s, keys, true);

export function removeNotes(s: OfficeState, ids: string[]): OfficeState {
  let { trash } = s;
  for (const id of ids) {
    const d = s.notes.find((n) => n.id === id);
    if (d) trash = trashed(trash, s.notes, d, getDefectPhotos(d), true);
  }
  return { notes: s.notes.filter((n) => !ids.includes(n.id)), trash };
}

/** Moves (or copies) photos to a note, or to a new unwritten one. Null when nothing would change. */
export function sendPhotos(
  s: OfficeState,
  keys: PhotoKey[],
  target: string | 'new',
  copy: boolean
): { state: OfficeState; targetId: string; count: number; full?: boolean } | null {
  const from = keys.filter((k) => splitKey(k)[0] !== target);
  const photos: { note: DefectItem; photo: DefectPhoto }[] = [];
  const seen = new Set<string>();
  for (const k of from) {
    const [n, p] = splitKey(k);
    const note = s.notes.find((x) => x.id === n);
    const photo = note && getDefectPhotos(note).find((x) => x.id === p);
    if (note && photo && !seen.has(p)) {
      seen.add(p);
      photos.push({ note, photo });
    }
  }
  if (!photos.length) return null;
  if (target === 'new') {
    const src = photos[0].note;
    const note = blankNote(s.notes, src, [photos[0].photo]);
    const full = withPhotos(
      note,
      [...getDefectPhotos(note), ...photos.slice(1).map((x) => placed(x.note, x.photo))],
      note.annotations
    );
    const base = copy ? s : takeOut(s, from, false);
    return { state: { ...base, notes: sortNotes([...base.notes, full]) }, targetId: note.id, count: photos.length };
  }
  const t = s.notes.find((n) => n.id === target);
  if (!t) return null;
  const have = getDefectPhotos(t);
  const extra = photos.filter((x) => !have.some((p) => p.id === x.photo.id));
  if (!extra.length && copy) return null;
  if (have.length + extra.length > MAX_DEFECT_PHOTOS) return { state: s, targetId: target, count: 0, full: true };
  const main = !have.length ? extra[0]?.note : undefined;
  const next = extra.length
    ? withPhotos(t, [...have, ...extra.map((x) => placed(x.note, x.photo))], main?.annotations)
    : t;
  const base = { ...s, notes: replace(s.notes, [next]) };
  return { state: copy ? base : takeOut(base, from, false), targetId: target, count: photos.length };
}

/** Markup goes back only with the photo it was drawn on, and that photo comes first. */
function trashNote(t: PhotoTrashEntry, photos: DefectPhoto[]): DefectItem {
  const main = t.markupOf ? photos.find((p) => p.id === t.markupOf) : undefined;
  const keep = t.markupOf === undefined ? t.whole : Boolean(main);
  return {
    ...t.note,
    photos: main ? [main, ...photos.filter((p) => p !== main)] : photos,
    annotations: keep ? t.note.annotations || [] : [],
  };
}

function leaveTrash(trash: PhotoTrashEntry[], noteId: string, ids: string[]): PhotoTrashEntry[] {
  return trash.flatMap((t) => {
    if (t.note.id !== noteId) return [t];
    const left = t.photos.filter((p) => !ids.includes(p.id));
    return left.length ? [{ ...t, photos: left, whole: false }] : [];
  });
}

/** Moves deleted photos to any note, or to a new one, as if they were still in their old note. */
export function sendFromTrash(
  s: OfficeState,
  keys: PhotoKey[],
  target: string | 'new'
): ReturnType<typeof sendPhotos> {
  const by = groupKeys(keys.filter(isTrashKey).map((k) => k.slice(TRASH.length)));
  const ghosts = s.trash
    .filter((t) => by.has(t.note.id))
    .map((t) => ({ ...trashNote(t, t.photos.filter((p) => by.get(t.note.id)!.includes(p.id))), id: TRASH + t.note.id }));
  const r = sendPhotos({ notes: [...s.notes, ...ghosts], trash: s.trash }, keys, target, false);
  if (!r) return null;
  if (r.full) return { ...r, state: s };
  let { trash } = s;
  by.forEach((ids, id) => {
    trash = leaveTrash(trash, id, ids);
  });
  return { ...r, state: { notes: r.state.notes.filter((n) => !n.id.startsWith(TRASH)), trash } };
}

/** The live note a deleted photo goes back to: its own, or the one its note was merged into. */
export function trashHome(s: OfficeState, noteId: string): DefectItem | undefined {
  const into = s.trash.find((t) => t.note.id === noteId)?.mergedInto;
  return s.notes.find((n) => n.id === noteId) || (into ? s.notes.find((n) => n.id === into) : undefined);
}

export function restoreTrash(s: OfficeState, noteId: string, photoId?: string): OfficeState {
  const entry = s.trash.find((t) => t.note.id === noteId);
  if (!entry) return s;
  const home = trashHome(s, noteId);
  const want = photoId ? entry.photos.filter((p) => p.id === photoId) : entry.photos;
  if (photoId && !want.length) return s;
  if (home) {
    const have = new Set(getDefectPhotos(home).map((p) => p.id));
    let room = MAX_DEFECT_PHOTOS - have.size;
    // What does not fit stays in «المحذوفة»
    const back = want.filter((p) => have.has(p.id) || room-- > 0);
    const r = sendFromTrash(s, back.map((p) => photoKey(TRASH + noteId, p.id)), home.id);
    if (r) return r.state;
    return want.length ? s : { ...s, trash: s.trash.filter((t) => t !== entry) };
  }
  // Back exactly as it was: same id and order, markup kept when its main photo returns with it
  const old = trashNote(entry, want);
  const next = want.length
    ? withPhotos(old, getDefectPhotos(old), old.annotations)
    : { ...entry.note, approved: false, approvedAt: '' };
  return {
    notes: sortNotes([...s.notes, next]),
    trash: want.length ? leaveTrash(s.trash, noteId, want.map((p) => p.id)) : s.trash.filter((t) => t !== entry),
  };
}

export function restoreKeys(s: OfficeState, keys: PhotoKey[]): OfficeState {
  return keys.filter(isTrashKey).reduce((x, k) => {
    const [n, p] = splitKey(k.slice(TRASH.length));
    return restoreTrash(x, n, p);
  }, s);
}

export interface MergeFinal {
  title: string;
  component: string;
  findingType: FindingType;
  actionType: ActionType;
  description: string;
  recommendation: string;
  hidden: DefectLocation[];
  approve: boolean;
}

/** Several notes become the main one: all photos, every place, one text. */
export function mergeNotes(s: OfficeState, ids: string[], mainId: string, f: MergeFinal, lib: NotesLibraryData): OfficeState {
  const main = s.notes.find((n) => n.id === mainId);
  const rest = s.notes.filter((n) => ids.includes(n.id) && n.id !== mainId);
  if (!main || !rest.length) return s;
  const photos: DefectPhoto[] = [];
  for (const n of [main, ...rest]) {
    for (const p of getDefectPhotos(n)) if (!photos.some((x) => x.id === p.id)) photos.push(placed(n, p));
  }
  const first = photos[0] && [main, ...rest].find((n) => getDefectPhotos(n)[0]?.id === photos[0].id);
  const section = componentSection(lib, f.component, getDefectSection(main));
  const merged: DefectItem = {
    ...withPhotos({ ...main, hiddenLocations: f.hidden }, photos, first?.annotations),
    title: f.title.trim(),
    component: f.component,
    section,
    category: section,
    findingType: f.findingType,
    actionType: f.actionType,
    severity: actionTypeToLegacySeverity(f.actionType),
    description: f.description.trim(),
    recommendation: f.recommendation.trim(),
    sbcCode: main.sbcCode || rest.map((n) => n.sbcCode).find(Boolean) || '',
    approved: f.approve,
    approvedAt: f.approve ? new Date().toISOString() : '',
  };
  const voice = main.voiceNote || rest.map((n) => n.voiceNote).find(Boolean);
  if (voice) merged.voiceNote = voice;
  const drop = new Set(rest.map((n) => n.id));
  const moved = (t: PhotoTrashEntry) => drop.has(t.note.id) || Boolean(t.mergedInto && drop.has(t.mergedInto));
  const trash = s.trash.some(moved) ? s.trash.map((t) => (moved(t) ? { ...t, mergedInto: mainId } : t)) : s.trash;
  return { trash, notes: replace(s.notes, [merged]).filter((n) => !drop.has(n.id)) };
}

/**
 * What a merge really covers once some photos are left out of it: a note whose photos are all out stays as it is,
 * and the main note is the first one left when the chosen one is out.
 */
export function mergeScope(list: DefectItem[], mainId: string, out: string[]): { ids: string[]; main: string } {
  const ids = list
    .filter((n) => !getDefectPhotos(n).length || getDefectPhotos(n).some((p) => !out.includes(p.id)))
    .map((n) => n.id);
  return { ids, main: ids.includes(mainId) ? mainId : ids[0] || '' };
}

/** Merges, then moves the photos that don't belong to a new unwritten note in the place each was taken. */
export function mergeWithout(
  s: OfficeState,
  ids: string[],
  mainId: string,
  f: MergeFinal,
  out: string[],
  lib: NotesLibraryData
): OfficeState {
  const list = ids.map((id) => s.notes.find((n) => n.id === id)).filter((n): n is DefectItem => Boolean(n));
  const scope = mergeScope(list, mainId, out);
  if (scope.ids.length < 2) return s;
  let next = mergeNotes(s, scope.ids, scope.main, f, lib);
  const merged = next.notes.find((n) => n.id === scope.main);
  if (!merged || !out.length) return next;
  const byPlace = new Map<string, PhotoKey[]>();
  for (const p of getDefectPhotos(merged)) {
    if (!out.includes(p.id)) continue;
    const at = locationKey(photoLocation(merged, p));
    byPlace.set(at, [...(byPlace.get(at) || []), photoKey(merged.id, p.id)]);
  }
  for (const keys of byPlace.values()) next = sendPhotos(next, keys, 'new', false)?.state || next;
  return next;
}

/** A title offered while typing: one already in this report, or a ready one from the library. */
export interface TitleHit {
  existing?: string;
  finding?: LibraryFindingItem;
  component?: string;
  label: string;
  hint: string;
}

const titleKey = (n: DefectItem) => normalizeArabicSearch(noteTitle(n));

export function suggestTitles(notes: DefectItem[], lib: NotesLibraryData, text: string, self?: DefectItem): TitleHit[] {
  const q = normalizeArabicSearch(text);
  if (!q) return [];
  // Notes with one name are offered once: the one in the same room first
  const byTitle = new Map<string, DefectItem[]>();
  for (const n of notes) {
    if (n.id === self?.id || isUnwritten(n) || !titleKey(n).includes(q)) continue;
    byTitle.set(titleKey(n), [...(byTitle.get(titleKey(n)) || []), n]);
  }
  const here = self && defectLocationLabel(self);
  const mine = [...byTitle.values()].slice(0, 4).map((list) => {
    const n = list.find((x) => defectLocationLabel(x) === here) || list[0];
    return {
      existing: n.id,
      label: noteTitle(n),
      hint: `في التقرير، رقم ${notes.indexOf(n) + 1} · ${defectLocationLabel(n)}`,
    };
  });
  const ready = lib.components
    .flatMap((c) => c.findings.map((x) => ({ finding: x, component: c.component, label: x.title, hint: `المكتبة · ${c.component}` })))
    .filter((x) => normalizeArabicSearch(`${x.finding.shortTitle || ''} ${x.label} ${x.component}`).includes(q))
    .slice(0, 7);
  return [...mine, ...ready];
}

/** Written notes that carry one name, two or more of each. Every place was recorded as a note of its own. */
export function sameTitleGroups(notes: DefectItem[]): DefectItem[][] {
  const by = new Map<string, DefectItem[]>();
  for (const n of notes) {
    if (isUnwritten(n) || !getDefectPhotos(n).length) continue;
    by.set(titleKey(n), [...(by.get(titleKey(n)) || []), n]);
  }
  return [...by.values()].filter(
    (g) => g.length > 1 && new Set(g.flatMap((n) => getDefectPhotos(n).map((p) => p.id))).size <= MAX_DEFECT_PHOTOS
  );
}

/** What the merged note starts with: every different text once, and the highest action. */
export function sameTitleTexts(list: DefectItem[]): { description: string; recommendation: string; actionType: ActionType } {
  const texts = (k: 'description' | 'recommendation') =>
    [...new Set(list.map((n) => (n[k] || '').trim()).filter(Boolean))].join('\n').slice(0, k === 'description' ? 2000 : 1500);
  const actions = list.map((n) => normalizeActionType(n.actionType, n.severity));
  return {
    description: texts('description'),
    recommendation: texts('recommendation'),
    actionType: (['طارئ', 'لازم', 'تكميلي'] as ActionType[]).find((a) => actions.includes(a)) || actions[0],
  };
}

/** One note for all of them, with every place, photo and different text kept. */
export function mergeSameTitle(s: OfficeState, ids: string[], lib: NotesLibraryData): OfficeState {
  const list = s.notes.filter((n) => ids.includes(n.id));
  if (list.length < 2) return s;
  const main = list[0];
  return mergeNotes(
    s,
    ids,
    main.id,
    {
      title: main.title,
      component: noteComponent(main),
      findingType: normalizeFindingType(main.findingType),
      ...sameTitleTexts(list),
      hidden: list.flatMap((n) => n.hiddenLocations || []),
      approve: list.every((n) => n.approved),
    },
    lib
  );
}

const JOIN_AFTER_MS = 60_000;
const millis = (t: DefectItem['updatedAt']) => t?.toMillis?.() ?? Date.now();

/**
 * Notes the tour saved under one name become one note by themselves. Only what is settled is touched:
 * every photo uploaded and nothing written to the note for a minute, so a phone still at work on it
 * never loses anything. A note split off in the office isn't from the tour, so it stays apart.
 */
export function joinTourNotes(s: OfficeState, lib: NotesLibraryData, now = Date.now()): OfficeState {
  const settled = (n: DefectItem) =>
    n.fromTour &&
    !n.approved &&
    !n.voiceNote &&
    !n.annotations?.length &&
    now - millis(n.updatedAt) > JOIN_AFTER_MS &&
    getDefectPhotos(n).every((p) => p.syncState === 'synced' || p.syncState === 'fallback_synced');
  let next = s;
  for (const sameTitle of sameTitleGroups(s.notes.filter(settled))) {
    const byItem = new Map<string, string[]>();
    for (const n of sameTitle) byItem.set(noteComponent(n), [...(byItem.get(noteComponent(n)) || []), n.id]);
    for (const ids of byItem.values()) next = mergeSameTitle(next, ids, lib);
  }
  return next;
}

/** Real section of a component: its library notes decide, else what the note already had. */
export function componentSection(lib: NotesLibraryData, component: string, fallback: SectionName): SectionName {
  const entry = lib.components.find((c) => c.component === component);
  return entry?.findings[0] ? normalizeSection(entry.findings[0].section) : fallback;
}

const GUESS: [RegExp, string][] = [
  [/باب|ابواب|مصد/, 'الأبواب'],
  [/ناف|شباك|زجاج/, 'النوافذ'],
  [/مغسل|مرحاض|كرسي|خلاط|شطاف/, 'الأدوات الصحية'],
  [/صفاي/, 'الصفايات'],
  [/فيش|افياش|مفتاح|مقبس/, 'المفاتيح والأفياش'],
  [/سلك|اسلاك/, 'الأسلاك والتمديدات'],
  [/طبلون|لوحه/, 'لوحات التوزيع'],
  [/لمبه|انار/, 'الإنارة'],
  [/درج/, 'الدرج'],
  [/سقف/, 'الأسقف'],
  [/جدار|دهان/, 'الجدران'],
  [/بلاط|ارضي|تطبيل|وزره|نعله/, 'الأرضيات'],
];

function guessComponent(title: string, lib: NotesLibraryData): string {
  const q = normalizeArabicSearch(title);
  const hit = GUESS.find(([re]) => re.test(q))?.[1];
  const now = hit && currentItem(hit, title);
  return now && lib.components.some((c) => c.component === now) ? now : '';
}

const APPROVAL_OFF = { approved: false, approvedAt: '' };

export function applyFinding(d: DefectItem, component: string, f: LibraryFindingItem): DefectItem {
  const section = normalizeSection(f.section);
  const actionType = normalizeActionType(f.actionType);
  return {
    ...d,
    ...APPROVAL_OFF,
    title: f.title,
    component,
    section,
    category: section,
    actionType,
    severity: actionTypeToLegacySeverity(actionType),
    findingType: normalizeFindingType(f.findingType),
    // What the engineer already wrote stays
    description: d.description?.trim() || f.description || '',
    recommendation: d.recommendation?.trim() || f.recommendation || '',
    sbcCode: d.sbcCode?.trim() || f.reference || '',
    isCustom: false,
  };
}

/** Free text as the title. A title that is word for word in the library takes the library note. */
export function applyTitle(
  d: DefectItem,
  text: string,
  lib: NotesLibraryData,
  picked?: { tab: PickerTab; component: string } | null
): DefectItem {
  const title = text.trim().slice(0, 180);
  for (const c of lib.components) {
    const f = c.findings.find((x) => x.title === title);
    if (f) return applyFinding(d, c.component, f);
  }
  const component = picked?.component || noteComponent(d) || guessComponent(title, lib);
  const section = picked?.component
    ? sectionForTab(lib, picked.tab, picked.component)
    : componentSection(lib, component, getDefectSection(d));
  return { ...d, ...APPROVAL_OFF, title, component, section, category: section, isCustom: true };
}

export function applyPlacement(d: DefectItem, tab: PickerTab, component: string, lib: NotesLibraryData): DefectItem {
  const section = sectionForTab(lib, tab, component || undefined);
  const next: DefectItem = { ...d, ...APPROVAL_OFF, component, section, category: section };
  return isUnwritten(d) ? { ...next, title: noteTitle(next) } : next;
}

/** Fills the note from a pasted AI reply; null when the text is not one. */
export function applyAiReply(d: DefectItem, raw: string, lib: NotesLibraryData): DefectItem | null {
  const hasTitle = /(^|\n)[\s*_#>\-–\d.)]*العنوان[\s*_]*[:：]/.test(raw);
  let otherTab = false;
  const text = raw
    .split('\n')
    .map((line) => {
      let l = line.replace(/[*_#`>\r]/g, '').replace(/^\s*(\d+\s*[.)\-–]|[-–•▪])\s*/, '');
      // In our format «البند» is the item (الأبواب…), not the title
      if (hasTitle) l = l.replace(/^([\s\-–\d.)]*)البند(\s*[:：])/, '$1المكوّن$2');
      if (/^[\s\-–\d.)]*القسم\s*[:：]/.test(l)) {
        if (/أخرى|اخرى/.test(l)) {
          otherTab = true;
          return '';
        }
        l = l.replace(/المعماري|المدني/, 'تشطيبات').replace(/الكهرباء/, 'كهرباء').replace(/السباكة/, 'سباكة');
      }
      return l;
    })
    .join('\n');
  const r = parseSingleDefectSmartText(text, lib);
  if (r.usedFallback || r.filledFields.length < 2 || !(r.description || r.recommendation)) return null;
  let next: DefectItem = { ...d, ...APPROVAL_OFF };
  const title = r.title && !TEMP_TITLE.test(r.title) ? r.title : '';
  if (title) next = { ...next, title };
  let component = r.component || noteComponent(next);
  let section = r.component ? componentSection(lib, r.component, getDefectSection(d)) : getDefectSection(d);
  if (!r.component && r.section && r.section !== section) {
    section = r.section;
    component = '';
  }
  if (!component && !otherTab && title) {
    component = guessComponent(title, lib);
    if (component) section = componentSection(lib, component, section);
  }
  const actionType = r.actionType || normalizeActionType(d.actionType, d.severity);
  next = {
    ...next,
    component,
    section,
    category: section,
    actionType,
    severity: actionTypeToLegacySeverity(actionType),
    findingType: r.findingType || normalizeFindingType(d.findingType),
    description: r.description || d.description || '',
    recommendation: r.recommendation || d.recommendation || '',
    sbcCode: r.sbcCode && !/^(لا يوجد|غير محدد)/.test(r.sbcCode) ? r.sbcCode : d.sbcCode || '',
  };
  return isUnwritten(next) ? { ...next, title: noteTitle(next) } : next;
}

/** The fixed reply format an engineer gives his AI once; it follows the live library. */
export function aiFormatText(lib: NotesLibraryData): string {
  return `أنت مهندس فحص مبانٍ. صغ الملاحظة صياغة هندسية مختصرة، والتزم بما أذكره دون إضافة عيوب.
رد دائمًا بهذه الأسطر فقط وبنفس الترتيب:

العنوان:
القسم: ${PICKER_TABS.map((t) => PICKER_TAB_META[t].label).join(' / ')}
البند: ${getAllLibraryComponentNames(lib).join(' / ')}
نوع الملاحظة: ${FINDING_TYPES.join(' / ')}
نوع الإجراء: ${ACTION_TYPES.join(' / ')}
الوصف:
التوصية:
المرجع: رقم البند من كود البناء السعودي إن كنت متأكدًا منه، وإلا اتركه فارغًا`;
}

// ---------- Saving ----------

export interface StateDiff {
  set: DefectItem[];
  update: { id: string; patch: Partial<DefectItem> }[];
  remove: string[];
  trashChanged: boolean;
}

const EMPTY: Record<string, unknown> = { string: '', boolean: false, number: 0 };

/** What has to be written to turn `a` into `b`: only the fields that differ. */
export function diffStates(a: OfficeState, b: OfficeState): StateDiff {
  const before = new Map(a.notes.map((n) => [n.id, n]));
  const after = new Set(b.notes.map((n) => n.id));
  const out: StateDiff = {
    set: [],
    update: [],
    remove: a.notes.filter((n) => !after.has(n.id)).map((n) => n.id),
    trashChanged: a.trash !== b.trash && !same(a.trash, b.trash),
  };
  for (const n of b.notes) {
    const old = before.get(n.id);
    if (old === n) continue;
    if (!old) {
      out.set.push(n);
      continue;
    }
    const x = old as unknown as Record<string, unknown>;
    const y = n as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
      if (k === 'createdAt' || k === 'updatedAt' || same(x[k], y[k])) continue;
      patch[k] = y[k] !== undefined ? y[k] : Array.isArray(x[k]) ? [] : typeof x[k] in EMPTY ? EMPTY[typeof x[k]] : null;
    }
    if (Object.keys(patch).length) out.update.push({ id: n.id, patch: patch as Partial<DefectItem> });
  }
  return out;
}

/** Undo over the live list: puts back only what this action changed, keeping anything saved since. */
export function undoState(now: OfficeState, before: OfficeState, after: OfficeState): OfficeState {
  const d = diffStates(before, after);
  const old = new Map(before.notes.map((n) => [n.id, n]));
  const live = new Map(now.notes.map((n) => [n.id, n]));
  d.set.forEach((n) => live.delete(n.id));
  d.remove.forEach((id) => old.has(id) && live.set(id, old.get(id)!));
  d.update.forEach(({ id, patch }) => {
    const cur = live.get(id);
    const prev = old.get(id);
    if (!cur || !prev) return;
    const back: Record<string, unknown> = { ...cur };
    for (const k of Object.keys(patch)) back[k] = (prev as unknown as Record<string, unknown>)[k];
    live.set(id, back as unknown as DefectItem);
  });
  return { notes: sortNotes([...live.values()]), trash: d.trashChanged ? before.trash : now.trash };
}
