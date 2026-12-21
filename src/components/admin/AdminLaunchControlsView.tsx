import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  FlaskConical,
  HelpCircle,
  History,
  Loader2,
  Lock,
  Megaphone,
  Pencil,
  PhoneCall,
  Plus,
  Power,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  createInitialDemoSeedSteps,
  DEMO_TENANT_ID,
  DEMO_WIDGET_KEY,
  DemoSeedStepError,
  extractFirebaseErrorCode,
  logAdminAudit,
  resolveDemoStatusMeta,
  seedAndEnablePublicDemoTx,
  seedTestEnvironmentDemoTenants,
  translateDemoSeedErrorBn,
  type DemoSeedStepProgress,
} from '../../lib/adminOpsUtils';
import { executePlanDedupeAndCanonicalSync, formatBnNumber } from '../../lib/billingUtils';
import { ACTIVE_FIREBASE_PROJECT_ID, IS_TEST } from '../../lib/environment';
import { adminAuth, adminDb as db } from '../../lib/firebase';
import {
  DEFAULT_DEMO_ALLOWED_ORIGINS,
  DEFAULT_LAUNCH_SETTINGS,
  evaluatePublicDemoAvailability,
  getDhakaDateKey,
  mergeLaunchSettings,
} from '../../lib/launchDefaults';
import {
  formatBanglaDateTime,
  type AdminTabId,
  type LaunchFaqItem,
  type LaunchHistoryRecord,
  type LaunchSectionKey,
  type LaunchSettings,
  type TenantRecord,
} from '../../types/xona';

export type LaunchSubTab = 'demo' | 'announcement' | 'faq' | 'contact' | 'policies';

const LAUNCH_SUBTAB_IDS: readonly LaunchSubTab[] = [
  'demo',
  'announcement',
  'faq',
  'contact',
  'policies',
];

function normalizeLaunchSubTab(candidate?: string): LaunchSubTab {
  if (!candidate) return 'demo';
  if (candidate === 'live-toggle' || candidate === 'checklist' || candidate === 'status') {
    return 'demo';
  }
  return LAUNCH_SUBTAB_IDS.includes(candidate as LaunchSubTab)
    ? (candidate as LaunchSubTab)
    : 'demo';
}

interface AdminLaunchControlsViewProps {
  tenants: TenantRecord[];
  urlSubtab?: string;
  onSelectSubtab?: (subtab: LaunchSubTab) => void;
  onNavigateTab?: (tab: AdminTabId, subtab?: string) => void;
}

