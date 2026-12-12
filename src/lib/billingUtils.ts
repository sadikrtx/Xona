import {
  doc,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  type Firestore,
} from 'firebase/firestore';
import { parseDateValue } from './callHistoryUtils';
import { getLocalDateKey } from './campaignUtils';
import type {
  BillingAuditAction,
  BillingOrderPlanSnapshot,
  BillingOrderRecord,
  BillingOrderStatus,
  BillingPlanRecord,
  TenantCallRecord,
  TenantRecord,
} from '../types/xona';

export const DEFAULT_PAYVERIFY_BASE_URL = 'https://pay-verify.sadikulislam45974.workers.dev';
export const DEFAULT_PAYVERIFY_WEB_URL = 'https://pay-verify-bd.web.app';
export const LOW_BALANCE_THRESHOLD_MINUTES = 30;

export function formatEnNumber(value: number, fractionDigits = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(safe);
}

export function formatBdt(amount: number): string {
  return `৳${formatEnNumber(Math.round(Number.isFinite(amount) ? amount : 0))}`;
}

export function computeTotalPlanMinutes(minutes: number, bonusMinutes: number): number {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const b = Math.max(0, Math.round(Number(bonusMinutes) || 0));
  return m + b;
}

export function computePlanPerMinuteRate(
  minutes: number,
  bonusMinutes: number,
  priceBdt: number,
): number | null {
  const totalMinutes = computeTotalPlanMinutes(minutes, bonusMinutes);
  const price = Number(priceBdt);
  if (totalMinutes <= 0 || !Number.isFinite(price) || price <= 0) return null;
  return price / totalMinutes;
}

export function formatPerMinuteRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return '—';
  return `৳${rate.toFixed(2)} / মিনিট`;
}

export function formatValidityLabel(validityDays: number): string {
  const days = Math.max(0, Math.trunc(Number(validityDays) || 0));
  if (days === 0) return 'মেয়াদ সীমাহীন';
  return `${days} দিন মেয়াদ`;
}

export function generateBillingOrderId(): string {
  let num = 100000;
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    num = 100000 + (arr[0] % 900000);
  } else {
    num = 100000 + Math.floor(Math.random() * 900000);
  }
  return `XN-${String(num).padStart(6, '0')}`;
}

export function generateBillingPlanId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `pln_${Date.now().toString(36)}_${rand}`;
}

export function generateBillingAuditId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `aud_${Date.now().toString(36)}_${rand}`;
}

export function isSafeHttpsUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!host) return false;
    if (host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0') return false;
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildWhatsAppSupportUrl(phone?: string | null, messageText?: string): string | null {
  if (!phone || typeof phone !== 'string') return null;
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length < 8) return null;
  const intl = digits.startsWith('880')
    ? digits
    : digits.startsWith('01') && digits.length === 11
      ? `88${digits}`
      : digits;
  const query = messageText?.trim() ? `?text=${encodeURIComponent(messageText.trim())}` : '';
  return `https://wa.me/${intl}${query}`;
}

export function formatEnDateTime(ts?: Timestamp | string | null): string {
  if (!ts) return '—';
  const d = parseDateValue(ts);
  if (!d) return '—';
  try {
    const datePart = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(d);
    const timePart = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(d);
    return `${datePart}, ${timePart}`;
  } catch {
    return '—';
  }
}

