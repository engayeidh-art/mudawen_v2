import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Copy,
  FileText,
  FolderInput,
  Images,
  LucideIcon,
  Merge,
  PencilLine,
  Plus,
  SlidersHorizontal,
  Send,
  Sparkles,
  Tag,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  ActionType,
  DefectItem,
  DefectLocation,
  DefectPhoto,
  FindingType,
  InspectionReport,
  LibraryFindingItem,
  NotesLibraryData,
  PhotoTrashEntry,
  Workspace,
} from '../../types/mudawwin';
import {
  ACTION_TYPES,
  FINDING_TYPES,
  PICKER_TABS,
  PICKER_TAB_META,
  PickerTab,
  actionTypeToLegacySeverity,
  findingLabel,
  getAllLibraryComponentNames,
  getDefectActionType,
  getDefectFindingType,
  getTabFindings,
  normalizeArabicSearch,
} from '../../data/notesLibraryV5';
import {
  MergeFinal,
  OfficeState,
  PhotoKey,
  TRASH,
  aiFormatText,
  applyAiReply,
  applyFinding,
  applyPlacement,
  applyTitle,
  diffStates,
  isTrashKey,
  isUnwritten,
  noteComponent,
  noteTab,
  noteTitle,
  photoKey,
  removeNotes,
  removePhotos,
  restoreKeys,
  restoreTrash,
  sendFromTrash,
  sendPhotos,
  sortNotes,
  splitKey,
  trashHome,
  undoState,
  TitleHit,
  mergeSameTitle,
  joinTourNotes,
  mergeScope,
  mergeWithout,
  sameTitleGroups,
  sameTitleTexts,
  suggestTitles,
} from '../../lib/officeNotes';
import {
  defectLocationLabel,
  defectLocations,
  formatLocationLabel,
  locationKey,
  photoLocation,
  photoLocationLabel,
  uniqueLocations,
} from '../../lib/defectLocations';
import {
  applyDefectChanges,
  getDefectPhotos,
  getInFlightServerWritesCount,
  subscribeServerSyncState,
} from '../../lib/mudawwinService';
import { componentIcon } from '../field/componentIcons';
import { VoiceNotePlayer } from '../VoiceNotePlayer';
import { OfficeImage, copyOfficePhoto, knownRatio, releaseOfficePhotos } from './OfficePhoto';
import { NO_FILTERS, NoteFilters, NotesFilterPanel, TAB_CLASS, filterChips, passesFilters } from './NotesFilterPanel';
import { OfficeZoom } from './OfficeZoom';
import { TitleField } from './TitleField';
import { PhotoMarks } from '../AnnotatedImage';
import { PhotoLightboxModal } from '../PhotoLightboxModal';
import './office.css';

interface OfficePhotosViewProps {
  workspace: Workspace;
  report: InspectionReport;
  defects: DefectItem[];
  notesLibrary: NotesLibraryData;
  onClose: () => void;
  /** Desktop only: go to readiness check and issuance. */
  onOpenPublish?: () => void;
  /** Opens on the deleted photos. */
  startInTrash?: boolean;
  /**
   * Over the report's cards: only the opened photo, the dialogs, the selection bar and the undo message,
   * so a photo in the report does all it does here. The cards drive it through `tools`.
   */
  solo?: boolean;
  tools?: React.MutableRefObject<OfficeTools | null>;
  onSelectPhotos?: (keys: Set<PhotoKey>) => void;
  onSelectNotes?: (ids: Set<string>) => void;
  /** More commands for the opened photo, and for the selected notes. */
  photoCommands?: OfficePhotoCommand[];
  noteCommands?: { label: string; icon: LucideIcon; run: () => void }[];
  /** Another dialog is open: the selection bar steps aside. */
  quiet?: boolean;
}

export interface OfficePhotoCommand {
  label: string;
  icon: LucideIcon;
  run: (note: DefectItem, photo: DefectPhoto) => void;
  hidden?: (note: DefectItem, photo: DefectPhoto) => boolean;
  /** Opens its own screen, so the photo closes first. */
  closes?: boolean;
}

export interface OfficeTools {
  open: (noteId: string, photoId: string) => void;
  toggle: (key: PhotoKey) => void;
  pick: (keys: PhotoKey[]) => void;
  send: (target: string, keys: PhotoKey[], copy: boolean) => void;
  remove: (keys: PhotoKey[]) => void;
  removeNotes: (ids: string[]) => void;
  copy: (photo: DefectPhoto) => void;
  /** Photos dragged from a card: the list of notes opens beside to drop them on. */
  dragging: (keys: PhotoKey[] | null) => void;
  /** Opens the notes that carry one name, to merge them. */
  duplicates: () => void;
  takeTitle: (noteId: string, hit: TitleHit) => void;
  /** Null clears the selection. */
  selectNotes: (ids: string[] | null, on?: boolean) => void;
}

type Filters = NoteFilters;
/** The opened photo, with its note beside it. */
interface Viewing {
  noteId: string; // starts with TRASH for a deleted photo
  photoId: string;
  one: boolean; // choosing a note for this photo only
  hi: number;
  tab: PickerTab;
  comp: string;
  picked: boolean;
  write: boolean; // going through the unwritten notes
  fresh?: number; // history step that made this new note: leaving it empty takes that step back
  back?: { noteId: string; photoId: string }; // where to return after this note
}
interface MergeDraft extends MergeFinal {
  ids: string[];
  main: string;
  out: string[]; // photos that don't belong here: they leave to a new note when saved
}

const ACTION_COLOR: Record<ActionType, string> = { طارئ: '#c81e1e', لازم: '#b45309', تكميلي: '#2563eb' };
const SIZES: [number, string][] = [
  [0, 'مطوي'],
  [150, 'صغير'],
  [270, 'وسط'],
  [420, 'كبير'],
];
const isPhone = () => window.matchMedia('(max-width:720px)').matches;
const isTouch = () => window.matchMedia('(hover:none)').matches;
const nPhotos = (k: number) => (k === 1 ? 'صورة' : k === 2 ? 'صورتين' : `${k} ${k < 11 ? 'صور' : 'صورة'}`);
const nNotes = (k: number) => (k === 1 ? 'ملاحظة' : k === 2 ? 'ملاحظتين' : `${k} ${k < 11 ? 'ملاحظات' : 'ملاحظة'}`);

function CompIcon({ name }: { name: string }) {
  const I = name ? componentIcon(name) : Tag;
  return <I className="i" aria-hidden="true" />;
}

// ---------- Text field that saves when the engineer leaves it ----------

interface FieldProps {
  id: string; // changes with the note, so the text resets
  className: string;
  value: string;
  rows: number;
  label: string;
  placeholder?: string;
  onSave: (v: string) => void;
}

const NoteField: React.FC<FieldProps> = ({ id, className, value, rows, label, placeholder, onSave }) => {
  const [text, setText] = useState(value);
  const last = useRef({ id, value });
  if (last.current.id !== id || last.current.value !== value) {
    last.current = { id, value };
    if (text !== value) setText(value);
  }
  return (
    <textarea
      className={className}
      rows={rows}
      value={text}
      aria-label={label}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text.trim() !== value.trim() && onSave(text.trim())}
    />
  );
};

// ---------- One photo in the stream ----------

interface PhotoProps {
  photo: DefectPhoto;
  noteId: string;
  num: number;
  size: number;
  on: boolean;
  shared: string;
  touch: boolean;
  workspaceId: string;
  reportId: string;
}

const StreamPhoto = React.memo<PhotoProps>(({ photo, noteId, num, size, on, shared, touch, workspaceId, reportId }) => {
  const [ratio, setRatio] = useState(() => knownRatio(photo));
  const key = photoKey(noteId, photo.id);
  return (
    <div
      className={`ph${on ? ' on' : ''}`}
      style={{ '--h': `${size}px`, '--r': ratio } as React.CSSProperties}
      data-p={key}
      draggable={!touch}
      tabIndex={0}
      role="button"
      aria-pressed={on}
      aria-label={`صورة من ملاحظة ${num}`}
    >
      <OfficeImage photo={photo} workspaceId={workspaceId} reportId={reportId} onRatio={setRatio} />
      {shared && <i>{shared}</i>}
      <span className="ck" data-sel={key} title="تحديد">
        <Check className="i" aria-hidden="true" />
      </span>
    </div>
  );
});
StreamPhoto.displayName = 'StreamPhoto';

// ---------- One note: a thin line, then its photos ----------

interface RowProps {
  note: DefectItem;
  num: number;
  size: number;
  folded: boolean;
  active: boolean;
  checked: boolean;
  selected: string; // selected photo ids of this note, joined
  shared: string; // JSON photoId → «في 3 و 7»
  touch: boolean;
  editing: boolean;
  onEdit: (id: string, text: string | null) => void;
}

const NoteRow = React.memo<RowProps>(
  ({ note, num, size, folded, active, checked, selected, shared, touch, editing, onEdit }) => {
    const tab = noteTab(note);
    const temp = isUnwritten(note);
    const sel = new Set(selected.split('\n'));
    const badge = shared ? (JSON.parse(shared) as Record<string, string>) : {};
    return (
      <section
        className={`n ${TAB_CLASS[tab]}${note.approved ? ' k1' : ''}${folded ? ' z' : ''}${active ? ' a' : ''}`}
        data-n={note.id}
      >
        <div className="l" data-line={note.id}>
          <input type="checkbox" checked={checked} data-check={note.id} readOnly aria-label={`تحديد الملاحظة ${num}`} />
          <b>{num}</b>
          <CompIcon name={noteComponent(note)} />
          {editing ? (
            <input
              className="t"
              autoFocus
              defaultValue={temp ? '' : note.title}
              placeholder={noteTitle(note)}
              aria-label="عنوان الملاحظة"
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') {
                  e.currentTarget.value = temp ? '' : note.title;
                  e.currentTarget.blur();
                }
                e.stopPropagation();
              }}
              onBlur={(e) => onEdit(note.id, e.currentTarget.value.trim())}
            />
          ) : (
            <span className={`t tx${temp ? ' tmp' : ''}`} title={noteTitle(note)}>
              {noteTitle(note)}
            </span>
          )}
          {note.voiceNote && (
            <span className="vo">
              <VoiceNotePlayer workspaceId={note.workspaceId} reportId={note.reportId} voiceNote={note.voiceNote} />
            </span>
          )}
          <small>{defectLocationLabel(note)}</small>
          {note.approved && (
            <span className="ok">
              <Check className="i" aria-hidden="true" />
              معتمدة
            </span>
          )}
          {note.aiEditedAt && !note.approved && <small className="ae">عدّلها الذكاء</small>}
          <button
            type="button"
            className="fo"
            data-fold={note.id}
            aria-expanded={!folded}
            aria-label={`${folded ? 'فتح' : 'طي'} الملاحظة ${num}، ${nPhotos(getDefectPhotos(note).length)}`}
          >
            <Images className="i" aria-hidden="true" />
            {getDefectPhotos(note).length}
            <ChevronDown className="i" aria-hidden="true" />
          </button>
        </div>
        {!folded && (
          <div className="g">
            {getDefectPhotos(note).map((p) => (
              <StreamPhoto
                key={p.id || p.url}
                photo={p}
                noteId={note.id}
                num={num}
                size={size}
                on={sel.has(p.id)}
                shared={badge[p.id] || ''}
                touch={touch}
                workspaceId={note.workspaceId}
                reportId={note.reportId}
              />
            ))}
          </div>
        )}
      </section>
    );
  }
);
NoteRow.displayName = 'NoteRow';

/**
 * The office photos page: big photos split by a thin line per note, for writing up what was shot in
 * the field. Works beside the cards view on the computer and full screen on the phone.
 */
