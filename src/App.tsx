import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { collection, db, doc, limit, onSnapshot, orderBy, query, where } from './lib/db';
import {
  BookOpen,
  CreditCard,
  FileText,
  Lock,
  LogOut,
  Search,
  Settings,
  Shield,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { auth, handleFirestoreError, OperationType } from './lib/firebase';
import {
  ClientRecord,
  InspectionReport,
  NotesLibraryData,
  PhrasebookTemplate,
  PlatformBillingSettings,
  PromoOffer,
  SubscriptionPlan,
  UserProfile,
  Workspace,
} from './types/mudawwin';
import { DEFAULT_NOTES_LIBRARY_V5, loadSavedLibraryWithUpdates } from './data/notesLibraryV5';
import {
  acceptWorkspaceInvite,
  checkIsPlatformAdmin,
  ensurePlatformDefaultsSeeded,
  setReportState,
  setActiveWorkspace,
  submitIdentityChangeRequest,
  trashDaysLeft,
} from './lib/mudawwinService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen, OnboardingScreen } from './components/AuthOnboarding';
import { ReportsDashboard } from './components/ReportsDashboard';
import { ReportStudio } from './components/ReportStudio';
import { ClientsView, PhrasebookView } from './components/ClientsAndPhrasebook';
import { BillingView } from './components/BillingView';
import { PlatformAdminConsole } from './components/PlatformAdminConsole';
import { PublicPortalView } from './components/PublicPortalView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { FieldAppShell } from './components/field/FieldAppShell';
import { SiteFooter } from './components/SiteFooter';
import { ReportSettingsView } from './components/ReportSettingsView';
import { setAccountCustomization } from './lib/customization';
import { getSubscriptionStatus, setSubscriberActive, useIsSubscriber } from './lib/subscription';
import { PublicInfoPageId, PublicInfoPages } from './components/PublicInfoPages';

type AppTab = 'reports' | 'clients' | 'phrasebook' | 'billing' | 'settings' | 'admin';
type AppMode = 'desktop' | 'field';

type PublicRoute =
  | { mode: 'report' | 'verify'; code?: string }
  | { mode: 'info'; page: PublicInfoPageId };

const PUBLIC_INFO_PAGES: readonly PublicInfoPageId[] = [
  'pricing',
  'terms',
  'refund',
  'privacy',
  'contact',
];

function resolveInitialAppMode(): AppMode {
  const hash = window.location.hash.replace(/^#/, '');
  if (hash === 'field' || hash.startsWith('field/')) return 'field';
  if (hash === 'desktop' || hash.startsWith('desktop/')) return 'desktop';
  if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
    return 'field';
  }
  return 'desktop';
}

function parseHashRoute(): PublicRoute | null {
  const hash = window.location.hash.replace(/^#\/?/, '').replace(/\/+$/, '');
  if ((PUBLIC_INFO_PAGES as readonly string[]).includes(hash)) {
    return { mode: 'info', page: hash as PublicInfoPageId };
  }
  if (hash.startsWith('report/')) {
    return { mode: 'report', code: decodeURIComponent(hash.slice(7)) };
  }
  if (hash === 'verify') {
    return { mode: 'verify', code: '' };
  }
  if (hash.startsWith('verify/')) {
    return { mode: 'verify', code: decodeURIComponent(hash.slice(7)) };
  }
  if (!hash) {
    const cleanPath = window.location.pathname.replace(/^\/+|\/+$/g, '');
    if ((PUBLIC_INFO_PAGES as readonly string[]).includes(cleanPath)) {
      return { mode: 'info', page: cleanPath as PublicInfoPageId };
    }
  }
  return null;
}

function MudawwinAppShell() {
  const [publicRoute, setPublicRoute] = useState<PublicRoute | null>(() => parseHashRoute());
  const [appMode, setAppMode] = useState<AppMode>(() => resolveInitialAppMode());
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isPlatformOwner, setIsPlatformOwner] = useState(false);

  const [profileLoaded, setProfileLoaded] = useState(false);
  const [workspacesLoaded, setWorkspacesLoaded] = useState(false);
  const [firestoreLoadError, setFirestoreLoadError] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  // Share account customization (الإعدادات ← تخصيص) with field + desk pickers
  useEffect(() => {
    setAccountCustomization(profile?.customization);
  }, [profile?.customization]);
  // Night theme (الإعدادات ← تخصيص) for the office app; the field app keeps its own dark switch.
  // Customization is for monthly subscribers only (see lib/subscription.ts).
  const isSubscriber = useIsSubscriber();
  const nightTheme = isSubscriber && Boolean(profile?.customization?.nightTheme);
  useEffect(() => {
    const html = document.documentElement;
    const on = nightTheme && appMode !== 'field';
    html.classList.toggle('night', on);
    return () => html.classList.remove('night');
  }, [nightTheme, appMode]);
  const [allWorkspaces, setAllWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');

  const [allReports, setReports] = useState<InspectionReport[]>([]);
  const [reportsHasPendingWrites, setReportsHasPendingWrites] = useState(false);
  const [pendingReportIds, setPendingReportIds] = useState<Set<string>>(() => new Set());
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [customPhrasebook, setCustomPhrasebook] = useState<PhrasebookTemplate[]>([]);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [offers, setOffers] = useState<PromoOffer[]>([]);
  const [billingSettings, setBillingSettings] = useState<PlatformBillingSettings | null>(null);
  const [notesLibrary, setNotesLibrary] = useState<NotesLibraryData>(DEFAULT_NOTES_LIBRARY_V5);

  const [activeTab, setActiveTab] = useState<AppTab>('reports');
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showIdentityModal, setShowIdentityModal] = useState(false);
  const [reqFullName, setReqFullName] = useState('');
  const [reqSceNumber, setReqSceNumber] = useState('');
  const [reqPhone, setReqPhone] = useState('');
  const [reqReason, setReqReason] = useState('');
  const [submittingIdReq, setSubmittingIdReq] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3200);
  };

  // Hash navigation listener for public Client Portal, Verification, and #field / #desktop modes
  useEffect(() => {
    const onHash = () => {
      setPublicRoute(parseHashRoute());
      const hash = window.location.hash.replace(/^#/, '');
      if (hash === 'field' || hash.startsWith('field/')) {
        setAppMode('field');
      } else if (hash === 'desktop' || hash.startsWith('desktop/')) {
        setAppMode('desktop');
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const switchAppMode = (next: AppMode) => {
    setAppMode(next);
    window.location.hash = next;
  };

  const navigatePublic = (route: PublicRoute | null) => {
    if (!route) {
      if (window.location.pathname !== '/' && (PUBLIC_INFO_PAGES as readonly string[]).includes(window.location.pathname.replace(/^\/+|\/+$/g, ''))) {
        window.history.replaceState(null, '', '/');
      }
      window.location.hash = '';
      setPublicRoute(null);
      return;
    }
    if (route.mode === 'info') {
      window.location.hash = route.page;
      setPublicRoute(route);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    window.location.hash = route.code ? `${route.mode}/${route.code}` : route.mode;
    setPublicRoute(route);
  };

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (!u) {
        setIsPlatformOwner(false);
        setProfile(null);
        setProfileLoaded(false);
        setWorkspacesLoaded(false);
        setFirestoreLoadError(null);
        setAllWorkspaces([]);
        setReports([]);
        setClients([]);
        setActiveReportId(null);
      }
    });
    return unsub;
  }, []);

  // Resolve platform owner authority strictly via Firestore rules (zero hardcoded email in frontend)
  useEffect(() => {
    let active = true;
    if (!authReady || !user || !user.emailVerified) {
      setIsPlatformOwner(false);
      return;
    }
    checkIsPlatformAdmin()
      .then((allowed) => {
        if (active) setIsPlatformOwner(allowed);
      })
      .catch(() => {
        if (active) setIsPlatformOwner(false);
      });
    return () => {
      active = false;
    };
  }, [authReady, user]);

  // Team invitations for this email («الشركة والفريق»): a subscriber invited this account
  const [teamInvites, setTeamInvites] = useState<Workspace[]>([]);
  const [acceptingInvite, setAcceptingInvite] = useState<string | null>(null);
  useEffect(() => {
    const email = (user?.email || '').toLowerCase();
    if (!authReady || !user || !email || !user.emailVerified) {
      setTeamInvites([]);
      return;
    }
    return onSnapshot(
      query(collection(db, 'workspaces'), where('invitedEmails', 'array-contains', email), limit(5)),
      (snap) =>
        setTeamInvites(
          snap.docs
            .map((d) => ({ id: d.id, ...(d.data() as Omit<Workspace, 'id'>) }))
            .filter((w) => !(w.memberIds || []).includes(user.uid))
        ),
      () => setTeamInvites([])
    );
  }, [authReady, user]);

  // Seed default plans & bank settings once when platform owner logs in
  useEffect(() => {
    if (authReady && isPlatformOwner) {
      ensurePlatformDefaultsSeeded().catch(() => {});
    }
  }, [authReady, isPlatformOwner]);

  // Subscribe to user profile
  useEffect(() => {
    if (!authReady || !user) return;
    const path = `users/${user.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setProfile(data);
          if (data.activeWorkspaceId) {
            setActiveWorkspaceId((prev) => prev || data.activeWorkspaceId || '');
          }
        } else {
          setProfile(null);
        }
        setProfileLoaded(true);
      },
      (err) => {
        setProfileLoaded(true);
        setFirestoreLoadError(err instanceof Error ? err.message : 'تعذر قراءة بيانات الحساب من السيرفر.');
        handleFirestoreError(err, OperationType.GET, path);
      }
    );
    return unsub;
  }, [authReady, user]);

  // Subscribe to engineer workspace + plans/offers/bank settings/notes library
  useEffect(() => {
    if (!authReady || !user) return;
    setWorkspacesLoaded(false);

    const wsQuery = query(
      collection(db, 'workspaces'),
      where('memberIds', 'array-contains', user.uid),
      limit(10)
    );
    const unsubWs = onSnapshot(
      wsQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Workspace, 'id'>) }));
        setAllWorkspaces(list);
        if (list.length > 0) {
          setActiveWorkspaceId((curr) => (curr && list.some((w) => w.id === curr) ? curr : list[0].id));
        }
        setWorkspacesLoaded(true);
      },
      (err) => {
        setWorkspacesLoaded(true);
        setFirestoreLoadError(err instanceof Error ? err.message : 'تعذر تحميل مساحة العمل.');
        handleFirestoreError(err, OperationType.LIST, 'workspaces');
      }
    );

    const unsubPlans = onSnapshot(
      query(collection(db, 'plans'), limit(30)),
      (snap) => setPlans(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPlan, 'id'>) }))),
      () => {}
    );

    const unsubOffers = onSnapshot(
      query(collection(db, 'offers'), limit(50)),
      (snap) => setOffers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PromoOffer, 'id'>) }))),
      () => {}
    );

    const unsubBank = onSnapshot(
      doc(db, 'platformSettings', 'billing'),
      (snap) => {
        if (snap.exists()) setBillingSettings(snap.data() as PlatformBillingSettings);
      },
      () => {}
    );

    const unsubLibrary = onSnapshot(
      doc(db, 'platformSettings', 'notes_library'),
      (snap) => {
        if (snap.exists()) {
          setNotesLibrary(loadSavedLibraryWithUpdates(snap.data()));
        } else {
          setNotesLibrary(DEFAULT_NOTES_LIBRARY_V5);
        }
      },
      () => {}
    );

    return () => {
      unsubWs();
      unsubPlans();
      unsubOffers();
      unsubBank();
      unsubLibrary();
    };
  }, [authReady, user]);

  // Direct fallback listener for profile.activeWorkspaceId if workspaces list didn't include it yet
  useEffect(() => {
    if (!authReady || !user || !profile?.activeWorkspaceId) return;
    const wsId = profile.activeWorkspaceId;
    if (allWorkspaces.some((w) => w.id === wsId)) return;
    const unsubDirectWs = onSnapshot(
      doc(db, 'workspaces', wsId),
      (snap) => {
        if (snap.exists()) {
          const ws = { id: snap.id, ...(snap.data() as Omit<Workspace, 'id'>) };
          setAllWorkspaces((prev) => (prev.some((w) => w.id === ws.id) ? prev : [...prev, ws]));
          setActiveWorkspaceId((curr) => curr || ws.id);
        }
      },
      () => {}
    );
    return unsubDirectWs;
  }, [authReady, user, profile?.activeWorkspaceId, allWorkspaces]);

  // Subscribe to workspace-scoped reports, clients, and custom phrasebook
  useEffect(() => {
    if (!authReady || !user || !activeWorkspaceId) return;

    const repPath = `workspaces/${activeWorkspaceId}/reports`;
    const unsubRep = onSnapshot(
      query(collection(db, repPath), orderBy('updatedAt', 'desc'), limit(100)),
      { includeMetadataChanges: true },
      (snap) => {
        setReports(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InspectionReport, 'id'>) })));
        const pendingIds = new Set<string>();
        snap.docs.forEach((d) => {
          if (d.metadata.hasPendingWrites) pendingIds.add(d.id);
        });
        setPendingReportIds(pendingIds);
        setReportsHasPendingWrites(snap.metadata.hasPendingWrites || pendingIds.size > 0);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, repPath)
    );

    const cliPath = `workspaces/${activeWorkspaceId}/clients`;
    const unsubCli = onSnapshot(
      query(collection(db, cliPath), orderBy('updatedAt', 'desc'), limit(100)),
      (snap) => setClients(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClientRecord, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, cliPath)
    );

    const phrPath = `workspaces/${activeWorkspaceId}/phrasebook`;
    const unsubPhr = onSnapshot(
      query(collection(db, phrPath), limit(100)),
      (snap) =>
        setCustomPhrasebook(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PhrasebookTemplate, 'id'>) }))),
      (err) => handleFirestoreError(err, OperationType.LIST, phrPath)
    );

    return () => {
      unsubRep();
      unsubCli();
      unsubPhr();
    };
  }, [authReady, user, activeWorkspaceId]);

  const activeWorkspace = useMemo(
    () => allWorkspaces.find((w) => w.id === activeWorkspaceId) || allWorkspaces[0] || null,
    [allWorkspaces, activeWorkspaceId]
  );

  // Deleted reports leave every list; the settings page shows them
  const reports = useMemo(() => allReports.filter((r) => !r.trashedAt), [allReports]);
  const deletedReports = useMemo(() => allReports.filter((r) => r.trashedAt), [allReports]);
  const canDelete = Boolean(profile && activeWorkspace && activeWorkspace.ownerId === profile.uid);
  const purgeTried = useRef(new Set<string>());
  useEffect(() => {
    if (!canDelete) return;
    for (const r of deletedReports) {
      if (trashDaysLeft(r) !== 0 || purgeTried.current.has(r.id)) continue;
      purgeTried.current.add(r.id);
      // The server checks the date again; what it refuses stays until someone decides
      setReportState(r, 'purge', true).catch(() => {});
    }
  }, [deletedReports, canDelete]);
  // Active monthly subscription of the current workspace → unlocks subscriber-only features everywhere
  const subscriptionStatus = useMemo(() => getSubscriptionStatus(activeWorkspace, plans), [activeWorkspace, plans]);
  useEffect(() => {
    setSubscriberActive(subscriptionStatus.isSubscriber);
    if (!subscriptionStatus.expiresAtMs || !subscriptionStatus.isSubscriber) return;
    // Lock again the moment the 30-day period ends, even if the app stays open
    const msLeft = subscriptionStatus.expiresAtMs - Date.now();
    if (msLeft > 2147483000) return;
    const t = window.setTimeout(() => setSubscriberActive(false), Math.max(0, msLeft));
    return () => window.clearTimeout(t);
  }, [subscriptionStatus.isSubscriber, subscriptionStatus.expiresAtMs]);

  const activeReport = useMemo(
    () => reports.find((r) => r.id === activeReportId) || null,
    [reports, activeReportId]
  );

  // 1. Public Info Pages, Client Portal, or Verification Lookup (No login required!)
  if (publicRoute) {
    if (publicRoute.mode === 'info') {
      return (
        <>
          <PublicInfoPages
            page={publicRoute.page}
            plans={plans}
            offers={offers}
            isAuthenticated={Boolean(user)}
            onBack={() => navigatePublic(null)}
            onNavigatePage={(p) => navigatePublic({ mode: 'info', page: p })}
          />
          <OfflineIndicator />
        </>
      );
    }
    return (
      <>
        <PublicPortalView
          mode={publicRoute.mode}
          initialCode={publicRoute.code}
          onExitPublic={() => navigatePublic(null)}
          onSwitchMode={(mode, code) => navigatePublic({ mode, code })}
        />
        <OfflineIndicator />
      </>
    );
  }

  // 2. Auth Loading State (Wait for BOTH profile AND workspaces before deciding onboarding!)
  if (!authReady || (user && (!profileLoaded || !workspacesLoaded))) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center">
        <div className="text-center space-y-2">
          <div className="text-lg font-display font-bold text-[#0F172A]">مدوّن — المكتب</div>
          <div className="text-xs text-[#64748B]">جاري تجهيز مساحة العمل والذاكرة المحلية...</div>
        </div>
      </div>
    );
  }

  // 2.5. Firestore Load Error Screen (Never fall through to OnboardingScreen on permission errors!)
  if (user && firestoreLoadError) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-[#E2E8F0] rounded-2xl p-6 text-center space-y-4 shadow-sm">
          <div className="text-base font-display font-bold text-[#DC2626]">
            تعذر الاتصال بقاعدة البيانات
          </div>
          <p className="text-xs text-[#475569] leading-relaxed">
            لم نتمكن من تحميل بيانات حسابك أو مساحة العمل بسبب صلاحيات قاعدة البيانات أو الاتصال.
          </p>
          <div className="text-[11px] font-mono text-[#64748B] bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl p-2.5 break-all" dir="ltr">
            {firestoreLoadError}
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full min-h-[44px] rounded-xl bg-[#0F5C4D] hover:bg-[#0B463B] text-white text-xs font-bold"
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  // 3. Unauthenticated Sign-In Screen
  if (!user) {
    return (
      <>
        <AuthScreen onOpenVerify={() => navigatePublic({ mode: 'verify' })} />
        <OfflineIndicator />
      </>
    );
  }

  // 4. First-Time Locked Engineer Identity Onboarding
  if (!profile || !activeWorkspace) {
    return (
      <>
        <OnboardingScreen
          user={user}
          onComplete={(newProfile, newWs) => {
            setProfile(newProfile);
            setAllWorkspaces([newWs]);
            setActiveWorkspaceId(newWs.id);
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  const handleAcceptInvite = async (ws: Workspace) => {
    if (!user?.email) return;
    setAcceptingInvite(ws.id);
    try {
      await acceptWorkspaceInvite(ws, profile, user.email);
      setActiveWorkspaceId(ws.id);
      showToast(`انضممت إلى فريق «${ws.companyName || ws.name}»`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر قبول الدعوة');
    } finally {
      setAcceptingInvite(null);
    }
  };

  const handleSwitchWorkspace = (wsId: string) => {
    setActiveWorkspaceId(wsId);
    setActiveReportId(null);
    setActiveWorkspace(profile.uid, wsId).catch(() => {});
  };

  const invitesBanner =
    teamInvites.length > 0 ? (
      <div className="no-print fixed top-3 left-3 right-3 sm:left-auto sm:right-6 sm:max-w-md z-50 space-y-2">
        {teamInvites.map((ws) => (
          <div
            key={ws.id}
            className="bg-white dark:bg-[#131C24] border border-[#0F5C4D]/40 rounded-2xl shadow-lg p-4 flex items-center justify-between gap-3"
          >
            <div className="text-xs text-[#0F172A] dark:text-[#F1F5F9] leading-relaxed">
              <div className="font-semibold">دعوة للانضمام إلى فريق «{ws.companyName || ws.name}»</div>
              <div className="text-[#64748B] dark:text-[#94A3B8]">تعمل فاحصًا ضمن حسابهم ورصيدهم.</div>
            </div>
            <button
              type="button"
              disabled={acceptingInvite !== null}
              onClick={() => handleAcceptInvite(ws)}
              className="shrink-0 min-h-[40px] px-4 rounded-xl bg-[#0F5C4D] text-white text-xs font-semibold disabled:opacity-50"
            >
              {acceptingInvite === ws.id ? '...' : 'قبول'}
            </button>
          </div>
        ))}
      </div>
    ) : null;

  // 4.5. Mobile Field App Mode («مدوّن — الميدان»)
  if (appMode === 'field') {
    return (
      <>
        {invitesBanner}
        <FieldAppShell
          profile={profile}
          workspace={activeWorkspace}
          reports={reports}
          clients={clients}
          customPhrasebook={customPhrasebook}
          notesLibrary={notesLibrary}
          hasPendingServerWrites={reportsHasPendingWrites}
          pendingReportIds={pendingReportIds}
          onSwitchToDesktop={() => switchAppMode('desktop')}
          onToast={showToast}
          workspaces={allWorkspaces}
          onSwitchWorkspace={handleSwitchWorkspace}
        />
        {toast && (
          <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] sm:top-16 sm:bottom-auto left-4 right-4 sm:left-auto sm:right-4 sm:max-w-sm z-50 no-print pointer-events-none bg-[#0F172A] dark:bg-[#F1F5F9] text-white dark:text-[#0F172A] text-xs font-medium px-4 py-3 rounded-xl shadow-lg text-center">
            {toast}
          </div>
        )}
      </>
    );
  }

  // 5. Authenticated Desktop Atelier Shell
  const navItems: { id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'reports', label: 'تقارير الفحص', icon: FileText },
    { id: 'clients', label: 'العملاء والمتابعة', icon: Users },
    { id: 'phrasebook', label: 'قاموس الملاحظات', icon: BookOpen },
    { id: 'billing', label: 'الاشتراك والرصيد', icon: CreditCard },
    { id: 'settings', label: 'الإعدادات', icon: Settings },
  ];

  if (isPlatformOwner) {
    navItems.push({ id: 'admin', label: 'إدارة المنصة', icon: Shield });
  }

  const breadcrumbLabel: Record<AppTab, string> = {
    reports: activeReport ? `تقارير الفحص / ${activeReport.title}` : 'تقارير الفحص',
    clients: 'العملاء وزيارات المتابعة',
    phrasebook: 'قاموس الملاحظات الهندسية',
    billing: 'الاشتراكات والباقات والحوالة البنكية',
    settings: 'الإعدادات ونصوص التقرير الافتراضية',
    admin: 'لوحة إدارة مالك المنصة',
  };

  const openIdentityModal = () => {
    setReqFullName(profile.fullName);
    setReqSceNumber(profile.sceNumber);
    setReqPhone(profile.phone);
    setReqReason('');
    setShowIdentityModal(true);
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex text-[#0F172A]">
      {invitesBanner}
      {/* Fixed Right RTL Sidebar (260px) */}
      <aside className="no-print w-[260px] bg-white border-l border-[#E2E8F0] flex flex-col justify-between shrink-0 sticky top-0 h-screen">
        <div>
          <div className="h-16 px-5 border-b border-[#E2E8F0] flex items-center justify-between">
            <span className="text-base font-display font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
              مدوّن — المكتب
            </span>
          </div>

          <div className="p-3">
            <div className="px-3 py-2.5 mb-2 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0]">
              <div className="text-xs font-semibold text-[#0F172A] truncate">م. {profile.fullName}</div>
              <div className="text-[11px] text-[#64748B] mt-0.5 flex items-center justify-between">
                <span>الرصيد المتبقي</span>
                <span className="font-mono font-semibold text-[#0F5C4D] tabular-nums">
                  {subscriptionStatus.usableCredits} تقرير
                </span>
              </div>
              {allWorkspaces.length > 1 && (
                <select
                  value={activeWorkspace.id}
                  onChange={(e) => handleSwitchWorkspace(e.target.value)}
                  className="mt-2 w-full px-2 py-1.5 rounded-lg border border-[#CBD5E1] bg-white text-[11px] text-[#0F172A]"
                  aria-label="الحساب"
                >
                  {allWorkspaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.ownerId === profile.uid ? `حسابي (${w.name})` : `فريق ${w.companyName || w.name}`}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      if (item.id !== 'reports') setActiveReportId(null);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#0F5C4D] text-white'
                        : 'text-[#334155] hover:bg-[#F1F4F6] hover:text-[#0F172A]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => navigatePublic({ mode: 'verify' })}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-[#475569] hover:bg-[#F1F4F6] hover:text-[#0F172A] transition-colors whitespace-nowrap"
              >
                <Search className="w-4 h-4 shrink-0" />
                <span>التحقق من تقرير عميل</span>
              </button>
            </nav>
          </div>
        </div>

        {/* Bottom Profile, Field Mode Switch & Desktop PWA Install */}
        <div className="p-3 border-t border-[#E2E8F0] space-y-2">
          <button
            type="button"
            onClick={() => switchAppMode('field')}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-[#0F5C4D]/10 text-[#0F5C4D] hover:bg-[#0F5C4D]/15 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Smartphone className="w-3.5 h-3.5 shrink-0" />
            <span>فتح وضع الميدان (الجوال)</span>
          </button>

          <PWAInstallButton />

          <div className="px-2 py-1.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={openIdentityModal}
              className="min-w-0 text-right flex-1 rounded-lg px-1.5 py-1 hover:bg-[#F1F4F6] transition-colors"
              title="عرض الهوية المهنية المقفلة"
            >
              <div className="text-xs font-semibold text-[#0F172A] truncate flex items-center gap-1">
                <span className="truncate">م. {profile.fullName}</span>
                <Lock className="w-3 h-3 text-[#64748B] shrink-0" />
              </div>
              <div className="text-[11px] font-mono text-[#64748B] truncate">SCE {profile.sceNumber}</div>
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="p-2 rounded-lg text-[#64748B] hover:bg-[#FEF2F2] hover:text-[#DC2626] shrink-0"
              title="تسجيل الخروج"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Contextual Top Header */}
        <header className="no-print h-16 px-6 bg-white border-b border-[#E2E8F0] flex items-center justify-between gap-4 shrink-0">
          <div className="text-xs font-medium text-[#475569] truncate">{breadcrumbLabel[activeTab]}</div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs text-[#64748B] whitespace-nowrap">
              {activeWorkspace.planName}
            </span>
          </div>
        </header>

        {/* Active Viewport */}
        <div className="flex-1 p-6 overflow-x-hidden">
          {activeTab === 'reports' && activeReport ? (
            <ReportStudio
              workspace={activeWorkspace}
              profile={profile}
              report={activeReport}
              customPhrasebook={customPhrasebook}
              notesLibrary={notesLibrary}
              onBack={() => setActiveReportId(null)}
              onOpenPublicReport={(code) => navigatePublic({ mode: 'report', code })}
              onNavigateBilling={() => {
                setActiveReportId(null);
                setActiveTab('billing');
              }}
              onToast={showToast}
            />
          ) : activeTab === 'reports' ? (
            <ReportsDashboard
              workspace={activeWorkspace}
              profile={profile}
              reports={reports}
              clients={clients}
              notesLibrary={notesLibrary}
              onOpenReport={(id) => setActiveReportId(id)}
              onOpenPublicReport={(code) => navigatePublic({ mode: 'report', code })}
              onNavigateBilling={() => setActiveTab('billing')}
              onToast={showToast}
            />
          ) : activeTab === 'clients' ? (
            <ClientsView
              workspace={activeWorkspace}
              clients={clients}
              reports={reports}
              onOpenReport={(id) => {
                setActiveTab('reports');
                setActiveReportId(id);
              }}
              onToast={showToast}
            />
          ) : activeTab === 'phrasebook' ? (
            <PhrasebookView
              workspace={activeWorkspace}
              customTemplates={customPhrasebook}
              notesLibrary={notesLibrary}
              onToast={showToast}
            />
          ) : activeTab === 'billing' ? (
            <BillingView
              workspace={activeWorkspace}
              profile={profile}
              plans={plans}
              offers={offers}
              billingSettings={billingSettings}
              onToast={showToast}
            />
          ) : activeTab === 'settings' ? (
            <ReportSettingsView
              profile={profile}
              onOpenIdentityModal={openIdentityModal}
              onToast={showToast}
              notesLibrary={notesLibrary}
              deletedReports={deletedReports}
              canDelete={canDelete}
              workspace={activeWorkspace}
              onOpenBilling={() => setActiveTab('billing')}
            />
          ) : activeTab === 'admin' && isPlatformOwner ? (
            <PlatformAdminConsole
              adminUid={user.uid}
              plans={plans}
              offers={offers}
              billingSettings={billingSettings}
              notesLibrary={notesLibrary}
              onToast={showToast}
            />
          ) : null}
        </div>

        <SiteFooter maxWidthClass="max-w-none" />
      </div>

      {/* Locked Engineer Identity Modal (Read-only + Change Request to Platform Owner) */}
      {showIdentityModal && (
        <div className="fixed inset-0 z-50 no-print bg-[#0F172A]/45 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white border border-[#E2E8F0] rounded-2xl w-full max-w-md p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#0F5C4D]" />
                <h3 className="text-base font-display font-bold text-[#0F172A]">هوية المهندس المقفلة</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowIdentityModal(false)}
                className="p-1.5 rounded-lg text-[#475569] hover:bg-[#F1F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E2E8F0] space-y-2.5 text-xs">
              <div>
                <span className="text-[#64748B] block">الاسم الكامل</span>
                <span className="font-semibold text-[#0F172A]">م. {profile.fullName}</span>
              </div>
              <div>
                <span className="text-[#64748B] block">رقم عضوية الهيئة السعودية للمهندسين</span>
                <span className="font-mono font-semibold text-[#0F5C4D]">{profile.sceNumber}</span>
              </div>
              <div>
                <span className="text-[#64748B] block">رقم الجوال</span>
                <span dir="ltr" className="font-mono font-semibold text-[#0F172A]">{profile.phone}</span>
              </div>
              <p className="text-[11px] text-[#64748B] pt-1 border-t border-[#E2E8F0]">
                تظهر هذه البيانات تلقائياً في ترويسة كل تقرير ولا يمكن تعديلها إلا عبر مالك المنصة.
              </p>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!reqReason.trim()) return;
                setSubmittingIdReq(true);
                try {
                  await submitIdentityChangeRequest({
                    profile,
                    requestedFullName: reqFullName.trim() || profile.fullName,
                    requestedSceNumber: reqSceNumber.trim() || profile.sceNumber,
                    requestedPhone: reqPhone.trim() || profile.phone,
                    reason: reqReason.trim(),
                  });
                  setShowIdentityModal(false);
                  showToast('تم إرسال طلب تعديل البيانات إلى مالك المنصة');
                } catch {
                  showToast('تعذر إرسال طلب التعديل');
                } finally {
                  setSubmittingIdReq(false);
                }
              }}
              className="space-y-3 pt-2 border-t border-[#E2E8F0]"
            >
              <div className="text-xs font-semibold text-[#0F172A]">طلب تعديل البيانات من مالك المنصة</div>
              <input
                type="text"
                value={reqFullName}
                onChange={(e) => setReqFullName(e.target.value)}
                placeholder="الاسم المطلوب"
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  dir="ltr"
                  value={reqSceNumber}
                  onChange={(e) => setReqSceNumber(e.target.value)}
                  placeholder="رقم العضوية"
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
                />
                <input
                  type="tel"
                  dir="ltr"
                  value={reqPhone}
                  onChange={(e) => setReqPhone(e.target.value)}
                  placeholder="05XXXXXXXX"
                  className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs font-mono text-left"
                />
              </div>
              <input
                type="text"
                required
                value={reqReason}
                onChange={(e) => setReqReason(e.target.value)}
                placeholder="سبب التعديل (مثال: تصحيح إملائي أو تحديث الجوال)..."
                className="w-full px-3 py-2 rounded-xl border border-[#CBD5E1] text-xs"
              />
              <button
                type="submit"
                disabled={submittingIdReq}
                className="w-full py-2 rounded-xl bg-[#0F5C4D] text-white text-xs font-medium hover:bg-[#0B463B] disabled:opacity-50"
              >
                {submittingIdReq ? 'جاري الإرسال...' : 'إرسال طلب التعديل للإدارة'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Quiet Toast Feedback */}
      {toast && (
        <div className="fixed bottom-5 left-5 z-50 no-print bg-[#0F172A] text-white text-xs font-medium px-4 py-3 rounded-xl shadow-lg">
          {toast}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MudawwinAppShell />
    </ErrorBoundary>
  );
}
