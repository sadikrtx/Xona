import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Package,
  Phone,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  UserCheck,
  X,
} from 'lucide-react';
import {
  CallStartError,
  GeminiLiveCallController,
  type AudioLevels,
  type DemoSalesToolCallPayload,
  type HandoffToolCallPayload,
  type TranscriptEntry,
  type WorkerEndResponse,
  type WorkerSessionSuccess,
} from '../../lib/geminiLiveSession';
import {
  computeTotalPlanMinutes,
  formatBnBdt,
  pollWorkerBillingOrderStatus,
} from '../../lib/billingUtils';
import {
  attachDemoOrderPaymentSession,
  createDemoPendingOrder,
  createDemoWorkerPaymentSession,
  extractDemoOrderSignalsFromTranscript,
  getSellableDemoPlans,
  matchPlanFromInput,
  saveDemoOrderTrxNote,
  syncDemoOrderTranscript,
  type DemoPaymentWalletOption,
} from '../../lib/demoSalesUtils';
import { db } from '../../lib/firebase';
import {
  buildSummaryFromTranscript,
  createWorkerCallbackTicket,
  extractPhoneFromTranscript,
  HANDOFF_POLL_INTERVAL_MS,
  pollWorkerHandoffStatus,
  requestWorkerHandoff,
  RTC_CONFIGURATION,
  safeParseRtcJson,
  sendWorkerHandoffSignal,
  WEBRTC_CONNECT_TIMEOUT_MS,
} from '../../lib/handoffUtils';
import { normalizeBdPhone } from '../../lib/sipUtils';
import {
  checkWidgetCallRateLimit,
  recordWidgetCallAttempt,
} from '../../lib/securityUtils';
import { getStaffInitials } from '../../lib/staffUtils';
import {
  formatCallDuration,
  toBanglaNumber,
  type BillingPlanRecord,
  type DemoPackageOrderRecord,
} from '../../types/xona';
import { createLandingChatCallbackTicket } from '../../lib/landingChatUtils';
import { enrichSupportIncomingCall } from '../../lib/supportAssistantUtils';
import type { MerchantAccountSupportSnapshot } from '../../lib/supportKnowledge';
import { DemoPaymentBottomSheet } from './DemoPaymentBottomSheet';
import { DemoSalesOrderCard } from './DemoSalesOrderCard';

export interface SupportCallStageConfig {
  enabled: boolean;
  supportTenantId: string;
  greetingInstruction: string;
  merchantContext: MerchantAccountSupportSnapshot;
}

export interface DemoSalesStageConfig {
  enabled: boolean;
  demoTenantId: string;
  plans: BillingPlanRecord[];
  greetingInstruction?: string;
  chatContextTranscript?: string;
}

export interface CallStageProps {
  widgetKey: string;
  workerUrl: string;
  businessName: string;
  botName: string;
  welcomeText?: string;
  mode: 'customer-widget' | 'tenant-test';
  inOfficeHours?: boolean;
  fullScreen?: boolean;
  reserveCloseSpace?: boolean;
  demoMode?: boolean;
  demoSalesConfig?: DemoSalesStageConfig;
  supportCallConfig?: SupportCallStageConfig;
  maxCapSeconds?: number;
  rateLimitPerMinute?: number;
  disabledReason?: string | null;
  disabledActionLabel?: string;
  onDisabledAction?: () => void;
  callerName?: string;
  callerPhone?: string;
  useCallerNameInGreeting?: boolean;
  autoStart?: boolean;
  hideManualHandoffButton?: boolean;
  onCallConnected?: (session: WorkerSessionSuccess) => void;
  onHandoffTriggered?: () => void;
  onCallEnded?: (summary: {
    callId: string;
    durationSeconds: number;
    transcript: TranscriptEntry[];
    phone?: string;
    summary?: string;
  }) => void;
  onClose?: () => void;
}

type StagePhase =
  | 'idle'
  | 'requesting_mic'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'handoff_connecting'
  | 'handoff_staff'
  | 'ending'
  | 'ended'
  | 'error';

type CallbackFlowStatus = 'none' | 'collecting' | 'saved';

type HandoffFailureKind = 'office_closed' | 'missed' | 'no_staff' | 'webrtc_failed';

const WAVE_BAR_WEIGHTS = [
  0.22, 0.36, 0.5, 0.68, 0.82, 0.6, 0.94, 0.78, 1, 0.88, 0.96, 0.84, 0.98, 0.72, 0.86, 0.64,
  0.76, 0.52, 0.4, 0.3, 0.2,
];

