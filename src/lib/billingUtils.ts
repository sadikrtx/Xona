import {
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import { parseDateValue } from './callHistoryUtils';
import { getLocalDateKey } from './campaignUtils';
import {
  toBanglaNumber,
  type BillingAuditAction,
  type BillingOrderPlanSnapshot,
  type BillingOrderRecord,
  type BillingOrderStatus,
  type BillingPlanRecord,
  type BillingPlanType,
  type PublicPlanCatalogItem,
  type TenantCallRecord,
  type TenantRecord,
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

export function formatBnNumber(value: number, fractionDigits = 0): string {
  return toBanglaNumber(formatEnNumber(value, fractionDigits));
}

export function formatBdt(amount: number): string {
  return `৳${formatEnNumber(Math.round(Number.isFinite(amount) ? amount : 0))}`;
}

export function formatBnBdt(amount: number): string {
  return `৳${formatBnNumber(Math.round(Number.isFinite(amount) ? amount : 0))}`;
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

export function formatBnPerMinuteRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) return '—';
  return `৳${toBanglaNumber(rate.toFixed(2))} / মিনিট`;
}

export function formatValidityLabel(validityDays: number): string {
  const days = Math.max(0, Math.trunc(Number(validityDays) || 0));
  if (days === 0) return 'মেয়াদ সীমাহীন';
  return `${days} দিন মেয়াদ`;
}

export function formatBnValidityLabel(validityDays: number): string {
  const days = Math.max(0, Math.trunc(Number(validityDays) || 0));
  if (days === 0) return 'মেয়াদ সীমাহীন';
  return `${formatBnNumber(days)} দিন মেয়াদ`;
}

export function formatBnDateTime(ts?: Timestamp | string | null): string {
  if (!ts) return '—';
  const d = parseDateValue(ts);
  if (!d) return '—';
  try {
    return new Intl.DateTimeFormat('bn-BD', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(d);
  } catch {
    return toBanglaNumber(formatEnDateTime(ts));
  }
}

/* ---------- Canonical Plans Normalization, Deduplication & Error Translation ---------- */

export function normalizePlanType(raw?: unknown): BillingPlanType {
  return raw === 'topup' ? 'topup' : 'package';
}

export function normalizeBillingPlanDoc(
  id: string,
  raw: Record<string, unknown>,
): BillingPlanRecord {
  const planId =
    typeof raw.planId === 'string' && raw.planId.trim().length > 0 ? raw.planId.trim() : id;
  const name =
    typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim() : 'প্যাকেজ';
  const minutes = Math.max(1, Math.round(Number(raw.minutes) || 1));
  const priceBdt = Math.max(1, Math.round(Number(raw.priceBdt) || 1));
  const bonusMinutes = Math.max(0, Math.round(Number(raw.bonusMinutes) || 0));
  const validityDays = Math.max(0, Math.trunc(Number(raw.validityDays) || 0));
  const sortOrder = Number.isFinite(Number(raw.sortOrder))
    ? Math.max(0, Math.trunc(Number(raw.sortOrder)))
    : 999;
  const badgeText =
    typeof raw.badgeText === 'string' && raw.badgeText.trim().length > 0
      ? raw.badgeText.trim()
      : null;
  const isPopular =
    typeof raw.isPopular === 'boolean'
      ? raw.isPopular
      : Boolean(badgeText && /জনপ্রিয়|popular|best/i.test(badgeText));

  return {
    id,
    planId,
    name,
    minutes,
    priceBdt,
    bonusMinutes,
    validityDays,
    type: normalizePlanType(raw.type),
    isPopular,
    isActive: raw.isActive !== false,
    sortOrder,
    badgeText,
    createdAt: (raw.createdAt as Timestamp | null | undefined) ?? null,
    updatedAt: (raw.updatedAt as Timestamp | null | undefined) ?? null,
  };
}

export function sortBillingPlans(plans: BillingPlanRecord[]): BillingPlanRecord[] {
  return [...plans].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
    if (orderDiff !== 0) return orderDiff;
    const typeA = normalizePlanType(a.type) === 'topup' ? 1 : 0;
    const typeB = normalizePlanType(b.type) === 'topup' ? 1 : 0;
    if (typeA !== typeB) return typeA - typeB;
    const minDiff = (a.minutes ?? 0) - (b.minutes ?? 0);
    if (minDiff !== 0) return minDiff;
    return (a.priceBdt ?? 0) - (b.priceBdt ?? 0);
  });
}

export function getMinutesPriceKey(
  plan: Pick<BillingPlanRecord, 'minutes' | 'priceBdt' | 'type'>,
): string {
  return `${Math.round(Number(plan.minutes) || 0)}|${Math.round(Number(plan.priceBdt) || 0)}|${normalizePlanType(plan.type)}`;
}

export function findDuplicateMinutesPricePlan(
  existingPlans: BillingPlanRecord[],
  candidate: {
    minutes: number;
    priceBdt: number;
    type?: BillingPlanType;
    excludePlanId?: string | null;
  },
): BillingPlanRecord | null {
  const targetKey = getMinutesPriceKey({
    minutes: candidate.minutes,
    priceBdt: candidate.priceBdt,
    type: candidate.type ?? 'package',
  });
  for (const plan of existingPlans) {
    if (
      candidate.excludePlanId &&
      (plan.id === candidate.excludePlanId || plan.planId === candidate.excludePlanId)
    ) {
      continue;
    }
    if (getMinutesPriceKey(plan) === targetKey) {
      return plan;
    }
  }
  return null;
}

