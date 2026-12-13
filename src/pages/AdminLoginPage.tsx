import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { BrandWordmark } from '../components/BrandWordmark';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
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
  const { siteName } = useSiteSettings();
  const {
    user: merchantUser,
    signInAdmin,
    sendAdminPasswordReset,
    adminLoginNotice,
    clearAdminLoginNotice,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    clearAdminLoginNotice();

    const activeLock = getLockoutState('admin', email);
    if (activeLock.locked) {
      setLockout(activeLock);
      setErrorMessage(
        `একাধিক ব্যর্থ প্রচেষ্টার কারণে অ্যাডমিন লগইন সাময়িক স্থগিত। ${toBanglaNumber(activeLock.remainingSeconds)} সেকেন্ড অপেক্ষা করুন।`,
      );
      return;
    }

    if (!email.trim()) {
      setErrorMessage('অ্যাডমিন ইমেইল ঠিকানা লিখুন।');
      return;
    }
    if (!password) {
      setErrorMessage('আপনার পাসওয়ার্ড লিখুন।');
      return;
    }

    setSubmitting(true);
    try {
      const result = await signInAdmin(email, password);
      if (result.deniedAdmin || !result.isSuperAdmin) {
        const nextLock = recordLoginFailure('admin', email);
        setLockout(nextLock);
        setErrorMessage(
          'এই অ্যাকাউন্টটি সুপার অ্যাডমিন অনুমোদিত নয়। কেবল অনুমোদিত অ্যাডমিন ইমেইল প্রবেশ করতে পারবে।',
        );
      } else {
        clearLoginFailures('admin', email);
        setLockout(getLockoutState('admin', email));
      }
    } catch (err) {
      const nextLock = recordLoginFailure('admin', email);
      setLockout(nextLock);
      if (nextLock.locked) {
        setErrorMessage(
          `অতিরিক্ত ভুল প্রচেষ্টার কারণে অ্যাডমিন লগইন সাময়িক ব্লক করা হয়েছে। ${toBanglaNumber(nextLock.remainingSeconds)} সেকেন্ড পর চেষ্টা করুন।`,
        );
      } else {
        setErrorMessage(translateAuthError(err));
      }
    } finally {
      setSubmitting(false);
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
      setResetSuccess(
        `${targetEmail} ঠিকানায় পাসওয়ার্ড রিসেট ইমেইল পাঠানো হয়েছে। আপনার ইনবক্স বা স্প্যাম ফোল্ডার দেখুন।`,
      );
    } catch (err) {
      setResetError(translateAuthError(err));
    } finally {
      setResetSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#06231E] text-[#FAF6F0] flex flex-col justify-between relative overflow-hidden">
      {/* Subtle Architectural Command Grid + Marigold Spotlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 68% 50% at 50% 0%, rgba(233, 164, 38, 0.14) 0%, rgba(14, 107, 92, 0.18) 46%, rgba(6, 35, 30, 0.98) 82%)',
        }}
      />

      {/* Minimal Top Bar */}
      <header className="relative z-10 w-full px-4 sm:px-8 h-16 flex items-center justify-between max-w-5xl mx-auto">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandWordmark className="text-xl sm:text-2xl" />
          <span className="h-4 w-[1px] bg-[#FAF6F0]/18 shrink-0" aria-hidden="true" />
          <span className="text-[11px] font-semibold tracking-wide text-[#E9A426] whitespace-nowrap">
            Admin Console
          </span>
        </div>
        <ThemeToggle />
      </header>

      {/* Centered Command Crest Login Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-6 sm:py-8">
        <section className="w-full max-w-[420px] rounded-[24px] border border-[#E9A426]/28 bg-[#0A2E27]/88 backdrop-blur-xl p-5 sm:p-8 shadow-[0_28px_64px_-16px_rgba(0,0,0,0.65)]">
          {/* Emblem Header */}
          <div className="flex items-center gap-3.5 pb-5 border-b border-[#FAF6F0]/10">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-[#E9A426]/55 bg-[#E9A426]/14 text-[#E9A426] shadow-[0_0_24px_-6px_rgba(233,164,38,0.65)]">
              <ShieldCheck className="h-6 w-6" strokeWidth={1.9} />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-[#E9A426] inline-flex items-center gap-1">
                <Lock className="h-3 w-3" strokeWidth={2.1} />
                <span>সুরক্ষিত অ্যাডমিন পোর্টাল</span>
              </p>
              <h1 className="mt-0.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#FAF6F0]">
                {forgotMode ? 'পাসওয়ার্ড রিসেট' : 'সুপার অ্যাডমিন লগইন'}
              </h1>
            </div>
          </div>

          {merchantUser && (
            <div className="mt-4 rounded-2xl border border-[#0E6B5C]/55 bg-[#0E6B5C]/22 px-3.5 py-2.5 text-xs text-[#CDE7DF] flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words">
                আপনার মার্চেন্ট সেশন ({merchantUser.email || 'সক্রিয়'}) আলাদা ও সুরক্ষিত আছে।
              </span>
              <Link
                to="/app"
                className="shrink-0 font-bold text-[#E9A426] hover:underline whitespace-nowrap"
              >
                মার্চেন্ট প্যানেলে ফিরুন →
              </Link>
            </div>
          )}

          {!forgotMode ? (
            <>
              <p className="mt-4 text-xs sm:text-sm text-[#B9CFC9] leading-relaxed">
                কেবল {siteName}-এর অনুমোদিত সুপার অ্যাডমিন ইমেইল দিয়ে কন্ট্রোল সেন্টারে প্রবেশ করা যাবে।
              </p>

              {lockout.locked && (
                <div
                  role="alert"
                  className="mt-4 rounded-2xl border border-[#E9A426]/55 bg-[#E9A426]/14 px-4 py-3 text-xs sm:text-sm text-[#F8D186] flex items-start gap-2.5"
                >
                  <Lock className="h-4 w-4 shrink-0 mt-0.5 text-[#E9A426]" strokeWidth={2} />
                  <span>
                    অ্যাডমিন নিরাপত্তা বিরতি: {toBanglaNumber(lockout.remainingSeconds)} সেকেন্ড অপেক্ষা করুন।
                  </span>
                </div>
              )}

              {visibleError && !lockout.locked && (
                <div
                  role="alert"
                  className="mt-4 rounded-2xl border border-[#E4572E]/50 bg-[#E4572E]/14 px-4 py-3 text-xs sm:text-sm text-[#FFB09A] flex items-start gap-2.5"
                >
                  <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-[#E4572E]" strokeWidth={2} />
                  <span>{visibleError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
                <div>
                  <label
                    htmlFor="admin-login-email"
                    className="block text-xs sm:text-sm font-medium text-[#FAF6F0] mb-1.5"
                  >
                    অ্যাডমিন ইমেইল
                  </label>
                  <div className="relative">
                    <Mail
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#B9CFC9]/70"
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
                      className="w-full rounded-2xl border border-[#FAF6F0]/18 bg-[#06231E]/85 pl-10 pr-4 py-3 text-sm text-[#FAF6F0] placeholder:text-[#B9CFC9]/45 focus:outline-none focus:border-[#E9A426] focus:ring-2 focus:ring-[#E9A426]/25"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="admin-login-password"
                      className="block text-xs sm:text-sm font-medium text-[#FAF6F0]"
                    >
                      পাসওয়ার্ড
                    </label>
                    <button
                      type="button"
                      onClick={handleOpenForgot}
                      className="text-xs font-semibold text-[#E9A426] hover:underline cursor-pointer"
                    >
                      পাসওয়ার্ড ভুলে গেছেন?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="admin-login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-2xl border border-[#FAF6F0]/18 bg-[#06231E]/85 pl-4 pr-11 py-3 text-sm text-[#FAF6F0] placeholder:text-[#B9CFC9]/45 focus:outline-none focus:border-[#E9A426] focus:ring-2 focus:ring-[#E9A426]/25"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                      className="absolute inset-y-0 right-0 flex items-center px-3.5 text-[#B9CFC9] hover:text-[#E9A426] cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" strokeWidth={1.8} />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={1.8} />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || lockout.locked}
                  className="xona-btn-primary w-full py-3.5 text-sm mt-2 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>যাচাই করা হচ্ছে...</span>
                    </>
                  ) : lockout.locked ? (
                    <>
                      <Lock className="h-4 w-4" strokeWidth={2} />
                      <span>{toBanglaNumber(lockout.remainingSeconds)} সেকেন্ড অপেক্ষা করুন</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4" strokeWidth={2.1} />
                      <span>অ্যাডমিন প্যানেলে প্রবেশ</span>
                    </>
                  )}
                </button>
              </form>
            </>
          ) : (
            /* FORGOT PASSWORD VIEW ON /admin */
            <div className="mt-4 space-y-4">
              <p className="text-xs sm:text-sm text-[#B9CFC9] leading-relaxed">
                আপনার অনুমোদিত সুপার অ্যাডমিন ইমেইল লিখুন — Firebase থেকে পাসওয়ার্ড রিসেট লিংক পাঠানো হবে।
              </p>

              {resetError && (
                <div
                  role="alert"
                  className="rounded-2xl border border-[#E4572E]/50 bg-[#E4572E]/14 px-4 py-3 text-xs sm:text-sm text-[#FFB09A]"
                >
                  {resetError}
                </div>
              )}

              {resetSuccess && (
                <div
                  role="status"
                  className="rounded-2xl border border-[#2FBF71]/45 bg-[#2FBF71]/12 px-4 py-3 text-xs sm:text-sm text-[#8DF3BA] flex items-start gap-2"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                  <span>{resetSuccess}</span>
                </div>
              )}

              <form onSubmit={handleResetSubmit} className="space-y-4" noValidate>
                <div>
                  <label
                    htmlFor="admin-reset-email"
                    className="block text-xs sm:text-sm font-medium text-[#FAF6F0] mb-1.5"
                  >
                    অ্যাডমিন ইমেইল
                  </label>
                  <input
                    id="admin-reset-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="admin@domain.com"
                    className="w-full rounded-2xl border border-[#FAF6F0]/18 bg-[#06231E]/85 px-4 py-3 text-sm text-[#FAF6F0] placeholder:text-[#B9CFC9]/45 focus:outline-none focus:border-[#E9A426] focus:ring-2 focus:ring-[#E9A426]/25"
                  />
                </div>

                <button
                  type="submit"
                  disabled={resetSending}
                  className="xona-btn-primary w-full py-3.5 text-sm cursor-pointer"
                >
                  {resetSending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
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
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-[#FAF6F0]/16 px-4 py-2.5 text-xs font-semibold text-[#B9CFC9] hover:text-[#FAF6F0] hover:border-[#E9A426]/50 transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
                <span>অ্যাডমিন লগইনে ফিরে যান</span>
              </button>
            </div>
          )}
        </section>
      </main>

      <footer className="relative z-10 py-5 px-4 text-center text-[11px] text-[#B9CFC9]/60">
        শুধুমাত্র অনুমোদিত প্রশাসনিক ব্যবহারের জন্য · {siteName}
      </footer>
    </div>
  );
}
