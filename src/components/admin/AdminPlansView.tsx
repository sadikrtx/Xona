import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CreditCard,
  Eye,
  EyeOff,
  GripVertical,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  computePlanDedupePlan,
  computePlanPerMinuteRate,
  computeTotalPlanMinutes,
  executePlanDedupeAndCanonicalSync,
  findDuplicateMinutesPricePlan,
  formatBnBdt,
  formatBnNumber,
  formatBnPerMinuteRate,
  formatBnValidityLabel,
  generateBillingPlanId,
  getPlanBadgeLabel,
  normalizeBillingPlanDoc,
  normalizePlanType,
  sortBillingPlans,
  syncPublicPlansCatalogSnapshot,
  translateFirestoreBillingError,
} from '../../lib/billingUtils';
import { useAuth } from '../../contexts/AuthContext';
import { logAdminAudit } from '../../lib/adminOpsUtils';
import { adminDb as db } from '../../lib/firebase';
import type { BillingPlanRecord, BillingPlanType } from '../../types/xona';
import { PlanPricingCard } from '../billing/PlanPricingCard';

interface AdminPlansViewProps {
  onNavigateToPaymentSettings?: () => void;
}

interface PlanDraft {
  editingPlanId: string | null;
  name: string;
  minutes: string;
  bonusMinutes: string;
  priceBdt: string;
  validityDays: string;
  type: BillingPlanType;
  sortOrder: string;
  isPopular: boolean;
  badgeText: string;
  isActive: boolean;
}

function createEmptyDraft(nextSortOrder: number): PlanDraft {
  return {
    editingPlanId: null,
    name: '',
    minutes: '',
    bonusMinutes: '0',
    priceBdt: '',
    validityDays: '0',
    type: 'package',
    sortOrder: String(nextSortOrder),
    isPopular: false,
    badgeText: '',
    isActive: true,
  };
}

