import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  Clock,
  Copy,
  FileText,
  Globe,
  HelpCircle,
  Loader2,
  Pause,
  Phone,
  PhoneCall,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  Volume2,
  X,
} from 'lucide-react';
import { analyzeCall } from '../../lib/callAnalysisUtils';
import {
  formatBanglaDateTimeWithSeparator,
  formatBanglaWeekdayDate,
  formatCallTime,
  formatDurationDigits,
  formatSourceLabel,
  getCallDate,
  getCallOutcomeBadgeMeta,
  isSafeRecordingUrl,
  parseDateValue,
  parseTranscriptLines,
  sanitizeTelHref,
} from '../../lib/callHistoryUtils';
import {
  toBanglaNumber,
  type SupervisorActionType,
  type SupervisorLogRecord,
  type TenantCallRecord,
} from '../../types/xona';

const SUPERVISOR_ACTION_LABELS: Record<SupervisorActionType, string> = {
  listen: 'নীরবে শ্রবণ',
  whisper: 'স্টাফকে ফিসফিস',
  takeover: 'কল টেকওভার',
  end: 'কল সমাপ্ত',
};

interface CallDetailPanelProps {
  call: TenantCallRecord | null;
  hasCallback?: boolean;
  businessName?: string;
  readOnly?: boolean;
  deleting?: boolean;
  canDialInApp?: boolean;
  supervisorLogs?: SupervisorLogRecord[];
  onDialInApp?: (phone: string, customerName?: string | null, orderId?: string | null) => void;
  onClose: () => void;
  onTeachQuestion?: (question: string) => void;
  onDeleteCall?: (call: TenantCallRecord) => Promise<void>;
}

const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 2];

function RecordingPlayer({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setSpeedIdx(0);
  }, [src]);

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      try {
        await el.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
  };

  const handleCycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % PLAYBACK_SPEEDS.length;
    setSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = PLAYBACK_SPEEDS[nextIdx];
    }
  };

  const handleSeek = (val: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = val;
      setCurrentTime(val);
    }
  };

  return (
    <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.06] dark:bg-[#06231E]/70 p-4 space-y-3">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime ?? 0)}
        onLoadedMetadata={() => setDuration(audioRef.current?.duration ?? 0)}
        onEnded={() => setPlaying(false)}
      />

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void togglePlay()}
          aria-label={playing ? 'বিরতি' : 'চালান'}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E9A426] text-[#06231E] shadow-md cursor-pointer"
        >
          {playing ? (
            <Pause className="h-4 w-4" strokeWidth={2.3} />
          ) : (
            <Play className="h-4 w-4 ml-0.5" strokeWidth={2.3} />
          )}
        </button>

        <div className="flex-1 min-w-0 space-y-1">
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.1}
            value={Math.min(currentTime, duration || 100)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            aria-label="রেকর্ডিং পজিশন"
            className="w-full accent-[#E9A426] cursor-pointer"
          />
          <div className="flex items-center justify-between text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
            <span>{formatDurationDigits(currentTime)}</span>
            <span>{formatDurationDigits(duration)}</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleCycleSpeed}
          className="rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/20 px-2.5 py-1 text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits cursor-pointer shrink-0"
        >
          {toBanglaNumber(PLAYBACK_SPEEDS[speedIdx])}x
        </button>
      </div>
    </div>
  );
}

