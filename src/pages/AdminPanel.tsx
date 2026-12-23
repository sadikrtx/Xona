import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Ban,
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  DatabaseBackup,
  Download,
  Eye,
  FileSearch,
  Globe,
  KeyRound,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Loader2,
  LogOut,
  Menu,
  MoreVertical,
  PhoneCall,
  Plug,
  Rocket,
  Search,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { AdminAbuseMonitorView } from '../components/admin/AdminAbuseMonitorView';
import { AdminAuditLogView } from '../components/admin/AdminAuditLogView';
import { AdminBillingOrdersView } from '../components/admin/AdminBillingOrdersView';
import { AdminCallsView } from '../components/admin/AdminCallsView';
import { AdminConnectionsView } from '../components/admin/AdminConnectionsView';
import { AdminDemoAnalyticsView } from '../components/admin/AdminDemoAnalyticsView';
import { AdminLaunchControlsView } from '../components/admin/AdminLaunchControlsView';
import { AdminPlansView } from '../components/admin/AdminPlansView';
import { AdminSettingsView } from '../components/admin/AdminSettingsView';
import { AdminSupportCallCenter, getCallKey } from '../components/admin/AdminSupportCallCenter';
import { AdminSupportTicketsView } from '../components/admin/AdminSupportTicketsView';
import { AdminSystemHealthView } from '../components/admin/AdminSystemHealthView';
import { AdminTenantReadOnlyView } from '../components/admin/AdminTenantReadOnlyView';
import { BrandWordmark } from '../components/BrandWordmark';
import { DevelopedByFooter } from '../components/DevelopedByFooter';
import { CountUpNumber } from '../components/CountUpNumber';
import { ThemeToggle } from '../components/ThemeToggle';
import { ActionMenuPopover } from '../components/ui/ActionMenuPopover';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { useAdminHealthProbes } from '../hooks/useAdminHealthProbes';
import {
  computeAdminRevenueSummary,
  evaluateTenantHealthWarnings,
} from '../lib/adminAuditUtils';
import {
  buildTenantsCsv,
  computeChurnMetrics,
  DEMO_TENANT_ID,
  downloadCsvFile,
  logAdminAudit,
  seedTestEnvironmentDemoTenants,
  SYSTEM_HEALTH_SCOPE_LABELS,
} from '../lib/adminOpsUtils';
import {
  DEFAULT_PAYVERIFY_BASE_URL,
  DEFAULT_PAYVERIFY_WEB_URL,
  executePlanDedupeAndCanonicalSync,
  formatBnBdt,
  formatBnDateTime,
  formatBnNumber,
  getAuditActionMeta,
  getOrderStatusMeta,
  manualAdjustTenantMinutesTx,
  migrateLegacyPayVerifySettings,
  normalizeBillingPlanDoc,
  syncPublicPlansCatalogSnapshot,
} from '../lib/billingUtils';
import {
  ACTIVE_FIREBASE_PROJECT_ID,
  APP_ENV,
  DEFAULT_WORKER_URL_FOR_ENV,
  IS_PRODUCTION,
  IS_TEST,
  isProductionWorkerUrl,
} from '../lib/environment';
import { DEFAULT_LAUNCH_SETTINGS, evaluatePublicDemoAvailability } from '../lib/launchDefaults';
import { DEFAULT_TRIAL_MINUTES } from '../lib/securityUtils';
import {
  answerIncomingCallTx,
  declineIncomingCallTx,
  endAnsweredCallTx,
  getTimestampMs,
  INCOMING_RING_TIMEOUT_MS,
  releaseAnsweredCallLockTx,
  timeoutIncomingCallTx,
} from '../lib/staffUtils';
import { createMerchantSupportTicket } from '../lib/supportAssistantUtils';
import { SUPPORT_TENANT_ID } from '../lib/supportKnowledge';
import {
  formatDurationDigits,
  getCallTimestampMs,
  parseDateValue,
} from '../lib/callHistoryUtils';
import {
  adminDb as db,
  handleAdminFirestoreError as handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  formatBanglaDate,
  formatBanglaDateTime,
  formatTodayBanglaWithWeekday,
  getPlanLabel,
  getStatusLabel,
  toBanglaNumber,
  type AdminAuditLogRecord,
  type AdminTabId,
  type BillingAuditRecord,
  type BillingOrderRecord,
  type IncomingCallRecord,
  type TenantCallRecord,
  type TenantRecord,
} from '../types/xona';

const ADMIN_TABS: {
  id: AdminTabId;
  label: string;
  mobileLabel: string;
  icon: typeof LayoutDashboard;
}[] = [
  { id: 'dashboard', label: 'ড্যাশবোর্ড', mobileLabel: 'ড্যাশবোর্ড', icon: LayoutDashboard },
  { id: 'customers', label: 'কাস্টমার', mobileLabel: 'কাস্টমার', icon: Users },
  { id: 'calls', label: 'কল', mobileLabel: 'কল', icon: PhoneCall },
  { id: 'billing', label: 'মিনিট ও বিলিং', mobileLabel: 'বিলিং', icon: CreditCard },
  { id: 'plans', label: 'প্যাকেজ', mobileLabel: 'প্যাকেজ', icon: Layers },
  { id: 'connections', label: 'কানেকশন', mobileLabel: 'কানেকশন', icon: Plug },
  { id: 'launch', label: 'লঞ্চ কন্ট্রোল', mobileLabel: 'লঞ্চ', icon: Rocket },
  { id: 'demo', label: 'ডেমো বিশ্লেষণ', mobileLabel: 'ডেমো', icon: Sparkles },
  { id: 'tickets', label: 'সাপোর্ট টিকিট', mobileLabel: 'টিকিট', icon: LifeBuoy },
  { id: 'abuse', label: 'ঝুঁকি ও অপব্যবহার', mobileLabel: 'ঝুঁকি', icon: ShieldAlert },
  { id: 'health', label: 'সিস্টেম স্বাস্থ্য', mobileLabel: 'স্বাস্থ্য', icon: Activity },
  { id: 'audit', label: 'অডিট লগ', mobileLabel: 'অডিট', icon: FileSearch },
  { id: 'settings', label: 'সেটিংস', mobileLabel: 'সেটিংস', icon: Settings },
];

const MOBILE_PRIMARY_TAB_IDS: AdminTabId[] = ['dashboard', 'customers', 'calls', 'billing'];

