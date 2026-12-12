import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Loader2,
  MessageCircle,
  Pencil,
  Plus,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  computePlanPerMinuteRate,
  computeTotalPlanMinutes,
  DEFAULT_PAYVERIFY_BASE_URL,
  DEFAULT_PAYVERIFY_WEB_URL,
  formatBdt,
  formatEnNumber,
  formatPerMinuteRate,
  formatValidityLabel,
  generateBillingPlanId,
  isSafeHttpsUrl,
} from '../../lib/billingUtils';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { BillingPlanRecord, PaymentSettings } from '../../types/xona';

interface PlanDraft {
  editingPlanId: string | null;
  name: string;
  minutes: string;
  bonusMinutes: string;
  priceBdt: string;
  validityDays: string;
  sortOrder: string;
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
    sortOrder: String(nextSortOrder),
    badgeText: '',
    isActive: true,
  };
}

export function AdminPlansView() {
  const { workerUrl } = useSiteSettings();

  const [plans, setPlans] = useState<BillingPlanRecord[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);

  const [draft, setDraft] = useState<PlanDraft>(() => createEmptyDraft(1));
  const [savingPlan, setSavingPlan] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planSuccess, setPlanSuccess] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeletePlan, setConfirmDeletePlan] = useState<BillingPlanRecord | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Payment settings state (settings/payment)
  const [paymentLoaded, setPaymentLoaded] = useState(false);
  const [payVerifyEnabled, setPayVerifyEnabled] = useState(false);
  const [payBaseUrl, setPayBaseUrl] = useState(DEFAULT_PAYVERIFY_BASE_URL);
  const [payWebUrl, setPayWebUrl] = useState(DEFAULT_PAYVERIFY_WEB_URL);
  const [supportWhatsApp, setSupportWhatsApp] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSavedNotice, setPaymentSavedNotice] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Subscribe to plans/{planId}
  useEffect(() => {
    setLoadingPlans(true);
    const plansQuery = query(
      collection(db, 'plans'),
      orderBy('sortOrder', 'asc'),
      limit(50),
    );
    const unsub = onSnapshot(
      plansQuery,
      (snap) => {
        const list: BillingPlanRecord[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<BillingPlanRecord, 'id'>),
        }));
        setPlans(list);
        setLoadingPlans(false);
      },
      (err) => {
        setLoadingPlans(false);
        handleFirestoreError(err, OperationType.LIST, 'plans');
      },
    );
    return () => unsub();
  }, []);

  // Subscribe to settings/payment
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'payment'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<PaymentSettings>;
          setPayVerifyEnabled(data.payVerifyEnabled === true);
          setPayBaseUrl(
            typeof data.payBaseUrl === 'string' && data.payBaseUrl.trim()
              ? data.payBaseUrl.trim()
              : DEFAULT_PAYVERIFY_BASE_URL,
          );
          setPayWebUrl(
            typeof data.payWebUrl === 'string' && data.payWebUrl.trim()
              ? data.payWebUrl.trim()
              : DEFAULT_PAYVERIFY_WEB_URL,
          );
          setSupportWhatsApp(
            typeof data.supportWhatsApp === 'string' ? data.supportWhatsApp : '',
          );
        } else {
          setPayVerifyEnabled(false);
          setPayBaseUrl(DEFAULT_PAYVERIFY_BASE_URL);
          setPayWebUrl(DEFAULT_PAYVERIFY_WEB_URL);
          setSupportWhatsApp('');
        }
        setPaymentLoaded(true);
      },
      () => {
        setPaymentLoaded(true);
      },
    );
    return () => unsub();
  }, []);

  const parsedMinutes = Math.max(0, Math.round(Number(draft.minutes) || 0));
  const parsedBonus = Math.max(0, Math.round(Number(draft.bonusMinutes) || 0));
  const parsedPrice = Math.max(0, Math.round(Number(draft.priceBdt) || 0));
  const parsedValidity = Math.max(0, Math.trunc(Number(draft.validityDays) || 0));
  const previewTotalMinutes = computeTotalPlanMinutes(parsedMinutes, parsedBonus);
  const previewPerMinRate = computePlanPerMinuteRate(parsedMinutes, parsedBonus, parsedPrice);

  const nextDefaultSortOrder = useMemo(() => {
    if (plans.length === 0) return 1;
    const maxSort = plans.reduce((acc, p) => Math.max(acc, p.sortOrder || 0), 0);
    return maxSort + 1;
  }, [plans]);

  const startEditPlan = (plan: BillingPlanRecord) => {
    setPlanError(null);
    setPlanSuccess(null);
    setDraft({
      editingPlanId: plan.planId,
      name: plan.name,
      minutes: String(plan.minutes),
      bonusMinutes: String(plan.bonusMinutes ?? 0),
      priceBdt: String(plan.priceBdt),
      validityDays: String(plan.validityDays ?? 0),
      sortOrder: String(plan.sortOrder ?? 1),
      badgeText: plan.badgeText || '',
      isActive: plan.isActive,
    });
  };

  const resetForm = () => {
    setPlanError(null);
    setDraft(createEmptyDraft(nextDefaultSortOrder));
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlanError(null);
    setPlanSuccess(null);

    const cleanName = draft.name.trim().slice(0, 100);
    const minutes = Math.round(Number(draft.minutes));
    const bonusMinutes = Math.max(0, Math.round(Number(draft.bonusMinutes) || 0));
    const priceBdt = Math.round(Number(draft.priceBdt));
    const validityDays = Math.max(0, Math.trunc(Number(draft.validityDays) || 0));
    const sortOrder = Math.max(0, Math.trunc(Number(draft.sortOrder) || 0));
    const cleanBadge = draft.badgeText.trim().slice(0, 60);

    if (!cleanName) {
      setPlanError('প্যাকেজের বাংলা নাম লিখুন।');
      return;
    }
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 10_000_000) {
      setPlanError('সঠিক মূল মিনিট (কমপক্ষে 1) দিন।');
      return;
    }
    if (!Number.isFinite(priceBdt) || priceBdt < 1 || priceBdt > 100_000_000) {
      setPlanError('সঠিক মূল্য (৳1 বা তার বেশি) লিখুন।');
      return;
    }
    if (!Number.isFinite(bonusMinutes) || bonusMinutes < 0 || bonusMinutes > 10_000_000) {
      setPlanError('বোনাস মিনিট 0 বা তার বেশি হতে হবে।');
      return;
    }
    if (!Number.isFinite(validityDays) || validityDays < 0 || validityDays > 3650) {
      setPlanError('মেয়াদ 0 থেকে 3650 দিনের মধ্যে হতে হবে (0 = সীমাহীন)।');
      return;
    }

    setSavingPlan(true);
    try {
      if (draft.editingPlanId) {
        const ref = doc(db, 'plans', draft.editingPlanId);
        await updateDoc(ref, {
          name: cleanName,
          minutes,
          priceBdt,
          bonusMinutes,
          validityDays,
          isActive: draft.isActive,
          sortOrder,
          badgeText: cleanBadge || null,
          updatedAt: serverTimestamp(),
        });
        setPlanSuccess(`"${cleanName}" প্যাকেজ আপডেট করা হয়েছে।`);
        setDraft(createEmptyDraft(nextDefaultSortOrder));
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
          isActive: draft.isActive,
          sortOrder,
          badgeText: cleanBadge || null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setPlanSuccess(`নতুন প্যাকেজ "${cleanName}" যোগ করা হয়েছে।`);
        setDraft(createEmptyDraft(sortOrder + 1));
      }
    } catch (err) {
      handleFirestoreError(
        err,
        draft.editingPlanId ? OperationType.UPDATE : OperationType.CREATE,
        draft.editingPlanId ? `plans/${draft.editingPlanId}` : 'plans',
      );
    } finally {
      setSavingPlan(false);
    }
  };

  const handleToggleActive = async (plan: BillingPlanRecord) => {
    setTogglingId(plan.planId);
    setPlanError(null);
    setPlanSuccess(null);
    try {
      await updateDoc(doc(db, 'plans', plan.planId), {
        isActive: !plan.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `plans/${plan.planId}`);
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeletePlan = async () => {
    if (!confirmDeletePlan) return;
    const target = confirmDeletePlan;
    setDeletingId(target.planId);
    try {
      await deleteDoc(doc(db, 'plans', target.planId));
      if (draft.editingPlanId === target.planId) {
        resetForm();
      }
      setConfirmDeletePlan(null);
      setPlanSuccess(`"${target.name}" প্যাকেজ মুছে ফেলা হয়েছে (পুরনো অর্ডারের তথ্য অক্ষুণ্ণ রয়েছে)।`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `plans/${target.planId}`);
    } finally {
      setDeletingId(null);
    }
  };

  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentError(null);
    setPaymentSavedNotice(false);

    const cleanBase = payBaseUrl.trim().replace(/\/+$/, '');
    const cleanWeb = payWebUrl.trim().replace(/\/+$/, '');
    const cleanSupport = supportWhatsApp.trim().slice(0, 30);

    if (!isSafeHttpsUrl(cleanBase)) {
      setPaymentError('সঠিক https:// PayVerify API Base URL দিন।');
      return;
    }
    if (!isSafeHttpsUrl(cleanWeb)) {
      setPaymentError('সঠিক https:// PayVerify Web URL দিন।');
      return;
    }

    setSavingPayment(true);
    try {
      await setDoc(
        doc(db, 'settings', 'payment'),
        {
          payVerifyEnabled,
          payBaseUrl: cleanBase,
          payWebUrl: cleanWeb,
          supportWhatsApp: cleanSupport || null,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      setPaymentSavedNotice(true);
      window.setTimeout(() => setPaymentSavedNotice(false), 3500);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'settings/payment');
    } finally {
      setSavingPayment(false);
    }
  };

  const billingWebhookUrl = workerUrl
    ? `${workerUrl.replace(/\/+$/, '')}/v1/billing/webhook`
    : '{workerUrl}/v1/billing/webhook';

  const handleCopyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(billingWebhookUrl);
      setCopiedWebhook(true);
      window.setTimeout(() => setCopiedWebhook(false), 2500);
    } catch {
      // Clipboard blocked in restricted frame
    }
  };

  const activeCount = useMemo(() => plans.filter((p) => p.isActive).length, [plans]);

  return (
    <div className="space-y-8">
      {/* Studio Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            সুপার অ্যাডমিন স্টুডিও · {formatEnNumber(activeCount)}/{formatEnNumber(plans.length)}টি সক্রিয় প্যাকেজ
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            মিনিট প্যাকেজ এডিটর ও পেমেন্ট সেটিংস
          </h1>
        </div>
      </div>

      {/* SECTION 1: PLANS EDITOR STUDIO (Editor left + Live Pack Showcase right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Plan Editor Studio Form */}
        <section className="lg:col-span-5 xona-glass p-6 sm:p-7 space-y-5">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/40 text-[#0E6B5C] dark:text-[#E9A426]">
                <Layers className="h-4 w-4" strokeWidth={1.9} />
              </div>
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {draft.editingPlanId ? 'প্যাকেজ এডিট করুন' : 'নতুন মিনিট প্যাকেজ'}
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  {draft.editingPlanId
                    ? 'পুরনো অর্ডারে এর প্রভাব পড়বে না'
                    : 'সংরক্ষণ করলেই সক্রিয় প্যাকের তালিকায় দেখাবে'}
                </p>
              </div>
            </div>
            {draft.editingPlanId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-semibold text-[#4C7169] hover:text-[#E4572E] dark:text-[#B9CFC9] cursor-pointer"
              >
                নতুন যোগ করুন
              </button>
            )}
          </div>

          <form onSubmit={handleSavePlan} className="space-y-4">
            <div>
              <label
                htmlFor="plan-name"
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                প্যাকেজের নাম (বাংলায়) *
              </label>
              <input
                id="plan-name"
                type="text"
                maxLength={100}
                value={draft.name}
                onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
                placeholder="যেমন: স্টার্টার প্যাক"
                className="xona-input text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="plan-minutes"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  মূল মিনিট *
                </label>
                <input
                  id="plan-minutes"
                  type="number"
                  min={1}
                  max={10000000}
                  value={draft.minutes}
                  onChange={(e) => setDraft((p) => ({ ...p, minutes: e.target.value }))}
                  placeholder="500"
                  className="xona-input font-mono tabular-nums text-sm"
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
                  placeholder="0"
                  className="xona-input font-mono tabular-nums text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="plan-price"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  মূল্য (৳ BDT) *
                </label>
                <input
                  id="plan-price"
                  type="number"
                  min={1}
                  max={100000000}
                  value={draft.priceBdt}
                  onChange={(e) => setDraft((p) => ({ ...p, priceBdt: e.target.value }))}
                  placeholder="1200"
                  className="xona-input font-mono tabular-nums text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="plan-validity"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  মেয়াদ (দিন · 0 = সীমাহীন)
                </label>
                <input
                  id="plan-validity"
                  type="number"
                  min={0}
                  max={3650}
                  value={draft.validityDays}
                  onChange={(e) => setDraft((p) => ({ ...p, validityDays: e.target.value }))}
                  placeholder="0"
                  className="xona-input font-mono tabular-nums text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="plan-badge"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  হাইলাইট টেক্সট (ঐচ্ছিক)
                </label>
                <input
                  id="plan-badge"
                  type="text"
                  maxLength={60}
                  value={draft.badgeText}
                  onChange={(e) => setDraft((p) => ({ ...p, badgeText: e.target.value }))}
                  placeholder="যেমন: সবচেয়ে জনপ্রিয়"
                  className="xona-input text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="plan-sort"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  ক্রম (Sort Order)
                </label>
                <input
                  id="plan-sort"
                  type="number"
                  min={0}
                  max={100000}
                  value={draft.sortOrder}
                  onChange={(e) => setDraft((p) => ({ ...p, sortOrder: e.target.value }))}
                  className="xona-input font-mono tabular-nums text-sm"
                />
              </div>
            </div>

            <label className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 px-4 py-3 cursor-pointer">
              <div>
                <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  প্যাকেজ সক্রিয় রাখুন
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  বন্ধ রাখলে কাস্টমারের বিলিং পাতায় দেখাবে না
                </p>
              </div>
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(e) => setDraft((p) => ({ ...p, isActive: e.target.checked }))}
                className="h-5 w-5 accent-[#0E6B5C] dark:accent-[#E9A426] cursor-pointer"
              />
            </label>

            {/* Live Computed Rate Strip */}
            <div className="rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/[0.07] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-[#4C7169] dark:text-[#B9CFC9]">
                মোট ক্রেডিট: <strong className="text-[#06231E] dark:text-[#FAF6F0] font-mono tabular-nums">{formatEnNumber(previewTotalMinutes)} মিনিট</strong>
              </span>
              <span className="text-[#0E6B5C] dark:text-[#E9A426] font-mono font-bold tabular-nums">
                প্রতি মিনিট: {formatPerMinuteRate(previewPerMinRate)}
              </span>
            </div>

            {planError && (
              <p className="text-sm text-[#E4572E]" role="alert">
                {planError}
              </p>
            )}
            {planSuccess && (
              <p className="inline-flex items-center gap-1.5 text-sm text-[#2FBF71]">
                <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                <span>{planSuccess}</span>
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={savingPlan}
                className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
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

              {draft.editingPlanId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="xona-btn-secondary px-4 py-2.5 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Active & Draft Plans Gallery (Pack Showcase, NOT a plain table) */}
        <section className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              বর্তমান মিনিট প্যাকেজসমূহ
            </h2>
            <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
              মোট {formatEnNumber(plans.length)}টি
            </span>
          </div>

          {loadingPlans ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="h-44 rounded-[20px] bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
              <div className="h-44 rounded-[20px] bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
            </div>
          ) : plans.length === 0 ? (
            <div className="xona-glass p-8 sm:p-10 text-center space-y-3">
              <Layers className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#E9A426]/65" strokeWidth={1.6} />
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                এখনো কোনো রিচার্জ প্যাকেজ তৈরি হয়নি
              </h3>
              <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto leading-relaxed">
                বাম পাশের এডিটর থেকে আসল মিনিট ও ৳ মূল্য দিয়ে প্যাকেজ তৈরি করুন। সক্রিয় প্যাকেজ না থাকলে টেন্যান্ট বিলিংয়ে “প্যাকেজ শীঘ্রই আসছে” দেখাবে।
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {plans.map((plan) => {
                const totalMins = computeTotalPlanMinutes(plan.minutes, plan.bonusMinutes);
                const rate = computePlanPerMinuteRate(plan.minutes, plan.bonusMinutes, plan.priceBdt);
                const isEditingThis = draft.editingPlanId === plan.planId;

                return (
                  <article
                    key={plan.planId}
                    className={`p-5 sm:p-6 flex flex-col justify-between transition-all ${
                      plan.isActive ? 'xona-glass' : 'xona-glass opacity-65'
                    } ${isEditingThis ? 'ring-2 ring-[#E9A426]' : ''}`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0 flex flex-wrap items-center gap-1.5 text-[#4C7169] dark:text-[#B9CFC9]">
                          <span className="font-mono tabular-nums">#{plan.sortOrder}</span>
                          {plan.badgeText && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] truncate">
                                {plan.badgeText}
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
                        <p className="font-mono text-2xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                          {formatBdt(plan.priceBdt)}
                        </p>
                        <p className="font-mono text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] tabular-nums">
                          {formatPerMinuteRate(rate)}
                        </p>
                      </div>

                      <div className="mt-3 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-1 text-xs text-[#355952] dark:text-[#B9CFC9] tabular-nums">
                        <p>
                          মূল মিনিট: <strong className="font-mono text-[#06231E] dark:text-[#FAF6F0]">{formatEnNumber(plan.minutes)}</strong>
                          {plan.bonusMinutes > 0 && (
                            <span className="text-[#0E6B5C] dark:text-[#E9A426] font-mono font-semibold">
                              {' '}
                              + {formatEnNumber(plan.bonusMinutes)} বোনাস = {formatEnNumber(totalMins)} মিনিট
                            </span>
                          )}
                        </p>
                        <p>মেয়াদ: {formatValidityLabel(plan.validityDays)}</p>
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
                          disabled={togglingId === plan.planId}
                          onClick={() => void handleToggleActive(plan)}
                          className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] hover:bg-[#0E6B5C]/10 dark:hover:bg-[#FAF6F0]/8 transition-colors cursor-pointer"
                        >
                          {togglingId === plan.planId ? (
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
                          onClick={() => setConfirmDeletePlan(plan)}
                          aria-label={`${plan.name} মুছুন`}
                          className="inline-flex items-center justify-center rounded-xl p-2 text-[#4C7169] hover:text-[#E4572E] hover:bg-[#E4572E]/10 dark:text-[#B9CFC9] transition-colors cursor-pointer"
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
      </div>

      {/* SECTION 2: PAYMENT SETTINGS CARD (Super Admin Only — Zero Secrets in App/Firestore) */}
      <section className="xona-glass p-6 sm:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-1.5">
              <KeyRound className="h-4 w-4" strokeWidth={1.8} />
              <span className="text-xs font-semibold">PayVerify গেটওয়ে সংযোগ</span>
            </div>
            <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              পেমেন্ট ও ওয়েবহুক সেটিংস
            </h2>
            <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
              নিরাপত্তার স্বার্থে PayVerify-এর <strong>Store Key</strong> এবং <strong>Webhook Secret</strong> কখনোই এই অ্যাপ বা Firestore-এ সংরক্ষণ করা হয় না—সেগুলো কেবল <span className="font-mono text-xs">xona-brain</span> Worker-এর সিক্রেটে (<span className="font-mono text-xs">wrangler secret put</span>) থাকবে।
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold shrink-0">
            {payVerifyEnabled ? (
              <span className="inline-flex items-center gap-1.5 text-[#2FBF71]">
                <ShieldCheck className="h-4 w-4" strokeWidth={2} />
                <span>PayVerify চালু আছে</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[#E9A426]">
                <ShieldAlert className="h-4 w-4" strokeWidth={2} />
                <span>PayVerify বন্ধ আছে</span>
              </span>
            )}
          </div>
        </div>

        {!paymentLoaded ? (
          <div className="h-28 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form onSubmit={handleSavePaymentSettings} className="lg:col-span-7 space-y-4">
              <label className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/65 px-4 py-3.5 cursor-pointer">
                <div>
                  <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    PayVerify অনলাইন পেমেন্ট চালু করুন
                  </p>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    চালু করলে কাস্টমাররা বিলিং ট্যাব থেকে সরাসরি মোবাইল ব্যাংকিং রিচার্জ করতে পারবেন
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={payVerifyEnabled}
                  onChange={(e) => setPayVerifyEnabled(e.target.checked)}
                  className="h-5 w-5 accent-[#0E6B5C] dark:accent-[#E9A426] cursor-pointer"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="pay-base-url"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    PayVerify API Base URL
                  </label>
                  <input
                    id="pay-base-url"
                    type="url"
                    maxLength={300}
                    value={payBaseUrl}
                    onChange={(e) => setPayBaseUrl(e.target.value)}
                    className="xona-input font-mono text-xs"
                  />
                </div>

                <div>
                  <label
                    htmlFor="pay-web-url"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    PayVerify Web URL
                  </label>
                  <input
                    id="pay-web-url"
                    type="url"
                    maxLength={300}
                    value={payWebUrl}
                    onChange={(e) => setPayWebUrl(e.target.value)}
                    className="xona-input font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="pay-support-whatsapp"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  সাপোর্ট WhatsApp নাম্বার (ঐচ্ছিক — পেমেন্ট গেটওয়ে না থাকলে দেখাবে)
                </label>
                <div className="relative">
                  <MessageCircle
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
                    strokeWidth={1.8}
                  />
                  <input
                    id="pay-support-whatsapp"
                    type="text"
                    maxLength={30}
                    value={supportWhatsApp}
                    onChange={(e) => setSupportWhatsApp(e.target.value)}
                    placeholder="01XXXXXXXXX"
                    className="xona-input pl-10 font-mono text-sm"
                  />
                </div>
              </div>

              {paymentError && (
                <p className="text-sm text-[#E4572E]" role="alert">
                  {paymentError}
                </p>
              )}
              {paymentSavedNotice && (
                <p className="inline-flex items-center gap-1.5 text-sm text-[#2FBF71]">
                  <Check className="h-4 w-4" strokeWidth={2.2} />
                  <span>পেমেন্ট সেটিংস সংরক্ষিত হয়েছে।</span>
                </p>
              )}

              <div>
                <button
                  type="submit"
                  disabled={savingPayment}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                >
                  {savingPayment ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>সেটিংস সংরক্ষণ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* Copyable Worker Webhook URL & Secrets Note */}
            <div className="lg:col-span-5 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/65 p-5 space-y-4">
              <div>
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  PayVerify-তে বসানোর Webhook URL
                </p>
                <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                  নিচের ঠিকানাটি কপি করে আপনার PayVerify মার্চেন্ট ড্যাশবোর্ডে Webhook URL হিসেবে দিন:
                </p>
              </div>

              <div className="rounded-xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-[#FAF6F0]/90 dark:bg-[#0A2E27]/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <code className="font-mono text-xs text-[#06231E] dark:text-[#FAF6F0] break-all select-all">
                  {billingWebhookUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyWebhook()}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 px-2.5 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/20 cursor-pointer shrink-0"
                >
                  {copiedWebhook ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.2} />
                      <span>কপি</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                      <span>কপি</span>
                    </>
                  )}
                </button>
              </div>

              <div className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#355952] dark:text-[#B9CFC9] space-y-1.5 leading-relaxed">
                <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  Worker Secrets চেকলিস্ট:
                </p>
                <p className="font-mono">PAYVERIFY_STORE_KEY</p>
                <p className="font-mono">PAYVERIFY_WEBHOOK_SECRET</p>
                <p className="font-mono">PAYVERIFY_BASE_URL · PAYVERIFY_WEB_URL</p>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80">
                  সব পেমেন্ট স্বয়ংক্রিয়ভাবে কেবল সার্ভার-সাইড webhook ভেরিফিকেশনের পরই মিনিট ক্রেডিট করবে।
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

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
              <strong>“{confirmDeletePlan.name}”</strong> প্যাকেজটি ক্যাটালগ থেকে মুছে যাবে। তবে এই প্যাকেজে হওয়া আগের সব রিচার্জ অর্ডার ও রসিদ সম্পূর্ণ অপরিবর্তিত থাকবে।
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