export function CallDetailPanel({
  call,
  hasCallback = false,
  businessName,
  readOnly = false,
  deleting = false,
  canDialInApp = false,
  supervisorLogs = [],
  onDialInApp,
  onClose,
  onTeachQuestion,
  onDeleteCall,
}: CallDetailPanelProps) {
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    setCopiedTranscript(false);
    setConfirmDeleteOpen(false);
  }, [call?.id]);

  const turns = useMemo(() => parseTranscriptLines(call?.transcript), [call?.transcript]);

  if (!call) return null;

  const callDate = getCallDate(call);
  const dateLabel = formatBanglaWeekdayDate(callDate);
  const timeLabel = formatCallTime(callDate);
  const durationLabel = formatDurationDigits(call.durationSeconds);
  const minutesUsed = typeof call.minutesUsed === 'number' ? call.minutesUsed : 0;
  const sourceLabel = formatSourceLabel(call.source, call.isTest);
  const customerName = call.customerName?.trim() || 'নাম জানা নেই';
  const customerPhone = call.customerPhone?.trim() || '';
  const telHref = sanitizeTelHref(customerPhone);
  const summaryText = call.summary?.trim() || '';
  const unansweredList = Array.isArray(call.unanswered)
    ? Array.from(
        new Set(
          call.unanswered
            .filter((q): q is string => typeof q === 'string')
            .map((q) => q.trim())
            .filter((q) => q.length > 0),
        ),
      )
    : [];
  const hasRecording = isSafeRecordingUrl(call.recordingUrl, call.tenantId);

  const handleCopyTranscript = async () => {
    if (!call.transcript?.trim()) return;
    try {
      await navigator.clipboard.writeText(call.transcript.trim());
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDeleteCall || readOnly) return;
    await onDeleteCall(call);
    setConfirmDeleteOpen(false);
  };

  const panelBody = (
    <div className="flex flex-col h-full">
      {/* Top Bar */}
      <div className="px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="ফিরে যান"
            className="lg:hidden inline-flex items-center gap-1 text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={2} />
            <span>ফিরে যান</span>
          </button>
          <span className="hidden lg:inline-block font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
            কলের বিস্তারিত
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="বন্ধ করুন"
          className="hidden lg:inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
        >
          <X className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
        {/* Call Metadata Header */}
        <div className="space-y-3">
          {businessName && (
            <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              {businessName}
            </p>
          )}

          <div>
            <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {dateLabel}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
              {timeLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            {(() => {
              const outcomeBadge = getCallOutcomeBadgeMeta(call);
              return (
                <span
                  className={`inline-flex items-center rounded-full px-3 py-1 font-bold ${outcomeBadge.className}`}
                >
                  {outcomeBadge.label}
                </span>
              );
            })()}
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/40 text-[#0E6B5C] dark:text-[#7CEAD0] px-3 py-1">
              <Globe className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>{sourceLabel}</span>
            </span>
            {(call.answeredByName || call.handoffStaffName) && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#2FBF71]/16 text-[#1A7D48] dark:text-[#6EE7A8] px-3 py-1">
                <User className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>ধরেছেন: {call.answeredByName || call.handoffStaffName}</span>
              </span>
            )}
            {(hasCallback || call.callbackCreated || Boolean(call.callbackTicketId)) && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E9A426]/18 text-[#9A650B] dark:text-[#E9A426] px-3 py-1">
                <PhoneCall className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>কলব্যাক টিকেট তৈরি হয়েছে</span>
              </span>
            )}
            {call.staffName && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/40 text-[#0E6B5C] dark:text-[#7CEAD0] px-3 py-1 xona-digits">
                <User className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>
                  {call.staffName}
                  {call.staffExtension ? ` · এক্সটেনশন ${toBanglaNumber(call.staffExtension)}` : ''}
                </span>
              </span>
            )}
            {call.orderId && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#E9A426]/45 bg-[#E9A426]/14 text-[#8F5F09] dark:text-[#FFE5A8] px-3 py-1 font-mono font-bold">
                <span>অর্ডার: #{call.orderId}</span>
              </span>
            )}
            {call.callPurpose && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#E9A426]/35 bg-[#E9A426]/12 text-[#9A650B] dark:text-[#E9A426] px-3 py-1">
                <span>{call.callPurpose}</span>
              </span>
            )}
            {call.campaignName && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#0E6B5C]/25 bg-[#0E6B5C]/10 text-[#0E6B5C] dark:text-[#7CEAD0] px-3 py-1">
                <span>ক্যাম্পেইন: {call.campaignName}</span>
              </span>
            )}
            {call.orderId && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/18 px-3 py-1 font-mono text-[#274640] dark:text-[#FAF6F0]">
                <span>#{call.orderId}</span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#274640] dark:text-[#FAF6F0] px-3 py-1 xona-digits">
              <Clock className="h-3.5 w-3.5 text-[#E9A426]" strokeWidth={1.9} />
              <span>{durationLabel}</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E9A426]/35 bg-[#E9A426]/10 text-[#9A650B] dark:text-[#E9A426] px-3 py-1 xona-digits">
              <span>{toBanglaNumber(minutesUsed)} মিনিট</span>
            </span>
          </div>

          {/* Customer Card */}
          <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0E6B5C]/14 dark:bg-[#0E6B5C]/45 text-[#0E6B5C] dark:text-[#E9A426]">
                <User className="h-4 w-4" strokeWidth={1.9} />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {customerName}
                </p>
                {customerPhone && (
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                    {customerPhone}
                  </p>
                )}
              </div>
            </div>

            {customerPhone && canDialInApp && onDialInApp ? (
              <button
                type="button"
                onClick={() => onDialInApp(customerPhone, call.customerName, call.orderId ?? null)}
                className="xona-btn-primary px-3.5 py-2 text-xs shrink-0 cursor-pointer"
              >
                <Phone className="h-3.5 w-3.5" strokeWidth={2.1} />
                <span>কল করুন</span>
              </button>
            ) : (
              telHref && (
                <a
                  href={telHref}
                  className="xona-btn-primary px-3.5 py-2 text-xs shrink-0"
                >
                  <Phone className="h-3.5 w-3.5" strokeWidth={2.1} />
                  <span>কল করুন</span>
                </a>
              )
            )}
          </div>
        </div>

        {/* সারাংশ Section */}
        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#0E6B5C] dark:text-[#E9A426]">
            <Sparkles className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>সারাংশ</span>
          </h3>
          <div className="rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/[0.08] dark:bg-gradient-to-br dark:from-[#0E6B5C]/30 dark:to-[#06231E]/75 p-4">
            {summaryText ? (
              <p className="text-sm leading-relaxed text-[#06231E] dark:text-[#FAF6F0] whitespace-pre-wrap">
                {summaryText}
              </p>
            ) : (
              <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9]/75 italic">
                সারাংশ তৈরি হয়নি
              </p>
            )}
          </div>
        </section>

        {/* Per-Call AI Analysis: Customer Want, Sentiment, Next Action */}
        {(() => {
          const analysis = analyzeCall(call);
          return (
            <section className="space-y-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[#0E6B5C] dark:text-[#E9A426]">
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>AI কল বিশ্লেষণ</span>
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-3.5 space-y-1">
                  <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                    ক্রেতার চাহিদা
                  </p>
                  <p className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {analysis.customerWant}
                  </p>
                </div>
                <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-3.5 space-y-1">
                  <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                    মনোভাব (সেন্টিমেন্ট)
                  </p>
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${analysis.sentimentClass}`}
                  >
                    {analysis.sentimentLabel}
                  </span>
                </div>
                <div className="sm:col-span-2 rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/[0.07] dark:bg-[#0A2E27]/70 p-3.5 space-y-1">
                  <p className="text-[11px] font-semibold text-[#8F5F09] dark:text-[#FFE5A8]">
                    পরবর্তী করণীয়
                  </p>
                  <p className="text-xs sm:text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    {analysis.nextAction}
                  </p>
                </div>
              </div>
            </section>
          );
        })()}

        {/* Recording Section */}
        <section className="space-y-2">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <Volume2 className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>রেকর্ডিং</span>
          </h3>
          {hasRecording ? (
            <RecordingPlayer src={call.recordingUrl!} />
          ) : (
            <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]/80">
              এই কলের রেকর্ডিং নেই, transcript নিচে আছে।
            </p>
          )}
        </section>

        {/* Unanswered Questions of This Call */}
        {unansweredList.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#9A650B] dark:text-[#E9A426] xona-digits">
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>উত্তর না পাওয়া প্রশ্ন ({toBanglaNumber(unansweredList.length)})</span>
            </h3>

            <div className="space-y-2">
              {unansweredList.map((q) => (
                <div
                  key={q}
                  className="rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/[0.06] dark:bg-[#06231E]/60 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <p className="text-sm font-medium text-[#06231E] dark:text-[#FAF6F0] leading-snug">
                    {q}
                  </p>
                  {!readOnly && onTeachQuestion && (
                    <button
                      type="button"
                      onClick={() => onTeachQuestion(q)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#E9A426] text-[#06231E] px-3.5 py-1.5 text-xs font-bold hover:brightness-105 transition-all cursor-pointer shrink-0 self-start sm:self-auto"
                    >
                      <BookOpen className="h-3.5 w-3.5" strokeWidth={2.1} />
                      <span>উত্তর শেখান</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Transcript Chat Bubbles */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <FileText className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>কথোপকথন (Transcript)</span>
            </h3>
            {call.transcript?.trim() && (
              <button
                type="button"
                onClick={() => void handleCopyTranscript()}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 px-3 py-1 text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer"
              >
                {copiedTranscript ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.4} />
                    <span>কপি হয়েছে</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
                    <span>কপি করুন</span>
                  </>
                )}
              </button>
            )}
          </div>

          {turns.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#0E6B5C]/18 dark:border-[#FAF6F0]/12 px-4 py-6 text-center text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]/75">
              এই কলের কোনো transcript সংরক্ষিত নেই।
            </div>
          ) : (
            <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/60 p-3.5 sm:p-4 space-y-3 max-h-[380px] overflow-y-auto">
              {turns.map((turn) => {
                if (turn.speaker === 'customer') {
                  return (
                    <div key={turn.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#0E6B5C] text-[#FAF6F0] px-3.5 py-2.5 text-sm leading-relaxed shadow-sm">
                        <span className="block text-[10px] font-semibold text-[#9CEBD3] mb-0.5">
                          কাস্টমার
                        </span>
                        <p className="whitespace-pre-wrap">{turn.text}</p>
                      </div>
                    </div>
                  );
                }

                if (turn.speaker === 'ai') {
                  return (
                    <div key={turn.id} className="flex items-start gap-2.5">
                      <span
                        aria-hidden="true"
                        className="mt-1 h-7 w-7 shrink-0 rounded-full border border-[#E9A426]/65"
                        style={{
                          background:
                            'radial-gradient(circle at 35% 32%, #FFF3CE 0%, #E9A426 52%, #0E6B5C 100%)',
                          boxShadow: '0 0 12px rgba(233, 164, 38, 0.4)',
                        }}
                      />
                      <div className="max-w-[82%] rounded-2xl rounded-bl-sm border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-white/85 dark:bg-[#0A2E27] text-[#06231E] dark:text-[#FAF6F0] px-3.5 py-2.5 text-sm leading-relaxed">
                        <span className="block text-[10px] font-semibold text-[#0E6B5C] dark:text-[#E9A426] mb-0.5">
                          AI
                        </span>
                        <p className="whitespace-pre-wrap">{turn.text}</p>
                      </div>
                    </div>
                  );
                }

                const isHandoffNote =
                  turn.text.includes('স্টাফের সাথে') || turn.text.includes('কলব্যাক');
                return (
                  <div
                    key={turn.id}
                    className={`rounded-xl border px-3.5 py-2 text-xs whitespace-pre-wrap ${
                      isHandoffNote
                        ? 'border-[#E9A426]/40 bg-[#E9A426]/12 text-[#8F5F09] dark:text-[#F6CB73] font-semibold text-center'
                        : 'border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    {turn.text}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Supervisor Actions Audit Log */}
        {supervisorLogs.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>সুপারভাইজার অ্যাকশন লগ ({toBanglaNumber(supervisorLogs.length)})</span>
            </h3>
            <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
              {supervisorLogs.map((log) => (
                <div key={log.id} className="px-3.5 py-2.5 space-y-0.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                      {SUPERVISOR_ACTION_LABELS[log.action]}
                    </span>
                    <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      {log.actorName} · {formatBanglaDateTimeWithSeparator(parseDateValue(log.createdAt))}
                    </span>
                  </div>
                  {log.note && (
                    <p className="text-[#274640] dark:text-[#FAF6F0] leading-snug">{log.note}</p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Owner-Only Delete Action */}
        {!readOnly && onDeleteCall && (
          <div className="pt-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex items-center gap-2 rounded-full border border-[#E4572E]/35 px-4 py-2 text-xs font-semibold text-[#E4572E] hover:bg-[#E4572E]/10 transition-colors cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
              <span>এই কল মুছে ফেলুন</span>
            </button>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {confirmDeleteOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !deleting && setConfirmDeleteOpen(false)}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-[#06231E]/80 backdrop-blur-sm p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[22px] border border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E4572E]/14 text-[#E4572E]">
                  <AlertTriangle className="h-5 w-5" strokeWidth={2} />
                </div>
                <div>
                  <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    কলটি মুছে ফেলবেন?
                  </h3>
                  <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                    <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                      {dateLabel}, {timeLabel}
                    </span>{' '}
                    -এর কলটি স্থায়ীভাবে মুছে যাবে। মনে রাখবেন, কল মুছে ফেললে ব্যবহৃত মিনিট ফেরত দেওয়া হয় না।
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDeleteOpen(false)}
                  className="xona-btn-secondary px-4 py-2 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-2 text-sm font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-55"
                >
                  {deleting && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                  <span>হ্যাঁ, মুছে ফেলুন</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Right-Side Sliding Panel */}
      <motion.aside
        key={call.id}
        initial={{ opacity: 0, x: 18 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: 18 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="hidden lg:flex lg:flex-col xona-glass sticky top-24 max-h-[calc(100vh-7.5rem)] overflow-hidden"
      >
        {panelBody}
      </motion.aside>

      {/* Mobile Full-Screen Sheet */}
      <motion.div
        initial={{ y: '100%' }}
        animate={{ y: 0 }}
        exit={{ y: '100%' }}
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        className="lg:hidden fixed inset-0 z-50 bg-[#FAF6F0] dark:bg-[#06231E] flex flex-col"
      >
        {panelBody}
      </motion.div>
    </>
  );
}
