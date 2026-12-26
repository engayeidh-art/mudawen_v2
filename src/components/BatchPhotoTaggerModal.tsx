import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  FolderUp,
  Image as ImageIcon,
  Images,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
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
  PICKER_TABS,
  PICKER_TAB_META,
  PickerTab,
  SHORT_LABEL_MAX,
  findingLabel,
  getPickerTab,
  getTabFindings,
  sectionForTab,
  SPACE_TYPES,
  actionTypeToLegacySeverity,
  buildFloorRoomTree,
  getPickerSpaceGroups,
  getDefaultFloorsForPropertyType,
  getFindingsForComponent,
  inferSpaceTypeFromRoom,
  isSingleSpaceFloor,
  normalizeActionType,
  normalizeFindingType,
  normalizeSection,
} from '../data/notesLibraryV5';
import { useShowAllLibrary } from '../lib/customization';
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

interface BackgroundSaveJob {
  jobId: string;
  photos: QueuedBatchPhoto[];
  floor: string;
  room: string;
  roomKey: string;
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
  orderIndex: number;
  status: 'queued' | 'processing' | 'done' | 'failed' | 'cancelled';
  createdDefectId?: string;
}

interface UndoBatchAction {
  jobId: string;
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
const MAX_CONCURRENT_BG_JOBS = 2;
const FILMSTRIP_BEFORE = 4;
const FILMSTRIP_AFTER = 8;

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
    (item) =>
      typeof (item as DataTransferItem & { webkitGetAsEntry?: () => unknown })
        .webkitGetAsEntry === 'function'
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

  // Non-blocking background save queue state (summary counts only for 60fps UI!)
  const [pendingJobsCount, setPendingJobsCount] = useState(0);
  const [failedJobsCount, setFailedJobsCount] = useState(0);
  const jobsRef = useRef<BackgroundSaveJob[]>([]);
  const activeWorkersRef = useRef(0);
  const nextOrderIndexRef = useRef(defects.length);
  const phrasebookRef = useRef(customPhrasebook);
  const reportRef = useRef(report);

  useEffect(() => {
    phrasebookRef.current = customPhrasebook;
  }, [customPhrasebook]);

  useEffect(() => {
    reportRef.current = report;
  }, [report]);

  useEffect(() => {
    if (defects.length > nextOrderIndexRef.current) {
      nextOrderIndexRef.current = defects.length;
    }
  }, [defects.length]);

  // Sticky Floor & Room selection (stays locked until engineer changes it!)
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
  const [selectedSection, setSelectedSection] = useState<PickerTab>('تشطيبات');
  const [selectedComponent, setSelectedComponent] = useState<string>('');
  const [titleInput, setTitleInput] = useState('');
  const [flashedKey, setFlashedKey] = useState<string | null>(null);
  const [undoBanner, setUndoBanner] = useState<UndoBatchAction | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const createdUrlsRef = useRef<Set<string>>(new Set());
  const decodedUrlsRef = useRef<Set<string>>(new Set());

