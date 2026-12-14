import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  Mic,
  PhoneOff,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { doc, getDoc, runTransaction, serverTimestamp, setDoc } from 'firebase/firestore';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { DEMO_TENANT_ID } from '../lib/adminOpsUtils';
import { formatBnNumber } from '../lib/billingUtils';
import {
  buildDemoSalesGreetingInstruction,
  getSellableDemoPlans,
} from '../lib/demoSalesUtils';
import { db } from '../lib/firebase';
import { evaluatePublicDemoAvailability, getDhakaDateKey } from '../lib/launchDefaults';
import { resolveEffectiveDurationCapSeconds } from '../lib/securityUtils';
import { toBanglaNumber, type PublicWidgetRecord } from '../types/xona';
import { CallStage, type DemoSalesStageConfig } from './call/CallStage';
import { VoiceOrb } from './VoiceOrb';

interface DemoCallModalProps {
  open: boolean;
  onClose: () => void;
}

const VALID_KEY_PATTERN = /^[a-zA-Z0-9_-]{5,128}$/;
const VISITOR_ID_STORAGE_KEY = 'xona_demo_visitor_id';
const VISITOR_DAILY_CALLS_KEY = 'xona_demo_daily_calls_v1';
export const DEMO_LAST_SESSION_STORAGE_KEY = 'xona_demo_last_session_id';

function getOrCreateVisitorId(): string {
  try {
    const existing = window.localStorage.getItem(VISITOR_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const nextId = `v_${randomPart.slice(0, 32)}`;
    window.localStorage.setItem(VISITOR_ID_STORAGE_KEY, nextId);
    return nextId;
  } catch {
    return `v_${Date.now()}`;
  }
}

function readVisitorDailyCallCount(todayKey: string): number {
  try {
    const raw = window.localStorage.getItem(VISITOR_DAILY_CALLS_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { dateKey?: string; count?: number };
    if (parsed.dateKey !== todayKey) return 0;
    return Math.max(0, Math.floor(Number(parsed.count || 0)));
  } catch {
    return 0;
  }
}

function incrementVisitorDailyCallCount(todayKey: string): number {
  const next = readVisitorDailyCallCount(todayKey) + 1;
  try {
    window.localStorage.setItem(
      VISITOR_DAILY_CALLS_KEY,
      JSON.stringify({ dateKey: todayKey, count: next }),
    );
  } catch {
    // Ignore storage restriction
  }
  return next;
}

function createDemoSessionId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 12);
  return `demo_${Date.now()}_${rand}`;
}

