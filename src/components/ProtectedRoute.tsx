import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { Clock, LogOut, RotateCcw, ShieldAlert, UserPlus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { buildLoginRedirectUrl } from '../lib/authRouting';
import {
  DEFAULT_SESSION_IDLE_MINUTES,
  validateSessionIdleMinutes,
} from '../lib/securityUtils';
import { AdminLoginPage } from '../pages/AdminLoginPage';
import { toBanglaNumber } from '../types/xona';
import { TotpChallengeScreen } from './TotpChallengeScreen';
import { VoiceOrb } from './VoiceOrb';

interface ProtectedRouteProps {
  requireSuperAdmin?: boolean;
  children: React.ReactNode;
}

function RejectUnauthorizedAdminSession() {
  const { rejectUnauthorizedAdmin } = useAuth();
  useEffect(() => {
    void rejectUnauthorizedAdmin(
      'এই অ্যাকাউন্টটি সুপার অ্যাডমিন অনুমোদিত নয়। কেবল অনুমোদিত অ্যাডমিন ইমেইল প্রবেশ করতে পারবে।',
    );
  }, [rejectUnauthorizedAdmin]);
  return (
    <AdminLoginPage forcedError="এই অ্যাকাউন্টটি সুপার অ্যাডমিন অনুমোদিত নয়। কেবল অনুমোদিত অ্যাডমিন ইমেইল প্রবেশ করতে পারবে।" />
  );
}

function SessionIdleGuard({
  idleMinutes,
  onTimeout,
}: {
  idleMinutes: number;
  onTimeout: () => Promise<void>;
}) {
  const effectiveMinutes = validateSessionIdleMinutes(idleMinutes);
  const timeoutMs = effectiveMinutes * 60_000;
  const warningWindowMs = Math.min(60_000, Math.floor(timeoutMs / 3));
  const lastActivityRef = useRef<number>(Date.now());
  const loggingOutRef = useRef(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const resetActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
    setSecondsLeft(null);
  }, []);

  useEffect(() => {
    lastActivityRef.current = Date.now();
    loggingOutRef.current = false;

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'keydown',
      'pointerdown',
      'scroll',
      'touchstart',
    ];
    let lastThrottle = 0;
    const handleEvent = () => {
      const now = Date.now();
      if (now - lastThrottle < 1000) return;
      lastThrottle = now;
      lastActivityRef.current = now;
      setSecondsLeft((prev) => (prev !== null ? null : prev));
    };

    events.forEach((ev) => window.addEventListener(ev, handleEvent, { passive: true }));

    const interval = window.setInterval(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      const remainingMs = timeoutMs - elapsed;
      if (remainingMs <= 0) {
        if (!loggingOutRef.current) {
          loggingOutRef.current = true;
          void onTimeout();
        }
        return;
      }
      if (remainingMs <= warningWindowMs) {
        setSecondsLeft(Math.max(1, Math.ceil(remainingMs / 1000)));
      } else {
        setSecondsLeft((prev) => (prev !== null ? null : prev));
      }
    }, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, handleEvent));
      window.clearInterval(interval);
    };
  }, [timeoutMs, warningWindowMs, onTimeout]);

  if (secondsLeft === null) return null;

  return (
    <div
      role="alert"
      className="no-print fixed bottom-4 right-4 z-[90] max-w-sm rounded-2xl border border-[#E9A426]/60 bg-[#06231E]/95 text-[#FAF6F0] px-4 py-3.5 shadow-2xl backdrop-blur-xl flex items-center justify-between gap-3"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Clock className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2} />
        <p className="text-xs leading-relaxed">
          নিষ্ক্রিয়তার কারণে <strong className="text-[#E9A426]">{toBanglaNumber(secondsLeft)}</strong> সেকেন্ড পর নিরাপদে লগআউট হবে।
        </p>
      </div>
      <button
        type="button"
        onClick={resetActivity}
        className="shrink-0 rounded-full bg-[#E9A426] px-3 py-1.5 text-[11px] font-bold text-[#06231E] hover:brightness-105 cursor-pointer whitespace-nowrap"
      >
        চালিয়ে যান
      </button>
    </div>
  );
}

