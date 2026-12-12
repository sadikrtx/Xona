import { ArrowUpRight, Globe, Info, Radio, Wallet } from 'lucide-react';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { toBanglaNumber, type TenantRecord, type TenantTabId } from '../../types/xona';
import { VoiceOrb } from '../VoiceOrb';
import { CallStage } from './CallStage';

interface TenantLiveCallTabProps {
  tenant: TenantRecord | null;
  onNavigateTab: (tab: TenantTabId) => void;
}

export function TenantLiveCallTab({ tenant, onNavigateTab }: TenantLiveCallTabProps) {
  const { workerUrl, siteName } = useSiteSettings();

  const widgetKey = tenant?.widgetKey ?? '';
  const businessName = tenant?.businessName || 'আপনার ব্যবসা';
  const botName = tenant?.aiSettings?.botName || `${siteName} সহকারী`;
  const minutesBalance = tenant?.minutesBalance ?? 0;

  if (!widgetKey) {
    return (
      <section className="relative overflow-hidden rounded-[24px] bg-[#06231E] text-[#FAF6F0] border border-[#FAF6F0]/12 px-5 py-12 sm:px-10 sm:py-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 65% 55% at 50% 35%, rgba(14, 107, 92, 0.38) 0%, rgba(6, 35, 30, 0.96) 74%)',
          }}
        />

        <div className="relative z-10 flex flex-col items-center text-center max-w-lg mx-auto">
          <div className="inline-flex items-center gap-2 text-[#E9A426] mb-6 text-xs font-semibold">
            <Radio className="h-4 w-4" strokeWidth={1.8} />
            <span>টেস্ট কল স্টেজ</span>
          </div>

          <VoiceOrb size="stage" mode="silent" showWaveform={false} />

          <h1 className="mt-8 font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0]">
            আগে ওয়েবসাইট উইজেট চালু করুন
          </h1>
          <p className="mt-3 text-sm sm:text-base text-[#B9CFC9] leading-relaxed">
            আপনার AI-এর সাথে সরাসরি কথা বলে টেস্ট করতে নাম্বার ট্যাব থেকে ওয়েবসাইট উইজেট চালু করুন।
          </p>

          <button
            type="button"
            onClick={() => onNavigateTab('numbers')}
            className="mt-7 xona-btn-primary px-6 py-3 text-sm cursor-pointer"
          >
            <Globe className="h-4 w-4" strokeWidth={2} />
            <span>নাম্বার ও উইজেট সেটআপে যান</span>
            <ArrowUpRight className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5 max-w-3xl mx-auto">
      {/* Honest Top Notice Bar (Minute Deduction + Real Balance) */}
      <div className="xona-glass px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-[#274640] dark:text-[#B9CFC9]">
          <Info
            className="h-4 w-4 shrink-0 text-[#0E6B5C] dark:text-[#E9A426] mt-0.5 sm:mt-0"
            strokeWidth={1.9}
          />
          <span>
            এটি সরাসরি লাইভ টেস্ট কল — টেস্ট কল করলেও আপনার ব্যালান্স থেকে মিনিট কাটা হবে।
          </span>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab('billing')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] whitespace-nowrap shrink-0 hover:underline cursor-pointer self-start sm:self-auto tabular-nums"
        >
          <Wallet className="h-3.5 w-3.5" strokeWidth={1.9} />
          <span>বাকি: {toBanglaNumber(minutesBalance)} মিনিট</span>
        </button>
      </div>

      {/* Embedded Dark Teal Theatrical Call Stage */}
      <CallStage
        widgetKey={widgetKey}
        workerUrl={workerUrl}
        businessName={businessName}
        botName={botName}
        welcomeText={tenant?.widgetSettings?.welcomeText}
        mode="tenant-test"
      />
    </div>
  );
}