export function DemoCallModal({ open, onClose }: DemoCallModalProps) {
  const {
    siteName,
    workerUrl,
    launchSettings,
    demoUsage,
    trialMinutes,
    activePlans,
    settingsLoaded,
  } = useSiteSettings();

  const demoWidgetKey = launchSettings.demoWidgetKey.trim();
  const capMinutes = Math.max(1, Math.min(15, launchSettings.demoCapMinutes || 2));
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

  const [loadingWidget, setLoadingWidget] = useState(false);
  const [widgetConfig, setWidgetConfig] = useState<PublicWidgetRecord | null>(null);
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);
  const [privacyChecked, setPrivacyChecked] = useState(false);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [startingSession, setStartingSession] = useState(false);
  const [visitorCallsToday, setVisitorCallsToday] = useState(0);
  const [callFinishedBanner, setCallFinishedBanner] = useState<{
    durationSeconds: number;
    endedByCap: boolean;
  } | null>(null);

  const activeDemoSessionIdRef = useRef<string | null>(null);
  const usageRecordedForSessionRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      setPrivacyChecked(false);
      setConsentConfirmed(false);
      setCallFinishedBanner(null);
      activeDemoSessionIdRef.current = null;
      return;
    }
    setVisitorCallsToday(readVisitorDailyCallCount(todayKey));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, todayKey]);

  useEffect(() => {
    if (!open) return;

    if (!demoAvailability.available || !VALID_KEY_PATTERN.test(demoWidgetKey)) {
      setWidgetConfig(null);
      setLoadingWidget(false);
      setUnavailableReason(demoAvailability.helperTextBn);
      return;
    }

    let cancelled = false;
    setLoadingWidget(true);
    setUnavailableReason(null);

    const loadDemoWidget = async () => {
      try {
        const snap = await getDoc(doc(db, 'publicWidgets', demoWidgetKey));
        if (cancelled) return;
        if (!snap.exists()) {
          setWidgetConfig(null);
          setUnavailableReason(
            'নির্ধারিত ডেমো উইজেটটি বর্তমানে সক্রিয় নেই। খুব শীঘ্রই এটি আবার চালু হবে।',
          );
        } else {
          setWidgetConfig(snap.data() as PublicWidgetRecord);
        }
      } catch {
        if (!cancelled) {
          setWidgetConfig(null);
          setUnavailableReason(
            'ডেমো কল সংযোগ তথ্য লোড করা যায়নি। অনুগ্রহ করে পরে আবার চেষ্টা করুন।',
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingWidget(false);
        }
      }
    };

    void loadDemoWidget();

    return () => {
      cancelled = true;
    };
  }, [open, demoWidgetKey, demoAvailability.available, demoAvailability.helperTextBn]);

  const visitorQuotaExceeded = visitorCallsToday >= maxCallsPerVisitor;

  const handleConfirmConsentAndProceed = useCallback(() => {
    if (!privacyChecked || !widgetConfig || visitorQuotaExceeded) return;
    setStartingSession(true);
    try {
      // Do NOT consume visitor daily quota or create a demo session yet —
      // only count once the call actually connects (onCallConnected).
      activeDemoSessionIdRef.current = null;
      usageRecordedForSessionRef.current = null;
      setCallFinishedBanner(null);
      setConsentConfirmed(true);
    } finally {
      setStartingSession(false);
    }
  }, [privacyChecked, widgetConfig, visitorQuotaExceeded]);

  const handleDemoCallConnected = useCallback(async () => {
    if (!widgetConfig) return;
    const visitorId = getOrCreateVisitorId();
    const sessionId = createDemoSessionId();
    const origin = typeof window !== 'undefined' ? window.location.origin.slice(0, 200) : '';
    const resolvedDemoTenantId =
      widgetConfig.tenantId?.trim() || launchSettings.demoTenantId?.trim() || DEMO_TENANT_ID;

    activeDemoSessionIdRef.current = sessionId;
    usageRecordedForSessionRef.current = null;

    try {
      window.localStorage.setItem(DEMO_LAST_SESSION_STORAGE_KEY, sessionId);
    } catch {
      // Ignore storage error
    }

    // Only count daily demo quota once the call actually connects
    const nextCount = incrementVisitorDailyCallCount(todayKey);
    setVisitorCallsToday(nextCount);

    // Record anonymous connected demo session (zero PII)
    try {
      await setDoc(doc(db, 'demoSessions', sessionId), {
        sessionId,
        visitorId,
        widgetKey: widgetConfig.widgetKey,
        tenantId: resolvedDemoTenantId,
        origin,
        status: 'started',
        durationSeconds: 0,
        minutesUsed: 0,
        endedByCap: false,
        privacyAccepted: true,
        dateKey: todayKey,
        convertedToSignup: false,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Demo session start log skipped:', err);
    }
  }, [widgetConfig, launchSettings.demoTenantId, todayKey]);

  const handleDemoCallEnded = useCallback(
    async (summary: { durationSeconds: number }) => {
      const safeSecs = Math.max(0, Math.min(capMinutes * 60 + 30, Math.round(summary.durationSeconds || 0)));
      const minutesUsed = Math.min(3, Math.max(0.1, Number((safeSecs / 60).toFixed(2))));
      const endedByCap = safeSecs >= capMinutes * 60 - 2;
      setCallFinishedBanner({ durationSeconds: safeSecs, endedByCap });

      const sessionId = activeDemoSessionIdRef.current;
      if (!sessionId || usageRecordedForSessionRef.current === sessionId) return;
      usageRecordedForSessionRef.current = sessionId;

      try {
        await setDoc(
          doc(db, 'demoSessions', sessionId),
          {
            status: endedByCap ? 'capped' : 'completed',
            durationSeconds: safeSecs,
            minutesUsed,
            endedByCap,
            endedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch (err) {
        console.warn('Demo session completion update skipped:', err);
      }

      try {
        const usageRef = doc(db, 'settings', 'demoUsage');
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(usageRef);
          if (!snap.exists()) {
            tx.set(usageRef, {
              totalCalls: 1,
              totalMinutesUsed: minutesUsed,
              todayCalls: 1,
              todayMinutesUsed: minutesUsed,
              todayDateKey: todayKey,
              updatedAt: serverTimestamp(),
            });
            return;
          }
          const prev = snap.data();
          const sameDay = prev.todayDateKey === todayKey;
          const nextTotalCalls = Math.max(0, Number(prev.totalCalls || 0)) + 1;
          const nextTotalMinutes = Number(
            (Math.max(0, Number(prev.totalMinutesUsed || 0)) + minutesUsed).toFixed(2),
          );
          const nextTodayCalls = sameDay ? Math.max(0, Number(prev.todayCalls || 0)) + 1 : 1;
          const nextTodayMinutes = sameDay
            ? Number((Math.max(0, Number(prev.todayMinutesUsed || 0)) + minutesUsed).toFixed(2))
            : minutesUsed;

          tx.update(usageRef, {
            totalCalls: nextTotalCalls,
            totalMinutesUsed: nextTotalMinutes,
            todayCalls: nextTodayCalls,
            todayMinutesUsed: nextTodayMinutes,
            todayDateKey: todayKey,
            updatedAt: serverTimestamp(),
          });
        });
      } catch (err) {
        console.warn('Demo usage counter update skipped:', err);
      }
    },
    [capMinutes, todayKey],
  );

  const demoSalesConfig = useMemo<DemoSalesStageConfig>(() => {
    const sellablePlans = getSellableDemoPlans(activePlans);
    return {
      enabled: true,
      demoTenantId: launchSettings.demoTenantId.trim() || DEMO_TENANT_ID,
      plans: sellablePlans,
      greetingInstruction: buildDemoSalesGreetingInstruction(sellablePlans, siteName),
    };
  }, [activePlans, launchSettings.demoTenantId, siteName]);

  if (!open) return null;

  const canRunRealDemo = Boolean(
    settingsLoaded &&
      demoAvailability.available &&
      VALID_KEY_PATTERN.test(demoWidgetKey) &&
      widgetConfig &&
      !visitorQuotaExceeded,
  );

  const remainingVisitorCalls = Math.max(0, maxCallsPerVisitor - visitorCallsToday);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-call-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/92 p-3 sm:p-5 backdrop-blur-xl overflow-y-auto xona-scroll-clean"
    >
      {canRunRealDemo && widgetConfig ? (
        consentConfirmed ? (
          <div className="relative w-full max-w-md my-auto space-y-3">
            <h2 id="demo-call-title" className="sr-only">
              {siteName} লাইভ ডেমো কল
            </h2>
            <div className="flex items-center justify-between px-1 text-xs text-[#E9A426]">
              <span className="font-semibold xona-digits">
                লাইভ ডেমো কল · সর্বোচ্চ {toBanglaNumber(capMinutes)} মিনিট
              </span>
              <span className="text-[#B9CFC9] xona-digits">
                আজকের বাকি: {formatBnNumber(remainingVisitorCalls)}/{formatBnNumber(maxCallsPerVisitor)}টি
              </span>
            </div>

            <CallStage
              widgetKey={widgetConfig.widgetKey}
              workerUrl={workerUrl}
              businessName={widgetConfig.businessName || `${siteName} ডেমো`}
              botName={widgetConfig.botName || `${siteName} AI`}
              welcomeText={
                widgetConfig.welcomeText ||
                'আসসালামু আলাইকুম — কথা বলতে নিচের বাটনে ট্যাপ করুন'
              }
              mode="customer-widget"
              demoMode
              demoSalesConfig={demoSalesConfig}
              maxCapSeconds={
                resolveEffectiveDurationCapSeconds(
                  widgetConfig.maxCallDurationMinutes,
                  capMinutes * 60,
                ) ?? capMinutes * 60
              }
              rateLimitPerMinute={widgetConfig.widgetRateLimitPerMinute ?? 3}
              fullScreen={false}
              onCallConnected={() => {
                void handleDemoCallConnected();
              }}
              onCallEnded={(summary) => {
                void handleDemoCallEnded(summary);
              }}
              onClose={onClose}
            />

            {callFinishedBanner && (
              <div className="rounded-2xl border border-[#2FBF71]/35 bg-[#0A2E27]/95 p-4 text-center space-y-2.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#7CE8AB]">
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                  <span>
                    {callFinishedBanner.endedByCap
                      ? `${toBanglaNumber(capMinutes)} মিনিটের ডেমো সময়সীমা সম্পন্ন হয়েছে`
                      : 'ডেমো কল সম্পন্ন হয়েছে'}
                  </span>
                </div>
                <p className="text-xs text-[#B9CFC9]">
                  নিজের ব্যবসার তথ্য, পণ্য ও স্টাফ হ্যান্ডঅফ দিয়ে পূর্ণাঙ্গ AI কল সেন্টার চালু করতে এখনই অ্যাকাউন্ট খুলুন।
                </p>
                <Link
                  to="/signup"
                  onClick={onClose}
                  className="xona-btn-primary w-full py-2.5 text-xs"
                >
                  <span className="xona-digits">
                    {trialMinutes > 0
                      ? `ফ্রি অ্যাকাউন্ট খুলুন (${formatBnNumber(trialMinutes)} মিনিট ফ্রি)`
                      : 'ফ্রি অ্যাকাউন্ট খুলুন'}
                  </span>
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </Link>
              </div>
            )}
          </div>
        ) : (
          <div className="relative w-full max-w-md my-auto rounded-[28px] border border-[#FAF6F0]/15 bg-[#0A2E27]/95 p-6 sm:p-7 text-[#FAF6F0] shadow-2xl space-y-5">
            <button
              type="button"
              onClick={onClose}
              aria-label="বন্ধ করুন"
              className="absolute top-4 right-4 inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#FAF6F0]/20 bg-[#06231E]/80 text-[#FAF6F0] hover:border-[#E9A426] hover:text-[#E9A426] cursor-pointer"
            >
              <X className="h-4 w-4" strokeWidth={2} />
            </button>

            <div className="flex items-center gap-3">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0E6B5C]/45 border border-[#E9A426]/30 text-[#E9A426]">
                <Mic className="h-5 w-5" strokeWidth={2} />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#E9A426]">
                  {siteName} পাবলিক লাইভ ভয়েস ডেমো
                </p>
                <h2 id="demo-call-title" className="font-serif-bn text-xl font-bold">
                  কথা বলার আগে জরুরি তথ্য
                </h2>
              </div>
            </div>

            <div className="rounded-2xl border border-[#FAF6F0]/12 bg-[#06231E]/70 p-4 space-y-2.5 text-xs sm:text-sm text-[#D6E6E2]">
              <div className="flex items-start gap-2.5">
                <Clock className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2} />
                <p className="xona-digits">
                  প্রতিটি পাবলিক ডেমো কল সর্বোচ্চ <strong className="text-[#FAF6F0]">{formatBnNumber(capMinutes)} মিনিট</strong> চলবে এবং সময় শেষ হলে স্বয়ংক্রিয়ভাবে বন্ধ হবে। আজ আপনার <strong className="text-[#FAF6F0]">{formatBnNumber(remainingVisitorCalls)}/{formatBnNumber(maxCallsPerVisitor)}টি</strong> ডেমো কল বাকি আছে।
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2} />
                <p>
                  <strong className="text-[#FAF6F0]">গোপনীয়তা নোটিশ:</strong> ডেমোর মান উন্নয়নের জন্য কলের বাংলা ট্রান্সক্রিপ্ট ও সময়কাল সংরক্ষিত হতে পারে। অনুগ্রহ করে ডেমো কলে কোনো গোপন পাসওয়ার্ড, ব্যাংক কার্ড বা ব্যক্তিগত সংবেদনশীল তথ্য বলবেন না।
                </p>
              </div>
              <div className="flex items-start gap-2.5">
                <Sparkles className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2} />
                <p>
                  পাবলিক ডেমোতে জোনা AI আপনাকে Xona-এর ফিচার, প্যাকেজ ও দাম বাংলায় বুঝিয়ে দেবে (সরাসরি স্টাফ হ্যান্ডঅফ নিজের অ্যাকাউন্টে চালু থাকে)।
                </p>
              </div>
            </div>

            <label className="flex items-start gap-3 rounded-xl border border-[#FAF6F0]/15 bg-[#06231E]/50 p-3.5 cursor-pointer">
              <input
                type="checkbox"
                checked={privacyChecked}
                onChange={(e) => setPrivacyChecked(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-[#E9A426] cursor-pointer"
              />
              <span className="text-xs sm:text-sm text-[#FAF6F0] leading-relaxed">
                আমি গোপনীয়তা নোটিশ ও {formatBnNumber(capMinutes)} মিনিটের ডেমো সময়সীমা বুঝেছি এবং ব্রাউজার মাইক্রোফোন ব্যবহারে সম্মত আছি।
              </span>
            </label>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                disabled={!privacyChecked || startingSession}
                onClick={handleConfirmConsentAndProceed}
                className="xona-btn-primary flex-1 py-3 text-sm disabled:opacity-45 cursor-pointer"
              >
                {startingSession ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mic className="h-4 w-4" strokeWidth={2} />
                )}
                <span>সম্মত আছি — ডেমো কল শুরু করুন</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center rounded-full border border-[#FAF6F0]/20 px-5 py-3 text-sm font-semibold text-[#FAF6F0] hover:border-[#E4572E] cursor-pointer"
              >
                বাতিল
              </button>
            </div>
          </div>
        )
      ) : (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 38%, rgba(14, 107, 92, 0.36) 0%, rgba(233, 164, 38, 0.1) 36%, rgba(6, 35, 30, 0.96) 72%)',
            }}
          />

          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="absolute top-5 right-5 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#FAF6F0]/20 bg-[#0A2E27]/80 text-[#FAF6F0] transition-colors hover:border-[#E9A426] hover:text-[#E9A426] cursor-pointer"
          >
            <X className="h-5 w-5" strokeWidth={1.8} />
          </button>

          <div className="relative z-10 flex w-full max-w-lg flex-col items-center text-center px-4">
            <p className="text-sm font-medium tracking-wide text-[#E9A426] mb-8">
              {siteName} AI লাইভ ডেমো
            </p>

            {loadingWidget || !settingsLoaded ? (
              <div className="flex flex-col items-center py-10">
                <Loader2 className="h-10 w-10 animate-spin text-[#E9A426]" strokeWidth={2} />
                <p className="mt-4 text-sm text-[#B9CFC9]">লাইভ ডেমো প্রস্তুত হচ্ছে…</p>
              </div>
            ) : (
              <>
                <VoiceOrb size="modal" mode="active" showWaveform />

                <h2
                  id="demo-call-title"
                  className="mt-8 font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0] text-balance"
                >
                  {visitorQuotaExceeded
                    ? 'আজকের আপনার ডেমো সীমা পূর্ণ হয়েছে'
                    : demoAvailability.statusLabelBn}
                </h2>

                <p className="mt-3 max-w-md text-sm sm:text-base leading-relaxed text-[#B9CFC9]">
                  {visitorQuotaExceeded
                    ? `প্রতিদিন একজন ভিজিটর সর্বোচ্চ ${formatBnNumber(maxCallsPerVisitor)}টি পাবলিক ডেমো কল করতে পারেন। এখনই ফ্রি অ্যাকাউন্ট খুললে ${formatBnNumber(trialMinutes)} মিনিট ফ্রি ট্রায়ালে নিজের ব্যবসার তথ্য দিয়ে পরীক্ষা করতে পারবেন।`
                    : unavailableReason || demoAvailability.helperTextBn}
                </p>

                <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                  <Link
                    to="/signup"
                    onClick={onClose}
                    className="xona-btn-primary px-6 py-3 text-sm"
                  >
                    <span className="xona-digits">
                      {trialMinutes > 0
                        ? `ফ্রি অ্যাকাউন্ট খুলুন (${formatBnNumber(trialMinutes)} মিনিট ফ্রি)`
                        : 'অ্যাকাউন্ট খুলুন'}
                    </span>
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </Link>

                  <button
                    type="button"
                    onClick={onClose}
                    className="inline-flex items-center gap-2 rounded-full border border-[#FAF6F0]/25 bg-[#0A2E27]/75 px-6 py-3 text-sm font-semibold text-[#FAF6F0] transition-colors hover:border-[#E4572E] hover:bg-[#E4572E]/20 cursor-pointer"
                  >
                    <PhoneOff className="h-4 w-4" strokeWidth={1.8} />
                    <span>বন্ধ করুন</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