export function formatCountdownMmSs(targetIsoOrMs?: string | number | null, nowMs = Date.now()): {
  remainingMs: number;
  label: string;
  expired: boolean;
} {
  if (!targetIsoOrMs) {
    return { remainingMs: 0, label: '00:00', expired: false };
  }
  const targetMs =
    typeof targetIsoOrMs === 'number' ? targetIsoOrMs : Date.parse(targetIsoOrMs);
  if (!Number.isFinite(targetMs)) {
    return { remainingMs: 0, label: '00:00', expired: false };
  }
  const diff = Math.max(0, targetMs - nowMs);
  const totalSec = Math.floor(diff / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return {
    remainingMs: diff,
    label: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    expired: diff <= 0,
  };
}

export function getOrderStatusMeta(status: BillingOrderStatus): {
  label: string;
  tone: 'emerald' | 'amber' | 'crimson' | 'muted';
  isCredited: boolean;
} {
  switch (status) {
    case 'paid':
      return { label: 'পরিশোধিত (PayVerify)', tone: 'emerald', isCredited: true };
    case 'manual-approved':
      return { label: 'ম্যানুয়াল অনুমোদিত', tone: 'emerald', isCredited: true };
    case 'pending':
      return { label: 'অপেক্ষমাণ', tone: 'amber', isCredited: false };
    case 'expired':
      return { label: 'মেয়াদ শেষ', tone: 'muted', isCredited: false };
    case 'failed':
      return { label: 'ব্যর্থ হয়েছে', tone: 'crimson', isCredited: false };
    case 'rejected':
      return { label: 'প্রত্যাখ্যাত (ম্যানুয়াল)', tone: 'crimson', isCredited: false };
    default:
      return { label: status, tone: 'muted', isCredited: false };
  }
}

export function getAuditActionMeta(action: BillingAuditAction): {
  label: string;
  isPositive: boolean;
} {
  switch (action) {
    case 'manual_approve':
      return { label: 'ম্যানুয়াল অর্ডার অনুমোদন', isPositive: true };
    case 'manual_reject':
      return { label: 'ম্যানুয়াল অর্ডার প্রত্যাখ্যান', isPositive: false };
    case 'manual_grant':
      return { label: 'ম্যানুয়াল মিনিট যোগ', isPositive: true };
    case 'manual_deduct':
      return { label: 'ম্যানুয়াল মিনিট কর্তন', isPositive: false };
  }
}

export function computeSoonestActiveExpiry(
  orders: BillingOrderRecord[],
  nowMs = Date.now(),
): { expiresAtMs: number; orderId: string; planName: string } | null {
  let best: { expiresAtMs: number; orderId: string; planName: string } | null = null;

  for (const ord of orders) {
    if (ord.status !== 'paid' && ord.status !== 'manual-approved') continue;
    if ((ord.creditedMinutes ?? 0) <= 0) continue;
    if (!ord.expiresAt || typeof ord.expiresAt.toMillis !== 'function') continue;
    const expMs = ord.expiresAt.toMillis();
    if (expMs <= nowMs) continue;
    if (!best || expMs < best.expiresAtMs) {
      best = {
        expiresAtMs: expMs,
        orderId: ord.orderId,
        planName: ord.planSnapshot?.name || 'মিনিট প্যাক',
      };
    }
  }
  return best;
}

export interface RealUsageMetrics {
  todayMinutes: number;
  monthMinutes: number;
  avgCallMinutes: number | null;
  estimatedCallsLeft: number | null;
  measuredCallsCount: number;
  recentCalls: {
    call: TenantCallRecord;
    minutesCharged: number;
  }[];
}

export function getCallMinutesCharged(call: TenantCallRecord): number {
  if (typeof call.minutesUsed === 'number' && Number.isFinite(call.minutesUsed) && call.minutesUsed > 0) {
    return call.minutesUsed;
  }
  const secs = Math.max(0, Math.round(call.durationSeconds || 0));
  if (secs === 0) return 0;
  return Math.max(1, Math.ceil(secs / 60));
}

export function computeRealUsageMetrics(
  calls: TenantCallRecord[],
  balanceMinutes: number,
  nowDate: Date = new Date(),
): RealUsageMetrics {
  const todayKey = getLocalDateKey(nowDate);
  const monthKey = todayKey.slice(0, 7); // YYYY-MM

  let todayMinutes = 0;
  let monthMinutes = 0;
  let totalMeasuredMinutes = 0;
  let measuredCallsCount = 0;

  const sorted = [...calls].sort((a, b) => {
    const da = parseDateValue(a.startedAt)?.getTime() ?? parseDateValue(a.endedAt)?.getTime() ?? 0;
    const db = parseDateValue(b.startedAt)?.getTime() ?? parseDateValue(b.endedAt)?.getTime() ?? 0;
    return db - da;
  });

  for (const call of sorted) {
    const mins = getCallMinutesCharged(call);
    const dt = parseDateValue(call.startedAt) ?? parseDateValue(call.endedAt);
    if (dt) {
      const key = getLocalDateKey(dt);
      if (key === todayKey) todayMinutes += mins;
      if (key.slice(0, 7) === monthKey) monthMinutes += mins;
    }

    if ((call.durationSeconds || 0) > 0 || (call.minutesUsed || 0) > 0) {
      measuredCallsCount += 1;
      totalMeasuredMinutes +=
        typeof call.minutesUsed === 'number' && call.minutesUsed > 0
          ? call.minutesUsed
          : (call.durationSeconds || 0) / 60;
    }
  }

  const avgCallMinutes =
    measuredCallsCount > 0 ? totalMeasuredMinutes / measuredCallsCount : null;
  const safeBalance = Math.max(0, Number(balanceMinutes) || 0);
  const estimatedCallsLeft =
    avgCallMinutes && avgCallMinutes > 0 && safeBalance > 0
      ? Math.floor(safeBalance / avgCallMinutes)
      : null;

  const recentCalls = sorted.slice(0, 10).map((call) => ({
    call,
    minutesCharged: getCallMinutesCharged(call),
  }));

  return {
    todayMinutes: Math.round(todayMinutes * 10) / 10,
    monthMinutes: Math.round(monthMinutes * 10) / 10,
    avgCallMinutes: avgCallMinutes !== null ? Math.round(avgCallMinutes * 10) / 10 : null,
    estimatedCallsLeft,
    measuredCallsCount,
    recentCalls,
  };
}

/* ---------- Worker Payment Endpoints (Client talks ONLY to Xona Worker) ---------- */

export type WorkerBillingSessionResult =
  | {
      ok: true;
      sessionId: string;
      paymentUrl: string;
      walletNumber: string;
      method: string;
      expiresAt: string;
    }
  | {
      ok: false;
      notConfigured: boolean;
      message: string;
    };

export async function createWorkerBillingOrderSession(
  workerUrl: string,
  tenantId: string,
  orderId: string,
): Promise<WorkerBillingSessionResult> {
  const base = (workerUrl || '').trim().replace(/\/+$/, '');
  if (!isSafeHttpsUrl(base)) {
    return {
      ok: false,
      notConfigured: true,
      message: 'Xona Worker ঠিকানা এখনও কনফিগার করা হয়নি। Super Admin-কে জানান।',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${base}/v1/billing/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId, orderId }),
      signal: controller.signal,
    });

    let body: Record<string, unknown> | null = null;
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = null;
    }

    if (res.status === 404 || res.status === 501) {
      return {
        ok: false,
        notConfigured: true,
        message: 'Worker-এ বিলিং এন্ডপয়েন্ট এখনও ডিপ্লয় বা কনফিগার করা হয়নি।',
      };
    }

    if (!res.ok || body?.ok === false) {
      const serverMsg =
        typeof body?.message === 'string' && body.message.trim()
          ? body.message.trim()
          : `পেমেন্ট সেশন তৈরি করা যায়নি (HTTP ${res.status})`;
      return {
        ok: false,
        notConfigured: res.status === 503,
        message: serverMsg,
      };
    }

    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
    const paymentUrl = typeof body?.paymentUrl === 'string' ? body.paymentUrl.trim() : '';
    const walletNumber = typeof body?.walletNumber === 'string' ? body.walletNumber.trim() : '';
    const method = typeof body?.method === 'string' ? body.method.trim() : 'মোবাইল ব্যাংকিং';
    const expiresAt = typeof body?.expiresAt === 'string' ? body.expiresAt.trim() : '';

    if (!sessionId && !walletNumber && !paymentUrl) {
      return {
        ok: false,
        notConfigured: false,
        message: 'Worker থেকে সম্পূর্ণ পেমেন্ট সেশন তথ্য পাওয়া যায়নি।',
      };
    }

    return {
      ok: true,
      sessionId,
      paymentUrl,
      walletNumber,
      method,
      expiresAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      notConfigured: false,
      message: isAbort
        ? 'পেমেন্ট সার্ভারের সাড়া পেতে বেশি সময় লাগছে। আবার চেষ্টা করুন।'
        : 'Xona Worker-এর সাথে সংযোগ করা যায়নি। ইন্টারনেট বা Worker অবস্থা যাচাই করুন।',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export type WorkerBillingPollResult =
  | {
      ok: true;
      status: 'pending' | 'paid' | 'expired' | 'failed';
      paymentRef?: string;
      message?: string;
    }
  | {
      ok: false;
      message: string;
    };

export async function pollWorkerBillingOrderStatus(
  workerUrl: string,
  orderId: string,
): Promise<WorkerBillingPollResult> {
  const base = (workerUrl || '').trim().replace(/\/+$/, '');
  if (!isSafeHttpsUrl(base)) {
    return { ok: false, message: 'Worker ঠিকানা কনফিগার করা নেই' };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(`${base}/v1/billing/order/${encodeURIComponent(orderId)}/status`, {
      method: 'GET',
      signal: controller.signal,
    });

    let body: Record<string, unknown> | null = null;
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      body = null;
    }

    if (!res.ok) {
      const msg =
        typeof body?.message === 'string' && body.message.trim()
          ? body.message.trim()
          : `স্ট্যাটাস যাচাই ব্যর্থ (HTTP ${res.status})`;
      return { ok: false, message: msg };
    }

    const rawStatus = typeof body?.status === 'string' ? body.status.trim().toLowerCase() : 'pending';
    const normalized: 'pending' | 'paid' | 'expired' | 'failed' =
      rawStatus === 'paid'
        ? 'paid'
        : rawStatus === 'expired'
          ? 'expired'
          : rawStatus === 'failed'
            ? 'failed'
            : 'pending';

    return {
      ok: true,
      status: normalized,
      paymentRef: typeof body?.paymentRef === 'string' ? body.paymentRef : undefined,
      message: typeof body?.message === 'string' ? body.message : undefined,
    };
  } catch {
    return {
      ok: false,
      message: 'পেমেন্ট স্ট্যাটাস যাচাই করতে সংযোগ সমস্যা হচ্ছে...',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

/* ---------- Firestore Order & Transactional Admin Helpers ---------- */

export async function createPendingBillingOrder(
  db: Firestore,
  params: {
    tenantId: string;
    tenantName: string;
    createdByUid: string;
    createdByEmail?: string | null;
    plan: BillingPlanRecord;
  },
): Promise<string> {
  const totalMinutes = computeTotalPlanMinutes(params.plan.minutes, params.plan.bonusMinutes);
  const snapshot: BillingOrderPlanSnapshot = {
    name: params.plan.name,
    minutes: params.plan.minutes,
    bonusMinutes: params.plan.bonusMinutes,
    priceBdt: params.plan.priceBdt,
    validityDays: params.plan.validityDays,
    totalMinutes,
  };

  for (let attempt = 0; attempt < 4; attempt++) {
    const orderId = generateBillingOrderId();
    const orderRef = doc(db, 'tenants', params.tenantId, 'billingOrders', orderId);
    const created = await runTransaction(db, async (tx) => {
      const snap = await tx.get(orderRef);
      if (snap.exists()) return false;
      tx.set(orderRef, {
        orderId,
        tenantId: params.tenantId,
        tenantName: (params.tenantName || 'ব্যবসা').slice(0, 120),
        createdByUid: params.createdByUid,
        createdByEmail: params.createdByEmail || null,
        planId: params.plan.planId,
        planSnapshot: snapshot,
        amountBdt: params.plan.priceBdt,
        status: 'pending' as BillingOrderStatus,
        createdAt: serverTimestamp(),
        paidAt: null,
        expiresAt: null,
        creditedMinutes: 0,
        paymentRef: null,
        tenantTrxNote: null,
        paymentMethod: null,
        paymentWallet: null,
        paymentSessionId: null,
        paymentSessionExpiresAt: null,
      });
      return true;
    });
    if (created) return orderId;
  }
  throw new Error('অর্ডার আইডি তৈরি করা যায়নি। আবার চেষ্টা করুন।');
}

export async function attachWorkerSessionToPendingOrder(
  db: Firestore,
  tenantId: string,
  orderId: string,
  session: {
    sessionId: string;
    walletNumber: string;
    method: string;
    expiresAt: string;
  },
): Promise<void> {
  const orderRef = doc(db, 'tenants', tenantId, 'billingOrders', orderId);
  await updateDoc(orderRef, {
    paymentSessionId: session.sessionId.slice(0, 160) || null,
    paymentWallet: session.walletNumber.slice(0, 60) || null,
    paymentMethod: session.method.slice(0, 80) || null,
    paymentSessionExpiresAt: session.expiresAt.slice(0, 60) || null,
  });
}

export async function saveTenantTrxNote(
  db: Firestore,
  tenantId: string,
  orderId: string,
  trxNote: string,
): Promise<void> {
  const cleanNote = trxNote.trim().slice(0, 160);
  if (!cleanNote) {
    throw new Error('আপনার TrxID বা রেফারেন্স নোট লিখুন।');
  }
  const orderRef = doc(db, 'tenants', tenantId, 'billingOrders', orderId);
  await updateDoc(orderRef, {
    tenantTrxNote: cleanNote,
  });
}

export async function markOrderExpiredIfPending(
  db: Firestore,
  tenantId: string,
  orderId: string,
): Promise<void> {
  const orderRef = doc(db, 'tenants', tenantId, 'billingOrders', orderId);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(orderRef);
    if (!snap.exists()) return;
    if (snap.data()?.status === 'pending') {
      tx.update(orderRef, { status: 'expired' });
    }
  });
}

export async function manualApproveOrderTx(
  db: Firestore,
  params: {
    tenantId: string;
    orderId: string;
    manualNote: string;
    actorUid: string;
    actorEmail: string;
  },
): Promise<{ balanceBefore: number; balanceAfter: number; creditedMinutes: number }> {
  const note = params.manualNote.trim().slice(0, 500);
  if (note.length < 3) {
    throw new Error('ম্যানুয়াল অনুমোদনের কারণ (কমপক্ষে ৩ অক্ষর) লিখুন।');
  }

  const orderRef = doc(db, 'tenants', params.tenantId, 'billingOrders', params.orderId);
  const tenantRef = doc(db, 'tenants', params.tenantId);
  const auditId = generateBillingAuditId();
  const auditRef = doc(db, 'billingAudit', auditId);

  return runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) {
      throw new Error('অর্ডারটি খুঁজে পাওয়া যায়নি।');
    }
    const orderData = orderSnap.data() as BillingOrderRecord;
    if (orderData.status !== 'pending') {
      throw new Error('শুধু অপেক্ষমাণ (pending) অর্ডার অনুমোদন করা যায়।');
    }

    const tenantSnap = await tx.get(tenantRef);
    if (!tenantSnap.exists()) {
      throw new Error('ব্যবসার অ্যাকাউন্ট খুঁজে পাওয়া যায়নি।');
    }
    const tenantData = tenantSnap.data() as TenantRecord;
    const balanceBefore = Math.max(0, Number(tenantData.minutesBalance) || 0);
    const creditedMinutes = Math.max(
      0,
      Number(orderData.planSnapshot?.totalMinutes) ||
        computeTotalPlanMinutes(
          orderData.planSnapshot?.minutes || 0,
          orderData.planSnapshot?.bonusMinutes || 0,
        ),
    );
    const balanceAfter = balanceBefore + creditedMinutes;
    const validityDays = Math.max(0, Math.trunc(Number(orderData.planSnapshot?.validityDays) || 0));
    const expiresAt =
      validityDays > 0
        ? Timestamp.fromMillis(Date.now() + validityDays * 86_400_000)
        : null;

    tx.update(tenantRef, { minutesBalance: balanceAfter });
    tx.update(orderRef, {
      status: 'manual-approved' as BillingOrderStatus,
      creditedMinutes,
      paidAt: serverTimestamp(),
      expiresAt,
      manualNote: note,
      reviewedByUid: params.actorUid,
      reviewedByEmail: params.actorEmail,
      reviewedAt: serverTimestamp(),
      isManual: true,
    });
    tx.set(auditRef, {
      auditId,
      tenantId: params.tenantId,
      tenantName: (tenantData.businessName || orderData.tenantName || 'ব্যবসা').slice(0, 120),
      actionType: 'manual_approve' as BillingAuditAction,
      orderId: params.orderId,
      deltaMinutes: creditedMinutes,
      balanceBefore,
      balanceAfter,
      reason: note,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      createdAt: serverTimestamp(),
    });

    return { balanceBefore, balanceAfter, creditedMinutes };
  });
}

