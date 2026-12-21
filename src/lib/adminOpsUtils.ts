import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Firestore,
  type Timestamp,
} from 'firebase/firestore';
import { formatBnBdt, formatBnNumber } from './billingUtils';
import { ACTIVE_APP_ORIGIN, IS_TEST } from './environment';
import { DEFAULT_DEMO_ALLOWED_ORIGINS, getDhakaDateKey, mergeLaunchSettings } from './launchDefaults';
import { SUPPORT_TENANT_ID } from './supportKnowledge';
import type {
  AdminAuditCategory,
  BillingPlanRecord,
  LaunchSectionKey,
  LaunchSettings,
  TenantRecord,
} from '../types/xona';

export const DEMO_TENANT_ID = 'xona_public_demo';
export const DEMO_WIDGET_KEY = 'xona_demo_live_key';
export const DEMO_AGENT_ID = 'demo_primary_agent';
export const TEST_SHOP_TENANT_ID = 'xona_test_shop';
export const TEST_SHOP_WIDGET_KEY = 'xona_test_shop_key';

export type DemoSeedStepId = 'business' | 'widget' | 'agent' | 'balance' | 'enable';
export type DemoSeedStepStatus = 'pending' | 'running' | 'done' | 'error';

export interface DemoSeedStepProgress {
  stepId: DemoSeedStepId;
  labelBn: string;
  docPath: string;
  status: DemoSeedStepStatus;
  errorCode?: string;
  errorMessageBn?: string;
}

export function createInitialDemoSeedSteps(): DemoSeedStepProgress[] {
  return [
    {
      stepId: 'business',
      labelBn: 'ডেমো ব্যবসা',
      docPath: `tenants/${DEMO_TENANT_ID}`,
      status: 'pending',
    },
    {
      stepId: 'widget',
      labelBn: 'উইজেট',
      docPath: `publicWidgets/${DEMO_WIDGET_KEY}`,
      status: 'pending',
    },
    {
      stepId: 'agent',
      labelBn: 'এজেন্ট',
      docPath: `tenants/${DEMO_TENANT_ID}/aiAgents/${DEMO_AGENT_ID} + knowledgeItems/*`,
      status: 'pending',
    },
    {
      stepId: 'balance',
      labelBn: 'ব্যালান্স',
      docPath: 'settings/demoUsage',
      status: 'pending',
    },
    {
      stepId: 'enable',
      labelBn: 'চালু',
      docPath: 'settings/launch',
      status: 'pending',
    },
  ];
}

export class DemoSeedStepError extends Error {
  readonly stepId: DemoSeedStepId;
  readonly stepLabelBn: string;
  readonly docPath: string;
  readonly errorCode: string;

  constructor(params: {
    stepId: DemoSeedStepId;
    stepLabelBn: string;
    docPath: string;
    errorCode: string;
    message: string;
  }) {
    super(params.message);
    this.name = 'DemoSeedStepError';
    this.stepId = params.stepId;
    this.stepLabelBn = params.stepLabelBn;
    this.docPath = params.docPath;
    this.errorCode = params.errorCode;
  }
}

export function extractFirebaseErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const raw = String((err as { code?: unknown }).code ?? '').trim();
    if (raw) return raw.toLowerCase();
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();
  if (msg.includes('missing or insufficient permissions') || msg.includes('permission-denied')) {
    return 'permission-denied';
  }
  if (msg.includes('unauthenticated')) return 'unauthenticated';
  if (msg.includes('deadline-exceeded') || msg.includes('timeout')) return 'deadline-exceeded';
  if (msg.includes('unavailable') || msg.includes('offline') || msg.includes('network')) {
    return 'unavailable';
  }
  return 'unknown';
}

async function withSeedTimeout<T>(promise: Promise<T>, label: string, ms = 15000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = globalThis.setTimeout(() => {
      const err = new Error(`Firestore timeout (${ms}ms) at ${label}`) as Error & { code?: string };
      err.code = 'deadline-exceeded';
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      globalThis.clearTimeout(timer);
    }
  }
}

export const LAUNCH_SECTION_LABELS: Record<LaunchSectionKey, string> = {
  demo_hero: 'হিরো ও পাবলিক লাইভ ডেমো',
  announcement_maintenance: 'ঘোষণা ও মেইনটেন্যান্স',
  faqs: 'সাধারণ প্রশ্ন (FAQ)',
  contact: 'যোগাযোগের তথ্য',
  policies: 'নীতিমালা (Privacy / Terms / Refund)',
};

export interface LogAdminAuditParams {
  action: string;
  category: AdminAuditCategory;
  targetType: string;
  targetId: string;
  targetLabel: string;
  details: string;
  actorUid?: string | null;
  actorEmail?: string | null;
}

export function translateDemoSeedErrorBn(stepLabel: string, err: unknown): string {
  const code = extractFirebaseErrorCode(err);
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const lower = rawMessage.toLowerCase();

  if (
    code === 'permission-denied' ||
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('permission denied')
  ) {
    return `${stepLabel} ধাপে অনুমোদিত অ্যাক্সেস পাওয়া যায়নি (permission-denied) — অনুগ্রহ করে নিশ্চিত করুন আপনার অ্যাকাউন্ট সুপার অ্যাডমিন হিসেবে অনুমোদিত এবং সর্বশেষ Firestore Rules প্রকাশিত আছে।`;
  }
  if (code === 'unauthenticated' || lower.includes('unauthenticated')) {
    return `${stepLabel} ধাপে অ্যাডমিন সেশন যাচাই হয়নি (unauthenticated) — অনুগ্রহ করে পুনরায় লগইন করে চেষ্টা করুন।`;
  }
  if (code === 'unavailable' || lower.includes('offline') || lower.includes('network')) {
    return `${stepLabel} ধাপে সার্ভারে সংযোগ পাওয়া যায়নি (unavailable) — ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।`;
  }
  if (code === 'deadline-exceeded' || lower.includes('timeout')) {
    return `${stepLabel} ধাপে সংযোগে বেশি সময় লেগেছে (deadline-exceeded) — অনুগ্রহ করে আবার চেষ্টা করুন।`;
  }

  const hasBangla = /[\u0980-\u09FF]/.test(rawMessage);
  const containsInternalHints =
    lower.includes('firebase') ||
    lower.includes('console') ||
    lower.includes('firestore') ||
    lower.includes('{');
  if (hasBangla && !containsInternalHints && rawMessage.trim().length > 0) {
    return rawMessage.trim();
  }

  return `${stepLabel} ধাপে প্রক্রিয়া সম্পন্ন করা যায়নি (${code}) — অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।`;
}

