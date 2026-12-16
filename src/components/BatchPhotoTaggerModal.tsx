import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FolderUp,
  Image as ImageIcon,
  Images,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  SkipForward,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  DefectItem,
  DefectPhoto,
  InspectionReport,
  LibraryFindingItem,
  NotesLibraryData,
  PhrasebookTemplate,
  SectionName,
  SpaceType,
  Workspace,
} from '../types/mudawwin';
import {
  SECTIONS,
  SPACE_TYPES,
  actionTypeToLegacySeverity,
  buildFloorRoomTree,
  getComponentsForSpaceType,
  getDefaultFloorsForPropertyType,
  getFindingsForComponent,
  inferSpaceTypeFromRoom,
  isSingleSpaceFloor,
  normalizeActionType,
  normalizeFindingType,
  normalizeSection,
} from '../data/notesLibraryV5';
import {
  MAX_DEFECT_PHOTOS,
  addCustomPhrasebookTemplate,
  addDefectToReport,
  deleteDefectItem,
  toggleInspectedCleanRoom,
  updateReportFields,
} from '../lib/mudawwinService';
import { bindQueuedPhotoToDefect, saveAndUploadPhoto } from '../lib/photoVault';

interface QueuedBatchPhoto {
  id: string;
  file: File;
  name: string;
  previewUrl: string;
  lastModified: number;
}

type SearchSuggestionItem =
  | {
      key: string;
      kind: 'library';
      title: string;
      component: string;
      finding: LibraryFindingItem;
      isCustom: false;
    }
  | {
      key: string;
      kind: 'phrasebook';
      title: string;
      template: PhrasebookTemplate;
      isCustom: boolean;
    };

interface UndoBatchAction {
  defectId: string;
  title: string;
  floor: string;
  room: string;
  restoredPhotos: QueuedBatchPhoto[];
  insertIndex: number;
}

export interface BatchPhotoTaggerModalProps {
  workspace: Workspace;
  report: InspectionReport;
  defects: DefectItem[];
  notesLibrary: NotesLibraryData;
  customPhrasebook: PhrasebookTemplate[];
  initialFloor?: string;
  initialRoom?: string;
  isMobileLayout?: boolean;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const IMAGE_EXT_REGEX = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i;

function isValidImageFile(file: File): boolean {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return IMAGE_EXT_REGEX.test(file.name || '');
}

function normalizeArabicText(text: string): string {
  return (text || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .trim();
}

async function extractFilesFromDataTransfer(dataTransfer: DataTransfer): Promise<File[]> {
  const items = Array.from(dataTransfer.items || []);
  const hasEntryApi = items.some(
    (item) => typeof (item as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry === 'function'
  );

  if (!hasEntryApi) {
    return Array.from(dataTransfer.files || []).filter(isValidImageFile);
  }

  const collected: File[] = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const readEntry = async (entry: any): Promise<void> => {
    if (!entry) return;
    if (entry.isFile) {
      await new Promise<void>((resolve) => {
        entry.file(
          (f: File) => {
            if (isValidImageFile(f)) collected.push(f);
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      await new Promise<void>((resolve) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const readBatch = () => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          reader.readEntries(async (entries: any[]) => {
            if (!entries || entries.length === 0) {
              resolve();
              return;
            }
            for (const child of entries) {
              await readEntry(child);
            }
            readBatch();
          }, () => resolve());
        };
        readBatch();
      });
    }
  };

  for (const item of items) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const entry = (item as any).webkitGetAsEntry?.();
    if (entry) {
      await readEntry(entry);
    } else {
      const f = item.getAsFile();
      if (f && isValidImageFile(f)) collected.push(f);
    }
  }

  return collected;
}

export const BatchPhotoTaggerModal: React.FC<BatchPhotoTaggerModalProps> = ({
  workspace,
  report,
  defects,
  notesLibrary,
  customPhrasebook,
  initialFloor,
  initialRoom,
  isMobileLayout = false,
  onClose,
  onToast,
}) => {
  // Queue & session state
  const [queue, setQueue] = useState<QueuedBatchPhoto[]>([]);
  const [totalLoadedCount, setTotalLoadedCount] = useState(0);
  const [taggedNotesCount, setTaggedNotesCount] = useState(0);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [extraSelectedIds, setExtraSelectedIds] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<'name' | 'time'>('name');
  const [isMinimized, setIsMinimized] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [zoomedPhotoUrl, setZoomedPhotoUrl] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  // Sticky Floor & Room selection (stays locked until engineer changes it!)
  const floorRoomTree = useMemo(
    () => buildFloorRoomTree(report, defects),
    [
      report.propertyType,
      report.customFloors,
      report.customRooms,
      report.hiddenFloors,
      report.hiddenRooms,
      report.inspectedCleanRooms,
      defects,
    ]
  );

  const [selectedFloor, setSelectedFloor] = useState<string>(() => {
    if (initialFloor && floorRoomTree.some((g) => g.floor === initialFloor)) {
      return initialFloor;
    }
    return (
      floorRoomTree.find((g) => g.floor === 'الدور الأرضي')?.floor ||
      floorRoomTree[0]?.floor ||
      'الدور الأرضي'
    );
  });

  const [selectedRoom, setSelectedRoom] = useState<string>(() => {
    const startFloor =
      (initialFloor && floorRoomTree.find((g) => g.floor === initialFloor)) ||
      floorRoomTree.find((g) => g.floor === 'الدور الأرضي') ||
      floorRoomTree[0];
    if (!startFloor) return 'الصالة';
    if (startFloor.isSingleSpace) return startFloor.floor;
    if (initialRoom && initialRoom !== 'ALL' && startFloor.rooms.includes(initialRoom)) {
      return initialRoom;
    }
    return startFloor.rooms[0] || startFloor.floor;
  });

  // Inline quick add floor / room
  const [addingFloor, setAddingFloor] = useState(false);
  const [newFloorName, setNewFloorName] = useState('');
  const [addingRoom, setAddingRoom] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomSpaceType, setNewRoomSpaceType] = useState<SpaceType>(SPACE_TYPES[0]);

  // Bottom Quick-Add Defect Picker state (exact same structure as FieldCameraQuickAddOverlay)
  const [selectedSection, setSelectedSection] = useState<SectionName>('تشطيبات');
  const [selectedComponent, setSelectedComponent] = useState<string>('');
  const [titleInput, setTitleInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [flashedKey, setFlashedKey] = useState<string | null>(null);
  const [undoBanner, setUndoBanner] = useState<UndoBatchAction | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const createdUrlsRef = useRef<Set<string>>(new Set());

  // Cleanup all object URLs on unmount
  useEffect(() => {
    const urls = createdUrlsRef.current;
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  // Ensure selectedFloor and selectedRoom stay valid if tree updates
  useEffect(() => {
    if (floorRoomTree.length === 0) return;
    const matchFloor = floorRoomTree.find((g) => g.floor === selectedFloor);
    if (!matchFloor) {
      const preferred = floorRoomTree.find((g) => g.floor === 'الدور الأرضي') || floorRoomTree[0];
      setSelectedFloor(preferred.floor);
      setSelectedRoom(preferred.isSingleSpace ? preferred.floor : preferred.rooms[0] || preferred.floor);
      return;
    }
    if (matchFloor.isSingleSpace) {
      if (selectedRoom !== matchFloor.floor) setSelectedRoom(matchFloor.floor);
    } else if (!selectedRoom || !matchFloor.rooms.includes(selectedRoom)) {
      setSelectedRoom(matchFloor.rooms[0] || matchFloor.floor);
    }
  }, [floorRoomTree, selectedFloor, selectedRoom]);

  // Keep currentIndex inside queue bounds
  useEffect(() => {
    if (queue.length === 0) {
      if (currentIndex !== 0) setCurrentIndex(0);
      if (extraSelectedIds.length > 0) setExtraSelectedIds([]);
      return;
    }
    if (currentIndex >= queue.length) {
      setCurrentIndex(queue.length - 1);
    }
  }, [queue.length, currentIndex, extraSelectedIds.length]);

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

  const floorDefectCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of defects) {
      if (d.floor) counts[d.floor] = (counts[d.floor] || 0) + 1;
    }
    return counts;
  }, [defects]);

  const roomDefectCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of defects) {
      if (d.floor && d.room) {
        const key = `${d.floor}::${d.room}`;
        counts[key] = (counts[key] || 0) + 1;
      }
    }
    return counts;
  }, [defects]);

