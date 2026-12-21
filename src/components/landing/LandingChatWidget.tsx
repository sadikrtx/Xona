import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Headphones,
  Loader2,
  MessageCircle,
  Package,
  Phone,
  PhoneCall,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { DEMO_TENANT_ID } from '../../lib/adminOpsUtils';
import {
  computeTotalPlanMinutes,
  formatBnBdt,
  formatBnNumber,
  isSafeHttpsUrl,
  pollWorkerBillingOrderStatus,
} from '../../lib/billingUtils';
import {
  attachDemoOrderPaymentSession,
  createDemoPendingOrder,
  createDemoWorkerPaymentSession,
  extractDemoOrderSignalsFromTranscript,
  getSellableDemoPlans,
  saveDemoOrderTrxNote,
  syncDemoOrderTranscript,
  type DemoPaymentWalletOption,
} from '../../lib/demoSalesUtils';
import {
  DEMO_VISITOR_QUOTA_EVENT,
  readVisitorDailyDemoCallCount,
  recordDemoSessionConnected,
  recordDemoSessionEnded,
} from '../../lib/demoUsageUtils';
import { db } from '../../lib/firebase';
import {
  buildSharedChatToCallGreetingInstruction,
  checkLandingChatRateLimit,
  checkLandingTicketRateLimit,
  createLandingChatCallbackTicket,
  MAX_LANDING_CHAT_MESSAGE_LENGTH,
  recordLandingChatMessage,
  sendLandingXadikChatMessage,
  tryPingLandingStaffRing,
  type LandingChatTurn,
} from '../../lib/landingChatUtils';
import { resolveChatbotSource } from '../../lib/supportAssistantUtils';
import { evaluatePublicDemoAvailability, getDhakaDateKey } from '../../lib/launchDefaults';
import type {
  BillingPlanRecord,
  ChatbotSource,
  DemoPackageOrderRecord,
  SupportPublicStatus,
} from '../../types/xona';
import { CallStage, type DemoSalesStageConfig } from '../call/CallStage';
import { VoiceOrb } from '../VoiceOrb';

type WidgetViewMode = 'chat' | 'call' | 'staff' | 'payment';

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  showOrderCta?: boolean;
  showStaffCta?: boolean;
  showDemoCallCta?: boolean;
}

const QUICK_CHIPS: Array<{ label: string; prompt: string }> = [
  { label: 'দাম কত?', prompt: 'দাম কত?' },
  { label: 'কিভাবে কাজ করে?', prompt: 'কিভাবে কাজ করে?' },
  { label: 'প্যাকেজ কিনতে চাই', prompt: 'প্যাকেজ কিনতে চাই' },
  { label: 'ফ্রি ট্রায়াল আছে?', prompt: 'ফ্রি ট্রায়াল আছে?' },
];

const VISITOR_ID_KEY = 'xona_demo_visitor_id';

function getLandingVisitorId(): string {
  try {
    const existing = window.localStorage.getItem(VISITOR_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) return existing;
    const rand =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const next = `v_${rand.slice(0, 32)}`;
    window.localStorage.setItem(VISITOR_ID_KEY, next);
    return next;
  } catch {
    return `v_${Date.now()}`;
  }
}

function createChatSessionId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 12);
  return `lchat_${Date.now()}_${rand}`;
}