export function CallStage({
  widgetKey,
  workerUrl,
  businessName,
  botName,
  welcomeText,
  mode,
  inOfficeHours,
  fullScreen = false,
  reserveCloseSpace = false,
  demoMode = false,
  demoSalesConfig,
  supportCallConfig,
  maxCapSeconds,
  rateLimitPerMinute,
  disabledReason = null,
  disabledActionLabel,
  onDisabledAction,
  callerName,
  callerPhone,
  useCallerNameInGreeting = false,
  autoStart = false,
  hideManualHandoffButton = false,
  onCallConnected,
  onHandoffTriggered,
  onCallEnded,
  onClose,
}: CallStageProps) {
  const [phase, setPhase] = useState<StagePhase>('idle');
  const [muted, setMuted] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [maxDurationSeconds, setMaxDurationSeconds] = useState<number>(0);
  const [activeBusinessName, setActiveBusinessName] = useState(businessName);
  const [activeBotName, setActiveBotName] = useState(botName);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [levels, setLevels] = useState<AudioLevels>({ customer: 0, ai: 0 });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorMeta, setErrorMeta] = useState<string | null>(null);
  const [copiedErrorCode, setCopiedErrorCode] = useState(false);
  const [isMicError, setIsMicError] = useState(false);
  const [endDuration, setEndDuration] = useState(0);
  const [endResult, setEndResult] = useState<WorkerEndResponse | null>(null);
  const [transcriptOpen, setTranscriptOpen] = useState(false);

  // Handoff + WebRTC + Callback state
  const [sessionOfficeHours, setSessionOfficeHours] = useState<boolean | undefined>(
    inOfficeHours,
  );
  const [connectedStaffName, setConnectedStaffName] = useState<string | null>(null);
  const [handoffNotice, setHandoffNotice] = useState<string | null>(null);
  const [callbackStatus, setCallbackStatus] = useState<CallbackFlowStatus>('none');
  const [callbackName, setCallbackName] = useState('');
  const [callbackPhone, setCallbackPhone] = useState('');
  const [callbackReason, setCallbackReason] = useState('');
  const [callbackSummary, setCallbackSummary] = useState('');
  const [callbackSaving, setCallbackSaving] = useState(false);
  const [callbackError, setCallbackError] = useState<string | null>(null);

  const controllerRef = useRef<GeminiLiveCallController | null>(null);
  const wasConnectedRef = useRef(false);
  const endingRef = useRef(false);
  const phaseRef = useRef<StagePhase>('idle');
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const webrtcTimeoutRef = useRef<number | null>(null);
  const ringTimerRef = useRef<number | null>(null);
  const ringAudioCtxRef = useRef<AudioContext | null>(null);
  const handoffInProgressRef = useRef(false);
  const handoffCallIdRef = useRef<string | null>(null);
  const handoffConnectedRef = useRef(false);
  const staffNameRef = useRef<string>('স্টাফ');
  const appliedStaffAnswerRef = useRef(false);
  const appliedStaffIceRef = useRef<Set<string>>(new Set());
  const pendingStaffIceRef = useRef<RTCIceCandidateInit[]>([]);
  const callbackStatusRef = useRef<CallbackFlowStatus>('none');
  const sessionOfficeHoursRef = useRef<boolean | undefined>(inOfficeHours);
  const mutedRef = useRef(false);

  // Landing-demo-only in-call package sales & payment state (never active for merchant calls)
  const demoSalesEnabled = Boolean(demoSalesConfig?.enabled);
  const sellableSalesPlans = useMemo(
    () => (demoSalesEnabled && demoSalesConfig ? getSellableDemoPlans(demoSalesConfig.plans) : []),
    [demoSalesConfig, demoSalesEnabled],
  );
  const [salesCardOpen, setSalesCardOpen] = useState(false);
  const [selectedSalesPlan, setSelectedSalesPlan] = useState<BillingPlanRecord | null>(null);
  const [salesName, setSalesName] = useState('');
  const [salesPhone, setSalesPhone] = useState('');
  const [salesEmail, setSalesEmail] = useState('');
  const [salesConfirmHint, setSalesConfirmHint] = useState(false);
  const [creatingSalesOrder, setCreatingSalesOrder] = useState(false);
  const [salesOrderError, setSalesOrderError] = useState<string | null>(null);
  const [createdSalesOrder, setCreatedSalesOrder] = useState<DemoPackageOrderRecord | null>(null);
  const [paymentSheetOpen, setPaymentSheetOpen] = useState(false);
  const [paymentSessionLoading, setPaymentSessionLoading] = useState(false);
  const [paymentSessionError, setPaymentSessionError] = useState<string | null>(null);
  const [paymentWallets, setPaymentWallets] = useState<DemoPaymentWalletOption[]>([]);
  const [paymentUrl, setPaymentUrl] = useState('');
  const [paymentVerifiedPaid, setPaymentVerifiedPaid] = useState(false);
  const [checkingPaymentStatus, setCheckingPaymentStatus] = useState(false);
  const [trxInput, setTrxInput] = useState('');
  const [savingTrx, setSavingTrx] = useState(false);
  const [trxSaved, setTrxSaved] = useState(false);
  const [trxError, setTrxError] = useState<string | null>(null);

  const manualSalesTouchedRef = useRef({
    plan: false,
    name: false,
    phone: false,
    email: false,
  });
  const creatingSalesOrderRef = useRef(false);
  const createdSalesOrderRef = useRef<DemoPackageOrderRecord | null>(null);
  const paymentVerifiedPaidRef = useRef(false);
  const paymentNotifiedAiRef = useRef(false);
  const localSalesSessionFallbackRef = useRef(`demo_local_${Date.now()}`);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    callbackStatusRef.current = callbackStatus;
  }, [callbackStatus]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    createdSalesOrderRef.current = createdSalesOrder;
  }, [createdSalesOrder]);

  useEffect(() => {
    paymentVerifiedPaidRef.current = paymentVerifiedPaid;
  }, [paymentVerifiedPaid]);

  useEffect(() => {
    if (!demoSalesEnabled || sellableSalesPlans.length === 0) return;
    setSelectedSalesPlan((prev) => {
      if (prev && sellableSalesPlans.some((p) => p.id === prev.id)) return prev;
      return sellableSalesPlans[0];
    });
  }, [demoSalesEnabled, sellableSalesPlans]);

  useEffect(() => {
    if (typeof inOfficeHours === 'boolean') {
      setSessionOfficeHours(inOfficeHours);
      sessionOfficeHoursRef.current = inOfficeHours;
    }
  }, [inOfficeHours]);

  useEffect(() => {
    if (phase === 'idle') {
      setActiveBusinessName(businessName);
      setActiveBotName(botName);
    }
  }, [businessName, botName, phase]);

  // Auto-detect spoken mobile number in customer transcript while collecting callback info
  useEffect(() => {
    if (callbackStatus !== 'collecting') return;
    if (callbackPhone.trim()) return;
    const detected = extractPhoneFromTranscript(transcript);
    if (detected) {
      setCallbackPhone(detected);
    }
  }, [callbackPhone, callbackStatus, transcript]);

  // Landing-demo-only: auto-fill package choice, name, mobile, email from live speech
  useEffect(() => {
    if (!demoSalesEnabled || sellableSalesPlans.length === 0) return;
    if (phase !== 'listening' && phase !== 'speaking') return;
    if (createdSalesOrderRef.current) return;
    if (transcript.length === 0) return;

    const signals = extractDemoOrderSignalsFromTranscript(transcript, sellableSalesPlans);
    if (signals.matchedPlan && !manualSalesTouchedRef.current.plan) {
      setSelectedSalesPlan(signals.matchedPlan);
      setSalesCardOpen(true);
    }
    if (signals.customerName && !manualSalesTouchedRef.current.name) {
      setSalesName(signals.customerName);
    }
    if (signals.customerPhone && !manualSalesTouchedRef.current.phone) {
      setSalesPhone(signals.customerPhone);
    }
    if (signals.customerEmail && !manualSalesTouchedRef.current.email) {
      setSalesEmail(signals.customerEmail);
    }
  }, [demoSalesEnabled, phase, sellableSalesPlans, transcript]);

  const checkDemoPaymentStatus = useCallback(async () => {
    const order = createdSalesOrderRef.current;
    if (!demoSalesEnabled || !order || paymentVerifiedPaidRef.current || !workerUrl.trim()) {
      return;
    }
    setCheckingPaymentStatus(true);
    try {
      const res = await pollWorkerBillingOrderStatus(workerUrl, order.orderId);
      if (res.ok && res.status === 'paid') {
        paymentVerifiedPaidRef.current = true;
        setPaymentVerifiedPaid(true);
        setCreatedSalesOrder((prev) =>
          prev
            ? {
                ...prev,
                status: 'paid',
                paymentVerified: true,
                paymentRef: res.paymentRef || prev.paymentRef,
              }
            : prev,
        );
        if (!paymentNotifiedAiRef.current) {
          paymentNotifiedAiRef.current = true;
          controllerRef.current?.sendClientInstruction(
            `সার্ভার থেকে নিশ্চিত হয়েছে যে ভিজিটরের অর্ডার ${order.orderId} (${order.planSnapshot.name}, ${formatBnBdt(order.amountBdt)}) সফলভাবে পেমেন্ট সম্পন্ন হয়েছে। এখন আন্তরিকভাবে বাংলায় পেমেন্ট নিশ্চিত হওয়ার কথা জানিয়ে ধন্যবাদ দিন।`,
          );
        }
      }
    } finally {
      setCheckingPaymentStatus(false);
    }
  }, [demoSalesEnabled, workerUrl]);

  // Poll verified server payment status every 5 seconds while payment bottom sheet is open
  useEffect(() => {
    if (!demoSalesEnabled || !paymentSheetOpen || !createdSalesOrder || paymentVerifiedPaid) {
      return;
    }
    if (!workerUrl.trim()) return;
    const id = window.setInterval(() => {
      void checkDemoPaymentStatus();
    }, 5000);
    return () => window.clearInterval(id);
  }, [
    checkDemoPaymentStatus,
    createdSalesOrder,
    demoSalesEnabled,
    paymentSheetOpen,
    paymentVerifiedPaid,
    workerUrl,
  ]);

  const openDemoPaymentSession = useCallback(
    async (targetOrder: DemoPackageOrderRecord) => {
      if (!demoSalesEnabled || !demoSalesConfig) return;
      setPaymentSheetOpen(true);
      setPaymentSessionLoading(true);
      setPaymentSessionError(null);
      setTrxError(null);

      const res = await createDemoWorkerPaymentSession(workerUrl, {
        demoTenantId: demoSalesConfig.demoTenantId,
        orderId: targetOrder.orderId,
        amountBdt: targetOrder.amountBdt,
        minutes: targetOrder.planSnapshot.totalMinutes,
        customerName: targetOrder.customerName,
        customerPhone: targetOrder.customerPhone,
        planId: targetOrder.planId,
      });

      setPaymentSessionLoading(false);

      if (!res.ok) {
        setPaymentSessionError(res.message);
        return;
      }

      setPaymentWallets(res.wallets);
      setPaymentUrl(res.paymentUrl);
      const firstWallet = res.wallets[0]?.number || '';
      void attachDemoOrderPaymentSession(db, targetOrder.orderId, {
        sessionId: res.sessionId,
        walletNumber: firstWallet,
        method: res.method,
        expiresAt: res.expiresAt,
      }).catch(() => undefined);
    },
    [demoSalesConfig, demoSalesEnabled, workerUrl],
  );

  const handleConfirmDemoOrder = useCallback(async () => {
    if (!demoSalesEnabled || !demoSalesConfig) return;
    if (creatingSalesOrderRef.current || createdSalesOrderRef.current) return;

    const targetPlan = selectedSalesPlan ?? sellableSalesPlans[0] ?? null;
    if (!targetPlan) {
      setSalesOrderError('অনুগ্রহ করে একটি প্যাকেজ নির্বাচন করুন।');
      return;
    }

    creatingSalesOrderRef.current = true;
    setCreatingSalesOrder(true);
    setSalesOrderError(null);

    try {
      const ctrl = controllerRef.current;
      const callSessionId =
        ctrl?.getSession()?.sessionId || localSalesSessionFallbackRef.current;
      const currentTranscript = ctrl?.getTranscript() ?? transcript;
      const formattedTranscript =
        ctrl?.getFormattedTranscript() ||
        currentTranscript
          .map((t) => `${t.speaker === 'customer' ? 'কাস্টমার' : 'AI'}: ${t.text}`)
          .join('\n');
      const summary = buildSummaryFromTranscript(currentTranscript, activeBusinessName);

      const created = await createDemoPendingOrder(db, {
        callSessionId,
        plan: targetPlan,
        customerName: salesName,
        customerPhone: salesPhone,
        customerEmail: salesEmail || null,
        transcript: formattedTranscript,
        summary,
      });

      createdSalesOrderRef.current = created;
      setCreatedSalesOrder(created);
      setSalesConfirmHint(false);

      ctrl?.sendClientInstruction(
        `ভিজিটর স্ক্রিনে "অর্ডার করুন" ট্যাপ করে পেন্ডিং অর্ডার নিশ্চিত করেছেন। অর্ডার আইডি: ${created.orderId}, প্যাকেজ: ${created.planSnapshot.name}, মূল্য: ${formatBnBdt(created.amountBdt)}। সংক্ষেপে অর্ডার তৈরি হওয়ার কথা জানান এবং জিজ্ঞাসা করুন তিনি এখনই কলের ভেতর পেমেন্ট করতে চান কিনা।`,
      );
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'অর্ডার তৈরি করা যায়নি। অনুগ্রহ করে তথ্যগুলো যাচাই করে আবার চেষ্টা করুন।';
      setSalesOrderError(msg);
    } finally {
      creatingSalesOrderRef.current = false;
      setCreatingSalesOrder(false);
    }
  }, [
    activeBusinessName,
    demoSalesConfig,
    demoSalesEnabled,
    salesEmail,
    salesName,
    salesPhone,
    selectedSalesPlan,
    sellableSalesPlans,
    transcript,
  ]);

  const handleSubmitDemoTrx = useCallback(async () => {
    const order = createdSalesOrderRef.current;
    if (!demoSalesEnabled || !order || savingTrx) return;
    setSavingTrx(true);
    setTrxError(null);
    try {
      await saveDemoOrderTrxNote(db, order.orderId, trxInput);
      setTrxSaved(true);
      void checkDemoPaymentStatus();
    } catch (err) {
      setTrxError(
        err instanceof Error && err.message ? err.message : 'TrxID সংরক্ষণ করা যায়নি।',
      );
    } finally {
      setSavingTrx(false);
    }
  }, [checkDemoPaymentStatus, demoSalesEnabled, savingTrx, trxInput]);

  const handleDemoSalesToolCall = useCallback(
    (toolCall: DemoSalesToolCallPayload) => {
      if (!demoSalesEnabled) return;
      const ctrl = controllerRef.current;

      if (toolCall.name === 'show_package_card') {
        const matched =
          matchPlanFromInput(
            sellableSalesPlans,
            toolCall.args.packageId || toolCall.args.packageName,
          ) ||
          selectedSalesPlan ||
          sellableSalesPlans[0] ||
          null;
        if (matched) {
          setSelectedSalesPlan(matched);
          setSalesCardOpen(true);
          const totalMin = computeTotalPlanMinutes(matched.minutes, matched.bonusMinutes);
          ctrl?.sendToolResponse(toolCall.id, toolCall.name, {
            ok: true,
            cardVisible: true,
            packageId: matched.id,
            packageName: matched.name,
            totalMinutes: totalMin,
            priceBdt: matched.priceBdt,
          });
        } else {
          ctrl?.sendToolResponse(toolCall.id, toolCall.name, {
            ok: false,
            reason: 'no_active_plans',
          });
        }
        return;
      }

      if (toolCall.name === 'create_pending_order') {
        const matched =
          matchPlanFromInput(
            sellableSalesPlans,
            toolCall.args.packageId || toolCall.args.packageName,
          ) ||
          selectedSalesPlan ||
          sellableSalesPlans[0] ||
          null;

        if (matched) setSelectedSalesPlan(matched);
        if (toolCall.args.name?.trim() && !manualSalesTouchedRef.current.name) {
          setSalesName(toolCall.args.name.trim().slice(0, 120));
        }
        if (toolCall.args.mobile?.trim() && !manualSalesTouchedRef.current.phone) {
          const norm = normalizeBdPhone(toolCall.args.mobile.trim());
          setSalesPhone(norm.valid ? norm.normalized : toolCall.args.mobile.trim());
        }
        if (toolCall.args.email?.trim() && !manualSalesTouchedRef.current.email) {
          setSalesEmail(toolCall.args.email.trim().slice(0, 254));
        }
        setSalesCardOpen(true);

        if (createdSalesOrderRef.current) {
          ctrl?.sendToolResponse(toolCall.id, toolCall.name, {
            ok: true,
            alreadyCreated: true,
            orderId: createdSalesOrderRef.current.orderId,
            status: createdSalesOrderRef.current.status,
            amountBdt: createdSalesOrderRef.current.amountBdt,
          });
          return;
        }

        const candidatePhone = toolCall.args.mobile?.trim() || salesPhone.trim();
        const phoneCheck = normalizeBdPhone(candidatePhone);
        if (!phoneCheck.valid || !/^01[3-9]\d{8}$/.test(phoneCheck.normalized)) {
          ctrl?.sendToolResponse(toolCall.id, toolCall.name, {
            ok: false,
            reason: 'invalid_or_missing_mobile',
            message: 'অর্ডারের জন্য সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নাম্বার (01...) প্রয়োজন।',
          });
          return;
        }

        // Require explicit visitor confirmation tap on the visible card before persisting order
        setSalesConfirmHint(true);
        ctrl?.sendToolResponse(toolCall.id, toolCall.name, {
          ok: true,
          awaitingVisitorTapConfirm: true,
          packageName: matched?.name || '',
          priceBdt: matched?.priceBdt || 0,
          mobile: phoneCheck.normalized,
          instruction:
            'প্যাকেজ, মূল্য ও নাম্বার আবার পড়ে শুনিয়ে ভিজিটরকে স্ক্রিনের "অর্ডার করুন" বাটনে ট্যাপ করতে বলুন।',
        });
        return;
      }

      if (toolCall.name === 'open_payment_session') {
        const existingOrder = createdSalesOrderRef.current;
        if (!existingOrder) {
          setSalesCardOpen(true);
          setSalesConfirmHint(true);
          ctrl?.sendToolResponse(toolCall.id, toolCall.name, {
            ok: false,
            reason: 'order_not_confirmed_yet',
            message: 'পেমেন্ট খোলার আগে ভিজিটরকে স্ক্রিনের "অর্ডার করুন" বাটনে ট্যাপ করে অর্ডার নিশ্চিত করতে হবে।',
          });
          return;
        }
        void openDemoPaymentSession(existingOrder);
        ctrl?.sendToolResponse(toolCall.id, toolCall.name, {
          ok: true,
          paymentSheetOpen: true,
          orderId: existingOrder.orderId,
          amountBdt: existingOrder.amountBdt,
        });
      }
    },
    [demoSalesEnabled, openDemoPaymentSession, salesPhone, selectedSalesPlan, sellableSalesPlans],
  );

  const handleDemoSalesToolCallRef = useRef(handleDemoSalesToolCall);
  useEffect(() => {
    handleDemoSalesToolCallRef.current = handleDemoSalesToolCall;
  }, [handleDemoSalesToolCall]);

  const stopRingTone = useCallback(() => {
    if (ringTimerRef.current !== null) {
      window.clearInterval(ringTimerRef.current);
      ringTimerRef.current = null;
    }
    if (ringAudioCtxRef.current) {
      void ringAudioCtxRef.current.close().catch(() => undefined);
      ringAudioCtxRef.current = null;
    }
  }, []);

  const startHoldRingTone = useCallback(() => {
    stopRingTone();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const playPulse = () => {
      try {
        if (!ringAudioCtxRef.current) {
          ringAudioCtxRef.current = new AudioCtx();
        }
        const ctx = ringAudioCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => undefined);
        }
        const now = ctx.currentTime;
        const oscA = ctx.createOscillator();
        const oscB = ctx.createOscillator();
        const gain = ctx.createGain();
        oscA.type = 'sine';
        oscB.type = 'sine';
        oscA.frequency.setValueAtTime(440, now);
        oscB.frequency.setValueAtTime(480, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.035, now + 0.05);
        gain.gain.setValueAtTime(0.035, now + 0.45);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
        oscA.connect(gain);
        oscB.connect(gain);
        gain.connect(ctx.destination);
        oscA.start(now);
        oscB.start(now);
        oscA.stop(now + 0.58);
        oscB.stop(now + 0.58);
      } catch {
        // Ignore audio blocked error
      }
    };

    playPulse();
    ringTimerRef.current = window.setInterval(playPulse, 2600);
  }, [stopRingTone]);

  const cleanupHandoffRtcAndTimers = useCallback(() => {
    stopRingTone();
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (webrtcTimeoutRef.current !== null) {
      window.clearTimeout(webrtcTimeoutRef.current);
      webrtcTimeoutRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // ignore
      }
      pcRef.current = null;
    }
    if (remoteAudioRef.current) {
      try {
        remoteAudioRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
  }, [stopRingTone]);

  const submitCallbackTicket = useCallback(
    async (override?: {
      name?: string;
      phone?: string;
      reason?: string;
      summary?: string;
    }): Promise<boolean> => {
      const ctrl = controllerRef.current;
      const receipt = ctrl?.getSession()?.sessionReceipt ?? '';
      if (callbackSaving) return false;
      if (!receipt && !demoSalesEnabled) return false;
      if (callbackStatusRef.current === 'saved') return true;

      const rawPhone = (
        override?.phone ??
        (callbackPhone || salesPhone || callerPhone || '')
      ).trim();
      const norm = normalizeBdPhone(rawPhone);
      if (!norm.valid) {
        setCallbackError('সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নাম্বার লিখুন (01...)');
        return false;
      }

      setCallbackSaving(true);
      setCallbackError(null);

      const finalName = (
        override?.name ??
        (callbackName || salesName || callerName || '')
      ).trim();
      const finalReason =
        (override?.reason ?? callbackReason).trim() || 'স্টাফ কলব্যাক অনুরোধ';
      const currentTranscript = ctrl?.getTranscript() ?? transcript;
      const finalSummary =
        (override?.summary ?? callbackSummary).trim() ||
        buildSummaryFromTranscript(currentTranscript, activeBusinessName);

      let workerSaved = false;
      let workerMsg = '';
      if (receipt && workerUrl.trim()) {
        const res = await createWorkerCallbackTicket(workerUrl, {
          sessionReceipt: receipt,
          customerName: finalName || undefined,
          customerPhone: norm.normalized,
          reason: finalReason,
          summary: finalSummary,
        });
        workerSaved = res.ok;
        workerMsg = res.message || '';
      }

      let supportTicketSaved = false;
      if (demoSalesEnabled) {
        const callTranscript =
          ctrl?.getFormattedTranscript() ||
          currentTranscript
            .map((t) => `${t.speaker === 'customer' ? 'ভিজিটর' : 'AI'}: ${t.text}`)
            .join('\n');
        const combinedTranscript = [
          demoSalesConfig?.chatContextTranscript?.trim() || '',
          callTranscript,
        ]
          .filter(Boolean)
          .join('\n');
        const activeHandoffId = handoffCallIdRef.current?.trim();
        try {
          await createLandingChatCallbackTicket(db, {
            visitorName: finalName.length >= 2 ? finalName : 'ল্যান্ডিং ভিজিটর',
            visitorPhone: norm.normalized,
            visitorEmail: salesEmail || null,
            note: [finalReason, finalSummary].filter(Boolean).join(' — '),
            transcript: combinedTranscript,
            ticketId: activeHandoffId
              ? `cb_${activeHandoffId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100)}`
              : undefined,
          });
          supportTicketSaved = true;
        } catch {
          // May already exist from Super Admin 45s missed-call timeout or rate limit
        }
      }

      setCallbackSaving(false);

      if (!workerSaved && !supportTicketSaved) {
        setCallbackError(workerMsg || 'কলব্যাক তথ্য রাখা যায়নি, আবার চেষ্টা করুন।');
        return false;
      }

      setCallbackPhone(norm.normalized);
      setCallbackStatus('saved');
      setHandoffNotice('কলব্যাকের জন্য তথ্য রাখা হয়েছে');
      return true;
    },
    [
      activeBusinessName,
      callbackName,
      callbackPhone,
      callbackReason,
      callbackSaving,
      callbackSummary,
      callerName,
      callerPhone,
      demoSalesConfig?.chatContextTranscript,
      demoSalesEnabled,
      salesEmail,
      salesName,
      salesPhone,
      transcript,
      workerUrl,
    ],
  );

  const finishCall = useCallback(async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    setPhase('ending');
    setLevels({ customer: 0, ai: 0 });

    const ctrl = controllerRef.current;
    const sessionReceipt = ctrl?.getSession()?.sessionReceipt ?? '';

    // If customer left a valid callback phone during fallback and hadn't saved yet, save before closing session
    if (
      callbackStatusRef.current === 'collecting' &&
      sessionReceipt &&
      workerUrl.trim()
    ) {
      const detected = callbackPhone.trim() || extractPhoneFromTranscript(ctrl?.getTranscript() ?? []);
      const norm = detected ? normalizeBdPhone(detected) : null;
      if (norm?.valid) {
        await submitCallbackTicket({ phone: norm.normalized });
      }
    }

    if (handoffCallIdRef.current && sessionReceipt && workerUrl.trim()) {
      await sendWorkerHandoffSignal(
        workerUrl,
        {
          sessionReceipt,
          type: 'end',
        },
        true,
      );
    }

    const wasHandoffConnected = handoffConnectedRef.current;
    const answeredStaff = wasHandoffConnected ? staffNameRef.current : '';

    cleanupHandoffRtcAndTimers();
    handoffInProgressRef.current = false;
    handoffCallIdRef.current = null;
    handoffConnectedRef.current = false;

    const sessionId = ctrl?.getSession()?.sessionId ?? '';
    const finalTranscript = ctrl?.getTranscript() ?? transcript;
    const detectedPhone =
      callbackPhone.trim() || callerPhone || extractPhoneFromTranscript(finalTranscript) || undefined;
    const summaryText =
      callbackSummary.trim() || buildSummaryFromTranscript(finalTranscript, activeBusinessName);

    // If a landing-demo package order was created during this call, attach the final transcript & summary
    if (demoSalesEnabled && createdSalesOrderRef.current) {
      const formatted =
        ctrl?.getFormattedTranscript() ||
        finalTranscript
          .map((t) => `${t.speaker === 'customer' ? 'কাস্টমার' : 'AI'}: ${t.text}`)
          .join('\n');
      void syncDemoOrderTranscript(
        db,
        createdSalesOrderRef.current.orderId,
        formatted,
        summaryText,
      );
    }

    controllerRef.current = null;

    let finalDuration = elapsedSeconds;
    if (ctrl) {
      const { durationSeconds, response } = await ctrl.end({
        customerName: callbackName.trim() || undefined,
        customerPhone: detectedPhone,
        summary: summaryText || undefined,
        handoffStaffName: answeredStaff || undefined,
        outcome: wasHandoffConnected
          ? 'handoff'
          : callbackStatusRef.current === 'saved'
            ? 'missed'
            : undefined,
      });
      finalDuration = durationSeconds;
      setEndDuration(durationSeconds);
      setEndResult(response);
    } else {
      setEndDuration(elapsedSeconds);
      setEndResult(null);
    }

    if (onCallEnded && wasConnectedRef.current) {
      onCallEnded({
        callId: sessionId || `test_${Date.now()}`,
        durationSeconds: finalDuration,
        transcript: finalTranscript,
        phone: detectedPhone,
        summary: summaryText,
      });
    }
    wasConnectedRef.current = false;

    setMuted(false);
    setPhase('ended');
    endingRef.current = false;
  }, [
    activeBusinessName,
    callbackName,
    callbackPhone,
    callbackSummary,
    callerPhone,
    cleanupHandoffRtcAndTimers,
    demoSalesEnabled,
    elapsedSeconds,
    onCallEnded,
    submitCallbackTicket,
    transcript,
    workerUrl,
  ]);

  const enterCallbackFallback = useCallback(
    (
      failureKind: HandoffFailureKind,
      meta: {
        summary: string;
        reason: string;
        customerName?: string;
        customerPhone?: string;
      },
    ) => {
      cleanupHandoffRtcAndTimers();
      handoffInProgressRef.current = false;
      handoffConnectedRef.current = false;
      handoffCallIdRef.current = null;

      const ctrl = controllerRef.current;
      if (ctrl) {
        ctrl.setHandoffMicPaused(false);
      }

      if (phaseRef.current !== 'ending' && phaseRef.current !== 'ended') {
        setPhase('listening');
      }

      const honestBanner =
        failureKind === 'office_closed'
          ? 'অফিস এখন বন্ধ আছে — কলব্যাকের তথ্য নেওয়া হচ্ছে'
          : failureKind === 'webrtc_failed'
            ? 'সংযোগ হয়নি — কলব্যাকের তথ্য নেওয়া হচ্ছে'
            : 'কোনো স্টাফ ধরতে পারেননি — কলব্যাকের তথ্য নেওয়া হচ্ছে';

      setHandoffNotice(honestBanner);
      setCallbackStatus('collecting');
      setCallbackError(null);
      const trimmedName = meta.customerName?.trim() || '';
      if (trimmedName) setCallbackName(trimmedName);
      const fallbackPhone =
        meta.customerPhone?.trim() ||
        extractPhoneFromTranscript(ctrl?.getTranscript() ?? []) ||
        '';
      if (fallbackPhone) setCallbackPhone(fallbackPhone);
      setCallbackReason(meta.reason);
      setCallbackSummary(meta.summary);

      const normFallback = fallbackPhone ? normalizeBdPhone(fallbackPhone) : null;
      const hasValidPhoneAlready = Boolean(normFallback?.valid);

      if (hasValidPhoneAlready && normFallback?.normalized) {
        // Immediately persist callback ticket so it is never lost if customer hangs up right away
        void submitCallbackTicket({
          name: trimmedName || undefined,
          phone: normFallback.normalized,
          reason: meta.reason,
          summary: meta.summary,
        });
      }

      if (ctrl) {
        const aiInstruction = hasValidPhoneAlready
          ? failureKind === 'office_closed'
            ? 'অফিস সময় এখন বন্ধ আছে। কাস্টমারকে বিনয়ের সাথে বলুন অফিস এখন বন্ধ থাকায় সরাসরি স্টাফ সংযুক্ত করা সম্ভব নয়, তবে তার নাম ও নাম্বার কলব্যাকের জন্য সংরক্ষণ করা হয়েছে এবং অফিস খুললেই আমাদের টিম যোগাযোগ করবে।'
            : failureKind === 'webrtc_failed'
              ? 'স্টাফের সাথে নেটওয়ার্ক ভয়েস সংযোগ হয়নি। কাস্টমারকে দুঃখ প্রকাশ করে বলুন এই মুহূর্তে ভয়েস সংযোগ করা যায়নি, তবে তার নাম ও নাম্বার কলব্যাকের জন্য সংরক্ষিত হয়েছে এবং দ্রুত কলব্যাক করা হবে।'
              : 'এই মুহূর্তে কোনো স্টাফ কলটি ধরতে পারেননি। কাস্টমারকে বিনয়ের সাথে বলুন স্টাফ এখন ব্যস্ত আছেন, তবে তার নাম ও মোবাইল নাম্বার আমাদের কাছে সংরক্ষিত হয়ে গেছে এবং আমাদের টিম দ্রুত কলব্যাক করবে।'
          : failureKind === 'office_closed'
            ? 'অফিস সময় এখন বন্ধ আছে। কাস্টমারকে বিনয়ের সাথে বলুন অফিস এখন বন্ধ থাকায় সরাসরি স্টাফ সংযুক্ত করা সম্ভব নয়। দ্রুত কলব্যাক দেওয়ার জন্য কাস্টমারের নাম ও মোবাইল নাম্বার জিজ্ঞাসা করুন।'
            : failureKind === 'webrtc_failed'
              ? 'স্টাফের সাথে নেটওয়ার্ক ভয়েস সংযোগ হয়নি। কাস্টমারকে দুঃখ প্রকাশ করে বলুন এই মুহূর্তে ভয়েস সংযোগ করা যায়নি এবং দ্রুত কলব্যাকের জন্য তার নাম ও মোবাইল নাম্বার নিশ্চিত করুন।'
              : 'এই মুহূর্তে কোনো স্টাফ কলটি ধরতে পারেননি। কাস্টমারকে দুঃখ প্রকাশ করে বলুন স্টাফ এখন ব্যস্ত আছেন এবং দ্রুত কলব্যাক করার জন্য তার নাম ও মোবাইল নাম্বার জেনে নিন।';
        ctrl.sendClientInstruction(aiInstruction);
      }
    },
    [cleanupHandoffRtcAndTimers, submitCallbackTicket],
  );

  const startHumanHandoff = useCallback(
    async (opts: {
      toolCall?: HandoffToolCallPayload;
      manual?: boolean;
    }) => {
      const ctrl = controllerRef.current;
      const session = ctrl?.getSession();
      if (!ctrl || !session || !workerUrl.trim()) return;
      if (handoffInProgressRef.current || handoffConnectedRef.current) return;

      handoffInProgressRef.current = true;
      appliedStaffAnswerRef.current = false;
      appliedStaffIceRef.current = new Set();
      pendingStaffIceRef.current = [];
      handoffCallIdRef.current = null;
      staffNameRef.current = 'স্টাফ';

      const currentTranscript = ctrl.getTranscript();
      const summary =
        opts.toolCall?.args.summary?.trim() ||
        buildSummaryFromTranscript(currentTranscript, activeBusinessName);
      const reason =
        opts.toolCall?.args.reason?.trim() ||
        (opts.manual ? 'কাস্টমার স্টাফের সাথে কথা বলতে চেয়েছেন' : 'AI হ্যান্ডঅফ অনুরোধ');
      const supportMerchant = supportCallConfig?.enabled ? supportCallConfig.merchantContext : null;
      const rawCustomerName =
        opts.toolCall?.args.customerName?.trim() ||
        salesName.trim() ||
        callerName?.trim() ||
        callbackName.trim() ||
        (supportMerchant
          ? `${supportMerchant.businessName} (${supportMerchant.ownerName})`
          : '');
      const rawCustomerPhone =
        opts.toolCall?.args.customerPhone?.trim() ||
        salesPhone.trim() ||
        callerPhone?.trim() ||
        callbackPhone.trim() ||
        extractPhoneFromTranscript(currentTranscript) ||
        supportMerchant?.phone ||
        '';
      const phoneValidation = rawCustomerPhone ? normalizeBdPhone(rawCustomerPhone) : null;
      const validCustomerPhone = phoneValidation?.valid ? phoneValidation.normalized : '';
      const customerName = rawCustomerName;
      const customerPhone = validCustomerPhone || rawCustomerPhone;
      const orderId = opts.toolCall?.args.orderId?.trim() || undefined;
      if (customerName) {
        setCallbackName(customerName);
        if (demoSalesEnabled && !manualSalesTouchedRef.current.name) {
          setSalesName(customerName);
        }
      }
      if (validCustomerPhone) {
        setCallbackPhone(validCustomerPhone);
        if (demoSalesEnabled && !manualSalesTouchedRef.current.phone) {
          setSalesPhone(validCustomerPhone);
        }
      }
      if (summary) setCallbackSummary(summary);

      // For landing/demo calls triggered by AI tool call, require visitor's name & BD mobile first
      if (demoSalesEnabled && opts.toolCall && !opts.manual && (!customerName || !validCustomerPhone)) {
        handoffInProgressRef.current = false;
        ctrl.sendToolResponse(opts.toolCall.id, opts.toolCall.name, {
          result: 'need_customer_contact',
          missingName: !customerName,
          missingPhone: !validCustomerPhone,
        });
        const askParts = [
          !customerName ? 'নাম' : '',
          !validCustomerPhone ? '১১ সংখ্যার মোবাইল নাম্বার (01...)' : '',
        ].filter(Boolean);
        ctrl.sendClientInstruction(
          `স্টাফের সাথে সংযোগ করার আগে ভিজিটরের ${askParts.join(' ও ')} প্রয়োজন। বিনয়ের সাথে বাংলায় ${askParts.join(' ও ')} জিজ্ঞাসা করুন এবং পাওয়া মাত্রই request_human_handoff(customerName, customerPhone, summary, reason) কল করুন।`,
        );
        return;
      }

      // 1. Check Office Hours upfront if known (outside office hours goes straight to callback without ringing staff)
      if (sessionOfficeHoursRef.current === false || session.officeClosed === true) {
        if (opts.toolCall) {
          ctrl.sendToolResponse(opts.toolCall.id, opts.toolCall.name, {
            result: 'office_closed',
          });
        }
        enterCallbackFallback('office_closed', {
          summary,
          reason,
          customerName,
          customerPhone,
        });
        return;
      }

      // 2. If triggered by AI tool call, acknowledge immediately so AI speaks its waiting line
      if (opts.toolCall) {
        ctrl.sendToolResponse(opts.toolCall.id, opts.toolCall.name, {
          result: 'connecting',
        });
      }

      // Pause customer mic PCM sent to Gemini (keep WS open in case nobody answers!)
      ctrl.setHandoffMicPaused(true);
      setHandoffNotice(null);
      setCallbackError(null);
      setPhase('handoff_connecting');
      startHoldRingTone();

      const callTranscriptText =
        ctrl.getFormattedTranscript() ||
        currentTranscript
          .map((t) => `${t.speaker === 'customer' ? 'ভিজিটর' : 'AI'}: ${t.text}`)
          .join('\n');
      const fullHandoffTranscript = [
        demoSalesConfig?.chatContextTranscript?.trim() || '',
        callTranscriptText,
      ]
        .filter(Boolean)
        .join('\n');

      // 3. Create ring in Worker v1.2
      const handoffRes = await requestWorkerHandoff(workerUrl, {
        sessionReceipt: session.sessionReceipt,
        summary,
        reason,
        customerName: customerName || undefined,
        customerPhone: customerPhone || undefined,
        orderId,
        transcript: fullHandoffTranscript || undefined,
      });

      if (endingRef.current || phaseRef.current === 'ended' || phaseRef.current === 'idle') {
        cleanupHandoffRtcAndTimers();
        handoffInProgressRef.current = false;
        return;
      }

      if (handoffRes.officeClosed || handoffRes.code === 'OUTSIDE_OFFICE_HOURS') {
        enterCallbackFallback('office_closed', {
          summary,
          reason,
          customerName,
          customerPhone,
        });
        return;
      }

      if (!handoffRes.ok || !handoffRes.callId || handoffRes.status === 'missed') {
        enterCallbackFallback('no_staff', {
          summary,
          reason,
          customerName,
          customerPhone,
        });
        return;
      }

      handoffCallIdRef.current = handoffRes.callId;
      onHandoffTriggered?.();

      // For Merchant Support Voice Calls, enrich the Super Admin ringing call document
      // with full merchant account details & live transcript so far.
      if (supportCallConfig?.enabled && supportCallConfig.supportTenantId) {
        const formattedTranscript = currentTranscript
          .map((t) => `${t.speaker === 'ai' ? 'AI সাপোর্ট' : t.speaker === 'system' ? 'সিস্টেম' : 'মার্চেন্ট'}: ${t.text}`)
          .join('\n');
        void enrichSupportIncomingCall(
          db,
          supportCallConfig.supportTenantId,
          handoffRes.callId,
          supportCallConfig.merchantContext,
          formattedTranscript,
        );
      }

      // 4. Create WebRTC PeerConnection with existing customer mic stream
      const micStream = ctrl.getMicStream();
      if (!micStream || typeof RTCPeerConnection === 'undefined') {
        await sendWorkerHandoffSignal(workerUrl, {
          sessionReceipt: session.sessionReceipt,
          type: 'end',
        });
        enterCallbackFallback('webrtc_failed', {
          summary,
          reason,
          customerName,
          customerPhone,
        });
        return;
      }

      const pc = new RTCPeerConnection(RTC_CONFIGURATION);
      pcRef.current = pc;

      for (const track of micStream.getAudioTracks()) {
        track.enabled = !mutedRef.current;
        pc.addTrack(track, micStream);
      }

      let remoteStreamReady = false;

      const tryCompleteStaffConnection = () => {
        if (handoffConnectedRef.current || endingRef.current) return;
        const iceConnected =
          pc.iceConnectionState === 'connected' ||
          pc.iceConnectionState === 'completed' ||
          pc.connectionState === 'connected';
        if (!remoteStreamReady || !iceConnected) return;

        handoffConnectedRef.current = true;
        handoffInProgressRef.current = false;

        if (pollTimerRef.current !== null) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        if (webrtcTimeoutRef.current !== null) {
          window.clearTimeout(webrtcTimeoutRef.current);
          webrtcTimeoutRef.current = null;
        }
        stopRingTone();

        const staffLabel = staffNameRef.current || 'স্টাফ';
        setConnectedStaffName(staffLabel);
        setHandoffNotice(null);
        setCallbackStatus('none');
        setPhase('handoff_staff');
        ctrl.detachGeminiKeepCallForStaff(staffLabel);
      };

      pc.ontrack = (evt) => {
        const stream = evt.streams?.[0] || new MediaStream([evt.track]);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = stream;
          void remoteAudioRef.current.play().catch(() => undefined);
        }
        remoteStreamReady = true;
        tryCompleteStaffConnection();
      };

      pc.onicecandidate = (evt) => {
        if (!evt.candidate || endingRef.current || !handoffCallIdRef.current) return;
        void sendWorkerHandoffSignal(workerUrl, {
          sessionReceipt: session.sessionReceipt,
          type: 'ice',
          data: JSON.stringify(evt.candidate.toJSON()),
        });
      };

      const handleRtcFailure = () => {
        if (handoffConnectedRef.current) {
          // Staff call was active and connection dropped
          void finishCall();
          return;
        }
        void sendWorkerHandoffSignal(workerUrl, {
          sessionReceipt: session.sessionReceipt,
          type: 'end',
        });
        enterCallbackFallback('webrtc_failed', {
          summary,
          reason,
          customerName,
          customerPhone,
        });
      };

      pc.oniceconnectionstatechange = () => {
        tryCompleteStaffConnection();
        if (pc.iceConnectionState === 'failed') {
          handleRtcFailure();
        }
      };

      pc.onconnectionstatechange = () => {
        tryCompleteStaffConnection();
        if (pc.connectionState === 'failed') {
          handleRtcFailure();
        }
      };

      try {
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        const offerSignal = await sendWorkerHandoffSignal(workerUrl, {
          sessionReceipt: session.sessionReceipt,
          type: 'offer',
          data: JSON.stringify(offer),
        });
        if (!offerSignal.ok) {
          throw new Error('offer-signal-failed');
        }
      } catch {
        enterCallbackFallback('webrtc_failed', {
          summary,
          reason,
          customerName,
          customerPhone,
        });
        return;
      }

      // 5. Poll Worker /v1/handoff/status every 1s for staff answer, ICE, missed, or ended
      const pollOnce = async () => {
        if (endingRef.current || !handoffCallIdRef.current) return;
        const st = await pollWorkerHandoffStatus(workerUrl, session.sessionReceipt);
        if (endingRef.current || !handoffCallIdRef.current) return;
        if (!st.ok) return;

        if (st.answeredByName?.trim()) {
          staffNameRef.current = st.answeredByName.trim();
          setConnectedStaffName(st.answeredByName.trim());
        }

        if (st.status === 'missed') {
          enterCallbackFallback('missed', {
            summary,
            reason,
            customerName,
            customerPhone,
          });
          return;
        }

        if (st.status === 'ended') {
          void finishCall();
          return;
        }

        if (st.staffAnswer && !appliedStaffAnswerRef.current && pcRef.current) {
          const parsedAnswer = safeParseRtcJson<RTCSessionDescriptionInit>(st.staffAnswer);
          if (parsedAnswer && parsedAnswer.sdp) {
            try {
              appliedStaffAnswerRef.current = true;
              await pcRef.current.setRemoteDescription(new RTCSessionDescription(parsedAnswer));

              for (const queued of pendingStaffIceRef.current) {
                await pcRef.current.addIceCandidate(new RTCIceCandidate(queued)).catch(() => undefined);
              }
              pendingStaffIceRef.current = [];

              // Start strict 15s timeout to establish WebRTC media
              if (webrtcTimeoutRef.current === null) {
                webrtcTimeoutRef.current = window.setTimeout(() => {
                  if (!handoffConnectedRef.current && !endingRef.current) {
                    void sendWorkerHandoffSignal(workerUrl, {
                      sessionReceipt: session.sessionReceipt,
                      type: 'end',
                    });
                    enterCallbackFallback('webrtc_failed', {
                      summary,
                      reason,
                      customerName,
                      customerPhone,
                    });
                  }
                }, WEBRTC_CONNECT_TIMEOUT_MS);
              }
            } catch {
              appliedStaffAnswerRef.current = false;
            }
          }
        }

        if (Array.isArray(st.staffIce) && pcRef.current) {
          for (const rawCandidate of st.staffIce) {
            const key = typeof rawCandidate === 'string' ? rawCandidate : JSON.stringify(rawCandidate);
            if (!key || appliedStaffIceRef.current.has(key)) continue;
            appliedStaffIceRef.current.add(key);

            const parsedCandidate = safeParseRtcJson<RTCIceCandidateInit>(rawCandidate);
            if (!parsedCandidate) continue;

            if (pcRef.current.remoteDescription) {
              await pcRef.current
                .addIceCandidate(new RTCIceCandidate(parsedCandidate))
                .catch(() => undefined);
            } else {
              pendingStaffIceRef.current.push(parsedCandidate);
            }
          }
        }
      };

      void pollOnce();
      pollTimerRef.current = window.setInterval(() => {
        void pollOnce();
      }, HANDOFF_POLL_INTERVAL_MS);
    },
    [
      activeBusinessName,
      callbackName,
      callbackPhone,
      callerName,
      callerPhone,
      cleanupHandoffRtcAndTimers,
      demoSalesConfig?.chatContextTranscript,
      demoSalesEnabled,
      enterCallbackFallback,
      finishCall,
      salesName,
      salesPhone,
      startHoldRingTone,
      stopRingTone,
      supportCallConfig,
      workerUrl,
    ],
  );

  // Poll /v1/handoff/status even while staff connected (so if staff ends call first, customer cleanly ends!)
  useEffect(() => {
    if (phase !== 'handoff_staff' || !workerUrl.trim()) return;

    const id = window.setInterval(async () => {
      const receipt = controllerRef.current?.getSession()?.sessionReceipt;
      if (!receipt || endingRef.current) return;
      const st = await pollWorkerHandoffStatus(workerUrl, receipt);
      if (st.ok && st.status === 'ended' && !endingRef.current) {
        void finishCall();
      }
    }, 2000);

    return () => window.clearInterval(id);
  }, [finishCall, phase, workerUrl]);

  // Call timer + auto-end at maxDurationSeconds (continues counting through AI + Handoff + Staff)
  useEffect(() => {
    if (
      phase !== 'listening' &&
      phase !== 'speaking' &&
      phase !== 'handoff_connecting' &&
      phase !== 'handoff_staff'
    ) {
      return;
    }

    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => {
        const next = prev + 1;
        if (maxDurationSeconds > 0 && next >= maxDurationSeconds) {
          void finishCall();
        }
        return next;
      });
    }, 1000);

    return () => window.clearInterval(interval);
  }, [phase, maxDurationSeconds, finishCall]);

  // Send end beacon exactly once if user closes tab / navigates away mid-call
  useEffect(() => {
    const handlePageHide = () => {
      const receipt = controllerRef.current?.getSession()?.sessionReceipt;
      if (handoffCallIdRef.current && receipt && workerUrl.trim()) {
        void sendWorkerHandoffSignal(
          workerUrl,
          { sessionReceipt: receipt, type: 'end' },
          true,
        );
      }
      controllerRef.current?.sendEndBeaconIfActive();
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      cleanupHandoffRtcAndTimers();
      const ctrl = controllerRef.current;
      if (ctrl) {
        ctrl.sendEndBeaconIfActive();
        void ctrl.end();
      }
    };
  }, [cleanupHandoffRtcAndTimers, workerUrl]);

  const autoStartedRef = useRef(false);
  const handleStartCallRef = useRef<(() => Promise<void>) | null>(null);

  const handleStartCall = async () => {
    if (disabledReason) {
      setErrorMessage(disabledReason);
      setErrorCode('CALL_GUARDRAIL_BLOCKED');
      setErrorMeta(null);
      setCopiedErrorCode(false);
      setIsMicError(false);
      setPhase('error');
      return;
    }

    if (!workerUrl.trim()) {
      setErrorMessage('ভয়েস সার্ভার URL যুক্ত নেই — অ্যাডমিন সেটিংস যাচাই করুন।');
      setErrorCode('CFG_NO_WORKER_URL');
      setErrorMeta('/v1/session');
      setCopiedErrorCode(false);
      setIsMicError(false);
      setPhase('error');
      return;
    }

    if (rateLimitPerMinute && rateLimitPerMinute > 0) {
      const rateCheck = checkWidgetCallRateLimit(widgetKey, rateLimitPerMinute);
      if (!rateCheck.allowed) {
        setErrorMessage(
          `অল্প সময়ে অনেকগুলো কল হয়েছে — অনুগ্রহ করে ${toBanglaNumber(rateCheck.retryAfterSeconds)} সেকেন্ড পরে আবার চেষ্টা করুন।`,
        );
        setErrorCode('CLIENT_RATE_LIMITED');
        setErrorMeta(null);
        setCopiedErrorCode(false);
        setIsMicError(false);
        setPhase('error');
        return;
      }
    }

    wasConnectedRef.current = false;
    endingRef.current = false;
    handoffInProgressRef.current = false;
    handoffConnectedRef.current = false;
    handoffCallIdRef.current = null;
    appliedStaffAnswerRef.current = false;
    appliedStaffIceRef.current = new Set();
    pendingStaffIceRef.current = [];
    setErrorMessage(null);
    setErrorCode(null);
    setErrorMeta(null);
    setCopiedErrorCode(false);
    setIsMicError(false);
    setTranscript([]);
    setElapsedSeconds(0);
    setMaxDurationSeconds(0);
    setEndDuration(0);
    setEndResult(null);
    setMuted(false);
    setConnectedStaffName(null);
    setHandoffNotice(null);
    setCallbackStatus('none');
    setCallbackName('');
    setCallbackPhone('');
    setCallbackReason('');
    setCallbackSummary('');
    setCallbackError(null);
    setLevels({ customer: 0, ai: 0 });
    // Reset landing-demo sales state for fresh call session
    manualSalesTouchedRef.current = { plan: false, name: false, phone: false, email: false };
    creatingSalesOrderRef.current = false;
    createdSalesOrderRef.current = null;
    paymentVerifiedPaidRef.current = false;
    paymentNotifiedAiRef.current = false;
    localSalesSessionFallbackRef.current = `demo_local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setSalesCardOpen(false);
    setSalesName('');
    setSalesPhone('');
    setSalesEmail('');
    setSalesConfirmHint(false);
    setCreatingSalesOrder(false);
    setSalesOrderError(null);
    setCreatedSalesOrder(null);
    setPaymentSheetOpen(false);
    setPaymentSessionLoading(false);
    setPaymentSessionError(null);
    setPaymentWallets([]);
    setPaymentUrl('');
    setPaymentVerifiedPaid(false);
    setTrxInput('');
    setSavingTrx(false);
    setTrxSaved(false);
    setTrxError(null);
    setPhase('requesting_mic');

    const cleanCallerName = (callerName || '').trim();
    const greetingInstruction =
      demoSalesEnabled && demoSalesConfig?.greetingInstruction
        ? demoSalesConfig.greetingInstruction
        : supportCallConfig?.enabled && supportCallConfig.greetingInstruction
          ? supportCallConfig.greetingInstruction
          : useCallerNameInGreeting && cleanCallerName
            ? `কল শুরু হয়েছে। কাস্টমারের পরিচিত নাম ${cleanCallerName}। সালাম দিয়ে তার নাম ধরে আন্তরিকভাবে কথা শুরু করুন।`
            : undefined;

    const ctrl = new GeminiLiveCallController(
      workerUrl,
      widgetKey,
      {
        onStatusChange: (next) => {
          if (endingRef.current) return;
          if (
            phaseRef.current === 'handoff_connecting' ||
            phaseRef.current === 'handoff_staff'
          ) {
            return;
          }
          setPhase(next);
        },
        onConnected: (session: WorkerSessionSuccess) => {
          wasConnectedRef.current = true;
          if (rateLimitPerMinute && rateLimitPerMinute > 0) {
            recordWidgetCallAttempt(widgetKey);
          }
          if (session.businessName) setActiveBusinessName(session.businessName);
          if (session.botName) setActiveBotName(session.botName);
          if (typeof session.inOfficeHours === 'boolean') {
            setSessionOfficeHours(session.inOfficeHours);
            sessionOfficeHoursRef.current = session.inOfficeHours;
          } else if (session.officeClosed === true) {
            setSessionOfficeHours(false);
            sessionOfficeHoursRef.current = false;
          }
          const sessionMax =
            typeof session.maxDurationSeconds === 'number' && session.maxDurationSeconds > 0
              ? session.maxDurationSeconds
              : 0;
          const cap =
            typeof maxCapSeconds === 'number' && maxCapSeconds > 0
              ? Math.round(maxCapSeconds)
              : 0;
          const effectiveMax =
            sessionMax > 0 && cap > 0 ? Math.min(sessionMax, cap) : cap || sessionMax;
          setMaxDurationSeconds(effectiveMax);
          onCallConnected?.(session);
        },
        onTranscriptUpdate: (entries) => {
          setTranscript(entries);
        },
        onAudioLevels: (nextLevels) => {
          setLevels(nextLevels);
        },
        onToolCall: (toolCall) => {
          if (toolCall.name === 'request_human_handoff') {
            void startHumanHandoff({ toolCall, manual: false });
          }
        },
        onSalesToolCall: demoSalesEnabled
          ? (toolCall) => {
              handleDemoSalesToolCallRef.current(toolCall);
            }
          : undefined,
        onRemoteClose: (reasonBangla, closeInfo) => {
          const isAbnormalWsClose =
            Boolean(closeInfo?.code) &&
            closeInfo!.code !== 1000 &&
            closeInfo!.code !== 1001 &&
            closeInfo!.code !== 1005;
          if (
            isAbnormalWsClose &&
            (phaseRef.current === 'listening' || phaseRef.current === 'speaking') &&
            (controllerRef.current?.getElapsedSeconds() ?? 0) <= 3 &&
            !(controllerRef.current?.getFormattedTranscript() ?? '').trim()
          ) {
            const ctrlRef = controllerRef.current;
            controllerRef.current = null;
            if (ctrlRef) {
              void ctrlRef.end();
            }
            const wsReason = closeInfo?.reason?.trim();
            setErrorMessage(
              reasonBangla ||
                'AI ভয়েস সংযোগ শুরু হওয়ার পরপরই বিচ্ছিন্ন হয়েছে। আবার চেষ্টা করুন।',
            );
            setErrorCode(`WS_CLOSE_${closeInfo!.code}`);
            setErrorMeta(
              [wsReason, 'gemini-live-ws'].filter(Boolean).join(' · ') || null,
            );
            setIsMicError(false);
            setPhase('error');
            return;
          }
          if (
            phaseRef.current === 'listening' ||
            phaseRef.current === 'speaking' ||
            phaseRef.current === 'handoff_connecting'
          ) {
            void finishCall();
          }
        },
      },
      greetingInstruction ? { greetingInstruction } : undefined,
    );

    controllerRef.current = ctrl;

    try {
      await ctrl.start();
    } catch (err) {
      controllerRef.current = null;
      wasConnectedRef.current = false;
      if (err instanceof CallStartError) {
        setErrorMessage(err.message);
        setErrorCode(err.supportCode || err.code);
        const metaParts: string[] = [];
        if (err.wsCloseReason) metaParts.push(err.wsCloseReason);
        if (err.endpoint) metaParts.push(err.endpoint);
        if (typeof err.httpStatus === 'number' && err.httpStatus > 0) {
          metaParts.push(`HTTP ${err.httpStatus}`);
        }
        setErrorMeta(metaParts.length > 0 ? metaParts.join(' · ') : null);
        setIsMicError(err.code === 'MIC_DENIED');
      } else {
        setErrorMessage('কল সংযোগ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
        setErrorCode('CALL_START_UNKNOWN');
        setErrorMeta(null);
        setIsMicError(false);
      }
      setPhase('error');
    }
  };

  useEffect(() => {
    handleStartCallRef.current = handleStartCall;
  });

  useEffect(() => {
    if (!autoStart || autoStartedRef.current) return;
    if (phaseRef.current !== 'idle' || disabledReason) return;
    autoStartedRef.current = true;
    void handleStartCallRef.current?.();
  }, [autoStart, disabledReason]);

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    controllerRef.current?.setMuted(nextMuted);
  };

  const handleResetToIdle = () => {
    cleanupHandoffRtcAndTimers();
    wasConnectedRef.current = false;
    setErrorMessage(null);
    setErrorCode(null);
    setErrorMeta(null);
    setCopiedErrorCode(false);
    setIsMicError(false);
    setTranscript([]);
    setElapsedSeconds(0);
    setEndDuration(0);
    setEndResult(null);
    setConnectedStaffName(null);
    setHandoffNotice(null);
    setCallbackStatus('none');
    setCallbackError(null);
    setPhase('idle');
  };

  const lastCustomerLine = useMemo(() => {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].speaker === 'customer') return transcript[i].text;
    }
    return null;
  }, [transcript]);

  const lastAiLine = useMemo(() => {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].speaker === 'ai') return transcript[i].text;
    }
    return null;
  }, [transcript]);

  const isAiActiveCall = phase === 'listening' || phase === 'speaking';
  const isHandoffConnecting = phase === 'handoff_connecting';
  const isStaffConnected = phase === 'handoff_staff';
  const isLiveOrHandoff = isAiActiveCall || isHandoffConnecting || isStaffConnected;
  const isConnecting = phase === 'requesting_mic' || phase === 'connecting';
  const remainingSeconds =
    maxDurationSeconds > 0 ? Math.max(0, maxDurationSeconds - elapsedSeconds) : null;
  const showRemainingHint = isLiveOrHandoff && remainingSeconds !== null && remainingSeconds <= 60;

  const aiSpeakingNow = phase === 'speaking' || (isAiActiveCall && levels.ai > 0.06);
  const customerSpeakingNow = !muted && !aiSpeakingNow && levels.customer > 0.05;
  const activeEnergy = aiSpeakingNow
    ? Math.max(0.24, levels.ai)
    : customerSpeakingNow
      ? Math.max(0.22, levels.customer)
      : 0;

  const orbScale = isAiActiveCall ? 1 + activeEnergy * 0.14 : 1;

  const statusText = (() => {
    switch (phase) {
      case 'requesting_mic':
        return 'মাইক্রোফোনের অনুমতি চাওয়া হচ্ছে…';
      case 'connecting':
        return 'সংযোগ হচ্ছে…';
      case 'speaking':
        return 'AI বলছে';
      case 'listening':
        return muted ? 'মিউট করা আছে' : 'শুনছি';
      case 'handoff_connecting':
        return 'স্টাফের সাথে যোগ করা হচ্ছে';
      case 'handoff_staff':
        return `${connectedStaffName || 'স্টাফ'} কথা বলছেন`;
      case 'ending':
        return 'কল শেষ হচ্ছে…';
      case 'ended':
        return 'কল শেষ';
      case 'error':
        return 'সংযোগ ব্যর্থ';
      default:
        return welcomeText?.trim() || 'কথা বলতে নিচের বাটনে ট্যাপ করুন';
    }
  })();

  const containerHeightClass = fullScreen
    ? 'min-h-[100dvh] rounded-none border-0'
    : 'min-h-[600px] sm:min-h-[640px] rounded-[24px] border border-[#FAF6F0]/12 shadow-[0_32px_90px_-24px_rgba(6,35,30,0.85)]';

  const orbCoreBackground = isHandoffConnecting
    ? 'radial-gradient(circle at 34% 30%, #DFFCF0 0%, #5BE096 34%, #0E6B5C 72%, #E9A426 100%)'
    : 'radial-gradient(circle at 34% 30%, #FFF3CE 0%, #F4BC4D 32%, #E9A426 62%, #0E6B5C 100%)';

  return (
    <section
      className={`relative overflow-hidden bg-[#06231E] text-[#FAF6F0] flex flex-col justify-between select-none ${containerHeightClass}`}
    >
      {/* Hidden WebRTC remote staff audio element */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Theatrical Deep Teal + Shifted Handoff Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: isStaffConnected
            ? 'radial-gradient(ellipse 75% 58% at 50% 34%, rgba(47, 191, 113, 0.24) 0%, rgba(10, 46, 39, 0.92) 52%, #06231E 88%)'
            : isHandoffConnecting
              ? 'radial-gradient(ellipse 75% 58% at 50% 38%, rgba(47, 191, 113, 0.34) 0%, rgba(14, 107, 92, 0.65) 45%, #06231E 86%)'
              : 'radial-gradient(ellipse 75% 58% at 50% 38%, rgba(14, 107, 92, 0.52) 0%, rgba(10, 46, 39, 0.88) 48%, #06231E 86%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2 h-80 w-80 rounded-full blur-3xl transition-opacity duration-500"
        style={{
          opacity: isLiveOrHandoff ? 0.42 + activeEnergy * 0.35 : isConnecting ? 0.32 : 0.2,
          background: isHandoffConnecting || isStaffConnected
            ? 'radial-gradient(circle, rgba(91, 224, 150, 0.58) 0%, rgba(14, 107, 92, 0.28) 60%, transparent 75%)'
            : aiSpeakingNow
              ? 'radial-gradient(circle, rgba(233, 164, 38, 0.7) 0%, rgba(14, 107, 92, 0.22) 60%, transparent 75%)'
              : customerSpeakingNow
                ? 'radial-gradient(circle, rgba(47, 191, 113, 0.6) 0%, rgba(14, 107, 92, 0.25) 60%, transparent 75%)'
                : 'radial-gradient(circle, rgba(233, 164, 38, 0.48) 0%, rgba(14, 107, 92, 0.24) 60%, transparent 75%)',
        }}
      />

      {/* TOP STAGE HEADER: Business name, Bot/Staff name, Timer & Close */}
      <header className="relative z-10 px-5 pt-5 pb-3 sm:px-7 sm:pt-6 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-serif-bn text-lg sm:text-xl font-bold text-[#FAF6F0] truncate">
            {activeBusinessName || 'Xona AI'}
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-[#B9CFC9] truncate">
            {isStaffConnected
              ? `${connectedStaffName || 'স্টাফ'} · সরাসরি ভয়েস কল`
              : isHandoffConnecting
                ? 'স্টাফকে রিং করা হচ্ছে…'
                : demoMode
                  ? `${activeBotName || 'AI সহকারী'} · লাইভ ডেমো${
                      maxCapSeconds && maxCapSeconds > 0
                        ? ` (সর্বোচ্চ ${toBanglaNumber(Math.max(1, Math.round(maxCapSeconds / 60)))} মিনিট)`
                        : ''
                    }`
                  : activeBotName || 'AI সহকারী'}
          </p>
        </div>

        <div className={`flex items-center gap-2.5 shrink-0 ${reserveCloseSpace ? 'pr-11' : ''}`}>
          {(isLiveOrHandoff || phase === 'ending') && (
            <div className="flex flex-col items-end">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#FAF6F0]/15 bg-[#0A2E27]/75 px-3 py-1 text-xs font-semibold tabular-nums text-[#FAF6F0]">
                <span
                  className={`h-2 w-2 rounded-full animate-pulse ${
                    isHandoffConnecting ? 'bg-[#E9A426]' : 'bg-[#2FBF71]'
                  }`}
                />
                <span>{formatCallDuration(elapsedSeconds)}</span>
              </div>
              {showRemainingHint && remainingSeconds !== null && (
                <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#E9A426] tabular-nums">
                  <Clock className="h-3 w-3" strokeWidth={2} />
                  <span>আর {toBanglaNumber(remainingSeconds)} সেকেন্ড বাকি</span>
                </span>
              )}
            </div>
          )}

          {onClose && (
            <button
              type="button"
              onClick={() => {
                if (isLiveOrHandoff || isConnecting) {
                  void finishCall().then(() => onClose());
                } else {
                  onClose();
                }
              }}
              aria-label="বন্ধ করুন"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#FAF6F0]/18 bg-[#0A2E27]/70 text-[#FAF6F0] hover:border-[#E9A426]/65 transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
        </div>
      </header>

      {/* CENTRE STAGE */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-5 py-4 text-center overflow-y-auto">
        {phase === 'error' ? (
          <div className="max-w-sm w-full space-y-4">
            <div className="mx-auto flex h-18 w-18 items-center justify-center rounded-full border border-[#E4572E]/45 bg-[#E4572E]/14 text-[#FF9D82] shadow-[0_0_40px_-8px_rgba(228,87,46,0.5)]">
              {isMicError ? (
                <MicOff className="h-8 w-8" strokeWidth={1.7} />
              ) : (
                <AlertCircle className="h-8 w-8" strokeWidth={1.7} />
              )}
            </div>
            <div>
              <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#FAF6F0]">
                {isMicError ? 'মাইক্রোফোন চালু করা প্রয়োজন' : 'কল শুরু করা যায়নি'}
              </h2>
              <p className="mt-2 text-sm text-[#D6EAE5] leading-relaxed">
                {errorMessage || 'সংযোগ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'}
              </p>
            </div>

            <div className="rounded-xl border border-[#FAF6F0]/14 bg-[#0A2E27]/85 px-3.5 py-2.5 text-left space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-[#B9CFC9]">সাপোর্ট কোড</span>
                <button
                  type="button"
                  onClick={() => {
                    const copyText = [errorCode || 'CALL_ERROR', errorMeta].filter(Boolean).join(' · ');
                    void navigator.clipboard?.writeText(copyText).then(() => {
                      setCopiedErrorCode(true);
                      window.setTimeout(() => setCopiedErrorCode(false), 2000);
                    }).catch(() => undefined);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E9A426] hover:underline cursor-pointer"
                >
                  {copiedErrorCode ? (
                    <>
                      <Check className="h-3 w-3" strokeWidth={2.5} />
                      <span>কপি হয়েছে</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" strokeWidth={2} />
                      <span>কপি</span>
                    </>
                  )}
                </button>
              </div>
              <p className="font-mono text-xs text-[#FFBE9F] break-all select-all">
                {errorCode || 'CALL_START_UNKNOWN'}
                {errorMeta ? ` · ${errorMeta}` : ''}
              </p>
            </div>

            {demoMode && (
              <p className="text-[11px] text-[#7CE8AB]">
                ব্যর্থ চেষ্টায় আপনার আজকের ডেমো কোটা কাটা হয়নি।
              </p>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => void handleStartCall()}
                className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={2} />
                <span>আবার চেষ্টা করুন</span>
              </button>
            </div>
          </div>
        ) : phase === 'ended' ? (
          <div className="max-w-sm w-full space-y-5">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border border-[#2FBF71]/40 bg-[#2FBF71]/14 text-[#2FBF71] shadow-[0_0_40px_-10px_rgba(47,191,113,0.45)]">
              <CheckCircle2 className="h-9 w-9" strokeWidth={1.7} />
            </div>

            <div>
              <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0]">
                কল শেষ হয়েছে
              </h2>
              {mode === 'customer-widget' && (
                <p className="mt-2 text-sm text-[#B9CFC9]">
                  {activeBusinessName}-এর সাথে কথা বলার জন্য ধন্যবাদ।
                </p>
              )}
            </div>

            {callbackStatus === 'saved' && (
              <div className="rounded-2xl border border-[#2FBF71]/40 bg-[#2FBF71]/14 px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#7CE8AB]">
                কলব্যাকের জন্য তথ্য রাখা হয়েছে
              </div>
            )}

            <div className="rounded-[20px] border border-[#FAF6F0]/12 bg-[#0A2E27]/72 backdrop-blur-md px-5 py-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[#B9CFC9]">কলের সময়কাল</span>
                <span className="font-bold text-[#FAF6F0] tabular-nums">
                  {formatCallDuration(endDuration)}
                </span>
              </div>

              {connectedStaffName && (
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#FAF6F0]/10">
                  <span className="text-[#B9CFC9]">স্টাফ সংযোগ</span>
                  <span className="font-semibold text-[#7CE8AB]">{connectedStaffName}</span>
                </div>
              )}

              {mode === 'tenant-test' && typeof endResult?.minutesUsed === 'number' && (
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#FAF6F0]/10">
                  <span className="text-[#B9CFC9]">ব্যবহৃত মিনিট</span>
                  <span className="font-bold text-[#E9A426] tabular-nums">
                    {toBanglaNumber(endResult.minutesUsed)} মিনিট
                  </span>
                </div>
              )}

              {mode === 'tenant-test' && typeof endResult?.minutesBalance === 'number' && (
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#FAF6F0]/10">
                  <span className="text-[#B9CFC9]">অবশিষ্ট মিনিট</span>
                  <span className="font-semibold text-[#FAF6F0] tabular-nums">
                    {toBanglaNumber(endResult.minutesBalance)} মিনিট
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              {demoMode && (
                <Link
                  to="/signup"
                  onClick={() => onClose?.()}
                  className="xona-btn-primary px-6 py-3 text-sm"
                >
                  <span>ফ্রি অ্যাকাউন্ট খুলুন</span>
                </Link>
              )}

              <button
                type="button"
                onClick={() => (autoStart ? void handleStartCall() : handleResetToIdle())}
                className={
                  demoMode
                    ? 'xona-btn-secondary px-5 py-3 text-sm cursor-pointer !text-[#FAF6F0] !border-[#FAF6F0]/30'
                    : 'xona-btn-primary px-6 py-3 text-sm cursor-pointer'
                }
              >
                <Phone className="h-4 w-4" strokeWidth={2} />
                <span>{mode === 'tenant-test' ? 'আবার টেস্ট কল করুন' : 'আবার কল করুন'}</span>
              </button>

              {transcript.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTranscriptOpen(true)}
                  className="xona-btn-secondary px-5 py-3 text-sm cursor-pointer !text-[#FAF6F0] !border-[#FAF6F0]/30"
                >
                  <FileText className="h-4 w-4" strokeWidth={1.8} />
                  <span>পুরো কথোপকথন</span>
                </button>
              )}
            </div>
          </div>
        ) : isStaffConnected ? (
          /* LIVE HUMAN STAFF CONNECTED STAGE */
          <div className="w-full max-w-md flex flex-col items-center space-y-5">
            <div className="relative flex h-40 w-40 items-center justify-center">
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-full border-2 border-[#2FBF71]/40 animate-xona-ring-1"
              />
              <span
                aria-hidden="true"
                className="absolute inset-3 rounded-full border border-[#E9A426]/35"
              />
              <div className="relative flex h-28 w-28 items-center justify-center rounded-full border-2 border-[#E9A426] bg-[#0E6B5C] font-serif-bn text-3xl font-bold text-[#FAF6F0] shadow-[0_0_45px_-6px_rgba(47,191,113,0.65)]">
                {getStaffInitials(connectedStaffName, '')}
              </div>
              <span className="absolute bottom-3 right-3 flex h-8 w-8 items-center justify-center rounded-full border-2 border-[#06231E] bg-[#2FBF71] text-[#06231E] shadow-md">
                <Headphones className="h-4 w-4" strokeWidth={2.2} />
              </span>
            </div>

            <div className="space-y-1.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#2FBF71]/45 bg-[#2FBF71]/16 px-3.5 py-1 text-xs font-bold text-[#7CE8AB]">
                <span className="h-2 w-2 rounded-full bg-[#2FBF71] animate-pulse" />
                <span>সরাসরি কথা বলছেন</span>
              </span>
              <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0]">
                {connectedStaffName || 'স্টাফ'}
              </h2>
              <p className="text-xs sm:text-sm text-[#B9CFC9]">
                {muted
                  ? 'আপনার মাইক্রোফোন মিউট করা আছে'
                  : 'WebRTC ভয়েস সংযুক্ত — নির্দ্বিধায় কথা বলুন'}
              </p>
            </div>
          </div>
        ) : (
          /* ACTIVE AI / HANDOFF RINGING / IDLE / CONNECTING THEATRICAL ORB STAGE */
          <div className="w-full max-w-md flex flex-col items-center">
            {handoffNotice && (
              <div
                role="status"
                className={`mb-4 w-full rounded-2xl border px-3.5 py-2.5 text-xs sm:text-sm font-semibold ${
                  callbackStatus === 'saved'
                    ? 'border-[#2FBF71]/45 bg-[#2FBF71]/16 text-[#7CE8AB]'
                    : 'border-[#E9A426]/45 bg-[#E9A426]/14 text-[#FFE094]'
                }`}
              >
                {handoffNotice}
              </div>
            )}

            <div className="relative flex h-44 w-44 sm:h-52 sm:w-52 items-center justify-center">
              {(isConnecting || isAiActiveCall || isHandoffConnecting) && (
                <>
                  <span
                    aria-hidden="true"
                    className={`absolute inset-2 rounded-full border animate-xona-ring-1 ${
                      isHandoffConnecting
                        ? 'border-[#5BE096]/65'
                        : customerSpeakingNow
                          ? 'border-[#2FBF71]/55'
                          : 'border-[#E9A426]/50'
                    }`}
                  />
                  <span
                    aria-hidden="true"
                    className={`absolute inset-2 rounded-full border animate-xona-ring-2 ${
                      isHandoffConnecting
                        ? 'border-[#E9A426]/65'
                        : customerSpeakingNow
                          ? 'border-[#6EE7C8]/40'
                          : 'border-[#0E6B5C]/65'
                    }`}
                  />
                </>
              )}

              {/* Outer Halo */}
              <div
                aria-hidden="true"
                className="absolute inset-4 rounded-full transition-transform duration-150"
                style={{
                  transform: `scale(${orbScale})`,
                  background: isHandoffConnecting
                    ? 'radial-gradient(circle at 42% 38%, rgba(91, 224, 150, 0.42) 0%, rgba(14, 107, 92, 0.72) 55%, rgba(6, 35, 30, 0.15) 100%)'
                    : 'radial-gradient(circle at 42% 38%, rgba(233, 164, 38, 0.35) 0%, rgba(14, 107, 92, 0.65) 55%, rgba(6, 35, 30, 0.15) 100%)',
                  boxShadow: isHandoffConnecting
                    ? '0 0 68px -6px rgba(91, 224, 150, 0.6), inset 0 0 28px rgba(250, 246, 240, 0.18)'
                    : aiSpeakingNow
                      ? '0 0 65px -6px rgba(233, 164, 38, 0.62), inset 0 0 28px rgba(250, 246, 240, 0.18)'
                      : customerSpeakingNow
                        ? '0 0 60px -6px rgba(47, 191, 113, 0.55), inset 0 0 28px rgba(110, 231, 200, 0.2)'
                        : '0 0 50px -10px rgba(233, 164, 38, 0.42), inset 0 0 24px rgba(250, 246, 240, 0.12)',
                }}
              />

              {/* Core Orb */}
              <div
                aria-hidden="true"
                className={`relative h-24 w-24 sm:h-28 sm:w-28 rounded-full flex items-center justify-center transition-transform duration-150 ${
                  !isAiActiveCall ? 'animate-xona-breathe' : ''
                }`}
                style={{
                  transform: isAiActiveCall ? `scale(${0.96 + activeEnergy * 0.22})` : undefined,
                  background: orbCoreBackground,
                  boxShadow:
                    '0 0 38px rgba(233, 164, 38, 0.58), inset 0 -10px 24px rgba(6, 35, 30, 0.45)',
                }}
              >
                {isHandoffConnecting && (
                  <PhoneCall className="h-9 w-9 text-[#06231E] animate-pulse" strokeWidth={2.2} />
                )}
              </div>
            </div>

            {/* Waveform */}
            <div
              aria-hidden="true"
              className="mt-5 h-11 w-full max-w-[280px] flex items-center justify-center gap-1.5"
            >
              {WAVE_BAR_WEIGHTS.map((weight, idx) => {
                let heightPx = 4;
                if (isAiActiveCall) {
                  if (activeEnergy > 0.04) {
                    const wavePhase = Math.sin(idx * 0.85 + Date.now() / 160) * 0.22 + 0.78;
                    heightPx = Math.max(6, Math.round(weight * activeEnergy * wavePhase * 44));
                  } else {
                    heightPx = Math.round(5 + weight * 6);
                  }
                } else if (isConnecting || isHandoffConnecting) {
                  heightPx = Math.round(7 + weight * 16);
                } else {
                  heightPx = Math.round(4 + weight * 5);
                }

                const barColor = isHandoffConnecting
                  ? 'bg-gradient-to-t from-[#0E6B5C] to-[#5BE096]'
                  : aiSpeakingNow
                    ? 'bg-gradient-to-t from-[#D99117] to-[#F9D67A]'
                    : customerSpeakingNow
                      ? 'bg-gradient-to-t from-[#0E6B5C] to-[#5BE096]'
                      : 'bg-[#FAF6F0]/28';

                return (
                  <span
                    key={idx}
                    className={`w-1 rounded-full transition-all duration-100 ${barColor} ${
                      isConnecting || isHandoffConnecting ? 'animate-xona-wave' : ''
                    }`}
                    style={{
                      height: `${heightPx}px`,
                      animationDelay:
                        isConnecting || isHandoffConnecting ? `${idx * 55}ms` : undefined,
                    }}
                  />
                );
              })}
            </div>

            {/* Honest Bangla Status Line */}
            <p className="mt-3.5 text-sm sm:text-base font-semibold tracking-wide text-[#FAF6F0]/92">
              {statusText}
            </p>

            {/* Callback Capture Form Card (shown cleanly when fallback is active & not yet saved) */}
            {callbackStatus === 'collecting' && !isHandoffConnecting && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitCallbackTicket();
                }}
                className="mt-4 w-full rounded-[20px] border border-[#E9A426]/40 bg-[#0A2E27]/88 backdrop-blur-xl p-4 text-left space-y-2.5 shadow-xl"
              >
                <p className="text-xs font-bold text-[#E9A426]">
                  কলব্যাকের জন্য আপনার নাম ও মোবাইল নাম্বার দিন
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={callbackName}
                    onChange={(e) => setCallbackName(e.target.value)}
                    placeholder="আপনার নাম"
                    maxLength={80}
                    className="w-full rounded-xl border border-[#FAF6F0]/18 bg-[#06231E]/85 px-3 py-2 text-xs sm:text-sm text-[#FAF6F0] placeholder:text-[#B9CFC9]/55 focus:border-[#E9A426] focus:outline-none"
                  />
                  <input
                    type="tel"
                    value={callbackPhone}
                    onChange={(e) => setCallbackPhone(e.target.value)}
                    placeholder="01XXXXXXXXX"
                    maxLength={20}
                    className="w-full rounded-xl border border-[#FAF6F0]/18 bg-[#06231E]/85 px-3 py-2 text-xs sm:text-sm font-mono text-[#FAF6F0] placeholder:text-[#B9CFC9]/55 focus:border-[#E9A426] focus:outline-none"
                  />
                </div>

                {callbackError && (
                  <p className="text-xs font-medium text-[#FF9D82]">{callbackError}</p>
                )}

                <button
                  type="submit"
                  disabled={callbackSaving}
                  className="w-full xona-btn-primary py-2.5 text-xs sm:text-sm justify-center cursor-pointer disabled:opacity-60"
                >
                  {callbackSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="h-4 w-4" strokeWidth={2} />
                      <span>কলব্যাক নিশ্চিত করুন</span>
                    </>
                  )}
                </button>
              </form>
            )}

            {/* Landing-demo-only: In-call package/order slide-up card ABOVE Live Transcript */}
            {demoSalesEnabled &&
              !isHandoffConnecting &&
              (isAiActiveCall || Boolean(createdSalesOrder)) &&
              sellableSalesPlans.length > 0 && (
                <div className="mt-3 w-full flex flex-col items-center">
                  <AnimatePresence mode="wait">
                    {salesCardOpen ? (
                      <DemoSalesOrderCard
                        key="demo-sales-card"
                        plans={sellableSalesPlans}
                        selectedPlan={selectedSalesPlan}
                        customerName={salesName}
                        customerPhone={salesPhone}
                        customerEmail={salesEmail}
                        awaitingConfirmationHint={salesConfirmHint}
                        submitting={creatingSalesOrder}
                        errorMessage={salesOrderError}
                        createdOrder={createdSalesOrder}
                        paymentVerifiedPaid={paymentVerifiedPaid}
                        onSelectPlan={(plan) => {
                          manualSalesTouchedRef.current.plan = true;
                          setSelectedSalesPlan(plan);
                          setSalesOrderError(null);
                        }}
                        onChangeName={(val) => {
                          manualSalesTouchedRef.current.name = true;
                          setSalesName(val);
                          setSalesOrderError(null);
                        }}
                        onChangePhone={(val) => {
                          manualSalesTouchedRef.current.phone = true;
                          setSalesPhone(val);
                          setSalesOrderError(null);
                        }}
                        onChangeEmail={(val) => {
                          manualSalesTouchedRef.current.email = true;
                          setSalesEmail(val);
                          setSalesOrderError(null);
                        }}
                        onConfirmOrder={() => void handleConfirmDemoOrder()}
                        onOpenPayment={() => {
                          if (createdSalesOrder) {
                            void openDemoPaymentSession(createdSalesOrder);
                          }
                        }}
                        onMinimize={() => setSalesCardOpen(false)}
                      />
                    ) : (
                      <motion.button
                        key="demo-sales-trigger"
                        type="button"
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        onClick={() => setSalesCardOpen(true)}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-[#E9A426]/45 bg-[#E9A426]/14 hover:bg-[#E9A426]/24 text-[#F6CB73] text-xs font-bold shadow-sm transition-all cursor-pointer"
                      >
                        <Package className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {createdSalesOrder
                            ? paymentVerifiedPaid
                              ? `অর্ডার পরিশোধিত · ${createdSalesOrder.orderId}`
                              : `অর্ডার দেখুন / পেমেন্ট করুন · ${createdSalesOrder.orderId}`
                            : 'প্যাকেজ দেখুন ও অর্ডার করুন'}
                        </span>
                      </motion.button>
                    )}
                  </AnimatePresence>
                </div>
              )}

            {/* Dedicated Live Transcript Area */}
            {!isHandoffConnecting && (isLiveOrHandoff || transcript.length > 0) && (
              <div className="mt-4 w-full rounded-2xl border border-[#FAF6F0]/14 bg-[#0A2E27]/72 backdrop-blur-md text-left overflow-hidden">
                <div className="px-3.5 py-2 border-b border-[#FAF6F0]/10 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#E9A426]">
                    <FileText className="h-3.5 w-3.5" strokeWidth={1.9} />
                    <span>লাইভ ট্রান্সক্রিপ্ট</span>
                    {transcript.length > 0 && (
                      <span className="text-[#B9CFC9] font-normal xona-digits">
                        · {toBanglaNumber(transcript.length)} লাইন
                      </span>
                    )}
                  </span>
                  {transcript.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setTranscriptOpen(true)}
                      className="text-[11px] font-semibold text-[#7CE8AB] hover:underline cursor-pointer"
                    >
                      বড় করে দেখুন
                    </button>
                  )}
                </div>

                <div
                  aria-live="polite"
                  className="max-h-44 overflow-y-auto px-3 py-2.5 space-y-2 select-text"
                >
                  {transcript.length === 0 ? (
                    <p className="py-3 text-center text-xs text-[#B9CFC9]/80">
                      কথা বললেই কাস্টমার ও {activeBotName || 'AI'}-এর কথোপকথন এখানে লাইভ দেখা যাবে...
                    </p>
                  ) : (
                    transcript.slice(-12).map((item) =>
                      item.speaker === 'system' ? (
                        <div
                          key={item.id}
                          className="rounded-lg border border-[#2FBF71]/28 bg-[#2FBF71]/10 px-2.5 py-1 text-center text-[11px] font-semibold text-[#7CE8AB]"
                        >
                          {item.text}
                        </div>
                      ) : (
                        <div
                          key={item.id}
                          className={`max-w-[90%] rounded-xl px-3 py-1.5 text-xs leading-relaxed ${
                            item.speaker === 'customer'
                              ? 'ml-auto rounded-br-sm border border-[#2FBF71]/30 bg-[#0E6B5C]/45 text-[#FAF6F0]'
                              : 'mr-auto rounded-bl-sm border border-[#E9A426]/28 bg-[#06231E]/80 text-[#FAF6F0]'
                          }`}
                        >
                          <span
                            className={`block text-[10px] font-semibold mb-0.5 ${
                              item.speaker === 'customer' ? 'text-[#7CE8AB]' : 'text-[#E9A426]'
                            }`}
                          >
                            {item.speaker === 'customer' ? 'আপনি' : activeBotName || 'AI'}
                          </span>
                          <p>{item.text}</p>
                        </div>
                      ),
                    )
                  )}
                </div>
              </div>
            )}

            {phase === 'idle' && mode === 'tenant-test' && transcript.length === 0 && (
              <div className="mt-4 w-full rounded-2xl border border-[#FAF6F0]/10 bg-[#0A2E27]/45 px-3.5 py-2.5 text-left flex items-center gap-2.5 text-xs text-[#B9CFC9]">
                <FileText className="h-4 w-4 text-[#E9A426] shrink-0" strokeWidth={1.8} />
                <span>
                  কল শুরু হলে কাস্টমার ও {activeBotName || 'AI'}-এর কথোপকথন এখানে লাইভ ট্রান্সক্রিপ্ট হিসেবে দেখা যাবে।
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM STAGE CONTROLS */}
      <footer className="relative z-10 px-4 pb-6 pt-3 sm:px-7 sm:pb-8">
        {phase === 'idle' ? (
          <div className="flex flex-col items-center gap-3">
            {disabledReason && (
              <div
                role="status"
                className="w-full max-w-sm rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/16 px-4 py-3 text-center text-xs text-[#FFD0C2] space-y-2"
              >
                <p className="font-medium leading-relaxed">{disabledReason}</p>
                {disabledActionLabel && onDisabledAction && (
                  <button
                    type="button"
                    onClick={onDisabledAction}
                    className="inline-flex items-center justify-center rounded-full bg-[#E9A426] px-4 py-1.5 text-xs font-bold text-[#06231E] hover:brightness-105 cursor-pointer"
                  >
                    {disabledActionLabel}
                  </button>
                )}
              </div>
            )}
            <button
              type="button"
              disabled={Boolean(disabledReason)}
              onClick={() => void handleStartCall()}
              className="xona-btn-primary px-8 py-4 text-base shadow-[0_14px_40px_-8px_rgba(233,164,38,0.65)] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Phone className="h-5 w-5" strokeWidth={2.1} />
              <span>কল শুরু করুন</span>
            </button>
          </div>
        ) : isLiveOrHandoff || isConnecting || phase === 'ending' ? (
          <div className="flex items-start justify-center gap-5 sm:gap-9">
            {/* Button 1: মিউট */}
            <div className="flex flex-col items-center gap-1.5 w-20">
              <button
                type="button"
                disabled={!isLiveOrHandoff}
                onClick={handleToggleMute}
                aria-pressed={muted}
                aria-label={muted ? 'আনমিউট করুন' : 'মিউট করুন'}
                className={`flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center rounded-full border transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  muted
                    ? 'border-[#E9A426] bg-[#E9A426] text-[#06231E] shadow-[0_0_24px_-4px_rgba(233,164,38,0.65)]'
                    : 'border-[#FAF6F0]/22 bg-[#0A2E27]/80 text-[#FAF6F0] hover:border-[#FAF6F0]/50'
                }`}
              >
                {muted ? (
                  <MicOff className="h-6 w-6" strokeWidth={2} />
                ) : (
                  <Mic className="h-6 w-6" strokeWidth={2} />
                )}
              </button>
              <span className="text-xs font-medium text-[#B9CFC9]">
                {muted ? 'মিউট আছে' : 'মিউট'}
              </span>
            </div>

            {/* Button 2: কল শেষ */}
            <div className="flex flex-col items-center gap-1.5 w-20">
              <button
                type="button"
                disabled={phase === 'ending'}
                onClick={() => void finishCall()}
                aria-label="কল শেষ করুন"
                className="flex h-16 w-16 sm:h-[68px] sm:w-[68px] items-center justify-center rounded-full bg-[#E4572E] text-[#FAF6F0] shadow-[0_14px_32px_-6px_rgba(228,87,46,0.7)] hover:brightness-110 active:scale-95 transition-all cursor-pointer disabled:opacity-55"
              >
                <PhoneOff className="h-6 w-6 sm:h-7 sm:w-7" strokeWidth={2.1} />
              </button>
              <span className="text-xs font-semibold text-[#FAF6F0]">কল শেষ</span>
            </div>

            {/* Button 3: স্টাফের কাছে পাঠান (Active Handoff Trigger — hidden when AI-first direct call mode hides upfront staff option) */}
            {!hideManualHandoffButton && (
              <div className="flex flex-col items-center gap-1.5 w-24">
                <button
                  type="button"
                  disabled={!isAiActiveCall || callbackStatus === 'saved'}
                  onClick={() => void startHumanHandoff({ manual: true })}
                  aria-label="স্টাফের কাছে পাঠান"
                  className={`flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center rounded-full border transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    isHandoffConnecting
                      ? 'border-[#5BE096] bg-[#2FBF71]/25 text-[#5BE096] animate-pulse'
                      : isStaffConnected
                        ? 'border-[#2FBF71] bg-[#2FBF71] text-[#06231E]'
                        : 'border-[#E9A426]/55 bg-[#E9A426]/16 text-[#E9A426] hover:bg-[#E9A426]/28'
                  }`}
                >
                  <Headphones className="h-6 w-6" strokeWidth={1.9} />
                </button>
                <span className="text-[11px] font-medium text-[#FAF6F0]/88 text-center leading-tight">
                  {isStaffConnected
                    ? 'স্টাফ সংযুক্ত'
                    : isHandoffConnecting
                      ? 'যোগ হচ্ছে…'
                      : 'স্টাফের কাছে পাঠান'}
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="h-2" />
        )}
      </footer>

      {/* FULL TRANSCRIPT OVERLAY SHEET */}
      <AnimatePresence>
        {transcriptOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setTranscriptOpen(false)}
            className="absolute inset-0 z-30 flex items-end sm:items-center justify-center bg-[#06231E]/82 backdrop-blur-md p-3 sm:p-5"
          >
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 20, opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[82%] flex flex-col rounded-[22px] border border-[#FAF6F0]/15 bg-[#0A2E27] text-[#FAF6F0] shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-[#FAF6F0]/12 flex items-center justify-between gap-3">
                <h3 className="font-serif-bn text-lg font-bold">পুরো কথোপকথন</h3>
                <button
                  type="button"
                  onClick={() => setTranscriptOpen(false)}
                  aria-label="বন্ধ করুন"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#FAF6F0]/18 text-[#FAF6F0] cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 select-text">
                {transcript.length === 0 ? (
                  <p className="py-8 text-center text-sm text-[#B9CFC9]">
                    এখনো কোনো কথোপকথন নথিভুক্ত হয়নি।
                  </p>
                ) : (
                  transcript.map((item) =>
                    item.speaker === 'system' ? (
                      <div
                        key={item.id}
                        className="rounded-xl border border-[#2FBF71]/30 bg-[#2FBF71]/12 px-3.5 py-2 text-center text-xs font-semibold text-[#7CE8AB]"
                      >
                        {item.text}
                      </div>
                    ) : (
                      <div
                        key={item.id}
                        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                          item.speaker === 'customer'
                            ? 'ml-auto rounded-br-sm border border-[#2FBF71]/35 bg-[#0E6B5C]/45 text-[#FAF6F0]'
                            : 'mr-auto rounded-bl-sm border border-[#E9A426]/28 bg-[#06231E]/75 text-[#FAF6F0]'
                        }`}
                      >
                        <span
                          className={`block text-[11px] font-semibold mb-0.5 ${
                            item.speaker === 'customer' ? 'text-[#7CE8AB]' : 'text-[#E9A426]'
                          }`}
                        >
                          {item.speaker === 'customer' ? 'কাস্টমার' : activeBotName || 'AI'}
                        </span>
                        <p>{item.text}</p>
                      </div>
                    ),
                  )
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* LANDING-DEMO-ONLY IN-CALL PAYMENT BOTTOM SHEET (call keeps running) */}
      <AnimatePresence>
        {demoSalesEnabled && paymentSheetOpen && createdSalesOrder && (
          <DemoPaymentBottomSheet
            order={createdSalesOrder}
            loadingSession={paymentSessionLoading}
            sessionError={paymentSessionError}
            wallets={paymentWallets}
            paymentUrl={paymentUrl}
            verifiedPaid={paymentVerifiedPaid}
            checkingStatus={checkingPaymentStatus}
            trxValue={trxInput}
            savingTrx={savingTrx}
            trxSaved={trxSaved}
            trxError={trxError}
            onChangeTrx={(val) => {
              setTrxInput(val);
              setTrxError(null);
            }}
            onSubmitTrx={() => void handleSubmitDemoTrx()}
            onRetrySession={() => void openDemoPaymentSession(createdSalesOrder)}
            onManualCheckStatus={() => void checkDemoPaymentStatus()}
            onClose={() => setPaymentSheetOpen(false)}
          />
        )}
      </AnimatePresence>
    </section>
  );
}
