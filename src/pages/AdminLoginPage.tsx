import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { GoogleAuthButton } from '../components/auth/GoogleAuthButton';
import { BrandWordmark } from '../components/BrandWordmark';
import { DevelopedByFooter } from '../components/DevelopedByFooter';
import { ThemeToggle } from '../components/ThemeToggle';
import { VoiceOrb } from '../components/VoiceOrb';
import { useAuth } from '../contexts/AuthContext';
import { extractPendingGoogleLink, type PendingGoogleLink } from '../lib/authLinking';
import { translateAuthError } from '../lib/firebase';
import {
  clearLoginFailures,
  getLockoutState,
  recordLoginFailure,
  type LockoutState,
} from '../lib/securityUtils';
import { toBanglaNumber } from '../types/xona';

interface AdminLoginPageProps {
  forcedError?: string | null;
}

export function AdminLoginPage({ forcedError = null }: AdminLoginPageProps) {
  const {
    user: merchantUser,
    signInAdmin,
    signInAdminWithGoogle,
    completeAdminGoogleLinkWithPassword,
    sendAdminPasswordReset,
    adminLoginNotice,
    clearAdminLoginNotice,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [pendingGoogleLink, setPendingGoogleLink] = useState<PendingGoogleLink | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lockout, setLockout] = useState<LockoutState>(() => getLockoutState('admin'));

  // Inline Forgot Password flow
  const [forgotMode, setForgotMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSending, setResetSending] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  useEffect(() => {
    setLockout(getLockoutState('admin', email));
  }, [email]);

  useEffect(() => {
    if (!lockout.locked) return;
    const timer = window.setInterval(() => {
      setLockout(getLockoutState('admin', email));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockout.locked, email]);

  // Enforce noindex on Super Admin login & portal
  useEffect(() => {
    const existing = document.querySelector('meta[name="robots"]');
    const previousContent = existing?.getAttribute('content') ?? null;
    let metaEl = existing as HTMLMetaElement | null;
    let created = false;

    if (!metaEl) {
      metaEl = document.createElement('meta');
      metaEl.name = 'robots';
      document.head.appendChild(metaEl);
      created = true;
    }
    metaEl.content = 'noindex, nofollow';

    return () => {
      if (created && metaEl && metaEl.parentNode) {
        metaEl.parentNode.removeChild(metaEl);
      } else if (metaEl && previousContent !== null) {
        metaEl.content = previousContent;
      }
    };
  }, []);

  const visibleError = errorMessage || forcedError || adminLoginNotice;

  const handleCapsCheck = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    clearAdminLoginNotice();

    const activeLock = getLockoutState('admin', email);
    if (activeLock.locked) {
      setLockout(activeLock);
      setErrorMessage(
        `একাধিক ব্যর্থ প্রচেষ্টার কারণে লগইন সাময়িক স্থগিত। ${toBanglaNumber(activeLock.remainingSeconds)} সেকেন্ড অপেক্ষা করুন।`,
      );
      return;
    }

    if (!email.trim()) {
      setErrorMessage('অ্যাডমিন ইমেইল লিখুন।');
      return;
    }
    if (!password) {
      setErrorMessage('পাসওয়ার্ড লিখুন।');
      return;
    }

    setSubmitting(true);
    try {
      const targetEmail = pendingGoogleLink ? pendingGoogleLink.email : email;
      const result = pendingGoogleLink
        ? await completeAdminGoogleLinkWithPassword(
            pendingGoogleLink.email,
            password,
            pendingGoogleLink.credential,
          )
        : await signInAdmin(targetEmail, password);
      setPendingGoogleLink(null);
      if (result.deniedAdmin || !result.isSuperAdmin) {
        const nextLock = recordLoginFailure('admin', targetEmail);
        setLockout(nextLock);
        setErrorMessage('এই ইমেইলটি সুপার অ্যাডমিন হিসেবে অনুমোদিত নয়।');
      } else {
        clearLoginFailures('admin', targetEmail);
        setLockout(getLockoutState('admin', targetEmail));
      }
    } catch (err) {
      const nextLock = recordLoginFailure('admin', email);
      setLockout(nextLock);
      if (nextLock.locked) {
        setErrorMessage(
          `অতিরিক্ত ভুল প্রচেষ্টার কারণে সাময়িক ব্লক করা হয়েছে। ${toBanglaNumber(nextLock.remainingSeconds)} সেকেন্ড পর চেষ্টা করুন।`,
        );
      } else {
        setErrorMessage(translateAuthError(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleAdminSignIn = async () => {
    setErrorMessage(null);
    setPendingGoogleLink(null);
    clearAdminLoginNotice();
    setGoogleSubmitting(true);
    try {
      const result = await signInAdminWithGoogle();
      if (result.deniedAdmin || !result.isSuperAdmin) {
        setErrorMessage('এই Google অ্যাকাউন্টটি সুপার অ্যাডমিন হিসেবে অনুমোদিত নয়।');
      }
    } catch (err) {
      const pending = extractPendingGoogleLink(err);
      if (pending) {
        setPendingGoogleLink(pending);
        setEmail(pending.email);
        setErrorMessage(
          `${pending.email} ইমেইলে আগেই পাসওয়ার্ড অ্যাকাউন্ট খোলা আছে। নিচে পাসওয়ার্ড দিয়ে প্রবেশ করলে Google একই অ্যাডমিন অ্যাকাউন্টে যুক্ত হবে।`,
        );
      } else {
        setErrorMessage(translateAuthError(err));
      }
    } finally {
      setGoogleSubmitting(false);
    }
  };

  const handleOpenForgot = () => {
    setErrorMessage(null);
    clearAdminLoginNotice();
    setResetError(null);
    setResetSuccess(null);
    setResetEmail(email.trim());
    setForgotMode(true);
  };

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    setResetSuccess(null);

    const targetEmail = resetEmail.trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      setResetError('সঠিক ইমেইল ঠিকানা লিখুন।');
      return;
    }

    setResetSending(true);
    try {
      await sendAdminPasswordReset(targetEmail);
      setResetSuccess(`${targetEmail}-এ পাসওয়ার্ড রিসেট লিংক পাঠানো হয়েছে।`);
    } catch (err) {
      setResetError(translateAuthError(err));
    } finally {
      setResetSending(false);
    }
  };

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-12 bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] transition-colors">
      {/* LEFT BRAND PANEL (Desktop Split Screen — Deep Teal + Marigold + Warm Ivory) */}
      <aside className="hidden lg:flex lg:col-span-6 relative flex-col justify-between overflow-hidden bg-[#06231E] text-[#FAF6F0] p-12 xl:p-16 border-r border-[#0E6B5C]/20 dark:border-[#FAF6F0]/10">
        {/* Layered Architectural Radial Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(circle at 22% 18%, rgba(233, 164, 38, 0.16) 0%, transparent 48%), radial-gradient(circle at 76% 74%, rgba(14, 107, 92, 0.42) 0%, transparent 56%)',
          }}
        />

        {/* Delicate Geometric Acoustic Arcs */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <div className="h-[460px] w-[460px] rounded-full border border-[#FAF6F0]/[0.05]" />
          <div className="absolute h-[330px] w-[330px] rounded-full border border-[#E9A426]/[0.09]" />
        </div>

        {/* Top: Xona Wordmark */}
        <div className="relative z-10">
          <BrandWordmark className="text-3xl" forceLightOnDark />
        </div>

        {/* Center: Subtle Animated Voice Orb + Acoustic Wave */}
        <div className="relative z-10 flex flex-col items-center justify-center my-auto py-8">
          <VoiceOrb size="auth" mode="active" showWaveform />
          <div
            aria-hidden="true"
            className="mt-8 flex items-center justify-center gap-1.5 h-6 opacity-75"
          >
            {[10, 18, 13, 24, 16, 22, 12, 18, 10].map((h, idx) => (
              <span
                key={idx}
                className="w-[3px] rounded-full bg-gradient-to-t from-[#0E6B5C] via-[#E9A426] to-[#FAF6F0] animate-xona-wave"
                style={{
                  height: `${h}px`,
                  animationDelay: `${(idx * 0.12).toFixed(2)}s`,
                  animationDuration: `${(1.25 + (idx % 3) * 0.2).toFixed(2)}s`,
                }}
              />
            ))}
          </div>
        </div>

        {/* Bottom: Single Short Bangla Line */}
        <div className="relative z-10 max-w-md space-y-3">
          <div aria-hidden="true" className="h-[2px] w-10 rounded-full bg-[#E9A426]" />
          <p className="font-serif-bn text-2xl xl:text-[28px] font-bold leading-snug tracking-tight text-[#FAF6F0] text-balance">
            বাংলা AI ভয়েস কন্ট্রোল সেন্টার
          </p>
        </div>
      </aside>

      {/* RIGHT LOGIN CANVAS (Mobile Stacked + Desktop Minimal Card) */}
      <div className="lg:col-span-6 relative flex flex-col min-h-screen overflow-y-auto xona-scroll-clean">
        {/* Subtle Warm Ivory / Deep Teal Ambient Backlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60 dark:opacity-45"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 65% 45% at 50% 0%, rgba(233, 164, 38, 0.11) 0%, transparent 65%)',
          }}
        />

        {/* Top Bar: Mobile shows BrandWordmark + ThemeToggle; Desktop shows quiet ThemeToggle */}
        <header className="relative z-10 flex items-center justify-between lg:justify-end px-5 sm:px-8 pt-5 sm:pt-6">
          <div className="lg:hidden">
            <BrandWordmark className="text-2xl" />
          </div>
          <ThemeToggle />
        </header>

        {/* Centered Login Stage */}
        <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 sm:px-8 py-6 sm:py-10">
          {/* Mobile-only Compact Brand Presence (Voice Orb + Short Bangla Line) */}
          <div className="lg:hidden flex flex-col items-center text-center mb-6">
            <VoiceOrb size="sm" mode="active" showWaveform={false} />
            <p className="mt-3 font-serif-bn text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              বাংলা AI ভয়েস কন্ট্রোল সেন্টার
            </p>
          </div>

          {/* Minimal Premium Login Card */}
          <section className="w-full max-w-[420px] rounded-[24px] border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-white/92 dark:bg-[#0A2E27]/84 backdrop-blur-xl p-6 sm:p-9 shadow-[0_24px_60px_-24px_rgba(6,35,30,0.16)] dark:shadow-[0_28px_64px_-20px_rgba(0,0,0,0.65)]">
            {/* Title */}
            <div className="flex items-center gap-3.5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/12 text-[#B87708] dark:text-[#E9A426]">
                <ShieldCheck className="h-5 w-5" strokeWidth={2} />
              </div>
              <h1 className="font-serif-bn text-2xl sm:text-[26px] font-bold tracking-tight text-[#06231E] dark:text-[#FAF6F0]">
                {forgotMode ? 'পাসওয়ার্ড রিসেট' : 'সুপার অ্যাডমিন'}
              </h1>
            </div>

            {!forgotMode ? (
              <div className="mt-6">
                {/* Inline Lockout Alert */}
                {lockout.locked && (
                  <div
                    role="alert"
                    className="mb-5 rounded-2xl border border-[#E9A426]/50 bg-[#E9A426]/12 px-4 py-3 text-xs sm:text-sm font-medium text-[#8A5804] dark:text-[#F8D186] flex items-start gap-2.5"
                  >
                    <Lock
                      className="h-4 w-4 shrink-0 mt-0.5 text-[#C4820C] dark:text-[#E9A426]"
                      strokeWidth={2}
                    />
                    <span className="xona-digits">
                      নিরাপত্তা বিরতি: {toBanglaNumber(lockout.remainingSeconds)} সেকেন্ড অপেক্ষা করুন।
                    </span>
                  </div>
                )}

                {/* Inline Bangla Error Alert */}
                {visibleError && !lockout.locked && (
                  <div
                    role="alert"
                    className="mb-5 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-xs sm:text-sm font-medium text-[#B53714] dark:text-[#FFB09A] flex items-start gap-2.5"
                  >
                    <ShieldAlert
                      className="h-4 w-4 shrink-0 mt-0.5 text-[#E4572E]"
                      strokeWidth={2}
                    />
                    <span>{visibleError}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                  {/* Email Field */}
                  <div>
                    <label
                      htmlFor="admin-login-email"
                      className="block text-xs sm:text-sm font-semibold text-[#1B3D36] dark:text-[#E7F0ED] mb-1.5"
                    >
                      ইমেইল
                    </label>
                    <div className="relative">
                      <Mail
                        className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-[18px] w-[18px] text-[#4C7169] dark:text-[#B9CFC9]/75"
                        strokeWidth={1.8}
                      />
                      <input
                        id="admin-login-email"
                        type="email"
                        autoComplete="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="admin@domain.com"
                        className="w-full min-h-[48px] rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0]/70 dark:bg-[#06231E]/85 pl-11 pr-4 py-3 text-sm text-[#06231E] dark:text-[#FAF6F0] placeholder:text-[#4C7169]/55 dark:placeholder:text-[#B9CFC9]/45 focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426] focus:ring-2 focus:ring-[#0E6B5C]/18 dark:focus:ring-[#E9A426]/22 transition-colors"
                      />
                    </div>
                  </div>

                  {/* Password Field */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="admin-login-password"
                        className="block text-xs sm:text-sm font-semibold text-[#1B3D36] dark:text-[#E7F0ED]"
                      >
                        পাসওয়ার্ড
                      </label>
                      <button
                        type="button"
                        onClick={handleOpenForgot}
                        className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer whitespace-nowrap"
                      >
                        ভুলে গেছেন?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock
                        className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-[18px] w-[18px] text-[#4C7169] dark:text-[#B9CFC9]/75"
                        strokeWidth={1.8}
                      />
                      <input
                        id="admin-login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        onKeyUp={handleCapsCheck}
                        onKeyDown={handleCapsCheck}
                        onBlur={() => setCapsLockOn(false)}
                        placeholder="••••••••"
                        className="w-full min-h-[48px] rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0]/70 dark:bg-[#06231E]/85 pl-11 pr-12 py-3 text-sm text-[#06231E] dark:text-[#FAF6F0] placeholder:text-[#4C7169]/55 dark:placeholder:text-[#B9CFC9]/45 focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426] focus:ring-2 focus:ring-[#0E6B5C]/18 dark:focus:ring-[#E9A426]/22 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                        className="absolute inset-y-0 right-0 flex items-center justify-center min-w-[44px] px-3 text-[#4C7169] dark:text-[#B9CFC9] hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="h-[18px] w-[18px]" strokeWidth={1.8} />
                        ) : (
                          <Eye className="h-[18px] w-[18px]" strokeWidth={1.8} />
                        )}
                      </button>
                    </div>

                    {/* Caps Lock Hint */}
                    {capsLockOn && (
                      <p
                        role="status"
                        className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#B87708] dark:text-[#E9A426]"
                      >
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                        <span>Caps Lock চালু আছে</span>
                      </p>
                    )}
                  </div>

                  {pendingGoogleLink && (
                    <div className="rounded-xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 bg-[#0E6B5C]/[0.06] dark:bg-[#E9A426]/10 px-3.5 py-2.5 text-xs text-[#06231E] dark:text-[#FAF6F0] flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <Link2 className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" />
                        <span>পাসওয়ার্ড দিয়ে Google যুক্ত করুন</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingGoogleLink(null);
                          setErrorMessage(null);
                        }}
                        className="text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer shrink-0"
                      >
                        বাতিল
                      </button>
                    </div>
                  )}

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={submitting || googleSubmitting || lockout.locked}
                    className="xona-btn-primary w-full min-h-[50px] py-3.5 text-[15px] mt-2 cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.2} />
                        <span>{pendingGoogleLink ? 'যুক্ত করা হচ্ছে...' : 'যাচাই হচ্ছে...'}</span>
                      </>
                    ) : lockout.locked ? (
                      <>
                        <Lock className="h-4 w-4" strokeWidth={2} />
                        <span className="xona-digits">
                          {toBanglaNumber(lockout.remainingSeconds)} সেকেন্ড অপেক্ষা করুন
                        </span>
                      </>
                    ) : (
                      <>
                        <span>{pendingGoogleLink ? 'প্রবেশ ও Google যুক্ত করুন' : 'প্রবেশ করুন'}</span>
                        <ArrowRight className="h-4 w-4" strokeWidth={2.2} />
                      </>
                    )}
                  </button>
                </form>

                <div className="my-5 flex items-center gap-3 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
                  <div className="h-px flex-1 bg-[#0E6B5C]/14 dark:bg-[#FAF6F0]/12" />
                  <span>অথবা</span>
                  <div className="h-px flex-1 bg-[#0E6B5C]/14 dark:bg-[#FAF6F0]/12" />
                </div>

                <GoogleAuthButton
                  onClick={() => void handleGoogleAdminSignIn()}
                  loading={googleSubmitting}
                  disabled={submitting || lockout.locked}
                />

                {/* Small Secure Note */}
                <p className="mt-6 pt-5 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-center gap-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]/80">
                  <Lock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" strokeWidth={2} />
                  <span>সুরক্ষিত ও এনক্রিপ্টেড প্রবেশ</span>
                </p>
              </div>
            ) : (
              /* MINIMAL FORGOT PASSWORD VIEW */
              <div className="mt-6 space-y-4">
                {resetError && (
                  <div
                    role="alert"
                    className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-xs sm:text-sm font-medium text-[#B53714] dark:text-[#FFB09A] flex items-start gap-2.5"
                  >
                    <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-[#E4572E]" strokeWidth={2} />
                    <span>{resetError}</span>
                  </div>
                )}

                {resetSuccess && (
                  <div
                    role="status"
                    className="rounded-2xl border border-[#2FBF71]/40 bg-[#2FBF71]/10 px-4 py-3 text-xs sm:text-sm font-medium text-[#177442] dark:text-[#8DF3BA] flex items-start gap-2.5"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[#2FBF71]" strokeWidth={2} />
                    <span>{resetSuccess}</span>
                  </div>
                )}

                <form onSubmit={handleResetSubmit} className="space-y-4" noValidate>
                  <div>
                    <label
                      htmlFor="admin-reset-email"
                      className="block text-xs sm:text-sm font-semibold text-[#1B3D36] dark:text-[#E7F0ED] mb-1.5"
                    >
                      ইমেইল
                    </label>
                    <div className="relative">
                      <Mail
                        className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-[18px] w-[18px] text-[#4C7169] dark:text-[#B9CFC9]/75"
                        strokeWidth={1.8}
                      />
                      <input
                        id="admin-reset-email"
                        type="email"
                        autoComplete="email"
                        required
                        value={resetEmail}
                        onChange={(e) => setResetEmail(e.target.value)}
                        placeholder="admin@domain.com"
                        className="w-full min-h-[48px] rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-[#FAF6F0]/70 dark:bg-[#06231E]/85 pl-11 pr-4 py-3 text-sm text-[#06231E] dark:text-[#FAF6F0] placeholder:text-[#4C7169]/55 dark:placeholder:text-[#B9CFC9]/45 focus:outline-none focus:border-[#0E6B5C] dark:focus:border-[#E9A426] focus:ring-2 focus:ring-[#0E6B5C]/18 dark:focus:ring-[#E9A426]/22 transition-colors"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={resetSending}
                    className="xona-btn-primary w-full min-h-[50px] py-3.5 text-[15px] cursor-pointer"
                  >
                    {resetSending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.2} />
                        <span>পাঠানো হচ্ছে...</span>
                      </>
                    ) : (
                      <>
                        <KeyRound className="h-4 w-4" strokeWidth={2} />
                        <span>রিসেট লিংক পাঠান</span>
                      </>
                    )}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={() => setForgotMode(false)}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>লগইনে ফিরে যান</span>
                </button>
              </div>
            )}
          </section>

          {/* Subtle single-line link only if merchant session is also active */}
          {merchantUser && (
            <Link
              to="/app"
              className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors"
            >
              <span>মার্চেন্ট প্যানেলে ফিরুন</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
            </Link>
          )}
        </main>
        <footer className="relative z-10 px-4 pb-6 pt-4">
          <DevelopedByFooter />
        </footer>
      </div>
    </div>
  );
}
