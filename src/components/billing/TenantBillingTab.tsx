import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  History,
  Loader2,
  MessageCircle,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Receipt,
  RefreshCw,
  RotateCw,
  Send,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  attachWorkerSessionToPendingOrder,
  buildUsageLedgerEntries,
  buildWhatsAppSupportUrl,
  computeRealUsageMetrics,
  computeSoonestActiveExpiry,
  computeTotalPlanMinutes,
  createPendingBillingOrder,
  createWorkerBillingOrderSession,
  detectCanonicalTierKey,
  downloadOrderInvoiceHtml,
  formatBnBdt,
  formatBnDateTime,
  formatBnNumber,
  formatBnValidityLabel,
  formatCountdownMmSs,
  getOrderStatusMeta,
  isSafeHttpsUrl,
  LOW_BALANCE_THRESHOLD_MINUTES,
  markOrderExpiredIfPending,
  normalizePlanType,
  pickMerchantQuickActions,
  pollWorkerBillingOrderStatus,
  readSessionPaymentUrl,
  saveSessionPaymentUrl,
  saveTenantBillingPreferences,
  saveTenantTrxNote,
  translateFirestoreBillingError,
} from '../../lib/billingUtils';
import { parseDateValue } from '../../lib/callHistoryUtils';
import { db } from '../../lib/firebase';
import {
  toBanglaNumber,
  type BillingOrderRecord,
  type BillingPlanRecord,
  type PaymentSettings,
  type TenantCallRecord,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';
import { BillingReceiptModal } from './BillingReceiptModal';
import { PlanPricingCard } from './PlanPricingCard';

type BillingSubTab = 'packages' | 'ledger' | 'orders';

function resolveBillingSubTab(raw?: string): BillingSubTab {
  if (raw === 'ledger' || raw === 'orders' || raw === 'packages') return raw;
  return 'packages';
}

interface TenantBillingTabProps {
  tenant: TenantRecord | null;
  onNavigateTab: (tab: TenantTabId) => void;
  urlSubtab?: string;
  onSelectSubtab?: (sub: BillingSubTab) => void;
  preselectedPlanId?: string | null;
  paymentReturnOrderId?: string | null;
  paymentReturnStatus?: string | null;
  onClearBillingQueryParams?: () => void;
}

interface ActivePaymentState {
  orderId: string;
  plan: BillingPlanRecord;
  sessionLoading: boolean;
  sessionError: string | null;
  sessionNotConfigured: boolean;
  sessionId: string;
  paymentUrl: string;
  walletNumber: string;
  method: string;
  expiresAtIso: string;
  pollStatus: 'pending' | 'paid' | 'expired' | 'failed';
  pollMessage: string | null;
  paymentRef?: string;
  redirectingToGateway?: boolean;
}

function getOrderCreatedMs(ord: BillingOrderRecord): number {
  return parseDateValue(ord.createdAt)?.getTime() ?? 0;
}

const AUTO_RECHARGE_THRESHOLDS = [20, 30, 50, 100];

export function TenantBillingTab({
  tenant,
  onNavigateTab,
  urlSubtab,
  onSelectSubtab,
  preselectedPlanId,
  paymentReturnOrderId,
  paymentReturnStatus,
  onClearBillingQueryParams,
}: TenantBillingTabProps) {
  const activeSubTab = resolveBillingSubTab(urlSubtab);
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'credit' | 'debit'>('all');
  const setSubTab = (next: BillingSubTab) => {
    if (onSelectSubtab) {
      onSelectSubtab(next);
    }
  };
  const { user, isStaff } = useAuth();
  const {
    workerUrl,
    activePlans: plans,
    plansLoaded,
    plansError,
    retryPlans,
    trialMinutes,
  } = useSiteSettings();
  const tenantId = tenant?.tenantId ?? '';
  const isOwner = !isStaff && Boolean(user?.uid && tenant?.ownerUid === user.uid);
  const loadingPlans = !plansLoaded;

  // Payment settings (settings/payment)
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings | null>(null);
  const [loadingPaymentSettings, setLoadingPaymentSettings] = useState(true);

  // Tenant Orders
  const [orders, setOrders] = useState<BillingOrderRecord[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);

  // Tenant Calls (for real usage analytics)
  const [calls, setCalls] = useState<TenantCallRecord[]>([]);
  const [loadingCalls, setLoadingCalls] = useState(true);

  // Auto-recharge preference state (persisted to tenants/{tenantId}.billingPreferences)
  const [autoRechargeEnabled, setAutoRechargeEnabled] = useState(
    Boolean(tenant?.billingPreferences?.autoRechargeEnabled),
  );
  const [autoRechargeThreshold, setAutoRechargeThreshold] = useState<number>(
    tenant?.billingPreferences?.autoRechargeThresholdMinutes || LOW_BALANCE_THRESHOLD_MINUTES,
  );
  const [autoRechargePlanId, setAutoRechargePlanId] = useState<string>(
    tenant?.billingPreferences?.autoRechargePlanId || '',
  );
  const [savingAutoRecharge, setSavingAutoRecharge] = useState(false);
  const [autoRechargeSaved, setAutoRechargeSaved] = useState(false);
  const [autoRechargeError, setAutoRechargeError] = useState<string | null>(null);

  // Checkout Confirm Sheet & Payment Modal
  const [confirmPlan, setConfirmPlan] = useState<BillingPlanRecord | null>(null);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [createOrderError, setCreateOrderError] = useState<string | null>(null);

  const [paymentModal, setPaymentModal] = useState<ActivePaymentState | null>(null);
  const [countdownTick, setCountdownTick] = useState(() => Date.now());
  const [copiedWallet, setCopiedWallet] = useState(false);
  const [copiedOrderId, setCopiedOrderId] = useState(false);

  // Tenant optional "টাকা পাঠিয়েছি" TrxID note
  const [trxNoteInput, setTrxNoteInput] = useState('');
  const [savingTrxNote, setSavingTrxNote] = useState(false);
  const [trxNoteSaved, setTrxNoteSaved] = useState(false);
  const [trxNoteError, setTrxNoteError] = useState<string | null>(null);

  // Printable/Downloadable Receipt Modal
  const [receiptOrder, setReceiptOrder] = useState<BillingOrderRecord | null>(null);

  // Preselected deep-linked package highlight state
  const [highlightedPlanId, setHighlightedPlanId] = useState<string | null>(null);
  const scrolledPlanKeyRef = useRef<string | null>(null);
  const handledReturnKeyRef = useRef<string | null>(null);
  const expiryMarkedRef = useRef<Set<string>>(new Set());

  // Sync auto-recharge preferences whenever tenant doc updates
  useEffect(() => {
    setAutoRechargeEnabled(Boolean(tenant?.billingPreferences?.autoRechargeEnabled));
    setAutoRechargeThreshold(
      tenant?.billingPreferences?.autoRechargeThresholdMinutes || LOW_BALANCE_THRESHOLD_MINUTES,
    );
    setAutoRechargePlanId(tenant?.billingPreferences?.autoRechargePlanId || '');
  }, [
    tenant?.billingPreferences?.autoRechargeEnabled,
    tenant?.billingPreferences?.autoRechargeThresholdMinutes,
    tenant?.billingPreferences?.autoRechargePlanId,
  ]);

  // 1. Subscribe to settings/payment
  useEffect(() => {
    setLoadingPaymentSettings(true);
    const unsub = onSnapshot(
      doc(db, 'settings', 'payment'),
      (snap) => {
        if (snap.exists()) {
          setPaymentSettings(snap.data() as PaymentSettings);
        } else {
          setPaymentSettings(null);
        }
        setLoadingPaymentSettings(false);
      },
      () => {
        setPaymentSettings(null);
        setLoadingPaymentSettings(false);
      },
    );
    return () => unsub();
  }, []);

  // 2. Subscribe to tenants/{tenantId}/billingOrders
  useEffect(() => {
    if (!tenantId) {
      setOrders([]);
      setLoadingOrders(false);
      return;
    }

    setLoadingOrders(true);
    const q = query(
      collection(db, 'tenants', tenantId, 'billingOrders'),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BillingOrderRecord, 'id'>),
          }))
          .sort((a, b) => getOrderCreatedMs(b) - getOrderCreatedMs(a));
        setOrders(list);
        setLoadingOrders(false);
      },
      () => {
        setOrders([]);
        setLoadingOrders(false);
      },
    );
    return () => unsub();
  }, [tenantId]);

  // 3. Subscribe to tenants/{tenantId}/calls (for real usage analytics)
  useEffect(() => {
    if (!tenantId) {
      setCalls([]);
      setLoadingCalls(false);
      return;
    }

    setLoadingCalls(true);
    const q = query(
      collection(db, 'tenants', tenantId, 'calls'),
      orderBy('startedAt', 'desc'),
      limit(120),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TenantCallRecord, 'id'>),
        }));
        setCalls(list);
        setLoadingCalls(false);
      },
      () => {
        setCalls([]);
        setLoadingCalls(false);
      },
    );
    return () => unsub();
  }, [tenantId]);

  // 4. Watch Firestore order state changes in real time while payment modal is open
  useEffect(() => {
    if (!paymentModal) return;
    const matched = orders.find((o) => o.orderId === paymentModal.orderId);
    if (!matched) return;

    if (matched.status === 'paid' || matched.status === 'manual-approved') {
      if (paymentModal.pollStatus !== 'paid') {
        setPaymentModal((prev) =>
          prev && prev.orderId === matched.orderId
            ? {
                ...prev,
                pollStatus: 'paid',
                paymentRef: matched.paymentRef || prev.paymentRef,
                pollMessage:
                  matched.status === 'manual-approved'
                    ? 'Super Admin ম্যানুয়ালি আপনার অর্ডার অনুমোদন করেছেন।'
                    : 'পেমেন্ট নিশ্চিত হয়েছে এবং মিনিট যোগ করা হয়েছে।',
              }
            : prev,
        );
      }
    } else if (matched.status === 'expired' && paymentModal.pollStatus === 'pending') {
      setPaymentModal((prev) =>
        prev && prev.orderId === matched.orderId
          ? {
              ...prev,
              pollStatus: 'expired',
              pollMessage: 'এই পেমেন্ট সেশনের মেয়াদ শেষ হয়েছে।',
            }
          : prev,
      );
    } else if (
      (matched.status === 'failed' || matched.status === 'rejected') &&
      paymentModal.pollStatus === 'pending'
    ) {
      setPaymentModal((prev) =>
        prev && prev.orderId === matched.orderId
          ? {
              ...prev,
              pollStatus: 'failed',
              pollMessage: matched.manualNote || 'অর্ডারটি সম্পন্ন হয়নি।',
            }
          : prev,
      );
    }
  }, [orders, paymentModal]);

  // 5. Live 1s countdown ticker while payment modal has active expiry
  useEffect(() => {
    if (!paymentModal || paymentModal.pollStatus !== 'pending' || !paymentModal.expiresAtIso) {
      return;
    }
    const id = window.setInterval(() => setCountdownTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [paymentModal]);

  const countdown = useMemo(() => {
    if (!paymentModal?.expiresAtIso) {
      return { remainingMs: 0, label: '00:00', expired: false };
    }
    return formatCountdownMmSs(paymentModal.expiresAtIso, countdownTick);
  }, [paymentModal?.expiresAtIso, countdownTick]);

  // 6. Auto-mark expired when countdown reaches 00:00
  useEffect(() => {
    if (!paymentModal || !tenantId) return;
    if (paymentModal.pollStatus !== 'pending') return;
    if (!paymentModal.expiresAtIso || !countdown.expired) return;

    const oid = paymentModal.orderId;
    if (!expiryMarkedRef.current.has(oid)) {
      expiryMarkedRef.current.add(oid);
      void markOrderExpiredIfPending(db, tenantId, oid).catch(() => {
        expiryMarkedRef.current.delete(oid);
      });
    }
    setPaymentModal((prev) =>
      prev && prev.orderId === oid
        ? {
            ...prev,
            pollStatus: 'expired',
            pollMessage: 'সেশনের সময় শেষ হয়েছে। নতুন অর্ডার তৈরি করে আবার চেষ্টা করুন।',
          }
        : prev,
    );
  }, [countdown.expired, paymentModal, tenantId]);

  // 7. Poll Xona Worker every 5s while pending & session started
  useEffect(() => {
    if (!paymentModal) return;
    if (paymentModal.pollStatus !== 'pending') return;
    if (paymentModal.sessionLoading) return;
    if (paymentModal.sessionNotConfigured) return;
    if (!paymentSettings?.payVerifyEnabled) return;
    if (!isSafeHttpsUrl(workerUrl)) return;

    let cancelled = false;
    const activeOrderId = paymentModal.orderId;

    const runPoll = async () => {
      const res = await pollWorkerBillingOrderStatus(workerUrl, activeOrderId);
      if (cancelled) return;
      if (!res.ok) {
        setPaymentModal((prev) =>
          prev && prev.orderId === activeOrderId && prev.pollStatus === 'pending'
            ? { ...prev, pollMessage: res.message }
            : prev,
        );
        return;
      }

      if (res.status === 'paid') {
        setPaymentModal((prev) =>
          prev && prev.orderId === activeOrderId
            ? {
                ...prev,
                pollStatus: 'paid',
                paymentRef: res.paymentRef || prev.paymentRef,
                pollMessage: 'অনলাইন পেমেন্ট নিশ্চিত হয়েছে।',
              }
            : prev,
        );
      } else if (res.status === 'expired') {
        if (tenantId && !expiryMarkedRef.current.has(activeOrderId)) {
          expiryMarkedRef.current.add(activeOrderId);
          void markOrderExpiredIfPending(db, tenantId, activeOrderId).catch(() => {});
        }
        setPaymentModal((prev) =>
          prev && prev.orderId === activeOrderId
            ? {
                ...prev,
                pollStatus: 'expired',
                pollMessage: res.message || 'পেমেন্ট সেশনের মেয়াদ শেষ হয়েছে।',
              }
            : prev,
        );
      } else if (res.status === 'failed') {
        setPaymentModal((prev) =>
          prev && prev.orderId === activeOrderId
            ? {
                ...prev,
                pollStatus: 'failed',
                pollMessage: res.message || 'পেমেন্ট ব্যর্থ হয়েছে।',
              }
            : prev,
        );
      } else {
        setPaymentModal((prev) => {
          if (!prev || prev.orderId !== activeOrderId || prev.pollStatus !== 'pending') {
            return prev;
          }
          const keepCancelNotice =
            typeof prev.pollMessage === 'string' && prev.pollMessage.includes('বাতিল');
          return keepCancelNotice ? prev : { ...prev, pollMessage: null };
        });
      }
    };

    const intervalId = window.setInterval(() => {
      void runPoll();
    }, 5000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [
    paymentModal?.orderId,
    paymentModal?.pollStatus,
    paymentModal?.sessionLoading,
    paymentModal?.sessionNotConfigured,
    paymentSettings?.payVerifyEnabled,
    tenantId,
    workerUrl,
  ]);

  // 8. Resolve deep-linked ?plan=<id> -> select Packages tab, highlight & scroll chosen package into view
  const matchedPreselectedPlan = useMemo(() => {
    const raw = preselectedPlanId?.trim();
    if (!raw || !plans.length) return null;
    const rawLower = raw.toLowerCase();
    return (
      plans.find((p) => p.planId === raw || p.id === raw) ??
      plans.find(
        (p) =>
          p.name.trim().toLowerCase() === rawLower ||
          detectCanonicalTierKey(p) === rawLower,
      ) ??
      null
    );
  }, [plans, preselectedPlanId]);

  useEffect(() => {
    if (!preselectedPlanId || !plansLoaded || !matchedPreselectedPlan) return;
    if (activeSubTab !== 'packages') {
      setSubTab('packages');
      return;
    }
    setHighlightedPlanId(matchedPreselectedPlan.id);
    if (scrolledPlanKeyRef.current !== `${preselectedPlanId}:${matchedPreselectedPlan.id}`) {
      scrolledPlanKeyRef.current = `${preselectedPlanId}:${matchedPreselectedPlan.id}`;
      window.setTimeout(() => {
        const el = document.getElementById(`xona-plan-card-${matchedPreselectedPlan.id}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 120);
    }
  }, [preselectedPlanId, plansLoaded, matchedPreselectedPlan, activeSubTab]);

  // 9. Handle return / cancel from PayVerify hosted payment page (verify strictly with Worker + Firestore, NEVER URL flags)
  useEffect(() => {
    const orderId = paymentReturnOrderId?.trim();
    if (!orderId || !tenantId || loadingOrders) return;
    const key = `${orderId}|${paymentReturnStatus || ''}`;
    if (handledReturnKeyRef.current === key) return;
    handledReturnKeyRef.current = key;

    const matched = orders.find((o) => o.orderId === orderId);
    const signal = (paymentReturnStatus || '').trim().toLowerCase();
    const isCancelSignal =
      signal === 'cancel' ||
      signal === 'cancelled' ||
      signal === 'canceled' ||
      signal === 'aborted' ||
      signal === 'failed';

    const resolvedPlan: BillingPlanRecord = matched
      ? {
          id: matched.planId,
          planId: matched.planId,
          name: matched.planSnapshot.name,
          minutes: matched.planSnapshot.minutes,
          bonusMinutes: matched.planSnapshot.bonusMinutes,
          priceBdt: matched.amountBdt,
          validityDays: matched.planSnapshot.validityDays,
          type: 'package',
          isActive: true,
          sortOrder: 0,
        }
      : {
          id: 'pending',
          planId: 'pending',
          name: 'মিনিট প্যাকেজ',
          minutes: 0,
          bonusMinutes: 0,
          priceBdt: 0,
          validityDays: 0,
          type: 'package',
          isActive: true,
          sortOrder: 0,
        };

    const initialStatus: ActivePaymentState['pollStatus'] =
      matched?.status === 'paid' || matched?.status === 'manual-approved'
        ? 'paid'
        : matched?.status === 'expired'
          ? 'expired'
          : matched?.status === 'failed' || matched?.status === 'rejected'
            ? 'failed'
            : 'pending';

    const cachedPaymentUrl = readSessionPaymentUrl(orderId);
    setTrxNoteInput(matched?.tenantTrxNote || '');
    setTrxNoteSaved(false);
    setTrxNoteError(null);
    setCountdownTick(Date.now());
    setPaymentModal({
      orderId,
      plan: resolvedPlan,
      sessionLoading: false,
      sessionError: null,
      sessionNotConfigured: false,
      sessionId: matched?.paymentSessionId || '',
      paymentUrl: cachedPaymentUrl,
      walletNumber: matched?.paymentWallet || '',
      method: matched?.paymentMethod || 'PayVerify অনলাইন',
      expiresAtIso: matched?.paymentSessionExpiresAt || '',
      pollStatus: initialStatus,
      paymentRef: matched?.paymentRef || undefined,
      redirectingToGateway: false,
      pollMessage:
        initialStatus === 'paid'
          ? 'পেমেন্ট নিশ্চিত হয়েছে এবং মিনিট যোগ করা হয়েছে।'
          : isCancelSignal
            ? 'পেমেন্ট বাতিল বা অসম্পূর্ণ হয়েছে — আপনার অর্ডারটি এখনো অপেক্ষমাণ (Pending) আছে এবং কোনো মিনিট যোগ হয়নি।'
            : 'পেমেন্ট যাচাই করা হচ্ছে (PayVerify সার্ভার নিশ্চিতকরণের অপেক্ষায়)...',
    });

    if (initialStatus === 'pending' && isSafeHttpsUrl(workerUrl)) {
      void pollWorkerBillingOrderStatus(workerUrl, orderId).then((res) => {
        if (!res.ok) return;
        setPaymentModal((prev) => {
          if (!prev || prev.orderId !== orderId) return prev;
          if (res.status === 'paid') {
            return {
              ...prev,
              pollStatus: 'paid',
              paymentRef: res.paymentRef || prev.paymentRef,
              pollMessage: 'অনলাইন পেমেন্ট নিশ্চিত হয়েছে।',
            };
          }
          if (res.status === 'expired') {
            return {
              ...prev,
              pollStatus: 'expired',
              pollMessage: res.message || 'পেমেন্ট সেশনের মেয়াদ শেষ হয়েছে।',
            };
          }
          if (res.status === 'failed') {
            return {
              ...prev,
              pollStatus: 'failed',
              pollMessage: res.message || 'পেমেন্ট ব্যর্থ হয়েছে।',
            };
          }
          return prev;
        });
      });
    }

    onClearBillingQueryParams?.();
  }, [
    loadingOrders,
    onClearBillingQueryParams,
    orders,
    paymentReturnOrderId,
    paymentReturnStatus,
    tenantId,
    workerUrl,
  ]);

  const mainPackages = useMemo(
    () => plans.filter((p) => normalizePlanType(p.type) !== 'topup'),
    [plans],
  );
  const topupPacks = useMemo(
    () => plans.filter((p) => normalizePlanType(p.type) === 'topup'),
    [plans],
  );
  const quickActions = useMemo(
    () => pickMerchantQuickActions(plans, orders),
    [plans, orders],
  );

  const minutesBalance = Math.max(0, Number(tenant?.minutesBalance) || 0);
  const hasPaidOrder = useMemo(
    () => orders.some((o) => o.status === 'paid' || o.status === 'manual-approved'),
    [orders],
  );
  const isTrialWallet =
    (tenant?.plan === 'trial' && !hasPaidOrder) ||
    (Boolean(tenant?.trialGranted) && !hasPaidOrder && tenant?.plan === 'trial');

  const trialCapacity = Math.max(tenant?.trialMinutesCredited ?? trialMinutes ?? 5, 1);
  const activeThreshold = isTrialWallet
    ? Math.max(1, Math.floor(trialCapacity * 0.35))
    : Math.max(
        LOW_BALANCE_THRESHOLD_MINUTES,
        autoRechargeEnabled ? autoRechargeThreshold : LOW_BALANCE_THRESHOLD_MINUTES,
      );
  const isZeroBalance = minutesBalance <= 0;
  const isLowBalance = minutesBalance > 0 && minutesBalance <= activeThreshold;

  // Balance ring capacity reference (last credited pack or trial cap)
  const ringCapacity = useMemo(() => {
    const lastCredited = orders.find(
      (o) => o.status === 'paid' || o.status === 'manual-approved',
    );
    const fromOrder =
      lastCredited && lastCredited.creditedMinutes > 0
        ? lastCredited.creditedMinutes
        : lastCredited?.planSnapshot?.totalMinutes || 0;
    const baseline = fromOrder > 0 ? fromOrder : trialCapacity;
    return Math.max(baseline, minutesBalance, 1);
  }, [orders, trialCapacity, minutesBalance]);

  const ringPercent = Math.min(100, Math.max(0, Math.round((minutesBalance / ringCapacity) * 100)));
  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringStrokeOffset = ringCircumference * (1 - ringPercent / 100);
  const ringStrokeColor = isZeroBalance
    ? '#E4572E'
    : isLowBalance
      ? '#E9A426'
      : isTrialWallet
        ? '#0E6B5C'
        : '#2FBF71';

  const soonestExpiry = useMemo(() => computeSoonestActiveExpiry(orders), [orders]);
  const usageMetrics = useMemo(
    () => computeRealUsageMetrics(calls, minutesBalance),
    [calls, minutesBalance],
  );
  const ledgerEntries = useMemo(
    () => buildUsageLedgerEntries(tenant, orders, calls, trialMinutes),
    [tenant, orders, calls, trialMinutes],
  );
  const filteredLedgerEntries = useMemo(() => {
    if (ledgerFilter === 'all') return ledgerEntries;
    return ledgerEntries.filter((e) => e.direction === ledgerFilter);
  }, [ledgerEntries, ledgerFilter]);

  const ledgerTotals = useMemo(() => {
    let totalCredited = 0;
    let totalUsed = 0;
    for (const item of ledgerEntries) {
      if (item.direction === 'credit') totalCredited += item.minutesDelta;
      else totalUsed += Math.abs(item.minutesDelta);
    }
    return {
      totalCredited: Math.round(totalCredited * 10) / 10,
      totalUsed: Math.round(totalUsed * 10) / 10,
    };
  }, [ledgerEntries]);

  const preferredAutoRechargePlan = useMemo(() => {
    if (!plans.length) return null;
    if (autoRechargePlanId) {
      const exact = plans.find((p) => p.planId === autoRechargePlanId || p.id === autoRechargePlanId);
      if (exact) return exact;
    }
    return quickActions.rebuyPlan ?? plans[0] ?? null;
  }, [plans, autoRechargePlanId, quickActions.rebuyPlan]);

  const handleDownloadLedgerCsv = () => {
    if (filteredLedgerEntries.length === 0) return;
    const header = ['তারিখ', 'ধরন', 'বিবরণ', 'রেফারেন্স', 'মিনিট পরিবর্তন', 'মূল্য (৳)'];
    const rows = filteredLedgerEntries.map((entry) => [
      formatBnDateTime(entry.timestampRaw),
      entry.direction === 'credit' ? 'ক্রেডিট' : 'খরচ',
      entry.title,
      entry.reference || '—',
      entry.minutesDelta > 0 ? `+${entry.minutesDelta}` : `${entry.minutesDelta}`,
      entry.amountBdt !== null ? String(entry.amountBdt) : '—',
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `xona-minute-ledger-${tenantId || 'tenant'}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const openPlanPurchase = (plan: BillingPlanRecord) => {
    setCreateOrderError(null);
    setConfirmPlan(plan);
  };

  const handlePersistAutoRecharge = async (next: {
    enabled: boolean;
    threshold: number;
    planId: string;
  }) => {
    if (!tenantId || !isOwner || savingAutoRecharge) return;
    setAutoRechargeError(null);
    setAutoRechargeSaved(false);
    setSavingAutoRecharge(true);
    try {
      const resolvedPlanId =
        next.planId ||
        quickActions.rebuyPlan?.planId ||
        mainPackages[0]?.planId ||
        null;
      await saveTenantBillingPreferences(db, tenantId, {
        autoRechargeEnabled: next.enabled,
        autoRechargeThresholdMinutes: next.threshold,
        autoRechargePlanId: resolvedPlanId,
      });
      setAutoRechargeSaved(true);
      window.setTimeout(() => setAutoRechargeSaved(false), 2600);
    } catch (err) {
      setAutoRechargeError(translateFirestoreBillingError(err, 'billing_prefs'));
    } finally {
      setSavingAutoRecharge(false);
    }
  };

  const startWorkerCheckout = async (orderId: string, plan: BillingPlanRecord) => {
    setTrxNoteInput('');
    setTrxNoteSaved(false);
    setTrxNoteError(null);

    let isPayVerifyOn = Boolean(paymentSettings?.payVerifyEnabled);
    if (loadingPaymentSettings) {
      try {
        const paySnap = await getDoc(doc(db, 'settings', 'payment'));
        if (paySnap.exists()) {
          const fresh = paySnap.data() as PaymentSettings;
          setPaymentSettings(fresh);
          setLoadingPaymentSettings(false);
          isPayVerifyOn = Boolean(fresh.payVerifyEnabled);
        }
      } catch {
        // Keep current state
      }
    }

    if (!isPayVerifyOn) {
      setPaymentModal({
        orderId,
        plan,
        sessionLoading: false,
        sessionError:
          'PayVerify অনলাইন পেমেন্ট গেটওয়ে বর্তমানে বন্ধ আছে। আপনার অর্ডার আইডি সংরক্ষিত হয়েছে — সাপোর্টে যোগাযোগ করে অথবা ম্যানুয়াল ভেরিফিকেশনের জন্য TrxID নোট দিয়ে পেমেন্ট সম্পন্ন করতে পারেন।',
        sessionNotConfigured: true,
        sessionId: '',
        paymentUrl: '',
        walletNumber: '',
        method: '',
        expiresAtIso: '',
        pollStatus: 'pending',
        pollMessage: null,
        redirectingToGateway: false,
      });
      return;
    }

    setPaymentModal({
      orderId,
      plan,
      sessionLoading: true,
      sessionError: null,
      sessionNotConfigured: false,
      sessionId: '',
      paymentUrl: '',
      walletNumber: '',
      method: '',
      expiresAtIso: '',
      pollStatus: 'pending',
      pollMessage: null,
      redirectingToGateway: false,
    });

    const origin =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('https://')
        ? window.location.origin
        : '';
    const returnUrl = origin
      ? `${origin}/app/billing?orderId=${encodeURIComponent(orderId)}&payment=return`
      : undefined;
    const cancelUrl = origin
      ? `${origin}/app/billing?orderId=${encodeURIComponent(orderId)}&payment=cancel`
      : undefined;

    const catalogPlan = plans.find(
      (p) => p.planId === plan.planId || p.id === plan.id,
    );
    const resolvedPriceBdt =
      Number(plan.priceBdt) > 0
        ? Number(plan.priceBdt)
        : Number(catalogPlan?.priceBdt || 0);
    const resolvedMinutes = Math.max(
      0,
      computeTotalPlanMinutes(plan.minutes, plan.bonusMinutes) ||
        (catalogPlan
          ? computeTotalPlanMinutes(catalogPlan.minutes, catalogPlan.bonusMinutes)
          : 0),
    );
    const amountPaisa = Math.round(resolvedPriceBdt * 100);
    const totalMinutes = resolvedMinutes;

    const sessionRes = await createWorkerBillingOrderSession(workerUrl, tenantId, orderId, {
      amountPaisa,
      minutes: totalMinutes,
      returnUrl,
      cancelUrl,
    });
    if (!sessionRes.ok) {
      setPaymentModal((prev) =>
        prev && prev.orderId === orderId
          ? {
              ...prev,
              sessionLoading: false,
              sessionError: sessionRes.message,
              sessionNotConfigured: sessionRes.notConfigured,
            }
          : prev,
      );
      return;
    }

    if (isSafeHttpsUrl(sessionRes.paymentUrl)) {
      saveSessionPaymentUrl(orderId, sessionRes.paymentUrl);
    }

    if (tenantId) {
      await Promise.race([
        attachWorkerSessionToPendingOrder(db, tenantId, orderId, {
          sessionId: sessionRes.sessionId,
          walletNumber: sessionRes.walletNumber,
          method: sessionRes.method,
          expiresAt: sessionRes.expiresAt,
        }).catch(() => undefined),
        new Promise<void>((resolve) => window.setTimeout(resolve, 900)),
      ]);
    }

    const hasHostedPaymentUrl = isSafeHttpsUrl(sessionRes.paymentUrl);
    const canTopLevelRedirect =
      hasHostedPaymentUrl &&
      typeof window !== 'undefined' &&
      window.self === window.top;

    setCountdownTick(Date.now());
    setPaymentModal((prev) =>
      prev && prev.orderId === orderId
        ? {
            ...prev,
            sessionLoading: false,
            sessionError: null,
            sessionNotConfigured: false,
            sessionId: sessionRes.sessionId,
            paymentUrl: sessionRes.paymentUrl,
            walletNumber: sessionRes.walletNumber,
            method: sessionRes.method,
            expiresAtIso: sessionRes.expiresAt,
            redirectingToGateway: canTopLevelRedirect,
          }
        : prev,
    );

    if (canTopLevelRedirect) {
      window.location.assign(sessionRes.paymentUrl);
    }
  };

  const handleConfirmPurchase = async () => {
    if (!confirmPlan || !tenantId || !user?.uid || creatingOrder) return;
    setCreateOrderError(null);
    setCreatingOrder(true);
    try {
      const orderId = await createPendingBillingOrder(db, {
        tenantId,
        tenantName: tenant?.businessName || 'ব্যবসা',
        createdByUid: user.uid,
        createdByEmail: user.email || tenant?.ownerEmail || null,
        plan: confirmPlan,
      });
      const chosenPlan = confirmPlan;
      setConfirmPlan(null);
      await startWorkerCheckout(orderId, chosenPlan);
    } catch (err) {
      setCreateOrderError(
        err instanceof Error ? err.message : 'অর্ডার তৈরি করা যায়নি। আবার চেষ্টা করুন।',
      );
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleResumePendingOrder = async (ord: BillingOrderRecord) => {
    const matchedPlan = plans.find((p) => p.planId === ord.planId || p.id === ord.planId);
    const snapMinutes = Number(ord.planSnapshot?.minutes) || 0;
    const snapBonus = Number(ord.planSnapshot?.bonusMinutes) || 0;
    const snapTotal = Number(ord.planSnapshot?.totalMinutes) || 0;
    const resolvedMinutes =
      snapMinutes > 0
        ? snapMinutes
        : snapTotal > 0
          ? Math.max(1, snapTotal - snapBonus)
          : matchedPlan?.minutes || 0;
    const resolvedBonus =
      snapMinutes > 0 ? snapBonus : snapTotal > 0 ? snapBonus : matchedPlan?.bonusMinutes || 0;
    const resolvedPriceBdt =
      Number(ord.amountBdt) > 0
        ? Number(ord.amountBdt)
        : Number(ord.planSnapshot?.priceBdt || matchedPlan?.priceBdt || 0);

    const fallbackPlan: BillingPlanRecord = {
      id: ord.planId,
      planId: ord.planId,
      name: ord.planSnapshot?.name || matchedPlan?.name || 'প্যাকেজ',
      minutes: resolvedMinutes,
      bonusMinutes: resolvedBonus,
      priceBdt: resolvedPriceBdt,
      validityDays: ord.planSnapshot?.validityDays ?? matchedPlan?.validityDays ?? 30,
      type: matchedPlan?.type || 'package',
      isActive: true,
      sortOrder: 0,
    };

    const existingExpMs = ord.paymentSessionExpiresAt
      ? Date.parse(ord.paymentSessionExpiresAt)
      : NaN;
    const hasLiveSession =
      Boolean(ord.paymentWallet || ord.paymentSessionId) &&
      Number.isFinite(existingExpMs) &&
      existingExpMs > Date.now();
    const cachedPaymentUrl = readSessionPaymentUrl(ord.orderId);

    if (hasLiveSession && paymentSettings?.payVerifyEnabled) {
      setTrxNoteInput(ord.tenantTrxNote || '');
      setTrxNoteSaved(false);
      setTrxNoteError(null);
      setCountdownTick(Date.now());
      setPaymentModal({
        orderId: ord.orderId,
        plan: fallbackPlan,
        sessionLoading: false,
        sessionError: null,
        sessionNotConfigured: false,
        sessionId: ord.paymentSessionId || '',
        paymentUrl: cachedPaymentUrl,
        walletNumber: ord.paymentWallet || '',
        method: ord.paymentMethod || 'মোবাইল ব্যাংকিং',
        expiresAtIso: ord.paymentSessionExpiresAt || '',
        pollStatus: 'pending',
        pollMessage: null,
        redirectingToGateway: false,
      });
      return;
    }

    await startWorkerCheckout(ord.orderId, fallbackPlan);
  };

  const handleRetryNewOrder = async () => {
    if (!paymentModal || !tenantId || !user?.uid) return;
    const planToRetry = paymentModal.plan;
    setPaymentModal(null);
    setConfirmPlan(planToRetry);
    setCreateOrderError(null);
  };

  const handleSaveTrxNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModal || !tenantId || savingTrxNote) return;
    setTrxNoteError(null);
    setTrxNoteSaved(false);

    if (!trxNoteInput.trim()) {
      setTrxNoteError('আপনার পাঠানো টাকার TrxID বা শেষ ৪ ডিজিট লিখুন।');
      return;
    }

    setSavingTrxNote(true);
    try {
      await saveTenantTrxNote(db, tenantId, paymentModal.orderId, trxNoteInput);
      setTrxNoteSaved(true);
    } catch (err) {
      setTrxNoteError(err instanceof Error ? err.message : 'নোট সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingTrxNote(false);
    }
  };

  const copyText = async (val: string, kind: 'wallet' | 'order') => {
    try {
      await navigator.clipboard.writeText(val);
      if (kind === 'wallet') {
        setCopiedWallet(true);
        window.setTimeout(() => setCopiedWallet(false), 2200);
      } else {
        setCopiedOrderId(true);
        window.setTimeout(() => setCopiedOrderId(false), 2200);
      }
    } catch {
      // Clipboard blocked
    }
  };

  const whatsappFallbackUrl = useMemo(() => {
    if (!paymentModal) return null;
    const msg = `হ্যালো Xona সাপোর্ট, আমার অর্ডার ${paymentModal.orderId} (${paymentModal.plan.name}, ${formatBnBdt(paymentModal.plan.priceBdt)}) রিচার্জ সম্পর্কে সাহায্য প্রয়োজন।`;
    return buildWhatsAppSupportUrl(paymentSettings?.supportWhatsApp, msg);
  }, [paymentModal, paymentSettings?.supportWhatsApp]);

  const hasActivePlans = plans.length > 0;

  return (
    <div className="space-y-8">
      {/* 1. WALLET HERO (Balance Ring + Low Warning + 3 Exhaustion/Quick Actions) */}
      <section className="relative overflow-hidden xona-glass-elevated p-5 sm:p-8 lg:p-9">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 h-64 w-64 rounded-full blur-3xl opacity-35 dark:opacity-50"
          style={{
            background:
              'radial-gradient(circle, rgba(233, 164, 38, 0.55) 0%, rgba(14, 107, 92, 0.35) 55%, transparent 72%)',
          }}
        />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          {/* Left: Balance Ring + Primary Metric */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-5 sm:gap-6">
            {/* Balance Ring */}
            <div className="relative h-28 w-28 shrink-0 self-start sm:self-center">
              <svg
                viewBox="0 0 112 112"
                className="h-full w-full -rotate-90"
                aria-hidden="true"
              >
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="8"
                  className="text-[#0E6B5C]/12 dark:text-[#FAF6F0]/12"
                />
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke={ringStrokeColor}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringStrokeOffset}
                  className="transition-all duration-500"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums leading-none">
                  {formatBnNumber(ringPercent)}%
                </span>
                <span className="mt-0.5 text-[10px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                  {isTrialWallet ? 'ট্রায়াল' : 'অবশিষ্ট'}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                <Wallet className="h-4 w-4 shrink-0" strokeWidth={1.9} />
                <span>মিনিট ওয়ালেট</span>
                {isTrialWallet && (
                  <span className="rounded-full border border-[#E9A426]/45 bg-[#E9A426]/16 px-2.5 py-0.5 text-[11px] font-bold text-[#8F5F09] dark:text-[#F6CB73]">
                    ট্রায়াল
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                  {formatBnNumber(minutesBalance)}
                </span>
                <span className="font-serif-bn text-lg sm:text-2xl font-bold text-[#355952] dark:text-[#B9CFC9]">
                  মিনিট অবশিষ্ট
                </span>
              </div>

              {/* Honest Expiry + Estimated Calls Line */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                {soonestExpiry && (
                  <span className="inline-flex items-center gap-1.5">
                    <Clock
                      className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0"
                      strokeWidth={1.9}
                    />
                    <span>
                      মেয়াদ শেষ:{' '}
                      <strong className="text-[#06231E] dark:text-[#FAF6F0] tabular-nums xona-digits">
                        {formatBnDateTime(new Date(soonestExpiry.expiresAtMs).toISOString())}
                      </strong>
                    </span>
                  </span>
                )}

                {usageMetrics.estimatedCallsLeft !== null &&
                usageMetrics.avgCallMinutes !== null ? (
                  <span className="inline-flex items-center gap-1.5">
                    <PhoneCall
                      className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0"
                      strokeWidth={1.9}
                    />
                    <span className="tabular-nums xona-digits">
                      আনুমানিক কল:{' '}
                      <strong className="text-[#06231E] dark:text-[#FAF6F0]">
                        ~{formatBnNumber(usageMetrics.estimatedCallsLeft)}টি
                      </strong>{' '}
                      <span className="text-xs opacity-85">
                        (গড় {formatBnNumber(usageMetrics.avgCallMinutes, 1)} মিনিট/কল)
                      </span>
                    </span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs opacity-85">
                    <PhoneCall
                      className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0"
                      strokeWidth={1.9}
                    />
                    <span>কল ডেটা তৈরি হলে গড় কলের হিসাব দেখা যাবে</span>
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right: 3 Quick Action Buttons (Re-buy Same / Upgrade Bigger / Small Top-up) */}
          {!loadingPlans && hasActivePlans ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2.5 shrink-0 lg:w-64">
              {quickActions.rebuyPlan && (
                <button
                  type="button"
                  onClick={() => openPlanPurchase(quickActions.rebuyPlan!)}
                  className="xona-btn-primary px-4 py-2.5 text-xs sm:text-sm justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <RotateCw className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
                    <span className="truncate">
                      একই প্যাকেজ আবার ({quickActions.rebuyPlan.name})
                    </span>
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
                </button>
              )}

              {quickActions.upgradePlan && (
                <button
                  type="button"
                  onClick={() => openPlanPurchase(quickActions.upgradePlan!)}
                  className="xona-btn-secondary px-4 py-2.5 text-xs sm:text-sm justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <TrendingUp className="h-3.5 w-3.5 shrink-0 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={2.1} />
                    <span className="truncate">
                      বড় প্যাকেজে আপগ্রেড ({quickActions.upgradePlan.name})
                    </span>
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2.1} />
                </button>
              )}

              {quickActions.topupPlan && (
                <button
                  type="button"
                  onClick={() => openPlanPurchase(quickActions.topupPlan!)}
                  className="inline-flex items-center justify-between gap-2 rounded-full border border-[#E9A426]/45 bg-[#E9A426]/12 px-4 py-2.5 text-xs sm:text-sm font-bold text-[#7A5105] dark:text-[#F6CB73] hover:bg-[#E9A426]/20 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Zap className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
                    <span className="truncate">
                      ছোট টপ-আপ (
                      {formatBnNumber(
                        computeTotalPlanMinutes(
                          quickActions.topupPlan.minutes,
                          quickActions.topupPlan.bonusMinutes,
                        ),
                      )}{' '}
                      মিনিট)
                    </span>
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2.1} />
                </button>
              )}
            </div>
          ) : (
            !loadingPlans && (
              <div className="rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-[#0E6B5C]/[0.06] dark:bg-[#06231E]/65 px-4 py-3 text-xs text-[#355952] dark:text-[#B9CFC9] max-w-xs shrink-0">
                বর্তমানে কোনো পেইড প্যাকেজ সক্রিয় নেই — নতুন প্যাকেজ প্রকাশ হলে এখান থেকেই রিচার্জ
                করা যাবে।
              </div>
            )
          )}
        </div>

        {/* Low / Zero Balance Alert inside Wallet Vessel */}
        {isZeroBalance && (
          <div className="relative z-10 mt-6 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/12 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FCA58B]">
            <div className="flex items-start gap-3">
              <ShieldAlert className="h-5 w-5 shrink-0 text-[#E4572E] mt-0.5" strokeWidth={2} />
              <div className="space-y-0.5">
                <p className="font-bold">মিনিট শেষ — AI কল সেবা বন্ধ আছে</p>
                <p className="opacity-90">
                  {!loadingPlans && !hasActivePlans
                    ? 'এই মুহূর্তে কোনো সক্রিয় মিনিট প্যাকেজ নেই। সাপোর্টের সাথে যোগাযোগ করে ম্যানুয়ালি মিনিট যোগ করতে পারেন অথবা নতুন প্যাকেজ যুক্ত হওয়ার অপেক্ষা করুন।'
                    : 'কল পুনরায় চালু করতে ওপরের বাটন থেকে একই প্যাকেজ আবার কিনুন, বড় প্যাকেজে আপগ্রেড করুন অথবা ছোট টপ-আপ প্যাক নিন।'}
                </p>
              </div>
            </div>
            {autoRechargeEnabled && preferredAutoRechargePlan && (
              <button
                type="button"
                onClick={() => openPlanPurchase(preferredAutoRechargePlan)}
                className="xona-btn-primary px-4 py-2 text-xs whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5" strokeWidth={2.2} />
                <span>
                  এক-ট্যাপ রিচার্জ: {preferredAutoRechargePlan.name} (
                  {formatBnBdt(preferredAutoRechargePlan.priceBdt)})
                </span>
              </button>
            )}
          </div>
        )}

        {isLowBalance && (
          <div className="relative z-10 mt-6 rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/14 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-[#704A03] dark:text-[#FBE2A8]">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className="h-5 w-5 shrink-0 text-[#D99117] dark:text-[#E9A426] mt-0.5"
                strokeWidth={2}
              />
              <div className="space-y-0.5">
                <p className="font-bold xona-digits tabular-nums">
                  মিনিট ব্যালান্স কম ({formatBnNumber(minutesBalance)} মিনিট বাকি)
                </p>
                <p className="opacity-90">
                  {!loadingPlans && !hasActivePlans
                    ? 'ব্যালান্স শূন্য হলে AI কল বন্ধ হয়ে যাবে। এখনো কোনো অনলাইন প্যাকেজ চালু না থাকায় প্রয়োজনে সাপোর্টে যোগাযোগ করুন।'
                    : autoRechargeEnabled && preferredAutoRechargePlan
                      ? `আপনার নির্ধারিত সতর্ক সীমা (${formatBnNumber(activeThreshold)} মিনিট) ছুঁয়েছে — এক ট্যাপে পছন্দের প্যাকেজ রিচার্জ করুন।`
                      : 'কল নিরবচ্ছিন্ন রাখতে এখনই একই প্যাকেজ আবার কিনুন, বড় প্যাকেজে আপগ্রেড করুন অথবা ছোট টপ-আপ নিন।'}
                </p>
              </div>
            </div>
            {autoRechargeEnabled && preferredAutoRechargePlan && (
              <button
                type="button"
                onClick={() => openPlanPurchase(preferredAutoRechargePlan)}
                className="xona-btn-primary px-4 py-2 text-xs whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5" strokeWidth={2.2} />
                <span>
                  এক-ট্যাপ রিচার্জ: {preferredAutoRechargePlan.name} (
                  {formatBnBdt(preferredAutoRechargePlan.priceBdt)})
                </span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* URL-BACKED BILLING SUB-TABS */}
      <nav
        aria-label="বিলিং সেকশন"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12"
      >
        {(
          [
            {
              id: 'packages' as const,
              label: 'প্যাকেজ ও রিচার্জ',
              count: plans.length,
              icon: CreditCard,
            },
            {
              id: 'ledger' as const,
              label: 'ব্যবহারের লেজার',
              count: ledgerEntries.length,
              icon: History,
            },
            {
              id: 'orders' as const,
              label: 'অর্ডার ও ইনভয়েস',
              count: orders.length,
              icon: Receipt,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 whitespace-nowrap px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-[#0E6B5C] dark:border-[#E9A426] text-[#0E6B5C] dark:text-[#E9A426]'
                  : 'border-transparent text-[#4C7169] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span>{tab.label}</span>
              <span className="xona-digits text-[11px] opacity-75">
                ({formatBnNumber(tab.count)})
              </span>
            </button>
          );
        })}
      </nav>

      {/* Plans Fetch Error Notice (honest Bangla reason if rules/network denied) */}
      {plansError && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FCA58B]"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 shrink-0 text-[#E4572E] mt-0.5" strokeWidth={2} />
            <p>{plansError}</p>
          </div>
          <button
            type="button"
            onClick={() => void retryPlans()}
            className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-xl border border-[#E4572E]/45 bg-white/80 dark:bg-[#06231E]/80 px-3 py-1.5 text-xs font-bold text-[#8F2407] dark:text-[#FCA58B] hover:border-[#E4572E] cursor-pointer shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
            <span>পুনরায় চেষ্টা করুন</span>
          </button>
        </div>
      )}

      {/* SUB-TAB 1: PACKAGES + TOP-UPS + AUTO-RECHARGE */}
      {activeSubTab === 'packages' && (
        <div className="space-y-8">
          <section id="xona-recharge-packs" className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  {loadingPaymentSettings
                    ? 'মিনিট রিচার্জ ও প্যাকেজ'
                    : paymentSettings?.payVerifyEnabled
                      ? 'অনলাইন পেমেন্ট (PayVerify) — যাচাইয়ের পর তাৎক্ষণিক মিনিট ক্রেডিট'
                      : 'অর্ডার ও ম্যানুয়াল পেমেন্ট অনুরোধ'}
                </p>
                <h2 className="mt-0.5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  মিনিট প্যাকেজসমূহ
                </h2>
              </div>
              {!loadingPaymentSettings && (
                paymentSettings?.payVerifyEnabled ? (
                  <span className="text-xs font-semibold text-[#1E8A50] dark:text-[#6EE7C8]">
                    স্বয়ংক্রিয় অনলাইন পেমেন্ট গেটওয়ে চালু আছে
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-[#D99117] dark:text-[#E9A426]">
                    অনলাইন গেটওয়ে বন্ধ আছে (অর্ডার তৈরি করে সাপোর্ট বা ম্যানুয়াল যাচাইয়ে নেওয়া যাবে)
                  </span>
                )
              )}
            </div>

            {highlightedPlanId && matchedPreselectedPlan && (
              <div className="rounded-2xl border border-[#E9A426]/65 bg-[#E9A426]/14 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs sm:text-sm text-[#06231E] dark:text-[#FAF6F0]">
                  <Sparkles className="h-4 w-4 text-[#D99117] dark:text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2.2} />
                  <div>
                    <p className="font-bold">
                      নির্বাচিত প্যাকেজ: {matchedPreselectedPlan.name} ({formatBnBdt(matchedPreselectedPlan.priceBdt)})
                    </p>
                    <p className="text-xs text-[#355952] dark:text-[#B9CFC9] mt-0.5">
                      নিচে আপনার নির্বাচিত প্যাকেজটি হাইলাইট করা হয়েছে — এখনই কিনতে বাটনে চাপ দিন।
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openPlanPurchase(matchedPreselectedPlan)}
                    className="xona-btn-primary px-4 py-2 text-xs cursor-pointer whitespace-nowrap"
                  >
                    <span>এখনই কিনুন</span>
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2.2} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setHighlightedPlanId(null)}
                    aria-label="হাইলাইট সরান"
                    className="rounded-full p-1.5 text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
                  >
                    <X className="h-4 w-4" strokeWidth={2} />
                  </button>
                </div>
              </div>
            )}

            {loadingPlans ? (
              <div className="xona-glass p-10 flex flex-col items-center justify-center gap-3 text-center">
                <Loader2
                  className="h-7 w-7 animate-spin text-[#0E6B5C] dark:text-[#E9A426]"
                  strokeWidth={2}
                />
                <p className="text-sm font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  মিনিট প্যাকেজ লোড হচ্ছে...
                </p>
              </div>
            ) : mainPackages.length === 0 && topupPacks.length === 0 ? (
              <div className="xona-glass p-10 text-center space-y-3">
                <CreditCard
                  className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#E9A426]/65"
                  strokeWidth={1.6}
                />
                <h3 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {plansError ? 'প্যাকেজ তালিকা লোড করা যায়নি' : 'কোনো সক্রিয় মিনিট প্যাকেজ নেই'}
                </h3>
                <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
                  {plansError
                    ? plansError
                    : 'এই মুহূর্তে কোনো মিনিট প্যাকেজ চালু করা হয়নি। সুপার অ্যাডমিন নতুন প্যাকেজ সক্রিয় করলে এখান থেকেই সরাসরি কিনতে পারবেন।'}
                </p>
                <button
                  type="button"
                  onClick={() => void retryPlans()}
                  className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>পুনরায় লোড করুন</span>
                </button>
              </div>
            ) : (
          mainPackages.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {mainPackages.map((plan) => (
                <PlanPricingCard
                  key={plan.id}
                  cardId={`xona-plan-card-${plan.id}`}
                  plan={plan}
                  mode="merchant"
                  variant="package"
                  selected={highlightedPlanId === plan.id}
                  onSelect={() => openPlanPurchase(plan)}
                />
              ))}
            </div>
          )
        )}
      </section>

      {/* 3. TOP-UP PACKS (ONLY WHEN ACTIVE) + AUTO-RECHARGE TOGGLE */}
      <section id="xona-topup-packs" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {topupPacks.length > 0 && (
          <div className="lg:col-span-7 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  তাৎক্ষণিক অতিরিক্ত মিনিট
                </p>
                <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ছোট টপ-আপ প্যাক
                </h2>
              </div>
              <Zap className="h-5 w-5 text-[#E9A426] shrink-0" strokeWidth={2} />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {topupPacks.map((pack) => (
                <PlanPricingCard
                  key={pack.id}
                  cardId={`xona-plan-card-${pack.id}`}
                  plan={pack}
                  mode="merchant"
                  variant="topup"
                  selected={highlightedPlanId === pack.id}
                  onSelect={() => openPlanPurchase(pack)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Auto-Recharge Preference Card */}
        <div
          className={`${
            topupPacks.length > 0 ? 'lg:col-span-5' : 'lg:col-span-12'
          } xona-glass p-5 sm:p-6 space-y-4`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                নিরবচ্ছিন্ন কল সুরক্ষা
              </p>
              <h2 className="mt-0.5 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                অটো-রিচার্জ রিমাইন্ডার ও শর্টকাট
              </h2>
            </div>

            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-1">
              <input
                type="checkbox"
                disabled={!isOwner || savingAutoRecharge}
                checked={autoRechargeEnabled}
                onChange={(e) => {
                  const nextEnabled = e.target.checked;
                  setAutoRechargeEnabled(nextEnabled);
                  void handlePersistAutoRecharge({
                    enabled: nextEnabled,
                    threshold: autoRechargeThreshold,
                    planId: autoRechargePlanId,
                  });
                }}
                aria-label="অটো-রিচার্জ সক্রিয় করুন"
                className="sr-only peer"
              />
              <div className="w-11 h-6 rounded-full bg-[#0E6B5C]/20 dark:bg-[#FAF6F0]/18 peer-checked:bg-[#0E6B5C] dark:peer-checked:bg-[#E9A426] transition-colors after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5" />
            </label>
          </div>

          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
            মিনিট নির্ধারিত সীমার নিচে নামলেই আপনার পছন্দের প্যাকেজটি এক-ট্যাপ অনলাইন রিচার্জের
            জন্য প্রস্তুত দেখাবে। কোনো অনুমতি ছাড়া স্বয়ংক্রিয় টাকা কাটা হয় না।
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label
                htmlFor="auto-recharge-threshold"
                className="block text-[11px] font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
              >
                সতর্ক সীমা (মিনিট)
              </label>
              <select
                id="auto-recharge-threshold"
                disabled={!isOwner || savingAutoRecharge}
                value={autoRechargeThreshold}
                onChange={(e) => {
                  const nextThreshold = Number(e.target.value) || LOW_BALANCE_THRESHOLD_MINUTES;
                  setAutoRechargeThreshold(nextThreshold);
                  void handlePersistAutoRecharge({
                    enabled: autoRechargeEnabled,
                    threshold: nextThreshold,
                    planId: autoRechargePlanId,
                  });
                }}
                className="xona-input text-xs py-2"
              >
                {AUTO_RECHARGE_THRESHOLDS.map((mins) => (
                  <option key={mins} value={mins}>
                    {formatBnNumber(mins)} মিনিটের নিচে
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="auto-recharge-plan"
                className="block text-[11px] font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
              >
                পছন্দের প্যাকেজ
              </label>
              <select
                id="auto-recharge-plan"
                disabled={!isOwner || savingAutoRecharge || plans.length === 0}
                value={autoRechargePlanId || quickActions.rebuyPlan?.planId || ''}
                onChange={(e) => {
                  const nextPlanId = e.target.value;
                  setAutoRechargePlanId(nextPlanId);
                  void handlePersistAutoRecharge({
                    enabled: autoRechargeEnabled,
                    threshold: autoRechargeThreshold,
                    planId: nextPlanId,
                  });
                }}
                className="xona-input text-xs py-2"
              >
                {plans.length === 0 ? (
                  <option value="">কোনো প্যাকেজ নেই</option>
                ) : (
                  plans.map((p) => (
                    <option key={p.id} value={p.planId}>
                      {p.name} ({formatBnBdt(p.priceBdt)})
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {!isOwner && (
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
              কেবল ব্যবসার মালিক অটো-রিচার্জ পছন্দ পরিবর্তন করতে পারবেন।
            </p>
          )}
          {autoRechargeError && (
            <p className="text-xs text-[#E4572E]" role="alert">
              {autoRechargeError}
            </p>
          )}
          {autoRechargeSaved && (
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2FBF71]">
              <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
              <span>অটো-রিচার্জ পছন্দ সংরক্ষিত হয়েছে।</span>
            </p>
          )}
        </div>
      </section>
        </div>
      )}

      {/* SUB-TAB 2: UNIFIED USAGE LEDGER (Credits + Trial + Call Deductions) */}
      {activeSubTab === 'ledger' && (
        <section className="xona-glass p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div>
              <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                মিনিট ব্যবহারের লেজার
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                রিচার্জ ক্রেডিট, ট্রায়াল মিনিট ও প্রতিটি কলের আসল মিনিট খরচের কালানুক্রমিক হিসাব
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={filteredLedgerEntries.length === 0}
                aria-disabled={filteredLedgerEntries.length === 0}
                onClick={handleDownloadLedgerCsv}
                title={
                  filteredLedgerEntries.length === 0
                    ? 'কোনো লেজার এন্ট্রি না থাকায় ডাউনলোড বন্ধ আছে'
                    : 'লেজার CSV ডাউনলোড করুন'
                }
                className={
                  filteredLedgerEntries.length === 0
                    ? 'inline-flex items-center gap-1.5 rounded-xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 bg-[#0E6B5C]/[0.05] dark:bg-[#FAF6F0]/[0.04] px-3 py-1.5 text-xs font-semibold text-[#6B857F] dark:text-[#7E9B94] opacity-65 cursor-not-allowed select-none'
                    : 'inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/24 dark:border-[#FAF6F0]/18 px-3 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer'
                }
              >
                <Download className="h-3.5 w-3.5" strokeWidth={2} />
                <span>CSV ডাউনলোড</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('call-history')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
              >
                <span>কল হিস্ট্রি</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-3.5">
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">আজকের খরচ</p>
              <p className="mt-1 text-xl sm:text-2xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                {formatBnNumber(
                  usageMetrics.todayMinutes,
                  usageMetrics.todayMinutes % 1 === 0 ? 0 : 1,
                )}{' '}
                <span className="text-xs font-normal text-[#4C7169] dark:text-[#B9CFC9]">
                  মিনিট
                </span>
              </p>
            </div>
            <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-3.5">
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">এই মাসের খরচ</p>
              <p className="mt-1 text-xl sm:text-2xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                {formatBnNumber(
                  usageMetrics.monthMinutes,
                  usageMetrics.monthMinutes % 1 === 0 ? 0 : 1,
                )}{' '}
                <span className="text-xs font-normal text-[#4C7169] dark:text-[#B9CFC9]">
                  মিনিট
                </span>
              </p>
            </div>
            <div className="rounded-2xl border border-[#2FBF71]/25 bg-[#2FBF71]/[0.06] p-3.5">
              <p className="text-[11px] text-[#1D7747] dark:text-[#7CE8AD]">মোট ক্রেডিট</p>
              <p className="mt-1 text-xl sm:text-2xl font-extrabold text-[#16653A] dark:text-[#7CE8AD] xona-digits tabular-nums">
                +{formatBnNumber(
                  ledgerTotals.totalCredited,
                  ledgerTotals.totalCredited % 1 === 0 ? 0 : 1,
                )}{' '}
                <span className="text-xs font-normal">মিনিট</span>
              </p>
            </div>
            <div className="rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/[0.07] p-3.5">
              <p className="text-[11px] text-[#7D5306] dark:text-[#F6CB73]">মোট কল খরচ</p>
              <p className="mt-1 text-xl sm:text-2xl font-extrabold text-[#7D5306] dark:text-[#F6CB73] xona-digits tabular-nums">
                -{formatBnNumber(
                  ledgerTotals.totalUsed,
                  ledgerTotals.totalUsed % 1 === 0 ? 0 : 1,
                )}{' '}
                <span className="text-xs font-normal">মিনিট</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all' as const, label: 'সব এন্ট্রি' },
                { id: 'credit' as const, label: 'ক্রেডিট (+)' },
                { id: 'debit' as const, label: 'কল খরচ (-)' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setLedgerFilter(f.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  ledgerFilter === f.id
                    ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                    : 'border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {loadingCalls || loadingOrders ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-center">
              <Loader2
                className="h-6 w-6 animate-spin text-[#0E6B5C] dark:text-[#E9A426]"
                strokeWidth={2}
              />
              <p className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                লেজার তথ্য লোড হচ্ছে...
              </p>
            </div>
          ) : filteredLedgerEntries.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <PhoneCall
                className="mx-auto h-7 w-7 text-[#0E6B5C]/40 dark:text-[#B9CFC9]/40"
                strokeWidth={1.6}
              />
              <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                এই ফিল্টারে এখনো কোনো লেজার এন্ট্রি নেই
              </p>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                কল চালু হলে বা মিনিট রিচার্জ করলে এখানে প্রতি মিনিটের পূর্ণ হিসাব দেখা যাবে।
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
              {filteredLedgerEntries.map((entry) => {
                const isCredit = entry.direction === 'credit';
                return (
                  <div
                    key={entry.id}
                    className="py-3 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          entry.kind === 'credit_trial'
                            ? 'bg-[#E9A426]/18 text-[#8F5F09] dark:text-[#F6CB73]'
                            : isCredit
                              ? 'bg-[#2FBF71]/16 text-[#1D884F] dark:text-[#6EE7C8]'
                              : 'bg-[#0E6B5C]/10 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]'
                        }`}
                      >
                        {entry.kind === 'credit_trial' ? (
                          <Sparkles className="h-4 w-4" strokeWidth={2} />
                        ) : isCredit ? (
                          <ArrowDownLeft className="h-4 w-4" strokeWidth={2.2} />
                        ) : entry.subtitle.startsWith('আউটবাউন্ড') ? (
                          <PhoneOutgoing className="h-3.5 w-3.5" strokeWidth={2} />
                        ) : (
                          <PhoneIncoming className="h-3.5 w-3.5" strokeWidth={2} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {entry.title}
                        </p>
                        <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits truncate">
                          {entry.subtitle} · {formatBnDateTime(entry.timestampRaw)}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0 xona-digits tabular-nums">
                      <p
                        className={`text-xs sm:text-sm font-extrabold ${
                          isCredit
                            ? 'text-[#1D884F] dark:text-[#6EE7C8]'
                            : 'text-[#06231E] dark:text-[#FAF6F0]'
                        }`}
                      >
                        {isCredit ? '+' : '-'}
                        {formatBnNumber(
                          Math.abs(entry.minutesDelta),
                          Math.abs(entry.minutesDelta) % 1 === 0 ? 0 : 1,
                        )}{' '}
                        মিনিট
                      </p>
                      {entry.amountBdt !== null && entry.amountBdt > 0 && (
                        <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                          {formatBnBdt(entry.amountBdt)}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 3: RECHARGE ORDERS & INVOICES */}
      {activeSubTab === 'orders' && (
        <section className="xona-glass p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div>
              <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                রিচার্জ অর্ডার ও ইনভয়েস
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                আপনার প্রতিটি অনলাইন রিচার্জ অর্ডারের লাইভ অবস্থা ও ইনভয়েস ডাউনলোড
              </p>
            </div>
            <Receipt className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" strokeWidth={1.8} />
          </div>

          {loadingOrders ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-center">
              <Loader2
                className="h-6 w-6 animate-spin text-[#0E6B5C] dark:text-[#E9A426]"
                strokeWidth={2}
              />
              <p className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                অর্ডার তালিকা লোড হচ্ছে...
              </p>
            </div>
          ) : orders.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <Receipt
                className="mx-auto h-8 w-8 text-[#0E6B5C]/40 dark:text-[#B9CFC9]/40"
                strokeWidth={1.6}
              />
              <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                এখনো কোনো রিচার্জ অর্ডার নেই
              </p>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                {hasActivePlans
                  ? 'প্যাকেজ ও রিচার্জ ট্যাব থেকে যেকোনো প্যাকেজ বেছে নিলে এখানে অর্ডার ও ইনভয়েস জমা হবে।'
                  : 'সুপার অ্যাডমিন প্যাকেজ প্রকাশ করলে এখান থেকে অর্ডার ও ইনভয়েস দেখতে পারবেন।'}
              </p>
              {hasActivePlans && (
                <button
                  type="button"
                  onClick={() => setSubTab('packages')}
                  className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                >
                  প্যাকেজ দেখুন
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {orders.map((ord) => {
                const meta = getOrderStatusMeta(ord.status);
                const statusColor =
                  meta.tone === 'emerald'
                    ? 'text-[#2FBF71]'
                    : meta.tone === 'amber'
                      ? 'text-[#D99117] dark:text-[#E9A426]'
                      : meta.tone === 'crimson'
                        ? 'text-[#E4572E]'
                        : 'text-[#5A7B74] dark:text-[#B9CFC9]';

                return (
                  <article
                    key={ord.orderId}
                    className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-4 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                            {ord.orderId}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className={`font-semibold ${statusColor}`}>{meta.label}</span>
                        </div>
                        <p className="mt-0.5 font-semibold text-sm text-[#06231E] dark:text-[#FAF6F0] truncate xona-digits tabular-nums">
                          {ord.planSnapshot.name} ({formatBnNumber(ord.planSnapshot.totalMinutes)}{' '}
                          মিনিট)
                        </p>
                      </div>

                      <div className="text-right shrink-0 xona-digits tabular-nums">
                        <p className="text-base font-extrabold text-[#06231E] dark:text-[#FAF6F0]">
                          {formatBnBdt(ord.amountBdt)}
                        </p>
                        <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                          {formatBnDateTime(ord.createdAt)}
                        </p>
                      </div>
                    </div>

                    {(ord.tenantTrxNote || ord.expiresAt || ord.manualNote) && (
                      <div className="text-xs text-[#4C7169] dark:text-[#B9CFC9] space-y-0.5">
                        {ord.tenantTrxNote && (
                          <p>
                            TrxID নোট: <span className="font-mono">{ord.tenantTrxNote}</span>
                          </p>
                        )}
                        {ord.expiresAt && (
                          <p>
                            মেয়াদ শেষ:{' '}
                            <span className="xona-digits tabular-nums">
                              {formatBnDateTime(ord.expiresAt)}
                            </span>
                          </p>
                        )}
                        {ord.manualNote && <p>নোট: {ord.manualNote}</p>}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {ord.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => void handleResumePendingOrder(ord)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#E9A426]/18 text-[#7D5306] dark:text-[#E9A426] px-3 py-1.5 text-xs font-bold hover:bg-[#E9A426]/28 transition-colors cursor-pointer"
                        >
                          <span>পেমেন্ট চালিয়ে যান</span>
                          <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
                        </button>
                      )}

                      {meta.isCredited && (
                        <>
                          <button
                            type="button"
                            onClick={() => downloadOrderInvoiceHtml(ord, tenant)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/24 dark:border-[#FAF6F0]/18 px-3 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" strokeWidth={1.9} />
                            <span>ইনভয়েস ডাউনলোড</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setReceiptOrder(ord)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E6B5C] text-[#FAF6F0] px-3 py-1.5 text-xs font-semibold hover:brightness-110 transition-all cursor-pointer"
                          >
                            <Receipt className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={1.9} />
                            <span>রসিদ দেখুন</span>
                          </button>
                        </>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* CONFIRM SHEET (Step 1 of Buy Flow -> creates XN-xxxxxx order BEFORE opening payment) */}
      {confirmPlan && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/80 backdrop-blur-sm sm:p-4"
          onClick={() => !creatingOrder && setConfirmPlan(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-[26px] sm:rounded-[24px] border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  রিচার্জ নিশ্চিত করুন
                </p>
                <h3 className="mt-1 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {confirmPlan.name}
                </h3>
              </div>
              <button
                type="button"
                disabled={creatingOrder}
                onClick={() => setConfirmPlan(null)}
                aria-label="বন্ধ করুন"
                className="rounded-full p-2 text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 p-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-[#4C7169] dark:text-[#B9CFC9]">মূল মিনিট</span>
                <span className="font-bold tabular-nums xona-digits">
                  {formatBnNumber(confirmPlan.minutes)} মিনিট
                </span>
              </div>
              {confirmPlan.bonusMinutes > 0 && (
                <div className="flex items-center justify-between text-[#0E6B5C] dark:text-[#E9A426]">
                  <span>বোনাস মিনিট</span>
                  <span className="font-bold tabular-nums xona-digits">
                    +{formatBnNumber(confirmPlan.bonusMinutes)} মিনিট
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[#4C7169] dark:text-[#B9CFC9]">মেয়াদ</span>
                <span className="font-semibold">
                  {formatBnValidityLabel(confirmPlan.validityDays)}
                </span>
              </div>
              <div className="pt-2.5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between text-base font-extrabold">
                <span>মোট প্রদেয়</span>
                <span className="text-xl text-[#0E6B5C] dark:text-[#E9A426] tabular-nums xona-digits">
                  {formatBnBdt(confirmPlan.priceBdt)}
                </span>
              </div>
            </div>

            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
              {paymentSettings?.payVerifyEnabled
                ? 'এগিয়ে গেলে আপনার জন্য একটি ইউনিক XN- অর্ডার নম্বর তৈরি হবে এবং PayVerify অনলাইন পেমেন্ট সেশন চালু হবে। পেমেন্ট যাচাইয়ের পর কেবল একবারই মিনিট যোগ হবে।'
                : 'অনলাইন পেমেন্ট গেটওয়ে বর্তমানে বন্ধ আছে। এগিয়ে গেলে একটি অপেক্ষমাণ (Pending) XN- অর্ডার তৈরি হবে — ম্যানুয়াল যাচাই ও অনুমোদনের পরই কেবল মিনিট যোগ হবে।'}
            </p>

            {createOrderError && (
              <p className="text-xs text-[#E4572E]" role="alert">
                {createOrderError}
              </p>
            )}

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={creatingOrder}
                onClick={() => setConfirmPlan(null)}
                className="xona-btn-secondary px-4 py-2.5 text-sm cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={creatingOrder}
                onClick={() => void handleConfirmPurchase()}
                className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
              >
                {creatingOrder ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>অর্ডার তৈরি হচ্ছে...</span>
                  </>
                ) : (
                  <span>পেমেন্টে এগিয়ে যান</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAYVERIFY PAYMENT PANEL (Talks ONLY to Xona Worker; polls every 5s; zero fake credit) */}
      {paymentModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/82 backdrop-blur-sm sm:p-4 overflow-y-auto">
          <div className="w-full sm:max-w-lg rounded-t-[26px] sm:rounded-[24px] border border-[#0E6B5C]/24 dark:border-[#FAF6F0]/16 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 sm:p-7 space-y-5 shadow-2xl my-auto">
            {/* Header */}
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-extrabold text-[#0E6B5C] dark:text-[#E9A426]">
                    {paymentModal.orderId}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText(paymentModal.orderId, 'order')}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-[#4C7169] hover:text-[#0E6B5C] dark:text-[#B9CFC9] cursor-pointer"
                  >
                    {copiedOrderId ? (
                      <Check className="h-3 w-3 text-[#2FBF71]" strokeWidth={2.2} />
                    ) : (
                      <Copy className="h-3 w-3" strokeWidth={1.9} />
                    )}
                    <span>কপি</span>
                  </button>
                </div>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums xona-digits">
                  {paymentModal.plan.name} — {formatBnBdt(paymentModal.plan.priceBdt)}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setPaymentModal(null)}
                aria-label="বন্ধ করুন"
                className="rounded-full p-2 text-[#4C7169] hover:bg-[#0E6B5C]/10 dark:text-[#B9CFC9] cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>

            {/* State 1: Paid Success */}
            {paymentModal.pollStatus === 'paid' ? (
              <div className="space-y-5 text-center py-4">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#2FBF71]/16 text-[#2FBF71]">
                  <CheckCircle2 className="h-9 w-9" strokeWidth={2} />
                </div>
                <div className="space-y-1.5">
                  <h4 className="font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    রিচার্জ সফল হয়েছে!
                  </h4>
                  <p className="text-sm text-[#355952] dark:text-[#B9CFC9]">
                    {paymentModal.pollMessage || 'আপনার ওয়ালেটে মিনিট যোগ করা হয়েছে।'}
                  </p>
                  <p className="text-lg font-extrabold text-[#0E6B5C] dark:text-[#E9A426] pt-1 tabular-nums xona-digits">
                    নতুন ব্যালান্স: {formatBnNumber(minutesBalance)} মিনিট
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPaymentModal(null)}
                  className="xona-btn-primary px-8 py-3 text-sm cursor-pointer"
                >
                  ঠিক আছে
                </button>
              </div>
            ) : paymentModal.pollStatus === 'expired' || paymentModal.pollStatus === 'failed' ? (
              /* State 2: Expired or Failed */
              <div className="space-y-4 py-2">
                <div className="rounded-2xl border border-[#E4572E]/35 bg-[#E4572E]/10 p-4 flex items-start gap-3 text-sm text-[#8F2407] dark:text-[#FCA58B]">
                  <ShieldAlert className="h-5 w-5 shrink-0 text-[#E4572E] mt-0.5" strokeWidth={2} />
                  <div className="space-y-1">
                    <p className="font-bold">
                      {paymentModal.pollStatus === 'expired'
                        ? 'পেমেন্ট সেশনের সময় শেষ'
                        : 'পেমেন্ট সম্পন্ন হয়নি'}
                    </p>
                    <p className="text-xs opacity-90">{paymentModal.pollMessage}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPaymentModal(null)}
                    className="xona-btn-secondary px-4 py-2.5 text-sm cursor-pointer"
                  >
                    বন্ধ করুন
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRetryNewOrder()}
                    className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
                  >
                    <RefreshCw className="h-4 w-4" strokeWidth={2} />
                    <span>নতুন অর্ডার তৈরি করুন</span>
                  </button>
                </div>
              </div>
            ) : paymentModal.sessionLoading ? (
              /* State 3: Loading Worker Session */
              <div className="py-10 text-center space-y-3">
                <Loader2
                  className="mx-auto h-8 w-8 animate-spin text-[#0E6B5C] dark:text-[#E9A426]"
                  strokeWidth={2}
                />
                <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  অনলাইন পেমেন্ট সেশন তৈরি হচ্ছে...
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  অনুগ্রহ করে অপেক্ষা করুন
                </p>
              </div>
            ) : paymentModal.sessionError ? (
              /* State 4: Honest Error / PayVerify Not Configured + Optional WhatsApp Fallback */
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/12 p-4 flex items-start gap-3 text-xs sm:text-sm text-[#6E4903] dark:text-[#FBE2A8]">
                  <ShieldAlert
                    className="h-5 w-5 shrink-0 text-[#D99117] dark:text-[#E9A426] mt-0.5"
                    strokeWidth={2}
                  />
                  <div className="space-y-1">
                    <p className="font-bold">
                      {paymentModal.sessionNotConfigured
                        ? 'স্বয়ংক্রিয় গেটওয়ে অনুপলব্ধ'
                        : 'পেমেন্ট সেশন তৈরি করা যায়নি'}
                    </p>
                    <p className="leading-relaxed opacity-95">{paymentModal.sessionError}</p>
                  </div>
                </div>

                {whatsappFallbackUrl && isSafeHttpsUrl(whatsappFallbackUrl) && (
                  <a
                    href={whatsappFallbackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2 w-full rounded-2xl bg-[#2FBF71] text-[#06231E] font-bold py-3 px-4 text-sm hover:brightness-105 transition-all"
                  >
                    <MessageCircle className="h-4 w-4" strokeWidth={2.2} />
                    <span>WhatsApp-এ সাপোর্টে যোগাযোগ করুন</span>
                    <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
                  </a>
                )}

                <form
                  onSubmit={handleSaveTrxNote}
                  className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 space-y-2.5"
                >
                  <label
                    htmlFor="fallback-trx-note"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
                  >
                    আগেই টাকা পাঠিয়ে থাকলে TrxID নোট সংরক্ষণ করুন (ঐচ্ছিক)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="fallback-trx-note"
                      type="text"
                      maxLength={160}
                      value={trxNoteInput}
                      onChange={(e) => setTrxNoteInput(e.target.value)}
                      placeholder="যেমন: ABC123XYZ"
                      className="xona-input font-mono text-xs py-2 placeholder:italic"
                    />
                    <button
                      type="submit"
                      disabled={savingTrxNote}
                      className="rounded-xl bg-[#0E6B5C] text-[#FAF6F0] px-4 py-2 text-xs font-semibold hover:brightness-110 cursor-pointer shrink-0 disabled:opacity-60"
                    >
                      {savingTrxNote ? 'সংরক্ষণ...' : 'টাকা পাঠিয়েছি'}
                    </button>
                  </div>
                  {trxNoteError && <p className="text-xs text-[#E4572E]">{trxNoteError}</p>}
                  {trxNoteSaved && (
                    <p className="text-xs text-[#2FBF71]">
                      TrxID নোট সংরক্ষিত হয়েছে — Admin যাচাই করে অনুমোদন দেবেন।
                    </p>
                  )}
                </form>

                <div className="flex items-center justify-end gap-2.5">
                  {(paymentSettings?.payVerifyEnabled || !paymentModal.sessionNotConfigured) && (
                    <button
                      type="button"
                      onClick={() =>
                        void startWorkerCheckout(paymentModal.orderId, paymentModal.plan)
                      }
                      className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>আবার চেষ্টা করুন</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPaymentModal(null)}
                    className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                  >
                    বন্ধ করুন
                  </button>
                </div>
              </div>
            ) : (
              /* State 5: Active PayVerify Payment Session */
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/[0.08] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      মাধ্যম: {paymentModal.method || 'মোবাইল ব্যাংকিং'}
                    </span>
                    {paymentModal.expiresAtIso && (
                      <span className="inline-flex items-center gap-1 font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums xona-digits">
                        <Clock className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
                        <span>{toBanglaNumber(countdown.label)}</span>
                      </span>
                    )}
                  </div>

                  {paymentModal.walletNumber && (
                    <div className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF6F0] dark:bg-[#06231E] border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                          পেমেন্ট ওয়ালেট নম্বর
                        </p>
                        <p className="font-mono text-lg font-extrabold tracking-wide text-[#06231E] dark:text-[#FAF6F0]">
                          {paymentModal.walletNumber}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText(paymentModal.walletNumber, 'wallet')}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/40 px-3 py-2 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:brightness-110 cursor-pointer shrink-0"
                      >
                        {copiedWallet ? (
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
                  )}

                  <div className="flex items-center justify-between text-xs text-[#355952] dark:text-[#B9CFC9]">
                    <span>ঠিক কত পাঠাবেন</span>
                    <span className="text-base font-extrabold text-[#06231E] dark:text-[#FAF6F0] tabular-nums xona-digits">
                      {formatBnBdt(paymentModal.plan.priceBdt)}
                    </span>
                  </div>

                  {isSafeHttpsUrl(paymentModal.paymentUrl) && (
                    <div className="space-y-2">
                      {paymentModal.redirectingToGateway && (
                        <div className="flex items-center justify-center gap-2 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                          <span>PayVerify পেমেন্ট পাতায় নিয়ে যাওয়া হচ্ছে...</span>
                        </div>
                      )}
                      <a
                        href={paymentModal.paymentUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="xona-btn-primary w-full py-3 text-sm"
                      >
                        <span>PayVerify পেমেন্ট পাতায় যান</span>
                        <ExternalLink className="h-4 w-4" strokeWidth={2} />
                      </a>
                    </div>
                  )}
                </div>

                {/* Live Polling Status */}
                <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 px-3.5 py-2.5 flex items-center gap-2.5 text-xs text-[#355952] dark:text-[#B9CFC9]">
                  <Loader2
                    className="h-4 w-4 animate-spin text-[#0E6B5C] dark:text-[#E9A426] shrink-0"
                    strokeWidth={2}
                  />
                  <span>
                    {paymentModal.pollMessage ||
                      'পেমেন্ট যাচাইয়ের জন্য অপেক্ষা করছি (প্রতি ৫ সেকেন্ডে স্বয়ংক্রিয় চেক হচ্ছে)...'}
                  </span>
                </div>

                {/* "টাকা পাঠিয়েছি" TrxID Note Form */}
                <form
                  onSubmit={handleSaveTrxNote}
                  className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 space-y-2.5"
                >
                  <label
                    htmlFor="live-trx-note"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
                  >
                    টাকা পাঠানোর পর TrxID নোট যোগ করুন (যাচাইয়ে সাহায্য করবে)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="live-trx-note"
                      type="text"
                      maxLength={160}
                      value={trxNoteInput}
                      onChange={(e) => setTrxNoteInput(e.target.value)}
                      placeholder="যেমন: ABC123XYZ"
                      className="xona-input font-mono text-xs py-2 placeholder:italic"
                    />
                    <button
                      type="submit"
                      disabled={savingTrxNote}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0E6B5C] text-[#FAF6F0] px-4 py-2 text-xs font-semibold hover:brightness-110 cursor-pointer shrink-0 disabled:opacity-60"
                    >
                      <Send className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>{savingTrxNote ? '...' : 'টাকা পাঠিয়েছি'}</span>
                    </button>
                  </div>
                  {trxNoteError && <p className="text-xs text-[#E4572E]">{trxNoteError}</p>}
                  {trxNoteSaved && (
                    <p className="text-xs text-[#2FBF71]">
                      TrxID নোট সংরক্ষিত হয়েছে। এটি কেবল যাচাইয়ের নোট—পেমেন্ট নিশ্চিত হলে তবেই মিনিট যোগ হবে।
                    </p>
                  )}
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PRINTABLE & DOWNLOADABLE RECEIPT MODAL */}
      <BillingReceiptModal
        order={receiptOrder}
        tenant={tenant}
        onClose={() => setReceiptOrder(null)}
      />
    </div>
  );
}
