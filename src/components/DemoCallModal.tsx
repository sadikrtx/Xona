import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Loader2, PhoneOff, X } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { db } from '../lib/firebase';
import { resolveEffectiveDurationCapSeconds } from '../lib/securityUtils';
import { toBanglaNumber, type PublicWidgetRecord } from '../types/xona';
import { CallStage } from './call/CallStage';
import { VoiceOrb } from './VoiceOrb';

interface DemoCallModalProps {
  open: boolean;
  onClose: () => void;
}

const VALID_KEY_PATTERN = /^[a-zA-Z0-9_-]{5,128}$/;

export function DemoCallModal({ open, onClose }: DemoCallModalProps) {
  const { siteName, workerUrl, launchSettings, settingsLoaded } = useSiteSettings();
  const demoWidgetKey = launchSettings.demoWidgetKey.trim();
  const capMinutes = Math.max(1, Math.min(15, launchSettings.demoCapMinutes || 2));

  const [loadingWidget, setLoadingWidget] = useState(false);
  const [widgetConfig, setWidgetConfig] = useState<PublicWidgetRecord | null>(null);
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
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
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;

    if (!workerUrl.trim() || !VALID_KEY_PATTERN.test(demoWidgetKey)) {
      setWidgetConfig(null);
      setLoadingWidget(false);
      setUnavailableReason(null);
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
          setUnavailableReason('ডেমো কল সংযোগ তথ্য লোড করা যায়নি। অনুগ্রহ করে পরে আবার চেষ্টা করুন।');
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
  }, [open, demoWidgetKey, workerUrl]);

  if (!open) return null;

  const canRunRealDemo = Boolean(
    settingsLoaded && workerUrl.trim() && VALID_KEY_PATTERN.test(demoWidgetKey) && widgetConfig,
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-call-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/92 p-3 sm:p-5 backdrop-blur-xl overflow-y-auto"
    >
      {canRunRealDemo && widgetConfig ? (
        <div className="relative w-full max-w-md my-auto">
          <h2 id="demo-call-title" className="sr-only">
            {siteName} লাইভ ডেমো কল
          </h2>
          <div className="mb-2.5 flex items-center justify-between px-1 text-xs text-[#E9A426]">
            <span className="font-semibold">
              লাইভ ডেমো কল · সর্বোচ্চ {toBanglaNumber(capMinutes)} মিনিট
            </span>
            <span className="text-[#B9CFC9]">{siteName}</span>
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
            maxCapSeconds={
              resolveEffectiveDurationCapSeconds(
                widgetConfig.maxCallDurationMinutes,
                capMinutes * 60,
              ) ?? capMinutes * 60
            }
            rateLimitPerMinute={widgetConfig.widgetRateLimitPerMinute ?? 3}
            fullScreen={false}
            onClose={onClose}
          />
        </div>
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
                  লাইভ ডেমো শীঘ্রই চালু হচ্ছে
                </h2>

                <p className="mt-3 max-w-md text-sm sm:text-base leading-relaxed text-[#B9CFC9]">
                  {unavailableReason ||
                    `এই মুহূর্তে পাবলিক ডেমো এজেন্টটি প্রস্তুত করা হচ্ছে। আপনি চাইলে সরাসরি ফ্রি অ্যাকাউন্ট খুলে নিজের ব্যবসার প্যানেল থেকে টেস্ট কল করতে পারবেন।`}
                </p>

                <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                  <Link
                    to="/signup"
                    onClick={onClose}
                    className="xona-btn-primary px-6 py-3 text-sm"
                  >
                    <span>অ্যাকাউন্ট খুলুন</span>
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
