import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import {
  dedupeActivePlansForDisplay,
  normalizeBillingPlanDoc,
  translateFirestoreBillingError,
} from '../lib/billingUtils';
import {
  DEFAULT_WORKER_URL_FOR_ENV,
  IS_TEST,
  isProductionWorkerUrl,
  sanitizeWorkerUrlForEnv,
} from '../lib/environment';
import {
  adminAuth,
  adminDb,
  db,
  handleAdminFirestoreError,
  OperationType,
  withTimeout,
} from '../lib/firebase';
import { DEFAULT_LAUNCH_SETTINGS, mergeLaunchSettings } from '../lib/launchDefaults';
import {
  DEFAULT_ABUSE_SETTINGS,
  DEFAULT_SESSION_IDLE_MINUTES,
  DEFAULT_TRIAL_MINUTES,
  validateSessionIdleMinutes,
} from '../lib/securityUtils';
import { logLaunchHistory } from '../lib/adminOpsUtils';
import type {
  BillingPlanRecord,
  DemoUsageSnapshot,
  LaunchSectionKey,
  LaunchSettings,
  PlanSettings,
  PlatformSecuritySettings,
  SiteSettings,
} from '../types/xona';

const DEFAULT_SITE_NAME = 'Xona';
const DEFAULT_WORKER_URL = DEFAULT_WORKER_URL_FOR_ENV;

interface SiteSettingsContextValue {
  siteName: string;
  workerUrl: string;
  trialMinutes: number;
  siteSettingsDoc: SiteSettings | null;
  platformSecurity: PlatformSecuritySettings;
  lastBackupAt: Timestamp | null;
  plans: PlanSettings | null;
  activePlans: BillingPlanRecord[];
  plansLoaded: boolean;
  plansError: string | null;
  retryPlans: () => Promise<void>;
  launchSettings: LaunchSettings;
  demoUsage: DemoUsageSnapshot | null;
  launchLoaded: boolean;
  settingsLoaded: boolean;
  ensureSiteSettingsExists: () => Promise<void>;
  updateSiteName: (nextName: string) => Promise<void>;
  updateWorkerUrl: (nextUrl: string) => Promise<void>;
  updateTrialMinutes: (minutes: number) => Promise<void>;
  updateDefaultAbuseAndIdle: (params: {
    defaultSessionIdleMinutes: number;
    defaultWidgetRateLimitPerMinute: number;
    defaultMaxCallDurationMinutes: number;
    defaultDailyMinuteCap: number;
  }) => Promise<void>;
  updatePlatformSecuritySettings: (next: Partial<PlatformSecuritySettings>) => Promise<void>;
  markBackupCompleted: (actorEmail?: string | null) => Promise<void>;
  updateLaunchSettings: (next: LaunchSettings) => Promise<void>;
  updateLaunchSection: (
    section: LaunchSectionKey,
    patch: Partial<LaunchSettings>,
    summary: string,
    actorUid?: string | null,
    actorEmail?: string | null,
  ) => Promise<void>;
}

const SiteSettingsContext = createContext<SiteSettingsContextValue | undefined>(undefined);

