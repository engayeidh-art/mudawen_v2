import { VoiceNotePlayer } from './VoiceNotePlayer';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, db, onSnapshot, orderBy, query } from '../lib/db';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Cloud,
  CloudOff,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FolderKanban,
  FolderUp,
  Home,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Merge,
  PenTool,
  Plus,
  RotateCcw,
  RotateCw,
  Send,
  ShieldAlert,
  Sparkles,
  Split,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import {
  ActionType,
  DefectItem,
  DefectPhoto,
  FindingType,
  FollowUpVisit,
  GroupingMode,
  InspectionReport,
  LibraryFindingItem,
  NotesLibraryData,
  PhotoAnnotation,
  PhrasebookTemplate,
  ResolutionStatus,
  SectionName,
  SpaceType,
  UserProfile,
  Workspace,
} from '../types/mudawwin';
import {
  PROPERTY_TYPES,
  REPORT_STATUS_META,
  RESOLUTION_META,
  SAUDI_CITIES,
} from '../data/sbcCatalog';
import {
  ACTION_TYPES,
  ACTION_TYPE_META,
  FINDING_TYPES,
  SECTIONS,
  SECTION_META,
  SPACE_TYPES,
  actionTypeToLegacySeverity,
  buildFloorRoomTree,
  getAllLibraryComponentNames,
  getComponentsForSpaceType,
  getPickerSpaceGroups,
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
} from '../data/notesLibraryV5';
import { useShowAllLibrary } from '../lib/customization';
import {
  MAX_DEFECT_PHOTOS,
  addDefectToReport,
  deleteDefectItem,
  getDefectPhotos,
  groupCleanRoomsByFloor,
  issueOrReissueReport,
  restoreDefectItems,
  runDeterministicQACheck,
  toggleInspectedCleanRoom,
  updateDefectItem,
  updateReportFields,
} from '../lib/mudawwinService';
import { flushPendingPhotoUploads, rotateStoredPhoto90, saveAndUploadPhoto, startAutoPhotoSync } from '../lib/photoVault';
import {
  buildReportDocument,
  normalizeInspectionReportMeta,
  resolveAllDocumentPhotos,
} from '../lib/reportDocumentBuilder';
import { exportPlatformZipBundle } from '../lib/reportExporters';
import {
  AiDefectProposal,
  AiUndoSnapshotEntry,
  AiUpdatableFieldKey,
  SingleDefectSmartParseResult,
} from '../lib/aiCopyPasteHelper';
import { AiCopyPasteModal, AiFillScope } from './AiCopyPasteModal';
import { AnnotatedImage } from './AnnotatedImage';
import { BatchPhotoTaggerModal } from './BatchPhotoTaggerModal';
import { MergeDefectsModal } from './MergeDefectsModal';
import {
  DesktopLibraryPickerModal,
  DesktopLibrarySelection,
} from './DesktopLibraryPickerModal';
import { FollowUpVisitsPanel } from './FollowUpVisitsPanel';
import { LightboxPhotoItem, PhotoLightboxModal } from './PhotoLightboxModal';
import { PhotoMarkupModal } from './PhotoMarkupModal';
import { QRCodeBox } from './QRCodeBox';
import { ReportPdfPreviewModal } from './ReportPdfPreviewModal';
import { SmartPasteBox } from './SmartPasteBox';
import { useOnlineStatus } from '../hooks/usePWA';
import { formatLocationLabel } from '../lib/reportDocumentBuilder';

interface AutoGrowTextareaProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  maxLines?: number;
}

const AutoGrowTextarea: React.FC<AutoGrowTextareaProps> = ({
  value,
  onChange,
  placeholder,
  className = '',
  maxLines = 6,
}) => {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    const lineHeight = 19;
    const maxHeight = lineHeight * maxLines + 16;
    const nextHeight = Math.min(Math.max(el.scrollHeight, 56), maxHeight);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [value, maxLines]);

  return (
    <textarea
      ref={ref}
      rows={2}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className={className}
    />
  );
};

interface ReportStudioProps {
  workspace: Workspace;
  profile: UserProfile;
  report: InspectionReport;
  customPhrasebook: PhrasebookTemplate[];
  notesLibrary: NotesLibraryData;
  onBack: () => void;
  onOpenPublicReport: (verifyCode: string) => void;
  onNavigateBilling: () => void;
  onToast: (msg: string) => void;
}