function isFirestoreTimestamp(value: unknown): value is Timestamp {
  return Boolean(
    value &&
      typeof value === 'object' &&
      typeof (value as { toMillis?: unknown }).toMillis === 'function',
  );
}

export function buildCleanLaunchSettingsDoc(
  base: LaunchSettings,
  overrides: Partial<LaunchSettings> = {},
): Record<string, unknown> {
  const clean = mergeLaunchSettings({ ...base, ...overrides });
  const cleanTrial = Math.max(0, Math.min(60, Math.round(clean.trialMinutes)));
  const origins = (clean.demoAllowedOrigins || DEFAULT_DEMO_ALLOWED_ORIGINS)
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.startsWith('https://') && o.length >= 8 && o.length <= 200)
    .slice(0, 10);

  return {
    heroTitle: clean.heroTitle.slice(0, 200),
    heroSubtitle: clean.heroSubtitle.slice(0, 600),
    heroCtaLabel: clean.heroCtaLabel.slice(0, 100),
    demoEnabled: Boolean(clean.demoEnabled),
    demoCapMinutes: Math.max(1, Math.min(15, Math.round(clean.demoCapMinutes))),
    demoTenantId: clean.demoTenantId.slice(0, 128),
    demoWidgetKey: clean.demoWidgetKey.slice(0, 128),
    demoBudgetMinutes: Math.max(1, Math.min(100000, Math.round(clean.demoBudgetMinutes))),
    demoDailyCapMinutes: Math.max(1, Math.min(10000, Math.round(clean.demoDailyCapMinutes))),
    demoMaxCallsPerVisitorPerDay: Math.max(
      1,
      Math.min(20, Math.round(clean.demoMaxCallsPerVisitorPerDay)),
    ),
    demoAllowedOrigins: origins.length > 0 ? origins : [...DEFAULT_DEMO_ALLOWED_ORIGINS],
    trialMinutes: cleanTrial,
    announcementActive: Boolean(clean.announcementActive),
    announcementText: clean.announcementText.slice(0, 300),
    maintenanceMode: Boolean(clean.maintenanceMode),
    maintenanceText: clean.maintenanceText.slice(0, 400),
    faqs: clean.faqs.slice(0, 30).map((item, idx) => ({
      id: item.id || `faq-${idx + 1}`,
      question: item.question.slice(0, 240),
      answer: item.answer.slice(0, 1500),
    })),
    contact: {
      phone: clean.contact.phone.slice(0, 40),
      whatsapp: clean.contact.whatsapp.slice(0, 40),
      email: clean.contact.email.slice(0, 150),
      address: clean.contact.address.slice(0, 250),
      hours: clean.contact.hours.slice(0, 120),
    },
    policies: {
      privacy: clean.policies.privacy.slice(0, 12000),
      terms: clean.policies.terms.slice(0, 12000),
      refund: clean.policies.refund.slice(0, 12000),
    },
    updatedAt: serverTimestamp(),
  };
}

export async function logAdminAudit(
  db: Firestore,
  params: LogAdminAuditParams,
): Promise<boolean> {
  const ref = doc(collection(db, 'adminAuditLogs'));
  const docPath = `adminAuditLogs/${ref.id}`;
  try {
    await withSeedTimeout(
      setDoc(ref, {
        action: params.action.slice(0, 80),
        category: params.category,
        targetType: params.targetType.slice(0, 40),
        targetId: params.targetId.slice(0, 128),
        targetLabel: params.targetLabel.slice(0, 160),
        details: params.details.slice(0, 600),
        actorUid: (params.actorUid || 'admin').slice(0, 128),
        actorEmail: (params.actorEmail || 'super-admin').slice(0, 254),
        createdAt: serverTimestamp(),
      }),
      docPath,
      10000,
    );
    console.info(`[AdminAudit] OK path=${docPath} action=${params.action}`);
    return true;
  } catch (err) {
    console.error(
      `[AdminAudit] FAIL path=${docPath} code=${extractFirebaseErrorCode(err)}`,
      err,
    );
    return false;
  }
}

export async function logLaunchHistory(
  db: Firestore,
  params: {
    section: LaunchSectionKey;
    summary: string;
    actorUid?: string | null;
    actorEmail?: string | null;
  },
): Promise<boolean> {
  const ref = doc(collection(db, 'launchHistory'));
  const docPath = `launchHistory/${ref.id}`;
  try {
    await withSeedTimeout(
      setDoc(ref, {
        section: params.section,
        sectionLabel: LAUNCH_SECTION_LABELS[params.section],
        summary: params.summary.slice(0, 400),
        actorUid: (params.actorUid || 'admin').slice(0, 128),
        actorEmail: (params.actorEmail || 'super-admin').slice(0, 254),
        createdAt: serverTimestamp(),
      }),
      docPath,
      10000,
    );
    console.info(`[LaunchHistory] OK path=${docPath} section=${params.section}`);
    return true;
  } catch (err) {
    console.error(
      `[LaunchHistory] FAIL path=${docPath} code=${extractFirebaseErrorCode(err)}`,
      err,
    );
    return false;
  }
}

function formatPlansKnowledgeBody(activePlans: BillingPlanRecord[], trialMinutes: number): string {
  const safePlans = activePlans.filter((p) => p.isActive);
  if (safePlans.length === 0) {
    return `Xona-তে মিনিট-ভিত্তিক তিনটি প্যাকেজ রয়েছে: স্টার্টার ১০০ মিনিট ৳৩৯৯, গ্রোথ ৫০০ মিনিট ৳১,৭৪৯ (সবচেয়ে জনপ্রিয়), এবং বিজনেস ২,০০০ মিনিট ৳৫,৯৯৯। কোনো লুকানো চার্জ বা অটো-ডিডাকশন নেই। নতুন অ্যাকাউন্টে ${formatBnNumber(trialMinutes)} মিনিট ফ্রি ট্রায়াল পাবেন।`;
  }
  const lines = safePlans.map((p) => {
    const totalMins = p.minutes + (p.bonusMinutes || 0);
    const validity = p.validityDays > 0 ? `মেয়াদ ${formatBnNumber(p.validityDays)} দিন` : 'আনলিমিটেড মেয়াদ';
    const popularTag = p.isPopular ? ' (সবচেয়ে জনপ্রিয়)' : '';
    return `• ${p.name}${popularTag}: ${formatBnNumber(totalMins)} মিনিট — ${formatBnBdt(p.priceBdt)} (${validity})`;
  });
  return `Xona-এর বর্তমান মিনিট প্যাকেজসমূহ:\n${lines.join('\n')}\nকোনো অটো-ডিডাকশন বা লুকানো মাসিক ফি নেই। নতুন সাইনআপে ${formatBnNumber(trialMinutes)} মিনিট ফ্রি টেস্ট ব্যালান্স পাবেন।`;
}

