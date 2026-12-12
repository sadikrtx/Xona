import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  History,
  Loader2,
  MessageCircle,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Receipt,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  attachWorkerSessionToPendingOrder,
  buildWhatsAppSupportUrl,
  computePlanPerMinuteRate,
  computeRealUsageMetrics,
  computeSoonestActiveExpiry,
  computeTotalPlanMinutes,
  createPendingBillingOrder,
  createWorkerBillingOrderSession,
  formatBdt,
  formatCountdownMmSs,
  formatEnDateTime,
  formatEnNumber,
  formatPerMinuteRate,
  formatValidityLabel,
  getOrderStatusMeta,
  isSafeHttpsUrl,
  LOW_BALANCE_THRESHOLD_MINUTES,
  markOrderExpiredIfPending,
  pollWorkerBillingOrderStatus,
  saveTenantTrxNote,
} from '../../lib/billingUtils';
import { parseDateValue } from '../../lib/callHistoryUtils';
import { db } from '../../lib/firebase';
import type {
  BillingOrderRecord,
  BillingPlanRecord,
  PaymentSettings,
  TenantCallRecord,
  TenantRecord,
  TenantTabId,
} from '../../types/xona';
import { BillingReceiptModal } from './BillingReceiptModal';

interface TenantBillingTabProps {
  tenant: TenantRecord | null;
  onNavigateTab: (tab: TenantTabId) => void;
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
}

function getOrderCreatedMs(ord: BillingOrderRecord): number {
  return parseDateValue(ord.createdAt)?.getTime() ?? 0;
}