export function LandingChatWidget() {
  const {
    siteName,
    workerUrl,
    activePlans,
    plansLoaded,
    plansError,
    retryPlans,
    trialMinutes,
    launchSettings,
    demoUsage,
  } = useSiteSettings();
  const { user } = useAuth();

  const [open, setOpen] = useState(false);
  const [viewMode, setViewMode] = useState<WidgetViewMode>('chat');
  const [chatEnabled, setChatEnabled] = useState(false);
  const [chatbotSource, setChatbotSource] = useState<ChatbotSource>('off');

  // Stable session ID per widget session -> deterministic orderId prevents duplicate orders
  const chatSessionIdRef = useRef<string>(createChatSessionId());
  const visitorIdRef = useRef<string>(getLandingVisitorId());
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const activeChatDemoSessionIdRef = useRef<string | null>(null);
  const usageRecordedForChatCallRef = useRef<string | null>(null);
  const [visitorCallsToday, setVisitorCallsToday] = useState<number>(() =>
    readVisitorDailyDemoCallCount(getDhakaDateKey()),
  );
  const [callSessionPermitted, setCallSessionPermitted] = useState(false);

  // Chat messages & input
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState(false);
  const [rateNotice, setRateNotice] = useState<string | null>(null);

  // In-chat package order card state (shared with demoOrders — no duplicates)
  const sellablePlans = useMemo(() => getSellableDemoPlans(activePlans), [activePlans]);
  const [orderCardOpen, setOrderCardOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<BillingPlanRecord | null>(null);
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [buyerEmail, setBuyerEmail] = useState('');
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<DemoPackageOrderRecord | null>(null);

  // In-chat online payment session state (never exposes internal gateway brand to visitors)
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentWallets, setPaymentWallets] = useState<DemoPaymentWalletOption[]>([]);
  const [paymentUrl, setPaymentUrl] = useState('');
  const [copiedWallet, setCopiedWallet] = useState<string | null>(null);
  const [trxInput, setTrxInput] = useState('');
  const [savingTrx, setSavingTrx] = useState(false);
  const [trxSaved, setTrxSaved] = useState(false);
  const [trxError, setTrxError] = useState<string | null>(null);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [paymentVerifiedPaid, setPaymentVerifiedPaid] = useState(false);

  // Staff callback / ring form state
  const [staffName, setStaffName] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffNote, setStaffNote] = useState('');
  const [submittingStaff, setSubmittingStaff] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [staffResult, setStaffResult] = useState<{
    ticketCode: string;
    rungStaff: boolean;
  } | null>(null);

  const paidAnnouncedRef = useRef(false);

  // Subscribe to non-secret settings/supportStatus (ZERO keys, ZERO XADIK URLs!)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'supportStatus'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<SupportPublicStatus>;
          const source = resolveChatbotSource(data);
          setChatbotSource(source);
          setChatEnabled(source !== 'off');
        } else {
          setChatbotSource('off');
          setChatEnabled(false);
        }
      },
      () => undefined,
    );
    return () => unsub();
  }, []);

  // Default selected plan from live Super Admin plans
  useEffect(() => {
    if (sellablePlans.length === 0) return;
    setSelectedPlan((prev) => {
      if (prev && sellablePlans.some((p) => p.id === prev.id)) return prev;
      return sellablePlans[0];
    });
  }, [sellablePlans]);

  // Initial Bangla welcome greeting once opened
  useEffect(() => {
    if (!open || messages.length > 0) return;
    setMessages([
      {
        id: 'welcome_landing',
        role: 'assistant',
        text: `আসসালামু আলাইকুম! আমি ${siteName} AI। আপনার ওয়েবসাইটে ২৪/৭ বাংলা AI ভয়েস কল, মিনিট প্যাকেজ বা অর্ডার নিয়ে যেকোনো প্রশ্ন করুন — অথবা উপরের কল বাটনে ট্যাপ করে সরাসরি কথা বলুন।`,
      },
    ]);
  }, [open, messages.length, siteName]);

  // Auto-scroll chat timeline
  useEffect(() => {
    if (!open || viewMode !== 'chat') return;
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, open, viewMode, typing, orderCardOpen, createdOrder]);

  // Auto-fill buyer & staff fields from what visitor typed in chat
  useEffect(() => {
    if (messages.length === 0 || sellablePlans.length === 0) return;
    const asTranscript = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => ({
        id: m.id,
        speaker: (m.role === 'user' ? 'customer' : 'ai') as 'customer' | 'ai',
        text: m.text,
      }));
    const signals = extractDemoOrderSignalsFromTranscript(asTranscript, sellablePlans);
    if (signals.matchedPlan && !createdOrder) {
      setSelectedPlan(signals.matchedPlan);
    }
    if (signals.customerName) {
      if (!buyerName) setBuyerName(signals.customerName);
      if (!staffName) setStaffName(signals.customerName);
    }
    if (signals.customerPhone) {
      if (!buyerPhone) setBuyerPhone(signals.customerPhone);
      if (!staffPhone) setStaffPhone(signals.customerPhone);
    }
    if (signals.customerEmail && !buyerEmail) {
      setBuyerEmail(signals.customerEmail);
    }
  }, [messages, sellablePlans, createdOrder, buyerName, buyerPhone, buyerEmail, staffName, staffPhone]);

  const demoTenantId = launchSettings.demoTenantId?.trim() || DEMO_TENANT_ID;
  const demoWidgetKey = launchSettings.demoWidgetKey?.trim() || '';
  const demoCapMinutes = Math.max(1, Math.min(15, launchSettings.demoCapMinutes || 2));
  const maxCallsPerVisitor = Math.max(
    1,
    Math.min(20, launchSettings.demoMaxCallsPerVisitorPerDay || 3),
  );
  const todayKey = useMemo(() => getDhakaDateKey(), [open]);
  const demoAvailability = useMemo(
    () =>
      evaluatePublicDemoAvailability({
        launchSettings,
        workerUrl,
        demoUsage,
        todayDateKey: todayKey,
      }),
    [launchSettings, workerUrl, demoUsage, todayKey],
  );
  const visitorQuotaExceeded = visitorCallsToday >= maxCallsPerVisitor;
  const canStartVoiceCall = Boolean(
    demoAvailability.available && demoWidgetKey && workerUrl.trim() && !visitorQuotaExceeded,
  );

  useEffect(() => {
    const syncVisitorQuota = () => {
      setVisitorCallsToday(readVisitorDailyDemoCallCount(todayKey));
    };
    syncVisitorQuota();
    window.addEventListener(DEMO_VISITOR_QUOTA_EVENT, syncVisitorQuota);
    window.addEventListener('storage', syncVisitorQuota);
    return () => {
      window.removeEventListener(DEMO_VISITOR_QUOTA_EVENT, syncVisitorQuota);
      window.removeEventListener('storage', syncVisitorQuota);
    };
  }, [todayKey, open]);

  const handleOpenVoiceCall = useCallback(() => {
    const freshCount = readVisitorDailyDemoCallCount(todayKey);
    setVisitorCallsToday(freshCount);
    const allowed = Boolean(
      demoAvailability.available &&
        demoWidgetKey &&
        workerUrl.trim() &&
        freshCount < maxCallsPerVisitor,
    );
    setCallSessionPermitted(allowed);
    activeChatDemoSessionIdRef.current = null;
    usageRecordedForChatCallRef.current = null;
    setViewMode('call');
  }, [demoAvailability.available, demoWidgetKey, maxCallsPerVisitor, todayKey, workerUrl]);

  const buildChatTranscriptText = useCallback(
    () =>
      messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => `${m.role === 'user' ? 'ভিজিটর' : `${siteName} AI`}: ${m.text}`)
        .join('\n'),
    [messages, siteName],
  );

  // Shared Chat -> Voice Call greeting instruction (carries chat history + visitor info into CallStage)
  const sharedCallConfig = useMemo<DemoSalesStageConfig>(() => {
    const historyTurns: LandingChatTurn[] = messages
      .filter((m): m is ChatMessageItem & { role: 'user' | 'assistant' } =>
        m.role === 'user' || m.role === 'assistant',
      )
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    return {
      enabled: true,
      demoTenantId,
      plans: sellablePlans,
      greetingInstruction: buildSharedChatToCallGreetingInstruction({
        siteName,
        plans: sellablePlans,
        chatHistory: historyTurns,
        selectedPlanName: selectedPlan?.name || null,
        visitorName: buyerName || staffName || null,
        visitorPhone: buyerPhone || staffPhone || null,
      }),
      chatContextTranscript: buildChatTranscriptText(),
    };
  }, [
    buildChatTranscriptText,
    buyerName,
    buyerPhone,
    demoTenantId,
    messages,
    selectedPlan?.name,
    sellablePlans,
    siteName,
    staffName,
    staffPhone,
  ]);

  // Verified server payment polling (paid ONLY when server verifies status === 'paid')
  const checkVerifiedPaymentStatus = useCallback(async () => {
    if (!createdOrder || paymentVerifiedPaid || !workerUrl.trim()) return;
    setCheckingPayment(true);
    try {
      const res = await pollWorkerBillingOrderStatus(workerUrl, createdOrder.orderId);
      if (res.ok && res.status === 'paid') {
        setPaymentVerifiedPaid(true);
        setCreatedOrder((prev) =>
          prev
            ? {
                ...prev,
                status: 'paid',
                paymentVerified: true,
                paymentRef: res.paymentRef || prev.paymentRef,
              }
            : prev,
        );
        if (!paidAnnouncedRef.current) {
          paidAnnouncedRef.current = true;
          setMessages((prev) => [
            ...prev,
            {
              id: `paid_${Date.now()}`,
              role: 'system',
              text: `অভিনন্দন! আপনার অর্ডার ${createdOrder.orderId} (${createdOrder.planSnapshot.name}, ${formatBnBdt(createdOrder.amountBdt)})-এর পেমেন্ট সফলভাবে যাচাই হয়েছে। আমাদের টিম দ্রুত আপনার অ্যাকাউন্ট চালু করে দেবে।`,
            },
          ]);
        }
      }
    } finally {
      setCheckingPayment(false);
    }
  }, [createdOrder, paymentVerifiedPaid, workerUrl]);

  useEffect(() => {
    if (!open || viewMode !== 'payment' || !createdOrder || paymentVerifiedPaid || !workerUrl.trim()) {
      return;
    }
    const id = window.setInterval(() => {
      void checkVerifiedPaymentStatus();
    }, 5000);
    return () => window.clearInterval(id);
  }, [checkVerifiedPaymentStatus, createdOrder, open, paymentVerifiedPaid, viewMode, workerUrl]);

  const handleSendChat = async (overrideText?: string) => {
    const raw = (overrideText ?? input).trim();
    if (!raw || typing) return;
    const clean = raw.slice(0, MAX_LANDING_CHAT_MESSAGE_LENGTH);

    const rateCheck = checkLandingChatRateLimit();
    if (!rateCheck.allowed) {
      setRateNotice(rateCheck.message || 'অনুগ্রহ করে একটু পরে আবার লিখুন।');
      return;
    }
    setRateNotice(null);
    recordLandingChatMessage();

    const userMsg: ChatMessageItem = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: clean,
    };

    const historyTurns: LandingChatTurn[] = messages
      .filter((m): m is ChatMessageItem & { role: 'user' | 'assistant' } =>
        m.role === 'user' || m.role === 'assistant',
      )
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setInput('');
    setTyping(true);

    try {
      const res = await sendLandingXadikChatMessage({
        workerUrl,
        chatEnabled,
        chatbotSource,
        siteName,
        trialMinutes,
        plans: sellablePlans,
        plansLoaded,
        message: clean,
        history: historyTurns,
        visitorId: visitorIdRef.current,
      });

      if (res.matchedPlan && !createdOrder) {
        setSelectedPlan(res.matchedPlan);
      }
      if (res.openOrderCard) {
        setOrderCardOpen(true);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          showOrderCta: res.openOrderCard && !createdOrder,
          showStaffCta: res.openStaffForm,
          showDemoCallCta: res.offerDemoCall,
        },
      ]);

      // Keep attached transcript fresh if an order already exists
      if (createdOrder && createdOrder.status === 'pending') {
        const nextTranscript = `${buildChatTranscriptText()}\nভিজিটর: ${clean}\n${siteName} AI: ${res.reply}`;
        void syncDemoOrderTranscript(
          db,
          createdOrder.orderId,
          nextTranscript,
          `ল্যান্ডিং চ্যাট অর্ডার — ${createdOrder.planSnapshot.name}`,
        );
      }
    } finally {
      setTyping(false);
    }
  };

  const handleConfirmChatOrder = async () => {
    if (creatingOrder || createdOrder) return;
    const plan = selectedPlan ?? sellablePlans[0] ?? null;
    if (!plan) {
      setOrderError('প্যাকেজ তালিকা এখনো লোড হয়নি — একটু পর আবার চেষ্টা করুন।');
      return;
    }

    setCreatingOrder(true);
    setOrderError(null);
    try {
      const transcript = buildChatTranscriptText();
      const order = await createDemoPendingOrder(db, {
        callSessionId: chatSessionIdRef.current,
        source: 'landing-chat',
        plan,
        customerName: buyerName,
        customerPhone: buyerPhone,
        customerEmail: buyerEmail || null,
        transcript,
        summary: `ল্যান্ডিং চ্যাট অর্ডার: ${plan.name} (${formatBnBdt(plan.priceBdt)})`,
      });

      setCreatedOrder(order);
      setOrderCardOpen(true);
      setMessages((prev) => [
        ...prev,
        {
          id: `ord_${Date.now()}`,
          role: 'system',
          text: `আপনার অর্ডার (${order.orderId}) অপেক্ষমাণ হিসেবে সংরক্ষিত হয়েছে — ${order.planSnapshot.name} (${formatBnBdt(order.amountBdt)})। এখনই বিকাশ/নগদ/রকেটে পরিশোধ করতে নিচের “পেমেন্ট করব” বাটনে ট্যাপ করুন।`,
        },
      ]);
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : 'অর্ডার তৈরি করা যায়নি।');
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleOpenInChatPayment = async () => {
    if (!createdOrder) return;
    setViewMode('payment');
    setPaymentError(null);
    setTrxError(null);

    // Avoid reopening if wallet session already loaded
    if (paymentWallets.length > 0 || paymentUrl) return;

    setPaymentLoading(true);
    try {
      const res = await createDemoWorkerPaymentSession(workerUrl, {
        demoTenantId,
        orderId: createdOrder.orderId,
        source: 'landing-chat',
        amountBdt: createdOrder.amountBdt,
        minutes: createdOrder.planSnapshot.totalMinutes,
        customerName: createdOrder.customerName,
        customerPhone: createdOrder.customerPhone,
        planId: createdOrder.planId,
      });

      if (!res.ok) {
        setPaymentError(res.message);
        return;
      }

      setPaymentWallets(res.wallets);
      setPaymentUrl(res.paymentUrl);
      const firstWallet = res.wallets[0]?.number || '';
      void attachDemoOrderPaymentSession(db, createdOrder.orderId, {
        sessionId: res.sessionId,
        walletNumber: firstWallet,
        method: res.method,
        expiresAt: res.expiresAt,
      }).catch(() => undefined);
    } finally {
      setPaymentLoading(false);
    }
  };

  const handleSubmitTrxId = async () => {
    if (!createdOrder || savingTrx) return;
    setSavingTrx(true);
    setTrxError(null);
    try {
      await saveDemoOrderTrxNote(db, createdOrder.orderId, trxInput);
      setTrxSaved(true);
      // Immediately check verified status once after saving TrxID note
      void checkVerifiedPaymentStatus();
    } catch (err) {
      setTrxError(err instanceof Error ? err.message : 'TrxID সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingTrx(false);
    }
  };

  const handleCopyNumber = async (num: string) => {
    try {
      await navigator.clipboard.writeText(num);
      setCopiedWallet(num);
      window.setTimeout(() => setCopiedWallet(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSubmitStaffRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingStaff) return;

    const ticketRate = checkLandingTicketRateLimit();
    if (!ticketRate.allowed) {
      setStaffError(ticketRate.message || 'অনুরোধ ইতিমধ্যে জমা হয়েছে।');
      return;
    }

    setSubmittingStaff(true);
    setStaffError(null);
    try {
      const transcript = buildChatTranscriptText();
      const { ticketCode, normalizedPhone } = await createLandingChatCallbackTicket(db, {
        visitorName: staffName,
        visitorPhone: staffPhone,
        visitorEmail: buyerEmail || null,
        note: staffNote,
        transcript,
        createdByUid: user?.uid ?? null,
      });

      const rungStaff = await tryPingLandingStaffRing(workerUrl, {
        demoTenantId,
        visitorName: staffName.trim(),
        visitorPhone: normalizedPhone,
        summary: staffNote.trim() || 'ল্যান্ডিং চ্যাট থেকে স্টাফের সাথে কথা বলার অনুরোধ',
        transcript,
      });

      setStaffResult({ ticketCode, rungStaff });
      setMessages((prev) => [
        ...prev,
        {
          id: `stf_${Date.now()}`,
          role: 'system',
          text: rungStaff
            ? `আমাদের স্টাফকে রিং করা হচ্ছে এবং আপনার কলব্যাক টিকেট (${ticketCode}) সংরক্ষিত হয়েছে। দ্রুতই ${normalizedPhone} নাম্বারে যোগাযোগ করা হবে।`
            : `আপনার কলব্যাক টিকেট (${ticketCode}) সফলভাবে জমা হয়েছে! আমাদের সাপোর্ট স্টাফ সম্পূর্ণ চ্যাটসহ বিষয়টি দেখে দ্রুত ${normalizedPhone} নাম্বারে যোগাযোগ করবেন।`,
          showDemoCallCta: true,
        },
      ]);
    } catch (err) {
      setStaffError(err instanceof Error ? err.message : 'অনুরোধ জমা দেওয়া যায়নি।');
    } finally {
      setSubmittingStaff(false);
    }
  };

  const safePaymentExternalUrl =
    paymentUrl && isSafeHttpsUrl(paymentUrl) ? paymentUrl : '';

  return (
    <>
      {/* FIXED BOTTOM-RIGHT CHAT LAUNCHER (SEPARATE FROM HERO DEMO ORB) */}
      <div className="fixed bottom-4 right-4 sm:bottom-6 sm:right-6 z-40">
        <button
          type="button"
          onClick={() => {
            setOpen((v) => !v);
          }}
          aria-expanded={open}
          aria-label={open ? `${siteName} AI চ্যাট বন্ধ করুন` : `${siteName} AI চ্যাট খুলুন`}
          className="group relative inline-flex items-center gap-2.5 rounded-full bg-gradient-to-br from-[#06231E] via-[#0A3A31] to-[#0E6B5C] text-[#FAF6F0] border border-[#E9A426]/60 px-4 py-3 sm:px-5 sm:py-3.5 shadow-[0_18px_42px_-10px_rgba(6,35,30,0.72)] hover:border-[#E9A426] hover:scale-[1.02] active:scale-[0.98] transition-all cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full bg-[#2FBF71] ring-2 ring-[#FAF6F0] dark:ring-[#06231E]"
          />
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E9A426]/20 text-[#E9A426]">
            {open ? (
              <X className="h-4 w-4" strokeWidth={2.4} />
            ) : (
              <MessageCircle className="h-4 w-4" strokeWidth={2.2} />
            )}
          </span>
          <div className="text-left leading-tight pr-0.5">
            <p className="text-xs sm:text-sm font-bold">{siteName} AI</p>
            <p className="text-[10px] text-[#C8DFD8] hidden sm:block">
              চ্যাট · কল · প্যাকেজ অর্ডার
            </p>
          </div>
        </button>
      </div>

      {/* MOBILE BOTTOM SHEET / PC SIDE PANEL */}
      <AnimatePresence>
        {open && (
          <motion.section
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={{ duration: 0.22 }}
            role="dialog"
            aria-label={`${siteName} AI চ্যাট অ্যাসিস্ট্যান্ট`}
            className="fixed inset-x-0 bottom-0 sm:inset-x-auto sm:bottom-[86px] sm:right-6 z-50 w-full sm:w-[420px] max-h-[88vh] sm:max-h-[min(680px,calc(100vh-110px))] flex flex-col rounded-t-[26px] sm:rounded-[24px] border border-[#0E6B5C]/30 dark:border-[#E9A426]/35 bg-[#FAF6F0] dark:bg-[#072620] text-[#06231E] dark:text-[#FAF6F0] shadow-[0_32px_80px_-16px_rgba(6,35,30,0.72)] overflow-hidden"
          >
            {/* WIDGET HEADER: Bot Name + Orb Avatar + Online Dot + CALL BUTTON */}
            <div className="relative shrink-0 bg-gradient-to-r from-[#06231E] via-[#0A2E27] to-[#0E6B5C] text-[#FAF6F0] px-4 py-3.5 border-b border-[#E9A426]/28">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {viewMode !== 'chat' ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCallSessionPermitted(false);
                        setViewMode('chat');
                      }}
                      aria-label="চ্যাটে ফিরে যান"
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FAF6F0]/10 border border-[#FAF6F0]/18 hover:border-[#E9A426] cursor-pointer"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                  ) : (
                    <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0A2E27] border border-[#E9A426]/45 shadow-inner overflow-hidden">
                      <VoiceOrb size="sm" mode="active" showWaveform={false} />
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="text-sm font-bold truncate leading-tight">
                        {siteName} AI
                      </p>
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#2FBF71]/18 border border-[#2FBF71]/40 px-2 py-0.5 text-[10px] font-bold text-[#7CE8AB]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#2FBF71] animate-pulse" />
                        অনলাইন
                      </span>
                    </div>
                    <p className="text-[11px] text-[#B9CFC9] truncate mt-0.5">
                      {viewMode === 'call'
                        ? 'AI-এর সাথে সরাসরি ভয়েস কল'
                        : viewMode === 'staff'
                          ? 'স্টাফ কলব্যাক ও রিং'
                          : viewMode === 'payment'
                            ? 'নিরাপদ অনলাইন পেমেন্ট'
                            : 'বাংলা AI ভয়েস ও প্যাকেজ সহায়তা'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {/* HEADER CALL BUTTON: starts AI voice call directly (disabled when demo not ready or visitor cap reached) */}
                  {viewMode !== 'call' &&
                    (canStartVoiceCall ? (
                      <button
                        type="button"
                        onClick={handleOpenVoiceCall}
                        aria-label="সরাসরি AI ভয়েস কল শুরু করুন"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#E9A426] text-[#06231E] px-3 py-2 text-xs font-extrabold shadow-sm hover:brightness-105 transition-all cursor-pointer"
                      >
                        <PhoneCall className="h-3.5 w-3.5" strokeWidth={2.4} />
                        <span>কল</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        title={
                          demoAvailability.available && visitorQuotaExceeded
                            ? `আজকের আপনার সর্বোচ্চ ${formatBnNumber(maxCallsPerVisitor)}টি ডেমো কলের সীমা পূর্ণ হয়েছে`
                            : demoAvailability.helperTextBn
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-[#FAF6F0]/18 bg-[#FAF6F0]/8 text-[#B9CFC9] px-2.5 py-2 text-[11px] font-bold opacity-65 cursor-not-allowed"
                      >
                        <PhoneCall className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>
                          {demoAvailability.available && visitorQuotaExceeded
                            ? 'কল (সীমা পূর্ণ)'
                            : 'কল (শীঘ্রই)'}
                        </span>
                      </button>
                    ))}

                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                    }}
                    aria-label="চ্যাট বন্ধ করুন"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#FAF6F0]/18 bg-[#FAF6F0]/8 text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* VIEW 1: CHAT + IN-CHAT ORDER CARD */}
            {viewMode === 'chat' && (
              <div className="flex-1 min-h-0 flex flex-col">
                <div
                  ref={chatScrollRef}
                  className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5 min-h-[280px]"
                >
                  {/* CHAT DISABLED NOTICE */}
                  {chatbotSource === 'off' && (
                    <div className="rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/10 p-3.5 text-center space-y-2">
                      <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        চ্যাটবট এই মুহূর্তে বন্ধ আছে
                      </p>
                      <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                        প্যাকেজ অর্ডার, কলব্যাক অনুরোধ বা লাইভ ডেমো কলের জন্য নিচের অপশনগুলো ব্যবহার করুন।
                      </p>
                      <button
                        type="button"
                        onClick={() => setViewMode('staff')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E6B5C] text-[#FAF6F0] px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                      >
                        <UserCheck className="h-3 w-3" />
                        <span>স্টাফ কলব্যাক ফর্ম</span>
                      </button>
                    </div>
                  )}

                  {/* QUICK-QUESTION CHIPS */}
                  {chatbotSource !== 'off' && (
                    <div className="flex flex-wrap gap-1.5 pb-1">
                      {QUICK_CHIPS.map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          disabled={typing}
                          onClick={() => void handleSendChat(chip.prompt)}
                          className="rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/30 bg-white dark:bg-[#0A2E27] px-2.5 py-1.5 text-[11px] font-semibold text-[#0A3A31] dark:text-[#EAE4D8] hover:border-[#E9A426] hover:bg-[#E9A426]/10 transition-colors cursor-pointer"
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* MESSAGE BUBBLES */}
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        msg.role === 'user' ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div
                        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                          msg.role === 'user'
                            ? 'bg-[#0E6B5C] text-[#FAF6F0] rounded-br-sm'
                            : msg.role === 'system'
                              ? 'bg-[#2FBF71]/14 border border-[#2FBF71]/40 text-[#0B5A34] dark:text-[#7CE8AB]'
                              : 'bg-white dark:bg-[#0A2E27] border border-[#06231E]/10 dark:border-[#FAF6F0]/12 text-[#06231E] dark:text-[#FAF6F0] rounded-bl-sm'
                        }`}
                      >
                        {msg.text}
                      </div>

                      {(msg.showOrderCta || msg.showStaffCta || msg.showDemoCallCta) && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {msg.showOrderCta && !createdOrder && (
                            <button
                              type="button"
                              onClick={() => setOrderCardOpen(true)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#E9A426] text-[#06231E] px-2.5 py-1 text-[11px] font-bold hover:brightness-105 cursor-pointer"
                            >
                              <Package className="h-3 w-3" />
                              <span>প্যাকেজ অর্ডার করুন</span>
                            </button>
                          )}
                          {msg.showStaffCta && (
                            <button
                              type="button"
                              onClick={() => setViewMode('staff')}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#06231E] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                            >
                              <UserCheck className="h-3 w-3" />
                              <span>স্টাফ কলব্যাক ফর্ম</span>
                            </button>
                          )}
                          {msg.showDemoCallCta && canStartVoiceCall && (
                            <button
                              type="button"
                              onClick={handleOpenVoiceCall}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/35 dark:border-[#E9A426]/40 px-2.5 py-1 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer"
                            >
                              <Phone className="h-3 w-3" />
                              <span>লাইভ ডেমো কল</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}

                  {/* TYPING INDICATOR */}
                  {typing && (
                    <div className="flex items-start">
                      <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm bg-white dark:bg-[#0A2E27] border border-[#06231E]/10 dark:border-[#FAF6F0]/12 px-3.5 py-2.5 text-xs text-[#4C6B63] dark:text-[#B9CFC9]">
                        <span className="inline-flex items-center gap-1">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#E9A426] animate-bounce" />
                          <span className="h-1.5 w-1.5 rounded-full bg-[#E9A426] animate-bounce [animation-delay:120ms]" />
                          <span className="h-1.5 w-1.5 rounded-full bg-[#E9A426] animate-bounce [animation-delay:240ms]" />
                        </span>
                        <span>{siteName} AI লিখছে…</span>
                      </div>
                    </div>
                  )}

                  {/* IN-CHAT PACKAGE ORDER CARD (OR LOADING/EMPTY/RETRY STATE) */}
                  {orderCardOpen && sellablePlans.length === 0 && (
                    <div className="rounded-2xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 bg-white dark:bg-[#0A2E27] p-3.5 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="inline-flex items-center gap-1.5 font-extrabold text-[#06231E] dark:text-[#E9A426]">
                          <Package className="h-3.5 w-3.5" />
                          <span>প্যাকেজ অর্ডার কার্ড</span>
                        </p>
                        <button
                          type="button"
                          onClick={() => setOrderCardOpen(false)}
                          className="text-[11px] text-[#6B867E] hover:text-[#E4572E] cursor-pointer"
                        >
                          লুকান
                        </button>
                      </div>
                      {!plansLoaded ? (
                        <div className="flex items-center gap-2 py-2 text-[#4C7169] dark:text-[#B9CFC9]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
                          <span>লাইভ মিনিট প্যাকেজ লোড হচ্ছে…</span>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                            {plansError ||
                              'এই মুহূর্তে কোনো পেইড মিনিট প্যাকেজ সক্রিয় নেই — চাইলে ফ্রি ট্রায়াল শুরু করতে বা পুনরায় লোড করতে পারেন।'}
                          </p>
                          <button
                            type="button"
                            onClick={() => void retryPlans()}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/40 px-3 py-1.5 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>পুনরায় লোড করুন</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {orderCardOpen && sellablePlans.length > 0 && (
                    <div className="rounded-2xl border border-[#E9A426]/55 bg-white dark:bg-[#0A2E27] p-3.5 space-y-3 shadow-[0_14px_34px_-14px_rgba(6,35,30,0.3)]">
                      <div className="flex items-center justify-between gap-2">
                        <p className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#06231E] dark:text-[#E9A426]">
                          <Package className="h-3.5 w-3.5" />
                          <span>
                            {createdOrder
                              ? `অর্ডার নিশ্চিত (${createdOrder.orderId})`
                              : 'প্যাকেজ অর্ডার কার্ড'}
                          </span>
                        </p>
                        {!createdOrder && (
                          <button
                            type="button"
                            onClick={() => setOrderCardOpen(false)}
                            className="text-[11px] text-[#6B867E] hover:text-[#E4572E] cursor-pointer"
                          >
                            লুকান
                          </button>
                        )}
                      </div>

                      {createdOrder ? (
                        /* CONFIRMED PENDING / PAID ORDER CARD WITH "পেমেন্ট করব" CTA */
                        <div className="space-y-2.5 text-xs">
                          <div className="rounded-xl bg-[#FAF6F0] dark:bg-[#06231E]/85 border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-3 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                                {createdOrder.planSnapshot.name}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  paymentVerifiedPaid
                                    ? 'bg-[#2FBF71]/20 text-[#146C3B] dark:text-[#7CE8AB]'
                                    : 'bg-[#E9A426]/20 text-[#8F5F09] dark:text-[#FFE094]'
                                }`}
                              >
                                {paymentVerifiedPaid ? 'পরিশোধিত' : 'অপেক্ষমাণ'}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                              {formatBnNumber(createdOrder.planSnapshot.totalMinutes)} মিনিট ·{' '}
                              <strong className="text-[#0E6B5C] dark:text-[#E9A426]">
                                {formatBnBdt(createdOrder.amountBdt)}
                              </strong>
                            </p>
                            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                              {createdOrder.customerName} · {createdOrder.customerPhone}
                            </p>
                          </div>

                          {!paymentVerifiedPaid && (
                            <button
                              type="button"
                              onClick={() => void handleOpenInChatPayment()}
                              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E9A426] text-[#06231E] py-2.5 text-xs font-extrabold shadow-sm hover:brightness-105 transition-all cursor-pointer"
                            >
                              <CreditCard className="h-3.5 w-3.5" />
                              <span>পেমেন্ট করব</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        /* LIVE PACKAGE PICKER + EDITABLE BUYER FORM */
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 gap-1.5">
                            {sellablePlans.map((plan) => {
                              const active = selectedPlan?.id === plan.id;
                              const totalMin = computeTotalPlanMinutes(
                                plan.minutes,
                                plan.bonusMinutes,
                              );
                              return (
                                <button
                                  key={plan.id}
                                  type="button"
                                  onClick={() => setSelectedPlan(plan)}
                                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-all cursor-pointer ${
                                    active
                                      ? 'border-[#0E6B5C] dark:border-[#E9A426] bg-[#0E6B5C]/10 dark:bg-[#E9A426]/14'
                                      : 'border-[#06231E]/12 dark:border-[#FAF6F0]/12 hover:border-[#0E6B5C]/40'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                                      {plan.name}
                                    </p>
                                    <p className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                                      {formatBnNumber(totalMin)} মিনিট
                                      {plan.validityDays > 0
                                        ? ` · ${formatBnNumber(plan.validityDays)} দিন`
                                        : ''}
                                    </p>
                                  </div>
                                  <span className="shrink-0 text-xs font-extrabold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                                    {formatBnBdt(plan.priceBdt)}
                                  </span>
                                </button>
                              );
                            })}
                          </div>

                          <div className="space-y-2">
                            <input
                              type="text"
                              value={buyerName}
                              onChange={(e) => setBuyerName(e.target.value)}
                              maxLength={120}
                              placeholder="আপনার নাম *"
                              className="w-full rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-2 text-xs focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426]"
                            />
                            <input
                              type="tel"
                              value={buyerPhone}
                              onChange={(e) => setBuyerPhone(e.target.value)}
                              maxLength={20}
                              placeholder="মোবাইল নাম্বার (01XXXXXXXXX) *"
                              className="w-full rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-2 text-xs focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426]"
                            />
                            <input
                              type="email"
                              value={buyerEmail}
                              onChange={(e) => setBuyerEmail(e.target.value)}
                              maxLength={160}
                              placeholder="ইমেইল (ঐচ্ছিক)"
                              className="w-full rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-2 text-xs focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426]"
                            />
                          </div>

                          {orderError && (
                            <p className="text-[11px] font-semibold text-[#E4572E]">{orderError}</p>
                          )}

                          <button
                            type="button"
                            disabled={creatingOrder}
                            onClick={() => void handleConfirmChatOrder()}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#06231E] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] py-2.5 text-xs font-extrabold hover:brightness-105 transition-all cursor-pointer disabled:opacity-55"
                          >
                            {creatingOrder ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {creatingOrder ? 'অর্ডার তৈরি হচ্ছে…' : 'অর্ডার নিশ্চিত করুন'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* INPUT BAR */}
                <div className="shrink-0 border-t border-[#06231E]/10 dark:border-[#FAF6F0]/12 bg-white/95 dark:bg-[#06231E]/95 p-2.5 space-y-1.5">
                  {rateNotice && (
                    <p className="text-[11px] font-semibold text-[#E4572E] px-1">{rateNotice}</p>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (chatbotSource === 'off') return;
                      void handleSendChat();
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={input}
                      onChange={(e) => setInput(e.target.value.slice(0, MAX_LANDING_CHAT_MESSAGE_LENGTH))}
                      maxLength={MAX_LANDING_CHAT_MESSAGE_LENGTH}
                      placeholder={
                        chatbotSource === 'off'
                          ? 'চ্যাটবট এই মুহূর্তে বন্ধ আছে…'
                          : 'আপনার প্রশ্ন লিখুন…'
                      }
                      disabled={typing || chatbotSource === 'off'}
                      className="flex-1 min-w-0 rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#0A2E27] px-3 py-2.5 text-xs text-[#06231E] dark:text-[#FAF6F0] placeholder:text-[#6B867E] focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426] disabled:opacity-55"
                    />
                    <button
                      type="submit"
                      disabled={typing || chatbotSource === 'off' || !input.trim()}
                      aria-label="বার্তা পাঠান"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C] text-[#FAF6F0] hover:bg-[#0A574B] transition-colors cursor-pointer disabled:opacity-45"
                    >
                      {typing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-4 w-4" />
                      )}
                    </button>
                  </form>
                  <div className="flex items-center justify-between px-1 text-[10px] text-[#5B7770] dark:text-[#9CB7B0]">
                    <span>
                      {input.length > 380
                        ? `${formatBnNumber(input.length)}/${formatBnNumber(MAX_LANDING_CHAT_MESSAGE_LENGTH)}`
                        : `${siteName} AI · নিরাপদ ও দ্রুত`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOrderCardOpen((v) => !v)}
                      className="font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                    >
                      {createdOrder ? 'আমার অর্ডার' : 'প্যাকেজ কিনুন'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* VIEW 2: EMBEDDED AI VOICE CALL (SHARES CHAT CONVERSATION CONTEXT!) */}
            {viewMode === 'call' && (
              <div className="flex-1 min-h-0 overflow-y-auto bg-[#06231E] text-[#FAF6F0] flex flex-col">
                <div className="shrink-0 px-3.5 py-2 bg-[#0A2E27] border-b border-[#E9A426]/20 flex items-center justify-between gap-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 text-[#7CE8AB] font-semibold">
                    <Sparkles className="h-3 w-3 text-[#E9A426]" />
                    চ্যাটের কথোপকথনসহ সরাসরি বাংলা AI কল
                  </span>
                  <span className="text-[#E9A426] font-bold tabular-nums">
                    সর্বোচ্চ {formatBnNumber(demoCapMinutes)} মি.
                  </span>
                </div>

                {!callSessionPermitted &&
                (!demoAvailability.available ||
                  !demoWidgetKey ||
                  !workerUrl.trim() ||
                  visitorQuotaExceeded) ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-3">
                    <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E9A426]/16 border border-[#E9A426]/35 text-[#E9A426]">
                      <Phone className="h-5 w-5" />
                    </div>
                    <h3 className="text-sm font-bold">
                      {demoAvailability.available && visitorQuotaExceeded
                        ? 'আজকের আপনার ডেমো কল সীমা পূর্ণ হয়েছে'
                        : 'লাইভ ডেমো কল এই মুহূর্তে বিরতিতে আছে'}
                    </h3>
                    <p className="text-xs text-[#B9CFC9] leading-relaxed max-w-xs">
                      {demoAvailability.available && visitorQuotaExceeded
                        ? `প্রতিদিন একজন ভিজিটর সর্বোচ্চ ${formatBnNumber(maxCallsPerVisitor)}টি পাবলিক ডেমো কল করতে পারেন। অনুগ্রহ করে চ্যাটে প্রশ্ন করুন বা ফ্রি অ্যাকাউন্ট খুলুন।`
                        : demoAvailability.helperTextBn ||
                          'অনুগ্রহ করে চ্যাটে আপনার প্রশ্ন লিখুন — AI আপনাকে সাহায্য করবে।'}
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCallSessionPermitted(false);
                          setViewMode('chat');
                        }}
                        className="rounded-xl bg-[#E9A426] text-[#06231E] px-4 py-2 text-xs font-bold cursor-pointer"
                      >
                        চ্যাটে ফিরে যান
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 min-h-[430px]">
                    <CallStage
                      widgetKey={demoWidgetKey}
                      workerUrl={workerUrl}
                      businessName={siteName}
                      botName={`${siteName} AI`}
                      welcomeText={`আসসালামু আলাইকুম — এখনই ${siteName} AI-এর সাথে সংযুক্ত হচ্ছে।`}
                      mode="customer-widget"
                      demoMode={true}
                      autoStart={true}
                      hideManualHandoffButton={true}
                      demoSalesConfig={sharedCallConfig}
                      inOfficeHours={true}
                      maxCapSeconds={demoCapMinutes * 60}
                      callerName={buyerName || staffName || undefined}
                      callerPhone={buyerPhone || staffPhone || undefined}
                      onCallConnected={() => {
                        usageRecordedForChatCallRef.current = null;
                        void recordDemoSessionConnected(db, {
                          widgetKey: demoWidgetKey,
                          tenantId: demoTenantId,
                          todayKey,
                        }).then(({ sessionId, nextVisitorCallCount }) => {
                          activeChatDemoSessionIdRef.current = sessionId;
                          setVisitorCallsToday(nextVisitorCallCount);
                        });
                      }}
                      onCallEnded={(summary) => {
                        const sessionId = activeChatDemoSessionIdRef.current;
                        const shouldRecord = Boolean(
                          sessionId && usageRecordedForChatCallRef.current !== sessionId,
                        );
                        if (shouldRecord && sessionId) {
                          usageRecordedForChatCallRef.current = sessionId;
                          void recordDemoSessionEnded(db, {
                            sessionId,
                            durationSeconds: summary.durationSeconds,
                            capMinutes: demoCapMinutes,
                            todayKey,
                          });
                        }

                        const callSnippet = summary.transcript
                          .slice(-4)
                          .map(
                            (t) =>
                              `${t.speaker === 'ai' ? `${siteName} AI` : 'আপনি'}: ${t.text}`,
                          )
                          .join('\n');
                        setMessages((prev) => [
                          ...prev,
                          {
                            id: `call_end_${Date.now()}`,
                            role: 'system',
                            text: `ভয়েস কল সম্পন্ন (${formatBnNumber(Math.max(1, summary.durationSeconds))} সেকেন্ড)${
                              callSnippet ? `\n${callSnippet}` : ''
                            }`,
                            showOrderCta: !createdOrder,
                          },
                        ]);
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* VIEW 3: STAFF CALLBACK / RING REQUEST */}
            {viewMode === 'staff' && (
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
                <div className="rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/10 dark:bg-[#0A2E27] p-4 space-y-1.5">
                  <p className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#06231E] dark:text-[#E9A426]">
                    <Headphones className="h-4 w-4" />
                    <span>স্টাফের সাথে সরাসরি কথা বলুন</span>
                  </p>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                    আপনার নাম ও ১১ সংখ্যার মোবাইল নাম্বার দিন — আমাদের টিমের কাছে আপনার চ্যাটের পুরো বিবরণসহ তাৎক্ষণিক অনুরোধ পৌঁছে যাবে।
                  </p>
                </div>

                {staffResult ? (
                  <div className="rounded-2xl border border-[#2FBF71]/40 bg-[#2FBF71]/12 p-4 space-y-3">
                    <div className="flex items-start gap-2.5 text-xs text-[#0B5A34] dark:text-[#7CE8AB]">
                      <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-extrabold text-sm">
                          অনুরোধ গৃহীত হয়েছে ({staffResult.ticketCode})
                        </p>
                        <p className="leading-relaxed">
                          {staffResult.rungStaff
                            ? 'আমাদের সাপোর্ট স্টাফকে রিং করা হচ্ছে এবং কলব্যাক টিকেট সংরক্ষিত হয়েছে।'
                            : 'আমাদের সাপোর্ট টিম দ্রুত আপনার নাম্বারে কলব্যাক করবে।'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setViewMode('chat')}
                        className="rounded-xl bg-[#06231E] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] px-3.5 py-2 text-xs font-bold cursor-pointer"
                      >
                        চ্যাটে ফিরে যান
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenVoiceCall}
                        className="rounded-xl border border-[#0E6B5C]/35 dark:border-[#FAF6F0]/25 px-3.5 py-2 text-xs font-bold cursor-pointer"
                      >
                        AI-এর সাথে ডেমো কল
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitStaffRequest} className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                        আপনার নাম *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={staffName}
                        onChange={(e) => setStaffName(e.target.value)}
                        placeholder="যেমন: রাফি আহমেদ"
                        className="w-full rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-white dark:bg-[#06231E] px-3 py-2.5 text-xs focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                        মোবাইল নাম্বার *
                      </label>
                      <input
                        type="tel"
                        required
                        maxLength={20}
                        value={staffPhone}
                        onChange={(e) => setStaffPhone(e.target.value)}
                        placeholder="017XXXXXXXX"
                        className="w-full rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-white dark:bg-[#06231E] px-3 py-2.5 text-xs focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] mb-1">
                        কী বিষয়ে জানতে চান? (ঐচ্ছিক)
                      </label>
                      <textarea
                        rows={3}
                        maxLength={500}
                        value={staffNote}
                        onChange={(e) => setStaffNote(e.target.value)}
                        placeholder="সংক্ষেপে লিখুন…"
                        className="w-full rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-white dark:bg-[#06231E] px-3 py-2.5 text-xs focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426] resize-none"
                      />
                    </div>
                    {staffError && (
                      <p className="text-xs font-semibold text-[#E4572E]">{staffError}</p>
                    )}
                    <button
                      type="submit"
                      disabled={submittingStaff}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#06231E] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] py-3 text-xs font-extrabold hover:brightness-105 transition-all cursor-pointer disabled:opacity-55"
                    >
                      {submittingStaff ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <PhoneCall className="h-4 w-4" />
                      )}
                      <span>
                        {submittingStaff ? 'পাঠানো হচ্ছে…' : 'স্টাফের সাথে যোগাযোগ অনুরোধ করুন'}
                      </span>
                    </button>
                  </form>
                )}

                <div className="pt-2 border-t border-[#06231E]/10 dark:border-[#FAF6F0]/10 text-center">
                  <button
                    type="button"
                    onClick={handleOpenVoiceCall}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>অথবা এখনই AI-এর সাথে ফ্রি ডেমো কল টেস্ট করুন</span>
                  </button>
                </div>
              </div>
            )}

            {/* VIEW 4: IN-CHAT ONLINE PAYMENT SESSION (ZERO THIRD-PARTY GATEWAY NAME) */}
            {viewMode === 'payment' && createdOrder && (
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
                {/* ORDER AMOUNT SUMMARY */}
                <div className="rounded-2xl border border-[#E9A426]/40 bg-[#06231E] text-[#FAF6F0] p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#B9CFC9]">
                    <span className="font-mono font-bold text-[#E9A426]">
                      {createdOrder.orderId}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                        paymentVerifiedPaid
                          ? 'bg-[#2FBF71]/25 text-[#7CE8AB]'
                          : 'bg-[#E9A426]/20 text-[#FFE094]'
                      }`}
                    >
                      {paymentVerifiedPaid ? 'পরিশোধিত' : 'যাচাইয়ের অপেক্ষায়'}
                    </span>
                  </div>
                  <p className="text-sm font-bold">{createdOrder.planSnapshot.name}</p>
                  <div className="flex items-baseline justify-between gap-2 pt-1">
                    <span className="text-xs text-[#B9CFC9] xona-digits">
                      {formatBnNumber(createdOrder.planSnapshot.totalMinutes)} মিনিট
                    </span>
                    <span className="text-xl font-extrabold text-[#E9A426] xona-digits">
                      {formatBnBdt(createdOrder.amountBdt)}
                    </span>
                  </div>
                </div>

                {paymentVerifiedPaid ? (
                  <div className="rounded-2xl border border-[#2FBF71]/45 bg-[#2FBF71]/14 p-4 text-center space-y-2.5">
                    <CheckCircle2 className="h-9 w-9 mx-auto text-[#2FBF71]" />
                    <h3 className="text-sm font-extrabold text-[#0B5A34] dark:text-[#7CE8AB]">
                      পেমেন্ট সফলভাবে নিশ্চিত হয়েছে!
                    </h3>
                    <p className="text-xs text-[#2E5947] dark:text-[#D3E3DE] leading-relaxed">
                      আপনার অর্ডার <strong>{createdOrder.orderId}</strong> পরিশোধিত হিসেবে আপডেট হয়েছে।
                    </p>
                    <button
                      type="button"
                      onClick={() => setViewMode('chat')}
                      className="rounded-xl bg-[#06231E] dark:bg-[#E9A426] text-[#FAF6F0] dark:text-[#06231E] px-4 py-2 text-xs font-bold cursor-pointer"
                    >
                      চ্যাটে ফিরে যান
                    </button>
                  </div>
                ) : paymentLoading ? (
                  <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    <Loader2 className="h-6 w-6 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
                    <span>অনলাইন পেমেন্ট সেশন প্রস্তুত হচ্ছে…</span>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    {paymentError && (
                      <div className="rounded-xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-3.5 py-2.5 text-xs text-[#8F5F09] dark:text-[#FFE094] leading-relaxed">
                        {paymentError}
                      </div>
                    )}

                    {/* bKash / Nagad / Rocket Numbers with Copy */}
                    {paymentWallets.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          মোবাইল ব্যাংকিং নাম্বার (Send Money / Payment):
                        </p>
                        {paymentWallets.map((w) => (
                          <div
                            key={`${w.method}_${w.number}`}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-white dark:bg-[#0A2E27] px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                                {w.method}
                                {w.accountType ? ` (${w.accountType})` : ''}
                              </p>
                              <p className="text-sm font-mono font-extrabold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                                {w.number}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyNumber(w.number)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 px-2.5 py-1.5 text-[11px] font-bold hover:bg-[#E9A426]/12 cursor-pointer"
                            >
                              {copiedWallet === w.number ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-[#2FBF71]" />
                                  <span>কপি হয়েছে</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>কপি</span>
                                </>
                              )}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {safePaymentExternalUrl && (
                      <a
                        href={safePaymentExternalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0E6B5C] text-[#FAF6F0] py-2.5 text-xs font-bold hover:brightness-110 transition-all"
                      >
                        <span>অনলাইন পেমেন্ট পেজ খুলুন</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}

                    {/* TrxID Input (stores note safely; only verified server status marks paid) */}
                    <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-white dark:bg-[#0A2E27] p-3.5 space-y-2.5">
                      <label className="block text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        পেমেন্টের পর TrxID দিন
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={trxInput}
                          onChange={(e) => setTrxInput(e.target.value)}
                          maxLength={100}
                          placeholder="যেমন: 9K7A2BC123"
                          className="flex-1 min-w-0 rounded-xl border border-[#06231E]/15 dark:border-[#FAF6F0]/18 bg-[#FAF6F0] dark:bg-[#06231E] px-3 py-2 text-xs font-mono focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426]"
                        />
                        <button
                          type="button"
                          disabled={savingTrx || trxInput.trim().length < 4}
                          onClick={() => void handleSubmitTrxId()}
                          className="shrink-0 rounded-xl bg-[#E9A426] text-[#06231E] px-3.5 py-2 text-xs font-extrabold hover:brightness-105 cursor-pointer disabled:opacity-50"
                        >
                          {savingTrx ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            'জমা দিন'
                          )}
                        </button>
                      </div>
                      {trxError && (
                        <p className="text-[11px] font-semibold text-[#E4572E]">{trxError}</p>
                      )}
                      {trxSaved && (
                        <p className="text-[11px] font-semibold text-[#177442] dark:text-[#7CE8AB]">
                          TrxID সংরক্ষিত হয়েছে। সার্ভার যাচাই হলেই স্ট্যাটাস “পরিশোধিত” হবে।
                        </p>
                      )}
                    </div>

                    {/* Live Verified Status Check */}
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                      <span className="inline-flex items-center gap-1">
                        <ShieldCheck className="h-3.5 w-3.5 text-[#2FBF71]" />
                        স্বয়ংক্রিয় স্ট্যাটাস যাচাই চালু
                      </span>
                      <button
                        type="button"
                        disabled={checkingPayment}
                        onClick={() => void checkVerifiedPaymentStatus()}
                        className="inline-flex items-center gap-1 font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${checkingPayment ? 'animate-spin' : ''}`}
                        />
                        <span>এখনই যাচাই করুন</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </motion.section>
        )}
      </AnimatePresence>
    </>
  );
}
