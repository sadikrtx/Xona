import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Unlink2,
} from 'lucide-react';
import { sendPasswordResetEmail, type Auth, type User } from 'firebase/auth';
import {
  changePasswordWithReauth,
  getLinkedProviders,
  linkGoogleToCurrentAccount,
  linkPasswordToCurrentAccount,
  reauthWithGooglePopup,
  unlinkGoogleFromCurrentAccount,
} from '../../lib/authLinking';
import { translateAuthError } from '../../lib/firebase';
import { GoogleLogoSvg } from '../auth/GoogleAuthButton';

interface LoginSecurityMethodsCardProps {
  user: User | null;
  authInstance: Auth;
  authVersion: number;
  onRefreshUser: () => Promise<void>;
  onSuccess?: (msg: string) => void;
  scope: 'merchant' | 'admin';
}

export function LoginSecurityMethodsCard({
  user,
  authInstance,
  authVersion,
  onRefreshUser,
  onSuccess,
  scope,
}: LoginSecurityMethodsCardProps) {
  const [localTick, setLocalTick] = useState(0);

  // Set password state (when signed in via Google only)
  const [setPwd, setSetPwd] = useState('');
  const [setPwdConfirm, setSetPwdConfirm] = useState('');
  const [showSetPwd, setShowSetPwd] = useState(false);
  const [settingPwd, setSettingPwd] = useState(false);

  // Change password state (when password provider already linked)
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmNewPwd, setConfirmNewPwd] = useState('');
  const [showChangePwd, setShowChangePwd] = useState(false);
  const [changingPwd, setChangingPwd] = useState(false);

  // Forgot password reset email
  const [sendingReset, setSendingReset] = useState(false);

  // Google link / unlink
  const [googleBusy, setGoogleBusy] = useState(false);
  const [confirmUnlinkGoogle, setConfirmUnlinkGoogle] = useState(false);
  const [needsRecentLoginReauth, setNeedsRecentLoginReauth] = useState(false);

  // Feedback
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const summary = useMemo(
    () => getLinkedProviders(authInstance.currentUser ?? user),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, authInstance, authVersion, localTick],
  );

  const activeUser = authInstance.currentUser ?? user;
  const accountEmail = activeUser?.email?.trim() || '';

  const reportOk = (msg: string) => {
    setErrorMsg(null);
    setSuccessMsg(msg);
    onSuccess?.(msg);
  };

  const syncAfterChange = async () => {
    await onRefreshUser();
    setLocalTick((t) => t + 1);
  };

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setNeedsRecentLoginReauth(false);

    if (setPwd.length < 6) {
      setErrorMsg('পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।');
      return;
    }
    if (setPwd !== setPwdConfirm) {
      setErrorMsg('নতুন পাসওয়ার্ড ও নিশ্চিতকরণ পাসওয়ার্ড মেলেনি।');
      return;
    }

    setSettingPwd(true);
    try {
      await linkPasswordToCurrentAccount(activeUser, setPwd);
      setSetPwd('');
      setSetPwdConfirm('');
      await syncAfterChange();
      reportOk('পাসওয়ার্ড সফলভাবে সেট হয়েছে! এখন একই অ্যাকাউন্টে ইমেইল ও পাসওয়ার্ড দিয়েও লগইন করতে পারবেন।');
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/requires-recent-login') {
        setNeedsRecentLoginReauth(true);
        setErrorMsg(
          'নিরাপত্তার জন্য প্রথমে Google দিয়ে পুনরায় পরিচয় যাচাই করুন, তারপর পাসওয়ার্ড সেট করুন।',
        );
      } else if (code === 'auth/provider-already-linked') {
        await syncAfterChange();
        reportOk('আপনার অ্যাকাউন্টে ইতোমধ্যে পাসওয়ার্ড যুক্ত আছে।');
      } else {
        setErrorMsg(translateAuthError(err));
      }
    } finally {
      setSettingPwd(false);
    }
  };

  const handleReauthGoogleAndRetrySet = async () => {
    if (!activeUser) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setGoogleBusy(true);
    try {
      await reauthWithGooglePopup(activeUser);
      setNeedsRecentLoginReauth(false);
      reportOk('পরিচয় পুনরায় যাচাই হয়েছে। এখন পাসওয়ার্ড সেট বাটনে ক্লিক করুন।');
    } catch (err) {
      setErrorMsg(translateAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeUser) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!currentPwd.trim()) {
      setErrorMsg('আপনার বর্তমান পাসওয়ার্ড লিখুন।');
      return;
    }
    if (newPwd.length < 6) {
      setErrorMsg('নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।');
      return;
    }
    if (newPwd !== confirmNewPwd) {
      setErrorMsg('নতুন পাসওয়ার্ড ও নিশ্চিতকরণ পাসওয়ার্ড মেলেনি।');
      return;
    }
    if (newPwd === currentPwd) {
      setErrorMsg('নতুন পাসওয়ার্ড বর্তমান পাসওয়ার্ড থেকে ভিন্ন হতে হবে।');
      return;
    }

    setChangingPwd(true);
    try {
      await changePasswordWithReauth(activeUser, currentPwd, newPwd);
      setCurrentPwd('');
      setNewPwd('');
      setConfirmNewPwd('');
      await syncAfterChange();
      reportOk('পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে।');
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setErrorMsg('বর্তমান পাসওয়ার্ড সঠিক নয়।');
      } else {
        setErrorMsg(translateAuthError(err));
      }
    } finally {
      setChangingPwd(false);
    }
  };

  const handleSendResetEmail = async () => {
    if (!accountEmail) {
      setErrorMsg('অ্যাকাউন্টে ইমেইল ঠিকানা পাওয়া যায়নি।');
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setSendingReset(true);
    try {
      await sendPasswordResetEmail(authInstance, accountEmail);
      reportOk(`${accountEmail} ঠিকানায় পাসওয়ার্ড রিসেট ইমেইল পাঠানো হয়েছে। ইনবক্স বা স্প্যাম ফোল্ডার দেখুন।`);
    } catch (err) {
      setErrorMsg(translateAuthError(err));
    } finally {
      setSendingReset(false);
    }
  };

  const handleLinkGoogle = async () => {
    if (!activeUser) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setGoogleBusy(true);
    try {
      await linkGoogleToCurrentAccount(activeUser);
      await syncAfterChange();
      reportOk('একই অ্যাকাউন্টে Google সফলভাবে যুক্ত হয়েছে!');
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/requires-recent-login') {
        setErrorMsg('নিরাপত্তার জন্য একবার লগআউট করে পুনরায় লগইন করার পর Google যুক্ত করুন।');
      } else if (code === 'auth/provider-already-linked') {
        await syncAfterChange();
        reportOk('Google ইতোমধ্যে আপনার অ্যাকাউন্টে যুক্ত আছে।');
      } else {
        setErrorMsg(translateAuthError(err));
      }
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleUnlinkGoogle = async () => {
    if (!activeUser) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setGoogleBusy(true);
    try {
      await unlinkGoogleFromCurrentAccount(activeUser);
      setConfirmUnlinkGoogle(false);
      await syncAfterChange();
      reportOk('Google সংযোগ বিচ্ছিন্ন করা হয়েছে। এখন পাসওয়ার্ড দিয়ে লগইন চালু আছে।');
    } catch (err) {
      setErrorMsg(translateAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  if (!activeUser) return null;

  const idPrefix = scope === 'admin' ? 'admin-auth-sec' : 'merchant-auth-sec';

  return (
    <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-4 sm:p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#E9A426]/15 dark:text-[#E9A426]">
            <ShieldCheck className="h-5 w-5" strokeWidth={1.9} />
          </div>
          <div>
            <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              লগইন পদ্ধতি ও পাসওয়ার্ড
            </h3>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
              একই ইমেইল ও UID-তে Google এবং পাসওয়ার্ড দুটিই যুক্ত রাখতে পারবেন — কোনো ডেটা বা ব্যবসা পরিবর্তন হবে না।
            </p>
          </div>
        </div>

        {accountEmail && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-white/80 dark:bg-[#0A2E27]/80 px-3 py-1 text-[11px] font-mono text-[#06231E] dark:text-[#FAF6F0]">
            <Mail className="h-3 w-3 text-[#0E6B5C] dark:text-[#E9A426]" />
            <span className="truncate max-w-[220px]">{accountEmail}</span>
          </span>
        )}
      </div>

      {/* Feedback banners */}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs font-semibold text-[#B53714] dark:text-[#FFB09A] flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </span>
          {needsRecentLoginReauth && summary.hasGoogle && (
            <button
              type="button"
              disabled={googleBusy}
              onClick={() => void handleReauthGoogleAndRetrySet()}
              className="rounded-full bg-[#E9A426] px-3 py-1 text-[11px] font-bold text-[#06231E] cursor-pointer disabled:opacity-55 shrink-0"
            >
              {googleBusy ? 'যাচাই হচ্ছে...' : 'Google দিয়ে পুনরায় যাচাই'}
            </button>
          )}
        </div>
      )}

      {successMsg && (
        <div
          role="status"
          className="rounded-xl border border-[#2FBF71]/40 bg-[#2FBF71]/10 px-3.5 py-2.5 text-xs font-semibold text-[#177442] dark:text-[#7CE8AB] flex items-start gap-2"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Linked Methods Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Google Method */}
        <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-white/85 dark:bg-[#0A2E27]/75 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <GoogleLogoSvg className="h-5 w-5 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">Google</p>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                  {summary.hasGoogle ? summary.googleEmail || accountEmail : 'এখনো যুক্ত করা হয়নি'}
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap shrink-0 ${
                summary.hasGoogle
                  ? 'bg-[#2FBF71]/16 text-[#177442] dark:text-[#7CE8AB]'
                  : 'bg-[#0E6B5C]/10 text-[#4C7169] dark:bg-[#FAF6F0]/10 dark:text-[#B9CFC9]'
              }`}
            >
              {summary.hasGoogle ? 'Google ✓' : 'যুক্ত নয়'}
            </span>
          </div>

          {summary.hasGoogle ? (
            <div className="space-y-2">
              {!summary.hasPassword ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#8F5F09] dark:text-[#F6C86E]">
                    আগে পাসওয়ার্ড সেট করলে Google সরাতে পারবেন
                  </span>
                  <button
                    type="button"
                    disabled
                    className="inline-flex items-center gap-1 rounded-full border border-[#0E6B5C]/15 px-3 py-1.5 text-[11px] font-semibold text-[#4C7169]/60 dark:text-[#B9CFC9]/50 cursor-not-allowed shrink-0"
                  >
                    <Unlink2 className="h-3 w-3" />
                    <span>বিচ্ছিন্ন</span>
                  </button>
                </div>
              ) : confirmUnlinkGoogle ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E4572E]/35 bg-[#E4572E]/8 px-3 py-2">
                  <span className="text-[11px] font-semibold text-[#B53714] dark:text-[#FFB09A]">
                    Google সংযোগ বিচ্ছিন্ন করবেন?
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={googleBusy}
                      onClick={() => void handleUnlinkGoogle()}
                      className="rounded-full bg-[#E4572E] px-3 py-1 text-[11px] font-bold text-white cursor-pointer disabled:opacity-55"
                    >
                      {googleBusy ? 'সরানো হচ্ছে...' : 'নিশ্চিত'}
                    </button>
                    <button
                      type="button"
                      disabled={googleBusy}
                      onClick={() => setConfirmUnlinkGoogle(false)}
                      className="rounded-full border border-[#0E6B5C]/20 px-3 py-1 text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9] cursor-pointer"
                    >
                      বাতিল
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={googleBusy}
                  onClick={() => {
                    setErrorMsg(null);
                    setSuccessMsg(null);
                    setConfirmUnlinkGoogle(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E4572E]/35 px-3.5 py-1.5 text-xs font-semibold text-[#B53714] dark:text-[#FFB09A] hover:bg-[#E4572E]/10 transition-colors cursor-pointer"
                >
                  <Unlink2 className="h-3.5 w-3.5" />
                  <span>Google সংযোগ বিচ্ছিন্ন করুন</span>
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              disabled={googleBusy}
              onClick={() => void handleLinkGoogle()}
              className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#0E6B5C]/25 dark:border-[#E9A426]/40 bg-[#0E6B5C]/[0.05] dark:bg-[#E9A426]/10 px-4 py-2 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/12 transition-colors cursor-pointer disabled:opacity-55"
            >
              {googleBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
              <span>{googleBusy ? 'যুক্ত হচ্ছে...' : 'Google যুক্ত করুন'}</span>
            </button>
          )}
        </div>

        {/* Password Method */}
        <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-white/85 dark:bg-[#0A2E27]/75 p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C]/10 text-[#0E6B5C] dark:bg-[#E9A426]/14 dark:text-[#E9A426]">
                <KeyRound className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">পাসওয়ার্ড</p>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                  {summary.hasPassword
                    ? 'ইমেইল ও পাসওয়ার্ড লগইন সক্রিয়'
                    : 'নিচে নতুন পাসওয়ার্ড সেট করুন'}
                </p>
              </div>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap shrink-0 ${
                summary.hasPassword
                  ? 'bg-[#2FBF71]/16 text-[#177442] dark:text-[#7CE8AB]'
                  : 'bg-[#E9A426]/18 text-[#8F5F09] dark:text-[#F6C86E]'
              }`}
            >
              {summary.hasPassword ? 'পাসওয়ার্ড ✓' : 'সেট করা নেই'}
            </span>
          </div>

          {summary.hasPassword && (
            <button
              type="button"
              disabled={sendingReset}
              onClick={() => void handleSendResetEmail()}
              className="inline-flex items-center justify-center gap-1.5 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/18 px-3.5 py-1.5 text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] hover:border-[#0E6B5C] dark:hover:border-[#E9A426] transition-colors cursor-pointer disabled:opacity-55"
            >
              {sendingReset ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Mail className="h-3.5 w-3.5" />
              )}
              <span>{sendingReset ? 'পাঠানো হচ্ছে...' : 'পাসওয়ার্ড রিসেট ইমেইল পাঠান'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Password Form: Set Password (Google-only) OR Change Password (reauth) */}
      {!summary.hasPassword ? (
        <form
          onSubmit={(e) => void handleSetPassword(e)}
          className="pt-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                নতুন পাসওয়ার্ড সেট করুন
              </h4>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                আপনি Google দিয়ে প্রবেশ করেছেন। এখানে পাসওয়ার্ড সেট করলে একই ইমেইল ও ডেটা রেখেই পাসওয়ার্ড লগইন চালু হবে।
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowSetPwd((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
            >
              {showSetPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{showSetPwd ? 'লুকান' : 'দেখুন'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor={`${idPrefix}-set-pwd`}
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
              >
                নতুন পাসওয়ার্ড
              </label>
              <input
                id={`${idPrefix}-set-pwd`}
                type={showSetPwd ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                required
                value={setPwd}
                onChange={(e) => setSetPwd(e.target.value)}
                placeholder="যেমন: কমপক্ষে ৬ অক্ষর"
                className="xona-input text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-set-pwd-confirm`}
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
              >
                পাসওয়ার্ড নিশ্চিত করুন
              </label>
              <input
                id={`${idPrefix}-set-pwd-confirm`}
                type={showSetPwd ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={6}
                required
                value={setPwdConfirm}
                onChange={(e) => setSetPwdConfirm(e.target.value)}
                placeholder="যেমন: একই পাসওয়ার্ড আবার লিখুন"
                className="xona-input text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={settingPwd}
            className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
          >
            {settingPwd ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>সেট হচ্ছে...</span>
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                <span>পাসওয়ার্ড সেট করুন</span>
              </>
            )}
          </button>
        </form>
      ) : (
        <form
          onSubmit={(e) => void handleChangePassword(e)}
          className="pt-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                পাসওয়ার্ড পরিবর্তন
              </h4>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                বর্তমান পাসওয়ার্ড যাচাই করে নতুন পাসওয়ার্ড সেট করুন।
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowChangePwd((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
            >
              {showChangePwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              <span>{showChangePwd ? 'লুকান' : 'দেখুন'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor={`${idPrefix}-cur-pwd`}
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
              >
                বর্তমান পাসওয়ার্ড
              </label>
              <input
                id={`${idPrefix}-cur-pwd`}
                type={showChangePwd ? 'text' : 'password'}
                autoComplete="current-password"
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                placeholder="বর্তমান পাসওয়ার্ড লিখুন"
                className="xona-input text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-new-pwd`}
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
              >
                নতুন পাসওয়ার্ড
              </label>
              <input
                id={`${idPrefix}-new-pwd`}
                type={showChangePwd ? 'text' : 'password'}
                autoComplete="new-password"
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                placeholder="কমপক্ষে ৬ অক্ষর"
                className="xona-input text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-confirm-pwd`}
                className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
              >
                নতুন পাসওয়ার্ড নিশ্চিত করুন
              </label>
              <input
                id={`${idPrefix}-confirm-pwd`}
                type={showChangePwd ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmNewPwd}
                onChange={(e) => setConfirmNewPwd(e.target.value)}
                placeholder="পুনরায় লিখুন"
                className="xona-input text-sm placeholder:italic placeholder:opacity-60"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={changingPwd}
            className="xona-btn-secondary px-5 py-2 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
          >
            {changingPwd ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>আপডেট হচ্ছে...</span>
              </>
            ) : (
              <>
                <Lock className="h-4 w-4" />
                <span>পাসওয়ার্ড পরিবর্তন করুন</span>
              </>
            )}
          </button>
        </form>
      )}
    </div>
  );
}