export function TenantBillingTab({ tenant, onNavigateTab }: TenantBillingTabProps) {
  const { user } = useAuth();
  const { workerUrl } = useSiteSettings();
  const tenantId = tenant?.tenantId ?? '';

  // Active Plans
  const [plans, setPlans] = useState<BillingPlanRecord[]>([]);
  const [loadingPlans, setLoadingPlans] = useState(true);

  // Payment settings (settings/payment)
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings | null>(null);
  const [loadingPaymentSettings, setLoadingPaymentSettings] = useState(true);

  // Tenant Orders
  const [orders, setOrders] = useState<BillingOrderRecord[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);

  // Tenant Calls (for real usage analytics)
  const [calls, setCalls] = useState<TenantCallRecord[]>([]);
  const [loadingCalls, setLoadingCalls] = useState(true);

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

  // Printable Receipt Modal
  const [receiptOrder, setReceiptOrder] = useState<BillingOrderRecord | null>(null);

  const expiryMarkedRef = useRef<Set<string>>(new Set());

  // 1. Subscribe to active plans (single-field filter avoids composite index requirement)
  useEffect(() => {
    setLoadingPlans(true);
    const q = query(collection(db, 'plans'), where('isActive', '==', true));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BillingPlanRecord, 'id'>),
          }))
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
        setPlans(list);
        setLoadingPlans(false);
      },
      () => {
        setPlans([]);
        setLoadingPlans(false);
      },
    );
    return () => unsub();
  }, []);

  // 2. Subscribe to settings/payment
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

  // 3. Subscribe to tenants/{tenantId}/billingOrders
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

  // 4. Subscribe to tenants/{tenantId}/calls (for real usage breakdown)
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

  // 5. Watch Firestore order state changes in real time while payment modal is open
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

  // 6. Live 1s countdown ticker while payment modal has active expiry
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

  // 7. Auto-mark expired when countdown reaches 00:00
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

  // 8. Poll Xona Worker every 5s while pending & session started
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
                pollMessage: 'PayVerify পেমেন্ট নিশ্চিত হয়েছে।',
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
        setPaymentModal((prev) =>
          prev && prev.orderId === activeOrderId && prev.pollStatus === 'pending'
            ? { ...prev, pollMessage: null }
            : prev,
        );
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

  const minutesBalance = Math.max(0, Number(tenant?.minutesBalance) || 0);
  const isZeroBalance = minutesBalance <= 0;
  const isLowBalance = minutesBalance > 0 && minutesBalance < LOW_BALANCE_THRESHOLD_MINUTES;

  const soonestExpiry = useMemo(() => computeSoonestActiveExpiry(orders), [orders]);
  const usageMetrics = useMemo(
    () => computeRealUsageMetrics(calls, minutesBalance),
    [calls, minutesBalance],
  );

  const startWorkerCheckout = async (orderId: string, plan: BillingPlanRecord) => {
    setTrxNoteInput('');
    setTrxNoteSaved(false);
    setTrxNoteError(null);

    if (!paymentSettings?.payVerifyEnabled) {
      setPaymentModal({
        orderId,
        plan,
        sessionLoading: false,
        sessionError:
          'অনলাইন পেমেন্ট গেটওয়ে (PayVerify) বর্তমানে বন্ধ আছে। আপনার অর্ডার আইডি সংরক্ষিত হয়েছে — সাপোর্টে যোগাযোগ করে অথবা ম্যানুয়াল ভেরিফিকেশনে পেমেন্ট সম্পন্ন করতে পারেন।',
        sessionNotConfigured: true,
        sessionId: '',
        paymentUrl: '',
        walletNumber: '',
        method: '',
        expiresAtIso: '',
        pollStatus: 'pending',
        pollMessage: null,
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
    });

    const sessionRes = await createWorkerBillingOrderSession(workerUrl, tenantId, orderId);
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

    if (tenantId) {
      void attachWorkerSessionToPendingOrder(db, tenantId, orderId, {
        sessionId: sessionRes.sessionId,
        walletNumber: sessionRes.walletNumber,
        method: sessionRes.method,
        expiresAt: sessionRes.expiresAt,
      }).catch(() => {
        // Non-fatal UI attachment failure
      });
    }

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
          }
        : prev,
    );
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
    const fallbackPlan: BillingPlanRecord = {
      id: ord.planId,
      planId: ord.planId,
      name: ord.planSnapshot.name,
      minutes: ord.planSnapshot.minutes,
      bonusMinutes: ord.planSnapshot.bonusMinutes,
      priceBdt: ord.amountBdt,
      validityDays: ord.planSnapshot.validityDays,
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
        paymentUrl: '',
        walletNumber: ord.paymentWallet || '',
        method: ord.paymentMethod || 'মোবাইল ব্যাংকিং',
        expiresAtIso: ord.paymentSessionExpiresAt || '',
        pollStatus: 'pending',
        pollMessage: null,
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
    const msg = `হ্যালো Xona সাপোর্ট, আমার অর্ডার ${paymentModal.orderId} (${paymentModal.plan.name}, ${formatBdt(paymentModal.plan.priceBdt)}) রিচার্জ সম্পর্কে সাহায্য প্রয়োজন।`;
    return buildWhatsAppSupportUrl(paymentSettings?.supportWhatsApp, msg);
  }, [paymentModal, paymentSettings?.supportWhatsApp]);

  const scrollToPackages = () => {
    const el = document.getElementById('xona-recharge-packs');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-8">
      {/* 1. WALLET HERO (Big Balance Vessel) */}
      <section className="relative overflow-hidden xona-glass-elevated p-6 sm:p-8 lg:p-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 h-64 w-64 rounded-full blur-3xl opacity-35 dark:opacity-50"
          style={{
            background:
              'radial-gradient(circle, rgba(233, 164, 38, 0.55) 0%, rgba(14, 107, 92, 0.35) 55%, transparent 72%)',
          }}
        />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <Wallet className="h-4 w-4" strokeWidth={1.9} />
              <span>মিনিট ওয়ালেট</span>
            </div>

            <div className="flex flex-wrap items-baseline gap-3">
              <span className="font-mono text-5xl sm:text-6xl font-extrabold tracking-tight text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                {formatEnNumber(minutesBalance)}
              </span>
              <span className="font-serif-bn text-xl sm:text-2xl font-bold text-[#355952] dark:text-[#B9CFC9]">
                মিনিট অবশিষ্ট
              </span>
            </div>

            {/* Honest Expiry + Estimated Calls Line */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
              {soonestExpiry && (
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                  <span>
                    নিকটতম মেয়াদ শেষ:{' '}
                    <strong className="font-mono text-[#06231E] dark:text-[#FAF6F0]">
                      {formatEnDateTime(new Date(soonestExpiry.expiresAtMs).toISOString())}
                    </strong>
                  </span>
                </span>
              )}

              {usageMetrics.estimatedCallsLeft !== null && usageMetrics.avgCallMinutes !== null ? (
                <span className="inline-flex items-center gap-1.5">
                  <PhoneCall className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                  <span>
                    আনুমানিক কল:{' '}
                    <strong className="font-mono text-[#06231E] dark:text-[#FAF6F0]">
                      ~{formatEnNumber(usageMetrics.estimatedCallsLeft)}টি
                    </strong>{' '}
                    <span className="text-xs opacity-85">
                      (আপনার গড় {formatEnNumber(usageMetrics.avgCallMinutes, 1)} মিনিট/কল হিসেবে)
                    </span>
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs opacity-85">
                  <PhoneCall className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.9} />
                  <span>কল ডেটা তৈরি হলে গড় কলের হিসাব দেখা যাবে</span>
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col items-stretch sm:items-center lg:items-end gap-3 shrink-0">
            <button
              type="button"
              onClick={scrollToPackages}
              className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
            >
              <Sparkles className="h-4 w-4" strokeWidth={2} />
              <span>মিনিট রিচার্জ করুন</span>
            </button>
          </div>
        </div>

        {/* Low / Zero Balance Alert inside Wallet Vessel */}
        {isZeroBalance && (
          <div className="relative z-10 mt-6 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/12 px-4 py-3.5 flex items-start gap-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FCA58B]">
            <ShieldAlert className="h-5 w-5 shrink-0 text-[#E4572E] mt-0.5" strokeWidth={2} />
            <div className="space-y-0.5">
              <p className="font-bold">মিনিট শেষ — AI কল সেবা পজ আছে</p>
              <p className="opacity-90">
                নতুন ইনকামিং বা আউটবাউন্ড AI কল চালু রাখতে নিচের যেকোনো মিনিট প্যাক রিচার্জ করুন।
              </p>
            </div>
          </div>
        )}

        {isLowBalance && (
          <div className="relative z-10 mt-6 rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/14 px-4 py-3.5 flex items-start gap-3 text-xs sm:text-sm text-[#704A03] dark:text-[#FBE2A8]">
            <AlertTriangle className="h-5 w-5 shrink-0 text-[#D99117] dark:text-[#E9A426] mt-0.5" strokeWidth={2} />
            <div className="space-y-0.5">
              <p className="font-bold">মিনিট ব্যালান্স কম ({formatEnNumber(minutesBalance)} মিনিট বাকি)</p>
              <p className="opacity-90">
                ব্যালান্স শূন্য হলে AI কল বন্ধ হয়ে যাবে। কল নিরবচ্ছিন্ন রাখতে আগেই রিচার্জ করে রাখুন।
              </p>
            </div>
          </div>
        )}
      </section>

      {/* 2. RECHARGE PACKAGES */}
      <section id="xona-recharge-packs" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              PayVerify অনলাইন রিচার্জ
            </p>
            <h2 className="mt-0.5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              মিনিট প্যাকেজসমূহ
            </h2>
          </div>
          {!loadingPaymentSettings && paymentSettings && !paymentSettings.payVerifyEnabled && (
            <span className="text-xs font-semibold text-[#D99117] dark:text-[#E9A426]">
              অনলাইন গেটওয়ে সাময়িক বন্ধ (অর্ডার তৈরি করে ম্যানুয়াল সাপোর্টে নেওয়া যাবে)
            </span>
          )}
        </div>

        {loadingPlans ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="h-52 rounded-[20px] bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
            <div className="h-52 rounded-[20px] bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
            <div className="h-52 rounded-[20px] bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
          </div>
        ) : plans.length === 0 ? (
          <div className="xona-glass p-10 text-center space-y-2.5">
            <CreditCard
              className="mx-auto h-9 w-9 text-[#0E6B5C]/45 dark:text-[#E9A426]/65"
              strokeWidth={1.6}
            />
            <h3 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              প্যাকেজ শীঘ্রই আসছে
            </h3>
            <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
              এই মুহূর্তে কোনো সক্রিয় মিনিট প্যাকেজ প্রকাশিত হয়নি। নতুন প্যাকেজ যুক্ত হলে এখানে সরাসরি দেখাবে।
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {plans.map((plan) => {
              const totalMins = computeTotalPlanMinutes(plan.minutes, plan.bonusMinutes);
              const rate = computePlanPerMinuteRate(plan.minutes, plan.bonusMinutes, plan.priceBdt);
              const isHighlighted = Boolean(plan.badgeText?.trim());

              return (
                <article
                  key={plan.planId}
                  className={`p-6 flex flex-col justify-between xona-card-lift ${
                    isHighlighted ? 'xona-glass-elevated' : 'xona-glass'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 min-h-[20px]">
                      {plan.badgeText ? (
                        <span className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                          {plan.badgeText}
                        </span>
                      ) : (
                        <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                          মিনিট প্যাক
                        </span>
                      )}
                      <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                        {formatValidityLabel(plan.validityDays)}
                      </span>
                    </div>

                    <h3 className="mt-2 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {plan.name}
                    </h3>

                    <div className="mt-4 flex items-baseline justify-between gap-2">
                      <p className="font-mono text-3xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                        {formatBdt(plan.priceBdt)}
                      </p>
                      <p className="font-mono text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] tabular-nums">
                        {formatPerMinuteRate(rate)}
                      </p>
                    </div>

                    <div className="mt-4 pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 space-y-1.5 text-xs text-[#355952] dark:text-[#B9CFC9] tabular-nums">
                      <div className="flex items-center justify-between">
                        <span>মূল মিনিট</span>
                        <span className="font-mono font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          {formatEnNumber(plan.minutes)} মিনিট
                        </span>
                      </div>
                      {plan.bonusMinutes > 0 && (
                        <div className="flex items-center justify-between text-[#0E6B5C] dark:text-[#E9A426]">
                          <span>বোনাস মিনিট</span>
                          <span className="font-mono font-bold">
                            +{formatEnNumber(plan.bonusMinutes)} মিনিট
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between pt-1 font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                        <span>মোট পাবেন</span>
                        <span className="font-mono">{formatEnNumber(totalMins)} মিনিট</span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setCreateOrderError(null);
                      setConfirmPlan(plan);
                    }}
                    className="xona-btn-primary mt-6 w-full py-3 text-sm cursor-pointer"
                  >
                    <span>কিনুন</span>
                    <ArrowUpRight className="h-4 w-4" strokeWidth={2.2} />
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. USAGE RIVER + RECHARGE HISTORY */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Real Usage River (6 cols) */}
        <section className="lg:col-span-6 xona-glass p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div>
              <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                মিনিট খরচের হিসাব
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                আপনার আসল কলের ওপর ভিত্তি করে (সর্বশেষ ১০টি কল)
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('call-history')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer shrink-0"
            >
              <span>কল হিস্ট্রি</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-4">
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">আজকের খরচ</p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                {formatEnNumber(usageMetrics.todayMinutes, usageMetrics.todayMinutes % 1 === 0 ? 0 : 1)}{' '}
                <span className="text-xs font-normal text-[#4C7169] dark:text-[#B9CFC9]">মিনিট</span>
              </p>
            </div>
            <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-4">
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">এই মাসের খরচ</p>
              <p className="mt-1 font-mono text-2xl font-extrabold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                {formatEnNumber(usageMetrics.monthMinutes, usageMetrics.monthMinutes % 1 === 0 ? 0 : 1)}{' '}
                <span className="text-xs font-normal text-[#4C7169] dark:text-[#B9CFC9]">মিনিট</span>
              </p>
            </div>
          </div>

          {loadingCalls ? (
            <div className="space-y-2.5">
              <div className="h-12 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
              <div className="h-12 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
            </div>
          ) : usageMetrics.recentCalls.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <PhoneCall
                className="mx-auto h-7 w-7 text-[#0E6B5C]/40 dark:text-[#B9CFC9]/40"
                strokeWidth={1.6}
              />
              <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                এখনো কোনো কল রেকর্ড তৈরি হয়নি।
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
              {usageMetrics.recentCalls.map(({ call, minutesCharged }) => {
                const isOutbound = call.direction === 'outbound';
                const label =
                  call.customerName?.trim() ||
                  call.customerPhone?.trim() ||
                  (call.source === 'widget' ? 'ওয়েবসাইট ভিজিটর' : 'কাস্টমার কল');
                return (
                  <div
                    key={call.id}
                    className="py-3 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0E6B5C]/10 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
                        {isOutbound ? (
                          <PhoneOutgoing className="h-3.5 w-3.5" strokeWidth={2} />
                        ) : (
                          <PhoneIncoming className="h-3.5 w-3.5" strokeWidth={2} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {label}
                        </p>
                        <p className="font-mono text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                          {formatEnDateTime(call.startedAt ?? call.endedAt)}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0 font-mono tabular-nums">
                      <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        -{formatEnNumber(minutesCharged, minutesCharged % 1 === 0 ? 0 : 1)} মিনিট
                      </p>
                      <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                        {formatEnNumber(Math.max(0, Math.round(call.durationSeconds || 0)))}s
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recharge Orders & Receipts (6 cols) */}
        <section className="lg:col-span-6 xona-glass p-6 space-y-5">
          <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div>
              <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                রিচার্জ অর্ডার ও রসিদ
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                আপনার প্রতিটি রিচার্জ অর্ডারের লাইভ অবস্থা
              </p>
            </div>
            <History className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" strokeWidth={1.8} />
          </div>

          {loadingOrders ? (
            <div className="space-y-2.5">
              <div className="h-16 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
              <div className="h-16 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
            </div>
          ) : orders.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <Receipt
                className="mx-auto h-7 w-7 text-[#0E6B5C]/40 dark:text-[#B9CFC9]/40"
                strokeWidth={1.6}
              />
              <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                এখনো কোনো রিচার্জ অর্ডার নেই। ওপরে থেকে একটি প্যাকেজ বেছে নিন।
              </p>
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
                        <p className="mt-0.5 font-semibold text-sm text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {ord.planSnapshot.name} ({formatEnNumber(ord.planSnapshot.totalMinutes)} মিনিট)
                        </p>
                      </div>

                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <p className="text-base font-extrabold text-[#06231E] dark:text-[#FAF6F0]">
                          {formatBdt(ord.amountBdt)}
                        </p>
                        <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                          {formatEnDateTime(ord.createdAt)}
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
                            মেয়াদ শেষ: <span className="font-mono">{formatEnDateTime(ord.expiresAt)}</span>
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
                        <button
                          type="button"
                          onClick={() => setReceiptOrder(ord)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/24 dark:border-[#FAF6F0]/18 px-3 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
                        >
                          <Receipt className="h-3.5 w-3.5" strokeWidth={1.9} />
                          <span>রসিদ দেখুন</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>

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
                <span className="font-mono font-bold tabular-nums">
                  {formatEnNumber(confirmPlan.minutes)} মিনিট
                </span>
              </div>
              {confirmPlan.bonusMinutes > 0 && (
                <div className="flex items-center justify-between text-[#0E6B5C] dark:text-[#E9A426]">
                  <span>বোনাস মিনিট</span>
                  <span className="font-mono font-bold tabular-nums">
                    +{formatEnNumber(confirmPlan.bonusMinutes)} মিনিট
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-[#4C7169] dark:text-[#B9CFC9]">মেয়াদ</span>
                <span className="font-semibold">{formatValidityLabel(confirmPlan.validityDays)}</span>
              </div>
              <div className="pt-2.5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between text-base font-extrabold">
                <span>মোট প্রদেয়</span>
                <span className="font-mono text-xl text-[#0E6B5C] dark:text-[#E9A426] tabular-nums">
                  {formatBdt(confirmPlan.priceBdt)}
                </span>
              </div>
            </div>

            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
              এগিয়ে গেলে আপনার জন্য একটি ইউনিক <span className="font-mono font-semibold">XN-</span> অর্ডার নম্বর তৈরি হবে। কেবল PayVerify পেমেন্ট যাচাইয়ের পরই মিনিট যোগ হবে।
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
                    <span>{copiedOrderId ? 'কপি' : 'কপি'}</span>
                  </button>
                </div>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {paymentModal.plan.name} — {formatBdt(paymentModal.plan.priceBdt)}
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

            {/* State 1: Paid Success (Updated only when Worker or Super Admin confirmed!) */}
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
                  <p className="font-mono text-lg font-extrabold text-[#0E6B5C] dark:text-[#E9A426] pt-1 tabular-nums">
                    নতুন ব্যালান্স: {formatEnNumber(minutesBalance)} মিনিট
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
                  PayVerify পেমেন্ট সেশন তৈরি হচ্ছে...
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  অনুগ্রহ করে অপেক্ষা করুন
                </p>
              </div>
            ) : paymentModal.sessionError ? (
              /* State 4: Honest Error / PayVerify Not Configured + Optional WhatsApp Fallback */
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/12 p-4 flex items-start gap-3 text-xs sm:text-sm text-[#6E4903] dark:text-[#FBE2A8]">
                  <ShieldAlert className="h-5 w-5 shrink-0 text-[#D99117] dark:text-[#E9A426] mt-0.5" strokeWidth={2} />
                  <div className="space-y-1">
                    <p className="font-bold">স্বয়ংক্রিয় গেটওয়ে অনুপলব্ধ</p>
                    <p className="leading-relaxed opacity-95">{paymentModal.sessionError}</p>
                  </div>
                </div>

                {/* Optional WhatsApp Support Link */}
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

                {/* Still allow saving optional TrxID note for manual Super Admin review */}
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
                      placeholder="যেমন: bKash TrxID ABC123XYZ"
                      className="xona-input font-mono text-xs py-2"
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
                  {paymentSettings?.payVerifyEnabled && (
                    <button
                      type="button"
                      onClick={() => void startWorkerCheckout(paymentModal.orderId, paymentModal.plan)}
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
                {/* Wallet Number + Exact Amount + Countdown */}
                <div className="rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/[0.08] p-4 sm:p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      মাধ্যম: {paymentModal.method || 'মোবাইল ব্যাংকিং'}
                    </span>
                    {paymentModal.expiresAtIso && (
                      <span className="inline-flex items-center gap-1 font-mono font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                        <Clock className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
                        <span>{countdown.label}</span>
                      </span>
                    )}
                  </div>

                  {paymentModal.walletNumber && (
                    <div className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF6F0] dark:bg-[#06231E] border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                          পেমেন্ট ওয়ালেট নাম্বার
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
                    <span className="font-mono text-base font-extrabold text-[#06231E] dark:text-[#FAF6F0]">
                      {formatBdt(paymentModal.plan.priceBdt)}
                    </span>
                  </div>

                  {isSafeHttpsUrl(paymentModal.paymentUrl) && (
                    <a
                      href={paymentModal.paymentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="xona-btn-primary w-full py-3 text-sm"
                    >
                      <span>PayVerify পেমেন্ট পাতায় যান</span>
                      <ExternalLink className="h-4 w-4" strokeWidth={2} />
                    </a>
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

                {/* "টাকা পাঠিয়েছি" TrxID Note Form (NEVER credits minutes, only saves note) */}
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
                      placeholder="TrxID লিখুন..."
                      className="xona-input font-mono text-xs py-2"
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
                      TrxID নোট সংরক্ষিত হয়েছে। PayVerify নিশ্চিত করলেই স্বয়ংক্রিয়ভাবে মিনিট যোগ হবে।
                    </p>
                  )}
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PRINTABLE RECEIPT MODAL */}
      <BillingReceiptModal
        order={receiptOrder}
        tenant={tenant}
        onClose={() => setReceiptOrder(null)}
      />
    </div>
  );
}
