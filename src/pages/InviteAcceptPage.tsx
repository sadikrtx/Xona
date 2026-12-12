import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  LogOut,
  Mail,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { BrandWordmark } from '../components/BrandWordmark';
import { ThemeToggle } from '../components/ThemeToggle';
import { VoiceOrb } from '../components/VoiceOrb';
import { useAuth } from '../contexts/AuthContext';
import { auth, db } from '../lib/firebase';
import { getTimestampMs } from '../lib/staffUtils';
import type { PublicInviteRecord } from '../types/xona';

type InviteLoadState =
  | { kind: 'loading' }
  | { kind: 'invalid'; title: string; subtitle: string; reason: 'missing' | 'used' | 'revoked' | 'expired' }
  | { kind: 'valid'; invite: PublicInviteRecord };

export function InviteAcceptPage() {
  const { token } = useParams<{ token?: string }>();
  const navigate = useNavigate();
  const { user, userLink, logOut } = useAuth();

  const [loadState, setLoadState] = useState<InviteLoadState>({ kind: 'loading' });
  const [authMode, setAuthMode] = useState<'signup' | 'login'>('signup');
  const [fullName, setFullName] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadInvite() {
      const cleanToken = (token || '').trim();
      if (!cleanToken || !/^[a-zA-Z0-9_-]{16,128}$/.test(cleanToken)) {
        if (active) {
          setLoadState({
            kind: 'invalid',
            reason: 'missing',
            title: 'আমন্ত্রণ লিংকটি সঠিক নয়',
            subtitle: 'এই লিংকটি অসম্পূর্ণ বা অকার্যকর। ব্যবসার মালিকের কাছ থেকে নতুন আমন্ত্রণ লিংক নিন।',
          });
        }
        return;
      }

      try {
        const snap = await getDoc(doc(db, 'publicInvites', cleanToken));
        if (!active) return;

        if (!snap.exists()) {
          setLoadState({
            kind: 'invalid',
            reason: 'missing',
            title: 'আমন্ত্রণ লিংকটি পাওয়া যায়নি',
            subtitle: 'লিংকটি মুছে ফেলা হয়ে থাকতে পারে অথবা ভুল ঠিকানায় প্রবেশ করেছেন।',
          });
          return;
        }

        const invite = snap.data() as PublicInviteRecord;
        if (invite.status === 'accepted') {
          setLoadState({
            kind: 'invalid',
            reason: 'used',
            title: 'এই আমন্ত্রণটি ইতিমধ্যেই ব্যবহৃত হয়েছে',
            subtitle: 'আপনার অ্যাকাউন্ট তৈরি হয়ে থাকলে সরাসরি লগইন করে প্যানেলে প্রবেশ করুন।',
          });
          return;
        }

        if (invite.status === 'revoked') {
          setLoadState({
            kind: 'invalid',
            reason: 'revoked',
            title: 'এই আমন্ত্রণটি বাতিল করা হয়েছে',
            subtitle: 'ব্যবসার মালিক এই আমন্ত্রণটি বাতিল করেছেন। নতুন আমন্ত্রণ লিংকের জন্য যোগাযোগ করুন।',
          });
          return;
        }

        const expMs = getTimestampMs(invite.expiresAt);
        if (expMs > 0 && expMs <= Date.now()) {
          setLoadState({
            kind: 'invalid',
            reason: 'expired',
            title: 'আমন্ত্রণের মেয়াদ শেষ হয়ে গেছে',
            subtitle: 'আমন্ত্রণ লিংকটির ৭ দিনের মেয়াদ উত্তীর্ণ হয়েছে। অনুগ্রহ করে মালিকের কাছ থেকে নতুন লিংক নিন।',
          });
          return;
        }

        setFullName(invite.inviteeName || '');
        setEmailInput(invite.inviteeEmail || '');
        setLoadState({ kind: 'valid', invite });
      } catch (err) {
        console.warn('Could not load invite:', err);
        if (active) {
          setLoadState({
            kind: 'invalid',
            reason: 'missing',
            title: 'আমন্ত্রণ তথ্য লোড করা যায়নি',
            subtitle: 'ডাটাবেস সংযোগে সমস্যা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
          });
        }
      }
    }

    void loadInvite();
    return () => {
      active = false;
    };
  }, [token]);

  const completeAcceptBatch = async (
    uid: string,
    email: string,
    displayName: string,
    invite: PublicInviteRecord,
  ) => {
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = displayName.trim() || invite.inviteeName || 'স্টাফ';

    const existingUserSnap = await getDoc(doc(db, 'users', uid));
    if (existingUserSnap.exists()) {
      const existingData = existingUserSnap.data();
      if (existingData?.tenantId && existingData.tenantId !== invite.tenantId) {
        throw new Error(
          'এই ইমেইলটি ইতিমধ্যেই অন্য একটি ব্যবসার অ্যাকাউন্টের সাথে যুক্ত। নতুন কোনো ইমেইল ব্যবহার করুন।',
        );
      }
    }

    const batch = writeBatch(db);
    if (!existingUserSnap.exists()) {
      batch.set(doc(db, 'users', uid), {
        uid,
        name: cleanName.slice(0, 100),
        email: cleanEmail,
        tenantId: invite.tenantId,
        role: 'staff',
        createdAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'tenants', invite.tenantId, 'staff', uid), {
      uid,
      email: cleanEmail,
      name: cleanName.slice(0, 100),
      extension: invite.extension,
      role: 'staff',
      active: true,
      ringGroup: true,
      availability: 'available',
      lastSeenAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      inviteToken: invite.token,
    });

    batch.update(doc(db, 'tenants', invite.tenantId, 'staffInvites', invite.inviteId), {
      status: 'accepted',
      acceptedByUid: uid,
      acceptedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'publicInvites', invite.token), {
      status: 'accepted',
    });

    await batch.commit();
    navigate('/app', { replace: true });
  };

  const handleAlreadySignedInAccept = async (invite: PublicInviteRecord) => {
    if (!user || submitting) return;
    const signedEmail = (user.email || '').trim().toLowerCase();
    const invitedEmail = invite.inviteeEmail.trim().toLowerCase();

    if (signedEmail !== invitedEmail) {
      setFormError(
        `আপনার বর্তমান লগইন ইমেইল (${user.email}) এই আমন্ত্রণের ইমেইলের (${invite.inviteeEmail}) সাথে মিলছে না।`,
      );
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      await completeAcceptBatch(
        user.uid,
        signedEmail,
        userLink?.name || invite.inviteeName,
        invite,
      );
    } catch (err) {
      const msg =
        err instanceof Error && err.message.includes('অন্য একটি')
          ? err.message
          : 'আমন্ত্রণ গ্রহণ করা যায়নি। দয়া করে আবার চেষ্টা করুন।';
      setFormError(msg);
      setSubmitting(false);
    }
  };

  const handleAuthAndAccept = async (e: React.FormEvent, invite: PublicInviteRecord) => {
    e.preventDefault();
    if (submitting) return;

    const enteredEmail = emailInput.trim().toLowerCase();
    const invitedEmail = invite.inviteeEmail.trim().toLowerCase();

    if (!enteredEmail || enteredEmail !== invitedEmail) {
      setFormError(
        `ইমেইল মিলছে না — এই আমন্ত্রণটি শুধুমাত্র ${invite.inviteeEmail}-এর জন্য। সঠিক ইমেইল ব্যবহার করুন।`,
      );
      return;
    }

    if (password.length < 6) {
      setFormError('পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে');
      return;
    }

    if (authMode === 'signup' && !fullName.trim()) {
      setFormError('আপনার পুরো নাম লিখুন');
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      let uid = '';
      if (authMode === 'signup') {
        const cred = await createUserWithEmailAndPassword(auth, enteredEmail, password);
        uid = cred.user.uid;
      } else {
        const cred = await signInWithEmailAndPassword(auth, enteredEmail, password);
        uid = cred.user.uid;
      }

      await completeAcceptBatch(uid, enteredEmail, fullName || invite.inviteeName, invite);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/email-already-in-use') {
        setFormError(
          'এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা আছে — "আগে থেকেই অ্যাকাউন্ট আছে" ট্যাবে লগইন করুন।',
        );
        setAuthMode('login');
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setFormError('ইমেইল অথবা পাসওয়ার্ড সঠিক নয়।');
      } else if (err instanceof Error && err.message.includes('অন্য একটি')) {
        setFormError(err.message);
      } else {
        setFormError('অ্যাকাউন্ট যুক্ত করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] flex flex-col">
      {/* Subtle Top Header */}
      <header className="px-4 sm:px-8 h-16 flex items-center justify-between border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
        <Link to="/" className="focus-visible:outline-none">
          <BrandWordmark className="text-2xl" />
        </Link>
        <ThemeToggle />
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        {loadState.kind === 'loading' ? (
          <div className="flex flex-col items-center text-center py-12">
            <VoiceOrb size="sm" mode="active" showWaveform={false} />
            <p className="mt-5 text-sm font-medium text-[#355952] dark:text-[#B9CFC9]">
              আমন্ত্রণ যাচাই করা হচ্ছে...
            </p>
          </div>
        ) : loadState.kind === 'invalid' ? (
          /* DESIGNED ERROR SCENE (Distinct dark/warm card for expired/used/invalid invite) */
          <section className="xona-glass max-w-md w-full p-7 sm:p-8 text-center space-y-5">
            <div className="mx-auto relative flex h-16 w-16 items-center justify-center rounded-full border border-[#E4572E]/35 bg-[#E4572E]/12 text-[#E4572E]">
              {loadState.reason === 'expired' ? (
                <Clock className="h-7 w-7" strokeWidth={1.8} />
              ) : loadState.reason === 'used' ? (
                <CheckCircle2 className="h-7 w-7 text-[#E9A426]" strokeWidth={1.8} />
              ) : (
                <AlertTriangle className="h-7 w-7" strokeWidth={1.8} />
              )}
            </div>

            <div className="space-y-2">
              <h1 className="font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {loadState.title}
              </h1>
              <p className="text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                {loadState.subtitle}
              </p>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              <Link to="/login" className="xona-btn-primary px-6 py-2.5 text-sm">
                <span>লগইন পেজে যান</span>
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </Link>
              <Link to="/" className="xona-btn-secondary px-5 py-2.5 text-sm">
                হোমে ফিরুন
              </Link>
            </div>
          </section>
        ) : (
          <section className="xona-glass max-w-md w-full p-6 sm:p-8 space-y-6">
            {/* Business Invite Header */}
            <div className="text-center space-y-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#E9A426]/40 bg-[#E9A426]/14 px-3.5 py-1 text-xs font-bold text-[#9A650B] dark:text-[#E9A426]">
                <UserPlus className="h-3.5 w-3.5" strokeWidth={2} />
                <span>টিম আমন্ত্রণ · Ext {loadState.invite.extension}</span>
              </div>

              <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {loadState.invite.businessName}
              </h1>
              <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                আপনাকে স্টাফ হিসেবে যুক্ত হওয়ার জন্য আমন্ত্রণ জানানো হয়েছে
              </p>
            </div>

            {/* Invited Recipient Pill Card */}
            <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {loadState.invite.inviteeName}
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                  {loadState.invite.inviteeEmail}
                </p>
              </div>
              <span className="rounded-full bg-[#E9A426] text-[#06231E] px-2.5 py-0.5 text-xs font-bold tabular-nums shrink-0">
                Ext {loadState.invite.extension}
              </span>
            </div>

            {user ? (
              /* Already logged in flow */
              <div className="space-y-4">
                {(user.email || '').trim().toLowerCase() !==
                loadState.invite.inviteeEmail.trim().toLowerCase() ? (
                  <div className="space-y-3">
                    <div
                      role="alert"
                      className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 p-4 text-xs sm:text-sm text-[#B53714] dark:text-[#FFB09A] leading-relaxed"
                    >
                      আপনি বর্তমানে <strong className="font-semibold">{user.email}</strong> ইমেইলে লগইন আছেন, কিন্তু আমন্ত্রণটি{' '}
                      <strong className="font-semibold">{loadState.invite.inviteeEmail}</strong>-এর জন্য। অনুগ্রহ করে লগআউট করে সঠিক ইমেইলে প্রবেশ করুন।
                    </div>
                    <button
                      type="button"
                      onClick={() => void logOut()}
                      className="xona-btn-secondary w-full py-2.5 text-sm cursor-pointer"
                    >
                      <LogOut className="h-4 w-4" strokeWidth={1.9} />
                      <span>লগআউট করে অ্যাকাউন্ট বদলান</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {formError && (
                      <div
                        role="alert"
                        className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-xs sm:text-sm text-[#B53714] dark:text-[#FFB09A]"
                      >
                        {formError}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleAlreadySignedInAccept(loadState.invite)}
                      className="xona-btn-primary w-full py-3 text-sm cursor-pointer disabled:opacity-60"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                          <span>যুক্ত হচ্ছে...</span>
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-4 w-4" strokeWidth={2} />
                          <span>আমন্ত্রণ গ্রহণ করে প্যানেলে ঢুকুন</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* Logged out: Signup / Login Tabs */
              <div className="space-y-4">
                <div className="grid grid-cols-2 rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/60 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signup');
                      setFormError(null);
                    }}
                    className={`rounded-full py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                      authMode === 'signup'
                        ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                        : 'text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    নতুন অ্যাকাউন্ট
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setFormError(null);
                    }}
                    className={`rounded-full py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                      authMode === 'login'
                        ? 'bg-[#0E6B5C] text-[#FAF6F0] shadow-sm'
                        : 'text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    লগইন করুন
                  </button>
                </div>

                <form
                  onSubmit={(e) => void handleAuthAndAccept(e, loadState.invite)}
                  className="space-y-3.5"
                >
                  {authMode === 'signup' && (
                    <div>
                      <label className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] mb-1">
                        আপনার নাম
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={100}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="xona-input text-sm"
                        placeholder="আপনার নাম"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] mb-1">
                      ইমেইল (আমন্ত্রিত ইমেইল লিখুন)
                    </label>
                    <div className="relative">
                      <Mail
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
                        strokeWidth={1.8}
                      />
                      <input
                        type="email"
                        required
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        className="xona-input pl-10 text-sm"
                        placeholder={loadState.invite.inviteeEmail}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#274640] dark:text-[#B9CFC9] mb-1">
                      পাসওয়ার্ড
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="xona-input text-sm"
                      placeholder="কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড"
                    />
                  </div>

                  {formError && (
                    <div
                      role="alert"
                      className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs sm:text-sm text-[#B53714] dark:text-[#FFB09A]"
                    >
                      {formError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="xona-btn-primary w-full py-3 text-sm cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        <span>অপেক্ষা করুন...</span>
                      </>
                    ) : authMode === 'signup' ? (
                      <span>অ্যাকাউন্ট তৈরি করে যোগ দিন</span>
                    ) : (
                      <span>লগইন করে আমন্ত্রণ গ্রহণ করুন</span>
                    )}
                  </button>
                </form>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
