import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Cloud,
  CloudOff,
  ListChecks,
  Loader2,
  Moon,
  Plus,
  RotateCcw,
  Sun,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  DefectItem,
  DefectPhoto,
  FollowUpDefectRecord,
  FollowUpItemStatus,
  FollowUpVisit,
  InspectionReport,
  Workspace,
} from '../../types/mudawwin';
import { DEFAULT_FLOOR_ROOMS, getFollowUpStatusLabel } from '../../data/sbcCatalog';
import {
  ACTION_TYPE_META,
  getDefectActionType,
  getDefectFindingType,
} from '../../data/notesLibraryV5';
import {
  getDefectPhotos,
  makeId,
  updateDefectItem,
  updateReportFields,
} from '../../lib/mudawwinService';
import { saveAndUploadPhoto } from '../../lib/photoVault';
import { AnnotatedImage } from '../AnnotatedImage';
import { LightboxPhotoItem, PhotoLightboxModal } from '../PhotoLightboxModal';

interface FieldRevisitViewProps {
  workspace: Workspace;
  report: InspectionReport;
  shutterSoundEnabled: boolean;
  isOnline: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onBack: () => void;
  onToast: (msg: string) => void;
}

type SortOrderMode = 'capture' | 'room';
type RevisitStage = 'start' | 'review';

const MAX_FOLLOWUP_VISITS = 3;

export const NOT_DONE_REASONS = [
  'لم يبدأ المقاول',
  'بانتظار مواد',
  'بانتظار فني مختص',
  'تم جزئياً',
  'تعذّر الوصول',
  'سبب آخر',
] as const;

const CANONICAL_FLOOR_ORDER = DEFAULT_FLOOR_ROOMS.map((g) => g.floor);

function floorRank(floor: string): number {
  const idx = CANONICAL_FLOOR_ORDER.indexOf(floor);
  return idx >= 0 ? idx : 100;
}

function getRecordAfterPhotos(rec?: FollowUpDefectRecord): DefectPhoto[] {
  if (!rec) return [];
  if (Array.isArray(rec.afterPhotos) && rec.afterPhotos.length > 0) {
    return rec.afterPhotos;
  }
  if (rec.afterPhotoId || rec.afterPhotoUrl) {
    return [
      {
        id: rec.afterPhotoId || 'after',
        url: rec.afterPhotoUrl || `local://${rec.afterPhotoId}`,
        storagePath: rec.afterPhotoStoragePath,
        syncState: rec.afterPhotoSyncState || 'synced',
      },
    ];
  }
  return [];
}

function playRevisitShutter(enabled: boolean) {
  if (!enabled) return;
  try {
    const audio = new Audio('/sounds/shutter.wav');
    audio.volume = 0.7;
    audio.play().catch(() => {});
  } catch {
    // ignore audio failure
  }
}

