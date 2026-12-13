import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { DEFAULT_LAUNCH_SETTINGS, mergeLaunchSettings } from '../lib/launchDefaults';
import type { BillingPlanRecord, LaunchSettings, PlanSettings } from '../types/xona';

const DEFAULT_SITE_NAME = 'Xona';

interface SiteSettingsContextValue {
  siteName: string;
  workerUrl: string;
  plans: PlanSettings | null;
  activePlans: BillingPlanRecord[];
  launchSettings: LaunchSettings;
  launchLoaded: boolean;
  settingsLoaded: boolean;
  ensureSiteSettingsExists: () => Promise<void>;
  updateSiteName: (nextName: string) => Promise<void>;
  updateWorkerUrl: (nextUrl: string) => Promise<void>;
  updateLaunchSettings: (next: LaunchSettings) => Promise<void>;
}

const SiteSettingsContext = createContext<SiteSettingsContextValue | undefined>(undefined);

export function SiteSettingsProvider({ children }: { children: React.ReactNode }) {
  const [siteName, setSiteName] = useState<string>(DEFAULT_SITE_NAME);
  const [workerUrl, setWorkerUrl] = useState<string>('');
  const [plans, setPlans] = useState<PlanSettings | null>(null);
  const [activePlans, setActivePlans] = useState<BillingPlanRecord[]>([]);
  const [launchSettings, setLaunchSettings] = useState<LaunchSettings>(DEFAULT_LAUNCH_SETTINGS);
  const [launchLoaded, setLaunchLoaded] = useState(false);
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

    const catalogQuery = query(
      collection(db, 'plans'),
      orderBy('sortOrder', 'asc'),
      limit(50),
    );
    const unsubscribeCatalog = onSnapshot(
      catalogQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<BillingPlanRecord, 'id'>),
          }))
          .filter((p) => p.isActive === true);
        setActivePlans(list);
      },
      (error) => {
        console.warn('Could not listen to public plans catalog:', error.message);
      },
    );

    const launchRef = doc(db, 'settings', 'launch');
    const unsubscribeLaunch = onSnapshot(
      launchRef,
      (snap) => {
        if (snap.exists()) {
          setLaunchSettings(mergeLaunchSettings(snap.data() as Partial<LaunchSettings>));
        } else {
          setLaunchSettings(DEFAULT_LAUNCH_SETTINGS);
        }
        setLaunchLoaded(true);
      },
      (error) => {
        console.warn('Could not listen to settings/launch (using defaults):', error.message);
        setLaunchLoaded(true);
      },
    );

    return () => {
      unsubscribeSite();
      unsubscribePlans();
      unsubscribeCatalog();
      unsubscribeLaunch();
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

  const updateLaunchSettings = useCallback(async (next: LaunchSettings) => {
    const clean = mergeLaunchSettings(next);
    const payload = {
      heroTitle: clean.heroTitle.slice(0, 200),
      heroSubtitle: clean.heroSubtitle.slice(0, 600),
      heroCtaLabel: clean.heroCtaLabel.slice(0, 100),
      demoCapMinutes: Math.max(1, Math.min(15, Math.round(clean.demoCapMinutes))),
      demoTenantId: clean.demoTenantId.slice(0, 128),
      demoWidgetKey: clean.demoWidgetKey.slice(0, 128),
      trialMinutes: Math.max(0, Math.min(60, Math.round(clean.trialMinutes))),
      announcementActive: Boolean(clean.announcementActive),
      announcementText: clean.announcementText.slice(0, 300),
      maintenanceMode: Boolean(clean.maintenanceMode),
      maintenanceText: clean.maintenanceText.slice(0, 400),
      faqs: clean.faqs.slice(0, 30).map((item, idx) => ({
        id: item.id || `faq-${idx + 1}`,
        question: item.question.slice(0, 240),
        answer: item.answer.slice(0, 1500),
      })),
      contact: {
        phone: clean.contact.phone.slice(0, 40),
        whatsapp: clean.contact.whatsapp.slice(0, 40),
        email: clean.contact.email.slice(0, 150),
        address: clean.contact.address.slice(0, 250),
        hours: clean.contact.hours.slice(0, 120),
      },
      policies: {
        privacy: clean.policies.privacy.slice(0, 12000),
        terms: clean.policies.terms.slice(0, 12000),
        refund: clean.policies.refund.slice(0, 12000),
      },
      updatedAt: serverTimestamp(),
    };

    try {
      await setDoc(doc(db, 'settings', 'launch'), payload, { merge: true });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'settings/launch');
    }
  }, []);

  return (
    <SiteSettingsContext.Provider
      value={{
        siteName,
        workerUrl,
        plans,
        activePlans,
        launchSettings,
        launchLoaded,
        settingsLoaded,
        ensureSiteSettingsExists,
        updateSiteName,
        updateWorkerUrl,
        updateLaunchSettings,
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
