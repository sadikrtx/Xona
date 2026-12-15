import { useEffect } from 'react';
import { FlaskConical } from 'lucide-react';
import { ACTIVE_FIREBASE_PROJECT_ID, IS_TEST } from '../lib/environment';

/**
 * Top amber environment banner rendered exclusively in TEST mode
 * (xona-call-test.web.app, AI Studio preview, localhost, etc.).
 * Returns null in PRODUCTION (xonacall.web.app / xonacall.firebaseapp.com).
 */
export function TestEnvironmentBanner() {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (IS_TEST) {
      document.documentElement.style.setProperty('--xona-test-bar-h', '2rem');
      document.documentElement.dataset.xonaEnv = 'test';
    } else {
      document.documentElement.style.removeProperty('--xona-test-bar-h');
      delete document.documentElement.dataset.xonaEnv;
    }
    return () => {
      document.documentElement.style.removeProperty('--xona-test-bar-h');
    };
  }, []);

  if (!IS_TEST) return null;

  return (
    <div
      role="status"
      aria-label="TEST Environment Banner"
      className="sticky top-0 z-[90] h-8 w-full bg-amber-500 text-[#1F1300] border-b border-amber-700/35 px-3 flex items-center justify-center gap-2 text-[11px] sm:text-xs font-bold shadow-sm select-none"
    >
      <FlaskConical className="h-3.5 w-3.5 shrink-0" strokeWidth={2.4} />
      <span className="truncate">
        TEST সাইট · ডাটাবেস: <span className="font-mono">{ACTIVE_FIREBASE_PROJECT_ID}</span> — এখানে টেস্ট ও ডেমো ডেটা চলছে (প্রোডাকশন সম্পূর্ণ আলাদা)
      </span>
    </div>
  );
}
