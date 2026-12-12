import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2, LogIn } from 'lucide-react';
import { AuthSplitShell } from '../components/AuthSplitShell';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { translateAuthError } from '../lib/firebase';

export function LoginPage() {
  const { siteName } = useSiteSettings();
  const { signIn, user, authReady, profileLoading, isSuperAdmin } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (authReady && !profileLoading && user) {
      navigate(isSuperAdmin ? '/admin' : '/app', { replace: true });
    }
  }, [authReady, profileLoading, user, isSuperAdmin, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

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
      const result = await signIn(email, password);
      navigate(result.isSuperAdmin ? '/admin' : '/app', { replace: true });
    } catch (err) {
      setErrorMessage(translateAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthSplitShell
      orbHeadline="প্রতিটি কাস্টমার কল ধরুন, ২৪ ঘণ্টা বাংলায়"
      orbSubline={`আপনার ${siteName} প্যানেলে প্রবেশ করে ব্যবসার কল ও মিনিট ব্যালান্স পরিচালনা করুন।`}
    >
      <div>
        <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          লগইন করুন
        </h1>
        <p className="mt-2 text-sm text-[#42665E] dark:text-[#B9CFC9]">
          আপনার {siteName} অ্যাকাউন্টের ইমেইল ও পাসওয়ার্ড দিন।
        </p>

        {errorMessage && (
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
            <label
              htmlFor="login-password"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              পাসওয়ার্ড
            </label>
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
                {showPassword ? <EyeOff className="h-4 w-4" strokeWidth={1.8} /> : <Eye className="h-4 w-4" strokeWidth={1.8} />}
              </button>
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
                <span>প্রবেশ করা হচ্ছে...</span>
              </>
            ) : (
              <>
                <LogIn className="h-4 w-4" strokeWidth={2} />
                <span>লগইন</span>
              </>
            )}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-[#42665E] dark:text-[#B9CFC9]">
          নতুন অ্যাকাউন্ট খুলতে চান?{' '}
          <Link
            to="/signup"
            className="font-semibold text-[#0E6B5C] hover:underline dark:text-[#E9A426]"
          >
            শুরু করুন
          </Link>
        </p>
      </div>
    </AuthSplitShell>
  );
}
