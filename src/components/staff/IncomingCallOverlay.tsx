import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  BellOff,
  ChevronDown,
  ChevronUp,
  History,
  Loader2,
  Mic,
  MicOff,
  Package,
  Phone,
  PhoneCall,
  PhoneOff,
  Sparkles,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  type Firestore,
} from 'firebase/firestore';
import { formatDurationDigits, parseDateValue } from '../../lib/callHistoryUtils';
import { db } from '../../lib/firebase';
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
import { formatBdtCompact } from '../../lib/customerCrmUtils';
import { toBanglaNumber, type CustomerRecognitionInfo, type IncomingCallRecord } from '../../types/xona';
import { VoiceOrb } from '../VoiceOrb';

interface IncomingCallOverlayProps {
  tenantId: string;
  firestoreDb?: Firestore;
  badgeLabel?: string;
  ringingCall: IncomingCallRecord | null;
  answeredCall: IncomingCallRecord | null;
  customerRecognition?: CustomerRecognitionInfo | null;
  recordingConsentEnabled?: boolean;
  answering: boolean;
  declining: boolean;
  ending: boolean;
  onAnswer: (call: IncomingCallRecord) => Promise<void>;
  onDecline: (call: IncomingCallRecord) => Promise<void>;
  onEndCall: (call: IncomingCallRecord, durationSeconds: number) => Promise<void>;
  onMicDeniedReleaseLock: (call: IncomingCallRecord) => Promise<void>;
}

interface OverlayPrevOrder {
  id: string;
  orderNumber: string;
  itemsSummary: string;
  amountBdt: number;
  status: string;
  createdAtLabel: string;
}

interface OverlayPrevCall {
  id: string;
  summary: string;
  durationSeconds: number;
  staffLabel: string;
  status: string;
  createdAtLabel: string;
}

function phoneTail10(raw?: string | null): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits.length >= 6 ? digits : '';
}

const ORDER_STATUS_BN: Record<string, string> = {
  new: 'নতুন',
  confirmed: 'কনফার্ম',
  packed: 'প্যাকড',
  shipped: 'কুরিয়ারে',
  delivered: 'ডেলিভার্ড',
  returned: 'রিটার্ন',
  cancelled: 'বাতিল',
};

type StaffVoiceState =
  | 'idle'
  | 'test_mode'
  | 'requesting_mic'
  | 'mic_denied'
  | 'waiting_offer'
  | 'connecting'
  | 'connected'
  | 'failed';

