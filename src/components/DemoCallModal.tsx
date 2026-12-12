import { useEffect } from 'react';
import { PhoneOff, X } from 'lucide-react';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { VoiceOrb } from './VoiceOrb';

interface DemoCallModalProps {
  open: boolean;
  onClose: () => void;
}

export function DemoCallModal({ open, onClose }: DemoCallModalProps) {
  const { siteName } = useSiteSettings();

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

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="demo-call-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/95 p-4 backdrop-blur-xl"
    >
      {/* Ambient teal & marigold backdrop glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 38%, rgba(14, 107, 92, 0.36) 0%, rgba(233, 164, 38, 0.1) 36%, rgba(6, 35, 30, 0.96) 72%)',
        }}
      />

      {/* Top right close control */}
      <button
        type="button"
        onClick={onClose}
        aria-label="বন্ধ করুন"
        className="absolute top-5 right-5 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#FAF6F0]/20 bg-[#0A2E27]/80 text-[#FAF6F0] transition-colors hover:border-[#E9A426] hover:text-[#E9A426] cursor-pointer"
      >
        <X className="h-5 w-5" strokeWidth={1.8} />
      </button>

      {/* Main full-screen centered stage */}
      <div className="relative z-10 flex w-full max-w-lg flex-col items-center text-center px-4">
        <p className="text-sm font-medium tracking-wide text-[#E9A426] mb-8">
          {siteName} AI ভয়েস প্রিভিউ
        </p>

        <VoiceOrb size="modal" mode="active" showWaveform />

        <h2
          id="demo-call-title"
          className="mt-8 font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0] text-balance"
        >
          ডেমো কল শীঘ্রই চালু হচ্ছে
        </h2>

        <p className="mt-3 max-w-md text-sm sm:text-base leading-relaxed text-[#B9CFC9]">
          পরবর্তী আপডেটে এখান থেকেই সরাসরি {siteName} AI-র সাথে বাংলায় কথা বলার অভিজ্ঞতা নিতে পারবেন।
        </p>

        <div className="mt-10 flex items-center justify-center">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2.5 rounded-full border border-[#E4572E]/50 bg-[#E4572E]/15 px-7 py-3 text-sm font-semibold text-[#FAF6F0] transition-all hover:bg-[#E4572E] hover:border-[#E4572E] cursor-pointer"
          >
            <PhoneOff className="h-4 w-4" strokeWidth={1.8} />
            <span>বন্ধ করুন</span>
          </button>
        </div>
      </div>
    </div>
  );
}
