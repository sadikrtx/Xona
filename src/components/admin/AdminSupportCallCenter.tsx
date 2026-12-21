import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BellOff,
  Building2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Globe,
  Headphones,
  Loader2,
  Mail,
  Mic,
  MicOff,
  Pause,
  Phone,
  PhoneCall,
  PhoneOff,
  Play,
  Sparkles,
  User,
  Volume2,
  VolumeX,
  Wallet,
} from 'lucide-react';
import type { Firestore } from 'firebase/firestore';
import { formatDurationDigits } from '../../lib/callHistoryUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import {
  RTC_CONFIGURATION,
  safeParseRtcJson,
  WEBRTC_CONNECT_TIMEOUT_MS,
} from '../../lib/handoffUtils';
import {
  appendStaffWebRtcIce,
  getTimestampMs,
  INCOMING_RING_TIMEOUT_MS,
  writeStaffWebRtcAnswer,
} from '../../lib/staffUtils';
import {
  getPlanLabel,
  toBanglaNumber,
  type IncomingCallRecord,
  type TenantRecord,
} from '../../types/xona';

export interface AdminSupportCallCenterProps {
  firestoreDb: Firestore;
  supportTenantId: string;
  ringingCalls: IncomingCallRecord[];
  answeredCalls: IncomingCallRecord[];
  tenants: TenantRecord[];
  answeringKey: string | null;
  decliningKey: string | null;
  endingKey: string | null;
  onAnswer: (call: IncomingCallRecord) => Promise<void>;
  onIgnore: (call: IncomingCallRecord) => Promise<void>;
  onEndCall: (call: IncomingCallRecord, durationSeconds: number) => Promise<void>;
  onMicDeniedReleaseLock: (call: IncomingCallRecord) => Promise<void>;
}

type PeerVoiceState =
  | 'test_mode'
  | 'requesting_mic'
  | 'mic_denied'
  | 'waiting_offer'
  | 'connecting'
  | 'connected'
  | 'failed';

export function getCallKey(call: IncomingCallRecord): string {
  return `${call.tenantId}_${call.id}`;
}

interface AdminCallPeerControllerProps {
  firestoreDb: Firestore;
  call: IncomingCallRecord;
  isHeld: boolean;
  isMuted: boolean;
  onStateChange: (callKey: string, state: PeerVoiceState) => void;
  onMicDenied: (call: IncomingCallRecord) => Promise<void>;
}

/**
 * Headless per-call WebRTC manager so Super Admin can hold & switch between
 * multiple simultaneously answered calls WITHOUT dropping any peer connection.
 */
