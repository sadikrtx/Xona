import { parseDateValue, getCallTimestampMs, formatDurationDigits } from './callHistoryUtils';
import { isPhoneBlocked, normalizePhoneComparable, sanitizeForExport } from './securityUtils';
import {
  toBanglaNumber,
  type BillingOrderRecord,
  type TenantCallRecord,
  type TenantRecord,
} from '../types/xona';

/* ---------- A1 / A4: Revenue & Order Summary ---------- */

export interface AdminRevenueSummary {
  grossRevenueBdt: number;
  refundedRevenueBdt: number;
  netRevenueBdt: number;
  paidOrdersCount: number;
  manualApprovedCount: number;
  creditedOrdersCount: number;
  pendingOrdersCount: number;
  pendingAmountBdt: number;
  refundedOrdersCount: number;
  rejectedOrdersCount: number;
  minutesSoldTotal: number;
  minutesRefundedTotal: number;
  netMinutesSold: number;
}

export function computeAdminRevenueSummary(orders: BillingOrderRecord[]): AdminRevenueSummary {
  let grossRevenueBdt = 0;
  let refundedRevenueBdt = 0;
  let paidOrdersCount = 0;
  let manualApprovedCount = 0;
  let pendingOrdersCount = 0;
  let pendingAmountBdt = 0;
  let refundedOrdersCount = 0;
  let rejectedOrdersCount = 0;
  let minutesSoldTotal = 0;
  let minutesRefundedTotal = 0;

  for (const ord of orders) {
    const amount = Math.max(0, Number(ord.amountBdt) || 0);
    const snapTotal =
      Number(ord.planSnapshot?.totalMinutes) ||
      (Number(ord.planSnapshot?.minutes) || 0) + (Number(ord.planSnapshot?.bonusMinutes) || 0);
    const credited =
      Number(ord.creditedMinutes) > 0 ? Number(ord.creditedMinutes) : snapTotal;

    if (ord.status === 'paid') {
      paidOrdersCount += 1;
      grossRevenueBdt += amount;
      minutesSoldTotal += Math.max(0, credited);
    } else if (ord.status === 'manual-approved') {
      manualApprovedCount += 1;
      grossRevenueBdt += amount;
      minutesSoldTotal += Math.max(0, credited);
    } else if (ord.status === 'pending') {
      pendingOrdersCount += 1;
      pendingAmountBdt += amount;
    } else if (ord.status === 'refunded') {
      refundedOrdersCount += 1;
      refundedRevenueBdt += amount;
      const revMins = Math.max(0, Number(ord.refundedMinutes) || 0);
      minutesRefundedTotal += revMins;
    } else if (ord.status === 'rejected') {
      rejectedOrdersCount += 1;
    }
  }

  return {
    grossRevenueBdt: Math.round(grossRevenueBdt),
    refundedRevenueBdt: Math.round(refundedRevenueBdt),
    netRevenueBdt: Math.max(0, Math.round(grossRevenueBdt)),
    paidOrdersCount,
    manualApprovedCount,
    creditedOrdersCount: paidOrdersCount + manualApprovedCount,
    pendingOrdersCount,
    pendingAmountBdt: Math.round(pendingAmountBdt),
    refundedOrdersCount,
    rejectedOrdersCount,
    minutesSoldTotal: Math.round(minutesSoldTotal),
    minutesRefundedTotal: Math.round(minutesRefundedTotal),
    netMinutesSold: Math.max(0, Math.round(minutesSoldTotal)),
  };
}

/* ---------- A1: Tenant Health Warnings ---------- */

export type TenantHealthSeverity = 'critical' | 'warning' | 'info';

export interface TenantHealthWarning {
  id: string;
  tenantId: string;
  businessName: string;
  severity: TenantHealthSeverity;
  code: 'suspended' | 'zero_balance' | 'low_balance' | 'widget_missing';
  title: string;
  detail: string;
}

