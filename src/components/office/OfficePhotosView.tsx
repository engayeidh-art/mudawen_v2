import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Building,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Copy,
  FileText,
  FolderInput,
  Images,
  Layers,
  Maximize2,
  Merge,
  PencilLine,
  Plus,
  Search,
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
  aiFormatText,
  applyAiReply,
  applyFinding,
  applyPlacement,
  applyTitle,
  blankNote,
  diffStates,
  isUnwritten,
  mergeNotes,
  noteComponent,
  noteTab,
  noteTitle,
  photoKey,
  removeNotes,
  removePhotos,
  restoreTrash,
  sendPhotos,
  sortNotes,
  splitKey,
  undoState,
} from '../../lib/officeNotes';
import {
  defectLocationLabel,
  defectLocations,
  formatLocationLabel,
  locationKey,
  photoLocation,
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
import { OfficeImage, knownRatio, releaseOfficePhotos } from './OfficePhoto';
import './office.css';

interface OfficePhotosViewProps {
  workspace: Workspace;
  report: InspectionReport;
  defects: DefectItem[];
  notesLibrary: NotesLibraryData;
  onClose: () => void;
  /** Desktop only: go to readiness check and issuance. */
  onOpenPublish?: () => void;
}

type Status = '' | 'write' | 'pending' | 'approved' | 'trash';
interface Filters {
  q: string;
  status: Status;
  tab: PickerTab | '';
  comp: string;
  floor: string;
}
interface Writing {
  noteId: string;
  photoId: string;
  set: string[]; // photos of the note it was opened on: the strip stays while notes split off
  one: boolean; // the text is for this photo only
  hi: number;
  tab: PickerTab;
  comp: string;
  picked: boolean;
  fresh?: string; // new note not written yet: closing puts its photos back
}
interface MergeDraft extends MergeFinal {
  ids: string[];
  main: string;
}

const TAB_CLASS: Record<PickerTab, string> = { تشطيبات: 'c-m', كهرباء: 'c-k', سباكة: 'c-s', أخرى: 'c-o' };
const ACTION_COLOR: Record<ActionType, string> = { طارئ: '#c81e1e', لازم: '#b45309', تكميلي: '#2563eb' };
const SIZES: [number, string][] = [
  [0, 'مطوي'],
  [150, 'صغير'],
  [270, 'وسط'],
  [420, 'كبير'],
];
const NO_FILTERS: Filters = { q: '', status: '', tab: '', comp: '', floor: '' };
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
      <button type="button" data-open={key}>
        <Maximize2 className="i" aria-hidden="true" />
        كبّر واكتب
      </button>
    </div>
  );
});
StreamPhoto.displayName = 'StreamPhoto';

// ---------- One note: a thin line, then its photos ----------

interface RowProps {
  note: DefectItem;
  num: number;
  size: number;
  active: boolean;
  checked: boolean;
  selected: string; // selected photo ids of this note, joined
  shared: string; // JSON photoId → «في 3 و 7»
  touch: boolean;
  editing: boolean;
  onEdit: (id: string, text: string | null) => void;
}

