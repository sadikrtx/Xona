import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Link2, Loader2, Lock, LogIn, Wrench } from 'lucide-react';
import { GoogleAuthButton } from '../components/auth/GoogleAuthButton';
import { AuthSplitShell } from '../components/AuthSplitShell';
import { TotpChallengeScreen } from '../components/TotpChallengeScreen';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { extractPendingGoogleLink, type PendingGoogleLink } from '../lib/authLinking';
import { extractReturnTo } from '../lib/authRouting';
import { translateAuthError } from '../lib/firebase';
import {
  clearLoginFailures,
  getLockoutState,
  recordLoginFailure,
  type LockoutState,
} from '../lib/securityUtils';
import { toBanglaNumber } from '../types/xona';

export function LoginPage() {
  const { siteName, launchSettings } = useSiteSettings();
  const {
    signIn,
    signInWithGoogle,
    completeGoogleLinkWithPassword,
    sendPasswordReset,
    user,
    userLink,
    authReady,
    profileLoading,
    totpRequired,
    totpConfigLoading,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = extractReturnTo(location.search, location.state);
  const prefillEmail = (() => {
    const params = new URLSearchParams(location.search);
    const fromQuery = params.get('email') || '';
    const fromState =
      location.state && typeof location.state === 'object' && 'email' in location.state
        ? String((location.state as { email?: unknown }).email || '')
        : '';
    return (fromQuery || fromState).trim();
  })();

  const [email, setEmail] = useState(prefillEmail);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [pendingGoogleLink, setPendingGoogleLink] = useState<PendingGoogleLink | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lockout, setLockout] = useState<LockoutState>(() => getLockoutState('merchant'));

  const [forgotMode, setForgotMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSending, setResetSending] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);

  useEffect(() => {
    setLockout(getLockoutState('merchant', email));
  }, [email]);

  useEffect(() => {
    if (!lockout.locked) return;
    const timer = window.setInterval(() => {
      setLockout(getLockoutState('merchant', email));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockout.locked, email]);

  useEffect(() => {
    if (
      authReady &&
      !profileLoading &&
      !totpConfigLoading &&
      user &&
      !totpRequired &&
      !submitting
    ) {
      if (userLink) {
        navigate(returnTo, { replace: true });
      } else {
        const target =
          returnTo !== '/app'
            ? `/complete-profile?returnTo=${encodeURIComponent(returnTo)}`
            : '/complete-profile';
        navigate(target, { replace: true });
      }
    }
  }, [
    authReady,
    profileLoading,
    totpConfigLoading,
    user,
    userLink,
    totpRequired,
    submitting,
    returnTo,
    navigate,
  ]);

  if (authReady && !totpConfigLoading && user && totpRequired) {
    return (
      <TotpChallengeScreen
        scope="merchant"
        portalLabel="দুই-ধাপের যাচাই (2FA)"
        onSuccess={() => navigate(returnTo, { replace: true })}
      />
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const activeLock = getLockoutState('merchant', email);
    if (activeLock.locked) {
      setLockout(activeLock);
      setErrorMessage(
        `একাধিক ভুল প্রচেষ্টার কারণে লগইন সাময়িক স্থগিত। ${toBanglaNumber(activeLock.remainingSeconds)} সেকেন্ড পর আবার চেষ্টা করুন।`,
      );
      return;
    }

    if (!email.trim()) {
      setErrorMessage('আপনার ইমেইল ঠিকানা লিখুন।');
      return;
    }
    if (!password) {
      setErrorMessage('আপনার পাসওয়ার্ড লিখুন।');
      return;
    }

    setSubmitting(true);
    try {
      const targetEmail = pendingGoogleLink ? pendingGoogleLink.email : email;
      const result = pendingGoogleLink
        ? await completeGoogleLinkWithPassword(
            pendingGoogleLink.email,
            password,
            pendingGoogleLink.credential,
          )
        : await signIn(targetEmail, password);
      setPendingGoogleLink(null);
      clearLoginFailures('merchant', targetEmail);
      setLockout(getLockoutState('merchant', targetEmail));
      if (!result.totpRequired) {
        if (result.needsProfileSetup) {
          const target =
            returnTo !== '/app'
              ? `/complete-profile?returnTo=${encodeURIComponent(returnTo)}`
              : '/complete-profile';
          navigate(target, { replace: true });
        } else {
          navigate(returnTo, { replace: true });
        }
      }
    } catch (err) {
      const nextLock = recordLoginFailure('merchant', email);
      setLockout(nextLock);
      if (nextLock.locked) {
        setErrorMessage(
          `অতিরিক্ত ভুল প্রচেষ্টার কারণে লগইন সাময়িক ব্লক করা হয়েছে। ${toBanglaNumber(nextLock.remainingSeconds)} সেকেন্ড পর চেষ্টা করুন।`,
        );
      } else {
        setErrorMessage(translateAuthError(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setPendingGoogleLink(null);
    setGoogleSubmitting(true);
    try {
      const result = await signInWithGoogle();
      if (!result.totpRequired) {
        if (result.needsProfileSetup) {
          const target =
            returnTo !== '/app'
              ? `/complete-profile?returnTo=${encodeURIComponent(returnTo)}`
              : '/complete-profile';
          navigate(target, { replace: true });
        } else {
          navigate(returnTo, { replace: true });
        }
      }
    } catch (err) {
      const pending = extractPendingGoogleLink(err);
      if (pending) {
        setPendingGoogleLink(pending);
        setEmail(pending.email);
        setErrorMessage(
          `${pending.email} ইমেইলে আগেই পাসওয়ার্ড অ্যাকাউন্ট খোলা আছে। নিচে আপনার পাসওয়ার্ড দিয়ে লগইন করলে Google একই অ্যাকাউন্টে যুক্ত হবে।`,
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
      await sendPasswordReset(targetEmail);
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
    <AuthSplitShell
      orbHeadline="প্রতিটি কাস্টমার কল ধরুন, ২৪ ঘণ্টা বাংলায়"
      orbSubline={`আপনার ${siteName} প্যানেলে প্রবেশ করে ব্যবসার কল ও মিনিট ব্যালান্স পরিচালনা করুন।`}
    >
      <div>
        <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          {forgotMode ? 'পাসওয়ার্ড রিসেট' : 'লগইন করুন'}
        </h1>
        <p className="mt-2 text-sm text-[#42665E] dark:text-[#B9CFC9]">
          {forgotMode
            ? `আপনার ${siteName} অ্যাকাউন্টের ইমেইল লিখুন — পাসওয়ার্ড পরিবর্তনের লিংক পাঠানো হবে।`
            : `আপনার ${siteName} অ্যাকাউন্টের ইমেইল ও পাসওয়ার্ড দিন।`}
        </p>

        {launchSettings.maintenanceMode && (
          <div className="mt-4 rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-4 py-3 text-xs sm:text-sm text-[#7A5106] dark:text-[#F8D186] flex items-start gap-2.5">
            <Wrench className="h-4 w-4 shrink-0 mt-0.5 text-[#E9A426]" strokeWidth={2} />
            <span>{launchSettings.maintenanceText}</span>
          </div>
        )}

        {!forgotMode ? (
          <>
            {lockout.locked && (
              <div
                role="alert"
                className="mt-5 rounded-2xl border border-[#E9A426]/50 bg-[#E9A426]/12 px-4 py-3 text-sm text-[#7A5106] dark:text-[#F8D186] flex items-start gap-2.5"
              >
                <Lock className="h-4 w-4 shrink-0 mt-0.5 text-[#E9A426]" strokeWidth={2} />
                <span>
                  নিরাপত্তার জন্য সাময়িক বিরতি: {toBanglaNumber(lockout.remainingSeconds)} সেকেন্ড অপেক্ষা করুন।
                </span>
              </div>
            )}

            {errorMessage && !lockout.locked && (
              <div
                role="alert"
                className="mt-5 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A]"
              >
                {errorMessage}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  ইমেইল
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@business.com"
                  className="xona-input"
                />
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0]"
                  >
                    পাসওয়ার্ড
                  </label>
                  <button
                    type="button"
                    onClick={handleOpenForgot}
                    className="text-xs font-semibold text-[#0E6B5C] hover:underline dark:text-[#E9A426] cursor-pointer"
                  >
                    পাসওয়ার্ড ভুলে গেছেন?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="xona-input pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                    className="absolute inset-y-0 right-0 flex items-center px-3.5 text-[#4C7169] hover:text-[#0E6B5C] dark:text-[#B9CFC9] dark:hover:text-[#E9A426] cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" strokeWidth={1.8} />
                    ) : (
                      <Eye className="h-4 w-4" strokeWidth={1.8} />
                    )}
                  </button>
                </div>
              </div>

              {pendingGoogleLink && (
                <div className="rounded-xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 bg-[#0E6B5C]/[0.06] dark:bg-[#E9A426]/10 px-3.5 py-2.5 text-xs text-[#06231E] dark:text-[#FAF6F0] flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <Link2 className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0" />
                    <span>পাসওয়ার্ড যাচাই করে Google যুক্ত করুন</span>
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

              <button
                type="submit"
                disabled={submitting || googleSubmitting || lockout.locked}
                className="xona-btn-primary w-full py-3.5 text-sm mt-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>{pendingGoogleLink ? 'যুক্ত করা হচ্ছে...' : 'প্রবেশ করা হচ্ছে...'}</span>
                  </>
                ) : lockout.locked ? (
                  <>
                    <Lock className="h-4 w-4" strokeWidth={2} />
                    <span>{toBanglaNumber(lockout.remainingSeconds)} সেকেন্ড অপেক্ষা করুন</span>
                  </>
                ) : (
                  <>
                    {pendingGoogleLink ? (
                      <Link2 className="h-4 w-4" strokeWidth={2} />
                    ) : (
                      <LogIn className="h-4 w-4" strokeWidth={2} />
                    )}
                    <span>{pendingGoogleLink ? 'লগইন ও Google যুক্ত করুন' : 'লগইন'}</span>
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
              onClick={() => void handleGoogleSignIn()}
              loading={googleSubmitting}
              disabled={submitting || lockout.locked}
            />

            <p className="mt-6 text-center text-sm text-[#42665E] dark:text-[#B9CFC9]">
              নতুন অ্যাকাউন্ট খুলতে চান?{' '}
              <Link
                to={
                  returnTo !== '/app'
                    ? `/signup?returnTo=${encodeURIComponent(returnTo)}`
                    : '/signup'
                }
                state={{ from: returnTo }}
                className="font-semibold text-[#0E6B5C] hover:underline dark:text-[#E9A426]"
              >
                শুরু করুন
              </Link>
            </p>
          </>
        ) : (
          <div className="mt-6 space-y-4">
            {resetError && (
              <div
                role="alert"
                className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A]"
              >
                {resetError}
              </div>
            )}

            {resetSuccess && (
              <div
                role="status"
                className="rounded-2xl border border-[#2FBF71]/45 bg-[#2FBF71]/12 px-4 py-3 text-sm text-[#177443] dark:text-[#8DF3BA] flex items-start gap-2.5"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                <span>{resetSuccess}</span>
              </div>
            )}

            <form onSubmit={handleResetSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="login-reset-email"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  ইমেইল
                </label>
                <input
                  id="login-reset-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="name@business.com"
                  className="xona-input"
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
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 px-4 py-2.5 text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] hover:border-[#0E6B5C] dark:hover:border-[#E9A426] transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
              <span>লগইনে ফিরে যান</span>
            </button>
          </div>
        )}
      </div>
    </AuthSplitShell>
  );
}
