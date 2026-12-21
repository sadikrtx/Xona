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
      document.documentElement.style.setProperty('--xona-test-bar-h', '1.5rem');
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
      className="sticky top-0 z-[90] h-6 w-full bg-amber-500 text-[#1F1300] border-b border-amber-700/30 px-3 flex items-center justify-center gap-1.5 text-[10px] sm:text-[11px] font-bold select-none"
    >
      <FlaskConical className="h-3 w-3 shrink-0" strokeWidth={2.4} />
      <span className="truncate">
        TEST · <span className="font-mono">{ACTIVE_FIREBASE_PROJECT_ID}</span> — প্রোডাকশন আলাদা
      </span>
    </div>
  );
}