export function IncomingCallOverlay({
  tenantId,
  firestoreDb,
  badgeLabel,
  ringingCall,
  answeredCall,
  customerRecognition = null,
  recordingConsentEnabled = false,
  answering,
  declining,
  ending,
  onAnswer,
  onDecline,
  onEndCall,
  onMicDeniedReleaseLock,
}: IncomingCallOverlayProps) {
  const activeDb = firestoreDb ?? db;
  const [ringMuted, setRingMuted] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [waitingSec, setWaitingSec] = useState(0);
  const [remainingSec, setRemainingSec] = useState(45);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [voiceState, setVoiceState] = useState<StaffVoiceState>('idle');
  const [micReadyForCallId, setMicReadyForCallId] = useState<string | null>(null);
  const [prevHistoryOpen, setPrevHistoryOpen] = useState(true);
  const [prevHistoryLoading, setPrevHistoryLoading] = useState(false);
  const [prevOrders, setPrevOrders] = useState<OverlayPrevOrder[]>([]);
  const [prevCalls, setPrevCalls] = useState<OverlayPrevCall[]>([]);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gestureUnlockedRef = useRef(false);
  const isRingingActiveRef = useRef(false);
  const ringMutedRef = useRef(false);

  // WebRTC refs for active answered call
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const staffStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const answeredCallIdRef = useRef<string | null>(null);
  const appliedOfferForIdRef = useRef<string | null>(null);
  const appliedCustomerIceRef = useRef<Set<string>>(new Set());
  const pendingCustomerIceRef = useRef<RTCIceCandidateInit[]>([]);
  const iceWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const webrtcTimeoutRef = useRef<number | null>(null);
  const micMutedRef = useRef(false);
  const onMicDeniedRef = useRef(onMicDeniedReleaseLock);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  useEffect(() => {
    ringMutedRef.current = ringMuted;
  }, [ringMuted]);

  useEffect(() => {
    isRingingActiveRef.current = Boolean(ringingCall && !answeredCall);
  }, [ringingCall, answeredCall]);

  useEffect(() => {
    onMicDeniedRef.current = onMicDeniedReleaseLock;
  }, [onMicDeniedReleaseLock]);

  // Listen passively for any prior user gesture to unlock AudioContext legally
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
      if (!wasUnlocked && isRingingActiveRef.current && !ringMutedRef.current) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Waiting timer & 45s countdown while ringing
  useEffect(() => {
    if (!ringingCall) {
      setWaitingSec(0);
      setRemainingSec(45);
      return;
    }

    const fallbackStartMs = Date.now();
    const updateTimers = () => {
      const createdMs = getTimestampMs(ringingCall.createdAt) || fallbackStartMs;
      const elapsed = Math.max(0, Math.floor((Date.now() - createdMs) / 1000));
      const left = Math.max(
        0,
        Math.ceil((createdMs + INCOMING_RING_TIMEOUT_MS - Date.now()) / 1000),
      );
      setWaitingSec(elapsed);
      setRemainingSec(left);
    };

    updateTimers();
    const id = window.setInterval(updateTimers, 500);
    return () => window.clearInterval(id);
  }, [ringingCall]);

  // Connected call live timer
  useEffect(() => {
    if (!answeredCall) {
      setElapsedSec(0);
      return;
    }

    const updateElapsed = () => {
      const answeredMs = getTimestampMs(answeredCall.answeredAt);
      if (answeredMs <= 0) {
        setElapsedSec((prev) => prev + 1);
        return;
      }
      setElapsedSec(Math.max(0, Math.floor((Date.now() - answeredMs) / 1000)));
    };

    updateElapsed();
    const id = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(id);
  }, [answeredCall]);

  const cleanupWebRtc = () => {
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
    if (staffStreamRef.current) {
      for (const track of staffStreamRef.current.getTracks()) {
        track.stop();
      }
      staffStreamRef.current = null;
    }
    if (remoteAudioRef.current) {
      try {
        remoteAudioRef.current.srcObject = null;
      } catch {
        // ignore
      }
    }
    answeredCallIdRef.current = null;
    appliedOfferForIdRef.current = null;
    appliedCustomerIceRef.current = new Set();
    pendingCustomerIceRef.current = [];
    setMicReadyForCallId(null);
    setMicMuted(false);
  };

  // Initialize staff microphone & RTCPeerConnection upon winning call lock
  useEffect(() => {
    if (!answeredCall || !tenantId) {
      cleanupWebRtc();
      setVoiceState('idle');
      return;
    }

    if (answeredCall.isTest) {
      cleanupWebRtc();
      setVoiceState('test_mode');
      return;
    }

    let cancelled = false;
    const callId = answeredCall.id;
    answeredCallIdRef.current = callId;
    appliedOfferForIdRef.current = null;
    appliedCustomerIceRef.current = new Set();
    pendingCustomerIceRef.current = [];
    setMicMuted(false);
    setVoiceState('requesting_mic');

    const setupPeer = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        if (!cancelled) {
          setVoiceState('mic_denied');
          await onMicDeniedRef.current(answeredCall);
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
          setVoiceState('mic_denied');
          await onMicDeniedRef.current(answeredCall);
        }
        return;
      }

      if (cancelled) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }

      staffStreamRef.current = stream;

      if (typeof RTCPeerConnection === 'undefined') {
        setVoiceState('failed');
        return;
      }

      const pc = new RTCPeerConnection(RTC_CONFIGURATION);
      pcRef.current = pc;

      for (const track of stream.getAudioTracks()) {
        track.enabled = !micMutedRef.current;
        pc.addTrack(track, stream);
      }

      let remoteStreamReady = false;

      const checkConnected = () => {
        if (cancelled || answeredCallIdRef.current !== callId) return;
        const iceConnected =
          pc.iceConnectionState === 'connected' ||
          pc.iceConnectionState === 'completed' ||
          pc.connectionState === 'connected';
        if (remoteStreamReady && iceConnected) {
          if (webrtcTimeoutRef.current !== null) {
            window.clearTimeout(webrtcTimeoutRef.current);
            webrtcTimeoutRef.current = null;
          }
          setVoiceState('connected');
        }
      };

      pc.ontrack = (evt) => {
        const remoteStream = evt.streams?.[0] || new MediaStream([evt.track]);
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = remoteStream;
          void remoteAudioRef.current.play().catch(() => undefined);
        }
        remoteStreamReady = true;
        checkConnected();
      };

      pc.onicecandidate = (evt) => {
        if (!evt.candidate || cancelled || answeredCallIdRef.current !== callId) return;
        const candidateJson = JSON.stringify(evt.candidate.toJSON());
        iceWriteQueueRef.current = iceWriteQueueRef.current
          .then(() => appendStaffWebRtcIce(activeDb, tenantId, callId, candidateJson))
          .catch((err) => {
            console.warn('Could not write staff ICE candidate:', err);
          });
      };

      pc.oniceconnectionstatechange = () => {
        checkConnected();
        if (!cancelled && pc.iceConnectionState === 'failed') {
          setVoiceState('failed');
        }
      };

      pc.onconnectionstatechange = () => {
        checkConnected();
        if (!cancelled && pc.connectionState === 'failed') {
          setVoiceState('failed');
        }
      };

      setVoiceState('waiting_offer');
      setMicReadyForCallId(callId);
    };

    void setupPeer();

    return () => {
      cancelled = true;
      cleanupWebRtc();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answeredCall?.id, answeredCall?.isTest, tenantId]);

  // Apply customerOffer and generate SDP staffAnswer once mic & PC are ready
  useEffect(() => {
    if (!answeredCall || answeredCall.isTest || !tenantId) return;
    const callId = answeredCall.id;
    if (micReadyForCallId !== callId || !pcRef.current) return;
    if (!answeredCall.customerOffer || appliedOfferForIdRef.current === callId) return;

    const parsedOffer = safeParseRtcJson<RTCSessionDescriptionInit>(answeredCall.customerOffer);
    if (!parsedOffer || !parsedOffer.sdp) return;

    appliedOfferForIdRef.current = callId;
    setVoiceState('connecting');

    const negotiate = async () => {
      const pc = pcRef.current;
      if (!pc || answeredCallIdRef.current !== callId) return;

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(parsedOffer));

        for (const queued of pendingCustomerIceRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(queued)).catch(() => undefined);
        }
        pendingCustomerIceRef.current = [];

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await writeStaffWebRtcAnswer(activeDb, tenantId, callId, answer);

        if (webrtcTimeoutRef.current === null) {
          webrtcTimeoutRef.current = window.setTimeout(() => {
            setVoiceState((prev) => (prev === 'connected' ? prev : 'failed'));
          }, WEBRTC_CONNECT_TIMEOUT_MS);
        }
      } catch (err) {
        console.warn('Staff WebRTC negotiation error:', err);
        appliedOfferForIdRef.current = null;
        setVoiceState('failed');
      }
    };

    void negotiate();
  }, [answeredCall, micReadyForCallId, tenantId]);

  // Apply incoming customerIce candidates as they trickle in
  useEffect(() => {
    if (!answeredCall || answeredCall.isTest) return;
    const callId = answeredCall.id;
    if (micReadyForCallId !== callId || !pcRef.current) return;
    const candidates = Array.isArray(answeredCall.customerIce) ? answeredCall.customerIce : [];
    if (candidates.length === 0) return;

    const applyCandidates = async () => {
      const pc = pcRef.current;
      if (!pc || answeredCallIdRef.current !== callId) return;
      for (const raw of candidates) {
        const key = typeof raw === 'string' ? raw : JSON.stringify(raw);
        if (!key || appliedCustomerIceRef.current.has(key)) continue;
        appliedCustomerIceRef.current.add(key);

        const parsed = safeParseRtcJson<RTCIceCandidateInit>(raw);
        if (!parsed) continue;

        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(parsed)).catch(() => undefined);
        } else {
          pendingCustomerIceRef.current.push(parsed);
        }
      }
    };

    void applyCandidates();
  }, [answeredCall, micReadyForCallId]);

  const handleToggleStaffMicMute = () => {
    const nextMuted = !micMuted;
    setMicMuted(nextMuted);
    if (staffStreamRef.current) {
      for (const track of staffStreamRef.current.getAudioTracks()) {
        track.enabled = !nextMuted;
      }
    }
  };

  const playSingleRingChime = async () => {
    if (ringMuted || typeof window === 'undefined') return;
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
      const playTone = (freq: number, startOffset: number, dur: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.11, now + startOffset + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + dur + 0.02);
      };

      playTone(523.25, 0, 0.24);
      playTone(659.25, 0.22, 0.32);
    } catch {
      setAudioBlocked(true);
    }
  };

  // Ringtone interval when ringingCall active and unmuted
  useEffect(() => {
    if (!ringingCall || answeredCall || ringMuted) return;

    void playSingleRingChime();
    const id = window.setInterval(() => {
      void playSingleRingChime();
    }, 2200);

    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ringingCall?.id, answeredCall?.id, ringMuted]);

  const handleEnableAudioClick = () => {
    gestureUnlockedRef.current = true;
    setRingMuted(false);
    setAudioBlocked(false);
    void playSingleRingChime();
  };

  const activeCall = answeredCall || ringingCall;

  // Bounded tenant-isolated lookup of caller's previous orders & recent calls
  useEffect(() => {
    const tail = phoneTail10(activeCall?.customerPhone);
    if (!tenantId || !tail || !activeCall) {
      setPrevOrders([]);
      setPrevCalls([]);
      setPrevHistoryLoading(false);
      return;
    }

    let cancelled = false;
    setPrevHistoryLoading(true);
    setPrevHistoryOpen(true);

    const fmtDate = (val: unknown): string => {
      const d = parseDateValue(val as Parameters<typeof parseDateValue>[0]);
      if (!d) return '';
      return d.toLocaleDateString('bn-BD', { day: 'numeric', month: 'short' });
    };

    void (async () => {
      try {
        const [ordersSnap, callsSnap] = await Promise.all([
          getDocs(
            query(
              collection(activeDb, 'tenants', tenantId, 'orders'),
              orderBy('createdAt', 'desc'),
              limit(40),
            ),
          ).catch(() => null),
          getDocs(
            query(
              collection(activeDb, 'tenants', tenantId, 'calls'),
              orderBy('startedAt', 'desc'),
              limit(40),
            ),
          ).catch(() => null),
        ]);

        if (cancelled) return;

        const matchedOrders: OverlayPrevOrder[] = [];
        if (ordersSnap) {
          for (const d of ordersSnap.docs) {
            const data = d.data() as Record<string, unknown>;
            if (phoneTail10(typeof data.customerPhone === 'string' ? data.customerPhone : '') !== tail) {
              continue;
            }
            matchedOrders.push({
              id: d.id,
              orderNumber:
                typeof data.orderNumber === 'string' && data.orderNumber
                  ? data.orderNumber
                  : d.id.slice(0, 6),
              itemsSummary:
                typeof data.itemsSummary === 'string' ? data.itemsSummary : '',
              amountBdt: typeof data.amountBdt === 'number' ? data.amountBdt : 0,
              status: typeof data.status === 'string' ? data.status : 'new',
              createdAtLabel: fmtDate(data.createdAt),
            });
            if (matchedOrders.length >= 3) break;
          }
        }

        const matchedCalls: OverlayPrevCall[] = [];
        if (callsSnap) {
          for (const d of callsSnap.docs) {
            const data = d.data() as Record<string, unknown>;
            if (phoneTail10(typeof data.customerPhone === 'string' ? data.customerPhone : '') !== tail) {
              continue;
            }
            const staffLabel =
              typeof data.answeredByName === 'string' && data.answeredByName
                ? data.answeredByName
                : typeof data.handoffStaffName === 'string' && data.handoffStaffName
                  ? data.handoffStaffName
                  : typeof data.staffName === 'string' && data.staffName
                    ? data.staffName
                    : 'AI';
            matchedCalls.push({
              id: d.id,
              summary:
                typeof data.summary === 'string' && data.summary.trim()
                  ? data.summary.trim()
                  : typeof data.callPurpose === 'string' && data.callPurpose.trim()
                    ? data.callPurpose.trim()
                    : 'কলের সারাংশ নেই',
              durationSeconds:
                typeof data.durationSeconds === 'number' ? data.durationSeconds : 0,
              staffLabel,
              status: typeof data.status === 'string' ? data.status : 'completed',
              createdAtLabel: fmtDate(data.startedAt ?? data.endedAt),
            });
            if (matchedCalls.length >= 3) break;
          }
        }

        setPrevOrders(matchedOrders);
        setPrevCalls(matchedCalls);
      } finally {
        if (!cancelled) setPrevHistoryLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDb, tenantId, activeCall?.id, activeCall?.customerPhone]);

  const voiceBadgeLabel = (() => {
    switch (voiceState) {
      case 'test_mode':
        return 'টেস্ট রিং সংযুক্ত';
      case 'requesting_mic':
        return 'মাইক্রোফোনের অনুমতি চাওয়া হচ্ছে…';
      case 'mic_denied':
        return 'মাইক্রোফোন অনুমতি মেলেনি — কল ছেড়ে দেওয়া হচ্ছে';
      case 'waiting_offer':
      case 'connecting':
        return 'ভয়েস সংযোগ হচ্ছে…';
      case 'connected':
        return micMuted ? 'সংযুক্ত (মাইক মিউট)' : 'সরাসরি কথা বলছেন';
      case 'failed':
        return 'ভয়েস সংযোগ হয়নি — নেটওয়ার্ক বাধা';
      default:
        return 'কল সংযুক্ত';
    }
  })();

  return (
    <>
      {/* Hidden WebRTC remote customer audio playback */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      <AnimatePresence>
        {activeCall && (
          <motion.div
            key={answeredCall ? `connected_${answeredCall.id}` : `ringing_${activeCall.id}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.22 }}
            role="dialog"
            aria-modal="true"
            aria-label={answeredCall ? 'সংযুক্ত কল' : 'ইনকামিং কল'}
            className="fixed inset-0 z-[70] bg-[#06231E] text-[#FAF6F0] flex flex-col justify-between overflow-y-auto px-4 py-5 sm:px-8 sm:py-7"
          >
            {/* Ambient Theatrical Backdrop */}
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-0"
              style={{
                background: answeredCall
                  ? voiceState === 'failed' || voiceState === 'mic_denied'
                    ? 'radial-gradient(ellipse 70% 55% at 50% 25%, rgba(228, 87, 46, 0.22) 0%, rgba(6, 35, 30, 0.98) 72%)'
                    : 'radial-gradient(ellipse 70% 55% at 50% 25%, rgba(47, 191, 113, 0.24) 0%, rgba(6, 35, 30, 0.98) 72%)'
                  : 'radial-gradient(ellipse 70% 55% at 50% 25%, rgba(233, 164, 38, 0.26) 0%, rgba(14, 107, 92, 0.35) 38%, rgba(6, 35, 30, 0.98) 76%)',
              }}
            />

            {/* TOP BAR */}
            <div className="relative z-10 max-w-2xl w-full mx-auto flex items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-bold ${
                    answeredCall
                      ? voiceState === 'failed' || voiceState === 'mic_denied'
                        ? 'bg-[#E4572E]/20 text-[#FF9D82] border border-[#E4572E]/45'
                        : 'bg-[#2FBF71]/20 text-[#6EE7A8] border border-[#2FBF71]/40'
                      : 'bg-[#E9A426]/20 text-[#E9A426] border border-[#E9A426]/45'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      answeredCall
                        ? voiceState === 'failed' || voiceState === 'mic_denied'
                          ? 'bg-[#E4572E]'
                          : 'bg-[#2FBF71] animate-pulse'
                        : 'bg-[#E9A426] animate-ping'
                    }`}
                  />
                  <span>{answeredCall ? voiceBadgeLabel : 'ইনকামিং কল'}</span>
                </span>

                {badgeLabel && (
                  <span className="rounded-full bg-[#0E6B5C]/45 border border-[#7CE8AB]/35 text-[#7CE8AB] px-3 py-1 text-xs font-bold">
                    {badgeLabel}
                  </span>
                )}

                {activeCall.isTest && (
                  <span className="rounded-full bg-[#E9A426] text-[#06231E] px-3 py-1 text-xs font-extrabold">
                    টেস্ট
                  </span>
                )}

                {recordingConsentEnabled && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E9A426]/45 bg-[#E9A426]/16 text-[#FFE5A8] px-3 py-1 text-[11px] font-bold">
                    <span className="h-2 w-2 rounded-full bg-[#E4572E] animate-pulse" />
                    <span>এই কলটি রেকর্ডিং হচ্ছে</span>
                  </span>
                )}
              </div>

              {answeredCall ? (
                <span className="rounded-full border border-[#FAF6F0]/18 bg-[#0A2E27]/85 px-4 py-1.5 text-sm font-bold tabular-nums text-[#FAF6F0]">
                  {formatDurationDigits(elapsedSec)}
                </span>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#B9CFC9] tabular-nums">
                    অপেক্ষা {toBanglaNumber(formatDurationDigits(waitingSec))} · বাকি {toBanglaNumber(remainingSec)} সে.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      gestureUnlockedRef.current = true;
                      setRingMuted((m) => !m);
                    }}
                    aria-label={ringMuted ? 'রিংটোন চালু করুন' : 'রিংটোন মিউট করুন'}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#FAF6F0]/20 bg-[#0A2E27]/85 text-[#FAF6F0] hover:border-[#E9A426] cursor-pointer"
                  >
                    {ringMuted ? (
                      <VolumeX className="h-4 w-4 text-[#E4572E]" strokeWidth={2} />
                    ) : (
                      <Volume2 className="h-4 w-4 text-[#E9A426]" strokeWidth={2} />
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* PINNED AI SUMMARY + CUSTOMER IDENTITY STAGE */}
            <div className="relative z-10 max-w-xl w-full mx-auto my-auto py-5 flex flex-col items-center text-center space-y-4">
              {!answeredCall && !ringMuted && audioBlocked && (
                <button
                  type="button"
                  onClick={handleEnableAudioClick}
                  className="inline-flex items-center gap-2 rounded-full border border-[#E9A426]/45 bg-[#E9A426]/14 px-4 py-1.5 text-xs font-semibold text-[#FFE094] cursor-pointer"
                >
                  <BellOff className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>অডিও ব্লক করা আছে — রিংটোন শুনতে ট্যাপ করুন</span>
                </button>
              )}

              {/* Pinned Summary at top when answered */}
              {answeredCall && (
                <div className="w-full rounded-[22px] border border-[#E9A426]/40 bg-[#0A2E27]/90 backdrop-blur-xl p-4 sm:p-5 text-left space-y-1.5 shadow-[0_24px_48px_-16px_rgba(0,0,0,0.65)]">
                  <div className="flex items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E9A426]">
                      <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>পিন করা AI সারাংশ</span>
                    </p>
                    {activeCall.orderId && (
                      <span className="text-[11px] font-bold text-[#B9CFC9] tabular-nums">
                        Order: #{activeCall.orderId}
                      </span>
                    )}
                  </div>
                  <p className="text-sm sm:text-base text-[#FAF6F0] leading-relaxed">
                    {activeCall.summary}
                  </p>
                  {activeCall.reason && (
                    <p className="text-xs text-[#B9CFC9]">কারণ: {activeCall.reason}</p>
                  )}
                </div>
              )}

              {/* Private Supervisor Whisper Banner (visible ONLY to staff; customer never hears it) */}
              {answeredCall && activeCall.supervisorWhisper && (
                <div
                  role="status"
                  className="w-full rounded-2xl border border-[#E9A426] bg-[#E9A426]/18 backdrop-blur-xl px-4 py-3 text-left space-y-1 shadow-lg"
                >
                  <p className="text-[11px] font-extrabold text-[#FFE094]">
                    সুপারভাইজারের গোপন বার্তা ({activeCall.supervisorWhisperBy || 'মালিক'}) · কাস্টমার শুনবে না
                  </p>
                  <p className="text-sm font-semibold text-[#FAF6F0] leading-snug">
                    {activeCall.supervisorWhisper}
                  </p>
                </div>
              )}

              <div className="relative flex items-center justify-center">
                {!answeredCall && (
                  <span
                    aria-hidden="true"
                    className="absolute h-44 w-44 sm:h-52 sm:w-52 rounded-full border border-[#E9A426]/30 animate-ping"
                  />
                )}
                <VoiceOrb
                  size="stage"
                  mode="active"
                  showWaveform={!answeredCall || voiceState === 'connected'}
                />
              </div>

              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B9CFC9]">
                  <User className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={1.9} />
                  <span>{activeCall.isTest ? 'টেস্ট রিং সিস্টেম' : activeCall.source}</span>
                </div>
                <h1 className="font-serif-bn text-3xl sm:text-4xl font-bold text-[#FAF6F0]">
                  {customerRecognition?.name?.trim() || activeCall.customerName}
                </h1>
                {activeCall.customerPhone && (
                  <p className="inline-flex items-center gap-1.5 text-sm sm:text-base font-medium text-[#B9CFC9] tabular-nums">
                    <Phone className="h-4 w-4 text-[#E9A426]" strokeWidth={1.9} />
                    <span>{activeCall.customerPhone}</span>
                    {customerRecognition?.operator ? (
                      <span>· {customerRecognition.operator}</span>
                    ) : null}
                  </p>
                )}
              </div>

              {/* REPEAT-CALLER RECOGNITION (shown BEFORE answering as well as during call) */}
              {customerRecognition && (
                <div className="w-full rounded-[22px] border border-[#2FBF71]/40 bg-[#0A2E27]/92 backdrop-blur-xl px-4 py-3.5 text-left space-y-1.5 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.6)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-extrabold text-[#6EE7A8]">
                      পরিচিত কাস্টমার ({toBanglaNumber(customerRecognition.totalCalls)} বার কল করেছেন)
                    </span>
                    <span className="font-bold text-[#E9A426] tabular-nums">
                      {toBanglaNumber(customerRecognition.confirmedOrders)} অর্ডার কনফার্ম
                      {customerRecognition.totalValueBdt > 0
                        ? ` · ${formatBdtCompact(customerRecognition.totalValueBdt)}`
                        : ''}
                    </span>
                  </div>
                  {customerRecognition.lastCallSummary && (
                    <p className="text-xs text-[#D3E3DE] leading-relaxed line-clamp-2">
                      শেষ কলের সারাংশ: {customerRecognition.lastCallSummary}
                    </p>
                  )}
                  {(customerRecognition.tags.length > 0 || customerRecognition.doNotCall) && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                      {customerRecognition.doNotCall && (
                        <span className="text-[#FF9E82]">সতর্কতা: কল করবেন না তালিকায় আছেন</span>
                      )}
                      {customerRecognition.tags.length > 0 && (
                        <span className="text-[#7CEAD0]">
                          {customerRecognition.tags.map((t) => `#${t}`).join('  ')}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* PREVIOUS ORDERS & CALL HISTORY (bounded, tenant-isolated) */}
              {activeCall.customerPhone && (prevHistoryLoading || prevOrders.length > 0 || prevCalls.length > 0) && (
                <div className="w-full rounded-[22px] border border-[#FAF6F0]/18 bg-[#0A2E27]/88 backdrop-blur-xl px-4 py-3 text-left space-y-2.5 shadow-[0_18px_40px_-14px_rgba(0,0,0,0.55)]">
                  <button
                    type="button"
                    onClick={() => setPrevHistoryOpen((v) => !v)}
                    className="w-full flex items-center justify-between gap-2 text-xs font-bold text-[#FFE5A8] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <History className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={2} />
                      <span>
                        পূর্বের অর্ডার ({toBanglaNumber(prevOrders.length)}) ও কল ({toBanglaNumber(prevCalls.length)})
                      </span>
                    </span>
                    {prevHistoryLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#B9CFC9]" />
                    ) : prevHistoryOpen ? (
                      <ChevronUp className="h-4 w-4 text-[#B9CFC9]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[#B9CFC9]" />
                    )}
                  </button>

                  {prevHistoryOpen && !prevHistoryLoading && (
                    <div className="space-y-2.5 max-h-44 overflow-y-auto pr-0.5">
                      {prevOrders.length > 0 && (
                        <div className="space-y-1.5">
                          {prevOrders.map((ord) => (
                            <div
                              key={ord.id}
                              className="flex items-center justify-between gap-2 rounded-xl border border-[#FAF6F0]/10 bg-[#06231E]/65 px-3 py-2 text-[11px]"
                            >
                              <div className="min-w-0 flex items-center gap-1.5">
                                <Package className="h-3.5 w-3.5 text-[#E9A426] shrink-0" />
                                <span className="font-mono font-bold text-[#FAF6F0] shrink-0">
                                  #{ord.orderNumber}
                                </span>
                                <span className="text-[#B9CFC9] truncate">
                                  {ord.itemsSummary || 'অর্ডার'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                                <span className="font-bold text-[#6EE7A8]">
                                  {ORDER_STATUS_BN[ord.status] || ord.status}
                                </span>
                                <span className="text-[#FAF6F0] font-semibold">
                                  ৳{toBanglaNumber(ord.amountBdt)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {prevCalls.length > 0 && (
                        <div className="space-y-1.5">
                          {prevCalls.map((pc) => (
                            <div
                              key={pc.id}
                              className="flex items-start justify-between gap-2 rounded-xl border border-[#FAF6F0]/10 bg-[#06231E]/55 px-3 py-1.5 text-[11px]"
                            >
                              <div className="min-w-0">
                                <span className="font-bold text-[#7CEAD0] mr-1.5">
                                  {pc.staffLabel}
                                </span>
                                <span className="text-[#D3E3DE] line-clamp-1">
                                  {pc.summary}
                                </span>
                              </div>
                              <span className="text-[#B9CFC9] shrink-0 tabular-nums">
                                {pc.createdAtLabel ? `${pc.createdAtLabel} · ` : ''}
                                {toBanglaNumber(formatDurationDigits(pc.durationSeconds))}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* AI SUMMARY BEFORE ANSWERING */}
              {!answeredCall && (
                <div className="w-full rounded-[22px] border border-[#E9A426]/35 bg-[#0A2E27]/88 backdrop-blur-xl p-4 sm:p-5 text-left space-y-2 shadow-[0_24px_48px_-16px_rgba(0,0,0,0.65)]">
                  <div className="flex items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E9A426]">
                      <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>কাস্টমার যা জানতে চাইছেন (AI সারাংশ)</span>
                    </p>
                    {activeCall.orderId && (
                      <span className="text-[11px] font-bold text-[#B9CFC9] tabular-nums">
                        Order: #{activeCall.orderId}
                      </span>
                    )}
                  </div>
                  <p className="text-sm sm:text-base text-[#FAF6F0] leading-relaxed">
                    {activeCall.summary}
                  </p>
                  {activeCall.reason && (
                    <p className="text-xs text-[#B9CFC9]">কারণ: {activeCall.reason}</p>
                  )}
                </div>
              )}

              {/* Honest Live Voice Status Banner when answered */}
              {answeredCall && (
                <div
                  className={`w-full rounded-2xl border px-4 py-3 text-xs sm:text-sm leading-relaxed ${
                    voiceState === 'failed' || voiceState === 'mic_denied'
                      ? 'border-[#E4572E]/45 bg-[#E4572E]/14 text-[#FFD0C2]'
                      : voiceState === 'connected'
                        ? 'border-[#2FBF71]/40 bg-[#2FBF71]/12 text-[#A7F3CB]'
                        : 'border-[#FAF6F0]/14 bg-[#0A2E27]/72 text-[#B9CFC9]'
                  }`}
                >
                  {voiceState === 'test_mode' ? (
                    'টেস্ট রিং লক যাচাই মোড সক্রিয় — “কল শেষ” চেপে কল মুক্ত করতে পারবেন।'
                  ) : voiceState === 'requesting_mic' ? (
                    'কাস্টমারের সাথে কথা বলতে অনুগ্রহ করে ব্রাউজারে মাইক্রোফোনের অনুমতি দিন।'
                  ) : voiceState === 'mic_denied' ? (
                    'মাইক্রোফোন অনুমতি না পাওয়ায় কলটি রিং গ্রুপের অন্য স্টাফের জন্য ছেড়ে দেওয়া হচ্ছে।'
                  ) : voiceState === 'connected' ? (
                    micMuted
                      ? 'আপনার মাইক্রোফোন মিউট করা আছে — কাস্টমারের কথা শুনতে পাচ্ছেন।'
                      : 'WebRTC অডিও সংযুক্ত — কাস্টমার আপনার কথা শুনতে পাচ্ছেন।'
                  ) : voiceState === 'failed' ? (
                    <span className="inline-flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-[#FF9D82]" />
                      <span>ভয়েস সংযোগ স্থাপন করা যায়নি। “কল শেষ” চাপুন।</span>
                    </span>
                  ) : (
                    'কাস্টমারের ব্রাউজারের সাথে সরাসরি WebRTC ভয়েস সংযোগ স্থাপন হচ্ছে…'
                  )}
                </div>
              )}
            </div>

            {/* BOTTOM THUMB-FRIENDLY CONTROLS */}
            <div className="relative z-10 max-w-md w-full mx-auto pt-2 pb-2">
              {answeredCall ? (
                <div className="grid grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    disabled={
                      ending ||
                      answeredCall.isTest ||
                      voiceState === 'requesting_mic' ||
                      voiceState === 'mic_denied'
                    }
                    onClick={handleToggleStaffMicMute}
                    aria-pressed={micMuted}
                    className={`min-h-[58px] inline-flex items-center justify-center gap-2 rounded-full border px-5 py-3.5 text-sm sm:text-base font-bold transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      micMuted
                        ? 'border-[#E9A426] bg-[#E9A426] text-[#06231E] shadow-[0_12px_28px_-8px_rgba(233,164,38,0.65)]'
                        : 'border-[#FAF6F0]/25 bg-[#0A2E27]/85 text-[#FAF6F0] hover:border-[#E9A426]'
                    }`}
                  >
                    {micMuted ? (
                      <MicOff className="h-5 w-5" strokeWidth={2.2} />
                    ) : (
                      <Mic className="h-5 w-5" strokeWidth={2.2} />
                    )}
                    <span>{micMuted ? 'মিউট আছে' : 'মাইক মিউট'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={ending}
                    onClick={() => void onEndCall(answeredCall, elapsedSec)}
                    className="min-h-[58px] inline-flex items-center justify-center gap-2 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-3.5 text-sm sm:text-base font-bold shadow-[0_14px_34px_-8px_rgba(228,87,46,0.7)] hover:brightness-110 transition-all cursor-pointer disabled:opacity-60"
                  >
                    {ending ? (
                      <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.2} />
                    ) : (
                      <PhoneOff className="h-5 w-5" strokeWidth={2.2} />
                    )}
                    <span>{ending ? 'শেষ হচ্ছে…' : 'কল শেষ'}</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5">
                  <button
                    type="button"
                    disabled={answering || declining}
                    onClick={() => ringingCall && void onDecline(ringingCall)}
                    className="min-h-[58px] inline-flex items-center justify-center gap-2 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-3.5 text-base font-bold shadow-[0_14px_30px_-10px_rgba(228,87,46,0.7)] hover:brightness-110 transition-all cursor-pointer disabled:opacity-60"
                  >
                    {declining ? (
                      <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.2} />
                    ) : (
                      <PhoneOff className="h-5 w-5" strokeWidth={2.2} />
                    )}
                    <span>কাটুন</span>
                  </button>

                  <button
                    type="button"
                    disabled={answering || declining}
                    onClick={() => ringingCall && void onAnswer(ringingCall)}
                    className="min-h-[58px] inline-flex items-center justify-center gap-2 rounded-full bg-[#2FBF71] text-[#06231E] px-5 py-3.5 text-base font-extrabold shadow-[0_14px_32px_-8px_rgba(47,191,113,0.75)] hover:brightness-105 transition-all cursor-pointer disabled:opacity-60"
                  >
                    {answering ? (
                      <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.4} />
                    ) : (
                      <PhoneCall className="h-5 w-5" strokeWidth={2.4} />
                    )}
                    <span>ধরুন</span>
                  </button>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
