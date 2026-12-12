import React from 'react';
import { Navigate } from 'react-router-dom';
import { LogOut, RotateCcw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { VoiceOrb } from './VoiceOrb';

interface ProtectedRouteProps {
  requireSuperAdmin?: boolean;
  children: React.ReactNode;
}

export function ProtectedRoute({ requireSuperAdmin = false, children }: ProtectedRouteProps) {
  const { user, authReady, profileLoading, isSuperAdmin, firestoreError, retryProfile, logOut } =
    useAuth();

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

  if (!user) {
    return <Navigate to="/login" replace />;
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

  if (requireSuperAdmin && !isSuperAdmin) {
    return <Navigate to="/app" replace />;
  }

  return <>{children}</>;
}