export async function seedAndEnablePublicDemoTx(
  db: Firestore,
  params: {
    activePlans: BillingPlanRecord[];
    existingLaunch: LaunchSettings;
    actorUid: string;
    actorEmail: string;
    demoCapMinutes?: number;
    demoBudgetMinutes?: number;
    demoDailyCapMinutes?: number;
    demoMaxCallsPerVisitorPerDay?: number;
    demoAllowedOrigins?: string[];
    refreshAuthToken?: () => Promise<void>;
    onStepProgress?: (update: DemoSeedStepProgress) => void;
  },
): Promise<{
  demoTenantId: string;
  demoWidgetKey: string;
  agentId: string;
  knowledgeCount: number;
  auditLogged: boolean;
  historyLogged: boolean;
}> {
  const runWithTokenRetry = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      const code = extractFirebaseErrorCode(err);
      if (params.refreshAuthToken && code === 'permission-denied') {
        console.info('[DemoSeed] Retrying after forced Admin ID token refresh...');
        await params.refreshAuthToken();
        return await fn();
      }
      throw err;
    }
  };

  const executeStep = async <T>(
    stepId: DemoSeedStepId,
    labelBn: string,
    docPath: string,
    fn: () => Promise<T>,
  ): Promise<T> => {
    console.info(`[DemoSeed] START step=${stepId} path=${docPath}`);
    params.onStepProgress?.({ stepId, labelBn, docPath, status: 'running' });
    try {
      const result = await runWithTokenRetry(() => withSeedTimeout(fn(), docPath, 15000));
      console.info(`[DemoSeed] OK step=${stepId} path=${docPath}`);
      params.onStepProgress?.({ stepId, labelBn, docPath, status: 'done' });
      return result;
    } catch (err) {
      const errorCode = extractFirebaseErrorCode(err);
      const banglaMessage = translateDemoSeedErrorBn(labelBn, err);
      console.error(`[DemoSeed] FAIL step=${stepId} path=${docPath} code=${errorCode}`, err);
      params.onStepProgress?.({
        stepId,
        labelBn,
        docPath,
        status: 'error',
        errorCode,
        errorMessageBn: banglaMessage,
      });
      throw new DemoSeedStepError({
        stepId,
        stepLabelBn: labelBn,
        docPath,
        errorCode,
        message: banglaMessage,
      });
    }
  };

  if (params.refreshAuthToken) {
    try {
      await params.refreshAuthToken();
    } catch (refreshErr) {
      console.warn('[DemoSeed] Pre-refresh warning:', refreshErr);
    }
  }
  const demoCapMinutes = Math.max(
    1,
    Math.min(15, Math.round(params.demoCapMinutes ?? params.existingLaunch.demoCapMinutes ?? 2)),
  );
  const demoBudgetMinutes = Math.max(
    10,
    Math.min(100000, Math.round(params.demoBudgetMinutes ?? params.existingLaunch.demoBudgetMinutes ?? 100)),
  );
  const demoDailyCapMinutes = Math.max(
    5,
    Math.min(10000, Math.round(params.demoDailyCapMinutes ?? params.existingLaunch.demoDailyCapMinutes ?? 30)),
  );
  const demoMaxCallsPerVisitorPerDay = Math.max(
    1,
    Math.min(
      20,
      Math.round(
        params.demoMaxCallsPerVisitorPerDay ??
          params.existingLaunch.demoMaxCallsPerVisitorPerDay ??
          3,
      ),
    ),
  );
  const allowedOrigins = (
    params.demoAllowedOrigins && params.demoAllowedOrigins.length > 0
      ? params.demoAllowedOrigins
      : params.existingLaunch.demoAllowedOrigins && params.existingLaunch.demoAllowedOrigins.length > 0
        ? params.existingLaunch.demoAllowedOrigins
        : DEFAULT_DEMO_ALLOWED_ORIGINS
  )
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.startsWith('https://') && o.length >= 8 && o.length <= 200)
    .slice(0, 10);

  const safeOrigins =
    allowedOrigins.length > 0 ? allowedOrigins : [...DEFAULT_DEMO_ALLOWED_ORIGINS];
  const trialMinutes = Math.max(0, Math.min(60, Math.round(params.existingLaunch.trialMinutes ?? 5)));
  const whatsappContact =
    params.existingLaunch.contact?.whatsapp?.trim() || 'ওয়েবসাইটের যোগাযোগ সেকশন';

  const launchRef = doc(db, 'settings', 'launch');
  let baseLaunch = params.existingLaunch;
  try {
    const existingLaunchSnap = await withSeedTimeout(getDoc(launchRef), 'settings/launch', 10000);
    if (existingLaunchSnap.exists()) {
      const liveRaw = existingLaunchSnap.data() as Partial<LaunchSettings>;
      baseLaunch = mergeLaunchSettings({ ...liveRaw, ...params.existingLaunch });
    }
  } catch (err) {
    console.warn('[DemoSeed] Could not pre-read settings/launch (using local draft):', err);
  }

  // Step 1: ডেমো ব্যবসা (Dedicated isolated Demo Tenant — NEVER touches Xona Test Shop or any real merchant)
  const demoTenantRef = doc(db, 'tenants', DEMO_TENANT_ID);
  const demoTenantEditableFields = {
    businessName: 'Xona Demo',
    businessType: 'AI ভয়েস কল সেন্টার (পাবলিক ডেমো)',
    ownerName: 'Xona Public Demo',
    websiteUrl: ACTIVE_APP_ORIGIN.slice(0, 200),
    plan: 'business' as const,
    minutesBalance: demoBudgetMinutes,
    status: 'active' as const,
    setup: {
      websiteConnected: true,
      knowledgeAdded: true,
      numberConfigured: true,
    },
    aiSettings: {
      botName: 'জোনা',
      voice: 'female',
      greeting:
        'আসসালামু আলাইকুম! আমি জোনা, Xona AI-এর পাবলিক ভয়েস ডেমো অ্যাসিস্ট্যান্ট। Xona কীভাবে আপনার ব্যবসার কল সামলায় বা প্যাকেজ ও দাম সম্পর্কে যেকোনো প্রশ্ন করতে পারেন।',
    },
    officeHours: {
      openTime: '00:00',
      closeTime: '23:59',
      holidays: [],
    },
    aiRules: {
      neverSay:
        'কখনো বানানো দাম, অবাস্তব ছাড় বা মিথ্যা ফিচার বলবেন না। পাবলিক ডেমোতে সরাসরি স্টাফ হ্যান্ডঅফ চালু নেই — তাই হ্যান্ডঅফ করার চেষ্টা করবেন না।',
      handoffWhen:
        'পাবলিক ডেমোতে মানুষের সাথে কল ট্রান্সফার বন্ধ আছে। কাস্টমার মানুষের সাথে কথা বলতে বা অ্যাকাউন্ট নিতে চাইলে xonacall.web.app/signup-এ ৫ মিনিট ফ্রি ট্রায়াল অ্যাকাউন্ট খুলতে বলুন এবং প্রয়োজনে হোয়াটসঅ্যাপে যোগাযোগ করার কথা জানান।',
    },
    widgetKey: DEMO_WIDGET_KEY,
    allowedOrigins: safeOrigins,
    widgetSettings: {
      color: 'teal',
      position: 'bottom-right',
      welcomeText: 'Xona AI-এর সাথে ২ মিনিট ফ্রি বাংলা ভয়েস ডেমো কথা বলুন।',
    },
    abuseSettings: {
      widgetRateLimitPerMinute: 3,
      maxCallDurationMinutes: demoCapMinutes,
      dailyMinuteCap: demoDailyCapMinutes,
      blockedPhones: [],
      blockedOrigins: [],
    },
    recordingConsentEnabled: true,
    language: 'bn',
    timezone: 'Asia/Dhaka',
    updatedAt: serverTimestamp(),
  };

  await executeStep(
    'business',
    'ডেমো ব্যবসা (Xona Demo)',
    `tenants/${DEMO_TENANT_ID}`,
    async () => {
      let subOp: 'get' | 'create' | 'update' = 'get';
      try {
        console.info(`[DemoSeed] Step1:getDoc path=tenants/${DEMO_TENANT_ID}`);
        const existingTenantSnap = await getDoc(demoTenantRef);
        const existingData = existingTenantSnap.exists()
          ? (existingTenantSnap.data() as Record<string, unknown>)
          : null;
        subOp = existingData ? 'update' : 'create';
        const ownerUid =
          existingData &&
          typeof existingData.ownerUid === 'string' &&
          /^[a-zA-Z0-9_-]{1,128}$/.test(existingData.ownerUid)
            ? existingData.ownerUid
            : params.actorUid;
        const ownerEmail =
          existingData &&
          typeof existingData.ownerEmail === 'string' &&
          existingData.ownerEmail.trim().length >= 3
            ? existingData.ownerEmail.trim().slice(0, 254)
            : params.actorEmail.trim().toLowerCase().slice(0, 254);
        const todayCalls =
          existingData &&
          typeof existingData.todayCalls === 'number' &&
          Number.isFinite(existingData.todayCalls) &&
          existingData.todayCalls >= 0
            ? Math.min(10000000, Math.round(existingData.todayCalls))
            : 0;
        const totalCalls =
          existingData &&
          typeof existingData.totalCalls === 'number' &&
          Number.isFinite(existingData.totalCalls) &&
          existingData.totalCalls >= 0
            ? Math.min(100000000, Math.round(existingData.totalCalls))
            : 0;
        const createdAt =
          existingData && isFirestoreTimestamp(existingData.createdAt)
            ? existingData.createdAt
            : serverTimestamp();

        console.info(
          `[DemoSeed] Step1:setDoc op=${subOp} path=tenants/${DEMO_TENANT_ID} ownerUid=${ownerUid}`,
        );
        await setDoc(demoTenantRef, {
          tenantId: DEMO_TENANT_ID,
          ownerUid,
          ownerEmail,
          todayCalls,
          totalCalls,
          ...demoTenantEditableFields,
          createdAt,
        });
      } catch (err) {
        const code = extractFirebaseErrorCode(err);
        let superAdminDiag = 'unchecked';
        if (code === 'permission-denied') {
          try {
            const adminSnap = await getDoc(doc(db, 'settings', 'superAdmins'));
            const emails = adminSnap.exists() ? adminSnap.data()?.emails : null;
            const list = Array.isArray(emails) ? emails : [];
            const actorLower = params.actorEmail.trim().toLowerCase();
            superAdminDiag = adminSnap.exists()
              ? `exists count=${list.length} exact=${list.includes(params.actorEmail)} lower=${list.includes(actorLower)}`
              : 'missing';
          } catch (diagErr) {
            superAdminDiag = `read-failed:${extractFirebaseErrorCode(diagErr)}`;
          }
        }
        console.error(
          `[DemoSeed] Step1 FAIL subOp=${subOp} path=tenants/${DEMO_TENANT_ID} code=${code} superAdmins=[${superAdminDiag}]`,
          err,
        );
        throw err;
      }
    },
  );

  // Step 2: উইজেট (strict public metadata only, deterministic ID = idempotent)
  await executeStep(
    'widget',
    'উইজেট',
    `publicWidgets/${DEMO_WIDGET_KEY}`,
    async () => {
      const publicWidgetRef = doc(db, 'publicWidgets', DEMO_WIDGET_KEY);
      await setDoc(publicWidgetRef, {
        widgetKey: DEMO_WIDGET_KEY,
        tenantId: DEMO_TENANT_ID,
        businessName: 'Xona Demo',
        botName: 'জোনা',
        color: 'teal',
        position: 'bottom-right',
        welcomeText: 'Xona AI-এর সাথে ২ মিনিট ফ্রি বাংলা ভয়েস ডেমো কথা বলুন।',
        maxCallDurationMinutes: demoCapMinutes,
        widgetRateLimitPerMinute: 3,
        updatedAt: serverTimestamp(),
      });
    },
  );

  // Step 3: এজেন্ট ও বাংলা জ্ঞানভাণ্ডার (deterministic aiAgents/demo_primary_agent + 6 deterministic knowledge items)
  const demoKnowledge: {
    id: string;
    type: 'faq' | 'block';
    category: 'business' | 'products' | 'delivery' | 'returns' | 'payment' | 'order_process' | 'other';
    title: string;
    body: string;
    sortOrder: number;
  }[] = [
    {
      id: 'demo_kb_overview',
      type: 'block',
      category: 'business',
      title: 'Xona কী এবং কীভাবে ব্যবসার কল সামলায়?',
      body: 'Xona হলো বাংলাদেশের ব্যবসার জন্য বাংলা AI ভয়েস কল সেন্টার প্ল্যাটফর্ম। এটি ২৪/৭ স্বাভাবিকভাবে বাংলায় কাস্টমারের কল ধরে, পণ্য ও ডেলিভারির প্রশ্নের উত্তর দেয়, অর্ডার কনফার্ম করে, সম্পূর্ণ বাংলা ট্রান্সক্রিপ্ট ও সারাংশ তৈরি করে এবং প্রয়োজনে অনলাইন স্টাফের কাছে কল ট্রান্সফার করে।',
      sortOrder: 1,
    },
    {
      id: 'demo_kb_pricing',
      type: 'faq',
      category: 'products',
      title: 'Xona-এর প্যাকেজ ও দাম কত?',
      body: formatPlansKnowledgeBody(params.activePlans, trialMinutes),
      sortOrder: 2,
    },
    {
      id: 'demo_kb_trial_signup',
      type: 'faq',
      category: 'order_process',
      title: 'কীভাবে অ্যাকাউন্ট খুলবো ও ফ্রি ট্রায়াল পাবো?',
      body: `xonacall.web.app/signup পেজে গিয়ে আপনার নাম, ব্যবসার নাম, মোবাইল নাম্বার ও ইমেইল দিলেই ১ মিনিটে আপনার আলাদা ব্যবসা প্যানেল তৈরি হবে। নতুন অ্যাকাউন্টে সাথে সাথে ${formatBnNumber(trialMinutes)} মিনিট ফ্রি ট্রায়াল ব্যালান্স যুক্ত হয় — কোনো কার্ড লাগে না।`,
      sortOrder: 3,
    },
    {
      id: 'demo_kb_channels',
      type: 'faq',
      category: 'delivery',
      title: 'কোন কোন মাধ্যমে Xona ব্যবহার করা যায়?',
      body: 'Xona তিনটি মাধ্যমে কাজ করে: (১) ওয়েবসাইট কল উইজেট — এক লাইনের কোড বসালেই ভিজিটর ব্রাউজার থেকে ফ্রি কল করতে পারে, (২) নিজের 096 IPTSP নাম্বার বা মোবাইল ফরওয়ার্ডিং, এবং (৩) অ্যান্ড্রয়েড SIM গেটওয়ে অ্যাপ ও আউটবাউন্ড অর্ডার কনফার্মেশন ক্যাম্পেইন।',
      sortOrder: 4,
    },
    {
      id: 'demo_kb_payment',
      type: 'faq',
      category: 'payment',
      title: 'পেমেন্ট কীভাবে করা যায় ও রিফান্ড নীতি কী?',
      body: 'বিকাশ, নগদ ও অনলাইন পেমেন্টের মাধ্যমে তাৎক্ষণিক মিনিট প্যাক রিচার্জ করা যায়। মিনিট শেষ হলে কখনো অটো টাকা কাটে না। কারিগরি ত্রুটিতে অতিরিক্ত টাকা কাটলে বা মিনিট যুক্ত না হলে ৭ কর্মদিবসের মধ্যে যাচাই করে সমন্বয় বা রিফান্ড করা হয়।',
      sortOrder: 5,
    },
    {
      id: 'demo_kb_no_handoff',
      type: 'faq',
      category: 'other',
      title: 'মানুষের সাথে কথা বা কাস্টম ডেমো নিতে চাইলে কী করবো?',
      body: `এটি একটি পাবলিক AI ডেমো, তাই এখানে সরাসরি স্টাফ হ্যান্ডঅফ বন্ধ রাখা হয়েছে। তবে নিজের ব্যবসা অ্যাকাউন্টে স্টাফ হ্যান্ডঅফ পূর্ণভাবে কাজ করে। আমাদের টিমের সাথে কথা বলতে xonacall.web.app/signup-এ ফ্রি অ্যাকাউন্ট খুলুন অথবা ${whatsappContact}-এ মেসেজ করুন।`,
      sortOrder: 6,
    },
  ];

  await executeStep(
    'agent',
    'এজেন্ট ও জ্ঞানভাণ্ডার',
    `tenants/${DEMO_TENANT_ID}/aiAgents/${DEMO_AGENT_ID} + knowledgeItems/*`,
    async () => {
      const demoAgentRef = doc(db, 'tenants', DEMO_TENANT_ID, 'aiAgents', DEMO_AGENT_ID);
      const [existingAgentSnap, kbSnaps] = await Promise.all([
        getDoc(demoAgentRef),
        Promise.all(
          demoKnowledge.map((item) =>
            getDoc(doc(db, 'tenants', DEMO_TENANT_ID, 'knowledgeItems', item.id)),
          ),
        ),
      ]);

      const prevAgent = existingAgentSnap.exists()
        ? (existingAgentSnap.data() as Record<string, unknown>)
        : null;
      const agentCreatedAt =
        prevAgent && isFirestoreTimestamp(prevAgent.createdAt)
          ? prevAgent.createdAt
          : serverTimestamp();

      const batch = writeBatch(db);
      batch.set(demoAgentRef, {
        tenantId: DEMO_TENANT_ID,
        name: 'জোনা — পাবলিক AI অ্যাসিস্ট্যান্ট',
        roleTitle: 'পাবলিক লাইভ ভয়েস ডেমো',
        voice: 'female',
        tone: 'sales',
        greeting: demoTenantEditableFields.aiSettings.greeting,
        instructions:
          'কাস্টমারের সাথে স্বাভাবিক ও আন্তরিক বাংলায় কথা বলুন। Xona কীভাবে ব্যবসার কল সামলায়, লাইভ প্যাকেজ ও দাম বুঝিয়ে দিন এবং আগ্রহী হলে অর্ডার কার্ডের মাধ্যমে প্যাকেজ নিতে বা ফ্রি ট্রায়াল অ্যাকাউন্ট খুলতে সাহায্য করুন।',
        channelScope: 'widget',
        active: true,
        isDefault: true,
        createdAt: agentCreatedAt,
        updatedAt: serverTimestamp(),
      });

      for (let i = 0; i < demoKnowledge.length; i++) {
        const item = demoKnowledge[i];
        const kbRef = doc(db, 'tenants', DEMO_TENANT_ID, 'knowledgeItems', item.id);
        const prevData = kbSnaps[i].exists() ? (kbSnaps[i].data() as Record<string, unknown>) : null;
        const createdAt =
          prevData && isFirestoreTimestamp(prevData.createdAt) ? prevData.createdAt : serverTimestamp();
        batch.set(kbRef, {
          tenantId: DEMO_TENANT_ID,
          type: item.type,
          category: item.category,
          title: item.title.slice(0, 210),
          body: item.body.slice(0, 3900),
          active: true,
          sortOrder: item.sortOrder,
          createdAt,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    },
  );

  // Step 4: ব্যালান্স ও ব্যবহার কাউন্টার (settings/demoUsage)
  await executeStep('balance', 'ব্যালান্স ও কাউন্টার', 'settings/demoUsage', async () => {
    const demoUsageRef = doc(db, 'settings', 'demoUsage');
    const existingUsageSnap = await getDoc(demoUsageRef);
    const prev = existingUsageSnap.exists()
      ? (existingUsageSnap.data() as Record<string, unknown>)
      : null;
    const totalCalls =
      prev && typeof prev.totalCalls === 'number' && Number.isFinite(prev.totalCalls) && prev.totalCalls >= 0
        ? Math.min(10000000, prev.totalCalls)
        : 0;
    const totalMinutesUsed =
      prev &&
      typeof prev.totalMinutesUsed === 'number' &&
      Number.isFinite(prev.totalMinutesUsed) &&
      prev.totalMinutesUsed >= 0
        ? Math.min(10000000, prev.totalMinutesUsed)
        : 0;
    const todayCalls =
      prev && typeof prev.todayCalls === 'number' && Number.isFinite(prev.todayCalls) && prev.todayCalls >= 0
        ? Math.min(100000, prev.todayCalls)
        : 0;
    const todayMinutesUsed =
      prev &&
      typeof prev.todayMinutesUsed === 'number' &&
      Number.isFinite(prev.todayMinutesUsed) &&
      prev.todayMinutesUsed >= 0
        ? Math.min(100000, prev.todayMinutesUsed)
        : 0;
    const todayDateKey =
      prev &&
      typeof prev.todayDateKey === 'string' &&
      prev.todayDateKey.length >= 8 &&
      prev.todayDateKey.length <= 16
        ? prev.todayDateKey
        : getDhakaDateKey();

    await setDoc(demoUsageRef, {
      totalCalls,
      totalMinutesUsed,
      todayCalls,
      todayMinutesUsed,
      todayDateKey,
      updatedAt: serverTimestamp(),
    });
  });

  // Step 5 (LAST): চালু (Enable settings/launch ONLY AFTER all demo prerequisites have succeeded)
  await executeStep('enable', 'পাবলিক ডেমো চালু', 'settings/launch', async () => {
    await setDoc(
      launchRef,
      buildCleanLaunchSettingsDoc(baseLaunch, {
        demoEnabled: true,
        demoTenantId: DEMO_TENANT_ID,
        demoWidgetKey: DEMO_WIDGET_KEY,
        demoCapMinutes,
        demoBudgetMinutes,
        demoDailyCapMinutes,
        demoMaxCallsPerVisitorPerDay,
        demoAllowedOrigins: safeOrigins,
      }),
    );
  });

  const [auditLogged, historyLogged] = await Promise.all([
    logAdminAudit(db, {
      action: 'enable_public_demo',
      category: 'demo',
      targetType: 'tenant',
      targetId: DEMO_TENANT_ID,
      targetLabel: 'Xona Demo (পাবলিক ডেমো)',
      details: `পাবলিক লাইভ ডেমো চালু ও সিড করা হয়েছে — কল সীমা ${formatBnNumber(demoCapMinutes)} মিনিট, মোট বাজেট ${formatBnNumber(demoBudgetMinutes)} মিনিট, দৈনিক সীমা ${formatBnNumber(demoDailyCapMinutes)} মিনিট।`,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
    }),
    logLaunchHistory(db, {
      section: 'demo_hero',
      summary: `পাবলিক লাইভ ডেমো চালু করা হয়েছে (Xona Demo, এজেন্ট: ${DEMO_AGENT_ID}, উইজেট কী: ${DEMO_WIDGET_KEY}, বাজেট ${formatBnNumber(demoBudgetMinutes)} মিনিট, দৈনিক ${formatBnNumber(demoDailyCapMinutes)} মিনিট)`,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
    }),
  ]);

  console.info(
    `[DemoSeed] COMPLETE tenant=${DEMO_TENANT_ID} widget=${DEMO_WIDGET_KEY} agent=${DEMO_AGENT_ID} kb=${demoKnowledge.length} auditLogged=${auditLogged} historyLogged=${historyLogged}`,
  );

  return {
    demoTenantId: DEMO_TENANT_ID,
    demoWidgetKey: DEMO_WIDGET_KEY,
    agentId: DEMO_AGENT_ID,
    knowledgeCount: demoKnowledge.length,
    auditLogged,
    historyLogged,
  };
}

export interface PlatformChurnMetrics {
  totalMerchants: number;
  activeCount: number;
  pausedCount: number;
  suspendedCount: number;
  zeroBalanceCount: number;
  inactive30dCount: number;
  churnRatePercent: number;
}

export function computeChurnMetrics(
  tenants: TenantRecord[],
  lastCallMsByTenant: Record<string, number>,
  nowMs: number = Date.now(),
  extraExcludeIds: string[] = [],
): PlatformChurnMetrics {
  const excludedIds = new Set([DEMO_TENANT_ID, SUPPORT_TENANT_ID, ...extraExcludeIds].filter(Boolean));
  const merchants = tenants.filter((t) => !excludedIds.has(t.tenantId));
  const totalMerchants = merchants.length;
  let activeCount = 0;
  let pausedCount = 0;
  let suspendedCount = 0;
  let zeroBalanceCount = 0;
  let inactive30dCount = 0;
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

  for (const t of merchants) {
    if (t.status === 'active') activeCount++;
    else if (t.status === 'paused') pausedCount++;
    else if (t.status === 'suspended') suspendedCount++;

    if ((t.minutesBalance || 0) <= 0) zeroBalanceCount++;

    const createdMs =
      t.createdAt && typeof t.createdAt.toMillis === 'function' ? t.createdAt.toMillis() : nowMs;
    const lastCallMs = lastCallMsByTenant[t.tenantId] || 0;
    const isOlderThan30d = nowMs - createdMs > thirtyDaysMs;
    if (isOlderThan30d && (lastCallMs === 0 || nowMs - lastCallMs > thirtyDaysMs)) {
      inactive30dCount++;
    }
  }

  const churnedNumerator = suspendedCount + pausedCount;
  const churnRatePercent =
    totalMerchants > 0 ? Number(((churnedNumerator / totalMerchants) * 100).toFixed(1)) : 0;

  return {
    totalMerchants,
    activeCount,
    pausedCount,
    suspendedCount,
    zeroBalanceCount,
    inactive30dCount,
    churnRatePercent,
  };
}

function csvCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildTenantsCsv(
  tenants: TenantRecord[],
  statsByTenant: Record<string, { callCount: number; minutesUsed: number; lastCallIso: string }>,
): string {
  const headers = [
    'Tenant ID',
    'Business Name',
    'Owner Name',
    'Owner Email',
    'Phone',
    'Plan',
    'Status',
    'Minutes Balance',
    'Total Calls',
    'Minutes Used',
    'Widget Configured',
    'Last Call',
  ];

  const rows = tenants.map((t) => {
    const stat = statsByTenant[t.tenantId];
    return [
      t.tenantId,
      t.businessName,
      t.ownerName,
      t.ownerEmail,
      t.phone || '',
      t.plan,
      t.status,
      t.minutesBalance ?? 0,
      stat?.callCount ?? t.totalCalls ?? 0,
      stat?.minutesUsed ?? 0,
      t.widgetKey ? 'Yes' : 'No',
      stat?.lastCallIso || '',
    ]
      .map(csvCell)
      .join(',');
  });

  return `\uFEFF${headers.map(csvCell).join(',')}\n${rows.join('\n')}`;
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Seeds ONLY the sandbox test/demo tenants (`xona_public_demo` and `xona_test_shop`)
 * into the TEST Firebase project (`xona-call-test`).
 * Strictly blocked from running in PRODUCTION (`xonacall`).
 */
export async function seedTestEnvironmentDemoTenants(
  db: Firestore,
  params: {
    activePlans: BillingPlanRecord[];
    existingLaunch: LaunchSettings;
    actorUid: string;
    actorEmail: string;
  },
): Promise<{ seededTenants: string[]; knowledgeCount: number }> {
  if (!IS_TEST) {
    throw new Error('প্রোডাকশন পরিবেশে TEST ডেমো টেন্যান্ট সিড করা সম্পূর্ণ নিষিদ্ধ।');
  }

  const currentOrigin =
    typeof window !== 'undefined' &&
    window.location?.origin &&
    window.location.origin.startsWith('https://')
      ? window.location.origin.replace(/\/+$/, '')
      : '';

  const testOrigins = Array.from(
    new Set(
      [
        ...DEFAULT_DEMO_ALLOWED_ORIGINS,
        ...(currentOrigin ? [currentOrigin] : []),
      ].filter((o) => o.startsWith('https://')),
    ),
  ).slice(0, 10);

  // 1. Seed Public Demo Tenant (xona_public_demo) with TEST origins only
  const demoRes = await seedAndEnablePublicDemoTx(db, {
    activePlans: params.activePlans,
    existingLaunch: params.existingLaunch,
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    demoAllowedOrigins: testOrigins,
  });

  // 2. Seed dedicated TEST sandbox merchant tenant (xona_test_shop) — never touches real merchants
  const testShopRef = doc(db, 'tenants', TEST_SHOP_TENANT_ID);
  const testShopEditable = {
    businessName: 'Xona Test Shop',
    businessType: 'ই-কমার্স / এফ-কমার্স',
    ownerName: 'Xona Test Owner',
    phone: '01700000000',
    address: 'ঢাকা (TEST স্যান্ডবক্স)',
    websiteUrl: ACTIVE_APP_ORIGIN.slice(0, 200),
    plan: 'starter' as const,
    minutesBalance: 50,
    status: 'active' as const,
    setup: {
      websiteConnected: true,
      knowledgeAdded: true,
      numberConfigured: false,
    },
    aiSettings: {
      botName: 'জোনা টেস্ট',
      voice: 'Aoede',
      greeting:
        'আসসালামু আলাইকুম! Xona Test Shop-এ স্বাগতম। এটি TEST পরিবেশের ডেমো শপ — পণ্য, দাম বা ডেলিভারি নিয়ে যেকোনো প্রশ্ন করতে পারেন।',
    },
    officeHours: {
      openTime: '09:00',
      closeTime: '22:00',
      holidays: [],
    },
    aiRules: {
      neverSay: 'কখনো ভুয়া ডিসকাউন্ট বা আসল পেমেন্টের প্রতিশ্রুতি দেবেন না।',
      handoffWhen: 'কাস্টমার স্টাফ বা হিউম্যান সাপোর্ট চাইলে স্টাফের কাছে ট্রান্সফার করুন।',
    },
    widgetKey: TEST_SHOP_WIDGET_KEY,
    allowedOrigins: testOrigins,
    widgetSettings: {
      color: 'teal',
      position: 'bottom-right',
      welcomeText: 'Xona Test Shop-এর TEST AI অ্যাসিস্ট্যান্টের সাথে কথা বলুন।',
    },
    abuseSettings: {
      widgetRateLimitPerMinute: 6,
      maxCallDurationMinutes: 5,
      dailyMinuteCap: 100,
      blockedPhones: [],
      blockedOrigins: [],
    },
    recordingConsentEnabled: true,
    language: 'bn',
    timezone: 'Asia/Dhaka',
    updatedAt: serverTimestamp(),
  };

  try {
    const existingShopSnap = await getDoc(testShopRef);
    const prevShop = existingShopSnap.exists()
      ? (existingShopSnap.data() as Record<string, unknown>)
      : null;
    const ownerUid =
      prevShop && typeof prevShop.ownerUid === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(prevShop.ownerUid)
        ? prevShop.ownerUid
        : params.actorUid;
    const ownerEmail =
      prevShop && typeof prevShop.ownerEmail === 'string' && prevShop.ownerEmail.trim().length >= 3
        ? prevShop.ownerEmail.trim().slice(0, 254)
        : params.actorEmail.trim().toLowerCase().slice(0, 254);
    const todayCalls =
      prevShop && typeof prevShop.todayCalls === 'number' && Number.isFinite(prevShop.todayCalls) && prevShop.todayCalls >= 0
        ? Math.min(10000000, Math.round(prevShop.todayCalls))
        : 0;
    const totalCalls =
      prevShop && typeof prevShop.totalCalls === 'number' && Number.isFinite(prevShop.totalCalls) && prevShop.totalCalls >= 0
        ? Math.min(100000000, Math.round(prevShop.totalCalls))
        : 0;
    const createdAt =
      prevShop && isFirestoreTimestamp(prevShop.createdAt) ? prevShop.createdAt : serverTimestamp();

    await setDoc(testShopRef, {
      tenantId: TEST_SHOP_TENANT_ID,
      ownerUid,
      ownerEmail,
      todayCalls,
      totalCalls,
      ...testShopEditable,
      createdAt,
    });
  } catch (err) {
    throw new Error(translateDemoSeedErrorBn('টেস্ট শপ প্রোফাইল (Xona Test Shop)', err));
  }

  const shopKnowledge: {
    id: string;
    type: 'faq' | 'block';
    category: 'business' | 'products' | 'delivery';
    title: string;
    body: string;
    sortOrder: number;
  }[] = [
    {
      id: 'test_shop_products',
      type: 'block',
      category: 'products',
      title: 'টেস্ট শপের ডেমো পণ্য ও দাম',
      body: 'Xona Test Shop-এ টেস্ট পণ্য হিসেবে প্রিমিয়াম কটন পাঞ্জাবি ১,২৫০ টাকা, অর্গানিক মধু (৫০০ গ্রাম) ৬৫০ টাকা এবং চামড়ার ওয়ালেট ৮৯০ টাকা রয়েছে। সবগুলোই TEST ডেমো ডেটা।',
      sortOrder: 1,
    },
    {
      id: 'test_shop_delivery',
      type: 'faq',
      category: 'delivery',
      title: 'ডেলিভারি চার্জ ও সময় কত?',
      body: 'ঢাকার ভেতরে ডেলিভারি চার্জ ৭০ টাকা (২৪ ঘণ্টা) এবং ঢাকার বাইরে ১৩০ টাকা (২-৩ দিন)। ক্যাশ অন ডেলিভারি সুবিধা আছে।',
      sortOrder: 2,
    },
    {
      id: 'test_shop_about',
      type: 'block',
      category: 'business',
      title: 'Xona Test Shop পরিচিতি',
      body: 'এটি শুধুমাত্র Xona TEST পরিবেশের স্যান্ডবক্স ডেমো শপ। এখানে করা কোনো কল বা অর্ডার প্রোডাকশন ডাটাবেসে যায় না।',
      sortOrder: 3,
    },
  ];

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'publicWidgets', TEST_SHOP_WIDGET_KEY), {
      widgetKey: TEST_SHOP_WIDGET_KEY,
      tenantId: TEST_SHOP_TENANT_ID,
      businessName: 'Xona Test Shop',
      botName: 'জোনা টেস্ট',
      color: 'teal',
      position: 'bottom-right',
      welcomeText: 'Xona Test Shop-এর TEST AI অ্যাসিস্ট্যান্টের সাথে কথা বলুন।',
      maxCallDurationMinutes: 5,
      widgetRateLimitPerMinute: 6,
      updatedAt: serverTimestamp(),
    });

    const kbSnaps = await Promise.all(
      shopKnowledge.map((item) =>
        getDoc(doc(db, 'tenants', TEST_SHOP_TENANT_ID, 'knowledgeItems', item.id)),
      ),
    );

    for (let i = 0; i < shopKnowledge.length; i++) {
      const item = shopKnowledge[i];
      const kbRef = doc(db, 'tenants', TEST_SHOP_TENANT_ID, 'knowledgeItems', item.id);
      const prevData = kbSnaps[i].exists() ? (kbSnaps[i].data() as Record<string, unknown>) : null;
      const createdAt =
        prevData && isFirestoreTimestamp(prevData.createdAt) ? prevData.createdAt : serverTimestamp();
      batch.set(kbRef, {
        tenantId: TEST_SHOP_TENANT_ID,
        type: item.type,
        category: item.category,
        title: item.title,
        body: item.body,
        active: true,
        sortOrder: item.sortOrder,
        createdAt,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    throw new Error(translateDemoSeedErrorBn('টেস্ট শপ উইজেট ও জ্ঞানভাণ্ডার', err));
  }

  void logAdminAudit(db, {
    action: 'seed_test_environment_demo_tenants',
    category: 'demo',
    targetType: 'tenant',
    targetId: TEST_SHOP_TENANT_ID,
    targetLabel: 'TEST স্যান্ডবক্স সিড (Xona Demo + Xona Test Shop)',
    details: `শুধুমাত্র TEST প্রোজেক্টে ডেমো ও টেস্ট টেন্যান্ট সিড সম্পন্ন হয়েছে।`,
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
  });

  return {
    seededTenants: [DEMO_TENANT_ID, TEST_SHOP_TENANT_ID],
    knowledgeCount: demoRes.knowledgeCount + shopKnowledge.length,
  };
}

export type PayVerifyStatusState = 'off' | 'configured' | 'active';

export interface PayVerifyStatusMeta {
  state: PayVerifyStatusState;
  labelBn: 'বন্ধ' | 'কনফিগার করা' | 'চালু';
  configured: boolean;
}

/**
 * Unified PayVerify status model across Super Admin Dashboard, Settings, Billing, Launch, and Health.
 * States: 'বন্ধ' | 'কনফিগার করা' | 'চালু'
 */
export function resolvePayVerifyStatusMeta(params: {
  enabled?: boolean;
  apiBaseUrl?: string | null;
  webUrl?: string | null;
  storeId?: string | null;
  storeKey?: string | null;
  webhookSecret?: string | null;
  hasStoreKey?: boolean;
  hasWebhookSecret?: boolean;
}): PayVerifyStatusMeta {
  const hasUrls =
    Boolean(params.apiBaseUrl?.trim().startsWith('https://')) &&
    Boolean(params.webUrl?.trim().startsWith('https://'));
  const hasStore = Boolean(params.storeId?.trim());
  const hasKey = Boolean(params.hasStoreKey || params.storeKey?.trim());
  const hasHook = Boolean(params.hasWebhookSecret || params.webhookSecret?.trim());
  const configured = hasUrls && hasStore && hasKey && hasHook;

  if (params.enabled === true) {
    return { state: 'active', labelBn: 'চালু', configured };
  }
  if (configured) {
    return { state: 'configured', labelBn: 'কনফিগার করা', configured: true };
  }
  return { state: 'off', labelBn: 'বন্ধ', configured: false };
}

export interface DemoStatusMeta {
  state: 'active' | 'off';
  labelBn: 'চালু' | 'বন্ধ';
}

export function resolveDemoStatusMeta(available: boolean): DemoStatusMeta {
  return available ? { state: 'active', labelBn: 'চালু' } : { state: 'off', labelBn: 'বন্ধ' };
}

export const SYSTEM_HEALTH_SCOPE_LABELS = [
  'Brain Worker',
  'Firestore',
  'PayVerify ওয়েবহুক',
  'উইজেট (Widget)',
  'প্ল্যাটফর্ম ব্যাকআপ',
  'সুপার অ্যাডমিন 2FA',
] as const;