export const FieldRevisitView: React.FC<FieldRevisitViewProps> = ({
  workspace,
  report,
  shutterSoundEnabled,
  isOnline,
  darkMode,
  onToggleDarkMode,
  onBack,
  onToast,
}) => {
  const [defects, setDefects] = useState<DefectItem[]>([]);
  const [loadingDefects, setLoadingDefects] = useState(true);

  const [visits, setVisits] = useState<FollowUpVisit[]>(() =>
    Array.isArray(report.followUpVisits) ? report.followUpVisits : []
  );
  const [selectedVisitId, setSelectedVisitId] = useState<string>(() => {
    const arr = Array.isArray(report.followUpVisits) ? report.followUpVisits : [];
    return arr[arr.length - 1]?.id || '';
  });

  const [stage, setStage] = useState<RevisitStage>('start');
  const [sortOrder, setSortOrder] = useState<SortOrderMode>('capture');
  const [includePreviouslyDone, setIncludePreviouslyDone] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);

  // Overlays during review
  const [showCameraForDone, setShowCameraForDone] = useState(false);
  const [pendingAfterPhotos, setPendingAfterPhotos] = useState<DefectPhoto[]>([]);
  const [capturingPhoto, setCapturingPhoto] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [showNotDoneSheet, setShowNotDoneSheet] = useState(false);
  const [showOtherReasonInput, setShowOtherReasonInput] = useState(false);
  const [customReasonText, setCustomReasonText] = useState('');
  const [notDonePhotos, setNotDonePhotos] = useState<DefectPhoto[]>([]);
  const [uploadingNotDonePhoto, setUploadingNotDonePhoto] = useState(false);

  const [showJumpList, setShowJumpList] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    photos: LightboxPhotoItem[];
    initialIndex: number;
  } | null>(null);
  const [savingVisit, setSavingVisit] = useState(false);

  // Swipe gesture state
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [swipeDeltaX, setSwipeDeltaX] = useState(0);

  // Live camera refs for "تم · صوّر"
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackFileInputRef = useRef<HTMLInputElement | null>(null);
  const notDoneFileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync visits when report prop updates from Firestore
  useEffect(() => {
    const remote = Array.isArray(report.followUpVisits) ? report.followUpVisits : [];
    setVisits(remote);
    setSelectedVisitId((prev) => {
      if (prev && remote.some((v) => v.id === prev)) return prev;
      return remote[remote.length - 1]?.id || '';
    });
  }, [report.followUpVisits]);

  // Live subscribe to report defects (works offline via Firestore persistentLocalCache)
  useEffect(() => {
    const path = `workspaces/${workspace.id}/reports/${report.id}/defects`;
    const q = query(collection(db, path), orderBy('orderIndex', 'asc'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setDefects(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DefectItem, 'id'>) })));
        setLoadingDefects(false);
      },
      (err) => {
        setLoadingDefects(false);
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );
    return unsub;
  }, [workspace.id, report.id]);

  const activeVisit = useMemo(
    () => visits.find((v) => v.id === selectedVisitId) || visits[visits.length - 1] || null,
    [visits, selectedVisitId]
  );

  // Determine defects that were already marked 'done' in an earlier follow-up visit
  const previouslyDoneIds = useMemo(() => {
    const doneSet = new Set<string>();
    if (!activeVisit) return doneSet;
    for (const v of visits) {
      if (v.visitNumber < activeVisit.visitNumber) {
        for (const [defId, rec] of Object.entries(v.records || {})) {
          if (rec?.status === 'done') doneSet.add(defId);
        }
      }
    }
    return doneSet;
  }, [visits, activeVisit]);

  // Map defect ID -> stable 1-based display number (matches capture order)
  const defectNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    defects.forEach((d, i) => map.set(d.id, i + 1));
    return map;
  }, [defects]);

  // Filtered + ordered defects queue for this revisit session
  const orderedQueue = useMemo(() => {
    const base = includePreviouslyDone
      ? [...defects]
      : defects.filter((d) => !previouslyDoneIds.has(d.id));

    if (sortOrder === 'capture') {
      return base.sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0));
    }

    return base.sort((a, b) => {
      const fa = floorRank(a.floor || '');
      const fb = floorRank(b.floor || '');
      if (fa !== fb) return fa - fb;
      if ((a.floor || '') !== (b.floor || '')) return (a.floor || '').localeCompare(b.floor || '', 'ar');
      if ((a.room || '') !== (b.room || '')) return (a.room || '').localeCompare(b.room || '', 'ar');
      return (a.orderIndex ?? 0) - (b.orderIndex ?? 0);
    });
  }, [defects, includePreviouslyDone, previouslyDoneIds, sortOrder]);

  // Live counters for the active queue
  const stats = useMemo(() => {
    const total = orderedQueue.length;
    let done = 0;
    let notDone = 0;
    let remaining = 0;
    for (const d of orderedQueue) {
      const rec = activeVisit?.records?.[d.id];
      const isReviewed = Boolean(rec?.reviewed || (rec && (rec.updatedAt || rec.reason || rec.status === 'done')));
      if (!isReviewed) {
        remaining += 1;
      } else if (rec?.status === 'done') {
        done += 1;
      } else {
        notDone += 1;
      }
    }
    const percent = total > 0 ? Math.round((done / total) * 100) : 100;
    return { total, done, notDone, remaining, percent };
  }, [orderedQueue, activeVisit]);

  const currentDefect = orderedQueue[currentIndex] || null;
  const isAllFinished = stage === 'review' && orderedQueue.length > 0 && currentIndex >= orderedQueue.length;

  // Keep currentIndex safe when sort order or filter changes
  useEffect(() => {
    if (stage === 'review' && orderedQueue.length > 0 && currentIndex > orderedQueue.length) {
      setCurrentIndex(orderedQueue.length - 1);
    }
  }, [orderedQueue.length, currentIndex, stage]);

  // Persist visits to Firestore (allowed by existing firestore.rules on published reports!) + local backup
  const persistVisits = useCallback(
    async (nextVisits: FollowUpVisit[], latestDate?: string) => {
      setVisits(nextVisits);
      try {
        localStorage.setItem(
          `mudawwin_revisit_backup_${report.id}`,
          JSON.stringify({ visits: nextVisits, updatedAt: Date.now() })
        );
      } catch {
        // ignore storage quota errors
      }
      setSavingVisit(true);
      try {
        await updateReportFields(workspace.id, report.id, {
          followUpVisits: nextVisits,
          ...(latestDate ? { followUpDate: latestDate } : {}),
        });
      } catch (err) {
        if (!navigator.onLine) {
          // Firestore persistentLocalCache queues offline writes seamlessly
        } else {
          onToast(err instanceof Error ? err.message : 'تعذر حفظ بيانات المتابعة');
        }
      } finally {
        setSavingVisit(false);
      }
    },
    [workspace.id, report.id, onToast]
  );

  const handleCreateNewVisit = async (): Promise<FollowUpVisit | null> => {
    if (visits.length >= MAX_FOLLOWUP_VISITS) {
      onToast(`الحد الأقصى هو ${MAX_FOLLOWUP_VISITS} زيارات متابعة لكل فحص`);
      return null;
    }
    const nextNum = (visits.length + 1) as 1 | 2 | 3;
    const prevVisit = visits[visits.length - 1];
    const records: Record<string, FollowUpDefectRecord> = {};

    for (const d of defects) {
      const prevRec = prevVisit?.records?.[d.id];
      if (prevRec && prevRec.status === 'done') {
        // Carry forward already-resolved defects from prior visits
        records[d.id] = {
          ...prevRec,
          reviewed: true,
        };
      } else {
        records[d.id] = {
          status: 'not_done',
          note: '',
          reason: '',
          reviewed: false,
        };
      }
    }

    const today = new Date().toISOString().slice(0, 10);
    const newVisit: FollowUpVisit = {
      id: makeId('fuv'),
      visitNumber: nextNum,
      date: today,
      summaryNote: '',
      records,
      createdAt: new Date().toISOString(),
    };

    const nextVisits = [...visits, newVisit];
    setSelectedVisitId(newVisit.id);
    await persistVisits(nextVisits, today);
    onToast(`تم بدء زيارة المتابعة رقم ${nextNum}`);
    return newVisit;
  };

  const handleStartReview = async () => {
    let targetVisit: FollowUpVisit | null = activeVisit;
    if (!targetVisit) {
      targetVisit = await handleCreateNewVisit();
      if (!targetVisit) return;
    }
    const visitRef = targetVisit;
    // Jump directly to first unreviewed card, or 0 if all reviewed
    const firstUnreviewedIdx = orderedQueue.findIndex((d) => {
      const rec = visitRef.records?.[d.id];
      return !(rec?.reviewed || (rec && (rec.updatedAt || rec.reason || rec.status === 'done')));
    });
    setCurrentIndex(firstUnreviewedIdx >= 0 ? firstUnreviewedIdx : 0);
    setStage('review');
  };

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Start rear camera when "تم · صوّر" camera overlay opens
  useEffect(() => {
    if (!showCameraForDone) {
      stopCameraStream();
      return;
    }
    let cancelled = false;
    setCameraError(null);

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('استخدم زر التصوير البديل لالتقاط صورة بعد الإصلاح.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1600 },
          height: { ideal: 1200 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError('تعذر فتح الكاميرا المباشرة — يمكنك التصوير بزر الكاميرا أدناه أو المتابعة بدون صورة.');
        }
      });

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [showCameraForDone, stopCameraStream]);

  // Capture a 3:4 portrait photo from live stream and upload/cache offline
  const handleCaptureDoneFrame = async () => {
    if (!currentDefect || capturingPhoto) return;
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      fallbackFileInputRef.current?.click();
      return;
    }
    setCapturingPhoto(true);
    playRevisitShutter(shutterSoundEnabled);
    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const targetAspect = 3 / 4;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      if (vw / vh > targetAspect) {
        sw = Math.round(vh * targetAspect);
        sx = Math.round((vw - sw) / 2);
      } else {
        sh = Math.round(vw / targetAspect);
        sy = Math.round((vh - sh) / 2);
      }

      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 1600;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.85)
      );
      if (!blob) throw new Error('تعذر التقاط الصورة');
      const file = new File([blob], `after_${currentDefect.id}_${Date.now()}.jpg`, {
        type: 'image/jpeg',
      });

      const uploaded = await saveAndUploadPhoto(workspace.id, report.id, file, undefined, {
        defectId: currentDefect.id,
        slot: 'after',
      });
      const newPhoto: DefectPhoto = {
        id: uploaded.photoId,
        url: uploaded.downloadUrl,
        storagePath: uploaded.storagePath,
        syncState: uploaded.syncState,
        createdAt: Date.now(),
      };
      setPendingAfterPhotos((prev) => [...prev, newPhoto]);
    } catch {
      onToast('تعذر التقاط الصورة، حاول مرة أخرى');
    } finally {
      setCapturingPhoto(false);
    }
  };

  const handleFallbackPhotoFile = async (
    file: File,
    target: 'done' | 'not_done'
  ) => {
    if (!currentDefect) return;
    if (target === 'done') setCapturingPhoto(true);
    else setUploadingNotDonePhoto(true);
    try {
      const uploaded = await saveAndUploadPhoto(workspace.id, report.id, file, undefined, {
        defectId: currentDefect.id,
        slot: 'after',
      });
      const newPhoto: DefectPhoto = {
        id: uploaded.photoId,
        url: uploaded.downloadUrl,
        storagePath: uploaded.storagePath,
        syncState: uploaded.syncState,
        createdAt: Date.now(),
      };
      if (target === 'done') {
        setPendingAfterPhotos((prev) => [...prev, newPhoto]);
      } else {
        setNotDonePhotos((prev) => [...prev, newPhoto]);
      }
    } catch {
      onToast('تعذر حفظ الصورة');
    } finally {
      if (target === 'done') setCapturingPhoto(false);
      else setUploadingNotDonePhoto(false);
    }
  };

  const saveDefectDecisionAndAdvance = async (
    defect: DefectItem,
    status: FollowUpItemStatus,
    options: { reason?: string; photos?: DefectPhoto[] } = {}
  ) => {
    if (!activeVisit) return;
    const prevRec = activeVisit.records?.[defect.id];
    const photos = options.photos && options.photos.length > 0 ? options.photos : getRecordAfterPhotos(prevRec);
    const primaryAfter = photos[0];

    const updatedRecord: FollowUpDefectRecord = {
      status,
      reason: status === 'done' ? '' : (options.reason || '').trim(),
      note: status === 'done' ? (prevRec?.note || '') : (options.reason || prevRec?.note || '').trim(),
      afterPhotoId: primaryAfter?.id || prevRec?.afterPhotoId || '',
      afterPhotoUrl: primaryAfter?.url || prevRec?.afterPhotoUrl || '',
      afterPhotoStoragePath: primaryAfter?.storagePath || prevRec?.afterPhotoStoragePath || '',
      afterPhotoSyncState: primaryAfter?.syncState || prevRec?.afterPhotoSyncState || 'synced',
      afterPhotos: photos,
      reviewed: true,
      updatedAt: new Date().toISOString(),
    };

    const nextVisits = visits.map((v) =>
      v.id === activeVisit.id
        ? {
            ...v,
            records: {
              ...v.records,
              [defect.id]: updatedRecord,
            },
          }
        : v
    );

    // Advance immediately for fluid field speed while persisting in background
    setShowCameraForDone(false);
    setPendingAfterPhotos([]);
    setShowNotDoneSheet(false);
    setShowOtherReasonInput(false);
    setCustomReasonText('');
    setNotDonePhotos([]);
    setCurrentIndex((idx) => Math.min(orderedQueue.length, idx + 1));

    // Mirror status & primary after photo on defect item (allowed by firestore.rules)
    const resStatus = status === 'done' ? 'resolved' : status === 'partial' ? 'partial' : 'open';
    const defectPatch: Partial<DefectItem> = {
      resolutionStatus: resStatus,
      ...(primaryAfter
        ? {
            afterPhotoId: primaryAfter.id,
            afterPhotoUrl: primaryAfter.url,
            afterPhotoStoragePath: primaryAfter.storagePath || '',
            afterPhotoSyncState: primaryAfter.syncState,
          }
        : {}),
    };

    await persistVisits(nextVisits);
    updateDefectItem(workspace.id, report.id, defect.id, defectPatch).catch(() => {});
  };

  const handleOpenDoneFlow = () => {
    if (!currentDefect) return;
    const existing = getRecordAfterPhotos(activeVisit?.records?.[currentDefect.id]);
    setPendingAfterPhotos(existing);
    setShowCameraForDone(true);
  };

  const handleOpenNotDoneFlow = () => {
    if (!currentDefect) return;
    const rec = activeVisit?.records?.[currentDefect.id];
    setNotDonePhotos(getRecordAfterPhotos(rec));
    setShowOtherReasonInput(false);
    setCustomReasonText(
      rec?.reason && !(NOT_DONE_REASONS as readonly string[]).includes(rec.reason) ? rec.reason : ''
    );
    setShowNotDoneSheet(true);
  };

  const handlePickNotDoneReason = (reason: (typeof NOT_DONE_REASONS)[number]) => {
    if (!currentDefect) return;
    if (reason === 'سبب آخر') {
      setShowOtherReasonInput(true);
      return;
    }
    const status: FollowUpItemStatus = reason === 'تم جزئياً' ? 'partial' : 'not_done';
    saveDefectDecisionAndAdvance(currentDefect, status, {
      reason,
      photos: notDonePhotos,
    });
  };

  const handleSubmitCustomReason = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentDefect) return;
    const text = customReasonText.trim() || 'لم يتم التنفيذ';
    saveDefectDecisionAndAdvance(currentDefect, 'not_done', {
      reason: text,
      photos: notDonePhotos,
    });
  };

  // Switch sort order mid-visit while staying focused on the same defect if possible
  const handleToggleSortOrder = (nextOrder: SortOrderMode) => {
    if (nextOrder === sortOrder) return;
    const currentId = currentDefect?.id;
    setSortOrder(nextOrder);
    if (stage === 'review' && currentId) {
      // Compute next index in newly sorted list
      const base = includePreviouslyDone
        ? [...defects]
        : defects.filter((d) => !previouslyDoneIds.has(d.id));
      const nextSorted =
        nextOrder === 'capture'
          ? base.sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))
          : base.sort((a, b) => {
              const fa = floorRank(a.floor || '');
              const fb = floorRank(b.floor || '');
              if (fa !== fb) return fa - fb;
              if ((a.floor || '') !== (b.floor || '')) return (a.floor || '').localeCompare(b.floor || '', 'ar');
              if ((a.room || '') !== (b.room || '')) return (a.room || '').localeCompare(b.room || '', 'ar');
              return (a.orderIndex ?? 0) - (b.orderIndex ?? 0);
            });
      const newIdx = nextSorted.findIndex((d) => d.id === currentId);
      if (newIdx >= 0) setCurrentIndex(newIdx);
    }
  };

  // Card touch swipe handlers (Right = تم, Left = لم يتم)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (showCameraForDone || showNotDoneSheet || showJumpList) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY };
    setSwipeDeltaX(0);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 12) {
      setSwipeDeltaX(Math.max(-140, Math.min(140, dx)));
    }
  };

  const handleTouchEnd = () => {
    if (!touchStartRef.current) return;
    const dx = swipeDeltaX;
    touchStartRef.current = null;
    setSwipeDeltaX(0);
    if (dx > 75) {
      handleOpenDoneFlow();
    } else if (dx < -75) {
      handleOpenNotDoneFlow();
    }
  };

  const openBeforeLightbox = (defect: DefectItem) => {
    const photos = getDefectPhotos(defect);
    if (photos.length === 0) return;
    setLightboxState({
      photos: photos.map((p, i) => ({
        photoId: p.id,
        photoUrl: p.url,
        annotations: i === 0 ? defect.annotations : undefined,
        alt: `${defect.title} — قبل المعالجة`,
        caption: `${defect.floor} › ${defect.room} — ${defect.title}`,
      })),
      initialIndex: 0,
    });
  };

  // ==================== START SCREEN ====================
  if (stage === 'start') {
    return (
      <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] flex flex-col">
        <header className="sticky top-0 z-30 pt-safe bg-white/95 dark:bg-[#131C24]/95 backdrop-blur-md border-b border-[#E2E8F0] dark:border-[#243240]">
          <div className="max-w-xl mx-auto px-3 h-[54px] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={onBack}
                className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center text-[#334155] dark:text-[#CBD5E1] hover:bg-[#F1F4F6] dark:hover:bg-[#1E293B]"
                aria-label="رجوع"
              >
                <ArrowRight className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <div className="text-sm font-display font-bold truncate">زيارة متابعة</div>
                <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate">{report.title}</div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className={`text-[11px] font-medium flex items-center gap-1 px-2 py-1 rounded-lg ${
                  isOnline
                    ? 'text-[#0F5C4D] dark:text-[#34D399]'
                    : 'text-[#D97706] bg-[#FEF3C7] dark:bg-[#291C0B]'
                }`}
              >
                {isOnline ? <Cloud className="w-3.5 h-3.5" /> : <CloudOff className="w-3.5 h-3.5" />}
                <span>{isOnline ? 'متصل' : 'بدون نت'}</span>
              </span>
              <button
                type="button"
                onClick={onToggleDarkMode}
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#334155] dark:text-[#FCD34D]"
                aria-label="تبديل الوضع"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-xl mx-auto px-4 py-4 pb-10 space-y-4">
          {loadingDefects ? (
            <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-10 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-[#0F5C4D] mx-auto mb-2" />
              <div className="text-xs text-[#64748B]">جاري تحميل ملاحظات الفحص...</div>
            </div>
          ) : (
            <>
              {/* Visits Selector / Create (Max 3) */}
              <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F5C4D] dark:text-[#34D399]">
                    <ClipboardCheck className="w-4 h-4" />
                    <span>زيارات المتابعة ({visits.length}/{MAX_FOLLOWUP_VISITS})</span>
                  </div>
                  {visits.length < MAX_FOLLOWUP_VISITS && (
                    <button
                      type="button"
                      disabled={savingVisit}
                      onClick={handleCreateNewVisit}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#0F5C4D] text-[#0F5C4D] dark:text-[#34D399] dark:border-[#34D399]/50 text-xs font-semibold hover:bg-[#ECFDF5] dark:hover:bg-[#0F5C4D]/20 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>زيارة جديدة</span>
                    </button>
                  )}
                </div>

                {visits.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {visits.map((v) => {
                      const active = activeVisit?.id === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setSelectedVisitId(v.id)}
                          className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                            active
                              ? 'bg-[#0F5C4D] text-white border-[#0F5C4D]'
                              : 'bg-[#F8F9FA] dark:bg-[#0B1117] text-[#334155] dark:text-[#CBD5E1] border-[#E2E8F0] dark:border-[#243240]'
                          }`}
                        >
                          زيارة #{v.visitNumber} · <span className="font-mono">{v.date}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                    ستُنشأ زيارة المتابعة الأولى تلقائياً عند البدء، مع حفظ كل حكم وصورة أولاً بأول بدون خصم رصيد.
                  </p>
                )}
              </div>

              {/* 4-Metric Counter: الإجمالي / تم / لم يتم / باقي */}
              <div className="grid grid-cols-4 gap-2">
                <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-3 text-center">
                  <div className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">الإجمالي</div>
                  <div className="text-xl font-mono font-bold tabular-nums mt-0.5">{stats.total}</div>
                </div>
                <div className="bg-[#F0FDF4] dark:bg-[#052E16]/50 border border-[#16A34A]/30 rounded-2xl p-3 text-center">
                  <div className="text-[11px] font-medium text-[#15803D] dark:text-[#4ADE80]">تم</div>
                  <div className="text-xl font-mono font-bold tabular-nums text-[#15803D] dark:text-[#4ADE80] mt-0.5">
                    {stats.done}
                  </div>
                </div>
                <div className="bg-[#FEF2F2] dark:bg-[#450A0A]/40 border border-[#DC2626]/30 rounded-2xl p-3 text-center">
                  <div className="text-[11px] font-medium text-[#DC2626] dark:text-[#F87171]">لم يتم</div>
                  <div className="text-xl font-mono font-bold tabular-nums text-[#DC2626] dark:text-[#F87171] mt-0.5">
                    {stats.notDone}
                  </div>
                </div>
                <div className="bg-[#FFFBEB] dark:bg-[#451A03]/40 border border-[#D97706]/30 rounded-2xl p-3 text-center">
                  <div className="text-[11px] font-medium text-[#B45309] dark:text-[#FBBF24]">باقي</div>
                  <div className="text-xl font-mono font-bold tabular-nums text-[#B45309] dark:text-[#FBBF24] mt-0.5">
                    {stats.remaining}
                  </div>
                </div>
              </div>

              {/* Sort Order Toggle (2 Big Buttons) */}
              <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-4 space-y-2.5">
                <div className="text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9]">ترتيب عرض الملاحظات</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSortOrder('capture')}
                    className={`min-h-[60px] p-3 rounded-xl border-2 text-right transition-colors ${
                      sortOrder === 'capture'
                        ? 'border-[#0F5C4D] bg-[#ECFDF5] dark:bg-[#0F5C4D]/25 text-[#0F5C4D] dark:text-[#34D399]'
                        : 'border-[#E2E8F0] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#334155] dark:text-[#CBD5E1]'
                    }`}
                  >
                    <div className="text-xs font-bold">بترتيب التصوير</div>
                    <div className="text-[10.5px] opacity-80 mt-0.5">نفس مسار الفحص الأول</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSortOrder('room')}
                    className={`min-h-[60px] p-3 rounded-xl border-2 text-right transition-colors ${
                      sortOrder === 'room'
                        ? 'border-[#0F5C4D] bg-[#ECFDF5] dark:bg-[#0F5C4D]/25 text-[#0F5C4D] dark:text-[#34D399]'
                        : 'border-[#E2E8F0] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#334155] dark:text-[#CBD5E1]'
                    }`}
                  >
                    <div className="text-xs font-bold">حسب الدور والغرفة</div>
                    <div className="text-[10.5px] opacity-80 mt-0.5">تخلص كل غرفة قبل التالية</div>
                  </button>
                </div>
              </div>

              {/* Toggle: Include Previously Done Defects (OFF by default) */}
              <label className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#0F172A] dark:text-[#F1F5F9]">
                    شمل الملاحظات اللي تم إصلاحها في زيارات سابقة
                  </div>
                  <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                    {previouslyDoneIds.size > 0
                      ? `يوجد ${previouslyDoneIds.size} ملاحظة تم إصلاحها في زيارات سابقة`
                      : 'مطفأ افتراضياً للتركيز على الملاحظات المتبقية فقط'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={includePreviouslyDone}
                  onChange={(e) => setIncludePreviouslyDone(e.target.checked)}
                  className="w-5 h-5 rounded accent-[#0F5C4D] shrink-0"
                />
              </label>

              {/* Start CTA */}
              <button
                type="button"
                disabled={orderedQueue.length === 0 || savingVisit}
                onClick={handleStartReview}
                className="w-full min-h-[54px] rounded-2xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition-transform"
              >
                <ClipboardCheck className="w-5 h-5" />
                <span>
                  {orderedQueue.length === 0
                    ? 'لا توجد ملاحظات متبقية للمراجعة'
                    : stats.remaining < stats.total && stats.remaining > 0
                      ? `متابعة المراجعة (باقي ${stats.remaining})`
                      : `ابدأ مراجعة ${orderedQueue.length} ملاحظة`}
                </span>
              </button>
            </>
          )}
        </main>
      </div>
    );
  }

  // ==================== REVIEW SCREEN (ONE CARD AT A TIME) ====================
  const activeRec = currentDefect ? activeVisit?.records?.[currentDefect.id] : undefined;
  const currentBeforePhoto = currentDefect ? getDefectPhotos(currentDefect)[0] : undefined;
  const currentBeforeCount = currentDefect ? getDefectPhotos(currentDefect).length : 0;
  const currentAfterPhotos = getRecordAfterPhotos(activeRec);
  const currentActionType = currentDefect ? getDefectActionType(currentDefect) : 'لازم';
  const currentActionMeta = ACTION_TYPE_META[currentActionType];
  const currentFindingType = currentDefect ? getDefectFindingType(currentDefect) : 'عيب';
  const currentDefectNumber = currentDefect ? defectNumberMap.get(currentDefect.id) || currentIndex + 1 : 0;

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] flex flex-col select-none">
      {/* Hidden native camera file inputs (fallback & optional not-done photo) */}
      <input
        ref={fallbackFileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleFallbackPhotoFile(f, 'done');
        }}
      />
      <input
        ref={notDoneFileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) handleFallbackPhotoFile(f, 'not_done');
        }}
      />

      {/* Sticky Compact Review Header */}
      <header className="sticky top-0 z-30 pt-safe bg-white/95 dark:bg-[#131C24]/95 backdrop-blur-md border-b border-[#E2E8F0] dark:border-[#243240]">
        <div className="max-w-xl mx-auto px-3 py-2 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setStage('start')}
              className="min-h-[38px] px-2.5 rounded-xl flex items-center gap-1 text-xs font-semibold text-[#334155] dark:text-[#CBD5E1] bg-[#F1F4F6] dark:bg-[#1E293B]"
            >
              <ArrowRight className="w-4 h-4" />
              <span>زيارة #{activeVisit?.visitNumber || 1}</span>
            </button>

            {/* Live compact counter */}
            <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums font-bold">
              <span className="text-[#16A34A] dark:text-[#4ADE80]">تم {stats.done}</span>
              <span className="text-[#CBD5E1] dark:text-[#334155]">·</span>
              <span className="text-[#DC2626] dark:text-[#F87171]">لم يتم {stats.notDone}</span>
              <span className="text-[#CBD5E1] dark:text-[#334155]">·</span>
              <span className="text-[#D97706] dark:text-[#FBBF24]">باقي {stats.remaining}</span>
            </div>

            <button
              type="button"
              onClick={() => setShowJumpList(true)}
              className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]"
              aria-label="قائمة الملاحظات"
              title="قائمة الملاحظات وتعديل الأحكام"
            >
              <ListChecks className="w-4 h-4" />
            </button>
          </div>

          {/* Inline Sort Switcher inside the visit */}
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-[#F1F4F6] dark:bg-[#0B1117]">
            <button
              type="button"
              onClick={() => handleToggleSortOrder('capture')}
              className={`py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                sortOrder === 'capture'
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F5C4D] dark:text-[#34D399] shadow-sm'
                  : 'text-[#64748B] dark:text-[#94A3B8]'
              }`}
            >
              بترتيب التصوير
            </button>
            <button
              type="button"
              onClick={() => handleToggleSortOrder('room')}
              className={`py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                sortOrder === 'room'
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F5C4D] dark:text-[#34D399] shadow-sm'
                  : 'text-[#64748B] dark:text-[#94A3B8]'
              }`}
            >
              حسب الدور والغرفة
            </button>
          </div>
        </div>
      </header>

      {/* Main Single-Card Viewport */}
      <main className="flex-1 w-full max-w-xl mx-auto px-3 py-3 flex flex-col justify-between gap-3">
        {isAllFinished ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-3xl p-6 space-y-5">
            <div className="w-14 h-14 rounded-2xl bg-[#ECFDF5] dark:bg-[#052E16] text-[#16A34A] dark:text-[#4ADE80] flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-display font-bold">اكتملت مراجعة زيارة المتابعة #{activeVisit?.visitNumber}</h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                نسبة الإنجاز {stats.percent}% — كل الأحكام والصور محفوظة ومتزامنة مع المكتب.
              </p>
            </div>

            <div className="w-full grid grid-cols-3 gap-2">
              <div className="p-3 rounded-2xl bg-[#F0FDF4] dark:bg-[#052E16]/50">
                <div className="text-[11px] text-[#15803D] dark:text-[#4ADE80]">تم</div>
                <div className="text-lg font-mono font-bold text-[#15803D] dark:text-[#4ADE80]">{stats.done}</div>
              </div>
              <div className="p-3 rounded-2xl bg-[#FEF2F2] dark:bg-[#450A0A]/40">
                <div className="text-[11px] text-[#DC2626] dark:text-[#F87171]">لم يتم</div>
                <div className="text-lg font-mono font-bold text-[#DC2626] dark:text-[#F87171]">{stats.notDone}</div>
              </div>
              <div className="p-3 rounded-2xl bg-[#FFFBEB] dark:bg-[#451A03]/40">
                <div className="text-[11px] text-[#B45309] dark:text-[#FBBF24]">باقي</div>
                <div className="text-lg font-mono font-bold text-[#B45309] dark:text-[#FBBF24]">{stats.remaining}</div>
              </div>
            </div>

            <div className="w-full space-y-2.5">
              <button
                type="button"
                onClick={() => setCurrentIndex(Math.max(0, orderedQueue.length - 1))}
                className="w-full min-h-[46px] rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <RotateCcw className="w-4 h-4" />
                <span>رجوع للبطاقة الأخيرة</span>
              </button>
              <button
                type="button"
                onClick={() => setShowJumpList(true)}
                className="w-full min-h-[46px] rounded-xl border border-[#0F5C4D] text-[#0F5C4D] dark:text-[#34D399] text-xs font-bold flex items-center justify-center gap-1.5"
              >
                <ListChecks className="w-4 h-4" />
                <span>استعراض وتعديل أي ملاحظة</span>
              </button>
              <button
                type="button"
                onClick={onBack}
                className="w-full min-h-[48px] rounded-xl bg-[#0F5C4D] text-white text-sm font-bold"
              >
                إنهاء والعودة للزيارات
              </button>
            </div>
          </div>
        ) : currentDefect ? (
          <>
            {/* Swipeable Single Defect Card */}
            <div
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              style={{
                transform: swipeDeltaX ? `translateX(${swipeDeltaX * 0.45}px)` : undefined,
                transition: swipeDeltaX === 0 ? 'transform 160ms ease-out' : 'none',
              }}
              className="relative flex-1 bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-3xl p-4 flex flex-col gap-3 overflow-hidden shadow-sm"
            >
              {/* Swipe visual hint badges */}
              {swipeDeltaX > 30 && (
                <div className="pointer-events-none absolute top-4 left-4 z-10 px-3 py-1.5 rounded-xl bg-[#16A34A] text-white text-xs font-bold shadow">
                  تم · صوّر ✓
                </div>
              )}
              {swipeDeltaX < -30 && (
                <div className="pointer-events-none absolute top-4 right-4 z-10 px-3 py-1.5 rounded-xl bg-[#DC2626] text-white text-xs font-bold shadow">
                  لم يتم ✕
                </div>
              )}

              {/* Card Header: Number + Action Badge + Location + Existing Status */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="px-2 py-0.5 rounded-lg bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A] font-mono font-bold tabular-nums">
                      #{currentDefectNumber}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-bold border ${currentActionMeta.bgClass} ${currentActionMeta.borderClass} ${currentActionMeta.textClass}`}
                    >
                      {currentActionType}
                    </span>
                    <span className="text-[11px] font-semibold text-[#64748B] dark:text-[#94A3B8]">
                      {currentFindingType}
                    </span>
                  </div>

                  {activeRec?.reviewed && (
                    <span
                      className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                        activeRec.status === 'done'
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : activeRec.status === 'partial'
                            ? 'bg-[#FEF3C7] text-[#B45309]'
                            : 'bg-[#FEE2E2] text-[#B91C1C]'
                      }`}
                    >
                      {getFollowUpStatusLabel(currentFindingType, activeRec.status)}
                    </span>
                  )}
                </div>

                <div className="text-xs font-semibold text-[#0F5C4D] dark:text-[#34D399]">
                  {currentDefect.floor} › {currentDefect.room}
                  {currentDefect.component ? ` › ${currentDefect.component}` : ''}
                </div>

                <h2 className="text-base font-display font-bold leading-snug text-[#0F172A] dark:text-[#F1F5F9]">
                  {currentDefect.title}
                </h2>
              </div>

              {/* Large Before Photo (Tap to Zoom) */}
              <div className="relative flex-1 min-h-[240px] max-h-[46vh] rounded-2xl overflow-hidden border border-[#E2E8F0] dark:border-[#243240] bg-[#0F172A]/5 dark:bg-[#0B1117]">
                {currentBeforePhoto ? (
                  <>
                    <AnnotatedImage
                      photoUrl={currentBeforePhoto.url}
                      photoId={currentBeforePhoto.id}
                      annotations={currentDefect.annotations}
                      alt={currentDefect.title}
                      fit="contain"
                      workspaceId={workspace.id}
                      reportId={report.id}
                      onClick={() => openBeforeLightbox(currentDefect)}
                      className="w-full h-full [&_img]:w-full [&_img]:h-full cursor-zoom-in"
                    />
                    <div className="pointer-events-none absolute top-2.5 right-2.5 px-2.5 py-1 rounded-lg bg-black/65 text-white text-[11px] font-semibold">
                      قبل المعالجة{currentBeforeCount > 1 ? ` (${currentBeforeCount} صور)` : ''}
                    </div>
                    <button
                      type="button"
                      onClick={() => openBeforeLightbox(currentDefect)}
                      className="absolute bottom-2.5 left-2.5 px-2.5 py-1.5 rounded-xl bg-black/65 text-white text-[11px] font-semibold flex items-center gap-1"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                      <span>تكبير</span>
                    </button>
                  </>
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#94A3B8]">
                    لا توجد صورة سابقة لهذه الملاحظة
                  </div>
                )}
              </div>

              {/* Existing Revisit Note / After-Photo Strip (if already judged) */}
              {activeRec?.reviewed && (activeRec.reason || currentAfterPhotos.length > 0) && (
                <div className="px-3 py-2 rounded-xl bg-[#F8FAFC] dark:bg-[#0B1117] border border-[#E2E8F0] dark:border-[#243240] flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 truncate text-[#334155] dark:text-[#CBD5E1]">
                    {activeRec.reason ? (
                      <>
                        <span className="font-bold text-[#DC2626] dark:text-[#F87171]">السبب: </span>
                        <span>{activeRec.reason}</span>
                      </>
                    ) : (
                      <span className="font-semibold text-[#15803D] dark:text-[#4ADE80]">
                        تم الحفظ ({currentAfterPhotos.length} صورة بعد)
                      </span>
                    )}
                  </div>
                  {currentAfterPhotos.length > 0 && (
                    <span className="font-mono text-[11px] text-[#0F5C4D] dark:text-[#34D399] shrink-0">
                      {currentAfterPhotos.length} صورة بعد
                    </span>
                  )}
                </div>
              )}

              {/* Subtle Swipe Hint */}
              <div className="text-center text-[10.5px] text-[#94A3B8]">
                اسحب يمين = تم · اسحب يسار = لم يتم
              </div>
            </div>

            {/* Two Big Action Buttons + Back/Prev Navigation */}
            <div className="space-y-2.5 pb-safe">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleOpenDoneFlow}
                  className="min-h-[58px] rounded-2xl bg-[#16A34A] hover:bg-[#15803D] active:scale-[0.98] text-white text-base font-bold flex items-center justify-center gap-2 shadow-sm transition-transform"
                >
                  <Camera className="w-5 h-5" />
                  <span>تم · صوّر</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenNotDoneFlow}
                  className="min-h-[58px] rounded-2xl bg-[#DC2626] hover:bg-[#B91C1C] active:scale-[0.98] text-white text-base font-bold flex items-center justify-center gap-2 shadow-sm transition-transform"
                >
                  <XCircle className="w-5 h-5" />
                  <span>لم يتم</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                  className="min-h-[42px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#131C24] text-xs font-bold flex items-center gap-1 disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                  <span>رجوع</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowJumpList(true)}
                  className="px-3 py-1.5 rounded-xl text-xs font-mono font-bold tabular-nums text-[#475569] dark:text-[#CBD5E1] hover:bg-white dark:hover:bg-[#131C24]"
                >
                  {currentIndex + 1} / {orderedQueue.length}
                </button>

                <button
                  type="button"
                  disabled={currentIndex >= orderedQueue.length - 1}
                  onClick={() => setCurrentIndex((i) => Math.min(orderedQueue.length - 1, i + 1))}
                  className="min-h-[42px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#131C24] text-xs font-bold flex items-center gap-1 disabled:opacity-40"
                >
                  <span>التالي</span>
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        ) : null}
      </main>

      {/* ==================== CAMERA OVERLAY FOR "تم · صوّر" ==================== */}
      {showCameraForDone && currentDefect && (
        <div className="fixed inset-0 z-50 bg-black text-white flex flex-col">
          {/* Top Bar */}
          <div className="pt-safe px-4 py-3 flex items-center justify-between gap-2 bg-black/75">
            <button
              type="button"
              onClick={() => {
                setShowCameraForDone(false);
                setPendingAfterPhotos([]);
              }}
              className="min-w-[40px] min-h-[40px] rounded-xl bg-white/10 flex items-center justify-center"
              aria-label="إغلاق الكاميرا"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex-1 text-center">
              <div className="text-xs font-bold text-[#4ADE80]">صورة «بعد» — #{currentDefectNumber}</div>
              <div className="text-[11px] text-white/80 truncate">{currentDefect.title}</div>
            </div>
            <button
              type="button"
              onClick={() =>
                saveDefectDecisionAndAdvance(currentDefect, 'done', {
                  photos: pendingAfterPhotos,
                })
              }
              className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold whitespace-nowrap"
            >
              بدون صورة
            </button>
          </div>

          {/* Live Camera Viewport */}
          <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
            {cameraError ? (
              <div className="p-6 text-center space-y-4 max-w-xs">
                <p className="text-xs text-white/85 leading-relaxed">{cameraError}</p>
                <button
                  type="button"
                  onClick={() => fallbackFileInputRef.current?.click()}
                  className="px-5 py-3 rounded-2xl bg-[#16A34A] text-white text-sm font-bold inline-flex items-center gap-2"
                >
                  <Camera className="w-5 h-5" />
                  <span>التقاط صورة من كاميرا الجوال</span>
                </button>
              </div>
            ) : (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
            )}
          </div>

          {/* Captured After Photos Thumbnails Strip */}
          {pendingAfterPhotos.length > 0 && (
            <div className="px-4 py-2.5 bg-black/85 border-t border-white/10 flex items-center gap-2 overflow-x-auto">
              {pendingAfterPhotos.map((ph, idx) => (
                <div key={ph.id} className="relative w-14 h-16 rounded-xl overflow-hidden border border-white/30 shrink-0">
                  <AnnotatedImage
                    photoUrl={ph.url}
                    photoId={ph.id}
                    alt={`صورة بعد ${idx + 1}`}
                    workspaceId={workspace.id}
                    reportId={report.id}
                    className="w-full h-full"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAfterPhotos((prev) => prev.filter((item) => item.id !== ph.id))
                    }
                    className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-black/80 text-white text-xs flex items-center justify-center"
                    aria-label="حذف الصورة"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Shutter + Save & Next Bar */}
          <div className="pb-safe px-5 py-4 bg-black/90 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() =>
                saveDefectDecisionAndAdvance(currentDefect, 'done', {
                  photos: pendingAfterPhotos,
                })
              }
              className="min-h-[48px] px-4 rounded-2xl border border-white/25 text-xs font-bold text-white/90"
            >
              بدون صورة
            </button>

            <button
              type="button"
              disabled={capturingPhoto}
              onClick={handleCaptureDoneFrame}
              className="w-[70px] h-[70px] rounded-full border-4 border-white flex items-center justify-center active:scale-95 transition-transform disabled:opacity-60"
              aria-label="التقاط صورة بعد"
            >
              <span className="w-[54px] h-[54px] rounded-full bg-white flex items-center justify-center">
                {capturingPhoto && <Loader2 className="w-6 h-6 animate-spin text-[#0F5C4D]" />}
              </span>
            </button>

            <button
              type="button"
              disabled={pendingAfterPhotos.length === 0 || capturingPhoto}
              onClick={() =>
                saveDefectDecisionAndAdvance(currentDefect, 'done', {
                  photos: pendingAfterPhotos,
                })
              }
              className="min-h-[48px] px-4 rounded-2xl bg-[#16A34A] text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-40"
            >
              <Check className="w-4 h-4" />
              <span>حفظ ({pendingAfterPhotos.length})</span>
            </button>
          </div>
        </div>
      )}

      {/* ==================== ONE-TAP REASON SHEET FOR "لم يتم" ==================== */}
      {showNotDoneSheet && currentDefect && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end justify-center"
          onClick={() => setShowNotDoneSheet(false)}
        >
          <div
            className="w-full max-w-xl bg-white dark:bg-[#131C24] border-t border-[#E2E8F0] dark:border-[#243240] rounded-t-3xl p-5 pb-safe-3 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-[#CBD5E1] dark:bg-[#334155] rounded-full mx-auto" />
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-display font-bold text-[#DC2626] dark:text-[#F87171]">
                  لم يتم — اختر السبب بضغطة واحدة
                </h3>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] truncate">
                  #{currentDefectNumber} · {currentDefect.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNotDoneSheet(false)}
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#64748B]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Optional Photo Attachment Row */}
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-[#F8F9FA] dark:bg-[#0B1117] border border-[#E2E8F0] dark:border-[#243240]">
              <div className="text-xs text-[#475569] dark:text-[#CBD5E1]">
                {notDonePhotos.length > 0
                  ? `تم إرفاق ${notDonePhotos.length} صورة اختيارية`
                  : 'صورة الوضع الحالي (اختياري)'}
              </div>
              <button
                type="button"
                disabled={uploadingNotDonePhoto}
                onClick={() => notDoneFileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#1E293B] border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold flex items-center gap-1.5"
              >
                {uploadingNotDonePhoto ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5 text-[#0F5C4D] dark:text-[#34D399]" />
                )}
                <span>{notDonePhotos.length > 0 ? 'إضافة صورة أخرى' : 'التقاط صورة'}</span>
              </button>
            </div>

            {/* 6 One-Tap Reason Chips */}
            <div className="grid grid-cols-2 gap-2.5">
              {NOT_DONE_REASONS.map((reason) => {
                const isPartial = reason === 'تم جزئياً';
                const isOther = reason === 'سبب آخر';
                return (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => handlePickNotDoneReason(reason)}
                    className={`min-h-[48px] px-3 py-2.5 rounded-2xl border text-xs font-bold transition-colors active:scale-[0.98] ${
                      isPartial
                        ? 'border-[#D97706]/50 bg-[#FFFBEB] dark:bg-[#451A03]/40 text-[#B45309] dark:text-[#FBBF24]'
                        : isOther && showOtherReasonInput
                          ? 'border-[#0F5C4D] bg-[#ECFDF5] dark:bg-[#0F5C4D]/25 text-[#0F5C4D] dark:text-[#34D399]'
                          : 'border-[#E2E8F0] dark:border-[#243240] bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] hover:border-[#DC2626]'
                    }`}
                  >
                    {reason}
                  </button>
                );
              })}
            </div>

            {/* Custom Reason Input (only when "سبب آخر" is tapped) */}
            {showOtherReasonInput && (
              <form onSubmit={handleSubmitCustomReason} className="space-y-2.5 pt-1">
                <input
                  type="text"
                  autoFocus
                  value={customReasonText}
                  onChange={(e) => setCustomReasonText(e.target.value)}
                  placeholder="اكتب السبب باختصار..."
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] bg-white dark:bg-[#0B1117] text-sm focus:outline-none focus:border-[#0F5C4D]"
                />
                <button
                  type="submit"
                  className="w-full min-h-[46px] rounded-xl bg-[#DC2626] text-white text-sm font-bold"
                >
                  حفظ السبب والانتقال للتالية
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ==================== JUMP / EDIT ANY JUDGMENT DRAWER ==================== */}
      {showJumpList && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end justify-center"
          onClick={() => setShowJumpList(false)}
        >
          <div
            className="w-full max-w-xl max-h-[82vh] bg-white dark:bg-[#131C24] border-t border-[#E2E8F0] dark:border-[#243240] rounded-t-3xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 border-b border-[#E2E8F0] dark:border-[#243240] flex items-center justify-between">
              <div className="text-sm font-display font-bold">جميع ملاحظات الزيارة ({orderedQueue.length})</div>
              <button
                type="button"
                onClick={() => setShowJumpList(false)}
                className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center text-[#64748B]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#243240]">
              {orderedQueue.map((d, idx) => {
                const rec = activeVisit?.records?.[d.id];
                const isReviewed = Boolean(rec?.reviewed || (rec && (rec.updatedAt || rec.reason || rec.status === 'done')));
                const ft = getDefectFindingType(d);
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setCurrentIndex(idx);
                      setShowJumpList(false);
                    }}
                    className={`w-full text-right px-4 py-3 flex items-center justify-between gap-2 ${
                      idx === currentIndex ? 'bg-[#ECFDF5] dark:bg-[#0F5C4D]/20' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold truncate">
                        <span className="font-mono text-[#64748B] ml-1.5">#{defectNumberMap.get(d.id) || idx + 1}</span>
                        {d.title}
                      </div>
                      <div className="text-[11px] text-[#64748B] dark:text-[#94A3B8] truncate">
                        {d.floor} › {d.room}
                        {rec?.reason ? ` · ${rec.reason}` : ''}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-1 rounded-lg text-[10.5px] font-bold shrink-0 ${
                        !isReviewed
                          ? 'bg-[#F1F5F9] dark:bg-[#1E293B] text-[#64748B]'
                          : rec?.status === 'done'
                            ? 'bg-[#DCFCE7] text-[#15803D]'
                            : rec?.status === 'partial'
                              ? 'bg-[#FEF3C7] text-[#B45309]'
                              : 'bg-[#FEE2E2] text-[#B91C1C]'
                      }`}
                    >
                      {!isReviewed ? 'باقي' : getFollowUpStatusLabel(ft, rec!.status)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ==================== BEFORE PHOTO LIGHTBOX ==================== */}
      {lightboxState && (
        <PhotoLightboxModal
          photos={lightboxState.photos}
          initialIndex={lightboxState.initialIndex}
          workspaceId={workspace.id}
          reportId={report.id}
          onClose={() => setLightboxState(null)}
        />
      )}
    </div>
  );
};
