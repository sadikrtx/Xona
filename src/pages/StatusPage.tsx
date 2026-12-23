import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Database,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { BrandWordmark } from '../components/BrandWordmark';
import { ThemeToggle } from '../components/ThemeToggle';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { auth, db, withTimeout } from '../lib/firebase';
import { applyPageSeo } from '../lib/seoUtils';
import { toBanglaNumber } from '../types/xona';

type CheckState = 'checking' | 'ok' | 'degraded' | 'unconfigured';

interface ServiceStatusRow {
  id: string;
  name: string;
  description: string;
  state: CheckState;
  detail: string;
  latencyMs: number | null;
}

export function StatusPage() {
  const { siteName, workerUrl, launchSettings, settingsLoaded } = useSiteSettings();
  useEffect(() => {
    applyPageSeo({
      title: `সিস্টেম স্ট্যাটাস – ${siteName || 'Xona'} (জোনা)`,
      description: 'Xona (জোনা) AI ভয়েস কল সেন্টার প্ল্যাটফর্মের ডাটাবেস ও ভয়েস সার্ভারের রিয়েল-টাইম অবস্থা দেখুন।',
      canonicalPath: '/status',
    });
  }, [siteName]);
  const [running, setRunning] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [rows, setRows] = useState<ServiceStatusRow[]>([
    {
      id: 'firestore',
      name: 'ডাটাবেস ও প্ল্যান ক্যাটালগ (Firestore)',
      description: 'অ্যাকাউন্ট প্রোফাইল, মিনিট ব্যালান্স ও কল হিস্ট্রি স্টোরেজ',
      state: 'checking',
      detail: 'যাচাই করা হচ্ছে...',
      latencyMs: null,
    },
    {
      id: 'worker',
      name: 'AI ভয়েস ও কল ইঞ্জিন (Worker)',
      description: 'ওয়েবসাইট কল উইজেট, 096 স্টাফ রিং ও লাইভ AI কথোপকথন',
      state: 'checking',
      detail: 'যাচাই করা হচ্ছে...',
      latencyMs: null,
    },
    {
      id: 'auth',
      name: 'লগইন ও নিরাপত্তা সেবা (Auth)',
      description: 'ইউজার সেশন, ২-ধাপের যাচাই ও পাসওয়ার্ড রিসেট',
      state: 'checking',
      detail: 'যাচাই করা হচ্ছে...',
      latencyMs: null,
    },
  ]);

  const runLiveChecks = useCallback(async () => {
    setRunning(true);

    // 1. Live Firestore read check
    const firestorePromise: Promise<ServiceStatusRow> = (async () => {
      const started = performance.now();
      try {
        await withTimeout(getDoc(doc(db, 'settings', 'site')), 8000, 'status_firestore_timeout');
        const ms = Math.max(1, Math.round(performance.now() - started));
        return {
          id: 'firestore',
          name: 'ডাটাবেস ও প্ল্যান ক্যাটালগ (Firestore)',
          description: 'অ্যাকাউন্ট প্রোফাইল, মিনিট ব্যালান্স ও কল হিস্ট্রি স্টোরেজ',
          state: 'ok',
          detail: `সক্রিয় (${toBanglaNumber(ms)} ms)`,
          latencyMs: ms,
        };
      } catch {
        return {
          id: 'firestore',
          name: 'ডাটাবেস ও প্ল্যান ক্যাটালগ (Firestore)',
          description: 'অ্যাকাউন্ট প্রোফাইল, মিনিট ব্যালান্স ও কল হিস্ট্রি স্টোরেজ',
          state: 'degraded',
          detail: 'ডাটাবেস সংযোগে সমস্যা হচ্ছে',
          latencyMs: null,
        };
      }
    })();

    // 2. Live Worker /health check
    const workerPromise: Promise<ServiceStatusRow> = (async () => {
      const cleanUrl = workerUrl.trim().replace(/\/+$/, '');
      if (!cleanUrl) {
        return {
          id: 'worker',
          name: 'AI ভয়েস ও কল ইঞ্জিন (Worker)',
          description: 'ওয়েবসাইট কল উইজেট, 096 স্টাফ রিং ও লাইভ AI কথোপকথন',
          state: 'unconfigured',
          detail: 'Worker ঠিকানা এখনো সেট করা হয়নি',
          latencyMs: null,
        };
      }

      const started = performance.now();
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(`${cleanUrl}/health`, {
          method: 'GET',
          signal: controller.signal,
        });
        const ms = Math.max(1, Math.round(performance.now() - started));
        if (res.ok) {
          return {
            id: 'worker',
            name: 'AI ভয়েস ও কল ইঞ্জিন (Worker)',
            description: 'ওয়েবসাইট কল উইজেট, 096 স্টাফ রিং ও লাইভ AI কথোপকথন',
            state: 'ok',
            detail: `স্বাভাবিক · HTTP ${toBanglaNumber(res.status)} (${toBanglaNumber(ms)} ms)`,
            latencyMs: ms,
          };
        }
        return {
          id: 'worker',
          name: 'AI ভয়েস ও কল ইঞ্জিন (Worker)',
          description: 'ওয়েবসাইট কল উইজেট, 096 স্টাফ রিং ও লাইভ AI কথোপকথন',
          state: 'degraded',
          detail: `সতর্কতা · HTTP ${toBanglaNumber(res.status)}`,
          latencyMs: ms,
        };
      } catch {
        return {
          id: 'worker',
          name: 'AI ভয়েস ও কল ইঞ্জিন (Worker)',
          description: 'ওয়েবসাইট কল উইজেট, 096 স্টাফ রিং ও লাইভ AI কথোপকথন',
          state: 'degraded',
          detail: 'Worker /health সাড়া দিচ্ছে না',
          latencyMs: null,
        };
      } finally {
        window.clearTimeout(timer);
      }
    })();

    // 3. Firebase Auth client readiness
    const authPromise: Promise<ServiceStatusRow> = (async () => {
      try {
        await withTimeout(auth.authStateReady(), 8000, 'status_auth_timeout');
        return {
          id: 'auth',
          name: 'লগইন ও নিরাপত্তা সেবা (Auth)',
          description: 'ইউজার সেশন, ২-ধাপের যাচাই ও পাসওয়ার্ড রিসেট',
          state: 'ok',
          detail: 'সক্রিয় ও প্রস্তুত',
          latencyMs: null,
        };
      } catch {
        return {
          id: 'auth',
          name: 'লগইন ও নিরাপত্তা সেবা (Auth)',
          description: 'ইউজার সেশন, ২-ধাপের যাচাই ও পাসওয়ার্ড রিসেট',
          state: 'degraded',
          detail: 'সেশন সেবা যাচাই ব্যর্থ হয়েছে',
          latencyMs: null,
        };
      }
    })();

    const settled = await Promise.all([firestorePromise, workerPromise, authPromise]);
    setRows(settled);
    setLastCheckedAt(new Date());
    setRunning(false);
  }, [workerUrl]);

  useEffect(() => {
    if (settingsLoaded) {
      void runLiveChecks();
      return;
    }
    const timer = window.setTimeout(() => {
      void runLiveChecks();
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [settingsLoaded, runLiveChecks]);

  const hasDegraded = rows.some((r) => r.state === 'degraded');
  const hasUnconfigured = rows.some((r) => r.state === 'unconfigured');
  const allOk = rows.every((r) => r.state === 'ok');
  const isMaintenance = launchSettings.maintenanceMode;
  const anyChecking = rows.some((r) => r.state === 'checking');

  const overallBanner = isMaintenance
    ? {
        title: 'সিস্টেম রক্ষণাবেক্ষণ চলছে',
        subtitle: launchSettings.maintenanceText,
        tone: 'amber' as const,
      }
    : anyChecking
      ? {
          title: 'সার্ভিস স্ট্যাটাস যাচাই করা হচ্ছে...',
          subtitle: 'লাইভ সংযোগ ও হেলথ চেক চলছে।',
          tone: 'teal' as const,
        }
      : hasDegraded
        ? {
            title: 'আংশিক সংযোগ সতর্কতা',
            subtitle: 'নিচের তালিকা থেকে কোন অংশে সমস্যা হচ্ছে তা দেখে নিন।',
            tone: 'crimson' as const,
          }
        : hasUnconfigured
          ? {
              title: 'কিছু সার্ভিস এখনো সেট করা হয়নি',
              subtitle:
                'ডাটাবেস ও লগইন সক্রিয় আছে, তবে ভয়েস ইঞ্জিন (Worker) সংযোগ এখনো বাকি আছে।',
              tone: 'amber' as const,
            }
          : allOk
            ? {
                title: 'সব সিস্টেম স্বাভাবিক চলছে',
                subtitle: `${siteName}-এর সব মূল সার্ভিস লাইভ চেক অনুযায়ী সক্রিয় আছে।`,
                tone: 'emerald' as const,
              }
            : {
                title: 'সার্ভিস অবস্থা যাচাই সম্পন্ন',
                subtitle: 'নিচের তালিকা থেকে প্রতিটি সার্ভিসের বর্তমান অবস্থা দেখুন।',
                tone: 'teal' as const,
              };

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] flex flex-col">
      <header className="sticky top-[var(--xona-test-bar-h,0px)] z-30 border-b border-[#0E6B5C]/12 bg-[#FAF6F0]/90 dark:border-[#FAF6F0]/10 dark:bg-[#06231E]/88 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 sm:px-6 h-16">
          <Link to="/" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md">
            <BrandWordmark className="text-2xl" />
          </Link>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeToggle />
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 px-4 py-2 text-xs sm:text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
              <span>হোমে ফিরুন</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-4xl px-4 sm:px-6 py-10 sm:py-14 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] inline-flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5" strokeWidth={2} />
              <span>লাইভ সার্ভিস স্ট্যাটাস</span>
            </p>
            <h1 className="mt-1.5 font-serif-bn text-2xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {siteName} সিস্টেম অবস্থা
            </h1>
            {lastCheckedAt && (
              <p className="mt-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                সর্বশেষ যাচাই:{' '}
                {toBanglaNumber(
                  new Intl.DateTimeFormat('en-US', {
                    hour: 'numeric',
                    minute: '2-digit',
                    second: '2-digit',
                  }).format(lastCheckedAt),
                )}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => void runLiveChecks()}
            disabled={running}
            className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer self-start sm:self-auto"
          >
            {running ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
            ) : (
              <RefreshCw className="h-4 w-4" strokeWidth={2} />
            )}
            <span>আবার যাচাই করুন</span>
          </button>
        </div>

        {/* Overall Honest Status Banner */}
        <section
          className={`rounded-[22px] border p-5 sm:p-6 flex items-start gap-3.5 ${
            overallBanner.tone === 'emerald'
              ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10'
              : overallBanner.tone === 'crimson'
                ? 'border-[#E4572E]/45 bg-[#E4572E]/10'
                : overallBanner.tone === 'amber'
                  ? 'border-[#E9A426]/45 bg-[#E9A426]/12'
                  : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/8'
          }`}
        >
          <div className="mt-0.5 shrink-0">
            {overallBanner.tone === 'emerald' ? (
              <CheckCircle2 className="h-6 w-6 text-[#2FBF71]" strokeWidth={2} />
            ) : overallBanner.tone === 'crimson' ? (
              <TriangleAlert className="h-6 w-6 text-[#E4572E]" strokeWidth={2} />
            ) : overallBanner.tone === 'amber' ? (
              <Wrench className="h-6 w-6 text-[#E9A426]" strokeWidth={2} />
            ) : (
              <Loader2 className="h-6 w-6 text-[#0E6B5C] dark:text-[#E9A426] animate-spin" strokeWidth={2} />
            )}
          </div>
          <div>
            <h2 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {overallBanner.title}
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
              {overallBanner.subtitle}
            </p>
          </div>
        </section>

        {/* Per-Service Live Rows */}
        <section className="space-y-3">
          {rows.map((row) => {
            const Icon = row.id === 'firestore' ? Database : row.id === 'worker' ? Server : ShieldCheck;
            return (
              <div
                key={row.id}
                className="xona-glass p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/30 dark:text-[#E9A426]">
                    <Icon className="h-5 w-5" strokeWidth={1.8} />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {row.name}
                    </h3>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                      {row.description}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 pl-13 sm:pl-0">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold border ${
                      row.state === 'ok'
                        ? 'border-[#2FBF71]/40 bg-[#2FBF71]/12 text-[#167443] dark:text-[#7CE8AB]'
                        : row.state === 'degraded'
                          ? 'border-[#E4572E]/40 bg-[#E4572E]/12 text-[#B53714] dark:text-[#FFB09A]'
                          : row.state === 'unconfigured'
                            ? 'border-[#E9A426]/40 bg-[#E9A426]/12 text-[#8C5E08] dark:text-[#F4BE58]'
                            : 'border-[#0E6B5C]/20 bg-[#0E6B5C]/8 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        row.state === 'ok'
                          ? 'bg-[#2FBF71]'
                          : row.state === 'degraded'
                            ? 'bg-[#E4572E]'
                            : row.state === 'unconfigured'
                              ? 'bg-[#E9A426]'
                              : 'bg-[#0E6B5C] animate-pulse'
                      }`}
                    />
                    <span>{row.detail}</span>
                  </span>
                </div>
              </div>
            );
          })}
        </section>

        {launchSettings.announcementActive && launchSettings.announcementText.trim() && (
          <section className="rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/10 p-4 text-xs sm:text-sm text-[#5C3D04] dark:text-[#F9D88D]">
            <strong className="font-semibold">প্ল্যাটফর্ম ঘোষণা: </strong>
            {launchSettings.announcementText}
          </section>
        )}
      </main>

      <footer className="border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 py-8">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs sm:text-sm text-[#42665E] dark:text-[#B9CFC9]">
          <span>© ২০২৬ {siteName}। সর্বস্বত্ব সংরক্ষিত।</span>
          <div className="flex flex-wrap items-center gap-5">
            <Link to="/privacy" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426]">
              গোপনীয়তা নীতি
            </Link>
            <Link to="/terms" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426]">
              শর্তাবলী
            </Link>
            <Link to="/refund" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426]">
              রিফান্ড নীতি
            </Link>
            <Link to="/login" className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              লগইন
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
