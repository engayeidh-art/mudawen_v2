import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ClipboardList,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  SwitchCamera,
  Trash2,
  X,
  ListChecks,
} from 'lucide-react';
import {
  LibraryFindingItem,
  NotesLibraryData,
  PhrasebookTemplate,
  SectionName,
  SpaceType,
} from '../../types/mudawwin';
import { FloorRoomGroup, PICKER_TAB_META, PickerTab } from '../../data/notesLibraryV5';
import {
  captureCompressedVideoFrame,
  dataUrlToBlob,
  clearCameraDraftStrip,
  loadCameraDraftStrip,
  saveAndUploadPhoto,
  saveCameraDraftStrip,
  saveCapturedDataUrlAndUpload,
  UploadPhotoResult,
} from '../../lib/photoVault';
import {
  cancelNativeCamera,
  hasNativeBridge,
  setNativeTorch,
  setNativeZoom,
  shootNativePhoto,
  startNativeCamera,
  type NativeCameraSession,
} from '../../lib/nativeApp';
import { MAX_DEFECT_PHOTOS } from '../../lib/mudawwinService';
import { AnnotatedImage } from '../AnnotatedImage';
import { FieldGuide, FieldGuideBar } from './FieldGuideBar';
import { FieldCameraQuickAddOverlay } from './FieldCameraQuickAddOverlay';
import { ReuseNote } from '../../lib/clientProjects';

export interface CapturedFieldPhoto {
  id: string;
  previewUrl: string;
  downloadUrl: string;
  storagePath: string;
  syncState: UploadPhotoResult['syncState'];
  createdAt: number;
}

export interface CameraQuickAddConfig {
  floorRoomTree: FloorRoomGroup[];
  roomSpaceType: SpaceType;
  /** Show the whole library grouped by space type (projects without rooms / account switch). */
  showAllSpaces?: boolean;
  notesLibrary: NotesLibraryData;
  searchLibrary?: NotesLibraryData;
  customPhrasebook: PhrasebookTemplate[];
  selectedSection: PickerTab;
  selectedComponent: string;
  totalDefectsCount: number;
  floorDefectCounts: Record<string, number>;
  roomDefectCounts: Record<string, number>;
  undoToast: { defectId: string; title: string } | null;
  onSelectFloor: (floor: string) => void;
  onSelectRoom: (room: string) => void;
  /** Opens the room sheet over the camera. */
  onAddRoom?: () => void;
  onChangeSection: (section: PickerTab) => void;
  onChangeComponent: (component: string) => void;
  onSavePreset: (
    component: string,
    finding: LibraryFindingItem,
    capturedPhotos: CapturedFieldPhoto[]
  ) => Promise<void>;
  onSavePhrasebookTemplate: (
    template: PhrasebookTemplate,
    capturedPhotos: CapturedFieldPhoto[]
  ) => Promise<void>;
  onSaveCustom: (
    title: string,
    section: SectionName,
    component: string,
    capturedPhotos: CapturedFieldPhoto[],
    opts?: { withVoice?: boolean; placeholderTitle?: boolean }
  ) => Promise<void>;
  onUndoLastSave: () => Promise<void> | void;
  /** «تم رصدها» / «سابقة» one-tap lists inside the quick-add card. */
  recordedNotes?: ReuseNote[];
  pastNotes?: ReuseNote[];
  pastLabel?: string;
  /** Guided walk: one item at a time inside the room. */
  guide?: FieldGuide;
}

interface ContinuousCameraViewProps {
  workspaceId: string;
  reportId: string;
  floor: string;
  room: string;
  mode?: 'defect' | 'after' | 'append';
  targetLabel?: string;
  /** Header text in single-shot mode (default «صورة بعد الإصلاح»). */
  afterTitle?: string;
  initialPhotos?: CapturedFieldPhoto[];
  maxPhotos?: number;
  shutterSoundEnabled?: boolean;
  isServerUnsynced?: boolean;
  quickAdd?: CameraQuickAddConfig;
  onDone: (photos: CapturedFieldPhoto[]) => void;
  onClose: () => void;
}

const SHUTTER_SOUND_URL = '/sounds/shutter.wav';
const TAP_MAX_DURATION_MS = 300;
const TAP_MAX_MOVE_PX = 10;

