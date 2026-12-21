import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  RotateCcw,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { GoogleAuthButton } from '../components/auth/GoogleAuthButton';
import { AuthSplitShell } from '../components/AuthSplitShell';
import { CompleteMerchantProfileForm } from '../components/CompleteMerchantProfileForm';
import { DEMO_LAST_SESSION_STORAGE_KEY } from '../components/DemoCallModal';
import { TotpChallengeScreen } from '../components/TotpChallengeScreen';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { extractPendingGoogleLink } from '../lib/authLinking';
import { extractReturnTo } from '../lib/authRouting';
import { formatBnNumber } from '../lib/billingUtils';
import { db, translateAuthError } from '../lib/firebase';
import { BUSINESS_TYPE_OPTIONS } from '../lib/launchDefaults';
import { normalizeBdPhone } from '../lib/sipUtils';

export function SignupPage() {
  const { siteName, launchSettings, trialMinutes: resolvedTrial } = useSiteSettings();
  const {
    signUp,
    signIn,
    signInWithGoogle,
    completeMerchantProfile,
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

  const [name, setName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [phone, setPhone] = useState('');
  const [businessType, setBusinessType] = useState(BUSINESS_TYPE_OPTIONS[0]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [signingInExisting, setSigningInExisting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [existingEmailConflict, setExistingEmailConflict] = useState(false);
  const [retryableError, setRetryableError] = useState(false);

  const trialMinutes = Math.max(0, resolvedTrial || 0);

  useEffect(() => {
    if (
      authReady &&
      !profileLoading &&
      !totpConfigLoading &&
      user &&
      userLink &&
      !totpRequired &&
      !submitting &&
      !signingInExisting
    ) {
      navigate(returnTo, { replace: true });
    }
  }, [
    authReady,
    profileLoading,
    totpConfigLoading,
    user,
    userLink,
    totpRequired,
    submitting,
    signingInExisting,
    returnTo,
    navigate,
  ]);

  const markDemoAttribution = async () => {
    try {
      const lastDemoSessionId = window.localStorage.getItem(DEMO_LAST_SESSION_STORAGE_KEY);
      if (lastDemoSessionId && /^[a-zA-Z0-9_-]{8,128}$/.test(lastDemoSessionId)) {
        await setDoc(
          doc(db, 'demoSessions', lastDemoSessionId),
          {
            convertedToSignup: true,
            convertedAt: serverTimestamp(),
          },
          { merge: true },
        );
        window.localStorage.removeItem(DEMO_LAST_SESSION_STORAGE_KEY);
      }
    } catch {
      // Non-blocking attribution update
    }
  };

  const runSignup = async () => {
    setErrorMessage(null);
    setExistingEmailConflict(false);
    setRetryableError(false);

    if (name.trim().length < 2) {
      setErrorMessage('আপনার পূর্ণ নাম লিখুন।');
      return;
    }
    if (businessName.trim().length < 2) {
      setErrorMessage('আপনার ব্যবসার নাম লিখুন।');
      return;
    }

    const phoneCheck = normalizeBdPhone(phone);
    if (!phoneCheck.valid) {
      setErrorMessage(
        phoneCheck.error || 'সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নাম্বার লিখুন (যেমন: 017XXXXXXXX)।',
      );
      return;
    }

    if (!businessType.trim()) {
      setErrorMessage('আপনার ব্যবসার ধরন নির্বাচন করুন।');
      return;
    }

    if (!email.trim() || !email.includes('@')) {
      setErrorMessage('সঠিক ইমেইল ঠিকানা লিখুন।');
      return;
    }
    if (password.length < 6) {
      setErrorMessage('পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।');
      return;
    }
    if (!termsAccepted) {
      setErrorMessage('অ্যাকাউন্ট খুলতে শর্তাবলী ও গোপনীয়তা নীতিতে সম্মতি দিন।');
      return;
    }

    setSubmitting(true);
    try {
      await signUp({
        name,
        businessName,
        phone: phoneCheck.normalized,
        businessType,
        email,
        password,
      });
      await markDemoAttribution();
      navigate(returnTo, { replace: true });
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      const msg = translateAuthError(err);
      setErrorMessage(msg);
      if (code === 'auth/email-already-in-use') {
        setExistingEmailConflict(true);
      } else if (
        code === 'operation_timeout' ||
        code === 'auth/timeout' ||
        code === 'auth/network-request-failed' ||
        code === 'unavailable'
      ) {
        setRetryableError(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSignup();
  };

  const handleSignInExistingAndComplete = async () => {
    if (!email.trim() || !password) {
      setErrorMessage('লগইন করতে আপনার ইমেইল ও পাসওয়ার্ড লিখুন অথবা নিচের লগইন লিংক ব্যবহার করুন।');
      return;
    }

    setSigningInExisting(true);
    setErrorMessage(null);
    setRetryableError(false);
    try {
      const res = await signIn(email, password);
      if (res.totpRequired) {
        return;
      }

      if (res.needsProfileSetup) {
        const phoneCheck = normalizeBdPhone(phone);
        if (
          name.trim().length >= 2 &&
          businessName.trim().length >= 2 &&
          businessType.trim() &&
          phoneCheck.valid
        ) {
          await completeMerchantProfile({
            name: name.trim(),
            businessName,
            phone: phoneCheck.normalized,
            businessType,
          });
          await markDemoAttribution();
          navigate(returnTo, { replace: true });
          return;
        }
        // Otherwise user is now signed in without userLink; SignupPage renders CompleteMerchantProfileForm automatically
        return;
      }

      navigate(returnTo, { replace: true });
    } catch (err) {
      setErrorMessage(translateAuthError(err));
    } finally {
      setSigningInExisting(false);
    }
  };

  const handleGoogleSignUp = async () => {
    setErrorMessage(null);
    setExistingEmailConflict(false);
    setRetryableError(false);
    setGoogleSubmitting(true);
    try {
      const res = await signInWithGoogle();
      if (!res.totpRequired && !res.needsProfileSetup) {
        await markDemoAttribution();
        navigate(returnTo, { replace: true });
      }
      // If needsProfileSetup is true, SignupPage renders CompleteMerchantProfileForm automatically
    } catch (err) {
      const pending = extractPendingGoogleLink(err);
      if (pending) {
        setEmail(pending.email);
        setExistingEmailConflict(true);
        setErrorMessage(
          `${pending.email} ইমেইলে আগেই অ্যাকাউন্ট খোলা আছে। লগইন পেজ থেকে পাসওয়ার্ড দিয়ে প্রবেশ করলে Google একই অ্যাকাউন্টে যুক্ত হবে।`,
        );
      } else {
        setErrorMessage(translateAuthError(err));
      }
    } finally {
      setGoogleSubmitting(false);
    }
  };

  if (authReady && !totpConfigLoading && user && totpRequired) {
    return (
      <TotpChallengeScreen
        scope="merchant"
        portalLabel="দুই-ধাপের যাচাই (2FA)"
        onSuccess={() => navigate(returnTo, { replace: true })}
      />
    );
  }

  // Signed-in user without a merchant profile -> show "ব্যবসার প্রোফাইল সম্পূর্ণ করুন" instead of dead-end
  if (
    authReady &&
    !profileLoading &&
    !totpConfigLoading &&
    user &&
    !userLink &&
    !totpRequired &&
    !submitting &&
    !signingInExisting
  ) {
    return (
      <AuthSplitShell
        orbHeadline="কয়েক মিনিটেই চালু করুন আপনার AI কল সেন্টার"
        orbSubline={`আপনার অ্যাকাউন্ট তৈরি রয়েছে — কেবল ব্যবসার তথ্য যুক্ত করলেই ${siteName} প্যানেল চালু হবে।`}
      >
        <CompleteMerchantProfileForm
          returnTo={returnTo}
          initialName={name}
          initialBusinessName={businessName}
          initialPhone={phone}
          initialBusinessType={businessType}
          onCompleted={() => {
            void markDemoAttribution().finally(() => {
              navigate(returnTo, { replace: true });
            });
          }}
        />
      </AuthSplitShell>
    );
  }

  const loginLinkTarget = (() => {
    const params = new URLSearchParams();
    if (returnTo !== '/app') params.set('returnTo', returnTo);
    if (email.trim()) params.set('email', email.trim());
    const qs = params.toString();
    return qs ? `/login?${qs}` : '/login';
  })();

  return (
    <AuthSplitShell
      orbHeadline="কয়েক মিনিটেই চালু করুন আপনার AI কল সেন্টার"
      orbSubline={
        trialMinutes > 0
          ? `${siteName}-তে অ্যাকাউন্ট খুললেই সাথে সাথে ${formatBnNumber(trialMinutes)} মিনিট ফ্রি ট্রায়াল পাবেন প্রথম টেস্ট কলের জন্য।`
          : `${siteName}-তে অ্যাকাউন্ট খুললেই আপনার ব্যবসার জন্য সম্পূর্ণ আলাদা ও সুরক্ষিত ওয়ার্কস্পেস তৈরি হবে।`
      }
    >
      <div>
        <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          নতুন অ্যাকাউন্ট খুলুন
        </h1>
        <p className="mt-2 text-sm text-[#42665E] dark:text-[#B9CFC9]">
          নিচের তথ্য দিয়ে আপনার ব্যবসার প্যানেল তৈরি করুন।
        </p>

        {launchSettings.maintenanceMode && (
          <div className="mt-4 rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/12 px-4 py-3 text-xs sm:text-sm text-[#7A5106] dark:text-[#F8D186] flex items-start gap-2.5">
            <Wrench className="h-4 w-4 shrink-0 mt-0.5 text-[#E9A426]" strokeWidth={2} />
            <span>{launchSettings.maintenanceText}</span>
          </div>
        )}

        {trialMinutes > 0 && (
          <div className="mt-4 rounded-2xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 px-4 py-2.5 flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#177442] dark:text-[#7CE8AB]">
            <Sparkles className="h-4 w-4 text-[#2FBF71] shrink-0" strokeWidth={2} />
            <span className="xona-digits">
              সাইনআপে {formatBnNumber(trialMinutes)} মিনিট ফ্রি টেস্ট ব্যালান্স — প্রথম কল এখনই পরীক্ষা করতে পারবেন
            </span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-5 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] space-y-3"
          >
            <p>{errorMessage}</p>

            {existingEmailConflict && (
              <div className="rounded-xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 bg-white/85 dark:bg-[#06231E]/80 p-3 space-y-2.5 text-[#06231E] dark:text-[#FAF6F0]">
                <p className="text-xs font-semibold">
                  এই ইমেইলে আগেই অ্যাকাউন্ট থাকলে সরাসরি লগইন করে ব্যবসার প্রোফাইল সম্পূর্ণ বা ড্যাশবোর্ডে প্রবেশ করুন:
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={signingInExisting || submitting}
                    onClick={() => void handleSignInExistingAndComplete()}
                    className="xona-btn-primary px-4 py-2 text-xs cursor-pointer"
                  >
                    {signingInExisting ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                        <span>লগইন হচ্ছে...</span>
                      </>
                    ) : (
                      <>
                        <LogIn className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>লগইন করে প্রোফাইল সম্পূর্ণ করুন</span>
                      </>
                    )}
                  </button>
                  <Link
                    to={loginLinkTarget}
                    state={{ from: returnTo, email: email.trim() }}
                    className="xona-btn-secondary px-3.5 py-2 text-xs"
                  >
                    লগইন পেজে যান
                  </Link>
                </div>
              </div>
            )}

            {retryableError && (
              <div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void runSignup()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E4572E]/40 bg-white/80 dark:bg-[#06231E]/75 px-3.5 py-1.5 text-xs font-semibold text-[#B53714] dark:text-[#FFB09A] hover:border-[#E4572E] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                  <span>আবার চেষ্টা করুন</span>
                </button>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 space-y-4">
          <GoogleAuthButton
            onClick={() => void handleGoogleSignUp()}
            loading={googleSubmitting}
            disabled={submitting || signingInExisting}
          />
          <div className="flex items-center gap-3 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
            <div className="h-px flex-1 bg-[#0E6B5C]/14 dark:bg-[#FAF6F0]/12" />
            <span>অথবা ইমেইল দিয়ে</span>
            <div className="h-px flex-1 bg-[#0E6B5C]/14 dark:bg-[#FAF6F0]/12" />
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="signup-name"
                className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                আপনার নাম
              </label>
              <input
                id="signup-name"
                type="text"
                autoComplete="name"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="যেমন: তানভীর আহমেদ"
                className="xona-input"
              />
            </div>

            <div>
              <label
                htmlFor="signup-phone"
                className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                মোবাইল নাম্বার
              </label>
              <input
                id="signup-phone"
                type="tel"
                autoComplete="tel"
                required
                maxLength={20}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="017XXXXXXXX"
                className="xona-input font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="signup-business"
                className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                ব্যবসার নাম
              </label>
              <input
                id="signup-business"
                type="text"
                autoComplete="organization"
                required
                maxLength={120}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="যেমন: আরণ্যক লাইফস্টাইল"
                className="xona-input"
              />
            </div>

            <div>
              <label
                htmlFor="signup-business-type"
                className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                ব্যবসার ধরন
              </label>
              <select
                id="signup-business-type"
                value={businessType}
                onChange={(e) => setBusinessType(e.target.value)}
                className="xona-input"
              >
                {BUSINESS_TYPE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="signup-email"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              ইমেইল
            </label>
            <input
              id="signup-email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (existingEmailConflict) setExistingEmailConflict(false);
              }}
              placeholder="owner@business.com"
              className="xona-input"
            />
          </div>

          <div>
            <label
              htmlFor="signup-password"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              পাসওয়ার্ড
            </label>
            <div className="relative">
              <input
                id="signup-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="কমপক্ষে ৬ অক্ষর"
                className="xona-input pr-11"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                className="absolute inset-y-0 right-0 flex items-center px-3.5 text-[#4C7169] hover:text-[#0E6B5C] dark:text-[#B9CFC9] dark:hover:text-[#E9A426] cursor-pointer"
              >
                {showPassword ? <EyeOff className="h-4 w-4" strokeWidth={1.8} /> : <Eye className="h-4 w-4" strokeWidth={1.8} />}
              </button>
            </div>
          </div>

          <label className="flex items-start gap-2.5 pt-1 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] cursor-pointer">
            <input
              type="checkbox"
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#0E6B5C]/40 accent-[#0E6B5C] shrink-0 cursor-pointer"
            />
            <span>
              আমি{' '}
              <Link
                to="/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline"
              >
                ব্যবহারের শর্তাবলী
              </Link>{' '}
              এবং{' '}
              <Link
                to="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline"
              >
                গোপনীয়তা নীতি
              </Link>{' '}
              পড়েছি এবং মেনে নিচ্ছি।
            </span>
          </label>

          <button
            type="submit"
            disabled={submitting || signingInExisting}
            className="xona-btn-primary w-full py-3.5 text-sm mt-2 cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                <span>অ্যাকাউন্ট তৈরি হচ্ছে...</span>
              </>
            ) : (
              <>
                <span>অ্যাকাউন্ট খুলুন</span>
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-[#42665E] dark:text-[#B9CFC9]">
          আগে থেকেই অ্যাকাউন্ট আছে?{' '}
          <Link
            to={loginLinkTarget}
            state={{ from: returnTo, email: email.trim() }}
            className="font-semibold text-[#0E6B5C] hover:underline dark:text-[#E9A426]"
          >
            লগইন করুন
          </Link>
        </p>
      </div>
    </AuthSplitShell>
  );
}