const NoteRow = React.memo<RowProps>(
  ({ note, num, size, active, checked, selected, shared, touch, editing, onEdit }) => {
    const tab = noteTab(note);
    const temp = isUnwritten(note);
    const sel = new Set(selected.split('\n'));
    const badge = shared ? (JSON.parse(shared) as Record<string, string>) : {};
    return (
      <section
        className={`n ${TAB_CLASS[tab]}${note.approved ? ' k1' : ''}${size ? '' : ' z'}${active ? ' a' : ''}`}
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
          {temp ? (
            <button type="button" className="da" data-write={note.id}>
              <PencilLine className="i" aria-hidden="true" />
              اكتبها
            </button>
          ) : (
            <button type="button" className={note.approved ? 'ok' : ''} data-approve={note.id}>
              {note.approved ? (
                <>
                  <Check className="i" aria-hidden="true" />
                  معتمدة
                </>
              ) : (
                'اعتماد'
              )}
            </button>
          )}
        </div>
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
  const history = useRef<{ before: OfficeState; after: OfficeState }[]>([]);
  const lastWrite = useRef(0);

  const [view, setView] = useState<'photos' | 'report'>('photos');
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [size, setSizeRaw] = useState<number>(() => {
    const v = Number(localStorage.getItem('mudawen.office.size') ?? 270);
    return SIZES.some(([s]) => s === v) ? v : 270;
  });
  const [act, setAct] = useState<string | null>(null);
  const [notesSel, setNotesSel] = useState<Set<string>>(new Set());
  const [photosSel, setPhotosSel] = useState<Set<PhotoKey>>(new Set());
  const [w, setW] = useState<Writing | null>(null);
  const [wText, setWText] = useState('');
  const [placing, setPlacing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [ai, setAi] = useState('');
  const [lit, setLit] = useState(false);
  const [pick, setPick] = useState<{ copy: boolean; q: string } | null>(null);
  const [mg, setMg] = useState<MergeDraft | null>(null);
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
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
      releaseOfficePhotos();
    };
  }, []);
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
    }).catch(() => say('ما انحفظت آخر حركة على السيرفر، تأكد من النت وحدّث الصفحة'));
  };

  /** Every change goes through here: screen at once, one atomic save, one undo step. */
  const commit = (to: OfficeState): boolean => {
    const from = live.current;
    const d = diffStates(from, to);
    if (!d.set.length && !d.update.length && !d.remove.length && !d.trashChanged) return false;
    history.current = [...history.current, { before: from, after: to }].slice(-60);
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
    const to = undoState(from, h.before, h.after);
    setState(to);
    save(from, to);
    setPhotosSel(new Set());
    if (!quiet) say('رجعت خطوة');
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
  const passes = useCallback(
    (n: DefectItem, x: Filters, skip?: 'status' | 'place' | 'floor') => {
      const temp = isUnwritten(n);
      if (skip !== 'status') {
        if (x.status === 'write' && !temp) return false;
        if (x.status === 'pending' && (temp || n.approved)) return false;
        if (x.status === 'approved' && !n.approved) return false;
      }
      if (skip !== 'place') {
        // An item shows all its notes, even one saved under another section
        if (x.comp ? noteComponent(n) !== x.comp : x.tab && noteTab(n) !== x.tab) return false;
      }
      if (skip !== 'floor' && x.floor && !defectLocations(n).some((l) => l.floor === x.floor)) return false;
      if (x.q) {
        const q = normalizeArabicSearch(x.q);
        const text = normalizeArabicSearch(
          `${noteTitle(n)} ${noteComponent(n)} ${n.description || ''} ${defectLocationLabel(n)}`
        );
        if (!text.includes(q)) return false;
      }
      return true;
    },
    []
  );
  const visible = useMemo(() => notes.filter((n) => passes(n, f)), [notes, f, passes]);
  const nums = useMemo(() => new Map(notes.map((n, i) => [n.id, i + 1])), [notes]);
  const sharedBadges = useMemo(() => {
    const where = new Map<string, number[]>();
    notes.forEach((n, i) => getDefectPhotos(n).forEach((p) => where.set(p.id, [...(where.get(p.id) || []), i + 1])));
    return where;
  }, [notes]);
  const floors = useMemo(() => {
    const seen: string[] = [];
    notes.forEach((n) => defectLocations(n).forEach((l) => l.floor && !seen.includes(l.floor) && seen.push(l.floor)));
    return seen;
  }, [notes]);
  const trashCount = trash.reduce((a, t) => a + (t.photos.length || 1), 0);
  const inTrash = f.status === 'trash' && trash.length > 0;
  const approvedCount = notes.filter((n) => n.approved).length;
  const active = notes.find((n) => n.id === act) || null;

  const setSize = (s: number) => {
    setSizeRaw(s);
    localStorage.setItem('mudawen.office.size', String(s));
  };
  const filter = (patch: Partial<Filters>) => {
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
      say('اكتب عنوانها أول');
      return;
    }
    const on = !n.approved;
    const list = visible.filter((x) => !x.approved && x.id !== id);
    editNote(id, (x) => ({ ...x, approved: on, approvedAt: on ? new Date().toISOString() : '' }));
    if (!on) return;
    say(`اعتمدت ملاحظة ${numOf(id)}`, true);
    const at = numOf(id);
    const nextNote = list.find((x) => numOf(x.id) > at);
    if (nextNote) {
      activate(nextNote.id, false);
      scrollToNote(nextNote.id);
    }
  };
  const send = (target: string | 'new', keys: PhotoKey[], copy: boolean) => {
    const r = sendPhotos(live.current, keys, target, copy);
    setPhotosSel(new Set());
    if (!r) return null;
    if (r.full) {
      say('الملاحظة وصلت 100 صورة، ما تاخذ زيادة');
      return null;
    }
    commit(r.state);
    const t = byId(r.targetId);
    if (target !== 'new' && t)
      say(`${copy ? 'انتسخت' : 'انتقلت'} ${nPhotos(r.count)} إلى ${numOf(t.id)}. ${noteTitle(t)}`, true);
    return r.targetId;
  };
  const deletePhotos = () => {
    const keys = [...photosSel];
    commit(removePhotos(live.current, keys));
    setPhotosSel(new Set());
    say(`انحذف: ${nPhotos(keys.length)}`, true);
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
      approve: false,
    });
  };
  const saveMerge = (approveIt: boolean) => {
    if (!mg || !mg.title.trim()) return;
    commit(mergeNotes(live.current, mg.ids, mg.main, { ...mg, approve: approveIt }, lib));
    const n = byId(mg.main);
    setMg(null);
    setNotesSel(new Set());
    if (n) {
      say(`دمجت ${nNotes(mg.ids.length)} · ${defectLocationLabel(n)}`, true);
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
    setPlacing(false);
    setLit(true);
    window.setTimeout(() => setLit(false), 1500);
    say('توزّع الرد', true);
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
    say(ok ? 'انتسخت الصيغة، الصقها في الذكاء مرة وحدة' : 'المتصفح منع النسخ');
  };

  // ---------- Writing on the photo ----------
  const writeOn = (id: string, photoId?: string, fresh = false) => {
    const n = byId(id);
    if (!n) return;
    const ids = getDefectPhotos(n).map((p) => p.id);
    if (!ids.length) {
      activate(id);
      return;
    }
    setToast(null);
    setWText('');
    setW({
      noteId: id,
      photoId: photoId && ids.includes(photoId) ? photoId : ids[0],
      set: ids,
      one: false,
      hi: -1,
      tab: noteTab(n),
      comp: noteComponent(n),
      picked: false,
      ...(fresh ? { fresh: id } : {}),
    });
  };
  const newFromSelection = () => {
    const id = send('new', [...photosSel], false);
    if (id) writeOn(id, undefined, true);
  };
  const closeWriting = () => {
    if (!w) return;
    const fresh = byId(w.fresh);
    const id = w.noteId;
    setW(null);
    setWText('');
    if (fresh && isUnwritten(fresh)) {
      undoLast(true);
      say('ما كتبت شي، الصور بقت مكانها');
      return;
    }
    if (byId(id)) activate(id, false);
  };
  const nextUnwritten = () => {
    if (!w) return;
    const fresh = byId(w.fresh);
    if (fresh && isUnwritten(fresh)) {
      closeWriting();
      return;
    }
    const at = numOf(w.noteId);
    const list = live.current.notes.filter(
      (n) => isUnwritten(n) && getDefectPhotos(n).length > 0 && passes(n, { ...f, status: '' })
    );
    const n = list.find((x) => numOf(x.id) > at) || list.find((x) => x.id !== w.noteId) || list[0];
    if (!n || (n.id === w.noteId && list.length === 1 && isUnwritten(n) && !w.set.length)) {
      closeWriting();
      return;
    }
    const ids = getDefectPhotos(n).map((p) => p.id);
    const sameSet = ids.every((p) => w.set.includes(p));
    setWText('');
    setW({
      noteId: n.id,
      photoId: ids[0],
      set: sameSet ? w.set : ids,
      one: sameSet && w.one,
      hi: -1,
      tab: noteTab(n),
      comp: noteComponent(n),
      picked: false,
    });
  };
  const showPhoto = (photoId: string, x: Writing) => {
    const list = live.current.notes;
    const cur = byId(x.noteId);
    const has = (n: DefectItem) => getDefectPhotos(n).some((p) => p.id === photoId);
    const n =
      cur && has(cur) && isUnwritten(cur) ? cur : list.find((y) => isUnwritten(y) && has(y)) || list.find(has) || cur;
    if (!n) return;
    setWText('');
    setW({ ...x, photoId, noteId: n.id, hi: -1, picked: false, tab: noteTab(n), comp: noteComponent(n) });
  };
  const step = (d: 1 | -1) => {
    if (!w) return;
    const alive = w.set.filter((id) => live.current.notes.some((n) => getDefectPhotos(n).some((p) => p.id === id)));
    const z = alive[alive.indexOf(w.photoId) + d];
    if (z) {
      showPhoto(z, w);
      return;
    }
    const at = numOf(w.noteId);
    const others = live.current.notes.filter((n) => {
      const ids = getDefectPhotos(n).map((p) => p.id);
      return ids.length > 0 && passes(n, f) && !ids.every((p) => w.set.includes(p));
    });
    const n = d > 0 ? others.find((x) => numOf(x.id) > at) : [...others].reverse().find((x) => numOf(x.id) < at);
    if (!n) return;
    const ids = getDefectPhotos(n).map((p) => p.id);
    setWText('');
    setW({
      noteId: n.id,
      photoId: d > 0 ? ids[0] : ids[ids.length - 1],
      set: ids,
      one: false,
      hi: -1,
      tab: noteTab(n),
      comp: noteComponent(n),
      picked: false,
    });
  };
  /** Writes one line on the photo: an existing note, a ready library note, or free text. */
  const put = (o: { existing?: string; finding?: LibraryFindingItem; component?: string; text?: string }) => {
    if (!w) return;
    const cur = live.current;
    const n = byId(w.noteId);
    if (!n) return;
    const temp = isUnwritten(n);
    const ids = getDefectPhotos(n).map((p) => p.id);
    let target = '';
    if (o.existing) {
      const keys = (temp ? (w.one ? [w.photoId] : ids) : [w.photoId]).map((p) => photoKey(n.id, p));
      const r = sendPhotos(cur, keys, o.existing, !temp);
      if (!r || r.full) {
        say(r?.full ? 'الملاحظة وصلت 100 صورة، ما تاخذ زيادة' : 'الصورة موجودة في هذي الملاحظة');
        return;
      }
      commit(r.state);
      target = o.existing;
    } else {
      const write = (x: DefectItem) =>
        o.finding
          ? applyFinding(x, o.component || '', o.finding)
          : applyTitle(x, o.text || '', lib, w.picked && w.comp ? { tab: w.tab, component: w.comp } : null);
      if (temp && (!w.one || ids.length < 2)) {
        target = n.id;
        commit({ ...cur, notes: cur.notes.map((x) => (x.id === n.id ? write(x) : x)) });
      } else {
        // A second note on the same photo, or this photo on its own
        const photo = getDefectPhotos(n).find((p) => p.id === w.photoId)!;
        const lastWith = [...cur.notes].reverse().find((x) => getDefectPhotos(x).some((p) => p.id === w.photoId)) || n;
        const blank = blankNote(cur.notes, n, [photo], temp ? n : lastWith);
        const next = write(temp ? blank : { ...blank, component: '' });
        const split = temp ? sendAway(cur, n.id, w.photoId) : cur;
        commit({ ...split, notes: sortNotes([...split.notes, next]) });
        target = next.id;
      }
    }
    const t = byId(target);
    if (!t) return;
    say(`${o.existing ? 'انضافت إلى ' : ''}${numOf(t.id)}. ${noteTitle(t)}`, true);
    setWText('');
    setW({ ...w, noteId: t.id, hi: -1, picked: false });
    if (!touch || document.activeElement === writeInput.current)
      window.setTimeout(() => writeInput.current?.focus(), 0);
  };
  const suggestions = useMemo(() => {
    const q = normalizeArabicSearch(wText);
    if (!w || !q) return [] as { existing?: string; finding?: LibraryFindingItem; component?: string; label: string; hint: string }[];
    const mine = notes
      .filter(
        (n) =>
          !isUnwritten(n) &&
          !getDefectPhotos(n).some((p) => p.id === w.photoId) &&
          normalizeArabicSearch(n.title).includes(q)
      )
      .slice(0, 3)
      .map((n) => ({ existing: n.id, label: n.title, hint: `موجودة برقم ${nums.get(n.id)}` }));
    const ready = lib.components
      .flatMap((c) => c.findings.map((x) => ({ finding: x, component: c.component, label: x.title, hint: c.component })))
      .filter((x) => normalizeArabicSearch(`${x.finding.shortTitle || ''} ${x.label} ${x.component}`).includes(q))
      .filter((x) => !mine.some((m) => m.label === x.label))
      .slice(0, 7);
    return [...mine, ...ready];
  }, [wText, w, notes, nums, lib]);

  // ---------- Pointer: taps, long press, drag ----------
  const press = useRef<{ t: number; y: number; done: boolean }>({ t: 0, y: 0, done: false });
  const toggleSet = <T,>(s: Set<T>, v: T) => {
    const n = new Set(s);
    if (n.has(v)) n.delete(v);
    else n.add(v);
    return n;
  };
  const onStreamClick = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const get = (k: string) => (el.closest(`[data-${k}]`) as HTMLElement | null)?.dataset[k];
    if (press.current.done) {
      press.current.done = false;
      return;
    }
    if (el.closest('.vo')) return;
    const open = get('open');
    if (open) {
      const [n, p] = splitKey(open);
      writeOn(n, p);
      return;
    }
    const check = get('check');
    if (check) {
      if (e.shiftKey && lastNote.current) {
        const ids = visible.map((n) => n.id);
        const [a, b] = [ids.indexOf(lastNote.current), ids.indexOf(check)].sort((x, y) => x - y);
        setNotesSel((s) => new Set([...s, ...ids.slice(Math.max(0, a), b + 1)]));
      } else setNotesSel((s) => toggleSet(s, check));
      lastNote.current = check;
      return;
    }
    const wr = get('write');
    if (wr) {
      writeOn(wr);
      return;
    }
    const ap = get('approve');
    if (ap) {
      approve(ap);
      return;
    }
    const re = get('restore');
    if (re) {
      const [n, p] = splitKey(re);
      commit(restoreTrash(live.current, n, p || undefined));
      const note = byId(n);
      if (note) say(`رجعت إلى ${numOf(n)}. ${noteTitle(note)}`, true);
      return;
    }
    const ph = get('p');
    if (ph) {
      if (touch && !photosSel.size) {
        const [n, p] = splitKey(ph);
        writeOn(n, p);
        return;
      }
      if (e.shiftKey && lastPhoto.current) {
        const all = visible.flatMap((n) => getDefectPhotos(n).map((p) => photoKey(n.id, p.id)));
        const [a, b] = [all.indexOf(lastPhoto.current), all.indexOf(ph)].sort((x, y) => x - y);
        setPhotosSel((s) => new Set([...s, ...all.slice(Math.max(0, a), b + 1)]));
      } else setPhotosSel((s) => toggleSet(s, ph));
      lastPhoto.current = ph;
      return;
    }
    const line = get('line');
    if (line && !el.closest('input')) activate(line);
  };
  const onStreamDouble = (e: React.MouseEvent) => {
    const el = e.target as HTMLElement;
    const ph = (el.closest('[data-p]') as HTMLElement | null)?.dataset.p;
    if (ph && !touch) {
      setPhotosSel(new Set());
      const [n, p] = splitKey(ph);
      writeOn(n, p);
      return;
    }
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
    const box = stream.current?.getBoundingClientRect();
    const side = (e.target as HTMLElement).closest?.('.pb') as HTMLElement | null;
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
    const id = send(t, keys, e.ctrlKey || e.altKey);
    if (t === 'new' && id) say(`ملاحظة جديدة برقم ${numOf(id)}`, true);
  };
  useEffect(() => {
    // The dragged photo leaves the page when it moves, so its own dragend never comes
    document.addEventListener('dragend', endDrag);
    return () => document.removeEventListener('dragend', endDrag);
  }, []);

  // ---------- Keyboard ----------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e) => {
    const t = e.target as HTMLElement;
    const typing = /INPUT|TEXTAREA|SELECT/.test(t.tagName) && (t as HTMLInputElement).type !== 'checkbox';
    const text = typing ? (t as HTMLInputElement).value : '';
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !text) {
      e.preventDefault();
      undoLast();
      return;
    }
    if (mg || pick) {
      if (e.key === 'Escape') {
        setMg(null);
        setPick(null);
      }
      return;
    }
    if (w) {
      if (e.key === 'Escape') {
        closeWriting();
        return;
      }
      if (t === writeInput.current) {
        if (e.key === 'Enter') {
          e.preventDefault();
          const s = suggestions[w.hi];
          if (s) put(s);
          else if (wText.trim()) put({ text: wText });
          else nextUnwritten();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const hi = Math.max(-1, Math.min(suggestions.length - 1, w.hi + (e.key === 'ArrowDown' ? 1 : -1)));
          setW({ ...w, hi });
        }
      }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !text) {
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? 1 : -1);
      }
      return;
    }
    if (view === 'report') return;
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
        writeOn(n, p);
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

  const wOpen = Boolean(w);
  useEffect(() => {
    if (wOpen && !touch) writeInput.current?.focus();
  }, [wOpen, touch]);

  // Swipe between photos on the phone. preventDefault keeps the browser from eating the next tap.
  const stage = useRef<HTMLDivElement | null>(null);
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const el = stage.current;
    if (!wOpen || !el) return;
    let x: number | null = null;
    const start = (e: TouchEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (e.cancelable) e.preventDefault();
      x = e.touches[0].clientX;
    };
    const end = (e: TouchEvent) => {
      if (x === null) return;
      const d = e.changedTouches[0].clientX - x;
      x = null;
      if (Math.abs(d) > 45) window.setTimeout(() => stepRef.current(d > 0 ? 1 : -1), 30);
    };
    el.addEventListener('touchstart', start, { passive: false });
    el.addEventListener('touchend', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchend', end);
    };
  }, [wOpen]);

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
  const statusRow = (s: Status, label: string, count: number, Icon: typeof Layers) => (
    <button type="button" className="f" aria-pressed={f.status === s} onClick={() => filter({ status: s })}>
      <Icon className="i" aria-hidden="true" />
      {label}
      <span>{count}</span>
    </button>
  );
  const count = (fn: (n: DefectItem) => boolean, skip: 'status' | 'floor') =>
    notes.filter((n) => fn(n) && passes(n, f, skip)).length;
  const comps = useMemo(() => {
    const m = new Map<string, { tab: PickerTab; n: number }>();
    notes.forEach((n) => {
      const c = noteComponent(n);
      if (!c) return;
      const cur = m.get(c);
      if (cur) cur.n += 1;
      else m.set(c, { tab: noteTab(n), n: 1 });
    });
    const order = getAllLibraryComponentNames(lib);
    const rank = (c: string) => (order.indexOf(c) < 0 ? 999 : order.indexOf(c));
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  }, [notes, lib]);
  const tempHere = f.tab
    ? notes.filter((n) => isUnwritten(n) && (f.comp ? noteComponent(n) === f.comp : noteTab(n) === f.tab)).length
    : 0;
  const filterCount = [f.status, f.tab, f.floor, f.q].filter(Boolean).length;

  const sidebar = (
    <aside className={`sd${sheet === 'filters' ? ' op' : ''}`}>
      <div className="sr">
        <Search className="i" aria-hidden="true" />
        <input
          type="search"
          value={f.q}
          placeholder="ابحث في الملاحظات"
          aria-label="بحث في الملاحظات"
          onChange={(e) => filter({ q: e.target.value })}
        />
      </div>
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
      <h2>الحالة</h2>
      {statusRow('', 'الكل', count(() => true, 'status'), Layers)}
      {statusRow('write', 'تحتاج كتابة', count(isUnwritten, 'status'), PencilLine)}
      {statusRow('pending', 'تنتظر الاعتماد', count((n) => !isUnwritten(n) && !n.approved, 'status'), CircleDashed)}
      {statusRow('approved', 'معتمدة', count((n) => Boolean(n.approved), 'status'), CircleCheck)}
      {trash.length > 0 && statusRow('trash', 'المحذوفة', trashCount, Trash2)}
      <h2>القسم والبند</h2>
      {tabsRow(f.tab, (t) => filter({ tab: f.tab === t ? '' : t, comp: '' }))}
      <div className="tl">
        {comps
          .filter(([, v]) => !f.tab || v.tab === f.tab)
          .map(([c, v]) => (
            <button
              key={c}
              type="button"
              className={TAB_CLASS[v.tab]}
              aria-pressed={f.comp === c}
              onClick={() => filter(f.comp === c ? { comp: '' } : { tab: v.tab, comp: c })}
            >
              <CompIcon name={c} />
              <span>{c}</span>
              <em>{v.n}</em>
            </button>
          ))}
      </div>
      {f.tab && tempHere > 0 && (
        <button
          type="button"
          className={`da ${TAB_CLASS[f.tab]}`}
          style={{ width: '100%', marginTop: 8, minHeight: 48 }}
          aria-pressed={f.status === 'write'}
          onClick={() => filter({ status: f.status === 'write' ? '' : 'write' })}
        >
          أخرى — {f.comp || PICKER_TAB_META[f.tab].label} ({tempHere})
        </button>
      )}
      <h2>الدور</h2>
      {floors.map((fl) => (
        <button
          key={fl}
          type="button"
          className="f"
          aria-pressed={f.floor === fl}
          onClick={() => filter({ floor: f.floor === fl ? '' : fl })}
        >
          <Building className="i" aria-hidden="true" />
          {fl}
          <span>{count((n) => defectLocations(n).some((l) => l.floor === fl), 'floor')}</span>
        </button>
      ))}
      <button type="button" className="go o-fd" onClick={() => setSheet('')}>
        {inTrash ? 'عرض المحذوفة' : `عرض ${nNotes(visible.length)}`}
      </button>
    </aside>
  );

  // ---------- Stream ----------
  const chips: [string, Partial<Filters>][] = [];
  if (f.status === 'write') chips.push(['تحتاج كتابة', { status: '' }]);
  if (f.status === 'pending') chips.push(['تنتظر الاعتماد', { status: '' }]);
  if (f.status === 'approved') chips.push(['معتمدة', { status: '' }]);
  if (f.tab) chips.push([f.comp || PICKER_TAB_META[f.tab].label, { tab: '', comp: '' }]);
  if (f.floor) chips.push([f.floor, { floor: '' }]);
  if (f.q) chips.push([`«${f.q}»`, { q: '' }]);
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
          استرجاع الكل
        </button>
      </div>
      <div className="g">
        {t.photos.map((p) => (
          <div
            key={p.id}
            className="ph dl"
            style={{ '--h': `${size || 150}px`, '--r': knownRatio(p) } as React.CSSProperties}
          >
            <OfficeImage photo={p} workspaceId={workspace.id} reportId={report.id} />
            <button type="button" data-restore={photoKey(t.note.id, p.id)}>
              استرجاع
            </button>
          </div>
        ))}
      </div>
    </section>
  );

  const main = (
    <main
      ref={stream}
      className={`st s${size}`}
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
              فلاتر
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
                onChange={() =>
                  setNotesSel((s) => {
                    const n = new Set(s);
                    visible.forEach((x) => (allChecked ? n.delete(x.id) : n.add(x.id)));
                    return n;
                  })
                }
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
            {firstTemp && (
              <button type="button" className="go" onClick={() => writeOn(firstTemp.id)}>
                <PencilLine className="i" aria-hidden="true" />
                ابدأ الكتابة
              </button>
            )}
            <button type="button" className="o-ff" onClick={() => setSheet('filters')}>
              <SlidersHorizontal className="i" aria-hidden="true" />
              فلاتر{filterCount ? ` (${filterCount})` : ''}
            </button>
          </div>
          {visible.map((n) => {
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
                size={size}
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
                  ? 'ما فيه ملاحظات في هذا التقرير'
                  : f.status === 'write'
                  ? 'ما بقى شي يحتاج كتابة'
                  : 'ما فيه ملاحظات بهذا الفلتر'}
              </h2>
            </div>
          )}
        </>
      )}
    </main>
  );

  // ---------- Note details ----------
  const details = drag ? (
    <div className="pb">
      <h2>{nPhotos(new Set(drag.map((k) => splitKey(k)[1])).size)}، أفلتها على ملاحظة</h2>
      <div className="dl2">
        <div data-dn="new" className={`nw${drop === 'new' ? ' dz' : ''}`}>
          ملاحظة جديدة
        </div>
        {notes.map((n) => (
          <div key={n.id} data-dn={n.id} className={`${TAB_CLASS[noteTab(n)]}${drop === n.id ? ' dz' : ''}`}>
            <b>{nums.get(n.id)}</b>
            {noteTitle(n)}
          </div>
        ))}
      </div>
    </div>
  ) : !active ? (
    <div className="pb">
      <div className="mt">
        <FileText className="i" aria-hidden="true" />
        <p className="mu">اختر ملاحظة وتطلع تفاصيلها هنا</p>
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
        <NoteField
          id={active.id}
          className="o-pf"
          rows={1}
          label="العنوان"
          placeholder={noteTitle(active)}
          value={isUnwritten(active) ? '' : active.title}
          onSave={(v) => v && editNote(active.id, (n) => applyTitle(n, v, lib))}
        />
        <div>
          <div className="la">
            <Sparkles className="i" aria-hidden="true" />
            <span>الذكاء</span>
            <button type="button" title="صيغة ثابتة تعطيها الذكاء مرة وحدة" onClick={copyFormat}>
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
              if (text && !applyAiReply(active, text, lib)) say('ما لقيت الوصف أو التوصية في الرد');
            }}
          />
        </div>
        <div className={TAB_CLASS[noteTab(active)]}>
          <button type="button" className="ca" aria-expanded={placing} onClick={() => setPlacing((v) => !v)}>
            <CompIcon name={noteComponent(active)} />
            {PICKER_TAB_META[noteTab(active)].label} · {noteComponent(active) || 'بدون بند'}
            <ChevronDown className="i" aria-hidden="true" />
          </button>
          {placing && (
            <div style={{ marginTop: 10 }}>
              {picker(
                noteTab(active),
                noteComponent(active),
                (t, c) => {
                  if (t !== 'أخرى' || c) editNote(active.id, (n) => applyPlacement(n, t, c, lib));
                  else {
                    // «أخرى» is only a picker tab: open its first item, a note always keeps a real section
                    const first = getAllLibraryComponentNames(lib).find((x) => getTabFindings(lib, x, t).length > 0);
                    if (first) editNote(active.id, (n) => applyPlacement(n, t, first, lib));
                  }
                },
                (c, x) => {
                  editNote(active.id, (n) => applyFinding(n, c, x));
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
              aria-pressed={getDefectFindingType(active) === v}
              style={{ '--q': 'var(--g)' } as React.CSSProperties}
              onClick={() => editNote(active.id, (n) => ({ ...n, findingType: v }))}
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
              aria-pressed={getDefectActionType(active) === v}
              style={{ '--q': ACTION_COLOR[v] } as React.CSSProperties}
              onClick={() =>
                editNote(active.id, (n) => ({ ...n, actionType: v, severity: actionTypeToLegacySeverity(v) }))
              }
            >
              {v}
            </button>
          ))}
        </div>
        <label>
          الوصف
          <NoteField
            id={active.id}
            className="o-pd"
            rows={3}
            label="الوصف"
            value={active.description || ''}
            onSave={(v) => editNote(active.id, (n) => ({ ...n, description: v.slice(0, 2000) }))}
          />
        </label>
        <label>
          التوصية
          <NoteField
            id={active.id}
            className="o-pr2"
            rows={3}
            label="التوصية"
            value={active.recommendation || ''}
            onSave={(v) => editNote(active.id, (n) => ({ ...n, recommendation: v.slice(0, 1500) }))}
          />
        </label>
        <details key={active.id} open={Boolean(active.sbcCode)}>
          <summary>المرجع من كود البناء</summary>
          <NoteField
            id={active.id}
            className="o-pc"
            rows={1}
            label="المرجع"
            value={active.sbcCode || ''}
            onSave={(v) => editNote(active.id, (n) => ({ ...n, sbcCode: v.slice(0, 60) }))}
          />
        </details>
      </div>
      <div className="pf">
        {isUnwritten(active) && getDefectPhotos(active).length > 0 ? (
          <button type="button" className={`da ${TAB_CLASS[noteTab(active)]}`} onClick={() => writeOn(active.id)}>
            <PencilLine className="i" aria-hidden="true" />
            اكتبها على الصورة
          </button>
        ) : (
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
        )}
      </div>
    </>
  );

  // ---------- Selection bar ----------
  const bar = !w && !drag && view === 'photos' && (photosSel.size > 0 || notesSel.size > 0) && (
    <div className="bar">
      {photosSel.size > 0 ? (
        <>
          <b>{nPhotos(photosSel.size)}</b>
          <button type="button" className="go" onClick={newFromSelection}>
            <Plus className="i" aria-hidden="true" />
            ملاحظة جديدة
          </button>
          <button type="button" onClick={() => setPick({ copy: false, q: '' })}>
            <FolderInput className="i" aria-hidden="true" />
            نقل لملاحظة
          </button>
          <button type="button" onClick={() => setPick({ copy: true, q: '' })}>
            <Copy className="i" aria-hidden="true" />
            نسخ لملاحظة
          </button>
          <button type="button" className="d" onClick={deletePhotos}>
            <Trash2 className="i" aria-hidden="true" />
            حذف
          </button>
        </>
      ) : (
        <>
          <b>{nNotes(notesSel.size)}</b>
          {notesSel.size > 1 && (
            <button type="button" className="go" onClick={() => openMerge()}>
              <Merge className="i" aria-hidden="true" />
              دمج في وحدة
            </button>
          )}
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
              say(`اعتمدت ${ok.length}${skipped ? `، و${skipped} تحتاج كتابة أول` : ''}`, ok.length > 0);
            }}
          >
            <Check className="i" aria-hidden="true" />
            اعتماد
          </button>
          <button
            type="button"
            className="d"
            onClick={() => {
              const ids = [...notesSel];
              commit(removeNotes(live.current, ids));
              setNotesSel(new Set());
              say(`انحذف: ${nNotes(ids.length)}`, true);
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

  // ---------- Writing sheet ----------
  const wNote = w ? notes.find((n) => n.id === w.noteId) : undefined;
  const findPhoto = (id: string) => {
    for (const n of notes) {
      const p = getDefectPhotos(n).find((x) => x.id === id);
      if (p) return { photo: p, note: n };
    }
    return null;
  };
  const wPhoto = w ? findPhoto(w.photoId) : null;
  useEffect(() => {
    if (!w || (wNote && wPhoto)) return;
    // The note or photo went away (undo, or another device): stay on what is left, else close
    const id = [w.photoId, ...w.set].find((p) => findPhoto(p));
    if (id) showPhoto(id, w);
    else setW(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, wNote, wPhoto]);
  let writing: React.ReactNode = null;
  if (w && wNote && wPhoto) {
    const temp = isUnwritten(wNote);
    const own = getDefectPhotos(wNote);
    const here = notes.filter((n) => !isUnwritten(n) && getDefectPhotos(n).some((p) => p.id === w.photoId));
    const left = notes.filter(isUnwritten).length;
    const place = photoLocation(wPhoto.note, wPhoto.photo);
    writing = (
      <div className="o-wr">
        <div className="im" ref={stage}>
          <OfficeImage key={w.photoId} photo={wPhoto.photo} workspaceId={workspace.id} reportId={report.id} eager />
          <span>{formatLocationLabel(place.floor, place.room)}</span>
          <button type="button" className="p" aria-label="الصورة السابقة" onClick={() => step(-1)}>
            <ChevronRight className="i" aria-hidden="true" />
          </button>
          <button type="button" className="x" aria-label="الصورة التالية" onClick={() => step(1)}>
            <ChevronLeft className="i" aria-hidden="true" />
          </button>
        </div>
        <div className="wp">
          <div className="pb">
            <div className="ph1">
              <div>
                <h2>{temp ? noteTitle(wNote) : 'ملاحظة ثانية على الصورة؟'}</h2>
                <span className="mu">
                  صورة {w.set.indexOf(w.photoId) + 1} من {w.set.length} · باقي {left} تحتاج كتابة
                </span>
              </div>
              {wNote.voiceNote && (
                <span className="vo">
                  <VoiceNotePlayer workspaceId={workspace.id} reportId={report.id} voiceNote={wNote.voiceNote} />
                </span>
              )}
              <button type="button" className="ib" aria-label="إغلاق" onClick={closeWriting}>
                <X className="i" aria-hidden="true" />
              </button>
            </div>
            {w.set.length > 1 && (
              <div className="fl">
                {w.set.map((id) => {
                  const x = findPhoto(id);
                  if (!x) return null;
                  const k = notes.filter((n) => !isUnwritten(n) && getDefectPhotos(n).some((p) => p.id === id)).length;
                  return (
                    <div
                      key={id}
                      className={`ph${id === w.photoId ? ' cur' : ''}`}
                      style={{ '--r': 0.75 } as React.CSSProperties}
                      role="button"
                      tabIndex={-1}
                      aria-label="عرض الصورة"
                      onClick={() => showPhoto(id, w)}
                    >
                      <OfficeImage photo={x.photo} workspaceId={workspace.id} reportId={report.id} eager />
                      {k > 0 && <i>{k}</i>}
                    </div>
                  );
                })}
              </div>
            )}
            {here.map((n) => (
              <div key={n.id} className={`on1 ${TAB_CLASS[noteTab(n)]}`}>
                <b>{nums.get(n.id)}</b>
                <span>{n.title}</span>
                <button
                  type="button"
                  aria-label="شيل الصورة من هذي الملاحظة"
                  onClick={() => {
                    const others = live.current.notes.some(
                      (x) => x.id !== n.id && getDefectPhotos(x).some((p) => p.id === w.photoId)
                    );
                    const next = removePhotos(live.current, [photoKey(n.id, w.photoId)]);
                    // Still in another note: nothing was lost, so nothing goes to «المحذوفة»
                    commit(others ? { ...next, trash: live.current.trash } : next);
                    say('انشالت الصورة من الملاحظة', true);
                  }}
                >
                  <X className="i" aria-hidden="true" />
                </button>
              </div>
            ))}
            {temp && own.length > 1 && (
              <div className="sg">
                <button type="button" style={{ flex: 1 }} aria-pressed={!w.one} onClick={() => setW({ ...w, one: false })}>
                  كل الصور ({own.length})
                </button>
                <button type="button" style={{ flex: 1 }} aria-pressed={w.one} onClick={() => setW({ ...w, one: true })}>
                  هذي الصورة بس
                </button>
              </div>
            )}
            <input
              ref={writeInput}
              className="o-wi"
              value={wText}
              autoComplete="off"
              enterKeyHint="done"
              placeholder="ابحث أو اكتب الملاحظة"
              aria-label="نص الملاحظة"
              onChange={(e) => {
                setWText(e.target.value);
                if (w.hi !== -1) setW({ ...w, hi: -1 });
              }}
            />
            {wText.trim() ? (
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
            ) : (
              <div>
                {picker(
                  w.tab,
                  w.comp,
                  (t, c) => setW({ ...w, tab: t, comp: c, picked: true }),
                  (c, x) => put({ finding: x, component: c })
                )}
              </div>
            )}
          </div>
          <div className="pf">
            <button type="button" className="go" onClick={left > 0 ? nextUnwritten : closeWriting}>
              {left > 0 ? 'التالية' : 'خلصت، ارجع للصور'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Dialogs ----------
  const pickDialog = pick && (
    <div className="back" onClick={(e) => e.target === e.currentTarget && setPick(null)}>
      <div className="dlg o-pk" role="dialog" aria-modal="true">
        <h2>{pick.copy ? 'نسخ الصور إلى' : 'نقل الصور إلى'}</h2>
        <p className="mu" style={{ margin: '0 0 11px' }}>
          {pick.copy ? 'تبقى في ملاحظتها الحالية، وتظهر في الثانية بعد.' : 'تطلع من ملاحظتها الحالية وتروح للثانية.'}
        </p>
        <input
          type="search"
          autoFocus={!touch}
          value={pick.q}
          placeholder="رقم الملاحظة أو عنوانها"
          aria-label="بحث"
          onChange={(e) => setPick({ ...pick, q: e.target.value })}
        />
        <div className="pl">
          {notes
            .filter((n) => {
              const q = normalizeArabicSearch(pick.q);
              return !q || String(nums.get(n.id)) === q || normalizeArabicSearch(`${noteTitle(n)} ${noteComponent(n)}`).includes(q);
            })
            .map((n) => (
              <button
                key={n.id}
                type="button"
                className={TAB_CLASS[noteTab(n)]}
                onClick={() => {
                  setPick(null);
                  send(n.id, [...photosSel], pick.copy);
                }}
              >
                <b>{nums.get(n.id)}</b>
                <span>{noteTitle(n)}</span>
                <small className="mu">{defectLocationLabel(n)}</small>
              </button>
            ))}
        </div>
      </div>
    </div>
  );

  const mergeList = mg ? mg.ids.map((id) => notes.find((n) => n.id === id)).filter((n): n is DefectItem => Boolean(n)) : [];
  const mergePlaces: DefectLocation[] = uniqueLocations(
    mergeList.flatMap((n) => (getDefectPhotos(n).length ? getDefectPhotos(n).map((p) => photoLocation(n, p)) : defectLocations(n)))
  );
  const mergeDialog = mg && mergeList.length > 1 && (
    <div className="back">
      <div className="dlg o-ad" role="dialog" aria-modal="true">
        <div className="mw">
          <div>
            <h2>دمج {nNotes(mergeList.length)}</h2>
            <b>اختر الرئيسية</b>
            {mergeList.map((n) => (
              <button key={n.id} type="button" className="mc" aria-pressed={mg.main === n.id} onClick={() => openMerge(n.id)}>
                <span>
                  <b>
                    {nums.get(n.id)}. {noteTitle(n)}
                  </b>
                  <small>
                    {defectLocationLabel(n)} · {nPhotos(getDefectPhotos(n).length)}
                  </small>
                </span>
                <span className="g">
                  {getDefectPhotos(n)
                    .slice(0, 4)
                    .map((p) => (
                      <i key={p.id} style={{ aspectRatio: '3/4', position: 'relative' }}>
                        <OfficeImage photo={p} workspaceId={workspace.id} reportId={report.id} eager />
                      </i>
                    ))}
                </span>
              </button>
            ))}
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
              كل الصور تنضاف: {nPhotos(new Set(mergeList.flatMap((n) => getDefectPhotos(n).map((p) => p.id))).size)}
            </span>
          </div>
        </div>
        <div className="rw">
          <button type="button" onClick={() => setMg(null)}>
            إلغاء
          </button>
          <button type="button" className="go" disabled={!mg.title.trim()} onClick={() => saveMerge(false)}>
            حفظ
          </button>
          <button type="button" disabled={!mg.title.trim()} onClick={() => saveMerge(true)}>
            <Check className="i" aria-hidden="true" />
            حفظ واعتماد
          </button>
        </div>
      </div>
    </div>
  );

  // ---------- Quick look at the report ----------
  const preview = view === 'report' && (() => {
    const written = notes.filter((n) => !isUnwritten(n));
    const groups = new Map<string, DefectItem[]>();
    written.forEach((n) => {
      const k = noteComponent(n) || PICKER_TAB_META[noteTab(n)].label;
      groups.set(k, [...(groups.get(k) || []), n]);
    });
    const left = notes.length - written.length;
    let k = 0;
    return (
      <div className="o-rp">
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
                <article key={n.id}>
                  <h3>
                    {(k += 1)}. {n.title}
                  </h3>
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
                      <div key={p.id} className="ph" style={{ '--r': knownRatio(p) } as React.CSSProperties}>
                        <OfficeImage photo={p} workspaceId={workspace.id} reportId={report.id} />
                      </div>
                    ))}
                  </div>
                </article>
              ))}
            </React.Fragment>
          ))}
        </div>
      </div>
    );
  })();

  return createPortal(
    <div
      className={`office${drag ? ' dr' : ''}${sheet ? ' op1' : ''}`}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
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
      {view === 'photos' ? (
        <div className="o-app">
          {sidebar}
          {main}
          <aside className={`pn${sheet === 'note' ? ' op' : ''}${lit ? ' lit' : ''}`}>{details}</aside>
          <div className="o-bk" onClick={() => setSheet('')} />
        </div>
      ) : (
        preview
      )}
      {bar}
      {writing}
      {pickDialog}
      {mergeDialog}
      {toast && (
        <div key={toast.at} className="o-tst" role="status">
          <span>{toast.text}</span>
          {toast.undo && historySize > 0 && (
            <button type="button" onClick={() => undoLast()}>
              تراجع
            </button>
          )}
        </div>
      )}
    </div>,
    document.body
  );
};

/** Leaves one photo out of a note without counting it as deleted (it is getting its own note). */
function sendAway(s: OfficeState, noteId: string, photoId: string): OfficeState {
  return { ...removePhotos(s, [photoKey(noteId, photoId)]), trash: s.trash };
}