function getDhakaDayKey(date: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate(),
    ).padStart(2, '0')}`;
  }
}

type CustomerFilterMode = 'all' | 'active' | 'suspended' | 'zero_balance' | 'widget_live' | 'system';
type CustomerSortMode = 'newest' | 'balance_desc' | 'balance_asc' | 'name';

function parseRawOrder(
  id: string,
  tenantId: string,
  raw: Record<string, unknown>,
): BillingOrderRecord {
  const snapRaw = (raw.planSnapshot || {}) as Record<string, unknown>;
  const mins = Number(snapRaw.minutes) || 0;
  const bonus = Number(snapRaw.bonusMinutes) || 0;
  return {
    id,
    orderId: typeof raw.orderId === 'string' ? raw.orderId : id,
    tenantId,
    tenantName: typeof raw.tenantName === 'string' ? raw.tenantName : undefined,
    planId: typeof raw.planId === 'string' ? raw.planId : '',
    planSnapshot: {
      name: typeof snapRaw.name === 'string' ? snapRaw.name : 'প্যাকেজ',
      minutes: mins,
      bonusMinutes: bonus,
      totalMinutes: Number(snapRaw.totalMinutes) || mins + bonus,
      priceBdt: Number(snapRaw.priceBdt) || Number(raw.amountBdt) || 0,
      validityDays: Number(snapRaw.validityDays) || 0,
    },
    amountBdt: Number(raw.amountBdt) || 0,
    status: (raw.status as BillingOrderRecord['status']) || 'pending',
    creditedMinutes: Number(raw.creditedMinutes) || 0,
    refundedMinutes: Number(raw.refundedMinutes) || 0,
    createdByUid: typeof raw.createdByUid === 'string' ? raw.createdByUid : '',
    createdAt: (raw.createdAt as BillingOrderRecord['createdAt']) ?? null,
    paidAt: (raw.paidAt as BillingOrderRecord['paidAt']) ?? null,
    refundedAt: (raw.refundedAt as BillingOrderRecord['refundedAt']) ?? null,
  };
}

function parseRawCall(
  id: string,
  tenantId: string,
  raw: Record<string, unknown>,
): TenantCallRecord {
  return {
    id,
    tenantId,
    source: (raw.source as TenantCallRecord['source']) || 'widget',
    status: (raw.status as TenantCallRecord['status']) || 'completed',
    customerPhone: typeof raw.customerPhone === 'string' ? raw.customerPhone : null,
    customerName: typeof raw.customerName === 'string' ? raw.customerName : null,
    startedAt: (raw.startedAt as TenantCallRecord['startedAt']) ?? null,
    endedAt: (raw.endedAt as TenantCallRecord['endedAt']) ?? null,
    durationSeconds: Math.max(0, Math.round(Number(raw.durationSeconds) || 0)),
    minutesUsed: Math.max(0, Number(raw.minutesUsed) || 0),
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    unanswered: Array.isArray(raw.unanswered)
      ? raw.unanswered.filter((q): q is string => typeof q === 'string')
      : [],
  };
}

export function AdminPanel() {
  const { tab: paramTab, subtab: paramSubtab } = useParams<{ tab?: string; subtab?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const routeSegments = useMemo(() => {
    const trimmed = location.pathname.replace(/^\/admin\/?/, '').replace(/\/+$/, '');
    if (!trimmed) return [];
    return trimmed.split('/').filter(Boolean).map((seg) => decodeURIComponent(seg));
  }, [location.pathname]);
  const tab = routeSegments[0] ?? paramTab;
  const subtab = routeSegments[1] ?? paramSubtab;
  const {
    adminAuthReady: authReady,
    adminUser: user,
    isSuperAdmin,
    adminTotpEnabled,
    wrongPortalNotice,
    clearWrongPortalNotice,
    logOutAdmin: logOut,
  } = useAuth();
  const {
    siteName,
    workerUrl,
    activePlans,
    plansLoaded,
    launchSettings,
    demoUsage,
    lastBackupAt,
  } = useSiteSettings();

  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [loadingTenants, setLoadingTenants] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [customerFilter, setCustomerFilter] = useState<CustomerFilterMode>('all');
  const [customerSort, setCustomerSort] = useState<CustomerSortMode>('newest');
  const [adminToast, setAdminToast] = useState<string | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);

  // Shared single source of truth for System Health, PayVerify & Demo availability
  const health = useAdminHealthProbes(Boolean(authReady && user && isSuperAdmin));

  // Real platform-wide metrics (honest 0s when empty)
  const [loadingCallStats, setLoadingCallStats] = useState(true);
  const [todayCallsCount, setTodayCallsCount] = useState(0);
  const [totalCallsCount, setTotalCallsCount] = useState(0);
  const [totalMinutesUsed, setTotalMinutesUsed] = useState(0);
  const [lastCallByTenant, setLastCallByTenant] = useState<Record<string, Date>>({});
  const [callsCountByTenant, setCallsCountByTenant] = useState<Record<string, number>>({});
  const [minutesUsedByTenant, setMinutesUsedByTenant] = useState<Record<string, number>>({});
  const [recentCalls, setRecentCalls] = useState<TenantCallRecord[]>([]);
  const [allRecentCalls, setAllRecentCalls] = useState<TenantCallRecord[]>([]);

  const [loadingOrderStats, setLoadingOrderStats] = useState(true);
  const [allOrders, setAllOrders] = useState<BillingOrderRecord[]>([]);

  // Per-tenant Admin Actions (Block/Unblock, Grant/Deduct minutes, Read-only Impersonation)
  const [statusModalTenant, setStatusModalTenant] = useState<TenantRecord | null>(null);
  const [statusReasonInput, setStatusReasonInput] = useState('');
  const [savingTenantStatus, setSavingTenantStatus] = useState(false);

  const [minuteModalTenant, setMinuteModalTenant] = useState<TenantRecord | null>(null);
  const [minuteMode, setMinuteMode] = useState<'grant' | 'deduct' | ''>('');
  const [minuteAmountInput, setMinuteAmountInput] = useState('');
  const [minuteReasonInput, setMinuteReasonInput] = useState('');
  const [savingMinutesAdjust, setSavingMinutesAdjust] = useState(false);

  const [openRowDangerMenuId, setOpenRowDangerMenuId] = useState<string | null>(null);
  const [drawerDangerMenuOpen, setDrawerDangerMenuOpen] = useState(false);

  const [readOnlyPreviewTenant, setReadOnlyPreviewTenant] = useState<TenantRecord | null>(null);

  // Live Handoff Ringing: Landing Demo (answerable in Super Admin) + All-Tenants Monitor (read-only)
  const demoTenantId = launchSettings.demoTenantId?.trim() || DEMO_TENANT_ID;
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [demoIncomingCalls, setDemoIncomingCalls] = useState<IncomingCallRecord[]>([]);
  const [supportTenantId, setSupportTenantId] = useState<string>(SUPPORT_TENANT_ID);
  const [supportIncomingCalls, setSupportIncomingCalls] = useState<IncomingCallRecord[]>([]);
  const [cgLiveRingingCalls, setCgLiveRingingCalls] = useState<IncomingCallRecord[]>([]);
  const [answeringCallKey, setAnsweringCallKey] = useState<string | null>(null);
  const [decliningCallKey, setDecliningCallKey] = useState<string | null>(null);
  const [endingCallKey, setEndingCallKey] = useState<string | null>(null);
  const answeringDemoCall = answeringCallKey !== null;
  const decliningDemoCall = decliningCallKey !== null;

  const prevRingingKeysRef = useRef<Set<string>>(new Set());
  const prevAnsweredKeysRef = useRef<Set<string>>(new Set());
  const endingLocallyKeysRef = useRef<Set<string>>(new Set());
  const micReleasingKeysRef = useRef<Set<string>>(new Set());
  const demoTimeoutHandledRef = useRef<Set<string>>(new Set());
  const supportTimeoutHandledRef = useRef<Set<string>>(new Set());

  const showToast = (msg: string) => {
    setAdminToast(msg);
    window.setTimeout(() => {
      setAdminToast((prev) => (prev === msg ? null : prev));
    }, 3800);
  };

  useEffect(() => {
    if (!wrongPortalNotice) return;
    showToast(wrongPortalNotice);
    clearWrongPortalNotice();
  }, [wrongPortalNotice, clearWrongPortalNotice]);

  useEffect(() => {
    if (tab && !ADMIN_TABS.some((t) => t.id === tab)) {
      showToast('অ্যাডমিন প্যানেলের নির্ধারিত অংশটি পাওয়া যায়নি — ড্যাশবোর্ডে ফিরিয়ে আনা হয়েছে।');
      navigate('/admin', { replace: true });
    }
  }, [tab, navigate]);

  const activeTab: AdminTabId = ADMIN_TABS.some((t) => t.id === tab)
    ? (tab as AdminTabId)
    : 'dashboard';

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeTab]);

  const bootstrappedProjectRef = useRef(false);

  // One-time non-destructive bootstrap for fresh project when Super Admin first signs in.
  // Production keeps real merchants, packages, and saved settings completely untouched.
  // TEST never copies production Worker/PayVerify defaults and seeds only test/demo tenants when empty.
  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin || bootstrappedProjectRef.current) return;
    bootstrappedProjectRef.current = true;

    void (async () => {
      try {
        // 0. Normalize settings/superAdmins emails to lowercase so Firestore rules match reliably
        try {
          const superAdminsRef = doc(db, 'settings', 'superAdmins');
          const superAdminsSnap = await getDoc(superAdminsRef);
          if (superAdminsSnap.exists()) {
            const rawEmails = superAdminsSnap.data()?.emails;
            if (Array.isArray(rawEmails)) {
              const normalizedEmails = Array.from(
                new Set(
                  rawEmails
                    .filter((e): e is string => typeof e === 'string')
                    .map((e) => e.trim().toLowerCase())
                    .filter((e) => e.length >= 3 && e.length <= 254),
                ),
              ).slice(0, 50);
              const needsNormalize =
                normalizedEmails.length !== rawEmails.length ||
                rawEmails.some((e, i) => typeof e !== 'string' || e !== normalizedEmails[i]);
              if (needsNormalize && normalizedEmails.length > 0) {
                await updateDoc(superAdminsRef, { emails: normalizedEmails });
              }
            }
          }
        } catch {
          // Best-effort normalization only
        }

        // 1. Ensure settings/site exists with env-safe defaults (TEST never defaults to prod Worker URL)
        const siteRef = doc(db, 'settings', 'site');
        const siteSnap = await getDoc(siteRef);
        if (!siteSnap.exists()) {
          await setDoc(siteRef, {
            siteName: 'Xona',
            workerUrl: DEFAULT_WORKER_URL_FOR_ENV,
            trialMinutes: DEFAULT_TRIAL_MINUTES,
            updatedAt: serverTimestamp(),
          });
        } else {
          const siteData = siteSnap.data() as Record<string, unknown>;
          const patch: Record<string, unknown> = {};
          if (typeof siteData.siteName !== 'string' || !siteData.siteName.trim()) {
            patch.siteName = 'Xona';
          }
          const existingWorker = typeof siteData.workerUrl === 'string' ? siteData.workerUrl.trim() : '';
          if (!existingWorker || (IS_TEST && isProductionWorkerUrl(existingWorker))) {
            patch.workerUrl = DEFAULT_WORKER_URL_FOR_ENV;
          }
          if (typeof siteData.trialMinutes !== 'number') {
            patch.trialMinutes = DEFAULT_TRIAL_MINUTES;
          }
          if (Object.keys(patch).length > 0) {
            patch.updatedAt = serverTimestamp();
            await setDoc(siteRef, patch, { merge: true });
          }
        }

        // 2. On PRODUCTION only, ensure settings/payment exists (never clobbers existing doc).
        // On TEST, keep PayVerify OFF until Super Admin explicitly saves the TEST PayVerify store.
        if (IS_PRODUCTION) {
          const paymentRef = doc(db, 'settings', 'payment');
          const paymentSnap = await getDoc(paymentRef);
          if (!paymentSnap.exists()) {
            await setDoc(paymentRef, {
              payVerifyEnabled: true,
              payBaseUrl: DEFAULT_PAYVERIFY_BASE_URL,
              payWebUrl: DEFAULT_PAYVERIFY_WEB_URL,
              environment: 'production',
              updatedAt: serverTimestamp(),
            });
          }
        }

        // 2b. Migrate any legacy PayVerify secrets/config into Super-Admin-only settings/privatePayverify
        //     and scrub any secret fields from settings/site, settings/payment, and settings/paymentSecrets.
        await migrateLegacyPayVerifySettings(db, {
          appEnv: APP_ENV,
          defaultBaseUrl: IS_TEST ? '' : DEFAULT_PAYVERIFY_BASE_URL,
          defaultWebUrl: IS_TEST ? '' : DEFAULT_PAYVERIFY_WEB_URL,
        });

        // 3. Silently seed the 3 canonical active plans ONLY if the collection is completely empty,
        //    or populate settings/plans publicCatalog mirror if plans exist without a public snapshot.
        const plansSnap = await getDocs(query(collection(db, 'plans'), limit(1)));
        if (plansSnap.empty) {
          await executePlanDedupeAndCanonicalSync(db, []);
        } else {
          const settingsPlansSnap = await getDoc(doc(db, 'settings', 'plans'));
          const existingCatalog = settingsPlansSnap.exists()
            ? settingsPlansSnap.data()?.publicCatalog
            : null;
          if (!Array.isArray(existingCatalog) || existingCatalog.length === 0) {
            const activeSnap = await getDocs(
              query(collection(db, 'plans'), where('isActive', '==', true), limit(50)),
            );
            const activeList = activeSnap.docs.map((d) =>
              normalizeBillingPlanDoc(d.id, d.data() as Record<string, unknown>),
            );
            if (activeList.length > 0) {
              await syncPublicPlansCatalogSnapshot(db, activeList);
            }
          }
        }

        // 4. On TEST only: seed ONLY the isolated test/demo tenants if TEST DB has no tenants yet
        if (IS_TEST && user.email) {
          const tenantsSnap = await getDocs(query(collection(db, 'tenants'), limit(1)));
          if (tenantsSnap.empty) {
            await seedTestEnvironmentDemoTenants(db, {
              activePlans: [],
              existingLaunch: DEFAULT_LAUNCH_SETTINGS,
              actorUid: user.uid,
              actorEmail: user.email,
            });
          }
        }
      } catch (err) {
        console.warn(`Initial ${ACTIVE_FIREBASE_PROJECT_ID} admin bootstrap skipped/partial:`, err);
      }
    })();
  }, [authReady, user, isSuperAdmin]);

  // Shared health/PayVerify/demo state is provided by useAdminHealthProbes above.

  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin) return;
    setLoadingTenants(true);

    const tenantsQuery = query(
      collection(db, 'tenants'),
      orderBy('createdAt', 'desc'),
      limit(100),
    );

    const unsubscribe = onSnapshot(
      tenantsQuery,
      (snapshot) => {
        const list: TenantRecord[] = snapshot.docs.map((d) => d.data() as TenantRecord);
        setTenants(list);
        setLoadingTenants(false);
      },
      (error) => {
        setLoadingTenants(false);
        handleFirestoreError(error, OperationType.LIST, 'tenants');
      },
    );

    return () => unsubscribe();
  }, [authReady, user, isSuperAdmin]);

  const tenantIdsKey = useMemo(
    () => tenants.map((t) => t.tenantId).filter(Boolean).sort().join(','),
    [tenants],
  );

  const tenantMap = useMemo(() => {
    const map = new Map<string, TenantRecord>();
    for (const t of tenants) {
      map.set(t.tenantId, t);
    }
    return map;
  }, [tenants]);

  // Canonical merchant list: excludes internal system/demo accounts so Sidebar, Dashboard, Churn & Customers always show the exact same count.
  const systemTenantIds = useMemo(
    () => new Set([DEMO_TENANT_ID, demoTenantId, SUPPORT_TENANT_ID, supportTenantId].filter(Boolean)),
    [demoTenantId, supportTenantId],
  );

  const merchantTenants = useMemo(
    () => tenants.filter((t) => !systemTenantIds.has(t.tenantId)),
    [tenants, systemTenantIds],
  );

  const systemTenants = useMemo(
    () => tenants.filter((t) => systemTenantIds.has(t.tenantId)),
    [tenants, systemTenantIds],
  );

  // Real platform call metrics: today's calls + total calls + minutes used + per-tenant usage + recent 5 calls
  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin) return;
    let active = true;
    setLoadingCallStats(true);

    const computeCallMetrics = (
      rows: { id: string; tenantId: string; data: Record<string, unknown> }[],
    ) => {
      const todayKey = getDhakaDayKey(new Date());
      let todayCount = 0;
      let usedMinutes = 0;
      const lastMap: Record<string, Date> = {};
      const countMap: Record<string, number> = {};
      const minsMap: Record<string, number> = {};
      const parsed: TenantCallRecord[] = [];

      for (const { id, tenantId, data } of rows) {
        const mins = Number(data.minutesUsed);
        const safeMins = Number.isFinite(mins) && mins > 0 ? mins : 0;
        usedMinutes += safeMins;
        if (tenantId) {
          countMap[tenantId] = (countMap[tenantId] || 0) + 1;
          minsMap[tenantId] = (minsMap[tenantId] || 0) + safeMins;
        }
        const dt =
          parseDateValue(data.startedAt as string | undefined) ??
          parseDateValue(data.endedAt as string | undefined) ??
          parseDateValue(data.createdAt as string | undefined);
        if (dt) {
          if (getDhakaDayKey(dt) === todayKey) {
            todayCount += 1;
          }
          if (tenantId) {
            const prev = lastMap[tenantId];
            if (!prev || dt.getTime() > prev.getTime()) {
              lastMap[tenantId] = dt;
            }
          }
        }
        parsed.push(parseRawCall(id, tenantId, data));
      }

      parsed.sort((a, b) => getCallTimestampMs(b) - getCallTimestampMs(a));
      return {
        todayCount,
        totalCount: rows.length,
        usedMinutes,
        lastMap,
        countMap,
        minsMap,
        latest: parsed.slice(0, 5),
        allParsed: parsed.slice(0, 150),
      };
    };

    const cgQuery = query(collectionGroup(db, 'calls'), limit(500));
    const unsub = onSnapshot(
      cgQuery,
      (snap) => {
        if (!active) return;
        const rows = snap.docs
          .filter((d) => d.ref.parent.parent?.parent?.id === 'tenants')
          .map((d) => ({
            id: d.id,
            tenantId: d.ref.parent.parent?.id || '',
            data: d.data() as Record<string, unknown>,
          }));
        const metrics = computeCallMetrics(rows);
        setTodayCallsCount(metrics.todayCount);
        setTotalCallsCount(metrics.totalCount);
        setTotalMinutesUsed(Math.round(metrics.usedMinutes));
        setLastCallByTenant(metrics.lastMap);
        setCallsCountByTenant(metrics.countMap);
        setMinutesUsedByTenant(metrics.minsMap);
        setRecentCalls(metrics.latest);
        setAllRecentCalls(metrics.allParsed);
        setLoadingCallStats(false);
      },
      async () => {
        try {
          const ids = tenantIdsKey ? tenantIdsKey.split(',').filter(Boolean) : [];
          if (ids.length === 0) {
            if (!active) return;
            setTodayCallsCount(0);
            setTotalCallsCount(0);
            setTotalMinutesUsed(0);
            setLastCallByTenant({});
            setCallsCountByTenant({});
            setMinutesUsedByTenant({});
            setRecentCalls([]);
            setAllRecentCalls([]);
            setLoadingCallStats(false);
            return;
          }
          const batches = await Promise.all(
            ids.slice(0, 60).map(async (tid) => {
              const snap = await getDocs(query(collection(db, 'tenants', tid, 'calls'), limit(100)));
              return snap.docs.map((d) => ({
                id: d.id,
                tenantId: tid,
                data: d.data() as Record<string, unknown>,
              }));
            }),
          );
          if (!active) return;
          const metrics = computeCallMetrics(batches.flat());
          setTodayCallsCount(metrics.todayCount);
          setTotalCallsCount(metrics.totalCount);
          setTotalMinutesUsed(Math.round(metrics.usedMinutes));
          setLastCallByTenant(metrics.lastMap);
          setCallsCountByTenant(metrics.countMap);
          setMinutesUsedByTenant(metrics.minsMap);
          setRecentCalls(metrics.latest);
          setAllRecentCalls(metrics.allParsed);
          setLoadingCallStats(false);
        } catch {
          if (!active) return;
          setTodayCallsCount(0);
          setTotalCallsCount(0);
          setTotalMinutesUsed(0);
          setLastCallByTenant({});
          setCallsCountByTenant({});
          setMinutesUsedByTenant({});
          setRecentCalls([]);
          setAllRecentCalls([]);
          setLoadingCallStats(false);
        }
      },
    );

    return () => {
      active = false;
      unsub();
    };
  }, [authReady, user, isSuperAdmin, tenantIdsKey]);

  // Real platform billing metrics: revenue, minutes sold, pending orders, recent 5 orders
  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin) return;
    let active = true;
    setLoadingOrderStats(true);

    const cgQuery = query(collectionGroup(db, 'billingOrders'), limit(500));
    const unsub = onSnapshot(
      cgQuery,
      (snap) => {
        if (!active) return;
        const parsed = snap.docs
          .filter((d) => d.ref.parent.parent?.parent?.id === 'tenants')
          .map((d) =>
            parseRawOrder(
              d.id,
              d.ref.parent.parent?.id || '',
              d.data() as Record<string, unknown>,
            ),
          )
          .sort(
            (a, b) =>
              (parseDateValue(b.createdAt)?.getTime() ?? 0) -
              (parseDateValue(a.createdAt)?.getTime() ?? 0),
          );
        setAllOrders(parsed);
        setLoadingOrderStats(false);
      },
      async () => {
        try {
          const ids = tenantIdsKey ? tenantIdsKey.split(',').filter(Boolean) : [];
          if (ids.length === 0) {
            if (!active) return;
            setAllOrders([]);
            setLoadingOrderStats(false);
            return;
          }
          const batches = await Promise.all(
            ids.slice(0, 60).map(async (tid) => {
              const snap = await getDocs(
                query(collection(db, 'tenants', tid, 'billingOrders'), limit(60)),
              );
              return snap.docs.map((d) =>
                parseRawOrder(d.id, tid, d.data() as Record<string, unknown>),
              );
            }),
          );
          if (!active) return;
          const parsed = batches
            .flat()
            .sort(
              (a, b) =>
                (parseDateValue(b.createdAt)?.getTime() ?? 0) -
                (parseDateValue(a.createdAt)?.getTime() ?? 0),
            );
          setAllOrders(parsed);
          setLoadingOrderStats(false);
        } catch {
          if (!active) return;
          setAllOrders([]);
          setLoadingOrderStats(false);
        }
      },
    );

    return () => {
      active = false;
      unsub();
    };
  }, [authReady, user, isSuperAdmin, tenantIdsKey]);

  const revenueSummary = useMemo(() => computeAdminRevenueSummary(allOrders), [allOrders]);
  const recentOrders = useMemo(() => allOrders.slice(0, 5), [allOrders]);
  const totalMinutesSold = revenueSummary.minutesSoldTotal;
  const pendingOrdersCount = revenueSummary.pendingOrdersCount;

  const healthWarnings = useMemo(
    () => evaluateTenantHealthWarnings(merchantTenants, lastCallByTenant),
    [merchantTenants, lastCallByTenant],
  );

  const churnMetrics = useMemo(() => {
    const msMap: Record<string, number> = {};
    for (const [tid, dt] of Object.entries(lastCallByTenant)) {
      if (dt instanceof Date) msMap[tid] = dt.getTime();
    }
    return computeChurnMetrics(merchantTenants, msMap, Date.now(), [demoTenantId, supportTenantId]);
  }, [merchantTenants, lastCallByTenant, demoTenantId, supportTenantId]);

  const demoAvailability = health.demoAvailability;
  const demoStatusMeta = health.demoStatusMeta;
  const payVerifyStatusMeta = health.payVerifyStatusMeta;
  const payVerifyLoaded = health.payVerifyLoaded;

  const setupAlerts = useMemo(() => {
    const items: {
      id: string;
      severity: 'critical' | 'warning';
      title: string;
      description: string;
      ctaLabel: string;
      targetTab: AdminTabId;
    }[] = [];

    if (!workerUrl.trim()) {
      items.push({
        id: 'missing_worker',
        severity: 'critical',
        title: 'Worker URL সেট করা নেই',
        description:
          'লাইভ কল, উইজেট এমবেড এবং AI ডায়ালার চালু রাখতে কানেকশন ট্যাব থেকে Cloudflare Worker URL যুক্ত করুন।',
        ctaLabel: 'কানেকশন ট্যাবে যান',
        targetTab: 'connections',
      });
    }
    if (plansLoaded && activePlans.length === 0) {
      items.push({
        id: 'missing_plans',
        severity: 'critical',
        title: 'কোনো সক্রিয় মিনিট প্যাকেজ নেই',
        description:
          'কাস্টমাররা বিলিং থেকে রিচার্জ করতে পারবে না যতক্ষণ না অন্তত একটি সক্রিয় প্যাকেজ যুক্ত করা হয়।',
        ctaLabel: 'প্যাকেজ যোগ করুন',
        targetTab: 'plans',
      });
    }
    if (payVerifyLoaded && payVerifyStatusMeta.state !== 'active') {
      items.push({
        id: 'payverify_off',
        severity: 'warning',
        title:
          payVerifyStatusMeta.state === 'configured'
            ? `PayVerify: ${payVerifyStatusMeta.labelBn} (চালু করা হয়নি)`
            : `PayVerify: ${payVerifyStatusMeta.labelBn}`,
        description:
          payVerifyStatusMeta.state === 'configured'
            ? 'PayVerify ক্রেডেনশিয়াল সেট করা আছে, তবে অটোমেটিক পেমেন্ট চালু রাখতে কানেকশন ট্যাব থেকে সক্রিয় করুন।'
            : 'অটোমেটিক বিকাশ/নগদ পেমেন্ট যাচাই চালু করতে কানেকশন ট্যাব থেকে PayVerify কনফিগার ও চালু করুন।',
        ctaLabel: 'কানেকশন ট্যাব',
        targetTab: 'connections',
      });
    }
    return items;
  }, [workerUrl, plansLoaded, activePlans.length, payVerifyLoaded, payVerifyStatusMeta]);

  const unifiedActivityFeed = useMemo(() => {
    const items: {
      id: string;
      kind: 'call' | 'order' | 'signup';
      title: string;
      subtitle: string;
      metaRight: string;
      timeMs: number;
      timeLabel: string;
      targetTab: AdminTabId;
      targetSubtab?: string;
    }[] = [];

    for (const call of recentCalls.slice(0, 6)) {
      const bizName = tenantMap.get(call.tenantId)?.businessName || call.tenantId;
      const dt = parseDateValue(call.startedAt ?? call.endedAt);
      items.push({
        id: `call_${call.tenantId}_${call.id}`,
        kind: 'call',
        title: `কল · ${bizName}`,
        subtitle: call.customerName || call.customerPhone || 'ওয়েব ভিজিটর',
        metaRight: `${toBanglaNumber(formatDurationDigits(call.durationSeconds))} · ${formatBnNumber(call.minutesUsed ?? 0)} মিনিট`,
        timeMs: dt?.getTime() ?? 0,
        timeLabel: formatBnDateTime(call.startedAt ?? call.endedAt),
        targetTab: 'calls',
      });
    }

    for (const ord of recentOrders.slice(0, 6)) {
      const bizName =
        ord.tenantName || tenantMap.get(ord.tenantId)?.businessName || ord.tenantId;
      const dt = parseDateValue(ord.createdAt);
      const statusMeta = getOrderStatusMeta(ord.status);
      items.push({
        id: `ord_${ord.tenantId}_${ord.id}`,
        kind: 'order',
        title: `অর্ডার · ${bizName}`,
        subtitle: `${ord.planSnapshot?.name || 'প্যাকেজ'} · ${statusMeta.label}`,
        metaRight: formatBnBdt(ord.amountBdt),
        timeMs: dt?.getTime() ?? 0,
        timeLabel: formatBnDateTime(ord.createdAt),
        targetTab: 'billing',
      });
    }

    for (const t of merchantTenants.slice(0, 5)) {
      const dt = parseDateValue(t.createdAt);
      items.push({
        id: `tnt_${t.tenantId}`,
        kind: 'signup',
        title: `নতুন ব্যবসা · ${t.businessName}`,
        subtitle: `${t.ownerEmail} · ${getPlanLabel(t.plan)}`,
        metaRight: `${formatBnNumber(t.minutesBalance)} মিনিট`,
        timeMs: dt?.getTime() ?? 0,
        timeLabel: formatBnDateTime(t.createdAt),
        targetTab: 'customers',
        targetSubtab: t.tenantId,
      });
    }

    return items.sort((a, b) => b.timeMs - a.timeMs).slice(0, 10);
  }, [recentCalls, recentOrders, merchantTenants, tenantMap]);

  const [settingsScrollTarget, setSettingsScrollTarget] = useState<string | null>(null);
  const [customerDetailTab, setCustomerDetailTab] = useState<
    'overview' | 'calls' | 'billing' | 'domains'
  >('overview');
  const [customerAuditLoading, setCustomerAuditLoading] = useState(false);
  const [customerAuditRows, setCustomerAuditRows] = useState<
    { id: string; title: string; details: string; actorEmail: string; timeMs: number; timeStr: string }[]
  >([]);

  const selectTab = (next: AdminTabId, nextSubtab?: string) => {
    setMobileMoreOpen(false);
    setOpenRowDangerMenuId(null);
    if (next === 'dashboard') {
      navigate('/admin');
      return;
    }
    navigate(nextSubtab ? `/admin/${next}/${encodeURIComponent(nextSubtab)}` : `/admin/${next}`);
  };

  const navigateToPaymentSettings = () => {
    selectTab('connections');
  };

  const selectedCustomerTenant = useMemo(() => {
    if (activeTab !== 'customers' || !subtab) return null;
    return tenants.find((t) => t.tenantId === subtab) ?? null;
  }, [activeTab, subtab, tenants]);

  useEffect(() => {
    setCustomerDetailTab('overview');
    setDrawerDangerMenuOpen(false);
  }, [selectedCustomerTenant?.tenantId]);

  useEffect(() => {
    if (!selectedCustomerTenant || customerDetailTab !== 'billing') return;
    let active = true;
    setCustomerAuditLoading(true);
    const tid = selectedCustomerTenant.tenantId;

    void (async () => {
      try {
        const [billSnap, adminSnap] = await Promise.all([
          getDocs(query(collection(db, 'billingAudit'), orderBy('createdAt', 'desc'), limit(80))),
          getDocs(query(collection(db, 'adminAuditLogs'), orderBy('createdAt', 'desc'), limit(80))),
        ]);
        if (!active) return;

        const rows: {
          id: string;
          title: string;
          details: string;
          actorEmail: string;
          timeMs: number;
          timeStr: string;
        }[] = [];

        for (const d of billSnap.docs) {
          const item = d.data() as Omit<BillingAuditRecord, 'id'>;
          if (item.tenantId !== tid) continue;
          const meta = getAuditActionMeta(item.actionType);
          rows.push({
            id: `bil_${d.id}`,
            title: meta.label,
            details: `${item.deltaMinutes >= 0 ? '+' : ''}${formatBnNumber(item.deltaMinutes)} মিনিট (${formatBnNumber(item.balanceBefore)} → ${formatBnNumber(item.balanceAfter)}) · ${item.reason}`,
            actorEmail: item.actorEmail || '',
            timeMs: parseDateValue(item.createdAt)?.getTime() ?? 0,
            timeStr: formatBanglaDateTime(item.createdAt),
          });
        }

        for (const d of adminSnap.docs) {
          const item = d.data() as Omit<AdminAuditLogRecord, 'id'>;
          if (item.targetId !== tid) continue;
          rows.push({
            id: `adm_${d.id}`,
            title: item.action,
            details: item.details,
            actorEmail: item.actorEmail || '',
            timeMs: parseDateValue(item.createdAt)?.getTime() ?? 0,
            timeStr: formatBanglaDateTime(item.createdAt),
          });
        }

        rows.sort((a, b) => b.timeMs - a.timeMs);
        setCustomerAuditRows(rows);
      } catch {
        if (active) setCustomerAuditRows([]);
      } finally {
        if (active) setCustomerAuditLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [selectedCustomerTenant, customerDetailTab]);

  const handleOpenReadOnlyPreview = (targetTenant: TenantRecord) => {
    setReadOnlyPreviewTenant(targetTenant);
    void logAdminAudit(db, {
      action: 'impersonate_read_only',
      category: 'impersonation',
      targetType: 'tenant',
      targetId: targetTenant.tenantId,
      targetLabel: targetTenant.businessName,
      details: `সুপার অ্যাডমিন "${targetTenant.businessName}"-এর রিড-অনলি কাস্টমার প্রিভিউ খুলেছেন (কোনো পরিবর্তন অনুমোদিত নয়)।`,
      actorUid: user?.uid,
      actorEmail: user?.email,
    });
  };

  const handleSignOut = async () => {
    await logOut();
    navigate('/admin', { replace: true });
  };

  const handleToggleTenantStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModalTenant || savingTenantStatus) return;
    const isCurrentlySuspended = statusModalTenant.status === 'suspended';
    const nextStatus = isCurrentlySuspended ? 'active' : 'suspended';
    const cleanReason = statusReasonInput.trim().slice(0, 400);

    if (nextStatus === 'suspended' && cleanReason.length < 3) {
      showToast('অ্যাকাউন্ট স্থগিত করার কারণ (কমপক্ষে ৩ অক্ষর) লিখুন।');
      return;
    }

    setSavingTenantStatus(true);
    try {
      await updateDoc(doc(db, 'tenants', statusModalTenant.tenantId), {
        status: nextStatus,
        statusReason: nextStatus === 'suspended' ? cleanReason : null,
      });
      void logAdminAudit(db, {
        action: nextStatus === 'suspended' ? 'suspend_tenant' : 'activate_tenant',
        category: 'tenant',
        targetType: 'tenant',
        targetId: statusModalTenant.tenantId,
        targetLabel: statusModalTenant.businessName,
        details:
          nextStatus === 'suspended'
            ? `অ্যাকাউন্ট স্থগিত করা হয়েছে। কারণ: ${cleanReason}`
            : 'অ্যাকাউন্ট পুনরায় সচল করা হয়েছে।',
        actorUid: user?.uid,
        actorEmail: user?.email,
      });
      setStatusModalTenant(null);
      setStatusReasonInput('');
      showToast(
        nextStatus === 'suspended'
          ? 'অ্যাকাউন্ট স্থগিত করা হয়েছে।'
          : 'অ্যাকাউন্ট পুনরায় সচল করা হয়েছে।',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'স্ট্যাটাস আপডেট করা যায়নি।');
    } finally {
      setSavingTenantStatus(false);
    }
  };

  const handleAdjustTenantMinutes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!minuteModalTenant || !user?.uid || savingMinutesAdjust) return;
    if (minuteMode !== 'grant' && minuteMode !== 'deduct') {
      showToast('যোগ অথবা কর্তন — যেকোনো একটি ধরন নির্বাচন করুন।');
      return;
    }

    setSavingMinutesAdjust(true);
    try {
      const numericMins = Number(minuteAmountInput) || 0;
      const result = await manualAdjustTenantMinutesTx(db, {
        tenantId: minuteModalTenant.tenantId,
        mode: minuteMode,
        minutes: numericMins,
        reason: minuteReasonInput,
        actorUid: user.uid,
        actorEmail: user.email || '',
      });
      void logAdminAudit(db, {
        action: minuteMode === 'grant' ? 'grant_minutes' : 'deduct_minutes',
        category: 'billing',
        targetType: 'tenant',
        targetId: minuteModalTenant.tenantId,
        targetLabel: minuteModalTenant.businessName,
        details: `${minuteMode === 'grant' ? '+' : '-'}${formatBnNumber(numericMins)} মিনিট সমন্বয় → নতুন ব্যালান্স ${formatBnNumber(result.balanceAfter)} মিনিট। কারণ: ${minuteReasonInput.trim()}`,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      setMinuteModalTenant(null);
      setMinuteReasonInput('');
      showToast(
        `${minuteModalTenant.businessName}: নতুন ব্যালান্স ${formatBnNumber(result.balanceAfter)} মিনিট।`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'মিনিট সমন্বয় করা যায়নি।');
    } finally {
      setSavingMinutesAdjust(false);
    }
  };

  const filteredTenants = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const basePool = customerFilter === 'system' ? systemTenants : merchantTenants;
    const list = basePool.filter((t) => {
      if (customerFilter === 'active' && t.status !== 'active') return false;
      if (customerFilter === 'suspended' && t.status !== 'suspended') return false;
      if (customerFilter === 'zero_balance' && (Number(t.minutesBalance) || 0) > 0) return false;
      if (
        customerFilter === 'widget_live' &&
        !(t.widgetKey && (t.allowedOrigins?.length ?? 0) > 0)
      ) {
        return false;
      }
      if (!q) return true;
      return (
        t.businessName.toLowerCase().includes(q) ||
        t.ownerEmail.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        (t.phone || '').toLowerCase().includes(q) ||
        (t.businessType || '').toLowerCase().includes(q)
      );
    });

    if (customerSort === 'balance_desc') {
      return [...list].sort((a, b) => (b.minutesBalance || 0) - (a.minutesBalance || 0));
    }
    if (customerSort === 'balance_asc') {
      return [...list].sort((a, b) => (a.minutesBalance || 0) - (b.minutesBalance || 0));
    }
    if (customerSort === 'name') {
      return [...list].sort((a, b) => a.businessName.localeCompare(b.businessName, 'bn'));
    }
    return list;
  }, [merchantTenants, systemTenants, searchTerm, customerFilter, customerSort]);

  const activeTenantsCount = useMemo(
    () => merchantTenants.filter((t) => t.status === 'active').length,
    [merchantTenants],
  );

  const suspendedTenantsCount = useMemo(
    () => merchantTenants.filter((t) => t.status === 'suspended').length,
    [merchantTenants],
  );

  const totalMinutesSum = useMemo(
    () =>
      merchantTenants.reduce(
        (acc, t) => acc + (typeof t.minutesBalance === 'number' ? t.minutesBalance : 0),
        0,
      ),
    [merchantTenants],
  );

  const activeTabObj = ADMIN_TABS.find((t) => t.id === activeTab) ?? ADMIN_TABS[0];

  const handleExportCustomersCsv = () => {
    const statsByTenant: Record<
      string,
      { callCount: number; minutesUsed: number; lastCallIso: string }
    > = {};
    for (const t of filteredTenants) {
      const lastDt = lastCallByTenant[t.tenantId];
      statsByTenant[t.tenantId] = {
        callCount: callsCountByTenant[t.tenantId] || 0,
        minutesUsed: Math.round(minutesUsedByTenant[t.tenantId] || 0),
        lastCallIso: lastDt ? lastDt.toISOString() : '',
      };
    }
    const csv = buildTenantsCsv(filteredTenants, statsByTenant);
    downloadCsvFile(`xona-customers-${getDhakaDayKey(new Date())}.csv`, csv);
    showToast(`${formatBnNumber(filteredTenants.length)}টি ব্যবসার CSV ডাউনলোড হয়েছে।`);
  };

  // Clock tick every 5s so 45s ring expiration stays accurate in Super Admin
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  // Realtime Listener A: Landing Demo tenant incomingCalls (dedicated ringing + recent 25)
  // Landing demo belongs to Xona itself — rings & is answerable globally in Super Admin only.
  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin || !demoTenantId) {
      setDemoIncomingCalls([]);
      return;
    }

    const ringingMap = new Map<string, IncomingCallRecord>();
    const recentMap = new Map<string, IncomingCallRecord>();

    const syncMerged = () => {
      const merged = new Map<string, IncomingCallRecord>();
      for (const [id, rec] of recentMap) merged.set(id, rec);
      for (const [id, rec] of ringingMap) merged.set(id, rec);
      const list = Array.from(merged.values()).sort(
        (a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt),
      );
      setDemoIncomingCalls(list);
    };

    const unsubRinging = onSnapshot(
      query(
        collection(db, 'tenants', demoTenantId, 'incomingCalls'),
        where('status', '==', 'ringing'),
      ),
      (snap) => {
        ringingMap.clear();
        for (const d of snap.docs) {
          ringingMap.set(d.id, {
            id: d.id,
            tenantId: demoTenantId,
            ...(d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>),
          });
        }
        syncMerged();
      },
      (err) => {
        console.warn('Demo ringing incomingCalls listener warning:', err);
      },
    );

    const unsubRecent = onSnapshot(
      query(
        collection(db, 'tenants', demoTenantId, 'incomingCalls'),
        orderBy('createdAt', 'desc'),
        limit(25),
      ),
      (snap) => {
        recentMap.clear();
        for (const d of snap.docs) {
          recentMap.set(d.id, {
            id: d.id,
            tenantId: demoTenantId,
            ...(d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>),
          });
        }
        syncMerged();
      },
      (err) => {
        console.warn('Demo recent incomingCalls listener warning:', err);
      },
    );

    return () => {
      unsubRinging();
      unsubRecent();
    };
  }, [authReady, demoTenantId, isSuperAdmin, user]);

  // Resolve active supportTenantId from settings/supportStatus (defaults to SUPPORT_TENANT_ID)
  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin) return;
    const unsub = onSnapshot(
      doc(db, 'settings', 'supportStatus'),
      (snap) => {
        const tid = snap.exists() ? String(snap.data()?.supportTenantId || '').trim() : '';
        setSupportTenantId(tid || SUPPORT_TENANT_ID);
      },
      () => {
        setSupportTenantId(SUPPORT_TENANT_ID);
      },
    );
    return () => unsub();
  }, [authReady, isSuperAdmin, user]);

  // Realtime Listener A2: Merchant Support Assistant tenant incomingCalls (dedicated ringing + recent 25)
  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin || !supportTenantId) {
      setSupportIncomingCalls([]);
      return;
    }

    const ringingMap = new Map<string, IncomingCallRecord>();
    const recentMap = new Map<string, IncomingCallRecord>();

    const syncMerged = () => {
      const merged = new Map<string, IncomingCallRecord>();
      for (const [id, rec] of recentMap) merged.set(id, rec);
      for (const [id, rec] of ringingMap) merged.set(id, rec);
      const list = Array.from(merged.values()).sort(
        (a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt),
      );
      setSupportIncomingCalls(list);
    };

    const unsubRinging = onSnapshot(
      query(
        collection(db, 'tenants', supportTenantId, 'incomingCalls'),
        where('status', '==', 'ringing'),
      ),
      (snap) => {
        ringingMap.clear();
        for (const d of snap.docs) {
          ringingMap.set(d.id, {
            id: d.id,
            tenantId: supportTenantId,
            isSupportCall: true,
            ...(d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>),
          });
        }
        syncMerged();
      },
      (err) => {
        console.warn('Support ringing incomingCalls listener warning:', err);
      },
    );

    const unsubRecent = onSnapshot(
      query(
        collection(db, 'tenants', supportTenantId, 'incomingCalls'),
        orderBy('createdAt', 'desc'),
        limit(25),
      ),
      (snap) => {
        recentMap.clear();
        for (const d of snap.docs) {
          recentMap.set(d.id, {
            id: d.id,
            tenantId: supportTenantId,
            isSupportCall: true,
            ...(d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>),
          });
        }
        syncMerged();
      },
      (err) => {
        console.warn('Support recent incomingCalls listener warning:', err);
      },
    );

    return () => {
      unsubRinging();
      unsubRecent();
    };
  }, [authReady, isSuperAdmin, supportTenantId, user]);

  // Realtime Listener B: Cross-tenant live ringing monitor for Admin Calls tab & badge
  // Uses plain collectionGroup(db, 'incomingCalls') + client-side status filter so no custom index is required.
  useEffect(() => {
    if (!authReady || !user || !isSuperAdmin) {
      setCgLiveRingingCalls([]);
      return;
    }

    const unsub = onSnapshot(
      query(collectionGroup(db, 'incomingCalls'), limit(100)),
      (snap) => {
        const items: IncomingCallRecord[] = [];
        for (const d of snap.docs) {
          const parentCol = d.ref.parent.parent?.parent?.id;
          const parentTenantId =
            parentCol === 'tenants' ? d.ref.parent.parent?.id : undefined;
          if (!parentTenantId) continue;
          const data = d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>;
          if (data.status !== 'ringing') continue;
          items.push({
            id: d.id,
            tenantId: parentTenantId,
            ...data,
          });
        }
        items.sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
        setCgLiveRingingCalls(items);
      },
      (err) => {
        console.warn('All-tenant ringing monitor listener warning:', err);
      },
    );

    return () => unsub();
  }, [authReady, isSuperAdmin, user]);

  // Unified Super Admin-handled call pool (Support + Demo)
  const adminHandledIncomingPool = useMemo(() => {
    const map = new Map<string, IncomingCallRecord>();
    for (const c of demoIncomingCalls) map.set(getCallKey(c), c);
    for (const c of supportIncomingCalls) map.set(getCallKey(c), c);
    return Array.from(map.values()).sort(
      (a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt),
    );
  }, [demoIncomingCalls, supportIncomingCalls]);

  // ALL simultaneously answered calls owned by this Super Admin (supports multi-call Hold/Switch)
  const myAnsweredAdminCalls = useMemo(() => {
    if (!user?.uid) return [];
    return adminHandledIncomingPool.filter(
      (c) => c.status === 'answered' && c.answeredBy === user.uid,
    );
  }, [adminHandledIncomingPool, user?.uid]);

  // ALL simultaneously ringing Support + Demo calls for this Super Admin's ringing queue
  const activeAdminRingingQueue = useMemo(() => {
    if (!user?.uid) return [];
    return adminHandledIncomingPool.filter((call) => {
      if (call.status !== 'ringing') return false;
      if (Array.isArray(call.declinedBy) && call.declinedBy.includes(user.uid)) return false;
      const createdMs = getTimestampMs(call.createdAt);
      if (createdMs > 0 && nowTick - createdMs >= INCOMING_RING_TIMEOUT_MS + 1500) {
        return false;
      }
      return true;
    });
  }, [adminHandledIncomingPool, nowTick, user?.uid]);

  // Merged live ringing list across all tenants (always includes support + demo rings even if CG lags)
  const liveRingingCalls = useMemo(() => {
    const map = new Map<string, IncomingCallRecord>();
    const addIfFresh = (call: IncomingCallRecord) => {
      if (call.status !== 'ringing') return;
      const createdMs = getTimestampMs(call.createdAt);
      if (createdMs > 0 && nowTick - createdMs >= INCOMING_RING_TIMEOUT_MS + 5000) {
        return;
      }
      map.set(getCallKey(call), call);
    };
    for (const c of cgLiveRingingCalls) addIfFresh(c);
    for (const c of demoIncomingCalls) addIfFresh(c);
    for (const c of supportIncomingCalls) addIfFresh(c);
    return Array.from(map.values()).sort(
      (a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt),
    );
  }, [cgLiveRingingCalls, demoIncomingCalls, supportIncomingCalls, nowTick]);

  const adminRingingBadgeCount = liveRingingCalls.length;

  // Notify loser if another Super Admin answers any ringing support/demo call first
  useEffect(() => {
    if (!user?.uid) return;
    const currentRingingKeys = new Set(activeAdminRingingQueue.map(getCallKey));
    for (const prevKey of prevRingingKeysRef.current) {
      if (currentRingingKeys.has(prevKey)) continue;
      const latest = adminHandledIncomingPool.find((c) => getCallKey(c) === prevKey);
      if (
        latest &&
        latest.status === 'answered' &&
        latest.answeredBy &&
        latest.answeredBy !== user.uid
      ) {
        const winnerName = latest.answeredByName?.trim() || 'অন্য অ্যাডমিন';
        showToast(`কলটি ${winnerName} ধরেছেন`);
      }
    }
    prevRingingKeysRef.current = currentRingingKeys;
  }, [activeAdminRingingQueue, adminHandledIncomingPool, user?.uid]);

  // Toast if caller hangs up while Super Admin is talking on any answered call
  useEffect(() => {
    const currentAnsweredKeys = new Set(myAnsweredAdminCalls.map(getCallKey));
    for (const prevKey of prevAnsweredKeysRef.current) {
      if (currentAnsweredKeys.has(prevKey)) continue;
      if (endingLocallyKeysRef.current.has(prevKey) || micReleasingKeysRef.current.has(prevKey)) {
        continue;
      }
      const latest = adminHandledIncomingPool.find((c) => getCallKey(c) === prevKey);
      if (latest && (latest.status === 'ended' || latest.status === 'missed')) {
        showToast('কলার কলটি কেটেছেন');
      }
    }
    prevAnsweredKeysRef.current = currentAnsweredKeys;
  }, [adminHandledIncomingPool, myAnsweredAdminCalls]);

  // 45-second timeout -> auto mark unanswered demo ringing call as missed AND create callback ticket
  useEffect(() => {
    if (!demoTenantId || !isSuperAdmin || !user?.uid) return;
    const timers: number[] = [];
    for (const call of demoIncomingCalls) {
      if (call.status !== 'ringing') continue;
      if (demoTimeoutHandledRef.current.has(call.id)) continue;
      const createdMs = getTimestampMs(call.createdAt);
      if (createdMs <= 0) continue;
      const msLeft = Math.max(0, createdMs + INCOMING_RING_TIMEOUT_MS - Date.now());
      const timerId = window.setTimeout(() => {
        if (demoTimeoutHandledRef.current.has(call.id)) return;
        demoTimeoutHandledRef.current.add(call.id);
        void (async () => {
          try {
            const marked = await timeoutIncomingCallTx(db, demoTenantId, call.id);
            if (marked) {
              const safeTicketId = `cb_${call.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100)}`;
              const ticketRef = doc(db, 'supportTickets', safeTicketId);
              const existingSnap = await getDoc(ticketRef);
              if (!existingSnap.exists()) {
                const visitorName = (call.customerName || 'ল্যান্ডিং ভিজিটর').trim().slice(0, 100);
                const phone = (call.customerPhone || '').trim();
                const phoneDigits = phone.replace(/[^0-9]/g, '');
                const visitorEmail = phoneDigits
                  ? `${phoneDigits}@landing.xonacall.web.app`
                  : 'visitor@landing.xonacall.web.app';
                const ticketCode = `TK-${Math.floor(100000 + Math.random() * 900000)}`;
                const message = [
                  'ল্যান্ডিং ডেমো/চ্যাট কলটি ৪৫ সেকেন্ডে ধরা যায়নি (স্বয়ংক্রিয় কলব্যাক টিকিট)।',
                  `নাম: ${visitorName}`,
                  phone ? `মোবাইল: ${phone}` : '',
                  call.reason ? `কারণ: ${call.reason}` : '',
                  call.summary ? `সারাংশ: ${call.summary}` : '',
                ]
                  .filter(Boolean)
                  .join('\n')
                  .slice(0, 2400);

                await setDoc(ticketRef, {
                  ticketCode,
                  tenantId: null,
                  tenantName: 'ল্যান্ডিং ভিজিটর',
                  requesterName: visitorName,
                  requesterEmail: visitorEmail,
                  subject: `মিসড ল্যান্ডিং কল — ${visitorName}`.slice(0, 200),
                  message,
                  category: 'other',
                  priority: 'high',
                  status: 'open',
                  source: 'support-call-missed',
                  transcript:
                    (call.transcriptSoFar || call.transcript || '').trim().slice(0, 15_000) || null,
                  adminNotes: null,
                  assignedToEmail: null,
                  createdByUid: user.uid,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                  resolvedAt: null,
                });
                showToast(`মিসড ল্যান্ডিং কল (${visitorName}) থেকে স্বয়ংক্রিয় কলব্যাক টিকিট তৈরি হয়েছে`);
              }
            }
          } catch (err) {
            console.warn('Could not mark timed-out demo call as missed:', err);
            demoTimeoutHandledRef.current.delete(call.id);
          }
        })();
      }, msLeft);
      timers.push(timerId);
    }
    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [demoIncomingCalls, demoTenantId, isSuperAdmin, user?.uid]);

  // 45-second timeout -> auto mark unanswered support ringing call as missed AND create callback ticket
  useEffect(() => {
    if (!supportTenantId || !isSuperAdmin || !user?.uid) return;
    const timers: number[] = [];
    for (const call of supportIncomingCalls) {
      if (call.status !== 'ringing') continue;
      if (supportTimeoutHandledRef.current.has(call.id)) continue;
      const createdMs = getTimestampMs(call.createdAt);
      if (createdMs <= 0) continue;
      const msLeft = Math.max(0, createdMs + INCOMING_RING_TIMEOUT_MS - Date.now());
      const timerId = window.setTimeout(() => {
        if (supportTimeoutHandledRef.current.has(call.id)) return;
        supportTimeoutHandledRef.current.add(call.id);
        void (async () => {
          try {
            const marked = await timeoutIncomingCallTx(db, supportTenantId, call.id);
            if (marked) {
              const matchedTenant = call.merchantTenantId
                ? tenants.find((t) => t.tenantId === call.merchantTenantId)
                : undefined;
              const businessName =
                call.merchantBusinessName || matchedTenant?.businessName || call.customerName;
              const ownerName =
                call.merchantOwnerName || matchedTenant?.ownerName || call.customerName;
              const email =
                call.merchantEmail ||
                matchedTenant?.ownerEmail ||
                user.email ||
                'merchant@xonacall.web.app';
              const phone = call.merchantPhone || matchedTenant?.phone || call.customerPhone || '';

              await createMerchantSupportTicket(db, {
                tenantId: call.merchantTenantId || null,
                tenantName: businessName,
                requesterName: ownerName,
                requesterEmail: email,
                subject: `মিসড সাপোর্ট কল — ${businessName}`,
                message: [
                  `মার্চেন্ট সাপোর্ট কলটি ৪৫ সেকেন্ডে ধরা যায়নি (স্বয়ংক্রিয় কলব্যাক টিকিট)।`,
                  phone ? `মোবাইল: ${phone}` : '',
                  call.reason ? `কারণ: ${call.reason}` : '',
                  call.summary ? `সারাংশ: ${call.summary}` : '',
                ]
                  .filter(Boolean)
                  .join('\n'),
                transcript: call.transcriptSoFar || null,
                category: 'technical',
                priority: 'high',
                source: 'support-call-missed',
                createdByUid: user.uid,
              });
              showToast(`মিসড সাপোর্ট কল (${businessName}) থেকে স্বয়ংক্রিয় কলব্যাক টিকিট তৈরি হয়েছে`);
            }
          } catch (err) {
            console.warn('Could not mark timed-out support call as missed:', err);
            supportTimeoutHandledRef.current.delete(call.id);
          }
        })();
      }, msLeft);
      timers.push(timerId);
    }
    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [isSuperAdmin, supportIncomingCalls, supportTenantId, tenants, user?.email, user?.uid]);

  const isAdminHandledCall = (call: IncomingCallRecord) =>
    (Boolean(demoTenantId) && call.tenantId === demoTenantId) ||
    (Boolean(supportTenantId) && call.tenantId === supportTenantId);

  const handleAnswerDemoCall = async (call: IncomingCallRecord) => {
    if (!isAdminHandledCall(call) || !user?.uid || answeringCallKey !== null) return;
    const key = getCallKey(call);
    setAnsweringCallKey(key);
    try {
      const myName = user.displayName?.trim() || user.email?.split('@')[0] || 'সুপার অ্যাডমিন';
      const result = await answerIncomingCallTx(db, call.tenantId, call.id, user.uid, myName, {
        skipStaffDocUpdate: true,
        isOwner: true,
      });
      if (!result.won) {
        if (result.status === 'answered') {
          showToast(`কলটি ${result.answeredByName || 'অন্য অ্যাডমিন'} ধরেছেন`);
        } else if (result.status === 'missed') {
          showToast('কলটি মিস হয়েছে');
        }
      }
    } catch (err) {
      console.error('Admin answer call lock transaction error:', err);
      showToast('কলটি ধরা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setAnsweringCallKey(null);
    }
  };

  const handleDeclineDemoCall = async (call: IncomingCallRecord) => {
    if (!isAdminHandledCall(call) || !user?.uid || decliningCallKey !== null) return;
    const key = getCallKey(call);
    setDecliningCallKey(key);
    try {
      await declineIncomingCallTx(db, call.tenantId, call.id, user.uid, [], Date.now());
    } catch (err) {
      console.error('Admin decline call transaction error:', err);
      showToast('কল এড়াতে সমস্যা হয়েছে');
    } finally {
      setDecliningCallKey(null);
    }
  };

  const handleEndDemoCall = async (call: IncomingCallRecord, durationSeconds: number) => {
    if (!isAdminHandledCall(call) || !user?.uid || endingCallKey !== null) return;
    const key = getCallKey(call);
    setEndingCallKey(key);
    endingLocallyKeysRef.current.add(key);
    try {
      await endAnsweredCallTx(db, call.tenantId, call.id, user.uid, durationSeconds, {
        skipStaffDocUpdate: true,
      });
      showToast(call.tenantId === supportTenantId ? 'সাপোর্ট কল শেষ হয়েছে' : 'ডেমো কল শেষ হয়েছে');
    } catch (err) {
      console.error('Admin end call transaction error:', err);
      showToast('কল শেষ করতে সমস্যা হয়েছে');
    } finally {
      setEndingCallKey(null);
      window.setTimeout(() => {
        endingLocallyKeysRef.current.delete(key);
      }, 600);
    }
  };

  const handleDemoMicDeniedRelease = async (call: IncomingCallRecord) => {
    const key = getCallKey(call);
    if (!isAdminHandledCall(call) || !user?.uid || micReleasingKeysRef.current.has(key)) return;
    micReleasingKeysRef.current.add(key);
    try {
      await releaseAnsweredCallLockTx(db, call.tenantId, call.id, user.uid, [], Date.now(), {
        skipStaffDocUpdate: true,
      });
      showToast('মাইক্রোফোনের অনুমতি না পাওয়ায় কলটি মিসড হয়েছে');
    } catch (err) {
      console.warn('Could not release admin call lock after mic denied:', err);
      showToast('মাইক্রোফোনের অনুমতি মেলেনি');
    } finally {
      window.setTimeout(() => {
        micReleasingKeysRef.current.delete(key);
      }, 600);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] flex">
      {/* DESIGNED DESKTOP SIDEBAR */}
      <aside className="hidden lg:flex lg:w-[264px] lg:flex-col lg:fixed lg:top-[var(--xona-test-bar-h,0px)] lg:bottom-0 lg:left-0 border-r border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#F5EFE6]/92 dark:bg-[#0A2E27]/82 backdrop-blur-xl z-30">
        <div className="h-[72px] px-6 flex items-center border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 shrink-0">
          <Link
            to="/admin"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md"
          >
            <BrandWordmark className="text-2xl" />
          </Link>
        </div>

        {/* Super Admin Badge Card with Marigold Ring */}
        <div className="px-4 pt-4 pb-2 shrink-0">
          <div className="flex items-center gap-3 rounded-2xl bg-[#0E6B5C]/[0.06] dark:bg-[#06231E]/65 border border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 px-3.5 py-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-[#E9A426] bg-[#0E6B5C]/15 dark:bg-[#0E6B5C]/45 text-[#0E6B5C] dark:text-[#E9A426] shadow-[0_0_16px_-4px_rgba(233,164,38,0.55)]">
              <ShieldCheck className="h-5 w-5" strokeWidth={1.8} />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                সুপার অ্যাডমিন
              </p>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {user?.email ?? ''}
              </p>
            </div>
          </div>
        </div>

        <nav
          className="flex-1 overflow-y-auto xona-scroll-clean px-3 py-3 space-y-1"
          aria-label="সুপার অ্যাডমিন নেভিগেশন"
        >
          {ADMIN_TABS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`relative w-full flex items-center gap-3 rounded-2xl px-4 py-2.5 text-sm transition-all cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-[#E9A426]/14 dark:bg-[#E9A426]/14 text-[#06231E] dark:text-[#FAF6F0] font-semibold shadow-[inset_0_0_24px_rgba(233,164,38,0.12)]'
                    : 'text-[#2C4E47] hover:bg-[#0E6B5C]/[0.08] dark:text-[#B9CFC9] dark:hover:bg-[#FAF6F0]/[0.05] dark:hover:text-[#FAF6F0] font-medium'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-[3.5px] rounded-r-full bg-[#E9A426] shadow-[0_0_12px_rgba(233,164,38,0.85)]"
                  />
                )}
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 ${
                    isActive ? 'text-[#0E6B5C] dark:text-[#E9A426]' : ''
                  }`}
                  strokeWidth={1.8}
                />
                <span className="truncate">{item.label}</span>
                {item.id === 'customers' && !loadingTenants && (
                  <span className="ml-auto rounded-md bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 px-2 py-0.5 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] tabular-nums xona-digits">
                    {toBanglaNumber(merchantTenants.length)}
                  </span>
                )}
                {item.id === 'calls' && adminRingingBadgeCount > 0 && (
                  <span
                    aria-label={`${toBanglaNumber(adminRingingBadgeCount)}টি কল রিং হচ্ছে`}
                    className="ml-auto inline-flex items-center gap-1 rounded-full bg-[#E4572E] px-2 py-0.5 text-[11px] font-bold text-white tabular-nums shadow-[0_0_12px_rgba(228,87,46,0.65)] animate-pulse"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-white" />
                    {toBanglaNumber(adminRingingBadgeCount)}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Pinned Bottom Sign Out */}
        <div className="p-3.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 shrink-0">
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full flex items-center justify-center gap-2 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 px-3.5 py-2.5 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] transition-colors hover:border-[#E4572E]/55 hover:bg-[#E4572E]/10 hover:text-[#E4572E] cursor-pointer"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.8} />
            <span>লগআউট</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[264px]">
        {/* Top Bar */}
        <header className="sticky top-[var(--xona-test-bar-h,0px)] z-20 h-16 sm:h-[72px] border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/88 dark:bg-[#06231E]/86 backdrop-blur-xl px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden shrink-0">
              <BrandWordmark className="text-xl" />
            </div>
            <span
              aria-hidden="true"
              className="lg:hidden h-4 w-[1px] bg-[#0E6B5C]/20 dark:bg-[#FAF6F0]/20 shrink-0"
            />
            <div className="min-w-0">
              <p className="lg:hidden text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                সুপার অ্যাডমিন
              </p>
              <p className="hidden lg:block text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {formatTodayBanglaWithWeekday()}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle />
            <button
              type="button"
              onClick={handleSignOut}
              className="lg:hidden inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 px-3 py-2 text-xs font-medium text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E4572E]/60 hover:text-[#E4572E] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>লগআউট</span>
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 lg:pb-12 max-w-[1440px] w-full mx-auto">
          <div key={activeTab}>
              {/* SUPER ADMIN CONTROL CENTER DASHBOARD (A1) */}
              {activeTab === 'dashboard' && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div>
                      <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {siteName} কন্ট্রোল সেন্টার
                      </h1>
                      <p className="mt-1 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                        ব্যবসা, বিলিং যাচাই, নিরাপত্তা ও সিস্টেম স্বাস্থ্যের একক চিত্র।
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => selectTab('launch')}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 px-3.5 py-2 font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
                      >
                        <Rocket className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                        <span>লঞ্চ কন্ট্রোল</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => selectTab('plans')}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0E6B5C] text-[#FAF6F0] px-3.5 py-2 font-semibold hover:bg-[#0B5A4D] transition-colors cursor-pointer"
                      >
                        <Layers className="h-3.5 w-3.5 text-[#E9A426]" />
                        <span>প্যাকেজ</span>
                      </button>
                    </div>
                  </div>

                  {/* Action Queue Row FIRST: অপেক্ষমাণ বিলিং / নিরাপত্তা / স্বাস্থ্য */}
                  {(() => {
                    const needsSecurity = !health.has2fa || !health.backupOk;
                    const healthAttention = !health.isPending && health.healthyCount < health.totalCount;
                    const hasAnyAction =
                      pendingOrdersCount > 0 ||
                      needsSecurity ||
                      healthAttention ||
                      setupAlerts.length > 0;

                    if (!hasAnyAction && !loadingOrderStats && !health.isPending) {
                      return null;
                    }

                    return (
                      <section
                        aria-label="করণীয় সারি"
                        className="grid grid-cols-1 md:grid-cols-3 gap-4"
                      >
                        {/* Queue 1: অপেক্ষমাণ বিলিং */}
                        <button
                          type="button"
                          onClick={() => selectTab('billing')}
                          className={`text-left rounded-2xl border p-4 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            pendingOrdersCount > 0
                              ? 'border-[#E9A426]/50 bg-[#E9A426]/10 hover:bg-[#E9A426]/16'
                              : 'border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/60 dark:bg-[#0A2E27]/55 hover:border-[#0E6B5C]/30'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                              অপেক্ষমাণ বিলিং
                            </p>
                            <p className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                              {loadingOrderStats
                                ? 'লোড হচ্ছে...'
                                : pendingOrdersCount > 0
                                  ? `${formatBnNumber(pendingOrdersCount)}টি অর্ডার`
                                  : 'কোনো বাকি নেই'}
                            </p>
                            {pendingOrdersCount > 0 && !loadingOrderStats && (
                              <p className="mt-0.5 text-[11px] text-[#9B6607] dark:text-[#E9A426] xona-digits">
                                মোট {formatBnBdt(revenueSummary.pendingAmountBdt)}
                              </p>
                            )}
                          </div>
                          <Clock
                            className={`h-5 w-5 shrink-0 ${
                              pendingOrdersCount > 0 ? 'text-[#E9A426]' : 'text-[#2FBF71]'
                            }`}
                          />
                        </button>

                        {/* Queue 2: নিরাপত্তা (disappears when done or shows ok) */}
                        {needsSecurity ? (
                          <button
                            type="button"
                            onClick={() => {
                              setSettingsScrollTarget('settings-security');
                              selectTab('settings');
                            }}
                            className="text-left rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/8 hover:bg-[#E4572E]/14 p-4 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#C23E1A] dark:text-[#FFB09A]">
                                নিরাপত্তা করণীয়
                              </p>
                              <p className="mt-1 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                {!health.has2fa && !health.backupOk
                                  ? '2FA ও ব্যাকআপ বাকি'
                                  : !health.has2fa
                                    ? 'সুপার অ্যাডমিন 2FA চালু করুন'
                                    : 'নতুন ব্যাকআপ নিন'}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                                সেটিংস থেকে সম্পন্ন করুন
                              </p>
                            </div>
                            <KeyRound className="h-5 w-5 shrink-0 text-[#E4572E]" />
                          </button>
                        ) : setupAlerts.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (setupAlerts[0].id === 'payverify_off') {
                                navigateToPaymentSettings();
                              } else {
                                selectTab(setupAlerts[0].targetTab);
                              }
                            }}
                            className="text-left rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/10 hover:bg-[#E9A426]/16 p-4 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#9B6607] dark:text-[#E9A426]">
                                সেটআপ সতর্কতা
                              </p>
                              <p className="mt-1 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                {setupAlerts[0].title}
                              </p>
                              <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                                {setupAlerts[0].ctaLabel}
                              </p>
                            </div>
                            <AlertTriangle className="h-5 w-5 shrink-0 text-[#E9A426]" />
                          </button>
                        ) : null}

                        {/* Queue 3: সিস্টেম স্বাস্থ্য (single shared source) */}
                        <button
                          type="button"
                          onClick={() => selectTab('health')}
                          className={`text-left rounded-2xl border p-4 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            health.isPending
                              ? 'border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/60 dark:bg-[#0A2E27]/55'
                              : health.healthyCount === health.totalCount
                                ? 'border-[#2FBF71]/35 bg-[#2FBF71]/8 hover:bg-[#2FBF71]/12'
                                : 'border-[#E9A426]/45 bg-[#E9A426]/10 hover:bg-[#E9A426]/16'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                              সিস্টেম স্বাস্থ্য
                            </p>
                            <p className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                              {health.isPending
                                ? 'যাচাই হচ্ছে...'
                                : `${formatBnNumber(health.healthyCount)}/${formatBnNumber(health.totalCount)} সচল`}
                            </p>
                            <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                              {health.isPending
                                ? '৬টি সেবা পরীক্ষা হচ্ছে'
                                : `PayVerify: ${health.payVerifyStatusMeta.labelBn} · ডেমো: ${demoStatusMeta.labelBn}`}
                            </p>
                          </div>
                          <Server
                            className={`h-5 w-5 shrink-0 ${
                              health.isPending
                                ? 'text-[#4C7169]'
                                : health.healthyCount === health.totalCount
                                  ? 'text-[#2FBF71]'
                                  : 'text-[#E9A426]'
                            }`}
                          />
                        </button>
                      </section>
                    );
                  })()}

                  {/* 4 Core KPI Tiles */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
                    {/* KPI 1: নিট আয় */}
                    <section className="xona-glass p-5 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                          নিট আয় (অনুমোদিত)
                        </span>
                        <Banknote className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                      </div>
                      <div>
                        {loadingOrderStats ? (
                          <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C]" />
                        ) : (
                          <p className="font-serif-bn text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                            {formatBnBdt(revenueSummary.netRevenueBdt)}
                          </p>
                        )}
                        <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          পরিশোধিত {formatBnNumber(revenueSummary.creditedOrdersCount)}টি · বিক্রিত {formatBnNumber(totalMinutesSold)} মিনিট
                        </p>
                      </div>
                    </section>

                    {/* KPI 2: মোট ব্যবসা (canonical merchantTenants) */}
                    <section className="xona-glass p-5 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                          মোট ব্যবসা
                        </span>
                        <Building2 className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                      </div>
                      <div>
                        {loadingTenants ? (
                          <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C]" />
                        ) : (
                          <p className="font-serif-bn text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                            <CountUpNumber value={merchantTenants.length} />টি
                          </p>
                        )}
                        <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          সক্রিয় {formatBnNumber(activeTenantsCount)}
                          {suspendedTenantsCount > 0 ? ` · স্থগিত ${formatBnNumber(suspendedTenantsCount)}` : ''}
                          {systemTenants.length > 0 ? ` (ডেমো আলাদা: ${formatBnNumber(systemTenants.length)})` : ''}
                        </p>
                      </div>
                    </section>

                    {/* KPI 3: আজকের কল ও ব্যবহৃত মিনিট */}
                    <section className="xona-glass p-5 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                          আজকের কল
                        </span>
                        <PhoneCall className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                      </div>
                      <div>
                        {loadingCallStats ? (
                          <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C]" />
                        ) : (
                          <p className="font-serif-bn text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                            <CountUpNumber value={todayCallsCount} />টি
                          </p>
                        )}
                        <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          মোট কল {formatBnNumber(totalCallsCount)}টি · ব্যবহৃত {formatBnNumber(totalMinutesUsed)} মিনিট
                        </p>
                      </div>
                    </section>

                    {/* KPI 4: ওয়ালেট অবশিষ্ট ও চ্যার্ন */}
                    <section className="xona-glass p-5 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                          অবশিষ্ট মিনিট
                        </span>
                        <Wallet className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                      </div>
                      <div>
                        {loadingTenants ? (
                          <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C]" />
                        ) : (
                          <p className="font-serif-bn text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                            <CountUpNumber value={totalMinutesSum} />
                          </p>
                        )}
                        <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          {merchantTenants.length > 0
                            ? `চ্যার্ন হার: ${toBanglaNumber(churnMetrics.churnRatePercent)}% · ০ ব্যালান্স: ${formatBnNumber(churnMetrics.zeroBalanceCount)}`
                            : 'ব্যবসা যুক্ত হলে হিসাব দেখাবে'}
                        </p>
                      </div>
                    </section>
                  </div>

                  {/* Unified Recent Activity Feed + Compact Health Warnings */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    <section className="lg:col-span-8 xona-glass p-5 sm:p-6">
                      <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                        <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          সাম্প্রতিক কার্যকলাপ
                        </h2>
                        <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                          সর্বশেষ {formatBnNumber(unifiedActivityFeed.length)}টি
                        </span>
                      </div>

                      {loadingCallStats && loadingOrderStats && loadingTenants ? (
                        <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>কার্যকলাপ লোড হচ্ছে...</span>
                        </div>
                      ) : unifiedActivityFeed.length === 0 ? (
                        <div className="py-10 text-center space-y-1.5">
                          <Sparkles className="mx-auto h-7 w-7 text-[#0E6B5C]/40 dark:text-[#E9A426]/50" />
                          <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                            এখনো কোনো সাম্প্রতিক কার্যকলাপ নেই
                          </p>
                          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                            কল, অর্ডার বা নতুন ব্যবসা সাইনআপ হলে এখানে সময়ের ক্রমে দেখাবে।
                          </p>
                        </div>
                      ) : (
                        <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                          {unifiedActivityFeed.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => selectTab(item.targetTab, item.targetSubtab)}
                              className="w-full text-left py-3 px-2 -mx-2 rounded-xl flex items-center justify-between gap-3 hover:bg-[#0E6B5C]/[0.04] dark:hover:bg-[#FAF6F0]/[0.03] transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span
                                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                                    item.kind === 'order'
                                      ? 'bg-[#E9A426]/16 text-[#9B6607] dark:text-[#E9A426]'
                                      : item.kind === 'call'
                                        ? 'bg-[#0E6B5C]/12 text-[#0E6B5C] dark:text-[#6EE7C8]'
                                        : 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                                  }`}
                                >
                                  {item.kind === 'order' ? (
                                    <CreditCard className="h-4 w-4" />
                                  ) : item.kind === 'call' ? (
                                    <PhoneCall className="h-4 w-4" />
                                  ) : (
                                    <Building2 className="h-4 w-4" />
                                  )}
                                </span>
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                    {item.title}
                                  </p>
                                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                                    {item.subtitle} · {item.timeLabel}
                                  </p>
                                </div>
                              </div>
                              <span className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums shrink-0">
                                {item.metaRight}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="lg:col-span-4 xona-glass p-5 sm:p-6 space-y-3">
                      <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                        <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          ব্যবসার সতর্কতা
                        </h2>
                        <span className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                          {formatBnNumber(healthWarnings.length)}টি
                        </span>
                      </div>
                      {loadingTenants ? (
                        <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#4C7169]">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>পরীক্ষা হচ্ছে...</span>
                        </div>
                      ) : healthWarnings.length === 0 ? (
                        <div className="py-5 flex items-center gap-2 text-xs font-semibold text-[#2FBF71]">
                          <CheckCircle2 className="h-4 w-4 shrink-0" />
                          <span>সব ব্যবসার ব্যালান্স ও সেটআপ স্বাভাবিক।</span>
                        </div>
                      ) : (
                        <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                          {healthWarnings.slice(0, 5).map((w) => (
                            <button
                              key={w.id}
                              type="button"
                              onClick={() => selectTab('customers', w.tenantId)}
                              className="w-full text-left py-2.5 flex items-start justify-between gap-2 hover:text-[#0E6B5C] dark:hover:text-[#E9A426] cursor-pointer"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                  {w.businessName}
                                </p>
                                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                                  {w.title}
                                </p>
                              </div>
                              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#4C7169]" />
                            </button>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => selectTab('health')}
                        className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 w-full flex items-center justify-between text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                      >
                        <span>সিস্টেম স্বাস্থ্য বিস্তারিত</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    </section>
                  </div>
                </div>
              )}

              {/* CUSTOMERS / TENANTS DIRECTORY TAB (A2) */}
              {activeTab === 'customers' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div>
                      <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        কাস্টমার তালিকা
                      </h1>
                      <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                        যেকোনো ব্যবসার সারিতে ক্লিক করলে বিস্তারিত ড্রয়ার খুলবে।
                      </p>
                    </div>
                  </div>

                  {/* Single Unified Toolbar: Search + Filters + Sort + CSV */}
                  <div className="xona-glass p-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: `সব (${formatBnNumber(merchantTenants.length)})` },
                          { id: 'active', label: `সক্রিয় (${formatBnNumber(activeTenantsCount)})` },
                          { id: 'suspended', label: `স্থগিত (${formatBnNumber(suspendedTenantsCount)})` },
                          {
                            id: 'zero_balance',
                            label: `০ মিনিট (${formatBnNumber(
                              merchantTenants.filter((t) => (Number(t.minutesBalance) || 0) <= 0).length,
                            )})`,
                          },
                          {
                            id: 'widget_live',
                            label: `উইজেট লাইভ (${formatBnNumber(
                              merchantTenants.filter(
                                (t) => Boolean(t.widgetKey && (t.allowedOrigins?.length ?? 0) > 0),
                              ).length,
                            )})`,
                          },
                          ...(systemTenants.length > 0
                            ? [
                                {
                                  id: 'system' as CustomerFilterMode,
                                  label: `ডেমো (${formatBnNumber(systemTenants.length)})`,
                                },
                              ]
                            : []),
                        ] as { id: CustomerFilterMode; label: string }[]
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setCustomerFilter(f.id)}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer xona-digits ${
                            customerFilter === f.id
                              ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                              : 'border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#E9A426]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <div className="relative w-full sm:w-56">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
                          strokeWidth={1.8}
                        />
                        <input
                          type="search"
                          value={searchTerm}
                          onChange={(e) => setSearchTerm(e.target.value)}
                          placeholder="যেমন: ব্যবসা বা ইমেইল..."
                          className="xona-input pl-9 py-2 text-xs placeholder:italic"
                        />
                      </div>
                      <select
                        aria-label="সাজানোর ক্রম"
                        value={customerSort}
                        onChange={(e) => setCustomerSort(e.target.value as CustomerSortMode)}
                        className="xona-input py-2 text-xs sm:w-40"
                      >
                        <option value="newest">নতুন নিবন্ধন আগে</option>
                        <option value="balance_desc">বেশি ব্যালান্স আগে</option>
                        <option value="balance_asc">কম ব্যালান্স আগে</option>
                        <option value="name">নাম অনুসারে</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleExportCustomersCsv}
                        disabled={filteredTenants.length === 0}
                        className="xona-btn-secondary py-2 px-3 text-xs whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
                        <span>CSV</span>
                      </button>
                    </div>
                  </div>

                  {loadingTenants ? (
                    <div className="xona-glass p-10 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                      <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
                      <span>কাস্টমার তালিকা লোড হচ্ছে...</span>
                    </div>
                  ) : filteredTenants.length === 0 ? (
                    <div className="xona-glass p-10 text-center">
                      <Building2
                        className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#B9CFC9]/45"
                        strokeWidth={1.6}
                      />
                      <p className="mt-4 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {searchTerm || customerFilter !== 'all'
                          ? 'এই ফিল্টারে কোনো ব্যবসা পাওয়া যায়নি'
                          : 'এখনো কোনো ব্যবসা নিবন্ধিত নেই'}
                      </p>
                      <p className="mt-1.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                        {searchTerm || customerFilter !== 'all'
                          ? 'অন্য নাম, ইমেইল বা ফিল্টার পরিবর্তন করে দেখুন।'
                          : 'নতুন কোনো ব্যবসা সাইনআপ করলেই সাথে সাথে এখানে দেখা যাবে।'}
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Desktop Row-Click Table */}
                      <div className="hidden md:block xona-glass overflow-visible">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-xs font-semibold text-[#42665E] dark:text-[#B9CFC9]">
                                <th className="py-3.5 px-4">ব্যবসা</th>
                                <th className="py-3.5 px-4">মালিক ও যোগাযোগ</th>
                                <th className="py-3.5 px-4">প্যাকেজ ও ব্যালান্স</th>
                                <th className="py-3.5 px-4">উইজেট ও শেষ কল</th>
                                <th className="py-3.5 px-4">স্ট্যাটাস</th>
                                <th className="py-3.5 px-4 text-right">আরও</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8 text-sm">
                              {filteredTenants.map((item) => {
                                const widgetLive = Boolean(
                                  item.widgetKey && (item.allowedOrigins?.length ?? 0) > 0,
                                );
                                const widgetHasKey = Boolean(item.widgetKey);
                                const lastCallDate = lastCallByTenant[item.tenantId];
                                const callsCnt = callsCountByTenant[item.tenantId] || 0;
                                const isSuspended = item.status === 'suspended';
                                const menuOpen = openRowDangerMenuId === item.tenantId;

                                return (
                                  <tr
                                    key={item.tenantId}
                                    onClick={() => selectTab('customers', item.tenantId)}
                                    className="hover:bg-[#0E6B5C]/[0.05] dark:hover:bg-[#FAF6F0]/[0.04] transition-colors cursor-pointer"
                                  >
                                    <td className="py-3.5 px-4">
                                      <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                                        {item.businessName}
                                      </p>
                                      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                                        {item.businessType || 'ধরন অনির্ধারিত'}
                                      </p>
                                    </td>
                                    <td className="py-3.5 px-4">
                                      <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                                        {item.ownerEmail}
                                      </p>
                                      {item.phone ? (
                                        <p className="text-xs font-mono text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                                          {item.phone}
                                        </p>
                                      ) : (
                                        <p className="text-xs text-[#7D928C] dark:text-[#9CB7B0] italic">
                                          ফোন নেই
                                        </p>
                                      )}
                                    </td>
                                    <td className="py-3.5 px-4 xona-digits tabular-nums">
                                      <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                                        {getPlanLabel(item.plan)}
                                      </p>
                                      <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                                        {formatBnNumber(item.minutesBalance)} মিনিট
                                      </p>
                                      <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                                        কল: {formatBnNumber(callsCnt)}টি
                                      </p>
                                    </td>
                                    <td className="py-3.5 px-4">
                                      <p
                                        className={`text-xs font-semibold ${
                                          widgetLive
                                            ? 'text-[#2FBF71]'
                                            : widgetHasKey
                                              ? 'text-[#E9A426]'
                                              : 'text-[#4C7169] dark:text-[#B9CFC9]'
                                        }`}
                                      >
                                        {widgetLive
                                          ? 'উইজেট লাইভ'
                                          : widgetHasKey
                                            ? 'কী প্রস্তুত'
                                            : 'উইজেট চালু নয়'}
                                      </p>
                                      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                                        {lastCallDate
                                          ? `শেষ কল: ${formatBnDateTime(lastCallDate.toISOString())}`
                                          : 'এখনো কল হয়নি'}
                                      </p>
                                    </td>
                                    <td className="py-3.5 px-4">
                                      <span
                                        className={`font-semibold text-xs ${
                                          item.status === 'active'
                                            ? 'text-[#2FBF71]'
                                            : item.status === 'paused'
                                              ? 'text-[#E9A426]'
                                              : 'text-[#E4572E]'
                                        }`}
                                      >
                                        {getStatusLabel(item.status)}
                                      </span>
                                      {isSuspended && item.statusReason && (
                                        <p className="text-[11px] text-[#E4572E] max-w-[160px] truncate">
                                          {item.statusReason}
                                        </p>
                                      )}
                                    </td>
                                    <td
                                      className="py-3.5 px-4 text-right"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <ActionMenuPopover
                                        open={menuOpen}
                                        onOpenChange={(next) =>
                                          setOpenRowDangerMenuId(next ? item.tenantId : null)
                                        }
                                        trigger={<MoreVertical className="h-4 w-4" />}
                                        triggerAriaLabel="অন্যান্য অ্যাকশন"
                                        sheetTitle={item.businessName}
                                        widthPx={188}
                                      >
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowDangerMenuId(null);
                                            selectTab('customers', item.tenantId);
                                          }}
                                          className="w-full flex items-center gap-2 rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 hover:bg-[#0E6B5C]/10 cursor-pointer font-semibold text-[#06231E] dark:text-[#FAF6F0]"
                                        >
                                          <Eye className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
                                          <span>বিবরণ দেখুন</span>
                                        </button>
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowDangerMenuId(null);
                                            setMinuteModalTenant(item);
                                            setMinuteMode('');
                                            setMinuteAmountInput('');
                                            setMinuteReasonInput('');
                                          }}
                                          className="w-full flex items-center gap-2 rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 hover:bg-[#0E6B5C]/10 cursor-pointer font-semibold text-[#0E6B5C] dark:text-[#E9A426]"
                                        >
                                          <Coins className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
                                          <span>মিনিট সমন্বয়</span>
                                        </button>
                                        <div className="my-1 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10" />
                                        <button
                                          type="button"
                                          role="menuitem"
                                          onClick={() => {
                                            setOpenRowDangerMenuId(null);
                                            setStatusModalTenant(item);
                                            setStatusReasonInput(item.statusReason || '');
                                          }}
                                          className={`w-full flex items-center gap-2 rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 cursor-pointer font-semibold ${
                                            isSuspended
                                              ? 'text-[#2FBF71] hover:bg-[#2FBF71]/10'
                                              : 'text-[#E4572E] hover:bg-[#E4572E]/10'
                                          }`}
                                        >
                                          {isSuspended ? (
                                            <>
                                              <CheckCircle2 className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
                                              <span>পুনরায় সচল করুন</span>
                                            </>
                                          ) : (
                                            <>
                                              <Ban className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
                                              <span>ব্লক / স্থগিত করুন</span>
                                            </>
                                          )}
                                        </button>
                                      </ActionMenuPopover>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Mobile Card List */}
                      <div className="md:hidden space-y-3">
                        {filteredTenants.map((item) => {
                          const widgetLive = Boolean(
                            item.widgetKey && (item.allowedOrigins?.length ?? 0) > 0,
                          );
                          const lastCallDate = lastCallByTenant[item.tenantId];

                          return (
                            <button
                              key={item.tenantId}
                              type="button"
                              onClick={() => selectTab('customers', item.tenantId)}
                              className="w-full text-left xona-glass p-4 space-y-2.5 cursor-pointer"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <h3 className="text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                    {item.businessName}
                                  </h3>
                                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] break-all mt-0.5">
                                    {item.ownerEmail} ·{' '}
                                    {item.phone ? (
                                      <span className="font-mono xona-digits">{item.phone}</span>
                                    ) : (
                                      <span className="italic">ফোন নেই</span>
                                    )}
                                  </p>
                                </div>
                                <span
                                  className={`text-xs font-semibold shrink-0 ${
                                    item.status === 'active'
                                      ? 'text-[#2FBF71]'
                                      : item.status === 'paused'
                                        ? 'text-[#E9A426]'
                                        : 'text-[#E4572E]'
                                  }`}
                                >
                                  {getStatusLabel(item.status)}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#355952] dark:text-[#B9CFC9] xona-digits tabular-nums">
                                <span>{formatBnNumber(item.minutesBalance)} মিনিট</span>
                                <span>{widgetLive ? 'উইজেট লাইভ' : 'উইজেট চালু নয়'}</span>
                                <span>
                                  {lastCallDate
                                    ? formatBnDateTime(lastCallDate.toISOString())
                                    : formatBanglaDate(item.createdAt)}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}

              {activeTab === 'calls' && (
                <AdminCallsView
                  tenants={tenants}
                  urlSubtab={subtab}
                  onSelectSubtab={(nextSub) => selectTab('calls', nextSub === 'all' ? undefined : nextSub)}
                  onInspectTenant={(tid) => selectTab('customers', tid)}
                  liveRingingCalls={liveRingingCalls}
                  demoTenantId={demoTenantId}
                  onAnswerDemoCall={handleAnswerDemoCall}
                  onDeclineDemoCall={handleDeclineDemoCall}
                  answeringDemoCall={answeringDemoCall}
                  decliningDemoCall={decliningDemoCall}
                />
              )}
              {activeTab === 'billing' && (
                <AdminBillingOrdersView
                  tenants={tenants}
                  onNavigateTab={(nextTab) => selectTab(nextTab)}
                />
              )}
              {activeTab === 'plans' && (
                <AdminPlansView onNavigateToPaymentSettings={navigateToPaymentSettings} />
              )}
              {activeTab === 'connections' && <AdminConnectionsView />}
              {activeTab === 'launch' && (
                <AdminLaunchControlsView
                  tenants={tenants}
                  urlSubtab={subtab}
                  onSelectSubtab={(nextSub) =>
                    selectTab('launch', nextSub === 'demo' ? undefined : nextSub)
                  }
                  onNavigateTab={(nextTab, nextSub) => selectTab(nextTab, nextSub)}
                />
              )}
              {activeTab === 'demo' && (
                <AdminDemoAnalyticsView onNavigateTab={(nextTab) => selectTab(nextTab)} />
              )}
              {activeTab === 'tickets' && <AdminSupportTicketsView tenants={tenants} />}
              {activeTab === 'abuse' && (
                <AdminAbuseMonitorView
                  tenants={tenants}
                  recentCalls={allRecentCalls}
                  onInspectTenant={(t) => handleOpenReadOnlyPreview(t)}
                  onNavigateToLimits={() => {
                    setSettingsScrollTarget('settings-limits');
                    selectTab('settings', 'limits');
                  }}
                />
              )}
              {activeTab === 'health' && <AdminSystemHealthView />}
              {activeTab === 'audit' && <AdminAuditLogView />}
              {activeTab === 'settings' && (
                <AdminSettingsView
                  tenants={tenants}
                  initialSection={settingsScrollTarget || subtab}
                  onSectionHandled={() => setSettingsScrollTarget(null)}
                  onNavigateTab={(nextTab, nextSub) => selectTab(nextTab, nextSub)}
                />
              )}
          </div>
          <footer className="mt-10 pt-5 pb-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
            <DevelopedByFooter />
          </footer>
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (4 primary + More drawer for 360px clarity) */}
      <nav
        aria-label="অ্যাডমিন মোবাইল নেভিগেশন"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/96 dark:bg-[#0A2E27]/96 backdrop-blur-xl px-1.5 pt-1.5 pb-2"
      >
        <div className="grid grid-cols-5 gap-1">
          {MOBILE_PRIMARY_TAB_IDS.map((tabId) => {
            const item = ADMIN_TABS.find((t) => t.id === tabId)!;
            const Icon = item.icon;
            const isActive = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 px-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'text-[#0E6B5C] dark:text-[#E9A426] font-semibold'
                    : 'text-[#4C7169] dark:text-[#B9CFC9]'
                }`}
              >
                <span className="relative inline-flex">
                  <Icon
                    className={`h-5 w-5 shrink-0 ${
                      isActive ? 'text-[#E9A426] fill-[#E9A426]/22' : ''
                    }`}
                    strokeWidth={isActive ? 2.1 : 1.75}
                  />
                  {item.id === 'calls' && adminRingingBadgeCount > 0 && (
                    <span
                      aria-label={`${toBanglaNumber(adminRingingBadgeCount)}টি কল রিং হচ্ছে`}
                      className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#E4572E] text-[10px] font-bold text-white flex items-center justify-center tabular-nums animate-pulse"
                    >
                      {toBanglaNumber(adminRingingBadgeCount)}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-full leading-tight">{item.mobileLabel}</span>
                <span
                  aria-hidden="true"
                  className={`h-1 w-1 rounded-full transition-opacity ${
                    isActive ? 'bg-[#E9A426] opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMoreOpen((v) => !v)}
            className={`flex flex-col items-center justify-center gap-0.5 rounded-xl py-1 px-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
              mobileMoreOpen || !MOBILE_PRIMARY_TAB_IDS.includes(activeTab)
                ? 'text-[#0E6B5C] dark:text-[#E9A426] font-semibold'
                : 'text-[#4C7169] dark:text-[#B9CFC9]'
            }`}
          >
            <Menu className="h-5 w-5 shrink-0" strokeWidth={1.9} />
            <span className="truncate max-w-full leading-tight">আরও</span>
            <span
              aria-hidden="true"
              className={`h-1 w-1 rounded-full transition-opacity ${
                !MOBILE_PRIMARY_TAB_IDS.includes(activeTab)
                  ? 'bg-[#E9A426] opacity-100'
                  : 'opacity-0'
              }`}
            />
          </button>
        </div>
      </nav>

      {/* Mobile "More" Drawer Sheet for remaining 8 Super Admin tabs */}
      <AnimatePresence>
        {mobileMoreOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMobileMoreOpen(false)}
            className="lg:hidden fixed inset-0 z-40 bg-[#06231E]/72 backdrop-blur-sm flex items-end"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-h-[75vh] overflow-y-auto xona-scroll-clean rounded-t-[26px] border-t border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 pb-8 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12">
                <p className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  সুপার অ্যাডমিন মডিউলসমূহ
                </p>
                <button
                  type="button"
                  onClick={() => setMobileMoreOpen(false)}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {ADMIN_TABS.filter((t) => !MOBILE_PRIMARY_TAB_IDS.includes(t.id)).map((item) => {
                  const Icon = item.icon;
                  const isActive = item.id === activeTab;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectTab(item.id)}
                      className={`flex items-center gap-2.5 rounded-2xl border p-3 text-left text-xs font-semibold transition-colors cursor-pointer ${
                        isActive
                          ? 'border-[#E9A426] bg-[#E9A426]/14 text-[#06231E] dark:text-[#FAF6F0]'
                          : 'border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 text-[#2C4E47] dark:text-[#B9CFC9]'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive ? 'text-[#0E6B5C] dark:text-[#E9A426]' : ''
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* BLOCK / UNBLOCK TENANT MODAL */}
      <AnimatePresence>
        {statusModalTenant && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/80 backdrop-blur-sm p-4"
          >
            <motion.form
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onSubmit={handleToggleTenantStatus}
              className="w-full max-w-md rounded-[24px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {statusModalTenant.status === 'suspended'
                    ? 'অ্যাকাউন্ট সচল করুন'
                    : 'অ্যাকাউন্ট স্থগিত করুন'}
                </h2>
                <button
                  type="button"
                  onClick={() => setStatusModalTenant(null)}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
              <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                ব্যবসা: <strong>{statusModalTenant.businessName}</strong>
              </p>

              {statusModalTenant.status !== 'suspended' && (
                <div>
                  <label className="block text-xs font-semibold mb-1.5">
                    স্থগিত করার কারণ (মার্চেন্ট প্যানেলে দেখাবে)
                  </label>
                  <textarea
                    rows={3}
                    maxLength={400}
                    required
                    value={statusReasonInput}
                    onChange={(e) => setStatusReasonInput(e.target.value)}
                    placeholder="যেমন: বিল বকেয়া বা নীতিমালা ভঙ্গের কারণে সাময়িক স্থগিত।"
                    className="xona-input text-sm"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setStatusModalTenant(null)}
                  className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={savingTenantStatus}
                  className="xona-btn-primary px-5 py-2 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
                >
                  {savingTenantStatus && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                  <span>
                    {statusModalTenant.status === 'suspended'
                      ? 'পুনরায় সচল করুন'
                      : 'স্থগিত নিশ্চিত করুন'}
                  </span>
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* MANUAL MINUTE ADJUST MODAL (NO pre-selected mode or amount) */}
      <AnimatePresence>
        {minuteModalTenant && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/80 backdrop-blur-sm sm:p-4"
          >
            <motion.form
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              onSubmit={handleAdjustTenantMinutes}
              className="w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  মিনিট সমন্বয়
                </h2>
                <button
                  type="button"
                  onClick={() => setMinuteModalTenant(null)}
                  className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>

              <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] xona-digits">
                {minuteModalTenant.businessName} · বর্তমান ব্যালান্স:{' '}
                <strong>{formatBnNumber(minuteModalTenant.minutesBalance)} মিনিট</strong>
              </p>

              <div>
                <p className="text-xs font-semibold mb-1.5 flex items-center gap-1.5">
                  <span>সমন্বয়ের ধরন *</span>
                  {!minuteMode && (
                    <span className="text-[10px] font-bold text-[#E4572E]">খালি</span>
                  )}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMinuteMode('grant')}
                    className={`rounded-xl py-2 text-xs font-bold cursor-pointer border ${
                      minuteMode === 'grant'
                        ? 'border-[#2FBF71] bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                        : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14'
                    }`}
                  >
                    + মিনিট যোগ করুন
                  </button>
                  <button
                    type="button"
                    onClick={() => setMinuteMode('deduct')}
                    className={`rounded-xl py-2 text-xs font-bold cursor-pointer border ${
                      minuteMode === 'deduct'
                        ? 'border-[#E4572E] bg-[#E4572E]/15 text-[#B53714] dark:text-[#FFB09A]'
                        : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14'
                    }`}
                  >
                    - মিনিট কাটুন
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 flex items-center gap-1.5">
                  <span>মিনিটের সংখ্যা *</span>
                  {!minuteAmountInput.trim() && (
                    <span className="text-[10px] font-bold text-[#E4572E]">খালি</span>
                  )}
                </label>
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  required
                  value={minuteAmountInput}
                  onChange={(e) => setMinuteAmountInput(e.target.value)}
                  placeholder="যেমন: ১০০"
                  className="xona-input font-mono text-sm xona-digits placeholder:italic"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">কারণ (অডিট লগে সংরক্ষিত হবে) *</label>
                <input
                  type="text"
                  minLength={3}
                  maxLength={400}
                  required
                  value={minuteReasonInput}
                  onChange={(e) => setMinuteReasonInput(e.target.value)}
                  placeholder="যেমন: প্রোমোশনাল বোনাস বা ম্যানুয়াল সমন্বয়"
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setMinuteModalTenant(null)}
                  className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={savingMinutesAdjust || !minuteMode || !minuteAmountInput.trim()}
                  className="xona-btn-primary px-5 py-2 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
                >
                  {savingMinutesAdjust && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                  <span>নিশ্চিত করুন</span>
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* URL-SYNCED RIGHT-SIDE TENANT DRAWER (/admin/customers/:tenantId) */}
      <AnimatePresence>
        {selectedCustomerTenant && (() => {
          const tenantOrders = allOrders.filter(
            (o) => o.tenantId === selectedCustomerTenant.tenantId,
          );
          const tenantCalls = allRecentCalls.filter(
            (c) => c.tenantId === selectedCustomerTenant.tenantId,
          );
          const paidOrdersCount = tenantOrders.filter(
            (o) => o.status === 'paid' || o.status === 'manual-approved',
          ).length;
          const totalSpentBdt = tenantOrders
            .filter((o) => o.status === 'paid' || o.status === 'manual-approved')
            .reduce((sum, o) => sum + (Number(o.amountBdt) || 0), 0);
          const domainsList = Array.isArray(selectedCustomerTenant.allowedOrigins)
            ? selectedCustomerTenant.allowedOrigins
            : [];

          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex justify-end bg-[#06231E]/75 backdrop-blur-sm"
              onClick={() => selectTab('customers')}
            >
              <motion.aside
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ duration: 0.22 }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-xl h-full overflow-y-auto xona-scroll-clean border-l border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 sm:p-6 flex flex-col gap-5 shadow-2xl"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      ব্যবসার বিবরণ · {getStatusLabel(selectedCustomerTenant.status)}
                    </p>
                    <h2 className="mt-0.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {selectedCustomerTenant.businessName}
                    </h2>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] break-all">
                      {selectedCustomerTenant.ownerName} · {selectedCustomerTenant.ownerEmail} ·{' '}
                      {selectedCustomerTenant.phone || <span className="italic">ফোন নেই</span>}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => selectTab('customers')}
                    aria-label="ড্রয়ার বন্ধ করুন"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 cursor-pointer shrink-0"
                  >
                    <X className="h-4 w-4" strokeWidth={2} />
                  </button>
                </div>

                {/* Mini-tabs: সারসংক্ষেপ / কল / বিলিং / ডোমেইন */}
                <div className="flex flex-wrap gap-1.5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
                  {(
                    [
                      { id: 'overview', label: 'সারসংক্ষেপ' },
                      { id: 'calls', label: `কল (${formatBnNumber(tenantCalls.length)})` },
                      { id: 'billing', label: `বিলিং (${formatBnNumber(tenantOrders.length)})` },
                      { id: 'domains', label: `ডোমেইন (${formatBnNumber(domainsList.length)})` },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setCustomerDetailTab(st.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer xona-digits ${
                        customerDetailTab === st.id
                          ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                          : 'border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#E9A426]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div className="flex-1 space-y-4">
                  {customerDetailTab === 'overview' && (
                    <>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-3.5">
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">মিনিট ব্যালান্স</p>
                          <p className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                            {formatBnNumber(selectedCustomerTenant.minutesBalance)} মিনিট
                          </p>
                          <p className="text-[11px] text-[#0E6B5C] dark:text-[#E9A426]">
                            {getPlanLabel(selectedCustomerTenant.plan)}
                          </p>
                        </div>

                        <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-3.5">
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">কল ও ব্যবহার</p>
                          <p className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                            {formatBnNumber(callsCountByTenant[selectedCustomerTenant.tenantId] || 0)} কল
                          </p>
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                            ব্যবহৃত: {formatBnNumber(Math.round(minutesUsedByTenant[selectedCustomerTenant.tenantId] || 0))} মিনিট
                          </p>
                        </div>

                        <div className="col-span-2 sm:col-span-1 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-3.5">
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">উইজেট</p>
                          <p
                            className={`mt-1 text-sm font-bold ${
                              selectedCustomerTenant.widgetKey && domainsList.length > 0
                                ? 'text-[#2FBF71]'
                                : 'text-[#E9A426]'
                            }`}
                          >
                            {selectedCustomerTenant.widgetKey && domainsList.length > 0
                              ? 'উইজেট লাইভ'
                              : 'উইজেট অসম্পূর্ণ'}
                          </p>
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                            {lastCallByTenant[selectedCustomerTenant.tenantId]
                              ? formatBnDateTime(lastCallByTenant[selectedCustomerTenant.tenantId].toISOString())
                              : 'এখনো কল হয়নি'}
                          </p>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#4C7169] dark:text-[#B9CFC9]">ব্যবসার ধরন</span>
                          <span className="font-semibold">
                            {selectedCustomerTenant.businessType || 'অনির্ধারিত'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#4C7169] dark:text-[#B9CFC9]">নিবন্ধনের তারিখ</span>
                          <span className="font-semibold xona-digits">
                            {formatBanglaDate(selectedCustomerTenant.createdAt)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#4C7169] dark:text-[#B9CFC9]">ফোন নম্বর</span>
                          <span className="font-semibold xona-digits">
                            {selectedCustomerTenant.phone || <span className="italic text-[#7D928C]">ফোন নেই</span>}
                          </span>
                        </div>
                        {selectedCustomerTenant.status === 'suspended' &&
                          selectedCustomerTenant.statusReason && (
                            <p className="pt-1.5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-[#E4572E]">
                              স্থগিত কারণ: {selectedCustomerTenant.statusReason}
                            </p>
                          )}
                      </div>
                    </>
                  )}

                  {customerDetailTab === 'calls' && (
                    <div className="space-y-2.5">
                      {tenantCalls.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 p-8 text-center text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                          এই ব্যবসার জন্য এখনো কোনো কল রেকর্ড পাওয়া যায়নি।
                        </div>
                      ) : (
                        <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 overflow-hidden">
                          {tenantCalls.slice(0, 20).map((c) => (
                            <div key={c.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                              <div className="min-w-0">
                                <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                  {c.customerName || c.customerPhone || 'ওয়েব ভিজিটর'}
                                </p>
                                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                                  {formatBnDateTime(c.startedAt ?? c.endedAt)}
                                </p>
                              </div>
                              <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits shrink-0">
                                {toBanglaNumber(formatDurationDigits(c.durationSeconds))} · {formatBnNumber(c.minutesUsed ?? 0)} মিনিট
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => selectTab('calls')}
                        className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                      >
                        <span>সব কল দেখুন</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {customerDetailTab === 'billing' && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                        <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-3.5">
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">বর্তমান ব্যালান্স</p>
                          <p className="mt-1 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                            {formatBnNumber(selectedCustomerTenant.minutesBalance)} মিনিট
                          </p>
                        </div>
                        <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-3.5">
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">অনুমোদিত অর্ডার</p>
                          <p className="mt-1 font-serif-bn text-lg font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                            {formatBnNumber(paidOrdersCount)}টি
                          </p>
                        </div>
                        <div className="col-span-2 sm:col-span-1 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-3.5">
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">মোট পরিশোধ</p>
                          <p className="mt-1 font-serif-bn text-lg font-bold text-[#2FBF71] xona-digits">
                            {formatBnBdt(totalSpentBdt)}
                          </p>
                        </div>
                      </div>

                      {tenantOrders.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 p-6 text-center text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                          এই ব্যবসার এখনো কোনো বিলিং অর্ডার নেই।
                        </div>
                      ) : (
                        <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 overflow-hidden">
                          {tenantOrders.slice(0, 12).map((ord) => {
                            const meta = getOrderStatusMeta(ord.status);
                            return (
                              <div key={ord.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                                <div className="min-w-0">
                                  <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                    {ord.planSnapshot?.name || 'প্যাকেজ'} ·{' '}
                                    <span className="font-mono text-[11px]">{ord.orderId}</span>
                                  </p>
                                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                                    {formatBnDateTime(ord.createdAt)}
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                                    {formatBnBdt(ord.amountBdt)}
                                  </p>
                                  <span
                                    className={`text-[11px] font-semibold ${
                                      meta.tone === 'emerald'
                                        ? 'text-[#2FBF71]'
                                        : meta.tone === 'amber'
                                          ? 'text-[#E9A426]'
                                          : 'text-[#E4572E]'
                                    }`}
                                  >
                                    {meta.label}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {!customerAuditLoading && customerAuditRows.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                              সাম্প্রতিক সমন্বয় ও অডিট
                            </p>
                            <button
                              type="button"
                              onClick={() => selectTab('audit')}
                              className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                            >
                              সব অডিট লগ →
                            </button>
                          </div>
                          <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10 rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12">
                            {customerAuditRows.slice(0, 4).map((row) => (
                              <div key={row.id} className="p-3 text-xs space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                                    {row.title}
                                  </span>
                                  <span className="text-[11px] text-[#4C7169] xona-digits">{row.timeStr}</span>
                                </div>
                                <p className="text-[#355952] dark:text-[#B9CFC9]">{row.details}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {customerDetailTab === 'domains' && (
                    <div className="space-y-3">
                      <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-4 space-y-2 text-xs">
                        <p className="font-bold text-[#06231E] dark:text-[#FAF6F0] inline-flex items-center gap-1.5">
                          <Globe className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
                          <span>অনুমোদিত ওয়েবসাইট ডোমেইন ({formatBnNumber(domainsList.length)}টি)</span>
                        </p>
                        {domainsList.length === 0 ? (
                          <p className="text-[#4C7169] dark:text-[#B9CFC9] italic">
                            কোনো ডোমেইন এখনো যুক্ত করা হয়নি।
                          </p>
                        ) : (
                          <ul className="space-y-1.5">
                            {domainsList.map((origin) => (
                              <li
                                key={origin}
                                className="rounded-lg bg-[#0E6B5C]/[0.06] dark:bg-[#06231E]/60 px-3 py-2 font-mono text-xs text-[#06231E] dark:text-[#FAF6F0] break-all"
                              >
                                {origin}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 p-4 text-xs space-y-1">
                        <p className="font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                          উইজেট কী স্ট্যাটাস
                        </p>
                        <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          {selectedCustomerTenant.widgetKey ? 'উইজেট কী প্রস্তুত' : 'তৈরি করা হয়নি'}
                        </p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 relative">
                  <button
                    type="button"
                    onClick={() => handleOpenReadOnlyPreview(selectedCustomerTenant)}
                    className="xona-btn-primary flex-1 py-2.5 text-xs sm:text-sm cursor-pointer"
                  >
                    <Eye className="h-4 w-4" strokeWidth={2} />
                    <span>রিড-অনলি প্রিভিউ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMinuteModalTenant(selectedCustomerTenant);
                      setMinuteMode('');
                      setMinuteAmountInput('');
                      setMinuteReasonInput('');
                    }}
                    className="xona-btn-secondary py-2.5 px-4 text-xs sm:text-sm cursor-pointer"
                  >
                    <Coins className="h-4 w-4" strokeWidth={1.9} />
                    <span>মিনিট সমন্বয়</span>
                  </button>
                  <ActionMenuPopover
                    open={drawerDangerMenuOpen}
                    onOpenChange={setDrawerDangerMenuOpen}
                    trigger={<MoreVertical className="h-4 w-4" />}
                    triggerAriaLabel="বিপজ্জনক অ্যাকশন মেনু"
                    triggerClassName="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 hover:border-[#E4572E] cursor-pointer"
                    sheetTitle={selectedCustomerTenant.businessName}
                    preferredPlacement="top"
                    widthPx={204}
                    menuClassName="border-[#E4572E]/35"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDrawerDangerMenuOpen(false);
                        setStatusModalTenant(selectedCustomerTenant);
                        setStatusReasonInput(selectedCustomerTenant.statusReason || '');
                      }}
                      className={`w-full flex items-center gap-2 rounded-lg px-3 py-2.5 sm:py-2 cursor-pointer font-semibold ${
                        selectedCustomerTenant.status === 'suspended'
                          ? 'text-[#2FBF71] hover:bg-[#2FBF71]/10'
                          : 'text-[#E4572E] hover:bg-[#E4572E]/10'
                      }`}
                    >
                      {selectedCustomerTenant.status === 'suspended' ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
                          <span>অ্যাকাউন্ট সচল করুন</span>
                        </>
                      ) : (
                        <>
                          <Ban className="h-4 w-4 sm:h-3.5 sm:w-3.5 shrink-0" />
                          <span>ব্লক / স্থগিত করুন</span>
                        </>
                      )}
                    </button>
                  </ActionMenuPopover>
                </div>
              </motion.aside>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* READ-ONLY IMPERSONATE VIEW (ISOLATED adminDb, ZERO WRITES) */}
      <AnimatePresence>
        {readOnlyPreviewTenant && (
          <AdminTenantReadOnlyView
            tenant={readOnlyPreviewTenant}
            onClose={() => setReadOnlyPreviewTenant(null)}
          />
        )}
      </AnimatePresence>

      {/* GLOBAL SUPER ADMIN MULTI-CALL SUPPORT & DEMO CALL CENTRE (HOLD / SWITCH + QUEUE) */}
      <AdminSupportCallCenter
        firestoreDb={db}
        supportTenantId={supportTenantId}
        ringingCalls={activeAdminRingingQueue}
        answeredCalls={myAnsweredAdminCalls}
        tenants={tenants}
        answeringKey={answeringCallKey}
        decliningKey={decliningCallKey}
        endingKey={endingCallKey}
        onAnswer={handleAnswerDemoCall}
        onIgnore={handleDeclineDemoCall}
        onEndCall={handleEndDemoCall}
        onMicDeniedReleaseLock={handleDemoMicDeniedRelease}
      />

      {/* GLOBAL ADMIN TOAST (e.g. wrong-portal redirect notice) */}
      <AnimatePresence>
        {adminToast && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-20 lg:bottom-6 left-4 right-4 sm:left-auto sm:right-6 z-[80] flex items-center justify-center sm:justify-start gap-2.5 rounded-full border border-[#E9A426]/50 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-[0_18px_40px_-10px_rgba(6,35,30,0.8)]"
          >
            <span className="h-2.5 w-2.5 rounded-full bg-[#E9A426] shrink-0" />
            <span>{adminToast}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