function AdminCallPeerController({
  firestoreDb,
  call,
  isHeld,
  isMuted,
  onStateChange,
  onMicDenied,
}: AdminCallPeerControllerProps) {
  const callKey = getCallKey(call);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const staffStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const appliedOfferRef = useRef(false);
  const appliedIceRef = useRef<Set<string>>(new Set());
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const iceWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const timeoutRef = useRef<number | null>(null);
  const isHeldRef = useRef(isHeld);
  const isMutedRef = useRef(isMuted);
  const onMicDeniedRef = useRef(onMicDenied);
  const onStateChangeRef = useRef(onStateChange);
  const [micReady, setMicReady] = useState(false);

  useEffect(() => {
    isHeldRef.current = isHeld;
    isMutedRef.current = isMuted;
    if (staffStreamRef.current) {
      for (const track of staffStreamRef.current.getAudioTracks()) {
        track.enabled = !isHeld && !isMuted;
      }
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = isHeld;
      if (!isHeld) {
        void remoteAudioRef.current.play().catch(() => undefined);
      }
    }
  }, [isHeld, isMuted]);

  useEffect(() => {
    onMicDeniedRef.current = onMicDenied;
    onStateChangeRef.current = onStateChange;
  }, [onMicDenied, onStateChange]);

  // Setup mic + RTCPeerConnection once per answered call
  useEffect(() => {
    if (call.isTest) {
      onStateChangeRef.current(callKey, 'test_mode');
      return;
    }

    let cancelled = false;
    appliedOfferRef.current = false;
    appliedIceRef.current = new Set();
    pendingIceRef.current = [];
    setMicReady(false);
    onStateChangeRef.current(callKey, 'requesting_mic');

    const cleanup = () => {
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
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
      if (staffStreamRef.current) {
        for (const t of staffStreamRef.current.getTracks()) t.stop();
        staffStreamRef.current = null;
      }
      if (remoteAudioRef.current) {
        try {
          remoteAudioRef.current.srcObject = null;
        } catch {
          // ignore
        }
      }
    };

    const init = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          onStateChangeRef.current(callKey, 'mic_denied');
          await onMicDeniedRef.current(call);
        }
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch {
        if (!cancelled) {
          onStateChangeRef.current(callKey, 'mic_denied');
          await onMicDeniedRef.current(call);
        }
        return;
      }

      if (cancelled) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }

      staffStreamRef.current = stream;

      if (typeof RTCPeerConnection === 'undefined') {
        onStateChangeRef.current(callKey, 'failed');
        return;
      }

      const pc = new RTCPeerConnection(RTC_CONFIGURATION);
      pcRef.current = pc;

      for (const track of stream.getAudioTracks()) {
        track.enabled = !isHeldRef.current && !isMutedRef.current;
        pc.addTrack(track, stream);
      }

      let remoteReady = false;
      const checkConnected = () => {
        if (cancelled) return;
        const ok =
          pc.iceConnectionState === 'connected' ||
          pc.iceConnectionState === 'completed' ||
          pc.connectionState === 'connected';
        if (remoteReady && ok) {
          if (timeoutRef.current !== null) {
            window.clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
          }
          onStateChangeRef.current(callKey, 'connected');
        }
      };

      pc.ontrack = (evt) => {
        const remoteStream = evt.streams?.[0] || new MediaStream([evt.track]);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = remoteStream;
          remoteAudioRef.current.muted = isHeldRef.current;
          void remoteAudioRef.current.play().catch(() => undefined);
        }
        remoteReady = true;
        checkConnected();
      };

      pc.onicecandidate = (evt) => {
        if (!evt.candidate || cancelled) return;
        const json = JSON.stringify(evt.candidate.toJSON());
        iceWriteQueueRef.current = iceWriteQueueRef.current
          .then(() => appendStaffWebRtcIce(firestoreDb, call.tenantId, call.id, json))
          .catch(() => undefined);
      };

      pc.oniceconnectionstatechange = () => {
        checkConnected();
        if (!cancelled && pc.iceConnectionState === 'failed') {
          onStateChangeRef.current(callKey, 'failed');
        }
      };

      pc.onconnectionstatechange = () => {
        checkConnected();
        if (!cancelled && pc.connectionState === 'failed') {
          onStateChangeRef.current(callKey, 'failed');
        }
      };

      onStateChangeRef.current(callKey, 'waiting_offer');
      setMicReady(true);
    };

    void init();
    return () => {
      cancelled = true;
      cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callKey, call.isTest, firestoreDb]);

  // Apply SDP customerOffer -> write staffAnswer
  useEffect(() => {
    if (call.isTest || !micReady || !pcRef.current || appliedOfferRef.current) return;
    if (!call.customerOffer) return;

    const parsedOffer = safeParseRtcJson<RTCSessionDescriptionInit>(call.customerOffer);
    if (!parsedOffer || !parsedOffer.sdp) return;

    appliedOfferRef.current = true;
    onStateChangeRef.current(callKey, 'connecting');

    const negotiate = async () => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(parsedOffer));
        for (const cand of pendingIceRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
        }
        pendingIceRef.current = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await writeStaffWebRtcAnswer(firestoreDb, call.tenantId, call.id, answer);

        if (timeoutRef.current === null) {
          timeoutRef.current = window.setTimeout(() => {
            if (pcRef.current && pcRef.current.connectionState !== 'connected') {
              onStateChangeRef.current(callKey, 'failed');
            }
          }, WEBRTC_CONNECT_TIMEOUT_MS);
        }
      } catch {
        appliedOfferRef.current = false;
        onStateChangeRef.current(callKey, 'failed');
      }
    };

    void negotiate();
  }, [call.customerOffer, call.id, call.isTest, call.tenantId, callKey, firestoreDb, micReady]);

  // Trickle customer ICE candidates
  useEffect(() => {
    if (call.isTest || !micReady || !pcRef.current) return;
    const candidates = Array.isArray(call.customerIce) ? call.customerIce : [];
    if (candidates.length === 0) return;

    const apply = async () => {
      const pc = pcRef.current;
      if (!pc) return;
      for (const raw of candidates) {
        const key = typeof raw === 'string' ? raw : JSON.stringify(raw);
        if (!key || appliedIceRef.current.has(key)) continue;
        appliedIceRef.current.add(key);
        const parsed = safeParseRtcJson<RTCIceCandidateInit>(raw);
        if (!parsed) continue;
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(parsed)).catch(() => undefined);
        } else {
          pendingIceRef.current.push(parsed);
        }
      }
    };

    void apply();
  }, [call.customerIce, call.isTest, micReady]);

  return <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />;
}