export function AdminPlansView({ onNavigateToPaymentSettings }: AdminPlansViewProps = {}) {
  const { adminUser } = useAuth();
  const [plans, setPlans] = useState<BillingPlanRecord[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [plansLoadError, setPlansLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState<PlanDraft>(() => createEmptyDraft(1));
  const [savingPlan, setSavingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planSuccess, setPlanSuccess] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeletePlan, setConfirmDeletePlan] = useState<BillingPlanRecord | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Dedupe & canonical sync state
  const [syncingCanonical, setSyncingCanonical] = useState(false);
  const [dedupeNotice, setDedupeNotice] = useState<string | null>(null);
  const [catalogFilter, setCatalogFilter] = useState<'all' | 'package' | 'topup' | 'active'>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dragPlanId, setDragPlanId] = useState<string | null>(null);
  const [dragOverPlanId, setDragOverPlanId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const autoSeededRef = useRef(false);

  // Subscribe to canonical plans/{planId} collection without orderBy so docs missing sortOrder never vanish
  useEffect(() => {
    setLoadingPlans(true);
    setPlansLoadError(null);
    const plansQuery = query(collection(db, 'plans'), limit(100));
    const unsub = onSnapshot(
      plansQuery,
      (snap) => {
        const list = sortBillingPlans(
          snap.docs.map((d) => normalizeBillingPlanDoc(d.id, d.data() as Record<string, unknown>)),
        );
        setPlans(list);
        setPlansLoadError(null);
        setLoadingPlans(false);
        if (list.length > 0 && computePlanDedupePlan(list).duplicateCount === 0) {
          void syncPublicPlansCatalogSnapshot(db, list).catch(() => undefined);
        }
      },
      (err) => {
        console.error('Admin plans listener failed:', err);
        setPlansLoadError(translateFirestoreBillingError(err, 'plans_read'));
        setLoadingPlans(false);
      },
    );
    return () => unsub();
  }, []);

  // Seed canonical 3 plans ONLY if the collection is completely empty (dedupe already completed — no auto-cleanup toast on load)
  useEffect(() => {
    if (loadingPlans || plansLoadError) return;
    if (plans.length === 0 && !autoSeededRef.current) {
      autoSeededRef.current = true;
      setSyncingCanonical(true);
      void executePlanDedupeAndCanonicalSync(db, [])
        .catch((err) => {
          console.error('Auto-seed canonical plans failed:', err);
          setPlanError(translateFirestoreBillingError(err, 'plans_write'));
        })
        .finally(() => {
          setSyncingCanonical(false);
        });
    }
  }, [loadingPlans, plansLoadError, plans.length]);

  const parsedMinutes = Math.max(0, Math.round(Number(draft.minutes) || 0));
  const parsedBonus = Math.max(0, Math.round(Number(draft.bonusMinutes) || 0));
  const parsedPrice = Math.max(0, Math.round(Number(draft.priceBdt) || 0));
  const parsedValidity = Math.max(0, Math.trunc(Number(draft.validityDays) || 0));
  const previewTotalMinutes = computeTotalPlanMinutes(parsedMinutes, parsedBonus);
  const previewPerMinRate = computePlanPerMinuteRate(parsedMinutes, parsedBonus, parsedPrice);

  const previewPlan = useMemo(
    () => ({
      planId: draft.editingPlanId || 'preview',
      name: draft.name.trim(),
      minutes: parsedMinutes,
      bonusMinutes: parsedBonus,
      priceBdt: parsedPrice,
      validityDays: parsedValidity,
      type: draft.type,
      isPopular: draft.isPopular,
      badgeText: draft.isPopular ? draft.badgeText.trim() || 'সবচেয়ে জনপ্রিয়' : null,
      isActive: draft.isActive,
    }),
    [draft, parsedMinutes, parsedBonus, parsedPrice, parsedValidity],
  );

  const nextDefaultSortOrder = useMemo(() => {
    if (plans.length === 0) return 1;
    const maxSort = plans.reduce((acc, p) => Math.max(acc, p.sortOrder || 0), 0);
    return maxSort + 1;
  }, [plans]);

  const dedupePlan = useMemo(() => computePlanDedupePlan(plans), [plans]);

  const openNewPlanDrawer = () => {
    setPlanError(null);
    setPlanSuccess(null);
    setDraft(createEmptyDraft(nextDefaultSortOrder));
    setDrawerOpen(true);
  };

  const startEditPlan = (plan: BillingPlanRecord) => {
    setPlanError(null);
    setPlanSuccess(null);
    setDraft({
      editingPlanId: plan.id,
      name: plan.name,
      minutes: String(plan.minutes),
      bonusMinutes: String(plan.bonusMinutes ?? 0),
      priceBdt: String(plan.priceBdt),
      validityDays: String(plan.validityDays ?? 0),
      type: normalizePlanType(plan.type),
      sortOrder: String(plan.sortOrder ?? 1),
      isPopular: Boolean(plan.isPopular),
      badgeText: plan.badgeText || '',
      isActive: plan.isActive,
    });
    setDrawerOpen(true);
  };

  const resetForm = () => {
    setPlanError(null);
    setDraft(createEmptyDraft(nextDefaultSortOrder));
  };

  const handleReorderDrop = async (targetPlanId: string) => {
    if (!dragPlanId || dragPlanId === targetPlanId || reordering) {
      setDragPlanId(null);
      setDragOverPlanId(null);
      return;
    }
    const ordered = [...plans];
    const fromIdx = ordered.findIndex((p) => p.id === dragPlanId);
    const toIdx = ordered.findIndex((p) => p.id === targetPlanId);
    setDragPlanId(null);
    setDragOverPlanId(null);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = ordered.splice(fromIdx, 1);
    ordered.splice(toIdx, 0, moved);

    setReordering(true);
    setPlanError(null);
    try {
      await Promise.all(
        ordered.map((plan, idx) =>
          updateDoc(doc(db, 'plans', plan.id), {
            sortOrder: idx + 1,
            updatedAt: serverTimestamp(),
          }),
        ),
      );
      if (adminUser?.uid && adminUser.email) {
        void logAdminAudit(db, {
          action: 'plan_reorder',
          category: 'plans',
          targetType: 'plans_collection',
          targetId: moved.id,
          targetLabel: moved.name,
          details: `প্যাকেজের ক্রম পরিবর্তন করা হয়েছে: ${moved.name} → অবস্থান #${formatBnNumber(toIdx + 1)}`,
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }
      setPlanSuccess('প্যাকেজের ক্রম সংরক্ষণ করা হয়েছে।');
    } catch (err) {
      setPlanError(translateFirestoreBillingError(err, 'plans_write'));
    } finally {
      setReordering(false);
    }
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loadingPlans || plansLoadError || syncingCanonical) return;
    setPlanError(null);
    setPlanSuccess(null);

    const cleanName = draft.name.trim().slice(0, 100);
    const minutes = Math.round(Number(draft.minutes));
    const bonusMinutes = Math.max(0, Math.round(Number(draft.bonusMinutes) || 0));
    const priceBdt = Math.round(Number(draft.priceBdt));
    const validityDays = Math.max(0, Math.trunc(Number(draft.validityDays) || 0));
    const sortOrder = Math.max(0, Math.trunc(Number(draft.sortOrder) || 0));
    const cleanBadge = draft.badgeText.trim().slice(0, 60);
    const finalBadge = cleanBadge || (draft.isPopular ? 'সবচেয়ে জনপ্রিয়' : null);

    if (!cleanName) {
      setPlanError('প্যাকেজের বাংলা নাম লিখুন।');
      return;
    }
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10_000_000) {
      setPlanError('সঠিক মূল মিনিট (কমপক্ষে ১) দিন।');
      return;
    }
    if (!Number.isFinite(priceBdt) || priceBdt < 1 || priceBdt > 100_000_000) {
      setPlanError('সঠিক মূল্য (৳১ বা তার বেশি) লিখুন।');
      return;
    }
    if (!Number.isFinite(bonusMinutes) || bonusMinutes < 0 || bonusMinutes > 10_000_000) {
      setPlanError('বোনাস মিনিট ০ বা তার বেশি হতে হবে।');
      return;
    }
    if (!Number.isFinite(validityDays) || validityDays < 0 || validityDays > 3650) {
      setPlanError('মেয়াদ ০ থেকে ৩,৬৫০ দিনের মধ্যে হতে হবে (০ = সীমাহীন)।');
      return;
    }

    // Unique guard: warn instead of creating duplicate minutes + price package
    const duplicate = findDuplicateMinutesPricePlan(plans, {
      minutes,
      priceBdt,
      type: draft.type,
      excludePlanId: draft.editingPlanId,
    });
    if (duplicate) {
      setPlanError(
        `একই মিনিট (${formatBnNumber(minutes)}) ও মূল্যে (${formatBnBdt(priceBdt)}) ইতোমধ্যেই "${duplicate.name}" প্যাকেজ আছে — ডুপ্লিকেট তৈরি না করে বিদ্যমান প্যাকেজটি এডিট করুন।`,
      );
      return;
    }

    setSavingPlan(true);
    try {
      if (draft.editingPlanId) {
        const previous = plans.find((p) => p.id === draft.editingPlanId);
        const ref = doc(db, 'plans', draft.editingPlanId);
        await updateDoc(ref, {
          name: cleanName,
          minutes,
          priceBdt,
          bonusMinutes,
          validityDays,
          type: draft.type,
          isPopular: draft.isPopular,
          isActive: draft.isActive,
          sortOrder,
          badgeText: finalBadge,
          updatedAt: serverTimestamp(),
        });
        if (adminUser?.uid && adminUser.email) {
          void logAdminAudit(db, {
            action: 'plan_update',
            category: 'plans',
            targetType: 'plan',
            targetId: draft.editingPlanId,
            targetLabel: cleanName,
            details: previous
              ? `প্যাকেজ হালনাগাদ: ${previous.name} (${formatBnBdt(previous.priceBdt)}, ${formatBnNumber(previous.minutes)} মিনিট) → ${cleanName} (${formatBnBdt(priceBdt)}, ${formatBnNumber(minutes)} মিনিট)`
              : `প্যাকেজ হালনাগাদ: ${cleanName} (${formatBnBdt(priceBdt)}, ${formatBnNumber(minutes)} মিনিট)`,
            actorUid: adminUser.uid,
            actorEmail: adminUser.email,
          });
        }
        setPlanSuccess(`"${cleanName}" প্যাকেজ সফলভাবে আপডেট করা হয়েছে।`);
        setDraft(createEmptyDraft(nextDefaultSortOrder));
        setDrawerOpen(false);
      } else {
        const planId = generateBillingPlanId();
        const ref = doc(db, 'plans', planId);
        await setDoc(ref, {
          planId,
          name: cleanName,
          minutes,
          priceBdt,
          bonusMinutes,
          validityDays,
          type: draft.type,
          isPopular: draft.isPopular,
          isActive: draft.isActive,
          sortOrder,
          badgeText: finalBadge,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (adminUser?.uid && adminUser.email) {
          void logAdminAudit(db, {
            action: 'plan_create',
            category: 'plans',
            targetType: 'plan',
            targetId: planId,
            targetLabel: cleanName,
            details: `নতুন প্যাকেজ তৈরি: ${cleanName} · ${formatBnBdt(priceBdt)} · ${formatBnNumber(minutes)} মিনিট`,
            actorUid: adminUser.uid,
            actorEmail: adminUser.email,
          });
        }
        setPlanSuccess(`নতুন প্যাকেজ "${cleanName}" যোগ করা হয়েছে।`);
        setDraft(createEmptyDraft(sortOrder + 1));
        setDrawerOpen(false);
      }
    } catch (err) {
      // NEVER show success toast on failed write — surface exact Bangla reason
      console.error('Failed to save plan:', err);
      setPlanSuccess(null);
      setPlanError(translateFirestoreBillingError(err, 'plans_write'));
    } finally {
      setSavingPlan(false);
    }
  };

  const handleToggleActive = async (plan: BillingPlanRecord) => {
    if (loadingPlans || plansLoadError || syncingCanonical) return;
    setTogglingId(plan.id);
    setPlanError(null);
    setPlanSuccess(null);
    try {
      const nextActive = !plan.isActive;
      await updateDoc(doc(db, 'plans', plan.id), {
        isActive: nextActive,
        updatedAt: serverTimestamp(),
      });
      if (adminUser?.uid && adminUser.email) {
        void logAdminAudit(db, {
          action: 'plan_toggle',
          category: 'plans',
          targetType: 'plan',
          targetId: plan.id,
          targetLabel: plan.name,
          details: `প্যাকেজ স্ট্যাটাস পরিবর্তন: ${plan.isActive ? 'সক্রিয়' : 'নিষ্ক্রিয়'} → ${nextActive ? 'সক্রিয়' : 'নিষ্ক্রিয়'}`,
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }
      setPlanSuccess(
        `"${plan.name}" প্যাকেজ ${nextActive ? 'সক্রিয়' : 'নিষ্ক্রিয়'} করা হয়েছে।`,
      );
    } catch (err) {
      console.error('Failed to toggle plan status:', err);
      setPlanError(translateFirestoreBillingError(err, 'plans_write'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeletePlan = async () => {
    if (!confirmDeletePlan || loadingPlans || plansLoadError) return;
    const target = confirmDeletePlan;
    setDeletingId(target.id);
    setPlanError(null);
    setPlanSuccess(null);
    try {
      await deleteDoc(doc(db, 'plans', target.id));
      if (adminUser?.uid && adminUser.email) {
        void logAdminAudit(db, {
          action: 'plan_delete',
          category: 'plans',
          targetType: 'plan',
          targetId: target.id,
          targetLabel: target.name,
          details: `প্যাকেজ মুছে ফেলা হয়েছে: ${target.name} (${formatBnBdt(target.priceBdt)}, ${formatBnNumber(target.minutes)} মিনিট)`,
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }
      if (draft.editingPlanId === target.id) {
        resetForm();
      }
      setConfirmDeletePlan(null);
      setPlanSuccess(`"${target.name}" প্যাকেজ মুছে ফেলা হয়েছে (পুরনো অর্ডারের তথ্য অক্ষুণ্ণ রয়েছে)।`);
    } catch (err) {
      console.error('Failed to delete plan:', err);
      setConfirmDeletePlan(null);
      setPlanError(translateFirestoreBillingError(err, 'plans_write'));
    } finally {
      setDeletingId(null);
    }
  };

  const handleRunCanonicalDedupe = async () => {
    if (syncingCanonical || loadingPlans || plansLoadError) return;
    setSyncingCanonical(true);
    setPlanError(null);
    setDedupeNotice(null);
    try {
      const res = await executePlanDedupeAndCanonicalSync(db, plans);
      const parts: string[] = [];
      if (res.removedCount > 0) {
        parts.push(`${formatBnNumber(res.removedCount)}টি ডুপ্লিকেট মুছে ফেলা হয়েছে`);
      }
      if (res.updatedCount > 0) {
        parts.push(`${formatBnNumber(res.updatedCount)}টি ক্যানোনিকাল প্যাকেজ হালনাগাদ হয়েছে`);
      }
      if (res.createdCount > 0) {
        parts.push(`${formatBnNumber(res.createdCount)}টি মূল প্যাকেজ তৈরি হয়েছে`);
      }
      if (adminUser?.uid && adminUser.email) {
        void logAdminAudit(db, {
          action: 'plan_canonical_sync',
          category: 'plans',
          targetType: 'plans_collection',
          targetId: 'canonical',
          targetLabel: 'প্যাকেজ ক্যাটালগ',
          details:
            parts.length > 0
              ? `ক্যানোনিকাল প্যাকেজ সিঙ্ক: ${parts.join(' · ')}`
              : 'ক্যানোনিকাল প্যাকেজ সিঙ্ক চালানো হয়েছে (সব পরিষ্কার)',
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }
      setDedupeNotice(
        parts.length > 0
          ? `সম্পন্ন: ${parts.join(' · ')}।`
          : 'সব প্যাকেজ ইতোমধ্যেই পরিষ্কার ও ক্যানোনিকাল অবস্থায় আছে।',
      );
    } catch (err) {
      console.error('Dedupe/canonical sync failed:', err);
      setPlanError(translateFirestoreBillingError(err, 'plans_write'));
    } finally {
      setSyncingCanonical(false);
    }
  };

  const activeCount = useMemo(() => plans.filter((p) => p.isActive).length, [plans]);
  const visibleCatalogPlans = useMemo(() => {
    if (catalogFilter === 'package') return plans.filter((p) => normalizePlanType(p.type) === 'package');
    if (catalogFilter === 'topup') return plans.filter((p) => normalizePlanType(p.type) === 'topup');
    if (catalogFilter === 'active') return plans.filter((p) => p.isActive);
    return plans;
  }, [plans, catalogFilter]);

  return (
    <div className="space-y-8">
      {/* Studio Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums">
            সুপার অ্যাডমিন স্টুডিও ·{' '}
            {loadingPlans
              ? 'প্যাকেজ তালিকা লোড হচ্ছে...'
              : plansLoadError
                ? 'প্যাকেজ লোড ত্রুটি'
                : `${formatBnNumber(activeCount)}/${formatBnNumber(plans.length)}টি সক্রিয় প্যাকেজ · একক উৎস (plans) মার্চেন্ট বিলিং ও ল্যান্ডিংয়ে সরাসরি সিঙ্কড`}
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            মিনিট প্যাকেজ এডিটর
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          {onNavigateToPaymentSettings && (
            <button
              type="button"
              onClick={onNavigateToPaymentSettings}
              className="xona-btn-secondary px-4 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <CreditCard className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>পেমেন্ট সংযোগ</span>
              <ArrowUpRight className="h-3.5 w-3.5 opacity-75" />
            </button>
          )}
          <button
            type="button"
            disabled={loadingPlans || Boolean(plansLoadError)}
            onClick={openNewPlanDrawer}
            className="xona-btn-primary px-4 py-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
            <span>নতুন প্যাকেজ</span>
          </button>
        </div>
      </div>

      {/* Listener Error Alert (never silent 0/0!) */}
      {plansLoadError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-4 py-3.5 flex items-start gap-3 text-sm text-[#8F2407] dark:text-[#FCA58B]"
        >
          <ShieldAlert className="h-5 w-5 shrink-0 text-[#E4572E] mt-0.5" strokeWidth={2} />
          <div className="space-y-1">
            <p className="font-bold">প্যাকেজ তালিকা লোড করা যায়নি</p>
            <p className="text-xs sm:text-sm leading-relaxed">{plansLoadError}</p>
          </div>
        </div>
      )}

      {/* Canonical Sync & Duplicate Cleanup Strip (shown whenever duplicates or missing canonical plans exist) */}
      {!loadingPlans && !plansLoadError && dedupePlan.needsSync && (
        <div className="rounded-[22px] border border-[#E9A426]/45 bg-[#E9A426]/10 dark:bg-[#E9A426]/12 p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="h-5 w-5 text-[#B87B0E] dark:text-[#E9A426] shrink-0 mt-0.5"
              strokeWidth={2}
            />
            <div className="space-y-1">
              <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {dedupePlan.duplicateCount > 0
                  ? `${formatBnNumber(dedupePlan.duplicateCount)}টি ডুপ্লিকেট প্যাকেজ শনাক্ত হয়েছে`
                  : 'মূল ৩টি মিনিট প্যাকেজ ক্যানোনিকাল সেটে সাজানো বাকি'}
              </p>
              <p className="text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                এক ক্লিকে ডুপ্লিকেট মুছে মূল সেট সাজান: স্টার্টার (১০০ মিনিট · ৳৩৯৯), গ্রোথ (৫০০ মিনিট · ৳১,৭৪৯ · জনপ্রিয়), বিজনেস (২,০০০ মিনিট · ৳৫,৯৯৯)।
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={syncingCanonical}
            onClick={() => void handleRunCanonicalDedupe()}
            className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm whitespace-nowrap shrink-0 cursor-pointer"
          >
            {syncingCanonical ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                <span>সিঙ্ক হচ্ছে...</span>
              </>
            ) : (
              <>
                <Wand2 className="h-4 w-4" strokeWidth={2} />
                <span>
                  {dedupePlan.duplicateCount > 0
                    ? `ডুপ্লিকেট মুছুন (${formatBnNumber(dedupePlan.duplicateCount)}টি) ও সিঙ্ক করুন`
                    : 'মূল ৩টি প্যাকেজ সিঙ্ক করুন'}
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {dedupeNotice && (
        <div className="rounded-2xl border border-[#2FBF71]/40 bg-[#2FBF71]/10 px-4 py-3 flex items-center justify-between gap-2.5 text-sm font-semibold text-[#177442] dark:text-[#7CE8AB]">
          <div className="flex items-center gap-2.5">
            <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} />
            <span>{dedupeNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setDedupeNotice(null)}
            aria-label="বার্তা বন্ধ করুন"
            className="rounded-full p-1 hover:bg-[#2FBF71]/15 cursor-pointer shrink-0"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2.2} />
          </button>
        </div>
      )}

      {planSuccess && !drawerOpen && (
        <div className="rounded-xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 px-4 py-2.5 inline-flex items-center justify-between gap-2 text-xs sm:text-sm font-semibold text-[#177442] dark:text-[#7CE8AB] w-full">
          <span className="inline-flex items-center gap-2">
            <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} />
            <span>{planSuccess}</span>
          </span>
          <button
            type="button"
            aria-label="বার্তা বন্ধ করুন"
            onClick={() => setPlanSuccess(null)}
            className="rounded-full p-1 hover:bg-[#2FBF71]/15 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* CATALOG FIRST (Full Width, Drag-to-Reorder) */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              প্যাকেজ তালিকা
            </h2>
            <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
              {loadingPlans
                ? '(লোড হচ্ছে...)'
                : `(${formatBnNumber(visibleCatalogPlans.length)}/${formatBnNumber(plans.length)})`}
            </span>
            {plans.length > 1 && catalogFilter === 'all' && (
              <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                · টেনে ক্রম পরিবর্তন করুন {reordering ? '(সংরক্ষণ হচ্ছে...)' : ''}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'সব' },
                { id: 'package', label: 'মূল প্যাকেজ' },
                { id: 'topup', label: 'টপ-আপ' },
                { id: 'active', label: 'সক্রিয়' },
              ] as const
            ).map((flt) => (
              <button
                key={flt.id}
                type="button"
                onClick={() => setCatalogFilter(flt.id)}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  catalogFilter === flt.id
                    ? 'bg-[#0E6B5C] text-[#FAF6F0]'
                    : 'border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#2C4E47] dark:text-[#B9CFC9] hover:border-[#E9A426]'
                }`}
              >
                {flt.label}
              </button>
            ))}
          </div>
        </div>

        {loadingPlans ? (
          <div className="xona-glass p-10 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
            <Loader2 className="h-5 w-5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
            <span>মিনিট প্যাকেজ তালিকা লোড হচ্ছে...</span>
          </div>
        ) : visibleCatalogPlans.length === 0 ? (
          <div className="xona-glass p-8 sm:p-10 text-center space-y-3">
            <Layers
              className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#E9A426]/65"
              strokeWidth={1.6}
            />
            <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {plansLoadError
                ? 'প্যাকেজ তালিকা পড়া যায়নি'
                : catalogFilter !== 'all' && plans.length > 0
                  ? 'এই ফিল্টারে কোনো প্যাকেজ নেই'
                  : 'এখনো কোনো প্যাকেজ তৈরি হয়নি'}
            </h3>
            <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto leading-relaxed">
              {plansLoadError
                ? 'ওপরের ত্রুটি বার্তা দেখে Firestore Rules আপডেট করে পেজ রিলোড করুন।'
                : catalogFilter !== 'all' && plans.length > 0
                  ? 'অন্য ফিল্টার বা "সব" নির্বাচন করে পুরো তালিকা দেখুন।'
                  : 'উপরের “নতুন প্যাকেজ” বাটনে ক্লিক করে প্রথম প্যাকেজ যোগ করুন।'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {visibleCatalogPlans.map((plan) => {
              const totalMins = computeTotalPlanMinutes(plan.minutes, plan.bonusMinutes);
              const rate = computePlanPerMinuteRate(plan.minutes, plan.bonusMinutes, plan.priceBdt);
              const isEditingThis = drawerOpen && draft.editingPlanId === plan.id;
              const badge = getPlanBadgeLabel(plan);
              const planType = normalizePlanType(plan.type);
              const canDrag = catalogFilter === 'all' && !reordering;

              return (
                <article
                  key={plan.id}
                  draggable={canDrag}
                  onDragStart={() => canDrag && setDragPlanId(plan.id)}
                  onDragOver={(e) => {
                    if (!canDrag || !dragPlanId || dragPlanId === plan.id) return;
                    e.preventDefault();
                    setDragOverPlanId(plan.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverPlanId === plan.id) setDragOverPlanId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleReorderDrop(plan.id);
                  }}
                  onDragEnd={() => {
                    setDragPlanId(null);
                    setDragOverPlanId(null);
                  }}
                  className={`p-5 sm:p-6 flex flex-col justify-between transition-all ${
                    plan.isActive ? 'xona-glass' : 'xona-glass opacity-65'
                  } ${isEditingThis ? 'ring-2 ring-[#E9A426]' : ''} ${
                    dragOverPlanId === plan.id ? 'border-[#E9A426] border-dashed scale-[1.01]' : ''
                  } ${dragPlanId === plan.id ? 'opacity-50' : ''}`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-[#4C7169] dark:text-[#B9CFC9]">
                        {canDrag && (
                          <span
                            title="টেনে ক্রম পরিবর্তন করুন"
                            className="cursor-grab active:cursor-grabbing text-[#4C7169]/75 hover:text-[#0E6B5C] dark:text-[#B9CFC9]/70"
                          >
                            <GripVertical className="h-3.5 w-3.5" />
                          </span>
                        )}
                        <span className="font-semibold tabular-nums">
                          #{formatBnNumber(plan.sortOrder)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#0E6B5C] dark:text-[#6EE7C8]">
                          {planType === 'topup' ? 'টপ-আপ' : 'প্যাকেজ'}
                        </span>
                        {badge && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-bold text-[#B87B0E] dark:text-[#E9A426] truncate">
                              {badge}
                            </span>
                          </>
                        )}
                      </div>
                      <span
                        className={`font-semibold shrink-0 ${
                          plan.isActive
                            ? 'text-[#2FBF71]'
                            : 'text-[#60827A] dark:text-[#B9CFC9]/65'
                        }`}
                      >
                        {plan.isActive ? 'সক্রিয়' : 'নিষ্ক্রিয়'}
                      </span>
                    </div>

                    <h3 className="mt-2.5 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {plan.name}
                    </h3>

                    <div className="mt-3 flex items-baseline justify-between gap-2">
                      <p className="text-2xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                        {formatBnBdt(plan.priceBdt)}
                      </p>
                      <p className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] tabular-nums">
                        {formatBnPerMinuteRate(rate)}
                      </p>
                    </div>

                    <div className="mt-3 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-1 text-xs text-[#355952] dark:text-[#B9CFC9] tabular-nums">
                      <p>
                        মূল মিনিট:{' '}
                        <strong className="text-[#06231E] dark:text-[#FAF6F0]">
                          {formatBnNumber(plan.minutes)}
                        </strong>
                        {plan.bonusMinutes > 0 && (
                          <span className="text-[#0E6B5C] dark:text-[#E9A426] font-semibold">
                            {' '}
                            + {formatBnNumber(plan.bonusMinutes)} বোনাস ={' '}
                            {formatBnNumber(totalMins)} মিনিট
                          </span>
                        )}
                      </p>
                      <p>মেয়াদ: {formatBnValidityLabel(plan.validityDays)}</p>
                    </div>
                  </div>

                  <div className="mt-5 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => startEditPlan(plan)}
                      className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 dark:hover:bg-[#FAF6F0]/8 transition-colors cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>এডিট</span>
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={loadingPlans || Boolean(plansLoadError) || togglingId === plan.id}
                        onClick={() => void handleToggleActive(plan)}
                        className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/10 dark:hover:bg-[#FAF6F0]/8 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        {togglingId === plan.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                        ) : plan.isActive ? (
                          <EyeOff className="h-3.5 w-3.5" strokeWidth={1.8} />
                        ) : (
                          <Eye className="h-3.5 w-3.5" strokeWidth={1.8} />
                        )}
                        <span>{plan.isActive ? 'বন্ধ করুন' : 'চালু করুন'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={loadingPlans || Boolean(plansLoadError)}
                        onClick={() => setConfirmDeletePlan(plan)}
                        aria-label={`${plan.name} মুছুন`}
                        className="inline-flex items-center justify-center rounded-xl p-2 text-[#4C7169] hover:text-[#E4572E] hover:bg-[#E4572E]/10 dark:text-[#B9CFC9] transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Slide-over Create / Edit Plan Drawer with Live Card Preview */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-[#06231E]/65 backdrop-blur-sm"
          onClick={() => !savingPlan && setDrawerOpen(false)}
        >
          <form
            onSubmit={handleSavePlan}
            onClick={(e) => e.stopPropagation()}
            className="h-full w-full max-w-xl bg-[#FAF6F0] dark:bg-[#0A2E27] border-l border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 shadow-2xl flex flex-col"
          >
            <div className="px-6 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2">
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {draft.editingPlanId ? 'প্যাকেজ এডিট করুন' : 'নতুন প্যাকেজ'}
                </h2>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                  {draft.editingPlanId
                    ? 'পুরনো অর্ডারে এর প্রভাব পড়বে না'
                    : 'সংরক্ষণ করলেই বিলিং ও ল্যান্ডিংয়ে দেখাবে'}
                </p>
              </div>
              <button
                type="button"
                aria-label="ড্রয়ার বন্ধ করুন"
                onClick={() => !savingPlan && setDrawerOpen(false)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto xona-scroll-clean p-6 space-y-5">
              {/* Plan Type Toggle */}
              <div>
                <span className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
                  প্যাকেজের ধরন
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, type: 'package' }))}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition-all cursor-pointer ${
                      draft.type === 'package'
                        ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                        : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>মূল প্যাকেজ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        type: 'topup',
                        isPopular: false,
                        badgeText: '',
                      }))
                    }
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition-all cursor-pointer ${
                      draft.type === 'topup'
                        ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                        : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    <Zap className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>টপ-আপ প্যাক</span>
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="plan-name"
                  className="flex items-center justify-between text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  <span>বাংলা নাম *</span>
                  {!draft.name.trim() && (
                    <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                      খালি
                    </span>
                  )}
                </label>
                <input
                  id="plan-name"
                  type="text"
                  maxLength={100}
                  value={draft.name}
                  onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                  placeholder={draft.type === 'topup' ? 'যেমন: দ্রুত টপ-আপ ৫০' : 'যেমন: গ্রোথ'}
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="plan-minutes"
                    className="flex items-center justify-between text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    <span>মূল মিনিট *</span>
                    {!draft.minutes.trim() && (
                      <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                        খালি
                      </span>
                    )}
                  </label>
                  <input
                    id="plan-minutes"
                    type="number"
                    min={1}
                    max={10000000}
                    value={draft.minutes}
                    onChange={(e) => setDraft((p) => ({ ...p, minutes: e.target.value }))}
                    placeholder="যেমন: ৫০০"
                    className="xona-input xona-digits tabular-nums text-sm placeholder:italic"
                  />
                </div>

                <div>
                  <label
                    htmlFor="plan-bonus"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    বোনাস মিনিট
                  </label>
                  <input
                    id="plan-bonus"
                    type="number"
                    min={0}
                    max={10000000}
                    value={draft.bonusMinutes}
                    onChange={(e) => setDraft((p) => ({ ...p, bonusMinutes: e.target.value }))}
                    placeholder="যেমন: ৫০"
                    className="xona-input xona-digits tabular-nums text-sm placeholder:italic"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="plan-price"
                    className="flex items-center justify-between text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    <span>মূল্য (৳) *</span>
                    {!draft.priceBdt.trim() && (
                      <span className="rounded bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#9A650B] dark:text-[#F6CB73]">
                        খালি
                      </span>
                    )}
                  </label>
                  <input
                    id="plan-price"
                    type="number"
                    min={1}
                    max={100000000}
                    value={draft.priceBdt}
                    onChange={(e) => setDraft((p) => ({ ...p, priceBdt: e.target.value }))}
                    placeholder="যেমন: ১,৭৪৯"
                    className="xona-input xona-digits tabular-nums text-sm placeholder:italic"
                  />
                </div>

                <div>
                  <label
                    htmlFor="plan-validity"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    মেয়াদ (দিন · ০ = মেয়াদ নেই)
                  </label>
                  <input
                    id="plan-validity"
                    type="number"
                    min={0}
                    max={3650}
                    value={draft.validityDays}
                    onChange={(e) => setDraft((p) => ({ ...p, validityDays: e.target.value }))}
                    placeholder="যেমন: ০"
                    className="xona-input xona-digits tabular-nums text-sm placeholder:italic"
                  />
                </div>
              </div>

              {/* Merged Popular + Badge Single Control */}
              <div className="rounded-2xl border border-[#E9A426]/28 bg-[#E9A426]/[0.06] p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-[#E9A426] shrink-0" strokeWidth={2} />
                      <span>জনপ্রিয় হাইলাইট ও ব্যাজ</span>
                    </p>
                    <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                      চালু করলে কার্ডটি সোনালি রঙে হাইলাইট হবে ও ব্যাজ দেখাবে
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.isPopular}
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        isPopular: !p.isPopular,
                        badgeText: !p.isPopular ? p.badgeText.trim() || 'সবচেয়ে জনপ্রিয়' : '',
                      }))
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                      draft.isPopular ? 'bg-[#E9A426]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                        draft.isPopular ? 'translate-x-5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                {draft.isPopular && (
                  <div>
                    <label
                      htmlFor="plan-badge"
                      className="block text-[11px] font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
                    >
                      ব্যাজ টেক্সট
                    </label>
                    <input
                      id="plan-badge"
                      type="text"
                      maxLength={60}
                      value={draft.badgeText}
                      onChange={(e) => setDraft((p) => ({ ...p, badgeText: e.target.value }))}
                      placeholder="যেমন: সবচেয়ে জনপ্রিয়"
                      className="xona-input text-xs placeholder:italic"
                    />
                  </div>
                )}
              </div>

              {/* Active Toggle */}
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    প্যাকেজ সক্রিয়
                  </p>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    চালু থাকলে বিলিং ও ল্যান্ডিংয়ে দেখাবে
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.isActive}
                  onClick={() => setDraft((p) => ({ ...p, isActive: !p.isActive }))}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer ${
                    draft.isActive ? 'bg-[#0E6B5C] dark:bg-[#2FBF71]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                      draft.isActive ? 'translate-x-5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              {/* Live Computed Rate Strip */}
              <div className="rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/[0.07] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                <span className="text-[#4C7169] dark:text-[#B9CFC9]">
                  মোট ক্রেডিট:{' '}
                  <strong className="text-[#06231E] dark:text-[#FAF6F0]">
                    {previewTotalMinutes > 0 ? `${formatBnNumber(previewTotalMinutes)} মিনিট` : '—'}
                  </strong>
                </span>
                <span className="text-[#0E6B5C] dark:text-[#E9A426] font-bold">
                  প্রতি মিনিট:{' '}
                  {previewTotalMinutes > 0 && parsedPrice > 0
                    ? formatBnPerMinuteRate(previewPerMinRate)
                    : '—'}
                </span>
              </div>

              {planError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs text-[#8F2407] dark:text-[#FCA58B]"
                >
                  {planError}
                </div>
              )}

              {/* Live Preview Card */}
              <div className="space-y-2 pt-2 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                <div className="flex items-center justify-between px-1">
                  <p className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    লাইভ প্রিভিউ
                  </p>
                  <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    {draft.isActive ? 'সক্রিয়' : 'খসড়া (লুকানো)'}
                  </span>
                </div>
                <div className={draft.isActive ? '' : 'opacity-60'}>
                  <PlanPricingCard
                    plan={previewPlan}
                    mode="preview"
                    variant={draft.type}
                  />
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={savingPlan}
                onClick={() => {
                  resetForm();
                  setDrawerOpen(false);
                }}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={savingPlan || loadingPlans || Boolean(plansLoadError) || syncingCanonical}
                className="xona-btn-primary px-6 py-2 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
              >
                {savingPlan ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : draft.editingPlanId ? (
                  <>
                    <Save className="h-4 w-4" strokeWidth={2} />
                    <span>আপডেট সংরক্ষণ করুন</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" strokeWidth={2} />
                    <span>প্যাকেজ যোগ করুন</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Plan Confirmation Sheet */}
      {confirmDeletePlan && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/75 backdrop-blur-sm p-4"
          onClick={() => !deletingId && setConfirmDeletePlan(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[22px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                প্যাকেজ মুছে ফেলবেন?
              </h3>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeletePlan(null)}
                aria-label="বন্ধ করুন"
                className="rounded-full p-1.5 text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
            <p className="text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
              <strong>“{confirmDeletePlan.name}”</strong> প্যাকেজটি ক্যাটালগ থেকে মুছে যাবে। তবে এই
              প্যাকেজে হওয়া আগের সব রিচার্জ অর্ডার ও রসিদ সম্পূর্ণ অপরিবর্তিত থাকবে।
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeletePlan(null)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => void handleDeletePlan()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E4572E] px-5 py-2 text-xs font-bold text-white hover:brightness-110 cursor-pointer disabled:opacity-60"
              >
                {deletingId ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                    <span>মুছছে...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>হ্যাঁ, মুছে ফেলুন</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