export function evaluateTenantHealthWarnings(
  tenants: TenantRecord[],
  lastCallByTenant: Record<string, Date>,
): TenantHealthWarning[] {
  const warnings: TenantHealthWarning[] = [];

  for (const t of tenants) {
    const balance = Math.max(0, Number(t.minutesBalance) || 0);
    const widgetLive = Boolean(t.widgetKey && (t.allowedOrigins?.length ?? 0) > 0);
    const lastCall = lastCallByTenant[t.tenantId];

    if (t.status === 'suspended') {
      warnings.push({
        id: `${t.tenantId}_suspended`,
        tenantId: t.tenantId,
        businessName: t.businessName,
        severity: 'critical',
        code: 'suspended',
        title: 'অ্যাকাউন্ট স্থগিত আছে',
        detail: t.statusReason?.trim() || 'মার্চেন্ট কল ও উইজেট বন্ধ রয়েছে',
      });
      continue;
    }

    if (balance <= 0) {
      warnings.push({
        id: `${t.tenantId}_zero`,
        tenantId: t.tenantId,
        businessName: t.businessName,
        severity: 'critical',
        code: 'zero_balance',
        title: 'ব্যালান্স ০ মিনিট',
        detail: 'নতুন AI কল চালু করতে মিনিট রিচার্জ বা সমন্বয় প্রয়োজন',
      });
    } else if (balance <= 10) {
      warnings.push({
        id: `${t.tenantId}_low`,
        tenantId: t.tenantId,
        businessName: t.businessName,
        severity: 'warning',
        code: 'low_balance',
        title: `কম ব্যালান্স (${toBanglaNumber(balance)} মিনিট)`,
        detail: 'শিগগিরই মিনিট শেষ হয়ে যেতে পারে',
      });
    }

    if (!widgetLive && !lastCall) {
      warnings.push({
        id: `${t.tenantId}_widget`,
        tenantId: t.tenantId,
        businessName: t.businessName,
        severity: 'info',
        code: 'widget_missing',
        title: 'উইজেট এখনো লাইভ নয়',
        detail: 'অনবোর্ডিং সম্পন্ন করে প্রথম টেস্ট কল করা বাকি',
      });
    }
  }

  const codeOrder: Record<TenantHealthWarning['code'], number> = {
    suspended: 0,
    zero_balance: 1,
    low_balance: 2,
    widget_missing: 3,
  };
  return warnings.sort((a, b) => codeOrder[a.code] - codeOrder[b.code]);
}

/* ---------- A3: Cross-Tenant Abuse Flags & Unanswered Aggregate ---------- */

export interface CallAbuseFlag {
  code: 'long_duration' | 'repeat_caller' | 'short_drop_burst' | 'blocked_phone';
  severity: 'high' | 'medium';
  label: string;
}

export function detectCallAbuseFlags(
  calls: TenantCallRecord[],
  tenantMap: Map<string, TenantRecord>,
): Map<string, CallAbuseFlag[]> {
  const result = new Map<string, CallAbuseFlag[]>();
  const phoneCounts = new Map<string, number>();
  const shortBurstCounts = new Map<string, number>();

  for (const call of calls) {
    const normPhone = normalizePhoneComparable(call.customerPhone);
    if (normPhone) {
      const key = `${call.tenantId}:${normPhone}`;
      phoneCounts.set(key, (phoneCounts.get(key) || 0) + 1);
      if ((call.durationSeconds || 0) > 0 && (call.durationSeconds || 0) <= 5) {
        shortBurstCounts.set(key, (shortBurstCounts.get(key) || 0) + 1);
      }
    }
  }

  for (const call of calls) {
    const key = `${call.tenantId}_${call.id}`;
    const flags: CallAbuseFlag[] = [];
    const tenant = tenantMap.get(call.tenantId);
    const maxAllowedMins = tenant?.abuseSettings?.maxCallDurationMinutes ?? 10;
    const durationSec = Math.max(0, Number(call.durationSeconds) || 0);
    const usedMins = Math.max(0, Number(call.minutesUsed) || 0);

    if (durationSec >= Math.max(900, maxAllowedMins * 60) || usedMins >= Math.max(15, maxAllowedMins)) {
      flags.push({
        code: 'long_duration',
        severity: 'high',
        label: `অস্বাভাবিক দীর্ঘ কল (${toBanglaNumber(Math.ceil(durationSec / 60) || usedMins)} মিনিট)`,
      });
    }

    const normPhone = normalizePhoneComparable(call.customerPhone);
    if (normPhone) {
      const pairKey = `${call.tenantId}:${normPhone}`;
      const repeatCount = phoneCounts.get(pairKey) || 0;
      if (repeatCount >= 4) {
        flags.push({
          code: 'repeat_caller',
          severity: 'medium',
          label: `বারবার কল (${toBanglaNumber(repeatCount)} বার)`,
        });
      }
      const shortCount = shortBurstCounts.get(pairKey) || 0;
      if (shortCount >= 3) {
        flags.push({
          code: 'short_drop_burst',
          severity: 'high',
          label: `সংক্ষিপ্ত ড্রপ বার্স্ট (${toBanglaNumber(shortCount)} বার)`,
        });
      }
      if (isPhoneBlocked(normPhone, tenant?.abuseSettings?.blockedPhones)) {
        flags.push({
          code: 'blocked_phone',
          severity: 'high',
          label: 'ব্লকড নাম্বার থেকে কল',
        });
      }
    }

    if (flags.length > 0) {
      result.set(key, flags);
    }
  }

  return result;
}