export function ProtectedRoute({ requireSuperAdmin = false, children }: ProtectedRouteProps) {
  const location = useLocation();
  const {
    user,
    authReady,
    profileLoading,
    userLink,
    firestoreError,
    totpRequired,
    totpConfigLoading,
    tenant,
    retryProfile,
    logOut,
    adminUser,
    adminAuthReady,
    adminProfileLoading,
    isSuperAdmin,
    adminTotpRequired,
    adminTotpConfigLoading,
    logOutAdmin,
  } = useAuth();
  const { platformSecurity, siteSettingsDoc } = useSiteSettings();

  // Always enforce noindex on /admin portal routes (both login screen and signed-in admin dashboard)
  useEffect(() => {
    if (!requireSuperAdmin) return;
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
  }, [requireSuperAdmin]);

  // SUPER ADMIN PORTAL (/admin & /admin/*) — completely isolated from merchant session!
  if (requireSuperAdmin) {
    if (!adminAuthReady || adminProfileLoading || (adminUser && adminTotpConfigLoading)) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center bg-[#06231E] text-[#FAF6F0] p-6">
          <VoiceOrb size="sm" mode="active" showWaveform={false} />
          <p className="mt-5 text-sm font-medium text-[#B9CFC9]">
            অ্যাডমিন প্যানেল লোড হচ্ছে...
          </p>
        </div>
      );
    }

    if (!adminUser) {
      return <AdminLoginPage />;
    }

    if (!isSuperAdmin) {
      return <RejectUnauthorizedAdminSession />;
    }

    if (adminTotpRequired) {
      return (
        <TotpChallengeScreen
          scope="admin"
          darkSurface
          portalLabel="সুপার অ্যাডমিন ২-ধাপ যাচাই (2FA)"
        />
      );
    }

    const adminIdleMinutes = validateSessionIdleMinutes(
      platformSecurity.adminSessionIdleMinutes ??
        siteSettingsDoc?.defaultSessionIdleMinutes ??
        DEFAULT_SESSION_IDLE_MINUTES,
    );

    return (
      <>
        <SessionIdleGuard idleMinutes={adminIdleMinutes} onTimeout={logOutAdmin} />
        {children}
      </>
    );
  }

  // MERCHANT PORTAL (/app & /app/*)
  if (!authReady || profileLoading || (user && totpConfigLoading)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAF6F0] dark:bg-[#06231E] text-[#06231E] dark:text-[#FAF6F0] p-6">
        <VoiceOrb size="sm" mode="active" showWaveform={false} />
        <p className="mt-5 text-sm font-medium text-[#355952] dark:text-[#B9CFC9]">
          লোড হচ্ছে...
        </p>
      </div>
    );
  }

  if (!user) {
    const intended = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={buildLoginRedirectUrl(intended)} state={{ from: intended }} replace />;
  }

  if (totpRequired) {
    return <TotpChallengeScreen scope="merchant" portalLabel="দুই-ধাপের যাচাই (2FA)" />;
  }

  if (firestoreError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF6F0] dark:bg-[#06231E] text-[#06231E] dark:text-[#FAF6F0] px-4 py-6 sm:p-6">
        <div className="xona-glass max-w-md w-full p-6 sm:p-7 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E4572E]/15 text-[#E4572E]">
            <ShieldAlert className="h-6 w-6" strokeWidth={1.8} />
          </div>
          <h1 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            {firestoreError.includes('নিষ্ক্রিয়')
              ? 'স্টাফ অ্যাকাউন্ট নিষ্ক্রিয়'
              : 'ডাটাবেস অ্যাক্সেস পাওয়া যায়নি'}
          </h1>
          <p className="mt-2.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
            {firestoreError}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={retryProfile}
              className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={1.8} />
              <span>আবার চেষ্টা করুন</span>
            </button>
            <button
              type="button"
              onClick={() => void logOut()}
              className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.8} />
              <span>লগআউট</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Edge case: Authenticated user without a users/{uid} business profile — never loop back to /login
  if (!userLink) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF6F0] dark:bg-[#06231E] text-[#06231E] dark:text-[#FAF6F0] px-4 py-6 sm:p-6">
        <div className="xona-glass max-w-md w-full p-6 sm:p-7 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E9A426]/16 text-[#E9A426]">
            <ShieldAlert className="h-6 w-6" strokeWidth={1.8} />
          </div>
          <h1 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            ব্যবসার প্রোফাইল পাওয়া যায়নি
          </h1>
          <p className="mt-2.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
            আপনার অ্যাকাউন্টটি ({user.email || 'লগইন করা'}) কোনো মার্চেন্ট ব্যবসার সাথে যুক্ত নয়। আবার চেষ্টা করুন অথবা নতুন ব্যবসা নিবন্ধন করুন।
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={retryProfile}
              className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={1.8} />
              <span>পুনরায় লোড</span>
            </button>
            <Link to="/signup" className="xona-btn-secondary px-4 py-2.5 text-sm">
              <UserPlus className="h-4 w-4" strokeWidth={1.8} />
              <span>নতুন অ্যাকাউন্ট</span>
            </Link>
            <button
              type="button"
              onClick={() => void logOut()}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E4572E]/35 px-4 py-2.5 text-sm font-semibold text-[#B53714] dark:text-[#FFB09A] hover:bg-[#E4572E]/10 transition-colors cursor-pointer"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.8} />
              <span>লগআউট</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const merchantIdleMinutes = validateSessionIdleMinutes(
    tenant?.securitySettings?.sessionIdleMinutes ??
      siteSettingsDoc?.defaultSessionIdleMinutes ??
      DEFAULT_SESSION_IDLE_MINUTES,
  );

  return (
    <>
      <SessionIdleGuard idleMinutes={merchantIdleMinutes} onTimeout={logOut} />
      {children}
    </>
  );
}