export async function manualRejectOrderTx(
  db: Firestore,
  params: {
    tenantId: string;
    orderId: string;
    manualNote: string;
    actorUid: string;
    actorEmail: string;
  },
): Promise<void> {
  const note = params.manualNote.trim().slice(0, 500);
  if (note.length < 3) {
    throw new Error('প্রত্যাখ্যানের কারণ (কমপক্ষে ৩ অক্ষর) লিখুন।');
  }

  const orderRef = doc(db, 'tenants', params.tenantId, 'billingOrders', params.orderId);
  const tenantRef = doc(db, 'tenants', params.tenantId);
  const auditId = generateBillingAuditId();
  const auditRef = doc(db, 'billingAudit', auditId);

  await runTransaction(db, async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists()) {
      throw new Error('অর্ডারটি খুঁজে পাওয়া যায়নি।');
    }
    const orderData = orderSnap.data() as BillingOrderRecord;
    if (orderData.status !== 'pending') {
      throw new Error('শুধু অপেক্ষমাণ (pending) অর্ডার প্রত্যাখ্যান করা যায়।');
    }

    const tenantSnap = await tx.get(tenantRef);
    const tenantData = tenantSnap.exists() ? (tenantSnap.data() as TenantRecord) : null;
    const currentBalance = Math.max(0, Number(tenantData?.minutesBalance) || 0);

    tx.update(orderRef, {
      status: 'rejected' as BillingOrderStatus,
      creditedMinutes: 0,
      manualNote: note,
      reviewedByUid: params.actorUid,
      reviewedByEmail: params.actorEmail,
      reviewedAt: serverTimestamp(),
      isManual: true,
    });

    tx.set(auditRef, {
      auditId,
      tenantId: params.tenantId,
      tenantName: (tenantData?.businessName || orderData.tenantName || 'ব্যবসা').slice(0, 120),
      actionType: 'manual_reject' as BillingAuditAction,
      orderId: params.orderId,
      deltaMinutes: 0,
      balanceBefore: currentBalance,
      balanceAfter: currentBalance,
      reason: note,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      createdAt: serverTimestamp(),
    });
  });
}

