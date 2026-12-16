import { useEffect } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthSplitShell } from '../components/AuthSplitShell';
import { CompleteMerchantProfileForm } from '../components/CompleteMerchantProfileForm';
import { TotpChallengeScreen } from '../components/TotpChallengeScreen';
import { VoiceOrb } from '../components/VoiceOrb';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { buildLoginRedirectUrl, extractReturnTo } from '../lib/authRouting';

export function CompleteProfilePage() {
  const { siteName } = useSiteSettings();
  const {
    user,
    authReady,
    profileLoading,
    userLink,
    totpRequired,
    totpConfigLoading,
  } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = extractReturnTo(location.search, location.state);

  useEffect(() => {
    if (authReady && !profileLoading && !totpConfigLoading && user && userLink && !totpRequired) {
      navigate(returnTo, { replace: true });
    }
  }, [authReady, profileLoading, totpConfigLoading, user, userLink, totpRequired, returnTo, navigate]);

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
    return <Navigate to={buildLoginRedirectUrl(returnTo)} replace />;
  }

  if (totpRequired) {
    return <TotpChallengeScreen scope="merchant" portalLabel="দুই-ধাপের যাচাই (2FA)" />;
  }

  return (
    <AuthSplitShell
      orbHeadline="আপনার ব্যবসার প্রোফাইল সম্পূর্ণ করুন"
      orbSubline={`${siteName}-তে কেবল ব্যবসার নাম, ধরন ও মোবাইল দিলেই ড্যাশবোর্ড চালু হয়ে যাবে।`}
    >
      <CompleteMerchantProfileForm returnTo={returnTo} />
    </AuthSplitShell>
  );
}
