import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Delete,
  Grid3X3,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  Pause,
  PhoneCall,
  PhoneForwarded,
  PhoneOff,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { db } from '../../lib/firebase';
import type { AudioLevels, TranscriptEntry } from '../../lib/geminiLiveSession';
import {
  cancelSimDialCommand,
  evaluateSimGatewayStatus,
  formatSimCommandStatusBangla,
  issueSimDialCommand,
} from '../../lib/simGatewayUtils';
import {
  SipOutboundController,
  type OutboundCallFinishPayload,
  type OutboundDialPhase,
} from '../../lib/sipAiBridge';
import {
  checkChannelCapacity,
  claimOutboundLockTx,
  isOutboundLockActive,
  isSipSoftphoneReady,
  normalizeBdPhone,
  releaseOutboundLockTx,
} from '../../lib/sipUtils';
import {
  formatBdtCompact,
  lookupCustomerRecognition,
  syncCustomerFromCall,
} from '../../lib/customerCrmUtils';
import {
  isPhoneBlocked,
  resolveEffectiveDurationCapSeconds,
} from '../../lib/securityUtils';
import {
  formatCallDuration,
  toBanglaNumber,
  type CustomerRecognitionInfo,
  type OutboundLockRecord,
  type SimDialCommand,
  type SimGatewayLinkRecord,
  type SipSettingsRecord,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';
import { VoiceOrb } from '../VoiceOrb';

interface SoftphoneDialerStageProps {
  tenant: TenantRecord | null;
  sipSettings: SipSettingsRecord | null;
  simGatewayLink?: SimGatewayLinkRecord | null;
  activeLocks: OutboundLockRecord[];
  recentPhones: string[];
  prefillPhone?: string | null;
  prefillName?: string | null;
  prefillOrderId?: string | null;
  prefillMode?: 'staff' | 'sim' | 'ai' | null;
  onClearPrefill?: () => void;
  onNavigateTab: (tab: TenantTabId) => void;
  isStaff?: boolean;
}

const DIAL_PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

const AI_PURPOSE_PRESETS = [
  'অর্ডার কনফার্মেশন',
  'ডেলিভারি নিশ্চিতকরণ',
  'পেমেন্ট অনুস্মারক',
  'অ্যাপয়েন্টমেন্ট নিশ্চিতকরণ',
];

const WAVE_WEIGHTS = [0.28, 0.55, 0.85, 0.65, 1, 0.72, 0.9, 0.52, 0.3];

export function SoftphoneDialerStage({
  tenant,
  sipSettings,
  simGatewayLink = null,
  activeLocks,
  recentPhones,
  prefillPhone,
  prefillName,
  prefillOrderId = null,
  prefillMode = null,
  onClearPrefill,
  onNavigateTab,
  isStaff = false,
}: SoftphoneDialerStageProps) {
  const { user, userLink, staffProfile } = useAuth();
  const { workerUrl, siteName, settingsLoaded } = useSiteSettings();

  const tenantId = tenant?.tenantId ?? '';
  const myUid = user?.uid ?? '';
  const myName =
    staffProfile?.name || userLink?.name || tenant?.ownerName || user?.email || 'স্টাফ';
  const myExtension = staffProfile?.extension ?? 100;

  const [dialMode, setDialMode] = useState<'staff' | 'sim' | 'ai'>('staff');
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // AI outbound & SIM overlay fields
  const [customerName, setCustomerName] = useState('');
  const [simOrderId, setSimOrderId] = useState('');
  const [simNote, setSimNote] = useState('');
  const [callPurpose, setCallPurpose] = useState('');
  const [extraInstruction, setExtraInstruction] = useState('');
  const [consentChecked, setConsentChecked] = useState(false);
  const [recognizedCustomer, setRecognizedCustomer] =
    useState<CustomerRecognitionInfo | null>(null);
  const [dncOverrideConfirmed, setDncOverrideConfirmed] = useState(false);
  const [crmContacts, setCrmContacts] = useState<
    { id: string; name: string; phone: string; totalCalls: number; doNotCall: boolean }[]
  >([]);
  const [contactSearch, setContactSearch] = useState('');
  const [quickListTab, setQuickListTab] = useState<'recents' | 'contacts'>('recents');

  // Active 096 call state
  const [phase, setPhase] = useState<OutboundDialPhase>('idle');
  const [phaseDetail, setPhaseDetail] = useState<string | undefined>(undefined);
  const [activeTargetPhone, setActiveTargetPhone] = useState<string>('');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const [held, setHeld] = useState(false);
  const [dtmfOpen, setDtmfOpen] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [levels, setLevels] = useState<AudioLevels>({ customer: 0, ai: 0 });
  const [finishedSummary, setFinishedSummary] = useState<OutboundCallFinishPayload | null>(
    null,
  );
  const [startingDial, setStartingDial] = useState(false);
  const [stageToast, setStageToast] = useState<string | null>(null);

  // Active SIM dial command state
  const [activeSimCmdId, setActiveSimCmdId] = useState<string | null>(null);
  const [simElapsedSeconds, setSimElapsedSeconds] = useState(0);
  const [cancellingSimCmd, setCancellingSimCmd] = useState(false);
  const [simFinishedSummary, setSimFinishedSummary] = useState<{
    phone: string;
    status: SimDialCommand['status'];
    durationSeconds: number;
    reason?: string | null;
  } | null>(null);

  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const controllerRef = useRef<SipOutboundController | null>(null);
  const heldLockPhoneRef = useRef<string | null>(null);
  const callStartedEpochRef = useRef<number>(Date.now());
  const activeModeRef = useRef<'staff' | 'ai'>('staff');
  const autoSelectedSimRef = useRef(false);

  const showStageToast = (msg: string) => {
    setStageToast(msg);
    window.setTimeout(() => {
      setStageToast((prev) => (prev === msg ? null : prev));
    }, 3600);
  };

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  // Subscribe to top 30 CRM contacts for quick dialer picker
  useEffect(() => {
    if (!tenantId) {
      setCrmContacts([]);
      return;
    }
    const q = query(
      collection(db, 'tenants', tenantId, 'customers'),
      orderBy('updatedAt', 'desc'),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setCrmContacts(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : 'কাস্টমার',
              phone:
                typeof data.normalizedPhone === 'string' && data.normalizedPhone
                  ? data.normalizedPhone
                  : typeof data.phone === 'string'
                    ? data.phone
                    : '',
              totalCalls: Number(data.totalCalls) || 0,
              doNotCall: data.doNotCall === true,
            };
          }).filter((c) => c.phone.length >= 6),
        );
      },
      () => setCrmContacts([]),
    );
    return () => unsub();
  }, [tenantId]);

  const filteredCrmContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return crmContacts.slice(0, 8);
    return crmContacts
      .filter((c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q))
      .slice(0, 8);
  }, [crmContacts, contactSearch]);

  const sipReadyCheck = useMemo(() => isSipSoftphoneReady(sipSettings), [sipSettings]);
  const hasPairedSim = simGatewayLink?.status === 'active';
  const simStatus = useMemo(
    () => evaluateSimGatewayStatus(simGatewayLink, nowTick),
    [simGatewayLink, nowTick],
  );

  // Auto-select SIM mode once when 096 is not ready but SIM gateway is paired
  useEffect(() => {
    if (
      !autoSelectedSimRef.current &&
      !sipReadyCheck.ready &&
      hasPairedSim &&
      phase === 'idle' &&
      !activeSimCmdId
    ) {
      autoSelectedSimRef.current = true;
      setDialMode('sim');
    }
  }, [activeSimCmdId, hasPairedSim, phase, sipReadyCheck.ready]);

  // Repeat-caller lookup when dialed phone number is valid BD phone
  useEffect(() => {
    let cancelled = false;
    setDncOverrideConfirmed(false);
    const norm = normalizeBdPhone(phoneInput);
    if (!tenantId || !norm.valid) {
      setRecognizedCustomer(null);
      return;
    }
    void lookupCustomerRecognition(db, tenantId, norm.normalized).then((info) => {
      if (!cancelled) setRecognizedCustomer(info);
    });
    return () => {
      cancelled = true;
    };
  }, [phoneInput, tenantId]);

  // Prefill from History / Callback / CRM Drawer
  useEffect(() => {
    if (!prefillPhone) return;
    if ((phase === 'idle' || phase === 'ended' || phase === 'error') && !activeSimCmdId) {
      const norm = normalizeBdPhone(prefillPhone);
      setPhoneInput(norm.valid ? norm.normalized : prefillPhone);
      if (prefillName) setCustomerName(prefillName);
      if (prefillOrderId) setSimOrderId(prefillOrderId);
      setPhoneError(null);
      setDncOverrideConfirmed(false);
      if (phase !== 'idle') {
        setPhase('idle');
        setFinishedSummary(null);
      }
      if (simFinishedSummary) {
        setSimFinishedSummary(null);
      }
      if (prefillMode === 'sim' && hasPairedSim) {
        setDialMode('sim');
      } else if (prefillMode === 'ai') {
        setDialMode('ai');
      } else if (prefillMode === 'staff') {
        setDialMode('staff');
      } else if (!sipReadyCheck.ready && hasPairedSim) {
        setDialMode('sim');
      }
      onClearPrefill?.();
    }
  }, [
    activeSimCmdId,
    hasPairedSim,
    onClearPrefill,
    phase,
    prefillMode,
    prefillName,
    prefillOrderId,
    prefillPhone,
    simFinishedSummary,
    sipReadyCheck.ready,
  ]);

  const activeSimCommand = useMemo(() => {
    if (!activeSimCmdId) return null;
    if (simGatewayLink?.activeCommand?.commandId === activeSimCmdId) {
      return simGatewayLink.activeCommand;
    }
    return null;
  }, [activeSimCmdId, simGatewayLink?.activeCommand]);

  // Tick timer while SIM call is answered
  useEffect(() => {
    if (!activeSimCommand || activeSimCommand.status !== 'answered') return;
    const id = window.setInterval(() => {
      setSimElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeSimCommand]);

  // Detect SIM command completion/termination and release shared outbound lock
  useEffect(() => {
    if (!activeSimCmdId) return;
    if (!simGatewayLink || simGatewayLink.status !== 'active') {
      if (heldLockPhoneRef.current && tenantId && myUid) {
        const locked = heldLockPhoneRef.current;
        heldLockPhoneRef.current = null;
        void releaseOutboundLockTx(db, tenantId, locked, myUid, !isStaff).catch(() => undefined);
      }
      setActiveSimCmdId(null);
      setSimFinishedSummary({
        phone: activeTargetPhone,
        status: 'failed',
        durationSeconds: simElapsedSeconds,
        reason: 'SIM গেটওয়ে বিচ্ছিন্ন হয়েছে',
      });
      return;
    }

    const cmd = simGatewayLink.activeCommand;
    if (!cmd || cmd.commandId !== activeSimCmdId) return;

    const isTerminal =
      cmd.status === 'completed' ||
      cmd.status === 'no-answer' ||
      cmd.status === 'busy' ||
      cmd.status === 'failed' ||
      cmd.status === 'rejected' ||
      cmd.status === 'cancelled';

    if (isTerminal) {
      if (heldLockPhoneRef.current && tenantId && myUid) {
        const locked = heldLockPhoneRef.current;
        heldLockPhoneRef.current = null;
        void releaseOutboundLockTx(db, tenantId, locked, myUid, !isStaff).catch(() => undefined);
      }
      const dur =
        typeof cmd.durationSeconds === 'number' && cmd.durationSeconds > 0
          ? cmd.durationSeconds
          : simElapsedSeconds;
      if (tenantId) {
        void syncCustomerFromCall(db, tenantId, {
          callId: `sim_${cmd.commandId}`,
          customerPhone: cmd.phone,
          customerName: cmd.customerName || customerName.trim() || null,
          status: cmd.status,
          summary: cmd.note || cmd.reason || null,
          channel: 'SIM',
          source: 'call',
        });
      }
      setActiveSimCmdId(null);
      setSimFinishedSummary({
        phone: cmd.phone,
        status: cmd.status,
        durationSeconds: dur,
        reason: cmd.reason,
      });
    }
  }, [
    activeSimCmdId,
    activeTargetPhone,
    customerName,
    isStaff,
    myUid,
    simElapsedSeconds,
    simGatewayLink,
    tenantId,
  ]);

  const channelCapacity = useMemo(() => {
    const maxCh = sipSettings?.channelCount ?? 1;
    const validLocks = activeLocks.filter((l) => isOutboundLockActive(l));
    return {
      activeCount: validLocks.length,
      maxChannels: Math.max(1, Math.trunc(maxCh)),
    };
  }, [activeLocks, sipSettings?.channelCount]);

  // Live duration ticker while connected
  const isLiveConnected =
    phase === 'connected_staff' ||
    phase === 'connecting_ai' ||
    phase === 'connected_ai' ||
    phase === 'supervisor_takeover';

  const effectiveMaxDurationSeconds = useMemo(
    () => resolveEffectiveDurationCapSeconds(tenant?.abuseSettings?.maxCallDurationMinutes),
    [tenant?.abuseSettings?.maxCallDurationMinutes],
  );

  useEffect(() => {
    if (!isLiveConnected) return;
    const id = window.setInterval(() => {
      setElapsedSeconds((prev) => {
        const next = prev + 1;
        if (
          activeModeRef.current === 'ai' &&
          typeof effectiveMaxDurationSeconds === 'number' &&
          effectiveMaxDurationSeconds > 0 &&
          next >= effectiveMaxDurationSeconds
        ) {
          void controllerRef.current?.hangup();
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [effectiveMaxDurationSeconds, isLiveConnected]);

  // Cleanup on unmount / page unload
  useEffect(() => {
    const releaseIfLocked = () => {
      const lockedPhone = heldLockPhoneRef.current;
      if (lockedPhone && tenantId && myUid) {
        heldLockPhoneRef.current = null;
        void releaseOutboundLockTx(db, tenantId, lockedPhone, myUid, !isStaff).catch(
          () => undefined,
        );
      }
    };

    const handleBeforeUnload = () => {
      controllerRef.current?.disposeImmediately();
      releaseIfLocked();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
      controllerRef.current?.disposeImmediately();
      controllerRef.current = null;
      releaseIfLocked();
    };
  }, [isStaff, myUid, tenantId]);

  const handleAppendKey = (key: string) => {
    setPhoneError(null);
    setPhoneInput((prev) => (prev.length < 16 ? `${prev}${key}` : prev));
  };

  const handleBackspace = () => {
    setPhoneError(null);
    setPhoneInput((prev) => prev.slice(0, -1));
  };

  const persistFinishedCall = async (
    targetPhone: string,
    modeUsed: 'staff' | 'ai',
    startedMs: number,
    payload: OutboundCallFinishPayload,
  ) => {
    if (!tenantId || !myUid) return;
    const startedTs = Timestamp.fromDate(new Date(startedMs));
    const cleanCustomerName = customerName.trim() || null;
    const cleanPurpose = callPurpose.trim() || null;

    try {
      let savedCallId = '';
      if (modeUsed === 'staff') {
        const cleanOrderId = simOrderId.trim() || null;
        savedCallId = `sip_${startedMs}_${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(doc(db, 'tenants', tenantId, 'calls', savedCallId), {
          tenantId,
          source: 'sip-outbound',
          direction: 'outbound',
          status: payload.status,
          durationSeconds: payload.durationSeconds,
          minutesUsed: 0,
          customerPhone: targetPhone,
          ...(cleanCustomerName ? { customerName: cleanCustomerName } : {}),
          ...(cleanOrderId ? { orderId: cleanOrderId } : {}),
          staffName: myName,
          staffExtension: myExtension,
          staffUid: myUid,
          startedAt: startedTs,
          endedAt: serverTimestamp(),
        });
      } else if (payload.workerSessionId) {
        savedCallId = payload.workerSessionId;
        const workerCallRef = doc(db, 'tenants', tenantId, 'calls', payload.workerSessionId);
        const snap = await getDoc(workerCallRef);
        if (snap.exists()) {
          await updateDoc(workerCallRef, {
            source: 'sip-ai-outbound',
            direction: 'outbound',
            customerPhone: targetPhone,
            customerName: cleanCustomerName,
            staffName: myName,
            staffExtension: myExtension,
            staffUid: myUid,
            callPurpose: cleanPurpose,
            status: payload.status,
          });
        } else {
          await setDoc(workerCallRef, {
            tenantId,
            source: 'sip-ai-outbound',
            direction: 'outbound',
            status: payload.status,
            durationSeconds: payload.durationSeconds,
            minutesUsed: payload.workerEndResponse?.minutesUsed ?? 0,
            customerPhone: targetPhone,
            customerName: cleanCustomerName,
            staffName: myName,
            staffExtension: myExtension,
            staffUid: myUid,
            callPurpose: cleanPurpose,
            transcript: payload.transcript,
            summary: cleanPurpose || '',
            startedAt: startedTs,
            endedAt: serverTimestamp(),
          });
        }
      } else {
        savedCallId = `sip_ai_${startedMs}_${Math.random().toString(36).slice(2, 7)}`;
        await setDoc(doc(db, 'tenants', tenantId, 'calls', savedCallId), {
          tenantId,
          source: 'sip-ai-outbound',
          direction: 'outbound',
          status: payload.status,
          durationSeconds: payload.durationSeconds,
          minutesUsed: 0,
          customerPhone: targetPhone,
          customerName: cleanCustomerName,
          staffName: myName,
          staffExtension: myExtension,
          staffUid: myUid,
          callPurpose: cleanPurpose,
          startedAt: startedTs,
          endedAt: serverTimestamp(),
        });
      }

      if (savedCallId) {
        await syncCustomerFromCall(db, tenantId, {
          callId: savedCallId,
          customerPhone: targetPhone,
          customerName: cleanCustomerName || recognizedCustomer?.name || null,
          status: payload.status,
          outcome: payload.recordedOutcome?.outcome ?? null,
          summary: cleanPurpose || payload.recordedOutcome?.note || null,
          channel: modeUsed === 'ai' ? '096 AI' : '096',
          source: 'call',
        });
      }
    } catch (err) {
      console.warn('Could not save outbound call history record:', err);
    }
  };

  const handleStartSimCall = async () => {
    if (!tenantId || !myUid || startingDial) return;
    if (!simGatewayLink || simGatewayLink.status !== 'active') {
      setPhoneError('কোনো Android SIM গেটওয়ে যুক্ত নেই।');
      return;
    }

    setPhoneError(null);
    const phoneRes = normalizeBdPhone(phoneInput);
    if (!phoneRes.valid) {
      setPhoneError(phoneRes.error || 'সঠিক বাংলাদেশি মোবাইল নাম্বার দিন (01XXXXXXXXX)');
      return;
    }

    if (!simStatus.canDial) {
      setPhoneError(simStatus.detail);
      return;
    }

    if (isPhoneBlocked(phoneRes.normalized, tenant?.abuseSettings?.blockedPhones)) {
      setPhoneError('এই নাম্বারটি নিরাপত্তার কারণে ব্লক তালিকায় (অপব্যবহার সুরক্ষা) রাখা হয়েছে।');
      return;
    }

    const latestRec =
      recognizedCustomer?.normalizedPhone === phoneRes.normalized
        ? recognizedCustomer
        : await lookupCustomerRecognition(db, tenantId, phoneRes.normalized);
    if (latestRec?.doNotCall && !dncOverrideConfirmed) {
      setPhoneError(
        'এই নাম্বারটি "কল করবেন না" তালিকায় আছে — নিচের সতর্কতা টিক না দিলে ডায়াল হবে না।',
      );
      return;
    }

    const targetPhone = phoneRes.normalized;
    setPhoneInput(targetPhone);

    setStartingDial(true);
    try {
      // Shared duplicate-call lock across SIM, 096 staff, and AI
      const lockRes = await claimOutboundLockTx(
        db,
        tenantId,
        targetPhone,
        myUid,
        myName,
        'sim',
      );
      if (!lockRes.ok) {
        setPhoneError(`এই নাম্বারে ${lockRes.lockedByName} কথা বলছেন`);
        setStartingDial(false);
        return;
      }

      heldLockPhoneRef.current = targetPhone;
      setActiveTargetPhone(targetPhone);
      setSimElapsedSeconds(0);
      setSimFinishedSummary(null);

      const cmd = await issueSimDialCommand(db, simGatewayLink.gatewayKey, {
        phone: targetPhone,
        customerName: customerName.trim() || null,
        orderId: simOrderId.trim() || null,
        note: simNote.trim() || null,
        requestedByUid: myUid,
        requestedByName: myName,
        requestedByExtension: myExtension,
      });

      setActiveSimCmdId(cmd.commandId);
      showStageToast('পেয়ার্ড ফোনে ডায়াল কমান্ড পাঠানো হয়েছে');
    } catch (err) {
      if (heldLockPhoneRef.current) {
        const locked = heldLockPhoneRef.current;
        heldLockPhoneRef.current = null;
        void releaseOutboundLockTx(db, tenantId, locked, myUid, !isStaff).catch(() => undefined);
      }
      setPhoneError(
        err instanceof Error ? err.message : 'SIM-এ কল কমান্ড পাঠানো যায়নি। আবার চেষ্টা করুন।',
      );
    } finally {
      setStartingDial(false);
    }
  };

  const handleCancelSimCommand = async () => {
    if (!simGatewayLink || !activeSimCommand || cancellingSimCmd) return;
    setCancellingSimCmd(true);
    try {
      await cancelSimDialCommand(db, simGatewayLink.gatewayKey, activeSimCommand);
    } catch (err) {
      console.warn('Could not cancel SIM command:', err);
      showStageToast('কমান্ড বাতিল করা যায়নি');
    } finally {
      setCancellingSimCmd(false);
    }
  };

  const handleStartCall = async () => {
    if (dialMode === 'sim') {
      await handleStartSimCall();
      return;
    }

    if (!sipReadyCheck.ready || !sipSettings || !tenantId || !myUid || startingDial) {
      return;
    }

    setPhoneError(null);
    const phoneRes = normalizeBdPhone(phoneInput);
    if (!phoneRes.valid) {
      setPhoneError(phoneRes.error || 'সঠিক বাংলাদেশি মোবাইল নাম্বার দিন (01XXXXXXXXX)');
      return;
    }

    if (isPhoneBlocked(phoneRes.normalized, tenant?.abuseSettings?.blockedPhones)) {
      setPhoneError('এই নাম্বারটি নিরাপত্তার কারণে ব্লক তালিকায় (অপব্যবহার সুরক্ষা) রাখা হয়েছে।');
      return;
    }

    const latestRec =
      recognizedCustomer?.normalizedPhone === phoneRes.normalized
        ? recognizedCustomer
        : await lookupCustomerRecognition(db, tenantId, phoneRes.normalized);

    if (dialMode === 'ai') {
      if ((tenant?.minutesBalance ?? 0) <= 0) {
        setPhoneError('মিনিট ব্যালান্স ০ — বিলিং থেকে মিনিট যোগ করে AI কল করুন।');
        return;
      }
      if (!tenant?.widgetKey || !workerUrl) {
        setPhoneError('AI আউটবাউন্ড কলের জন্য ওয়েবসাইট উইজেট ও সার্ভিস চালু থাকতে হবে।');
        return;
      }
      if (latestRec?.doNotCall) {
        setPhoneError('এই নাম্বারটি "কল করবেন না" তালিকায় আছে — AI কল করা যাবে না।');
        return;
      }
      if (!consentChecked) {
        setPhoneError('AI কল করার আগে কাস্টমারের সম্মতি চেকবক্সে টিক দিন।');
        return;
      }
    } else if (latestRec?.doNotCall && !dncOverrideConfirmed) {
      setPhoneError(
        'এই নাম্বারটি "কল করবেন না" তালিকায় আছে — নিচের সতর্কতা টিক না দিলে ডায়াল হবে না।',
      );
      return;
    }

    const targetPhone = phoneRes.normalized;
    setPhoneInput(targetPhone);

    // Check active channel limit
    const capacity = checkChannelCapacity(
      activeLocks,
      sipSettings.channelCount,
      myUid,
      targetPhone,
    );
    if (!capacity.available) {
      setPhoneError(
        `সবগুলো চ্যানেল ব্যস্ত (সর্বোচ্চ ${toBanglaNumber(capacity.maxChannels)}টি চ্যানেল)`,
      );
      return;
    }

    setStartingDial(true);
    try {
      // Atomic duplicate-call lock claim
      const lockRes = await claimOutboundLockTx(
        db,
        tenantId,
        targetPhone,
        myUid,
        myName,
        dialMode,
      );
      if (!lockRes.ok) {
        setPhoneError(`এই নাম্বারে ${lockRes.lockedByName} কথা বলছেন`);
        setStartingDial(false);
        return;
      }

      heldLockPhoneRef.current = targetPhone;
      callStartedEpochRef.current = Date.now();
      activeModeRef.current = dialMode;

      setActiveTargetPhone(targetPhone);
      setElapsedSeconds(0);
      setMuted(false);
      setHeld(false);
      setDtmfOpen(false);
      setTranscript([]);
      setFinishedSummary(null);
      setPhaseDetail(undefined);
      setLevels({ customer: 0, ai: 0 });
      setPhase('registering');

      const startedEpoch = callStartedEpochRef.current;
      const modeSnapshot = dialMode;

      const controller = new SipOutboundController({
        onPhaseChange: (nextPhase, detail) => {
          setPhase(nextPhase);
          if (detail !== undefined) setPhaseDetail(detail);
        },
        onTranscriptUpdate: (entries) => {
          setTranscript(entries);
        },
        onAudioLevels: (nextLevels) => {
          setLevels(nextLevels);
        },
        onHandoffTriggered: (reason) => {
          showStageToast(reason);
        },
        onFinished: (payload) => {
          controllerRef.current = null;
          setFinishedSummary(payload);
          setLevels({ customer: 0, ai: 0 });

          if (heldLockPhoneRef.current) {
            const locked = heldLockPhoneRef.current;
            heldLockPhoneRef.current = null;
            void releaseOutboundLockTx(db, tenantId, locked, myUid, !isStaff).catch(
              () => undefined,
            );
          }

          void persistFinishedCall(targetPhone, modeSnapshot, startedEpoch, payload);
        },
      });

      const resolvedCallerName =
        (customerName.trim() || latestRec?.name || '').trim() || undefined;
      controllerRef.current = controller;
      await controller.start({
        mode: modeSnapshot,
        sip: sipSettings,
        targetPhone,
        customerName: resolvedCallerName,
        useCustomerNameInGreeting: Boolean(tenant?.crmSettings?.useCallerNameInAiGreeting),
        callPurpose: callPurpose.trim() || undefined,
        extraInstruction: extraInstruction.trim() || undefined,
        workerUrl,
        widgetKey: tenant?.widgetKey,
        remoteAudioElement: remoteAudioRef.current,
      });
    } catch (err) {
      if (heldLockPhoneRef.current) {
        const locked = heldLockPhoneRef.current;
        heldLockPhoneRef.current = null;
        void releaseOutboundLockTx(db, tenantId, locked, myUid, !isStaff).catch(
          () => undefined,
        );
      }
      setPhase('error');
      setPhaseDetail(
        err instanceof Error ? err.message : 'কল শুরু করা যায়নি। আবার চেষ্টা করুন।',
      );
    } finally {
      setStartingDial(false);
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    controllerRef.current?.setMuted(next);
  };

  const handleToggleHold = async () => {
    if (!controllerRef.current) return;
    const res = await controllerRef.current.toggleHold();
    if (res.ok) {
      setHeld(res.held);
      showStageToast(res.held ? 'কল হোল্ড করা হয়েছে' : 'কল পুনরায় চালু হয়েছে');
    } else if (res.message) {
      showStageToast(res.message);
    }
  };

  const handleSendDtmf = (tone: string) => {
    controllerRef.current?.sendDtmf(tone);
  };

  const handleSupervisorTakeover = async () => {
    if (!controllerRef.current) return;
    await controllerRef.current.handoffToSupervisor('আপনি কলটির দায়িত্ব নিয়েছেন');
  };

  const handleHangup = async () => {
    await controllerRef.current?.hangup();
  };

  const handleResetDialer = () => {
    setPhase('idle');
    setPhaseDetail(undefined);
    setFinishedSummary(null);
    setSimFinishedSummary(null);
    setSimElapsedSeconds(0);
    setTranscript([]);
    setElapsedSeconds(0);
    setMuted(false);
    setHeld(false);
    setDtmfOpen(false);
    setLevels({ customer: 0, ai: 0 });
  };

  const lastAiLine = useMemo(() => {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].speaker === 'ai') return transcript[i].text;
    }
    return null;
  }, [transcript]);

  const lastCustomerLine = useMemo(() => {
    for (let i = transcript.length - 1; i >= 0; i--) {
      if (transcript[i].speaker === 'customer') return transcript[i].text;
    }
    return null;
  }, [transcript]);

  const phaseLabel = useMemo(() => {
    switch (phase) {
      case 'registering':
        return 'SIP নিবন্ধন হচ্ছে...';
      case 'ringing':
        return 'রিং হচ্ছে...';
      case 'connected_staff':
        return held ? 'কল হোল্ডে আছে' : 'কল সংযুক্ত · কথা বলুন';
      case 'connecting_ai':
        return `${siteName} AI সংযুক্ত হচ্ছে...`;
      case 'connected_ai':
        return 'AI কথা বলছে';
      case 'supervisor_takeover':
        return held ? 'কল হোল্ডে আছে' : 'আপনি কলটি নিয়েছেন';
      case 'ending':
        return 'কল শেষ হচ্ছে...';
      case 'ended':
        return finishedSummary?.reasonMessage || 'কল সম্পন্ন হয়েছে';
      case 'error':
        return phaseDetail || finishedSummary?.reasonMessage || 'কল সংযোগ ব্যর্থ হয়েছে';
      default:
        return '';
    }
  }, [finishedSummary?.reasonMessage, held, phase, phaseDetail, siteName]);

  const aiUnavailableReason = useMemo(() => {
    if ((tenant?.minutesBalance ?? 0) <= 0) {
      return 'মিনিট ব্যালান্স ০ — AI কল শুরু করতে বিলিং থেকে মিনিট যোগ করুন।';
    }
    if (settingsLoaded && !workerUrl) {
      return 'AI সার্ভিস এখনো চালু হয়নি, অ্যাডমিনের সাথে যোগাযোগ করুন।';
    }
    if (!tenant?.widgetKey) {
      return 'AI আউটবাউন্ড কলের জন্য চ্যানেল ট্যাব থেকে ওয়েবসাইট উইজেট চালু থাকতে হবে।';
    }
    return null;
  }, [settingsLoaded, tenant?.minutesBalance, tenant?.widgetKey, workerUrl]);

  const inCallView = phase !== 'idle' && phase !== 'ended' && phase !== 'error';
  const simInFlightView = Boolean(activeSimCmdId);
  const simSummaryView = Boolean(simFinishedSummary) && !simInFlightView;
  const idleDialerView = phase === 'idle' && !simInFlightView && !simSummaryView;

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      {/* Persistent audio element for SIP remote WebRTC audio */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top Line & Caller-ID Status Strip (096 + Paired SIM + Active Caller ID) */}
      <div className="xona-glass px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                sipReadyCheck.ready ? 'bg-[#2FBF71] shadow-[0_0_8px_#2FBF71]' : 'bg-[#7D928C]'
              }`}
            />
            <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
              {sipSettings?.sipNumber ? (
                <>
                  কলার আইডি (096):{' '}
                  <span className="font-mono text-[#0E6B5C] dark:text-[#E9A426]">
                    {sipSettings.sipNumber}
                  </span>
                  {sipSettings.callerIdName && (
                    <span className="ml-1.5 text-[11px] font-normal text-[#4C7169] dark:text-[#B9CFC9]">
                      ({sipSettings.callerIdName})
                    </span>
                  )}
                </>
              ) : (
                '096 কলার আইডি সংযুক্ত নয়'
              )}
            </span>
          </div>

          {hasPairedSim && (
            <div className="flex items-center gap-2 min-w-0">
              <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${simStatus.dotClass}`} />
              <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                SIM কলার আইডি:{' '}
                <span className="font-mono text-[#0E6B5C] dark:text-[#E9A426]">
                  {simGatewayLink?.simNumber || simGatewayLink?.deviceModel || 'যুক্ত'}
                </span>
                <span className={`ml-1.5 text-[11px] font-medium ${simStatus.textClass}`}>
                  ({simStatus.label})
                </span>
              </span>
            </div>
          )}
        </div>

        <span className="text-[#4C7169] dark:text-[#B9CFC9] font-medium tabular-nums xona-digits">
          সক্রিয় চ্যানেল: {toBanglaNumber(channelCapacity.activeCount)} /{' '}
          {toBanglaNumber(channelCapacity.maxChannels)}
        </span>
      </div>

      {/* Inline 096 Provisioning Explanation when disabled */}
      {dialMode !== 'sim' && !sipReadyCheck.ready && (
        <div
          role="status"
          className="rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/10 px-4 py-4 sm:px-5 space-y-3 text-xs sm:text-sm text-[#704A03] dark:text-[#F6CB73]"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-[#E9A426]" strokeWidth={1.9} />
              <div className="space-y-1">
                <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ০৯৬ আউটবাউন্ড কল এখন নিষ্ক্রিয় — প্রোভিশনিং প্রয়োজন
                </p>
                <p className="leading-relaxed">{sipReadyCheck.reason}</p>
              </div>
            </div>
            {!isStaff && (
              <button
                type="button"
                onClick={() => onNavigateTab('numbers')}
                className="xona-btn-secondary px-4 py-2 text-xs shrink-0 self-start cursor-pointer"
              >
                <span>০৯৬ সেটআপে যান</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            )}
          </div>

          <ol className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-[#E9A426]/25 text-[11px] sm:text-xs text-[#355952] dark:text-[#D3E3DE]">
            <li className="rounded-xl bg-[#FAF6F0]/75 dark:bg-[#06231E]/65 px-3 py-2">
              <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">১. </span>
              অনুমোদিত IPTSP (যেমন Brilliant, AmberIT বা BTCL) থেকে ০৯৬ নাম্বার ও SIP/WSS তথ্য নিন।
            </li>
            <li className="rounded-xl bg-[#FAF6F0]/75 dark:bg-[#06231E]/65 px-3 py-2">
              <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">২. </span>
              চ্যানেল ট্যাবে SIP হোস্ট, WSS URL ও ক্রেডেনশিয়াল সেভ করে কানেকশন টেস্ট করুন।
            </li>
            <li className="rounded-xl bg-[#FAF6F0]/75 dark:bg-[#06231E]/65 px-3 py-2">
              <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">৩. </span>
              সক্রিয় না হওয়া পর্যন্ত ওয়েব উইজেট (লাইভ ট্যাব) অথবা পেয়ার্ড SIM গেটওয়ে ব্যবহার করুন।
            </li>
          </ol>
        </div>
      )}

      {dialMode === 'sim' && !simStatus.canDial && (
        <div
          role="status"
          className="rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm text-[#8F5F09] dark:text-[#F6CB73]"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5 text-[#E9A426]" strokeWidth={1.9} />
            <p className="leading-relaxed font-medium">
              SIM গেটওয়ে প্রস্তুত নয় ({simStatus.label}): {simStatus.detail}
            </p>
          </div>
          {!isStaff && (
            <button
              type="button"
              onClick={() => onNavigateTab('numbers')}
              className="xona-btn-secondary px-4 py-2 text-xs shrink-0 self-start sm:self-auto cursor-pointer"
            >
              <span>SIM স্ট্যাটাস দেখুন</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          )}
        </div>
      )}

      {/* MAIN SOFTPHONE STAGE (Dark Teal Theatrical Stage in CallStage family) */}
      <section className="relative overflow-hidden rounded-[24px] bg-[#06231E] text-[#FAF6F0] border border-[#FAF6F0]/12 px-4 py-6 sm:px-8 sm:py-8 shadow-[0_28px_72px_-20px_rgba(6,35,30,0.85)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 70% 55% at 50% 22%, rgba(14, 107, 92, 0.36) 0%, rgba(6, 35, 30, 0.96) 76%)',
          }}
        />

        <div className="relative z-10 space-y-6">
          {/* IDLE DIALER VIEW */}
          {idleDialerView && (
            <>
              {/* Mode Toggle: "096 থেকে কল" / "SIM থেকে কল" (when paired) / "AI কথা বলবে" */}
              <div className="flex flex-col items-center gap-3">
                <div
                  role="tablist"
                  aria-label="কল করার ধরন"
                  className="inline-flex w-full max-w-md rounded-full border border-[#FAF6F0]/16 bg-[#0A2E27]/85 p-1 gap-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={dialMode === 'staff'}
                    onClick={() => {
                      setDialMode('staff');
                      setPhoneError(null);
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      dialMode === 'staff'
                        ? 'bg-[#E9A426] text-[#06231E] shadow-sm'
                        : 'text-[#B9CFC9] hover:text-[#FAF6F0]'
                    }`}
                  >
                    <Headphones className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                    <span>{hasPairedSim ? '096 কল' : 'আমি কথা বলবো'}</span>
                  </button>

                  {hasPairedSim && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={dialMode === 'sim'}
                      onClick={() => {
                        setDialMode('sim');
                        setPhoneError(null);
                      }}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        dialMode === 'sim'
                          ? 'bg-[#2FBF71] text-[#06231E] shadow-sm'
                          : 'text-[#B9CFC9] hover:text-[#FAF6F0]'
                      }`}
                    >
                      <Smartphone className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                      <span>SIM থেকে কল</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="tab"
                    aria-selected={dialMode === 'ai'}
                    onClick={() => {
                      setDialMode('ai');
                      setPhoneError(null);
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs sm:text-sm font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      dialMode === 'ai'
                        ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm ring-1 ring-[#E9A426]/45'
                        : 'text-[#B9CFC9] hover:text-[#FAF6F0]'
                    }`}
                  >
                    <Bot className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                    <span>AI কথা বলবে</span>
                  </button>
                </div>

                {dialMode === 'sim' && (
                  <div className="w-full max-w-md rounded-2xl border border-[#2FBF71]/35 bg-[#2FBF71]/12 px-3.5 py-2.5 flex items-center justify-center gap-2 text-xs text-[#C6F6DB] text-center">
                    <Smartphone className="h-4 w-4 shrink-0 text-[#2FBF71]" strokeWidth={2} />
                    <span>
                      কলটি আপনার পেয়ার্ড Android ফোনে ডায়াল হবে · ফোনের হ্যান্ডসেটে কথা বলুন · AI মিনিট কাটবে না
                    </span>
                  </div>
                )}

                {dialMode === 'ai' && (
                  <div className="w-full max-w-md rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/12 px-3.5 py-2.5 flex items-center justify-center gap-2 text-xs text-[#FFE5A8] text-center">
                    <ShieldAlert className="h-4 w-4 shrink-0 text-[#E9A426]" strokeWidth={2} />
                    <span>কল চলাকালীন এই ব্রাউজার ট্যাব খোলা রাখতে হবে · একক টেস্ট কল মোড</span>
                  </div>
                )}
              </div>

              {/* Phone Input Box */}
              <div className="max-w-sm mx-auto space-y-2.5">
                <div className="relative flex items-center rounded-2xl border border-[#FAF6F0]/18 bg-[#0A2E27]/80 px-4 py-3 focus-within:border-[#E9A426]">
                  <input
                    type="tel"
                    inputMode="tel"
                    value={phoneInput}
                    onChange={(e) => {
                      setPhoneInput(e.target.value);
                      if (phoneError) setPhoneError(null);
                    }}
                    placeholder="যেমন: 017XXXXXXXX"
                    aria-label="কাস্টমারের মোবাইল নাম্বার"
                    className="w-full bg-transparent text-center font-mono text-2xl sm:text-3xl font-bold tracking-wider text-[#FAF6F0] placeholder:italic placeholder:text-[#7D928C]/70 focus:outline-none tabular-nums"
                  />
                  <button
                    type="button"
                    disabled={!phoneInput}
                    onClick={handleBackspace}
                    aria-label="একটি সংখ্যা মুছুন"
                    className="ml-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#B9CFC9] hover:bg-[#FAF6F0]/10 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                  >
                    <Delete className="h-5 w-5" strokeWidth={1.8} />
                  </button>
                </div>

                {phoneError && (
                  <p role="alert" className="text-center text-xs sm:text-sm font-medium text-[#FFB09A]">
                    {phoneError}
                  </p>
                )}

                {/* Repeat-Caller Recognition Card + Do-Not-Call Guardrail */}
                {recognizedCustomer && (
                  <div
                    className={`rounded-2xl border px-3.5 py-2.5 text-left text-xs space-y-1.5 ${
                      recognizedCustomer.doNotCall
                        ? 'border-[#E4572E]/60 bg-[#E4572E]/16 text-[#FFD0C2]'
                        : 'border-[#2FBF71]/35 bg-[#2FBF71]/12 text-[#D9F8E6]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#FAF6F0]">
                        পরিচিত কাস্টমার: {recognizedCustomer.name || recognizedCustomer.normalizedPhone}
                      </span>
                      <span className="font-mono text-[11px] opacity-90">
                        {recognizedCustomer.operator} · {toBanglaNumber(recognizedCustomer.totalCalls)} বার কল
                      </span>
                    </div>
                    {(recognizedCustomer.confirmedOrders > 0 || recognizedCustomer.lastCallSummary) && (
                      <p className="text-[11px] opacity-90 leading-relaxed">
                        {recognizedCustomer.confirmedOrders > 0 &&
                          `${toBanglaNumber(recognizedCustomer.confirmedOrders)}টি কনফার্ম অর্ডার (${formatBdtCompact(recognizedCustomer.totalValueBdt)})`}
                        {recognizedCustomer.confirmedOrders > 0 && recognizedCustomer.lastCallSummary && ' · '}
                        {recognizedCustomer.lastCallSummary && `শেষ সারসংক্ষেপ: ${recognizedCustomer.lastCallSummary}`}
                      </p>
                    )}
                    {recognizedCustomer.doNotCall && (
                      <div className="pt-1 border-t border-[#E4572E]/35 space-y-1.5">
                        <p className="font-bold text-[#FFB09A]">
                          সতর্কতা: এই নাম্বারটি &quot;কল করবেন না&quot; তালিকায় আছে।
                        </p>
                        {dialMode !== 'ai' && (
                          <label className="flex items-start gap-2 cursor-pointer text-[11px]">
                            <input
                              type="checkbox"
                              checked={dncOverrideConfirmed}
                              onChange={(e) => {
                                setDncOverrideConfirmed(e.target.checked);
                                if (phoneError) setPhoneError(null);
                              }}
                              className="mt-0.5 h-3.5 w-3.5 accent-[#E9A426]"
                            />
                            <span>তবুও নিজ দায়িত্বে ম্যানুয়াল কল করতে চাই</span>
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Recents & CRM Contacts Quick Picker */}
                {(recentPhones.length > 0 || crmContacts.length > 0) && (
                  <div className="pt-2 space-y-2">
                    <div className="flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setQuickListTab('recents')}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                          quickListTab === 'recents'
                            ? 'bg-[#E9A426]/22 text-[#FFE5A8]'
                            : 'text-[#9ABAB2] hover:text-[#FAF6F0]'
                        }`}
                      >
                        সাম্প্রতিক ({toBanglaNumber(recentPhones.length)})
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuickListTab('contacts')}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                          quickListTab === 'contacts'
                            ? 'bg-[#E9A426]/22 text-[#FFE5A8]'
                            : 'text-[#9ABAB2] hover:text-[#FAF6F0]'
                        }`}
                      >
                        <Users className="h-3 w-3" />
                        <span>কন্টাক্ট ({toBanglaNumber(crmContacts.length)})</span>
                      </button>
                    </div>

                    {quickListTab === 'recents' ? (
                      recentPhones.length === 0 ? (
                        <p className="text-[11px] text-[#9ABAB2] text-center">
                          সাম্প্রতিক ডায়াল নাম্বার এখনো নেই
                        </p>
                      ) : (
                        <div className="flex flex-wrap justify-center gap-1.5">
                          {recentPhones.slice(0, 6).map((num) => (
                            <button
                              key={num}
                              type="button"
                              onClick={() => {
                                setPhoneInput(num);
                                setPhoneError(null);
                              }}
                              className="rounded-xl border border-[#FAF6F0]/14 bg-[#0A2E27]/70 px-3 py-1.5 font-mono text-xs text-[#E8F3F0] hover:border-[#E9A426]/65 transition-colors cursor-pointer tabular-nums"
                            >
                              {num}
                            </button>
                          ))}
                        </div>
                      )
                    ) : (
                      <div className="space-y-2">
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#9ABAB2]" />
                          <input
                            type="search"
                            value={contactSearch}
                            onChange={(e) => setContactSearch(e.target.value)}
                            placeholder="যেমন: কন্টাক্টের নাম বা নম্বর খুঁজুন..."
                            className="w-full rounded-xl border border-[#FAF6F0]/14 bg-[#0A2E27]/75 pl-8 pr-3 py-1.5 text-xs text-[#FAF6F0] placeholder:italic placeholder:text-[#7D928C] focus:border-[#E9A426] focus:outline-none"
                          />
                        </div>
                        {filteredCrmContacts.length === 0 ? (
                          <p className="text-[11px] text-[#9ABAB2] text-center">
                            কোনো কন্টাক্ট পাওয়া যায়নি
                          </p>
                        ) : (
                          <div className="max-h-36 overflow-y-auto xona-scroll-clean space-y-1 pr-0.5">
                            {filteredCrmContacts.map((c) => (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  setPhoneInput(c.phone);
                                  setCustomerName(c.name);
                                  setPhoneError(null);
                                }}
                                className="w-full rounded-xl border border-[#FAF6F0]/12 bg-[#0A2E27]/70 px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:border-[#E9A426]/65 transition-colors cursor-pointer"
                              >
                                <span className="text-xs font-semibold text-[#FAF6F0] truncate">
                                  {c.name}
                                  {c.doNotCall && (
                                    <span className="ml-1.5 text-[10px] text-[#FFB09A]">(কল নিষেধ)</span>
                                  )}
                                </span>
                                <span className="font-mono text-[11px] text-[#E9A426] shrink-0">
                                  {c.phone}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* STAFF / SIM MODE: 3x4 Thumb-Sized Numeric Dial Pad (360px friendly) */}
              {(dialMode === 'staff' || dialMode === 'sim') && (
                <div className="space-y-4">
                  <div className="max-w-[300px] mx-auto grid grid-cols-3 gap-2.5">
                    {DIAL_PAD_KEYS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleAppendKey(key)}
                        className="min-h-[54px] rounded-2xl border border-[#FAF6F0]/14 bg-[#0A2E27]/85 text-xl font-bold font-mono text-[#FAF6F0] hover:border-[#E9A426]/60 hover:bg-[#0E6B5C]/40 active:scale-95 transition-all cursor-pointer tabular-nums"
                      >
                        {key}
                      </button>
                    ))}
                  </div>

                  {/* Optional linked order badge for staff browser calls */}
                  {dialMode === 'staff' && (customerName.trim() || simOrderId.trim()) && (
                    <div className="max-w-[300px] mx-auto flex flex-wrap items-center justify-center gap-2 text-[11px] text-[#B9CFC9]">
                      {customerName.trim() && (
                        <span className="rounded-full border border-[#FAF6F0]/18 bg-[#0A2E27]/80 px-2.5 py-0.5 font-semibold text-[#FAF6F0]">
                          {customerName.trim()}
                        </span>
                      )}
                      {simOrderId.trim() && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#E9A426]/40 bg-[#E9A426]/14 px-2.5 py-0.5 font-mono font-bold text-[#FFE5A8]">
                          <span>#{simOrderId.trim()}</span>
                          <button
                            type="button"
                            onClick={() => setSimOrderId('')}
                            aria-label="অর্ডার লিংক মুছুন"
                            className="ml-0.5 text-[#E9A426] hover:text-[#FAF6F0] cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      )}
                    </div>
                  )}

                  {/* Optional Caller Context Sent to Android Phone Overlay Card */}
                  {dialMode === 'sim' && (
                    <div className="max-w-md mx-auto space-y-2.5 pt-1 text-left">
                      <p className="text-[11px] font-medium text-[#9ABAB2] text-center">
                        ফোনের ইন-কল কার্ডে দেখানোর তথ্য (ঐচ্ছিক)
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="text"
                          maxLength={80}
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="যেমন: নুসরাত জাহান"
                          aria-label="কাস্টমারের নাম"
                          className="w-full rounded-xl border border-[#FAF6F0]/16 bg-[#0A2E27]/80 px-3.5 py-2.5 text-sm text-[#FAF6F0] placeholder:italic placeholder:text-[#7D928C] focus:border-[#E9A426] focus:outline-none"
                        />
                        <input
                          type="text"
                          maxLength={40}
                          value={simOrderId}
                          onChange={(e) => setSimOrderId(e.target.value)}
                          placeholder="যেমন: ORD-1042"
                          aria-label="অর্ডার আইডি"
                          className="w-full rounded-xl border border-[#FAF6F0]/16 bg-[#0A2E27]/80 px-3.5 py-2.5 text-sm font-mono text-[#FAF6F0] placeholder:italic placeholder:text-[#7D928C] focus:border-[#E9A426] focus:outline-none"
                        />
                      </div>
                      <input
                        type="text"
                        maxLength={180}
                        value={simNote}
                        onChange={(e) => setSimNote(e.target.value)}
                        placeholder="যেমন: ক্যাশ অন ডেলিভারি ১,২৫০ টাকা"
                        aria-label="সংক্ষিপ্ত নোট"
                        className="w-full rounded-xl border border-[#FAF6F0]/16 bg-[#0A2E27]/80 px-3.5 py-2.5 text-sm text-[#FAF6F0] placeholder:italic placeholder:text-[#7D928C] focus:border-[#E9A426] focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* AI OUTBOUND TEST CALL CONFIGURATION */}
              {dialMode === 'ai' && (
                <div className="max-w-md mx-auto space-y-3.5 text-left">
                  {aiUnavailableReason && (
                    <div className="rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/16 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#FFD0C2]">
                      <span>{aiUnavailableReason}</span>
                      {!isStaff && (tenant?.minutesBalance ?? 0) <= 0 && (
                        <button
                          type="button"
                          onClick={() => onNavigateTab('billing')}
                          className="rounded-full bg-[#E9A426] px-3 py-1 font-bold text-[#06231E] cursor-pointer"
                        >
                          বিলিং দেখুন
                        </button>
                      )}
                      {!isStaff && (tenant?.minutesBalance ?? 0) > 0 && !tenant?.widgetKey && (
                        <button
                          type="button"
                          onClick={() => onNavigateTab('numbers')}
                          className="rounded-full bg-[#E9A426] px-3 py-1 font-bold text-[#06231E] cursor-pointer"
                        >
                          চ্যানেল দেখুন
                        </button>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="ai-cust-name"
                        className="block text-xs font-medium text-[#B9CFC9] mb-1"
                      >
                        কাস্টমারের নাম (ঐচ্ছিক)
                      </label>
                      <input
                        id="ai-cust-name"
                        type="text"
                        maxLength={80}
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="যেমন: তানভীর আহমেদ"
                        className="w-full rounded-xl border border-[#FAF6F0]/18 bg-[#0A2E27]/80 px-3.5 py-2.5 text-sm text-[#FAF6F0] placeholder:italic placeholder:text-[#7D928C] focus:border-[#E9A426] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="ai-purpose"
                        className="block text-xs font-medium text-[#B9CFC9] mb-1"
                      >
                        কলের উদ্দেশ্য
                      </label>
                      <input
                        id="ai-purpose"
                        type="text"
                        maxLength={160}
                        value={callPurpose}
                        onChange={(e) => setCallPurpose(e.target.value)}
                        placeholder="যেমন: অর্ডার কনফার্মেশন"
                        className="w-full rounded-xl border border-[#FAF6F0]/18 bg-[#0A2E27]/80 px-3.5 py-2.5 text-sm text-[#FAF6F0] placeholder:italic placeholder:text-[#7D928C] focus:border-[#E9A426] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Quick Bangla purpose presets */}
                  <div className="flex flex-wrap gap-1.5">
                    {AI_PURPOSE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCallPurpose(preset)}
                        className={`rounded-xl border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                          callPurpose === preset
                            ? 'border-[#E9A426] bg-[#E9A426]/18 text-[#FFE5A8]'
                            : 'border-[#FAF6F0]/14 bg-[#0A2E27]/60 text-[#B9CFC9] hover:border-[#FAF6F0]/30'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>

                  <div>
                    <label
                      htmlFor="ai-extra-inst"
                      className="block text-xs font-medium text-[#B9CFC9] mb-1"
                    >
                      সংক্ষিপ্ত নির্দেশনা (ঐচ্ছিক)
                    </label>
                    <textarea
                      id="ai-extra-inst"
                      rows={2}
                      maxLength={300}
                      value={extraInstruction}
                      onChange={(e) => setExtraInstruction(e.target.value)}
                      placeholder="যেমন: আজ বিকেলে কুরিয়ার ডেলিভারি যাবে কিনা নিশ্চিত করে জানাবেন"
                      className="w-full rounded-xl border border-[#FAF6F0]/18 bg-[#0A2E27]/80 px-3.5 py-2 text-sm text-[#FAF6F0] placeholder:italic placeholder:text-[#7D928C] focus:border-[#E9A426] focus:outline-none resize-none"
                    />
                  </div>

                  <label className="flex items-start gap-2.5 rounded-2xl border border-[#FAF6F0]/14 bg-[#0A2E27]/70 px-3.5 py-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={consentChecked}
                      onChange={(e) => {
                        setConsentChecked(e.target.checked);
                        if (phoneError) setPhoneError(null);
                      }}
                      className="mt-0.5 h-4 w-4 rounded accent-[#E9A426] shrink-0"
                    />
                    <span className="text-xs leading-relaxed text-[#D8EBE5]">
                      কাস্টমার অর্ডার/যোগাযোগ করেছেন বা কল পাওয়ার সম্মতি দিয়েছেন
                    </span>
                  </label>
                </div>
              )}

              {/* Primary Call Button */}
              {(() => {
                const callDisabledReason = (() => {
                  if (dialMode === 'sim') {
                    if (!simStatus.canDial) return `SIM গেটওয়ে প্রস্তুত নয় (${simStatus.label})।`;
                    if (recognizedCustomer?.doNotCall && !dncOverrideConfirmed) {
                      return 'কল নিষেধ তালিকার নম্বরে ডায়াল করতে সতর্কতা টিক দিন।';
                    }
                    return null;
                  }
                  if (!sipReadyCheck.ready) {
                    return '০৯৬ চ্যানেল সংযুক্ত নয় — চ্যানেল ট্যাব থেকে সেটআপ করুন।';
                  }
                  if (dialMode === 'ai') {
                    if (aiUnavailableReason) return aiUnavailableReason;
                    if (recognizedCustomer?.doNotCall) {
                      return 'কল নিষেধ তালিকার নম্বরে AI কল করা যাবে না।';
                    }
                    if (!consentChecked) {
                      return 'AI কল শুরু করতে উপরের সম্মতি বক্সে টিক দিন।';
                    }
                    return null;
                  }
                  if (recognizedCustomer?.doNotCall && !dncOverrideConfirmed) {
                    return 'কল নিষেধ তালিকার নম্বরে ডায়াল করতে সতর্কতা টিক দিন।';
                  }
                  return null;
                })();
                const isCallDisabled = startingDial || Boolean(callDisabledReason);
                return (
                  <div className="max-w-sm mx-auto pt-1 space-y-2">
                    <button
                      type="button"
                      disabled={isCallDisabled}
                      onClick={() => void handleStartCall()}
                      className="w-full min-h-[54px] inline-flex items-center justify-center gap-2.5 rounded-full bg-[#2FBF71] text-[#06231E] text-base font-extrabold shadow-[0_14px_34px_-8px_rgba(47,191,113,0.6)] hover:brightness-105 active:scale-[0.99] transition-all cursor-pointer disabled:bg-[#1E3B35] disabled:text-[#7D928C] disabled:shadow-none disabled:cursor-not-allowed disabled:hover:brightness-100"
                    >
                      {startingDial ? (
                        <>
                          <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.2} />
                          <span>
                            {dialMode === 'sim' ? 'ফোনে কমান্ড যাচ্ছে...' : 'সংযোগ হচ্ছে...'}
                          </span>
                        </>
                      ) : (
                        <>
                          {dialMode === 'sim' ? (
                            <Smartphone className="h-5 w-5" strokeWidth={2.2} />
                          ) : (
                            <PhoneCall className="h-5 w-5" strokeWidth={2.2} />
                          )}
                          <span>
                            {dialMode === 'sim'
                              ? 'SIM থেকে কল পাঠান'
                              : dialMode === 'ai'
                                ? 'AI টেস্ট কল শুরু করুন'
                                : 'কল করুন'}
                          </span>
                        </>
                      )}
                    </button>
                    {!startingDial && callDisabledReason && (
                      <p className="text-center text-[11px] text-[#B9CFC9]/90 leading-snug">
                        {callDisabledReason}
                      </p>
                    )}
                  </div>
                );
              })()}
            </>
          )}

          {/* ACTIVE SIM COMMAND STAGE */}
          {simInFlightView && (
            <div className="flex flex-col items-center text-center space-y-5 py-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#2FBF71]/40 bg-[#2FBF71]/14 px-3.5 py-1 text-xs font-semibold text-[#C6F6DB]">
                <Smartphone className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2} />
                <span>
                  SIM গেটওয়ে · {simGatewayLink?.deviceModel || 'পেয়ার্ড Android ফোন'}
                </span>
              </div>

              <div>
                <p className="font-mono text-2xl sm:text-3xl font-extrabold tracking-wide text-[#FAF6F0] tabular-nums">
                  {activeSimCommand?.phone || activeTargetPhone}
                </p>
                {(activeSimCommand?.customerName || customerName.trim()) && (
                  <p className="mt-0.5 text-sm text-[#B9CFC9]">
                    {activeSimCommand?.customerName || customerName.trim()}
                    {activeSimCommand?.orderId ? ` · #${activeSimCommand.orderId}` : ''}
                  </p>
                )}
                <p className="mt-1.5 text-sm font-semibold text-[#E9A426]">
                  {formatSimCommandStatusBangla(activeSimCommand?.status || 'pending')}
                </p>
              </div>

              <VoiceOrb
                size="stage"
                mode={activeSimCommand?.status === 'answered' ? 'active' : 'silent'}
                showWaveform={false}
              />

              <p className="font-mono text-2xl font-bold text-[#FAF6F0] tabular-nums">
                {formatCallDuration(simElapsedSeconds)}
              </p>

              <p className="max-w-sm text-xs text-[#9ABAB2] leading-relaxed">
                কলটি আপনার Android ফোনে চলছে। ফোনের হ্যান্ডসেটে কথা বলুন — কল শেষ হলে ফলাফল স্বয়ংক্রিয়ভাবে কল হিস্ট্রিতে (SIM চ্যানেল) যুক্ত হবে।
              </p>

              {tenant?.recordingConsentEnabled === true && (
                <div className="inline-flex items-center gap-2 rounded-full border border-[#E9A426]/45 bg-[#E9A426]/14 px-3.5 py-1 text-[11px] font-semibold text-[#FFE5A8]">
                  <span className="h-2 w-2 rounded-full bg-[#E4572E] animate-pulse" />
                  <span>এই কলটি রেকর্ডিং হচ্ছে</span>
                </div>
              )}

              {(!activeSimCommand || activeSimCommand.status === 'pending') && (
                <button
                  type="button"
                  disabled={cancellingSimCmd}
                  onClick={() => void handleCancelSimCommand()}
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-[#E4572E]/50 bg-[#E4572E]/16 px-5 py-2.5 text-xs font-bold text-[#FFB09A] hover:bg-[#E4572E]/25 cursor-pointer disabled:opacity-50"
                >
                  {cancellingSimCmd ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  ) : (
                    <XCircle className="h-4 w-4" strokeWidth={2} />
                  )}
                  <span>কমান্ড বাতিল করুন</span>
                </button>
              )}
            </div>
          )}

          {/* SIM CALL FINISHED SUMMARY STAGE */}
          {simSummaryView && simFinishedSummary && (
            <div className="flex flex-col items-center text-center max-w-md mx-auto space-y-5 py-3">
              <div
                className={`flex h-14 w-14 items-center justify-center rounded-full ${
                  simFinishedSummary.status === 'completed'
                    ? 'bg-[#2FBF71]/20 text-[#7CE8AB]'
                    : 'bg-[#E9A426]/20 text-[#E9A426]'
                }`}
              >
                {simFinishedSummary.status === 'completed' ? (
                  <CheckCircle2 className="h-7 w-7" strokeWidth={2} />
                ) : (
                  <AlertTriangle className="h-7 w-7" strokeWidth={2} />
                )}
              </div>

              <div>
                <p className="font-mono text-xl font-bold text-[#FAF6F0] tabular-nums">
                  {simFinishedSummary.phone}
                </p>
                <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#FAF6F0]">
                  {formatSimCommandStatusBangla(simFinishedSummary.status)}
                </h2>
                {simFinishedSummary.reason && (
                  <p className="mt-1 text-xs text-[#FFB09A]">{simFinishedSummary.reason}</p>
                )}
                <p className="mt-1.5 text-sm text-[#B9CFC9] tabular-nums">
                  মোট সময়: {formatCallDuration(simFinishedSummary.durationSeconds)} · চ্যানেল: SIM · AI মিনিট খরচ: ০
                </p>
              </div>

              <button
                type="button"
                onClick={handleResetDialer}
                className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={2} />
                <span>ডায়ালারে ফিরে যান</span>
              </button>
            </div>
          )}

          {/* ACTIVE IN-CALL STAGE */}
          {inCallView && (
            <div className="flex flex-col items-center text-center space-y-5">
              {/* Persistent AI tab notice */}
              {phase === 'connecting_ai' || phase === 'connected_ai' ? (
                <div className="inline-flex items-center gap-2 rounded-full border border-[#E9A426]/40 bg-[#E9A426]/14 px-3.5 py-1 text-xs font-semibold text-[#FFE5A8]">
                  <ShieldAlert className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
                  <span>কল চলাকালীন এই ব্রাউজার ট্যাব খোলা রাখতে হবে</span>
                </div>
              ) : null}

              {/* Recording notice ONLY when tenant recordingConsentEnabled is ON */}
              {tenant?.recordingConsentEnabled === true && (
                <div className="inline-flex items-center gap-2 rounded-full border border-[#E9A426]/45 bg-[#E9A426]/14 px-3.5 py-1 text-[11px] font-semibold text-[#FFE5A8]">
                  <span className="h-2 w-2 rounded-full bg-[#E4572E] animate-pulse" />
                  <span>এই কলটি রেকর্ডিং হচ্ছে</span>
                </div>
              )}

              <div>
                <p className="font-mono text-2xl sm:text-3xl font-extrabold tracking-wide text-[#FAF6F0] tabular-nums">
                  {activeTargetPhone}
                </p>
                {customerName.trim() && (
                  <p className="mt-0.5 text-sm text-[#B9CFC9]">
                    {customerName.trim()}
                    {simOrderId.trim() ? ` · #${simOrderId.trim()}` : ''}
                  </p>
                )}
                {!customerName.trim() && simOrderId.trim() && (
                  <p className="mt-0.5 font-mono text-xs font-semibold text-[#E9A426]">
                    অর্ডার: #{simOrderId.trim()}
                  </p>
                )}
                <p className="mt-1.5 text-sm font-semibold text-[#E9A426]">{phaseLabel}</p>
              </div>

              <VoiceOrb
                size="stage"
                mode={isLiveConnected && !held ? 'active' : 'silent'}
                showWaveform={false}
              />

              {/* Live Timer & Audio Pulse Bars */}
              <div className="space-y-3">
                <p className="font-mono text-2xl font-bold text-[#FAF6F0] tabular-nums">
                  {formatCallDuration(elapsedSeconds)}
                </p>

                {isLiveConnected && !held && (
                  <div className="flex items-center justify-center gap-1.5 h-7" aria-hidden="true">
                    {WAVE_WEIGHTS.map((w, idx) => {
                      const activeAmp = Math.max(levels.ai, levels.customer);
                      const heightPx = Math.max(5, Math.round(5 + activeAmp * w * 22));
                      return (
                        <span
                          key={idx}
                          className="w-1.5 rounded-full bg-[#E9A426] transition-all duration-100"
                          style={{ height: `${heightPx}px` }}
                        />
                      );
                    })}
                  </div>
                )}
              </div>

              {/* AI Mode Live Transcript Captions */}
              {(phase === 'connected_ai' ||
                phase === 'connecting_ai' ||
                phase === 'supervisor_takeover') &&
                (lastCustomerLine || lastAiLine) && (
                  <div className="w-full max-w-md rounded-2xl border border-[#FAF6F0]/14 bg-[#0A2E27]/75 p-4 text-left space-y-2.5">
                    {lastCustomerLine && (
                      <div className="text-xs sm:text-sm">
                        <span className="font-bold text-[#6EE7C8]">কাস্টমার: </span>
                        <span className="text-[#FAF6F0]">{lastCustomerLine}</span>
                      </div>
                    )}
                    {lastAiLine && (
                      <div className="text-xs sm:text-sm">
                        <span className="font-bold text-[#E9A426]">AI: </span>
                        <span className="text-[#FAF6F0]/90">{lastAiLine}</span>
                      </div>
                    )}
                  </div>
                )}

              {/* Prominent Supervisor Takeover Button during AI Outbound Call */}
              {(phase === 'connecting_ai' || phase === 'connected_ai') && (
                <button
                  type="button"
                  onClick={() => void handleSupervisorTakeover()}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-[#E9A426] text-[#06231E] px-6 py-3 text-sm font-extrabold shadow-[0_12px_30px_-8px_rgba(233,164,38,0.65)] hover:brightness-105 cursor-pointer"
                >
                  <PhoneForwarded className="h-4 w-4" strokeWidth={2.2} />
                  <span>আমি কলটি নিচ্ছি</span>
                </button>
              )}

              {/* In-Call DTMF Keypad */}
              {dtmfOpen && (phase === 'connected_staff' || phase === 'supervisor_takeover') && (
                <div className="w-full max-w-[260px] grid grid-cols-3 gap-2 pt-1">
                  {DIAL_PAD_KEYS.map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleSendDtmf(key)}
                      className="h-11 rounded-xl border border-[#FAF6F0]/18 bg-[#0A2E27]/85 font-mono text-base font-bold text-[#FAF6F0] hover:border-[#E9A426] active:scale-95 cursor-pointer"
                    >
                      {key}
                    </button>
                  ))}
                </div>
              )}

              {/* Thumb-Sized In-Call Controls */}
              <div className="flex flex-wrap items-center justify-center gap-3.5 pt-2">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted ? 'মিউট বন্ধ করুন' : 'মিউট করুন'}
                  className={`flex h-14 w-14 items-center justify-center rounded-full border transition-all cursor-pointer ${
                    muted
                      ? 'border-[#E9A426] bg-[#E9A426]/22 text-[#E9A426]'
                      : 'border-[#FAF6F0]/22 bg-[#0A2E27]/90 text-[#FAF6F0] hover:border-[#FAF6F0]/45'
                  }`}
                >
                  {muted ? (
                    <MicOff className="h-5 w-5" strokeWidth={2} />
                  ) : (
                    <Mic className="h-5 w-5" strokeWidth={2} />
                  )}
                </button>

                {(phase === 'connected_staff' || phase === 'supervisor_takeover') && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleToggleHold()}
                      aria-label={held ? 'হোল্ড ছাড়ুন' : 'হোল্ড করুন'}
                      className={`flex h-14 w-14 items-center justify-center rounded-full border transition-all cursor-pointer ${
                        held
                          ? 'border-[#E9A426] bg-[#E9A426]/22 text-[#E9A426]'
                          : 'border-[#FAF6F0]/22 bg-[#0A2E27]/90 text-[#FAF6F0] hover:border-[#FAF6F0]/45'
                      }`}
                    >
                      {held ? (
                        <Play className="h-5 w-5" strokeWidth={2} />
                      ) : (
                        <Pause className="h-5 w-5" strokeWidth={2} />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setDtmfOpen((prev) => !prev)}
                      aria-label="কীপ্যাড"
                      className={`flex h-14 w-14 items-center justify-center rounded-full border transition-all cursor-pointer ${
                        dtmfOpen
                          ? 'border-[#E9A426] bg-[#E9A426]/22 text-[#E9A426]'
                          : 'border-[#FAF6F0]/22 bg-[#0A2E27]/90 text-[#FAF6F0] hover:border-[#FAF6F0]/45'
                      }`}
                    >
                      <Grid3X3 className="h-5 w-5" strokeWidth={2} />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => void handleHangup()}
                  aria-label="কল কাটুন"
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-[#E4572E] text-[#FAF6F0] shadow-[0_12px_28px_-6px_rgba(228,87,46,0.7)] hover:brightness-110 active:scale-95 transition-all cursor-pointer"
                >
                  <PhoneOff className="h-6 w-6" strokeWidth={2.2} />
                </button>
              </div>
            </div>
          )}

          {/* CALL ENDED / ERROR SUMMARY STAGE */}
          {(phase === 'ended' || phase === 'error') && (
            <div className="flex flex-col items-center text-center max-w-md mx-auto space-y-5 py-3">
              <div
                className={`flex h-14 w-14 items-center justify-center rounded-full ${
                  phase === 'error' || finishedSummary?.status === 'failed'
                    ? 'bg-[#E4572E]/20 text-[#FFB09A]'
                    : 'bg-[#2FBF71]/20 text-[#7CE8AB]'
                }`}
              >
                {phase === 'error' || finishedSummary?.status === 'failed' ? (
                  <AlertTriangle className="h-7 w-7" strokeWidth={2} />
                ) : (
                  <CheckCircle2 className="h-7 w-7" strokeWidth={2} />
                )}
              </div>

              <div>
                <p className="font-mono text-xl font-bold text-[#FAF6F0] tabular-nums">
                  {activeTargetPhone}
                </p>
                <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#FAF6F0]">
                  {phaseLabel}
                </h2>
                <p className="mt-1.5 text-sm text-[#B9CFC9] tabular-nums">
                  মোট সময়: {formatCallDuration(finishedSummary?.durationSeconds ?? elapsedSeconds)}
                  {activeModeRef.current === 'ai' &&
                  typeof finishedSummary?.workerEndResponse?.minutesUsed === 'number'
                    ? ` · AI মিনিট খরচ: ${toBanglaNumber(
                        finishedSummary.workerEndResponse.minutesUsed,
                      )}`
                    : activeModeRef.current === 'staff'
                      ? ' · AI মিনিট কাটা হয়নি (০ মিনিট)'
                      : ''}
                </p>
              </div>

              {finishedSummary?.transcript && (
                <div className="w-full rounded-2xl border border-[#FAF6F0]/14 bg-[#0A2E27]/75 p-4 text-left text-xs leading-relaxed text-[#E3EFEA] max-h-48 overflow-y-auto whitespace-pre-wrap">
                  {finishedSummary.transcript}
                </div>
              )}

              <button
                type="button"
                onClick={handleResetDialer}
                className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" strokeWidth={2} />
                <span>ডায়ালারে ফিরে যান</span>
              </button>
            </div>
          )}

          {/* Stage Toast */}
          {stageToast && (
            <div
              role="status"
              className="mx-auto max-w-sm rounded-full border border-[#E9A426]/45 bg-[#0A2E27] px-4 py-2 text-center text-xs font-semibold text-[#FAF6F0] flex items-center justify-center gap-2"
            >
              <UserCheck className="h-3.5 w-3.5 text-[#E9A426] shrink-0" strokeWidth={2} />
              <span>{stageToast}</span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