  const activeRoomDefectCount = roomDefectCounts[activeRoomKey] || 0;

  // Room components & sections logic (identical to FieldCameraQuickAddOverlay)
  const roomComponents = useMemo(
    () => getComponentsForSpaceType(notesLibrary, activeRoomSpaceType),
    [notesLibrary, activeRoomSpaceType]
  );

  const sectionCounts = useMemo(() => {
    const counts: Record<SectionName, number> = {
      إنشاء: 0,
      تشطيبات: 0,
      كهرباء: 0,
      سباكة: 0,
    };
    for (const sec of SECTIONS) {
      counts[sec] = roomComponents.filter((comp) =>
        getFindingsForComponent(notesLibrary, comp).some(
          (f) => normalizeSection(f.section) === sec
        )
      ).length;
    }
    return counts;
  }, [notesLibrary, roomComponents]);

  // If current section has 0 components for newly chosen room, auto-pick first available section
  useEffect(() => {
    if (sectionCounts[selectedSection] === 0) {
      const fallback = SECTIONS.find((s) => sectionCounts[s] > 0);
      if (fallback) setSelectedSection(fallback);
    }
  }, [sectionCounts, selectedSection]);

  const filteredComponents = useMemo(() => {
    return roomComponents.filter((comp) =>
      getFindingsForComponent(notesLibrary, comp).some(
        (f) => normalizeSection(f.section) === selectedSection
      )
    );
  }, [notesLibrary, roomComponents, selectedSection]);

  const activeComponent = useMemo(() => {
    if (selectedComponent && filteredComponents.includes(selectedComponent)) {
      return selectedComponent;
    }
    return filteredComponents[0] || '';
  }, [selectedComponent, filteredComponents]);

  useEffect(() => {
    if (activeComponent !== selectedComponent) {
      setSelectedComponent(activeComponent);
    }
  }, [activeComponent, selectedComponent]);

  const presetFindings = useMemo(() => {
    if (!activeComponent) return [] as LibraryFindingItem[];
    return getFindingsForComponent(notesLibrary, activeComponent).filter(
      (f) => normalizeSection(f.section) === selectedSection
    );
  }, [notesLibrary, activeComponent, selectedSection]);

  // Live Arabic-normalized search suggestions (identical 3-tier order to FieldCameraQuickAddOverlay)
  const searchSuggestions = useMemo<SearchSuggestionItem[]>(() => {
    const rawTrimmed = titleInput.trim();
    if (rawTrimmed.length < 2) return [];
    const normQuery = normalizeArabicText(rawTrimmed);
    if (normQuery.length < 2) return [];

    const results: SearchSuggestionItem[] = [];
    const seenTitles = new Set<string>();

    const tryPushLibrary = (
      comp: string,
      finding: LibraryFindingItem,
      keyPrefix: string,
      idx: number
    ) => {
      if (results.length >= 8) return;
      const normTitle = normalizeArabicText(finding.title);
      if (!normTitle.includes(normQuery)) return;
      if (seenTitles.has(normTitle)) return;
      seenTitles.add(normTitle);
      results.push({
        key: `${keyPrefix}::${comp}::${idx}`,
        kind: 'library',
        title: finding.title,
        component: comp,
        finding,
        isCustom: false,
      });
    };

    if (activeComponent) {
      presetFindings.forEach((f, idx) => tryPushLibrary(activeComponent, f, 'tier1', idx));
    }

    if (results.length < 8) {
      for (const compGroup of notesLibrary.components) {
        if (results.length >= 8) break;
        for (let idx = 0; idx < compGroup.findings.length; idx += 1) {
          if (results.length >= 8) break;
          tryPushLibrary(compGroup.component, compGroup.findings[idx], 'tier2', idx);
        }
      }
    }

    if (results.length < 8) {
      for (const tpl of customPhrasebook) {
        if (results.length >= 8) break;
        const normTitle = normalizeArabicText(tpl.title);
        if (!normTitle.includes(normQuery)) continue;
        if (seenTitles.has(normTitle)) continue;
        seenTitles.add(normTitle);
        results.push({
          key: `tier3::${tpl.id}`,
          kind: 'phrasebook',
          title: tpl.title,
          template: tpl,
          isCustom: Boolean(tpl.isCustom),
        });
      }
    }

    return results;
  }, [titleInput, activeComponent, presetFindings, notesLibrary, customPhrasebook]);

  const currentPhoto = queue[currentIndex] || null;

  // Active photo + any extra selected photos from the strip (up to MAX_DEFECT_PHOTOS)
  const activeBatchPhotos = useMemo<QueuedBatchPhoto[]>(() => {
    if (!currentPhoto) return [];
    const extras = extraSelectedIds
      .filter((id) => id !== currentPhoto.id)
      .map((id) => queue.find((q) => q.id === id))
      .filter((q): q is QueuedBatchPhoto => Boolean(q));
    return [currentPhoto, ...extras].slice(0, MAX_DEFECT_PHOTOS);
  }, [currentPhoto, extraSelectedIds, queue]);

  // Keyboard navigation when expanded and not typing
  useEffect(() => {
    if (isMinimized || queue.length <= 1 || zoomedPhotoUrl) return;
    const handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setCurrentIndex((idx) => (idx + 1 < queue.length ? idx + 1 : 0));
        setExtraSelectedIds([]);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setCurrentIndex((idx) => (idx - 1 >= 0 ? idx - 1 : queue.length - 1));
        setExtraSelectedIds([]);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isMinimized, queue.length, zoomedPhotoUrl]);

  const sortPhotos = (items: QueuedBatchPhoto[], mode: 'name' | 'time'): QueuedBatchPhoto[] => {
    const copy = [...items];
    if (mode === 'time') {
      copy.sort((a, b) => a.lastModified - b.lastModified || a.name.localeCompare(b.name, undefined, { numeric: true }));
    } else {
      copy.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    }
    return copy;
  };

