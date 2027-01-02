import { sectionLabel } from '../../data/notesLibraryV5';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, db, onSnapshot, orderBy, query } from '../../lib/db';
import {
  ArrowRight,
  ArrowUpDown,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  Cloud,
  CloudOff,
  Columns2,
  Images,
  ListChecks,
  Moon,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  DefectItem,
  DefectPhoto,
  InspectionReport,
  LibraryFindingItem,
  RoomOptions,
  NotesLibraryData,
  PhrasebookTemplate,
  SectionName,
  SpaceType,
  Workspace,
} from '../../types/mudawwin';
import { RESOLUTION_META } from '../../data/sbcCatalog';
import {
  ACTION_TYPE_META,
  PICKER_TABS,
  PickerTab,
  SPACE_TYPES,
  actionTypeToLegacySeverity,
  buildFloorRoomTree,
  getPickerComponents,
  getPickerTab,
  getTabFindings,
  sectionForTab,
  getDefaultFloorsForPropertyType,
  getDefectActionType,
  getDefectFindingType,
  getDefectSection,
  getFindingsForComponent,
  inferSpaceTypeFromRoom,
  isApartmentPropertyType,
  isSingleSpaceFloor,
  normalizeActionType,
  normalizeFindingType,
  normalizeSection,
} from '../../data/notesLibraryV5';
import { useAccountCustomization, useShowAllLibrary } from '../../lib/customization';
import { PRO_ONLY_MSG, useProOpen } from '../../lib/subscription';
import { auth } from '../../lib/firebase';
import {
  ReuseNote,
  buildRecordedNotes,
  mergeProjectNotes,
  subscribeClientProjects,
} from '../../lib/clientProjects';
import { saveDefectVoiceNote } from '../../lib/voiceNotes';
import { ClientProject } from '../../types/mudawwin';
import { VoiceNotePlayer } from '../VoiceNotePlayer';
import { OfficePhotosView } from '../office/OfficePhotosView';
import { FieldVoiceRecorderSheet } from './FieldVoiceRecorderSheet';
import { FieldCoverageView } from './FieldCoverageView';
import { CoverageItem, buildCoverage } from '../../lib/coverage';
import { SoundComponentMark } from '../../types/mudawwin';
import {
  MAX_DEFECT_PHOTOS,
  addCustomPhrasebookTemplate,
  addDefectToReport,
  deleteDefectItem,
  getDefectPhotos,
  toggleInspectedCleanRoom,
  updateDefectItem,
  updateReportFields,
} from '../../lib/mudawwinService';
import { bindQueuedPhotoToDefect } from '../../lib/photoVault';
import { withFieldNotes } from '../../data/fieldNotes';
import { withTourNotes } from '../../data/tourNotes';
import { withApprovedLists } from '../../data/approvedLists';
import { useMyLibrary } from '../../lib/useMyLibrary';
import { FieldRoomSheet } from './FieldRoomSheet';
import { defectLocations, photoLocationLabel } from '../../lib/defectLocations';
import { GuideProgress, buildGuideSteps, libraryForPlace, nextOpenStop, readGuide, roomOptionsOf, writeGuide } from '../../lib/fieldGuide';
import { AnnotatedImage } from '../AnnotatedImage';
import { LightboxPhotoItem, PhotoLightboxModal } from '../PhotoLightboxModal';
import { CapturedFieldPhoto, ContinuousCameraView } from './ContinuousCameraView';
import { FieldDetailedEntryPanel } from './FieldDetailedEntryPanel';
import { FieldQuickDefectSheet } from './FieldQuickDefectSheet';
import { FieldPlacesOrderSheet } from './FieldPlacesOrderSheet';
import { FieldQuickEntryPanel } from './FieldQuickEntryPanel';

interface FieldTourViewProps {
  workspace: Workspace;
  report: InspectionReport;
  notesLibrary: NotesLibraryData;
  customPhrasebook: PhrasebookTemplate[];
  shutterSoundEnabled: boolean;
  isOnline: boolean;
  hasPendingServerWrites?: boolean;
  pendingPhotosCount: number;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onOpenSyncTab: () => void;
  onBack: () => void;
  onToast: (msg: string) => void;
}

