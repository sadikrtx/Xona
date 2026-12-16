import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Loader2, LogOut, RotateCcw, Sparkles } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { formatBnNumber } from '../lib/billingUtils';
import { translateAuthError } from '../lib/firebase';
import { BUSINESS_TYPE_OPTIONS } from '../lib/launchDefaults';
import { normalizeBdPhone } from '../lib/sipUtils';

interface CompleteMerchantProfileFormProps {
  returnTo?: string;
  initialName?: string;
  initialBusinessName?: string;
  initialPhone?: string;
  initialBusinessType?: string;
  onCompleted?: () => void;
}

export function CompleteMerchantProfileForm({
  returnTo = '/app',
  initialName = '',
  initialBusinessName = '',
  initialPhone = '',
  initialBusinessType = BUSINESS_TYPE_OPTIONS[0],
  onCompleted,
}: CompleteMerchantProfileFormProps) {
  const { user, completeMerchantProfile, logOut } = useAuth();
  const { trialMinutes: resolvedTrial } = useSiteSettings();
  const navigate = useNavigate();

  const [name, setName] = useState(
    initialName || user?.displayName || '',
  );
  const [businessName, setBusinessName] = useState(initialBusinessName);
  const [businessType, setBusinessType] = useState(
    initialBusinessType || BUSINESS_TYPE_OPTIONS[0],
  );
  const [phone, setPhone] = useState(initialPhone);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const trialMinutes = Math.max(0, resolvedTrial || 0);

  const submitProfile = async () => {
    setErrorMessage(null);

    const cleanName = name.trim();
    if (cleanName.length < 2) {
      setErrorMessage('আপনার পূর্ণ নাম লিখুন (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (businessName.trim().length < 2) {
      setErrorMessage('আপনার ব্যবসার নাম লিখুন (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (!businessType.trim()) {
      setErrorMessage('আপনার ব্যবসার ধরন নির্বাচন করুন।');
      return;
    }

    const phoneCheck = normalizeBdPhone(phone);
    if (!phoneCheck.valid) {
      setErrorMessage(
        phoneCheck.error || 'সঠিক ১১ সংখ্যার বাংলাদেশি মোবাইল নাম্বার লিখুন (যেমন: 017XXXXXXXX)।',
      );
      return;
    }

    setSubmitting(true);
    try {
      await completeMerchantProfile({
        name: cleanName,
        businessName,
        phone: phoneCheck.normalized,
        businessType,
      });
      if (onCompleted) {
        onCompleted();
      } else {
        navigate(returnTo, { replace: true });
      }
    } catch (err) {
      setErrorMessage(translateAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitProfile();
  };

  return (
    <div>
      <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
        ব্যবসার প্রোফাইল সম্পূর্ণ করুন
      </h1>
      <p className="mt-2 text-sm text-[#42665E] dark:text-[#B9CFC9]">
        আপনার{' '}
        <span className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
          {user?.email || 'লগইন করা অ্যাকাউন্ট'}
        </span>{' '}
        সফলভাবে যাচাই হয়েছে। ড্যাশবোর্ডে প্রবেশ করতে ব্যবসার তথ্য যুক্ত করুন।
      </p>

      {trialMinutes > 0 && (
        <div className="mt-4 rounded-2xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 px-4 py-2.5 flex items-center gap-2 text-xs sm:text-sm font-semibold text-[#177442] dark:text-[#7CE8AB]">
          <Sparkles className="h-4 w-4 text-[#2FBF71] shrink-0" strokeWidth={2} />
          <span className="xona-digits">
            প্রোফাইল সম্পূর্ণ করলেই সাথে সাথে {formatBnNumber(trialMinutes)} মিনিট ফ্রি টেস্ট ব্যালান্স পাবেন
          </span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mt-5 rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] space-y-2.5"
        >
          <p>{errorMessage}</p>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitProfile()}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E4572E]/40 bg-white/80 dark:bg-[#06231E]/75 px-3.5 py-1.5 text-xs font-semibold text-[#B53714] dark:text-[#FFB09A] hover:border-[#E4572E] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
            <span>আবার চেষ্টা করুন</span>
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="complete-profile-name"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              আপনার নাম
            </label>
            <input
              id="complete-profile-name"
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
              htmlFor="complete-profile-phone"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              মোবাইল নাম্বার
            </label>
            <input
              id="complete-profile-phone"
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
              htmlFor="complete-profile-business"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              ব্যবসার নাম
            </label>
            <input
              id="complete-profile-business"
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
              htmlFor="complete-profile-business-type"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              ব্যবসার ধরন
            </label>
            <select
              id="complete-profile-business-type"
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

        <button
          type="submit"
          disabled={submitting}
          className="xona-btn-primary w-full py-3.5 text-sm mt-2 cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              <span>প্রোফাইল সংরক্ষণ হচ্ছে...</span>
            </>
          ) : (
            <>
              <span>প্রোফাইল সম্পূর্ণ করুন</span>
              <ArrowRight className="h-4 w-4" strokeWidth={2} />
            </>
          )}
        </button>
      </form>

      <div className="mt-6 pt-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-3 text-xs text-[#42665E] dark:text-[#B9CFC9]">
        <span>অন্য ইমেইল ব্যবহার করতে চান?</span>
        <button
          type="button"
          disabled={submitting}
          onClick={() => void logOut()}
          className="inline-flex items-center gap-1.5 font-semibold text-[#B53714] dark:text-[#FFB09A] hover:underline cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" strokeWidth={2} />
          <span>লগআউট</span>
        </button>
      </div>
    </div>
  );
}
