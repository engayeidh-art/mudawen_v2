import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { signOut } from 'firebase/auth';
import {
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Cloud,
  CloudOff,
  Archive,
  Hand,
  Loader2,
  Lock,
  Mic,
  LogOut,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Sun,
  User as UserIcon,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { collection, db, getDocs, getDocsFromCache } from '../../lib/db';
import { subscribeClientProjects } from '../../lib/clientProjects';
import { askForFeedback } from '../../lib/feedback';
import {
  ClientProject,
  ClientRecord,
  DefectItem,
  InspectionReport,
  NotesLibraryData,
  PhrasebookTemplate,
  UserProfile,
  Workspace,
} from '../../types/mudawwin';
import {
  PROPERTY_TYPES,
  REPORT_STATUS_META,
  SAUDI_CITIES,
} from '../../data/sbcCatalog';
import {
  normalizeCustomization,
  setAccountCustomization,
  PRO_CUSTOM_KEYS,
  useAccountCustomization,
} from '../../lib/customization';
import {
  createInspectionReport,
  updateUnlockedProfileFields,
  getInFlightServerWritesCount,
  subscribeServerSyncState,
  waitForServerSync,
} from '../../lib/mudawwinService';
import {
  flushPendingPhotoUploads,
  forcePhotoSyncNow,
  exportPendingPhotosZip,
  startAutoPhotoSync,
  getLocalPhoto,
  getPendingSyncQueue,
  subscribeSyncQueueChanges,
  SyncQueueItem,
} from '../../lib/photoVault';
import { useOnlineStatus } from '../../hooks/usePWA';
import { DeleteAccount } from '../DeleteAccount';
import { isIosApp } from '../../lib/nativeApp';
import { OfflineIndicator, PWAInstallButton } from '../PWAControls';
import { SiteFooter } from '../SiteFooter';
import { FieldTourView } from './FieldTourView';
import { FieldRevisitView } from './FieldRevisitView';
import { reportStage } from '../../lib/reportStage';
import { StageFilter, StageTabs } from '../StageTabs';

// Loaded on demand: it brings the Excel/ZIP writers, which the tour itself never needs
const PlatformEntryView = React.lazy(() => import('../PlatformEntryView').then((m) => ({ default: m.PlatformEntryView })));

type FieldTab = 'visits' | 'sync' | 'account';
import { TrialNotice } from '../TrialNotice';
import { PRO_ONLY_MSG, getAccountPlan, planLabel, useCatalog, useProOpen } from '../../lib/subscription';

interface QueuePreviewRow {
  item: SyncQueueItem;
  previewUrl?: string;
}

interface FieldAppShellProps {
  profile: UserProfile;
  workspace: Workspace;
  reports: InspectionReport[];
  clients: ClientRecord[];
  customPhrasebook: PhrasebookTemplate[];
  notesLibrary: NotesLibraryData;
  hasPendingServerWrites?: boolean;
  pendingReportIds?: Set<string>;
  onSwitchToDesktop: () => void;
  onToast: (msg: string) => void;
}

const DARK_MODE_STORAGE_KEY = 'mudawwin_field_dark_mode_v1';
const SHUTTER_SOUND_STORAGE_KEY = 'mudawwin_field_shutter_sound_v1';

export const FieldAppShell: React.FC<FieldAppShellProps> = ({
  profile,
  workspace,
  reports,
  clients,
  customPhrasebook,
  notesLibrary,
  hasPendingServerWrites = false,
  pendingReportIds,
  onSwitchToDesktop,
  onToast,
}) => {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<FieldTab>('visits');
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [revisitReportId, setRevisitReportId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<StageFilter>('active');

  // High-contrast Daylight default + optional Basement Dark Mode
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DARK_MODE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  // Night theme switch (الإعدادات ← تخصيص): turning it on/off also flips the field dark mode;
  // the moon button still works for a one-off change
  const nightTheme = Boolean(profile.customization?.nightTheme);
  const prevNightRef = React.useRef<boolean | null>(null);
  useEffect(() => {
    if (prevNightRef.current === null) {
      prevNightRef.current = nightTheme;
      if (nightTheme) setDarkMode(true);
      return;
    }
    if (prevNightRef.current !== nightTheme) {
      prevNightRef.current = nightTheme;
      setDarkMode(nightTheme);
    }
  }, [nightTheme]);

  // Phone switches for voice mode + big buttons (same account customization as the office)
  const accountCustom = useAccountCustomization();
  const proOpen = useProOpen();
  useCatalog();
  const plan = getAccountPlan(workspace);
  const togglePhoneCustom = (key: 'voiceNotes' | 'bigButtons' | 'fullCoverage') => {
    if (!proOpen && PRO_CUSTOM_KEYS.includes(key)) {
      onToast(PRO_ONLY_MSG);
      return;
    }
    const next = { ...normalizeCustomization(profile.customization), ...normalizeCustomization(accountCustom) };
    next[key] = !accountCustom[key];
    setAccountCustomization(next);
    updateUnlockedProfileFields(profile.uid, { customization: next }).catch(() => {
      onToast('تعذر حفظ التخصيص');
    });
  };

  // Big buttons / one-hand mode: larger text and touch targets on the phone screens
  useEffect(() => {
    const htmlEl = document.documentElement;
    htmlEl.classList.toggle('big-ui', Boolean(accountCustom.bigButtons));
    return () => htmlEl.classList.remove('big-ui');
  }, [accountCustom.bigButtons]);

  // Camera shutter sound toggle (enabled by default, persisted in localStorage)
  const [shutterSoundEnabled, setShutterSoundEnabled] = useState<boolean>(() => {
    try {
      const stored = localStorage.getItem(SHUTTER_SOUND_STORAGE_KEY);
      return stored === null ? true : stored === 'true';
    } catch {
      return true;
    }
  });

  // Sync queue live state (photos + Firestore server writes)
  const [queueRows, setQueueRows] = useState<QueuePreviewRow[]>([]);
  const [syncingNow, setSyncingNow] = useState(false);
  const [syncProgressText, setSyncProgressText] = useState('');
  const [exportingPendingZip, setExportingPendingZip] = useState(false);
  const [reportZipBusyId, setReportZipBusyId] = useState<string | null>(null);
  const [reportZipStage, setReportZipStage] = useState('');
  const [inFlightWrites, setInFlightWrites] = useState<number>(() => getInFlightServerWritesCount());

  useEffect(() => {
    setInFlightWrites(getInFlightServerWritesCount());
    return subscribeServerSyncState(() => {
      setInFlightWrites(getInFlightServerWritesCount());
    });
  }, []);

  const hasUnsyncedText = hasPendingServerWrites || inFlightWrites > 0;
  const hasUnsyncedServer = !isOnline || hasUnsyncedText || queueRows.length > 0;

  // Quick New Visit Sheet
  const [showNewVisit, setShowNewVisit] = useState(false);
  const [creatingVisit, setCreatingVisit] = useState(false);
  const [clientSearch, setClientSearch] = useState('');
  // Client projects (الإعدادات ← تخصيص) a new visit can be linked to
  const [clientProjects, setClientProjects] = useState<ClientProject[]>([]);
  const [visitProjectId, setVisitProjectId] = useState('');
  useEffect(() => subscribeClientProjects(profile.uid, setClientProjects), [profile.uid]);

  const [visitNoRooms, setVisitNoRooms] = useState(() =>
    Boolean(profile.customization?.newProjectsWithoutRooms)
  );
  // Follow the account setting (الإعدادات ← تخصيص) each time it changes
  useEffect(() => {
    setVisitNoRooms(Boolean(profile.customization?.newProjectsWithoutRooms));
  }, [profile.customization?.newProjectsWithoutRooms]);
  const [visitForm, setVisitForm] = useState({
    title: '',
    propertyType: PROPERTY_TYPES[0],
    city: SAUDI_CITIES[0],
    district: '',
    clientName: '',
    clientPhone: '',
    clientId: '',
  });

  // Top 6 most-used cities from engineer's visits, padded with major Saudi cities
  const topCities = useMemo(() => {
    const counts = new Map<string, number>();
    reports.forEach((r) => {
      const c = (r.city || '').trim();
      if (c) counts.set(c, (counts.get(c) || 0) + 1);
    });
    const sortedUsed = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([city]) => city);
    const merged: string[] = [];
    for (const c of [...sortedUsed, ...SAUDI_CITIES]) {
      if (!merged.includes(c)) merged.push(c);
      if (merged.length >= 6) break;
    }
    return merged;
  }, [reports]);

  // Live filtered client suggestions for tappable selection
  const suggestedClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return clients.slice(0, 5);
    return clients
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [clients, clientSearch]);

  // Sync <html> class with Field Mode's dark toggle and clean up when returning to Desktop
  useEffect(() => {
    const htmlEl = document.documentElement;
    if (darkMode) {
      htmlEl.classList.add('dark');
    } else {
      htmlEl.classList.remove('dark');
    }
    try {
      localStorage.setItem(DARK_MODE_STORAGE_KEY, String(darkMode));
    } catch {
      // ignore
    }
    return () => {
      htmlEl.classList.remove('dark');
    };
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem(SHUTTER_SOUND_STORAGE_KEY, String(shutterSoundEnabled));
    } catch {
      // ignore
    }
  }, [shutterSoundEnabled]);

  const refreshSyncQueue = useCallback(async () => {
    const items = await getPendingSyncQueue();
    const rows: QueuePreviewRow[] = await Promise.all(
      items.map(async (item) => {
        const local = await getLocalPhoto(item.photoId);
        return { item, previewUrl: local?.dataUrl };
      })
    );
    setQueueRows(rows);
  }, []);

  useEffect(() => {
    refreshSyncQueue();
    const unsub = subscribeSyncQueueChanges(() => {
      refreshSyncQueue();
    });
    return unsub;
  }, [refreshSyncQueue]);

  // Auto-flush offline photo queue & confirm Firestore writes whenever the phone regains connection
  const handleManualSync = useCallback(async () => {
    if (!navigator.onLine) {
      onToast('فشل: لا يوجد اتصال بالإنترنت — الصور محفوظة بالجهاز بأمان');
      return;
    }
    setSyncingNow(true);
    setSyncProgressText('يحاول الاتصال بالسيرفر...');
    try {
      const [p, writesSynced] = await Promise.all([
        forcePhotoSyncNow((prog) => {
          if (prog.total > 0) {
            setSyncProgressText(
              `يحاول رفع الصور ${Math.min(prog.done + 1, prog.total)} من ${prog.total}` +
                (prog.synced > 0 ? ` · تم ${prog.synced}` : '') +
                (prog.failed > 0 ? ` · فشل ${prog.failed}` : '')
            );
          }
        }),
        waitForServerSync(),
      ]);
      await refreshSyncQueue();
      const left = (await getPendingSyncQueue()).length;
      if (p.total === 0) {
        onToast(writesSynced ? 'تم — كل شيء متزامن مع الخادم' : 'فشل: الشبكة ضعيفة، البيانات ما وصلت السيرفر بعد');
      } else if (left === 0) {
        onToast(`تم رفع ${p.synced} صورة بنجاح ✅`);
      } else if (p.synced > 0) {
        onToast(`تم رفع ${p.synced} صورة، وفشل الباقي (${left}) — الشبكة ضعيفة، حاول مرة أخرى`);
      } else {
        onToast(`فشل الرفع — ${left} صورة ما زالت في الجهاز. تحقق من الاتصال وحاول مرة أخرى`);
      }
    } finally {
      setSyncingNow(false);
      setSyncProgressText('');
    }
  }, [onToast, refreshSyncQueue]);

  const handleExportPendingZip = useCallback(async () => {
    setExportingPendingZip(true);
    try {
      const titles: Record<string, string> = {};
      reports.forEach((r) => {
        titles[r.id] = r.title;
      });
      const count = await exportPendingPhotosZip(titles);
      onToast(count > 0 ? `تم تجهيز ملف مضغوط فيه ${count} صورة معلّقة` : 'لا توجد صور معلّقة على هذا الجهاز');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذّر تجهيز الملف المضغوط');
    } finally {
      setExportingPendingZip(false);
    }
  }, [reports, onToast]);

  // Findings come from the phone's own copy first, so this works offline.
  const readReportDefects = useCallback(
    async (reportId: string): Promise<DefectItem[]> => {
      const defectsCol = collection(db, 'workspaces', workspace.id, 'reports', reportId, 'defects');
      let snap = await getDocsFromCache(defectsCol).catch(() => null);
      if ((!snap || snap.empty) && navigator.onLine) {
        snap = await getDocs(defectsCol);
      }
      return (snap?.docs || [])
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DefectItem, 'id'>) }) as DefectItem)
        .sort((a, b) => (a.orderIndex || 0) - (b.orderIndex || 0));
    },
    [workspace.id]
  );

  // «تعبئة المنصة»: an issued report's notes under the inspection platform's own items
  const [platformEntry, setPlatformEntry] = useState<{ report: InspectionReport; defects: DefectItem[] } | null>(null);
  const openPlatformEntry = async (rep: InspectionReport) => {
    try {
      setPlatformEntry({ report: rep, defects: await readReportDefects(rep.id) });
    } catch {
      onToast('تعذر فتح ملاحظات التقرير. حاول مرة أخرى.');
    }
  };

  // Report data ZIP (photos folder per finding + Excel) for any report, draft or issued.
  // Works offline: findings come from the local Firestore cache and photos from the phone's vault.
  const handleExportReportZip = useCallback(
    async (rep: InspectionReport) => {
      if (reportZipBusyId) return;
      // Report data ZIP is a paid deliverable: only for reports already issued (credit consumed).
      if (!rep.creditConsumed || !rep.verifyCode) {
        onToast('ملف ZIP للتقرير يتاح بعد إصدار التقرير (خصم 1 رصيد) من واجهة المكتب');
        return;
      }
      setReportZipBusyId(rep.id);
      setReportZipStage('جاري قراءة الملاحظات...');
      try {
        const defects = await readReportDefects(rep.id);
        const [{ buildReportDocument, normalizeInspectionReportMeta, resolveAllDocumentPhotos }, { exportPlatformZipBundle }] =
          await Promise.all([import('../../lib/reportDocumentBuilder'), import('../../lib/reportExporters')]);
        const docModel = buildReportDocument(
          normalizeInspectionReportMeta(rep, profile),
          defects,
          rep.groupingMode || 'room'
        );
        const photoMap = await resolveAllDocumentPhotos(
          docModel,
          { workspaceId: workspace.id, reportId: rep.id, publicVerifyCode: rep.verifyCode || undefined },
          (done, total) => {
            if (total > 0) setReportZipStage(`تجهيز الصور (${done}/${total})...`);
          }
        );
        await exportPlatformZipBundle(docModel, photoMap, (stage) => setReportZipStage(stage));
        onToast(`تم تجهيز ملف ZIP للتقرير (${defects.length} ملاحظة)`);
        askForFeedback({ workspaceId: workspace.id, reportId: rep.id, source: 'zip' });
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'تعذّر تجهيز ملف ZIP للتقرير');
      } finally {
        setReportZipBusyId(null);
        setReportZipStage('');
      }
    },
    [reportZipBusyId, workspace.id, profile, onToast, readReportDefects]
  );

  // Keep retrying waiting photos every 30s / on reconnect / when the app comes back to the foreground
  useEffect(() => {
    return startAutoPhotoSync((count) => {
      refreshSyncQueue();
      onToast(`تمت مزامنة ${count} صورة ميدانية تلقائياً مع السيرفر`);
    });
  }, [refreshSyncQueue, onToast]);

  useEffect(() => {
    if (isOnline) {
      flushPendingPhotoUploads()
        .then((p) => {
          refreshSyncQueue();
          if (p.synced > 0) {
            onToast(`تمت مزامنة ${p.synced} صورة ميدانية تلقائياً مع السيرفر`);
          }
        })
        .catch(() => {});
      void waitForServerSync();
    }
  }, [isOnline, refreshSyncQueue, onToast]);

  const activeReport = useMemo(
    () => reports.find((r) => r.id === activeReportId) || null,
    [reports, activeReportId]
  );

  const revisitReport = useMemo(
    () => reports.find((r) => r.id === revisitReportId && r.creditConsumed) || null,
    [reports, revisitReportId]
  );

  const foundReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        (r.city || '').toLowerCase().includes(q) ||
        (r.district || '').toLowerCase().includes(q) ||
        (r.clientName || '').toLowerCase().includes(q)
    );
  }, [reports, searchQuery]);
  const filteredReports = foundReports.filter((r) => stageFilter === 'all' || reportStage(r) === stageFilter);

  const handleCreateVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle =
      visitForm.title.trim() ||
      `فحص ${visitForm.propertyType} — ${visitForm.district || visitForm.city}`;
    setCreatingVisit(true);
    try {
      const newId = await createInspectionReport(workspace.id, profile, {
        title: cleanTitle,
        propertyType: visitForm.propertyType,
        city: visitForm.city,
        district: visitForm.district,
        deedNumber: '',
        buildingAgeYears: 0,
        areaSqm: 0,
        clientName: visitForm.clientName || 'عميل ميداني',
        clientPhone: visitForm.clientPhone,
        clientId: visitForm.clientId,
        inspectionDate: new Date().toISOString().slice(0, 10),
        withSampleDefects: false,
        noRooms: visitNoRooms,
        clientProjectId: (proOpen && visitProjectId) || undefined,
        clientProjectName: clientProjects.find((p) => p.id === visitProjectId)?.name,
      });
      setVisitProjectId('');
      setShowNewVisit(false);
      setVisitNoRooms(Boolean(profile.customization?.newProjectsWithoutRooms));
      setClientSearch('');
      setVisitForm({
        title: '',
        propertyType: PROPERTY_TYPES[0],
        city: SAUDI_CITIES[0],
        district: '',
        clientName: '',
        clientPhone: '',
        clientId: '',
      });
      setActiveReportId(newId);
      onToast(
        navigator.onLine
          ? 'بدأت الجولة الميدانية — كل ملاحظة وصورة تتزامن تلقائياً مع السيرفر'
          : 'بدأت الجولة بدون نت — الملاحظات والصور تُحفظ بالجهاز وتتزامن عند عودة الشبكة'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر إنشاء الزيارة الميدانية');
    } finally {
      setCreatingVisit(false);
    }
  };

  // Active Follow-Up Revisit Screen (Strictly for Published Reports)
  if (revisitReport) {
    return (
      <>
        <FieldRevisitView
          workspace={workspace}
          report={revisitReport}
          shutterSoundEnabled={shutterSoundEnabled}
          isOnline={isOnline}
          hasPendingServerWrites={hasUnsyncedServer}
          pendingPhotosCount={queueRows.length}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onBack={() => setRevisitReportId(null)}
          onToast={onToast}
        />
        <OfflineIndicator positionedForMobile />
      </>
    );
  }

  // Active Room-by-Room Tour Screen
  if (activeReport) {
    return (
      <>
        <FieldTourView
          workspace={workspace}
          report={activeReport}
          notesLibrary={notesLibrary}
          customPhrasebook={customPhrasebook}
          shutterSoundEnabled={shutterSoundEnabled}
          isOnline={isOnline}
          hasPendingServerWrites={hasUnsyncedText}
          pendingPhotosCount={queueRows.length}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          onOpenSyncTab={() => {
            setActiveReportId(null);
            setActiveTab('sync');
          }}
          onBack={() => setActiveReportId(null)}
          onToast={onToast}
        />
        <OfflineIndicator positionedForMobile />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FA] dark:bg-[#0B1117] text-[#0F172A] dark:text-[#F1F5F9] flex flex-col">
      {/* Compact Sticky Mobile Top Bar (52px + safe area) */}
      <header className="sticky top-0 z-30 pt-safe bg-white/95 dark:bg-[#131C24]/95 backdrop-blur-md border-b border-[#E2E8F0] dark:border-[#243240]">
        <div className="max-w-5xl mx-auto px-4 h-[52px] flex items-center justify-between gap-3">
          <div className="text-base font-display font-bold tracking-tight whitespace-nowrap shrink-0">
            مدوّن — الميدان
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('sync')}
              className={`min-h-[34px] px-2.5 rounded-xl text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap border transition-colors ${
                hasUnsyncedServer
                  ? 'bg-[#FEF3C7] dark:bg-[#291C0B] border-[#D97706]/40 text-[#B45309] dark:text-[#FCD34D]'
                  : 'bg-[#ECFDF5] dark:bg-[#052E16]/50 border-[#16A34A]/30 text-[#0F5C4D] dark:text-[#34D399]'
              }`}
              title={hasUnsyncedServer ? 'يوجد بيانات محفوظة بالجهاز بانتظار تحديث السيرفر' : 'السيرفر محدّث'}
            >
              {hasUnsyncedServer ? (
                <>
                  <CloudOff className="w-3.5 h-3.5 shrink-0" />
                  <span>السيرفر غير محدّث</span>
                </>
              ) : (
                <>
                  <Cloud className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">محدّث</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-[#334155] dark:text-[#FCD34D]"
              aria-label={darkMode ? 'تبديل للوضع النهاري' : 'تبديل للوضع الداكن للأقبية'}
            >
              {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>

            <button
              type="button"
              onClick={onSwitchToDesktop}
              className="min-h-[36px] px-2.5 rounded-xl border border-[#CBD5E1] dark:border-[#334155] text-xs font-medium text-[#334155] dark:text-[#CBD5E1] flex items-center gap-1.5 whitespace-nowrap"
            >
              <Monitor className="w-3.5 h-3.5 text-[#0F5C4D] dark:text-[#34D399]" />
              <span>المكتب</span>
            </button>
          </div>
        </div>
      </header>

      {/* Active Tab Viewport */}
      <main className="flex-1 w-full max-w-5xl mx-auto px-4 pt-4 pb-24">
        {activeTab === 'visits' && (
          <div className="space-y-4">
            <TrialNotice workspace={workspace} />
            {/* Top Primary CTA + Search */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-7 relative">
                <Search className="w-4 h-4 text-[#94A3B8] absolute right-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث باسم العقار أو الحي أو العميل..."
                  className="w-full min-h-[46px] pr-10 pl-4 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#131C24] text-sm text-[#0F172A] dark:text-[#F1F5F9] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#0F5C4D]"
                />
              </div>

              <button
                type="button"
                onClick={() => setShowNewVisit(true)}
                className="md:col-span-5 min-h-[48px] px-5 rounded-xl bg-[#0F5C4D] text-white text-sm font-semibold flex items-center justify-center gap-2 hover:bg-[#0B463B] active:scale-[0.98] transition-transform"
              >
                <Plus className="w-5 h-5" />
                <span>بدء جولة فحص جديدة</span>
              </button>
            </div>

            <StageTabs reports={foundReports} value={stageFilter} onChange={setStageFilter} touch />

            {/* Visits List */}
            {filteredReports.length === 0 && reports.length > 0 ? (
              <p className="py-10 text-center text-sm text-[#64748B] dark:text-[#94A3B8]">
                {searchQuery.trim() ? 'لا توجد نتائج هنا. جرّب تبويبًا آخر.' : 'لا توجد مشاريع هنا.'}
              </p>
            ) : filteredReports.length === 0 ? (
              <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-10 text-center space-y-3">
                <ClipboardList className="w-10 h-10 text-[#94A3B8] mx-auto" />
                <h2 className="text-base font-display font-bold">لا توجد زيارات ميدانية بعد</h2>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8] max-w-xs mx-auto leading-relaxed">
                  ابدأ جولتك الأولى الآن غرفةً بغرفة — تُحفظ صورك وملاحظاتك بدون إنترنت وتظهر تلقائياً في برنامج المكتب.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredReports.map((rep) => {
                  const cleanCount = rep.inspectedCleanRooms?.length || 0;
                  const statusMeta = REPORT_STATUS_META[rep.status];
                  const followUpCount = rep.followUpVisits?.length || 0;
                  const reportPendingPhotos = queueRows.filter((q) => q.item.reportId === rep.id).length;
                  const reportUnsynced = Boolean(pendingReportIds?.has(rep.id)) || reportPendingPhotos > 0;
                  return (
                    <div
                      key={rep.id}
                      className="w-full text-right bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] hover:border-[#0F5C4D] rounded-2xl p-4 space-y-2 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => setActiveReportId(rep.id)}
                        className="w-full text-right space-y-2 active:scale-[0.99] transition-transform"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-display font-bold text-[#0F172A] dark:text-[#F1F5F9] leading-snug">
                            {rep.title}
                          </h3>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {reportUnsynced && (
                              <span className="px-1.5 py-0.5 rounded-md bg-[#FEF3C7] dark:bg-[#291C0B] text-[#B45309] dark:text-[#FCD34D] text-[10px] font-bold flex items-center gap-1">
                                <CloudOff className="w-3 h-3" />
                                <span>غير محدّث</span>
                              </span>
                            )}
                            <span className={`text-[11px] font-semibold shrink-0 ${statusMeta.textClass}`}>
                              {statusMeta.label}
                            </span>
                          </div>
                        </div>

                        <div className="text-xs text-[#64748B] dark:text-[#94A3B8] flex flex-wrap items-center gap-1.5">
                          <span>{rep.propertyType || 'مبنى سكني'}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {rep.city || 'الرياض'}
                            {rep.district ? ` — ${rep.district}` : ''}
                          </span>
                          {rep.clientName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{rep.clientName}</span>
                            </>
                          )}
                        </div>
                      </button>

                      <div className="pt-2 border-t border-[#E2E8F0] dark:border-[#243240] flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 font-mono tabular-nums text-[#334155] dark:text-[#CBD5E1]">
                          <span>{rep.defectCount || 0} ملاحظة</span>
                          <span aria-hidden="true" className="text-[#CBD5E1] dark:text-[#334155]">·</span>
                          <span className="text-[#16A34A] dark:text-[#4ADE80]">{cleanCount} فراغ سليم</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {rep.creditConsumed && rep.verifyCode && (
                          <button
                            type="button"
                            onClick={() => handleExportReportZip(rep)}
                            disabled={reportZipBusyId !== null}
                            title="تحميل بيانات التقرير (ZIP)"
                            className="px-2.5 py-1.5 rounded-xl border border-[#E2E8F0] dark:border-[#243240] text-[#334155] dark:text-[#CBD5E1] text-[11px] font-bold flex items-center gap-1 disabled:opacity-50"
                          >
                            {reportZipBusyId === rep.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Archive className="w-3.5 h-3.5" />
                            )}
                            <span>{reportZipBusyId === rep.id ? reportZipStage || 'جاري التجهيز...' : 'ZIP'}</span>
                          </button>
                          )}
                          {rep.creditConsumed && (
                            <button
                              type="button"
                              onClick={() => openPlatformEntry(rep)}
                              className="px-2.5 py-1.5 rounded-xl border border-[#E2E8F0] dark:border-[#243240] text-[#334155] dark:text-[#CBD5E1] text-[11px] font-bold"
                            >
                              تعبئة المنصة
                            </button>
                          )}
                          {rep.creditConsumed && (
                            <button
                              type="button"
                              onClick={() => setRevisitReportId(rep.id)}
                              className="px-2.5 py-1.5 rounded-xl bg-[#ECFDF5] dark:bg-[#0F5C4D]/25 border border-[#0F5C4D]/40 text-[#0F5C4D] dark:text-[#34D399] text-[11px] font-bold flex items-center gap-1 hover:bg-[#D1FAE5] dark:hover:bg-[#0F5C4D]/40"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" />
                              <span>
                                زيارة متابعة{followUpCount > 0 ? ` (${followUpCount}/3)` : ''}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveReportId(rep.id)}
                            className="text-[#0F5C4D] dark:text-[#34D399] font-semibold"
                          >
                            متابعة الجولة
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'sync' && (
          <div className="max-w-2xl mx-auto space-y-4">
            <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                      !hasUnsyncedServer
                        ? 'bg-[#0F5C4D]/10 text-[#0F5C4D] dark:text-[#34D399]'
                        : 'bg-[#FEF3C7] dark:bg-[#291C0B] text-[#D97706]'
                    }`}
                  >
                    {!hasUnsyncedServer ? <Cloud className="w-5 h-5" /> : <CloudOff className="w-5 h-5" />}
                  </div>
                  <div>
                    <h2 className="text-sm font-display font-bold">
                      {!isOnline
                        ? 'بدون إنترنت — السيرفر غير محدّث (محفوظ بالجهاز)'
                        : hasUnsyncedServer
                          ? 'الخادم غير محدّث بعد — جاري انتظار إتمام المزامنة'
                          : 'السيرفر محدّث — جميع البيانات والصور متزامنة'}
                    </h2>
                    <p className="text-xs text-[#64748B] dark:text-[#94A3B8] mt-0.5">
                      {!hasUnsyncedServer
                        ? 'جميع الزيارات والملاحظات والصور والغرف السليمة وصلت إلى السيرفر وبرنامج المكتب.'
                        : `${hasUnsyncedText ? 'يوجد زيارات أو ملاحظات محفوظة بالجهاز بانتظار السيرفر' : ''}${
                            hasUnsyncedText && queueRows.length > 0 ? ' · ' : ''
                          }${
                            queueRows.length > 0
                              ? `${queueRows.length} صورة محفوظة محلياً وبانتظار الرفع.`
                              : ''
                          }`}
                    </p>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleManualSync}
                disabled={syncingNow || !isOnline}
                className="w-full min-h-[46px] rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#0B463B] disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
                <span>{syncingNow ? syncProgressText || 'يحاول...' : 'مزامنة الآن مع السيرفر'}</span>
              </button>
              {/* Opens /rescue inside the installed app, whose storage holds the old version's copy. */}
              <button
                type="button"
                onClick={() => window.location.assign('/rescue')}
                className="mt-2 w-full min-h-[44px] rounded-xl border border-[#0F5C4D] text-[#0F5C4D] dark:text-[#5EEAD4] dark:border-[#5EEAD4] text-xs font-semibold"
              >
                استرجاع تقارير قديمة من الجوال
              </button>
            </div>

            {queueRows.length > 0 ? (
              <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl divide-y divide-[#E2E8F0] dark:divide-[#243240] overflow-hidden">
                <div className="px-4 py-2.5 bg-[#F8F9FA] dark:bg-[#0B1117] flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#334155] dark:text-[#CBD5E1]">
                    بانتظار الرفع ({queueRows.length})
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#D97706]">
                    {queueRows.length} صورة
                  </span>
                </div>
                <div className="p-3.5">
                  <button
                    type="button"
                    onClick={handleExportPendingZip}
                    disabled={exportingPendingZip}
                    className="w-full min-h-[44px] rounded-xl border border-[#0F5C4D] text-[#0F5C4D] dark:text-[#5EEAD4] dark:border-[#5EEAD4] text-xs font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <span>{exportingPendingZip ? 'جاري تجهيز الملف...' : 'تحميل الصور المعلّقة (ZIP)'}</span>
                  </button>
                  <p className="text-[11px] text-[#64748B] mt-1.5 leading-relaxed">
                    نسخة احتياطية من الصور التي لم تُرفع بعد. تعمل دون اتصال، وتبقى الصور في قائمة الانتظار وتُرفع تلقائياً.
                  </p>
                </div>
                {queueRows.map(({ item, previewUrl }) => (
                  <div key={item.photoId} className="p-3.5 flex items-center gap-3">
                    <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#F1F4F6] dark:bg-[#0B1117] shrink-0">
                      {previewUrl && (
                        <img src={previewUrl} alt={item.fileName} className="w-full h-full object-cover" />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold truncate">{item.fileName}</div>
                      <div className="text-[11px] text-[#D97706] mt-0.5">
                        بانتظار الرفع
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-6 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#16A34A] dark:text-[#4ADE80] shrink-0 mt-0.5" />
                <div className="text-xs text-[#475569] dark:text-[#CBD5E1] leading-relaxed">
                  <strong>كل شغلك في المكتب:</strong> افتح «مدوّن — المكتب» من الكمبيوتر في أي وقت لتجد جميع زياراتك، صورك المتعددة، والفراغات السليمة جاهزة للتأشير وإصدار التقرير للعميل.
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'account' && (
          <div className="max-w-2xl mx-auto space-y-4">
            {/* Locked Engineer Identity Card */}
            <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-sm font-display font-bold">م. {profile.fullName}</div>
                <span className="text-[11px] text-[#0F5C4D] dark:text-[#34D399] flex items-center gap-1 font-medium">
                  <Lock className="w-3.5 h-3.5" />
                  <span>بيانات مقفلة</span>
                </span>
              </div>
              <div className="text-xs text-[#64748B] dark:text-[#94A3B8] space-y-1">
                <div>
                  عضوية الهيئة السعودية للمهندسين:{' '}
                  <span className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">{profile.sceNumber}</span>
                </div>
                <div>
                  الجوال: <span dir="ltr" className="font-mono text-[#0F172A] dark:text-[#F1F5F9]">{profile.phone}</span>
                </div>
                <div className="pt-2 mt-2 border-t border-[#E2E8F0] dark:border-[#243240] flex items-center justify-between">
                  <span>{planLabel(workspace, plan)}</span>
                  <span className="font-mono font-semibold tabular-nums text-[#0F5C4D] dark:text-[#34D399]">
                    {plan.usableCredits} رصيد متبقي
                  </span>
                </div>
              </div>
            </div>

            {/* Install PWA on iPhone / Android + Mode Controls */}
            <div className="bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-2xl p-5 space-y-3">
              <div className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                {isIosApp ? 'العرض والحساب' : 'التثبيت على الجوال ووضع العرض'}
              </div>

              <PWAInstallButton variant="field" />

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="w-full min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243240] text-xs font-semibold flex items-center justify-between"
              >
                <span>{darkMode ? 'الوضع الداكن للأقبية (مفعّل)' : 'الوضع النهاري عالي التباين للشمس (مفعّل)'}</span>
                {darkMode ? <Sun className="w-4 h-4 text-[#FCD34D]" /> : <Moon className="w-4 h-4 text-[#475569]" />}
              </button>

              <button
                type="button"
                onClick={() => setShutterSoundEnabled((v) => !v)}
                className="w-full min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243240] text-xs font-semibold flex items-center justify-between"
              >
                <span>{shutterSoundEnabled ? 'صوت التصوير (مفعّل)' : 'صوت التصوير (صامت)'}</span>
                {shutterSoundEnabled ? (
                  <Volume2 className="w-4 h-4 text-[#0F5C4D] dark:text-[#34D399]" />
                ) : (
                  <VolumeX className="w-4 h-4 text-[#64748B]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => togglePhoneCustom('voiceNotes')}
                className="w-full min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243240] text-xs font-semibold flex items-center justify-between"
              >
                <span>{!proOpen ? 'الوضع الصوتي · في «محترف»' : accountCustom.voiceNotes ? 'الوضع الصوتي (مفعّل)' : 'الوضع الصوتي (مطفأ)'}</span>
                <Mic className={`w-4 h-4 ${accountCustom.voiceNotes ? 'text-[#0F5C4D] dark:text-[#34D399]' : 'text-[#64748B]'}`} />
              </button>

              <button
                type="button"
                onClick={() => togglePhoneCustom('bigButtons')}
                className="w-full min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243240] text-xs font-semibold flex items-center justify-between"
              >
                <span>{accountCustom.bigButtons ? 'أزرار كبيرة (مفعّل)' : 'أزرار كبيرة (مطفأ)'}</span>
                <Hand className={`w-4 h-4 ${accountCustom.bigButtons ? 'text-[#0F5C4D] dark:text-[#34D399]' : 'text-[#64748B]'}`} />
              </button>

              <button
                type="button"
                onClick={() => togglePhoneCustom('fullCoverage')}
                className="w-full min-h-[46px] px-4 rounded-xl border border-[#E2E8F0] dark:border-[#243240] text-xs font-semibold flex items-center justify-between"
              >
                <span>{!proOpen ? 'التغطية الكاملة · في «محترف»' : accountCustom.fullCoverage ? 'التغطية الكاملة (مفعّل)' : 'التغطية الكاملة (مطفأ)'}</span>
                <ClipboardCheck className={`w-4 h-4 ${accountCustom.fullCoverage ? 'text-[#0F5C4D] dark:text-[#34D399]' : 'text-[#64748B]'}`} />
              </button>

              <button
                type="button"
                onClick={onSwitchToDesktop}
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A] text-xs font-semibold flex items-center justify-center gap-2"
              >
                <Monitor className="w-4 h-4" />
                <span>الانتقال إلى برنامج «مدوّن — المكتب»</span>
              </button>

              <button
                type="button"
                onClick={() => signOut(auth)}
                className="w-full min-h-[46px] px-4 rounded-xl border border-[#DC2626]/30 text-[#DC2626] dark:text-[#F87171] text-xs font-semibold flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج</span>
              </button>

              <DeleteAccount />
            </div>
          </div>
        )}

        <div className="mt-8">
          <SiteFooter maxWidthClass="max-w-5xl" compact darkAware />
        </div>
      </main>

      {/* Fixed Bottom Tab Bar (Compact 58px + safe area — strictly under 15% cap) */}
      <nav className="fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#131C24]/95 backdrop-blur-md border-t border-[#E2E8F0] dark:border-[#243240] pb-safe">
        <div className="max-w-lg mx-auto grid grid-cols-3 h-[58px]">
          <button
            type="button"
            onClick={() => setActiveTab('visits')}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'visits'
                ? 'text-[#0F5C4D] dark:text-[#34D399]'
                : 'text-[#64748B] dark:text-[#94A3B8]'
            }`}
          >
            <ClipboardList className="w-5 h-5" />
            <span>الزيارات</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('sync')}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors relative ${
              activeTab === 'sync'
                ? 'text-[#0F5C4D] dark:text-[#34D399]'
                : 'text-[#64748B] dark:text-[#94A3B8]'
            }`}
          >
            <div className="relative">
              {!hasUnsyncedServer ? (
                <Cloud className="w-5 h-5" />
              ) : (
                <CloudOff className="w-5 h-5 text-[#D97706]" />
              )}
              {(queueRows.length > 0 || hasUnsyncedText) && (
                <span className="absolute -top-1 -left-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#D97706] text-white text-[9px] font-mono flex items-center justify-center">
                  {queueRows.length > 0 ? queueRows.length : '!'}
                </span>
              )}
            </div>
            <span>المزامنة</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('account')}
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'account'
                ? 'text-[#0F5C4D] dark:text-[#34D399]'
                : 'text-[#64748B] dark:text-[#94A3B8]'
            }`}
          >
            <UserIcon className="w-5 h-5" />
            <span>{isIosApp ? 'الحساب' : 'الحساب والتثبيت'}</span>
          </button>
        </div>
      </nav>

      {/* Quick Start New Field Visit Bottom Sheet */}
      {showNewVisit && (
        <div className="fixed inset-0 z-50 bg-[#0F172A]/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center">
          <div className="w-full max-w-lg bg-white dark:bg-[#131C24] border border-[#E2E8F0] dark:border-[#243240] rounded-t-3xl sm:rounded-2xl p-5 pb-safe-3 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="w-10 h-1.5 bg-[#CBD5E1] dark:bg-[#334155] rounded-full mx-auto sm:hidden" />
            <div className="flex items-center justify-between">
              <h2 className="text-base font-display font-bold">بدء جولة فحص ميدانية جديدة</h2>
              <button
                type="button"
                onClick={() => setShowNewVisit(false)}
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[#64748B]"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateVisit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                  نوع العقار
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {PROPERTY_TYPES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setVisitForm({ ...visitForm, propertyType: t })}
                      className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                        visitForm.propertyType === t
                          ? 'bg-[#0F5C4D] text-white'
                          : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              {/* Rooms or no rooms (default from الإعدادات ← تخصيص) */}
              <div>
                <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                  الغرف
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { v: false, label: 'بغرف' },
                    { v: true, label: 'بدون غرف (الدور فراغ واحد)' },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setVisitNoRooms(opt.v)}
                      className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                        visitNoRooms === opt.v
                          ? 'bg-[#0F5C4D] text-white'
                          : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Client project: its past notes show under «سابقة» while recording */}
              {proOpen && clientProjects.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1] mb-1.5">
                    مشروع العميل (اختياري)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[{ id: '', name: 'بدون' }, ...clientProjects].map((p) => (
                      <button
                        key={p.id || 'none'}
                        type="button"
                        onClick={() => setVisitProjectId(p.id)}
                        className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                          visitProjectId === p.id
                            ? 'bg-[#0F5C4D] text-white'
                            : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]'
                        }`}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* City: Top-6 Quick Tap Chips + Free-Text Input (Zero <select>) */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1]">
                  المدينة
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {topCities.map((c) => {
                    const active = visitForm.city.trim() === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setVisitForm({ ...visitForm, city: c })}
                        className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#0F5C4D] text-white'
                            : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]'
                        }`}
                      >
                        {c}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={visitForm.city}
                    onChange={(e) => setVisitForm({ ...visitForm, city: e.target.value })}
                    placeholder="أو اكتب اسم المدينة..."
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#0B1117] text-sm"
                  />
                  <input
                    type="text"
                    value={visitForm.district}
                    onChange={(e) => setVisitForm({ ...visitForm, district: e.target.value })}
                    placeholder="الحي / الموقع (مثال: حي الملقا)"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#0B1117] text-sm"
                  />
                </div>
              </div>

              {/* Client: Live Search with Tappable Suggestions + «عميل جديد» (Zero <select>) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-[#475569] dark:text-[#CBD5E1]">
                    العميل
                  </label>
                  {visitForm.clientId && (
                    <button
                      type="button"
                      onClick={() => {
                        setVisitForm({
                          ...visitForm,
                          clientId: '',
                          clientName: '',
                          clientPhone: '',
                        });
                        setClientSearch('');
                      }}
                      className="text-[11px] font-semibold text-[#0F5C4D] dark:text-[#34D399]"
                    >
                      + عميل جديد
                    </button>
                  )}
                </div>

                {clients.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="relative">
                      <Search className="w-4 h-4 text-[#94A3B8] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={clientSearch}
                        onChange={(e) => setClientSearch(e.target.value)}
                        placeholder="ابحث عن عميل مسجّل بالاسم أو الجوال..."
                        className="w-full min-h-[42px] pr-9 pl-3 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#0B1117] text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setVisitForm({
                            ...visitForm,
                            clientId: '',
                            clientName: clientSearch.trim() || visitForm.clientName,
                          });
                        }}
                        className={`min-h-[34px] px-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                          !visitForm.clientId
                            ? 'bg-[#0F5C4D]/10 border-[#0F5C4D] text-[#0F5C4D] dark:text-[#34D399]'
                            : 'border-[#CBD5E1] dark:border-[#243240] text-[#475569] dark:text-[#CBD5E1]'
                        }`}
                      >
                        + عميل جديد
                      </button>
                      {suggestedClients.map((c) => {
                        const isSelected = visitForm.clientId === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() =>
                              setVisitForm({
                                ...visitForm,
                                clientId: c.id,
                                clientName: c.name,
                                clientPhone: c.phone || '',
                              })
                            }
                            className={`min-h-[34px] px-2.5 rounded-xl text-xs font-medium transition-colors flex items-center gap-1 ${
                              isSelected
                                ? 'bg-[#0F5C4D] text-white'
                                : 'bg-[#F1F4F6] dark:bg-[#1E293B] text-[#334155] dark:text-[#CBD5E1]'
                            }`}
                          >
                            <span>{c.name}</span>
                            {c.phone && (
                              <span dir="ltr" className="text-[10px] opacity-75 font-mono">
                                {c.phone.slice(-4)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={visitForm.clientName}
                    onChange={(e) =>
                      setVisitForm({
                        ...visitForm,
                        clientName: e.target.value,
                        clientId: '',
                      })
                    }
                    placeholder="اسم العميل (المالك أو المشتري)"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#0B1117] text-sm"
                  />
                  <input
                    type="text"
                    value={visitForm.title}
                    onChange={(e) => setVisitForm({ ...visitForm, title: e.target.value })}
                    placeholder="عنوان الزيارة (اختياري)"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CBD5E1] dark:border-[#243240] bg-white dark:bg-[#0B1117] text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={creatingVisit}
                className="w-full min-h-[48px] rounded-xl bg-[#0F5C4D] text-white text-sm font-semibold hover:bg-[#0B463B] disabled:opacity-50"
              >
                {creatingVisit ? 'جاري تجهيز الجولة...' : 'ابدأ الجولة الميدانية الآن'}
              </button>
            </form>
          </div>
        </div>
      )}

      {platformEntry && (
        <React.Suspense fallback={null}>
          <PlatformEntryView
            workspaceId={workspace.id}
            profile={profile}
            report={platformEntry.report}
            defects={platformEntry.defects}
            onClose={() => setPlatformEntry(null)}
            onToast={onToast}
          />
        </React.Suspense>
      )}

      <OfflineIndicator positionedForMobile />
    </div>
  );
};