  const appendFilesToQueue = (rawFiles: File[]) => {
    const valid = rawFiles.filter(isValidImageFile);
    if (valid.length === 0) {
      onToast('لم يتم العثور على صور صالحة في الملفات المختارة');
      return;
    }

    const mapped: QueuedBatchPhoto[] = valid.map((file, idx) => {
      const previewUrl = URL.createObjectURL(file);
      createdUrlsRef.current.add(previewUrl);
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
      return {
        id: `batch_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        name: relativePath || file.name || `صورة_${idx + 1}`,
        previewUrl,
        lastModified: file.lastModified || Date.now(),
      };
    });

    const sortedNew = sortPhotos(mapped, sortBy);
    setQueue((prev) => [...prev, ...sortedNew]);
    setTotalLoadedCount((prev) => prev + sortedNew.length);
    onToast(`تم تحميل ${sortedNew.length} صورة جاهزة للفرز والتدوين`);
  };

  const handleToggleSort = (mode: 'name' | 'time') => {
    setSortBy(mode);
    setQueue((prev) => sortPhotos(prev, mode));
    setCurrentIndex(0);
    setExtraSelectedIds([]);
  };

  const handleFilesInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) appendFilesToQueue(files);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const files = await extractFilesFromDataTransfer(e.dataTransfer);
    if (files.length > 0) appendFilesToQueue(files);
  };

  const handleSelectFloor = (floorName: string) => {
    const group = floorRoomTree.find((g) => g.floor === floorName);
    const nextRoom = group
      ? group.isSingleSpace
        ? group.floor
        : group.rooms[0] || group.floor
      : floorName;
    setSelectedFloor(floorName);
    setSelectedRoom(nextRoom);
    setAddingRoom(false);
    setAddingFloor(false);
  };

  const handleSelectRoom = (roomName: string) => {
    setSelectedRoom(roomName);
    setAddingRoom(false);
  };

  const handleChangeSpaceType = async (nextType: SpaceType) => {
    const nextMap = { ...(report.roomSpaceTypes || {}), [activeRoomKey]: nextType };
    await updateReportFields(workspace.id, report.id, { roomSpaceTypes: nextMap });
    onToast(`تم تحديث نوع فراغ «${activeRoomName}» إلى ${nextType}`);
  };

  const handleAddCustomFloor = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newFloorName.trim();
    if (!clean) return;
    const existing = report.customFloors || [];
    const defaults = getDefaultFloorsForPropertyType(report.propertyType);
    const nextHiddenFloors = (report.hiddenFloors || []).filter((f) => f !== clean);
    const nextCustomFloors =
      !existing.includes(clean) && !defaults.some((f) => f.floor === clean)
        ? [...existing, clean]
        : existing;

    await updateReportFields(workspace.id, report.id, {
      customFloors: nextCustomFloors,
      hiddenFloors: nextHiddenFloors,
    });
    setSelectedFloor(clean);
    setSelectedRoom(isSingleSpaceFloor(clean) ? clean : clean);
    setNewFloorName('');
    setAddingFloor(false);
    onToast(`تمت إضافة دور «${clean}» وتثبيته`);
  };

  const handleAddCustomRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newRoomName.trim();
    if (!clean) return;
    const key = `${selectedFloor}::${clean}`;
    const existing = report.customRooms || [];
    const nextRooms = existing.includes(key) ? existing : [...existing, key];
    const nextHiddenRooms = (report.hiddenRooms || []).filter((k) => k !== key);
    const nextSpaceTypes = { ...(report.roomSpaceTypes || {}), [key]: newRoomSpaceType };
    await updateReportFields(workspace.id, report.id, {
      customRooms: nextRooms,
      hiddenRooms: nextHiddenRooms,
      roomSpaceTypes: nextSpaceTypes,
    });
    setSelectedRoom(clean);
    setNewRoomName('');
    setAddingRoom(false);
    onToast(`تمت إضافة فراغ «${clean}» وتثبيته`);
  };

  const handleToggleExtraPhoto = (photoId: string) => {
    if (!currentPhoto || photoId === currentPhoto.id) return;
    setExtraSelectedIds((prev) => {
      if (prev.includes(photoId)) return prev.filter((id) => id !== photoId);
      if (prev.length + 1 >= MAX_DEFECT_PHOTOS) {
        onToast(`الحد الأقصى ${MAX_DEFECT_PHOTOS} صور للملاحظة الواحدة`);
        return prev;
      }
      return [...prev, photoId];
    });
  };

  const handleSkipCurrent = () => {
    if (queue.length <= 1) return;
    setCurrentIndex((idx) => (idx + 1) % queue.length);
    setExtraSelectedIds([]);
  };

  const handleDiscardCurrent = () => {
    if (!currentPhoto) return;
    const removeId = currentPhoto.id;
    setQueue((prev) => prev.filter((p) => p.id !== removeId));
    setExtraSelectedIds((prev) => prev.filter((id) => id !== removeId));
  };

  // Core save helper: uploads active photo(s), creates defect with sticky Floor & Room, advances to next photo!
  const commitTaggedDefect = async (params: {
    title: string;
    section: SectionName;
    component: string;
    actionType: ReturnType<typeof normalizeActionType>;
    findingType: ReturnType<typeof normalizeFindingType>;
    description: string;
    recommendation: string;
    sbcCode: string;
    isCustom?: boolean;
    alsoAddToPhrasebook?: boolean;
  }) => {
    if (saving || activeBatchPhotos.length === 0) return;
    const photosToAttach = [...activeBatchPhotos];
    const usedIds = new Set(photosToAttach.map((p) => p.id));
    const savedAtIndex = currentIndex;

    setSaving(true);
    try {
      // Upload / persist locally all selected photos in parallel
      const uploadResults = await Promise.all(
        photosToAttach.map((item) =>
          saveAndUploadPhoto(workspace.id, report.id, item.file)
        )
      );

      const defectPhotos: DefectPhoto[] = uploadResults.slice(0, MAX_DEFECT_PHOTOS).map((res) => ({
        id: res.photoId,
        url: res.downloadUrl || `local://${res.photoId}`,
        storagePath: res.storagePath || '',
        syncState: res.syncState,
        createdAt: Date.now(),
      }));
      const primary = defectPhotos[0];

      const newDefectId = await addDefectToReport(workspace.id, report.id, {
        floor: selectedFloor,
        room: activeRoomName,
        component: params.component || '',
        category: params.section,
        section: params.section,
        actionType: params.actionType,
        findingType: params.findingType,
        title: params.title.slice(0, 180),
        description: (params.description || '').slice(0, 2000),
        sbcCode: (params.sbcCode || '').slice(0, 60),
        severity: actionTypeToLegacySeverity(params.actionType),
        recommendation: (params.recommendation || '').slice(0, 1500),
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
        ...(params.isCustom ? { isCustom: true } : {}),
      });

      await Promise.all(
        defectPhotos.map((p, index) =>
          bindQueuedPhotoToDefect(p.id, newDefectId, index === 0 ? 'before' : 'gallery')
        )
      );

      if (params.alsoAddToPhrasebook) {
        const targetNormTitle = normalizeArabicText(params.title);
        const targetComp = (params.component || '').trim();
        const alreadyExists = customPhrasebook.some(
          (t) =>
            normalizeArabicText(t.title) === targetNormTitle &&
            normalizeSection(t.section || t.category) === params.section &&
            (t.component || '').trim() === targetComp
        );
        if (!alreadyExists) {
          addCustomPhrasebookTemplate(workspace.id, {
            title: params.title,
            section: params.section,
            component: targetComp,
            actionType: params.actionType,
            findingType: params.findingType,
            description: '',
            recommendation: '',
            sbcCode: '',
            isCustom: true,
          }).catch(() => {});
        }
      }

      if (cleanRoomSet.has(activeRoomKey)) {
        await toggleInspectedCleanRoom(
          workspace.id,
          report,
          selectedFloor,
          activeRoomName,
          false
        ).catch(() => {});
      }

      // Advance cleanly: remove tagged photo(s) from remaining queue while KEEPING sticky Floor & Room!
      setQueue((prev) => {
        const next = prev.filter((item) => !usedIds.has(item.id));
        return next;
      });
      setExtraSelectedIds([]);
      setTaggedNotesCount((c) => c + 1);
      setTitleInput('');

      // Show Undo banner for 6s
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      setUndoBanner({
        defectId: newDefectId,
        title: params.title,
        floor: selectedFloor,
        room: activeRoomName,
        restoredPhotos: photosToAttach,
        insertIndex: savedAtIndex,
      });
      undoTimerRef.current = window.setTimeout(() => {
        setUndoBanner(null);
      }, 6500);
    } catch (err) {
      console.error('BatchPhotoTagger commit error:', err);
      onToast('تعذر حفظ الملاحظة، حاول مرة أخرى');
    } finally {
      setSaving(false);
      setFlashedKey(null);
    }
  };

  const handleTapPreset = async (finding: LibraryFindingItem, idx: number) => {
    if (saving || !activeComponent || !currentPhoto) return;
    const key = `${activeComponent}::${selectedSection}::${idx}`;
    setFlashedKey(key);
    await commitTaggedDefect({
      title: finding.title,
      section: normalizeSection(finding.section),
      component: activeComponent,
      actionType: normalizeActionType(finding.actionType),
      findingType: normalizeFindingType(finding.findingType),
      description: finding.description || '',
      recommendation: finding.recommendation || '',
      sbcCode: finding.reference || '',
    });
  };

  const handleTapSuggestion = async (item: SearchSuggestionItem) => {
    if (saving || !currentPhoto) return;
    setFlashedKey(item.key);
    if (item.kind === 'library') {
      const sec = normalizeSection(item.finding.section);
      setSelectedSection(sec);
      setSelectedComponent(item.component);
      await commitTaggedDefect({
        title: item.finding.title,
        section: sec,
        component: item.component,
        actionType: normalizeActionType(item.finding.actionType),
        findingType: normalizeFindingType(item.finding.findingType),
        description: item.finding.description || '',
        recommendation: item.finding.recommendation || '',
        sbcCode: item.finding.reference || '',
      });
    } else {
      const sec = normalizeSection(item.template.section || item.template.category);
      const comp = item.template.component || activeComponent || '';
      setSelectedSection(sec);
      if (comp) setSelectedComponent(comp);
      await commitTaggedDefect({
        title: item.template.title,
        section: sec,
        component: comp,
        actionType: normalizeActionType(item.template.actionType, item.template.severity),
        findingType: normalizeFindingType(item.template.findingType),
        description: item.template.description || '',
        recommendation: item.template.recommendation || '',
        sbcCode: item.template.sbcCode || '',
        isCustom: Boolean(item.template.isCustom),
      });
    }
  };

  const handleSubmitCustom = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = titleInput.trim();
    if (!clean || saving || !currentPhoto) return;
    await commitTaggedDefect({
      title: clean,
      section: selectedSection,
      component: activeComponent || '',
      actionType: 'لازم',
      findingType: 'عيب',
      description: '',
      recommendation: '',
      sbcCode: '',
      isCustom: true,
      alsoAddToPhrasebook: true,
    });
  };

  const handleUndoLast = async () => {
    if (!undoBanner) return;
    const action = undoBanner;
    setUndoBanner(null);
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);

    try {
      await deleteDefectItem(workspace.id, report.id, action.defectId);
      setQueue((prev) => {
        const next = [...prev];
        const safeIndex = Math.min(action.insertIndex, next.length);
        next.splice(safeIndex, 0, ...action.restoredPhotos);
        return next;
      });
      setCurrentIndex(action.insertIndex);
      setTaggedNotesCount((c) => Math.max(0, c - 1));
      onToast('تم التراجع وإرجاع الصورة إلى قائمة الفرز');
    } catch {
      onToast('تعذر التراجع عن الملاحظة');
    }
  };

  const handleRequestClose = () => {
    if (queue.length > 0 && !confirmCloseOpen) {
      setConfirmCloseOpen(true);
      return;
    }
    onClose();
  };

  const trimmedTitle = titleInput.trim();
  const hasTypedTitle = trimmedTitle.length > 0;
  const showSuggestions = trimmedTitle.length >= 2;
  const useHorizontalFindings = presetFindings.length > 6;

  // Hidden file inputs kept mounted across both expanded & minimized states
  const hiddenInputs = (
    <>
      <input
        ref={folderInputRef}
        type="file"
        accept="image/*"
        multiple
        {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        onChange={handleFilesInputChange}
        className="hidden"
      />
      <input
        ref={filesInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFilesInputChange}
        className="hidden"
      />
    </>
  );

  // MINIMIZED FLOATING BAR — lets the engineer inspect all project notes freely and resume anytime!
  if (isMinimized) {
    return (
      <>
        {hiddenInputs}
        <div
          className={`fixed z-50 no-print left-3 right-3 sm:left-6 sm:right-auto sm:w-[410px] ${
            isMobileLayout
              ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
              : 'bottom-5'
          }`}
        >
          <div className="bg-white dark:bg-[#131C24] border-2 border-[#0F5C4D] rounded-2xl shadow-2xl p-2.5 flex items-center gap-3">
            {/* Current photo thumbnail or folder badge */}
            {currentPhoto ? (
              <button
                type="button"
                onClick={() => setIsMinimized(false)}
                className="relative w-12 h-12 rounded-xl overflow-hidden border border-[#CBD5E1] dark:border-[#334155] bg-[#0F172A] shrink-0"
                title="استكمال فرز الصور"
              >
                <img
                  src={currentPhoto.previewUrl}
                  alt={currentPhoto.name}
                  className="w-full h-full object-cover"
                />
                <span className="absolute bottom-0 inset-x-0 bg-black/75 text-white text-[9px] font-mono text-center py-0.2">
                  {queue.length}
                </span>
              </button>
            ) : (
              <div className="w-12 h-12 rounded-xl bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] flex items-center justify-center shrink-0">
                <Images className="w-5 h-5" />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9] truncate">
                  فرز مجلد الصور
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] text-[10px] font-mono font-bold shrink-0">
                  {queue.length > 0 ? `متبقي ${queue.length}` : 'مكتمل'}
                </span>
              </div>
              <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate mt-0.5 flex items-center gap-1">
                <MapPin className="w-3 h-3 shrink-0 text-[#0F5C4D] dark:text-[#34D399]" />
                <span className="truncate">
                  {selectedFloor === activeRoomName
                    ? selectedFloor
                    : `${selectedFloor} › ${activeRoomName}`}
                </span>
                {taggedNotesCount > 0 && (
                  <span className="text-[#16A34A] dark:text-[#4ADE80] shrink-0 font-semibold">
                    · دُوّنت {taggedNotesCount}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsMinimized(false)}
                className="min-h-[38px] px-3 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>استكمال</span>
              </button>
              <button
                type="button"
                onClick={handleRequestClose}
                className="w-9 h-9 rounded-xl border border-[#E2E8F0] dark:border-[#334155] text-[#64748B] hover:text-[#DC2626] flex items-center justify-center"
                aria-label="إغلاق فرز الصور"
                title="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {confirmCloseOpen && (
            <div className="mt-2 bg-[#0F172A] text-white rounded-xl p-3 shadow-xl flex items-center justify-between gap-2 text-xs">
              <span>متبقي {queue.length} صورة لم تُدوَّن. هل تريد إغلاق الفرز؟</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmCloseOpen(false)}
                  className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 font-semibold"
                >
                  بقاء
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-2.5 py-1 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] font-semibold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          )}
        </div>
      </>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[65] bg-[#0F172A]/70 backdrop-blur-[2px] flex items-stretch sm:items-center justify-center p-0 sm:p-3 no-print"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={handleDrop}
    >
      {hiddenInputs}

      <div className="w-full max-w-4xl h-full sm:h-[94vh] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] sm:rounded-2xl border-0 sm:border border-[#CBD5E1] dark:border-[#243240] shadow-2xl flex flex-col overflow-hidden">
        {/* 1. TOP HEADER BAR — Progress + Minimize to Project Notes + Add More + Close */}
        <div className="bg-white dark:bg-[#131C24] border-b border-[#E2E8F0] dark:border-[#243240] px-3 sm:px-4 py-2.5 pt-safe flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] flex items-center justify-center shrink-0">
              <FolderUp className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-display font-bold truncate">
                  فرز وتدوين مجلد الصور
                </h2>
                {queue.length > 0 && (
                  <span className="px-2 py-0.5 rounded-lg bg-[#0F5C4D] text-white text-[11px] font-mono font-bold shrink-0">
                    صورة {currentIndex + 1} من {queue.length}
                  </span>
                )}
                {taggedNotesCount > 0 && (
                  <span className="px-2 py-0.5 rounded-lg bg-[#DCFCE7] dark:bg-[#16A34A]/20 text-[#15803D] dark:text-[#4ADE80] text-[10.5px] font-bold shrink-0">
                    تم تدوين {taggedNotesCount}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate hidden sm:block">
                اختر الدور والفراغ بالأعلى (يبقى ثابتاً حتى تغيّره) ثم اختر الملاحظة بالأسفل لحفظ الصورة والانتقال للتالية تلقائياً
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Clickable Project Notes counter — minimizes directly to inspect written notes */}
            <button
              type="button"
              onClick={() => setIsMinimized(true)}
              className="min-h-[34px] px-2.5 rounded-xl border border-[#0F5C4D]/40 bg-[#F0FDF4] dark:bg-[#0F5C4D]/20 text-[#0F5C4D] dark:text-[#34D399] hover:bg-[#DCFCE7] dark:hover:bg-[#0F5C4D]/30 text-xs font-bold flex items-center gap-1.5 transition-colors"
              title="تصغير النافذة لمراجعة الملاحظات المكتوبة بالمشروع مع حفظ مكانك"
            >
              <Minimize2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">تصغير لعرض الملاحظات</span>
              <span className="sm:hidden">تصغير</span>
              <span className="px-1.5 py-0.2 rounded bg-white/80 dark:bg-[#0B1117]/70 font-mono text-[10px]">
                {defects.length}
              </span>
            </button>

            {queue.length > 0 && (
              <button
                type="button"
                onClick={() => filesInputRef.current?.click()}
                className="min-h-[34px] px-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B1117] text-[#334155] dark:text-[#CBD5E1] hover:border-[#0F5C4D] text-xs font-semibold flex items-center gap-1"
                title="إضافة صور إضافية إلى القائمة"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">إضافة صور</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleRequestClose}
              className="w-8 h-8 rounded-xl border border-[#E2E8F0] dark:border-[#334155] text-[#64748B] hover:text-[#0F172A] dark:hover:text-white flex items-center justify-center"
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Confirm close bar if remaining untagged photos */}
        {confirmCloseOpen && (
          <div className="bg-[#FFFBEB] dark:bg-[#291C0B] border-b border-[#F59E0B]/40 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E] dark:text-[#FCD34D] shrink-0">
            <span className="font-medium">
              ما زال لديك <strong>{queue.length}</strong> صورة في القائمة. يمكنك تصغير الصفحة بدلاً من الإغلاق للاحتفاظ بها.
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setConfirmCloseOpen(false);
                  setIsMinimized(true);
                }}
                className="px-3 py-1 rounded-lg bg-[#0F5C4D] text-white font-semibold"
              >
                تصغير فقط
              </button>
              <button
                type="button"
                onClick={() => setConfirmCloseOpen(false)}
                className="px-2.5 py-1 rounded-lg border border-[#D97706]/40 font-semibold"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1 rounded-lg bg-[#DC2626] text-white font-semibold"
              >
                إغلاق نهائي
              </button>
            </div>
          </div>
        )}

        {/* 2. TOP STICKY FLOOR & ROOM SELECTOR — Stays locked until engineer changes it */}
        <div className="bg-white dark:bg-[#131C24] border-b border-[#E2E8F0] dark:border-[#243240] px-3 sm:px-4 py-2 space-y-1.5 shrink-0">
          {/* Row A: Floors Strip */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[10.5px] font-bold text-[#64748B] dark:text-[#94A3B8] shrink-0 flex items-center gap-1 ml-1">
              <Layers className="w-3 h-3 text-[#0F5C4D] dark:text-[#34D399]" />
              الدور:
            </span>
            {floorRoomTree.map((group) => {
              const active = group.floor === selectedFloor;
              const cnt = floorDefectCounts[group.floor] || 0;
              return (
                <button
                  key={group.floor}
                  type="button"
                  onClick={() => handleSelectFloor(group.floor)}
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-[#0F5C4D] text-white shadow-xs'
                      : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] hover:bg-[#E2E8F0] dark:hover:bg-[#334155]'
                  }`}
                >
                  <span>{group.floor}</span>
                  {cnt > 0 && (
                    <span
                      className={`px-1 rounded text-[10px] font-mono ${
                        active ? 'bg-white/20 text-white' : 'bg-white dark:bg-[#0B1117] text-[#0F5C4D] dark:text-[#34D399]'
                      }`}
                    >
                      {cnt}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setAddingFloor((v) => !v);
                setAddingRoom(false);
              }}
              className="min-h-[30px] px-2 rounded-lg border border-dashed border-[#0F5C4D]/50 text-[#0F5C4D] dark:text-[#34D399] text-[11px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-0.5"
            >
              <Plus className="w-3 h-3" />
              <span>دور</span>
            </button>
          </div>

          {/* Row B: Rooms Strip (for multi-room floors) */}
          {activeFloorObj && !activeFloorObj.isSingleSpace && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <span className="text-[10.5px] font-bold text-[#64748B] dark:text-[#94A3B8] shrink-0 flex items-center gap-1 ml-1">
                <MapPin className="w-3 h-3 text-[#0F5C4D] dark:text-[#34D399]" />
                الفراغ:
              </span>
              {activeFloorObj.rooms.map((rm) => {
                const active = rm === activeRoomName;
                const cnt = roomDefectCounts[`${selectedFloor}::${rm}`] || 0;
                return (
                  <button
                    key={rm}
                    type="button"
                    onClick={() => handleSelectRoom(rm)}
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors border ${
                      active
                        ? 'bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A] border-[#0F172A] dark:border-[#F1F5F9]'
                        : 'bg-white dark:bg-[#0B1117] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#243240] hover:border-[#0F5C4D]'
                    }`}
                  >
                    <span>{rm}</span>
                    {cnt > 0 && (
                      <span className="font-mono text-[10px] opacity-80">({cnt})</span>
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setAddingRoom((v) => !v);
                  setAddingFloor(false);
                  setNewRoomName('');
                  setNewRoomSpaceType(inferSpaceTypeFromRoom(selectedFloor, ''));
                }}
                className="min-h-[30px] px-2 rounded-lg border border-dashed border-[#0F5C4D]/50 text-[#0F5C4D] dark:text-[#34D399] text-[11px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" />
                <span>فراغ</span>
              </button>
            </div>
          )}

          {/* Inline Add Floor Form */}
          {addingFloor && (
            <form onSubmit={handleAddCustomFloor} className="flex items-center gap-1.5 pt-1">
              <input
                autoFocus
                type="text"
                value={newFloorName}
                onChange={(e) => setNewFloorName(e.target.value)}
                placeholder="اسم الدور الجديد (مثال: القبو، الدور الثاني...)"
                className="flex-1 h-8 px-2.5 rounded-lg border border-[#0F5C4D] bg-[#F8F9FA] dark:bg-[#0B1117] text-xs focus:outline-none"
              />
              <button
                type="submit"
                className="h-8 px-3 rounded-lg bg-[#0F5C4D] text-white text-xs font-semibold shrink-0"
              >
                إضافة
              </button>
              <button
                type="button"
                onClick={() => setAddingFloor(false)}
                className="w-8 h-8 rounded-lg text-[#64748B] flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          {/* Inline Add Room Form */}
          {addingRoom && activeFloorObj && !activeFloorObj.isSingleSpace && (
            <form onSubmit={handleAddCustomRoom} className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1.5">
                <input
                  autoFocus
                  type="text"
                  value={newRoomName}
                  onChange={(e) => {
                    setNewRoomName(e.target.value);
                    setNewRoomSpaceType(inferSpaceTypeFromRoom(selectedFloor, e.target.value));
                  }}
                  placeholder="اسم الفراغ الجديد..."
                  className="flex-1 h-8 px-2.5 rounded-lg border border-[#0F5C4D] bg-[#F8F9FA] dark:bg-[#0B1117] text-xs focus:outline-none"
                />
                <button
                  type="submit"
                  className="h-8 px-3 rounded-lg bg-[#0F5C4D] text-white text-xs font-semibold shrink-0"
                >
                  حفظ
                </button>
                <button
                  type="button"
                  onClick={() => setAddingRoom(false)}
                  className="w-8 h-8 rounded-lg text-[#64748B] flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {SPACE_TYPES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setNewRoomSpaceType(st)}
                    className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium ${
                      newRoomSpaceType === st
                        ? 'bg-[#0F5C4D] text-white'
                        : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#475569] dark:text-[#CBD5E1]'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </form>
          )}

          {/* Locked Location Summary Strip */}
          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] font-bold truncate">
                <MapPin className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  مثبّت: {selectedFloor === activeRoomName ? selectedFloor : `${selectedFloor} › ${activeRoomName}`}
                </span>
              </span>
              <select
                value={activeRoomSpaceType}
                onChange={(e) => handleChangeSpaceType(e.target.value as SpaceType)}
                className="h-6 px-1.5 rounded-md border border-[#E2E8F0] dark:border-[#334155] bg-[#F8F9FA] dark:bg-[#0B1117] text-[10.5px] font-medium text-[#475569] dark:text-[#CBD5E1] focus:outline-none focus:border-[#0F5C4D]"
                title="نوع الفراغ (يحدد المكوّنات والملاحظات الظاهرة)"
              >
                {SPACE_TYPES.map((st) => (
                  <option key={st} value={st}>
                    نوع: {st}
                  </option>
                ))}
              </select>
            </div>
            <span className="text-[10.5px] text-[#64748B] dark:text-[#94A3B8] shrink-0">
              ملاحظات الفراغ: <strong className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">{activeRoomDefectCount}</strong>
            </span>
          </div>
        </div>

        {/* 3. MIDDLE PHOTO STAGE (Upload Dropzone OR Photo-by-Photo Viewer OR Completion Card) */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          {isDraggingOver && (
            <div className="absolute inset-0 z-30 bg-[#0F5C4D]/90 text-white flex flex-col items-center justify-center gap-2 pointer-events-none">
              <Upload className="w-10 h-10" />
              <p className="text-base font-bold">أفلت مجلد الصور أو الصور هنا</p>
            </div>
          )}

          {queue.length === 0 ? (
            /* Empty / Completed State */
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center overflow-y-auto">
              {totalLoadedCount > 0 ? (
                <div className="max-w-md w-full bg-white dark:bg-[#131C24] border border-[#16A34A]/40 rounded-2xl p-6 space-y-4 shadow-sm">
                  <div className="w-14 h-14 rounded-2xl bg-[#DCFCE7] dark:bg-[#16A34A]/20 text-[#16A34A] dark:text-[#4ADE80] flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-base font-display font-bold">
                      اكتمل فرز جميع صور المجلد!
                    </h3>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                      تم تدوين <strong className="font-mono text-[#0F5C4D] dark:text-[#34D399]">{taggedNotesCount}</strong> ملاحظة جديدة في هذا المشروع (إجمالي ملاحظات المشروع الآن: <strong className="font-mono">{defects.length}</strong>).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="min-h-[42px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-[#F8F9FA] dark:bg-[#0B1117] text-xs font-semibold flex items-center gap-1.5"
                    >
                      <FolderUp className="w-4 h-4 text-[#0F5C4D] dark:text-[#34D399]" />
                      <span>رفع مجلد آخر</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="min-h-[42px] px-5 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Check className="w-4 h-4" />
                      <span>إغلاق ومراجعة المشروع</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="max-w-lg w-full bg-white dark:bg-[#131C24] border-2 border-dashed border-[#CBD5E1] dark:border-[#334155] rounded-2xl p-6 sm:p-8 space-y-5">
                  <div className="w-14 h-14 rounded-2xl bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] flex items-center justify-center mx-auto">
                    <FolderUp className="w-7 h-7" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-display font-bold">
                      ارفع مجلد صور الفحص كامل دفعة واحدة
                    </h3>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                      ستظهر لك الصور <strong>صورة صورة</strong>، تختار الدور والفراغ بالأعلى (يبقى ثابتاً حتى تغيّره)، ثم تختار الملاحظة بالأسفل بنفس ترتيب التصوير السريع — ويمكنك تصغير الصفحة في أي لحظة لمراجعة ملاحظات المشروع.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="min-h-[46px] px-4 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors shadow-sm"
                    >
                      <FolderUp className="w-4 h-4 shrink-0" />
                      <span>اختيار مجلد صور كامل</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => filesInputRef.current?.click()}
                      className="min-h-[46px] px-4 rounded-xl border border-[#0F5C4D] bg-[#F0FDF4] dark:bg-[#0F5C4D]/20 text-[#0F5C4D] dark:text-[#34D399] hover:bg-[#DCFCE7] text-xs font-bold flex items-center justify-center gap-2 transition-colors"
                    >
                      <Images className="w-4 h-4 shrink-0" />
                      <span>اختيار مجموعة صور</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-[#94A3B8]">
                    أو اسحب المجلد / الصور وأفلتها هنا مباشرة (يدعم JPG, PNG, WebP, HEIC)
                  </p>
                </div>
              )}
            </div>
          ) : (
            /* Active Photo-by-Photo Stage */
            <div className="flex-1 min-h-0 flex flex-col bg-[#0F172A] relative overflow-hidden">
              {/* Floating Undo Banner */}
              {undoBanner && (
                <div className="absolute top-2.5 inset-x-3 z-20 flex justify-center pointer-events-none">
                  <div className="pointer-events-auto bg-[#0F172A]/95 border border-[#16A34A]/50 text-white rounded-xl px-3 py-1.5 shadow-xl flex items-center gap-2.5 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" />
                    <span className="truncate max-w-[220px] sm:max-w-[340px]">
                      حُفظت: <strong>{undoBanner.title}</strong> ({undoBanner.room})
                    </span>
                    <button
                      type="button"
                      onClick={handleUndoLast}
                      className="px-2 py-0.5 rounded-lg bg-[#0F5C4D] hover:bg-[#16A34A] text-white font-bold flex items-center gap-1 shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>تراجع</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Photo Top Utility Overlay (Filename + Sort + Skip + Discard) */}
              <div className="px-3 py-1.5 bg-black/50 text-white/90 flex items-center justify-between gap-2 text-[11px] shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <ImageIcon className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                  <span className="truncate font-mono text-[10.5px] opacity-90" dir="ltr">
                    {currentPhoto?.name}
                  </span>
                  {activeBatchPhotos.length > 1 && (
                    <span className="px-1.5 py-0.5 rounded bg-[#0F5C4D] text-white text-[10px] font-bold shrink-0">
                      {activeBatchPhotos.length} صور لنفس الملاحظة
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleSort(sortBy === 'name' ? 'time' : 'name')}
                    className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10.5px] font-medium transition-colors hidden sm:inline-flex items-center gap-1"
                    title="تبديل ترتيب عرض الصور"
                  >
                    <span>ترتيب: {sortBy === 'name' ? 'الاسم' : 'الوقت'}</span>
                  </button>
                  {queue.length > 1 && (
                    <button
                      type="button"
                      onClick={handleSkipCurrent}
                      className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10.5px] font-semibold flex items-center gap-1 transition-colors"
                      title="تخطي هذه الصورة مؤقتاً والانتقال للتالية"
                    >
                      <SkipForward className="w-3 h-3" />
                      <span>تخطي</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDiscardCurrent}
                    className="px-2 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/40 text-red-200 text-[10.5px] font-semibold flex items-center gap-1 transition-colors"
                    title="إزالة هذه الصورة من قائمة الفرز بدون تسجيل ملاحظة"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span className="hidden sm:inline">حذف من القائمة</span>
                  </button>
                </div>
              </div>

              {/* Main Focused Photo Canvas */}
              <div className="flex-1 min-h-0 relative flex items-center justify-center p-2">
                {currentPhoto && (
                  <button
                    type="button"
                    onClick={() => setZoomedPhotoUrl(currentPhoto.previewUrl)}
                    className="relative h-full w-full flex items-center justify-center group focus:outline-none"
                    title="انقر لتكبير الصورة"
                  >
                    <img
                      src={currentPhoto.previewUrl}
                      alt={currentPhoto.name}
                      className="max-h-full max-w-full object-contain rounded-lg shadow-lg select-none"
                    />
                    <span className="absolute bottom-2 left-2 px-2 py-1 rounded-lg bg-black/65 text-white text-[10.5px] font-medium flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                      <ZoomIn className="w-3.5 h-3.5" />
                      <span>تكبير</span>
                    </span>
                  </button>
                )}

                {/* Prev / Next Navigation Arrows */}
                {queue.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentIndex((idx) => (idx - 1 >= 0 ? idx - 1 : queue.length - 1));
                        setExtraSelectedIds([]);
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center transition-colors"
                      aria-label="الصورة السابقة"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentIndex((idx) => (idx + 1 < queue.length ? idx + 1 : 0));
                        setExtraSelectedIds([]);
                      }}
                      className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center transition-colors"
                      aria-label="الصورة التالية"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                  </>
                )}

                {saving && (
                  <div className="absolute inset-0 bg-black/45 flex items-center justify-center z-20">
                    <div className="bg-white dark:bg-[#131C24] text-[#0F172A] dark:text-[#F1F5F9] px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 text-xs font-bold">
                      <Loader2 className="w-4 h-4 animate-spin text-[#0F5C4D]" />
                      <span>جاري حفظ الملاحظة والصورة...</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Compact Filmstrip (jump between photos OR tick + to attach extra angle to same note) */}
              {queue.length > 1 && (
                <div className="px-3 py-1.5 bg-black/65 border-t border-white/10 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                  {queue.map((item, idx) => {
                    const isCurrent = idx === currentIndex;
                    const isExtra = extraSelectedIds.includes(item.id);
                    return (
                      <div key={item.id} className="relative shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentIndex(idx);
                            setExtraSelectedIds((prev) => prev.filter((id) => id !== item.id));
                          }}
                          className={`w-11 h-11 rounded-lg overflow-hidden border-2 transition-all block ${
                            isCurrent
                              ? 'border-[#34D399] scale-105 ring-2 ring-[#34D399]/40'
                              : isExtra
                              ? 'border-[#FBBF24]'
                              : 'border-white/20 opacity-70 hover:opacity-100'
                          }`}
                          title={item.name}
                        >
                          <img
                            src={item.previewUrl}
                            alt={item.name}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                        </button>
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleExtraPhoto(item.id);
                            }}
                            className={`absolute -top-1 -left-1 w-4 h-4 rounded-full text-[9px] font-bold flex items-center justify-center shadow ${
                              isExtra
                                ? 'bg-[#FBBF24] text-[#0F172A]'
                                : 'bg-black/80 text-white hover:bg-[#0F5C4D]'
                            }`}
                            title={
                              isExtra
                                ? 'إلغاء إرفاق هذه الصورة مع الملاحظة الحالية'
                                : 'إرفاق هذه الصورة أيضاً مع الملاحظة الحالية'
                            }
                          >
                            {isExtra ? <Check className="w-2.5 h-2.5" /> : <Plus className="w-2.5 h-2.5" />}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. BOTTOM QUICK-ADD DEFECT PICKER — Exact same order & UX as FieldCameraQuickAddOverlay */}
        {queue.length > 0 && (
          <div className="bg-white dark:bg-[#131C24] border-t border-[#E2E8F0] dark:border-[#243240] px-3 sm:px-4 pt-2.5 pb-3 pb-safe-3 shrink-0">
            <div className="max-w-3xl mx-auto space-y-2">
              {/* Row 1: Freehand Title / Search Input + Save Button */}
              <form onSubmit={handleSubmitCustom} className="flex items-center gap-2">
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="العنوان أو ابحث بالكتابة..."
                  disabled={saving}
                  className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F5C4D]"
                />
                {hasTypedTitle && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="h-10 px-4 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center gap-1 shrink-0 active:scale-95 transition-transform disabled:opacity-50"
                  >
                    <Check className="w-4 h-4" />
                    <span>{saving ? '...' : 'حفظ'}</span>
                  </button>
                )}
              </form>

              {/* Live Arabic Search Suggestions Strip (>=2 chars) */}
              {showSuggestions && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {searchSuggestions.map((item) => {
                    const isFlashed = flashedKey === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        disabled={saving}
                        onClick={() => handleTapSuggestion(item)}
                        className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 active:scale-[0.97] transition-all ${
                          isFlashed
                            ? 'border-[#16A34A] bg-[#DCFCE7] text-[#15803D]'
                            : item.isCustom
                            ? 'border-2 border-[#9333EA] bg-[#FAF5FF] dark:bg-[#9333EA]/15 text-[#7E22CE] dark:text-[#E9D5FF]'
                            : 'border-[#0F5C4D]/40 bg-[#F0FDF4] dark:bg-[#0F5C4D]/20 text-[#0F172A] dark:text-[#F1F5F9]'
                        }`}
                      >
                        <span>{item.title}</span>
                        {item.isCustom && (
                          <span className="px-1 py-0.2 rounded bg-[#F3E8FF] text-[#7E22CE] text-[9.5px] font-bold">
                            جديدة
                          </span>
                        )}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSubmitCustom()}
                    className="min-h-[34px] px-2.5 py-1 rounded-xl border-2 border-[#9333EA] bg-[#FAF5FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF] text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1 active:scale-[0.97]"
                  >
                    <span>+ إضافة «{trimmedTitle}»</span>
                  </button>
                </div>
              )}

              {/* Row 2: 4 Sections Strip (إنشاء / تشطيبات / كهرباء / سباكة) */}
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F1F4F6] dark:bg-[#0B1117]">
                {SECTIONS.map((sec) => {
                  const active = selectedSection === sec;
                  const count = sectionCounts[sec];
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setSelectedSection(sec)}
                      className={`h-8 rounded-lg text-[11px] font-bold transition-colors flex items-center justify-center gap-1 ${
                        active
                          ? 'bg-[#0F5C4D] text-white shadow-xs'
                          : count === 0
                          ? 'text-[#94A3B8] dark:text-[#475569]'
                          : 'text-[#334155] dark:text-[#CBD5E1] hover:bg-white/60 dark:hover:bg-[#1E293B]'
                      }`}
                    >
                      <span>{sec}</span>
                    </button>
                  );
                })}
              </div>

              {/* Row 3: Filtered Component Tiles */}
              {filteredComponents.length === 0 ? (
                <div className="py-2 text-center text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  لا توجد مكوّنات لقسم «{selectedSection}» في ({activeRoomSpaceType}) — اختر قسماً آخر أو اكتب العنوان.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-1">
                    {filteredComponents.map((comp) => {
                      const isSelected = activeComponent === comp;
                      return (
                        <button
                          key={comp}
                          type="button"
                          onClick={() => setSelectedComponent(comp)}
                          className={`min-h-[34px] px-2 py-1 rounded-lg border text-[11px] font-semibold leading-tight text-center transition-colors truncate ${
                            isSelected
                              ? 'bg-[#0F172A] dark:bg-[#F1F5F9] border-[#0F172A] dark:border-[#F1F5F9] text-white dark:text-[#0F172A]'
                              : 'bg-[#F8F9FA] dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240] text-[#334155] dark:text-[#CBD5E1] hover:border-[#0F5C4D]'
                          }`}
                        >
                          {comp}
                        </button>
                      );
                    })}
                  </div>

                  {/* Row 4: Preset Finding Chips (1-tap instant save -> advances to next photo!) */}
                  {presetFindings.length > 0 && (
                    <div className="pt-1 border-t border-[#F1F4F6] dark:border-[#1E293B]">
                      <div
                        className={
                          useHorizontalFindings
                            ? 'grid grid-rows-2 grid-flow-col auto-cols-max gap-1.5 overflow-x-auto no-scrollbar pb-0.5'
                            : 'grid grid-cols-2 sm:grid-cols-3 gap-1.5'
                        }
                      >
                        {presetFindings.map((finding, idx) => {
                          const key = `${activeComponent}::${selectedSection}::${idx}`;
                          const isFlashed = flashedKey === key;
                          return (
                            <button
                              key={key}
                              type="button"
                              disabled={saving}
                              onClick={() => handleTapPreset(finding, idx)}
                              className={`min-h-[36px] px-2.5 py-1.5 rounded-xl border text-right text-[11px] font-semibold leading-snug transition-all active:scale-[0.97] flex items-center justify-between gap-1.5 ${
                                useHorizontalFindings ? 'max-w-[220px]' : ''
                              } ${
                                isFlashed
                                  ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25 text-[#15803D] dark:text-[#4ADE80]'
                                  : 'border-[#CBD5E1] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F5C4D] hover:bg-[#F0FDF4] dark:hover:bg-[#0F5C4D]/15'
                              }`}
                            >
                              <span className="line-clamp-2">{finding.title}</span>
                              {isFlashed && <Check className="w-3.5 h-3.5 shrink-0 stroke-[3]" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Fullscreen Zoom Overlay for Current Photo */}
      {zoomedPhotoUrl && (
        <div
          className="fixed inset-0 z-[80] bg-black/95 flex items-center justify-center p-4"
          onClick={() => setZoomedPhotoUrl(null)}
        >
          <button
            type="button"
            onClick={() => setZoomedPhotoUrl(null)}
            className="absolute top-4 left-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            aria-label="إغلاق التكبير"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={zoomedPhotoUrl}
            alt="معاينة مكبرة"
            className="max-h-[92vh] max-w-[94vw] object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
