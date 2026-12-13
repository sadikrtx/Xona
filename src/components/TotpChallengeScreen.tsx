import React, { useState } from 'react';
import { KeyRound, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { BrandWordmark } from './BrandWordmark';

interface TotpChallengeScreenProps {
  scope?: 'merchant' | 'admin';
  portalLabel?: string;
  darkSurface?: boolean;
  onSuccess?: () => void;
}

export function TotpChallengeScreen({
  scope = 'merchant',
  portalLabel = 'দুই-ধাপের যাচাই (2FA)',
  darkSurface = false,
  onSuccess,
}: TotpChallengeScreenProps) {
  const { siteName } = useSiteSettings();
  const {
    user,
    adminUser,
    verifyTotpForSession,
    verifyAdminTotpForSession,
    logOut,
    logOutAdmin,
  } = useAuth();
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeUser = scope === 'admin' ? adminUser : user;
  const verifyFn = scope === 'admin' ? verifyAdminTotpForSession : verifyTotpForSession;
  const signOutFn = scope === 'admin' ? logOutAdmin : logOut;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = code.trim();
    if (trimmed.length < 6) {
      setError('Authenticator অ্যাপের ৬ সংখ্যার কোড অথবা ব্যাকআপ কোড লিখুন।');
      return;
    }

    setSubmitting(true);
    try {
      const ok = await verifyFn(trimmed);
      if (!ok) {
        setError('কোডটি সঠিক নয় বা মেয়াদ শেষ হয়েছে। আবার চেষ্টা করুন।');
      } else if (onSuccess) {
        onSuccess();
      }
    } catch {
      setError('কোড যাচাই করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={`min-h-screen flex flex-col items-center justify-center px-4 py-6 sm:p-6 ${
        darkSurface
          ? 'bg-[#06231E] text-[#FAF6F0]'
          : 'bg-[#FAF6F0] dark:bg-[#06231E] text-[#06231E] dark:text-[#FAF6F0]'
      }`}
    >
      <div className="mb-6">
        <BrandWordmark className="text-2xl" />
      </div>

      <section className="xona-glass w-full max-w-md p-5 sm:p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0E6B5C]/15 text-[#0E6B5C] dark:bg-[#E9A426]/16 dark:text-[#E9A426]">
            <ShieldCheck className="h-5 w-5" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              {siteName} নিরাপত্তা
            </p>
            <h1 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {portalLabel}
            </h1>
          </div>
        </div>

        <p className="text-xs sm:text-sm text-[#42665E] dark:text-[#B9CFC9] leading-relaxed break-words">
          {activeUser?.email ? `${activeUser.email} অ্যাকাউন্টের জন্য` : 'আপনার অ্যাকাউন্টে'} Authenticator অ্যাপের ৬ সংখ্যার কোড অথবা একবার ব্যবহারযোগ্য ব্যাকআপ কোড দিন।
        </p>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-xs sm:text-sm text-[#B53714] dark:text-[#FFB09A]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="totp-challenge-input"
              className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              যাচাই কোড (৬ সংখ্যা বা XXXX-XXXX ব্যাকআপ কোড)
            </label>
            <input
              id="totp-challenge-input"
              type="text"
              autoComplete="one-time-code"
              autoFocus
              maxLength={16}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              className="xona-input font-mono text-center tracking-widest text-base"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="xona-btn-primary w-full py-3 text-sm cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                <span>যাচাই হচ্ছে...</span>
              </>
            ) : (
              <>
                <KeyRound className="h-4 w-4" strokeWidth={2} />
                <span>যাচাই ও প্রবেশ করুন</span>
              </>
            )}
          </button>
        </form>

        <button
          type="button"
          onClick={() => void signOutFn()}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 px-4 py-2.5 text-xs font-semibold text-[#355952] dark:text-[#B9CFC9] hover:border-[#E4572E]/50 hover:text-[#E4572E] transition-colors cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
          <span>অন্য অ্যাকাউন্ট দিয়ে লগইন করুন (লগআউট)</span>
        </button>
      </section>
    </div>
  );
}