export function AdminSupportCallCenter({
  firestoreDb,
  supportTenantId,
  ringingCalls,
  answeredCalls,
  tenants,
  answeringKey,
  decliningKey,
  endingKey,
  onAnswer,
  onIgnore,
  onEndCall,
  onMicDeniedReleaseLock,
}: AdminSupportCallCenterProps) {
  const [minimized, setMinimized] = useState(false);
  const [ringMuted, setRingMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [activeCallKey, setActiveCallKey] = useState<string | null>(null);
  const [mutedKeys, setMutedKeys] = useState<Record<string, boolean>>({});
  const [peerStates, setPeerStates] = useState<Record<string, PeerVoiceState>>({});
  const [expandedTranscripts, setExpandedTranscripts] = useState<Record<string, boolean>>({});

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gestureUnlockedRef = useRef(false);
  const ringMutedRef = useRef(false);
  const hasRingingRef = useRef(false);
  const prevAnsweredKeysRef = useRef<Set<string>>(new Set());

  const tenantMap = useMemo(() => {
    const map = new Map<string, TenantRecord>();
    for (const t of tenants) {
      map.set(t.tenantId, t);
    }
    return map;
  }, [tenants]);

  useEffect(() => {
    ringMutedRef.current = ringMuted;
  }, [ringMuted]);

  useEffect(() => {
    hasRingingRef.current = ringingCalls.length > 0;
  }, [ringingCalls.length]);

  // Auto-expand when a new ringing call arrives so admin never misses it
  useEffect(() => {
    if (ringingCalls.length > 0) {
      setMinimized(false);
    }
  }, [ringingCalls.length]);

  // Auto-focus newly answered call & hold previously active calls without dropping WebRTC
  useEffect(() => {
    const currentKeys = answeredCalls.map(getCallKey);
    const prevSet = prevAnsweredKeysRef.current;
    const newlyAdded = currentKeys.find((k) => !prevSet.has(k));

    if (newlyAdded) {
      setActiveCallKey(newlyAdded);
      setMinimized(false);
    } else if (activeCallKey && !currentKeys.includes(activeCallKey)) {
      setActiveCallKey(currentKeys[0] ?? null);
    } else if (!activeCallKey && currentKeys.length > 0) {
      setActiveCallKey(currentKeys[0]);
    }

    prevAnsweredKeysRef.current = new Set(currentKeys);
  }, [answeredCalls, activeCallKey]);

  // 1-second ticker for waiting & active call durations
  useEffect(() => {
    if (ringingCalls.length === 0 && answeredCalls.length === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ringingCalls.length, answeredCalls.length]);

  const playSingleRingChime = useCallback(async () => {
    if (ringMutedRef.current || typeof window === 'undefined') return;
    if (!gestureUnlockedRef.current) {
      setAudioBlocked(true);
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (ctx.state !== 'running') {
        setAudioBlocked(true);
        return;
      }
      setAudioBlocked(false);

      const now = ctx.currentTime;
      const tone = (freq: number, offset: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.11, now + offset + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.02);
      };
      tone(523.25, 0, 0.24);
      tone(659.25, 0.22, 0.3);
    } catch {
      setAudioBlocked(true);
    }
  }, []);

  // Unlock AudioContext on first user interaction anywhere in Super Admin
  useEffect(() => {
    const unlock = () => {
      const wasUnlocked = gestureUnlockedRef.current;
      gestureUnlockedRef.current = true;
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current
          .resume()
          .then(() => setAudioBlocked(false))
          .catch(() => {});
      }
      if (!wasUnlocked && hasRingingRef.current && !ringMutedRef.current) {
        setAudioBlocked(false);
        void playSingleRingChime();
      }
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [playSingleRingChime]);

  // Chime interval while any call is ringing (quieter when already on an active call, still audible unless muted)
  useEffect(() => {
    if (ringingCalls.length === 0 || ringMuted) return;
    void playSingleRingChime();
    const id = window.setInterval(() => {
      void playSingleRingChime();
    }, 2400);
    return () => window.clearInterval(id);
  }, [ringingCalls.length, ringMuted, playSingleRingChime]);

  const handlePeerStateChange = useCallback((key: string, state: PeerVoiceState) => {
    setPeerStates((prev) => (prev[key] === state ? prev : { ...prev, [key]: state }));
  }, []);

  const resolveMerchantProfile = (call: IncomingCallRecord) => {
    const isSupport =
      Boolean(call.isSupportCall) || call.tenantId === supportTenantId;
    const liveTenant = call.merchantTenantId ? tenantMap.get(call.merchantTenantId) : undefined;
    const widgetEnabled = Boolean(liveTenant?.widgetKey);
    const liveWidgetStatus = liveTenant
      ? widgetEnabled
        ? `চালু (${formatBnNumber(liveTenant.allowedOrigins?.length ?? 0)} ডোমেইন)`
        : 'বন্ধ'
      : null;

    return {
      isSupport,
      businessName: call.merchantBusinessName || liveTenant?.businessName || call.customerName,
      ownerName: call.merchantOwnerName || liveTenant?.ownerName || '',
      phone: call.merchantPhone || liveTenant?.phone || call.customerPhone || '',
      email: call.merchantEmail || liveTenant?.ownerEmail || '',
      planLabel:
        call.merchantPlan || (liveTenant ? getPlanLabel(liveTenant.plan) : ''),
      minutesBalance:
        typeof call.merchantMinutesBalance === 'number'
          ? call.merchantMinutesBalance
          : typeof liveTenant?.minutesBalance === 'number'
            ? liveTenant.minutesBalance
            : null,
      widgetStatus: call.merchantWidgetStatus || liveWidgetStatus || '',
      recentCallsSummary: call.merchantRecentCallsSummary || '',
      transcriptSoFar: call.transcriptSoFar || call.transcript || '',
    };
  };

  const getVoiceLabel = (state: PeerVoiceState | undefined, isHeld: boolean, isMuted: boolean) => {
    if (isHeld) return 'হোল্ডে আছে (সংযোগ চালু)';
    switch (state) {
      case 'test_mode':
        return 'টেস্ট রিং সংযুক্ত';
      case 'requesting_mic':
        return 'মাইক্রোফোন অনুমতি চাওয়া হচ্ছে…';
      case 'mic_denied':
        return 'মাইক অনুমতি মেলেনি';
      case 'waiting_offer':
      case 'connecting':
        return 'WebRTC সংযোগ হচ্ছে…';
      case 'connected':
        return isMuted ? 'সংযুক্ত (মাইক মিউট)' : 'সরাসরি কথা বলছেন';
      case 'failed':
        return 'ভয়েস সংযোগ ব্যর্থ';
      default:
        return 'সংযুক্ত হচ্ছে…';
    }
  };

  const totalCount = ringingCalls.length + answeredCalls.length;

  return (
    <>
      {/* Headless WebRTC Peer Controllers — mounted for EVERY answered call simultaneously */}
      {answeredCalls.map((call) => {
        const key = getCallKey(call);
        const isHeld = activeCallKey !== key;
        const isMuted = Boolean(mutedKeys[key]);
        return (
          <AdminCallPeerController
            key={key}
            firestoreDb={firestoreDb}
            call={call}
            isHeld={isHeld}
            isMuted={isMuted}
            onStateChange={handlePeerStateChange}
            onMicDenied={onMicDeniedReleaseLock}
          />
        );
      })}

      <AnimatePresence>
        {totalCount > 0 && (
          <motion.section
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: 0.2 }}
            aria-label="সুপার অ্যাডমিন সাপোর্ট কল সেন্টার"
            className="fixed bottom-4 right-3 sm:right-5 z-[75] w-[calc(100vw-24px)] max-w-[470px] max-h-[min(86vh,760px)] flex flex-col rounded-[24px] border border-[#E9A426]/55 bg-[#06231E] text-[#FAF6F0] shadow-[0_28px_72px_-14px_rgba(0,0,0,0.78)] overflow-hidden"
          >
            {/* TOP CALL-CENTRE HEADER */}
            <div className="shrink-0 bg-gradient-to-r from-[#06231E] via-[#0A2E27] to-[#0E6B5C] px-4 py-3 border-b border-[#E9A426]/30 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    ringingCalls.length > 0
                      ? 'bg-[#E9A426] text-[#06231E]'
                      : 'bg-[#2FBF71]/20 border border-[#2FBF71]/45 text-[#6EE7A8]'
                  }`}
                >
                  {ringingCalls.length > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 rounded-xl bg-[#E9A426] animate-ping opacity-45"
                    />
                  )}
                  <Headphones className="relative h-4 w-4" strokeWidth={2.3} />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold truncate">
                    সুপার অ্যাডমিন কল সেন্টার
                  </p>
                  <p className="text-[11px] text-[#B9CFC9] truncate tabular-nums">
                    {answeredCalls.length > 0 && (
                      <span className="text-[#6EE7A8] font-bold">
                        {toBanglaNumber(answeredCalls.length)}টি চলমান
                      </span>
                    )}
                    {answeredCalls.length > 0 && ringingCalls.length > 0 && ' · '}
                    {ringingCalls.length > 0 && (
                      <span className="text-[#E9A426] font-bold">
                        {toBanglaNumber(ringingCalls.length)}টি রিং হচ্ছে
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {ringingCalls.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      gestureUnlockedRef.current = true;
                      setRingMuted((m) => !m);
                    }}
                    aria-label={ringMuted ? 'রিংটোন চালু করুন' : 'রিংটোন মিউট করুন'}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#FAF6F0]/20 bg-[#0A2E27]/85 hover:border-[#E9A426] cursor-pointer"
                  >
                    {ringMuted ? (
                      <VolumeX className="h-4 w-4 text-[#E4572E]" />
                    ) : (
                      <Volume2 className="h-4 w-4 text-[#E9A426]" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMinimized((m) => !m)}
                  aria-label={minimized ? 'বড় করুন' : 'ছোট করুন'}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#FAF6F0]/20 bg-[#0A2E27]/85 hover:border-[#E9A426] cursor-pointer"
                >
                  {minimized ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* BODY */}
            {!minimized && (
              <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5">
                {ringingCalls.length > 0 && !ringMuted && audioBlocked && (
                  <button
                    type="button"
                    onClick={() => {
                      gestureUnlockedRef.current = true;
                      setRingMuted(false);
                      setAudioBlocked(false);
                      void playSingleRingChime();
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#E9A426]/45 bg-[#E9A426]/16 px-3 py-2 text-xs font-bold text-[#FFE094] cursor-pointer"
                  >
                    <BellOff className="h-3.5 w-3.5" />
                    <span>অডিও ব্লক করা আছে — রিংটোন শুনতে ট্যাপ করুন</span>
                  </button>
                )}

                {/* SECTION A: ANSWERED CALLS (MULTI-CALL WITH HOLD / SWITCH) */}
                {answeredCalls.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#6EE7A8] px-0.5">
                      <span>চলমান কল ({toBanglaNumber(answeredCalls.length)})</span>
                      {answeredCalls.length > 1 && (
                        <span className="text-[#B9CFC9] font-medium">
                          কল কাটবে না — সহজেই হোল্ড/সুইচ করুন
                        </span>
                      )}
                    </div>

                    {answeredCalls.map((call) => {
                      const key = getCallKey(call);
                      const isActive = activeCallKey === key;
                      const isHeld = !isActive;
                      const isMuted = Boolean(mutedKeys[key]);
                      const voiceState = peerStates[key];
                      const answeredMs = getTimestampMs(call.answeredAt) || nowMs;
                      const elapsedSec = Math.max(0, Math.floor((nowMs - answeredMs) / 1000));
                      const profile = resolveMerchantProfile(call);
                      const transcriptOpen = Boolean(expandedTranscripts[key]);
                      const isEnding = endingKey === key;

                      return (
                        <div
                          key={key}
                          className={`rounded-2xl border p-3.5 space-y-2.5 transition-all ${
                            isActive
                              ? 'border-[#2FBF71]/60 bg-[#0A2E27] shadow-[0_14px_34px_-12px_rgba(47,191,113,0.35)]'
                              : 'border-[#E9A426]/40 bg-[#0A2E27]/65'
                          }`}
                        >
                          {/* Top row: status + timer */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
                                  isHeld
                                    ? 'bg-[#E9A426]/20 text-[#FFE094] border border-[#E9A426]/40'
                                    : voiceState === 'failed'
                                      ? 'bg-[#E4572E]/20 text-[#FF9D82] border border-[#E4572E]/40'
                                      : 'bg-[#2FBF71]/20 text-[#6EE7A8] border border-[#2FBF71]/40'
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    isHeld
                                      ? 'bg-[#E9A426]'
                                      : voiceState === 'failed'
                                        ? 'bg-[#E4572E]'
                                        : 'bg-[#2FBF71] animate-pulse'
                                  }`}
                                />
                                {getVoiceLabel(voiceState, isHeld, isMuted)}
                              </span>
                              <span className="rounded-md bg-[#0E6B5C]/45 text-[#B9F2DC] px-2 py-0.5 text-[10px] font-bold">
                                {profile.isSupport ? 'মার্চেন্ট সাপোর্ট' : 'ডেমো কল'}
                              </span>
                            </div>
                            <span className="shrink-0 text-xs font-bold tabular-nums text-[#FAF6F0]">
                              {toBanglaNumber(formatDurationDigits(elapsedSec))}
                            </span>
                          </div>

                          {/* Caller identity */}
                          <div>
                            <p className="text-sm font-bold text-[#FAF6F0] leading-snug">
                              {profile.businessName}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#B9CFC9]">
                              {profile.ownerName && (
                                <span className="inline-flex items-center gap-1">
                                  <User className="h-3 w-3 text-[#E9A426]" />
                                  {profile.ownerName}
                                </span>
                              )}
                              {profile.phone && (
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <Phone className="h-3 w-3 text-[#E9A426]" />
                                  {profile.phone}
                                </span>
                              )}
                              {profile.email && (
                                <span className="inline-flex items-center gap-1 truncate max-w-[200px]">
                                  <Mail className="h-3 w-3 text-[#E9A426]" />
                                  {profile.email}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Merchant Account Grid (shown when active) */}
                          {isActive && profile.isSupport && (
                            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#06231E]/80 border border-[#FAF6F0]/10 p-2.5 text-[11px]">
                              {profile.planLabel && (
                                <div className="flex items-center gap-1.5 text-[#D3E3DE]">
                                  <Sparkles className="h-3 w-3 text-[#E9A426] shrink-0" />
                                  <span className="truncate">প্যাকেজ: {profile.planLabel}</span>
                                </div>
                              )}
                              {profile.minutesBalance !== null && (
                                <div className="flex items-center gap-1.5 text-[#D3E3DE] tabular-nums">
                                  <Wallet className="h-3 w-3 text-[#6EE7A8] shrink-0" />
                                  <span>ব্যালান্স: {formatBnNumber(profile.minutesBalance)} মিনিট</span>
                                </div>
                              )}
                              {profile.widgetStatus && (
                                <div className="col-span-2 flex items-center gap-1.5 text-[#D3E3DE]">
                                  <Globe className="h-3 w-3 text-[#7CEAD0] shrink-0" />
                                  <span className="truncate">উইজেট: {profile.widgetStatus}</span>
                                </div>
                              )}
                              {profile.recentCallsSummary && (
                                <div className="col-span-2 text-[#B9CFC9] leading-snug">
                                  সাম্প্রতিক কল: {profile.recentCallsSummary}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Summary + Transcript Toggle */}
                          {isActive && (
                            <div className="rounded-xl bg-[#06231E]/65 border border-[#E9A426]/20 p-2.5 text-xs space-y-1">
                              <p className="text-[#FAF6F0] leading-relaxed">{call.summary}</p>
                              {call.reason && (
                                <p className="text-[11px] text-[#B9CFC9]">কারণ: {call.reason}</p>
                              )}
                              {profile.transcriptSoFar && (
                                <div className="pt-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedTranscripts((prev) => ({
                                        ...prev,
                                        [key]: !prev[key],
                                      }))
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#E9A426] hover:underline cursor-pointer"
                                  >
                                    <FileText className="h-3 w-3" />
                                    <span>
                                      {transcriptOpen
                                        ? 'ট্রান্সক্রিপ্ট লুকান'
                                        : 'আগের কথোপকথন দেখুন'}
                                    </span>
                                  </button>
                                  {transcriptOpen && (
                                    <pre className="mt-1.5 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#041815] p-2 text-[11px] text-[#D3E3DE] font-sans leading-relaxed border border-[#FAF6F0]/10">
                                      {profile.transcriptSoFar}
                                    </pre>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {voiceState === 'failed' && isActive && (
                            <div className="flex items-center gap-1.5 rounded-lg bg-[#E4572E]/18 border border-[#E4572E]/40 px-2.5 py-1.5 text-[11px] text-[#FFD0C2]">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>অডিও সংযোগে বাধা এসেছে — কল শেষ করে আবার চেষ্টা করুন।</span>
                            </div>
                          )}

                          {/* Call Controls: Mute | Hold / Resume (Switch) | End */}
                          <div className="grid grid-cols-3 gap-2 pt-0.5">
                            <button
                              type="button"
                              disabled={isHeld || isEnding || call.isTest}
                              onClick={() =>
                                setMutedKeys((prev) => ({ ...prev, [key]: !prev[key] }))
                              }
                              className={`inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold transition-all cursor-pointer disabled:opacity-40 ${
                                isMuted
                                  ? 'border-[#E9A426] bg-[#E9A426] text-[#06231E]'
                                  : 'border-[#FAF6F0]/20 bg-[#06231E]/85 text-[#FAF6F0] hover:border-[#E9A426]'
                              }`}
                            >
                              {isMuted ? (
                                <MicOff className="h-3.5 w-3.5" />
                              ) : (
                                <Mic className="h-3.5 w-3.5" />
                              )}
                              <span>{isMuted ? 'মিউট' : 'মাইক'}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isEnding}
                              onClick={() => {
                                if (isHeld) {
                                  setActiveCallKey(key);
                                } else {
                                  // Put this call on hold (switch to another held call if available, else null)
                                  const other = answeredCalls.find((c) => getCallKey(c) !== key);
                                  setActiveCallKey(other ? getCallKey(other) : null);
                                }
                              }}
                              className={`inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold transition-all cursor-pointer ${
                                isHeld
                                  ? 'border-[#2FBF71] bg-[#2FBF71]/20 text-[#6EE7A8] hover:bg-[#2FBF71]/30'
                                  : 'border-[#E9A426]/45 bg-[#E9A426]/14 text-[#FFE094] hover:bg-[#E9A426]/24'
                              }`}
                            >
                              {isHeld ? (
                                <>
                                  <Play className="h-3.5 w-3.5" />
                                  <span>চালু করুন</span>
                                </>
                              ) : (
                                <>
                                  <Pause className="h-3.5 w-3.5" />
                                  <span>হোল্ড</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={isEnding}
                              onClick={() => void onEndCall(call, elapsedSec)}
                              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E4572E] text-[#FAF6F0] py-2 text-xs font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-60"
                            >
                              {isEnding ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <PhoneOff className="h-3.5 w-3.5" />
                              )}
                              <span>শেষ</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* SECTION B: RINGING CALL QUEUE (SIMULTANEOUS MULTI-CALL LIST) */}
                {ringingCalls.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#E9A426] px-0.5">
                      <span>ইনকামিং রিং কিউ ({toBanglaNumber(ringingCalls.length)})</span>
                      <span className="text-[#B9CFC9] font-medium">প্রথম উত্তরদাতা কল পাবেন</span>
                    </div>

                    {ringingCalls.map((call) => {
                      const key = getCallKey(call);
                      const createdMs = getTimestampMs(call.createdAt) || nowMs;
                      const waitingSec = Math.max(0, Math.floor((nowMs - createdMs) / 1000));
                      const remainingSec = Math.max(
                        0,
                        Math.ceil((createdMs + INCOMING_RING_TIMEOUT_MS - nowMs) / 1000),
                      );
                      const profile = resolveMerchantProfile(call);
                      const isAnswering = answeringKey === key;
                      const isDeclining = decliningKey === key;
                      const transcriptOpen = Boolean(expandedTranscripts[key]);

                      return (
                        <div
                          key={key}
                          className="rounded-2xl border border-[#E9A426]/55 bg-[#0A2E27] p-3.5 space-y-2.5 shadow-[0_14px_34px_-14px_rgba(233,164,38,0.35)]"
                        >
                          {/* Badge + Live Waiting Timer */}
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#E9A426]/20 border border-[#E9A426]/45 px-2 py-0.5 text-[10px] font-extrabold text-[#FFE094]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#E9A426] animate-ping" />
                              {profile.isSupport
                                ? 'মার্চেন্ট সাপোর্ট কল'
                                : 'পাবলিক ডেমো কল'}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B9CFC9] tabular-nums">
                              <Clock className="h-3 w-3 text-[#E9A426]" />
                              অপেক্ষা {toBanglaNumber(formatDurationDigits(waitingSec))} · বাকি{' '}
                              {toBanglaNumber(remainingSec)} সে.
                            </span>
                          </div>

                          {/* Merchant / Caller Full Identity */}
                          <div className="space-y-1">
                            <p className="inline-flex items-center gap-1.5 text-sm font-bold text-[#FAF6F0]">
                              <Building2 className="h-3.5 w-3.5 text-[#E9A426] shrink-0" />
                              <span>{profile.businessName}</span>
                            </p>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#D3E3DE]">
                              {profile.ownerName && (
                                <span className="inline-flex items-center gap-1">
                                  <User className="h-3 w-3 text-[#E9A426]" />
                                  {profile.ownerName}
                                </span>
                              )}
                              {profile.phone && (
                                <span className="inline-flex items-center gap-1 tabular-nums">
                                  <Phone className="h-3 w-3 text-[#E9A426]" />
                                  {profile.phone}
                                </span>
                              )}
                              {profile.email && (
                                <span className="inline-flex items-center gap-1 truncate max-w-[220px]">
                                  <Mail className="h-3 w-3 text-[#E9A426]" />
                                  {profile.email}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Full Merchant Account Details Grid */}
                          {profile.isSupport && (
                            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#06231E]/85 border border-[#FAF6F0]/12 p-2.5 text-[11px]">
                              <div className="flex items-center gap-1.5 text-[#D3E3DE]">
                                <Sparkles className="h-3 w-3 text-[#E9A426] shrink-0" />
                                <span className="truncate">
                                  প্যাকেজ: {profile.planLabel || '—'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 text-[#D3E3DE] tabular-nums">
                                <Wallet className="h-3 w-3 text-[#6EE7A8] shrink-0" />
                                <span>
                                  ব্যালান্স:{' '}
                                  {profile.minutesBalance !== null
                                    ? `${formatBnNumber(profile.minutesBalance)} মিনিট`
                                    : '—'}
                                </span>
                              </div>
                              <div className="col-span-2 flex items-center gap-1.5 text-[#D3E3DE]">
                                <Globe className="h-3 w-3 text-[#7CEAD0] shrink-0" />
                                <span className="truncate">
                                  উইজেট: {profile.widgetStatus || '—'}
                                </span>
                              </div>
                              {profile.recentCallsSummary && (
                                <div className="col-span-2 text-[#B9CFC9] leading-snug">
                                  সাম্প্রতিক কল: {profile.recentCallsSummary}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Question / AI Summary + Expandable Transcript */}
                          <div className="rounded-xl bg-[#06231E]/70 border border-[#E9A426]/25 p-2.5 text-xs space-y-1">
                            <p className="text-[10px] font-bold text-[#E9A426]">
                              প্রশ্ন ও AI সারাংশ
                            </p>
                            <p className="text-[#FAF6F0] leading-relaxed">{call.summary}</p>
                            {call.reason && (
                              <p className="text-[11px] text-[#B9CFC9]">কারণ: {call.reason}</p>
                            )}
                            {profile.transcriptSoFar && (
                              <div className="pt-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedTranscripts((prev) => ({
                                      ...prev,
                                      [key]: !prev[key],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#E9A426] hover:underline cursor-pointer"
                                >
                                  <FileText className="h-3 w-3" />
                                  <span>
                                    {transcriptOpen
                                      ? 'ট্রান্সক্রিপ্ট লুকান'
                                      : 'এখন পর্যন্ত কথোপকথন দেখুন'}
                                  </span>
                                </button>
                                {transcriptOpen && (
                                  <pre className="mt-1.5 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[#041815] p-2 text-[11px] text-[#D3E3DE] font-sans leading-relaxed border border-[#FAF6F0]/10">
                                    {profile.transcriptSoFar}
                                  </pre>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Per-Call Answer / Ignore Actions */}
                          <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                            <button
                              type="button"
                              disabled={isAnswering || isDeclining}
                              onClick={() => void onIgnore(call)}
                              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#E4572E]/20 border border-[#E4572E]/50 text-[#FFB39E] text-xs font-bold hover:bg-[#E4572E] hover:text-[#FAF6F0] transition-all cursor-pointer disabled:opacity-55"
                            >
                              {isDeclining ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <PhoneOff className="h-3.5 w-3.5" />
                              )}
                              <span>এড়িয়ে যান</span>
                            </button>

                            <button
                              type="button"
                              disabled={isAnswering || isDeclining}
                              onClick={() => {
                                gestureUnlockedRef.current = true;
                                void onAnswer(call);
                              }}
                              className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2FBF71] text-[#06231E] text-xs font-extrabold shadow-[0_10px_24px_-8px_rgba(47,191,113,0.65)] hover:brightness-105 transition-all cursor-pointer disabled:opacity-55"
                            >
                              {isAnswering ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <PhoneCall className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {answeredCalls.length > 0 ? 'হোল্ড করে ধরুন' : 'উত্তর দিন'}
                              </span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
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
