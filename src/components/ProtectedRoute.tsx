import React, { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { LogOut, RotateCcw, ShieldAlert } from 'lucide-react';
import { useAuth, type PortalMode } from '../contexts/AuthContext';
import { AdminLoginPage } from '../pages/AdminLoginPage';
import { VoiceOrb } from './VoiceOrb';

interface ProtectedRouteProps {
  requireSuperAdmin?: boolean;
  children: React.ReactNode;
}

function PortalRedirectWithNotice({ to, notice }: { to: string; notice: string }) {
  const { showWrongPortalNotice } = useAuth();
  useEffect(() => {
    showWrongPortalNotice(notice);
  }, [notice, showWrongPortalNotice]);
  return <Navigate to={to} replace />;
}

function AutoLockPortalSession({ mode }: { mode: PortalMode }) {
  const { setPortalModeForSession } = useAuth();
  useEffect(() => {
    setPortalModeForSession(mode);
  }, [mode, setPortalModeForSession]);
  return null;
}

function RejectPersistedMerchantOnAdmin() {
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

export function ProtectedRoute({ requireSuperAdmin = false, children }: ProtectedRouteProps) {
  const {
    user,
    authReady,
    profileLoading,
    isSuperAdmin,
    portalMode,
    firestoreError,
    retryProfile,
    logOut,
  } = useAuth();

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

  if (!authReady || profileLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#FAF6F0] dark:bg-[#06231E] text-[#06231E] dark:text-[#FAF6F0] p-6">
        <VoiceOrb size="sm" mode="active" showWaveform={false} />
        <p className="mt-5 text-sm font-medium text-[#355952] dark:text-[#B9CFC9]">
          লোড হচ্ছে...
        </p>
      </div>
    );
  }

  // SUPER ADMIN PORTAL (/admin & /admin/*)
  if (requireSuperAdmin) {
    if (!user) {
      return <AdminLoginPage />;
    }

    // Wrong-portal deep link from an active merchant session -> redirect to /app with Bangla note
    if (portalMode === 'merchant') {
      return (
        <PortalRedirectWithNotice
          to="/app"
          notice="আপনি মার্চেন্ট পোর্টালে লগইন করা আছেন — এখান থেকে অ্যাডমিন পেজে যাওয়া যাবে না।"
        />
      );
    }

    // Non-allowlisted user hitting /admin directly -> reject in Bangla & sign out immediately
    if (!isSuperAdmin) {
      return <RejectPersistedMerchantOnAdmin />;
    }

    return (
      <>
        {portalMode !== 'admin' && <AutoLockPortalSession mode="admin" />}
        {children}
      </>
    );
  }

  // MERCHANT PORTAL (/app & /app/*)
  if (!user) {
    return <Navigate to="/login" replace />;
  }

  // Wrong-portal deep link from an active Super Admin session -> redirect to /admin with Bangla note
  if (portalMode === 'admin' && isSuperAdmin) {
    return (
      <PortalRedirectWithNotice
        to="/admin"
        notice="আপনি সুপার অ্যাডমিন পোর্টালে আছেন — মার্চেন্ট প্যানেল দেখতে /login থেকে প্রবেশ করুন।"
      />
    );
  }

  if (firestoreError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF6F0] dark:bg-[#06231E] text-[#06231E] dark:text-[#FAF6F0] p-6">
        <div className="xona-glass max-w-md w-full p-7 text-center">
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

  return (
    <>
      {portalMode !== 'merchant' && <AutoLockPortalSession mode="merchant" />}
      {children}
    </>
  );
}