export const ReportStudio: React.FC<ReportStudioProps> = ({
  workspace,
  profile,
  report,
  customPhrasebook,
  notesLibrary,
  onBack,
  onOpenPublicReport,
  onNavigateBilling,
  onToast,
}) => {
  const isOnline = useOnlineStatus();
  const [defects, setDefects] = useState<DefectItem[]>([]);
  const [groupingMode, setGroupingMode] = useState<GroupingMode>(report.groupingMode || 'room');
  const [centerMode, setCenterMode] = useState<'defects' | 'property' | 'publish' | 'followup'>('defects');
  const [followUpPdfVisit, setFollowUpPdfVisit] = useState<FollowUpVisit | null>(null);

  // Selection in Right Structure Pane
  const [selectedFloor, setSelectedFloor] = useState<string>(() =>
    isApartmentPropertyType(report.propertyType) ? 'الشقة' : 'الدور الأرضي'
  );
  const [selectedRoom, setSelectedRoom] = useState<string>('ALL');
  const [selectedSection, setSelectedSection] = useState<SectionName | 'ALL' | 'CUSTOM'>('ALL');
  const [defectSectionFilter, setDefectSectionFilter] = useState<SectionName | 'ALL' | 'CUSTOM'>('ALL');
  const [activeDefectId, setActiveDefectId] = useState<string | null>(null);
  const [smartPasteOpenId, setSmartPasteOpenId] = useState<string | null>(null);
  const [allApprovedNotice, setAllApprovedNotice] = useState(false);
  const [showBatchPhotoTagger, setShowBatchPhotoTagger] = useState(false);

  // Smooth scroll refs for editor container & individual defect cards
  const mainScrollRef = useRef<HTMLElement | null>(null);
  // Sticky approval bar + pinned list tools: their heights keep scroll targets visible below them.
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const pinnedToolsRef = useRef<HTMLDivElement | null>(null);
  const [progressBarHeight, setProgressBarHeight] = useState(0);
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});

  // Desktop Library Picker modal + 10-second Undo after replacing existing text
  const [libraryModalState, setLibraryModalState] = useState<
    { mode: 'fill-card'; defect: DefectItem } | { mode: 'new-defect' } | null
  >(null);
  const [libraryUndoBanner, setLibraryUndoBanner] = useState<{
    defectId: string;
    previous: Partial<DefectItem>;
    label: string;
  } | null>(null);
  const libraryUndoTimerRef = useRef<number | null>(null);

  // Copy-paste AI fill state (multi-select checkboxes + modal + undo snapshot)
  const [selectedForAiIds, setSelectedForAiIds] = useState<Set<string>>(() => new Set());
  const [aiModalState, setAiModalState] = useState<{
    scope: AiFillScope;
    singleDefect?: DefectItem | null;
  } | null>(null);
  const [aiUndoSnapshot, setAiUndoSnapshot] = useState<AiUndoSnapshotEntry[] | null>(null);

  // Smart Paste inside expanded defect card: temporary field highlight + per-defect undo
  const [smartPasteHighlight, setSmartPasteHighlight] = useState<{
    defectId: string;
    fields: Set<AiUpdatableFieldKey>;
  } | null>(null);
  const [smartPasteUndo, setSmartPasteUndo] = useState<{
    defectId: string;
    previous: Partial<DefectItem>;
  } | null>(null);
  const smartPasteTimerRef = useRef<number | null>(null);

  // Confirmation modal when switching propertyType with defects in spaces outside new template
  const [pendingPropertyTypeSwitch, setPendingPropertyTypeSwitch] = useState<{
    nextType: string;
    conflictingCount: number;
    conflictingSpaces: string[];
  } | null>(null);

  useEffect(() => {
    return () => {
      if (smartPasteTimerRef.current) window.clearTimeout(smartPasteTimerRef.current);
      if (libraryUndoTimerRef.current) window.clearTimeout(libraryUndoTimerRef.current);
    };
  }, []);

  const handleSmartPasteFillDefect = async (
    defect: DefectItem,
    parsed: SingleDefectSmartParseResult
  ) => {
    if (parsed.filledFields.length === 0) return;

    const patch: Partial<DefectItem> = {};
    const previous: Partial<DefectItem> = {};

    if (parsed.title !== undefined) {
      previous.title = defect.title || '';
      patch.title = parsed.title;
    }
    if (parsed.component !== undefined) {
      previous.component = defect.component || '';
      patch.component = parsed.component;
    }
    if (parsed.section !== undefined) {
      previous.section = defect.section;
      previous.category = defect.category;
      patch.section = parsed.section;
      patch.category = parsed.section;
    }
    if (parsed.actionType !== undefined) {
      previous.actionType = defect.actionType;
      previous.severity = defect.severity;
      patch.actionType = parsed.actionType;
      patch.severity = actionTypeToLegacySeverity(parsed.actionType);
    }
    if (parsed.findingType !== undefined) {
      previous.findingType = defect.findingType;
      patch.findingType = parsed.findingType;
    }
    if (parsed.description !== undefined) {
      previous.description = defect.description || '';
      patch.description = parsed.description;
    }
    if (parsed.recommendation !== undefined) {
      previous.recommendation = defect.recommendation || '';
      patch.recommendation = parsed.recommendation;
    }
    if (parsed.sbcCode !== undefined) {
      previous.sbcCode = defect.sbcCode || '';
      patch.sbcCode = parsed.sbcCode;
    }

    await handleUpdateDefect(defect.id, patch);
    setSmartPasteUndo({ defectId: defect.id, previous });
    setSmartPasteHighlight({
      defectId: defect.id,
      fields: new Set(parsed.filledFields),
    });
    if (smartPasteTimerRef.current) window.clearTimeout(smartPasteTimerRef.current);
    smartPasteTimerRef.current = window.setTimeout(() => {
      setSmartPasteHighlight(null);
    }, 2800);
  };

  const handleUndoSmartPasteDefect = async (defectId: string) => {
    if (!smartPasteUndo || smartPasteUndo.defectId !== defectId) return;
    await handleUpdateDefect(defectId, smartPasteUndo.previous);
    setSmartPasteUndo(null);
    setSmartPasteHighlight(null);
    onToast('تم التراجع واستعادة القيم السابقة للملاحظة');
  };

  // Per-defect approval synced directly in Firestore (defect.approved + defect.approvedAt)
  // One-time migration from legacy localStorage approvals to Firestore defect docs
  const approvedMigrationRanRef = useRef<string>('');
  useEffect(() => {
    if (defects.length === 0) return;
    if (approvedMigrationRanRef.current === report.id) return;
    const migratedKey = `mudawwin_approved_migrated_${report.id}`;
    const legacyKey = `mudawwin_approved_defects_${report.id}`;
    try {
      if (localStorage.getItem(migratedKey) === '1') {
        approvedMigrationRanRef.current = report.id;
        return;
      }
      const raw = localStorage.getItem(legacyKey);
      approvedMigrationRanRef.current = report.id;
      if (!raw) {
        localStorage.setItem(migratedKey, '1');
        return;
      }
      const parsed = JSON.parse(raw);
      const ids = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
      if (ids.length === 0) {
        localStorage.setItem(migratedKey, '1');
        localStorage.removeItem(legacyKey);
        return;
      }
      const idSet = new Set(ids);
      const toMigrate = defects.filter((d) => idSet.has(d.id) && !d.approved);
      const nowIso = new Date().toISOString();
      Promise.all(
        toMigrate.map((d) =>
          updateDefectItem(workspace.id, report.id, d.id, {
            approved: true,
            approvedAt: nowIso,
          })
        )
      )
        .then(() => {
          try {
            localStorage.setItem(migratedKey, '1');
            localStorage.removeItem(legacyKey);
          } catch {
            // ignore storage errors
          }
        })
        .catch(() => {});
    } catch {
      approvedMigrationRanRef.current = report.id;
    }
  }, [defects, report.id, workspace.id]);

  const approvedSet = useMemo(
    () => new Set(defects.filter((d) => d.approved === true).map((d) => d.id)),
    [defects]
  );

  const approvedCount = approvedSet.size;
  const totalDefectsCount = defects.length;
  const approvalPct =
    totalDefectsCount > 0 ? Math.round((approvedCount / totalDefectsCount) * 100) : 0;

  const isFollowUpReport = Boolean(
    report.creditConsumed &&
      (Boolean(report.followUpDate) || (report.followUpVisits && report.followUpVisits.length > 0))
  );

  const scrollToDefectCard = (defectId: string) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const container = mainScrollRef.current;
        const cardEl = cardRefs.current[defectId];
        if (!container || !cardEl) return;
        const containerRect = container.getBoundingClientRect();
        const cardRect = cardEl.getBoundingClientRect();
        const stickyProgressOffset =
          (progressBarRef.current?.offsetHeight || 44) + (pinnedToolsRef.current?.offsetHeight || 0) + 8;
        const targetScrollTop =
          container.scrollTop + (cardRect.top - containerRect.top) - stickyProgressOffset;
        container.scrollTo({
          top: Math.max(0, targetScrollTop),
          behavior: 'smooth',
        });
      });
    });
  };

  const openAndScrollDefect = (defectId: string | null) => {
    setActiveDefectId(defectId);
    setSmartPasteOpenId(null);
    if (defectId) {
      setAllApprovedNotice(false);
      scrollToDefectCard(defectId);
    }
  };

  const handleOpenFirstUnapproved = () => {
    const firstUnapproved = defects.find((d) => !d.approved);
    if (!firstUnapproved) {
      setCenterMode('defects');
      setAllApprovedNotice(true);
      onToast('جميع الملاحظات معتمدة وجاهزة للإصدار ✓');
      return;
    }
    setCenterMode('defects');
    const inCurrentVisible = visibleDefects.some((d) => d.id === firstUnapproved.id);
    if (!inCurrentVisible) {
      setSelectedRoom('ALL');
      setSelectedSection('ALL');
      setDefectSectionFilter('ALL');
    }
    openAndScrollDefect(firstUnapproved.id);
  };

  const handleApproveDefect = async (
    defectId: string,
    approve: boolean,
    advanceToNext = false
  ) => {
    try {
      await updateDefectItem(workspace.id, report.id, defectId, {
        approved: approve,
        approvedAt: approve ? new Date().toISOString() : '',
      });
      if (approve) {
        if (advanceToNext) {
          const currentIdx = visibleDefects.findIndex((d) => d.id === defectId);
          const nextInOrder =
            currentIdx >= 0 && currentIdx + 1 < visibleDefects.length
              ? visibleDefects[currentIdx + 1]
              : null;
          const remainingUnapprovedVisible = visibleDefects.find(
            (d) => d.id !== defectId && !approvedSet.has(d.id)
          );
          const remainingUnapprovedAll = defects.find(
            (d) => d.id !== defectId && !approvedSet.has(d.id)
          );

          if (nextInOrder) {
            openAndScrollDefect(nextInOrder.id);
          } else if (remainingUnapprovedVisible) {
            openAndScrollDefect(remainingUnapprovedVisible.id);
          } else if (remainingUnapprovedAll) {
            setSelectedRoom('ALL');
            setSelectedSection('ALL');
            setDefectSectionFilter('ALL');
            openAndScrollDefect(remainingUnapprovedAll.id);
          } else {
            setActiveDefectId(null);
            setSmartPasteOpenId(null);
            setAllApprovedNotice(true);
          }
        } else {
          setActiveDefectId((curr) => (curr === defectId ? null : curr));
          const anyLeft = defects.some((d) => d.id !== defectId && !approvedSet.has(d.id));
          if (!anyLeft && defects.length > 0) {
            setAllApprovedNotice(true);
          }
        }
        onToast('تم اعتماد الملاحظة وحفظها سحابياً ✓');
      } else {
        setAllApprovedNotice(false);
        onToast('تم إلغاء اعتماد الملاحظة');
      }
    } catch {
      onToast('تعذر تحديث حالة اعتماد الملاحظة');
    }
  };

  // Multi-select bulk tools state (bulk delete confirm + 10s undo, bulk assign, merge + split undo, auto-merge dismiss)
  const [bulkDeleteConfirmIds, setBulkDeleteConfirmIds] = useState<string[] | null>(null);
  const [deletedUndoBanner, setDeletedUndoBanner] = useState<{ defects: DefectItem[]; label: string } | null>(null);
  const [deletedUndoSecondsLeft, setDeletedUndoSecondsLeft] = useState<number>(0);
  const [mergeUndoBanner, setMergeUndoBanner] = useState<{
    targetBefore: DefectItem;
    removedDefects: DefectItem[];
    label: string;
  } | null>(null);
  const [mergePreviewItems, setMergePreviewItems] = useState<DefectItem[] | null>(null);
  // Undo for removing a photo from a note (10s)
  const [photoUndo, setPhotoUndo] = useState<{
    items: { defectId: string; before: Partial<DefectItem> }[];
    label: string;
  } | null>(null);
  // Drag a photo onto another note card to move it there
  const [dragPhoto, setDragPhoto] = useState<{ sourceId: string; photoId: string } | null>(null);
  const [photoDropTargetId, setPhotoDropTargetId] = useState<string | null>(null);
  const [photoUndoSecondsLeft, setPhotoUndoSecondsLeft] = useState<number>(0);
  const [showBulkAssign, setShowBulkAssign] = useState(false);
  const [bulkAssignField, setBulkAssignField] = useState<'section' | 'actionType' | 'findingType' | 'room'>('section');
  const [bulkAssignValue, setBulkAssignValue] = useState<string>(SECTIONS[0]);
  // «تجاهل» is saved on the report so ignored suggestions don't come back after a reload.
  // The key holds the note ids: a new similar note brings the suggestion back on purpose.
  const dismissedMergeKeys = useMemo(
    () => new Set(report.dismissedMergeKeys || []),
    [report.dismissedMergeKeys]
  );
  const mergeSuggestionKey = (groupKey: string, items: DefectItem[]) =>
    `${groupKey}|${items.map((d) => d.id).sort().join(',')}`;
  const dismissMergeSuggestion = (key: string) => {
    const next = Array.from(new Set([...(report.dismissedMergeKeys || []), key])).slice(-200);
    updateReportFields(workspace.id, report.id, { dismissedMergeKeys: next }).catch(() =>
      onToast('تعذر حفظ التجاهل')
    );
  };
  const [rotatingPhotoKey, setRotatingPhotoKey] = useState<string | null>(null);
  const [movePhotoModal, setMovePhotoModal] = useState<{
    sourceDefect: DefectItem;
    photo: DefectPhoto;
    search: string;
  } | null>(null);

  // Full-screen photo lightbox state
  const [lightboxState, setLightboxState] = useState<{
    photos: LightboxPhotoItem[];
    initialIndex: number;
  } | null>(null);

  // Add custom floor / room inline state
  const [addingFloor, setAddingFloor] = useState(false);
  const [newFloorName, setNewFloorName] = useState('');
  const [addingRoomForFloor, setAddingRoomForFloor] = useState<string | null>(null);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomSpaceType, setNewRoomSpaceType] = useState<SpaceType>(SPACE_TYPES[0]);

  // Notes library quick picker (Component -> Findings)
  const [showPhrasebook, setShowPhrasebook] = useState(false);
  const [phraseSearch, setPhraseSearch] = useState('');
  const [phraseSelectedComponent, setPhraseSelectedComponent] = useState<string>('');

  // Markup studio modal
  const [markupDefectId, setMarkupDefectId] = useState<string | null>(null);

  const defectPhotoInputRef = useRef<HTMLInputElement>(null);
  const defectAfterInputRef = useRef<HTMLInputElement>(null);

  // Local editable form state for property details (debounced save)
  const [propDraft, setPropDraft] = useState({
    title: report.title,
    propertyType: report.propertyType || PROPERTY_TYPES[0],
    city: report.city || SAUDI_CITIES[0],
    district: report.district || '',
    deedNumber: report.deedNumber || '',
    buildingAgeYears: report.buildingAgeYears || 0,
    areaSqm: report.areaSqm || 0,
    clientName: report.clientName || '',
    clientPhone: report.clientPhone || '',
    inspectionDate: report.inspectionDate || '',
    followUpDate: report.followUpDate || '',
    summaryNote: report.summaryNote || '',
  });
  const [savingIndicator, setSavingIndicator] = useState<'saved' | 'saving'>('saved');
  const [publishing, setPublishing] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [pdfAutoDownload, setPdfAutoDownload] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [zipStage, setZipStage] = useState('');

  const isPropertyLocked = Boolean(report.creditConsumed);

  // Keep propDraft synced when report doc updates remotely (e.g. Platform Owner edit of locked fields)
  useEffect(() => {
    setPropDraft({
      title: report.title,
      propertyType: report.propertyType || PROPERTY_TYPES[0],
      city: report.city || SAUDI_CITIES[0],
      district: report.district || '',
      deedNumber: report.deedNumber || '',
      buildingAgeYears: report.buildingAgeYears || 0,
      areaSqm: report.areaSqm || 0,
      clientName: report.clientName || '',
      clientPhone: report.clientPhone || '',
      inspectionDate: report.inspectionDate || '',
      followUpDate: report.followUpDate || '',
      summaryNote: report.summaryNote || '',
    });
  }, [
    report.id,
    report.title,
    report.propertyType,
    report.city,
    report.district,
    report.deedNumber,
    report.buildingAgeYears,
    report.areaSqm,
    report.clientName,
    report.clientPhone,
    report.inspectionDate,
    report.followUpDate,
    report.summaryNote,
  ]);

  // Live subscribe to defects subcollection
  useEffect(() => {
    const path = `workspaces/${workspace.id}/reports/${report.id}/defects`;
    const q = query(collection(db, path), orderBy('orderIndex', 'asc'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DefectItem, 'id'>) }));
        setDefects(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [workspace.id, report.id]);

  // Flush queued background photos whenever coming back online
  useEffect(() => {
    if (isOnline) {
      flushPendingPhotoUploads();
    }
  }, [isOnline]);

  // Retry waiting photos every 30s while the studio is open (navigator.onLine is unreliable in the field)
  useEffect(() => startAutoPhotoSync(), []);

  // Keep counts synced on report doc only when counts actually diverge (no-op guarded)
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
        updateReportFields(workspace.id, report.id, { defectCount, criticalCount, resolvedCount }).catch(() => {});
      }, 1200);
      return () => clearTimeout(timer);
    }
  }, [defects, report.defectCount, report.criticalCount, report.resolvedCount, workspace.id, report.id]);

  // Build Floor -> Rooms tree based on propertyType template + custom/hidden + preserved defect rooms
  const floorRoomTree = useMemo(
    () => buildFloorRoomTree(report, defects),
    [
      report.propertyType,
      report.noRooms,
      report.customFloors,
      report.customRooms,
      report.hiddenFloors,
      report.hiddenRooms,
      report.inspectedCleanRooms,
      defects,
    ]
  );

  // Keep selectedFloor/selectedRoom valid whenever template or floors change
  useEffect(() => {
    if (floorRoomTree.length === 0) return;
    const matchFloor = floorRoomTree.find((g) => g.floor === selectedFloor);
    if (!matchFloor) {
      setSelectedFloor(floorRoomTree[0].floor);
      setSelectedRoom('ALL');
    } else if (selectedRoom !== 'ALL' && !matchFloor.rooms.includes(selectedRoom)) {
      setSelectedRoom('ALL');
    }
  }, [floorRoomTree, selectedFloor, selectedRoom]);

  const getRoomSpaceType = (floor: string, room: string): SpaceType => {
    const saved = report.roomSpaceTypes?.[`${floor}::${room}`];
    if (saved && SPACE_TYPES.includes(saved)) return saved;
    return inferSpaceTypeFromRoom(floor, room);
  };

  // Whole library grouped by space type: always for projects without rooms, or via الإعدادات ← تخصيص
  const showAllSpaces = useShowAllLibrary(report);
  // A floor is one space (no room choice) for الموقع العام/السطح, and every floor of a project without rooms
  const isFloorSingleSpace = (floor: string): boolean =>
    floorRoomTree.find((g) => g.floor === floor)?.isSingleSpace ?? (report.noRooms || isSingleSpaceFloor(floor));

  const handleUpdateRoomSpaceType = async (floor: string, room: string, nextType: SpaceType) => {
    const key = `${floor}::${room}`;
    const updated = { ...(report.roomSpaceTypes || {}), [key]: nextType };
    await updateReportFields(workspace.id, report.id, { roomSpaceTypes: updated });
    onToast(`تم تعيين نوع فراغ «${room}» إلى: ${nextType}`);
  };

  const cleanRoomSet = useMemo(() => new Set(report.inspectedCleanRooms || []), [report.inspectedCleanRooms]);
  const cleanRoomGroups = useMemo(
    () => groupCleanRoomsByFloor(report.inspectedCleanRooms),
    [report.inspectedCleanRooms]
  );

  // Base scope before applying the top section filter bar
  const baseScopeDefects = useMemo(() => {
    if (groupingMode === 'room') {
      if (selectedRoom === 'ALL') return defects;
      return defects.filter((d) => d.floor === selectedFloor && d.room === selectedRoom);
    }
    return defects;
  }, [defects, groupingMode, selectedFloor, selectedRoom]);

  const activeSectionFilter: SectionName | 'ALL' | 'CUSTOM' =
    groupingMode === 'category' ? selectedSection : defectSectionFilter;

  const handleSelectTopSectionFilter = (next: SectionName | 'ALL' | 'CUSTOM') => {
    if (groupingMode === 'category') {
      setSelectedSection(next);
    } else {
      setDefectSectionFilter(next);
    }
  };

  const sectionFilterCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: baseScopeDefects.length, CUSTOM: 0 };
    for (const sec of SECTIONS) counts[sec] = 0;
    for (const d of baseScopeDefects) {
      const sec = getDefectSection(d);
      counts[sec] = (counts[sec] || 0) + 1;
      if (d.isCustom === true) counts.CUSTOM += 1;
    }
    return counts;
  }, [baseScopeDefects]);

  const visibleDefects = useMemo(() => {
    if (activeSectionFilter === 'ALL') return baseScopeDefects;
    if (activeSectionFilter === 'CUSTOM') {
      return baseScopeDefects.filter((d) => d.isCustom === true);
    }
    return baseScopeDefects.filter((d) => getDefectSection(d) === activeSectionFilter);
  }, [baseScopeDefects, activeSectionFilter]);

  const activeDefect = useMemo(
    () => defects.find((d) => d.id === activeDefectId) || null,
    [defects, activeDefectId]
  );

  const openDefectLightbox = (defect: DefectItem, initialIndex = 0) => {
    const beforePhotos = getDefectPhotos(defect);
    const items: LightboxPhotoItem[] = beforePhotos.map((ph, idx) => ({
      id: ph.id,
      url: ph.url,
      alt: `${defect.title} — صورة ${idx + 1}`,
      caption: `${defect.floor} › ${defect.room} · ${defect.title} (${idx === 0 ? 'الصورة الرئيسية' : `صورة ${idx + 1}`})`,
      annotations: idx === 0 ? defect.annotations : undefined,
    }));
    if (defect.afterPhotoUrl || defect.afterPhotoId) {
      items.push({
        id: defect.afterPhotoId || undefined,
        url: defect.afterPhotoUrl || undefined,
        alt: `${defect.title} — بعد الإصلاح`,
        caption: `${defect.floor} › ${defect.room} · ${defect.title} (صورة المتابعة بعد الإصلاح)`,
      });
    }
    if (items.length === 0) return;
    setLightboxState({ photos: items, initialIndex: Math.min(initialIndex, items.length - 1) });
  };

  const markupDefect = useMemo(
    () => defects.find((d) => d.id === markupDefectId) || null,
    [defects, markupDefectId]
  );

  // Active context room for the phrasebook picker & component selector
  const defaultFloorEntry =
    floorRoomTree.find((g) => g.floor === 'الدور الأرضي') || floorRoomTree[0];
  const contextFloor =
    groupingMode === 'room' && selectedRoom !== 'ALL'
      ? selectedFloor
      : activeDefect?.floor || defaultFloorEntry?.floor || 'الدور الأرضي';
  const contextRoom =
    groupingMode === 'room' && selectedRoom !== 'ALL'
      ? selectedRoom
      : activeDefect?.room || defaultFloorEntry?.rooms[0] || contextFloor;
  const contextSpaceType = getRoomSpaceType(contextFloor, contextRoom);

  const contextGroups = useMemo(
    () => getPickerSpaceGroups(notesLibrary, contextSpaceType, showAllSpaces),
    [notesLibrary, contextSpaceType, showAllSpaces]
  );
  const contextComponents = useMemo(() => contextGroups.flatMap((g) => g.components), [contextGroups]);

  // Clean list of all valid component names (prevents numeric index bug "0, 1, 2, 3, 4")
  const allLibraryComponents = useMemo(
    () => getAllLibraryComponentNames(notesLibrary),
    [notesLibrary]
  );

  // Keep selected phrasebook component valid when room / space type changes
  useEffect(() => {
    if (contextComponents.length > 0 && !contextComponents.includes(phraseSelectedComponent)) {
      setPhraseSelectedComponent(contextComponents[0]);
    }
  }, [contextComponents, phraseSelectedComponent]);

  const activeComponentFindings = useMemo(() => {
    const q = phraseSearch.trim().toLowerCase();
    if (!q) {
      if (!phraseSelectedComponent) return [];
      return getFindingsForComponent(notesLibrary, phraseSelectedComponent).map((item) => ({
        component: phraseSelectedComponent,
        item,
      }));
    }
    const matches: { component: string; item: LibraryFindingItem }[] = [];
    const seen = new Set<string>();
    // Prioritize room's components first, then all remaining valid library components
    const orderedComps = [
      ...contextComponents,
      ...allLibraryComponents.filter((c) => !contextComponents.includes(c)),
    ];
    for (const comp of orderedComps) {
      for (const item of getFindingsForComponent(notesLibrary, comp)) {
        const key = `${comp}::${item.title}`;
        if (seen.has(key)) continue;
        if (
          item.title.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.recommendation.toLowerCase().includes(q) ||
          comp.toLowerCase().includes(q) ||
          (item.reference || '').toLowerCase().includes(q)
        ) {
          seen.add(key);
          matches.push({ component: comp, item });
        }
      }
    }
    return matches;
  }, [notesLibrary, phraseSelectedComponent, phraseSearch, contextComponents, allLibraryComponents]);

  const filteredCustomTemplates = useMemo(() => {
    const q = phraseSearch.trim().toLowerCase();
    if (!q) return customPhrasebook;
    return customPhrasebook.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        (t.component || '').toLowerCase().includes(q) ||
        (t.sbcCode || '').toLowerCase().includes(q)
    );
  }, [customPhrasebook, phraseSearch]);

  const qaChecks = useMemo(
    () => runDeterministicQACheck(report, defects, profile, workspace),
    [report, defects, profile, workspace]
  );
  const hasQaBlockers = qaChecks.some((c) => c.severity === 'blocker' && !c.passed);

  const handleToggleGrouping = async (next: GroupingMode) => {
    setGroupingMode(next);
    setCenterMode('defects');
    await updateReportFields(workspace.id, report.id, { groupingMode: next });
  };

  const handleAddCustomFloor = async () => {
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
    setSelectedRoom(report.noRooms || isSingleSpaceFloor(clean) ? clean : 'ALL');
    setNewFloorName('');
    setAddingFloor(false);
    onToast(`تمت إضافة الدور: ${clean}`);
  };

  const handleDeleteFloor = async (floor: string) => {
    const floorDefectCount = defects.filter((d) => d.floor === floor).length;
    if (floorDefectCount > 0) {
      onToast(`لا يمكن حذف «${floor}» لوجود ${floorDefectCount} ملاحظة مسجلة فيه.`);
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
    if (selectedFloor === floor) {
      setSelectedRoom('ALL');
    }
    onToast(`تم حذف «${floor}»`);
  };

  const handleAddCustomRoom = async (floor: string) => {
    const clean = newRoomName.trim();
    if (!clean) return;
    const key = `${floor}::${clean}`;
    const existing = report.customRooms || [];
    const nextRooms = existing.includes(key) ? existing : [...existing, key];
    const nextHiddenRooms = (report.hiddenRooms || []).filter((k) => k !== key);
    const nextSpaceTypes = { ...(report.roomSpaceTypes || {}), [key]: newRoomSpaceType };
    await updateReportFields(workspace.id, report.id, {
      customRooms: nextRooms,
      hiddenRooms: nextHiddenRooms,
      roomSpaceTypes: nextSpaceTypes,
    });
    setSelectedFloor(floor);
    setSelectedRoom(clean);
    setNewRoomName('');
    setAddingRoomForFloor(null);
    setCenterMode('defects');
  };

  const handleDeleteRoom = async (floor: string, room: string) => {
    const roomDefectCount = defects.filter((d) => d.floor === floor && d.room === room).length;
    if (roomDefectCount > 0) {
      onToast(`لا يمكن حذف «${room}» لوجود ${roomDefectCount} ملاحظة مسجلة فيها.`);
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
    if (selectedFloor === floor && selectedRoom === room) {
      setSelectedRoom('ALL');
    }
    onToast(`تم حذف الفراغ: ${room}`);
  };

  const handleToggleSelectForAi = (defectId: string) => {
    setSelectedForAiIds((prev) => {
      const next = new Set(prev);
      if (next.has(defectId)) next.delete(defectId);
      else next.add(defectId);
      return next;
    });
  };

  const handleApplyAiProposals = async (
    proposals: AiDefectProposal[],
    undoSnapshot: AiUndoSnapshotEntry[]
  ) => {
    const valid = proposals.filter((p) => p.hasAnyChange);
    if (valid.length === 0) return;
    setSavingIndicator('saving');
    try {
      await Promise.all(
        valid.map((p) => updateDefectItem(workspace.id, report.id, p.defect.id, p.updates))
      );
      // Never auto-approve AI-filled defects!
      setAiUndoSnapshot(undoSnapshot);
      onToast(`تم تطبيق تعبئة الذكاء على ${valid.length} ملاحظة (غير معتمدة حتى تراجعها)`);
    } finally {
      setSavingIndicator('saved');
    }
  };

  const handleUndoAiApply = async () => {
    if (!aiUndoSnapshot || aiUndoSnapshot.length === 0) return;
    setSavingIndicator('saving');
    try {
      await Promise.all(
        aiUndoSnapshot.map((entry) =>
          updateDefectItem(workspace.id, report.id, entry.defectId, entry.previous)
        )
      );
      setAiUndoSnapshot(null);
      onToast('تم التراجع عن آخر تطبيق بالذكاء واستعادة القيم السابقة');
    } finally {
      setSavingIndicator('saved');
    }
  };

  const applyPropertyTypeChange = async (nextType: string) => {
    setPropDraft((prev) => ({ ...prev, propertyType: nextType }));
    const floorsWithDefects = new Set(defects.map((d) => d.floor).filter(Boolean));
    const roomsWithDefects = new Set(
      defects.map((d) => (d.floor && d.room ? `${d.floor}::${d.room}` : '')).filter(Boolean)
    );
    const nextTemplate = getDefaultFloorsForPropertyType(nextType, report.noRooms);
    const nextTemplateFloors = new Set(nextTemplate.map((f) => f.floor));

    // Preserve any custom floor/room that has defects; drop empty ones from previous template
    const keptCustomFloors = (report.customFloors || []).filter(
      (fl) => floorsWithDefects.has(fl) || nextTemplateFloors.has(fl)
    );
    const keptCustomRooms = (report.customRooms || []).filter((entry) =>
      roomsWithDefects.has(entry)
    );

    setSavingIndicator('saving');
    try {
      await updateReportFields(workspace.id, report.id, {
        propertyType: nextType,
        customFloors: keptCustomFloors,
        customRooms: keptCustomRooms,
        hiddenFloors: [],
        hiddenRooms: [],
      });
      setSelectedFloor(nextTemplate[0]?.floor || 'الدور الأرضي');
      setSelectedRoom('ALL');
      onToast(`تم تحديث نوع العقار إلى «${nextType}» وتبديل قائمة الفراغات تلقائياً`);
    } finally {
      setSavingIndicator('saved');
    }
  };

  const handlePropertyTypeChange = (nextType: string) => {
    if (isPropertyLocked || nextType === propDraft.propertyType) return;
    const templateChanges =
      isApartmentPropertyType(propDraft.propertyType) !== isApartmentPropertyType(nextType);

    if (!templateChanges) {
      setPropDraft((prev) => ({ ...prev, propertyType: nextType }));
      return;
    }

    const nextTemplate = getDefaultFloorsForPropertyType(nextType, report.noRooms);
    const allowedFloorRooms = new Set<string>();
    for (const grp of nextTemplate) {
      for (const rm of grp.rooms) {
        allowedFloorRooms.add(`${grp.floor}::${rm}`);
      }
    }

    const conflictingDefects = defects.filter(
      (d) => !allowedFloorRooms.has(`${d.floor}::${d.room}`)
    );

    if (conflictingDefects.length > 0) {
      const conflictingSpaces = Array.from(
        new Set(
          conflictingDefects.map((d) =>
            d.room && d.room !== d.floor ? `${d.floor} › ${d.room}` : d.floor
          )
        )
      );
      setPendingPropertyTypeSwitch({
        nextType,
        conflictingCount: conflictingDefects.length,
        conflictingSpaces,
      });
      return;
    }

    void applyPropertyTypeChange(nextType);
  };

  const handleCreateDefect = async (payload?: {
    floor?: string;
    room?: string;
    component?: string;
    section?: SectionName;
    actionType?: ActionType;
    findingType?: FindingType;
    title?: string;
    description?: string;
    recommendation?: string;
    sbcCode?: string;
  }) => {
    const floor =
      payload?.floor ||
      (selectedRoom !== 'ALL' ? selectedFloor : defaultFloorEntry?.floor || 'الدور الأرضي');
    const room =
      payload?.room ||
      (selectedRoom !== 'ALL' ? selectedRoom : defaultFloorEntry?.rooms[0] || floor);
    const roomSpace = getRoomSpaceType(floor, room);
    const defaultComp = getComponentsForSpaceType(notesLibrary, roomSpace)[0] || '';
    const section: SectionName =
      payload?.section ||
      (selectedSection !== 'ALL' && selectedSection !== 'CUSTOM' ? selectedSection : 'تشطيبات');
    const actionType: ActionType = payload?.actionType || 'لازم';
    const findingType: FindingType = payload?.findingType || 'عيب';

    const newId = await addDefectToReport(workspace.id, report.id, {
      floor,
      room,
      component: payload?.component || defaultComp,
      section,
      category: section,
      actionType,
      findingType,
      title: payload?.title || 'ملاحظة فحص جديدة',
      description: payload?.description || '',
      sbcCode: payload?.sbcCode || '',
      severity: actionTypeToLegacySeverity(actionType),
      recommendation: payload?.recommendation || '',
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
    if (cleanRoomSet.has(`${floor}::${room}`)) {
      await toggleInspectedCleanRoom(workspace.id, report, floor, room, false).catch(() => {});
    }
    setCenterMode('defects');
    setShowPhrasebook(false);
    openAndScrollDefect(newId);
    onToast('تمت إضافة الملاحظة');
  };

  const handleApplyLibrarySelection = async (selection: DesktopLibrarySelection) => {
    const modal = libraryModalState;
    setLibraryModalState(null);
    if (!modal) return;

    if (modal.mode === 'new-defect') {
      await handleCreateDefect({
        floor: selection.floor,
        room: selection.room,
        component: selection.component,
        section: selection.section,
        actionType: selection.actionType,
        findingType: selection.findingType,
        title: selection.title,
        description: selection.description,
        recommendation: selection.recommendation,
        sbcCode: selection.sbcCode,
      });
      return;
    }

    const target = modal.defect;
    const hadExistingText = Boolean(
      (target.title || '').trim() ||
        (target.description || '').trim() ||
        (target.recommendation || '').trim()
    );
    const previousSnapshot: Partial<DefectItem> = {
      component: target.component || '',
      section: getDefectSection(target),
      category: getDefectSection(target),
      actionType: getDefectActionType(target),
      severity: actionTypeToLegacySeverity(getDefectActionType(target)),
      findingType: getDefectFindingType(target),
      title: target.title || '',
      description: target.description || '',
      recommendation: target.recommendation || '',
      sbcCode: target.sbcCode || '',
    };

    await handleUpdateDefect(target.id, {
      component: selection.component,
      section: selection.section,
      category: selection.section,
      actionType: selection.actionType,
      severity: actionTypeToLegacySeverity(selection.actionType),
      findingType: selection.findingType,
      title: selection.title,
      description: selection.description,
      recommendation: selection.recommendation,
      sbcCode: selection.sbcCode,
    });

    if (hadExistingText) {
      if (libraryUndoTimerRef.current) window.clearTimeout(libraryUndoTimerRef.current);
      setLibraryUndoBanner({
        defectId: target.id,
        previous: previousSnapshot,
        label: `تم استبدال بيانات الملاحظة بـ «${selection.title}»`,
      });
      libraryUndoTimerRef.current = window.setTimeout(() => {
        setLibraryUndoBanner(null);
      }, 10000);
    }
    onToast('تمت تعبئة الحقول من المكتبة بنجاح');
  };

  const handleUndoLibraryApply = async () => {
    if (!libraryUndoBanner) return;
    if (libraryUndoTimerRef.current) window.clearTimeout(libraryUndoTimerRef.current);
    const snap = libraryUndoBanner;
    setLibraryUndoBanner(null);
    await handleUpdateDefect(snap.defectId, snap.previous);
    onToast('تم التراجع واستعادة القيم السابقة للملاحظة');
  };

  const handleApplyFindingToActive = async (payload: {
    component?: string;
    section: SectionName;
    actionType: ActionType;
    findingType: FindingType;
    title: string;
    description: string;
    recommendation: string;
    sbcCode?: string;
  }) => {
    if (!activeDefect) {
      await handleCreateDefect(payload);
      return;
    }
    await updateDefectItem(workspace.id, report.id, activeDefect.id, {
      component: payload.component || activeDefect.component || '',
      section: payload.section,
      category: payload.section,
      actionType: payload.actionType,
      findingType: payload.findingType,
      severity: actionTypeToLegacySeverity(payload.actionType),
      title: payload.title,
      description: payload.description,
      sbcCode: payload.sbcCode || '',
      recommendation: payload.recommendation,
    });
    setShowPhrasebook(false);
    onToast('تم تطبيق صياغة قاموس الملاحظات');
  };

  const handleUpdateDefect = async (defectId: string, patch: Partial<DefectItem>) => {
    setSavingIndicator('saving');
    try {
      const current = defects.find((d) => d.id === defectId);
      const touchesApprovalExplicitly = 'approved' in patch;
      const shouldAutoUnapprove = Boolean(current?.approved && !touchesApprovalExplicitly);
      const finalPatch: Partial<DefectItem> = shouldAutoUnapprove
        ? { ...patch, approved: false, approvedAt: '' }
        : patch;
      await updateDefectItem(workspace.id, report.id, defectId, finalPatch);
      if (shouldAutoUnapprove) {
        onToast('تم إلغاء اعتماد الملاحظة تلقائياً بعد التعديل');
      }
    } finally {
      setSavingIndicator('saved');
    }
  };

  // Auto-merge suggestions: same floor + room + component (or same floor + room with similar title words)
  const autoMergeSuggestions = useMemo(() => {
    const groups = new Map<string, { key: string; reason: string; items: DefectItem[] }>();
    const normalizeWords = (text: string) =>
      new Set(
        (text || '')
          .toLowerCase()
          .replace(/[^\u0600-\u06FFa-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 2)
      );

    for (const d of defects) {
      const comp = (d.component || '').trim();
      if (!comp) continue;
      const k = `${d.floor}::${d.room}::${comp}`;
      const existing = groups.get(k);
      if (existing) {
        existing.items.push(d);
      } else {
        groups.set(k, {
          key: k,
          reason: `${d.floor} › ${d.room} › ${comp}`,
          items: [d],
        });
      }
    }

    const suggestions: { key: string; reason: string; items: DefectItem[] }[] = [];
    for (const grp of groups.values()) {
      if (grp.items.length < 2) continue;
      // Check similarity of title/description within same floor+room+component
      const similar: DefectItem[] = [];
      for (let i = 0; i < grp.items.length; i++) {
        const wi = normalizeWords(`${grp.items[i].title} ${grp.items[i].description || ''}`);
        for (let j = i + 1; j < grp.items.length; j++) {
          const wj = normalizeWords(`${grp.items[j].title} ${grp.items[j].description || ''}`);
          let overlap = 0;
          wi.forEach((w) => {
            if (wj.has(w)) overlap += 1;
          });
          const denom = Math.max(1, Math.min(wi.size, wj.size));
          if (overlap / denom >= 0.45 || grp.items[i].title.trim() === grp.items[j].title.trim()) {
            if (!similar.some((x) => x.id === grp.items[i].id)) similar.push(grp.items[i]);
            if (!similar.some((x) => x.id === grp.items[j].id)) similar.push(grp.items[j]);
          }
        }
      }
      if (similar.length >= 2) {
        const key = mergeSuggestionKey(grp.key, similar);
        if (!dismissedMergeKeys.has(key)) suggestions.push({ key, reason: grp.reason, items: similar });
      }
    }
    return suggestions;
  }, [defects, dismissedMergeKeys]);

  const handleBulkApprove = async (approve: boolean) => {
    const ids = Array.from(selectedForAiIds);
    if (ids.length === 0) return;
    const nowIso = new Date().toISOString();
    await Promise.all(
      ids.map((id) =>
        updateDefectItem(workspace.id, report.id, id, {
          approved: approve,
          approvedAt: approve ? nowIso : '',
        })
      )
    );
    setSelectedForAiIds(new Set());
    onToast(approve ? `تم اعتماد ${ids.length} ملاحظة دفعة واحدة ✓` : `تم إلغاء اعتماد ${ids.length} ملاحظة`);
  };

  const handleConfirmDeleteDefects = async (ids: string[]) => {
    if (ids.length === 0) return;
    const snapshot = defects.filter((d) => ids.includes(d.id));
    await Promise.all(ids.map((id) => deleteDefectItem(workspace.id, report.id, id)));
    setSelectedForAiIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.delete(id));
      return next;
    });
    if (activeDefectId && ids.includes(activeDefectId)) setActiveDefectId(null);
    setBulkDeleteConfirmIds(null);
    setDeletedUndoBanner({
      defects: snapshot,
      label: snapshot.length === 1 ? `تم حذف الملاحظة «${snapshot[0].title || 'بدون عنوان'}»` : `تم حذف ${snapshot.length} ملاحظات`,
    });
    setDeletedUndoSecondsLeft(10);
  };

  // Auto-dismiss delete undo banner after 10 seconds with live countdown
  useEffect(() => {
    if (!deletedUndoBanner) {
      setDeletedUndoSecondsLeft(0);
      return;
    }
    if (deletedUndoSecondsLeft <= 0) {
      setDeletedUndoBanner(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setDeletedUndoSecondsLeft((sec) => sec - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [deletedUndoBanner, deletedUndoSecondsLeft]);

  const handleUndoDeletedDefects = async () => {
    if (!deletedUndoBanner) return;
    const toRestore = deletedUndoBanner.defects;
    setDeletedUndoBanner(null);
    setDeletedUndoSecondsLeft(0);
    await restoreDefectItems(workspace.id, report.id, toRestore);
    onToast(`تمت استعادة ${toRestore.length} ملاحظة بنجاح`);
  };

  const handleBulkAssignValue = async () => {
    const ids = Array.from(selectedForAiIds);
    if (ids.length === 0 || !bulkAssignValue) return;
    const patch: Partial<DefectItem> = {};
    if (bulkAssignField === 'section') {
      const sec = bulkAssignValue as SectionName;
      patch.section = sec;
      patch.category = sec;
    } else if (bulkAssignField === 'actionType') {
      const act = bulkAssignValue as ActionType;
      patch.actionType = act;
      patch.severity = actionTypeToLegacySeverity(act);
    } else if (bulkAssignField === 'findingType') {
      patch.findingType = bulkAssignValue as FindingType;
    } else if (bulkAssignField === 'room') {
      const [fl, rm] = bulkAssignValue.split('::');
      if (fl) {
        patch.floor = fl;
        patch.room = rm || fl;
      }
    }
    await Promise.all(
      ids.map((id) => {
        const curr = defects.find((d) => d.id === id);
        return updateDefectItem(workspace.id, report.id, id, {
          ...patch,
          ...(curr?.approved ? { approved: false, approvedAt: '' } : {}),
        });
      })
    );
    setSelectedForAiIds(new Set());
    onToast(`تم تحديث ${ids.length} ملاحظة دفعة واحدة`);
  };

  const handleOpenMergePreview = (itemsToMerge: DefectItem[]) => {
    if (itemsToMerge.length < 2) return;
    setMergePreviewItems(itemsToMerge);
  };

  const handleMergeDefects = async (
    itemsToMerge: DefectItem[],
    approvedPayload?: {
      primaryId: string;
      finalFields: Partial<DefectItem>;
      combinedPhotos: DefectPhoto[];
    }
  ) => {
    if (itemsToMerge.length < 2) return;
    const primary =
      (approvedPayload && itemsToMerge.find((d) => d.id === approvedPayload.primaryId)) ||
      itemsToMerge[0];
    const rest = itemsToMerge.filter((d) => d.id !== primary.id);

    let combinedPhotos: DefectPhoto[];
    let updatePatch: Partial<DefectItem>;

    if (approvedPayload) {
      combinedPhotos = approvedPayload.combinedPhotos;
      updatePatch = {
        ...approvedPayload.finalFields,
        ...(primary.approved ? { approved: false, approvedAt: '' } : {}),
      };
    } else {
      const seen = new Set<string>();
      combinedPhotos = [];
      for (const item of itemsToMerge) {
        for (const ph of getDefectPhotos(item)) {
          const key = ph.id || ph.url;
          if (key && !seen.has(key) && combinedPhotos.length < MAX_DEFECT_PHOTOS) {
            seen.add(key);
            combinedPhotos.push(ph);
          }
        }
      }
      const firstPhoto = combinedPhotos[0];
      updatePatch = {
        photos: combinedPhotos,
        photoId: firstPhoto?.id || primary.photoId || '',
        photoUrl: firstPhoto?.url || primary.photoUrl || '',
        photoStoragePath: firstPhoto?.storagePath || primary.photoStoragePath || '',
        photoSyncState: firstPhoto?.syncState || primary.photoSyncState || 'synced',
        ...(primary.approved ? { approved: false, approvedAt: '' } : {}),
      };
    }

    await updateDefectItem(workspace.id, report.id, primary.id, updatePatch);
    await Promise.all(rest.map((d) => deleteDefectItem(workspace.id, report.id, d.id)));
    setMergePreviewItems(null);
    setSelectedForAiIds(new Set());
    setActiveDefectId(primary.id);
    setMergeUndoBanner({
      targetBefore: primary,
      removedDefects: rest,
      label: `تم دمج ${itemsToMerge.length} ملاحظات داخل «${updatePatch.title || primary.title || 'الملاحظة الأولى'}» (${combinedPhotos.length} صورة)`,
    });
  };

  const handleSplitLastMerge = async () => {
    if (!mergeUndoBanner) return;
    const { targetBefore, removedDefects } = mergeUndoBanner;
    setMergeUndoBanner(null);
    await restoreDefectItems(workspace.id, report.id, [targetBefore, ...removedDefects]);
    onToast(`تم فصل الملاحظات واستعادة ${removedDefects.length + 1} ملاحظة كما كانت`);
  };

  const handleRotateDefectPhoto = async (defect: DefectItem, targetPhoto: DefectPhoto) => {
    const key = `${defect.id}:${targetPhoto.id}`;
    if (rotatingPhotoKey) return;
    setRotatingPhotoKey(key);
    try {
      const rotated = await rotateStoredPhoto90(workspace.id, report.id, targetPhoto.id, targetPhoto.url);
      const existing = getDefectPhotos(defect);
      const updatedPhotos = existing.map((p) =>
        p.id === targetPhoto.id
          ? {
              ...p,
              id: rotated.photoId,
              url: rotated.downloadUrl,
              storagePath: rotated.storagePath,
              syncState: rotated.syncState,
            }
          : p
      );
      const primary = updatedPhotos[0];
      await handleUpdateDefect(defect.id, {
        photos: updatedPhotos,
        photoId: primary?.id || '',
        photoUrl: primary?.url || '',
        photoStoragePath: primary?.storagePath || '',
        photoSyncState: primary?.syncState || 'synced',
      });
      onToast('تم تدوير الصورة 90° وحفظها بنجاح');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر تدوير الصورة');
    } finally {
      setRotatingPhotoKey(null);
    }
  };

  const handleMovePhotoToDefect = async (
    sourceDefect: DefectItem,
    photo: DefectPhoto,
    targetDefect: DefectItem
  ) => {
    if (sourceDefect.id === targetDefect.id) return;
    const targetPhotos = getDefectPhotos(targetDefect);
    if (targetPhotos.length >= MAX_DEFECT_PHOTOS) {
      onToast(`الملاحظة المستهدفة بلغت الحد الأقصى (${MAX_DEFECT_PHOTOS} صورة)`);
      return;
    }
    const nextTargetPhotos = targetPhotos.some((p) => p.id === photo.id)
      ? targetPhotos
      : [...targetPhotos, photo];
    const nextTargetPrimary = nextTargetPhotos[0];

    const remainingSourcePhotos = getDefectPhotos(sourceDefect).filter((p) => p.id !== photo.id);
    const nextSourcePrimary = remainingSourcePhotos[0];

    setPhotoUndo({
      items: [
        { defectId: sourceDefect.id, before: snapshotDefectPhotos(sourceDefect) },
        { defectId: targetDefect.id, before: snapshotDefectPhotos(targetDefect) },
      ],
      label: `تم نقل الصورة إلى «${targetDefect.title || 'الملاحظة المستهدفة'}»`,
    });
    setPhotoUndoSecondsLeft(10);

    await Promise.all([
      handleUpdateDefect(targetDefect.id, {
        photos: nextTargetPhotos,
        photoId: nextTargetPrimary?.id || '',
        photoUrl: nextTargetPrimary?.url || '',
        photoStoragePath: nextTargetPrimary?.storagePath || '',
        photoSyncState: nextTargetPrimary?.syncState || 'synced',
      }),
      handleUpdateDefect(sourceDefect.id, {
        photos: remainingSourcePhotos,
        photoId: nextSourcePrimary?.id || '',
        photoUrl: nextSourcePrimary?.url || '',
        photoStoragePath: nextSourcePrimary?.storagePath || '',
        photoSyncState: nextSourcePrimary?.syncState || 'synced',
      }),
    ]);

    setMovePhotoModal(null);
  };

  const handleDropPhotoOnDefect = (targetDefect: DefectItem) => {
    const drag = dragPhoto;
    setDragPhoto(null);
    setPhotoDropTargetId(null);
    if (!drag || drag.sourceId === targetDefect.id) return;
    const source = defects.find((d) => d.id === drag.sourceId);
    const photo = source ? getDefectPhotos(source).find((p) => p.id === drag.photoId) : undefined;
    if (!source || !photo) return;
    void handleMovePhotoToDefect(source, photo, targetDefect);
  };

  const handleUploadDefectPhotos = async (defect: DefectItem, files: File[], slot: 'before' | 'after') => {
    if (files.length === 0) return;
    if (slot === 'after') {
      const file = files[0];
      const initialRes = await saveAndUploadPhoto(
        workspace.id,
        report.id,
        file,
        undefined,
        { defectId: defect.id, slot: 'after' }
      );
      await updateDefectItem(workspace.id, report.id, defect.id, {
        afterPhotoId: initialRes.photoId,
        afterPhotoUrl: initialRes.downloadUrl,
        afterPhotoStoragePath: initialRes.storagePath,
        afterPhotoSyncState: initialRes.syncState,
      });
      onToast('تم إرفاق صورة المتابعة (بعد الإصلاح)');
      return;
    }

    const existing = getDefectPhotos(defect);
    const remainingSlots = Math.max(0, MAX_DEFECT_PHOTOS - existing.length);
    const toUpload = files.slice(0, remainingSlots);
    if (toUpload.length === 0) {
      onToast(`الحد الأقصى ${MAX_DEFECT_PHOTOS} صورة للملاحظة الواحدة`);
      return;
    }

    const appended: DefectPhoto[] = [];
    for (let i = 0; i < toUpload.length; i++) {
      const isPrimarySlot = existing.length === 0 && i === 0;
      const res = await saveAndUploadPhoto(
        workspace.id,
        report.id,
        toUpload[i],
        undefined,
        { defectId: defect.id, slot: isPrimarySlot ? 'before' : 'gallery' }
      );
      appended.push({
        id: res.photoId,
        url: res.downloadUrl,
        storagePath: res.storagePath,
        syncState: res.syncState,
        createdAt: Date.now(),
      });
    }

    const merged = [...existing, ...appended].slice(0, MAX_DEFECT_PHOTOS);
    const primary = merged[0];
    await handleUpdateDefect(defect.id, {
      photos: merged,
      photoId: primary.id,
      photoUrl: primary.url,
      photoStoragePath: primary.storagePath || '',
      photoSyncState: primary.syncState,
    });
    onToast(`تم إرفاق ${appended.length} صورة وبدء المزامنة الخلفية للسحابة`);
  };

  const handleSetPrimaryDefectPhoto = async (defect: DefectItem, targetPhotoId: string) => {
    const existing = getDefectPhotos(defect);
    const target = existing.find((p) => p.id === targetPhotoId);
    if (!target) return;
    const reordered = [target, ...existing.filter((p) => p.id !== targetPhotoId)];
    await handleUpdateDefect(defect.id, {
      photos: reordered,
      photoId: target.id,
      photoUrl: target.url,
      photoStoragePath: target.storagePath || '',
      photoSyncState: target.syncState,
    });
    onToast('تم تعيين الصورة المختارة كصورة رئيسية للتأشير');
  };

  const snapshotDefectPhotos = (defect: DefectItem): Partial<DefectItem> => ({
    photos: getDefectPhotos(defect),
    photoId: defect.photoId || '',
    photoUrl: defect.photoUrl || '',
    photoStoragePath: defect.photoStoragePath || '',
    photoSyncState: defect.photoSyncState || 'synced',
    approved: Boolean(defect.approved),
    approvedAt: defect.approvedAt || '',
  });

  const handleRemoveDefectPhoto = async (defect: DefectItem, targetPhotoId: string) => {
    setPhotoUndo({
      items: [{ defectId: defect.id, before: snapshotDefectPhotos(defect) }],
      label: `تمت إزالة صورة من «${defect.title || 'الملاحظة'}»`,
    });
    setPhotoUndoSecondsLeft(10);
    const remaining = getDefectPhotos(defect).filter((p) => p.id !== targetPhotoId);
    const primary = remaining[0];
    await handleUpdateDefect(defect.id, {
      photos: remaining,
      photoId: primary?.id || '',
      photoUrl: primary?.url || '',
      photoStoragePath: primary?.storagePath || '',
      photoSyncState: primary?.syncState || 'synced',
    });
  };

  // Auto-dismiss photo undo banner after 10 seconds with live countdown
  useEffect(() => {
    if (!photoUndo) {
      setPhotoUndoSecondsLeft(0);
      return;
    }
    if (photoUndoSecondsLeft <= 0) {
      setPhotoUndo(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setPhotoUndoSecondsLeft((sec) => sec - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [photoUndo, photoUndoSecondsLeft]);

  // Keep the pinned list tools right under the sticky approval bar.
  useEffect(() => {
    const el = progressBarRef.current;
    if (!el) {
      setProgressBarHeight(0);
      return;
    }
    const update = () => setProgressBarHeight(el.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [centerMode, totalDefectsCount > 0]);

  const handleUndoRemovePhoto = async () => {
    if (!photoUndo) return;
    const { items } = photoUndo;
    setPhotoUndo(null);
    setPhotoUndoSecondsLeft(0);
    if (items.some((it) => !defects.some((d) => d.id === it.defectId))) {
      onToast('تعذرت الاستعادة: الملاحظة لم تعد موجودة');
      return;
    }
    await Promise.all(
      items.map((it) => updateDefectItem(workspace.id, report.id, it.defectId, it.before))
    );
    onToast('تمت استعادة الصورة');
  };

  const handleSavePropertyDetails = async () => {
    setSavingIndicator('saving');
    try {
      if (isPropertyLocked) {
        await updateReportFields(workspace.id, report.id, {
          followUpDate: propDraft.followUpDate,
          summaryNote: propDraft.summaryNote,
        });
        onToast('تم حفظ تاريخ المتابعة والملخص التنفيذي');
      } else {
        await updateReportFields(workspace.id, report.id, {
          ...propDraft,
          buildingAgeYears: Number(propDraft.buildingAgeYears) || 0,
          areaSqm: Number(propDraft.areaSqm) || 0,
        });
        onToast('تم حفظ بيانات العقار والعميل');
      }
    } finally {
      setSavingIndicator('saved');
    }
  };

  const handlePublishReport = async () => {
    if (hasQaBlockers) {
      setCenterMode('publish');
      onToast('يرجى استيفاء المتطلبات الأساسية في مدقق الجاهزية أولاً');
      return;
    }
    setPublishing(true);
    try {
      const reportForPublish: InspectionReport = isPropertyLocked
        ? {
            ...report,
            followUpDate: propDraft.followUpDate,
            summaryNote: propDraft.summaryNote,
            groupingMode,
          }
        : {
            ...report,
            ...propDraft,
            groupingMode,
          };
      const res = await issueOrReissueReport({
        workspace,
        report: reportForPublish,
        defects,
        profile,
      });
      onToast(
        res.creditDeducted > 0
          ? `تم إصدار التقرير لأول مرة برمز ${res.verifyCode} (خُصم 1 رصيد)`
          : `تم تحديث وإعادة إصدار التقرير (الإصدار ${res.revisionNumber} — 0 رصيد)`
      );
      setCenterMode('publish');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر إصدار التقرير');
    } finally {
      setPublishing(false);
    }
  };

  const clientPortalUrl = report.verifyCode
    ? `${window.location.origin}${window.location.pathname}#report/${report.verifyCode}`
    : '';
  const verifyPortalUrl = report.verifyCode
    ? `${window.location.origin}${window.location.pathname}#verify/${report.verifyCode}`
    : '';

  const copyPortalLink = () => {
    if (!clientPortalUrl) return;
    navigator.clipboard.writeText(clientPortalUrl).catch(() => {});
    setCopiedLink(true);
    onToast('تم نسخ رابط بوابة العميل');
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // Apply updated Settings report texts to drafts ONLY; published reports remain permanently frozen
  useEffect(() => {
    if (report.creditConsumed || !profile.reportTextDefaults) return;
    const current = report.reportTextDefaults;
    const next = profile.reportTextDefaults;
    const differs =
      !current ||
      current.defaultTitle !== next.defaultTitle ||
      current.introduction !== next.introduction ||
      current.closingNote !== next.closingNote ||
      current.termsAndScope !== next.termsAndScope;
    if (differs) {
      updateReportFields(workspace.id, report.id, { reportTextDefaults: next }).catch(() => {});
    }
  }, [report.creditConsumed, report.id, report.reportTextDefaults, profile.reportTextDefaults, workspace.id]);

  const normalizedReportMeta = useMemo(
    () =>
      normalizeInspectionReportMeta(
        {
          ...report,
          groupingMode,
          followUpDate: propDraft.followUpDate,
          summaryNote: propDraft.summaryNote,
          reportTextDefaults: !report.creditConsumed
            ? profile.reportTextDefaults || report.reportTextDefaults
            : report.reportTextDefaults,
        },
        profile
      ),
    [report, groupingMode, propDraft.followUpDate, propDraft.summaryNote, profile]
  );

  const handleDownloadPlatformZip = async () => {
    if (!report.creditConsumed || !report.verifyCode || exportingZip) return;
    setExportingZip(true);
    setZipStage('جاري تجهيز الصور...');
    try {
      const docModel = buildReportDocument(normalizedReportMeta, defects, groupingMode);
      const photoMap = await resolveAllDocumentPhotos(
        docModel,
        { workspaceId: workspace.id, reportId: report.id, publicVerifyCode: report.verifyCode },
        (done, total) => {
          if (total > 0) setZipStage(`تجهيز الصور (${done}/${total})...`);
        }
      );
      await exportPlatformZipBundle(docModel, photoMap, (stage) => setZipStage(stage));
      onToast('تم تحميل حزمة المنصة (ZIP) بنجاح');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر إنشاء حزمة ZIP');
    } finally {
      setExportingZip(false);
      setZipStage('');
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] -m-6 bg-[#F8F9FA]">
      {/* Studio Top Bar */}
      <div className="h-14 px-5 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="p-1.5 rounded-lg text-[#475569] hover:bg-[#F1F4F6] hover:text-[#0F172A] shrink-0"
            title="العودة للتقارير"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] truncate">
              <span className="truncate">{report.title}</span>
            </div>
            <div className="text-[11px] text-[#64748B] flex items-center gap-2">
              <span className={REPORT_STATUS_META[report.status].textClass}>
                {REPORT_STATUS_META[report.status].label}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {report.creditConsumed
                  ? `الإصدار ${report.revisionNumber} (إعادة الإصدار مجانية)`
                  : 'لم يُصدر بعد'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                {isOnline ? (
                  <>
                    <Cloud className="w-3 h-3 text-[#0F5C4D]" />
                    <span>{savingIndicator === 'saving' ? 'جاري الحفظ...' : 'متزامن سحابياً'}</span>
                  </>
                ) : (
                  <>
                    <CloudOff className="w-3 h-3 text-[#D97706]" />
                    <span>محفوظ محلياً بدون إنترنت</span>
                  </>
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {report.creditConsumed && (
            <button
              type="button"
              onClick={() => setCenterMode((m) => (m === 'followup' ? 'defects' : 'followup'))}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap ${
                centerMode === 'followup'
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-[#0F5C4D] border-[#0F5C4D]/40 hover:bg-[#ECFDF5]'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>
                زيارة متابعة
                {(report.followUpVisits?.length || 0) > 0 ? ` (${report.followUpVisits?.length}/3)` : ''}
              </span>
            </button>
          )}
          {centerMode === 'defects' && selectedForAiIds.size >= 2 && (
            <button
              type="button"
              onClick={() => {
                const selectedList = visibleDefects.filter((d) => selectedForAiIds.has(d.id));
                handleOpenMergePreview(
                  selectedList.length >= 2
                    ? selectedList
                    : defects.filter((d) => selectedForAiIds.has(d.id))
                );
              }}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#7E22CE] text-white text-xs font-semibold hover:bg-[#6B21A8] transition-colors whitespace-nowrap"
            >
              <Merge className="w-3.5 h-3.5" />
              <span>دمج المحدد ({selectedForAiIds.size})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setCenterMode('publish')}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] transition-colors whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            <span>
              {report.creditConsumed ? 'إعادة الإصدار (مجاني)' : 'فحص الجاهزية والإصدار'}
            </span>
          </button>
        </div>
      </div>

      {/* 2-Pane Studio Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* RIGHT PANE: Dual Grouping Structure (Floor/Room vs 4 Sections) */}
        <aside className="w-[272px] bg-white border-l border-[#E2E8F0] flex flex-col shrink-0">
          {/* Dual Grouping Switcher */}
          <div className="p-3 border-b border-[#E2E8F0]">
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F1F4F6] rounded-xl">
              <button
                type="button"
                onClick={() => handleToggleGrouping('room')}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  groupingMode === 'room'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Home className="w-3.5 h-3.5" />
                <span>الدور والغرفة</span>
              </button>
              <button
                type="button"
                onClick={() => handleToggleGrouping('category')}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  groupingMode === 'category'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>الأقسام الأربعة</span>
              </button>
            </div>
          </div>

          {/* Structure Tree */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {groupingMode === 'room' ? (
              <>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRoom('ALL');
                      setCenterMode('defects');
                    }}
                    className={`flex-1 flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                      centerMode === 'defects' && selectedRoom === 'ALL'
                        ? 'bg-[#0F5C4D]/10 text-[#0F5C4D]'
                        : 'text-[#334155] hover:bg-[#F1F4F6]'
                    }`}
                  >
                    <span>جميع الفراغات</span>
                    <span className="font-mono tabular-nums">{defects.length}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingFloor((v) => !v);
                      setNewFloorName('');
                    }}
                    className="px-2.5 py-2 rounded-xl border border-[#E2E8F0] text-[11px] font-medium text-[#0F5C4D] hover:bg-[#F1F4F6] flex items-center gap-0.5 shrink-0"
                    title="إضافة دور جديد"
                  >
                    <Plus className="w-3 h-3" />
                    <span>دور</span>
                  </button>
                </div>

                {addingFloor && (
                  <div className="flex items-center gap-1 px-1">
                    <input
                      autoFocus
                      type="text"
                      value={newFloorName}
                      onChange={(e) => setNewFloorName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleAddCustomFloor();
                        if (e.key === 'Escape') setAddingFloor(false);
                      }}
                      placeholder="مثال: الدور الثالث / القبو..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-[#0F5C4D] text-xs focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomFloor}
                      className="px-2.5 py-1.5 rounded-lg bg-[#0F5C4D] text-white text-[11px]"
                    >
                      إضافة
                    </button>
                  </div>
                )}

                {floorRoomTree.map((group) => {
                  const floorDefects = defects.filter((d) => d.floor === group.floor);
                  const floorCrit = floorDefects.filter((d) => getDefectActionType(d) === 'طارئ').length;

                  // Single-space floors (الموقع العام & السطح): direct space with NO sub-rooms list
                  if (group.isSingleSpace) {
                    const isClean = cleanRoomSet.has(`${group.floor}::${group.floor}`);
                    const isActive =
                      centerMode === 'defects' &&
                      selectedFloor === group.floor &&
                      selectedRoom === group.floor;
                    return (
                      <div key={group.floor} className="group/row flex items-center gap-1 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFloor(group.floor);
                            setSelectedRoom(group.floor);
                            setCenterMode('defects');
                          }}
                          className={`flex-1 flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                            isActive
                              ? 'bg-[#0F5C4D]/10 text-[#0F5C4D]'
                              : 'text-[#334155] hover:bg-[#F8F9FA]'
                          }`}
                        >
                          <span className="truncate">{group.floor}</span>
                          {floorDefects.length > 0 ? (
                            <span className="font-mono tabular-nums text-[11px] flex items-center gap-1.5 shrink-0">
                              {floorCrit > 0 && <span className="text-[#DC2626]">{floorCrit}!</span>}
                              <span className="text-[#64748B]">{floorDefects.length}</span>
                            </span>
                          ) : isClean ? (
                            <span className="text-[11px] text-[#16A34A] font-medium shrink-0">سليم ✓</span>
                          ) : null}
                        </button>
                        {floorDefects.length === 0 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteFloor(group.floor)}
                            title={`حذف ${group.floor}`}
                            className="p-1.5 rounded-md text-[#94A3B8] opacity-0 group-hover/row:opacity-100 hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-all shrink-0"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div key={group.floor} className="space-y-1">
                      <div className="group/floor flex items-center justify-between px-2 pt-2 pb-1">
                        <span className="text-[11px] font-semibold text-[#64748B] truncate">{group.floor}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {floorDefects.length === 0 && floorRoomTree.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteFloor(group.floor)}
                              title={`حذف دور ${group.floor}`}
                              className="p-1 rounded text-[#94A3B8] opacity-0 group-hover/floor:opacity-100 hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-all"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setAddingRoomForFloor(group.floor);
                              setNewRoomName('');
                              setNewRoomSpaceType(inferSpaceTypeFromRoom(group.floor, ''));
                            }}
                            className="text-[11px] text-[#0F5C4D] hover:underline flex items-center gap-0.5"
                          >
                            <Plus className="w-3 h-3" />
                            <span>فراغ</span>
                          </button>
                        </div>
                      </div>

                      {addingRoomForFloor === group.floor && (
                        <div className="space-y-1.5 p-2 rounded-xl bg-[#F8F9FA] border border-[#0F5C4D]/30 mb-1">
                          <input
                            autoFocus
                            type="text"
                            value={newRoomName}
                            onChange={(e) => {
                              const val = e.target.value;
                              setNewRoomName(val);
                              setNewRoomSpaceType(inferSpaceTypeFromRoom(group.floor, val));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleAddCustomRoom(group.floor);
                              if (e.key === 'Escape') setAddingRoomForFloor(null);
                            }}
                            placeholder="اسم الفراغ أو الغرفة..."
                            className="w-full px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs focus:outline-none focus:border-[#0F5C4D]"
                          />
                          <div className="flex items-center gap-1">
                            <select
                              value={newRoomSpaceType}
                              onChange={(e) => setNewRoomSpaceType(e.target.value as SpaceType)}
                              className="flex-1 min-w-0 px-2 py-1 rounded-lg border border-[#CBD5E1] bg-white text-[11px] focus:outline-none focus:border-[#0F5C4D]"
                            >
                              {SPACE_TYPES.map((st) => (
                                <option key={st} value={st}>{st}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() => handleAddCustomRoom(group.floor)}
                              className="px-2.5 py-1 rounded-lg bg-[#0F5C4D] text-white text-[11px] shrink-0"
                            >
                              إضافة
                            </button>
                          </div>
                        </div>
                      )}

                      {group.rooms.map((rm) => {
                        const roomDefects = defects.filter((d) => d.floor === group.floor && d.room === rm);
                        const crit = roomDefects.filter((d) => getDefectActionType(d) === 'طارئ').length;
                        const isClean = cleanRoomSet.has(`${group.floor}::${rm}`);
                        const isActive =
                          centerMode === 'defects' && selectedFloor === group.floor && selectedRoom === rm;
                        return (
                          <div key={`${group.floor}-${rm}`} className="group/room flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedFloor(group.floor);
                                setSelectedRoom(rm);
                                setCenterMode('defects');
                              }}
                              className={`flex-1 flex items-center justify-between px-3 py-1.5 rounded-lg text-xs transition-colors min-w-0 ${
                                isActive
                                  ? 'bg-[#0F5C4D]/10 text-[#0F5C4D] font-medium'
                                  : 'text-[#334155] hover:bg-[#F8F9FA]'
                              }`}
                            >
                              <span className="truncate">{rm}</span>
                              {roomDefects.length > 0 ? (
                                <span className="font-mono tabular-nums text-[11px] flex items-center gap-1.5 shrink-0">
                                  {crit > 0 && <span className="text-[#DC2626]">{crit}!</span>}
                                  <span className="text-[#64748B]">{roomDefects.length}</span>
                                </span>
                              ) : isClean ? (
                                <span className="text-[11px] text-[#16A34A] font-medium shrink-0">سليمة ✓</span>
                              ) : null}
                            </button>
                            {roomDefects.length === 0 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteRoom(group.floor, rm)}
                                title={`حذف ${rm}`}
                                className="p-1 rounded text-[#94A3B8] opacity-0 group-hover/room:opacity-100 hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-all shrink-0"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </>
            ) : (
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSection('ALL');
                    setCenterMode('defects');
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                    centerMode === 'defects' && selectedSection === 'ALL'
                      ? 'bg-[#0F5C4D]/10 text-[#0F5C4D]'
                      : 'text-[#334155] hover:bg-[#F1F4F6]'
                  }`}
                >
                  <span>جميع الأقسام الأربعة</span>
                  <span className="font-mono tabular-nums">{defects.length}</span>
                </button>

                {SECTIONS.map((sec) => {
                  const secDefects = defects.filter((d) => getDefectSection(d) === sec);
                  const crit = secDefects.filter((d) => getDefectActionType(d) === 'طارئ').length;
                  const isActive = centerMode === 'defects' && selectedSection === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => {
                        setSelectedSection(sec);
                        setCenterMode('defects');
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs transition-colors ${
                        isActive
                          ? 'bg-[#0F5C4D]/10 text-[#0F5C4D] font-medium'
                          : 'text-[#334155] hover:bg-[#F8F9FA]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] text-[#94A3B8]">{SECTION_META[sec].shortcut}</span>
                        <span className="truncate">{sec}</span>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] flex items-center gap-1.5 shrink-0">
                        {crit > 0 && <span className="text-[#DC2626]">{crit}!</span>}
                        <span className="text-[#64748B]">{secDefects.length}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom Structure Navigation */}
          <div className="p-3 border-t border-[#E2E8F0] space-y-1">
            <button
              type="button"
              onClick={() => setCenterMode('property')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                centerMode === 'property'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#334155] hover:bg-[#F1F4F6]'
              }`}
            >
              <FolderKanban className="w-3.5 h-3.5" />
              <span>بيانات العقار والعميل</span>
            </button>
            <button
              type="button"
              onClick={() => setCenterMode('publish')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                centerMode === 'publish'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#334155] hover:bg-[#F1F4F6]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>مدقق الجاهزية والإصدار</span>
              </span>
              {hasQaBlockers && <ShieldAlert className="w-3.5 h-3.5 text-[#D97706]" />}
            </button>
          </div>
        </aside>

        {/* CENTER PANE: Active Editor / Property Form / Publish Center */}
        <main ref={mainScrollRef} className="flex-1 overflow-y-auto min-w-0">
          {/* Sticky 4px Approval Progress Bar (Visible while scrolling defects) */}
          {centerMode === 'defects' && totalDefectsCount > 0 && (
            <div ref={progressBarRef} className="sticky top-0 z-20 bg-white/95 backdrop-blur-xs border-b border-[#E2E8F0] px-6 py-2">
              <div className="max-w-5xl mx-auto flex items-center gap-3">
                <div className="flex-1 h-[4px] rounded-full bg-[#E2E8F0] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      approvalPct === 100 ? 'bg-[#16A34A]' : 'bg-[#0F5C4D]'
                    }`}
                    style={{ width: `${approvalPct}%` }}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleOpenFirstUnapproved}
                  title="اضغط لفتح أول ملاحظة غير معتمدة"
                  className={`text-[12px] font-semibold font-mono tabular-nums whitespace-nowrap shrink-0 hover:underline ${
                    approvalPct === 100 ? 'text-[#16A34A]' : 'text-[#0F5C4D]'
                  }`}
                >
                  {approvedCount} / {totalDefectsCount} معتمدة · {approvalPct}%
                </button>
              </div>
            </div>
          )}

          <div className="p-6">
          {centerMode === 'property' ? (
            <div className="max-w-3xl mx-auto bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-8 space-y-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-display font-bold text-[#0F172A]">بيانات العقار والعميل والملخص التنفيذي</h2>
                  <p className="text-xs text-[#64748B] mt-0.5">تُعرض هذه البيانات في ترويسة التقرير وبوابة العميل وحزمة التصدير.</p>
                </div>
                <button
                  type="button"
                  onClick={handleSavePropertyDetails}
                  className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
                >
                  حفظ التعديلات
                </button>
              </div>

              {isPropertyLocked && (
                <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 flex items-start gap-2.5 text-xs text-[#92400E]">
                  <Lock className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                  <div>
                    <div className="font-semibold">تم قفل بيانات العميل والعقار بعد أول إصدار</div>
                    <p className="mt-0.5 text-[#B45309] leading-relaxed">
                      حمايةً لسلامة التقارير الصادرة، لا يمكن تعديل بيانات العقار أو العميل بعد الإصدار الأول إلا عبر مالك المنصة. يمكنك الاستمرار في تعديل الملاحظات وتاريخ المتابعة والملخص التنفيذي وإعادة الإصدار مجاناً.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-[#334155] mb-1">عنوان التقرير</label>
                  <input
                    type="text"
                    disabled={isPropertyLocked}
                    value={propDraft.title}
                    onChange={(e) => setPropDraft({ ...propDraft, title: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">نوع العقار</label>
                  <select
                    disabled={isPropertyLocked}
                    value={propDraft.propertyType}
                    onChange={(e) => handlePropertyTypeChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm bg-white focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  >
                    {PROPERTY_TYPES.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">المدينة</label>
                  <select
                    disabled={isPropertyLocked}
                    value={propDraft.city}
                    onChange={(e) => setPropDraft({ ...propDraft, city: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm bg-white focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  >
                    {SAUDI_CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">الحي</label>
                  <input
                    type="text"
                    disabled={isPropertyLocked}
                    value={propDraft.district}
                    onChange={(e) => setPropDraft({ ...propDraft, district: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">رقم الصك</label>
                  <input
                    type="text"
                    dir="ltr"
                    disabled={isPropertyLocked}
                    value={propDraft.deedNumber}
                    onChange={(e) => setPropDraft({ ...propDraft, deedNumber: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">المساحة الإجمالية (م²)</label>
                  <input
                    type="number"
                    dir="ltr"
                    disabled={isPropertyLocked}
                    value={propDraft.areaSqm}
                    onChange={(e) => setPropDraft({ ...propDraft, areaSqm: Number(e.target.value) })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">عمر المبنى (سنوات)</label>
                  <input
                    type="number"
                    dir="ltr"
                    disabled={isPropertyLocked}
                    value={propDraft.buildingAgeYears}
                    onChange={(e) => setPropDraft({ ...propDraft, buildingAgeYears: Number(e.target.value) })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">اسم العميل</label>
                  <input
                    type="text"
                    disabled={isPropertyLocked}
                    value={propDraft.clientName}
                    onChange={(e) => setPropDraft({ ...propDraft, clientName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">جوال العميل</label>
                  <input
                    type="tel"
                    dir="ltr"
                    disabled={isPropertyLocked}
                    value={propDraft.clientPhone}
                    onChange={(e) => setPropDraft({ ...propDraft, clientPhone: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155] mb-1">تاريخ الفحص</label>
                  <input
                    type="date"
                    dir="ltr"
                    disabled={isPropertyLocked}
                    value={propDraft.inspectionDate}
                    onChange={(e) => setPropDraft({ ...propDraft, inspectionDate: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D] disabled:bg-[#F1F4F6] disabled:text-[#64748B] disabled:cursor-not-allowed"
                  />
                </div>
                {report.creditConsumed && (
                  <div>
                    <label className="block text-xs font-medium text-[#334155] mb-1">تاريخ زيارة المتابعة (اختياري)</label>
                    <input
                      type="date"
                      dir="ltr"
                      value={propDraft.followUpDate}
                      onChange={(e) => setPropDraft({ ...propDraft, followUpDate: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm font-mono text-left focus:outline-none focus:border-[#0F5C4D]"
                    />
                  </div>
                )}
                <div className="md:col-span-2">
                  <label className="block text-xs font-medium text-[#334155] mb-1">الملخص الهندسي التنفيذي للعميل</label>
                  <textarea
                    rows={4}
                    value={propDraft.summaryNote}
                    onChange={(e) => setPropDraft({ ...propDraft, summaryNote: e.target.value })}
                    placeholder="خلاصة التقييم الفني العام للمبنى وأولويات المعالجة قبل الاستلام أو الشراء..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] text-sm focus:outline-none focus:border-[#0F5C4D]"
                  />
                </div>
              </div>
            </div>
          ) : centerMode === 'followup' && report.creditConsumed ? (
            <FollowUpVisitsPanel
              workspaceId={workspace.id}
              report={report}
              defects={defects}
              onOpenFollowUpPdf={(visit) => {
                setFollowUpPdfVisit(visit);
                setPdfAutoDownload(false);
                setShowPdfPreview(true);
              }}
              onToast={onToast}
            />
          ) : centerMode === 'publish' ? (
            <div className="max-w-3xl mx-auto space-y-6">
              {/* Deterministic QA Gate */}
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-7">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                  <div>
                    <h2 className="text-lg font-display font-bold text-[#0F172A]">فحص الجاهزية والإصدار</h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      مراجعة المتطلبات الأساسية قبل نشر بوابة العميل وتوليد رمز التحقق QR.
                    </p>
                  </div>
                  <div className="text-left">
                    <div className="text-xs text-[#64748B]">تكلفة هذه العملية</div>
                    <div className="text-sm font-mono font-semibold text-[#0F5C4D]">
                      {report.creditConsumed ? '0 رصيد (إعادة إصدار مجانية)' : '1 رصيد (أول إصدار فقط)'}
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl overflow-hidden mb-6">
                  {qaChecks.map((check) => (
                    <div key={check.id} className="p-3.5 flex items-start justify-between gap-4 bg-white">
                      <div>
                        <div className="text-xs font-semibold text-[#0F172A]">{check.label}</div>
                        <div className="text-xs text-[#64748B] mt-0.5">{check.detail}</div>
                      </div>
                      <span
                        className={`text-xs font-medium shrink-0 ${
                          check.passed
                            ? 'text-[#16A34A]'
                            : check.severity === 'blocker'
                            ? 'text-[#DC2626]'
                            : 'text-[#B45309]'
                        }`}
                      >
                        {check.passed ? 'مكتمل' : check.severity === 'blocker' ? 'متطلب إلزامي' : 'تنبيه موصى به'}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  {!report.creditConsumed && workspace.reportCredits < 1 ? (
                    <button
                      type="button"
                      onClick={onNavigateBilling}
                      className="px-5 py-2.5 rounded-xl bg-[#0F172A] text-white text-xs font-medium hover:bg-[#1E293B]"
                    >
                      شحن رصيد التقارير عبر الباقات
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handlePublishReport}
                      disabled={publishing || hasQaBlockers}
                      className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#0F5C4D] text-white text-sm font-medium hover:bg-[#0B463B] disabled:opacity-50 transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {publishing
                          ? 'جاري الإصدار...'
                          : report.creditConsumed
                          ? `تحديث وإعادة إصدار التقرير (الإصدار ${(report.revisionNumber || 1) + 1} — مجاناً)`
                          : 'اعتماد وإصدار (خصم 1 رصيد)'}
                      </span>
                    </button>
                  )}

                  <span className="text-xs text-[#64748B]">
                    الترتيب في التقرير وملف PDF: <strong>{groupingMode === 'room' ? 'حسب الدور والفراغ' : 'حسب الأقسام الأربعة'}</strong>
                  </span>
                </div>
              </div>

              {/* Delivery Options — STRICTLY visible ONLY AFTER first issuance (creditConsumed === true) */}
              {report.creditConsumed && report.verifyCode && (
                <div className="space-y-4">
                  {/* Option 1: Client Delivery (Portal Link + Real A4 PDF) */}
                  <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 md:p-7 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                    <div className="space-y-2.5 flex-1">
                      <div className="text-xs font-semibold text-[#16A34A]">
                        1) التقرير للعميل · الإصدار رقم {report.revisionNumber}
                      </div>
                      <h3 className="text-base font-display font-bold text-[#0F172A]">
                        رمز التحقق:{' '}
                        <span className="font-mono tabular-nums text-[#0F5C4D]" dir="ltr">
                          {report.verifyCode}
                        </span>
                      </h3>
                      <p className="text-xs text-[#64748B] leading-relaxed">
                        سلّم العميل رابط بوابة العميل التفاعلية أو ملف PDF المصمّم بصفحات A4 جاهزة للطباعة والمشاركة مع ملحق الصور.
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-2">
                        <button
                          type="button"
                          onClick={copyPortalLink}
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
                        >
                          {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedLink ? 'تم نسخ رابط العميل' : 'نسخ رابط بوابة العميل'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenPublicReport(report.verifyCode!)}
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>فتح بوابة العميل</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPdfAutoDownload(true);
                            setShowPdfPreview(true);
                          }}
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F172A] text-white text-xs font-medium hover:bg-[#1E293B]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>تحميل ملف PDF</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPdfAutoDownload(false);
                            setShowPdfPreview(true);
                          }}
                          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6]"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#0F5C4D]" />
                          <span>معاينة التقرير (A4)</span>
                        </button>
                      </div>
                    </div>
                    <QRCodeBox value={verifyPortalUrl || clientPortalUrl} size={116} />
                  </div>

                  {/* Option 2: Platform Bundle (Single ZIP: Organized Photos Folder + Excel) */}
                  <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-[#0F5C4D]">2) حزمة المنصة</div>
                      <h3 className="text-sm font-display font-bold text-[#0F172A]">
                        ملف ZIP واحد (مجلد الصور + ملف Excel للملاحظات)
                      </h3>
                      <p className="text-xs text-[#64748B] leading-relaxed">
                        يحتوي على مجلد الصور مرتّباً حسب <strong className="text-[#334155]">الدور › الفراغ</strong> وبأسماء <span className="font-mono text-[#0F172A]">رقم_الملاحظة.رقم_الصورة</span> مع ملف Excel شامل للملاحظات.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadPlatformZip}
                      disabled={exportingZip}
                      className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-[#0F5C4D] bg-[#0F5C4D]/5 text-[#0F5C4D] text-xs font-semibold hover:bg-[#0F5C4D] hover:text-white transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {exportingZip ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>{zipStage || 'جاري تجهيز ZIP...'}</span>
                        </>
                      ) : (
                        <>
                          <Archive className="w-4 h-4" />
                          <span>تحميل حزمة المنصة (ZIP)</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {/* Clean Inspected Rooms Summary (Synced from Field & Included in Issued Report) */}
              {cleanRoomGroups.length > 0 && (
                <div className="bg-white border border-[#E2E8F0] rounded-2xl p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-display font-semibold text-[#0F172A]">
                      فراغات فُحصت بدون ملاحظات ({cleanRoomSet.size})
                    </h3>
                    <span className="text-[11px] text-[#16A34A] font-medium">تُدرج تلقائياً في التقرير وبوابة العميل</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                    {cleanRoomGroups.map((grp) => (
                      <div key={grp.floor} className="p-3 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
                        <div className="font-semibold text-[#0F172A] mb-1">{grp.floor}</div>
                        <div className="text-[#475569] leading-relaxed">{grp.rooms.join(' · ')}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* DEFECTS EDITOR VIEW */
            <div className="max-w-5xl mx-auto space-y-4">
              {/* Active Context Header + Quick Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-display font-bold text-[#0F172A]">
                      {groupingMode === 'room'
                        ? selectedRoom === 'ALL'
                          ? 'جميع الملاحظات الميدانية'
                          : `${selectedFloor} · ${selectedRoom}`
                        : selectedSection === 'ALL'
                        ? 'جميع الأقسام الأربعة'
                        : selectedSection === 'CUSTOM'
                        ? 'الملاحظات الجديدة من الميدان'
                        : selectedSection}
                    </h2>
                    {groupingMode === 'room' && selectedRoom !== 'ALL' && (
                      <select
                        value={getRoomSpaceType(selectedFloor, selectedRoom)}
                        onChange={(e) =>
                          handleUpdateRoomSpaceType(selectedFloor, selectedRoom, e.target.value as SpaceType)
                        }
                        title="تغيير نوع الفراغ لتحديث عناصر الفحص المرتبطة"
                        className="px-2.5 py-1 rounded-lg border border-[#CBD5E1] bg-white text-[11px] font-medium text-[#0F5C4D] focus:outline-none focus:border-[#0F5C4D]"
                      >
                        {SPACE_TYPES.map((st) => (
                          <option key={st} value={st}>نوع الفراغ: {st}</option>
                        ))}
                      </select>
                    )}
                  </div>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {visibleDefects.length} ملاحظة في هذا النطاق · معتمدة:{' '}
                    <span className="font-mono tabular-nums text-[#0F5C4D] font-semibold">
                      {visibleDefects.filter((d) => approvedSet.has(d.id)).length} / {visibleDefects.length}
                    </span>{' '}
                    · انقر على أي بطاقة لفتحها أو طيّها
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={defects.length === 0}
                    onClick={() =>
                      setAiModalState({
                        scope: selectedForAiIds.size > 0 ? 'selected' : 'all',
                        singleDefect: null,
                      })
                    }
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#0F5C4D]/40 bg-[#F0FDF4] text-[#0F5C4D] hover:bg-[#DCFCE7] text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-40"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      {selectedForAiIds.size > 0
                        ? `تعبئة بالذكاء (${selectedForAiIds.size} محددة)`
                        : 'تعبئة بالذكاء'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBatchPhotoTagger(true)}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#0F5C4D]/50 bg-[#F0FDF4] text-[#0F5C4D] hover:bg-[#DCFCE7] text-xs font-semibold whitespace-nowrap transition-colors"
                  >
                    <FolderUp className="w-3.5 h-3.5" />
                    <span>فرز مجلد صور</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLibraryModalState({ mode: 'new-defect' })}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#0F5C4D] bg-white text-[#0F5C4D] hover:bg-[#F0FDF4] text-xs font-semibold whitespace-nowrap transition-colors"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>ملاحظة جديدة من المكتبة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPhrasebook((v) => !v)}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-medium whitespace-nowrap transition-colors ${
                      showPhrasebook
                        ? 'border-[#0F5C4D] bg-[#0F5C4D]/10 text-[#0F5C4D]'
                        : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F1F4F6]'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 text-[#0F5C4D]" />
                    <span>قاموس الملاحظات</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCreateDefect()}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>ملاحظة جديدة</span>
                  </button>
                </div>
              </div>

              {/* All Defects Approved Celebration Banner */}
              {(allApprovedNotice || (totalDefectsCount > 0 && approvedCount === totalDefectsCount)) && (
                <div className="bg-[#F0FDF4] border border-[#16A34A]/45 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-[#15803D] font-bold">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>كل الملاحظات معتمدة ({approvedCount} / {totalDefectsCount})</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCenterMode('publish')}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>اعتماد وإصدار</span>
                  </button>
                </div>
              )}

              {/* 10-Second Undo Banner after Replacing Card from Library */}
              {libraryUndoBanner && (
                <div className="bg-[#0F172A] text-white rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span>{libraryUndoBanner.label}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleUndoLibraryApply}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#0F5C4D] hover:bg-[#0B463B] text-white font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>تراجع</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLibraryUndoBanner(null)}
                      className="p-1 rounded-lg text-white/70 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Undo Banner after AI Copy-Paste Apply + Multi-Select Bulk Controls */}
              {(aiUndoSnapshot || selectedForAiIds.size > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 rounded-xl bg-white border border-[#E2E8F0] text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {selectedForAiIds.size > 0 && (
                      <>
                        <span className="font-semibold text-[#0F172A]">
                          محدد للتعبئة بالذكاء: {selectedForAiIds.size} ملاحظة
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedForAiIds(new Set(visibleDefects.map((d) => d.id)))
                          }
                          className="text-[#0F5C4D] font-medium hover:underline"
                        >
                          تحديد كل المعروضة ({visibleDefects.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedForAiIds(new Set())}
                          className="text-[#64748B] hover:text-[#DC2626]"
                        >
                          إلغاء التحديد
                        </button>
                      </>
                    )}
                  </div>
                  {aiUndoSnapshot && (
                    <button
                      type="button"
                      onClick={handleUndoAiApply}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border border-[#CBD5E1] bg-[#F8F9FA] text-[#334155] hover:border-[#DC2626] hover:text-[#DC2626] font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>تراجع عن آخر تعبئة بالذكاء ({aiUndoSnapshot.length})</span>
                    </button>
                  )}
                </div>
              )}

              {/* Quick Notes Library Drawer (Room SpaceType -> Components -> Component Findings) */}
              {showPhrasebook && (
                <div className="bg-white border border-[#0F5C4D]/30 rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-[#0F172A]">قاموس الملاحظات</span>
                      <span className="text-[#CBD5E1]">·</span>
                      <span className="text-[#0F5C4D] font-medium">
                        {showAllSpaces ? `${contextRoom} · كل الفراغات` : `${contextRoom} (${contextSpaceType})`}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={phraseSearch}
                      onChange={(e) => setPhraseSearch(e.target.value)}
                      placeholder="ابحث في القاموس (تشقق، تسرب، عزل، مكيف...)"
                      className="px-3 py-1.5 rounded-lg border border-[#CBD5E1] text-xs w-72 focus:outline-none focus:border-[#0F5C4D]"
                    />
                  </div>

                  {/* Room Components Bar */}
                  {!phraseSearch.trim() && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      {contextGroups.map((group) => (
                      <React.Fragment key={group.type}>
                      {showAllSpaces && (
                        <span className="px-2 text-[11px] font-bold text-[#0F5C4D] whitespace-nowrap shrink-0 border-r border-[#E2E8F0] first:border-r-0">
                          {group.type}
                        </span>
                      )}
                      {group.components.map((comp) => {
                        const active = phraseSelectedComponent === comp;
                        const count = getFindingsForComponent(notesLibrary, comp).length;
                        return (
                          <button
                            key={comp}
                            type="button"
                            onClick={() => setPhraseSelectedComponent(comp)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                              active
                                ? 'bg-[#0F5C4D] text-white border-[#0F5C4D]'
                                : 'bg-[#F8F9FA] text-[#334155] border-[#E2E8F0] hover:border-[#0F5C4D]/50'
                            }`}
                          >
                            {comp} <span className="font-mono text-[10px] opacity-80">({count})</span>
                          </button>
                        );
                      })}
                      </React.Fragment>
                      ))}
                    </div>
                  )}

                  {/* Selected Component Findings (or Search Matches) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-64 overflow-y-auto">
                    {activeComponentFindings.map(({ component, item }, idx) => {
                      const actMeta = ACTION_TYPE_META[item.actionType];
                      return (
                        <div
                          key={`${component}-${item.title}-${idx}`}
                          className="p-3 rounded-xl border border-[#E2E8F0] hover:border-[#0F5C4D] transition-colors flex flex-col justify-between gap-2"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B] mb-1">
                              <span className="truncate">
                                {component} · {item.section} · {item.findingType}
                              </span>
                              <span className={`font-semibold shrink-0 ${actMeta.textClass}`}>
                                {actMeta.label}
                              </span>
                            </div>
                            <div className="text-xs font-semibold text-[#0F172A]">{item.title}</div>
                            {item.description && (
                              <div className="text-[11px] text-[#64748B] line-clamp-2 mt-0.5">{item.description}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-3 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                handleCreateDefect({
                                  component,
                                  section: item.section,
                                  actionType: item.actionType,
                                  findingType: item.findingType,
                                  title: item.title,
                                  description: item.description,
                                  recommendation: item.recommendation,
                                  sbcCode: item.reference || '',
                                })
                              }
                              className="text-[11px] font-medium text-[#0F5C4D] hover:underline"
                            >
                              + إدراج كملاحظة جديدة
                            </button>
                            {activeDefect && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleApplyFindingToActive({
                                    component,
                                    section: item.section,
                                    actionType: item.actionType,
                                    findingType: item.findingType,
                                    title: item.title,
                                    description: item.description,
                                    recommendation: item.recommendation,
                                    sbcCode: item.reference || '',
                                  })
                                }
                                className="text-[11px] text-[#475569] hover:text-[#0F172A] hover:underline"
                              >
                                تطبيق على المحددة
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    {/* Workspace Custom Templates */}
                    {filteredCustomTemplates.map((tpl) => {
                      const sec = normalizeSection(tpl.section || tpl.category);
                      const act = normalizeActionType(tpl.actionType || tpl.severity);
                      const fType = normalizeFindingType(tpl.findingType);
                      const actMeta = ACTION_TYPE_META[act];
                      return (
                        <div
                          key={tpl.id}
                          className="p-3 rounded-xl border border-[#0F5C4D]/25 bg-[#F8F9FA] hover:border-[#0F5C4D] transition-colors flex flex-col justify-between gap-2"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B] mb-1">
                              <span className="truncate">
                                مخصّص · {tpl.component || sec} · {fType}
                              </span>
                              <span className={`font-semibold shrink-0 ${actMeta.textClass}`}>
                                {actMeta.label}
                              </span>
                            </div>
                            <div className="text-xs font-semibold text-[#0F172A]">{tpl.title}</div>
                          </div>
                          <div className="flex items-center gap-3 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                handleCreateDefect({
                                  component: tpl.component,
                                  section: sec,
                                  actionType: act,
                                  findingType: fType,
                                  title: tpl.title,
                                  description: tpl.description,
                                  recommendation: tpl.recommendation,
                                  sbcCode: tpl.sbcCode || '',
                                })
                              }
                              className="text-[11px] font-medium text-[#0F5C4D] hover:underline"
                            >
                              + إدراج كملاحظة جديدة
                            </button>
                            {activeDefect && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleApplyFindingToActive({
                                    component: tpl.component,
                                    section: sec,
                                    actionType: act,
                                    findingType: fType,
                                    title: tpl.title,
                                    description: tpl.description,
                                    recommendation: tpl.recommendation,
                                    sbcCode: tpl.sbcCode || '',
                                  })
                                }
                                className="text-[11px] text-[#475569] hover:text-[#0F172A] hover:underline"
                              >
                                تطبيق على المحددة
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Pinned tools while scrolling: filters + select all, undo banners, bulk actions */}
              <div
                ref={pinnedToolsRef}
                className="sticky z-[15] -mx-2 px-2 pt-1 pb-1.5 space-y-1.5 bg-[#F8F9FA]"
                style={{ top: progressBarHeight }}
              >
              {/* Top 4-Sections Filter Bar + Select All */}
              <div className="bg-white border border-[#E2E8F0] rounded-2xl p-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  <button
                    type="button"
                    onClick={() => handleSelectTopSectionFilter('ALL')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors flex items-center gap-2 ${
                      activeSectionFilter === 'ALL'
                        ? 'bg-[#0F5C4D] text-white'
                        : 'text-[#475569] hover:bg-[#F1F4F6] hover:text-[#0F172A]'
                    }`}
                  >
                    <span>الكل</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        activeSectionFilter === 'ALL' ? 'text-white/85' : 'text-[#64748B]'
                      }`}
                    >
                      ({sectionFilterCounts.ALL || 0})
                    </span>
                  </button>
                  {SECTIONS.map((sec) => {
                    const isSelected = activeSectionFilter === sec;
                    const count = sectionFilterCounts[sec] || 0;
                    return (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => handleSelectTopSectionFilter(sec)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors flex items-center gap-2 ${
                          isSelected
                            ? 'bg-[#0F5C4D] text-white'
                            : 'text-[#475569] hover:bg-[#F1F4F6] hover:text-[#0F172A]'
                        }`}
                      >
                        <span>{sec}</span>
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            isSelected ? 'text-white/85' : 'text-[#64748B]'
                          }`}
                        >
                          ({count})
                        </span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => handleSelectTopSectionFilter('CUSTOM')}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                      activeSectionFilter === 'CUSTOM'
                        ? 'bg-[#7E22CE] text-white'
                        : 'bg-[#F3E8FF]/60 text-[#7E22CE] hover:bg-[#F3E8FF]'
                    }`}
                  >
                    <span>جديدة</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        activeSectionFilter === 'CUSTOM' ? 'text-white/90' : 'text-[#7E22CE]'
                      }`}
                    >
                      ({sectionFilterCounts.CUSTOM || 0})
                    </span>
                  </button>
                </div>

                {visibleDefects.length > 0 && (
                  <label className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] text-xs font-medium text-[#334155] cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={
                        visibleDefects.length > 0 &&
                        visibleDefects.every((d) => selectedForAiIds.has(d.id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedForAiIds(new Set(visibleDefects.map((d) => d.id)));
                        } else {
                          setSelectedForAiIds(new Set());
                        }
                      }}
                      className="w-4 h-4 rounded accent-[#0F5C4D]"
                    />
                    <span>تحديد الكل ({visibleDefects.length})</span>
                  </label>
                )}
              </div>

              {/* Undo Delete Banner (10s countdown) */}
              {deletedUndoBanner && (
                <div className="bg-[#0F172A] text-white rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-lg">
                  <span>{deletedUndoBanner.label}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleUndoDeletedDefects}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0F5C4D] hover:bg-[#0B463B] text-white font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        تراجع واستعادة{deletedUndoSecondsLeft > 0 ? ` (${deletedUndoSecondsLeft}ث)` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeletedUndoBanner(null);
                        setDeletedUndoSecondsLeft(0);
                      }}
                      className="p-1 rounded-lg text-white/70 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Undo Photo Removal Banner (10s countdown) */}
              {photoUndo && (
                <div className="bg-[#0F172A] text-white rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-lg">
                  <span>{photoUndo.label}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleUndoRemovePhoto}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0F5C4D] hover:bg-[#0B463B] text-white font-semibold"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        تراجع{photoUndoSecondsLeft > 0 ? ` (${photoUndoSecondsLeft}ث)` : ''}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoUndo(null);
                        setPhotoUndoSecondsLeft(0);
                      }}
                      className="p-1 rounded-lg text-white/70 hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Multi-Select Bulk Action Toolbar */}
              {selectedForAiIds.size > 0 && (
                <div className="bg-[#F0FDF4] border border-[#0F5C4D]/40 rounded-xl px-3 py-1.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0F5C4D]">
                      <span>تم تحديد {selectedForAiIds.size} ملاحظة</span>
                      <button
                        type="button"
                        onClick={() => setSelectedForAiIds(new Set())}
                        className="text-[11px] font-medium text-[#475569] hover:text-[#0F172A] underline"
                      >
                        إلغاء التحديد
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleBulkApprove(true)}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#16A34A] text-white text-xs font-semibold hover:bg-[#15803D]"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>اعتماد جماعي</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowBulkAssign((v) => !v)}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold ${
                          showBulkAssign
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F1F4F6]'
                        }`}
                      >
                        <span>تعيين قيمة</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setBulkDeleteConfirmIds(Array.from(selectedForAiIds))}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#DC2626]/40 text-[#DC2626] text-xs font-semibold hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف جماعي</span>
                      </button>
                    </div>
                  </div>

                  {/* Bulk Assign Value Row (opens from «تعيين قيمة») */}
                  {showBulkAssign && (
                  <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-[#0F5C4D]/15 text-xs">
                    <span className="text-[#334155] font-medium">تعيين قيمة جماعي:</span>
                    <select
                      value={bulkAssignField}
                      onChange={(e) => {
                        const f = e.target.value as 'section' | 'actionType' | 'findingType' | 'room';
                        setBulkAssignField(f);
                        if (f === 'section') setBulkAssignValue(SECTIONS[0]);
                        else if (f === 'actionType') setBulkAssignValue(ACTION_TYPES[0]);
                        else if (f === 'findingType') setBulkAssignValue(FINDING_TYPES[0]);
                        else {
                          const firstFl = floorRoomTree[0];
                          setBulkAssignValue(firstFl ? `${firstFl.floor}::${firstFl.rooms[0] || firstFl.floor}` : '');
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs"
                    >
                      <option value="section">القسم</option>
                      <option value="actionType">نوع الإجراء</option>
                      <option value="findingType">نوع الملاحظة</option>
                      <option value="room">الدور والغرفة</option>
                    </select>

                    <select
                      value={bulkAssignValue}
                      onChange={(e) => setBulkAssignValue(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs max-w-[220px]"
                    >
                      {bulkAssignField === 'section' &&
                        SECTIONS.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      {bulkAssignField === 'actionType' &&
                        ACTION_TYPES.map((a) => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      {bulkAssignField === 'findingType' &&
                        FINDING_TYPES.map((ft) => (
                          <option key={ft} value={ft}>{ft}</option>
                        ))}
                      {bulkAssignField === 'room' &&
                        floorRoomTree.flatMap((g) =>
                          g.rooms.length > 0
                            ? g.rooms.map((rm) => (
                                <option key={`${g.floor}::${rm}`} value={`${g.floor}::${rm}`}>
                                  {g.floor} › {rm}
                                </option>
                              ))
                            : [
                                <option key={`${g.floor}::${g.floor}`} value={`${g.floor}::${g.floor}`}>
                                  {g.floor}
                                </option>,
                              ]
                        )}
                    </select>

                    <button
                      type="button"
                      onClick={handleBulkAssignValue}
                      className="px-3 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B]"
                    >
                      تطبيق على المحدد
                    </button>
                  </div>
                  )}
                </div>
              )}
              </div>

              {/* Split Last Merge Banner (not pinned: it stays until closed) */}
              {mergeUndoBanner && (
                <div className="bg-[#ECFDF5] border border-[#0F5C4D]/35 text-[#0F172A] rounded-xl px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#0F5C4D]">{mergeUndoBanner.label}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSplitLastMerge}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-[#0F5C4D] text-[#0F5C4D] hover:bg-[#0F5C4D] hover:text-white font-semibold transition-colors"
                    >
                      <Split className="w-3.5 h-3.5" />
                      <span>فصل الملاحظات</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMergeUndoBanner(null)}
                      className="p-1 rounded-lg text-[#64748B] hover:text-[#0F172A]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* Automatic Merge Suggestions (Same Floor + Room + Component + Similar Text) */}
              {autoMergeSuggestions.length > 0 && (
                <div className="bg-[#FFFBEB] border border-[#F59E0B]/40 rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#B45309]">
                    <Merge className="w-4 h-4" />
                    <span>اقتراح دمج تلقائي لملاحظات متشابهة في نفس العنصر ({autoMergeSuggestions.length})</span>
                  </div>
                  <div className="space-y-2">
                    {autoMergeSuggestions.slice(0, 3).map((sug) => (
                      <div
                        key={sug.key}
                        className="bg-white border border-[#F59E0B]/25 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-[#0F172A] truncate">{sug.reason}</div>
                          <div className="text-[11px] text-[#64748B] truncate">
                            {sug.items.length} ملاحظات متشابهة:{' '}
                            {sug.items.map((x) => `«${x.title || 'بدون عنوان'}»`).join(' + ')}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleOpenMergePreview(sug.items)}
                            className="px-3 py-1.5 rounded-lg bg-[#0F5C4D] text-white text-[11px] font-semibold hover:bg-[#0B463B]"
                          >
                            دمج ({sug.items.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => dismissMergeSuggestion(sug.key)}
                            className="px-2.5 py-1.5 rounded-lg border border-[#CBD5E1] text-[#64748B] text-[11px] hover:text-[#0F172A]"
                          >
                            تجاهل
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Vertical Collapsible Defect Cards List */}
              {visibleDefects.length === 0 ? (
                <div className="bg-white border border-[#E2E8F0] rounded-2xl p-12 text-center">
                  <Home className="w-8 h-8 text-[#CBD5E1] mx-auto mb-3" />
                  <h3 className="text-sm font-semibold text-[#0F172A] mb-1">لا توجد ملاحظات مسجلة في هذا النطاق</h3>
                  <p className="text-xs text-[#64748B] mb-5">
                    أضف ملاحظة جديدة أو اختر صياغة هندسية جاهزة من قاموس الملاحظات، أو علّم الفراغ كسليم ليظهر ضمن «فراغات فُحصت بدون ملاحظات».
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleCreateDefect()}
                      className="px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B]"
                    >
                      + إضافة ملاحظة
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPhrasebook(true)}
                      className="px-4 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F1F4F6]"
                    >
                      فتح قاموس الملاحظات
                    </button>
                    {groupingMode === 'room' && selectedRoom !== 'ALL' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const isClean = cleanRoomSet.has(`${selectedFloor}::${selectedRoom}`);
                          await toggleInspectedCleanRoom(workspace.id, report, selectedFloor, selectedRoom, !isClean);
                          onToast(!isClean ? `تم حفظ «${selectedRoom}» كفراغ سليم بدون ملاحظات` : `تم إلغاء تعليم «${selectedRoom}»`);
                        }}
                        className={`px-4 py-2 rounded-xl border text-xs font-medium transition-colors ${
                          cleanRoomSet.has(`${selectedFloor}::${selectedRoom}`)
                            ? 'border-[#16A34A]/40 bg-[#F0FDF4] text-[#15803D]'
                            : 'border-[#CBD5E1] bg-white text-[#334155] hover:border-[#16A34A]'
                        }`}
                      >
                        {cleanRoomSet.has(`${selectedFloor}::${selectedRoom}`)
                          ? 'فراغ مفحوص بدون ملاحظات ✓'
                          : 'تعليم كفراغ سليم بدون ملاحظات'}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleDefects.map((defect, idx) => {
                    const isExpanded = activeDefectId === defect.id;
                    const isApproved = approvedSet.has(defect.id);
                    const act = getDefectActionType(defect);
                    const actMeta = ACTION_TYPE_META[act];
                    const findType = getDefectFindingType(defect);
                    const sec = getDefectSection(defect);
                    const defectPhotos = getDefectPhotos(defect);
                    const primaryPhoto = defectPhotos[0];
                    const defectRoomSpace = getRoomSpaceType(defect.floor, defect.room);
                    const roomComps = getComponentsForSpaceType(notesLibrary, defectRoomSpace);
                    const otherComps = allLibraryComponents.filter((c) => !roomComps.includes(c));
                    const currentComp = defect.component || '';
                    const isCustomComp =
                      Boolean(currentComp) &&
                      !roomComps.includes(currentComp) &&
                      !otherComps.includes(currentComp);
                    const isSelectedForAi = selectedForAiIds.has(defect.id);
                    const isFieldLit = (field: AiUpdatableFieldKey) =>
                      smartPasteHighlight?.defectId === defect.id &&
                      smartPasteHighlight.fields.has(field);
                    const litInputCls = (field: AiUpdatableFieldKey) =>
                      isFieldLit(field)
                        ? 'ring-2 ring-[#0F5C4D]/45 bg-[#ECFDF5] border-[#0F5C4D] transition-colors duration-500'
                        : 'border-[#CBD5E1] bg-white transition-colors duration-500';

                    const isCustomDefect = defect.isCustom === true;
                    const isSmartPasteOpen = smartPasteOpenId === defect.id;

                    return (
                      <article
                        key={defect.id}
                        ref={(el) => {
                          cardRefs.current[defect.id] = el;
                        }}
                        onDragOver={(e) => {
                          if (!dragPhoto || dragPhoto.sourceId === defect.id) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          if (photoDropTargetId !== defect.id) setPhotoDropTargetId(defect.id);
                        }}
                        onDragLeave={(e) => {
                          if (photoDropTargetId === defect.id && !e.currentTarget.contains(e.relatedTarget as Node)) {
                            setPhotoDropTargetId(null);
                          }
                        }}
                        onDrop={(e) => {
                          if (!dragPhoto) return;
                          e.preventDefault();
                          handleDropPhotoOnDefect(defect);
                        }}
                        onKeyDown={(e) => {
                          if (isExpanded && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                            e.preventDefault();
                            handleApproveDefect(defect.id, true, true);
                          }
                        }}
                        className={`bg-white rounded-2xl border transition-colors ${
                          photoDropTargetId === defect.id ? 'ring-4 ring-[#0F5C4D]/50 ' : ''
                        }${
                          isCustomDefect
                            ? isExpanded
                              ? 'border-2 border-[#9333EA] shadow-xs'
                              : 'border-2 border-[#9333EA]/80 bg-[#FAF5FF]/40'
                            : isExpanded
                            ? 'border-[#0F5C4D] shadow-xs'
                            : isSelectedForAi
                            ? 'border-[#0F5C4D]/60 bg-[#F0FDF4]/30'
                            : isApproved
                            ? 'border-[#16A34A]/35 bg-[#FCFEFC]'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
                        }`}
                      >
                        {/* Collapsible Summary Header (Always Visible) */}
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => openAndScrollDefect(isExpanded ? null : defect.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openAndScrollDefect(isExpanded ? null : defect.id);
                            }
                          }}
                          className="p-3 sm:px-4 sm:py-3 flex items-center gap-3 cursor-pointer select-none"
                        >
                          {/* Multi-Select Checkbox */}
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center shrink-0"
                          >
                            <input
                              type="checkbox"
                              checked={isSelectedForAi}
                              onChange={() => handleToggleSelectForAi(defect.id)}
                              aria-label={`تحديد الملاحظة رقم ${idx + 1}`}
                              title="تحديد"
                              className="w-4 h-4 rounded border-[#CBD5E1] text-[#0F5C4D] focus:ring-[#0F5C4D] cursor-pointer accent-[#0F5C4D]"
                            />
                          </div>

                          {/* Number + Approved Checkmark */}
                          <div className="flex flex-col items-center justify-center shrink-0 w-7">
                            <span className="font-mono text-xs font-semibold tabular-nums text-[#64748B]">
                              #{idx + 1}
                            </span>
                            {isApproved && (
                              <span
                                title="ملاحظة معتمدة"
                                className="mt-0.5 w-4 h-4 rounded-full bg-[#16A34A] text-white flex items-center justify-center"
                              >
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                          </div>

                          {/* Thumbnail (when collapsed) */}
                          {!isExpanded && (
                            <div
                              onClick={(e) => {
                                if (defectPhotos.length > 0) {
                                  e.stopPropagation();
                                  openDefectLightbox(defect, 0);
                                }
                              }}
                              title={defectPhotos.length > 0 ? 'اضغط لتكبير الصورة' : undefined}
                              className={`relative w-14 h-11 rounded-xl overflow-hidden border border-[#E2E8F0] bg-[#F1F4F6] shrink-0 ${
                                defectPhotos.length > 0 ? 'cursor-zoom-in hover:opacity-90' : ''
                              }`}
                            >
                              {primaryPhoto ? (
                                <>
                                  <AnnotatedImage
                                    photoUrl={primaryPhoto.url}
                                    photoId={primaryPhoto.id}
                                    annotations={defect.annotations}
                                    alt={defect.title}
                                    workspaceId={workspace.id}
                                    reportId={report.id}
                                    className="w-full h-full"
                                  />
                                  {defectPhotos.length > 1 && (
                                    <span className="absolute bottom-0.5 left-0.5 px-1 rounded bg-black/75 text-[10px] font-mono text-white leading-tight">
                                      +{defectPhotos.length - 1}
                                    </span>
                                  )}
                                </>
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[#94A3B8]">
                                  <ImageIcon className="w-4 h-4" />
                                </div>
                              )}
                            </div>
                          )}

                          {/* Title + Location + Badges */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                                {defect.title || 'ملاحظة بدون عنوان'}
                              </h3>
                              {isCustomDefect && (
                                <span className="px-2 py-0.5 rounded-md bg-[#F3E8FF] border border-[#D8B4FE] text-[#7E22CE] text-[10.5px] font-bold shrink-0">
                                  جديدة
                                </span>
                              )}
                              {isApproved && (
                                <span className="text-[11px] font-semibold text-[#16A34A] shrink-0">
                                  معتمدة ✓
                                </span>
                              )}
                              {defect.voiceNote && (
                                <VoiceNotePlayer
                                  workspaceId={workspace.id}
                                  reportId={report.id}
                                  voiceNote={defect.voiceNote}
                                  className="shrink-0"
                                />
                              )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B]">
                              <span className="text-[#334155] font-medium">
                                {defect.room && defect.room !== defect.floor
                                  ? `${defect.floor} › ${defect.room}`
                                  : defect.floor}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className={`font-semibold ${actMeta.textClass}`}>{actMeta.label}</span>
                              <span aria-hidden="true">·</span>
                              <span>{sec}</span>
                              {defect.component && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#475569]">{defect.component}</span>
                                </>
                              )}
                            </div>
                          </div>

                          {/* Header Actions: Expanded (Library + SmartPaste + Delete) OR Collapsed (Quick Approve) */}
                          <div
                            className="flex items-center gap-1.5 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {isExpanded ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLibraryModalState({ mode: 'fill-card', defect })
                                  }
                                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#0F5C4D]/40 bg-[#F0FDF4] text-[#0F5C4D] hover:bg-[#DCFCE7] text-[11px] font-semibold whitespace-nowrap"
                                >
                                  <BookOpen className="w-3.5 h-3.5" />
                                  <span>إضافة من المكتبة</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSmartPasteOpenId(isSmartPasteOpen ? null : defect.id)
                                  }
                                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap transition-colors ${
                                    isSmartPasteOpen
                                      ? 'border-[#0F5C4D] bg-[#0F5C4D] text-white'
                                      : 'border-[#CBD5E1] bg-white text-[#334155] hover:border-[#0F5C4D] hover:text-[#0F5C4D]'
                                  }`}
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                  <span>تعبئة ذكية</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleConfirmDeleteDefects([defect.id])}
                                  className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626]"
                                  title="حذف الملاحظة (مع إمكانية التراجع)"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleApproveDefect(defect.id, !isApproved, false)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                                  isApproved
                                    ? 'border-[#16A34A]/35 bg-[#F0FDF4] text-[#15803D] hover:bg-[#DCFCE7]'
                                    : 'border-[#CBD5E1] bg-white text-[#334155] hover:border-[#0F5C4D] hover:text-[#0F5C4D]'
                                }`}
                                title={isApproved ? 'إلغاء الاعتماد' : 'اعتماد الملاحظة'}
                              >
                                {isApproved ? '✓ معتمدة' : 'اعتماد'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openAndScrollDefect(isExpanded ? null : defect.id)}
                              className={`w-7 h-7 rounded-lg flex items-center justify-center text-[#64748B] transition-transform ${
                                isExpanded ? 'rotate-180 bg-[#F1F4F6] text-[#0F172A]' : ''
                              }`}
                              aria-label={isExpanded ? 'طي البطاقة' : 'فتح البطاقة'}
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {/* Expanded Card Editor Body (Fits Single 1366x768 Screen!) */}
                        {isExpanded && (
                          <div className="px-4 pb-3.5 pt-3 border-t border-[#E2E8F0] space-y-3">
                            {/* Collapsible Smart Paste Box (Hidden by Default, Toggled from Header) */}
                            {isSmartPasteOpen && (
                              <SmartPasteBox
                                key={`smart-paste-${defect.id}`}
                                context={{
                                  floor: defect.floor,
                                  room: defect.room,
                                  component: defect.component,
                                  title: defect.title,
                                  description: defect.description,
                                  recommendation: defect.recommendation,
                                }}
                                notesLibrary={notesLibrary}
                                onFillFields={(parsed) => handleSmartPasteFillDefect(defect, parsed)}
                                canUndo={smartPasteUndo?.defectId === defect.id}
                                onUndo={() => handleUndoSmartPasteDefect(defect.id)}
                                onToast={onToast}
                              />
                            )}

                            {/* Two-Column Layout on >=1280px (RTL: First Child = Right 40%, Second Child = Left 60%) */}
                            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                              {/* RIGHT COLUMN (40%): Fixed 220px Main Photo + Thumbnails Row + Single-Row Action Buttons */}
                              <div className="xl:col-span-5 space-y-2">
                                {primaryPhoto ? (
                                  <>
                                    <div
                                      draggable={defects.length > 1}
                                      onDragStart={(e) => {
                                        e.dataTransfer.effectAllowed = 'move';
                                        e.dataTransfer.setData('text/plain', primaryPhoto.id);
                                        setDragPhoto({ sourceId: defect.id, photoId: primaryPhoto.id });
                                      }}
                                      onDragEnd={() => {
                                        setDragPhoto(null);
                                        setPhotoDropTargetId(null);
                                      }}
                                      className="relative h-[220px] w-full rounded-xl overflow-hidden border border-[#E2E8F0] bg-[#F1F3F5] flex items-center justify-center"
                                    >
                                      <AnnotatedImage
                                        photoUrl={primaryPhoto.url}
                                        photoId={primaryPhoto.id}
                                        annotations={defect.annotations}
                                        alt={defect.title}
                                        fit="contain"
                                        workspaceId={workspace.id}
                                        reportId={report.id}
                                        onClick={() => openDefectLightbox(defect, 0)}
                                        className="w-full h-full [&_img]:max-h-full [&_img]:w-full [&_img]:h-full cursor-zoom-in"
                                      />
                                      <span className="pointer-events-none absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px] font-mono">
                                        {defectPhotos.length} صورة
                                      </span>
                                    </div>

                                    {defectPhotos.length > 1 && (
                                      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                                        {defectPhotos.map((ph, pIdx) => (
                                          <div
                                            key={ph.id}
                                            draggable={defects.length > 1}
                                            onDragStart={(e) => {
                                              e.dataTransfer.effectAllowed = 'move';
                                              e.dataTransfer.setData('text/plain', ph.id);
                                              setDragPhoto({ sourceId: defect.id, photoId: ph.id });
                                            }}
                                            onDragEnd={() => {
                                              setDragPhoto(null);
                                              setPhotoDropTargetId(null);
                                            }}
                                            className={`relative w-14 h-12 rounded-lg overflow-hidden border shrink-0 group ${
                                              pIdx === 0
                                                ? 'border-[#0F5C4D] ring-1 ring-[#0F5C4D]'
                                                : 'border-[#E2E8F0]'
                                            }`}
                                          >
                                            <AnnotatedImage
                                              photoUrl={ph.url}
                                              photoId={ph.id}
                                              annotations={pIdx === 0 ? defect.annotations : undefined}
                                              alt={`صورة ${pIdx + 1}`}
                                              workspaceId={workspace.id}
                                              reportId={report.id}
                                              onClick={() => openDefectLightbox(defect, pIdx)}
                                              className="w-full h-full cursor-zoom-in"
                                            />
                                            {pIdx > 0 && (
                                              <button
                                                type="button"
                                                onClick={() => handleSetPrimaryDefectPhoto(defect, ph.id)}
                                                className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded-full bg-black/75 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                                                title="تعيين كصورة رئيسية"
                                              >
                                                <Star className="w-2.5 h-2.5" />
                                              </button>
                                            )}
                                            {defects.length > 1 && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setMovePhotoModal({ sourceDefect: defect, photo: ph, search: '' })
                                                }
                                                className="absolute bottom-0.5 left-0.5 w-4 h-4 rounded-full bg-black/75 text-white opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                                                title="نقل هذه الصورة إلى ملاحظة أخرى"
                                              >
                                                <ArrowLeftRight className="w-2.5 h-2.5" />
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() => handleRemoveDefectPhoto(defect, ph.id)}
                                              className="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-black/75 text-white text-[10px] opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                                              title="حذف الصورة"
                                            >
                                              ×
                                            </button>
                                          </div>
                                        ))}
                                      </div>
                                    )}

                                    {/* Single-Row Compact Photo Controls: تدوير، نقل، تأشير، إضافة صور */}
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <button
                                        type="button"
                                        disabled={rotatingPhotoKey !== null}
                                        onClick={() => handleRotateDefectPhoto(defect, primaryPhoto)}
                                        className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[#CBD5E1] bg-white hover:border-[#0F5C4D] text-[#334155] text-[11px] font-medium disabled:opacity-50"
                                        title="تدوير الصورة 90 درجة"
                                      >
                                        {rotatingPhotoKey === `${defect.id}:${primaryPhoto.id}` ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <RotateCw className="w-3 h-3" />
                                        )}
                                        <span>تدوير</span>
                                      </button>
                                      {defects.length > 1 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setMovePhotoModal({
                                              sourceDefect: defect,
                                              photo: primaryPhoto,
                                              search: '',
                                            })
                                          }
                                          className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[#CBD5E1] bg-white hover:border-[#0F5C4D] text-[#334155] text-[11px] font-medium"
                                          title="نقل الصورة إلى ملاحظة أخرى"
                                        >
                                          <ArrowLeftRight className="w-3 h-3" />
                                          <span>نقل</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setMarkupDefectId(defect.id)}
                                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0F172A] text-white text-[11px] font-medium hover:bg-[#1E293B]"
                                      >
                                        <PenTool className="w-3 h-3" />
                                        <span>تأشير ({defect.annotations?.length || 0})</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => defectPhotoInputRef.current?.click()}
                                        className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[#0F5C4D]/40 bg-[#F0FDF4] text-[#0F5C4D] hover:bg-[#DCFCE7] text-[11px] font-medium"
                                      >
                                        <Plus className="w-3 h-3" />
                                        <span>إضافة صور</span>
                                      </button>
                                    </div>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => defectPhotoInputRef.current?.click()}
                                    className="w-full h-[220px] rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8F9FA] hover:border-[#0F5C4D] flex flex-col items-center justify-center gap-2 text-[#64748B] transition-colors"
                                  >
                                    <Upload className="w-6 h-6" />
                                    <span className="text-xs font-medium text-[#0F172A]">رفع صورة أو عدة صور للملاحظة</span>
                                    <span className="text-[11px]">حتى {MAX_DEFECT_PHOTOS} صورة</span>
                                  </button>
                                )}

                                <input
                                  ref={defectPhotoInputRef}
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  onChange={(e) => {
                                    const files = Array.from(e.target.files || []);
                                    if (files.length > 0) handleUploadDefectPhotos(defect, files, 'before');
                                    e.target.value = '';
                                  }}
                                  className="hidden"
                                />

                                {/* Follow-up After Photo Box — ONLY if report is a follow-up visit */}
                                {isFollowUpReport && (
                                  <div className="pt-2 border-t border-[#E2E8F0] space-y-1.5">
                                    <div className="flex items-center justify-between text-[11px]">
                                      <span className="font-semibold text-[#0F172A]">صورة المتابعة (بعد الإصلاح)</span>
                                      <button
                                        type="button"
                                        onClick={() => defectAfterInputRef.current?.click()}
                                        className="text-[#0F5C4D] font-medium hover:underline"
                                      >
                                        {defect.afterPhotoUrl || defect.afterPhotoId ? 'استبدال' : '+ إرفاق'}
                                      </button>
                                    </div>
                                    {(defect.afterPhotoUrl || defect.afterPhotoId) && (
                                      <div className="flex items-center gap-2">
                                        <AnnotatedImage
                                          photoUrl={defect.afterPhotoUrl}
                                          photoId={defect.afterPhotoId}
                                          alt="بعد الإصلاح"
                                          workspaceId={workspace.id}
                                          reportId={report.id}
                                          onClick={() => openDefectLightbox(defect, defectPhotos.length)}
                                          className="w-24 h-16 rounded-lg border border-[#16A34A]/40 cursor-zoom-in shrink-0"
                                        />
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleUpdateDefect(defect.id, {
                                              afterPhotoId: '',
                                              afterPhotoUrl: '',
                                              afterPhotoStoragePath: '',
                                              afterPhotoSyncState: 'synced',
                                            })
                                          }
                                          className="text-[11px] text-[#DC2626] hover:underline"
                                        >
                                          حذف صورة المتابعة
                                        </button>
                                      </div>
                                    )}
                                    <input
                                      ref={defectAfterInputRef}
                                      type="file"
                                      accept="image/*"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0];
                                        if (f) handleUploadDefectPhotos(defect, [f], 'after');
                                        e.target.value = '';
                                      }}
                                      className="hidden"
                                    />
                                  </div>
                                )}
                              </div>

                              {/* LEFT COLUMN (60%): 4 Compact Rows */}
                              <div className="xl:col-span-7 space-y-2.5">
                                {/* Row 1: Floor, Room, Component, Section */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                  <div>
                                    <label className="block text-[10.5px] font-medium text-[#64748B] mb-0.5">الدور</label>
                                    <select
                                      value={defect.floor}
                                      onChange={(e) => {
                                        const fl = e.target.value;
                                        if (isFloorSingleSpace(fl)) {
                                          handleUpdateDefect(defect.id, {
                                            floor: fl,
                                            room: fl,
                                            component: '',
                                          });
                                        } else {
                                          handleUpdateDefect(defect.id, {
                                            floor: fl,
                                            room: '',
                                            component: '',
                                          });
                                        }
                                      }}
                                      className="w-full px-2 py-1.5 rounded-lg border border-[#CBD5E1] text-xs bg-white focus:outline-none focus:border-[#0F5C4D]"
                                    >
                                      {floorRoomTree.map((g) => (
                                        <option key={g.floor} value={g.floor}>{g.floor}</option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="block text-[10.5px] font-medium text-[#64748B] mb-0.5">الغرفة</label>
                                    {isFloorSingleSpace(defect.floor) ? (
                                      <div className="w-full px-2 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8F9FA] text-xs text-[#64748B] truncate">
                                        {defect.floor}
                                      </div>
                                    ) : (
                                      <select
                                        value={defect.room}
                                        onChange={(e) =>
                                          handleUpdateDefect(defect.id, {
                                            room: e.target.value,
                                            component: '',
                                          })
                                        }
                                        className="w-full px-2 py-1.5 rounded-lg border border-[#CBD5E1] text-xs bg-white focus:outline-none focus:border-[#0F5C4D]"
                                      >
                                        <option value="">— اختر —</option>
                                        {(() => {
                                          const floorRooms =
                                            floorRoomTree.find((g) => g.floor === defect.floor)?.rooms || [];
                                          const list =
                                            defect.room && !floorRooms.includes(defect.room)
                                              ? [defect.room, ...floorRooms]
                                              : floorRooms;
                                          return list.map((rm) => (
                                            <option key={rm} value={rm}>{rm}</option>
                                          ));
                                        })()}
                                      </select>
                                    )}
                                  </div>
                                  <div>
                                    <label className="block text-[10.5px] font-medium text-[#64748B] mb-0.5">العنصر</label>
                                    <select
                                      value={currentComp}
                                      onChange={(e) => handleUpdateDefect(defect.id, { component: e.target.value })}
                                      className={`w-full px-2 py-1.5 rounded-lg border text-xs focus:outline-none focus:border-[#0F5C4D] ${litInputCls('component')}`}
                                    >
                                      <option value="">— اختر —</option>
                                      {isCustomComp && <option value={currentComp}>{currentComp}</option>}
                                      {showAllSpaces ? (
                                        getPickerSpaceGroups(notesLibrary, defectRoomSpace, true).map((g) => (
                                          <optgroup key={g.type} label={g.type}>
                                            {g.components.map((c) => (
                                              <option key={c} value={c}>{c}</option>
                                            ))}
                                          </optgroup>
                                        ))
                                      ) : (
                                      <optgroup label={`عناصر ${defectRoomSpace}`}>
                                        {roomComps.map((c) => (
                                          <option key={c} value={c}>{c}</option>
                                        ))}
                                      </optgroup>
                                      )}
                                      {!showAllSpaces && otherComps.length > 0 && (
                                        <optgroup label="بقية عناصر القاموس">
                                          {otherComps.map((c) => (
                                            <option key={c} value={c}>{c}</option>
                                          ))}
                                        </optgroup>
                                      )}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="block text-[10.5px] font-medium text-[#64748B] mb-0.5">القسم</label>
                                    <select
                                      value={sec}
                                      onChange={(e) => {
                                        const nextSec = e.target.value as SectionName;
                                        handleUpdateDefect(defect.id, { section: nextSec, category: nextSec });
                                      }}
                                      className={`w-full px-2 py-1.5 rounded-lg border text-xs focus:outline-none focus:border-[#0F5C4D] ${litInputCls('section')}`}
                                    >
                                      {SECTIONS.map((s) => (
                                        <option key={s} value={s}>{s}</option>
                                      ))}
                                    </select>
                                  </div>
                                </div>

                                {/* Row 2: Action Type, Finding Type, Follow-up Status */}
                                <div className="flex flex-wrap items-center gap-2">
                                  <div
                                    className={`flex items-center gap-0.5 p-0.5 rounded-lg transition-all duration-500 ${
                                      isFieldLit('actionType')
                                        ? 'bg-[#ECFDF5] ring-2 ring-[#0F5C4D]/45'
                                        : 'bg-[#F1F4F6]'
                                    }`}
                                  >
                                    {ACTION_TYPES.map((actOpt) => {
                                      const active = act === actOpt;
                                      return (
                                        <button
                                          key={actOpt}
                                          type="button"
                                          onClick={() =>
                                            handleUpdateDefect(defect.id, {
                                              actionType: actOpt,
                                              severity: actionTypeToLegacySeverity(actOpt),
                                            })
                                          }
                                          className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                                            active
                                              ? `bg-white ${ACTION_TYPE_META[actOpt].textClass} shadow-xs`
                                              : 'text-[#64748B] hover:text-[#0F172A]'
                                          }`}
                                        >
                                          {ACTION_TYPE_META[actOpt].label}
                                        </button>
                                      );
                                    })}
                                  </div>

                                  <div
                                    className={`flex items-center gap-0.5 p-0.5 rounded-lg transition-all duration-500 ${
                                      isFieldLit('findingType')
                                        ? 'bg-[#ECFDF5] ring-2 ring-[#0F5C4D]/45'
                                        : 'bg-[#F1F4F6]'
                                    }`}
                                  >
                                    {FINDING_TYPES.map((ft) => {
                                      const active = findType === ft;
                                      return (
                                        <button
                                          key={ft}
                                          type="button"
                                          onClick={() => handleUpdateDefect(defect.id, { findingType: ft })}
                                          className={`px-2 py-1 rounded-md text-xs font-medium transition-colors ${
                                            active
                                              ? 'bg-white text-[#0F172A] shadow-xs'
                                              : 'text-[#64748B] hover:text-[#0F172A]'
                                          }`}
                                        >
                                          {ft}
                                        </button>
                                      );
                                    })}
                                  </div>

                                  <select
                                    value={defect.resolutionStatus}
                                    onChange={(e) =>
                                      handleUpdateDefect(defect.id, {
                                        resolutionStatus: e.target.value as ResolutionStatus,
                                      })
                                    }
                                    className="px-2.5 py-1 rounded-lg border border-[#CBD5E1] bg-white text-xs font-medium focus:outline-none focus:border-[#0F5C4D] mr-auto"
                                  >
                                    {(['open', 'partial', 'resolved', 'rejected'] as ResolutionStatus[]).map((st) => (
                                      <option key={st} value={st}>
                                        المتابعة: {RESOLUTION_META[st].label}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                {/* Row 3: Title & Reference */}
                                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                                  <div className="sm:col-span-3">
                                    <label className="block text-[10.5px] font-medium text-[#64748B] mb-0.5">العنوان</label>
                                    <input
                                      type="text"
                                      value={defect.title}
                                      onChange={(e) => handleUpdateDefect(defect.id, { title: e.target.value })}
                                      className={`w-full px-3 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none focus:border-[#0F5C4D] ${litInputCls('title')}`}
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[10.5px] font-medium text-[#64748B] mb-0.5">المرجع</label>
                                    <input
                                      type="text"
                                      dir="ltr"
                                      value={defect.sbcCode || ''}
                                      onChange={(e) => handleUpdateDefect(defect.id, { sbcCode: e.target.value })}
                                      placeholder="SBC 1101"
                                      className={`w-full px-2.5 py-1.5 rounded-lg border text-xs font-mono text-left focus:outline-none focus:border-[#0F5C4D] ${litInputCls('sbcCode')}`}
                                    />
                                  </div>
                                </div>

                                {/* Row 4: Description & Recommendation Side-by-Side (Auto-Grow up to 6 lines) */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <div>
                                    <label className="block text-[10.5px] font-medium text-[#64748B] mb-0.5">الوصف</label>
                                    <AutoGrowTextarea
                                      value={defect.description || ''}
                                      onChange={(val) => handleUpdateDefect(defect.id, { description: val })}
                                      placeholder="صف الحالة المرصودة بدقة هندسية..."
                                      maxLines={6}
                                      className={`w-full px-3 py-1.5 rounded-lg border text-xs leading-[19px] resize-none focus:outline-none focus:border-[#0F5C4D] ${litInputCls('description')}`}
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[10.5px] font-medium text-[#64748B] mb-0.5">التوصية</label>
                                    <AutoGrowTextarea
                                      value={defect.recommendation || ''}
                                      onChange={(val) => handleUpdateDefect(defect.id, { recommendation: val })}
                                      placeholder="إجراءات الإصلاح الموصى بها..."
                                      maxLines={6}
                                      className={`w-full px-3 py-1.5 rounded-lg border text-xs leading-[19px] resize-none focus:outline-none focus:border-[#0F5C4D] ${litInputCls('recommendation')}`}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* Expanded Card Footer: Approve + Advance (Visible without Scrolling) */}
                            <div className="pt-2.5 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openAndScrollDefect(null)}
                                  className="px-3 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-medium text-[#475569] hover:bg-[#F1F4F6]"
                                >
                                  طيّ البطاقة
                                </button>
                                <span className="hidden sm:inline text-[10.5px] text-[#94A3B8] font-mono">
                                  Ctrl+Enter للاعتماد والانتقال
                                </span>
                              </div>

                              <div className="flex items-center gap-2">
                                {isApproved && (
                                  <button
                                    type="button"
                                    onClick={() => handleApproveDefect(defect.id, false, false)}
                                    className="px-3 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
                                  >
                                    إلغاء الاعتماد
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleApproveDefect(defect.id, true, true)}
                                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold hover:bg-[#0B463B] transition-colors"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{isApproved ? 'معتمدة — التالي' : 'اعتماد الملاحظة ✓'}</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
          </div>
        </main>
      </div>

      {/* Non-Destructive Vector Photo Markup Modal */}
      {markupDefect && (
        <PhotoMarkupModal
          defect={markupDefect}
          workspaceId={workspace.id}
          reportId={report.id}
          onSaveAnnotations={(annotations: PhotoAnnotation[]) => {
            handleUpdateDefect(markupDefect.id, { annotations });
            onToast('تم حفظ التأشيرات الهندسية على الصورة');
          }}
          onClose={() => setMarkupDefectId(null)}
        />
      )}

      {/* Merge Defects Sequential Preview & Approval Modal */}
      {mergePreviewItems && mergePreviewItems.length >= 2 && (
        <MergeDefectsModal
          items={mergePreviewItems}
          workspaceId={workspace.id}
          reportId={report.id}
          onZoomPhoto={(photos, initialIndex) =>
            setLightboxState({ photos, initialIndex })
          }
          onConfirmMerge={async (payload) => {
            await handleMergeDefects(mergePreviewItems, payload);
          }}
          onCancel={() => setMergePreviewItems(null)}
        />
      )}

      {/* Full-Screen Photo Lightbox Modal */}
      {lightboxState && (
        <PhotoLightboxModal
          photos={lightboxState.photos}
          initialIndex={lightboxState.initialIndex}
          workspaceId={workspace.id}
          reportId={report.id}
          onClose={() => setLightboxState(null)}
        />
      )}

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteConfirmIds && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setBulkDeleteConfirmIds(null)}
        >
          <div
            className="w-full max-w-sm bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] border border-[#DC2626]/30 flex items-center justify-center text-[#DC2626] shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-display font-bold text-[#0F172A]">
                  تأكيد حذف {bulkDeleteConfirmIds.length} ملاحظات
                </h3>
                <p className="text-xs text-[#64748B] mt-1">
                  سيتم حذف الملاحظات المحددة من التقرير، ويمكنك التراجع فوراً واستعادتها بعد الحذف.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBulkDeleteConfirmIds(null)}
                className="px-4 py-2 rounded-xl border border-[#CBD5E1] text-xs font-semibold text-[#334155]"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => handleConfirmDeleteDefects(bulkDeleteConfirmIds)}
                className="px-4 py-2 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-semibold"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move Photo To Another Defect Picker Modal */}
      {movePhotoModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setMovePhotoModal(null)}
        >
          <div
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4 shadow-xl max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-display font-bold text-[#0F172A]">نقل الصورة إلى ملاحظة أخرى</h3>
              <button
                type="button"
                onClick={() => setMovePhotoModal(null)}
                className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#F1F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-3 p-2 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
              <div className="w-16 h-14 rounded-lg overflow-hidden border border-[#E2E8F0] shrink-0">
                <AnnotatedImage
                  photoUrl={movePhotoModal.photo.url}
                  photoId={movePhotoModal.photo.id}
                  alt="الصورة المراد نقلها"
                  workspaceId={workspace.id}
                  reportId={report.id}
                  className="w-full h-full"
                />
              </div>
              <div className="min-w-0 text-[11px] text-[#64748B]">
                <div className="text-xs font-semibold text-[#0F172A] truncate">
                  من: {movePhotoModal.sourceDefect.title || 'ملاحظة بدون عنوان'}
                </div>
                <div>اختر الملاحظة التي تنتقل إليها. تقدر أيضاً تسحب الصورة مباشرة إلى أي ملاحظة في القائمة.</div>
              </div>
            </div>
            <input
              type="text"
              autoFocus
              value={movePhotoModal.search}
              onChange={(e) => setMovePhotoModal({ ...movePhotoModal, search: e.target.value })}
              placeholder="ابحث بالرقم أو العنوان أو الغرفة أو العنصر..."
              className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs focus:outline-none focus:border-[#0F5C4D]"
            />
            <div className="flex-1 overflow-y-auto divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl">
              {(() => {
                const src = movePhotoModal.sourceDefect;
                const q = movePhotoModal.search.trim().toLowerCase().replace(/^#/, '');
                // Same numbers as the cards in the list on screen (#3, #4…)
                const shownNum = new Map(visibleDefects.map((d, i) => [d.id, i + 1]));
                const numbered = defects.map((d) => ({ d, num: shownNum.get(d.id) || 0 }));
                const matches = numbered.filter(({ d, num }) => {
                  if (d.id === src.id) return false;
                  if (!q) return true;
                  return (
                    (num > 0 && String(num) === q) ||
                    (d.title || '').toLowerCase().includes(q) ||
                    (d.floor || '').toLowerCase().includes(q) ||
                    (d.room || '').toLowerCase().includes(q) ||
                    (d.component || '').toLowerCase().includes(q)
                  );
                });
                const sameRoom = matches.filter(({ d }) => d.floor === src.floor && d.room === src.room);
                const others = matches.filter(({ d }) => !(d.floor === src.floor && d.room === src.room));
                const renderRow = ({ d: target, num }: { d: DefectItem; num: number }) => {
                  const targetPhotos = getDefectPhotos(target);
                  const targetCount = targetPhotos.length;
                  const thumb = targetPhotos[0];
                  return (
                    <button
                      key={target.id}
                      type="button"
                      disabled={targetCount >= MAX_DEFECT_PHOTOS}
                      onClick={() => handleMovePhotoToDefect(src, movePhotoModal.photo, target)}
                      className="w-full text-right px-3 py-2 hover:bg-[#F8F9FA] disabled:opacity-40 flex items-center gap-2.5"
                    >
                      <span className="text-[11px] font-mono text-[#64748B] w-7 shrink-0">{num > 0 ? `#${num}` : ''}</span>
                      <div className="w-10 h-9 rounded-md overflow-hidden border border-[#E2E8F0] bg-[#F1F4F6] shrink-0">
                        {thumb && (
                          <AnnotatedImage
                            photoUrl={thumb.url}
                            photoId={thumb.id}
                            alt=""
                            workspaceId={workspace.id}
                            reportId={report.id}
                            className="w-full h-full"
                          />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#0F172A] truncate">
                          {target.title || 'ملاحظة بدون عنوان'}
                        </div>
                        <div className="text-[11px] text-[#64748B] truncate">
                          {formatLocationLabel(target.floor, target.room)}
                          {target.component ? ` · ${target.component}` : ''}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-[#0F5C4D] shrink-0">
                        {targetCount} صورة
                      </span>
                    </button>
                  );
                };
                return (
                  <>
                    {sameRoom.length > 0 && (
                      <div className="px-3 py-1.5 text-[11px] font-bold text-[#0F5C4D] bg-[#F0FDF4]">
                        نفس المكان ({sameRoom.length})
                      </div>
                    )}
                    {sameRoom.map(renderRow)}
                    {sameRoom.length > 0 && others.length > 0 && (
                      <div className="px-3 py-1.5 text-[11px] font-bold text-[#475569] bg-[#F8F9FA]">
                        باقي الملاحظات ({others.length})
                      </div>
                    )}
                    {others.map(renderRow)}
                    {matches.length === 0 && (
                      <div className="px-3 py-4 text-center text-[11px] text-[#64748B]">لا توجد ملاحظة مطابقة</div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Desktop Library Picker Modal (Fast 3-Click Fill or New Defect from Library) */}
      {libraryModalState && (
        <DesktopLibraryPickerModal
          mode={libraryModalState.mode}
          floorRoomTree={floorRoomTree}
          initialFloor={
            libraryModalState.mode === 'fill-card'
              ? libraryModalState.defect.floor
              : contextFloor
          }
          initialRoom={
            libraryModalState.mode === 'fill-card'
              ? libraryModalState.defect.room
              : contextRoom
          }
          roomSpaceTypes={report.roomSpaceTypes}
          showAllSpaces={showAllSpaces}
          notesLibrary={notesLibrary}
          targetDefect={libraryModalState.mode === 'fill-card' ? libraryModalState.defect : null}
          onApply={handleApplyLibrarySelection}
          onClose={() => setLibraryModalState(null)}
        />
      )}

      {/* Copy-Paste AI Fill Modal (Desktop Only, Zero API Cost) */}
      {aiModalState && (
        <AiCopyPasteModal
          allDefects={defects}
          selectedDefectIds={selectedForAiIds}
          initialScope={aiModalState.scope}
          singleDefect={aiModalState.singleDefect || null}
          notesLibrary={notesLibrary}
          onApplyProposals={handleApplyAiProposals}
          canUndo={Boolean(aiUndoSnapshot && aiUndoSnapshot.length > 0)}
          onUndoLastApply={handleUndoAiApply}
          onClose={() => setAiModalState(null)}
          onToast={onToast}
        />
      )}

      {/* Property-Type Template Switch Confirmation Dialog (Protects Spaces with Existing Defects) */}
      {pendingPropertyTypeSwitch && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          onClick={() => setPendingPropertyTypeSwitch(null)}
        >
          <div
            className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 flex items-center justify-center text-[#D97706] shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-display font-bold text-[#0F172A]">
                  تأكيد تبديل نوع العقار إلى «{pendingPropertyTypeSwitch.nextType}»
                </h3>
                <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                  يوجد{' '}
                  <strong className="font-mono text-[#0F172A]">
                    {pendingPropertyTypeSwitch.conflictingCount}
                  </strong>{' '}
                  ملاحظة مسجلة في فراغات خارج قالب «{pendingPropertyTypeSwitch.nextType}»:
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] text-xs text-[#334155] space-y-1 max-h-32 overflow-y-auto">
              {pendingPropertyTypeSwitch.conflictingSpaces.map((sp) => (
                <div key={sp}>• {sp}</div>
              ))}
            </div>

            <p className="text-xs text-[#0F5C4D] font-medium">
              لن يُحذف أي فراغ يحتوي على ملاحظات أو صور — ستُبدّل الفراغات الفارغة فقط إلى قالب النوع الجديد.
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingPropertyTypeSwitch(null)}
                className="px-4 py-2 rounded-xl border border-[#CBD5E1] bg-white text-xs font-semibold text-[#334155]"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={async () => {
                  const nextType = pendingPropertyTypeSwitch.nextType;
                  setPendingPropertyTypeSwitch(null);
                  await applyPropertyTypeChange(nextType);
                }}
                className="px-4 py-2 rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-semibold"
              >
                تأكيد التبديل مع حفظ الملاحظات
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Real A4 PDF Preview & Direct Export Modal (Post-Issuance Only — Initial OR Follow-Up) */}
      {showPdfPreview && report.creditConsumed && report.verifyCode && (
        <ReportPdfPreviewModal
          meta={normalizedReportMeta}
          defects={defects}
          photoContext={{
            workspaceId: workspace.id,
            reportId: report.id,
            publicVerifyCode: report.verifyCode,
          }}
          initialGrouping={groupingMode}
          followUpVisit={followUpPdfVisit || undefined}
          autoDownloadOnReady={pdfAutoDownload}
          onClose={() => {
            setShowPdfPreview(false);
            setPdfAutoDownload(false);
            setFollowUpPdfVisit(null);
          }}
          onToast={onToast}
        />
      )}

      {/* Batch Folder / Multi-Photo Guided Tagging Modal (Minimizable to inspect project notes) */}
      {showBatchPhotoTagger && (
        <BatchPhotoTaggerModal
          workspace={workspace}
          report={report}
          defects={defects}
          notesLibrary={notesLibrary}
          customPhrasebook={customPhrasebook}
          initialFloor={selectedFloor}
          initialRoom={selectedRoom !== 'ALL' ? selectedRoom : undefined}
          onClose={() => setShowBatchPhotoTagger(false)}
          onToast={onToast}
        />
      )}
    </div>
  );
};