export interface CrossTenantUnansweredGroup {
  normalizedKey: string;
  question: string;
  count: number;
  tenantNames: string[];
  latestMs: number;
}

export function aggregateCrossTenantUnanswered(
  calls: TenantCallRecord[],
  tenantMap: Map<string, TenantRecord>,
): CrossTenantUnansweredGroup[] {
  const map = new Map<
    string,
    { question: string; count: number; tenantSet: Set<string>; latestMs: number }
  >();

  for (const call of calls) {
    if (!Array.isArray(call.unanswered) || call.unanswered.length === 0) continue;
    const tsMs = getCallTimestampMs(call);
    const bizName = tenantMap.get(call.tenantId)?.businessName || call.tenantId;

    for (const rawQ of call.unanswered) {
      const clean = rawQ.trim();
      if (!clean) continue;
      const key = clean.toLowerCase().replace(/\s+/g, ' ');
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        existing.tenantSet.add(bizName);
        if (tsMs > existing.latestMs) existing.latestMs = tsMs;
      } else {
        map.set(key, {
          question: clean,
          count: 1,
          tenantSet: new Set([bizName]),
          latestMs: tsMs,
        });
      }
    }
  }

  return Array.from(map.entries())
    .map(([normalizedKey, val]) => ({
      normalizedKey,
      question: val.question,
      count: val.count,
      tenantNames: Array.from(val.tenantSet),
      latestMs: val.latestMs,
    }))
    .sort((a, b) => b.count - a.count || b.latestMs - a.latestMs);
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = String(raw ?? '').replace(/\r?\n/g, ' ').trim();
  // Guard against spreadsheet CSV formula injection
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildAdminCallsCsv(
  calls: TenantCallRecord[],
  tenantMap: Map<string, TenantRecord>,
  abuseMap: Map<string, CallAbuseFlag[]>,
): string {
  const header = [
    'কল আইডি',
    'ব্যবসার নাম',
    'উৎস',
    'স্ট্যাটাস',
    'কাস্টমার ফোন',
    'তারিখ ও সময়',
    'স্থায়িত্ব',
    'ব্যবহৃত মিনিট',
    'উত্তর-না-পাওয়া সংখ্যা',
    'অপব্যবহার ফ্ল্যাগ',
    'সারাংশ',
  ].join(',');

  const rows = calls.map((call) => {
    const biz = tenantMap.get(call.tenantId)?.businessName || call.tenantId;
    const dt = parseDateValue(call.startedAt) ?? parseDateValue(call.endedAt);
    const dtIso = dt ? dt.toISOString() : '';
    const flags = abuseMap.get(`${call.tenantId}_${call.id}`) || [];
    const flagText = flags.map((f) => f.label).join(' | ');
    const unansweredLen = Array.isArray(call.unanswered)
      ? call.unanswered.filter((q) => q.trim().length > 0).length
      : 0;

    return [
      escapeCsvCell(call.id),
      escapeCsvCell(biz),
      escapeCsvCell(call.source || 'widget'),
      escapeCsvCell(call.status || 'completed'),
      escapeCsvCell(call.customerPhone || ''),
      escapeCsvCell(dtIso),
      escapeCsvCell(formatDurationDigits(call.durationSeconds)),
      escapeCsvCell(call.minutesUsed ?? 0),
      escapeCsvCell(unansweredLen),
      escapeCsvCell(flagText),
      escapeCsvCell(call.summary || ''),
    ].join(',');
  });

  return `\uFEFF${[header, ...rows].join('\n')}`;
}

/* ---------- A7: Super Admin Email Allow-list Validation ---------- */

