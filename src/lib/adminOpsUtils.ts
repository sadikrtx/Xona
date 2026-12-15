import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { formatBnBdt, formatBnNumber } from './billingUtils';
import { ACTIVE_APP_ORIGIN, IS_TEST } from './environment';
import { DEFAULT_DEMO_ALLOWED_ORIGINS, getDhakaDateKey } from './launchDefaults';
import type {
  AdminAuditCategory,
  BillingPlanRecord,
  LaunchSectionKey,
  LaunchSettings,
  TenantRecord,
} from '../types/xona';

export const DEMO_TENANT_ID = 'xona_public_demo';
export const DEMO_WIDGET_KEY = 'xona_demo_live_key';
export const TEST_SHOP_TENANT_ID = 'xona_test_shop';
export const TEST_SHOP_WIDGET_KEY = 'xona_test_shop_key';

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

export async function logAdminAudit(
  db: Firestore,
  params: LogAdminAuditParams,
): Promise<boolean> {
  try {
    const ref = doc(collection(db, 'adminAuditLogs'));
    await setDoc(ref, {
      action: params.action.slice(0, 80),
      category: params.category,
      targetType: params.targetType.slice(0, 40),
      targetId: params.targetId.slice(0, 128),
      targetLabel: params.targetLabel.slice(0, 160),
      details: params.details.slice(0, 600),
      actorUid: (params.actorUid || 'admin').slice(0, 128),
      actorEmail: (params.actorEmail || 'super-admin').slice(0, 254),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    console.warn('Admin audit log write skipped:', err);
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
  try {
    const ref = doc(collection(db, 'launchHistory'));
    await setDoc(ref, {
      section: params.section,
      sectionLabel: LAUNCH_SECTION_LABELS[params.section],
      summary: params.summary.slice(0, 400),
      actorUid: (params.actorUid || 'admin').slice(0, 128),
      actorEmail: (params.actorEmail || 'super-admin').slice(0, 254),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    console.warn('Launch history write skipped:', err);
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
  },
): Promise<{
  demoTenantId: string;
  demoWidgetKey: string;
  knowledgeCount: number;
}> {
  const demoCapMinutes = Math.max(1, Math.min(15, Math.round(params.demoCapMinutes ?? params.existingLaunch.demoCapMinutes ?? 2)));
  const demoBudgetMinutes = Math.max(10, Math.min(100000, Math.round(params.demoBudgetMinutes ?? params.existingLaunch.demoBudgetMinutes ?? 100)));
  const demoDailyCapMinutes = Math.max(5, Math.min(10000, Math.round(params.demoDailyCapMinutes ?? params.existingLaunch.demoDailyCapMinutes ?? 30)));
  const demoMaxCallsPerVisitorPerDay = Math.max(1, Math.min(20, Math.round(params.demoMaxCallsPerVisitorPerDay ?? params.existingLaunch.demoMaxCallsPerVisitorPerDay ?? 3)));
  const allowedOrigins = (params.demoAllowedOrigins && params.demoAllowedOrigins.length > 0
    ? params.demoAllowedOrigins
    : params.existingLaunch.demoAllowedOrigins && params.existingLaunch.demoAllowedOrigins.length > 0
      ? params.existingLaunch.demoAllowedOrigins
      : DEFAULT_DEMO_ALLOWED_ORIGINS
  )
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.startsWith('https://'))
    .slice(0, 10);

  const safeOrigins = allowedOrigins.length > 0 ? allowedOrigins : [...DEFAULT_DEMO_ALLOWED_ORIGINS];
  const trialMinutes = Math.max(0, Math.round(params.existingLaunch.trialMinutes ?? 5));
  const whatsappContact = params.existingLaunch.contact?.whatsapp?.trim() || 'ওয়েবসাইটের যোগাযোগ সেকশন';

  const demoTenantRef = doc(db, 'tenants', DEMO_TENANT_ID);
  const existingTenantSnap = await getDoc(demoTenantRef);

  const demoTenantEditableFields = {
    businessName: 'Xona Demo',
    businessType: 'AI ভয়েস কল সেন্টার (পাবলিক ডেমো)',
    ownerName: 'Xona Public Demo',
    websiteUrl: ACTIVE_APP_ORIGIN,
    plan: 'business',
    minutesBalance: demoBudgetMinutes,
    status: 'active',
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

  // 1. Dedicated isolated Demo Tenant (NEVER touches Xona Test Shop or any real merchant)
  if (!existingTenantSnap.exists()) {
    await setDoc(demoTenantRef, {
      tenantId: DEMO_TENANT_ID,
      ownerUid: params.actorUid,
      ownerEmail: params.actorEmail,
      todayCalls: 0,
      totalCalls: 0,
      ...demoTenantEditableFields,
      createdAt: serverTimestamp(),
    });
  } else {
    await setDoc(demoTenantRef, demoTenantEditableFields, { merge: true });
  }

  const batch = writeBatch(db);

  // 2. Sync Public Widget doc (strict public metadata only)
  const publicWidgetRef = doc(db, 'publicWidgets', DEMO_WIDGET_KEY);
  batch.set(
    publicWidgetRef,
    {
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
    },
    { merge: true },
  );

  // 3. Curated Bangla Knowledge Base for Public Demo (6 deterministic items — idempotent)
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

  const kbSnaps = await Promise.all(
    demoKnowledge.map((item) =>
      getDoc(doc(db, 'tenants', DEMO_TENANT_ID, 'knowledgeItems', item.id)),
    ),
  );

  for (let i = 0; i < demoKnowledge.length; i++) {
    const item = demoKnowledge[i];
    const kbRef = doc(db, 'tenants', DEMO_TENANT_ID, 'knowledgeItems', item.id);
    if (!kbSnaps[i].exists()) {
      batch.set(kbRef, {
        tenantId: DEMO_TENANT_ID,
        type: item.type,
        category: item.category,
        title: item.title,
        body: item.body,
        active: true,
        sortOrder: item.sortOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(
        kbRef,
        {
          type: item.type,
          category: item.category,
          title: item.title,
          body: item.body,
          active: true,
          sortOrder: item.sortOrder,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }
  }

  // 4. Update settings/launch with demo ON + dedicated demo tenant & widget key + budget/caps
  batch.set(
    doc(db, 'settings', 'launch'),
    {
      demoEnabled: true,
      demoTenantId: DEMO_TENANT_ID,
      demoWidgetKey: DEMO_WIDGET_KEY,
      demoCapMinutes,
      demoBudgetMinutes,
      demoDailyCapMinutes,
      demoMaxCallsPerVisitorPerDay,
      demoAllowedOrigins: safeOrigins,
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  // 5. Ensure settings/demoUsage counter doc exists (non-destructive merge)
  const demoUsageRef = doc(db, 'settings', 'demoUsage');
  const existingUsageSnap = await getDoc(demoUsageRef);
  if (!existingUsageSnap.exists()) {
    batch.set(demoUsageRef, {
      totalCalls: 0,
      totalMinutesUsed: 0,
      todayCalls: 0,
      todayMinutesUsed: 0,
      todayDateKey: getDhakaDateKey(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(
      demoUsageRef,
      {
        todayDateKey: existingUsageSnap.data().todayDateKey || getDhakaDateKey(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
  }

  await batch.commit();

  await Promise.all([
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
      summary: `পাবলিক লাইভ ডেমো চালু করা হয়েছে (Xona Demo, উইজেট কী: ${DEMO_WIDGET_KEY}, বাজেট ${formatBnNumber(demoBudgetMinutes)} মিনিট, দৈনিক ${formatBnNumber(demoDailyCapMinutes)} মিনিট)`,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
    }),
  ]);

  return {
    demoTenantId: DEMO_TENANT_ID,
    demoWidgetKey: DEMO_WIDGET_KEY,
    knowledgeCount: demoKnowledge.length,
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
): PlatformChurnMetrics {
  const merchants = tenants.filter((t) => t.tenantId !== DEMO_TENANT_ID);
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
  const existingShopSnap = await getDoc(testShopRef);

  const testShopEditable = {
    businessName: 'Xona Test Shop',
    businessType: 'ই-কমার্স / এফ-কমার্স',
    ownerName: 'Xona Test Owner',
    phone: '01700000000',
    address: 'ঢাকা (TEST স্যান্ডবক্স)',
    websiteUrl: ACTIVE_APP_ORIGIN,
    plan: 'starter',
    minutesBalance: 50,
    status: 'active',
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

  if (!existingShopSnap.exists()) {
    await setDoc(testShopRef, {
      tenantId: TEST_SHOP_TENANT_ID,
      ownerUid: params.actorUid,
      ownerEmail: params.actorEmail,
      todayCalls: 0,
      totalCalls: 0,
      ...testShopEditable,
      createdAt: serverTimestamp(),
    });
  } else {
    await setDoc(testShopRef, testShopEditable, { merge: true });
  }

  const batch = writeBatch(db);
  batch.set(
    doc(db, 'publicWidgets', TEST_SHOP_WIDGET_KEY),
    {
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
    },
    { merge: true },
  );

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

  const kbSnaps = await Promise.all(
    shopKnowledge.map((item) =>
      getDoc(doc(db, 'tenants', TEST_SHOP_TENANT_ID, 'knowledgeItems', item.id)),
    ),
  );

  for (let i = 0; i < shopKnowledge.length; i++) {
    const item = shopKnowledge[i];
    const kbRef = doc(db, 'tenants', TEST_SHOP_TENANT_ID, 'knowledgeItems', item.id);
    if (!kbSnaps[i].exists()) {
      batch.set(kbRef, {
        tenantId: TEST_SHOP_TENANT_ID,
        type: item.type,
        category: item.category,
        title: item.title,
        body: item.body,
        active: true,
        sortOrder: item.sortOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(
        kbRef,
        {
          type: item.type,
          category: item.category,
          title: item.title,
          body: item.body,
          active: true,
          sortOrder: item.sortOrder,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }
  }

  await batch.commit();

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

