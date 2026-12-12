import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { PlanSettings } from '../types/xona';

const DEFAULT_SITE_NAME = 'Xona';

interface SiteSettingsContextValue {
  siteName: string;
  workerUrl: string;
  plans: PlanSettings | null;
  settingsLoaded: boolean;
  ensureSiteSettingsExists: () => Promise<void>;
  updateSiteName: (nextName: string) => Promise<void>;
  updateWorkerUrl: (nextUrl: string) => Promise<void>;
}

const SiteSettingsContext = createContext<SiteSettingsContextValue | undefined>(undefined);

export function SiteSettingsProvider({ children }: { children: React.ReactNode }) {
  const [siteName, setSiteName] = useState<string>(DEFAULT_SITE_NAME);
  const [workerUrl, setWorkerUrl] = useState<string>('');
  const [plans, setPlans] = useState<PlanSettings | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  useEffect(() => {
    const siteRef = doc(db, 'settings', 'site');
    const unsubscribeSite = onSnapshot(
      siteRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const configured =
            typeof data?.siteName === 'string' && data.siteName.trim().length > 0
              ? data.siteName.trim()
              : DEFAULT_SITE_NAME;
          setSiteName(configured);
          const configuredWorker =
            typeof data?.workerUrl === 'string'
              ? data.workerUrl.trim().replace(/\/+$/, '')
              : '';
          setWorkerUrl(configuredWorker);
        } else {
          setSiteName(DEFAULT_SITE_NAME);
          setWorkerUrl('');
        }
        setSettingsLoaded(true);
      },
      (error) => {
        console.warn('Could not listen to settings/site (using default branding):', error.message);
        setSettingsLoaded(true);
      },
    );

    const plansRef = doc(db, 'settings', 'plans');
    const unsubscribePlans = onSnapshot(
      plansRef,
      (snap) => {
        if (snap.exists()) {
          setPlans(snap.data() as PlanSettings);
        } else {
          setPlans(null);
        }
      },
      (error) => {
        console.warn('Could not listen to settings/plans (using default plans):', error.message);
      },
    );

    return () => {
      unsubscribeSite();
      unsubscribePlans();
    };
  }, []);

  // Keep page <title> and og:title dynamically synced with siteName
  useEffect(() => {
    const fullTitle = `${siteName} — আপনার ব্যবসার AI কল সেন্টার`;
    document.title = fullTitle;
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) {
      ogTitle.setAttribute('content', fullTitle);
    }
  }, [siteName]);

  // Create settings/site ONLY if missing; never overwrite existing values
  const ensureSiteSettingsExists = useCallback(async () => {
    const siteRef = doc(db, 'settings', 'site');
    try {
      const snap = await getDoc(siteRef);
      if (!snap.exists()) {
        await setDoc(siteRef, {
          siteName: DEFAULT_SITE_NAME,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      // If another client created it concurrently or rules reject, do not crash user flow
      console.warn('Could not initialize settings/site:', error);
    }
  }, []);

  const updateSiteName = useCallback(async (nextName: string) => {
    const clean = nextName.trim().slice(0, 64);
    if (!clean) {
      throw new Error('প্ল্যাটফর্মের নাম খালি রাখা যাবে না।');
    }
    const siteRef = doc(db, 'settings', 'site');
    try {
      await setDoc(
        siteRef,
        {
          siteName: clean,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'settings/site');
    }
  }, []);

  const updateWorkerUrl = useCallback(
    async (nextUrl: string) => {
      const clean = nextUrl.trim().replace(/\/+$/, '').slice(0, 500);
      if (clean) {
        if (!clean.startsWith('https://')) {
          throw new Error('Worker URL অবশ্যই https:// দিয়ে শুরু হতে হবে।');
        }
        try {
          const parsed = new URL(clean);
          if (parsed.protocol !== 'https:' || !parsed.hostname) {
            throw new Error('invalid');
          }
        } catch {
          throw new Error('সঠিক https:// Worker URL লিখুন।');
        }
      }

      const siteRef = doc(db, 'settings', 'site');
      try {
        const snap = await getDoc(siteRef);
        const existingName =
          snap.exists() && typeof snap.data()?.siteName === 'string' && snap.data().siteName.trim()
            ? snap.data().siteName.trim()
            : siteName || DEFAULT_SITE_NAME;
        await setDoc(
          siteRef,
          {
            siteName: existingName,
            workerUrl: clean,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'settings/site');
      }
    },
    [siteName],
  );

  return (
    <SiteSettingsContext.Provider
      value={{
        siteName,
        workerUrl,
        plans,
        settingsLoaded,
        ensureSiteSettingsExists,
        updateSiteName,
        updateWorkerUrl,
      }}
    >
      {children}
    </SiteSettingsContext.Provider>
  );
}

export function useSiteSettings() {
  const ctx = useContext(SiteSettingsContext);
  if (!ctx) {
    throw new Error('useSiteSettings must be used within SiteSettingsProvider');
  }
  return ctx;
}