export function SiteSettingsProvider({ children }: { children: React.ReactNode }) {
  const [siteName, setSiteName] = useState<string>(DEFAULT_SITE_NAME);
  const [workerUrl, setWorkerUrl] = useState<string>(DEFAULT_WORKER_URL);
  const [siteTrialMinutes, setSiteTrialMinutes] = useState<number | null>(null);
  const [launchTrialMinutes, setLaunchTrialMinutes] = useState<number | null>(null);
  const [siteSettingsDoc, setSiteSettingsDoc] = useState<SiteSettings | null>(null);
  const [platformSecurity, setPlatformSecurity] = useState<PlatformSecuritySettings>({
    adminTotpEnabled: false,
    adminSessionIdleMinutes: DEFAULT_SESSION_IDLE_MINUTES,
  });
  const [plans, setPlans] = useState<PlanSettings | null>(null);
  const [catalogFromPlans, setCatalogFromPlans] = useState<BillingPlanRecord[]>([]);
  const [plansQueryFailed, setPlansQueryFailed] = useState(false);
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [rawPlansError, setRawPlansError] = useState<string | null>(null);
  const [plansReloadTick, setPlansReloadTick] = useState(0);
  const [launchSettings, setLaunchSettings] = useState<LaunchSettings>(DEFAULT_LAUNCH_SETTINGS);
  const [demoUsage, setDemoUsage] = useState<DemoUsageSnapshot | null>(null);
  const [launchLoaded, setLaunchLoaded] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

  const trialMinutes = siteTrialMinutes ?? launchTrialMinutes ?? DEFAULT_TRIAL_MINUTES;

  useEffect(() => {
    const usageRef = doc(db, 'settings', 'demoUsage');
    const unsub = onSnapshot(
      usageRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<DemoUsageSnapshot>;
          setDemoUsage({
            totalCalls: Math.max(0, Number(data.totalCalls || 0)),
            totalMinutesUsed: Math.max(0, Number(data.totalMinutesUsed || 0)),
            todayCalls: Math.max(0, Number(data.todayCalls || 0)),
            todayMinutesUsed: Math.max(0, Number(data.todayMinutesUsed || 0)),
            todayDateKey: typeof data.todayDateKey === 'string' ? data.todayDateKey : '',
            updatedAt: data.updatedAt ?? null,
          });
        } else {
          setDemoUsage(null);
        }
      },
      () => {
        setDemoUsage(null);
      },
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const siteRef = doc(db, 'settings', 'site');
    const unsubscribeSite = onSnapshot(
      siteRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<SiteSettings>;
          const configured =
            typeof data?.siteName === 'string' && data.siteName.trim().length > 0
              ? data.siteName.trim()
              : DEFAULT_SITE_NAME;
          setSiteName(configured);
          const rawWorker =
            typeof data?.workerUrl === 'string' && data.workerUrl.trim().length > 0
              ? data.workerUrl.trim().replace(/\/+$/, '')
              : data?.workerUrl === ''
                ? ''
                : DEFAULT_WORKER_URL;
          const configuredWorker = sanitizeWorkerUrlForEnv(rawWorker);
          setWorkerUrl(configuredWorker);
          const hasSiteTrial =
            data?.trialMinutes !== null &&
            data?.trialMinutes !== undefined &&
            String(data.trialMinutes).trim() !== '';
          const rawTrial = hasSiteTrial ? Number(data?.trialMinutes) : Number.NaN;
          setSiteTrialMinutes(
            Number.isFinite(rawTrial) && rawTrial >= 0 && rawTrial <= 60
              ? Math.round(rawTrial)
              : null,
          );
          setSiteSettingsDoc({
            siteName: configured,
            workerUrl: configuredWorker,
            trialMinutes:
              Number.isFinite(rawTrial) && rawTrial >= 0 && rawTrial <= 60
                ? Math.round(rawTrial)
                : undefined,
            lastBackupAt: data.lastBackupAt ?? null,
            lastBackupByEmail: data.lastBackupByEmail ?? null,
            defaultSessionIdleMinutes:
              typeof data.defaultSessionIdleMinutes === 'number'
                ? validateSessionIdleMinutes(data.defaultSessionIdleMinutes)
                : DEFAULT_SESSION_IDLE_MINUTES,
            defaultWidgetRateLimitPerMinute:
              typeof data.defaultWidgetRateLimitPerMinute === 'number'
                ? data.defaultWidgetRateLimitPerMinute
                : DEFAULT_ABUSE_SETTINGS.widgetRateLimitPerMinute,
            defaultMaxCallDurationMinutes:
              typeof data.defaultMaxCallDurationMinutes === 'number'
                ? data.defaultMaxCallDurationMinutes
                : DEFAULT_ABUSE_SETTINGS.maxCallDurationMinutes,
            defaultDailyMinuteCap:
              typeof data.defaultDailyMinuteCap === 'number'
                ? data.defaultDailyMinuteCap
                : DEFAULT_ABUSE_SETTINGS.dailyMinuteCap,
            updatedAt: data.updatedAt,
          });
        } else {
          setSiteName(DEFAULT_SITE_NAME);
          setWorkerUrl(DEFAULT_WORKER_URL);
          setSiteTrialMinutes(null);
          setSiteSettingsDoc(null);
        }
        setSettingsLoaded(true);
      },
      (error) => {
        console.warn('Could not listen to settings/site (using default branding):', error.message);
        setSettingsLoaded(true);
      },
    );

    // Super Admin security metadata lives on the isolated adminAuth / adminDb session
    let unsubscribeSecurity: (() => void) | null = null;
    const unsubscribeAdminAuth = onAuthStateChanged(adminAuth, (adminUser) => {
      if (unsubscribeSecurity) {
        unsubscribeSecurity();
        unsubscribeSecurity = null;
      }
      if (!adminUser) {
        setPlatformSecurity({
          adminTotpEnabled: false,
          adminSessionIdleMinutes: DEFAULT_SESSION_IDLE_MINUTES,
        });
        return;
      }
      const securityRef = doc(adminDb, 'settings', 'security');
      unsubscribeSecurity = onSnapshot(
        securityRef,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data() as Partial<PlatformSecuritySettings>;
            setPlatformSecurity({
              adminTotpEnabled: data.adminTotpEnabled === true,
              adminSessionIdleMinutes:
                typeof data.adminSessionIdleMinutes === 'number'
                  ? validateSessionIdleMinutes(data.adminSessionIdleMinutes)
                  : DEFAULT_SESSION_IDLE_MINUTES,
              updatedAt: data.updatedAt ?? null,
            });
          } else {
            setPlatformSecurity({
              adminTotpEnabled: false,
              adminSessionIdleMinutes: DEFAULT_SESSION_IDLE_MINUTES,
            });
          }
        },
        () => {
          // Non-allowlisted sessions fail silently until rejected
        },
      );
    });

    const launchRef = doc(db, 'settings', 'launch');
    const unsubscribeLaunch = onSnapshot(
      launchRef,
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data() as Partial<LaunchSettings>;
          const merged = mergeLaunchSettings(raw);
          setLaunchSettings(merged);
          const hasLaunchTrial =
            raw?.trialMinutes !== null &&
            raw?.trialMinutes !== undefined &&
            String(raw.trialMinutes).trim() !== '';
          const rawTrial = hasLaunchTrial ? Number(raw?.trialMinutes) : Number.NaN;
          setLaunchTrialMinutes(
            Number.isFinite(rawTrial) && rawTrial >= 0 && rawTrial <= 60
              ? Math.round(rawTrial)
              : null,
          );
        } else {
          setLaunchSettings(DEFAULT_LAUNCH_SETTINGS);
          setLaunchTrialMinutes(null);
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
      unsubscribeAdminAuth();
      if (unsubscribeSecurity) unsubscribeSecurity();
      unsubscribeLaunch();
    };
  }, []);

  // Dedicated plans & catalog subscription with 9s timeout guard and manual retry support
  useEffect(() => {
    let settled = false;
    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      setPlansQueryFailed(true);
      setRawPlansError('প্যাকেজ তালিকা লোড করতে সময় বেশি লাগছে। অনুগ্রহ করে আবার চেষ্টা করুন।');
      setPlansLoaded(true);
    }, 9000);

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

    // Canonical active plans catalog (single-field filter avoids composite index and satisfies rules)
    const catalogQuery = query(
      collection(db, 'plans'),
      where('isActive', '==', true),
      limit(50),
    );
    const unsubscribeCatalog = onSnapshot(
      catalogQuery,
      (snap) => {
        settled = true;
        window.clearTimeout(timeoutId);
        const list = dedupeActivePlansForDisplay(
          snap.docs.map((d) => normalizeBillingPlanDoc(d.id, d.data() as Record<string, unknown>)),
        );
        setCatalogFromPlans(list);
        setPlansQueryFailed(false);
        setRawPlansError(null);
        setPlansLoaded(true);
      },
      (error) => {
        settled = true;
        window.clearTimeout(timeoutId);
        console.warn('Could not listen to public plans catalog:', error.message);
        setCatalogFromPlans([]);
        setPlansQueryFailed(true);
        setRawPlansError(translateFirestoreBillingError(error, 'plans_read_public'));
        setPlansLoaded(true);
      },
    );

    return () => {
      window.clearTimeout(timeoutId);
      unsubscribePlans();
      unsubscribeCatalog();
    };
  }, [plansReloadTick]);

  const retryPlans = useCallback(async () => {
    setPlansLoaded(false);
    setPlansQueryFailed(false);
    setRawPlansError(null);
    setPlansReloadTick((prev) => prev + 1);
    try {
      const catalogQuery = query(
        collection(db, 'plans'),
        where('isActive', '==', true),
        limit(50),
      );
      const snap = await withTimeout(getDocs(catalogQuery), 8000, 'plans_timeout');
      const list = dedupeActivePlansForDisplay(
        snap.docs.map((d) => normalizeBillingPlanDoc(d.id, d.data() as Record<string, unknown>)),
      );
      setCatalogFromPlans(list);
      setPlansQueryFailed(false);
      setRawPlansError(null);
      setPlansLoaded(true);
    } catch (error) {
      setPlansQueryFailed(true);
      setRawPlansError(translateFirestoreBillingError(error, 'plans_read_public'));
      setPlansLoaded(true);
    }
  }, []);

  // Keep page <title> and og:title dynamically synced with siteName (+ [TEST] prefix in TEST env only)
  useEffect(() => {
    const baseTitle = `${siteName} — আপনার ব্যবসার AI কল সেন্টার`;
    const fullTitle = IS_TEST ? `[TEST] ${baseTitle}` : baseTitle;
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
          workerUrl: DEFAULT_WORKER_URL,
          trialMinutes: DEFAULT_TRIAL_MINUTES,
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
    const siteRef = doc(adminDb, 'settings', 'site');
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
      handleAdminFirestoreError(error, OperationType.WRITE, 'settings/site');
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
        if (IS_TEST && isProductionWorkerUrl(clean)) {
          throw new Error(
            'TEST পরিবেশে প্রোডাকশন Worker URL (xona.muktasadik8.workers.dev) ব্যবহার করা যাবে না — আলাদা TEST Worker URL দিন।',
          );
        }
      }

      const siteRef = doc(adminDb, 'settings', 'site');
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
        handleAdminFirestoreError(error, OperationType.WRITE, 'settings/site');
      }
    },
    [siteName],
  );

  const updateTrialMinutes = useCallback(async (minutes: number) => {
    const clean = Math.max(0, Math.min(60, Math.round(Number(minutes) || 0)));
    try {
      await setDoc(
        doc(adminDb, 'settings', 'site'),
        {
          trialMinutes: clean,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      await setDoc(
        doc(adminDb, 'settings', 'launch'),
        {
          trialMinutes: clean,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      handleAdminFirestoreError(error, OperationType.WRITE, 'settings/site');
    }
  }, []);

  const updateDefaultAbuseAndIdle = useCallback(
    async (params: {
      defaultSessionIdleMinutes: number;
      defaultWidgetRateLimitPerMinute: number;
      defaultMaxCallDurationMinutes: number;
      defaultDailyMinuteCap: number;
    }) => {
      try {
        await setDoc(
          doc(adminDb, 'settings', 'site'),
          {
            defaultSessionIdleMinutes: validateSessionIdleMinutes(params.defaultSessionIdleMinutes),
            defaultWidgetRateLimitPerMinute: Math.max(
              1,
              Math.min(60, Math.round(Number(params.defaultWidgetRateLimitPerMinute) || 6)),
            ),
            defaultMaxCallDurationMinutes: Math.max(
              1,
              Math.min(60, Math.round(Number(params.defaultMaxCallDurationMinutes) || 10)),
            ),
            defaultDailyMinuteCap: Math.max(
              0,
              Math.min(100000, Math.round(Number(params.defaultDailyMinuteCap) || 0)),
            ),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch (error) {
        handleAdminFirestoreError(error, OperationType.WRITE, 'settings/site');
      }
    },
    [],
  );

  const updatePlatformSecuritySettings = useCallback(
    async (next: Partial<PlatformSecuritySettings>) => {
      try {
        await setDoc(
          doc(adminDb, 'settings', 'security'),
          {
            ...(typeof next.adminTotpEnabled === 'boolean'
              ? { adminTotpEnabled: next.adminTotpEnabled }
              : {}),
            ...(typeof next.adminSessionIdleMinutes === 'number'
              ? { adminSessionIdleMinutes: validateSessionIdleMinutes(next.adminSessionIdleMinutes) }
              : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } catch (error) {
        handleAdminFirestoreError(error, OperationType.WRITE, 'settings/security');
      }
    },
    [],
  );

  const markBackupCompleted = useCallback(async (actorEmail?: string | null) => {
    try {
      await setDoc(
        doc(adminDb, 'settings', 'site'),
        {
          lastBackupAt: serverTimestamp(),
          lastBackupByEmail: actorEmail || null,
        },
        { merge: true },
      );
    } catch (error) {
      handleAdminFirestoreError(error, OperationType.WRITE, 'settings/site');
    }
  }, []);

  const updateLaunchSettings = useCallback(async (next: LaunchSettings) => {
    const clean = mergeLaunchSettings(next);
    const cleanTrial = Math.max(0, Math.min(60, Math.round(clean.trialMinutes)));
    const payload = {
      heroTitle: clean.heroTitle.slice(0, 200),
      heroSubtitle: clean.heroSubtitle.slice(0, 600),
      heroCtaLabel: clean.heroCtaLabel.slice(0, 100),
      demoEnabled: Boolean(clean.demoEnabled),
      demoCapMinutes: Math.max(1, Math.min(15, Math.round(clean.demoCapMinutes))),
      demoTenantId: clean.demoTenantId.slice(0, 128),
      demoWidgetKey: clean.demoWidgetKey.slice(0, 128),
      demoBudgetMinutes: Math.max(1, Math.min(100000, Math.round(clean.demoBudgetMinutes))),
      demoDailyCapMinutes: Math.max(1, Math.min(10000, Math.round(clean.demoDailyCapMinutes))),
      demoMaxCallsPerVisitorPerDay: Math.max(
        1,
        Math.min(20, Math.round(clean.demoMaxCallsPerVisitorPerDay)),
      ),
      demoAllowedOrigins: clean.demoAllowedOrigins.slice(0, 10),
      trialMinutes: cleanTrial,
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
      await setDoc(doc(adminDb, 'settings', 'launch'), payload, { merge: true });
      await setDoc(
        doc(adminDb, 'settings', 'site'),
        { trialMinutes: cleanTrial, updatedAt: serverTimestamp() },
        { merge: true },
      );
    } catch (error) {
      handleAdminFirestoreError(error, OperationType.WRITE, 'settings/launch');
    }
  }, []);

  const updateLaunchSection = useCallback(
    async (
      section: LaunchSectionKey,
      patch: Partial<LaunchSettings>,
      summary: string,
      actorUid?: string | null,
      actorEmail?: string | null,
    ) => {
      const merged = mergeLaunchSettings({ ...launchSettings, ...patch });
      const payload: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };

      if (section === 'demo_hero') {
        const cleanTrial = Math.max(0, Math.min(60, Math.round(merged.trialMinutes)));
        payload.heroTitle = merged.heroTitle.slice(0, 200);
        payload.heroSubtitle = merged.heroSubtitle.slice(0, 600);
        payload.heroCtaLabel = merged.heroCtaLabel.slice(0, 100);
        payload.demoEnabled = Boolean(merged.demoEnabled);
        payload.demoCapMinutes = Math.max(1, Math.min(15, Math.round(merged.demoCapMinutes)));
        payload.demoTenantId = merged.demoTenantId.slice(0, 128);
        payload.demoWidgetKey = merged.demoWidgetKey.slice(0, 128);
        payload.demoBudgetMinutes = Math.max(
          1,
          Math.min(100000, Math.round(merged.demoBudgetMinutes)),
        );
        payload.demoDailyCapMinutes = Math.max(
          1,
          Math.min(10000, Math.round(merged.demoDailyCapMinutes)),
        );
        payload.demoMaxCallsPerVisitorPerDay = Math.max(
          1,
          Math.min(20, Math.round(merged.demoMaxCallsPerVisitorPerDay)),
        );
        payload.demoAllowedOrigins = merged.demoAllowedOrigins.slice(0, 10);
        payload.trialMinutes = cleanTrial;
      } else if (section === 'announcement_maintenance') {
        payload.announcementActive = Boolean(merged.announcementActive);
        payload.announcementText = merged.announcementText.slice(0, 300);
        payload.maintenanceMode = Boolean(merged.maintenanceMode);
        payload.maintenanceText = merged.maintenanceText.slice(0, 400);
      } else if (section === 'faqs') {
        payload.faqs = merged.faqs.slice(0, 30).map((item, idx) => ({
          id: item.id || `faq-${idx + 1}`,
          question: item.question.slice(0, 240),
          answer: item.answer.slice(0, 1500),
        }));
      } else if (section === 'contact') {
        payload.contact = {
          phone: merged.contact.phone.slice(0, 40),
          whatsapp: merged.contact.whatsapp.slice(0, 40),
          email: merged.contact.email.slice(0, 150),
          address: merged.contact.address.slice(0, 250),
          hours: merged.contact.hours.slice(0, 120),
        };
      } else if (section === 'policies') {
        payload.policies = {
          privacy: merged.policies.privacy.slice(0, 12000),
          terms: merged.policies.terms.slice(0, 12000),
          refund: merged.policies.refund.slice(0, 12000),
        };
      }

      try {
        await setDoc(doc(adminDb, 'settings', 'launch'), payload, { merge: true });
        if (section === 'demo_hero' && typeof payload.trialMinutes === 'number') {
          await setDoc(
            doc(adminDb, 'settings', 'site'),
            { trialMinutes: payload.trialMinutes, updatedAt: serverTimestamp() },
            { merge: true },
          );
        }
        await logLaunchHistory(adminDb, {
          section,
          summary,
          actorUid,
          actorEmail,
        });
      } catch (error) {
        handleAdminFirestoreError(error, OperationType.WRITE, 'settings/launch');
      }
    },
    [launchSettings],
  );

  const fallbackCatalogFromSettings = useMemo<BillingPlanRecord[]>(() => {
    const raw = plans?.publicCatalog;
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const normalized: BillingPlanRecord[] = [];
    for (let i = 0; i < raw.length; i++) {
      const item = raw[i];
      if (!item || typeof item !== 'object') continue;
      const rec = item as unknown as Record<string, unknown>;
      const id =
        typeof rec.planId === 'string' && rec.planId.trim().length > 0
          ? rec.planId.trim()
          : `public_plan_${i + 1}`;
      normalized.push(normalizeBillingPlanDoc(id, { ...rec, isActive: true }));
    }
    return dedupeActivePlansForDisplay(normalized);
  }, [plans]);

  const activePlans = useMemo<BillingPlanRecord[]>(() => {
    if (catalogFromPlans.length > 0) return catalogFromPlans;
    return fallbackCatalogFromSettings;
  }, [catalogFromPlans, fallbackCatalogFromSettings]);

  const plansError = useMemo<string | null>(() => {
    if (catalogFromPlans.length > 0 || fallbackCatalogFromSettings.length > 0) return null;
    if (!plansQueryFailed) return null;
    return rawPlansError;
  }, [plansQueryFailed, catalogFromPlans.length, fallbackCatalogFromSettings.length, rawPlansError]);

  return (
    <SiteSettingsContext.Provider
      value={{
        siteName,
        workerUrl,
        trialMinutes,
        siteSettingsDoc,
        platformSecurity,
        lastBackupAt: siteSettingsDoc?.lastBackupAt ?? null,
        plans,
        activePlans,
        plansLoaded,
        plansError,
        retryPlans,
        launchSettings: { ...launchSettings, trialMinutes },
        demoUsage,
        launchLoaded,
        settingsLoaded,
        ensureSiteSettingsExists,
        updateSiteName,
        updateWorkerUrl,
        updateTrialMinutes,
        updateDefaultAbuseAndIdle,
        updatePlatformSecuritySettings,
        markBackupCompleted,
        updateLaunchSettings,
        updateLaunchSection,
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