export function dedupeActivePlansForDisplay(plans: BillingPlanRecord[]): BillingPlanRecord[] {
  const activeOnly = plans.filter((p) => p.isActive);
  const buckets = new Map<string, BillingPlanRecord[]>();
  for (const plan of activeOnly) {
    const key = getMinutesPriceKey(plan);
    const list = buckets.get(key) ?? [];
    list.push(plan);
    buckets.set(key, list);
  }

  const deduped: BillingPlanRecord[] = [];
  for (const group of buckets.values()) {
    const canonicalTier = detectCanonicalTierKey(group[0]);
    const canonicalSpec = canonicalTier
      ? CANONICAL_CORE_PLANS.find((c) => c.key === canonicalTier) ?? null
      : null;

    const ranked = [...group].sort((a, b) => {
      if (canonicalSpec) {
        const aExact = a.name.trim() === canonicalSpec.name ? 0 : 1;
        const bExact = b.name.trim() === canonicalSpec.name ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
      }
      const aPop = a.isPopular ? 0 : 1;
      const bPop = b.isPopular ? 0 : 1;
      if (aPop !== bPop) return aPop - bPop;
      const orderDiff = (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
      if (orderDiff !== 0) return orderDiff;
      return getPlanTimestampMs(a) - getPlanTimestampMs(b);
    });

    const winner = ranked[0];
    if (canonicalSpec) {
      deduped.push({
        ...winner,
        name: canonicalSpec.name,
        sortOrder: canonicalSpec.sortOrder,
        isPopular: canonicalSpec.isPopular,
        badgeText: canonicalSpec.badgeText,
        validityDays: canonicalSpec.validityDays,
      });
    } else {
      deduped.push(winner);
    }
  }

  return sortBillingPlans(deduped);
}

export function isPlanPopular(plan: Pick<BillingPlanRecord, 'isPopular' | 'badgeText'>): boolean {
  return plan.isPopular === true || Boolean(plan.badgeText?.trim());
}

export function getPlanBadgeLabel(
  plan: Pick<BillingPlanRecord, 'isPopular' | 'badgeText'>,
): string | null {
  const custom = plan.badgeText?.trim();
  if (custom) return custom;
  if (plan.isPopular === true) return 'সবচেয়ে জনপ্রিয়';
  return null;
}

export interface CanonicalCorePlanSpec {
  key: 'starter' | 'growth' | 'business';
  name: string;
  minutes: number;
  bonusMinutes: number;
  priceBdt: number;
  validityDays: number;
  type: BillingPlanType;
  isActive: boolean;
  sortOrder: number;
  isPopular: boolean;
  badgeText: string | null;
}

export const CANONICAL_CORE_PLANS: CanonicalCorePlanSpec[] = [
  {
    key: 'starter',
    name: 'স্টার্টার',
    minutes: 100,
    bonusMinutes: 0,
    priceBdt: 399,
    validityDays: 0,
    type: 'package',
    isActive: true,
    sortOrder: 1,
    isPopular: false,
    badgeText: null,
  },
  {
    key: 'growth',
    name: 'গ্রোথ',
    minutes: 500,
    bonusMinutes: 0,
    priceBdt: 1749,
    validityDays: 0,
    type: 'package',
    isActive: true,
    sortOrder: 2,
    isPopular: true,
    badgeText: 'সবচেয়ে জনপ্রিয়',
  },
  {
    key: 'business',
    name: 'বিজনেস',
    minutes: 2000,
    bonusMinutes: 0,
    priceBdt: 5999,
    validityDays: 0,
    type: 'package',
    isActive: true,
    sortOrder: 3,
    isPopular: false,
    badgeText: null,
  },
];

export function detectCanonicalTierKey(
  plan: Pick<BillingPlanRecord, 'name' | 'minutes' | 'priceBdt' | 'type'>,
): 'starter' | 'growth' | 'business' | null {
  if (normalizePlanType(plan.type) === 'topup') return null;
  const norm = (plan.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (norm.includes('starter') || norm.includes('স্টার্টার')) return 'starter';
  if (norm.includes('growth') || norm.includes('গ্রোথ')) return 'growth';
  if (norm.includes('business') || norm.includes('বিজনেস')) return 'business';
  if (plan.minutes === 100 && plan.priceBdt === 399) return 'starter';
  if (plan.minutes === 500 && plan.priceBdt === 1749) return 'growth';
  if (plan.minutes === 2000 && plan.priceBdt === 5999) return 'business';
  return null;
}

export interface PlanDedupePlan {
  toDelete: BillingPlanRecord[];
  toUpdate: { existing: BillingPlanRecord; spec: CanonicalCorePlanSpec }[];
  toCreate: CanonicalCorePlanSpec[];
  duplicateCount: number;
  needsSync: boolean;
}

function getPlanTimestampMs(plan: BillingPlanRecord): number {
  return parseDateValue(plan.createdAt)?.getTime() ?? Number.MAX_SAFE_INTEGER;
}

export function computePlanDedupePlan(existingPlans: BillingPlanRecord[]): PlanDedupePlan {
  const toDelete: BillingPlanRecord[] = [];
  const toUpdate: { existing: BillingPlanRecord; spec: CanonicalCorePlanSpec }[] = [];
  const toCreate: CanonicalCorePlanSpec[] = [];

  const tierBuckets: Record<'starter' | 'growth' | 'business', BillingPlanRecord[]> = {
    starter: [],
    growth: [],
    business: [],
  };
  const customPlans: BillingPlanRecord[] = [];

  for (const plan of existingPlans) {
    const tierKey = detectCanonicalTierKey(plan);
    if (tierKey) {
      tierBuckets[tierKey].push(plan);
    } else {
      customPlans.push(plan);
    }
  }

  for (const spec of CANONICAL_CORE_PLANS) {
    const matches = tierBuckets[spec.key];
    if (matches.length === 0) {
      toCreate.push(spec);
      continue;
    }

    const ranked = [...matches].sort((a, b) => {
      const aExact = a.name.trim() === spec.name ? 0 : 1;
      const bExact = b.name.trim() === spec.name ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aTime = getPlanTimestampMs(a);
      const bTime = getPlanTimestampMs(b);
      if (aTime !== bTime) return aTime - bTime;
      return (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
    });

    const keeper = ranked[0];
    for (let i = 1; i < ranked.length; i++) {
      toDelete.push(ranked[i]);
    }

    const needsUpdate =
      keeper.name !== spec.name ||
      keeper.minutes !== spec.minutes ||
      keeper.priceBdt !== spec.priceBdt ||
      keeper.bonusMinutes !== spec.bonusMinutes ||
      keeper.validityDays !== spec.validityDays ||
      normalizePlanType(keeper.type) !== spec.type ||
      keeper.isActive !== spec.isActive ||
      keeper.sortOrder !== spec.sortOrder ||
      Boolean(keeper.isPopular) !== spec.isPopular ||
      (keeper.badgeText || null) !== spec.badgeText;

    if (needsUpdate) {
      toUpdate.push({ existing: keeper, spec });
    }
  }

  // Dedupe any remaining custom packages strictly by minutes + price + type
  const customBuckets = new Map<string, BillingPlanRecord[]>();
  for (const plan of customPlans) {
    const sig = getMinutesPriceKey(plan);
    const list = customBuckets.get(sig) ?? [];
    list.push(plan);
    customBuckets.set(sig, list);
  }
  for (const group of customBuckets.values()) {
    if (group.length <= 1) continue;
    const ranked = [...group].sort((a, b) => {
      const aTime = getPlanTimestampMs(a);
      const bTime = getPlanTimestampMs(b);
      if (aTime !== bTime) return aTime - bTime;
      return (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
    });
    for (let i = 1; i < ranked.length; i++) {
      toDelete.push(ranked[i]);
    }
  }

  const duplicateCount = toDelete.length;
  const needsSync = duplicateCount > 0 || toUpdate.length > 0 || toCreate.length > 0;
  return { toDelete, toUpdate, toCreate, duplicateCount, needsSync };
}

export function toPublicPlanCatalogItems(plans: BillingPlanRecord[]): PublicPlanCatalogItem[] {
  return sortBillingPlans(plans.filter((p) => p.isActive))
    .slice(0, 30)
    .map((p) => ({
      planId: p.planId || p.id,
      name: p.name,
      minutes: p.minutes,
      bonusMinutes: p.bonusMinutes ?? 0,
      priceBdt: p.priceBdt,
      validityDays: p.validityDays ?? 0,
      type: normalizePlanType(p.type),
      isPopular: Boolean(p.isPopular),
      badgeText: p.badgeText ?? null,
      sortOrder: p.sortOrder ?? 0,
    }));
}

export async function syncPublicPlansCatalogSnapshot(
  db: Firestore,
  plans: BillingPlanRecord[],
): Promise<void> {
  const publicCatalog = toPublicPlanCatalogItems(plans);
  const starter = publicCatalog.find((p) => detectCanonicalTierKey(p) === 'starter');
  const growth = publicCatalog.find((p) => detectCanonicalTierKey(p) === 'growth');
  const business = publicCatalog.find((p) => detectCanonicalTierKey(p) === 'business');

  const payload: Record<string, unknown> = {
    publicCatalog,
    updatedAt: serverTimestamp(),
  };
  if (starter) payload.starterPrice = String(starter.priceBdt);
  if (growth) payload.growthPrice = String(growth.priceBdt);
  if (business) payload.businessPrice = String(business.priceBdt);

  await setDoc(doc(db, 'settings', 'plans'), payload, { merge: true });
}

export async function executePlanDedupeAndCanonicalSync(
  db: Firestore,
  existingPlans: BillingPlanRecord[],
): Promise<{
  removedCount: number;
  updatedCount: number;
  createdCount: number;
  removedNames: string[];
}> {
  const plan = computePlanDedupePlan(existingPlans);
  if (!plan.needsSync) {
    try {
      await syncPublicPlansCatalogSnapshot(db, existingPlans);
    } catch {
      // Best-effort public catalog mirror
    }
    return { removedCount: 0, updatedCount: 0, createdCount: 0, removedNames: [] };
  }

  const batch = writeBatch(db);
  const deletedIds = new Set(plan.toDelete.map((d) => d.id));
  const updatedMap = new Map<string, CanonicalCorePlanSpec>();
  const createdRecords: BillingPlanRecord[] = [];

  for (const dup of plan.toDelete) {
    batch.delete(doc(db, 'plans', dup.id));
  }
  for (const { existing, spec } of plan.toUpdate) {
    updatedMap.set(existing.id, spec);
    batch.update(doc(db, 'plans', existing.id), {
      name: spec.name,
      minutes: spec.minutes,
      bonusMinutes: spec.bonusMinutes,
      priceBdt: spec.priceBdt,
      validityDays: spec.validityDays,
      type: spec.type,
      isActive: spec.isActive,
      sortOrder: spec.sortOrder,
      isPopular: spec.isPopular,
      badgeText: spec.badgeText,
      updatedAt: serverTimestamp(),
    });
  }
  for (const spec of plan.toCreate) {
    const planId = generateBillingPlanId();
    createdRecords.push({
      id: planId,
      planId,
      name: spec.name,
      minutes: spec.minutes,
      bonusMinutes: spec.bonusMinutes,
      priceBdt: spec.priceBdt,
      validityDays: spec.validityDays,
      type: spec.type,
      isActive: spec.isActive,
      sortOrder: spec.sortOrder,
      isPopular: spec.isPopular,
      badgeText: spec.badgeText,
    });
    batch.set(doc(db, 'plans', planId), {
      planId,
      name: spec.name,
      minutes: spec.minutes,
      bonusMinutes: spec.bonusMinutes,
      priceBdt: spec.priceBdt,
      validityDays: spec.validityDays,
      type: spec.type,
      isActive: spec.isActive,
      sortOrder: spec.sortOrder,
      isPopular: spec.isPopular,
      badgeText: spec.badgeText,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  await batch.commit();

  // Best-effort mirror of active public plan summaries to settings/plans
  const nextPlans: BillingPlanRecord[] = [
    ...existingPlans
      .filter((p) => !deletedIds.has(p.id))
      .map((p) => {
        const spec = updatedMap.get(p.id);
        return spec
          ? {
              ...p,
              name: spec.name,
              minutes: spec.minutes,
              bonusMinutes: spec.bonusMinutes,
              priceBdt: spec.priceBdt,
              validityDays: spec.validityDays,
              type: spec.type,
              isActive: spec.isActive,
              sortOrder: spec.sortOrder,
              isPopular: spec.isPopular,
              badgeText: spec.badgeText,
            }
          : p;
      }),
    ...createdRecords,
  ];
  try {
    await syncPublicPlansCatalogSnapshot(db, nextPlans);
  } catch {
    // Primary plans/{planId} write already succeeded
  }

  return {
    removedCount: plan.toDelete.length,
    updatedCount: plan.toUpdate.length,
    createdCount: plan.toCreate.length,
    removedNames: plan.toDelete.map((d) => d.name),
  };
}

export function translateFirestoreBillingError(
  error: unknown,
  context: 'plans_read' | 'plans_read_public' | 'plans_write' | 'payment' | 'billing_prefs' = 'plans_write',
): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: string }).code).toLowerCase()
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  const lower = rawMessage.toLowerCase();

  if (code === 'permission-denied' || lower.includes('permission-denied') || lower.includes('insufficient permissions')) {
    if (context === 'plans_read_public') {
      return 'প্যাকেজের তালিকা পড়া যায়নি (permission-denied)। প্রোজেক্টের আপডেটেড firestore.rules ডিপ্লয় করুন যাতে সক্রিয় প্যাকেজগুলো মার্চেন্ট ও ল্যান্ডিং পেজে পড়া যায়।';
    }
    if (context === 'plans_read') {
      return 'প্যাকেজ তালিকা পড়ার অনুমতি মিলছে না (permission-denied)। আপনার প্রোজেক্টের আপডেটেড firestore.rules ডিপ্লয় করা আছে কিনা এবং আপনার ইমেইল settings/superAdmins-এ আছে কিনা যাচাই করুন।';
    }
    if (context === 'plans_write') {
      return 'প্যাকেজ সংরক্ষণ বা মুছতে অনুমতি মেলেনি (permission-denied)। আপনার সুপার অ্যাডমিন লগইন এবং আপডেটেড firestore.rules ডিপ্লয় আছে কিনা যাচাই করুন।';
    }
    if (context === 'billing_prefs') {
      return 'অটো-রিচার্জ সেটিংস সংরক্ষণের অনুমতি মেলেনি (permission-denied)। কেবল ব্যবসার মালিক এই সেটিংস বদলাতে পারবেন এবং আপডেটেড firestore.rules ডিপ্লয় থাকতে হবে।';
    }
    return 'অনুমতি মেলেনি (permission-denied)। সুপার অ্যাডমিন সেশন এবং Firestore Rules যাচাই করুন।';
  }

  if (code === 'unauthenticated' || lower.includes('unauthenticated')) {
    return 'আপনার সেশনের মেয়াদ শেষ হয়েছে — অনুগ্রহ করে পুনরায় লগইন করুন।';
  }
  if (code === 'failed-precondition' || lower.includes('failed-precondition')) {
    return 'ডাটাবেস ইনডেক্স বা পূর্বশর্ত অসম্পূর্ণ (failed-precondition)। কিছুক্ষণ পর আবার চেষ্টা করুন।';
  }
  if (code === 'unavailable' || lower.includes('unavailable') || lower.includes('offline')) {
    return 'Firestore সার্ভারে সংযোগ করা যাচ্ছে না। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।';
  }
  if (code === 'invalid-argument' || lower.includes('invalid-argument')) {
    return 'প্রদত্ত তথ্যের ফরম্যাট সঠিক নয় — প্রতিটি ঘর যাচাই করে আবার চেষ্টা করুন।';
  }
  if (code === 'not-found' || lower.includes('not-found')) {
    return 'সংশ্লিষ্ট ডকুমেন্টটি খুঁজে পাওয়া যায়নি (হয়তো আগেই মুছে ফেলা হয়েছে)।';
  }
  return rawMessage
    ? `অপারেশন সম্পন্ন করা যায়নি: ${rawMessage}`
    : 'অপারেশন সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।';
}

export async function saveTenantBillingPreferences(
  db: Firestore,
  tenantId: string,
  prefs: {
    autoRechargeEnabled: boolean;
    autoRechargeThresholdMinutes: number;
    autoRechargePlanId: string | null;
  },
): Promise<void> {
  const safeThreshold = Math.max(
    5,
    Math.min(5000, Math.round(Number(prefs.autoRechargeThresholdMinutes) || 30)),
  );
  await updateDoc(doc(db, 'tenants', tenantId), {
    billingPreferences: {
      autoRechargeEnabled: Boolean(prefs.autoRechargeEnabled),
      autoRechargeThresholdMinutes: safeThreshold,
      autoRechargePlanId: prefs.autoRechargePlanId || null,
      updatedAt: serverTimestamp(),
    },
  });
}

export interface MerchantQuickActionPlans {
  rebuyPlan: BillingPlanRecord | null;
  upgradePlan: BillingPlanRecord | null;
  topupPlan: BillingPlanRecord | null;
}

export function pickMerchantQuickActions(
  activePlans: BillingPlanRecord[],
  orders: BillingOrderRecord[],
): MerchantQuickActionPlans {
  const sorted = sortBillingPlans(activePlans.filter((p) => p.isActive));
  const mainPackages = sorted.filter((p) => normalizePlanType(p.type) !== 'topup');
  const topupPacks = sorted.filter((p) => normalizePlanType(p.type) === 'topup');

  const creditedOrder = orders.find(
    (o) => o.status === 'paid' || o.status === 'manual-approved',
  );

  let rebuyPlan: BillingPlanRecord | null = null;
  if (creditedOrder) {
    rebuyPlan =
      mainPackages.find((p) => p.planId === creditedOrder.planId) ??
      mainPackages.find(
        (p) =>
          p.name.trim().toLowerCase() ===
          (creditedOrder.planSnapshot?.name || '').trim().toLowerCase(),
      ) ??
      null;
  }
  if (!rebuyPlan && mainPackages.length > 0) {
    rebuyPlan = mainPackages[0];
  }

  let upgradePlan: BillingPlanRecord | null = null;
  if (mainPackages.length > 0) {
    const byMinutesAsc = [...mainPackages].sort(
      (a, b) =>
        computeTotalPlanMinutes(a.minutes, a.bonusMinutes) -
        computeTotalPlanMinutes(b.minutes, b.bonusMinutes),
    );
    if (rebuyPlan) {
      const rebuyTotal = computeTotalPlanMinutes(rebuyPlan.minutes, rebuyPlan.bonusMinutes);
      upgradePlan =
        byMinutesAsc.find(
          (p) =>
            p.planId !== rebuyPlan!.planId &&
            computeTotalPlanMinutes(p.minutes, p.bonusMinutes) > rebuyTotal,
        ) ?? null;
    }
    if (!upgradePlan) {
      upgradePlan =
        byMinutesAsc.find((p) => p.planId !== rebuyPlan?.planId) ?? byMinutesAsc[byMinutesAsc.length - 1] ?? null;
    }
  }

  const topupPlan =
    topupPacks.length > 0
      ? [...topupPacks].sort((a, b) => a.priceBdt - b.priceBdt)[0]
      : null;

  return { rebuyPlan, upgradePlan, topupPlan };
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
      return { label: 'পরিশোধিত (অনলাইন)', tone: 'emerald', isCredited: true };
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
    case 'refunded':
      return { label: 'রিফান্ড সম্পন্ন', tone: 'muted', isCredited: false };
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
    case 'manual_refund':
      return { label: 'অর্ডার রিফান্ড ও মিনিট সমন্বয়', isPositive: false };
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

export interface UsageLedgerEntry {
  id: string;
  kind: 'credit_order' | 'credit_trial' | 'debit_call';
  direction: 'credit' | 'debit';
  minutesDelta: number;
  title: string;
  subtitle: string;
  reference: string | null;
  timestampMs: number;
  timestampRaw: Timestamp | string | null;
  amountBdt: number | null;
}

export function buildUsageLedgerEntries(
  tenant: TenantRecord | null,
  orders: BillingOrderRecord[],
  calls: TenantCallRecord[],
  fallbackTrialMinutes = 5,
): UsageLedgerEntry[] {
  const entries: UsageLedgerEntry[] = [];
  let hasPaidOrder = false;

  for (const ord of orders) {
    if (ord.status !== 'paid' && ord.status !== 'manual-approved') continue;
    const mins =
      ord.creditedMinutes > 0
        ? ord.creditedMinutes
        : ord.planSnapshot?.totalMinutes ||
          computeTotalPlanMinutes(
            ord.planSnapshot?.minutes || 0,
            ord.planSnapshot?.bonusMinutes || 0,
          );
    if (mins <= 0) continue;
    hasPaidOrder = true;
    const tsRaw = ord.paidAt ?? ord.createdAt ?? null;
    const tsMs = parseDateValue(tsRaw)?.getTime() ?? 0;
    entries.push({
      id: `ord_${ord.orderId}`,
      kind: 'credit_order',
      direction: 'credit',
      minutesDelta: mins,
      title: `রিচার্জ: ${ord.planSnapshot?.name || 'মিনিট প্যাকেজ'}`,
      subtitle:
        ord.status === 'manual-approved'
          ? 'ম্যানুয়াল অনুমোদিত ক্রেডিট'
          : 'অনলাইন স্বয়ংক্রিয় ক্রেডিট',
      reference: ord.orderId,
      timestampMs: tsMs,
      timestampRaw: tsRaw,
      amountBdt: ord.amountBdt,
    });
  }

  let totalCallMinutesDebited = 0;
  for (const call of calls) {
    const mins = getCallMinutesCharged(call);
    if (mins > 0) totalCallMinutesDebited += mins;
  }

  const explicitTrialMins = Math.max(0, Number(tenant?.trialMinutesCredited) || 0);
  const currentBalance = Math.max(0, Number(tenant?.minutesBalance) || 0);
  const reconstructedFromBalance = !hasPaidOrder
    ? Math.max(0, Math.round((currentBalance + totalCallMinutesDebited) * 10) / 10)
    : 0;

  let inferredTrialMins = 0;
  if (explicitTrialMins > 0) {
    inferredTrialMins = explicitTrialMins;
  } else if (tenant?.trialGranted) {
    const fallbackMins = Math.max(0, Math.round(Number(fallbackTrialMinutes) || 0));
    inferredTrialMins = Math.max(fallbackMins, reconstructedFromBalance);
  } else if (tenant && tenant.plan === 'trial' && !hasPaidOrder && reconstructedFromBalance > 0) {
    inferredTrialMins = reconstructedFromBalance;
  }

  if (tenant && inferredTrialMins > 0) {
    const tsRaw = tenant.trialGrantedAt ?? tenant.createdAt ?? null;
    const tsMs = parseDateValue(tsRaw)?.getTime() ?? 0;
    entries.push({
      id: `trial_${tenant.tenantId}`,
      kind: 'credit_trial',
      direction: 'credit',
      minutesDelta: inferredTrialMins,
      title: 'ফ্রি ট্রায়াল ক্রেডিট',
      subtitle: 'নতুন অ্যাকাউন্ট ফ্রি ট্রায়াল ব্যালান্স',
      reference: 'TRIAL',
      timestampMs: tsMs,
      timestampRaw: tsRaw,
      amountBdt: 0,
    });
  }

  for (const call of calls) {
    const mins = getCallMinutesCharged(call);
    const secs = Math.max(0, Math.round(call.durationSeconds || 0));
    if (mins <= 0 && secs <= 0) continue;
    const tsRaw = call.startedAt ?? call.endedAt ?? null;
    const tsMs = parseDateValue(tsRaw)?.getTime() ?? 0;
    const label =
      call.customerName?.trim() ||
      call.customerPhone?.trim() ||
      (call.source === 'widget' ? 'ওয়েবসাইট ভিজিটর' : 'কাস্টমার কল');
    entries.push({
      id: `call_${call.id}`,
      kind: 'debit_call',
      direction: 'debit',
      minutesDelta: -mins,
      title: label,
      subtitle: `${call.direction === 'outbound' ? 'আউটবাউন্ড' : 'ইনবাউন্ড'} কল · ${formatBnNumber(secs)} সেকেন্ড`,
      reference: call.id.slice(0, 12),
      timestampMs: tsMs,
      timestampRaw: tsRaw,
      amountBdt: null,
    });
  }

  return entries.sort((a, b) => b.timestampMs - a.timestampMs);
}

function escapeInvoiceHtml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function downloadOrderInvoiceHtml(
  order: BillingOrderRecord,
  tenant: TenantRecord | null,
): void {
  const statusMeta = getOrderStatusMeta(order.status);
  const businessName = tenant?.businessName || order.tenantName || 'ব্যবসা';
  const ownerEmail = tenant?.ownerEmail || order.createdByEmail || '';
  const totalMinutes =
    order.creditedMinutes > 0
      ? order.creditedMinutes
      : order.planSnapshot?.totalMinutes || 0;
  const perMin = computePlanPerMinuteRate(
    order.planSnapshot.minutes,
    order.planSnapshot.bonusMinutes,
    order.amountBdt,
  );

  const html = `<!doctype html>
<html lang="bn">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Xona ইনভয়েস — ${escapeInvoiceHtml(order.orderId)}</title>
  <style>
    body{font-family:system-ui,-apple-system,'Noto Sans Bengali',sans-serif;background:#FAF6F0;color:#06231E;margin:0;padding:24px;}
    .card{max-width:640px;margin:0 auto;background:#fff;border:1px solid #d7e5e1;border-radius:18px;padding:28px;}
    .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0E6B5C;padding-bottom:16px;margin-bottom:20px;}
    .brand{font-size:26px;font-weight:800;letter-spacing:-0.02em;color:#06231E;}
    .brand span{color:#E9A426;}
    .sub{font-size:12px;color:#0E6B5C;font-weight:700;margin-top:4px;}
    .meta{text-align:right;}
    .oid{font-family:monospace;font-size:16px;font-weight:800;color:#0E6B5C;}
    .status{display:inline-block;margin-top:6px;padding:3px 10px;border-radius:999px;background:#e6f6ee;color:#146c3e;font-size:12px;font-weight:700;}
    table{width:100%;border-collapse:collapse;margin-top:14px;}
    td{padding:9px 4px;border-bottom:1px solid #edf2f0;font-size:14px;}
    td:last-child{text-align:right;font-weight:600;}
    .total td{border-top:2px solid #0E6B5C;border-bottom:none;font-size:17px;font-weight:800;padding-top:12px;color:#0E6B5C;}
    .foot{margin-top:20px;font-size:12px;color:#4C7169;line-height:1.6;}
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div>
        <div class="brand"><span>X</span>ona</div>
        <div class="sub">মিনিট রিচার্জ ইনভয়েস / রসিদ</div>
      </div>
      <div class="meta">
        <div class="oid">${escapeInvoiceHtml(order.orderId)}</div>
        <div class="status">${escapeInvoiceHtml(statusMeta.label)}</div>
      </div>
    </div>
    <table>
      <tr><td>প্রতিষ্ঠান</td><td>${escapeInvoiceHtml(businessName)}</td></tr>
      ${ownerEmail ? `<tr><td>ইমেইল</td><td style="font-family:monospace">${escapeInvoiceHtml(ownerEmail)}</td></tr>` : ''}
      <tr><td>অর্ডার তারিখ</td><td>${escapeInvoiceHtml(formatBnDateTime(order.createdAt))}</td></tr>
      ${order.paidAt ? `<tr><td>পরিশোধ নিশ্চিত</td><td>${escapeInvoiceHtml(formatBnDateTime(order.paidAt))}</td></tr>` : ''}
      ${order.expiresAt ? `<tr><td>প্যাকেজ মেয়াদ শেষ</td><td>${escapeInvoiceHtml(formatBnDateTime(order.expiresAt))}</td></tr>` : ''}
      <tr><td>প্যাকেজ</td><td>${escapeInvoiceHtml(order.planSnapshot.name)} (${escapeInvoiceHtml(formatBnValidityLabel(order.planSnapshot.validityDays))})</td></tr>
      <tr><td>মূল মিনিট</td><td>${escapeInvoiceHtml(formatBnNumber(order.planSnapshot.minutes))} মিনিট</td></tr>
      ${order.planSnapshot.bonusMinutes > 0 ? `<tr><td>বোনাস মিনিট</td><td>+${escapeInvoiceHtml(formatBnNumber(order.planSnapshot.bonusMinutes))} মিনিট</td></tr>` : ''}
      <tr><td>মোট ক্রেডিট মিনিট</td><td>${escapeInvoiceHtml(formatBnNumber(totalMinutes))} মিনিট (${escapeInvoiceHtml(formatBnPerMinuteRate(perMin))})</td></tr>
      ${order.paymentRef ? `<tr><td>পেমেন্ট রেফারেন্স</td><td style="font-family:monospace">${escapeInvoiceHtml(order.paymentRef)}</td></tr>` : ''}
      ${order.tenantTrxNote ? `<tr><td>TrxID নোট</td><td style="font-family:monospace">${escapeInvoiceHtml(order.tenantTrxNote)}</td></tr>` : ''}
      <tr class="total"><td>পরিশোধিত মূল্য</td><td>${escapeInvoiceHtml(formatBnBdt(order.amountBdt))}</td></tr>
    </table>
    <div class="foot">এই ইনভয়েসটি Xona বিলিং সিস্টেম থেকে স্বয়ংক্রিয়ভাবে তৈরি হয়েছে। প্রয়োজনে ব্রাউজার থেকে প্রিন্ট/PDF সংরক্ষণ করুন।</div>
  </div>
</body>
</html>`;

  const blob = new Blob([`\uFEFF${html}`], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Xona-Invoice-${order.orderId}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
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

export function saveSessionPaymentUrl(orderId: string, paymentUrl: string): void {
  if (!orderId || !isSafeHttpsUrl(paymentUrl)) return;
  try {
    const raw = window.sessionStorage.getItem('xona_billing_payment_urls');
    const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    parsed[orderId] = paymentUrl.trim();
    const keys = Object.keys(parsed);
    if (keys.length > 20) {
      delete parsed[keys[0]];
    }
    window.sessionStorage.setItem('xona_billing_payment_urls', JSON.stringify(parsed));
  } catch {
    // sessionStorage unavailable
  }
}

export function readSessionPaymentUrl(orderId: string): string {
  if (!orderId) return '';
  try {
    const raw = window.sessionStorage.getItem('xona_billing_payment_urls');
    if (!raw) return '';
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const candidate = typeof parsed?.[orderId] === 'string' ? parsed[orderId].trim() : '';
    return isSafeHttpsUrl(candidate) ? candidate : '';
  } catch {
    return '';
  }
}

export async function createWorkerBillingOrderSession(
  workerUrl: string,
  tenantId: string,
  orderId: string,
  options?: { returnUrl?: string; cancelUrl?: string },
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
    const payload: Record<string, string> = { tenantId, orderId };
    if (options?.returnUrl && options.returnUrl.startsWith('https://')) {
      payload.returnUrl = options.returnUrl;
    }
    if (options?.cancelUrl && options.cancelUrl.startsWith('https://')) {
      payload.cancelUrl = options.cancelUrl;
    }

    const res = await fetch(`${base}/v1/billing/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
      const codeLower = typeof body?.code === 'string' ? body.code.toLowerCase() : '';
      return {
        ok: false,
        notConfigured:
          res.status === 503 ||
          codeLower === 'disabled' ||
          codeLower === 'payverify_disabled' ||
          codeLower === 'not_configured' ||
          codeLower === 'missing_secrets',
        message: serverMsg,
      };
    }

    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
    const paymentUrl =
      (typeof body?.paymentUrl === 'string' && body.paymentUrl.trim()) ||
      (typeof body?.checkoutUrl === 'string' && body.checkoutUrl.trim()) ||
      (typeof body?.redirectUrl === 'string' && body.redirectUrl.trim()) ||
      '';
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

export interface WorkerPayVerifyTestResult {
  ok: boolean;
  message: string;
  detail?: string;
  timeLabel: string;
}

function formatTestTimeLabelBn(): string {
  try {
    return new Intl.DateTimeFormat('bn-BD', {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toLocaleTimeString();
  }
}

function mapWorkerPayVerifyErrorBn(params: {
  status: number;
  code: string;
  serverMsg: string;
  missingSecrets: string[];
}): string {
  const code = params.code.toLowerCase();
  const msg = params.serverMsg.trim();
  const msgLower = msg.toLowerCase();

  if (params.missingSecrets.length > 0) {
    return `Worker সিক্রেট সেট করা নেই: ${params.missingSecrets.join(', ')}`;
  }
  if (code === 'disabled' || code === 'payverify_disabled') {
    return 'PayVerify বন্ধ আছে — আগে চালু করে সংরক্ষণ করুন';
  }
  if (
    code === 'invalid_key' ||
    code === 'unauthorized_key' ||
    code === 'invalid_store_key' ||
    (msgLower.includes('key') && (msgLower.includes('invalid') || msgLower.includes('wrong') || msgLower.includes('unauth')))
  ) {
    return 'PayVerify Store Key ভুল বা অনুমোদিত নয়';
  }
  if (
    code === 'store_not_found' ||
    code === 'invalid_store' ||
    msgLower.includes('store not found') ||
    msgLower.includes('store_not_found')
  ) {
    return 'PayVerify Store পাওয়া যায়নি (Store ID বা Base URL যাচাই করুন)';
  }
  if (code === 'admin_auth_required' || code === 'forbidden_admin') {
    return 'সুপার অ্যাডমিন টোকেন যাচাই হয়নি — পুনরায় লগইন করে আবার চেষ্টা করুন';
  }
  if (params.status === 401 || params.status === 403) {
    return msg || 'PayVerify Key ভুল বা অনুমতি প্রত্যাখ্যাত হয়েছে';
  }
  if (params.status === 503 || code === 'not_configured' || code === 'missing_secrets') {
    return msg || 'Worker-এ PayVerify সিক্রেট কনফিগার করা নেই';
  }
  return msg || `সংযোগ পরীক্ষা ব্যর্থ (HTTP ${params.status})`;
}

/**
 * Honest server-side PayVerify gateway connectivity check via Xona Worker.
 * Never exposes Store Key or Webhook Secret to the browser and never fakes success.
 */
export async function testWorkerPayVerifyConnection(params: {
  workerUrl: string;
  environment: 'test' | 'production';
  payVerifyEnabled: boolean;
  payBaseUrl: string;
  payWebUrl: string;
  storeId: string;
  storeKeyPresent: boolean;
  webhookSecretPresent: boolean;
  idToken: string;
  isTestEnv: boolean;
  isProdWorkerUrl: boolean;
}): Promise<WorkerPayVerifyTestResult> {
  const timeLabel = formatTestTimeLabelBn();

  // 1. Validate empty fields explicitly before network calls
  const missingFields: string[] = [];
  if (!params.payBaseUrl.trim()) missingFields.push('PayVerify API Base URL');
  if (!params.payWebUrl.trim()) missingFields.push('PayVerify Web URL');
  if (!params.storeId.trim()) missingFields.push('Store ID');
  if (!params.storeKeyPresent) missingFields.push('Store Key');
  if (!params.webhookSecretPresent) missingFields.push('Webhook Secret');

  if (missingFields.length > 0) {
    return {
      ok: false,
      timeLabel,
      message: `খালি ফিল্ড পূরণ ও সংরক্ষণ করুন: ${missingFields.join(', ')}`,
    };
  }

  if (!params.payVerifyEnabled) {
    return {
      ok: false,
      timeLabel,
      message: 'PayVerify বন্ধ আছে — উপরের “PayVerify পেমেন্ট চালু রাখুন” টগল চালু করে সংরক্ষণ করুন',
    };
  }

  const base = (params.workerUrl || '').trim().replace(/\/+$/, '');
  if (!isSafeHttpsUrl(base)) {
    return {
      ok: false,
      timeLabel,
      message: 'Worker URL ভুল বা কনফিগার করা নেই — কানেকশন সেকশন থেকে Brain Worker URL সেট করুন',
    };
  }

  if (params.isTestEnv && params.isProdWorkerUrl) {
    return {
      ok: false,
      timeLabel,
      message: 'TEST পরিবেশে প্রোডাকশন Worker URL অনুমোদিত নয় — আলাদা TEST Worker URL দিন',
    };
  }

  if (!params.idToken.trim()) {
    return {
      ok: false,
      timeLabel,
      message: 'সুপার অ্যাডমিন সেশন যাচাই করা যায়নি — পুনরায় লগইন করুন',
    };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${base}/v1/billing/test`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        environment: params.environment,
        payBaseUrl: params.payBaseUrl.trim(),
        payWebUrl: params.payWebUrl.trim(),
        storeId: params.storeId.trim(),
      }),
      signal: controller.signal,
    });

    const rawText = await res.text();
    let body: Record<string, unknown> | null = null;
    try {
      body = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      body = null;
    }

    if (res.ok && body?.ok === true) {
      const storeLabel =
        typeof body.storeName === 'string' && body.storeName.trim()
          ? `স্টোর: ${body.storeName.trim()}`
          : '';
      const serverMsg =
        typeof body.message === 'string' && body.message.trim() ? body.message.trim() : '';
      return {
        ok: true,
        timeLabel,
        message: 'সংযোগ পরীক্ষা সফল',
        detail: [storeLabel, serverMsg].filter(Boolean).join(' · ') || undefined,
      };
    }

    // If /v1/billing/test route is not deployed yet on Worker, try GET /v1/billing/health,
    // and fall back to /health strictly for diagnostic clarity (NEVER report success).
    if (res.status === 404 || res.status === 501) {
      const billingHealthRes = await fetch(`${base}/v1/billing/health`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${params.idToken}` },
        signal: controller.signal,
      }).catch(() => null);

      if (billingHealthRes) {
        const bhText = await billingHealthRes.text().catch(() => '');
        let bhBody: Record<string, unknown> | null = null;
        try {
          bhBody = bhText ? (JSON.parse(bhText) as Record<string, unknown>) : null;
        } catch {
          bhBody = null;
        }
        if (billingHealthRes.ok && bhBody?.ok === true && bhBody?.payVerifyVerified === true) {
          return {
            ok: true,
            timeLabel,
            message: 'সংযোগ পরীক্ষা সফল',
            detail:
              typeof bhBody.message === 'string' && bhBody.message.trim()
                ? bhBody.message.trim()
                : undefined,
          };
        }
        if (billingHealthRes.status !== 404 && billingHealthRes.status !== 501) {
          const code = typeof bhBody?.code === 'string' ? bhBody.code : '';
          const serverMsg = typeof bhBody?.message === 'string' ? bhBody.message : '';
          const missingSecrets = Array.isArray(bhBody?.missingSecrets)
            ? bhBody.missingSecrets.filter((s): s is string => typeof s === 'string' && s.length > 0)
            : [];
          return {
            ok: false,
            timeLabel,
            message: mapWorkerPayVerifyErrorBn({
              status: billingHealthRes.status,
              code,
              serverMsg,
              missingSecrets,
            }),
            detail: `HTTP ${billingHealthRes.status}`,
          };
        }
      }

      const healthRes = await fetch(`${base}/health`, {
        method: 'GET',
        signal: controller.signal,
      }).catch(() => null);
      if (healthRes && healthRes.ok) {
        return {
          ok: false,
          timeLabel,
          message:
            'Worker সচল আছে, তবে PayVerify সংযোগ টেস্ট রুট (/v1/billing/test) এখনো Worker-এ ডিপ্লয় হয়নি',
          detail: 'HTTP 404 (/v1/billing/test)',
        };
      }
      return {
        ok: false,
        timeLabel,
        message: 'Worker URL ভুল বা Worker সার্ভার সাড়া দিচ্ছে না',
        detail: `HTTP ${res.status}`,
      };
    }

    const code = typeof body?.code === 'string' ? body.code : '';
    const serverMsg = typeof body?.message === 'string' ? body.message : '';
    const missingSecrets = Array.isArray(body?.missingSecrets)
      ? body.missingSecrets.filter((s): s is string => typeof s === 'string' && s.length > 0)
      : [];

    return {
      ok: false,
      timeLabel,
      message: mapWorkerPayVerifyErrorBn({
        status: res.status,
        code,
        serverMsg,
        missingSecrets,
      }),
      detail: `HTTP ${res.status}${code ? ` (${code})` : ''}`,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      timeLabel,
      message: isAbort
        ? 'Worker-এর সাড়া পেতে বেশি সময় লাগছে (টাইমআউট)'
        : 'Worker URL ভুল বা নেটওয়ার্ক সংযোগ ব্যর্থ হয়েছে',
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
    if (orderData.status !== 'pending' || Number(orderData.creditedMinutes) > 0) {
      throw new Error('এই অর্ডারটি ইতিমধ্যেই প্রক্রিয়াকৃত বা ক্রেডিট করা হয়েছে — পুনরায় ক্রেডিট করা যাবে না।');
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

export async function manualRefundOrderTx(
  db: Firestore,
  params: {
    tenantId: string;
    orderId: string;
    deductMinutes: boolean;
    reason: string;
    actorUid: string;
    actorEmail: string;
  },
): Promise<{
  balanceBefore: number;
  balanceAfter: number;
  deductedMinutes: number;
}> {
  const note = params.reason.trim().slice(0, 500);
  if (note.length < 3) {
    throw new Error('রিফান্ডের কারণ (কমপক্ষে ৩ অক্ষর) লিখুন।');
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
    if (orderData.status !== 'paid' && orderData.status !== 'manual-approved') {
      throw new Error('শুধু পরিশোধিত বা অনুমোদিত অর্ডার রিফান্ড করা যায়।');
    }

    const tenantSnap = await tx.get(tenantRef);
    if (!tenantSnap.exists()) {
      throw new Error('ব্যবসার অ্যাকাউন্ট খুঁজে পাওয়া যায়নি।');
    }
    const tenantData = tenantSnap.data() as TenantRecord;
    const balanceBefore = Math.max(0, Number(tenantData.minutesBalance) || 0);
    const orderCredited = Math.max(
      0,
      Number(orderData.creditedMinutes) ||
        Number(orderData.planSnapshot?.totalMinutes) ||
        0,
    );
    const deductedMinutes = params.deductMinutes ? Math.min(balanceBefore, orderCredited) : 0;
    const balanceAfter = Math.max(0, balanceBefore - deductedMinutes);

    if (deductedMinutes > 0) {
      tx.update(tenantRef, { minutesBalance: balanceAfter });
    }

    tx.update(orderRef, {
      status: 'refunded' as BillingOrderStatus,
      refundedAt: serverTimestamp(),
      refundedMinutes: deductedMinutes,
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
      actionType: 'manual_refund' as BillingAuditAction,
      orderId: params.orderId,
      deltaMinutes: -deductedMinutes,
      balanceBefore,
      balanceAfter,
      reason: note,
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      createdAt: serverTimestamp(),
    });

    return { balanceBefore, balanceAfter, deductedMinutes };
  });
}

const LEGACY_SITE_PAYVERIFY_KEYS = [
  'storeId',
  'storeKey',
  'webhookSecret',
  'payVerifyStoreId',
  'payVerifyStoreKey',
  'payVerifyWebhookSecret',
  'payVerifyEnabled',
  'payBaseUrl',
  'payWebUrl',
  'apiBaseUrl',
  'webUrl',
  'enabled',
] as const;

const LEGACY_PAYMENT_SECRET_KEYS = [
  'storeId',
  'storeKey',
  'webhookSecret',
  'payVerifyStoreId',
  'payVerifyStoreKey',
  'payVerifyWebhookSecret',
  'updatedByEmail',
  'apiBaseUrl',
  'webUrl',
  'enabled',
] as const;

const PRIVATE_PAYVERIFY_KEYS = [
  'enabled',
  'apiBaseUrl',
  'webUrl',
  'storeId',
  'storeKey',
  'webhookSecret',
  'updatedAt',
] as const;

function pickFirstNonEmptyStr(...values: unknown[]): string {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

/**
 * Automatically migrates legacy PayVerify config/secrets from settings/paymentSecrets,
 * settings/payment, and settings/site into the single Super-Admin-only doc
 * `settings/privatePayverify` { enabled, apiBaseUrl, webUrl, storeId, storeKey, webhookSecret, updatedAt },
 * then removes any secret fields from settings/site, settings/payment, and settings/paymentSecrets.
 */
export async function migrateLegacyPayVerifySettings(
  db: Firestore,
  options: {
    appEnv: 'test' | 'production';
    defaultBaseUrl?: string;
    defaultWebUrl?: string;
  },
): Promise<{ migrated: boolean; cleanedLegacyDocs: boolean }> {
  const privateRef = doc(db, 'settings', 'privatePayverify');
  const legacySecretsRef = doc(db, 'settings', 'paymentSecrets');
  const paymentRef = doc(db, 'settings', 'payment');
  const siteRef = doc(db, 'settings', 'site');

  const [privSnap, secSnap, paySnap, siteSnap] = await Promise.all([
    getDoc(privateRef),
    getDoc(legacySecretsRef).catch(() => null),
    getDoc(paymentRef).catch(() => null),
    getDoc(siteRef).catch(() => null),
  ]);

  const privData = privSnap.exists() ? (privSnap.data() as Record<string, unknown>) : {};
  const secData = secSnap && secSnap.exists() ? (secSnap.data() as Record<string, unknown>) : {};
  const payData = paySnap && paySnap.exists() ? (paySnap.data() as Record<string, unknown>) : {};
  const siteData = siteSnap && siteSnap.exists() ? (siteSnap.data() as Record<string, unknown>) : {};

  const siteHasLegacy = LEGACY_SITE_PAYVERIFY_KEYS.some((k) => k in siteData);
  const payHasLegacySecrets = LEGACY_PAYMENT_SECRET_KEYS.some((k) => k in payData);
  const secExists = Boolean(secSnap && secSnap.exists());

  const defaultBase = (options.defaultBaseUrl || '').trim().replace(/\/+$/, '').slice(0, 300);
  const defaultWeb = (options.defaultWebUrl || '').trim().replace(/\/+$/, '').slice(0, 300);

  const rawEnabled =
    typeof privData.enabled === 'boolean'
      ? privData.enabled
      : typeof payData.payVerifyEnabled === 'boolean'
        ? payData.payVerifyEnabled
        : typeof siteData.payVerifyEnabled === 'boolean'
          ? siteData.payVerifyEnabled
          : typeof siteData.enabled === 'boolean'
            ? siteData.enabled
            : false;

  const apiBaseUrl = (
    pickFirstNonEmptyStr(
      privData.apiBaseUrl,
      payData.payBaseUrl,
      payData.apiBaseUrl,
      siteData.payBaseUrl,
      siteData.apiBaseUrl,
    ) || defaultBase
  )
    .replace(/\/+$/, '')
    .slice(0, 300);

  const webUrl = (
    pickFirstNonEmptyStr(
      privData.webUrl,
      payData.payWebUrl,
      payData.webUrl,
      siteData.payWebUrl,
      siteData.webUrl,
    ) || defaultWeb
  )
    .replace(/\/+$/, '')
    .slice(0, 300);

  const storeId = pickFirstNonEmptyStr(
    privData.storeId,
    secData.storeId,
    payData.storeId,
    siteData.storeId,
    siteData.payVerifyStoreId,
  ).slice(0, 120);

  const storeKey = pickFirstNonEmptyStr(
    privData.storeKey,
    secData.storeKey,
    payData.storeKey,
    siteData.storeKey,
    siteData.payVerifyStoreKey,
  ).slice(0, 300);

  const webhookSecret = pickFirstNonEmptyStr(
    privData.webhookSecret,
    secData.webhookSecret,
    payData.webhookSecret,
    siteData.webhookSecret,
    siteData.payVerifyWebhookSecret,
  ).slice(0, 300);

  const safeEnabled = Boolean(rawEnabled && apiBaseUrl.length >= 8 && webUrl.length >= 8);

  const hasAnyLegacySource =
    secExists || Boolean(paySnap && paySnap.exists()) || siteHasLegacy;

  const privKeys = Object.keys(privData);
  const privSchemaExact =
    privSnap.exists() &&
    PRIVATE_PAYVERIFY_KEYS.every((k) => k in privData) &&
    privKeys.every((k) => (PRIVATE_PAYVERIFY_KEYS as readonly string[]).includes(k));

  const privNeedsUpdate =
    (!privSnap.exists() && hasAnyLegacySource) ||
    (privSnap.exists() &&
      (!privSchemaExact ||
        privData.enabled !== safeEnabled ||
        (privData.apiBaseUrl ?? '') !== apiBaseUrl ||
        (privData.webUrl ?? '') !== webUrl ||
        (privData.storeId ?? '') !== storeId ||
        (privData.storeKey ?? '') !== storeKey ||
        (privData.webhookSecret ?? '') !== webhookSecret));

  let migrated = false;
  if (privNeedsUpdate) {
    await setDoc(privateRef, {
      enabled: safeEnabled,
      apiBaseUrl,
      webUrl,
      storeId,
      storeKey,
      webhookSecret,
      updatedAt: serverTimestamp(),
    });
    migrated = true;
  }

  let cleanedLegacyDocs = false;

  // Sync non-secret merchant status doc settings/payment & strip any stray secret keys
  const paymentOutOfSync =
    (privSnap.exists() || migrated) &&
    Boolean(paySnap && paySnap.exists()) &&
    (payData.payVerifyEnabled !== safeEnabled ||
      (payData.payBaseUrl ?? '') !== apiBaseUrl ||
      (payData.payWebUrl ?? '') !== webUrl);

  if (payHasLegacySecrets || paymentOutOfSync) {
    const cleanPaymentPayload: Record<string, unknown> = {
      payVerifyEnabled: safeEnabled,
      payBaseUrl: apiBaseUrl,
      payWebUrl: webUrl,
      environment: options.appEnv,
      updatedAt: serverTimestamp(),
    };
    if (typeof payData.supportWhatsApp === 'string' && payData.supportWhatsApp.trim()) {
      cleanPaymentPayload.supportWhatsApp = payData.supportWhatsApp.trim().slice(0, 30);
    }
    await setDoc(paymentRef, cleanPaymentPayload);
    cleanedLegacyDocs = true;
  }

  // Strip any secret/PayVerify fields from settings/site cleanly
  if (siteHasLegacy) {
    const sitePatch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    for (const key of LEGACY_SITE_PAYVERIFY_KEYS) {
      if (key in siteData) {
        sitePatch[key] = deleteField();
      }
    }
    await updateDoc(siteRef, sitePatch);
    cleanedLegacyDocs = true;
  }

  // Delete legacy settings/paymentSecrets doc only after settings/privatePayverify is written
  if (secExists) {
    await deleteDoc(legacySecretsRef);
    cleanedLegacyDocs = true;
  }

  return { migrated, cleanedLegacyDocs };
}