  // Cleanup all object URLs & timers on unmount
  useEffect(() => {
    const urls = createdUrlsRef.current;
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  // Warn before closing browser tab if background uploads are still in flight
  useEffect(() => {
    if (pendingJobsCount === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [pendingJobsCount]);

  // Sync summary counters from jobsRef
  const syncJobCounters = useCallback(() => {
    let pending = 0;
    let failed = 0;
    for (const j of jobsRef.current) {
      if (j.status === 'queued' || j.status === 'processing') pending += 1;
      else if (j.status === 'failed') failed += 1;
    }
    setPendingJobsCount(pending);
    setFailedJobsCount(failed);
  }, []);

  // Background queue processor (concurrency = 2, non-blocking, supports mid-flight Undo cancellation!)
  const pumpBackgroundQueue = useCallback(() => {
    const runNext = async () => {
      if (activeWorkersRef.current >= MAX_CONCURRENT_BG_JOBS) return;
      const job = jobsRef.current.find((j) => j.status === 'queued');
      if (!job) return;

      job.status = 'processing';
      activeWorkersRef.current += 1;
      syncJobCounters();

      try {
        // Yield 1 frame so instant UI transition renders smoothly before canvas compression starts
        await new Promise((r) => window.setTimeout(r, 16));
        if ((job.status as string) === 'cancelled') return;

        // Compress & save locally + kick off cloud upload
        const uploadResults = await Promise.all(
          job.photos.map((item) => saveAndUploadPhoto(workspace.id, report.id, item.file))
        );

        if ((job.status as string) === 'cancelled') return;

        const defectPhotos: DefectPhoto[] = uploadResults
          .slice(0, MAX_DEFECT_PHOTOS)
          .map((res) => ({
            id: res.photoId,
            url: res.downloadUrl || `local://${res.photoId}`,
            storagePath: res.storagePath || '',
            syncState: res.syncState,
            createdAt: Date.now(),
          }));
        const primary = defectPhotos[0];

        const newDefectId = await addDefectToReport(workspace.id, report.id, {
          floor: job.floor,
          room: job.room,
          component: job.component || '',
          category: job.section,
          section: job.section,
          actionType: job.actionType,
          findingType: job.findingType,
          title: job.title.slice(0, 180),
          description: (job.description || '').slice(0, 2000),
          sbcCode: (job.sbcCode || '').slice(0, 60),
          severity: actionTypeToLegacySeverity(job.actionType),
          recommendation: (job.recommendation || '').slice(0, 1500),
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
          orderIndex: job.orderIndex,
          ...(job.isCustom ? { isCustom: true } : {}),
        });

        job.createdDefectId = newDefectId;

        // If user clicked Undo while addDefectToReport was in flight, clean up the created defect
        if ((job.status as string) === 'cancelled') {
          await deleteDefectItem(workspace.id, report.id, newDefectId).catch(() => {});
          return;
        }

        await Promise.all(
          defectPhotos.map((p, index) =>
            bindQueuedPhotoToDefect(p.id, newDefectId, index === 0 ? 'before' : 'gallery')
          )
        );

        if (job.alsoAddToPhrasebook) {
          const targetNormTitle = normalizeArabicText(job.title);
          const targetComp = (job.component || '').trim();
          const alreadyExists = phrasebookRef.current.some(
            (t) =>
              normalizeArabicText(t.title) === targetNormTitle &&
              normalizeSection(t.section || t.category) === job.section &&
              (t.component || '').trim() === targetComp
          );
          if (!alreadyExists) {
            addCustomPhrasebookTemplate(workspace.id, {
              title: job.title,
              section: job.section,
              component: targetComp,
              actionType: job.actionType,
              findingType: job.findingType,
              description: '',
              recommendation: '',
              sbcCode: '',
              isCustom: true,
            }).catch(() => {});
          }
        }

        const latestReport = reportRef.current;
        if ((latestReport.inspectedCleanRooms || []).includes(job.roomKey)) {
          await toggleInspectedCleanRoom(
            workspace.id,
            latestReport,
            job.floor,
            job.room,
            false
          ).catch(() => {});
        }

        if ((job.status as string) !== 'cancelled') {
          job.status = 'done';
        }
      } catch (err) {
        console.error('BatchPhotoTagger background save error:', err);
        if ((job.status as string) !== 'cancelled') {
          job.status = 'failed';
        }
      } finally {
        activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
        syncJobCounters();
        // Kick next queued item immediately
        void runNext();
      }
    };

    while (
      activeWorkersRef.current < MAX_CONCURRENT_BG_JOBS &&
      jobsRef.current.some((j) => j.status === 'queued')
    ) {
      void runNext();
    }
  }, [workspace.id, report.id, syncJobCounters]);

  const handleRetryFailedJobs = () => {
    let requeued = 0;
    for (const j of jobsRef.current) {
      if (j.status === 'failed') {
        j.status = 'queued';
        requeued += 1;
      }
    }
    if (requeued > 0) {
      syncJobCounters();
      pumpBackgroundQueue();
      onToast(`جاري إعادة محاولة حفظ ${requeued} ملاحظة...`);
    }
  };

  // Ensure selectedFloor and selectedRoom stay valid if tree updates
  useEffect(() => {
    if (floorRoomTree.length === 0) return;
    const matchFloor = floorRoomTree.find((g) => g.floor === selectedFloor);
    if (!matchFloor) {
      const preferred = floorRoomTree.find((g) => g.floor === 'الدور الأرضي') || floorRoomTree[0];
      setSelectedFloor(preferred.floor);
      setSelectedRoom(
        preferred.isSingleSpace ? preferred.floor : preferred.rooms[0] || preferred.floor
      );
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

  // Pre-decode next 3 photos + previous 1 photo in memory for 0ms instant transitions!
  useEffect(() => {
    if (queue.length === 0) return;
    const indicesToPreload = [
      currentIndex + 1,
      currentIndex + 2,
      currentIndex + 3,
      currentIndex - 1,
    ];
    for (const idx of indicesToPreload) {
      if (idx < 0 || idx >= queue.length) continue;
      const url = queue[idx]?.previewUrl;
      if (!url || decodedUrlsRef.current.has(url)) continue;
      decodedUrlsRef.current.add(url);
      const img = new Image();
      img.src = url;
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {});
      }
    }
  }, [queue, currentIndex]);

  const activeFloorObj = useMemo(
    () => floorRoomTree.find((g) => g.floor === selectedFloor) || floorRoomTree[0],
    [floorRoomTree, selectedFloor]
  );

  const activeRoomName = activeFloorObj?.isSingleSpace
    ? activeFloorObj.floor
    : selectedRoom || activeFloorObj?.rooms[0] || activeFloorObj?.floor || 'الصالة';

  const activeRoomKey = `${selectedFloor}::${activeRoomName}`;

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
  // Whole library grouped by space type: always for projects without rooms, or via الإعدادات ← تخصيص
  const showAllSpaces = useShowAllLibrary(report);
  const spaceGroups = useMemo(
    () => getPickerSpaceGroups(notesLibrary, activeRoomSpaceType, showAllSpaces),
    [notesLibrary, activeRoomSpaceType, showAllSpaces]
  );
  const roomComponents = useMemo(() => spaceGroups.flatMap((g) => g.components), [spaceGroups]);
  const componentSpaceType = useMemo(() => {
    const m = new Map<string, SpaceType>();
    for (const g of spaceGroups) for (const c of g.components) m.set(c, g.type);
    return m;
  }, [spaceGroups]);

  const sectionCounts = useMemo(() => {
    const counts: Record<PickerTab, number> = { تشطيبات: 0, سباكة: 0, كهرباء: 0, أخرى: 0 };
    for (const tab of PICKER_TABS) {
      counts[tab] = roomComponents.filter((c) => getTabFindings(notesLibrary, c, tab).length > 0).length;
    }
    return counts;
  }, [notesLibrary, roomComponents]);

  useEffect(() => {
    if (sectionCounts[selectedSection] === 0) {
      const fallback = PICKER_TABS.find((s) => sectionCounts[s] > 0);
      if (fallback) setSelectedSection(fallback);
    }
  }, [sectionCounts, selectedSection]);

  const filteredComponents = useMemo(() => {
    return roomComponents.filter((c) => getTabFindings(notesLibrary, c, selectedSection).length > 0);
  }, [notesLibrary, roomComponents, selectedSection]);

  const activeComponent = useMemo(() => {
    if (selectedComponent && filteredComponents.includes(selectedComponent)) {
      return selectedComponent;
    }
    // Section with no ready components → «أخرى» is taken automatically
    return filteredComponents[0] || 'أخرى';
  }, [selectedComponent, filteredComponents]);

  useEffect(() => {
    if (activeComponent !== selectedComponent) {
      setSelectedComponent(activeComponent);
    }
  }, [activeComponent, selectedComponent]);

  const presetFindings = useMemo(() => {
    if (!activeComponent) return [] as LibraryFindingItem[];
    return getTabFindings(notesLibrary, activeComponent, selectedSection);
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
      if (!`${normTitle} ${normalizeArabicText(finding.shortTitle || '')}`.includes(normQuery)) return;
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

  // Windowed filmstrip slice (only renders up to 13 thumbnails around currentIndex -> zero DOM/memory lag!)
  const filmstripWindow = useMemo(() => {
    if (queue.length <= 1) return { start: 0, end: 0, items: [] as { item: QueuedBatchPhoto; index: number }[] };
    const start = Math.max(0, currentIndex - FILMSTRIP_BEFORE);
    const end = Math.min(queue.length, currentIndex + FILMSTRIP_AFTER + 1);
    const items: { item: QueuedBatchPhoto; index: number }[] = [];
    for (let i = start; i < end; i += 1) {
      items.push({ item: queue[i], index: i });
    }
    return { start, end, items };
  }, [queue, currentIndex]);

  // Keyboard navigation when expanded and not typing
  useEffect(() => {
    if (isMinimized || queue.length <= 1) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && zoomedPhotoUrl) {
        setZoomedPhotoUrl(null);
        return;
      }
      if (zoomedPhotoUrl) return;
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
      copy.sort(
        (a, b) =>
          a.lastModified - b.lastModified ||
          a.name.localeCompare(b.name, undefined, { numeric: true })
      );
    } else {
      copy.sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
      );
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
    onToast(`تم تحميل ${sortedNew.length} صورة جاهزة للفرز السريع`);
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
    const defaults = getDefaultFloorsForPropertyType(report.propertyType, report.noRooms);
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

  const triggerBriefFlash = (key: string) => {
    setFlashedKey(key);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashedKey((curr) => (curr === key ? null : curr));
    }, 220);
  };

  // ZERO-WAIT Optimistic Enqueue: advances to next photo in <1ms and processes save/upload in background!
  const enqueueTaggedDefect = (params: {
    flashKey?: string;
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
    if (activeBatchPhotos.length === 0) return;

    const photosToAttach = [...activeBatchPhotos];
    const usedIds = new Set(photosToAttach.map((p) => p.id));
    const savedAtIndex = currentIndex;
    const jobId = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const orderIndex = nextOrderIndexRef.current;
    nextOrderIndexRef.current += 1;

    if (params.flashKey) triggerBriefFlash(params.flashKey);

    // 1. Instant UI advance (0ms wait!) while keeping sticky Floor & Room locked
    setQueue((prev) => prev.filter((item) => !usedIds.has(item.id)));
    setExtraSelectedIds([]);
    setTaggedNotesCount((c) => c + 1);
    setTitleInput('');

    // 2. Push to background processing queue
    const job: BackgroundSaveJob = {
      jobId,
      photos: photosToAttach,
      floor: selectedFloor,
      room: activeRoomName,
      roomKey: activeRoomKey,
      title: params.title,
      section: params.section,
      component: params.component,
      actionType: params.actionType,
      findingType: params.findingType,
      description: params.description,
      recommendation: params.recommendation,
      sbcCode: params.sbcCode,
      isCustom: params.isCustom,
      alsoAddToPhrasebook: params.alsoAddToPhrasebook,
      orderIndex,
      status: 'queued',
    };
    jobsRef.current.push(job);
    syncJobCounters();
    pumpBackgroundQueue();

    // 3. Instant Undo banner (cancels queued/in-flight job OR deletes created defect)
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoBanner({
      jobId,
      title: params.title,
      floor: selectedFloor,
      room: activeRoomName,
      restoredPhotos: photosToAttach,
      insertIndex: savedAtIndex,
    });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoBanner(null);
    }, 6500);
  };

  const handleTapPreset = (finding: LibraryFindingItem, idx: number) => {
    if (!activeComponent || !currentPhoto) return;
    const key = `${activeComponent}::${selectedSection}::${idx}`;
    enqueueTaggedDefect({
      flashKey: key,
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

  const handleTapSuggestion = (item: SearchSuggestionItem) => {
    if (!currentPhoto) return;
    if (item.kind === 'library') {
      const sec = normalizeSection(item.finding.section);
      setSelectedSection(getPickerTab(item.component, sec));
      setSelectedComponent(item.component);
      enqueueTaggedDefect({
        flashKey: item.key,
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
      setSelectedSection(getPickerTab(comp, sec));
      if (comp) setSelectedComponent(comp);
      enqueueTaggedDefect({
        flashKey: item.key,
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

  const handleSubmitCustom = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = titleInput.trim();
    if (!clean || !currentPhoto) return;
    enqueueTaggedDefect({
      title: clean,
      section: sectionForTab(notesLibrary, selectedSection, activeComponent),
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

  const handleUndoLast = () => {
    if (!undoBanner) return;
    const action = undoBanner;
    setUndoBanner(null);
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);

    // Mark job cancelled synchronously
    const job = jobsRef.current.find((j) => j.jobId === action.jobId);
    if (job) {
      const alreadyCreatedId = job.createdDefectId;
      job.status = 'cancelled';
      syncJobCounters();
      if (alreadyCreatedId) {
        deleteDefectItem(workspace.id, report.id, alreadyCreatedId).catch(() => {});
      }
    }

    // Restore photo(s) back to their exact spot in queue immediately!
    setQueue((prev) => {
      const next = [...prev];
      const safeIndex = Math.min(action.insertIndex, next.length);
      next.splice(safeIndex, 0, ...action.restoredPhotos);
      return next;
    });
    setCurrentIndex(action.insertIndex);
    setTaggedNotesCount((c) => Math.max(0, c - 1));
    onToast('تم التراجع وإرجاع الصورة فوراً');
  };

  const handleRequestClose = () => {
    if ((queue.length > 0 || pendingJobsCount > 0) && !confirmCloseOpen) {
      setConfirmCloseOpen(true);
      return;
    }
    onClose();
  };

  const trimmedTitle = titleInput.trim();
  const hasTypedTitle = trimmedTitle.length > 0;
  const showSuggestions = trimmedTitle.length >= 2;
  const useHorizontalFindings =
    presetFindings.length > 6 && presetFindings.some((f) => findingLabel(f).length > SHORT_LABEL_MAX);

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

  // MINIMIZED FLOATING BAR — lets the engineer inspect all project notes freely while background saves keep running!
  if (isMinimized) {
    return (
      <>
        {hiddenInputs}
        <div
          className={`fixed z-50 no-print left-3 right-3 sm:left-6 sm:right-auto sm:w-[430px] ${
            isMobileLayout
              ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))]'
              : 'bottom-5'
          }`}
        >
          <div className="bg-white dark:bg-[#131C24] border-2 border-[#0F5C4D] rounded-2xl shadow-2xl p-2.5 flex items-center gap-3">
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
                {pendingJobsCount > 0 ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Images className="w-5 h-5" />
                )}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9] truncate">
                  فرز مجلد الصور
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] text-[10px] font-mono font-bold shrink-0">
                  {queue.length > 0 ? `متبقي ${queue.length}` : 'مكتمل'}
                </span>
                {pendingJobsCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-bold flex items-center gap-1 shrink-0">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    <span>حفظ ({pendingJobsCount})</span>
                  </span>
                )}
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
                className="min-h-[38px] px-3 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center gap-1.5 transition-colors active:scale-95"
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
              <span>
                {pendingJobsCount > 0
                  ? `جاري حفظ ${pendingJobsCount} ملاحظة بالخلفية. يفضّل الانتظار ثوانٍ قبل الإغلاق.`
                  : `متبقي ${queue.length} صورة لم تُدوَّن. هل تريد إغلاق الفرز؟`}
              </span>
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
        {/* 1. TOP HEADER BAR — Progress + Live Background Queue Pill + Minimize + Add More + Close */}
        <div className="bg-white dark:bg-[#131C24] border-b border-[#E2E8F0] dark:border-[#243240] px-3 sm:px-4 py-2.5 pt-safe flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] flex items-center justify-center shrink-0">
              <FolderUp className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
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
                    دُوّنت {taggedNotesCount}
                  </span>
                )}

                {/* Non-blocking Background Queue Status Pill */}
                {pendingJobsCount > 0 ? (
                  <span className="px-2 py-0.5 rounded-lg bg-[#FFFBEB] dark:bg-[#291C0B] border border-[#F59E0B]/40 text-[#92400E] dark:text-[#FCD34D] text-[10.5px] font-bold flex items-center gap-1 shrink-0">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>جاري الحفظ بالخلفية ({pendingJobsCount})</span>
                  </span>
                ) : taggedNotesCount > 0 && failedJobsCount === 0 ? (
                  <span className="px-2 py-0.5 rounded-lg bg-[#F0FDF4] dark:bg-[#0F5C4D]/20 text-[#15803D] dark:text-[#4ADE80] text-[10.5px] font-semibold flex items-center gap-1 shrink-0">
                    <CloudUpload className="w-3 h-3" />
                    <span>تم حفظ الكل ✓</span>
                  </span>
                ) : null}

                {failedJobsCount > 0 && (
                  <button
                    type="button"
                    onClick={handleRetryFailedJobs}
                    className="px-2 py-0.5 rounded-lg bg-[#FEF2F2] border border-[#FCA5A5] text-[#DC2626] hover:bg-[#FEE2E2] text-[10.5px] font-bold flex items-center gap-1 shrink-0"
                    title="إعادة محاولة حفظ الملاحظات المتعثرة"
                  >
                    <AlertCircle className="w-3 h-3" />
                    <span>تعثر ({failedJobsCount})</span>
                    <RefreshCw className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
              <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate hidden sm:block">
                اضغط الملاحظة للانتقال الفوري للصورة التالية بينما يتم الضغط والحفظ بالخلفية تلقائياً
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsMinimized(true)}
              className="min-h-[34px] px-2.5 rounded-xl border border-[#0F5C4D]/40 bg-[#F0FDF4] dark:bg-[#0F5C4D]/20 text-[#0F5C4D] dark:text-[#34D399] hover:bg-[#DCFCE7] dark:hover:bg-[#0F5C4D]/30 text-xs font-bold flex items-center gap-1.5 transition-colors active:scale-95"
              title="تصغير النافذة لمراجعة الملاحظات المكتوبة بالمشروع مع استمرار الحفظ بالخلفية"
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
                className="min-h-[34px] px-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B1117] text-[#334155] dark:text-[#CBD5E1] hover:border-[#0F5C4D] text-xs font-semibold flex items-center gap-1 active:scale-95 transition-transform"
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

        {/* Confirm close bar if remaining photos OR in-flight background jobs */}
        {confirmCloseOpen && (
          <div className="bg-[#FFFBEB] dark:bg-[#291C0B] border-b border-[#F59E0B]/40 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#92400E] dark:text-[#FCD34D] shrink-0">
            <span className="font-medium">
              {pendingJobsCount > 0
                ? `جاري حفظ ${pendingJobsCount} ملاحظة بالخلفية حالياً. يمكنك تصغير الصفحة لتكتمل العملية بأمان.`
                : `ما زال لديك ${queue.length} صورة في القائمة. يمكنك تصغير الصفحة بدلاً من الإغلاق للاحتفاظ بها.`}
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
                  className={`min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-all duration-100 active:scale-95 ${
                    active
                      ? 'bg-[#0F5C4D] text-white shadow-xs'
                      : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1] hover:bg-[#E2E8F0] dark:hover:bg-[#334155]'
                  }`}
                >
                  <span>{group.floor}</span>
                  {cnt > 0 && (
                    <span
                      className={`px-1 rounded text-[10px] font-mono ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-white dark:bg-[#0B1117] text-[#0F5C4D] dark:text-[#34D399]'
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
              className="min-h-[30px] px-2 rounded-lg border border-dashed border-[#0F5C4D]/50 text-[#0F5C4D] dark:text-[#34D399] text-[11px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-0.5 active:scale-95 transition-transform"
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
                    className={`min-h-[30px] px-2.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1 transition-all duration-100 active:scale-95 border ${
                      active
                        ? 'bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A] border-[#0F172A] dark:border-[#F1F5F9]'
                        : 'bg-white dark:bg-[#0B1117] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#243240] hover:border-[#0F5C4D]'
                    }`}
                  >
                    <span>{rm}</span>
                    {cnt > 0 && <span className="font-mono text-[10px] opacity-80">({cnt})</span>}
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
                className="min-h-[30px] px-2 rounded-lg border border-dashed border-[#0F5C4D]/50 text-[#0F5C4D] dark:text-[#34D399] text-[11px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-0.5 active:scale-95 transition-transform"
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
                  مثبّت:{' '}
                  {selectedFloor === activeRoomName
                    ? selectedFloor
                    : `${selectedFloor} › ${activeRoomName}`}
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
              ملاحظات الفراغ:{' '}
              <strong className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">
                {activeRoomDefectCount}
              </strong>
            </span>
          </div>
        </div>

        {/* 3. MIDDLE PHOTO STAGE (Upload Dropzone OR Instant Photo-by-Photo Viewer OR Completion Card) */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
          {isDraggingOver && (
            <div className="absolute inset-0 z-30 bg-[#0F5C4D]/90 text-white flex flex-col items-center justify-center gap-2 pointer-events-none">
              <Upload className="w-10 h-10" />
              <p className="text-base font-bold">أفلت مجلد الصور أو الصور هنا</p>
            </div>
          )}

          {queue.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center overflow-y-auto">
              {totalLoadedCount > 0 ? (
                <div className="max-w-md w-full bg-white dark:bg-[#131C24] border border-[#16A34A]/40 rounded-2xl p-6 space-y-4 shadow-sm">
                  <div className="w-14 h-14 rounded-2xl bg-[#DCFCE7] dark:bg-[#16A34A]/20 text-[#16A34A] dark:text-[#4ADE80] flex items-center justify-center mx-auto">
                    {pendingJobsCount > 0 ? (
                      <Loader2 className="w-8 h-8 animate-spin text-[#0F5C4D]" />
                    ) : (
                      <CheckCircle2 className="w-8 h-8" />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-display font-bold">
                      {pendingJobsCount > 0
                        ? 'اكتمل الفرز — جاري إنهاء الحفظ بالخلفية...'
                        : 'اكتمل فرز وحفظ جميع صور المجلد!'}
                    </h3>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                      تم تدوين{' '}
                      <strong className="font-mono text-[#0F5C4D] dark:text-[#34D399]">
                        {taggedNotesCount}
                      </strong>{' '}
                      ملاحظة في هذه الجلسة
                      {pendingJobsCount > 0
                        ? ` (متبقي ${pendingJobsCount} جاري حفظها ورفعها بالخلفية الآن).`
                        : ` (إجمالي ملاحظات المشروع الآن: ${defects.length}).`}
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
                    {pendingJobsCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setIsMinimized(true)}
                        className="min-h-[42px] px-5 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <Minimize2 className="w-4 h-4" />
                        <span>تصغير ومراجعة المشروع أثناء الحفظ</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onClose}
                        className="min-h-[42px] px-5 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <Check className="w-4 h-4" />
                        <span>إغلاق ومراجعة المشروع</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="max-w-lg w-full bg-white dark:bg-[#131C24] border-2 border-dashed border-[#CBD5E1] dark:border-[#334155] rounded-2xl p-6 sm:p-8 space-y-5">
                  <div className="w-14 h-14 rounded-2xl bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399] flex items-center justify-center mx-auto">
                    <FolderUp className="w-7 h-7" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-display font-bold">
                      رفع مجلد صور الفحص كاملاً دفعة واحدة
                    </h3>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                      ستظهر لك الصور <strong>صورة صورة</strong> بانتقال فوري، تختار الدور والفراغ بالأعلى (يبقى ثابتاً حتى تغيّره)، ثم تضغط الملاحظة بالأسفل فتنتقل للتالية فوراً بينما يتم الضغط والحفظ بالخلفية تلقائياً.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="min-h-[46px] px-4 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors shadow-sm active:scale-95"
                    >
                      <FolderUp className="w-4 h-4 shrink-0" />
                      <span>اختيار مجلد صور كامل</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => filesInputRef.current?.click()}
                      className="min-h-[46px] px-4 rounded-xl border border-[#0F5C4D] bg-[#F0FDF4] dark:bg-[#0F5C4D]/20 text-[#0F5C4D] dark:text-[#34D399] hover:bg-[#DCFCE7] text-xs font-bold flex items-center justify-center gap-2 transition-colors active:scale-95"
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
            /* Active Instant Photo-by-Photo Stage */
            <div className="flex-1 min-h-0 flex flex-col bg-[#0F172A] relative overflow-hidden">
              {/* Floating Instant Undo Banner */}
              {undoBanner && (
                <div className="absolute top-2.5 inset-x-3 z-20 flex justify-center pointer-events-none">
                  <div className="pointer-events-auto bg-[#0F172A]/95 border border-[#16A34A]/50 text-white rounded-xl px-3 py-1.5 shadow-xl flex items-center gap-2.5 text-xs">
                    <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" />
                    <span className="truncate max-w-[220px] sm:max-w-[340px]">
                      أُضيفت: <strong>{undoBanner.title}</strong> ({undoBanner.room})
                    </span>
                    <button
                      type="button"
                      onClick={handleUndoLast}
                      className="px-2 py-0.5 rounded-lg bg-[#0F5C4D] hover:bg-[#16A34A] text-white font-bold flex items-center gap-1 shrink-0 active:scale-95 transition-transform"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>تراجع</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Photo Top Utility Bar */}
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
                      className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10.5px] font-semibold flex items-center gap-1 transition-colors active:scale-95"
                      title="تخطي هذه الصورة مؤقتاً والانتقال للتالية"
                    >
                      <SkipForward className="w-3 h-3" />
                      <span>تخطي</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDiscardCurrent}
                    className="px-2 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/40 text-red-200 text-[10.5px] font-semibold flex items-center gap-1 transition-colors active:scale-95"
                    title="إزالة هذه الصورة من قائمة الفرز بدون تسجيل ملاحظة"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span className="hidden sm:inline">حذف من القائمة</span>
                  </button>
                </div>
              </div>

              {/* Main Focused Photo Canvas (Zero blocking spinner!) */}
              <div className="flex-1 min-h-0 relative flex items-center justify-center p-2">
                {currentPhoto && (
                  <button
                    type="button"
                    onClick={() => setZoomedPhotoUrl(currentPhoto.previewUrl)}
                    className="relative h-full w-full flex items-center justify-center group focus:outline-none"
                    title="انقر لتكبير الصورة"
                  >
                    <img
                      key={currentPhoto.id}
                      src={currentPhoto.previewUrl}
                      alt={currentPhoto.name}
                      decoding="sync"
                      className="max-h-full max-w-full object-contain rounded-lg shadow-lg select-none"
                    />
                    <span className="absolute bottom-2 left-2 px-2 py-1 rounded-lg bg-black/65 text-white text-[10.5px] font-medium flex items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
                      <ZoomIn className="w-3.5 h-3.5" />
                      <span>تكبير</span>
                    </span>
                  </button>
                )}

                {queue.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentIndex((idx) => (idx - 1 >= 0 ? idx - 1 : queue.length - 1));
                        setExtraSelectedIds([]);
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center transition-all active:scale-90"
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
                      className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center transition-all active:scale-90"
                      aria-label="الصورة التالية"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                  </>
                )}
              </div>

              {/* Windowed Filmstrip (only renders nearby ~13 thumbnails for ultra-fast smooth rendering!) */}
              {queue.length > 1 && (
                <div className="px-3 py-1.5 bg-black/65 border-t border-white/10 flex items-center justify-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                  {filmstripWindow.start > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentIndex(Math.max(0, filmstripWindow.start - 1));
                        setExtraSelectedIds([]);
                      }}
                      className="h-11 px-2 rounded-lg bg-white/10 hover:bg-white/20 text-white/85 text-[10px] font-mono shrink-0"
                      title="صور سابقة"
                    >
                      +{filmstripWindow.start}
                    </button>
                  )}

                  {filmstripWindow.items.map(({ item, index }) => {
                    const isCurrent = index === currentIndex;
                    const isExtra = extraSelectedIds.includes(item.id);
                    return (
                      <div key={item.id} className="relative shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentIndex(index);
                            setExtraSelectedIds((prev) => prev.filter((id) => id !== item.id));
                          }}
                          className={`w-11 h-11 rounded-lg overflow-hidden border-2 transition-all duration-100 block ${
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
                            decoding="async"
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        </button>
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleExtraPhoto(item.id);
                            }}
                            className={`absolute -top-1 -left-1 w-4 h-4 rounded-full text-[9px] font-bold flex items-center justify-center shadow transition-transform active:scale-90 ${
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
                            {isExtra ? (
                              <Check className="w-2.5 h-2.5" />
                            ) : (
                              <Plus className="w-2.5 h-2.5" />
                            )}
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {filmstripWindow.end < queue.length && (
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentIndex(Math.min(queue.length - 1, filmstripWindow.end));
                        setExtraSelectedIds([]);
                      }}
                      className="h-11 px-2 rounded-lg bg-white/10 hover:bg-white/20 text-white/85 text-[10px] font-mono shrink-0"
                      title="صور لاحقة"
                    >
                      +{queue.length - filmstripWindow.end}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. BOTTOM QUICK-ADD DEFECT PICKER — Zero-wait instant 1-tap saving (exact FieldCameraQuickAddOverlay order!) */}
        {queue.length > 0 && (
          <div className="bg-white dark:bg-[#131C24] border-t border-[#E2E8F0] dark:border-[#243240] px-3 sm:px-4 pt-2.5 pb-3 pb-safe-3 shrink-0">
            <div className="max-w-3xl mx-auto space-y-2">
              {/* Row 1: Freehand Title / Search Input + Instant Save Button */}
              <form onSubmit={handleSubmitCustom} className="flex items-center gap-2">
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="العنوان أو ابحث بالكتابة..."
                  className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F5C4D]"
                />
                {hasTypedTitle && (
                  <button
                    type="submit"
                    className="h-10 px-4 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold flex items-center gap-1 shrink-0 active:scale-95 transition-transform duration-100"
                  >
                    <Check className="w-4 h-4" />
                    <span>حفظ</span>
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
                        onClick={() => handleTapSuggestion(item)}
                        className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-[11px] font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 active:scale-[0.95] transition-all duration-100 ${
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
                    onClick={() => handleSubmitCustom()}
                    className="min-h-[34px] px-2.5 py-1 rounded-xl border-2 border-[#9333EA] bg-[#FAF5FF] dark:bg-[#9333EA]/20 text-[#7E22CE] dark:text-[#E9D5FF] text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1 active:scale-[0.95] transition-transform duration-100"
                  >
                    <span>+ إضافة «{trimmedTitle}»</span>
                  </button>
                </div>
              )}

              {/* Row 2: 4 Tabs Strip (المعماري / السباكة / الكهرباء / أخرى) */}
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F1F4F6] dark:bg-[#0B1117]">
                {PICKER_TABS.map((sec) => {
                  const active = selectedSection === sec;
                  const count = sectionCounts[sec];
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setSelectedSection(sec)}
                      className={`h-8 rounded-lg text-[11px] font-bold transition-all duration-100 active:scale-[0.97] flex items-center justify-center gap-1 ${
                        active
                          ? 'bg-[#0F5C4D] text-white shadow-xs'
                          : count === 0
                          ? 'text-[#94A3B8] dark:text-[#475569]'
                          : 'text-[#334155] dark:text-[#CBD5E1] hover:bg-white/60 dark:hover:bg-[#1E293B]'
                      }`}
                    >
                      <span>{PICKER_TAB_META[sec].label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Row 3: Filtered Component Tiles */}
              {filteredComponents.length === 0 ? (
                <div className="flex items-center gap-2 py-1">
                  <span className="min-h-[34px] px-3 rounded-lg bg-[#0F5C4D] text-white text-[11px] font-semibold flex items-center">
                    أخرى ✓
                  </span>
                  <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    لا توجد بنود جاهزة لهذا القسم. اكتب العنوان وتُحفظ الملاحظة تحت «أخرى»
                  </span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-1">
                    {filteredComponents.map((comp, idx) => {
                      const isSelected = activeComponent === comp;
                      const st = componentSpaceType.get(comp);
                      const startsGroup =
                        showAllSpaces && (idx === 0 || componentSpaceType.get(filteredComponents[idx - 1]) !== st);
                      return (
                        <React.Fragment key={comp}>
                        {startsGroup && (
                          <div className="col-span-full pt-1 text-[10px] font-bold text-[#0F5C4D] dark:text-[#34D399]">
                            {st}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedComponent(comp)}
                          className={`min-h-[34px] px-2 py-1 rounded-lg border text-[11px] font-semibold leading-tight text-center transition-all duration-100 active:scale-[0.96] truncate ${
                            isSelected
                              ? 'bg-[#0F172A] dark:bg-[#F1F5F9] border-[#0F172A] dark:border-[#F1F5F9] text-white dark:text-[#0F172A]'
                              : 'bg-[#F8F9FA] dark:bg-[#0B1117] border-[#E2E8F0] dark:border-[#243240] text-[#334155] dark:text-[#CBD5E1] hover:border-[#0F5C4D]'
                          }`}
                        >
                          {comp}
                        </button>
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {/* Row 4: Preset Finding Chips (0ms instant advance + background save!) */}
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
                              onClick={() => handleTapPreset(finding, idx)}
                              className={`min-h-[36px] px-2.5 py-1.5 rounded-xl border text-right text-[11px] font-semibold leading-snug transition-all duration-100 active:scale-[0.96] flex items-center justify-between gap-1.5 ${
                                useHorizontalFindings ? 'max-w-[220px]' : ''
                              } ${
                                isFlashed
                                  ? 'border-[#16A34A] bg-[#DCFCE7] dark:bg-[#16A34A]/25 text-[#15803D] dark:text-[#4ADE80]'
                                  : 'border-[#CBD5E1] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#0F5C4D] hover:bg-[#F0FDF4] dark:hover:bg-[#0F5C4D]/15'
                              }`}
                            >
                              <span className="line-clamp-2">{findingLabel(finding)}</span>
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