export async function manualAdjustTenantMinutesTx(
  db: Firestore,
  params: {
    tenantId: string;
    mode: 'grant' | 'deduct';
    minutes: number;
    reason: string;
    actorUid: string;
    actorEmail: string;
  },
): Promise<{ balanceBefore: number; balanceAfter: number; deltaMinutes: number }> {
  const amount = Math.round(Number(params.minutes) || 0);
  if (amount <= 0 || amount > 1_000_000) {
    throw new Error('সঠিক মিনিটের সংখ্যা (১ বা তার বেশি) লিখুন।');
  }
  const cleanReason = params.reason.trim().slice(0, 500);
  if (cleanReason.length < 3) {
    throw new Error('মিনিট পরিবর্তনের কারণ (কমপক্ষে ৩ অক্ষর) লিখুন।');
  }

  const tenantRef = doc(db, 'tenants', params.tenantId);
  const auditId = generateBillingAuditId();
  const auditRef = doc(db, 'billingAudit', auditId);

  return runTransaction(db, async (tx) => {
    const tenantSnap = await tx.get(tenantRef);
    if (!tenantSnap.exists()) {
      throw new Error('ব্যবসার অ্যাকাউন্ট খুঁজে পাওয়া যায়নি।');
    }
    const tenantData = tenantSnap.data() as TenantRecord;
    const balanceBefore = Math.max(0, Number(tenantData.minutesBalance) || 0);

    if (params.mode === 'deduct' && amount > balanceBefore) {
      throw new Error(
        `বর্তমান ব্যালান্সের (${formatEnNumber(balanceBefore)} মিনিট) চেয়ে বেশি মিনিট কর্তন করা যাবে না।`,
      );
    }

    const deltaMinutes = params.mode === 'grant' ? amount : -amount;
    const balanceAfter = balanceBefore + deltaMinutes;

    tx.update(tenantRef, { minutesBalance: balanceAfter });
    tx.set(auditRef, {
      auditId,
      tenantId: params.tenantId,
      tenantName: (tenantData.businessName || 'ব্যবসা').slice(0, 120),
      actionType: (params.mode === 'grant' ? 'manual_grant' : 'manual_deduct') as BillingAuditAction,
      orderId: null,
      deltaMinutes,
      balanceBefore,
      balanceAfter,
      reason: cleanReason,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      createdAt: serverTimestamp(),
    });

    return { balanceBefore, balanceAfter, deltaMinutes };
  });
}