export const OfficePhotosView: React.FC<OfficePhotosViewProps> = ({
  workspace,
  report,
  defects,
  notesLibrary: lib,
  onClose,
  onOpenPublish,
  startInTrash = false,
  solo = false,
  tools,
  onSelectPhotos,
  onSelectNotes,
  photoCommands = [],
  noteCommands = [],
  quiet = false,
}) => {
  const touch = useMemo(isTouch, []);
  const [state, setStateRaw] = useState<OfficeState>(() => ({
    notes: sortNotes(defects),
    trash: report.photoTrash || [],
  }));
  const live = useRef(state);
  const setState = (s: OfficeState) => {
    live.current = s;
    setStateRaw(s);
  };
  const history = useRef<{ before: OfficeState; after: OfficeState; seq: number; joined?: boolean }[]>([]);
  const seq = useRef(0);
  const lastWrite = useRef(0);

  const [view, setView] = useState<'photos' | 'report'>('photos');
  const [f, setF] = useState<Filters>(startInTrash ? { ...NO_FILTERS, status: 'trash' } : NO_FILTERS);
  const [size, setSizeRaw] = useState<number>(() => {
    const v = Number(localStorage.getItem('mudawen.office.size') ?? 270);
    return SIZES.some(([s]) => s === v) ? v : 270;
  });
  const lastSize = useRef(size || 270);
  if (size) lastSize.current = size;
  const px = lastSize.current;
  const [folds, setFolds] = useState<Map<string, boolean>>(new Map()); // folded or opened by hand
  const [act, setAct] = useState<string | null>(null);
  const [notesSel, setNotesSel] = useState<Set<string>>(new Set());
  const [cross, setCross] = useState<{ id: string; at: number } | null>(null); // moved to another note
  const [wRatio, setWRatio] = useState(0.75);
  const [photosSel, setPhotosSel] = useState<Set<PhotoKey>>(new Set());
  const [w, setW] = useState<Viewing | null>(null);
  const [wText, setWText] = useState('');
  const [up, setUp] = useState(false); // phone: the panel is pulled over the photo
  const [placing, setPlacing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [ai, setAi] = useState('');
  const [lit, setLit] = useState(false);
  const [pick, setPick] = useState<{ keys: PhotoKey[]; copy: boolean; q: string } | null>(null);
  const [mg, setMg] = useState<MergeDraft | null>(null);
  const [mgPhoto, setMgPhoto] = useState<number | null>(null); // the photo opened from the merge page
  const [dups, setDups] = useState(false);
  /** The repeated names still to go through, one merge page after another; `of` is how many there were. */
  const [queue, setQueue] = useState<{ ids: string[][]; of: number } | null>(null);
  const [drag, setDrag] = useState<PhotoKey[] | null>(null);
  const [drop, setDrop] = useState('');
  const [sheet, setSheet] = useState<'' | 'note' | 'filters'>('');
  const [toast, setToast] = useState<{ text: string; undo: boolean; at: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [historySize, setHistorySize] = useState(0);
  const stream = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const writeInput = useRef<HTMLInputElement | null>(null);
  const lastPhoto = useRef<PhotoKey | null>(null);
  const lastNote = useRef<string | null>(null);

  // Server copy wins, except for a moment after our own change while it is still on its way
  useEffect(() => {
    const adopt = () => {
      const next = { notes: sortNotes(defects), trash: report.photoTrash || [] };
      const d = diffStates(live.current, next);
      if (d.set.length || d.update.length || d.remove.length || d.trashChanged) setState(next);
    };
    const wait = 700 - (Date.now() - lastWrite.current);
    if (wait <= 0) {
      adopt();
      return;
    }
    const t = window.setTimeout(adopt, wait);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defects, report.photoTrash]);

  useEffect(() => {
    const upd = () => setSaving(getInFlightServerWritesCount() > 0);
    upd();
    return subscribeServerSyncState(upd);
  }, []);
  useEffect(() => {
    if (solo) return releaseOfficePhotos;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      releaseOfficePhotos();
    };
  }, [solo]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.undo ? 4600 : 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const say = (text: string, undo = false) => setToast({ text, undo, at: Date.now() });

  const save = (from: OfficeState, to: OfficeState) => {
    const d = diffStates(from, to);
    if (!d.set.length && !d.update.length && !d.remove.length && !d.trashChanged) return;
    lastWrite.current = Date.now();
    applyDefectChanges(workspace.id, report.id, {
      set: d.set,
      update: d.update,
      remove: d.remove,
      reportFields: d.trashChanged ? { photoTrash: to.trash } : undefined,
    }).catch(() => say('تعذر حفظ آخر تعديل. تحقق من الاتصال ثم حدّث الصفحة.'));
  };

  /** Every change goes through here: screen at once, one atomic save, one undo step. */
  const commit = (to: OfficeState, joined = false): boolean => {
    const from = live.current;
    const d = diffStates(from, to);
    if (!d.set.length && !d.update.length && !d.remove.length && !d.trashChanged) return false;
    history.current = [...history.current, { before: from, after: to, seq: (seq.current += 1), joined }].slice(-60);
    setHistorySize(history.current.length);
    setState(to);
    save(from, to);
    return true;
  };
  const undoLast = (quiet = false) => {
    const h = history.current.pop();
    setHistorySize(history.current.length);
    if (!h) return;
    const from = live.current;
    let to = undoState(from, h.before, h.after);
    if (h.joined) {
      // Separated by hand: they stay separate
      const kept = new Set(h.after.notes);
      const apart = new Set(h.before.notes.filter((n) => !kept.has(n)).map((n) => n.id));
      to = { ...to, notes: to.notes.map((n) => (apart.has(n.id) ? { ...n, fromTour: false } : n)) };
    }
    setState(to);
    save(from, to);
    setPhotosSel(new Set());
    if (!quiet) say('تم التراجع');
  };

  const { notes, trash } = state;
  const byId = (id: string | null | undefined) => (id ? live.current.notes.find((n) => n.id === id) : undefined);
  const numOf = (id: string) => live.current.notes.findIndex((n) => n.id === id) + 1;
  const editNote = (id: string, fn: (n: DefectItem) => DefectItem) => {
    const cur = live.current;
    const n = byId(id);
    if (!n) return false;
    const next = fn(n);
    return next !== n && commit({ ...cur, notes: cur.notes.map((x) => (x.id === id ? next : x)) });
  };

  // ---------- Filters ----------
  const passes = passesFilters;
  const visible = useMemo(() => notes.filter((n) => passes(n, f)), [notes, f, passes]);
  const nums = useMemo(() => new Map(notes.map((n, i) => [n.id, i + 1])), [notes]);
  const sharedBadges = useMemo(() => {
    const where = new Map<string, number[]>();
    notes.forEach((n, i) => getDefectPhotos(n).forEach((p) => where.set(p.id, [...(where.get(p.id) || []), i + 1])));
    return where;
  }, [notes]);
  const trashCount = trash.reduce((a, t) => a + (t.photos.length || 1), 0);
  const inTrash = f.status === 'trash' && trash.length > 0;
  const approvedCount = notes.filter((n) => n.approved).length;
  const active = notes.find((n) => n.id === act) || null;
  // An approved note folds by itself, except in the list of approved ones
  const isFolded = (n: DefectItem) =>
    folds.get(n.id) ?? (size === 0 || (Boolean(n.approved) && f.status !== 'approved'));

  const setSize = (s: number) => {
    setSizeRaw(s);
    setFolds(new Map());
    localStorage.setItem('mudawen.office.size', String(s));
  };
  const filter = (patch: Partial<Filters>) => {
    if ((patch.status ?? '') !== f.status && (patch.status === 'trash' || f.status === 'trash')) setPhotosSel(new Set());
    setF((x) => {
      const n = { ...x, ...patch };
      if (x.status === 'trash' && patch.status === undefined) n.status = '';
      return n;
    });
    stream.current?.scrollTo({ top: 0 });
  };
  const activate = (id: string, open = true) => {
    if (id !== act) {
      const n = byId(id);
      setAct(id);
      setAi('');
      setPlacing(Boolean(n && isUnwritten(n)));
      panel.current?.scrollTo({ top: 0 });
    }
    if (open) setSheet('note');
  };
  const scrollToNote = (id: string) =>
    window.setTimeout(
      () => stream.current?.querySelector(`[data-n="${id}"]`)?.scrollIntoView({ block: 'nearest' }),
      30
    );
  useEffect(() => {
    if (f.status === 'trash' && !trash.length) setF((x) => ({ ...x, status: '' }));
  }, [f.status, trash.length]);
  useEffect(() => {
    if (act && !notes.some((n) => n.id === act)) {
      setAct(null);
      setSheet((s) => (s === 'note' ? '' : s));
    }
    setNotesSel((s) => ([...s].every((id) => notes.some((n) => n.id === id)) ? s : new Set([...s].filter((id) => notes.some((n) => n.id === id)))));
    // First note's details are ready beside the photos on a wide screen
    if (!act && notes.length && !isPhone()) activate(notes[0].id, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, act]);

  // ---------- Actions ----------
  const approve = (id: string) => {
    const n = byId(id);
    if (!n) return;
    if (isUnwritten(n)) {
      say('اكتب عنوان الملاحظة أولاً');
      return;
    }
    const on = !n.approved;
    const list = visible.filter((x) => !x.approved && x.id !== id);
    editNote(id, (x) => ({ ...x, approved: on, approvedAt: on ? new Date().toISOString() : '' }));
    setFolds((m) => {
      const x = new Map(m);
      x.delete(id);
      return x;
    });
    if (!on) return;
    say(`تم اعتماد الملاحظة ${numOf(id)}`, true);
    if (w) {
      advance();
      return;
    }
    const at = numOf(id);
    const nextNote = list.find((x) => numOf(x.id) > at);
    if (nextNote) {
      activate(nextNote.id, false);
      scrollToNote(nextNote.id);
    }
  };
  /** Sends photos to a note or a new one; from «المحذوفة» too. */
  const send = (target: string | 'new', keys: PhotoKey[], copy: boolean) => {
    const r = keys.some(isTrashKey)
      ? sendFromTrash(live.current, keys, target)
      : sendPhotos(live.current, keys, target, copy);
    setPhotosSel(new Set());
    if (!r) {
      say(copy ? 'الصورة موجودة في هذه الملاحظة' : 'الصورة في الملاحظة نفسها');
      return null;
    }
    if (r.full) {
      say('بلغت الملاحظة الحد الأقصى: 100 صورة');
      return null;
    }
    commit(r.state);
    const t = byId(r.targetId);
    if (target !== 'new' && t)
      say(`تم ${copy ? 'نسخ' : 'نقل'} ${nPhotos(r.count)} إلى ${numOf(t.id)}. ${noteTitle(t)}`, true);
    return r.targetId;
  };
  const deletePhotos = (list: PhotoKey[] = [...photosSel]) => {
    const keys = list.filter((k) => !isTrashKey(k));
    if (!keys.length) return;
    const was = w ? here() : null;
    commit(removePhotos(live.current, keys));
    setPhotosSel(new Set());
    say(`تم حذف ${nPhotos(keys.length)}`, true);
    if (was) openAfter(was, false);
  };
  const restore = (keys: PhotoKey[]) => {
    const homes = new Set(
      keys.map((k) => {
        const id = splitKey(k)[0].slice(TRASH.length);
        return trashHome(live.current, id)?.id || id;
      })
    );
    commit(restoreKeys(live.current, keys));
    setPhotosSel(new Set());
    const n = homes.size === 1 ? byId([...homes][0]) : undefined;
    say(n ? `تمت الاستعادة إلى ${numOf(n.id)}. ${noteTitle(n)}` : `تمت استعادة ${nPhotos(keys.length)} إلى ملاحظاتها`, true);
  };
  const openMerge = (main?: string) => {
    const ids = mg?.ids || live.current.notes.filter((n) => notesSel.has(n.id)).map((n) => n.id);
    const list = ids.map((id) => byId(id)!).filter(Boolean);
    const m = byId(main) || list.find((n) => !isUnwritten(n)) || list[0];
    if (!m || list.length < 2) return;
    setMg({
      ids,
      main: m.id,
      title: isUnwritten(m) ? '' : m.title,
      component: noteComponent(m),
      findingType: getDefectFindingType(m),
      actionType: getDefectActionType(m),
      description: m.description || list.map((n) => n.description).find(Boolean) || '',
      recommendation: m.recommendation || list.map((n) => n.recommendation).find(Boolean) || '',
      hidden: mg?.hidden || [],
      out: mg?.out || [],
      approve: false,
    });
  };
  /** The merge page of one repeated name, starting with every different text and the highest action. */
  const openGroup = (ids: string[]) => {
    const list = ids.map((id) => byId(id)!).filter(Boolean);
    if (list.length < 2) return;
    const joined = sameTitleTexts(list);
    setMg({
      ids: list.map((n) => n.id),
      main: list[0].id,
      title: list[0].title,
      component: noteComponent(list[0]),
      findingType: getDefectFindingType(list[0]),
      ...joined,
      hidden: list.flatMap((n) => n.hiddenLocations || []),
      out: [],
      approve: false,
    });
  };
  const openQueue = (ids: string[][], of = ids.length) => {
    if (!ids.length) {
      setQueue(null);
      setMg(null);
      return;
    }
    setQueue({ ids, of });
    openGroup(ids[0]);
  };
  const closeMerge = () => {
    setMg(null);
    setQueue(null);
  };
  const saveMerge = (approveIt: boolean) => {
    if (!mg || !mg.title.trim()) return;
    const { ids, main } = mergeScope(mergeList, mg.main, mg.out);
    if (ids.length < 2) return;
    commit(mergeWithout(live.current, mg.ids, mg.main, { ...mg, approve: approveIt }, mg.out, lib));
    const n = byId(main);
    setNotesSel(new Set());
    if (queue) openQueue(queue.ids.slice(1), queue.of);
    else setMg(null);
    if (n) {
      say(`تم دمج ${nNotes(ids.length)} · ${defectLocationLabel(n)}`, true);
      if (dups) return; // back to the list of repeated names, or on to the next one
      activate(n.id, false);
      scrollToNote(n.id);
    }
  };
  const pasteAi = (text: string) => {
    setAi(text);
    if (!active || text.trim().length < 12) return;
    const next = applyAiReply(active, text, lib);
    if (!next) return;
    editNote(active.id, () => next);
    setAi('');
    setWText('');
    setPlacing(false);
    setLit(true);
    window.setTimeout(() => setLit(false), 1500);
    say('تمت تعبئة الحقول', true);
  };
  const copyFormat = async () => {
    const text = aiFormatText(lib);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    }
    say(ok ? 'تم نسخ الصيغة. الصقها في الذكاء مرة واحدة.' : 'منع المتصفح النسخ');
  };

  // ---------- The opened photo ----------
  const photosOf = (noteId: string): DefectPhoto[] => {
    if (isTrashKey(noteId)) return live.current.trash.find((t) => TRASH + t.note.id === noteId)?.photos || [];
    const n = byId(noteId);
    return n ? getDefectPhotos(n) : [];
  };
  const look = (noteId: string, photoId?: string, extra: Partial<Viewing> = {}) => {
    const dead = isTrashKey(noteId) ? live.current.trash.find((t) => TRASH + t.note.id === noteId)?.note : undefined;
    const n = dead || byId(noteId);
    if (!n) return;
    const ids = photosOf(noteId).map((p) => p.id);
    if (!ids.length) {
      activate(noteId);
      return;
    }
    if (!w) setUp(false);
    setCross(w && w.noteId !== noteId ? { id: noteId, at: Date.now() } : w ? cross : null);
    setWText('');
    setW({
      noteId,
      photoId: photoId && ids.includes(photoId) ? photoId : ids[0],
      hi: -1,
      tab: noteTab(n),
      comp: noteComponent(n),
      picked: false,
      write: w?.write || false,
      ...extra,
      one: Boolean(dead) || (Boolean(extra.one) && ids.length > 1),
    });
    if (!dead) activate(noteId, false);
  };
  /** Saves what is being typed. True when an untouched new note was taken back. */
  const leave = (): boolean => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    const n = w && byId(w.noteId);
    if (!w || !n || !isUnwritten(n)) return false;
    if (wText.trim() && !w.one) {
      editNote(n.id, (x) => applyTitle(x, wText, lib));
      const t = byId(n.id);
      if (t) say(`${numOf(t.id)}. ${noteTitle(t)}`, true);
      return false;
    }
    if (w.fresh === undefined || n.description || n.recommendation) return false;
    while (history.current.length && history.current[history.current.length - 1].seq >= w.fresh) undoLast(true);
    say('لم يُكتب عنوان، فبقيت الصور في مكانها');
    return true;
  };
  const goBack = (): boolean => {
    if (!w?.back || !photosOf(w.back.noteId).length) return false;
    look(w.back.noteId, w.back.photoId);
    return true;
  };
  const closeView = () => {
    if (!w) return;
    const dropped = leave();
    const id = dropped ? w.back?.noteId : w.noteId;
    setW(null);
    setWText('');
    if (id && byId(id)) {
      activate(id, false);
      scrollToNote(id);
    }
  };
  /** The next note that still needs the engineer. */
  const advance = () => {
    if (!w) return;
    const dropped = leave();
    if (goBack()) return;
    if (dropped) {
      setW(null);
      return;
    }
    const at = numOf(w.noteId);
    const writing = w.write || f.status === 'write';
    const list = live.current.notes.filter(
      (n) =>
        n.id !== w.noteId &&
        !n.approved &&
        getDefectPhotos(n).length > 0 &&
        passes(n, { ...f, status: '' }) &&
        (writing ? isUnwritten(n) : f.status !== 'pending' || !isUnwritten(n))
    );
    const n = list.find((x) => numOf(x.id) > at) || list[0];
    if (n) {
      look(n.id);
      return;
    }
    setW(null);
    scrollToNote(w.noteId);
    say(writing ? 'لا توجد ملاحظات تحتاج كتابة' : 'اكتملت المراجعة، لا توجد ملاحظات بانتظار الاعتماد');
  };
  const trashKeys = () => live.current.trash.flatMap((t) => t.photos.map((p) => photoKey(TRASH + t.note.id, p.id)));
  /** The note an arrow would leave to; undefined while the next photo is still in this one. */
  const noteAcross = (d: 1 | -1): DefectItem | undefined => {
    if (!w || isTrashKey(w.noteId)) return undefined;
    const ids = photosOf(w.noteId).map((p) => p.id);
    if (ids[ids.indexOf(w.photoId) + d]) return undefined;
    if (w.back && photosOf(w.back.noteId).length) return byId(w.back.noteId);
    const at = numOf(w.noteId);
    const others = live.current.notes.filter(
      (n) => getDefectPhotos(n).length > 0 && passes(n, f) && (d < 0 || !w.write || isUnwritten(n))
    );
    return d > 0 ? others.find((x) => numOf(x.id) > at) : [...others].reverse().find((x) => numOf(x.id) < at);
  };
  const step = (d: 1 | -1) => {
    if (!w) return;
    if (leave()) {
      if (!goBack()) setW(null);
      return;
    }
    if (isTrashKey(w.noteId)) {
      const all = trashKeys();
      const k = all[all.indexOf(photoKey(w.noteId, w.photoId)) + d];
      if (k) look(...splitKey(k));
      return;
    }
    const ids = photosOf(w.noteId).map((p) => p.id);
    const z = ids[ids.indexOf(w.photoId) + d];
    if (z) {
      look(w.noteId, z, { fresh: w.fresh, back: w.back });
      return;
    }
    if (goBack()) return;
    const n = noteAcross(d);
    if (!n) return;
    const next = getDefectPhotos(n);
    look(n.id, next[d > 0 ? 0 : next.length - 1].id);
  };
  /** The photo left its note: opens the one after it. */
  const openAfter = (was: { noteId: string; photoId: string; ids: string[]; num: number }, one: boolean) => {
    const left = photosOf(was.noteId).map((p) => p.id);
    if (left.includes(was.photoId)) return; // others went, this one is still open
    if (left.length) {
      const i = was.ids.indexOf(was.photoId);
      const z = was.ids.slice(i + 1).find((x) => left.includes(x)) || left[0];
      look(was.noteId, z, was.noteId === w?.noteId ? { one, fresh: w.fresh, back: w.back } : { one });
      return;
    }
    if (goBack()) return;
    if (isTrashKey(was.noteId)) {
      const k = trashKeys()[0];
      if (k) look(...splitKey(k));
      else setW(null);
      return;
    }
    const list = live.current.notes.filter((n) => getDefectPhotos(n).length > 0 && passes(n, f));
    const n = list.find((x) => numOf(x.id) >= was.num) || list[list.length - 1];
    if (n) look(n.id);
    else setW(null);
  };
  const here = () => ({
    noteId: w!.noteId,
    photoId: w!.photoId,
    ids: photosOf(w!.noteId).map((p) => p.id),
    num: numOf(w!.noteId),
  });
  const newNote = (keys: PhotoKey[], copy: boolean) => {
    const was = w ? here() : null;
    const id = send('new', keys, copy);
    if (!id) return;
    const left = was ? was.ids.filter((x) => photosOf(was.noteId).some((p) => p.id === x)) : [];
    const after = was && (copy ? was.photoId : was.ids.slice(was.ids.indexOf(was.photoId) + 1).find((x) => left.includes(x)) || left[0]);
    look(id, undefined, {
      fresh: seq.current,
      back: was && after ? { noteId: was.noteId, photoId: after } : undefined,
    });
  };
  /** «نقل» in the bar and on the opened photo end here. */
  const moveTo = (target: string | 'new', keys: PhotoKey[], copy: boolean) => {
    setPick(null);
    if (target === 'new') {
      newNote(keys, copy);
      return;
    }
    const was = w ? here() : null;
    if (send(target, keys, copy) && was && !copy) openAfter(was, false);
  };
  const deleteOpen = () => {
    if (!w || isTrashKey(w.noteId)) return;
    const was = here();
    const k = photoKey(w.noteId, w.photoId);
    const elsewhere = live.current.notes.some((x) => x.id !== w.noteId && getDefectPhotos(x).some((p) => p.id === w.photoId));
    const next = removePhotos(live.current, [k]);
    // Still in another note: nothing was lost, so nothing goes to «المحذوفة»
    commit(elsewhere ? { ...next, trash: live.current.trash } : next);
    say(elsewhere ? 'أزيلت الصورة من هذه الملاحظة، وما زالت في ملاحظة أخرى' : 'تم حذف الصورة', true);
    openAfter(was, false);
  };
  const restoreOpen = () => {
    if (!w) return;
    const was = here();
    restore([photoKey(w.noteId, w.photoId)]);
    openAfter(was, false);
  };
  /** A line chosen or typed for the opened photo: an existing note, a ready library note, or free text. */
  const put = (o: { existing?: string; finding?: LibraryFindingItem; component?: string; text?: string }) => {
    if (!w) return;
    const write = (x: DefectItem) => {
      if (o.finding) return applyFinding(x, o.component || '', o.finding);
      const at = w.one && w.picked && w.comp ? { tab: w.tab, component: w.comp } : null;
      if (!w.one || at) return applyTitle(x, o.text || '', lib, at);
      // On its own the photo may be about another item: go by the words first
      const guess = applyTitle({ ...x, component: '' }, o.text || '', lib);
      return noteComponent(guess) ? guess : applyTitle(x, o.text || '', lib);
    };
    if (!w.one) {
      if (o.existing) {
        const keys = photosOf(w.noteId).map((p) => photoKey(w.noteId, p.id));
        if (send(o.existing, keys, false)) look(o.existing, w.photoId, { back: w.back });
        return;
      }
      editNote(w.noteId, write);
      const t = byId(w.noteId);
      if (t) say(`${numOf(t.id)}. ${noteTitle(t)}`, true);
      setWText('');
      setW({ ...w, hi: -1 });
      return;
    }
    const was = here();
    const keys = [photoKey(w.noteId, w.photoId)];
    if (o.existing) {
      if (send(o.existing, keys, false)) openAfter(was, true);
      return;
    }
    const r = isTrashKey(w.noteId)
      ? sendFromTrash(live.current, keys, 'new')
      : sendPhotos(live.current, keys, 'new', false);
    if (!r) return;
    commit({ ...r.state, notes: r.state.notes.map((x) => (x.id === r.targetId ? write(x) : x)) });
    const t = byId(r.targetId);
    if (t) say(`أصبحت الصورة في ${numOf(t.id)}. ${noteTitle(t)}`, true);
    openAfter(was, true);
  };
  const suggestions = useMemo<TitleHit[]>(() => {
    if (!w || !wText.trim()) return [];
    const held = notes.filter((n) => !getDefectPhotos(n).some((p) => p.id === w.photoId));
    // Numbers come from the whole list, so the note's own place in it is kept
    return suggestTitles(notes, lib, wText, notes.find((n) => n.id === w.noteId)).filter(
      (h) => !h.existing || held.some((n) => n.id === h.existing)
    );
  }, [wText, w, notes, lib]);

  /** A title chosen while typing: the library's fills the note, the report's joins this note to that one. */
  const takeTitle = (n: DefectItem, h: TitleHit) => {
    if (h.finding) {
      if (editNote(n.id, (x) => applyFinding(x, h.component || '', h.finding!))) say('تمت تعبئة الملاحظة من المكتبة', true);
      return;
    }
    if (!h.existing) return;
    const keys = getDefectPhotos(n).map((p) => photoKey(n.id, p.id));
    if (!keys.length) {
      say('لا توجد صور في هذه الملاحظة لضمها');
      return;
    }
    if (!send(h.existing, keys, false)) return;
    if (w) look(h.existing, w.photoId, { back: w.back });
    else activate(h.existing, false);
  };
  /** Photos become a new note that is named at once. */
  const sendNamed = (keys: PhotoKey[], copy: boolean, name: (x: DefectItem) => DefectItem) => {
    const was = w ? here() : null;
    const r = keys.some(isTrashKey) ? sendFromTrash(live.current, keys, 'new') : sendPhotos(live.current, keys, 'new', copy);
    setPick(null);
    setPhotosSel(new Set());
    if (!r) return;
    commit({ ...r.state, notes: r.state.notes.map((x) => (x.id === r.targetId ? name(x) : x)) });
    const t = byId(r.targetId);
    if (t) say(`تم إنشاء ${numOf(t.id)}. ${noteTitle(t)}`, true);
    if (was && !copy) openAfter(was, false);
  };
  /** The rest of the queue without opening each one. */
  const mergeRest = () => {
    if (!queue) return;
    // The open one is saved as it stands on the page, the others with all their texts
    let next = mg ? mergeWithout(live.current, mg.ids, mg.main, mg, mg.out, lib) : live.current;
    for (const ids of mg ? queue.ids.slice(1) : queue.ids) next = mergeSameTitle(next, ids, lib);
    commit(next);
    say(`تم دمج ${nNotes(queue.ids.flat().length)} في ${nNotes(queue.ids.length)}`, true);
    closeMerge();
  };

  // ---------- Pointer: taps, long press, drag ----------
  const press = useRef<{ t: number; y: number; done: boolean }>({ t: 0, y: 0, done: false });
  const toggleSet = <T,>(s: Set<T>, v: T) => {
    const n = new Set(s);
    if (n.has(v)) n.delete(v);
    else n.add(v);
    return n;
  };
  /** Photos or notes are selected, never both: the bar below acts on one kind. */
  const togglePhoto = (key: PhotoKey) => {
    setNotesSel(new Set());
    setPhotosSel((x) => toggleSet(x, key));
  };
  const onStreamClick = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const get = (k: string) => (el.closest(`[data-${k}]`) as HTMLElement | null)?.dataset[k];
    if (press.current.done) {
      press.current.done = false;
      return;
    }
    if (el.closest('.vo')) return;
    const fold = get('fold');
    if (fold) {
      const n = byId(fold);
      if (n) setFolds((m) => new Map(m).set(fold, !isFolded(n)));
      return;
    }
    const check = get('check');
    if (check) {
      setPhotosSel(new Set());
      if (e.shiftKey && lastNote.current) {
        const ids = visible.map((n) => n.id);
        const [a, b] = [ids.indexOf(lastNote.current), ids.indexOf(check)].sort((x, y) => x - y);
        setNotesSel((s) => new Set([...s, ...ids.slice(Math.max(0, a), b + 1)]));
      } else setNotesSel((s) => toggleSet(s, check));
      lastNote.current = check;
      return;
    }
    const re = get('restore');
    if (re) {
      const [n] = splitKey(re);
      const t = live.current.trash.find((x) => x.note.id === n);
      if (t?.photos.length) restore(t.photos.map((p) => photoKey(TRASH + n, p.id)));
      else {
        commit(restoreTrash(live.current, n));
        const note = byId(n);
        if (note) say(`تمت الاستعادة إلى ${numOf(n)}. ${noteTitle(note)}`, true);
      }
      return;
    }
    const ph = get('p');
    if (ph) {
      if (!get('sel') && !e.shiftKey) {
        look(...splitKey(ph), { write: false });
        return;
      }
      if (e.shiftKey && lastPhoto.current) {
        const all = inTrash ? trashKeys() : visible.flatMap((n) => getDefectPhotos(n).map((p) => photoKey(n.id, p.id)));
        const [a, b] = [all.indexOf(lastPhoto.current), all.indexOf(ph)].sort((x, y) => x - y);
        setPhotosSel((s) => new Set([...s, ...all.slice(Math.max(0, a), b + 1)]));
      } else togglePhoto(ph);
      lastPhoto.current = ph;
      return;
    }
    const line = get('line');
    if (line && !el.closest('input')) activate(line);
  };
  const onStreamDouble = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const line = (el.closest('[data-line]') as HTMLElement | null)?.dataset.line;
    if (line && !el.closest('button,input')) setEditing(line);
  };
  const onStreamDown = (e: React.PointerEvent) => {
    press.current.done = false;
    window.clearTimeout(press.current.t);
    const ph = (e.target as HTMLElement).closest('[data-p]') as HTMLElement | null;
    if (e.pointerType === 'mouse' || !ph?.dataset.p || photosSel.size) return;
    const key = ph.dataset.p;
    press.current.y = e.clientY;
    press.current.t = window.setTimeout(() => {
      press.current.done = true;
      lastPhoto.current = key;
      setPhotosSel(new Set([key]));
      navigator.vibrate?.(12);
    }, 420);
  };
  const cancelPress = () => window.clearTimeout(press.current.t);

  const dropTarget = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    return (
      (el?.closest?.('[data-dn]') as HTMLElement | null)?.dataset.dn ||
      (el?.closest?.('[data-n]') as HTMLElement | null)?.dataset.n ||
      ''
    );
  };
  const onDragStart = (e: React.DragEvent) => {
    const k = (e.target as HTMLElement).closest?.('[data-p]') as HTMLElement | null;
    if (!k?.dataset.p) return;
    const keys = photosSel.has(k.dataset.p) ? [...photosSel] : [k.dataset.p];
    e.dataTransfer.setData('text/plain', '');
    e.dataTransfer.effectAllowed = 'copyMove';
    window.setTimeout(() => setDrag(keys)); // the browser takes its drag picture first
  };
  const onDragOver = (e: React.DragEvent) => {
    if (!drag) return;
    const side = (e.target as HTMLElement).closest?.('.pb') as HTMLElement | null;
    const box = (stream.current || side)?.getBoundingClientRect();
    const el = side || stream.current;
    if (box && el) {
      const up = e.clientY - box.top;
      const down = box.bottom - e.clientY;
      if (up < 90) el.scrollTop -= (90 - up) / 5;
      if (down < 90) el.scrollTop += (90 - down) / 5;
    }
    const t = dropTarget(e.target);
    if (t) {
      e.preventDefault();
      e.dataTransfer.dropEffect = e.ctrlKey || e.altKey ? 'copy' : 'move';
    }
    if (t !== drop) setDrop(t);
  };
  const endDrag = () => {
    setDrag(null);
    setDrop('');
  };
  const onDrop = (e: React.DragEvent) => {
    if (!drag) return;
    const t = dropTarget(e.target);
    const keys = drag;
    endDrag();
    if (!t) return;
    e.preventDefault();
    moveTo(t, keys, e.ctrlKey || e.altKey);
  };
  useEffect(() => {
    // The dragged photo leaves the page when it moves, so its own dragend never comes
    document.addEventListener('dragend', endDrag);
    return () => document.removeEventListener('dragend', endDrag);
  }, []);

  const copyPhoto = async (p?: DefectPhoto) => {
    if (!p) return;
    const ok = await copyOfficePhoto(p, workspace.id, report.id);
    say(ok ? 'تم نسخ الصورة' : 'تعذر نسخ الصورة، حاول مرة أخرى');
  };
  /** The opened photo, or the only selected one. */
  const photoToCopy = (): DefectPhoto | undefined => {
    if (w) return wPhoto;
    if (photosSel.size !== 1) return undefined;
    const [n, p] = splitKey([...photosSel][0]);
    return photosOf(n).find((x) => x.id === p);
  };

  // The tour's notes of one name join by themselves, only while nothing is open or being written
  const joinRef = useRef<() => void>(() => {});
  joinRef.current = () => {
    const busy = w || mg || pick || dups || editing || drag || quiet || photosSel.size || notesSel.size;
    const writing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
    if (busy || writing || report.creditConsumed || report.status === 'published') return;
    if (!navigator.onLine || getInFlightServerWritesCount() > 0 || Date.now() - lastWrite.current < 5000) return;
    const before = live.current.notes.length;
    const next = joinTourNotes(live.current, lib);
    if (next === live.current || !commit(next, true)) return;
    say(`جُمعت الملاحظات المتطابقة: من ${before} إلى ${next.notes.length}`, true);
  };
  useEffect(() => {
    const first = window.setTimeout(() => joinRef.current(), 1500);
    const every = window.setInterval(() => joinRef.current(), 10_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, []);

  // ---------- Keyboard ----------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e) => {
    const t = e.target as HTMLElement;
    const typing = /INPUT|TEXTAREA|SELECT/.test(t.tagName) && (t as HTMLInputElement).type !== 'checkbox';
    const text = typing ? (t as HTMLInputElement).value : '';
    if (solo && !w && !mg && !pick && !dups) {
      // The report has its own keys and fields: only what is asked of the photos is taken
      if (typing || quiet || !(photosSel.size || notesSel.size || (historySize && e.code === 'KeyZ'))) return;
      if (!e.ctrlKey && !e.metaKey && e.key !== 'Escape' && e.key !== 'Delete') return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !text) {
      e.preventDefault();
      undoLast();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyC' && !text && !mg && !pick && !String(window.getSelection() || '')) {
      const p = photoToCopy();
      if (p) {
        e.preventDefault();
        copyPhoto(p);
        return;
      }
    }
    if (mgPhoto !== null) return; // the opened photo has its own keys
    if (mg || pick || dups) {
      if (e.key === 'Escape') {
        // The merge page closes first, back to the list it was opened from
        if (mg) closeMerge();
        else setDups(false);
        setPick(null);
      }
      return;
    }
    if (w) {
      if (e.key === 'Escape') {
        closeView();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !isTrashKey(w.noteId)) {
        e.preventDefault();
        t.blur();
        window.setTimeout(() => approve(w.noteId), 30);
        return;
      }
      if (t === writeInput.current) {
        if (e.key === 'Enter') {
          e.preventDefault();
          const s = suggestions[w.hi];
          if (s) put(s);
          else if (wText.trim()) put({ text: wText });
          else if (!w.one) advance();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const hi = Math.max(-1, Math.min(suggestions.length - 1, w.hi + (e.key === 'ArrowDown' ? 1 : -1)));
          setW({ ...w, hi });
        }
      }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && (!typing || (t === writeInput.current && !text))) {
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? 1 : -1);
      }
      if (e.key === 'Delete' && !typing) {
        if (photosSel.size) deletePhotos();
        else deleteOpen();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && act) {
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
      window.setTimeout(() => approve(act), 30);
      return;
    }
    if (e.key === 'Escape') {
      if (typing) t.blur();
      setPhotosSel(new Set());
      setNotesSel(new Set());
      return;
    }
    if (typing) return;
    if (e.key === 'Delete' && photosSel.size) deletePhotos();
    else if (t.dataset.p && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      if (e.key === ' ') setPhotosSel((s) => toggleSet(s, t.dataset.p!));
      else {
        const [n, p] = splitKey(t.dataset.p);
        look(n, p, { write: false });
      }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const i = visible.findIndex((n) => n.id === act);
      const n = visible[Math.max(0, Math.min(visible.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (n) {
        e.preventDefault();
        activate(n.id, false);
        stream.current?.querySelector(`[data-n="${n.id}"]`)?.scrollIntoView({ block: 'start' });
      }
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);

  const wNote = w ? notes.find((n) => n.id === w.noteId) : undefined;
  const wTrash = w && isTrashKey(w.noteId) ? trash.find((t) => TRASH + t.note.id === w.noteId) : undefined;
  const wPhotos = wTrash ? wTrash.photos : wNote ? getDefectPhotos(wNote) : [];
  const wPhoto = w ? wPhotos.find((p) => p.id === w.photoId) : undefined;
  const wAt = useRef(0); // its place in the note: a rotated photo comes back with a new id
  if (w && wPhoto) wAt.current = wPhotos.indexOf(wPhoto);
  const wBlank = Boolean(w && (w.one || (wNote && isUnwritten(wNote))));
  const focusKey = w && wBlank ? `${w.noteId}|${w.one}` : '';
  useEffect(() => {
    if (focusKey && !touch) writeInput.current?.focus({ preventScroll: true });
  }, [focusKey, touch]);
  useEffect(() => {
    if (!w || wPhoto) return;
    // The photo went away (undo, or another device): follow it, else stay in the note, else close
    const n = notes.find((x) => getDefectPhotos(x).some((p) => p.id === w.photoId));
    if (n) look(n.id, w.photoId);
    else if (wPhotos.length) look(w.noteId, wPhotos[Math.min(wAt.current, wPhotos.length - 1)].id);
    else setW(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, wPhoto]);
  // Phone: pull the panel up over the photo, or back down
  const pull = useRef<number | null>(null);

  if (tools)
    tools.current = {
      open: (noteId, photoId) => look(noteId, photoId, { write: false }),
      toggle: togglePhoto,
      pick: (keys) => setPick({ keys, copy: false, q: '' }),
      send: moveTo,
      remove: deletePhotos,
      removeNotes: (ids) => {
        commit(removeNotes(live.current, ids));
        say(`تم حذف ${nNotes(ids.length)}`, true);
      },
      copy: copyPhoto,
      dragging: (keys) => setDrag(keys),
      duplicates: () => setDups(true),
      takeTitle: (id, h) => {
        const n = byId(id);
        if (n) takeTitle(n, h);
      },
      selectNotes: (ids, on = true) => {
        if (ids && on) setPhotosSel(new Set());
        setNotesSel((x) => {
          if (!ids) return new Set();
          const n = new Set(x);
          ids.forEach((id) => (on ? n.add(id) : n.delete(id)));
          return n;
        });
      },
    };
  useEffect(() => onSelectNotes?.(notesSel), [notesSel, onSelectNotes]);
  useEffect(() => onSelectPhotos?.(photosSel), [photosSel, onSelectPhotos]);
  useEffect(() => {
    // Photos that left their note, from here or from the cards, are no longer selected
    setPhotosSel((x) => {
      const left = [...x].filter((k) => photosOf(splitKey(k)[0]).some((p) => p.id === splitKey(k)[1]));
      return left.length === x.size ? x : new Set(left);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, trash]);

  // ---------- Shared pieces ----------
  const tabsRow = (cur: PickerTab | '', onPick: (t: PickerTab) => void) => (
    <div className="tabs" role="group" aria-label="القسم">
      {PICKER_TABS.map((t) => (
        <button key={t} type="button" className={TAB_CLASS[t]} aria-pressed={cur === t} onClick={() => onPick(t)}>
          {PICKER_TAB_META[t].label}
        </button>
      ))}
    </div>
  );
  const picker = (
    tab: PickerTab,
    comp: string,
    onPlace: (t: PickerTab, c: string) => void,
    onFinding: (c: string, x: LibraryFindingItem) => void
  ) => {
    const comps = getAllLibraryComponentNames(lib).filter((c) => getTabFindings(lib, c, tab).length > 0);
    const ready = comp ? getTabFindings(lib, comp, tab) : [];
    return (
      <>
        {tabsRow(tab, (t) => onPlace(t, ''))}
        <div className="tl">
          {comps.map((c) => (
            <button
              key={c}
              type="button"
              className={TAB_CLASS[tab]}
              aria-pressed={c === comp}
              onClick={() => onPlace(tab, c)}
            >
              <CompIcon name={c} />
              <span>{c}</span>
            </button>
          ))}
        </div>
        {ready.length > 0 && (
          <div className={`nt ${TAB_CLASS[tab]}`}>
            {ready.map((x) => (
              <button key={x.title} type="button" title={x.title} onClick={() => onFinding(comp, x)}>
                {findingLabel(x)}
              </button>
            ))}
          </div>
        )}
      </>
    );
  };

  // ---------- Sidebar ----------
  const filterCount = [f.status, f.tab, f.floor, f.q].filter(Boolean).length;

  const sidebar = (
    <aside className={`sd${sheet === 'filters' ? ' op' : ''}`}>
      <NotesFilterPanel notes={notes} library={lib} value={f} onChange={filter} trashCount={trash.length ? trashCount : 0}>
      <div className="pz">
        <h2>حجم الصور</h2>
        <div className="sg">
          {SIZES.map(([s, l]) => (
            <button key={s} type="button" aria-pressed={size === s} onClick={() => setSize(s)}>
              {l}
            </button>
          ))}
        </div>
      </div>
      </NotesFilterPanel>
      <button type="button" className="go o-fd" onClick={() => setSheet('')}>
        {inTrash ? 'عرض المحذوفة' : `عرض ${nNotes(visible.length)}`}
      </button>
    </aside>
  );

  // ---------- Stream ----------
  const chips = filterChips(f);
  const groups = useMemo(() => sameTitleGroups(notes), [notes]);
  const allChecked = visible.length > 0 && visible.every((n) => notesSel.has(n.id));
  const firstTemp = visible.find((n) => isUnwritten(n) && getDefectPhotos(n).length > 0);
  const selByNote = useMemo(() => {
    const m = new Map<string, string[]>();
    photosSel.forEach((k) => {
      const [n, p] = splitKey(k);
      m.set(n, [...(m.get(n) || []), p]);
    });
    return m;
  }, [photosSel]);
  const onEdit = useCallback(
    (id: string, text: string | null) => {
      setEditing(null);
      const n = live.current.notes.find((x) => x.id === id);
      if (text && n && text !== n.title) {
        const cur = live.current;
        commit({ ...cur, notes: cur.notes.map((x) => (x.id === id ? applyTitle(x, text, lib) : x)) });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lib]
  );

  const trashEntry = (t: PhotoTrashEntry) => (
    <section key={t.note.id} className={`n ${TAB_CLASS[noteTab(t.note)]}`}>
      <div className="l">
        <b>{t.num}</b>
        <span className="t tx">{noteTitle(t.note)}</span>
        <small>{t.whole ? 'الملاحظة كاملة' : 'صور منها'}</small>
        <button type="button" data-restore={photoKey(t.note.id, '')}>
          <Undo2 className="i" aria-hidden="true" />
          {t.photos.length > 1 ? 'استرجاع الكل' : 'استرجاع'}
        </button>
      </div>
      <div className="g">
        {t.photos.map((p) => {
          const key = photoKey(TRASH + t.note.id, p.id);
          return (
            <div
              key={p.id}
              className={`ph${photosSel.has(key) ? ' on' : ''}`}
              style={{ '--h': `${px}px`, '--r': knownRatio(p) } as React.CSSProperties}
              data-p={key}
              tabIndex={0}
              role="button"
              aria-pressed={photosSel.has(key)}
              aria-label="صورة محذوفة"
            >
              <OfficeImage photo={p} workspaceId={workspace.id} reportId={report.id} />
              <span className="ck" data-sel={key} title="تحديد">
                <Check className="i" aria-hidden="true" />
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );

  // ---------- The notes as the report lays them out: same taps, selection, drag and panel ----------
  const preview = view === 'report' && !inTrash && (() => {
    const written = visible.filter((n) => !isUnwritten(n));
    const groups = new Map<string, DefectItem[]>();
    written.forEach((n) => {
      const k = noteComponent(n) || PICKER_TAB_META[noteTab(n)].label;
      groups.set(k, [...(groups.get(k) || []), n]);
    });
    const left = visible.length - written.length;
    return (
      <div className="pg">
        <div className="tp">
          <div>
            <h2>{report.title}</h2>
            <p>معاينة سريعة للملاحظات</p>
          </div>
          <p>
            {nNotes(written.length)}
            {left ? ` · باقي ${left} تحتاج كتابة` : ''}
          </p>
        </div>
        {[...groups.entries()].map(([g, list]) => (
          <React.Fragment key={g}>
            <h2 className={`sc ${TAB_CLASS[noteTab(list[0])]}`}>{g}</h2>
            {list.map((n) => (
              <article
                key={n.id}
                data-n={n.id}
                data-line={n.id}
                className={act === n.id || drop === n.id ? `a ${TAB_CLASS[noteTab(n)]}` : ''}
              >
                <div className="ah">
                  <input
                    type="checkbox"
                    checked={notesSel.has(n.id)}
                    data-check={n.id}
                    readOnly
                    aria-label={`تحديد الملاحظة ${nums.get(n.id)}`}
                  />
                  {editing === n.id ? (
                    <input
                      autoFocus
                      defaultValue={n.title}
                      aria-label="عنوان الملاحظة"
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') e.currentTarget.value = n.title;
                        if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
                        e.stopPropagation();
                      }}
                      onBlur={(e) => onEdit(n.id, e.currentTarget.value.trim())}
                    />
                  ) : (
                    <h3>
                      {nums.get(n.id)}. {n.title}
                    </h3>
                  )}
                  {n.approved && (
                    <span className="ok">
                      <Check className="i" aria-hidden="true" />
                      معتمدة
                    </span>
                  )}
                </div>
                <p>
                  الموقع: {defectLocationLabel(n)} · {getDefectFindingType(n)} · {getDefectActionType(n)}
                </p>
                {n.description && <p>{n.description}</p>}
                {n.recommendation && (
                  <p>
                    <b>التوصية:</b> {n.recommendation}
                  </p>
                )}
                {n.sbcCode && <p>المرجع: {n.sbcCode}</p>}
                <div className="g">
                  {getDefectPhotos(n).map((p) => (
                    <StreamPhoto
                      key={p.id || p.url}
                      photo={p}
                      noteId={n.id}
                      num={nums.get(n.id) || 0}
                      size={136}
                      on={photosSel.has(photoKey(n.id, p.id))}
                      shared=""
                      touch={touch}
                      workspaceId={workspace.id}
                      reportId={report.id}
                    />
                  ))}
                </div>
              </article>
            ))}
          </React.Fragment>
        ))}
      </div>
    );
  })();

  const main = (
    <main
      ref={stream}
      className={`st s${px}${view === 'report' ? ' rp' : ''}${photosSel.size ? ' sl' : ''}${f.status === 'approved' ? ' okd' : ''}`}
      onClick={onStreamClick}
      onDoubleClick={onStreamDouble}
      onPointerDown={onStreamDown}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onPointerMove={(e) => Math.abs(e.clientY - press.current.y) > 10 && cancelPress()}
      onScroll={cancelPress}
      onContextMenu={(e) => touch && (e.target as HTMLElement).closest('[data-p]') && e.preventDefault()}
    >
      {inTrash ? (
        <>
          <div className="fb">
            <b>المحذوفة</b>
            <span className="mu">{trashCount}</span>
            <button type="button" className="o-ff" onClick={() => setSheet('filters')}>
              <SlidersHorizontal className="i" aria-hidden="true" />
              تصفية
            </button>
          </div>
          {trash.map(trashEntry)}
        </>
      ) : (
        <>
          <div className="fb">
            <label>
              <input
                type="checkbox"
                checked={allChecked}
                aria-label="تحديد الكل"
                onChange={() => {
                  setPhotosSel(new Set());
                  setNotesSel((s) => {
                    const n = new Set(s);
                    visible.forEach((x) => (allChecked ? n.delete(x.id) : n.add(x.id)));
                    return n;
                  });
                }}
              />
              <span>تحديد الكل</span>
            </label>
            <span className="mu">
              {nNotes(visible.length)}
              <span> · {nPhotos(visible.reduce((a, n) => a + getDefectPhotos(n).length, 0))}</span>
            </span>
            {chips.map(([l, p]) => (
              <button key={l} type="button" className="c" onClick={() => filter(p)}>
                {l}
                <X className="i" aria-hidden="true" />
              </button>
            ))}
            {groups.length > 0 && (
              <button type="button" className="dq" onClick={() => setDups(true)}>
                <Merge className="i" aria-hidden="true" />
                متكررة ({groups.length})
              </button>
            )}
            {firstTemp && (
              <button type="button" className="go" onClick={() => look(firstTemp.id, undefined, { write: true })}>
                <PencilLine className="i" aria-hidden="true" />
                بدء الكتابة
              </button>
            )}
            <button type="button" className="o-ff" onClick={() => setSheet('filters')}>
              <SlidersHorizontal className="i" aria-hidden="true" />
              تصفية{filterCount ? ` (${filterCount})` : ''}
            </button>
          </div>
          {view === 'report' ? preview : visible.map((n) => {
            const badge: Record<string, string> = {};
            getDefectPhotos(n).forEach((p) => {
              const at = sharedBadges.get(p.id) || [];
              if (at.length > 1) badge[p.id] = `في ${at.join(' و ')}`;
            });
            return (
              <NoteRow
                key={n.id}
                note={n}
                num={nums.get(n.id) || 0}
                size={px}
                folded={isFolded(n)}
                active={act === n.id || drop === n.id}
                checked={notesSel.has(n.id)}
                selected={(selByNote.get(n.id) || []).join('\n')}
                shared={Object.keys(badge).length ? JSON.stringify(badge) : ''}
                touch={touch}
                editing={editing === n.id}
                onEdit={onEdit}
              />
            );
          })}
          {visible.length === 0 && (
            <div className="mt">
              <CircleCheck className="i" aria-hidden="true" />
              <h2>
                {notes.length === 0
                  ? 'لا توجد ملاحظات في هذا التقرير'
                  : f.status === 'write'
                  ? 'لا توجد ملاحظات تحتاج كتابة'
                  : 'لا توجد ملاحظات مطابقة للتصفية'}
              </h2>
            </div>
          )}
        </>
      )}
    </main>
  );

  // ---------- The note's fields, beside the photos and beside the opened photo ----------
  /** One line that searches the notes and the library, or takes free text. */
  const chooser = (label: string) => (
    <input
      ref={writeInput}
      className="o-wi"
      value={wText}
      autoComplete="off"
      enterKeyHint="done"
      placeholder={label}
      aria-label={label}
      onChange={(e) => {
        setWText(e.target.value);
        if (w && w.hi !== -1) setW({ ...w, hi: -1 });
      }}
    />
  );
  const matches = w && wText.trim() && (
    <div className="su">
      {suggestions.map((s, i) => (
        <button key={`${s.label}${s.hint}`} type="button" aria-selected={i === w.hi} onClick={() => put(s)}>
          <span>{s.label}</span>
          <small>{s.hint}</small>
        </button>
      ))}
      <button type="button" className="da" style={{ justifyContent: 'center' }} onClick={() => put({ text: wText })}>
        حفظ «{wText.trim()}»
      </button>
    </div>
  );
  const noteForm = (n: DefectItem) => {
    const open = Boolean(w) && isUnwritten(n); // choosing the title is the job here: nothing folded
    return (
      <>
        {open ? (
          chooser('ابحث أو اكتب العنوان')
        ) : (
          <TitleField
            id={n.id}
            className="o-pf"
            placeholder={noteTitle(n)}
            value={isUnwritten(n) ? '' : n.title}
            suggest={(text) => suggestTitles(notes, lib, text, n)}
            onText={(v) => editNote(n.id, (x) => applyTitle(x, v, lib))}
            onHit={(h) => takeTitle(n, h)}
          />
        )}
        {open && matches}
        <div>
          <div className="la">
            <Sparkles className="i" aria-hidden="true" />
            <span>الذكاء</span>
            <button type="button" title="صيغة ثابتة تُعطى للذكاء مرة واحدة" onClick={copyFormat}>
              <Copy className="i" aria-hidden="true" />
              نسخ الصيغة
            </button>
          </div>
          <textarea
            className="o-px"
            rows={2}
            value={ai}
            aria-label="رد الذكاء"
            placeholder="الصق الرد هنا"
            onChange={(e) => pasteAi(e.target.value)}
            onPaste={(e) => {
              const text = e.clipboardData.getData('text');
              if (text && !applyAiReply(n, text, lib)) say('لا يحتوي الرد على وصف أو توصية');
            }}
          />
        </div>
        <div className={TAB_CLASS[noteTab(n)]}>
          {!open && (
            <button type="button" className="ca" aria-expanded={placing} onClick={() => setPlacing((v) => !v)}>
              <CompIcon name={noteComponent(n)} />
              {PICKER_TAB_META[noteTab(n)].label} · {noteComponent(n) || 'بدون بند'}
              <ChevronDown className="i" aria-hidden="true" />
            </button>
          )}
          {(placing || open) && (
            <div style={{ marginTop: open ? 0 : 10 }}>
              {picker(
                noteTab(n),
                noteComponent(n),
                (t, c) => {
                  if (t !== 'أخرى' || c) editNote(n.id, (x) => applyPlacement(x, t, c, lib));
                  else {
                    // «أخرى» is only a picker tab: open its first item, a note always keeps a real section
                    const first = getAllLibraryComponentNames(lib).find((x) => getTabFindings(lib, x, t).length > 0);
                    if (first) editNote(n.id, (x) => applyPlacement(x, t, first, lib));
                  }
                },
                (c, x) => {
                  setWText('');
                  editNote(n.id, (d) => applyFinding(d, c, x));
                  if (open) panel.current?.scrollTo({ top: 0 });
                  setPlacing(false);
                }
              )}
            </div>
          )}
        </div>
        <div className="sv" role="group" aria-label="نوع الملاحظة">
          {FINDING_TYPES.map((v: FindingType) => (
            <button
              key={v}
              type="button"
              aria-pressed={getDefectFindingType(n) === v}
              style={{ '--q': 'var(--g)' } as React.CSSProperties}
              onClick={() => editNote(n.id, (x) => ({ ...x, findingType: v }))}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="sv" role="group" aria-label="نوع الإجراء">
          {ACTION_TYPES.map((v: ActionType) => (
            <button
              key={v}
              type="button"
              aria-pressed={getDefectActionType(n) === v}
              style={{ '--q': ACTION_COLOR[v] } as React.CSSProperties}
              onClick={() =>
                editNote(n.id, (x) => ({ ...x, actionType: v, severity: actionTypeToLegacySeverity(v) }))
              }
            >
              {v}
            </button>
          ))}
        </div>
        <label>
          الوصف
          <NoteField
            id={n.id}
            className="o-pd"
            rows={3}
            label="الوصف"
            value={n.description || ''}
            onSave={(v) => editNote(n.id, (x) => ({ ...x, description: v.slice(0, 2000) }))}
          />
        </label>
        <label>
          التوصية
          <NoteField
            id={n.id}
            className="o-pr2"
            rows={3}
            label="التوصية"
            value={n.recommendation || ''}
            onSave={(v) => editNote(n.id, (x) => ({ ...x, recommendation: v.slice(0, 1500) }))}
          />
        </label>
        <details key={n.id} open={Boolean(n.sbcCode)}>
          <summary>المرجع من كود البناء</summary>
          <NoteField
            id={n.id}
            className="o-pc"
            rows={1}
            label="المرجع"
            value={n.sbcCode || ''}
            onSave={(v) => editNote(n.id, (x) => ({ ...x, sbcCode: v.slice(0, 60) }))}
          />
        </details>
      </>
    );
  };

  // ---------- Note details ----------
  const details = w ? null : drag ? (
    <div className="pb">
      <h2>{nPhotos(new Set(drag.map((k) => splitKey(k)[1])).size)}، أفلتها على الملاحظة المطلوبة</h2>
      <div className="dl2">
        <div data-dn="new" className={`nw${drop === 'new' ? ' dz' : ''}`}>
          ملاحظة جديدة
        </div>
        {notes.map((n) => (
          <div key={n.id} data-dn={n.id} className={`${TAB_CLASS[noteTab(n)]}${drop === n.id ? ' dz' : ''}`}>
            <b>{nums.get(n.id)}</b>
            {noteTitle(n)}
            <small className="mu">{defectLocationLabel(n)}</small>
          </div>
        ))}
      </div>
    </div>
  ) : !active ? (
    <div className="pb">
      <div className="mt">
        <FileText className="i" aria-hidden="true" />
        <p className="mu">اختر ملاحظة لعرض تفاصيلها</p>
      </div>
    </div>
  ) : (
    <>
      <div className="pb" ref={panel}>
        <div className="ph1">
          <div>
            <h2>ملاحظة {nums.get(active.id)}</h2>
            <span className="mu">
              {defectLocationLabel(active)} · {nPhotos(getDefectPhotos(active).length)}
            </span>
          </div>
          {active.voiceNote && (
            <span className="vo">
              <VoiceNotePlayer workspaceId={workspace.id} reportId={report.id} voiceNote={active.voiceNote} />
            </span>
          )}
          <button type="button" className="ib cl" aria-label="إغلاق" onClick={() => setSheet('')}>
            <X className="i" aria-hidden="true" />
          </button>
        </div>
        {noteForm(active)}
      </div>
      <div className="pf">
        <button type="button" className={active.approved ? '' : 'go'} onClick={() => approve(active.id)}>
          {active.approved ? (
            'إلغاء الاعتماد'
          ) : (
            <>
              <Check className="i" aria-hidden="true" />
              اعتماد والتالي
            </>
          )}
        </button>
      </div>
    </>
  );

  // ---------- Selection bar ----------
  /** Selected notes that are all approved can only go back to waiting. */
  const allApproved = notesSel.size > 0 && notes.every((n) => !notesSel.has(n.id) || n.approved);
  const bar = !w && !drag && !quiet && (photosSel.size > 0 || notesSel.size > 0) && (
    <div className="bar">
      {photosSel.size > 0 ? (
        <>
          <b>{nPhotos(photosSel.size)}</b>
          {inTrash && (
            <button type="button" className="go" onClick={() => restore([...photosSel])}>
              <Undo2 className="i" aria-hidden="true" />
              استرجاع
            </button>
          )}
          <button
            type="button"
            className={inTrash ? '' : 'go'}
            onClick={() => setPick({ keys: [...photosSel], copy: false, q: '' })}
          >
            <FolderInput className="i" aria-hidden="true" />
            نقل
          </button>
          {photosSel.size === 1 && (
            <button type="button" onClick={() => copyPhoto(photoToCopy())}>
              <Copy className="i" aria-hidden="true" />
              نسخ
            </button>
          )}
          {!inTrash && (
            <button type="button" className="d" onClick={() => deletePhotos()}>
              <Trash2 className="i" aria-hidden="true" />
              حذف
            </button>
          )}
        </>
      ) : (
        <>
          <b>{nNotes(notesSel.size)}</b>
          {notesSel.size > 1 && (
            <button type="button" className="go" onClick={() => openMerge()}>
              <Merge className="i" aria-hidden="true" />
              دمج
            </button>
          )}
          {allApproved ? (
            <button
              type="button"
              onClick={() => {
                const cur = live.current;
                const ids = new Set(notesSel);
                commit({
                  ...cur,
                  notes: cur.notes.map((n) => (ids.has(n.id) && n.approved ? { ...n, approved: false, approvedAt: '' } : n)),
                });
                setNotesSel(new Set());
                say(`تم إلغاء اعتماد ${nNotes(ids.size)}`, true);
              }}
            >
              <Undo2 className="i" aria-hidden="true" />
              إلغاء الاعتماد
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                const cur = live.current;
                const ok = cur.notes.filter((n) => notesSel.has(n.id) && !isUnwritten(n));
                const skipped = notesSel.size - ok.length;
                const at = new Date().toISOString();
                commit({
                  ...cur,
                  notes: cur.notes.map((n) => (ok.includes(n) && !n.approved ? { ...n, approved: true, approvedAt: at } : n)),
                });
                setNotesSel(new Set());
                say(`تم اعتماد ${ok.length}${skipped ? `، و${skipped} تحتاج كتابة أولاً` : ''}`, ok.length > 0);
              }}
            >
              <Check className="i" aria-hidden="true" />
              اعتماد
            </button>
          )}
          {noteCommands.map(({ label, icon: Icon, run }) => (
            <button key={label} type="button" onClick={run}>
              <Icon className="i" aria-hidden="true" />
              {label}
            </button>
          ))}
          <button
            type="button"
            className="d"
            onClick={() => {
              const ids = [...notesSel];
              commit(removeNotes(live.current, ids));
              setNotesSel(new Set());
              say(`تم حذف ${nNotes(ids.length)}`, true);
            }}
          >
            <Trash2 className="i" aria-hidden="true" />
            حذف
          </button>
        </>
      )}
      <button
        type="button"
        aria-label="إلغاء التحديد"
        onClick={() => {
          setPhotosSel(new Set());
          setNotesSel(new Set());
        }}
      >
        <X className="i" aria-hidden="true" />
      </button>
    </div>
  );

  // ---------- The opened photo, with its note beside it ----------
  let viewer: React.ReactNode = null;
  if (w && wPhoto && (wNote || wTrash)) {
    const src = wNote || wTrash!.note;
    const place = photoLocation(src, wPhoto);
    const toPrev = noteAcross(-1);
    const toNext = noteAcross(1);
    const wKey = photoKey(w.noteId, w.photoId);
    const wOn = photosSel.has(wKey);
    const also = notes.filter((n) => n.id !== w.noteId && getDefectPhotos(n).some((p) => p.id === w.photoId));
    const left = w.write ? notes.filter(isUnwritten).length : 0;
    const home = wTrash ? trashHome(state, wTrash.note.id) : undefined;
    viewer = (
      <div className={`o-wr${up ? ' up' : ''}`}>
        <div className="im">
          <OfficeZoom id={w.photoId} onClose={closeView} onStep={step}>
            <OfficeImage
              key={w.photoId}
              photo={wPhoto}
              workspaceId={workspace.id}
              reportId={report.id}
              eager
              onRatio={setWRatio}
            />
            {src.annotations?.length && wPhotos[0]?.id === wPhoto.id && !wTrash ? (
              // The same fit as the picture under it
              <svg className="mk" viewBox={`0 0 ${1000 * wRatio} 1000`}>
                <svg width={1000 * wRatio} height={1000} viewBox="0 0 1000 1000" preserveAspectRatio="none">
                  <PhotoMarks annotations={src.annotations} />
                </svg>
              </svg>
            ) : null}
          </OfficeZoom>
          <span>{formatLocationLabel(place.floor, place.room)}</span>
          {cross?.id === w.noteId && wNote && (
            <div key={cross.at} className={`cr ${TAB_CLASS[noteTab(wNote)]}`} role="status">
              <small>تم الانتقال إلى ملاحظة أخرى</small>
              <b>
                {nums.get(w.noteId)}. {noteTitle(wNote)}
              </b>
            </div>
          )}
          <button type="button" className="q" aria-label="إغلاق" onClick={closeView}>
            <X className="i" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`p${toPrev ? ` to ${TAB_CLASS[noteTab(toPrev)]}` : ''}`}
            aria-label={toPrev ? `إلى ملاحظة ${nums.get(toPrev.id)}` : 'الصورة السابقة'}
            onClick={() => step(-1)}
          >
            <ChevronRight className="i" aria-hidden="true" />
            {toPrev && <small>ملاحظة {nums.get(toPrev.id)}</small>}
          </button>
          <button
            type="button"
            className={`x${toNext ? ` to ${TAB_CLASS[noteTab(toNext)]}` : ''}`}
            aria-label={toNext ? `إلى ملاحظة ${nums.get(toNext.id)}` : 'الصورة التالية'}
            onClick={() => step(1)}
          >
            <ChevronLeft className="i" aria-hidden="true" />
            {toNext && <small>ملاحظة {nums.get(toNext.id)}</small>}
          </button>
          <button
            type="button"
            className={`se${wOn ? ' on' : ''}`}
            aria-pressed={wOn}
            onClick={() => togglePhoto(wKey)}
          >
            <Check className="i" aria-hidden="true" />
            {wOn ? 'محددة' : 'تحديد'}
          </button>
          <div className="ia">
            {photosSel.size > 0 ? (
              <>
                <b>{nPhotos(photosSel.size)}</b>
                {wTrash ? (
                  <button
                    type="button"
                    className="go"
                    onClick={() => {
                      const was = here();
                      restore([...photosSel]);
                      openAfter(was, false);
                    }}
                  >
                    <Undo2 className="i" aria-hidden="true" />
                    استرجاع
                  </button>
                ) : null}
                <button type="button" className={wTrash ? '' : 'go'} onClick={() => setPick({ keys: [...photosSel], copy: false, q: '' })}>
                  <FolderInput className="i" aria-hidden="true" />
                  نقل
                </button>
                {!wTrash && (
                  <button type="button" className="d" onClick={() => deletePhotos()}>
                    <Trash2 className="i" aria-hidden="true" />
                    حذف
                  </button>
                )}
                <button type="button" onClick={() => setPhotosSel(new Set())}>
                  <X className="i" aria-hidden="true" />
                  إلغاء التحديد
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => copyPhoto(wPhoto)}>
                  <Copy className="i" aria-hidden="true" />
                  نسخ
                </button>
                <button
                  type="button"
                  onClick={() => setPick({ keys: [photoKey(w.noteId, w.photoId)], copy: false, q: '' })}
                >
                  <FolderInput className="i" aria-hidden="true" />
                  نقل
                </button>
                {!wTrash && (
                  <>
                    {wNote && !isUnwritten(wNote) && (
                      <button type="button" onClick={() => newNote([photoKey(w.noteId, w.photoId)], true)}>
                        <Plus className="i" aria-hidden="true" />
                        ملاحظة أخرى
                      </button>
                    )}
                    {wNote &&
                      photoCommands
                        .filter((c) => !c.hidden?.(wNote, wPhoto))
                        .map(({ label, icon: Icon, run, closes }) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => {
                              if (closes) closeView();
                              run(wNote, wPhoto);
                            }}
                          >
                            <Icon className="i" aria-hidden="true" />
                            {label}
                          </button>
                        ))}
                    <button type="button" className="d" onClick={deleteOpen}>
                      <Trash2 className="i" aria-hidden="true" />
                      حذف
                    </button>
                  </>
                )}
                <button type="button" disabled={!historySize} onClick={() => undoLast()}>
                  <Undo2 className="i" aria-hidden="true" />
                  تراجع
                </button>
              </>
            )}
          </div>
        </div>
        <div
          className={`wp${lit ? ' lit' : ''}`}
          onFocusCapture={(e) => isPhone() && /INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName) && setUp(true)}
        >
          <button
            type="button"
            className="hd"
            aria-label={up ? 'تكبير الصورة' : 'رفع لوحة الملاحظة'}
            onPointerDown={(e) => {
              pull.current = e.clientY;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerUp={(e) => {
              const d = e.clientY - (pull.current ?? e.clientY);
              pull.current = null;
              setUp(Math.abs(d) < 12 ? !up : d < 0);
            }}
          >
            <i />
          </button>
          <div className="pb" ref={panel}>
            <div className="ph1">
              <div>
                <h2>{wTrash ? 'صورة محذوفة' : `ملاحظة ${nums.get(w.noteId)}`}</h2>
                <span className="mu">
                  {wTrash
                    ? `كانت في ${wTrash.num}. ${noteTitle(wTrash.note)}`
                    : `${wPhotos.length > 1 ? `صورة ${wPhotos.indexOf(wPhoto) + 1} من ${wPhotos.length}` : 'صورة واحدة'}${
                        left ? ` · باقي ${left} تحتاج كتابة` : wNote?.approved ? ' · معتمدة' : ''
                      }`}
                </span>
              </div>
              {src.voiceNote && (
                <span className="vo">
                  <VoiceNotePlayer workspaceId={workspace.id} reportId={report.id} voiceNote={src.voiceNote} />
                </span>
              )}
            </div>
            {wPhotos.length > 1 && (
              <div className="fl">
                {wPhotos.map((p) => (
                  <div
                    key={p.id}
                    className={`ph${p.id === w.photoId ? ' cur' : ''}${photosSel.has(photoKey(w.noteId, p.id)) ? ' on' : ''}`}
                    style={{ '--r': 0.75 } as React.CSSProperties}
                    role="button"
                    tabIndex={-1}
                    aria-label="عرض الصورة"
                    onClick={() => look(w.noteId, p.id, { one: w.one, fresh: w.fresh, back: w.back })}
                  >
                    <OfficeImage photo={p} workspaceId={workspace.id} reportId={report.id} eager />
                  </div>
                ))}
              </div>
            )}
            {also.map((n) => (
              <button
                key={n.id}
                type="button"
                className={`on1 ${TAB_CLASS[noteTab(n)]}`}
                onClick={() => {
                  leave();
                  if (byId(n.id)) look(n.id, w.photoId);
                }}
              >
                <small>موجودة أيضاً في</small>
                <b>{nums.get(n.id)}</b>
                <span>{noteTitle(n)}</span>
              </button>
            ))}
            {!wTrash && wPhotos.length > 1 && (
              <div className="sg" role="group" aria-label="التعديل على">
                <button type="button" aria-pressed={!w.one} onClick={() => setW({ ...w, one: false })}>
                  كل الصور ({wPhotos.length})
                </button>
                <button
                  type="button"
                  aria-pressed={w.one}
                  onClick={() => {
                    (document.activeElement as HTMLElement | null)?.blur?.();
                    setW({ ...w, one: true });
                  }}
                >
                  هذه الصورة فقط
                </button>
              </div>
            )}
            {w.one ? (
              <>
                {chooser('ابحث أو اكتب ملاحظة هذه الصورة')}
                {matches || (
                  <div>
                    {picker(
                      w.tab,
                      w.comp,
                      (t, c) => setW({ ...w, tab: t, comp: c, picked: true }),
                      (c, x) => put({ finding: x, component: c })
                    )}
                  </div>
                )}
              </>
            ) : (
              wNote && noteForm(wNote)
            )}
          </div>
          <div className="pf">
            {wTrash ? (
              <button type="button" className="go" onClick={restoreOpen}>
                <Undo2 className="i" aria-hidden="true" />
                {home ? `استرجاع إلى ${numOf(home.id)}` : 'استرجاع لملاحظتها'}
              </button>
            ) : wNote && !w.one && !isUnwritten(wNote) && !wNote.approved ? (
              <button type="button" className="go" onClick={() => approve(w.noteId)}>
                <Check className="i" aria-hidden="true" />
                اعتماد والتالي
              </button>
            ) : (
              <>
                <button type="button" className="go" onClick={advance}>
                  التالية
                </button>
                {wNote?.approved && (
                  <button type="button" onClick={() => approve(w.noteId)}>
                    إلغاء الاعتماد
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ---------- Dialogs ----------
  const pickDialog = pick && (
    <div className="back" onClick={(e) => e.target === e.currentTarget && setPick(null)}>
      <div className="dlg o-pk" role="dialog" aria-modal="true">
        <h2>نقل {nPhotos(new Set(pick.keys.map((k) => splitKey(k)[1])).size)} إلى</h2>
        <input
          type="search"
          autoFocus={!touch}
          value={pick.q}
          placeholder="رقم الملاحظة أو عنوانها"
          aria-label="بحث"
          onChange={(e) => setPick({ ...pick, q: e.target.value })}
        />
        {!pick.keys.some(isTrashKey) && (
          <label className="cp">
            <input type="checkbox" checked={pick.copy} onChange={(e) => setPick({ ...pick, copy: e.target.checked })} />
            إبقاء نسخة في الملاحظة الحالية
          </label>
        )}
        <div className="pl">
          <button type="button" className="da nw" onClick={() => moveTo('new', pick.keys, pick.copy)}>
            <Plus className="i" aria-hidden="true" />
            ملاحظة جديدة
          </button>
          {notes
            .filter((n) => {
              const q = normalizeArabicSearch(pick.q);
              if (pick.keys.every((k) => splitKey(k)[0] === n.id)) return false; // already there
              return !q || String(nums.get(n.id)) === q || normalizeArabicSearch(`${noteTitle(n)} ${noteComponent(n)}`).includes(q);
            })
            .map((n) => (
              <button
                key={n.id}
                type="button"
                className={TAB_CLASS[noteTab(n)]}
                onClick={() => moveTo(n.id, pick.keys, pick.copy)}
              >
                <b>{nums.get(n.id)}</b>
                <span className="pt">
                  {noteTitle(n)}
                  <small className="mu">{defectLocationLabel(n)}</small>
                </span>
                {getDefectPhotos(n)[0] && (
                  <span className="ph pi">
                    <OfficeImage photo={getDefectPhotos(n)[0]} workspaceId={workspace.id} reportId={report.id} />
                  </span>
                )}
              </button>
            ))}
          {pick.q.trim() && (
            <>
              {suggestTitles([], lib, pick.q).map((h) => (
                <button
                  key={`${h.component}${h.label}`}
                  type="button"
                  onClick={() => sendNamed(pick.keys, pick.copy, (x) => applyFinding(x, h.component || '', h.finding!))}
                >
                  <Plus className="i" aria-hidden="true" />
                  <span className="pt">
                    {h.label}
                    <small className="mu">ملاحظة جديدة من {h.hint}</small>
                  </span>
                </button>
              ))}
              <button type="button" onClick={() => sendNamed(pick.keys, pick.copy, (x) => applyTitle({ ...x, component: '' }, pick.q, lib))}>
                <Plus className="i" aria-hidden="true" />
                <span className="pt">
                  {pick.q.trim()}
                  <small className="mu">ملاحظة جديدة بهذا العنوان</small>
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  const dupDialog = dups && !mg && groups.length > 0 && (
    <div className="back" onClick={(e) => e.target === e.currentTarget && setDups(false)}>
      <div className="dlg o-pk" role="dialog" aria-modal="true">
        <h2>ملاحظات متكررة الاسم</h2>
        <p className="mu">كل موقع سُجّل ملاحظة مستقلة. بعد الدمج تصبح ملاحظة واحدة تضم الصور والمواقع كلها.</p>
        <div className="pl">
          {groups.map((g) => (
            <div key={g[0].id} className={`dr1 ${TAB_CLASS[noteTab(g[0])]}`}>
              <b>{g.length}</b>
              <span className="pt">
                {noteTitle(g[0])}
                <small className="mu">{[...new Set(g.map(defectLocationLabel))].join('، ')}</small>
              </span>
              <button type="button" onClick={() => openGroup(g.map((n) => n.id))}>
                دمج
              </button>
            </div>
          ))}
        </div>
        <div className="dr2">
          <button type="button" onClick={() => setDups(false)}>
            إغلاق
          </button>
          <button type="button" className="go" onClick={() => openQueue(groups.map((g) => g.map((n) => n.id)))}>
            <Merge className="i" aria-hidden="true" />
            دمج الكل ({groups.length})
          </button>
        </div>
      </div>
    </div>
  );

  const mergeList = mg ? mg.ids.map((id) => notes.find((n) => n.id === id)).filter((n): n is DefectItem => Boolean(n)) : [];
  const scope = mergeScope(mergeList, mg?.main || '', mg?.out || []);
  const mergePhotos = mergeList.flatMap((note) => getDefectPhotos(note).map((photo) => ({ note, photo })));
  const mergeKept = mergeList.filter((n) => scope.ids.includes(n.id));
  const mergePlaces: DefectLocation[] = uniqueLocations(
    mergeKept.flatMap((n) =>
      getDefectPhotos(n).length
        ? getDefectPhotos(n)
            .filter((p) => !mg?.out.includes(p.id))
            .map((p) => photoLocation(n, p))
        : defectLocations(n)
    )
  );
  const toggleOut = (id: string) =>
    setMg((m) => m && { ...m, out: m.out.includes(id) ? m.out.filter((x) => x !== id) : [...m.out, id] });
  const mergePhotoViewer = mg && mgPhoto !== null && mergePhotos[mgPhoto] && (
    <PhotoLightboxModal
      photos={mergePhotos.map(({ note, photo }) => ({
        id: photo.id,
        url: photo.url,
        annotations: getDefectPhotos(note)[0].id === photo.id ? note.annotations : undefined,
        caption: `${nums.get(note.id)}. ${noteTitle(note)} · ${photoLocationLabel(note, photo)}`,
      }))}
      initialIndex={mgPhoto}
      workspaceId={workspace.id}
      reportId={report.id}
      onClose={() => setMgPhoto(null)}
      renderAction={(i) => {
        const id = mergePhotos[i]?.photo.id;
        const off = mg.out.includes(id);
        return (
          <button
            type="button"
            onClick={() => toggleOut(id)}
            className={`min-h-[44px] px-4 rounded-xl text-sm font-semibold ${off ? 'bg-white text-[#0F5C4D]' : 'bg-[#DC2626] text-white'}`}
          >
            {off ? 'إعادة إلى الدمج' : 'استبعاد من الدمج'}
          </button>
        );
      }}
    />
  );
  const mergeDialog = mg && mergeList.length > 1 && (
    <div className="back">
      <div className="dlg o-ad" role="dialog" aria-modal="true">
        <div className="mw">
          <div>
            <h2>
              دمج {nNotes(mergeList.length)}
              {queue && queue.of > 1 && (
                <small className="mu"> · {queue.of - queue.ids.length + 1} من {queue.of}</small>
              )}
            </h2>
            <b>اختر الرئيسية</b>
            <div className="ml">
              {mergeList.map((n) => {
                const photos = getDefectPhotos(n);
                const left = photos.filter((p) => !mg.out.includes(p.id)).length;
                const stays = !scope.ids.includes(n.id);
                return (
                  <div key={n.id} className="mc" data-main={scope.main === n.id || undefined}>
                    <button type="button" aria-pressed={scope.main === n.id} disabled={stays} onClick={() => openMerge(n.id)}>
                      <b>
                        {nums.get(n.id)}. {noteTitle(n)}
                      </b>
                      <small>
                        {defectLocationLabel(n)} · {stays ? 'لن تُدمج وتبقى كما هي' : nPhotos(left)}
                      </small>
                    </button>
                    <div className="g">
                      {photos.map((p) => {
                        const off = mg.out.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={off ? 'off' : undefined}
                            aria-label={off ? 'فتح الصورة المستبعدة' : 'فتح الصورة'}
                            onClick={() => setMgPhoto(mergePhotos.findIndex((x) => x.photo.id === p.id))}
                          >
                            <OfficeImage photo={p} workspaceId={workspace.id} reportId={report.id} />
                            {off && <span>مستبعدة</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div>
            <b style={{ marginTop: 3 }}>الملاحظة النهائية</b>
            <label>
              العنوان
              <textarea className="o-mf" rows={1} value={mg.title} onChange={(e) => setMg({ ...mg, title: e.target.value })} />
            </label>
            <div className="th">
              <label>
                البند
                <select value={mg.component} onChange={(e) => setMg({ ...mg, component: e.target.value })}>
                  <option value="">بدون بند</option>
                  {[...new Set([mg.component, ...getAllLibraryComponentNames(lib)])].filter(Boolean).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                نوع الملاحظة
                <select value={mg.findingType} onChange={(e) => setMg({ ...mg, findingType: e.target.value as FindingType })}>
                  {FINDING_TYPES.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                نوع الإجراء
                <select value={mg.actionType} onChange={(e) => setMg({ ...mg, actionType: e.target.value as ActionType })}>
                  {ACTION_TYPES.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              الوصف
              <textarea className="o-md" rows={3} value={mg.description} onChange={(e) => setMg({ ...mg, description: e.target.value })} />
            </label>
            <label>
              التوصية
              <textarea className="o-mr" rows={3} value={mg.recommendation} onChange={(e) => setMg({ ...mg, recommendation: e.target.value })} />
            </label>
            <b>الموقع في التقرير</b>
            <div className="k lc">
              {mergePlaces.map((l) => {
                const off = mg.hidden.some((h) => locationKey(h) === locationKey(l));
                return (
                  <button
                    key={locationKey(l)}
                    type="button"
                    aria-pressed={!off}
                    onClick={() =>
                      setMg({
                        ...mg,
                        hidden: off
                          ? mg.hidden.filter((h) => locationKey(h) !== locationKey(l))
                          : mergePlaces.length - mg.hidden.length > 1
                          ? [...mg.hidden, l]
                          : mg.hidden,
                      })
                    }
                  >
                    {formatLocationLabel(l.floor, l.room)}
                  </button>
                );
              })}
            </div>
            <span className="mu">
              {scope.ids.length < 2
                ? 'لم يبقَ ما يُدمج. أعد إحدى الصور المستبعدة.'
                : `الصور بعد الدمج: ${nPhotos(
                    new Set(mergeKept.flatMap((n) => getDefectPhotos(n).map((p) => p.id)).filter((id) => !mg.out.includes(id))).size
                  )}`}
              {mergeKept.some((n) => getDefectPhotos(n).some((p) => mg.out.includes(p.id))) &&
                ' · تُنقل الصور المستبعدة إلى ملاحظة جديدة غير مكتوبة في موقعها'}
            </span>
          </div>
        </div>
        <div className="rw">
          <button type="button" onClick={closeMerge}>
            {dups ? 'رجوع إلى القائمة' : 'إلغاء'}
          </button>
          {queue && queue.ids.length > 1 && (
            <>
              <button type="button" onClick={() => openQueue(queue.ids.slice(1), queue.of)}>
                تخطي
              </button>
              <button type="button" onClick={mergeRest}>
                دمج الباقي مباشرة ({queue.ids.length})
              </button>
            </>
          )}
          <button type="button" className="go" disabled={!mg.title.trim() || scope.ids.length < 2} onClick={() => saveMerge(false)}>
            حفظ
          </button>
          <button type="button" disabled={!mg.title.trim() || scope.ids.length < 2} onClick={() => saveMerge(true)}>
            <Check className="i" aria-hidden="true" />
            حفظ واعتماد
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(
    <>
    <div
      className={`office${solo ? ' solo' : ''}${drag ? ' dr' : ''}${sheet ? ' op1' : ''}`}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {!solo && (
        <>
          <header>
            <button type="button" className="rt" onClick={onClose} aria-label="رجوع">
              <ArrowRight className="i" aria-hidden="true" />
            </button>
            <div className="me">
              <svg viewBox="0 0 512 512" aria-hidden="true">
                <rect width="512" height="512" rx="112" fill="#0F5C4D" />
                <path d="M168 336V176h44l44 86 44-86h44v160h-34V238l-38 72h-32l-38-72v98h-34z" fill="#fff" />
                <circle cx="348" cy="148" r="16" fill="#D1FAE5" />
              </svg>
              <div>
                <h1>{report.title}</h1>
                <small>
                  {saving ? 'جاري الحفظ' : 'محفوظ'} · {nNotes(notes.length)} · معتمدة {approvedCount}
                </small>
              </div>
            </div>
            {view === 'photos' && (
              <div className="sg o-sz" role="group" aria-label="حجم الصور">
                {SIZES.map(([s, l]) => (
                  <button key={s} type="button" aria-pressed={size === s} onClick={() => setSize(s)}>
                    {l}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className="o-un"
              aria-label="تراجع"
              disabled={!historySize}
              style={{ opacity: historySize ? 1 : 0.4 }}
              onClick={() => undoLast()}
            >
              <Undo2 className="i" aria-hidden="true" />
              <span>تراجع</span>
            </button>
            <div className="sg o-vw">
              <button type="button" aria-label="الصور" aria-pressed={view === 'photos'} onClick={() => setView('photos')}>
                <Images className="i" aria-hidden="true" />
                <span>الصور</span>
              </button>
              <button type="button" aria-label="التقرير" aria-pressed={view === 'report'} onClick={() => setView('report')}>
                <FileText className="i" aria-hidden="true" />
                <span>التقرير</span>
              </button>
            </div>
            {view === 'report' && onOpenPublish && (
              <button type="button" className="go" onClick={onOpenPublish}>
                <Send className="i" aria-hidden="true" />
                فحص الجاهزية والإصدار
              </button>
            )}
          </header>
          <div className="o-pr">
            <i style={{ width: `${(100 * approvedCount) / (notes.length || 1)}%` }} />
          </div>
          <div className="o-app">
            {sidebar}
            {main}
            <aside className={`pn${sheet === 'note' ? ' op' : ''}${lit ? ' lit' : ''}`}>{details}</aside>
            <div className="o-bk" onClick={() => setSheet('')} />
          </div>
        </>
      )}
      {solo && drag && <aside className="pn">{details}</aside>}
      {bar}
      {viewer}
      {pickDialog}
      {mergeDialog}
      {dupDialog}
      {toast && (
        <div key={toast.at} className={`o-tst${w ? ' in' : ''}`} role="status">
          <span>{toast.text}</span>
          {toast.undo && historySize > 0 && (
            <button type="button" onClick={() => undoLast()}>
              تراجع
            </button>
          )}
        </div>
      )}
    </div>
    {mergePhotoViewer}
    </>,
    document.body
  );
};