function normalizeArabicKey(text: string): string {
  return (text || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim();
}

/** The last place worked in, per report on this phone: leaving and coming back opens it again. */
const lastPlaceKey = (reportId: string) => `mudawwin_last_place_${reportId}`;
function readLastPlace(reportId: string): { floor: string; room: string } | null {
  try {
    const v = JSON.parse(localStorage.getItem(lastPlaceKey(reportId)) || 'null');
    return v && typeof v.floor === 'string' && typeof v.room === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** A joined note counts in every place it was found. */
const isIn = (d: DefectItem, floor: string, room: string) =>
  defectLocations(d).some((l) => l.floor === floor && l.room === room);

interface QuickSavedUndoState {
  defectId: string;
  title: string;
  floor: string;
  room: string;
}

/**
 * Field-only Tour View (Mobile #field):
 * Opens directly on Quick Entry with top Floor & Room chips (NO dropdowns, NO AI, NO desktop search).
 * Max 3 taps to save a preset finding when room is selected (Section -> Component -> Note),
 * and 2 taps for subsequent notes in the same section (Component -> Note).
 */
export const FieldTourView: React.FC<FieldTourViewProps> = ({
  workspace,
  report,
  notesLibrary: baseLibrary,
  customPhrasebook,
  shutterSoundEnabled,
  isOnline,
  hasPendingServerWrites = false,
  pendingPhotosCount,
  darkMode,
  onToggleDarkMode,
  onOpenSyncTab,
  onBack,
  onToast,
}) => {
  const [defects, setDefects] = useState<DefectItem[]>([]);
  const [defectsLoaded, setDefectsLoaded] = useState(false);
  const [defectsHasPendingWrites, setDefectsHasPendingWrites] = useState(false);

  // Initial floor & room immediately active (no blocking rooms list screen)
  const initialDefaults = useMemo(
    () => getDefaultFloorsForPropertyType(report.propertyType, report.noRooms),
    [report.propertyType]
  );

  const [lastPlace] = useState(() => readLastPlace(report.id));
  const [selectedFloor, setSelectedFloor] = useState<string>(() => {
    if (lastPlace) return lastPlace.floor;
    if (isApartmentPropertyType(report.propertyType)) return 'الشقة';
    const ground = initialDefaults.find((f) => f.floor === 'الدور الأرضي');
    return ground ? ground.floor : initialDefaults[0]?.floor || 'الدور الأرضي';
  });

  const [selectedRoom, setSelectedRoom] = useState<string>(() => {
    if (lastPlace) return lastPlace.room;
    const startFloor = isApartmentPropertyType(report.propertyType)
      ? initialDefaults[0]
      : initialDefaults.find((f) => f.floor === 'الدور الأرضي') || initialDefaults[0];
    if (!startFloor) return 'الصالة';
    return startFloor.isSingleSpace ? startFloor.floor : startFloor.rooms[0] || startFloor.floor;
  });

  const [selectedComponent, setSelectedComponent] = useState<string | null>(null);

  // Quick Entry is ALWAYS default; Detailed Entry is hidden behind a small side button
  const [entryMode, setEntryMode] = useState<'quick' | 'detailed'>('quick');
  const [selectedQuickSection, setSelectedQuickSection] = useState<PickerTab | null>(null);

  // Add custom floor inline
  const [addingFloor, setAddingFloor] = useState(false);
  const [newFloorName, setNewFloorName] = useState('');

  // Add custom room inline (with SpaceType tap chips — no dropdown)
  const [addingRoom, setAddingRoom] = useState(false);
  const [editingRoom, setEditingRoom] = useState(false);

  // Revisit / Follow-up visit detection (after-repair photo ONLY shows in revisit)
  const isRevisit = Boolean(
    report.creditConsumed ||
      report.status === 'published' ||
      (report.followUpDate && report.followUpDate.trim() !== '')
  );

  // Continuous camera + modal states (Camera-First: opens immediately on entering inspection!)
  const [cameraOpen, setCameraOpen] = useState(true);
  const [cameraPurpose, setCameraPurpose] = useState<'new' | 'append' | 'after' | 'sheet' | 'sound'>('new');
  const [cameraQuickSection, setCameraQuickSection] = useState<PickerTab>('تشطيبات');
  const [cameraQuickComponent, setCameraQuickComponent] = useState<string>('');
  const [targetDefectId, setTargetDefectId] = useState<string | null>(null);
  const [snappedPhotos, setSnappedPhotos] = useState<CapturedFieldPhoto[]>([]);
  const [defectSheetOpen, setDefectSheetOpen] = useState(false);
  const [editingDefectId, setEditingDefectId] = useState<string | null>(null);
  const [prefillComponent, setPrefillComponent] = useState<string | undefined>(undefined);

  // One-tap preset save feedback + undo bar
  const [justSavedKey, setJustSavedKey] = useState<string | null>(null);
  const [savingPresetKey, setSavingPresetKey] = useState<string | null>(null);
  const [undoBanner, setUndoBanner] = useState<QuickSavedUndoState | null>(null);
  const undoTimerRef = useRef<number | null>(null);

  // Voice mode (الإعدادات ← تخصيص): recorder pops up after a note of the engineer's own («أخرى» or typed), never after a ready library note
  const accountCustom = useAccountCustomization();
  const proOpen = useProOpen();
  const [voiceTarget, setVoiceTarget] = useState<{ id: string; title: string; autoStart?: boolean } | null>(null);
  const [voiceSaving, setVoiceSaving] = useState(false);
  const promptVoiceFor = (defectId: string, title: string, force = false) => {
    if (force && !proOpen) onToast(PRO_ONLY_MSG);
    else if (force || accountCustom.voiceNotes) setVoiceTarget({ id: defectId, title, autoStart: force });
  };
  const handleSaveVoice = async (blob: Blob, mimeType: string, durationSec: number) => {
    if (!voiceTarget) return;
    setVoiceSaving(true);
    try {
      await saveDefectVoiceNote(workspace.id, report.id, voiceTarget.id, blob, mimeType, durationSec);
      onToast('تم حفظ الملاحظة الصوتية');
      setVoiceTarget(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر حفظ التسجيل');
    } finally {
      setVoiceSaving(false);
    }
  };

  // Client projects (الإعدادات ← تخصيص) for «سابقة»
  const [clientProjects, setClientProjects] = useState<ClientProject[]>([]);
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    return subscribeClientProjects(uid, setClientProjects);
  }, []);

  const linkedProject = useMemo(
    () => clientProjects.find((p) => p.id === report.clientProjectId) || null,
    [clientProjects, report.clientProjectId]
  );
  const sharedLibrary = useMemo(() => withApprovedLists(withTourNotes(withFieldNotes(baseLibrary))), [baseLibrary]);
  const myLibrary = useMyLibrary(sharedLibrary);
  // The linked project's notes show among the library's own, under the same items
  const { library: notesLibrary, rest: pastNotes } = useMemo(
    () => mergeProjectNotes(myLibrary, linkedProject),
    [myLibrary, linkedProject]
  );

  // Lightbox state
  const [lightboxState, setLightboxState] = useState<{
    photos: LightboxPhotoItem[];
    initialIndex: number;
  } | null>(null);

  const targetDefect = useMemo(
    () => (targetDefectId ? defects.find((d) => d.id === targetDefectId) || null : null),
    [defects, targetDefectId]
  );

  const editingDefect = useMemo(
    () => (editingDefectId ? defects.find((d) => d.id === editingDefectId) || null : null),
    [defects, editingDefectId]
  );

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  const openDefectLightbox = (defect: DefectItem, initialIndex = 0) => {
    const beforePhotos = getDefectPhotos(defect);
    const items: LightboxPhotoItem[] = beforePhotos.map((ph, idx) => ({
      id: ph.id,
      url: ph.url,
      alt: `${defect.title} — صورة ${idx + 1}`,
      caption: `${photoLocationLabel(defect, ph)} — ${defect.title} (${idx + 1})`,
      annotations: idx === 0 ? defect.annotations : undefined,
    }));
    if (isRevisit && (defect.afterPhotoUrl || defect.afterPhotoId)) {
      items.push({
        id: defect.afterPhotoId || undefined,
        url: defect.afterPhotoUrl || undefined,
        alt: `${defect.title} — بعد الإصلاح`,
        caption: `${defect.floor} · ${defect.room} — ${defect.title} (بعد الإصلاح)`,
      });
    }
    if (items.length === 0) return;
    setLightboxState({ photos: items, initialIndex: Math.min(initialIndex, items.length - 1) });
  };

  // Live subscribe to report defects (works offline via persistentLocalCache)
  useEffect(() => {
    const path = `workspaces/${workspace.id}/reports/${report.id}/defects`;
    const q = query(collection(db, path), orderBy('orderIndex', 'asc'));
    const unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        setDefectsLoaded(true);
        setDefects(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DefectItem, 'id'>) })));
        setDefectsHasPendingWrites(
          snap.metadata.hasPendingWrites || snap.docs.some((d) => d.metadata.hasPendingWrites)
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [workspace.id, report.id]);

  const isServerUnsynced =
    !isOnline || hasPendingServerWrites || defectsHasPendingWrites || pendingPhotosCount > 0;

  // Keep report defect counters synced automatically
  useEffect(() => {
    const defectCount = defects.length;
    const criticalCount = defects.filter((d) => getDefectActionType(d) === 'طارئ').length;
    const resolvedCount = defects.filter((d) => d.resolutionStatus === 'resolved').length;
    if (
      defectCount !== (report.defectCount || 0) ||
      criticalCount !== (report.criticalCount || 0) ||
      resolvedCount !== (report.resolvedCount || 0)
    ) {
      const timer = setTimeout(() => {
        updateReportFields(workspace.id, report.id, {
          defectCount,
          criticalCount,
          resolvedCount,
        }).catch(() => {});
      }, 900);
      return () => clearTimeout(timer);
    }
  }, [
    defects,
    report.defectCount,
    report.criticalCount,
    report.resolvedCount,
    workspace.id,
    report.id,
  ]);

  // Shared Floor -> Rooms tree based on propertyType template + custom/hidden + preserved defect rooms
  const floorRoomTree = useMemo(
    () => buildFloorRoomTree(report, defects),
    [
      report.propertyType,
      report.noRooms,
      report.customFloors,
      report.customRooms,
      report.hiddenFloors,
      report.hiddenRooms,
      report.floorOrder,
      report.roomOrder,
      report.inspectedCleanRooms,
      defects,
    ]
  );

  // Keep selectedFloor & selectedRoom valid whenever floorRoomTree changes
  useEffect(() => {
    if (floorRoomTree.length === 0) return;
    // A restored place may exist only through its notes, so wait for them before judging it
    if (lastPlace && !defectsLoaded) return;
    const matchFloor = floorRoomTree.find((g) => g.floor === selectedFloor);
    if (!matchFloor) {
      const preferred =
        floorRoomTree.find((g) => g.floor === 'الدور الأرضي') || floorRoomTree[0];
      setSelectedFloor(preferred.floor);
      setSelectedRoom(preferred.isSingleSpace ? preferred.floor : preferred.rooms[0] || preferred.floor);
      setSelectedComponent(null);
      return;
    }
    if (matchFloor.isSingleSpace) {
      if (selectedRoom !== matchFloor.floor) {
        setSelectedRoom(matchFloor.floor);
        setSelectedComponent(null);
      }
    } else if (!selectedRoom || !matchFloor.rooms.includes(selectedRoom)) {
      setSelectedRoom(matchFloor.rooms[0] || matchFloor.floor);
      setSelectedComponent(null);
    }
  }, [floorRoomTree, selectedFloor, selectedRoom, lastPlace, defectsLoaded]);

  useEffect(() => {
    try {
      localStorage.setItem(lastPlaceKey(report.id), JSON.stringify({ floor: selectedFloor, room: selectedRoom }));
    } catch {
      // storage full or blocked: the tour just opens on the first room next time
    }
  }, [report.id, selectedFloor, selectedRoom]);

  const [orderOpen, setOrderOpen] = useState(false);
  const handleSaveOrder = (floorOrder: string[], roomOrder: string[]) => {
    setOrderOpen(false);
    updateReportFields(workspace.id, report.id, { floorOrder, roomOrder })
      .then(() => onToast('تم حفظ الترتيب'))
      .catch(() => onToast('تعذر حفظ الترتيب'));
  };

  const activeFloorObj = useMemo(
    () => floorRoomTree.find((g) => g.floor === selectedFloor) || floorRoomTree[0],
    [floorRoomTree, selectedFloor]
  );

  const activeRoomName = activeFloorObj?.isSingleSpace
    ? activeFloorObj.floor
    : selectedRoom || activeFloorObj?.rooms[0] || activeFloorObj?.floor || 'الصالة';
  const activeRoomKey = `${selectedFloor}::${activeRoomName}`;
  const cleanRoomSet = useMemo(
    () => new Set(report.inspectedCleanRooms || []),
    [report.inspectedCleanRooms]
  );

  const getRoomSpaceType = (floor: string, room: string): SpaceType => {
    const saved = report.roomSpaceTypes?.[`${floor}::${room}`];
    if (saved && SPACE_TYPES.includes(saved)) return saved;
    return inferSpaceTypeFromRoom(floor, room);
  };

  const activeRoomSpaceType = getRoomSpaceType(selectedFloor, activeRoomName);
  // Whole library grouped by space type: always for projects without rooms, or via الإعدادات ← تخصيص
  const showAllSpaces = useShowAllLibrary(report);

  const showWholeLibrary = Boolean(accountCustom.showAllLibraryItems);
  const activeRoomOptions = useMemo(
    () => roomOptionsOf(report.roomOptions, selectedFloor, activeRoomName, activeFloorObj?.rooms || []),
    [report.roomOptions, selectedFloor, activeRoomName, activeFloorObj]
  );
  // Only what belongs in this place: the parapet is never offered in the yard
  const placeLibrary = useMemo(
    () =>
      showWholeLibrary
        ? notesLibrary
        : libraryForPlace(notesLibrary, activeRoomName, activeRoomSpaceType, Boolean(report.noRooms), activeRoomOptions),
    [showWholeLibrary, notesLibrary, activeRoomName, activeRoomSpaceType, report.noRooms, activeRoomOptions]
  );

  // Full coverage mode (الإعدادات ← تخصيص): every item in each space gets a note, a sound photo or «غير موجود»
  const fullCoverage = Boolean(accountCustom.fullCoverage);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [photosPageOpen, setPhotosPageOpen] = useState(false);
  const [soundTarget, setSoundTarget] = useState<CoverageItem | null>(null);
  const [leaveWarnOpen, setLeaveWarnOpen] = useState(false);
  const coverage = useMemo(
    () =>
      fullCoverage
        ? buildCoverage(
            floorRoomTree,
            notesLibrary,
            defects,
            report.soundComponents,
            getRoomSpaceType,
            Boolean(report.noRooms)
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fullCoverage, floorRoomTree, notesLibrary, defects, report.soundComponents, report.roomSpaceTypes, report.noRooms]
  );
  const coverageMissing = coverage.reduce((n, s) => n + s.missing, 0);
  const saveSoundMark = (key: string, mark: SoundComponentMark | null) => {
    const next = { ...(report.soundComponents || {}) };
    if (mark) next[key] = mark;
    else delete next[key];
    updateReportFields(workspace.id, report.id, { soundComponents: next }).catch(() =>
      onToast('تعذر حفظ التغطية')
    );
  };
  const handleCoveragePhoto = (item: CoverageItem) => {
    setSoundTarget(item);
    setTargetDefectId(null);
    setCameraPurpose('sound');
    setCameraOpen(true);
  };
  const handleBack = () => {
    if (fullCoverage && coverageMissing > 0) {
      setLeaveWarnOpen(true);
      return;
    }
    onBack();
  };

  // «تم رصدها»: notes already in this report · «سابقة»: project notes with no matching item
  const recordedNotes = useMemo(() => buildRecordedNotes(defects, notesLibrary), [defects, notesLibrary]);
  const pastLabel = linkedProject?.name || report.clientProjectName || undefined;
  const handleLinkProject = (projectId: string) => {
    const p = clientProjects.find((x) => x.id === projectId);
    if (!p) return;
    updateReportFields(workspace.id, report.id, {
      clientProjectId: p.id,
      clientProjectName: p.name,
    }).catch(() => {});
    onToast(`تم ربط التقرير بمشروع «${p.name}»`);
  };
  const handleReusePick = (item: ReuseNote) =>
    handleInstantSavePresetFinding(item.component, item.finding, item.key);

  // Helper: check if a room's spaceType has any components for a given section
  const spaceTypeHasSection = (spaceType: SpaceType, tab: PickerTab): boolean => {
    const comps = getPickerComponents(notesLibrary, spaceType, showAllSpaces);
    return comps.some((c) => getTabFindings(notesLibrary, c, tab).length > 0);
  };

  // Keep the last component open when moving to another floor/room, if it exists there
  // for the active section (so repeated notes on the same component need no re-pick)
  const keepComponentIfAvailable = (
    spaceType: SpaceType,
    comp: string | null | undefined,
    tab: PickerTab | null
  ): boolean => {
    if (!comp || !tab) return false;
    if (!getPickerComponents(notesLibrary, spaceType, showAllSpaces).includes(comp)) return false;
    return getTabFindings(notesLibrary, comp, tab).length > 0;
  };

  // Switch floor -> auto-select its first room (or itself if single-space)
  const handleSelectFloor = (floorName: string) => {
    const group = floorRoomTree.find((g) => g.floor === floorName);
    const nextRoom = group
      ? group.isSingleSpace
        ? group.floor
        : group.rooms[0] || group.floor
      : floorName;
    const nextSt = getRoomSpaceType(floorName, nextRoom);
    setSelectedFloor(floorName);
    setSelectedRoom(nextRoom);
    if (!keepComponentIfAvailable(nextSt, selectedComponent, selectedQuickSection)) {
      setSelectedComponent(null);
    }
    setAddingRoom(false);
    if (selectedQuickSection && !spaceTypeHasSection(nextSt, selectedQuickSection)) {
      setSelectedQuickSection(null);
    }
    if (!spaceTypeHasSection(nextSt, cameraQuickSection)) {
      const fallback = PICKER_TABS.find((s) => spaceTypeHasSection(nextSt, s)) || 'تشطيبات';
      setCameraQuickSection(fallback);
      setCameraQuickComponent('');
    } else if (!keepComponentIfAvailable(nextSt, cameraQuickComponent, cameraQuickSection)) {
      setCameraQuickComponent('');
    }
  };

  // Switch room (1 single tap) -> preserve section if supported in new room
  const handleSelectRoom = (roomName: string) => {
    const nextSt = getRoomSpaceType(selectedFloor, roomName);
    setSelectedRoom(roomName);
    if (!keepComponentIfAvailable(nextSt, selectedComponent, selectedQuickSection)) {
      setSelectedComponent(null);
    }
    if (selectedQuickSection && !spaceTypeHasSection(nextSt, selectedQuickSection)) {
      setSelectedQuickSection(null);
    }
    if (!spaceTypeHasSection(nextSt, cameraQuickSection)) {
      const fallback = PICKER_TABS.find((s) => spaceTypeHasSection(nextSt, s)) || 'تشطيبات';
      setCameraQuickSection(fallback);
      setCameraQuickComponent('');
    } else if (!keepComponentIfAvailable(nextSt, cameraQuickComponent, cameraQuickSection)) {
      setCameraQuickComponent('');
    }
  };

  const activeRoomDefects = useMemo(
    () => defects.filter((d) => isIn(d, selectedFloor, activeRoomName)),
    [defects, selectedFloor, activeRoomName]
  );

  const floorDefectCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of defects) {
      for (const f of new Set(defectLocations(d).map((l) => l.floor))) if (f) counts[f] = (counts[f] || 0) + 1;
    }
    return counts;
  }, [defects]);

  const roomDefectCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of defects) {
      for (const l of defectLocations(d)) {
        if (!l.floor || !l.room) continue;
        const key = `${l.floor}::${l.room}`;
        counts[key] = (counts[key] || 0) + 1;
      }
    }
    return counts;
  }, [defects]);

  const handleChangeRoomSpaceType = async (nextType: SpaceType) => {
    const nextMap = { ...(report.roomSpaceTypes || {}), [activeRoomKey]: nextType };
    setSelectedComponent(null);
    await updateReportFields(workspace.id, report.id, { roomSpaceTypes: nextMap });
    onToast(`تم تحديث نوع فراغ «${activeRoomName}» إلى ${nextType}`);
  };

  const handleToggleRoomClean = async (floor: string, room: string) => {
    const roomDefectsCount = defects.filter((d) => isIn(d, floor, room)).length;
    if (roomDefectsCount > 0) {
      onToast('هذه الغرفة تحتوي على ملاحظات مسجلة بالفعل');
      return;
    }
    const key = `${floor}::${room}`;
    const nextState = !cleanRoomSet.has(key);
    await toggleInspectedCleanRoom(workspace.id, report, floor, room, nextState);
    onToast(nextState ? `تم تسجيل «${room}» كفراغ سليم بدون ملاحظات` : `تم إلغاء تعليم «${room}»`);
  };

  const handleAddCustomFloor = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFloorName.trim();
    if (!clean) return;
    const existing = report.customFloors || [];
    const defaults = getDefaultFloorsForPropertyType(report.propertyType, report.noRooms);
    const nextHiddenFloors = (report.hiddenFloors || []).filter((f) => f !== clean);
    const nextCustomFloors =
      !existing.includes(clean) && !defaults.some((f) => f.floor === clean)
        ? [...existing, clean]
        : existing;

    await updateReportFields(workspace.id, report.id, {
      customFloors: nextCustomFloors,
      hiddenFloors: nextHiddenFloors,
      // Every floor starts with its stairs
      ...(!report.noRooms && !isSingleSpaceFloor(clean) && !floorRoomTree.some((g) => g.floor === clean)
        ? { customRooms: [...new Set([...(report.customRooms || []), `${clean}::الدرج`])] }
        : {}),
    });
    setSelectedFloor(clean);
    setSelectedRoom(report.noRooms || isSingleSpaceFloor(clean) ? clean : 'الدرج');
    setSelectedQuickSection(null);
    setSelectedComponent(null);
    setNewFloorName('');
    setAddingFloor(false);
    onToast(`تمت إضافة دور «${clean}»`);
  };

  const handleDeleteFloor = async (floor: string) => {
    const floorDefectCount = floorDefectCounts[floor] || 0;
    if (floorDefectCount > 0) {
      onToast(`لا يمكن حذف «${floor}» لوجود ${floorDefectCount} ملاحظة مسجلة فيه`);
      return;
    }
    const defaults = getDefaultFloorsForPropertyType(report.propertyType, report.noRooms);
    const isDefault = defaults.some((f) => f.floor === floor);
    const nextCustomFloors = (report.customFloors || []).filter((f) => f !== floor);
    const nextCustomRooms = (report.customRooms || []).filter(
      (entry) => !entry.startsWith(`${floor}::`)
    );
    const nextHiddenFloors = isDefault
      ? Array.from(new Set([...(report.hiddenFloors || []), floor]))
      : report.hiddenFloors || [];

    await updateReportFields(workspace.id, report.id, {
      customFloors: nextCustomFloors,
      customRooms: nextCustomRooms,
      hiddenFloors: nextHiddenFloors,
    });
    onToast(`تم حذف «${floor}»`);
  };

  // One write per room, each on top of the last: several rooms can be added in a row before the report reloads
  const roomFieldsRef = useRef<Pick<InspectionReport, 'customRooms' | 'hiddenRooms' | 'roomOrder' | 'roomSpaceTypes' | 'roomOptions'>>({});
  useEffect(() => {
    roomFieldsRef.current = {
      customRooms: report.customRooms,
      hiddenRooms: report.hiddenRooms,
      roomOrder: report.roomOrder,
      roomSpaceTypes: report.roomSpaceTypes,
      roomOptions: report.roomOptions,
    };
  }, [report.customRooms, report.hiddenRooms, report.roomOrder, report.roomSpaceTypes, report.roomOptions]);

  const handleSaveRoom = async (room: string, spaceType: SpaceType, options: RoomOptions) => {
    const key = `${selectedFloor}::${room}`;
    const now = roomFieldsRef.current;
    const isNew = !(activeFloorObj?.rooms || []).includes(room);
    const next = {
      customRooms: isNew ? [...new Set([...(now.customRooms || []), key])] : now.customRooms || [],
      hiddenRooms: (now.hiddenRooms || []).filter((k) => k !== key),
      // Rooms stay in the order they were added, which is the order they are walked
      ...(isNew
        ? {
            roomOrder: [
              ...new Set([
                ...(now.roomOrder || []).filter((k) => k !== key),
                ...(activeFloorObj?.rooms || []).map((r) => `${selectedFloor}::${r}`),
                key,
              ]),
            ],
          }
        : {}),
      roomSpaceTypes: { ...(now.roomSpaceTypes || {}), [key]: spaceType },
      roomOptions: { ...(now.roomOptions || {}), [key]: options },
    };
    roomFieldsRef.current = { ...now, ...next };
    await updateReportFields(workspace.id, report.id, next);
    if (isNew) setSelectedComponent(null);
    setSelectedRoom(room);
    // The stops may have changed with the choices: the room is walked from its start
    const { [key]: _at, ...at } = guideState.at;
    const { [key]: _finished, ...finished } = guideState.finished;
    if (!isNew) updateGuide({ ...guideState, at, finished });
    onToast(isNew ? `تمت إضافة «${room}»` : `حُفظت خيارات «${room}»`);
  };

  const handleDeleteRoom = async (floor: string, room: string) => {
    const roomDefectCount = defects.filter((d) => isIn(d, floor, room)).length;
    if (roomDefectCount > 0) {
      onToast(`لا يمكن حذف «${room}» لوجود ${roomDefectCount} ملاحظة مسجلة فيها`);
      return;
    }
    const key = `${floor}::${room}`;
    const defaults = getDefaultFloorsForPropertyType(report.propertyType, report.noRooms);
    const isDefaultRoom = defaults.some((f) => f.floor === floor && f.rooms.includes(room));
    const nextCustomRooms = (report.customRooms || []).filter((entry) => entry !== key);
    const nextHiddenRooms = isDefaultRoom
      ? Array.from(new Set([...(report.hiddenRooms || []), key]))
      : report.hiddenRooms || [];

    await updateReportFields(workspace.id, report.id, {
      customRooms: nextCustomRooms,
      hiddenRooms: nextHiddenRooms,
    });
    onToast(`تم حذف «${room}»`);
  };

  const handleNextRoom = () => {
    if (!activeFloorObj) return;
    const rooms = activeFloorObj.rooms;
    const idx = rooms.indexOf(activeRoomName);
    if (!activeFloorObj.isSingleSpace && idx >= 0 && idx < rooms.length - 1) {
      handleSelectRoom(rooms[idx + 1]);
      return;
    }
    const floorIdx = floorRoomTree.findIndex((f) => f.floor === selectedFloor);
    const nextFloor = floorRoomTree[(floorIdx + 1) % floorRoomTree.length];
    if (nextFloor) {
      handleSelectFloor(nextFloor.floor);
    }
  };

  // Guided walk (مود التوجيه): item by item inside the room, then the next room
  const [guideState, setGuideState] = useState<GuideProgress>(() => readGuide(report.id));
  const updateGuide = (next: GuideProgress) => {
    setGuideState(next);
    writeGuide(report.id, next);
  };
  const guideSteps = useMemo(
    () => buildGuideSteps(notesLibrary, activeRoomName, activeRoomSpaceType, Boolean(report.noRooms), activeRoomOptions),
    [notesLibrary, activeRoomName, activeRoomSpaceType, report.noRooms, activeRoomOptions]
  );
  const guideAt = Math.min(guideState.at[activeRoomKey] || 0, guideSteps.length);
  const guideFinished = guideState.finished[activeRoomKey] || [];
  const goToGuideStop = (at: number, finished = guideFinished) =>
    updateGuide({
      ...guideState,
      at: { ...guideState.at, [activeRoomKey]: Math.max(0, at) },
      finished: { ...guideState.finished, [activeRoomKey]: finished },
    });
  /** «تم»: on to the next stop still open, coming back to the skipped ones before the room is done. */
  const finishGuideStop = () => {
    const finished = [...new Set([...guideFinished, guideSteps[guideAt].label])];
    goToGuideStop(nextOpenStop(guideSteps, finished, guideAt), finished);
  };
  // Free and voice notes taken during a stop are filed under that stop's first item
  const guideComponent = guideState.on ? guideSteps[guideAt]?.component : undefined;
  useEffect(() => {
    if (!guideComponent) return;
    const section = getFindingsForComponent(notesLibrary, guideComponent)[0]?.section;
    setCameraQuickSection(getPickerTab(guideComponent, section));
    setCameraQuickComponent(guideComponent);
  }, [guideComponent, activeRoomKey, notesLibrary]);
  const nextRoomLabel = (() => {
    const rooms = activeFloorObj && !activeFloorObj.isSingleSpace ? activeFloorObj.rooms : [];
    const next = rooms[rooms.indexOf(activeRoomName) + 1];
    if (next && rooms.includes(activeRoomName)) return next;
    const floor = floorRoomTree[floorRoomTree.findIndex((f) => f.floor === selectedFloor) + 1];
    if (!floor) return null; // last room of the last floor
    return floor.isSingleSpace || !floor.rooms[0] ? floor.floor : `${floor.floor} · ${floor.rooms[0]}`;
  })();

  // Open camera for a new defect
  const handleOpenQuickCamera = () => {
    setTargetDefectId(null);
    setEditingDefectId(null);
    setPrefillComponent(selectedComponent || undefined);
    setSnappedPhotos([]);
    setCameraPurpose('new');
    setCameraOpen(true);
  };

  // Open modal directly to create a custom note (Title required, rest optional)
  const handleOpenNewNoteModal = () => {
    setTargetDefectId(null);
    setEditingDefectId(null);
    setPrefillComponent(selectedComponent || undefined);
    setSnappedPhotos([]);
    setDefectSheetOpen(true);
  };

  // Section with no ready components → «أخرى» is taken automatically (write a note or shoot first)
  const OTHER_COMPONENT = 'أخرى';
  const handleAddOtherNote = (tab: PickerTab, via: 'write' | 'camera', component?: string) => {
    const target = component || OTHER_COMPONENT;
    setTargetDefectId(null);
    setEditingDefectId(null);
    setSelectedComponent(target);
    setPrefillComponent(target);
    setSnappedPhotos([]);
    if (via === 'camera') {
      setCameraQuickSection(tab);
      setCameraQuickComponent(target);
      setCameraPurpose('new');
      setCameraOpen(true);
    } else {
      setDefectSheetOpen(true);
    }
  };

  // Open modal to edit an existing saved defect (with Delete button)
  const handleOpenEditDefect = (defect: DefectItem) => {
    setTargetDefectId(null);
    setEditingDefectId(defect.id);
    setSnappedPhotos([]);
    setDefectSheetOpen(true);
  };

  // Open in-app camera to append 1+ photos to an already-saved defect
  const handleOpenAppendPhotos = (defect: DefectItem) => {
    const existingCount = getDefectPhotos(defect).length;
    if (existingCount >= MAX_DEFECT_PHOTOS) {
      onToast(`الحد الأقصى ${MAX_DEFECT_PHOTOS} صورة للملاحظة الواحدة`);
      return;
    }
    setTargetDefectId(defect.id);
    setSnappedPhotos([]);
    setCameraPurpose('append');
    setCameraOpen(true);
  };

  // One-tap instant save for preset library findings (keeps Floor, Room & Section selected!)
  const handleInstantSavePresetFinding = async (
    comp: string,
    finding: LibraryFindingItem,
    key: string
  ) => {
    if (savingPresetKey) return;
    setSavingPresetKey(key);
    try {
      const section = normalizeSection(finding.section);
      const actionType = normalizeActionType(finding.actionType);
      const findingType = normalizeFindingType(finding.findingType);

      const newDefectId = await addDefectToReport(workspace.id, report.id, {
        floor: selectedFloor,
        room: activeRoomName,
        component: comp,
        category: section,
        section,
        actionType,
        findingType,
        title: finding.title.slice(0, 180),
        description: (finding.description || '').slice(0, 2000),
        sbcCode: (finding.reference || '').slice(0, 60),
        severity: actionTypeToLegacySeverity(actionType),
        recommendation: (finding.recommendation || '').slice(0, 1500),
        resolutionStatus: 'open',
        reviewComment: '',
        photoId: '',
        photoUrl: '',
        photoStoragePath: '',
        photoSyncState: 'synced',
        photos: [],
        afterPhotoId: '',
        afterPhotoUrl: '',
        afterPhotoStoragePath: '',
        afterPhotoSyncState: 'synced',
        annotations: [],
        orderIndex: defects.length,
      });

      const cleanKey = `${selectedFloor}::${activeRoomName}`;
      if (cleanRoomSet.has(cleanKey)) {
        await toggleInspectedCleanRoom(
          workspace.id,
          report,
          selectedFloor,
          activeRoomName,
          false
        ).catch(() => {});
      }

      setJustSavedKey(key);
      window.setTimeout(() => {
        setJustSavedKey((curr) => (curr === key ? null : curr));
      }, 1800);

      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      setUndoBanner({
        defectId: newDefectId,
        title: finding.title,
        floor: selectedFloor,
        room: activeRoomName,
      });
      undoTimerRef.current = window.setTimeout(() => {
        setUndoBanner(null);
      }, 6500);
    } finally {
      setSavingPresetKey(null);
    }
  };

  const handleUndoQuickSave = async () => {
    if (!undoBanner) return;
    const toDelete = undoBanner;
    setUndoBanner(null);
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    await deleteDefectItem(workspace.id, report.id, toDelete.defectId);
    onToast('تم التراجع وحذف الملاحظة');
  };

  // Camera-First instant save for preset library finding (keeps camera open + remembers section & component!)
  const handleCameraQuickSavePreset = async (
    comp: string,
    finding: LibraryFindingItem,
    capturedPhotos: CapturedFieldPhoto[]
  ) => {
    const section = normalizeSection(finding.section);
    const actionType = normalizeActionType(finding.actionType);
    const findingType = normalizeFindingType(finding.findingType);
    const defectPhotos: DefectPhoto[] = capturedPhotos.slice(0, MAX_DEFECT_PHOTOS).map((p) => ({
      id: p.id,
      url: p.downloadUrl || `local://${p.id}`,
      storagePath: p.storagePath || '',
      syncState: p.syncState,
      createdAt: p.createdAt,
    }));
    const primary = defectPhotos[0];

    const newDefectId = await addDefectToReport(workspace.id, report.id, {
      floor: selectedFloor,
      room: activeRoomName,
      component: comp,
      category: section,
      section,
      actionType,
      findingType,
      title: finding.title.slice(0, 180),
      description: (finding.description || '').slice(0, 2000),
      sbcCode: (finding.reference || '').slice(0, 60),
      severity: actionTypeToLegacySeverity(actionType),
      recommendation: (finding.recommendation || '').slice(0, 1500),
      resolutionStatus: 'open',
      reviewComment: '',
      photoId: primary?.id || '',
      photoUrl: primary?.url || '',
      photoStoragePath: primary?.storagePath || '',
      photoSyncState: primary?.syncState || 'synced',
      photos: defectPhotos,
      afterPhotoId: '',
      afterPhotoUrl: '',
      afterPhotoStoragePath: '',
      afterPhotoSyncState: 'synced',
      annotations: [],
      orderIndex: defects.length,
      fromTour: true,
    });

    await Promise.all(
      defectPhotos.map((p, index) =>
        bindQueuedPhotoToDefect(p.id, newDefectId, index === 0 ? 'before' : 'gallery')
      )
    );

    const cleanKey = `${selectedFloor}::${activeRoomName}`;
    if (cleanRoomSet.has(cleanKey)) {
      await toggleInspectedCleanRoom(workspace.id, report, selectedFloor, activeRoomName, false).catch(
        () => {}
      );
    }

    // Remember section & component for the next photo in this room
    setCameraQuickSection(getPickerTab(comp, section));
    setCameraQuickComponent(comp);

    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoBanner({
      defectId: newDefectId,
      title: finding.title,
      floor: selectedFloor,
      room: activeRoomName,
    });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoBanner(null);
    }, 5500);
  };

  // Camera-First instant save for personal phrasebook template (preserves isCustom if still uncompleted)
  const handleCameraQuickSavePhrasebookTemplate = async (
    template: PhrasebookTemplate,
    capturedPhotos: CapturedFieldPhoto[]
  ) => {
    const section = normalizeSection(template.section || template.category);
    const actionType = normalizeActionType(template.actionType, template.severity);
    const findingType = normalizeFindingType(template.findingType);
    const comp = template.component || cameraQuickComponent || '';

    const defectPhotos: DefectPhoto[] = capturedPhotos.slice(0, MAX_DEFECT_PHOTOS).map((p) => ({
      id: p.id,
      url: p.downloadUrl || `local://${p.id}`,
      storagePath: p.storagePath || '',
      syncState: p.syncState,
      createdAt: p.createdAt,
    }));
    const primary = defectPhotos[0];

    const newDefectId = await addDefectToReport(workspace.id, report.id, {
      floor: selectedFloor,
      room: activeRoomName,
      component: comp,
      category: section,
      section,
      actionType,
      findingType,
      title: template.title.slice(0, 180),
      description: (template.description || '').slice(0, 2000),
      sbcCode: (template.sbcCode || '').slice(0, 60),
      severity: actionTypeToLegacySeverity(actionType),
      recommendation: (template.recommendation || '').slice(0, 1500),
      resolutionStatus: 'open',
      reviewComment: '',
      photoId: primary?.id || '',
      photoUrl: primary?.url || '',
      photoStoragePath: primary?.storagePath || '',
      photoSyncState: primary?.syncState || 'synced',
      photos: defectPhotos,
      afterPhotoId: '',
      afterPhotoUrl: '',
      afterPhotoStoragePath: '',
      afterPhotoSyncState: 'synced',
      annotations: [],
      orderIndex: defects.length,
      fromTour: true,
      ...(template.isCustom ? { isCustom: true } : {}),
    });

    await Promise.all(
      defectPhotos.map((p, index) =>
        bindQueuedPhotoToDefect(p.id, newDefectId, index === 0 ? 'before' : 'gallery')
      )
    );

    const cleanKey = `${selectedFloor}::${activeRoomName}`;
    if (cleanRoomSet.has(cleanKey)) {
      await toggleInspectedCleanRoom(workspace.id, report, selectedFloor, activeRoomName, false).catch(
        () => {}
      );
    }

    setCameraQuickSection(getPickerTab(comp, section));
    if (comp) setCameraQuickComponent(comp);

    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoBanner({
      defectId: newDefectId,
      title: template.title,
      floor: selectedFloor,
      room: activeRoomName,
    });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoBanner(null);
    }, 5500);
  };

  // Camera-First instant save for custom typed title (marks isCustom: true + adds to personal phrasebook if new!)
  const handleCameraQuickSaveCustom = async (
    rawTitle: string,
    section: SectionName,
    comp: string,
    capturedPhotos: CapturedFieldPhoto[],
    opts?: { withVoice?: boolean; placeholderTitle?: boolean }
  ) => {
    const cleanTitle = rawTitle.trim();
    if (!cleanTitle) return;

    const defectPhotos: DefectPhoto[] = capturedPhotos.slice(0, MAX_DEFECT_PHOTOS).map((p) => ({
      id: p.id,
      url: p.downloadUrl || `local://${p.id}`,
      storagePath: p.storagePath || '',
      syncState: p.syncState,
      createdAt: p.createdAt,
    }));
    const primary = defectPhotos[0];

    const newDefectId = await addDefectToReport(workspace.id, report.id, {
      floor: selectedFloor,
      room: activeRoomName,
      component: comp || '',
      category: section,
      section,
      actionType: 'لازم',
      findingType: 'عيب',
      title: cleanTitle.slice(0, 180),
      description: '',
      sbcCode: '',
      severity: actionTypeToLegacySeverity('لازم'),
      recommendation: '',
      resolutionStatus: 'open',
      reviewComment: '',
      photoId: primary?.id || '',
      photoUrl: primary?.url || '',
      photoStoragePath: primary?.storagePath || '',
      photoSyncState: primary?.syncState || 'synced',
      photos: defectPhotos,
      afterPhotoId: '',
      afterPhotoUrl: '',
      afterPhotoStoragePath: '',
      afterPhotoSyncState: 'synced',
      annotations: [],
      orderIndex: defects.length,
      ...(opts?.placeholderTitle ? {} : { fromTour: true }),
      isCustom: true,
    });

    // Add to personal workspace phrasebook with isCustom: true if not already present
    const targetNormTitle = normalizeArabicKey(cleanTitle);
    const targetComp = (comp || '').trim();
    const alreadyExistsInPhrasebook = customPhrasebook.some(
      (t) =>
        normalizeArabicKey(t.title) === targetNormTitle &&
        normalizeSection(t.section || t.category) === section &&
        (t.component || '').trim() === targetComp
    );
    // A placeholder title («أخرى», voice note) is not a phrase worth keeping in the personal library
    if (!alreadyExistsInPhrasebook && !opts?.placeholderTitle) {
      addCustomPhrasebookTemplate(workspace.id, {
        title: cleanTitle,
        section,
        component: targetComp,
        actionType: 'لازم',
        findingType: 'عيب',
        description: '',
        recommendation: '',
        sbcCode: '',
        isCustom: true,
      }).catch(() => {});
    }

    await Promise.all(
      defectPhotos.map((p, index) =>
        bindQueuedPhotoToDefect(p.id, newDefectId, index === 0 ? 'before' : 'gallery')
      )
    );

    const cleanKey = `${selectedFloor}::${activeRoomName}`;
    if (cleanRoomSet.has(cleanKey)) {
      await toggleInspectedCleanRoom(workspace.id, report, selectedFloor, activeRoomName, false).catch(
        () => {}
      );
    }

    setCameraQuickSection(getPickerTab(comp, section));
    if (comp) setCameraQuickComponent(comp);

    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoBanner({
      defectId: newDefectId,
      title: cleanTitle,
      floor: selectedFloor,
      room: activeRoomName,
    });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoBanner(null);
    }, 5500);
    promptVoiceFor(newDefectId, cleanTitle, Boolean(opts?.withVoice));
  };

  const handleCameraDone = async (captured: CapturedFieldPhoto[]) => {
    setCameraOpen(false);

    // 0. Full coverage: sound (سليم) photo of an item with no note
    if (cameraPurpose === 'sound') {
      const shot = captured[0];
      if (shot && soundTarget) {
        saveSoundMark(soundTarget.key, {
          photoId: shot.id,
          photoUrl: shot.downloadUrl || `local://${shot.id}`,
          at: Date.now(),
        });
        onToast(`تم تصوير «${soundTarget.component}» سليم`);
      }
      setSoundTarget(null);
      setCameraPurpose('new');
      return;
    }

    // 1. Follow-up "after repair" photo (revisit only)
    if (cameraPurpose === 'after' && targetDefect) {
      const shot = captured[0];
      if (shot) {
        await updateDefectItem(workspace.id, report.id, targetDefect.id, {
          afterPhotoId: shot.id,
          afterPhotoUrl: shot.downloadUrl || `local://${shot.id}`,
          afterPhotoStoragePath: shot.storagePath || '',
          afterPhotoSyncState: shot.syncState,
          resolutionStatus: 'resolved',
        });
        await bindQueuedPhotoToDefect(shot.id, targetDefect.id, 'after');
        onToast('تم حفظ صورة بعد الإصلاح وتحديث حالة المتابعة');
      }
      setTargetDefectId(null);
      return;
    }

    // 2. Append 1+ photos to an already-saved defect
    if (cameraPurpose === 'append' && targetDefect) {
      if (captured.length > 0) {
        const existing = getDefectPhotos(targetDefect);
        const remaining = Math.max(0, MAX_DEFECT_PHOTOS - existing.length);
        const added: DefectPhoto[] = captured.slice(0, remaining).map((p) => ({
          id: p.id,
          url: p.downloadUrl || `local://${p.id}`,
          storagePath: p.storagePath || '',
          syncState: p.syncState,
          createdAt: p.createdAt,
        }));
        const merged = [...existing, ...added].slice(0, MAX_DEFECT_PHOTOS);
        const primary = merged[0];

        await updateDefectItem(workspace.id, report.id, targetDefect.id, {
          photos: merged,
          photoId: primary?.id || '',
          photoUrl: primary?.url || '',
          photoStoragePath: primary?.storagePath || '',
          photoSyncState: primary?.syncState || 'synced',
        });

        await Promise.all(
          added.map((p, idx) =>
            bindQueuedPhotoToDefect(
              p.id,
              targetDefect.id,
              existing.length === 0 && idx === 0 ? 'before' : 'gallery'
            )
          )
        );
        onToast(`تمت إضافة ${added.length} صورة للملاحظة`);
      }
      setTargetDefectId(null);
      return;
    }

    // 3. Returned from adding photos inside Create/Edit modal
    if (cameraPurpose === 'sheet') {
      setSnappedPhotos(captured);
      setDefectSheetOpen(true);
      return;
    }

    // 4. New defect camera flow -> open Create modal with captured photos
    setSnappedPhotos(captured);
    setEditingDefectId(null);
    setDefectSheetOpen(true);
  };

  const handleDefectSaved = (action: 'camera' | 'room', mode: 'create' | 'edit') => {
    setDefectSheetOpen(false);
    setSnappedPhotos([]);
    setEditingDefectId(null);
    onToast(mode === 'edit' ? 'تم حفظ تعديلات الملاحظة' : 'تم حفظ الملاحظة بنجاح');
    if (action === 'camera') {
      setCameraPurpose('new');
      setCameraOpen(true);
    }
  };

  const cameraMaxPhotos = useMemo(() => {
    if (cameraPurpose === 'append' && targetDefect) {
      return Math.max(1, MAX_DEFECT_PHOTOS - getDefectPhotos(targetDefect).length);
    }
    if (cameraPurpose === 'sheet' && editingDefect) {
      return Math.max(1, MAX_DEFECT_PHOTOS - getDefectPhotos(editingDefect).length);
    }
    return MAX_DEFECT_PHOTOS;
  }, [cameraPurpose, targetDefect, editingDefect]);

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] flex flex-col">
      {/* Compact Sticky Top App Bar */}
      <header className="sticky top-0 z-30 pt-safe bg-white/95 dark:bg-[#131C24]/95 backdrop-blur-md border-b border-[#E2E8F0] dark:border-[#243240]">
        <div className="max-w-3xl mx-auto px-3 h-[50px] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleBack}
            className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-[#334155] dark:text-[#CBD5E1] active:bg-[#F1F4F6] dark:active:bg-[#1E293B]"
            aria-label="العودة للزيارات"
          >
            <ArrowRight className="w-5 h-5" />
          </button>

          <div className="flex-1 min-w-0 text-center">
            <div className="text-sm font-display font-bold truncate">{report.title}</div>
            <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate">
              {defects.length} ملاحظة · {cleanRoomSet.size} فراغ سليم
              {isRevisit ? ' · زيارة مراجعة' : ''}
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {fullCoverage && (
              <button
                type="button"
                onClick={() => setCoverageOpen(true)}
                className={`min-h-[34px] px-2.5 rounded-xl flex items-center gap-1 text-[11px] font-semibold border ${
                  coverageMissing === 0
                    ? 'bg-[#ECFDF5] dark:bg-[#052E16]/50 border-[#16A34A]/30 text-[#16A34A]'
                    : 'bg-[#FEF3C7] dark:bg-[#291C0B] border-[#D97706]/40 text-[#B45309] dark:text-[#FCD34D]'
                }`}
                title="التغطية الكاملة"
              >
                <ListChecks className="w-3.5 h-3.5" />
                <span>{coverageMissing === 0 ? '✓' : `باقي ${coverageMissing}`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setPhotosPageOpen(true)}
              className="min-h-[34px] px-2.5 rounded-xl flex items-center gap-1 text-[11px] font-semibold border bg-[#ECFDF5] dark:bg-[#052E16]/50 border-[#16A34A]/30 text-[#0F5C4D] dark:text-[#34D399]"
              title="صفحة الصور: كتابة الملاحظات وترتيبها"
            >
              <Images className="w-4 h-4 shrink-0" />
              <span>الصور</span>
            </button>
            <button
              type="button"
              onClick={onOpenSyncTab}
              className={`min-h-[34px] px-2.5 rounded-xl flex items-center justify-center gap-1 text-[11px] font-semibold border transition-colors ${
                isServerUnsynced
                  ? 'bg-[#FEF3C7] dark:bg-[#291C0B] border-[#D97706]/40 text-[#B45309] dark:text-[#FCD34D]'
                  : 'bg-[#ECFDF5] dark:bg-[#052E16]/50 border-[#16A34A]/30 text-[#0F5C4D] dark:text-[#34D399]'
              }`}
              aria-label="حالة المزامنة مع السيرفر"
              title={isServerUnsynced ? 'محفوظ بالجهاز — السيرفر غير محدّث بعد' : 'السيرفر محدّث'}
            >
              {isServerUnsynced ? (
                <>
                  <CloudOff className="w-3.5 h-3.5 shrink-0" />
                  <span>غير محدّث</span>
                  {pendingPhotosCount > 0 && (
                    <span className="font-mono text-[10px] tabular-nums">({pendingPhotosCount})</span>
                  )}
                </>
              ) : (
                <Cloud className="w-4 h-4 shrink-0" />
              )}
            </button>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#334155] dark:text-[#FCD34D] active:bg-[#F1F4F6] dark:active:bg-[#1E293B]"
              aria-label={darkMode ? 'تبديل للوضع النهاري' : 'تبديل للوضع الداكن للأقبية'}
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Row 1: Floor Chips (Always visible) */}
        <div className="border-t border-[#F1F4F6] dark:border-[#1E293B]">
          <div className="max-w-3xl mx-auto px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {floorRoomTree.map((group) => {
              const floorDefects = floorDefectCounts[group.floor] || 0;
              // Progress: a space is done once it has a note or is marked clean (سليم)
              const spaces = group.rooms.length > 0 ? group.rooms : [group.floor];
              const doneSpaces = spaces.filter(
                (rm) =>
                  cleanRoomSet.has(`${group.floor}::${rm}`) ||
                  (roomDefectCounts[`${group.floor}::${rm}`] || 0) > 0
              ).length;
              const allDone = doneSpaces === spaces.length;
              const pct = Math.round((doneSpaces / spaces.length) * 100);
              const isActive = selectedFloor === group.floor;
              return (
                <button
                  key={group.floor}
                  type="button"
                  onClick={() => handleSelectFloor(group.floor)}
                  title={`${doneSpaces} من ${spaces.length} فراغ`}
                  className={`relative overflow-hidden min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-[#0F5C4D] text-white'
                      : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]'
                  }`}
                >
                  <span>{group.floor}</span>
                  {spaces.length > 1 || doneSpaces > 0 ? (
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        allDone
                          ? isActive
                            ? 'text-white'
                            : 'text-[#16A34A] dark:text-[#4ADE80]'
                          : isActive
                          ? 'text-white/85'
                          : 'text-[#64748B] dark:text-[#94A3B8]'
                      }`}
                    >
                      {allDone ? '✓' : ''}
                      {spaces.length > 1 ? `${doneSpaces}/${spaces.length}` : ''}
                      {floorDefects > 0 ? ` · ${floorDefects}` : ''}
                    </span>
                  ) : null}
                  {/* Floor progress bar */}
                  <span
                    aria-hidden="true"
                    className={`absolute bottom-0 right-0 h-[3px] ${
                      allDone ? 'bg-[#16A34A]' : isActive ? 'bg-white/80' : 'bg-[#0F5C4D]/70'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setAddingFloor((v) => !v);
                setAddingRoom(false);
              }}
              className="min-h-[36px] px-2.5 rounded-xl border border-dashed border-[#0F5C4D]/50 text-[#0F5C4D] dark:text-[#34D399] text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>دور</span>
            </button>
            <button
              type="button"
              onClick={() => setOrderOpen(true)}
              className="min-h-[36px] px-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-[#475569] dark:text-[#CBD5E1] text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              <span>ترتيب</span>
            </button>
          </div>
        </div>

        {/* Row 2: Room Chips for Selected Floor ONLY (hidden on single-space floors الموقع العام & السطح) */}
        {activeFloorObj && !activeFloorObj.isSingleSpace && (
          <div className="border-t border-[#F1F4F6] dark:border-[#1E293B] bg-[#F8F9FA]/70 dark:bg-[#0B1117]/60">
            <div className="max-w-3xl mx-auto px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {activeFloorObj.rooms.map((rm) => {
                const isAct = rm === activeRoomName;
                const cnt = defects.filter((d) => isIn(d, selectedFloor, rm)).length;
                const isClean = cleanRoomSet.has(`${selectedFloor}::${rm}`);
                return (
                  <button
                    key={rm}
                    type="button"
                    onClick={() => handleSelectRoom(rm)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors flex items-center gap-1 ${
                      isAct
                        ? 'bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A]'
                        : 'bg-white dark:bg-[#131C24] text-[#475569] dark:text-[#CBD5E1] border border-[#E2E8F0] dark:border-[#243240]'
                    }`}
                  >
                    <span>{rm}</span>
                    {cnt > 0 ? (
                      <span className="font-mono text-[10px] opacity-80">({cnt})</span>
                    ) : isClean ? (
                      <span className="text-[10px] text-[#16A34A] dark:text-[#4ADE80]">✓</span>
                    ) : null}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setAddingRoom(true);
                  setAddingFloor(false);
                }}
                className="min-h-[34px] px-2.5 rounded-lg border border-dashed border-[#0F5C4D]/50 text-[#0F5C4D] dark:text-[#34D399] text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>غرفة</span>
              </button>
            </div>
          </div>
        )}

        {/* Inline Add Floor Form */}
        {addingFloor && (
          <form
            onSubmit={handleAddCustomFloor}
            className="max-w-3xl mx-auto px-3 py-2 border-t border-[#E2E8F0] dark:border-[#243240] flex items-center gap-2"
          >
            <input
              autoFocus
              type="text"
              value={newFloorName}
              onChange={(e) => setNewFloorName(e.target.value)}
              placeholder="اسم الدور الجديد (مثال: القبو، الدور الثاني...)"
              className="flex-1 min-h-[38px] px-3 rounded-xl border border-[#0F5C4D] bg-white dark:bg-[#0B1117] text-xs focus:outline-none"
            />
            <button
              type="submit"
              className="min-h-[38px] px-3.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold shrink-0"
            >
              إضافة
            </button>
            <button
              type="button"
              onClick={() => setAddingFloor(false)}
              className="min-w-[36px] min-h-[38px] rounded-xl text-[#64748B] flex items-center justify-center"
              aria-label="إلغاء"
            >
              <X className="w-4 h-4" />
            </button>
          </form>
        )}

      </header>

      {(addingRoom || editingRoom) && activeFloorObj && !activeFloorObj.isSingleSpace && (
        <FieldRoomSheet
          floor={selectedFloor}
          rooms={activeFloorObj.rooms}
          editing={
            editingRoom ? { room: activeRoomName, spaceType: activeRoomSpaceType, options: activeRoomOptions } : undefined
          }
          onSave={handleSaveRoom}
          onClose={() => {
            setAddingRoom(false);
            setEditingRoom(false);
          }}
        />
      )}

      {orderOpen && (
        <FieldPlacesOrderSheet
          tree={floorRoomTree}
          currentFloor={selectedFloor}
          onSave={handleSaveOrder}
          onClose={() => setOrderOpen(false)}
        />
      )}

      {/* Main Mobile Workspace — Opens Directly on Quick Entry */}
      <main className="flex-1 w-full max-w-3xl mx-auto px-3.5 pt-3.5 pb-28 space-y-3.5">
        {/* Active Room Card + Quick Entry (default) or Detailed Entry (side button) */}
        <section className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="text-base font-display font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                  {activeRoomName}
                </h2>
                <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  · {activeRoomSpaceType}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activeFloorObj && !activeFloorObj.isSingleSpace && (
                <button
                  type="button"
                  onClick={() => setEditingRoom(true)}
                  className="min-h-[34px] px-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#475569] dark:text-[#CBD5E1] text-[11px] font-semibold"
                >
                  خيارات الغرفة
                </button>
              )}
              {/* Small side button: Detailed Entry hidden behind toggle */}
              <button
                type="button"
                onClick={() => {
                  const nextMode = entryMode === 'quick' ? 'detailed' : 'quick';
                  setEntryMode(nextMode);
                  setSelectedComponent(null);
                  if (nextMode === 'quick') setSelectedQuickSection(null);
                }}
                className={`min-h-[34px] px-2.5 rounded-xl border text-[11px] font-semibold flex items-center gap-1 transition-colors ${
                  entryMode === 'detailed'
                    ? 'border-[#0F5C4D] bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399]'
                    : 'border-[#CBD5E1] dark:border-[#334155] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#475569] dark:text-[#CBD5E1]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{entryMode === 'quick' ? 'التعبئة المتخصصة' : 'التعبئة السريعة'}</span>
              </button>

              {activeRoomDefects.length === 0 && (
                <button
                  type="button"
                  onClick={() => handleToggleRoomClean(selectedFloor, activeRoomName)}
                  className={`min-h-[34px] px-2.5 rounded-xl text-xs font-semibold flex items-center gap-1 transition-colors ${
                    cleanRoomSet.has(activeRoomKey)
                      ? 'bg-[#16A34A] text-white'
                      : 'border border-[#CBD5E1] dark:border-[#334155] text-[#334155] dark:text-[#CBD5E1]'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{cleanRoomSet.has(activeRoomKey) ? 'سليم ✓' : 'سليم'}</span>
                </button>
              )}

              {/* Discreet Delete button for empty room or empty single-space floor */}
              {activeRoomDefects.length === 0 &&
                (activeFloorObj?.isSingleSpace
                  ? floorRoomTree.length > 1
                  : (activeFloorObj?.rooms.length || 0) > 1) && (
                  <button
                    type="button"
                    onClick={() =>
                      activeFloorObj?.isSingleSpace
                        ? handleDeleteFloor(selectedFloor)
                        : handleDeleteRoom(selectedFloor, activeRoomName)
                    }
                    className="min-w-[34px] min-h-[34px] rounded-xl border border-[#E2E8F0] dark:border-[#334155] text-[#94A3B8] hover:text-[#DC2626] flex items-center justify-center"
                    title={`حذف ${activeRoomName}`}
                    aria-label={`حذف ${activeRoomName}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
            </div>
          </div>

          {entryMode === 'quick' ? (
            <FieldQuickEntryPanel
              notesLibrary={placeLibrary}
              roomSpaceType={activeRoomSpaceType}
              showAllSpaces
              selectedSection={selectedQuickSection}
              selectedComponent={selectedComponent}
              justSavedKey={justSavedKey}
              savingPresetKey={savingPresetKey}
              onSelectSection={setSelectedQuickSection}
              onSelectComponent={setSelectedComponent}
              onInstantSaveFinding={handleInstantSavePresetFinding}
              onAddOtherNote={handleAddOtherNote}
              reuse={{
                recorded: recordedNotes,
                past: pastNotes,
                pastLabel,
                projects: clientProjects.map((p) => ({ id: p.id, name: p.name })),
                onLinkProject: handleLinkProject,
                onPick: handleReusePick,
              }}
            />
          ) : (
            <FieldDetailedEntryPanel
              notesLibrary={notesLibrary}
              roomSpaceType={activeRoomSpaceType}
              showAllSpaces={showAllSpaces}
              selectedComponent={selectedComponent}
              justSavedKey={justSavedKey}
              savingPresetKey={savingPresetKey}
              onChangeRoomSpaceType={handleChangeRoomSpaceType}
              onSelectComponent={setSelectedComponent}
              onInstantSaveFinding={handleInstantSavePresetFinding}
            />
          )}
        </section>

        {/* Standalone Button: Register New Custom Note (Opens Modal) */}
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-display font-bold text-[#475569] dark:text-[#94A3B8]">
            ملاحظات {activeRoomName} ({activeRoomDefects.length})
          </h3>
          <button
            type="button"
            onClick={handleOpenNewNoteModal}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-[#0B463B] active:scale-[0.98] transition-transform shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل ملاحظة جديدة</span>
          </button>
        </div>

        {/* Recorded Room Defects (Tap card to Edit/Delete; small Camera button to add photos) */}
        {activeRoomDefects.length === 0 ? (
          <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-6 text-center space-y-1.5">
            <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F1F5F9]">
              لا توجد ملاحظات مسجلة في {activeRoomName} بعد
            </div>
            <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              اختر القسم والبند أعلاه للتسجيل الفوري، أو اضغط «تسجيل ملاحظة جديدة».
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {activeRoomDefects.map((defect, index) => {
              const photos = getDefectPhotos(defect);
              const act = getDefectActionType(defect);
              const actMeta = ACTION_TYPE_META[act];
              const findType = getDefectFindingType(defect);
              const sec = getDefectSection(defect);
              const hasAfter = isRevisit && Boolean(defect.afterPhotoUrl || defect.afterPhotoId);
              return (
                <article
                  key={defect.id}
                  className={`bg-white dark:bg-[#131C24] rounded-2xl p-3.5 space-y-2.5 transition-colors ${
                    defect.isCustom
                      ? 'border-2 border-[#9333EA]'
                      : 'border border-[#E2E8F0] dark:border-[#243240] hover:border-[#0F5C4D]/50'
                  }`}
                >
                  {/* Clickable Main Body -> Opens Edit Modal (with Delete) */}
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => handleOpenEditDefect(defect)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleOpenEditDefect(defect);
                      }
                    }}
                    className="cursor-pointer space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="text-[11px] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className="font-mono text-[#64748B] dark:text-[#94A3B8]">
                            #{index + 1}
                          </span>
                          <span className={`font-semibold ${actMeta.textClass}`}>{act}</span>
                          <span className="text-[#CBD5E1]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[#334155] dark:text-[#CBD5E1] font-medium">
                            {findType}
                          </span>
                          {defect.component && (
                            <>
                              <span className="text-[#CBD5E1]" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-[#0F172A] dark:text-[#F1F5F9] font-medium">
                                {defect.component}
                              </span>
                            </>
                          )}
                          <span className="text-[#CBD5E1]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[#64748B] dark:text-[#94A3B8]">{sectionLabel(sec)}</span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h3 className="text-sm font-semibold text-[#0F172A] dark:text-[#F1F5F9] leading-snug">
                            {defect.title}
                          </h3>
                          {defect.isCustom && (
                            <span className="px-1.5 py-0.5 rounded bg-[#F3E8FF] border border-[#D8B4FE] text-[#7E22CE] text-[10px] font-bold shrink-0">
                              جديدة
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenAppendPhotos(defect);
                          }}
                          className="min-w-[36px] min-h-[36px] rounded-xl bg-[#0F5C4D]/10 dark:bg-[#0F5C4D]/25 text-[#0F5C4D] dark:text-[#34D399] flex items-center justify-center active:scale-95 transition-transform"
                          aria-label={`إضافة صورة لملاحظة ${defect.title}`}
                          title="إضافة صور من الكاميرا"
                        >
                          <Camera className="w-4 h-4" />
                        </button>
                        <span
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#64748B] dark:text-[#94A3B8]"
                          aria-hidden="true"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>

                    {defect.description && (
                      <p className="text-xs text-[#475569] dark:text-[#CBD5E1] leading-relaxed whitespace-pre-line line-clamp-2">
                        {defect.description}
                      </p>
                    )}
                    {defect.voiceNote && (
                      <VoiceNotePlayer
                        workspaceId={workspace.id}
                        reportId={report.id}
                        voiceNote={defect.voiceNote}
                      />
                    )}
                  </div>

                  {/* Photos Strip (Tap any photo -> Lightbox) */}
                  {(photos.length > 0 || hasAfter) && (
                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-0.5">
                      {photos.map((ph, pIdx) => (
                        <div
                          key={ph.id}
                          className="w-20 h-16 rounded-xl overflow-hidden shrink-0 border border-[#E2E8F0] dark:border-[#243240]"
                        >
                          <AnnotatedImage
                            photoUrl={ph.url}
                            photoId={ph.id}
                            annotations={pIdx === 0 ? defect.annotations : undefined}
                            alt={`${defect.title} - ${pIdx + 1}`}
                            workspaceId={workspace.id}
                            reportId={report.id}
                            onClick={() => openDefectLightbox(defect, pIdx)}
                            className="w-full h-full cursor-zoom-in"
                          />
                        </div>
                      ))}
                      {hasAfter && (
                        <div className="relative w-20 h-16 rounded-xl overflow-hidden shrink-0 border border-[#16A34A]/50">
                          <AnnotatedImage
                            photoUrl={defect.afterPhotoUrl}
                            photoId={defect.afterPhotoId}
                            alt={`${defect.title} - بعد الإصلاح`}
                            workspaceId={workspace.id}
                            reportId={report.id}
                            onClick={() => openDefectLightbox(defect, photos.length)}
                            className="w-full h-full cursor-zoom-in"
                          />
                          <span className="pointer-events-none absolute bottom-1 right-1 px-1 py-0.5 rounded bg-[#16A34A]/90 text-[9px] text-white font-semibold">
                            بعد الإصلاح
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Compact Footer: Photo count + Add Photos (+ After-Repair ONLY on Revisit) */}
                  <div className="pt-2 border-t border-[#F1F4F6] dark:border-[#1E293B] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      {photos.length} صور
                      {isRevisit && (
                        <>
                          {' '}
                          ·{' '}
                          <span className={RESOLUTION_META[defect.resolutionStatus].textClass}>
                            {RESOLUTION_META[defect.resolutionStatus].label}
                          </span>
                        </>
                      )}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleOpenAppendPhotos(defect)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-[#0F5C4D]/35 bg-[#0F5C4D]/5 dark:bg-[#0F5C4D]/20 text-[#0F5C4D] dark:text-[#34D399] text-[11px] font-semibold flex items-center gap-1 active:scale-95 transition-transform"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>إضافة صور</span>
                      </button>

                      {isRevisit && (
                        <button
                          type="button"
                          onClick={() => {
                            setTargetDefectId(defect.id);
                            setSnappedPhotos([]);
                            setCameraPurpose('after');
                            setCameraOpen(true);
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#CBD5E1] dark:border-[#334155] text-[#0F172A] dark:text-[#F1F5F9] text-[11px] font-medium flex items-center gap-1"
                        >
                          <Columns2 className="w-3.5 h-3.5 text-[#0F5C4D] dark:text-[#34D399]" />
                          <span>{hasAfter ? 'تحديث بعد الإصلاح' : 'تصوير بعد الإصلاح'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Compact Floating Confirmation + Photo + Undo Toast for One-Tap Preset Notes */}
      {undoBanner && (
        <div className="fixed bottom-[74px] inset-x-0 z-40 px-3.5 pointer-events-none">
          <div className="max-w-lg mx-auto pointer-events-auto rounded-2xl bg-[#0F172A] dark:bg-[#1E293B] text-white border border-white/10 shadow-lg px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-5 h-5 rounded-full bg-[#16A34A] text-white flex items-center justify-center shrink-0">
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </span>
              <span className="text-xs font-medium truncate">
                حُفظت «{undoBanner.title}»
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const saved = defects.find((d) => d.id === undoBanner.defectId);
                  setUndoBanner(null);
                  if (saved) handleOpenAppendPhotos(saved);
                }}
                className="min-h-[34px] px-2.5 rounded-lg bg-[#0F5C4D] text-white text-xs font-semibold flex items-center gap-1"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>صورة</span>
              </button>
              <button
                type="button"
                onClick={handleUndoQuickSave}
                className="min-h-[34px] px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>تراجع</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Bottom Thumb Action Bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#131C24]/95 backdrop-blur-md border-t border-[#E2E8F0] dark:border-[#243240] px-3.5 pt-2.5 pb-safe-3">
        <div className="max-w-3xl mx-auto flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleNextRoom}
            className="min-h-[46px] px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] text-xs font-semibold flex items-center justify-center gap-1 whitespace-nowrap shrink-0 active:scale-[0.98] transition-transform"
          >
            <span>الفراغ التالي</span>
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleOpenQuickCamera}
            className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#0F5C4D] text-white text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 hover:bg-[#0B463B] active:scale-[0.98] transition-transform"
          >
            <Camera className="w-5 h-5 shrink-0" />
            <span className="truncate">تصوير وملاحظة في {activeRoomName}</span>
          </button>
        </div>
      </div>

      {/* Field-only Create / Edit Defect Modal */}
      {defectSheetOpen && (
        <FieldQuickDefectSheet
          key={editingDefect?.id || 'create-defect'}
          workspaceId={workspace.id}
          report={report}
          floor={editingDefect?.floor || selectedFloor}
          room={editingDefect?.room || activeRoomName}
          roomSpaceType={
            editingDefect
              ? getRoomSpaceType(editingDefect.floor, editingDefect.room)
              : activeRoomSpaceType
          }
          notesLibrary={notesLibrary}
          initialSection={
            selectedQuickSection
              ? sectionForTab(notesLibrary, selectedQuickSection, prefillComponent)
              : null
          }
          initialComponent={prefillComponent}
          editingDefect={editingDefect}
          currentDefectCount={defects.length}
          photos={snappedPhotos}
          onRemovePhoto={(id) => setSnappedPhotos((prev) => prev.filter((p) => p.id !== id))}
          onAddMorePhotos={() => {
            setCameraPurpose('sheet');
            setCameraOpen(true);
          }}
          onSaved={handleDefectSaved}
          onDeleted={() => {
            setDefectSheetOpen(false);
            setEditingDefectId(null);
            setSnappedPhotos([]);
            onToast('تم حذف الملاحظة');
          }}
          onClose={() => {
            setDefectSheetOpen(false);
            setEditingDefectId(null);
            setSnappedPhotos([]);
          }}
        />
      )}

      {/* Persistent In-App Continuous Camera Viewfinder (Camera-First + 3:4 Frame + Tap Capture + Batch Strip) */}
      {cameraOpen && (
        <ContinuousCameraView
          workspaceId={workspace.id}
          reportId={report.id}
          floor={cameraPurpose === 'sound' && soundTarget ? soundTarget.floor : selectedFloor}
          room={cameraPurpose === 'sound' && soundTarget ? soundTarget.room : activeRoomName}
          mode={
            cameraPurpose === 'after' || cameraPurpose === 'sound'
              ? 'after'
              : cameraPurpose === 'append'
              ? 'append'
              : 'defect'
          }
          afterTitle={cameraPurpose === 'sound' ? 'صورة سليم' : undefined}
          targetLabel={
            cameraPurpose === 'sound' && soundTarget
              ? `${soundTarget.component} · ${
                  soundTarget.floor === soundTarget.room
                    ? soundTarget.floor
                    : `${soundTarget.floor} · ${soundTarget.room}`
                }`
              : targetDefect?.title || editingDefect?.title
          }
          initialPhotos={
            cameraPurpose === 'after' || cameraPurpose === 'append' || cameraPurpose === 'sound'
              ? []
              : snappedPhotos
          }
          maxPhotos={cameraMaxPhotos}
          shutterSoundEnabled={shutterSoundEnabled}
          isServerUnsynced={isServerUnsynced}
          quickAdd={
            cameraPurpose === 'new'
              ? {
                  floorRoomTree,
                  roomSpaceType: activeRoomSpaceType,
                  showAllSpaces: true, // the list below is already this place's own
                  notesLibrary: placeLibrary,
                  searchLibrary: notesLibrary,
                  customPhrasebook,
                  selectedSection: cameraQuickSection,
                  selectedComponent: cameraQuickComponent,
                  totalDefectsCount: defects.length,
                  floorDefectCounts,
                  roomDefectCounts,
                  undoToast: undoBanner
                    ? { defectId: undoBanner.defectId, title: undoBanner.title }
                    : null,
                  onSelectFloor: handleSelectFloor,
                  onAddRoom: () => setAddingRoom(true),
                  onSelectRoom: handleSelectRoom,
                  onChangeSection: (sec) => {
                    setCameraQuickSection(sec);
                    setCameraQuickComponent('');
                  },
                  onChangeComponent: setCameraQuickComponent,
                  onSavePreset: handleCameraQuickSavePreset,
                  onSavePhrasebookTemplate: handleCameraQuickSavePhrasebookTemplate,
                  onSaveCustom: handleCameraQuickSaveCustom,
                  onUndoLastSave: handleUndoQuickSave,
                  recordedNotes,
                  pastNotes,
                  pastLabel,
                  guide: {
                    on: guideState.on,
                    steps: guideSteps,
                    at: guideAt,
                    finished: guideFinished,
                    room: activeRoomName,
                    nextRoom: nextRoomLabel,
                    onToggle: (on) => updateGuide({ ...guideState, on }),
                    onGo: (at) => goToGuideStop(at),
                    onFinish: finishGuideStop,
                    onNextRoom: handleNextRoom,
                  },
                }
              : undefined
          }
          onDone={handleCameraDone}
          onClose={() => {
            setCameraOpen(false);
            if (cameraPurpose === 'sound') {
              setSoundTarget(null);
              setCameraPurpose('new');
            }
            if (cameraPurpose !== 'sheet') {
              setTargetDefectId(null);
            }
          }}
        />
      )}

      {/* Full coverage screen (separate from recording) */}
      {fullCoverage && coverageOpen && (
        <FieldCoverageView
          spaces={coverage}
          currentFloor={selectedFloor}
          currentRoom={selectedFloor}
          workspaceId={workspace.id}
          reportId={report.id}
          onPhotograph={handleCoveragePhoto}
          onNotPresent={(item) => saveSoundMark(item.key, { notPresent: true, at: Date.now() })}
          onUndo={(item) => {
            const legacy = Object.keys(report.soundComponents || {}).filter(
              (k) => k.startsWith(`${item.floor}::`) && k.endsWith(`::${item.component}`)
            );
            const next = { ...(report.soundComponents || {}) };
            legacy.forEach((k) => delete next[k]);
            updateReportFields(workspace.id, report.id, { soundComponents: next }).catch(() =>
              onToast('تعذر حفظ التغطية')
            );
          }}
          onClose={() => setCoverageOpen(false)}
        />
      )}

      {/* Leaving with items still not covered */}
      {leaveWarnOpen && (
        <div className="fixed inset-0 z-[90] bg-black/55 flex items-end sm:items-center justify-center p-3" dir="rtl">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#131C24] p-4 space-y-3 mb-[12vh] sm:mb-0">
            <div className="text-sm font-bold">{coverageMissing} بند لم يُصوّر بعد</div>
            <div className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
              توجد بنود لم تُسجّل لها ملاحظة ولم تُصوّر كسليمة. صوّرها قبل مغادرة العقار.
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setLeaveWarnOpen(false);
                  onBack();
                }}
                className="min-h-[44px] rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold"
              >
                المغادرة على أي حال
              </button>
              <button
                type="button"
                onClick={() => {
                  setLeaveWarnOpen(false);
                  setCameraOpen(false);
                  setCoverageOpen(true);
                }}
                className="min-h-[44px] rounded-xl bg-[#0F5C4D] text-white text-xs font-bold"
              >
                عرض الباقي
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Voice mode: recorder after a saved note (record / redo / save, or skip) */}
      {voiceTarget && (
        <FieldVoiceRecorderSheet
          key={voiceTarget.id}
          title={voiceTarget.title}
          autoStart={Boolean(voiceTarget.autoStart)}
          saving={voiceSaving}
          onSave={handleSaveVoice}
          onClose={() => setVoiceTarget(null)}
        />
      )}

      {/* Full-Screen Photo Lightbox */}
      {lightboxState && (
        <PhotoLightboxModal
          photos={lightboxState.photos}
          initialIndex={lightboxState.initialIndex}
          workspaceId={workspace.id}
          reportId={report.id}
          onClose={() => setLightboxState(null)}
        />
      )}

      {/* The office photos page, phone size */}
      {photosPageOpen && (
        <OfficePhotosView
          workspace={workspace}
          report={report}
          defects={defects}
          notesLibrary={notesLibrary}
          onClose={() => setPhotosPageOpen(false)}
        />
      )}
    </div>
  );
};