const SIMPLE_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateSuperAdminEmailListUpdate(params: {
  currentEmails: string[];
  actorEmail?: string | null;
  action: 'add' | 'remove';
  targetEmail: string;
}): { ok: true; nextEmails: string[] } | { ok: false; error: string } {
  const normalizedCurrent = Array.from(
    new Set(
      params.currentEmails
        .map((e) => (typeof e === 'string' ? e.trim().toLowerCase() : ''))
        .filter(Boolean),
    ),
  );
  const target = params.targetEmail.trim().toLowerCase();
  const actor = (params.actorEmail || '').trim().toLowerCase();

  if (params.action === 'add') {
    if (!target || target.length > 254 || !SIMPLE_EMAIL_REGEX.test(target)) {
      return { ok: false, error: 'সঠিক ইমেইল ঠিকানা লিখুন।' };
    }
    if (normalizedCurrent.includes(target)) {
      return { ok: false, error: 'এই ইমেইলটি ইতিমধ্যে সুপার অ্যাডমিন তালিকায় আছে।' };
    }
    if (normalizedCurrent.length >= 50) {
      return { ok: false, error: 'সর্বোচ্চ ৫০ জন সুপার অ্যাডমিন যুক্ত করা যাবে।' };
    }
    return { ok: true, nextEmails: [...normalizedCurrent, target] };
  }

  // action === 'remove'
  if (!normalizedCurrent.includes(target)) {
    return { ok: false, error: 'ইমেইলটি তালিকায় পাওয়া যায়নি।' };
  }
  if (actor && target === actor) {
    return {
      ok: false,
      error: 'নিজের সক্রিয় সুপার অ্যাডমিন ইমেইল সরানো যাবে না (লকআউট প্রতিরোধ)।',
    };
  }
  if (normalizedCurrent.length <= 1) {
    return {
      ok: false,
      error: 'অন্তত একজন সুপার অ্যাডমিন তালিকায় থাকতে হবে।',
    };
  }
  return {
    ok: true,
    nextEmails: normalizedCurrent.filter((e) => e !== target),
  };
}

/* ---------- A7: Secret-Free Backup Preview Helper ---------- */

export interface BackupPreviewSummary {
  sanitizedBundle: Record<string, unknown>;
  settingsSections: string[];
  plansCount: number;
  tenantsCount: number;
  strippedSecretFields: string[];
  approxSizeKb: number;
  previewJson: string;
}

const KNOWN_SECRET_KEYS = new Set([
  'sipPassword',
  'secretValue',
  'apiKey',
  'hashedBackupCodes',
  'totpSecret',
  'privateKey',
  'fcmToken',
  'paymentSessionId',
  'secret',
  'password',
  'token',
  'webhookSecret',
  'storeKey',
  'accessToken',
  'refreshToken',
  'authToken',
  'clientSecret',
  'apiSecret',
]);

function collectStrippedKeys(input: unknown, found: Set<string>): void {
  if (!input || typeof input !== 'object') return;
  if (Array.isArray(input)) {
    for (const item of input) collectStrippedKeys(item, found);
    return;
  }
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (KNOWN_SECRET_KEYS.has(k)) {
      found.add(k);
    } else {
      collectStrippedKeys(v, found);
    }
  }
}

export function buildSecretFreeBackupPreview(rawBundle: {
  schemaVersion: number;
  exportedAt: string;
  exportedByEmail?: string;
  settings: Record<string, unknown>;
  billingPlans: Array<Record<string, unknown>>;
  tenants: Array<Record<string, unknown>>;
}): BackupPreviewSummary {
  const stripped = new Set<string>();
  collectStrippedKeys(rawBundle, stripped);

  const sanitizedBundle = sanitizeForExport(rawBundle) as Record<string, unknown>;
  const fullJson = JSON.stringify(sanitizedBundle, null, 2);
  const approxSizeKb = Math.max(1, Math.round((new TextEncoder().encode(fullJson).length / 1024) * 10) / 10);
  const previewJson =
    fullJson.length > 8000
      ? `${fullJson.slice(0, 8000)}\n\n... (আরও ${toBanglaNumber(fullJson.length - 8000)} অক্ষর ডাউনলোড ফাইলে থাকবে)`
      : fullJson;

  return {
    sanitizedBundle,
    settingsSections: Object.keys(rawBundle.settings || {}),
    plansCount: rawBundle.billingPlans.length,
    tenantsCount: rawBundle.tenants.length,
    strippedSecretFields: Array.from(stripped),
    approxSizeKb,
    previewJson,
  };
}
