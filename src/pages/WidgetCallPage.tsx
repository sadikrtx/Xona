import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, Loader2, PhoneOff } from 'lucide-react';
import { doc, getDoc } from 'firebase/firestore';
import { CallStage } from '../components/call/CallStage';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { db } from '../lib/firebase';
import { resolveEffectiveDurationCapSeconds } from '../lib/securityUtils';
import type { PublicWidgetRecord } from '../types/xona';

const VALID_KEY_PATTERN = /^[a-zA-Z0-9_-]{5,128}$/;

export function WidgetCallPage() {
  const [searchParams] = useSearchParams();
  const { workerUrl, siteName, settingsLoaded } = useSiteSettings();

  const rawKey = (searchParams.get('key') || '').trim();
  const keyFormatValid = VALID_KEY_PATTERN.test(rawKey);

  const [loading, setLoading] = useState(keyFormatValid);
  const [widgetConfig, setWidgetConfig] = useState<PublicWidgetRecord | null>(null);
  const [notFoundReason, setNotFoundReason] = useState<string | null>(
    keyFormatValid ? null : 'উইজেট লিংকটি সঠিক নয় বা key অনুপস্থিত।',
  );

  useEffect(() => {
    if (!keyFormatValid) {
      setLoading(false);
      setWidgetConfig(null);
      setNotFoundReason('উইজেট লিংকটি সঠিক নয় বা key অনুপস্থিত।');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setNotFoundReason(null);

    const loadPublicWidget = async () => {
      try {
        const snap = await getDoc(doc(db, 'publicWidgets', rawKey));
        if (cancelled) return;
        if (!snap.exists()) {
          setWidgetConfig(null);
          setNotFoundReason('এই কল উইজেটটি খুঁজে পাওয়া যায়নি অথবা বন্ধ করা হয়েছে।');
        } else {
          setWidgetConfig(snap.data() as PublicWidgetRecord);
        }
      } catch {
        if (!cancelled) {
          setWidgetConfig(null);
          setNotFoundReason('উইজেটের তথ্য লোড করা যায়নি। অনুগ্রহ করে পরে আবার চেষ্টা করুন।');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadPublicWidget();

    return () => {
      cancelled = true;
    };
  }, [rawKey, keyFormatValid]);

  const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;

  if (loading || !settingsLoaded) {
    return (
      <main className="min-h-[100dvh] bg-[#06231E] text-[#FAF6F0] flex flex-col items-center justify-center p-6 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#E9A426]" strokeWidth={2} />
        <p className="mt-4 text-sm text-[#B9CFC9]">কল স্ক্রিন প্রস্তুত হচ্ছে…</p>
      </main>
    );
  }

  if (!widgetConfig || notFoundReason) {
    return (
      <main className="min-h-[100dvh] relative overflow-hidden bg-[#06231E] text-[#FAF6F0] flex flex-col items-center justify-center p-6 text-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 70% 55% at 50% 38%, rgba(14, 107, 92, 0.32) 0%, #06231E 75%)',
          }}
        />
        <div className="relative z-10 max-w-sm w-full rounded-[24px] border border-[#FAF6F0]/14 bg-[#0A2E27]/80 backdrop-blur-xl p-7 space-y-5 shadow-2xl">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[#E4572E]/40 bg-[#E4572E]/14 text-[#FF9D82]">
            {keyFormatValid ? (
              <PhoneOff className="h-7 w-7" strokeWidth={1.8} />
            ) : (
              <AlertCircle className="h-7 w-7" strokeWidth={1.8} />
            )}
          </div>
          <div>
            <h1 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#FAF6F0]">
              কল উইজেট পাওয়া যায়নি
            </h1>
            <p className="mt-2.5 text-sm text-[#B9CFC9] leading-relaxed">
              {notFoundReason || 'এই লিংকটি কার্যকর নয়। সঠিক ওয়েবসাইট থেকে আবার চেষ্টা করুন।'}
            </p>
          </div>
          <p className="text-xs text-[#B9CFC9]/65 pt-2 border-t border-[#FAF6F0]/10">
            {siteName}
          </p>
        </div>
      </main>
    );
  }

  const effectiveCapSeconds = resolveEffectiveDurationCapSeconds(
    widgetConfig.maxCallDurationMinutes,
  );

  return (
    <CallStage
      widgetKey={widgetConfig.widgetKey}
      workerUrl={workerUrl}
      businessName={widgetConfig.businessName}
      botName={widgetConfig.botName}
      welcomeText={widgetConfig.welcomeText}
      mode="customer-widget"
      maxCapSeconds={effectiveCapSeconds}
      rateLimitPerMinute={widgetConfig.widgetRateLimitPerMinute}
      fullScreen
      reserveCloseSpace={isEmbedded}
    />
  );
}