export function AdminLaunchControlsView({
  tenants,
  urlSubtab,
  onSelectSubtab,
  onNavigateTab,
}: AdminLaunchControlsViewProps) {
  const { adminUser, adminTotpEnabled, adminTotpConfigLoading } = useAuth();
  const {
    siteName,
    workerUrl,
    trialMinutes,
    activePlans,
    plansLoaded,
    launchSettings,
    launchLoaded,
    settingsLoaded,
    demoUsage,
    demoUsageLoaded,
    lastBackupAt,
    platformSecurity,
    platformSecurityLoaded,
    updateLaunchSection,
  } = useSiteSettings();

  const checklistReady =
    settingsLoaded &&
    launchLoaded &&
    plansLoaded &&
    demoUsageLoaded &&
    platformSecurityLoaded &&
    !adminTotpConfigLoading;

  const [draft, setDraft] = useState<LaunchSettings>(launchSettings);
  const [originsText, setOriginsText] = useState<string>(
    (launchSettings.demoAllowedOrigins || DEFAULT_DEMO_ALLOWED_ORIGINS).join('\n'),
  );
  const [savingSection, setSavingSection] = useState<LaunchSectionKey | null>(null);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [seedingTestSandbox, setSeedingTestSandbox] = useState(false);
  const [seedSteps, setSeedSteps] = useState<DemoSeedStepProgress[] | null>(null);
  const [resettingTodayCap, setResettingTodayCap] = useState(false);
  const [sectionFeedback, setSectionFeedback] = useState<{
    section: LaunchSectionKey | 'demo_seed' | 'test_sandbox';
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const location = useLocation();
  const [editingDemoIds, setEditingDemoIds] = useState(false);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [activePolicyTab, setActivePolicyTab] = useState<'privacy' | 'terms' | 'refund'>('privacy');
  const [historyList, setHistoryList] = useState<LaunchHistoryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  const activeSubTab: LaunchSubTab = useMemo(() => {
    const trimmed = location.pathname.replace(/^\/admin\/?/, '').replace(/\/+$/, '');
    const parts = trimmed ? trimmed.split('/').filter(Boolean) : [];
    const routeCandidate =
      parts[0] === 'launch' && parts[1] ? decodeURIComponent(parts[1]) : undefined;
    return normalizeLaunchSubTab(routeCandidate ?? urlSubtab);
  }, [location.pathname, urlSubtab]);

  useEffect(() => {
    setDraft(mergeLaunchSettings(launchSettings));
    setOriginsText(
      (launchSettings.demoAllowedOrigins || DEFAULT_DEMO_ALLOWED_ORIGINS).join('\n'),
    );
  }, [launchSettings]);

  // Real-time Launch Control change history
  useEffect(() => {
    const q = query(collection(db, 'launchHistory'), orderBy('createdAt', 'desc'), limit(25));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const rows: LaunchHistoryRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<LaunchHistoryRecord, 'id'>),
        }));
        setHistoryList(rows);
        setLoadingHistory(false);
      },
      () => {
        setHistoryList([]);
        setLoadingHistory(false);
      },
    );
    return () => unsub();
  }, []);

  const demoTenantRecord = useMemo(
    () => tenants.find((t) => t.tenantId === DEMO_TENANT_ID) ?? null,
    [tenants],
  );

  const demoAvailability = useMemo(
    () =>
      evaluatePublicDemoAvailability({
        launchSettings: draft,
        workerUrl,
        demoUsage,
      }),
    [draft, workerUrl, demoUsage],
  );

  const budgetPercent = Math.min(
    100,
    Math.round(
      (demoAvailability.budgetUsedMinutes / Math.max(1, demoAvailability.budgetTotalMinutes)) * 100,
    ),
  );
  const dailyPercent = Math.min(
    100,
    Math.round(
      (demoAvailability.dailyUsedMinutes / Math.max(1, demoAvailability.dailyCapMinutes)) * 100,
    ),
  );

  const parseOrigins = (): string[] => {
    const cleaned = originsText
      .split(/[\n,]/)
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter((s) => s.startsWith('https://'))
      .slice(0, 10);
    return cleaned.length > 0 ? cleaned : [...DEFAULT_DEMO_ALLOWED_ORIGINS];
  };

  // TEST-only Sandbox Demo Seeder (NEVER active in production)
  const handleSeedTestSandbox = async () => {
    if (!IS_TEST || !adminUser?.email || seedingTestSandbox) return;
    setSeedingTestSandbox(true);
    setSectionFeedback(null);
    try {
      const plansSnap = await getDocs(query(collection(db, 'plans'), limit(1)));
      if (plansSnap.empty) {
        await executePlanDedupeAndCanonicalSync(db, []);
      }
      const res = await seedTestEnvironmentDemoTenants(db, {
        activePlans,
        existingLaunch: launchSettings,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
      setSectionFeedback({
        section: 'test_sandbox',
        type: 'ok',
        text: `TEST ডেমো সিড সম্পন্ন হয়েছে (${res.seededTenants.join(', ')} · ${formatBnNumber(res.knowledgeCount)}টি জ্ঞানভাণ্ডার আইটেম)।`,
      });
    } catch (err) {
      setSectionFeedback({
        section: 'test_sandbox',
        type: 'err',
        text: err instanceof Error ? err.message : 'TEST ডেমো সিড করা যায়নি।',
      });
    } finally {
      setSeedingTestSandbox(false);
    }
  };

  // One-click Public Live Demo Seeder & Activator (never silent, guarded by checklistReady)
  const handleEnableAndSeedPublicDemo = async () => {
    if (!checklistReady || seedingDemo) return;
    if (!adminUser?.uid || !adminUser?.email) {
      const msg =
        'সুপার অ্যাডমিন সেশন বা ইমেইল যাচাই হয়নি (unauthenticated) — অনুগ্রহ করে পুনরায় লগইন করে আবার চেষ্টা করুন।';
      console.error('[DemoSeed] FAIL missing_admin_session', {
        hasUid: Boolean(adminUser?.uid),
        hasEmail: Boolean(adminUser?.email),
      });
      const failedInit = createInitialDemoSeedSteps().map((step, idx) =>
        idx === 0
          ? {
              ...step,
              status: 'error' as const,
              errorCode: 'unauthenticated',
              errorMessageBn: msg,
            }
          : step,
      );
      setSeedSteps(failedInit);
      setSectionFeedback({
        section: 'demo_seed',
        type: 'err',
        text: msg,
      });
      return;
    }

    setSeedingDemo(true);
    setSectionFeedback(null);
    setSeedSteps(createInitialDemoSeedSteps());
    console.info(
      `[DemoSeed] CLICK actorEmail=${adminUser.email} actorUid=${adminUser.uid} cap=${draft.demoCapMinutes}m budget=${draft.demoBudgetMinutes}m daily=${draft.demoDailyCapMinutes}m`,
    );

    try {
      const allowedOrigins = parseOrigins();
      const res = await seedAndEnablePublicDemoTx(db, {
        activePlans,
        existingLaunch: draft,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
        demoCapMinutes: draft.demoCapMinutes,
        demoBudgetMinutes: draft.demoBudgetMinutes,
        demoDailyCapMinutes: draft.demoDailyCapMinutes,
        demoMaxCallsPerVisitorPerDay: draft.demoMaxCallsPerVisitorPerDay,
        demoAllowedOrigins: allowedOrigins,
        refreshAuthToken: async () => {
          const current = adminAuth.currentUser;
          if (!current) {
            const authErr = new Error('অ্যাডমিন অথেনটিকেশন সেশন পাওয়া যায়নি।') as Error & {
              code?: string;
            };
            authErr.code = 'unauthenticated';
            throw authErr;
          }
          await current.getIdToken(true);
        },
        onStepProgress: (update) => {
          setSeedSteps((prev) =>
            (prev ?? createInitialDemoSeedSteps()).map((step) =>
              step.stepId === update.stepId ? update : step,
            ),
          );
        },
      });
      setDraft((prev) => ({
        ...prev,
        demoEnabled: true,
        demoTenantId: res.demoTenantId,
        demoWidgetKey: res.demoWidgetKey,
        demoAllowedOrigins: allowedOrigins,
      }));
      const auditWarn =
        !res.auditLogged || !res.historyLogged
          ? ' (নোট: অডিট বা ইতিহাস লগ লেখা আংশিক বাকি থাকতে পারে)'
          : '';
      setSectionFeedback({
        section: 'demo_seed',
        type: 'ok',
        text: `পাবলিক লাইভ ডেমো চালু হয়েছে — "${res.demoTenantId}" ব্যবসা, এজেন্ট "${res.agentId}", ${formatBnNumber(res.knowledgeCount)}টি বাংলা জ্ঞানভাণ্ডার আইটেম এবং "${res.demoWidgetKey}" উইজেট কী সিঙ্ক করা হয়েছে।${auditWarn}`,
      });
    } catch (err) {
      const code = extractFirebaseErrorCode(err);
      const stepErr = err instanceof DemoSeedStepError ? err : null;
      const reasonBn = stepErr ? stepErr.message : translateDemoSeedErrorBn('পাবলিক ডেমো চালু', err);
      console.error(
        `[DemoSeed] CATCH step=${stepErr?.stepId ?? 'unknown'} path=${stepErr?.docPath ?? 'unknown'} code=${code}`,
        err,
      );
      setSeedSteps((prev) => {
        const list = prev ?? createInitialDemoSeedSteps();
        if (list.some((s) => s.status === 'error')) return list;
        const targetIdx = list.findIndex((s) => s.status === 'running');
        const idxToMark = targetIdx !== -1 ? targetIdx : 0;
        return list.map((s, idx) =>
          idx === idxToMark
            ? {
                ...s,
                status: 'error',
                errorCode: code,
                errorMessageBn: reasonBn,
              }
            : s,
        );
      });
      setSectionFeedback({
        section: 'demo_seed',
        type: 'err',
        text: stepErr
          ? `${stepErr.stepLabelBn} (${stepErr.docPath}): ${reasonBn}`
          : reasonBn,
      });
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleToggleDemoEnabled = async (nextEnabled: boolean) => {
    if (!checklistReady || savingSection === 'demo_hero') return;
    if (!adminUser?.uid || !adminUser?.email) {
      const msg =
        'সুপার অ্যাডমিন সেশন যাচাই হয়নি (unauthenticated) — অনুগ্রহ করে পুনরায় লগইন করে চেষ্টা করুন।';
      console.error('[DemoToggle] FAIL missing_admin_session');
      setSectionFeedback({ section: 'demo_seed', type: 'err', text: msg });
      return;
    }
    setSavingSection('demo_hero');
    setSectionFeedback(null);
    console.info(`[DemoToggle] START nextEnabled=${nextEnabled} path=settings/launch`);
    try {
      await adminAuth.currentUser?.getIdToken(true).catch(() => undefined);
      const allowedOrigins = parseOrigins();
      await updateLaunchSection(
        'demo_hero',
        {
          ...draft,
          demoEnabled: nextEnabled,
          demoAllowedOrigins: allowedOrigins,
        },
        nextEnabled ? 'পাবলিক লাইভ ডেমো চালু করা হয়েছে' : 'পাবলিক লাইভ ডেমো সাময়িকভাবে বন্ধ করা হয়েছে',
        adminUser.uid,
        adminUser.email,
      );
      setDraft((prev) => ({ ...prev, demoEnabled: nextEnabled }));
      void logAdminAudit(db, {
        action: nextEnabled ? 'public_demo_on' : 'public_demo_off',
        category: 'demo',
        targetType: 'settings',
        targetId: 'launch',
        targetLabel: 'পাবলিক লাইভ ডেমো',
        details: nextEnabled ? 'পাবলিক লাইভ ডেমো চালু করা হয়েছে।' : 'পাবলিক লাইভ ডেমো বন্ধ করা হয়েছে।',
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
      console.info(`[DemoToggle] OK nextEnabled=${nextEnabled} path=settings/launch`);
      setSectionFeedback({
        section: 'demo_seed',
        type: 'ok',
        text: nextEnabled
          ? 'পাবলিক লাইভ ডেমো চালু হয়েছে — ল্যান্ডিং পেজে এখন লাইভ কল বাটন দেখাবে।'
          : 'পাবলিক লাইভ ডেমো বন্ধ করা হয়েছে — ল্যান্ডিং পেজে "শীঘ্রই চালু হচ্ছে" দেখাবে।',
      });
    } catch (err) {
      const code = extractFirebaseErrorCode(err);
      console.error(`[DemoToggle] FAIL nextEnabled=${nextEnabled} path=settings/launch code=${code}`, err);
      setSectionFeedback({
        section: 'demo_seed',
        type: 'err',
        text: translateDemoSeedErrorBn(
          nextEnabled ? 'পাবলিক ডেমো চালু' : 'পাবলিক ডেমো বন্ধ',
          err,
        ),
      });
    } finally {
      setSavingSection(null);
    }
  };

  const handleResetTodayDemoQuota = async () => {
    if (!adminUser?.uid || !adminUser?.email) {
      const msg =
        'সুপার অ্যাডমিন সেশন যাচাই হয়নি (unauthenticated) — অনুগ্রহ করে পুনরায় লগইন করে চেষ্টা করুন।';
      console.error('[DemoQuotaReset] FAIL missing_admin_session');
      setSectionFeedback({ section: 'demo_seed', type: 'err', text: msg });
      return;
    }
    setResettingTodayCap(true);
    setSectionFeedback(null);
    console.info('[DemoQuotaReset] START path=settings/demoUsage');
    try {
      await adminAuth.currentUser?.getIdToken(true).catch(() => undefined);
      await setDoc(doc(db, 'settings', 'demoUsage'), {
        totalCalls: Math.max(0, Number(demoUsage?.totalCalls || 0)),
        totalMinutesUsed: Math.max(0, Number(demoUsage?.totalMinutesUsed || 0)),
        todayCalls: 0,
        todayMinutesUsed: 0,
        todayDateKey: getDhakaDateKey(),
        updatedAt: serverTimestamp(),
      });
      void logAdminAudit(db, {
        action: 'reset_demo_daily_quota',
        category: 'demo',
        targetType: 'settings',
        targetId: 'demoUsage',
        targetLabel: 'পাবলিক ডেমো দৈনিক কোটা',
        details: 'আজকের পাবলিক ডেমো ব্যবহৃত মিনিট কাউন্টার রিসেট করা হয়েছে।',
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
      console.info('[DemoQuotaReset] OK path=settings/demoUsage');
      setSectionFeedback({
        section: 'demo_seed',
        type: 'ok',
        text: 'আজকের পাবলিক ডেমো মিনিট কাউন্টার রিসেট করা হয়েছে।',
      });
    } catch (err) {
      const code = extractFirebaseErrorCode(err);
      console.error(`[DemoQuotaReset] FAIL path=settings/demoUsage code=${code}`, err);
      setSectionFeedback({
        section: 'demo_seed',
        type: 'err',
        text: translateDemoSeedErrorBn('দৈনিক কোটা রিসেট', err),
      });
    } finally {
      setResettingTodayCap(false);
    }
  };

  // Independent per-section Save handler
  const handleSaveSection = async (section: LaunchSectionKey) => {
    setSavingSection(section);
    setSectionFeedback(null);
    try {
      if (section === 'demo_hero') {
        const allowedOrigins = parseOrigins();
        await updateLaunchSection(
          'demo_hero',
          {
            heroTitle: draft.heroTitle,
            heroSubtitle: draft.heroSubtitle,
            heroCtaLabel: draft.heroCtaLabel,
            demoEnabled: draft.demoEnabled,
            demoCapMinutes: draft.demoCapMinutes,
            demoTenantId: draft.demoTenantId,
            demoWidgetKey: draft.demoWidgetKey,
            demoBudgetMinutes: draft.demoBudgetMinutes,
            demoDailyCapMinutes: draft.demoDailyCapMinutes,
            demoMaxCallsPerVisitorPerDay: draft.demoMaxCallsPerVisitorPerDay,
            demoAllowedOrigins: allowedOrigins,
          },
          `হিরো ও ডেমো সেকশন সংরক্ষণ (ডেমো সীমা ${formatBnNumber(draft.demoCapMinutes)} মিনিট, বাজেট ${formatBnNumber(draft.demoBudgetMinutes)} মিনিট)`,
          adminUser?.uid,
          adminUser?.email,
        );
        if (adminUser?.uid && adminUser?.email) {
          void logAdminAudit(db, {
            action: 'launch_save_demo_hero',
            category: 'launch',
            targetType: 'settings',
            targetId: 'launch',
            targetLabel: 'হিরো ও ডেমো সেটিংস',
            details: `ডেমো বাজেট: ${formatBnNumber(launchSettings.demoBudgetMinutes)} → ${formatBnNumber(draft.demoBudgetMinutes)} মিনিট · দৈনিক সীমা: ${formatBnNumber(launchSettings.demoDailyCapMinutes)} → ${formatBnNumber(draft.demoDailyCapMinutes)} মিনিট · কল সীমা: ${formatBnNumber(launchSettings.demoCapMinutes)} → ${formatBnNumber(draft.demoCapMinutes)} মিনিট`,
            actorUid: adminUser.uid,
            actorEmail: adminUser.email,
          });
        }
      } else if (section === 'announcement_maintenance') {
        await updateLaunchSection(
          'announcement_maintenance',
          {
            announcementActive: draft.announcementActive,
            announcementText: draft.announcementText,
            maintenanceMode: draft.maintenanceMode,
            maintenanceText: draft.maintenanceText,
          },
          `ঘোষণা (${draft.announcementActive ? 'চালু' : 'বন্ধ'}) ও মেইনটেন্যান্স (${draft.maintenanceMode ? 'চালু' : 'বন্ধ'}) আপডেট`,
          adminUser?.uid,
          adminUser?.email,
        );
        if (adminUser?.uid && adminUser?.email) {
          void logAdminAudit(db, {
            action: 'launch_save_announcement_maintenance',
            category: 'launch',
            targetType: 'settings',
            targetId: 'launch',
            targetLabel: 'ঘোষণা ও রক্ষণাবেক্ষণ মোড',
            details: `ঘোষণা: ${launchSettings.announcementActive ? 'চালু' : 'বন্ধ'} → ${draft.announcementActive ? 'চালু' : 'বন্ধ'} · রক্ষণাবেক্ষণ: ${launchSettings.maintenanceMode ? 'চালু' : 'বন্ধ'} → ${draft.maintenanceMode ? 'চালু' : 'বন্ধ'}`,
            actorUid: adminUser.uid,
            actorEmail: adminUser.email,
          });
        }
      } else if (section === 'faqs') {
        await updateLaunchSection(
          'faqs',
          { faqs: draft.faqs },
          `FAQ তালিকা আপডেট (${formatBnNumber(draft.faqs.length)}টি প্রশ্ন)`,
          adminUser?.uid,
          adminUser?.email,
        );
        if (adminUser?.uid && adminUser?.email) {
          void logAdminAudit(db, {
            action: 'launch_save_faqs',
            category: 'launch',
            targetType: 'settings',
            targetId: 'launch',
            targetLabel: 'সাধারণ জিজ্ঞাসা (FAQ)',
            details: `FAQ সংখ্যা: ${formatBnNumber(launchSettings.faqs.length)} → ${formatBnNumber(draft.faqs.length)}টি`,
            actorUid: adminUser.uid,
            actorEmail: adminUser.email,
          });
        }
      } else if (section === 'contact') {
        await updateLaunchSection(
          'contact',
          { contact: draft.contact },
          'যোগাযোগের তথ্য (ফোন/হোয়াটসঅ্যাপ/ইমেইল/ঠিকানা) আপডেট',
          adminUser?.uid,
          adminUser?.email,
        );
        if (adminUser?.uid && adminUser?.email) {
          void logAdminAudit(db, {
            action: 'launch_save_contact',
            category: 'launch',
            targetType: 'settings',
            targetId: 'launch',
            targetLabel: 'পাবলিক যোগাযোগ তথ্য',
            details: `ফোন: ${draft.contact.phone || '—'} · WhatsApp: ${draft.contact.whatsapp || '—'} · ইমেইল: ${draft.contact.email || '—'}`,
            actorUid: adminUser.uid,
            actorEmail: adminUser.email,
          });
        }
      } else if (section === 'policies') {
        await updateLaunchSection(
          'policies',
          { policies: draft.policies },
          'নীতিমালা (Privacy / Terms / Refund) আপডেট',
          adminUser?.uid,
          adminUser?.email,
        );
        if (adminUser?.uid && adminUser?.email) {
          void logAdminAudit(db, {
            action: 'launch_save_policies',
            category: 'launch',
            targetType: 'settings',
            targetId: 'launch',
            targetLabel: 'আইনগত নীতিমালা',
            details: `নীতিমালা আপডেট (Privacy: ${formatBnNumber(draft.policies.privacy.length)} · Terms: ${formatBnNumber(draft.policies.terms.length)} · Refund: ${formatBnNumber(draft.policies.refund.length)} অক্ষর)`,
            actorUid: adminUser.uid,
            actorEmail: adminUser.email,
          });
        }
      }
      setSectionFeedback({
        section,
        type: 'ok',
        text: 'এই সেকশনের পরিবর্তন সফলভাবে সংরক্ষিত হয়েছে এবং ইতিহাসে লগ করা হয়েছে।',
      });
    } catch (err) {
      setSectionFeedback({
        section,
        type: 'err',
        text: translateDemoSeedErrorBn('সেকশন সংরক্ষণ', err),
      });
    } finally {
      setSavingSection(null);
    }
  };

  const handleFaqChange = (idx: number, field: 'question' | 'answer', value: string) => {
    setDraft((prev) => {
      const nextFaqs = prev.faqs.map((item, i) => (i === idx ? { ...item, [field]: value } : item));
      return { ...prev, faqs: nextFaqs };
    });
  };

  const handleAddFaq = () => {
    const newItem: LaunchFaqItem = {
      id: `faq-${Date.now()}`,
      question: '',
      answer: '',
    };
    setDraft((prev) => ({ ...prev, faqs: [...prev.faqs, newItem] }));
  };

  const handleRemoveFaq = (idx: number) => {
    setDraft((prev) => ({ ...prev, faqs: prev.faqs.filter((_, i) => i !== idx) }));
  };

  // Single Canonical Platform Launch Readiness Checklist (ONLY here — not duplicated in Settings)
  const readinessChecks = useMemo(() => {
    const has2fa = adminTotpEnabled || Boolean(platformSecurity.adminTotpEnabled);
    const items = [
      {
        id: 'worker',
        label: 'Brain Worker URL কনফিগার করা আছে',
        ok: Boolean(workerUrl.trim()),
        hint: workerUrl.trim() || 'কানেকশন ট্যাবে Worker URL যুক্ত করুন',
        actionTab: 'connections' as AdminTabId,
        actionSubtab: undefined as string | undefined,
      },
      {
        id: 'plans',
        label: '৩টি সক্রিয় মিনিট প্যাকেজ প্রস্তুত',
        ok: activePlans.length >= 3,
        hint:
          activePlans.length > 0
            ? `${formatBnNumber(activePlans.length)}টি সক্রিয় প্যাকেজ (স্টার্টার/গ্রোথ/বিজনেস)`
            : 'প্যাকেজ ট্যাবে মিনিট প্যাক যুক্ত করুন',
        actionTab: 'plans' as AdminTabId,
        actionSubtab: undefined as string | undefined,
      },
      {
        id: 'demo',
        label: 'পাবলিক লাইভ ডেমো (Xona Demo) চালু',
        ok: demoAvailability.available && draft.demoTenantId === DEMO_TENANT_ID,
        hint: demoAvailability.available
          ? `${draft.demoTenantId} · বাকি ${formatBnNumber(Math.round(demoAvailability.budgetRemainingMinutes))} মিনিট`
          : 'ডেমো কন্ট্রোল ট্যাব থেকে "১-ক্লিকে পাবলিক ডেমো চালু করুন" ক্লিক করুন',
        actionTab: 'demo' as AdminTabId,
        actionSubtab: undefined as string | undefined,
      },
      {
        id: 'trial',
        label: 'নতুন সাইনআপে ফ্রি ট্রায়াল মিনিট সেট',
        ok: trialMinutes > 0,
        hint: `${formatBnNumber(trialMinutes)} মিনিট ফ্রি ট্রায়াল`,
        actionTab: 'settings' as AdminTabId,
        actionSubtab: 'limits' as string | undefined,
      },
      {
        id: 'security',
        label: 'সুপার অ্যাডমিন ২-ধাপের যাচাই (2FA)',
        ok: has2fa,
        hint: has2fa ? 'সক্রিয় আছে' : 'সেটিংস → নিরাপত্তা ট্যাবে 2FA চালু করুন',
        actionTab: 'settings' as AdminTabId,
        actionSubtab: 'security' as string | undefined,
      },
      {
        id: 'backup',
        label: 'প্রথম স্যানিটাইজড প্ল্যাটফর্ম ব্যাকআপ',
        ok: Boolean(lastBackupAt),
        hint: lastBackupAt
          ? `সর্বশেষ: ${formatBanglaDateTime(lastBackupAt)}`
          : 'সেটিংস → ব্যাকআপ ট্যাব থেকে প্রথম ব্যাকআপ ডাউনলোড করুন',
        actionTab: 'settings' as AdminTabId,
        actionSubtab: 'backup' as string | undefined,
      },
    ];
    const done = items.filter((i) => i.ok).length;
    return { items, done, total: items.length };
  }, [
    workerUrl,
    activePlans.length,
    demoAvailability,
    draft.demoTenantId,
    trialMinutes,
    adminTotpEnabled,
    platformSecurity.adminTotpEnabled,
    lastBackupAt,
  ]);

  const renderSectionFeedback = (section: LaunchSectionKey | 'demo_seed' | 'test_sandbox') => {
    if (!sectionFeedback || sectionFeedback.section !== section) return null;
    return (
      <div
        className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium flex items-center gap-2 ${
          sectionFeedback.type === 'ok'
            ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
            : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
        }`}
      >
        {sectionFeedback.type === 'ok' ? (
          <CheckCircle2 className="h-4 w-4 shrink-0" />
        ) : (
          <AlertTriangle className="h-4 w-4 shrink-0" />
        )}
        <span>{sectionFeedback.text}</span>
      </div>
    );
  };

  const demoStatusMeta = resolveDemoStatusMeta(demoAvailability.available);
  const contactChecks = [
    { id: 'phone', label: 'ফোন', filled: Boolean(draft.contact.phone.trim()) },
    { id: 'email', label: 'ইমেইল', filled: Boolean(draft.contact.email.trim()) },
    { id: 'whatsapp', label: 'WhatsApp', filled: Boolean(draft.contact.whatsapp.trim()) },
  ];
  const missingContactCount = contactChecks.filter((c) => !c.filled).length;

  const renderStickySaveBar = (
    section: LaunchSectionKey,
    label: string,
    hint: string,
  ) => (
    <div className="sticky bottom-3 z-20 rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-[#FAF6F0]/95 dark:bg-[#082A24]/95 backdrop-blur-md px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">{hint}</p>
      <button
        type="button"
        disabled={savingSection === section}
        onClick={() => void handleSaveSection(section)}
        className="xona-btn-primary px-5 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-50 shrink-0"
      >
        {savingSection === section ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Save className="h-3.5 w-3.5" />
        )}
        <span>{savingSection === section ? 'সেভ হচ্ছে...' : label}</span>
      </button>
    </div>
  );

  return (
    <div className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            {siteName} · পাবলিক ডেমো: {demoStatusMeta.labelBn}
          </p>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            প্রতিটি সেকশন আলাদাভাবে সংরক্ষণ হয় এবং পরিবর্তনের ইতিহাস অডিট লগে থাকে।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('demo')}
              className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              <span>ডেমো বিশ্লেষণ</span>
            </button>
          )}
          <Link to="/" className="xona-btn-secondary px-3.5 py-2 text-xs">
            <ExternalLink className="h-3.5 w-3.5" />
            <span>হোমপেজ দেখুন</span>
          </Link>
        </div>
      </div>

      {/* Contact Completeness Checklist (Top Strip) */}
      <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/65 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <span className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
            যোগাযোগ সম্পূর্ণতা:
          </span>
          {contactChecks.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSubtab?.('contact')}
              className="inline-flex items-center gap-1.5 cursor-pointer hover:underline"
            >
              {item.filled ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#2FBF71] shrink-0" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-[#E9A426] shrink-0" />
              )}
              <span className="text-[#355952] dark:text-[#B9CFC9]">{item.label}</span>
              {!item.filled && (
                <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                  খালি
                </span>
              )}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => onSelectSubtab?.('contact')}
          className={`text-xs font-bold cursor-pointer ${
            missingContactCount > 0
              ? 'text-[#8F5F09] dark:text-[#E9A426] hover:underline'
              : 'text-[#177442] dark:text-[#7CE8AB]'
          }`}
        >
          {missingContactCount > 0
            ? `${formatBnNumber(missingContactCount)}টি তথ্য বাকি — পূরণ করুন →`
            : 'সব যোগাযোগ তথ্য পূর্ণ'}
        </button>
      </div>

      {/* 5 Route-Synced Sub-tabs: ডেমো / ঘোষণা / FAQ / যোগাযোগ / নীতিমালা */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
        {(
          [
            { id: 'demo', label: `ডেমো (${demoStatusMeta.labelBn})` },
            {
              id: 'announcement',
              label:
                draft.announcementActive || draft.maintenanceMode ? 'ঘোষণা (সক্রিয়)' : 'ঘোষণা',
            },
            { id: 'faq', label: `FAQ (${formatBnNumber(draft.faqs.length)})` },
            {
              id: 'contact',
              label: missingContactCount > 0 ? `যোগাযোগ (${formatBnNumber(missingContactCount)} বাকি)` : 'যোগাযোগ',
            },
            { id: 'policies', label: 'নীতিমালা' },
          ] as { id: LaunchSubTab; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onSelectSubtab?.(tab.id)}
            className={`rounded-xl px-4 py-2 text-xs font-bold border transition-colors cursor-pointer xona-digits ${
              activeSubTab === tab.id
                ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/45'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* PUBLIC LIVE DEMO ONE-CLICK CONTROL STUDIO (Sub-tab: demo) */}
      {activeSubTab === 'demo' && (
      <section className="rounded-3xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/30 bg-gradient-to-br from-[#0E6B5C]/10 via-transparent to-[#E9A426]/8 dark:from-[#0A2E27] dark:to-[#06231E] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              <Sparkles className="h-4 w-4" />
              <span>পাবলিক লাইভ ডেমো ইঞ্জিন ({demoStatusMeta.labelBn} · আলাদা Xona Demo ব্যবসা)</span>
            </div>
            <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {!checklistReady
                ? 'ডেমো ইঞ্জিনের তথ্য লোড হচ্ছে...'
                : demoAvailability.available
                  ? 'পাবলিক লাইভ ডেমো চালু আছে'
                  : `পাবলিক লাইভ ডেমো বন্ধ (${demoAvailability.statusLabelBn})`}
            </h2>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] max-w-2xl">
              এটি সম্পূর্ণ আলাদা <span className="font-mono font-semibold">{DEMO_TENANT_ID}</span> ব্যবসায় চলে (কখনো কোনো মার্চেন্ট বা Xona Test Shop ব্যালান্স স্পর্শ করে না)। স্টাফ হ্যান্ডঅফ বন্ধ থাকে, প্রতি কল সর্বোচ্চ {formatBnNumber(draft.demoCapMinutes)} মিনিট, গোপনীয়তা সম্মতি বাধ্যতামূলক এবং বাজেট/দৈনিক সীমা শেষ হলে অটো-বন্ধ হয়।
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="inline-flex items-center gap-2.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#FAF6F0]/80 dark:bg-[#06231E]/80 px-3.5 py-2">
              <span className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {draft.demoEnabled ? 'চালু' : 'বন্ধ'}
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={draft.demoEnabled}
                aria-label="পাবলিক লাইভ ডেমো চালু বা বন্ধ করুন"
                disabled={!checklistReady || savingSection === 'demo_hero'}
                onClick={() => void handleToggleDemoEnabled(!draft.demoEnabled)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                  draft.demoEnabled
                    ? 'border-[#0E6B5C] bg-[#0E6B5C] dark:border-[#2FBF71] dark:bg-[#2FBF71]'
                    : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/15 dark:border-[#FAF6F0]/20 dark:bg-[#FAF6F0]/12'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    draft.demoEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <button
              type="button"
              disabled={!checklistReady || seedingDemo}
              onClick={() => void handleEnableAndSeedPublicDemo()}
              className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-50"
            >
              {!checklistReady || seedingDemo ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Power className="h-4 w-4" />
              )}
              <span>
                {!checklistReady
                  ? 'ডেটা লোড হচ্ছে...'
                  : demoTenantRecord
                    ? 'রি-সিঙ্ক করুন'
                    : '১-ক্লিকে ডেমো চালু'}
              </span>
            </button>
          </div>
        </div>

        {seedSteps && (
          <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#FAF6F0]/80 dark:bg-[#06231E]/80 p-3.5 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ১-ক্লিক পাবলিক ডেমো চালুর ধাপসমূহ
              </span>
              <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                সম্পন্ন: {formatBnNumber(seedSteps.filter((s) => s.status === 'done').length)}/
                {formatBnNumber(seedSteps.length)}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              {seedSteps.map((step) => (
                <div
                  key={step.stepId}
                  className={`rounded-xl border px-3 py-2 text-xs flex items-start gap-2 ${
                    step.status === 'done'
                      ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
                      : step.status === 'error'
                        ? 'border-[#E4572E]/50 bg-[#E4572E]/12 text-[#B53714] dark:text-[#FFB09A]'
                        : step.status === 'running'
                          ? 'border-[#E9A426]/50 bg-[#E9A426]/12 text-[#8C5B04] dark:text-[#F6C86E]'
                          : 'border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-transparent text-[#4C7169] dark:text-[#B9CFC9]'
                  }`}
                >
                  {step.status === 'done' ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[#2FBF71]" />
                  ) : step.status === 'error' ? (
                    <XCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#E4572E]" />
                  ) : step.status === 'running' ? (
                    <Loader2 className="h-4 w-4 shrink-0 mt-0.5 animate-spin text-[#E9A426]" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 mt-0.5 opacity-60" />
                  )}
                  <div className="min-w-0">
                    <p className="font-bold leading-snug">{step.labelBn}</p>
                    <p className="text-[10px] font-mono opacity-80 truncate" title={step.docPath}>
                      {step.docPath}
                    </p>
                    {step.status === 'error' && step.errorCode && (
                      <p className="text-[10px] font-mono font-semibold mt-0.5">
                        কোড: {step.errorCode}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {renderSectionFeedback('demo_seed')}

        {/* Compact Quota Summary inside Demo tab */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#06231E]/70 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#355952] dark:text-[#B9CFC9]">মোট বাজেট</span>
              <span className="font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                {formatBnNumber(Number(demoAvailability.budgetUsedMinutes.toFixed(1)))} / {formatBnNumber(demoAvailability.budgetTotalMinutes)} মিনিট
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/10 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  budgetPercent >= 90 ? 'bg-[#E4572E]' : 'bg-[#0E6B5C] dark:bg-[#2FBF71]'
                }`}
                style={{ width: `${budgetPercent}%` }}
              />
            </div>
          </div>

          <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#06231E]/70 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#355952] dark:text-[#B9CFC9]">আজকের ব্যবহার</span>
              <span className="font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                {formatBnNumber(Number(demoAvailability.dailyUsedMinutes.toFixed(1)))} / {formatBnNumber(demoAvailability.dailyCapMinutes)} মিনিট
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/10 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  dailyPercent >= 90 ? 'bg-[#E4572E]' : 'bg-[#E9A426]'
                }`}
                style={{ width: `${dailyPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-[#4C7169] dark:text-[#B9CFC9]">
              <span className="xona-digits">
                আজ কল: {formatBnNumber(demoUsage?.todayDateKey === getDhakaDateKey() ? demoUsage?.todayCalls || 0 : 0)}টি
              </span>
              <button
                type="button"
                disabled={resettingTodayCap}
                onClick={() => void handleResetTodayDemoQuota()}
                className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
              >
                {resettingTodayCap ? 'রিসেট হচ্ছে...' : 'আজকের কোটা রিসেট'}
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#06231E]/70 p-3.5 flex flex-col justify-between">
            <p className="text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9]">
              লঞ্চ প্রস্তুতি চেকলিস্ট
            </p>
            <div className="flex items-center justify-between gap-2 mt-1">
              <span className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                {checklistReady
                  ? `${formatBnNumber(readinessChecks.done)}/${formatBnNumber(readinessChecks.total)} সম্পন্ন`
                  : 'যাচাই হচ্ছে...'}
              </span>
              <button
                type="button"
                onClick={() => setChecklistOpen((v) => !v)}
                className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
              >
                {checklistOpen ? 'লুকান' : 'দেখুন'}
              </button>
            </div>
          </div>
        </div>
      </section>
      )}

      {/* SINGLE CANONICAL PLATFORM LAUNCH READINESS CHECKLIST (collapsible inside demo tab) */}
      {activeSubTab === 'demo' && checklistOpen && (
      <section className="xona-glass p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Rocket className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
            <div>
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                প্ল্যাটফর্ম লঞ্চ চেকলিস্ট (একক উৎস)
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                {checklistReady
                  ? `প্রস্তুতি: ${formatBnNumber(readinessChecks.done)}/${formatBnNumber(readinessChecks.total)} সম্পন্ন`
                  : 'লঞ্চ চেকলিস্ট যাচাই হচ্ছে...'}
              </p>
            </div>
          </div>
          {checklistReady ? (
            <span
              className={`text-xs font-semibold ${
                readinessChecks.done === readinessChecks.total
                  ? 'text-[#2FBF71]'
                  : 'text-[#E9A426]'
              }`}
            >
              {readinessChecks.done === readinessChecks.total
                ? 'সম্পূর্ণ প্রস্তুত'
                : 'কয়েকটি ধাপ বাকি'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>যাচাই হচ্ছে</span>
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {!checklistReady
            ? Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={`checklist-skeleton-${idx}`}
                  className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/5 dark:bg-[#FAF6F0]/5 px-3.5 py-3.5 animate-pulse space-y-2"
                >
                  <div className="h-3.5 w-3/4 rounded bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/12" />
                  <div className="h-2.5 w-1/2 rounded bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8" />
                </div>
              ))
            : readinessChecks.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigateTab?.(item.actionTab, item.actionSubtab)}
                  className={`text-left rounded-2xl border px-3.5 py-3 flex items-start gap-2.5 transition-colors cursor-pointer ${
                    item.ok
                      ? 'border-[#2FBF71]/30 bg-[#2FBF71]/8'
                      : 'border-[#E9A426]/35 bg-[#E9A426]/8 hover:border-[#E9A426]'
                  }`}
                >
                  {item.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2} />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2} />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {item.label}
                    </p>
                    <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate mt-0.5">
                      {item.hint}
                    </p>
                  </div>
                </button>
              ))}
        </div>
      </section>
      )}

      {/* TEST-ONLY SANDBOX DEMO SEEDER (NEVER RENDERED ON PRODUCTION, visible inside Demo tab) */}
      {IS_TEST && activeSubTab === 'demo' && (
        <section className="rounded-3xl border border-amber-500/45 bg-amber-500/10 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <p className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                <FlaskConical className="h-4 w-4" strokeWidth={2} />
                <span>TEST স্যান্ডবক্স ডেটা সিড ({ACTIVE_FIREBASE_PROJECT_ID})</span>
              </p>
              <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                TEST পরিবেশে ডেমো ও টেস্ট ব্যবসা সিড করুন
              </h2>
              <p className="text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                শুধুমাত্র TEST ডাটাবেসে (<span className="font-mono">{ACTIVE_FIREBASE_PROJECT_ID}</span>){' '}
                <span className="font-mono">xona_public_demo</span> (Xona Demo) ও{' '}
                <span className="font-mono">xona_test_shop</span> (Xona Test Shop) এবং ৩টি প্যাকেজ সিড করবে। প্রোডাকশন (<span className="font-mono">xonacall</span>) কখনোই স্পর্শ করবে না।
              </p>
            </div>
            <button
              type="button"
              disabled={seedingTestSandbox}
              onClick={() => void handleSeedTestSandbox()}
              className="inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-500 text-[#1F1300] px-5 py-3 text-xs sm:text-sm font-bold hover:brightness-105 transition-all cursor-pointer disabled:opacity-55 shrink-0"
            >
              {seedingTestSandbox ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FlaskConical className="h-4 w-4" />
              )}
              <span>{seedingTestSandbox ? 'সিড হচ্ছে...' : 'TEST ডেমো ব্যবসা সিড করুন'}</span>
            </button>
          </div>
          {renderSectionFeedback('test_sandbox')}
        </section>
      )}

      {/* SECTION 1: HERO COPY, DEMO CAPS & TRIAL MINUTES (Sub-tab: demo) */}
      {activeSubTab === 'demo' && (
      <div className="space-y-4">
      <section className="xona-glass p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              হিরো লেখা ও ডেমো সীমা
            </h2>
          </div>
        </div>

        {renderSectionFeedback('demo_hero')}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
                হিরো শিরোনাম
              </label>
              <input
                type="text"
                maxLength={200}
                value={draft.heroTitle}
                onChange={(e) => setDraft((prev) => ({ ...prev, heroTitle: e.target.value }))}
                className="xona-input text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
                লাইভ ডেমো বাটনের লেখা (ডেমো চালু থাকলে)
              </label>
              <input
                type="text"
                maxLength={100}
                value={draft.heroCtaLabel}
                onChange={(e) => setDraft((prev) => ({ ...prev, heroCtaLabel: e.target.value }))}
                className="xona-input text-sm"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
                হিরো সাব-টাইটেল
              </label>
              <textarea
                rows={2}
                maxLength={600}
                value={draft.heroSubtitle}
                onChange={(e) => setDraft((prev) => ({ ...prev, heroSubtitle: e.target.value }))}
                className="xona-input text-sm"
              />
            </div>

            <div className="lg:col-span-2 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  নতুন সাইনআপে ফ্রি ট্রায়াল (একক উৎস: সেটিংস → ট্রায়াল ও সীমা)
                </p>
                <p className="mt-0.5 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                  {trialMinutes > 0 ? `${formatBnNumber(trialMinutes)} মিনিট` : 'বন্ধ (০ মিনিট)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab?.('settings', 'limits')}
                className="xona-btn-secondary px-3.5 py-2 text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                সেটিংস → ট্রায়াল ও সীমা থেকে বদলান
              </button>
            </div>
        </div>

        <div className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8 space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
              ডেমো কল সীমা (মিনিট)
            </label>
            <input
              type="number"
              min={1}
              max={15}
              value={draft.demoCapMinutes}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  demoCapMinutes: Math.max(1, Math.min(15, Math.round(Number(e.target.value) || 2))),
                }))
              }
              className="xona-input text-sm xona-digits"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
              মোট ডেমো বাজেট (মিনিট)
            </label>
            <input
              type="number"
              min={1}
              max={100000}
              value={draft.demoBudgetMinutes}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  demoBudgetMinutes: Math.max(
                    1,
                    Math.min(100000, Math.round(Number(e.target.value) || 100)),
                  ),
                }))
              }
              className="xona-input text-sm xona-digits"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
              দৈনিক ডেমো সীমা (মিনিট)
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              value={draft.demoDailyCapMinutes}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  demoDailyCapMinutes: Math.max(
                    1,
                    Math.min(10000, Math.round(Number(e.target.value) || 30)),
                  ),
                }))
              }
              className="xona-input text-sm xona-digits"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
              ভিজিটর/দিন কল সীমা
            </label>
            <input
              type="number"
              min={1}
              max={20}
              value={draft.demoMaxCallsPerVisitorPerDay}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  demoMaxCallsPerVisitorPerDay: Math.max(
                    1,
                    Math.min(20, Math.round(Number(e.target.value) || 3)),
                  ),
                }))
              }
              className="xona-input text-sm xona-digits"
            />
          </div>
        </div>

        <div className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] inline-flex items-center gap-1.5">
              <Lock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>পৃথক ডেমো ব্যবসা ও উইজেট আইডি {editingDemoIds ? '(এডিট আনলকড)' : '(সুরক্ষিত)'}</span>
            </p>
            <button
              type="button"
              onClick={() => setEditingDemoIds((v) => !v)}
              className="xona-btn-secondary px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
            >
              {editingDemoIds ? (
                <>
                  <Lock className="h-3 w-3" />
                  <span>লক করুন</span>
                </>
              ) : (
                <>
                  <Pencil className="h-3 w-3" />
                  <span>এডিট</span>
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
                ডেমো ব্যবসা আইডি
              </label>
              <input
                type="text"
                readOnly={!editingDemoIds}
                disabled={!editingDemoIds}
                value={draft.demoTenantId}
                onChange={(e) => setDraft((prev) => ({ ...prev, demoTenantId: e.target.value.trim() }))}
                placeholder={DEMO_TENANT_ID}
                className="xona-input text-sm font-mono disabled:opacity-70"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
                ডেমো উইজেট কী
              </label>
              <input
                type="text"
                readOnly={!editingDemoIds}
                disabled={!editingDemoIds}
                value={draft.demoWidgetKey}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, demoWidgetKey: e.target.value.trim() }))
                }
                placeholder={DEMO_WIDGET_KEY}
                className="xona-input text-sm font-mono disabled:opacity-70"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
                অনুমোদিত ডেমো অরিজিন (প্রতি লাইনে ১টি HTTPS URL)
              </label>
              <textarea
                rows={2}
                value={originsText}
                onChange={(e) => setOriginsText(e.target.value)}
                placeholder="https://xonacall.web.app"
                className="xona-input text-xs font-mono"
              />
            </div>
          </div>
        </div>
        </div>
      </section>
      {renderStickySaveBar(
        'demo_hero',
        'ডেমো সেটিংস সেভ করুন',
        'সংরক্ষিত ডেমো ও হিরো মান পরিবর্তন করে এখানে সেভ করুন।',
      )}
      </div>
      )}

      {/* SECTION 2: ANNOUNCEMENT & MAINTENANCE MODE (Sub-tab: announcement) */}
      {activeSubTab === 'announcement' && (
      <div className="space-y-4">
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="flex items-center gap-2">
            <Megaphone className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ঘোষণা ব্যানার ও রক্ষণাবেক্ষণ মোড
            </h2>
          </div>
        </div>

        {renderSectionFeedback('announcement_maintenance')}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  পাবলিক ঘোষণা ব্যানার ({draft.announcementActive ? 'চালু' : 'বন্ধ'})
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  হোমপেজের একদম উপরে জরুরি বার্তা বা অফার দেখান
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draft.announcementActive}
                aria-label="পাবলিক ঘোষণা ব্যানার চালু বা বন্ধ করুন"
                onClick={() =>
                  setDraft((prev) => ({ ...prev, announcementActive: !prev.announcementActive }))
                }
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  draft.announcementActive
                    ? 'border-[#0E6B5C] bg-[#0E6B5C] dark:border-[#2FBF71] dark:bg-[#2FBF71]'
                    : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/15 dark:border-[#FAF6F0]/20 dark:bg-[#FAF6F0]/12'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    draft.announcementActive ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            <div>
              <div className="flex items-center gap-2 mb-1">
                <label className="text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  ঘোষণার বার্তা
                </label>
                {draft.announcementActive && !draft.announcementText.trim() && (
                  <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                    খালি
                  </span>
                )}
              </div>
              <input
                type="text"
                maxLength={300}
                value={draft.announcementText}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, announcementText: e.target.value }))
                }
                placeholder="যেমন: নতুন ব্যবসায়ীদের জন্য ৫ মিনিট ফ্রি ট্রায়াল চালু আছে!"
                className="xona-input text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/6 p-4 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] inline-flex items-center gap-1.5">
                  <Wrench className="h-4 w-4 text-[#E9A426]" strokeWidth={1.8} />
                  <span>রক্ষণাবেক্ষণ মোড ({draft.maintenanceMode ? 'চালু' : 'বন্ধ'})</span>
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  চালু করলে হোমপেজে রক্ষণাবেক্ষণ বার্তা দেখাবে (অ্যাডমিন খোলা থাকবে)
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draft.maintenanceMode}
                aria-label="রক্ষণাবেক্ষণ মোড চালু বা বন্ধ করুন"
                onClick={() =>
                  setDraft((prev) => ({ ...prev, maintenanceMode: !prev.maintenanceMode }))
                }
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  draft.maintenanceMode
                    ? 'border-[#E9A426] bg-[#E9A426]'
                    : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/15 dark:border-[#FAF6F0]/20 dark:bg-[#FAF6F0]/12'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    draft.maintenanceMode ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            <div>
              <div className="flex items-center gap-2 mb-1">
                <label className="text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  রক্ষণাবেক্ষণ বার্তা
                </label>
                {draft.maintenanceMode && !draft.maintenanceText.trim() && (
                  <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                    খালি
                  </span>
                )}
              </div>
              <input
                type="text"
                maxLength={400}
                value={draft.maintenanceText}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, maintenanceText: e.target.value }))
                }
                placeholder="যেমন: সাময়িক আপগ্রেডের কাজ চলছে, ১৫ মিনিট পর আবার চেষ্টা করুন।"
                className="xona-input text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>
          </div>
        </div>
      </section>
      {renderStickySaveBar(
        'announcement_maintenance',
        'ঘোষণা ও রক্ষণাবেক্ষণ সেভ করুন',
        'টগল ও বার্তা পরিবর্তনের পর সেভ করতে ভুলবেন না।',
      )}
      </div>
      )}

      {/* SECTION 3: FAQ MANAGER (Sub-tab: faq) */}
      {activeSubTab === 'faq' && (
      <div className="space-y-4">
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
              সাধারণ জিজ্ঞাসা — FAQ ({formatBnNumber(draft.faqs.length)}টি)
            </h2>
          </div>
          <button
            type="button"
            onClick={handleAddFaq}
            className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>নতুন প্রশ্ন</span>
          </button>
        </div>

        {renderSectionFeedback('faqs')}

        <div className="space-y-3">
          {draft.faqs.map((faq, idx) => (
            <div
              key={faq.id}
              className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                    প্রশ্ন #{formatBnNumber(idx + 1)}
                  </span>
                  {(!faq.question.trim() || !faq.answer.trim()) && (
                    <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                      খালি
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveFaq(idx)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#E4572E] hover:underline cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>মুছুন</span>
                </button>
              </div>
              <input
                type="text"
                maxLength={240}
                value={faq.question}
                onChange={(e) => handleFaqChange(idx, 'question', e.target.value)}
                placeholder="যেমন: Xona কীভাবে আমার দোকানের কল ধরে?"
                className="xona-input text-sm font-medium placeholder:italic placeholder:opacity-60"
              />
              <textarea
                rows={2}
                maxLength={1500}
                value={faq.answer}
                onChange={(e) => handleFaqChange(idx, 'answer', e.target.value)}
                placeholder="যেমন: আপনার ওয়েবসাইটে ১টি ছোট কোড বসালেই AI ২৪ ঘণ্টা বাংলায় কল ধরে।"
                className="xona-input text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>
          ))}
        </div>
      </section>
      {renderStickySaveBar(
        'faqs',
        'FAQ তালিকা সেভ করুন',
        `মোট ${formatBnNumber(draft.faqs.length)}টি প্রশ্ন পাবলিক ল্যান্ডিং পেজে দেখাবে।`,
      )}
      </div>
      )}

      {/* SECTION 4: CONTACT INFO (Sub-tab: contact) */}
      {activeSubTab === 'contact' && (
      <div className="space-y-4">
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="flex items-center gap-2">
            <PhoneCall className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              পাবলিক যোগাযোগের তথ্য
            </h2>
          </div>
        </div>

        {renderSectionFeedback('contact')}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                ফোন নম্বর
              </label>
              {!draft.contact.phone.trim() && (
                <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                  খালি
                </span>
              )}
            </div>
            <input
              type="text"
              maxLength={40}
              value={draft.contact.phone}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, phone: e.target.value },
                }))
              }
              placeholder="যেমন: ০১৭১২-৩৪৫৬৭৮"
              className="xona-input text-sm font-mono placeholder:italic placeholder:opacity-60"
            />
          </div>

          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                হোয়াটসঅ্যাপ নম্বর
              </label>
              {!draft.contact.whatsapp.trim() && (
                <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                  খালি
                </span>
              )}
            </div>
            <input
              type="text"
              maxLength={40}
              value={draft.contact.whatsapp}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, whatsapp: e.target.value },
                }))
              }
              placeholder="যেমন: ৮৮০১৭১২৩৪৫৬৭৮"
              className="xona-input text-sm font-mono placeholder:italic placeholder:opacity-60"
            />
          </div>

          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                সাপোর্ট ইমেইল
              </label>
              {!draft.contact.email.trim() && (
                <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                  খালি
                </span>
              )}
            </div>
            <input
              type="email"
              maxLength={150}
              value={draft.contact.email}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, email: e.target.value },
                }))
              }
              placeholder="যেমন: support@yourshop.com.bd"
              className="xona-input text-sm font-mono placeholder:italic placeholder:opacity-60"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
              অফিসের ঠিকানা
            </label>
            <input
              type="text"
              maxLength={250}
              value={draft.contact.address}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, address: e.target.value },
                }))
              }
              placeholder="যেমন: বাড়ি ১২, রোড ৪, ধানমন্ডি, ঢাকা"
              className="xona-input text-sm placeholder:italic placeholder:opacity-60"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1.5">
              সাপোর্ট সময়
            </label>
            <input
              type="text"
              maxLength={120}
              value={draft.contact.hours}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, hours: e.target.value },
                }))
              }
              placeholder="যেমন: প্রতিদিন সকাল ৯টা – রাত ১০টা"
              className="xona-input text-sm placeholder:italic placeholder:opacity-60"
            />
          </div>
        </div>
      </section>
      {renderStickySaveBar(
        'contact',
        'যোগাযোগের তথ্য সেভ করুন',
        'এই তথ্য ফুটার, /contact এবং নীতিমালা পেজে দেখাবে।',
      )}
      </div>
      )}

      {/* SECTION 5: LEGAL POLICIES (Sub-tab: policies) */}
      {activeSubTab === 'policies' && (
      <div className="space-y-4">
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              নীতিমালা পেজ (/privacy · /terms · /refund)
            </h2>
          </div>

          <div className="inline-flex rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/15 p-1">
            {(
              [
                { id: 'privacy', label: 'গোপনীয়তা' },
                { id: 'terms', label: 'শর্তাবলী' },
                { id: 'refund', label: 'রিফান্ড' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActivePolicyTab(tab.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                  activePolicyTab === tab.id
                    ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                    : 'text-[#355952] dark:text-[#B9CFC9]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {renderSectionFeedback('policies')}

        <textarea
          rows={10}
          maxLength={12000}
          value={draft.policies[activePolicyTab]}
          onChange={(e) =>
            setDraft((prev) => ({
              ...prev,
              policies: { ...prev.policies, [activePolicyTab]: e.target.value },
            }))
          }
          className="xona-input text-sm leading-relaxed"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
          <button
            type="button"
            onClick={() =>
              setDraft((prev) => ({
                ...prev,
                policies: {
                  ...prev.policies,
                  [activePolicyTab]: DEFAULT_LAUNCH_SETTINGS.policies[activePolicyTab],
                },
              }))
            }
            className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
          >
            ডিফল্ট বাংলা টেক্সট ফিরিয়ে আনুন
          </button>

          <Link
            to={`/${activePolicyTab}`}
            className="inline-flex items-center gap-1 font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline"
          >
            <span>/{activePolicyTab} পেজ দেখুন</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </section>
      {renderStickySaveBar(
        'policies',
        'নীতিমালা সেভ করুন',
        'গোপনীয়তা, শর্তাবলী ও রিফান্ড নীতিমালা একসাথে সেভ হবে।',
      )}
      </div>
      )}

      {/* CHANGE HISTORY PANEL (shown compactly inside demo tab) */}
      {activeSubTab === 'demo' && (
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              লঞ্চ কন্ট্রোল পরিবর্তনের ইতিহাস
            </h2>
          </div>
          <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            সর্বশেষ {formatBnNumber(historyList.length)}টি পরিবর্তন
          </span>
        </div>

        {loadingHistory ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>ইতিহাস লোড হচ্ছে...</span>
          </div>
        ) : historyList.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 p-5 text-center text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            এখনো কোনো সেকশন পরিবর্তনের ইতিহাস তৈরি হয়নি। যেকোনো সেকশন সংরক্ষণ করলে এখানে সময় ও অ্যাডমিন ইমেইলসহ সংরক্ষিত হবে।
          </div>
        ) : (
          <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8 max-h-72 overflow-y-auto xona-scroll-clean">
            {historyList.map((entry) => (
              <div
                key={entry.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                      {entry.sectionLabel}
                    </span>
                    <span className="text-[#4C7169] dark:text-[#B9CFC9] font-mono text-[11px]">
                      {entry.actorEmail}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[#06231E] dark:text-[#FAF6F0]">{entry.summary}</p>
                </div>
                <div className="inline-flex items-center gap-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] shrink-0 xona-digits">
                  <Clock className="h-3 w-3" />
                  <span>{formatBanglaDateTime(entry.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      )}
    </div>
  );
}