export const ContinuousCameraView: React.FC<ContinuousCameraViewProps> = ({
  workspaceId,
  reportId,
  floor,
  room,
  mode = 'defect',
  targetLabel,
  afterTitle,
  initialPhotos = [],
  maxPhotos = MAX_DEFECT_PHOTOS,
  shutterSoundEnabled = true,
  isServerUnsynced = false,
  quickAdd,
  onDone,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // iPhone app: the phone's own camera, drawn behind this screen
  const rootRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const nativeRef = useRef<NativeCameraSession | null>(null);
  const pendingShotsRef = useRef(0);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const stageContainerRef = useRef<HTMLDivElement>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [flashActive, setFlashActive] = useState(false);

  const [photos, setPhotos] = useState<CapturedFieldPhoto[]>(initialPhotos);
  const photosRef = useRef<CapturedFieldPhoto[]>(photos);
  photosRef.current = photos;

  const [previewPhotoId, setPreviewPhotoId] = useState<string | null>(null);
  const draftHydratedRef = useRef(false);

  // Quick-Add overlay state (opens ONLY when tapping «تم (N)», never after capturing!)
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [savingQuickAdd, setSavingQuickAdd] = useState(false);
  const topBarRef = useRef<HTMLDivElement | null>(null);
  const [topBarHeight, setTopBarHeight] = useState(0);
  useEffect(() => {
    const el = topBarRef.current;
    if (!el) return;
    const read = () => setTopBarHeight(el.offsetHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // The floor and the room at hand are always in sight in their rows
  useEffect(() => {
    topBarRef.current
      ?.querySelectorAll('[aria-current="true"]')
      .forEach((b) => b.scrollIntoView({ block: 'nearest', inline: 'center' }));
  }, [floor, room]);

  // Room/Floor switch confirmation when draft strip has unsaved photos
  const [pendingSwitch, setPendingSwitch] = useState<{
    type: 'floor' | 'room';
    value: string;
  } | null>(null);
  const switchAfterSaveRef = useRef<{ type: 'floor' | 'room'; value: string } | null>(null);

  // Exact 3:4 portrait viewfinder dimensions calculated from available stage area
  const [frameBoxSize, setFrameBoxSize] = useState<{ width: number; height: number } | null>(null);

  // Preloaded local offline shutter sound pool (2 channels so rapid double-tap plays 2 crisp clicks)
  const audioPoolRef = useRef<HTMLAudioElement[]>([]);
  const audioCursorRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);

  // Battery-saving idle auto-pause (30s) & background visibility lifecycle
  const IDLE_PAUSE_MS = 30_000;
  const [idlePaused, setIdlePaused] = useState(false);
  const idleTimerRef = useRef<number | null>(null);
  const pausedByBackgroundRef = useRef(false);
  const startRequestIdRef = useRef(0);
  const facingModeRef = useRef(facingMode);
  facingModeRef.current = facingMode;

  // Hardware zoom (preferred) with smooth digital zoom fallback (never distorts 3:4 aspect)
  const [hardwareZoomSupported, setHardwareZoomSupported] = useState(false);
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number }>({
    min: 1,
    max: 4,
    step: 0.1,
  });
  const [zoom, setZoom] = useState<number>(1);
  const zoomRef = useRef<number>(1);
  const pinchStartRef = useRef<{ distance: number; startZoom: number } | null>(null);
  const pendingHardwareZoomRef = useRef<number | null>(null);
  const applyingHardwareZoomRef = useRef(false);

  // Short single-finger tap gesture tracker (<300ms, <10px movement, excludes 2-finger pinch & UI controls)
  const touchGestureRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    moved: boolean;
    multiTouch: boolean;
    ignoredTarget: boolean;
  } | null>(null);
  const mouseGestureRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    moved: boolean;
    ignoredTarget: boolean;
  } | null>(null);
  const lastTouchSnapAtRef = useRef<number>(0);

  const isCameraFirst = mode === 'defect' && Boolean(quickAdd);

  const activeFloorObj = useMemo(() => {
    if (!quickAdd) return null;
    return quickAdd.floorRoomTree.find((g) => g.floor === floor) || quickAdd.floorRoomTree[0] || null;
  }, [quickAdd, floor]);

  // Preload local offline shutter sound
  useEffect(() => {
    try {
      const a1 = new Audio(SHUTTER_SOUND_URL);
      const a2 = new Audio(SHUTTER_SOUND_URL);
      a1.preload = 'auto';
      a2.preload = 'auto';
      a1.load();
      a2.load();
      audioPoolRef.current = [a1, a2];
    } catch {
      audioPoolRef.current = [];
    }
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      audioPoolRef.current = [];
    };
  }, []);

  const playShutterSound = useCallback(() => {
    if (!shutterSoundEnabled) return;
    const pool = audioPoolRef.current;
    if (pool.length === 0) return;
    const idx = audioCursorRef.current % pool.length;
    audioCursorRef.current += 1;
    const audio = pool[idx];
    try {
      audio.pause();
      audio.currentTime = 0;
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    } catch {
      // ignore autoplay block
    }
  }, [shutterSoundEnabled]);

  // Measure available stage area and enforce mathematically exact 3:4 portrait frame
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const w = Math.floor(Math.min(rect.width, rect.height * (3 / 4)));
      const h = Math.floor(w * (4 / 3));
      setFrameBoxSize({ width: Math.max(120, w), height: Math.max(160, h) });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  // Hydrate persisted IndexedDB draft strip on mount in Camera-First mode
  useEffect(() => {
    if (!isCameraFirst) {
      draftHydratedRef.current = true;
      return;
    }
    let active = true;
    draftHydratedRef.current = false;
    loadCameraDraftStrip(reportId)
      .then((restored) => {
        if (!active) return;
        if (restored.length > 0 && initialPhotos.length === 0) {
          setPhotos(restored);
        }
      })
      .finally(() => {
        if (active) draftHydratedRef.current = true;
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCameraFirst, reportId]);

  // Persist draft strip to IndexedDB whenever photos change (Camera-First mode)
  useEffect(() => {
    if (!isCameraFirst || !draftHydratedRef.current) return;
    void saveCameraDraftStrip(
      reportId,
      photos.map((p) => ({
        id: p.id,
        downloadUrl: p.downloadUrl,
        storagePath: p.storagePath,
        syncState: p.syncState,
        createdAt: p.createdAt,
      }))
    );
  }, [isCameraFirst, reportId, photos]);

  const clampZoom = useCallback(
    (value: number) => {
      const clamped = Math.min(zoomRange.max, Math.max(zoomRange.min, value));
      return Math.round(clamped * 100) / 100;
    },
    [zoomRange.max, zoomRange.min]
  );

  const applyZoomLevel = useCallback(
    (nextRaw: number) => {
      const next = clampZoom(nextRaw);
      zoomRef.current = next;
      setZoom(next);

      if (!hardwareZoomSupported) return;
      if (nativeRef.current) {
        void setNativeZoom(next).catch(() => {});
        return;
      }
      const track = streamRef.current?.getVideoTracks()[0];
      if (!track) return;

      pendingHardwareZoomRef.current = next;
      if (applyingHardwareZoomRef.current) return;

      const flush = async () => {
        applyingHardwareZoomRef.current = true;
        try {
          while (pendingHardwareZoomRef.current !== null) {
            const target = pendingHardwareZoomRef.current;
            pendingHardwareZoomRef.current = null;
            try {
              await track.applyConstraints({
                advanced: [{ zoom: target } as MediaTrackConstraintSet],
              });
            } catch {
              setHardwareZoomSupported(false);
              break;
            }
          }
        } finally {
          applyingHardwareZoomRef.current = false;
        }
      };
      void flush();
    },
    [clampZoom, hardwareZoomSupported]
  );

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    startRequestIdRef.current += 1;
    clearIdleTimer();
    if (hasNativeBridge) {
      if (nativeRef.current) nativeRef.current.stop();
      else cancelNativeCamera();
      nativeRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setTorchOn(false);
    setTorchSupported(false);
    setHardwareZoomSupported(false);
    setZoomRange({ min: 1, max: 4, step: 0.1 });
    setZoom(1);
    zoomRef.current = 1;
  }, [clearIdleTimer]);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user') => {
      stopCamera();
      const requestId = startRequestIdRef.current;
      setCameraError(null);
      setIdlePaused(false);

      if (hasNativeBridge) {
        if (!rootRef.current || !frameRef.current) return;
        try {
          const session = await startNativeCamera(rootRef.current, frameRef.current, facing);
          if (requestId !== startRequestIdRef.current || document.visibilityState === 'hidden') {
            session.stop();
            return;
          }
          nativeRef.current = session;
          setTorchSupported(session.info.torch);
          setHardwareZoomSupported(true);
          setZoomRange({ min: session.info.minZoom, max: Math.min(6, session.info.maxZoom), step: 0.1 });
          setCameraReady(true);
        } catch (err) {
          if (requestId !== startRequestIdRef.current) return;
          const denied = err instanceof Error && err.message.includes('camera_denied');
          setCameraError(
            denied
              ? 'الكاميرا غير مسموحة للتطبيق. فعّلها من إعدادات الآيفون ← مدوّن ← الكاميرا، أو اختر صورة من الألبوم.'
              : 'تعذر فتح الكاميرا. أعد التشغيل أو اختر صورة من الألبوم.'
          );
        }
        return;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('المتصفح الحالي لا يدعم تشغيل الكاميرا المباشرة. يمكنك اختيار صورة من الألبوم.');
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facing },
              width: { ideal: 1600 },
              height: { ideal: 1200 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        // Guard against unmount / background / newer request while awaiting permission
        if (requestId !== startRequestIdRef.current || document.visibilityState === 'hidden') {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => {});
        }

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
            zoom?: { min?: number; max?: number; step?: number };
          };
          setTorchSupported(Boolean(caps.torch));

          if (
            caps.zoom &&
            typeof caps.zoom.min === 'number' &&
            typeof caps.zoom.max === 'number' &&
            caps.zoom.max > caps.zoom.min
          ) {
            const minZ = Math.max(0.5, caps.zoom.min);
            const maxZ = Math.min(6, caps.zoom.max);
            const stepZ = caps.zoom.step || 0.1;
            const initialZ = minZ <= 1 && maxZ >= 1 ? 1 : minZ;
            setHardwareZoomSupported(true);
            setZoomRange({ min: minZ, max: maxZ, step: stepZ });
            setZoom(initialZ);
            zoomRef.current = initialZ;
          } else {
            setHardwareZoomSupported(false);
            setZoomRange({ min: 1, max: 4, step: 0.1 });
            setZoom(1);
            zoomRef.current = 1;
          }
        }

        setCameraReady(true);
      } catch (err) {
        if (requestId !== startRequestIdRef.current) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError('تم رفض إذن الكاميرا. فعّل الإذن من إعدادات المتصفح أو اختر صورة من الألبوم.');
        } else {
          setCameraError('تعذر فتح الكاميرا على هذا الجهاز. يمكنك اختيار صورة من الألبوم.');
        }
      }
    },
    [stopCamera]
  );

  // Schedule 30-second idle auto-pause when no touch/capture occurs (never pauses while Quick-Add is actively open)
  const bumpIdleTimer = useCallback(() => {
    clearIdleTimer();
    if ((!streamRef.current && !nativeRef.current) || quickAddOpen) return;
    idleTimerRef.current = window.setTimeout(() => {
      stopCamera();
      setIdlePaused(true);
    }, IDLE_PAUSE_MS);
  }, [clearIdleTimer, stopCamera, quickAddOpen]);

  useEffect(() => {
    if (cameraReady && !idlePaused && !cameraError && !quickAddOpen) {
      bumpIdleTimer();
    } else {
      clearIdleTimer();
    }
    return () => {
      clearIdleTimer();
    };
  }, [cameraReady, idlePaused, cameraError, quickAddOpen, bumpIdleTimer, clearIdleTimer]);

  // Initial mount / lens switch
  useEffect(() => {
    startCamera(facingMode);
    return () => {
      stopCamera();
    };
  }, [facingMode, startCamera, stopCamera]);

  // Stop camera tracks immediately on screen lock / app switch, and auto-resume on the same floor/room
  useEffect(() => {
    const handleBackground = () => {
      pausedByBackgroundRef.current = true;
      stopCamera();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleBackground();
      } else if (document.visibilityState === 'visible' && pausedByBackgroundRef.current) {
        pausedByBackgroundRef.current = false;
        void startCamera(facingModeRef.current);
      }
    };

    const handlePageHide = () => {
      handleBackground();
    };

    const handlePageShow = () => {
      if (pausedByBackgroundRef.current && document.visibilityState === 'visible') {
        pausedByBackgroundRef.current = false;
        void startCamera(facingModeRef.current);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [startCamera, stopCamera]);

  const handleResumeFromIdle = useCallback(() => {
    setIdlePaused(false);
    void startCamera(facingModeRef.current);
  }, [startCamera]);

  const toggleTorch = async () => {
    if (nativeRef.current) {
      const on = !torchOn;
      await setNativeTorch(on).then(() => setTorchOn(on), () => setTorchSupported(false));
      return;
    }
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  // Capture a fixed 3:4 portrait frame (~1200x1600) with shutter sound, 100ms white flash, and 30ms vibrate.
  // Supports rapid consecutive taps (two quick taps = two photos). Does NOT open Quick-Add automatically.
  const handleSnapFrame = useCallback(() => {
    const native = nativeRef.current;
    if (!videoRef.current || !cameraReady || idlePaused || quickAddOpen) return;
    if (photosRef.current.length + pendingShotsRef.current >= maxPhotos) return;

    bumpIdleTimer();

    // Instant tactile & audio feedback
    if (!native?.info.systemSound) playShutterSound();
    setFlashActive(true);
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashActive(false);
      flashTimerRef.current = null;
    }, 100);

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(30);
      } catch {
        // ignore unsupported vibration
      }
    }

    const keep = ({ dataUrl, blob }: { dataUrl: string; blob: Blob }) =>
      saveCapturedDataUrlAndUpload(
        workspaceId,
        reportId,
        dataUrl,
        blob,
        `site_${Date.now()}.webp`,
        (synced) => {
          setPhotos((prev) =>
            prev.map((p) =>
              p.id === synced.photoId
                ? { ...p, downloadUrl: synced.downloadUrl, syncState: synced.syncState }
                : p
            )
          );
        }
      ).then((res) => {
        const nextPhoto: CapturedFieldPhoto = {
          id: res.photoId,
          previewUrl: res.localPreviewUrl,
          downloadUrl: res.downloadUrl,
          storagePath: res.storagePath,
          syncState: res.syncState,
          createdAt: Date.now(),
        };

        if (mode === 'after') {
          stopCamera();
          onDone([nextPhoto]);
          return;
        }

        setPhotos((prev) => {
          if (prev.length >= maxPhotos) return prev;
          return [...prev, nextPhoto];
        });
      });

    if (native) {
      pendingShotsRef.current += 1;
      shootNativePhoto()
        .then((dataUrl) => keep({ dataUrl, blob: dataUrlToBlob(dataUrl) }))
        .catch((err) => {
          console.warn('Photo not taken:', err);
          setCameraError('لم تُحفظ الصورة الأخيرة. أعد تشغيل الكاميرا وصوّر مرة أخرى.');
        })
        .finally(() => {
          pendingShotsRef.current -= 1;
        });
      return;
    }
    try {
      const effectiveDigitalZoom = hardwareZoomSupported ? 1 : zoomRef.current;
      void keep(captureCompressedVideoFrame(videoRef.current, 1600, 0.8, effectiveDigitalZoom, 3 / 4));
    } catch {
      // Keep camera open silently on transient frame error
    }
  }, [
    cameraReady,
    idlePaused,
    quickAddOpen,
    maxPhotos,
    bumpIdleTimer,
    playShutterSound,
    hardwareZoomSupported,
    workspaceId,
    reportId,
    mode,
    stopCamera,
    onDone,
  ]);

  const handleGalleryPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const remaining = Math.max(0, maxPhotos - photosRef.current.length);
    const chosen = mode === 'after' ? files.slice(0, 1) : files.slice(0, remaining);
    const added: CapturedFieldPhoto[] = [];

    for (const file of chosen) {
      const res = await saveAndUploadPhoto(workspaceId, reportId, file, (synced) => {
        setPhotos((prev) =>
          prev.map((p) =>
            p.id === synced.photoId
              ? { ...p, downloadUrl: synced.downloadUrl, syncState: synced.syncState }
              : p
          )
        );
      });
      added.push({
        id: res.photoId,
        previewUrl: res.localPreviewUrl,
        downloadUrl: res.downloadUrl,
        storagePath: res.storagePath,
        syncState: res.syncState,
        createdAt: Date.now(),
      });
    }

    if (mode === 'after' && added.length > 0) {
      stopCamera();
      onDone([added[0]]);
      return;
    }

    setPhotos((prev) => [...prev, ...added].slice(0, maxPhotos));
  };

  const handleRemoveShot = (photoId: string) => {
    setPhotos((prev) => prev.filter((p) => p.id !== photoId));
    if (previewPhotoId === photoId) {
      setPreviewPhotoId(null);
    }
  };

  const handleContinue = () => {
    stopCamera();
    onDone(photos);
  };

  const handleClose = () => {
    stopCamera();
    onClose();
  };

  const applyPendingRoomOrFloorSwitch = (target: { type: 'floor' | 'room'; value: string }) => {
    if (!quickAdd) return;
    if (target.type === 'floor') {
      quickAdd.onSelectFloor(target.value);
    } else {
      quickAdd.onSelectRoom(target.value);
    }
  };

  const handleRequestSwitchFloor = (nextFloor: string) => {
    if (!quickAdd || nextFloor === floor) return;
    if (photos.length > 0) {
      setPendingSwitch({ type: 'floor', value: nextFloor });
      return;
    }
    quickAdd.onSelectFloor(nextFloor);
  };

  const handleRequestSwitchRoom = (nextRoom: string) => {
    if (!quickAdd || nextRoom === room) return;
    if (photos.length > 0) {
      setPendingSwitch({ type: 'room', value: nextRoom });
      return;
    }
    quickAdd.onSelectRoom(nextRoom);
  };

  // Photos of the last saved note, so «نفس الصورة» can attach them to one more note
  const lastSavedPhotosRef = useRef<CapturedFieldPhoto[]>([]);
  const [reusingPhotos, setReusingPhotos] = useState(false);

  // Same photo → another note: copies the shot(s) under new ids (each note keeps its own
  // photo through upload/sync) and reopens the quick-add card. The one-tap save is untouched.
  const handleReuseLastPhotos = async () => {
    const source = lastSavedPhotosRef.current.filter((p) => p.previewUrl);
    if (source.length === 0 || reusingPhotos) return;
    setReusingPhotos(true);
    try {
      const copies: CapturedFieldPhoto[] = [];
      for (const p of source.slice(0, maxPhotos)) {
        const blob = await (await fetch(p.previewUrl)).blob();
        const res = await saveCapturedDataUrlAndUpload(
          workspaceId,
          reportId,
          p.previewUrl,
          blob,
          `site_${Date.now()}.webp`,
          (synced) => {
            setPhotos((prev) =>
              prev.map((x) =>
                x.id === synced.photoId
                  ? { ...x, downloadUrl: synced.downloadUrl, syncState: synced.syncState }
                  : x
              )
            );
          }
        );
        copies.push({
          id: res.photoId,
          previewUrl: res.localPreviewUrl,
          downloadUrl: res.downloadUrl,
          storagePath: res.storagePath,
          syncState: res.syncState,
          createdAt: Date.now(),
        });
      }
      setPhotos(copies);
      setQuickAddOpen(true);
    } catch {
      // keep camera as is
    } finally {
      setReusingPhotos(false);
    }
  };

  const finalizeAfterQuickSave = async () => {
    lastSavedPhotosRef.current = photosRef.current;
    setPhotos([]);
    if (isCameraFirst) {
      await clearCameraDraftStrip(reportId);
    }
    setQuickAddOpen(false);
    if (switchAfterSaveRef.current) {
      const target = switchAfterSaveRef.current;
      switchAfterSaveRef.current = null;
      applyPendingRoomOrFloorSwitch(target);
    }
    if (idlePaused || (!streamRef.current && !nativeRef.current)) {
      handleResumeFromIdle();
    } else {
      bumpIdleTimer();
    }
  };

  const handleQuickSavePreset = async (component: string, finding: LibraryFindingItem) => {
    if (!quickAdd || savingQuickAdd) return;
    setSavingQuickAdd(true);
    try {
      await quickAdd.onSavePreset(component, finding, photos);
      await finalizeAfterQuickSave();
    } finally {
      setSavingQuickAdd(false);
    }
  };

  const handleQuickSavePhrasebookTemplate = async (template: PhrasebookTemplate) => {
    if (!quickAdd || savingQuickAdd) return;
    setSavingQuickAdd(true);
    try {
      await quickAdd.onSavePhrasebookTemplate(template, photos);
      await finalizeAfterQuickSave();
    } finally {
      setSavingQuickAdd(false);
    }
  };

  const handleQuickSaveCustom = async (
    title: string,
    section: SectionName,
    component: string,
    opts?: { withVoice?: boolean; placeholderTitle?: boolean }
  ) => {
    if (!quickAdd || savingQuickAdd) return;
    setSavingQuickAdd(true);
    try {
      await quickAdd.onSaveCustom(title, section, component, photos, opts);
      await finalizeAfterQuickSave();
    } finally {
      setSavingQuickAdd(false);
    }
  };

  const quickZoomPresets = useMemo(() => {
    const candidates = [0.5, 1, 2];
    const valid = candidates.filter((z) => z >= zoomRange.min - 0.05 && z <= zoomRange.max + 0.05);
    return valid.length >= 2 ? valid : [1, Math.min(zoomRange.max, 2)];
  }, [zoomRange.min, zoomRange.max]);

  const isInteractiveControlTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return Boolean(target.closest('button, input, textarea, select, a, [data-camera-control="true"]'));
  };

  // Touch handlers on the exact 3:4 viewfinder: 2-finger pinch zoom OR short 1-finger tap-to-capture
  const handleFrameTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartRef.current = {
        distance: Math.hypot(dx, dy) || 1,
        startZoom: zoomRef.current,
      };
      if (touchGestureRef.current) {
        touchGestureRef.current.multiTouch = true;
      } else {
        touchGestureRef.current = {
          startX: 0,
          startY: 0,
          startTime: Date.now(),
          moved: true,
          multiTouch: true,
          ignoredTarget: true,
        };
      }
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      touchGestureRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        startTime: Date.now(),
        moved: false,
        multiTouch: false,
        ignoredTarget: isInteractiveControlTarget(e.target),
      };
    }
  };

  const handleFrameTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartRef.current) {
      e.preventDefault();
      if (touchGestureRef.current) touchGestureRef.current.multiTouch = true;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const currentDist = Math.hypot(dx, dy);
      const scaleRatio = currentDist / pinchStartRef.current.distance;
      applyZoomLevel(pinchStartRef.current.startZoom * scaleRatio);
      return;
    }

    if (e.touches.length === 1 && touchGestureRef.current && !touchGestureRef.current.moved) {
      const t = e.touches[0];
      const dist = Math.hypot(
        t.clientX - touchGestureRef.current.startX,
        t.clientY - touchGestureRef.current.startY
      );
      if (dist >= TAP_MAX_MOVE_PX) {
        touchGestureRef.current.moved = true;
      }
    }
  };

  const handleFrameTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchStartRef.current = null;
    }
    if (e.touches.length === 0 && touchGestureRef.current) {
      const g = touchGestureRef.current;
      touchGestureRef.current = null;
      const elapsed = Date.now() - g.startTime;
      if (!g.multiTouch && !g.moved && !g.ignoredTarget && elapsed < TAP_MAX_DURATION_MS) {
        lastTouchSnapAtRef.current = Date.now();
        handleSnapFrame();
      }
    }
  };

  const handleFramePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    if (Date.now() - lastTouchSnapAtRef.current < 500) return;
    mouseGestureRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      moved: false,
      ignoredTarget: isInteractiveControlTarget(e.target),
    };
  };

  const handleFramePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !mouseGestureRef.current || mouseGestureRef.current.moved) return;
    const dist = Math.hypot(
      e.clientX - mouseGestureRef.current.startX,
      e.clientY - mouseGestureRef.current.startY
    );
    if (dist >= TAP_MAX_MOVE_PX) {
      mouseGestureRef.current.moved = true;
    }
  };

  const handleFramePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' || !mouseGestureRef.current) return;
    const g = mouseGestureRef.current;
    mouseGestureRef.current = null;
    const elapsed = Date.now() - g.startTime;
    if (!g.moved && !g.ignoredTarget && elapsed < TAP_MAX_DURATION_MS) {
      handleSnapFrame();
    }
  };

  const previewPhoto = useMemo(
    () => (previewPhotoId ? photos.find((p) => p.id === previewPhotoId) || null : null),
    [photos, previewPhotoId]
  );
  const previewPhotoIndex = useMemo(
    () => (previewPhotoId ? photos.findIndex((p) => p.id === previewPhotoId) : -1),
    [photos, previewPhotoId]
  );

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-[60] bg-black flex flex-col select-none"
      onPointerDownCapture={bumpIdleTimer}
      onTouchStartCapture={bumpIdleTimer}
      onKeyDownCapture={bumpIdleTimer}
    >
      {/* Clean Minimal Single-Row Top Bar + Collapsible Floor/Room Switcher */}
      <div
        data-camera-control="true"
        ref={topBarRef}
        className="relative shrink-0 pt-safe bg-[#090D12]/95 border-b border-white/10 z-30"
      >
        <div className="px-3 h-[48px] flex items-center justify-between gap-2">
          {isCameraFirst && quickAdd ? (
            <button
              type="button"
              onClick={handleClose}
              className="h-9 px-2.5 rounded-full bg-white/10 text-white text-xs font-semibold flex items-center gap-1.5 active:scale-95 transition-transform shrink-0"
              aria-label="عرض الملاحظات المسجلة"
            >
              <ClipboardList className="w-4 h-4 text-[#34D399]" />
              <span className="font-mono text-xs tabular-nums">{quickAdd.totalDefectsCount}</span>
              {isServerUnsynced && (
                <span
                  className="w-2 h-2 rounded-full bg-[#F59E0B] shrink-0"
                  title="محفوظ في الجهاز ولم يُرفع بعد"
                />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleClose}
              className="w-9 h-9 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform shrink-0"
              aria-label="إغلاق الكاميرا"
            >
              <X className="w-5 h-5" />
            </button>
          )}

          {/* Floors: always here, one tap to switch */}
          {isCameraFirst && quickAdd ? (
            <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar" role="group" aria-label="الدور">
              {quickAdd.floorRoomTree.map((group) => {
                const isActive = group.floor === floor;
                return (
                  <button
                    key={group.floor}
                    type="button"
                    aria-current={isActive ? 'true' : undefined}
                    onClick={() => !isActive && handleRequestSwitchFloor(group.floor)}
                    className={`h-9 px-3 rounded-xl text-[13px] font-bold whitespace-nowrap shrink-0 ${
                      isActive ? 'bg-[#0F5C4D] text-white' : 'bg-white/10 text-white/85'
                    }`}
                  >
                    {group.floor}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="min-w-0 text-center text-white flex-1">
              <div className="text-xs font-bold truncate flex items-center justify-center gap-1.5">
                {isServerUnsynced && (
                  <span
                    className="w-2 h-2 rounded-full bg-[#F59E0B] shrink-0"
                    title="محفوظ بالجهاز — السيرفر غير محدّث"
                  />
                )}
                <span className="truncate">
                  {mode === 'after'
                    ? afterTitle || 'صورة بعد الإصلاح'
                    : mode === 'append'
                    ? 'إضافة صور للملاحظة'
                    : floor === room
                    ? floor
                    : room}
                </span>
              </div>
              {(mode === 'after' || mode === 'append') && targetLabel && (
                <div className="text-[10.5px] text-white/70 truncate">{targetLabel}</div>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            {torchSupported && (
              <button
                type="button"
                onClick={toggleTorch}
                className={`w-9 h-9 rounded-full flex items-center justify-center active:scale-95 transition-colors ${
                  torchOn ? 'bg-[#F59E0B] text-black' : 'bg-white/10 text-white'
                }`}
                aria-label="تشغيل الكشاف"
              >
                {torchOn ? (
                  <Flashlight className="w-4 h-4" />
                ) : (
                  <FlashlightOff className="w-4 h-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
              className="w-9 h-9 rounded-full bg-white/10 text-white flex items-center justify-center active:scale-95 transition-transform"
              aria-label="تبديل العدسة"
            >
              <SwitchCamera className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Rooms of the floor: always here too */}
        {isCameraFirst && quickAdd && activeFloorObj && !activeFloorObj.isSingleSpace && (
          <div className="px-3 pb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar" role="group" aria-label="الغرفة">
            {quickAdd.onAddRoom && (
              <button
                type="button"
                // Shots without a note yet belong to the current room: their note comes first
                disabled={photos.length > 0}
                onClick={quickAdd.onAddRoom}
                className="sticky right-0 z-10 h-10 px-3.5 rounded-xl border border-dashed border-[#4ADE80]/70 bg-[#0B1117] text-[#4ADE80] text-sm font-bold whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                + غرفة
              </button>
            )}
            {activeFloorObj.rooms.map((rm) => {
              const isActive = rm === room;
              const cnt = quickAdd.roomDefectCounts[`${floor}::${rm}`] || 0;
              return (
                <button
                  key={rm}
                  type="button"
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => !isActive && handleRequestSwitchRoom(rm)}
                  className={`h-10 px-3.5 rounded-xl text-sm font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                    isActive ? 'bg-white text-[#0F172A]' : 'bg-white/10 text-white/85'
                  }`}
                >
                  <span>{rm}</span>
                  {cnt > 0 && <span className="text-xs tabular-nums opacity-70">{cnt}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Center Stage: Mathematically Exact 3:4 Portrait Viewfinder (WYSIWYG Capture + Tap-to-Snap + Pinch Zoom) */}
      <div
        ref={stageContainerRef}
        className="native-cam-clear flex-1 min-h-0 bg-black flex items-center justify-center p-1.5 overflow-hidden relative"
      >
        <div
          ref={frameRef}
          style={
            frameBoxSize
              ? { width: `${frameBoxSize.width}px`, height: `${frameBoxSize.height}px` }
              : { aspectRatio: '3 / 4', height: '100%', maxWidth: '100%' }
          }
          onTouchStart={handleFrameTouchStart}
          onTouchMove={handleFrameTouchMove}
          onTouchEnd={handleFrameTouchEnd}
          onPointerDown={handleFramePointerDown}
          onPointerMove={handleFramePointerMove}
          onPointerUp={handleFramePointerUp}
          className="native-cam-clear relative overflow-hidden rounded-xl bg-[#0B1117] border border-white/15 touch-none cursor-pointer"
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={
              !hardwareZoomSupported && zoom > 1
                ? { transform: `scale(${zoom})`, transformOrigin: 'center center' }
                : undefined
            }
            className={`w-full h-full object-cover transition-transform duration-75 ${
              cameraReady ? 'opacity-100' : 'opacity-0'
            }`}
          />

          {/* Crisp 100ms White Shutter Flash */}
          <div
            className={`pointer-events-none absolute inset-0 bg-white transition-opacity duration-100 ${
              flashActive ? 'opacity-80' : 'opacity-0'
            }`}
          />

          {/* 30-Second Idle Auto-Pause Lightweight Overlay (1-tap instant resume) */}
          {idlePaused && !cameraError && !quickAddOpen && (
            <button
              type="button"
              data-camera-control="true"
              onClick={handleResumeFromIdle}
              className="absolute inset-0 z-20 bg-[#0B1117]/92 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center text-white gap-3 active:bg-[#0B1117]"
            >
              <div className="w-16 h-16 rounded-full bg-[#0F5C4D]/25 border border-[#34D399]/50 flex items-center justify-center">
                <Camera className="w-8 h-8 text-[#34D399]" />
              </div>
              <div className="space-y-1">
                <div className="text-base font-display font-bold">اضغط للمتابعة</div>
                <div className="text-xs text-[#34D399] font-semibold">
                  {floor === room ? floor : `${floor} · ${room}`}
                </div>
                <div className="text-[11px] text-white/65 max-w-xs">
                  توقفت الكاميرا مؤقتاً بعد 30 ثانية لتوفير البطارية
                </div>
              </div>
            </button>
          )}

          {/* Camera Error / Fallback State (NO «بدون صورة» button) */}
          {cameraError && (
            <div
              data-camera-control="true"
              className="absolute inset-0 z-20 flex flex-col items-center justify-center p-5 text-center bg-[#0B1117]"
            >
              <Camera className="w-10 h-10 text-[#64748B] mb-3" />
              <p className="text-xs font-medium text-white max-w-xs leading-relaxed mb-4">
                {cameraError}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => startCamera(facingMode)}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white/10 text-white text-xs font-medium flex items-center gap-1.5 hover:bg-white/20"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>إعادة التشغيل</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>من الألبوم</span>
                </button>
              </div>
            </div>
          )}

          {/* Bottom In-Frame HUD: Undo Toast + Quick Zoom Presets */}
          {!quickAddOpen && !idlePaused && !cameraError && (
            <div
              data-camera-control="true"
              className="absolute inset-x-0 bottom-2 px-2.5 space-y-2 pointer-events-none"
            >
              {isCameraFirst && quickAdd?.undoToast && (
                <div className="pointer-events-auto max-w-sm mx-auto rounded-xl bg-[#0F172A]/95 border border-[#16A34A]/45 px-2.5 py-1.5 flex items-center justify-between gap-2 text-white shadow-lg">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-4 h-4 rounded-full bg-[#16A34A] flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                    <span className="text-[11px] font-medium truncate">
                      حُفظت «{quickAdd.undoToast.title}»
                    </span>
                  </div>
                  {photos.length === 0 && lastSavedPhotosRef.current.length > 0 && (
                    <button
                      type="button"
                      disabled={reusingPhotos}
                      onClick={() => void handleReuseLastPhotos()}
                      className="h-6 px-2 rounded-lg bg-[#0F5C4D] text-white text-[10.5px] font-semibold flex items-center gap-1 shrink-0 disabled:opacity-60"
                      title="تسجيل ملاحظة أخرى على الصورة نفسها"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{reusingPhotos ? '...' : 'ملاحظة أخرى للصورة'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => quickAdd.onUndoLastSave()}
                    className="h-6 px-2 rounded-lg bg-white/15 text-white text-[10.5px] font-semibold flex items-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>تراجع</span>
                  </button>
                </div>
              )}

              {cameraReady && (
                <div className="flex items-center justify-center" dir="ltr">
                  <div className="pointer-events-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-black/55 backdrop-blur-sm border border-white/15">
                    {quickZoomPresets.map((preset) => {
                      const isActive = Math.abs(zoom - preset) < 0.15;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => applyZoomLevel(preset)}
                          className={`min-w-[36px] h-7 px-2 rounded-full font-mono text-[11px] font-semibold tabular-nums transition-colors ${
                            isActive
                              ? 'bg-[#0F5C4D] text-white'
                              : 'text-white/85 hover:bg-white/15'
                          }`}
                          aria-label={`تقريب ${preset}x`}
                        >
                          {isActive && Math.abs(zoom - preset) >= 0.05
                            ? `${zoom.toFixed(1)}x`
                            : `${preset}x`}
                        </button>
                      );
                    })}
                    {!quickZoomPresets.some((p) => Math.abs(zoom - p) < 0.15) && (
                      <span className="min-w-[40px] h-7 px-2 rounded-full bg-[#0F5C4D] text-white font-mono text-[11px] font-semibold tabular-nums flex items-center justify-center">
                        {zoom.toFixed(1)}x
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Compact 48px Captured Photos Strip directly below the 3:4 Camera Viewport */}
      {!quickAddOpen && mode !== 'after' && photos.length > 0 && (
        <div
          data-camera-control="true"
          className="shrink-0 bg-[#090D12] border-t border-white/10 px-3 py-1.5"
        >
          <div className="max-w-lg mx-auto flex items-center gap-2">
            <div className="h-[48px] px-2.5 rounded-lg bg-white/10 border border-white/15 text-white flex flex-col items-center justify-center shrink-0">
              <span className="text-xs font-mono font-bold tabular-nums leading-none">
                {photos.length}
              </span>
              <span className="text-[9.5px] text-white/75 mt-0.5">
                {photos.length === 1 ? 'صورة' : 'صور'}
              </span>
            </div>
            <div className="flex-1 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {photos.map((ph, idx) => (
                <button
                  key={ph.id}
                  type="button"
                  onClick={() => setPreviewPhotoId(ph.id)}
                  className="relative w-[36px] h-[48px] rounded-md overflow-hidden border border-white/60 shrink-0 bg-black active:scale-95 transition-transform"
                  aria-label={`عرض الصورة ${idx + 1}`}
                >
                  <img
                    src={ph.previewUrl}
                    alt={`لقطة ${idx + 1}`}
                    className="w-full h-full object-cover block"
                  />
                  <span className="absolute bottom-0 inset-x-0 bg-black/65 text-[9px] font-mono font-bold text-white text-center leading-tight">
                    {idx + 1}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Bottom Ergonomic Thumb Shutter Controls (hidden while Quick-Add overlay is open) */}
      {!quickAddOpen && (
        <div
          data-camera-control="true"
          className="shrink-0 bg-[#090D12] border-t border-white/10 px-5 pt-3 pb-safe-3"
        >
          {/* One tap = done for this discipline: saves the shots and opens that section's items & notes */}
          {isCameraFirst && quickAdd?.guide?.on && (
            <FieldGuideBar
              guide={quickAdd.guide}
              pendingShots={photos.length}
              onPickNote={() => setQuickAddOpen(true)}
            />
          )}
          {isCameraFirst && quickAdd?.guide && !quickAdd.guide.on && (
            <button
              type="button"
              onClick={() => quickAdd.guide!.onToggle(true)}
              className="w-full max-w-lg mx-auto mb-2.5 min-h-[44px] rounded-2xl border border-[#4ADE80]/50 text-[#4ADE80] text-sm font-bold flex items-center justify-center gap-2"
            >
              <ListChecks className="w-4 h-4" />
              <span>مود التوجيه: عنصر عنصر</span>
            </button>
          )}
          {isCameraFirst && quickAdd && !quickAdd.guide?.on && (
            <div className="max-w-lg mx-auto grid grid-cols-4 gap-2 mb-3">
              {(
                [
                  { label: 'معماري', section: 'تشطيبات' },
                  { label: 'كهرباء', section: 'كهرباء' },
                  { label: 'سباكة', section: 'سباكة' },
                  { label: 'أخرى', section: 'أخرى' },
                ] as { label: string; section: PickerTab }[]
              ).map((btn) => (
                <button
                  key={btn.label}
                  type="button"
                  disabled={photos.length === 0}
                  onClick={() => {
                    quickAdd.onChangeSection(btn.section);
                    setQuickAddOpen(true);
                  }}
                  style={{ borderBottomColor: PICKER_TAB_META[btn.section].hex }}
                  className="min-h-[56px] rounded-2xl bg-white/10 border border-b-4 border-white/20 text-white text-base font-bold active:scale-95 transition-transform disabled:opacity-35"
                >
                  {btn.label}
                </button>
              ))}
            </div>
          )}
          <div className="max-w-lg mx-auto flex items-center justify-between gap-4">
            {/* Gallery Picker */}
            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              className="min-w-[88px] min-h-[48px] px-3 rounded-2xl bg-white/10 text-white text-xs font-medium flex flex-col items-center justify-center gap-1 active:scale-95 transition-transform"
            >
              <ImagePlus className="w-5 h-5" />
              <span>الألبوم</span>
            </button>

            {/* Primary Shutter Button */}
            <button
              type="button"
              onClick={handleSnapFrame}
              disabled={!cameraReady || idlePaused || photos.length >= maxPhotos}
              aria-label="التقاط صورة"
              className="w-[68px] h-[68px] rounded-full border-[4px] border-white p-1.5 flex items-center justify-center active:scale-90 transition-transform disabled:opacity-40"
            >
              <span className="w-full h-full rounded-full bg-white block" />
            </button>

            {/* Right Action Slot: «تم (N)» ONLY when photos.length > 0 (empty space before first shot — NO «بدون صورة») */}
            {isCameraFirst ? (
              photos.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setQuickAddOpen(true)}
                  className="min-w-[88px] min-h-[48px] px-3.5 rounded-2xl bg-[#0F5C4D] text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-transform whitespace-nowrap shadow-md"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{quickAdd?.guide?.on ? 'الملاحظة' : 'تم'} ({photos.length})</span>
                </button>
              ) : (
                <div className="min-w-[88px] min-h-[48px]" aria-hidden="true" />
              )
            ) : mode !== 'after' ? (
              photos.length > 0 ? (
                <button
                  type="button"
                  onClick={handleContinue}
                  className="min-w-[88px] min-h-[48px] px-3.5 rounded-2xl bg-[#0F5C4D] text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-transform whitespace-nowrap"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{mode === 'append' ? `إضافة (${photos.length})` : `تم (${photos.length})`}</span>
                </button>
              ) : (
                <div className="min-w-[88px] min-h-[48px]" aria-hidden="true" />
              )
            ) : (
              <button
                type="button"
                onClick={handleClose}
                className="min-w-[88px] min-h-[48px] px-3 rounded-2xl bg-white/10 text-white text-xs font-medium flex items-center justify-center"
              >
                إلغاء
              </button>
            )}
          </div>
        </div>
      )}

      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple={mode !== 'after'}
        onChange={handleGalleryPick}
        className="hidden"
      />

      {/* Enlarged Single Thumbnail Preview with Delete Button (tap any thumbnail in 48px strip) */}
      {previewPhoto && (
        <div
          data-camera-control="true"
          className="fixed inset-0 z-[75] bg-black/95 flex flex-col items-center justify-between p-4 pt-safe pb-safe-3"
          onClick={() => setPreviewPhotoId(null)}
        >
          <div
            className="w-full max-w-lg flex items-center justify-between text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-xs font-mono font-semibold">
              صورة {previewPhotoIndex + 1} من {photos.length}
            </span>
            <button
              type="button"
              onClick={() => setPreviewPhotoId(null)}
              className="min-w-[40px] min-h-[40px] rounded-full bg-white/15 flex items-center justify-center text-white"
              aria-label="إغلاق المعاينة"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="flex-1 min-h-0 w-full flex items-center justify-center py-4"
            onClick={(e) => e.stopPropagation()}
          >
            {previewPhoto.previewUrl ? (
              <img
                src={previewPhoto.previewUrl}
                alt={`صورة ${previewPhotoIndex + 1}`}
                className="max-w-full max-h-[74vh] w-auto h-auto object-contain rounded-xl border border-white/20"
              />
            ) : (
              <AnnotatedImage
                photoId={previewPhoto.id}
                photoUrl={previewPhoto.downloadUrl}
                alt={`صورة ${previewPhotoIndex + 1}`}
                fit="contain"
                workspaceId={workspaceId}
                reportId={reportId}
              />
            )}
          </div>

          <div
            className="w-full max-w-lg flex items-center justify-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => handleRemoveShot(previewPhoto.id)}
              className="min-h-[44px] px-5 rounded-xl bg-[#DC2626] text-white text-xs font-bold flex items-center gap-1.5 active:scale-95"
            >
              <Trash2 className="w-4 h-4" />
              <span>حذف</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewPhotoId(null)}
              className="min-h-[44px] px-5 rounded-xl bg-white/15 text-white text-xs font-semibold"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}

      {/* Room / Floor Switch Guard Dialog when Draft Strip Contains Unsaved Photos */}
      {pendingSwitch && (
        <div
          data-camera-control="true"
          className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] p-5 space-y-4 text-[#0F172A] dark:text-[#F1F5F9]">
            <div className="space-y-1">
              <h3 className="text-sm font-display font-bold">
                يوجد {photos.length} {photos.length === 1 ? 'صورة' : 'صور'} في الشريط لم تُحفظ بعد
              </h3>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                ماذا تريد أن تفعل بالصور الحالية قبل الانتقال إلى «{pendingSwitch.value}»؟
              </p>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  switchAfterSaveRef.current = pendingSwitch;
                  setPendingSwitch(null);
                  setQuickAddOpen(true);
                }}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#0F5C4D] text-white text-xs font-bold"
              >
                احفظها كملاحظة
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingSwitch;
                  setPendingSwitch(null);
                  switchAfterSaveRef.current = null;
                  setPhotos([]);
                  if (isCameraFirst) {
                    void clearCameraDraftStrip(reportId);
                  }
                  applyPendingRoomOrFloorSwitch(target);
                }}
                className="w-full min-h-[44px] px-4 rounded-xl bg-[#FEF2F2] dark:bg-[#DC2626]/20 border border-[#DC2626]/40 text-[#DC2626] dark:text-[#F87171] text-xs font-bold"
              >
                احذف الصور
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingSwitch(null);
                  switchAfterSaveRef.current = null;
                }}
                className="w-full min-h-[42px] px-4 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-semibold text-[#475569] dark:text-[#CBD5E1]"
              >
                رجوع
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Quick-Add Overlay over the Live Camera (opens after tapping «تم (N)»; closing keeps strip intact!) */}
      {isCameraFirst && quickAdd && quickAddOpen && (
        <FieldCameraQuickAddOverlay
          floor={floor}
          room={room}
          roomSpaceType={quickAdd.roomSpaceType}
          showAllSpaces={quickAdd.showAllSpaces}
          recordedNotes={quickAdd.recordedNotes}
          pastNotes={quickAdd.pastNotes}
          pastLabel={quickAdd.pastLabel}
          topBar={topBarHeight}
          guideStep={quickAdd.guide?.on ? quickAdd.guide.steps[quickAdd.guide.at] : undefined}
          notesLibrary={quickAdd.notesLibrary}
          searchLibrary={quickAdd.searchLibrary}
          customPhrasebook={quickAdd.customPhrasebook}
          photos={photos}
          selectedSection={quickAdd.selectedSection}
          selectedComponent={quickAdd.selectedComponent}
          saving={savingQuickAdd}
          onChangeSection={quickAdd.onChangeSection}
          onChangeComponent={quickAdd.onChangeComponent}
          onSavePreset={handleQuickSavePreset}
          onSavePhrasebookTemplate={handleQuickSavePhrasebookTemplate}
          onSaveCustom={handleQuickSaveCustom}
          onAddAnotherShot={() => {
            switchAfterSaveRef.current = null;
            setQuickAddOpen(false);
            if (idlePaused || (!streamRef.current && !nativeRef.current)) {
              handleResumeFromIdle();
            }
          }}
          onRemovePhoto={handleRemoveShot}
          onClose={() => {
            // Closing Quick-Add without saving keeps all photos in the strip!
            switchAfterSaveRef.current = null;
            setQuickAddOpen(false);
          }}
        />
      )}
    </div>
  );
};
