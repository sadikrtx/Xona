import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  Headphones,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  CallStartError,
  GeminiLiveCallController,
  type AudioLevels,
  type TranscriptEntry,
  type WorkerEndResponse,
  type WorkerSessionSuccess,
} from '../../lib/geminiLiveSession';
import { formatCallDuration, toBanglaNumber } from '../../types/xona';

export interface CallStageProps {
  widgetKey: string;
  workerUrl: string;
  businessName: string;
  botName: string;
  welcomeText?: string;
  mode: 'customer-widget' | 'tenant-test';
  fullScreen?: boolean;
  reserveCloseSpace?: boolean;
  onClose?: () => void;
}

type StagePhase =
  | 'idle'
  | 'requesting_mic'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'ending'
  | 'ended'
  | 'error';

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
  fullScreen = false,
  reserveCloseSpace = false,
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
  const [isMicError, setIsMicError] = useState(false);
  const [endDuration, setEndDuration] = useState(0);
  const [endResult, setEndResult] = useState<WorkerEndResponse | null>(null);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [showHandoffTip, setShowHandoffTip] = useState(false);

  const controllerRef = useRef<GeminiLiveCallController | null>(null);
  const endingRef = useRef(false);
  const phaseRef = useRef<StagePhase>('idle');

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (phase === 'idle') {
      setActiveBusinessName(businessName);
      setActiveBotName(botName);
    }
  }, [businessName, botName, phase]);

  const finishCall = useCallback(async () => {
    if (endingRef.current) return;
    endingRef.current = true;
    setPhase('ending');
    setLevels({ customer: 0, ai: 0 });

    const ctrl = controllerRef.current;
    controllerRef.current = null;

    if (ctrl) {
      const { durationSeconds, response } = await ctrl.end();
      setEndDuration(durationSeconds);
      setEndResult(response);
    } else {
      setEndDuration(elapsedSeconds);
      setEndResult(null);
    }

    setMuted(false);
    setPhase('ended');
    endingRef.current = false;
  }, [elapsedSeconds]);

  // Call timer + auto-end at maxDurationSeconds
  useEffect(() => {
    if (phase !== 'listening' && phase !== 'speaking') return;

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
      controllerRef.current?.sendEndBeaconIfActive();
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      controllerRef.current?.sendEndBeaconIfActive();
    };
  }, []);

  const handleStartCall = async () => {
    if (!workerUrl.trim()) {
      setErrorMessage('সার্ভিস এখনো চালু হয়নি, অ্যাডমিনের সাথে যোগাযোগ করুন।');
      setIsMicError(false);
      setPhase('error');
      return;
    }

    endingRef.current = false;
    setErrorMessage(null);
    setIsMicError(false);
    setTranscript([]);
    setElapsedSeconds(0);
    setMaxDurationSeconds(0);
    setEndDuration(0);
    setEndResult(null);
    setMuted(false);
    setLevels({ customer: 0, ai: 0 });
    setPhase('requesting_mic');

    const ctrl = new GeminiLiveCallController(workerUrl, widgetKey, {
      onStatusChange: (next) => {
        if (!endingRef.current) {
          setPhase(next);
        }
      },
      onConnected: (session: WorkerSessionSuccess) => {
        if (session.businessName) setActiveBusinessName(session.businessName);
        if (session.botName) setActiveBotName(session.botName);
        setMaxDurationSeconds(
          typeof session.maxDurationSeconds === 'number' && session.maxDurationSeconds > 0
            ? session.maxDurationSeconds
            : 0,
        );
      },
      onTranscriptUpdate: (entries) => {
        setTranscript(entries);
      },
      onAudioLevels: (nextLevels) => {
        setLevels(nextLevels);
      },
      onRemoteClose: () => {
        if (phaseRef.current === 'listening' || phaseRef.current === 'speaking') {
          void finishCall();
        }
      },
    });

    controllerRef.current = ctrl;

    try {
      await ctrl.start();
    } catch (err) {
      controllerRef.current = null;
      if (err instanceof CallStartError) {
        setErrorMessage(err.message);
        setIsMicError(err.code === 'MIC_DENIED');
      } else {
        setErrorMessage('কল সংযোগ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
        setIsMicError(false);
      }
      setPhase('error');
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    controllerRef.current?.setMuted(nextMuted);
  };

  const handleResetToIdle = () => {
    setErrorMessage(null);
    setIsMicError(false);
    setTranscript([]);
    setElapsedSeconds(0);
    setEndDuration(0);
    setEndResult(null);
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

  const isActiveCall = phase === 'listening' || phase === 'speaking';
  const isConnecting = phase === 'requesting_mic' || phase === 'connecting';
  const remainingSeconds =
    maxDurationSeconds > 0 ? Math.max(0, maxDurationSeconds - elapsedSeconds) : null;
  const showRemainingHint = isActiveCall && remainingSeconds !== null && remainingSeconds <= 60;

  // Determine who is dominating the live waveform
  const aiSpeakingNow = phase === 'speaking' || levels.ai > 0.06;
  const customerSpeakingNow = !muted && !aiSpeakingNow && levels.customer > 0.05;
  const activeEnergy = aiSpeakingNow
    ? Math.max(0.24, levels.ai)
    : customerSpeakingNow
      ? Math.max(0.22, levels.customer)
      : 0;

  const orbScale = isActiveCall ? 1 + activeEnergy * 0.14 : 1;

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

  return (
    <section
      className={`relative overflow-hidden bg-[#06231E] text-[#FAF6F0] flex flex-col justify-between select-none ${containerHeightClass}`}
    >
      {/* Theatrical Deep Teal + Soft Marigold Stage Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 75% 58% at 50% 38%, rgba(14, 107, 92, 0.52) 0%, rgba(10, 46, 39, 0.88) 48%, #06231E 86%)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[38%] -translate-x-1/2 -translate-y-1/2 h-80 w-80 rounded-full blur-3xl transition-opacity duration-500"
        style={{
          opacity: isActiveCall ? 0.42 + activeEnergy * 0.35 : isConnecting ? 0.32 : 0.2,
          background: aiSpeakingNow
            ? 'radial-gradient(circle, rgba(233, 164, 38, 0.7) 0%, rgba(14, 107, 92, 0.22) 60%, transparent 75%)'
            : customerSpeakingNow
              ? 'radial-gradient(circle, rgba(47, 191, 113, 0.6) 0%, rgba(14, 107, 92, 0.25) 60%, transparent 75%)'
              : 'radial-gradient(circle, rgba(233, 164, 38, 0.48) 0%, rgba(14, 107, 92, 0.24) 60%, transparent 75%)',
        }}
      />

      {/* TOP STAGE HEADER: Business name, Bot name, Timer & Close */}
      <header className="relative z-10 px-5 pt-5 pb-3 sm:px-7 sm:pt-6 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-serif-bn text-lg sm:text-xl font-bold text-[#FAF6F0] truncate">
            {activeBusinessName || 'Xona AI'}
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-[#B9CFC9] truncate">
            {activeBotName || 'AI সহকারী'}
          </p>
        </div>

        <div className={`flex items-center gap-2.5 shrink-0 ${reserveCloseSpace ? 'pr-11' : ''}`}>
          {(isActiveCall || phase === 'ending') && (
            <div className="flex flex-col items-end">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[#FAF6F0]/15 bg-[#0A2E27]/75 px-3 py-1 text-xs font-semibold tabular-nums text-[#FAF6F0]">
                <span className="h-2 w-2 rounded-full bg-[#2FBF71] animate-pulse" />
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
                if (isActiveCall || isConnecting) {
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

      {/* CENTRE STAGE: Glowing Orb, Waveform, Status, or End/Error Scene */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-5 py-4 text-center">
        {phase === 'error' ? (
          /* HONEST ERROR SCENE */
          <div className="max-w-sm w-full space-y-5">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border border-[#E4572E]/45 bg-[#E4572E]/14 text-[#FF9D82] shadow-[0_0_40px_-8px_rgba(228,87,46,0.5)]">
              {isMicError ? (
                <MicOff className="h-9 w-9" strokeWidth={1.7} />
              ) : (
                <AlertCircle className="h-9 w-9" strokeWidth={1.7} />
              )}
            </div>
            <div>
              <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#FAF6F0]">
                {isMicError ? 'মাইক্রোফোন চালু করা প্রয়োজন' : 'কল শুরু করা যায়নি'}
              </h2>
              <p className="mt-2.5 text-sm text-[#B9CFC9] leading-relaxed">
                {errorMessage || 'সংযোগ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।'}
              </p>
            </div>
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
          /* CALL ENDED SCENE */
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

            <div className="rounded-[20px] border border-[#FAF6F0]/12 bg-[#0A2E27]/72 backdrop-blur-md px-5 py-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[#B9CFC9]">কলের সময়কাল</span>
                <span className="font-bold text-[#FAF6F0] tabular-nums">
                  {formatCallDuration(endDuration)}
                </span>
              </div>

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
              <button
                type="button"
                onClick={handleResetToIdle}
                className="xona-btn-primary px-6 py-3 text-sm cursor-pointer"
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
        ) : (
          /* ACTIVE / IDLE / CONNECTING THEATRICAL ORB STAGE */
          <div className="w-full max-w-md flex flex-col items-center">
            {/* Glowing Marigold + Teal Orb */}
            <div className="relative flex h-44 w-44 sm:h-52 sm:w-52 items-center justify-center">
              {/* Animated Pulse Rings */}
              {(isConnecting || isActiveCall) && (
                <>
                  <span
                    aria-hidden="true"
                    className={`absolute inset-2 rounded-full border animate-xona-ring-1 ${
                      customerSpeakingNow
                        ? 'border-[#2FBF71]/55'
                        : 'border-[#E9A426]/50'
                    }`}
                  />
                  <span
                    aria-hidden="true"
                    className={`absolute inset-2 rounded-full border animate-xona-ring-2 ${
                      customerSpeakingNow
                        ? 'border-[#6EE7C8]/40'
                        : 'border-[#0E6B5C]/65'
                    }`}
                  />
                </>
              )}

              {/* Outer Teal Halo */}
              <div
                aria-hidden="true"
                className="absolute inset-4 rounded-full transition-transform duration-150"
                style={{
                  transform: `scale(${orbScale})`,
                  background:
                    'radial-gradient(circle at 42% 38%, rgba(233, 164, 38, 0.35) 0%, rgba(14, 107, 92, 0.65) 55%, rgba(6, 35, 30, 0.15) 100%)',
                  boxShadow: aiSpeakingNow
                    ? '0 0 65px -6px rgba(233, 164, 38, 0.62), inset 0 0 28px rgba(250, 246, 240, 0.18)'
                    : customerSpeakingNow
                      ? '0 0 60px -6px rgba(47, 191, 113, 0.55), inset 0 0 28px rgba(110, 231, 200, 0.2)'
                      : '0 0 50px -10px rgba(233, 164, 38, 0.42), inset 0 0 24px rgba(250, 246, 240, 0.12)',
                }}
              />

              {/* Marigold Glowing Core */}
              <div
                aria-hidden="true"
                className={`relative h-24 w-24 sm:h-28 sm:w-28 rounded-full transition-transform duration-150 ${
                  !isActiveCall ? 'animate-xona-breathe' : ''
                }`}
                style={{
                  transform: isActiveCall ? `scale(${0.96 + activeEnergy * 0.22})` : undefined,
                  background:
                    'radial-gradient(circle at 34% 30%, #FFF3CE 0%, #F4BC4D 32%, #E9A426 62%, #0E6B5C 100%)',
                  boxShadow:
                    '0 0 38px rgba(233, 164, 38, 0.58), inset 0 -10px 24px rgba(6, 35, 30, 0.45)',
                }}
              />
            </div>

            {/* Live Reactive Waveform (Marigold for AI, Mint-Teal for Customer) */}
            <div
              aria-hidden="true"
              className="mt-6 h-12 w-full max-w-[280px] flex items-center justify-center gap-1.5"
            >
              {WAVE_BAR_WEIGHTS.map((weight, idx) => {
                let heightPx = 4;
                if (isActiveCall) {
                  if (activeEnergy > 0.04) {
                    const wavePhase = Math.sin(idx * 0.85 + Date.now() / 160) * 0.22 + 0.78;
                    heightPx = Math.max(6, Math.round(weight * activeEnergy * wavePhase * 46));
                  } else {
                    heightPx = Math.round(5 + weight * 6);
                  }
                } else if (isConnecting) {
                  heightPx = Math.round(6 + weight * 14);
                } else {
                  heightPx = Math.round(4 + weight * 5);
                }

                const barColor = aiSpeakingNow
                  ? 'bg-gradient-to-t from-[#D99117] to-[#F9D67A]'
                  : customerSpeakingNow
                    ? 'bg-gradient-to-t from-[#0E6B5C] to-[#5BE096]'
                    : 'bg-[#FAF6F0]/28';

                return (
                  <span
                    key={idx}
                    className={`w-1 rounded-full transition-all duration-100 ${barColor} ${
                      isConnecting ? 'animate-xona-wave' : ''
                    }`}
                    style={{
                      height: `${heightPx}px`,
                      animationDelay: isConnecting ? `${idx * 55}ms` : undefined,
                    }}
                  />
                );
              })}
            </div>

            {/* Honest Bangla Status Line */}
            <p className="mt-4 text-sm sm:text-base font-semibold tracking-wide text-[#FAF6F0]/92">
              {statusText}
            </p>

            {/* Live Glass Caption Bubbles (Last Customer + Last AI line) */}
            {(lastCustomerLine || lastAiLine) && (
              <div className="mt-5 w-full space-y-2 text-left">
                {lastCustomerLine && (
                  <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-sm border border-[#2FBF71]/30 bg-[#0E6B5C]/40 backdrop-blur-md px-3.5 py-2 text-xs sm:text-sm text-[#FAF6F0]">
                    <span className="block text-[10px] font-semibold text-[#7CE8AB] mb-0.5">
                      আপনি
                    </span>
                    <p className="leading-snug line-clamp-2">{lastCustomerLine}</p>
                  </div>
                )}

                {lastAiLine && (
                  <div className="mr-auto max-w-[88%] rounded-2xl rounded-bl-sm border border-[#E9A426]/30 bg-[#0A2E27]/78 backdrop-blur-md px-3.5 py-2 text-xs sm:text-sm text-[#FAF6F0]">
                    <span className="block text-[10px] font-semibold text-[#E9A426] mb-0.5">
                      {activeBotName || 'AI'}
                    </span>
                    <p className="leading-snug line-clamp-3">{lastAiLine}</p>
                  </div>
                )}
              </div>
            )}

            {transcript.length > 0 && (
              <button
                type="button"
                onClick={() => setTranscriptOpen(true)}
                className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#E9A426] hover:text-[#F6C868] transition-colors cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>পুরো কথোপকথন ({toBanglaNumber(transcript.length)})</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* BOTTOM STAGE CONTROLS */}
      <footer className="relative z-10 px-5 pb-6 pt-3 sm:px-7 sm:pb-8">
        {phase === 'idle' ? (
          <div className="flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={() => void handleStartCall()}
              className="xona-btn-primary px-8 py-4 text-base shadow-[0_14px_40px_-8px_rgba(233,164,38,0.65)] cursor-pointer"
            >
              <Phone className="h-5 w-5" strokeWidth={2.1} />
              <span>কল শুরু করুন</span>
            </button>
          </div>
        ) : isActiveCall || isConnecting || phase === 'ending' ? (
          <div className="flex items-start justify-center gap-6 sm:gap-9">
            {/* Button 1: মিউট */}
            <div className="flex flex-col items-center gap-1.5 w-20">
              <button
                type="button"
                disabled={!isActiveCall}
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

            {/* Button 2: কল শেষ (Red) */}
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

            {/* Button 3: স্টাফের কাছে পাঠান (Disabled with "শীঘ্রই আসছে" tooltip) */}
            <div className="relative flex flex-col items-center gap-1.5 w-20">
              {showHandoffTip && (
                <div
                  role="tooltip"
                  className="absolute -top-10 whitespace-nowrap rounded-full border border-[#E9A426]/45 bg-[#06231E]/95 px-3 py-1 text-[11px] font-semibold text-[#E9A426] shadow-lg"
                >
                  শীঘ্রই আসছে
                </div>
              )}
              <button
                type="button"
                aria-disabled="true"
                title="শীঘ্রই আসছে"
                onMouseEnter={() => setShowHandoffTip(true)}
                onMouseLeave={() => setShowHandoffTip(false)}
                onFocus={() => setShowHandoffTip(true)}
                onBlur={() => setShowHandoffTip(false)}
                onClick={() => {
                  setShowHandoffTip(true);
                  window.setTimeout(() => setShowHandoffTip(false), 2000);
                }}
                className="flex h-14 w-14 sm:h-16 sm:w-16 items-center justify-center rounded-full border border-[#FAF6F0]/14 bg-[#0A2E27]/45 text-[#B9CFC9]/45 cursor-not-allowed"
              >
                <Headphones className="h-6 w-6" strokeWidth={1.8} />
              </button>
              <span className="text-[11px] font-medium text-[#B9CFC9]/55 text-center leading-tight">
                স্টাফের কাছে পাঠান
              </span>
            </div>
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
                  transcript.map((item) => (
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
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
