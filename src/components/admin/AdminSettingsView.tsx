import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  DatabaseBackup,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  FlaskConical,
  Globe,
  KeyRound,
  Loader2,
  Plus,
  QrCode,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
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
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  buildSecretFreeBackupPreview,
  validateSuperAdminEmailListUpdate,
  type BackupPreviewSummary,
} from '../../lib/adminAuditUtils';
import { seedTestEnvironmentDemoTenants } from '../../lib/adminOpsUtils';
import { executePlanDedupeAndCanonicalSync, formatBnNumber } from '../../lib/billingUtils';
import { ACTIVE_FIREBASE_PROJECT_ID, IS_TEST } from '../../lib/environment';
import { adminDb as db } from '../../lib/firebase';
import {
  buildOtpAuthUri,
  computePlatformRestoreDiff,
  DEFAULT_ABUSE_SETTINGS,
  DEFAULT_SESSION_IDLE_MINUTES,
  generateBackupCodes,
  generateBase32Secret,
  hashSecretCode,
  sanitizeForExport,
  triggerJsonDownload,
  validatePlatformBackupBundle,
  validateSessionIdleMinutes,
  verifyTotpCode,
  type PlatformBackupBundle,
} from '../../lib/securityUtils';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type AdminTabId,
  type TenantRecord,
} from '../../types/xona';
import { BrainWorkerCard } from './BrainWorkerCard';
import { PayVerifyConnectionCard } from './PayVerifyConnectionCard';
import { XadikConnectionCard } from './XadikConnectionCard';

interface AdminSettingsViewProps {
  tenants: TenantRecord[];
  onNavigateTab?: (tab: AdminTabId) => void;
}

export function AdminSettingsView({ tenants, onNavigateTab }: AdminSettingsViewProps) {
  const {
    adminUser: user,
    adminTotpEnabled: totpEnabled,
    markAdminTotpVerifiedForSession: markTotpVerifiedForSession,
  } = useAuth();
  const {
    siteName,
    workerUrl,
    trialMinutes,
    siteSettingsDoc,
    platformSecurity,
    lastBackupAt,
    activePlans,
    launchSettings,
    updateSiteName,
    updateTrialMinutes,
    updateDefaultAbuseAndIdle,
    updatePlatformSecuritySettings,
    markBackupCompleted,
  } = useSiteSettings();

  // Branding
  const [draftSiteName, setDraftSiteName] = useState(siteName);
  const [savingBrand, setSavingBrand] = useState(false);

  // Trial & Platform Default Limits
  const [draftTrialMinutes, setDraftTrialMinutes] = useState(trialMinutes);
  const [savingTrial, setSavingTrial] = useState(false);
  const [defaultIdleMins, setDefaultIdleMins] = useState(
    siteSettingsDoc?.defaultSessionIdleMinutes ?? DEFAULT_SESSION_IDLE_MINUTES,
  );
  const [defaultWidgetRate, setDefaultWidgetRate] = useState(
    siteSettingsDoc?.defaultWidgetRateLimitPerMinute ??
      DEFAULT_ABUSE_SETTINGS.widgetRateLimitPerMinute,
  );
  const [defaultMaxDuration, setDefaultMaxDuration] = useState(
    siteSettingsDoc?.defaultMaxCallDurationMinutes ??
      DEFAULT_ABUSE_SETTINGS.maxCallDurationMinutes,
  );
  const [defaultDailyCap, setDefaultDailyCap] = useState(
    siteSettingsDoc?.defaultDailyMinuteCap ?? DEFAULT_ABUSE_SETTINGS.dailyMinuteCap,
  );
  const [savingDefaults, setSavingDefaults] = useState(false);

  // Admin 2FA & Session Idle Timeout
  const [adminIdleMinutes, setAdminIdleMinutes] = useState(
    platformSecurity.adminSessionIdleMinutes ?? DEFAULT_SESSION_IDLE_MINUTES,
  );
  const [savingAdminSecurity, setSavingAdminSecurity] = useState(false);
  const [totpSetupActive, setTotpSetupActive] = useState(false);
  const [totpDraftSecret, setTotpDraftSecret] = useState('');
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [totpVerifyInput, setTotpVerifyInput] = useState('');
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpError, setTotpError] = useState<string | null>(null);
  const [revealedBackupCodes, setRevealedBackupCodes] = useState<string[] | null>(null);

  // Super Admin Email Allow-list (settings/superAdmins)
  const [superAdminEmails, setSuperAdminEmails] = useState<string[]>([]);
  const [superAdminsLoading, setSuperAdminsLoading] = useState(true);
  const [newSuperAdminEmail, setNewSuperAdminEmail] = useState('');
  const [superAdminBusy, setSuperAdminBusy] = useState(false);
  const [superAdminErr, setSuperAdminErr] = useState<string | null>(null);

  // Backup & Restore state
  const [exportingBackup, setExportingBackup] = useState(false);
  const [loadingBackupPreview, setLoadingBackupPreview] = useState(false);
  const [backupPreview, setBackupPreview] = useState<BackupPreviewSummary | null>(null);
  const [restoreFileName, setRestoreFileName] = useState<string | null>(null);
  const [restoreBundle, setRestoreBundle] = useState<PlatformBackupBundle | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [existingPlanIds, setExistingPlanIds] = useState<string[]>([]);
  const [applyingRestore, setApplyingRestore] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  // Launch checklist live worker test
  const [workerHealthOk, setWorkerHealthOk] = useState<boolean | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  // TEST-only sandbox seeder state (never active in production)
  const [seedingTestSandbox, setSeedingTestSandbox] = useState(false);

  // Shared toast / banner
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraftSiteName(siteName);
  }, [siteName]);

  useEffect(() => {
    setDraftTrialMinutes(trialMinutes);
  }, [trialMinutes]);

  useEffect(() => {
    if (siteSettingsDoc) {
      setDefaultIdleMins(
        siteSettingsDoc.defaultSessionIdleMinutes ?? DEFAULT_SESSION_IDLE_MINUTES,
      );
      setDefaultWidgetRate(
        siteSettingsDoc.defaultWidgetRateLimitPerMinute ??
          DEFAULT_ABUSE_SETTINGS.widgetRateLimitPerMinute,
      );
      setDefaultMaxDuration(
        siteSettingsDoc.defaultMaxCallDurationMinutes ??
          DEFAULT_ABUSE_SETTINGS.maxCallDurationMinutes,
      );
      setDefaultDailyCap(
        siteSettingsDoc.defaultDailyMinuteCap ?? DEFAULT_ABUSE_SETTINGS.dailyMinuteCap,
      );
    }
  }, [siteSettingsDoc]);

  useEffect(() => {
    if (typeof platformSecurity.adminSessionIdleMinutes === 'number') {
      setAdminIdleMinutes(platformSecurity.adminSessionIdleMinutes);
    }
  }, [platformSecurity.adminSessionIdleMinutes]);

  // Preload all existing plan IDs (active + inactive) for accurate restore diff preview
  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const snap = await getDocs(query(collection(db, 'plans'), limit(200)));
        if (mounted) {
          setExistingPlanIds(snap.docs.map((d) => d.id));
        }
      } catch {
        // Fallback silently
      }
    })();
    return () => {
      mounted = false;
    };
  }, [activePlans.length]);

  // Live Super Admin email allow-list (settings/superAdmins)
  useEffect(() => {
    const ref = doc(db, 'settings', 'superAdmins');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as { emails?: unknown };
          const list = Array.isArray(data.emails)
            ? data.emails
                .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
                .map((e) => e.trim().toLowerCase())
            : [];
          setSuperAdminEmails(Array.from(new Set(list)));
        } else {
          setSuperAdminEmails(user?.email ? [user.email.toLowerCase()] : []);
        }
        setSuperAdminsLoading(false);
      },
      () => {
        setSuperAdminErr('সুপার অ্যাডমিন ইমেইল তালিকা লোড করা যায়নি।');
        setSuperAdminsLoading(false);
      },
    );
    return () => unsub();
  }, [user?.email]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const handleSaveBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavingBrand(true);
    try {
      await updateSiteName(draftSiteName);
      showToast('প্ল্যাটফর্মের নাম সংরক্ষিত হয়েছে');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'নাম সংরক্ষণ করা যায়নি');
    } finally {
      setSavingBrand(false);
    }
  };

  const handleSaveTrial = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavingTrial(true);
    try {
      await updateTrialMinutes(draftTrialMinutes);
      showToast('ট্রায়াল মিনিট সেটিংস আপডেট হয়েছে');
    } catch {
      setErrorMsg('ট্রায়াল মিনিট সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingTrial(false);
    }
  };

  const handleSaveDefaults = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavingDefaults(true);
    try {
      await updateDefaultAbuseAndIdle({
        defaultSessionIdleMinutes: defaultIdleMins,
        defaultWidgetRateLimitPerMinute: defaultWidgetRate,
        defaultMaxCallDurationMinutes: defaultMaxDuration,
        defaultDailyMinuteCap: defaultDailyCap,
      });
      showToast('ডিফল্ট সেশন ও অপব্যবহার সীমা সেভ হয়েছে');
    } catch {
      setErrorMsg('ডিফল্ট সীমা সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingDefaults(false);
    }
  };

  const handleStartAdminTotp = async () => {
    if (!user) return;
    setTotpError(null);
    setRevealedBackupCodes(null);
    const nextSecret = generateBase32Secret(20);
    setTotpDraftSecret(nextSecret);
    setTotpVerifyInput('');
    setTotpSetupActive(true);
    try {
      const otpUri = buildOtpAuthUri({
        issuer: `${siteName || 'Xona'} Admin`,
        accountEmail: user.email || 'admin',
        secretBase32: nextSecret,
      });
      const dataUrl = await QRCode.toDataURL(otpUri, { width: 220, margin: 1 });
      setTotpQrDataUrl(dataUrl);
    } catch {
      setTotpQrDataUrl(null);
    }
  };

  const handleConfirmAdminTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !totpDraftSecret) return;
    setTotpError(null);
    const ok = await verifyTotpCode(totpDraftSecret, totpVerifyInput, Date.now(), 1);
    if (!ok) {
      setTotpError('Authenticator অ্যাপের ৬ সংখ্যার কোড সঠিক নয়।');
      return;
    }

    setTotpBusy(true);
    try {
      const backupCodes = generateBackupCodes(6);
      const hashedBackupCodes = await Promise.all(backupCodes.map((c) => hashSecretCode(c)));
      await setDoc(doc(db, 'users', user.uid, 'private', 'totp'), {
        enabled: true,
        secret: totpDraftSecret,
        hashedBackupCodes,
        updatedAt: serverTimestamp(),
      });
      await updatePlatformSecuritySettings({
        adminTotpEnabled: true,
        adminSessionIdleMinutes: validateSessionIdleMinutes(adminIdleMinutes),
      });
      markTotpVerifiedForSession(user.uid);
      setTotpSetupActive(false);
      setTotpDraftSecret('');
      setTotpQrDataUrl(null);
      setTotpVerifyInput('');
      setRevealedBackupCodes(backupCodes);
      showToast('সুপার অ্যাডমিন 2FA সক্রিয় হয়েছে');
    } catch {
      setTotpError('2FA সংরক্ষণ করা যায়নি।');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDisableAdminTotp = async () => {
    if (!user) return;
    setTotpBusy(true);
    try {
      await setDoc(doc(db, 'users', user.uid, 'private', 'totp'), {
        enabled: false,
        secret: '',
        hashedBackupCodes: [],
        updatedAt: serverTimestamp(),
      });
      await updatePlatformSecuritySettings({
        adminTotpEnabled: false,
      });
      setRevealedBackupCodes(null);
      showToast('সুপার অ্যাডমিন 2FA বন্ধ করা হয়েছে');
    } catch {
      setErrorMsg('2FA বন্ধ করা যায়নি।');
    } finally {
      setTotpBusy(false);
    }
  };

  const handleSaveAdminIdle = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAdminSecurity(true);
    setErrorMsg(null);
    const clean = validateSessionIdleMinutes(adminIdleMinutes);
    try {
      await updatePlatformSecuritySettings({
        adminSessionIdleMinutes: clean,
      });
      setAdminIdleMinutes(clean);
      showToast('অ্যাডমিন সেশন টাইমআউট সেভ হয়েছে');
    } catch {
      setErrorMsg('অ্যাডমিন নিরাপত্তা সেটিংস সেভ করা যায়নি।');
    } finally {
      setSavingAdminSecurity(false);
    }
  };

  const handleAddSuperAdminEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (superAdminBusy) return;
    setSuperAdminErr(null);

    const validation = validateSuperAdminEmailListUpdate({
      currentEmails: superAdminEmails,
      actorEmail: user?.email,
      action: 'add',
      targetEmail: newSuperAdminEmail,
    });
    if (!validation.ok) {
      setSuperAdminErr(validation.error);
      return;
    }

    setSuperAdminBusy(true);
    try {
      await updateDoc(doc(db, 'settings', 'superAdmins'), {
        emails: validation.nextEmails,
      });
      setNewSuperAdminEmail('');
      showToast('নতুন সুপার অ্যাডমিন ইমেইল যুক্ত হয়েছে');
    } catch {
      setSuperAdminErr('সুপার অ্যাডমিন ইমেইল যুক্ত করা যায়নি। আপনার অনুমতি যাচাই করুন।');
    } finally {
      setSuperAdminBusy(false);
    }
  };

  const handleRemoveSuperAdminEmail = async (targetEmail: string) => {
    if (superAdminBusy) return;
    setSuperAdminErr(null);

    const validation = validateSuperAdminEmailListUpdate({
      currentEmails: superAdminEmails,
      actorEmail: user?.email,
      action: 'remove',
      targetEmail,
    });
    if (!validation.ok) {
      setSuperAdminErr(validation.error);
      return;
    }

    setSuperAdminBusy(true);
    try {
      await updateDoc(doc(db, 'settings', 'superAdmins'), {
        emails: validation.nextEmails,
      });
      showToast('সুপার অ্যাডমিন তালিকা থেকে ইমেইল সরানো হয়েছে');
    } catch {
      setSuperAdminErr('ইমেইল সরানো যায়নি। পুনরায় চেষ্টা করুন।');
    } finally {
      setSuperAdminBusy(false);
    }
  };

  const fetchRawPlatformBackupBundle = async () => {
    const settingKeys = ['site', 'plans', 'launch', 'security', 'payment'] as const;
    const settingSnaps = await Promise.all(
      settingKeys.map((key) => getDoc(doc(db, 'settings', key))),
    );

    const settingsPayload: PlatformBackupBundle['settings'] = {};
    settingKeys.forEach((key, idx) => {
      const snap = settingSnaps[idx];
      if (snap.exists()) {
        settingsPayload[key] = snap.data() as Record<string, unknown>;
      }
    });

    const [plansSnap, tenantsSnap] = await Promise.all([
      getDocs(query(collection(db, 'plans'), limit(200))),
      getDocs(query(collection(db, 'tenants'), limit(1000))),
    ]);

    const planIds = plansSnap.docs.map((d) => d.id);
    setExistingPlanIds(planIds);

    return {
      schemaVersion: 1 as const,
      exportedAt: new Date().toISOString(),
      exportedByEmail: user?.email || undefined,
      settings: settingsPayload,
      billingPlans: plansSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      tenants: tenantsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    };
  };

  const handlePreviewPlatformBackup = async () => {
    if (loadingBackupPreview) return;
    setErrorMsg(null);
    setLoadingBackupPreview(true);
    try {
      const rawBundle = await fetchRawPlatformBackupBundle();
      const summary = buildSecretFreeBackupPreview(rawBundle);
      setBackupPreview(summary);
    } catch {
      setErrorMsg('ব্যাকআপ প্রিভিউ তৈরি করতে সমস্যা হয়েছে।');
    } finally {
      setLoadingBackupPreview(false);
    }
  };

  const handleDownloadFromPreview = async () => {
    if (!backupPreview || exportingBackup) return;
    setExportingBackup(true);
    try {
      const dateTag = new Date().toISOString().slice(0, 10);
      triggerJsonDownload(`xona-platform-backup-${dateTag}.json`, backupPreview.sanitizedBundle);
      await markBackupCompleted(user?.email);
      setBackupPreview(null);
      showToast('সম্পূর্ণ প্ল্যাটফর্ম ব্যাকআপ (সিক্রেট-মুক্ত) ডাউনলোড হয়েছে');
    } catch {
      setErrorMsg('প্ল্যাটফর্ম ব্যাকআপ ডাউনলোড করতে সমস্যা হয়েছে।');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleExportPlatformBackup = async () => {
    if (exportingBackup) return;
    setErrorMsg(null);
    setExportingBackup(true);
    try {
      const rawBundle = await fetchRawPlatformBackupBundle();
      const bundle: PlatformBackupBundle = sanitizeForExport(rawBundle);

      const dateTag = new Date().toISOString().slice(0, 10);
      triggerJsonDownload(`xona-platform-backup-${dateTag}.json`, bundle);
      await markBackupCompleted(user?.email);
      showToast('সম্পূর্ণ প্ল্যাটফর্ম ব্যাকআপ (সিক্রেট-মুক্ত) ডাউনলোড হয়েছে');
    } catch {
      setErrorMsg('প্ল্যাটফর্ম ব্যাকআপ তৈরি করতে সমস্যা হয়েছে।');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleUploadBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setRestoreError(null);
    setRestoreBundle(null);
    setRestoreFileName(file.name);

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const validated = validatePlatformBackupBundle(parsed);
      setRestoreBundle(validated);
    } catch (err) {
      setRestoreError(
        err instanceof Error ? err.message : 'ব্যাকআপ ফাইল পড়া যায়নি — বৈধ JSON ফাইল দিন।',
      );
      setRestoreFileName(null);
    }
  };

  const restoreDiff = useMemo(() => {
    if (!restoreBundle) return null;
    return computePlatformRestoreDiff({
      existingPlanIds,
      existingTenantIds: tenants.map((t) => t.tenantId),
      bundle: restoreBundle,
      mode: restoreMode,
    });
  }, [restoreBundle, existingPlanIds, tenants, restoreMode]);

  const handleApplyRestore = async () => {
    if (!restoreBundle || applyingRestore) return;
    setRestoreError(null);
    setApplyingRestore(true);

    const toTimestampOrNull = (val: unknown): Timestamp | null => {
      if (val instanceof Timestamp) return val;
      if (typeof val === 'string' && val.trim()) {
        const dt = new Date(val);
        if (!Number.isNaN(dt.getTime())) {
          return Timestamp.fromDate(dt);
        }
      }
      return null;
    };

    try {
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      const allowedSettingKeys = ['site', 'plans', 'launch', 'security', 'payment'] as const;
      const existingPlanSet = new Set(existingPlanIds);
      const existingTenantSet = new Set(tenants.map((t) => t.tenantId));

      for (const sKey of allowedSettingKeys) {
        const sData = restoreBundle.settings?.[sKey];
        if (sData && typeof sData === 'object') {
          const cleanData: Record<string, unknown> = {
            ...sanitizeForExport(sData),
            updatedAt: serverTimestamp(),
          };
          if (sKey === 'site') {
            delete cleanData.lastBackupAt;
            delete cleanData.lastBackupByEmail;
          }
          ops.push((b) =>
            b.set(doc(db, 'settings', sKey), cleanData, { merge: restoreMode === 'merge' }),
          );
        }
      }

      const incomingPlanIds = new Set<string>();
      for (const plan of restoreBundle.billingPlans) {
        if (!plan.id) continue;
        incomingPlanIds.add(plan.id);
        const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = plan;
        const cleanPlan: Record<string, unknown> = {
          ...sanitizeForExport(rest),
          planId: plan.id,
          updatedAt: serverTimestamp(),
        };
        if (existingPlanSet.has(plan.id)) {
          delete cleanPlan.planId;
          ops.push((b) => b.set(doc(db, 'plans', plan.id), cleanPlan, { merge: true }));
        } else {
          cleanPlan.createdAt = serverTimestamp();
          ops.push((b) => b.set(doc(db, 'plans', plan.id), cleanPlan));
        }
      }

      const incomingTenantIds = new Set<string>();
      for (const tn of restoreBundle.tenants) {
        if (!tn.id) continue;
        incomingTenantIds.add(tn.id);
        const { id: _id, ...rest } = tn;
        const cleanTenant = sanitizeForExport(rest) as Record<string, unknown>;

        if ('trialGrantedAt' in cleanTenant) {
          cleanTenant.trialGrantedAt = toTimestampOrNull(cleanTenant.trialGrantedAt);
        }
        if (cleanTenant.liveData && typeof cleanTenant.liveData === 'object') {
          const ld = { ...(cleanTenant.liveData as Record<string, unknown>) };
          if ('lastTestAt' in ld) {
            ld.lastTestAt = toTimestampOrNull(ld.lastTestAt);
          }
          cleanTenant.liveData = ld;
        }

        if (existingTenantSet.has(tn.id)) {
          delete cleanTenant.tenantId;
          delete cleanTenant.ownerUid;
          delete cleanTenant.ownerEmail;
          delete cleanTenant.createdAt;
          ops.push((b) => b.set(doc(db, 'tenants', tn.id), cleanTenant, { merge: true }));
        } else {
          cleanTenant.tenantId = tn.id;
          cleanTenant.createdAt = serverTimestamp();
          ops.push((b) => b.set(doc(db, 'tenants', tn.id), cleanTenant));
        }
      }

      if (restoreMode === 'replace') {
        for (const oldPlanId of existingPlanIds) {
          if (!incomingPlanIds.has(oldPlanId)) {
            ops.push((b) => b.delete(doc(db, 'plans', oldPlanId)));
          }
        }
        for (const oldTenant of tenants) {
          if (!incomingTenantIds.has(oldTenant.tenantId)) {
            ops.push((b) => b.delete(doc(db, 'tenants', oldTenant.tenantId)));
          }
        }
      }

      // Commit in safe Firestore chunks of <= 400 operations
      const CHUNK_SIZE = 400;
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        const slice = ops.slice(i, i + CHUNK_SIZE);
        slice.forEach((applyOp) => applyOp(batch));
        await batch.commit();
      }

      setRestoreBundle(null);
      setRestoreFileName(null);
      showToast('ব্যাকআপ থেকে প্ল্যাটফর্ম পুনরুদ্ধার সম্পন্ন হয়েছে');
    } catch {
      setRestoreError('পুনরুদ্ধার সম্পন্ন করা যায়নি। আপনার অ্যাডমিন অনুমতি ও ডেটা ফরম্যাট যাচাই করুন।');
    } finally {
      setApplyingRestore(false);
    }
  };

  const runLiveWorkerChecklistProbe = async () => {
    const clean = workerUrl.trim().replace(/\/+$/, '');
    if (!clean) {
      setWorkerHealthOk(false);
      return;
    }
    setCheckingHealth(true);
    try {
      const res = await fetch(`${clean}/health`, { method: 'GET' });
      const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      setWorkerHealthOk(Boolean(res.ok && data?.ok === true));
    } catch {
      setWorkerHealthOk(false);
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleSeedTestSandbox = async () => {
    if (!IS_TEST || !user?.email || seedingTestSandbox) return;
    setSeedingTestSandbox(true);
    setErrorMsg(null);
    try {
      const plansSnap = await getDocs(query(collection(db, 'plans'), limit(1)));
      if (plansSnap.empty) {
        await executePlanDedupeAndCanonicalSync(db, []);
      }
      const res = await seedTestEnvironmentDemoTenants(db, {
        activePlans,
        existingLaunch: launchSettings,
        actorUid: user.uid,
        actorEmail: user.email,
      });
      showToast(
        `TEST ডেমো সিড সম্পন্ন হয়েছে (${res.seededTenants.join(', ')} · ${formatBnNumber(res.knowledgeCount)}টি জ্ঞানভাণ্ডার আইটেম)`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'TEST ডেমো সিড করা যায়নি।');
    } finally {
      setSeedingTestSandbox(false);
    }
  };

  const backupAgeDays = useMemo(() => {
    if (!lastBackupAt || typeof lastBackupAt.toDate !== 'function') return null;
    const diffMs = Date.now() - lastBackupAt.toDate().getTime();
    return Math.max(0, Math.floor(diffMs / 86_400_000));
  }, [lastBackupAt]);

  const ownerNeeds2fa = !(totpEnabled || Boolean(platformSecurity.adminTotpEnabled));
  const ownerNeedsFirstBackup = !lastBackupAt;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs sm:text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            সুপার অ্যাডমিন · প্ল্যাটফর্ম ও নিরাপত্তা
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            অ্যাডমিন সেটিংস, ব্যাকআপ ও লঞ্চ নিরাপত্তা
          </h1>
        </div>

        <Link
          to="/status"
          target="_blank"
          rel="noopener noreferrer"
          className="xona-btn-secondary px-4 py-2 text-xs font-semibold"
        >
          <Activity className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2} />
          <span>পাবলিক স্ট্যাটাস পেজ (/status)</span>
          <ExternalLink className="h-3 w-3 opacity-70" />
        </Link>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] flex items-center justify-between gap-3"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Row 1: Branding + Brain Worker Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-6 xona-glass p-6 sm:p-8 flex flex-col justify-between space-y-5">
          <div>
            <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
              <Sparkles className="h-4 w-4" strokeWidth={1.8} />
              <span className="text-xs font-semibold">প্ল্যাটফর্ম পরিচিতি</span>
            </div>
            <h2 className="font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              সাইটের নাম ও ব্র্যান্ডিং
            </h2>
            <p className="mt-2 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
              সাইনআপ, লগইন, ড্যাশবোর্ড, TOTP 2FA এবং স্ট্যাটাস পেজে প্রদর্শিত প্ল্যাটফর্মের নাম নির্ধারণ করুন।
            </p>
          </div>

          <form onSubmit={(e) => void handleSaveBrand(e)} className="space-y-4">
            <div>
              <label
                htmlFor="admin-site-name"
                className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
              >
                সাইটের নাম (siteName)
              </label>
              <input
                id="admin-site-name"
                type="text"
                required
                maxLength={64}
                value={draftSiteName}
                onChange={(e) => setDraftSiteName(e.target.value)}
                className="xona-input"
              />
            </div>

            <button
              type="submit"
              disabled={savingBrand}
              className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer disabled:opacity-55"
            >
              {savingBrand ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  <span>সেভ হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" strokeWidth={2} />
                  <span>নাম সংরক্ষণ করুন</span>
                </>
              )}
            </button>
          </form>
        </section>

        <BrainWorkerCard />
      </div>

      {/* Row 1B: XADIK AI Merchant Support Connection (Masked & Locked after save) */}
      <XadikConnectionCard />

      {/* Row 1C: PayVerify Store Connection (Environment-isolated, Masked & Locked after save) */}
      <PayVerifyConnectionCard />

      {/* Row 1D: TEST-only Sandbox Demo Seeder (NEVER rendered on Production) */}
      {IS_TEST && (
        <section className="rounded-3xl border border-amber-500/45 bg-amber-500/10 p-6 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <p className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-300">
              <FlaskConical className="h-4 w-4" strokeWidth={2} />
              <span>TEST স্যান্ডবক্স ডেটা সিড ({ACTIVE_FIREBASE_PROJECT_ID})</span>
            </p>
            <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              TEST পরিবেশে ডেমো ও টেস্ট টেন্যান্ট সিড করুন
            </h2>
            <p className="text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
              শুধুমাত্র TEST ডাটাবেসে (<span className="font-mono">{ACTIVE_FIREBASE_PROJECT_ID}</span>) <span className="font-mono">xona_public_demo</span> (Xona Demo) ও <span className="font-mono">xona_test_shop</span> (Xona Test Shop) এবং ৩টি প্যাকেজ সিড করবে। প্রোডাকশন (<span className="font-mono">xonacall</span>) কখনোই স্পর্শ করবে না।
            </p>
          </div>
          <button
            type="button"
            disabled={seedingTestSandbox}
            onClick={() => void handleSeedTestSandbox()}
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-amber-500 text-[#1F1300] px-5 py-3 text-xs sm:text-sm font-bold hover:brightness-105 transition-all cursor-pointer disabled:opacity-55 shrink-0"
          >
            {seedingTestSandbox ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FlaskConical className="h-4 w-4" />
            )}
            <span>{seedingTestSandbox ? 'সিড হচ্ছে...' : 'TEST ডেমো টেন্যান্ট সিড করুন'}</span>
          </button>
        </section>
      )}

      {/* Row 2: Super Admin 2FA + Session Idle Timeout + Platform Default Limits */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-6 xona-glass p-6 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                <ShieldCheck className="h-4 w-4" strokeWidth={1.8} />
                <span>অ্যাডমিন অ্যাকাউন্ট নিরাপত্তা</span>
              </p>
              <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                সুপার অ্যাডমিন 2FA ও সেশন টাইমআউট
              </h2>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                totpEnabled
                  ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                  : 'bg-[#E9A426]/15 text-[#8F5F09] dark:text-[#E9A426]'
              }`}
            >
              {totpEnabled ? '2FA চালু' : '2FA বন্ধ'}
            </span>
          </div>

          <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <QrCode className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    Authenticator অ্যাপ ২-ধাপের যাচাই
                  </p>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    সুপার অ্যাডমিন প্যানেলে প্রবেশের আগে ৬ সংখ্যার TOTP কোড যাচাই হবে।
                  </p>
                </div>
              </div>

              {!totpEnabled && !totpSetupActive && (
                <button
                  type="button"
                  onClick={() => void handleStartAdminTotp()}
                  className="xona-btn-primary px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>2FA সেটআপ করুন</span>
                </button>
              )}

              {totpEnabled && (
                <button
                  type="button"
                  disabled={totpBusy}
                  onClick={() => void handleDisableAdminTotp()}
                  className="rounded-full border border-[#E4572E]/45 px-4 py-2 text-xs font-bold text-[#B53714] dark:text-[#FFB09A] cursor-pointer"
                >
                  2FA বন্ধ করুন
                </button>
              )}
            </div>

            {totpSetupActive && (
              <form
                onSubmit={(e) => void handleConfirmAdminTotp(e)}
                className="pt-3 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 space-y-3"
              >
                <div className="flex flex-col sm:flex-row items-center gap-4">
                  <div className="rounded-2xl bg-white p-3 border border-[#0E6B5C]/15 shrink-0">
                    {totpQrDataUrl ? (
                      <img src={totpQrDataUrl} alt="Admin 2FA QR" className="h-36 w-36" />
                    ) : (
                      <div className="h-36 w-36 flex items-center justify-center text-xs">
                        QR তৈরি হচ্ছে...
                      </div>
                    )}
                  </div>
                  <div className="space-y-2.5 flex-1 w-full">
                    <p className="text-[11px] font-mono text-[#0E6B5C] dark:text-[#E9A426] break-all select-all">
                      {totpDraftSecret}
                    </p>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      required
                      value={totpVerifyInput}
                      onChange={(e) => setTotpVerifyInput(e.target.value)}
                      placeholder="Authenticator ৬ সংখ্যার কোড"
                      className="xona-input font-mono text-sm tracking-widest"
                    />
                    {totpError && <p className="text-xs text-[#E4572E] font-semibold">{totpError}</p>}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="submit"
                        disabled={totpBusy}
                        className="xona-btn-primary px-4 py-2 text-xs font-bold cursor-pointer"
                      >
                        {totpBusy ? 'যাচাই হচ্ছে...' : 'চালু নিশ্চিত করুন'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTotpSetupActive(false)}
                        className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                      >
                        বাতিল
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            )}

            {revealedBackupCodes && (
              <div className="rounded-xl border border-[#E9A426]/50 bg-[#E9A426]/10 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold">ব্যাকআপ কোড (সংরক্ষণ করে রাখুন)</p>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(revealedBackupCodes.join('\n'));
                      showToast('ব্যাকআপ কোড কপি হয়েছে');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                  >
                    <Copy className="h-3 w-3" />
                    <span>কপি</span>
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {revealedBackupCodes.map((c) => (
                    <code
                      key={c}
                      className="rounded bg-white/80 dark:bg-[#06231E] px-2 py-1 text-center font-mono text-[11px] font-bold"
                    >
                      {c}
                    </code>
                  ))}
                </div>
              </div>
            )}
          </div>

          <form onSubmit={(e) => void handleSaveAdminIdle(e)} className="space-y-3">
            <label
              htmlFor="admin-idle-minutes"
              className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
            >
              অ্যাডমিন সেশন নিষ্ক্রিয়তা টাইমআউট (৫–১৪৪০ মিনিট)
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="admin-idle-minutes"
                type="number"
                min={5}
                max={1440}
                value={adminIdleMinutes}
                onChange={(e) => setAdminIdleMinutes(Number(e.target.value))}
                className="xona-input w-32 tabular-nums"
              />
              <button
                type="submit"
                disabled={savingAdminSecurity}
                className="xona-btn-primary px-5 py-2.5 text-xs font-bold cursor-pointer"
              >
                {savingAdminSecurity ? 'সেভ হচ্ছে...' : 'সেশন সীমা সেভ করুন'}
              </button>
            </div>
          </form>
        </section>

        {/* Platform Trial Minutes & Global Default Limits */}
        <section className="lg:col-span-6 xona-glass p-6 sm:p-7 space-y-5">
          <div className="pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <Globe className="h-4 w-4" strokeWidth={1.8} />
              <span>গ্লোবাল ডিফল্ট ও ট্রায়াল নীতি</span>
            </p>
            <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ফ্রি ট্রায়াল ও ডিফল্ট নিরাপত্তা সীমা
            </h2>
          </div>

          <form onSubmit={(e) => void handleSaveTrial(e)} className="space-y-3 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <label
              htmlFor="admin-trial-minutes"
              className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
            >
              নতুন সাইনআপে ফ্রি ট্রায়াল মিনিট (০–৬০)
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="admin-trial-minutes"
                type="number"
                min={0}
                max={60}
                value={draftTrialMinutes}
                onChange={(e) => setDraftTrialMinutes(Number(e.target.value))}
                className="xona-input w-32 tabular-nums"
              />
              <button
                type="submit"
                disabled={savingTrial}
                className="xona-btn-primary px-5 py-2.5 text-xs font-bold cursor-pointer"
              >
                {savingTrial ? 'সেভ হচ্ছে...' : 'ট্রায়াল মিনিট সেভ করুন'}
              </button>
            </div>
          </form>

          <form onSubmit={(e) => void handleSaveDefaults(e)} className="space-y-4">
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              নতুন ও ডিফল্ট ব্যবসায় ব্যবহৃত সেশন ও অপব্যবহার সীমার প্রাথমিক মান:
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  ডিফল্ট সেশন টাইমআউট (মি.)
                </label>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={defaultIdleMins}
                  onChange={(e) => setDefaultIdleMins(Number(e.target.value))}
                  className="xona-input text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  ডিফল্ট উইজেট রেট (/মিনিট)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={defaultWidgetRate}
                  onChange={(e) => setDefaultWidgetRate(Number(e.target.value))}
                  className="xona-input text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  সর্বোচ্চ কল সময় (মি.)
                </label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={defaultMaxDuration}
                  onChange={(e) => setDefaultMaxDuration(Number(e.target.value))}
                  className="xona-input text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1">
                  দৈনিক মিনিট ক্যাপ (০=সীমাহীন)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={defaultDailyCap}
                  onChange={(e) => setDefaultDailyCap(Number(e.target.value))}
                  className="xona-input text-sm tabular-nums"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={savingDefaults}
              className="xona-btn-primary px-5 py-2.5 text-xs font-bold cursor-pointer"
            >
              {savingDefaults ? 'সেভ হচ্ছে...' : 'ডিফল্ট সীমা সংরক্ষণ করুন'}
            </button>
          </form>
        </section>
      </div>

      {/* Row 2.5: Super Admin Email Allow-list Management */}
      <section className="xona-glass p-6 sm:p-7 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <Users className="h-4 w-4" strokeWidth={1.8} />
              <span>অ্যাক্সেস নিয়ন্ত্রণ (settings/superAdmins)</span>
            </p>
            <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              সুপার অ্যাডমিন ইমেইল তালিকা
            </h2>
            <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              শুধুমাত্র এই তালিকার ইমেইলগুলো সুপার অ্যাডমিন প্যানেলে প্রবেশ ও পরিবর্তন করতে পারবে। লকআউট রোধে নিজের সক্রিয় ইমেইল বা শেষ ইমেইলটি সরানো যাবে না।
            </p>
          </div>
          <span className="rounded-full border border-[#0E6B5C]/25 dark:border-[#E9A426]/30 bg-[#0E6B5C]/8 dark:bg-[#E9A426]/12 px-3 py-1 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums">
            মোট {formatBnNumber(superAdminEmails.length)} জন
          </span>
        </div>

        <form onSubmit={(e) => void handleAddSuperAdminEmail(e)} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="email"
            required
            maxLength={254}
            value={newSuperAdminEmail}
            onChange={(e) => {
              setNewSuperAdminEmail(e.target.value);
              if (superAdminErr) setSuperAdminErr(null);
            }}
            placeholder="নতুন সুপার অ্যাডমিন ইমেইল লিখুন (যেমন: admin@company.com)"
            className="xona-input text-sm flex-1"
          />
          <button
            type="submit"
            disabled={superAdminBusy || superAdminsLoading}
            className="xona-btn-primary px-5 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-55 shrink-0"
          >
            {superAdminBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            <span>যুক্ত করুন</span>
          </button>
        </form>

        {superAdminErr && (
          <p role="alert" className="text-xs font-semibold text-[#E4572E]">
            {superAdminErr}
          </p>
        )}

        {superAdminsLoading ? (
          <div className="flex items-center gap-2 py-4 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <Loader2 className="h-4 w-4 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
            <span>সুপার অ্যাডমিন তালিকা লোড হচ্ছে...</span>
          </div>
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {superAdminEmails.map((emailItem) => {
              const isSelf = Boolean(user?.email && emailItem === user.email.trim().toLowerCase());
              const cannotRemove = isSelf || superAdminEmails.length <= 1;
              return (
                <li
                  key={emailItem}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {emailItem}
                    </span>
                    {isSelf && (
                      <span className="shrink-0 rounded-full bg-[#2FBF71]/15 px-2 py-0.5 text-[10px] font-bold text-[#177442] dark:text-[#7CE8AB]">
                        আপনি
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={cannotRemove || superAdminBusy}
                    title={
                      isSelf
                        ? 'নিজের সক্রিয় ইমেইল সরানো যাবে না'
                        : superAdminEmails.length <= 1
                          ? 'অন্তত একজন সুপার অ্যাডমিন থাকতে হবে'
                          : 'তালিকা থেকে সরান'
                    }
                    onClick={() => void handleRemoveSuperAdminEmail(emailItem)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E4572E]/35 px-2.5 py-1 text-[11px] font-bold text-[#B53714] dark:text-[#FFB09A] hover:bg-[#E4572E]/10 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>সরান</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Row 3: Platform Backup Export + Merge/Replace Restore Diff + Live Launch Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Backup & Restore */}
        <section className="lg:col-span-7 xona-glass p-6 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                <DatabaseBackup className="h-4 w-4" strokeWidth={1.8} />
                <span>ডিজাস্টার রিকভারি</span>
              </p>
              <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                প্ল্যাটফর্ম ব্যাকআপ ও পুনরুদ্ধার (JSON)
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loadingBackupPreview || exportingBackup}
                onClick={() => void handlePreviewPlatformBackup()}
                className="xona-btn-secondary px-3.5 py-2 text-xs font-bold cursor-pointer disabled:opacity-55"
              >
                {loadingBackupPreview ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                <span>{loadingBackupPreview ? 'প্রিভিউ হচ্ছে...' : 'প্রিভিউ দেখুন (০ সিক্রেট)'}</span>
              </button>

              <button
                type="button"
                disabled={exportingBackup}
                onClick={() => void handleExportPlatformBackup()}
                className="xona-btn-primary px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-55"
              >
                {exportingBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>{exportingBackup ? 'তৈরি হচ্ছে...' : 'সম্পূর্ণ ব্যাকআপ ডাউনলোড'}</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3 text-xs text-[#355952] dark:text-[#B9CFC9] flex flex-wrap items-center justify-between gap-2">
            <span>
              সর্বশেষ ব্যাকআপ:{' '}
              <strong className="text-[#06231E] dark:text-[#FAF6F0]">
                {lastBackupAt ? formatBanglaDateTime(lastBackupAt) : 'এখনো নেওয়া হয়নি'}
              </strong>
            </span>
            {siteSettingsDoc?.lastBackupByEmail && (
              <span className="font-mono text-[11px]">{siteSettingsDoc.lastBackupByEmail}</span>
            )}
          </div>

          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
            রপ্তানি করা JSON ব্যাকআপে <span className="font-mono">settings/*</span>, সব বিলিং প্ল্যান এবং টেন্যান্ট রেকর্ড থাকে — এবং সব গোপন কী, পাসওয়ার্ড, Webhook সিক্রেট ও API কী স্বয়ংক্রিয়ভাবে বাদ দেওয়া হয়।
          </p>

          {/* Restore Uploader */}
          <div className="rounded-2xl border border-dashed border-[#0E6B5C]/30 dark:border-[#FAF6F0]/20 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FileJson className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" />
                <div>
                  <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    ব্যাকআপ ফাইল থেকে পুনরুদ্ধার (প্রিভিউ সহ)
                  </p>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    {restoreFileName ? `নির্বাচিত ফাইল: ${restoreFileName}` : 'আগে এক্সপোর্ট করা JSON ফাইল নির্বাচন করুন'}
                  </p>
                </div>
              </div>

              <label className="xona-btn-secondary px-4 py-2 text-xs font-bold cursor-pointer inline-flex items-center gap-1.5">
                <Upload className="h-3.5 w-3.5" />
                <span>JSON আপলোড</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleUploadBackupFile(e)}
                  className="hidden"
                />
              </label>
            </div>

            {restoreError && (
              <p role="alert" className="text-xs font-semibold text-[#E4572E]">
                {restoreError}
              </p>
            )}

            {restoreBundle && restoreDiff && (
              <div className="space-y-4 pt-3 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs font-bold">পুনরুদ্ধার মোড:</span>
                  <button
                    type="button"
                    onClick={() => setRestoreMode('merge')}
                    className={`rounded-full px-3.5 py-1 text-xs font-bold border cursor-pointer ${
                      restoreMode === 'merge'
                        ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0]'
                        : 'border-[#0E6B5C]/25 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    Merge (শুধু যোগ ও আপডেট)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRestoreMode('replace')}
                    className={`rounded-full px-3.5 py-1 text-xs font-bold border cursor-pointer ${
                      restoreMode === 'replace'
                        ? 'border-[#E4572E] bg-[#E4572E] text-[#FAF6F0]'
                        : 'border-[#0E6B5C]/25 text-[#355952] dark:text-[#B9CFC9]'
                    }`}
                  >
                    Replace (পুরোনো অতিরিক্র ডকুমেন্ট মুছবে)
                  </button>
                </div>

                {/* Live Diff Summary */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-3">
                    <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">সেটিংস ডকুমেন্ট</p>
                    <p className="mt-1 text-[#0E6B5C] dark:text-[#E9A426] font-semibold">
                      {toBanglaNumber(restoreDiff.settingsKeysCount)}টি সেটিংস সেকশন
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-3">
                    <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">বিলিং প্ল্যান</p>
                    <p className="mt-1 text-[#355952] dark:text-[#B9CFC9]">
                      যোগ {toBanglaNumber(restoreDiff.plans.add)} · আপডেট{' '}
                      {toBanglaNumber(restoreDiff.plans.update)} · মুছবে{' '}
                      <span className={restoreDiff.plans.remove > 0 ? 'text-[#E4572E] font-bold' : ''}>
                        {toBanglaNumber(restoreDiff.plans.remove)}
                      </span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-3">
                    <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">টেন্যান্ট</p>
                    <p className="mt-1 text-[#355952] dark:text-[#B9CFC9]">
                      যোগ {toBanglaNumber(restoreDiff.tenants.add)} · আপডেট{' '}
                      {toBanglaNumber(restoreDiff.tenants.update)} · মুছবে{' '}
                      <span className={restoreDiff.tenants.remove > 0 ? 'text-[#E4572E] font-bold' : ''}>
                        {toBanglaNumber(restoreDiff.tenants.remove)}
                      </span>
                    </p>
                  </div>
                </div>

                {restoreMode === 'replace' &&
                  (restoreDiff.plans.remove > 0 || restoreDiff.tenants.remove > 0) && (
                    <div className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3 py-2 text-xs text-[#B53714] dark:text-[#FFB09A] flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        সতর্কতা: Replace মোডে ফাইলের বাইরের রেকর্ড মুছে যাবে। নিশ্চিত থাকলে পুনরুদ্ধার চালান।
                      </span>
                    </div>
                  )}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={applyingRestore}
                    onClick={() => void handleApplyRestore()}
                    className="xona-btn-primary px-5 py-2 text-xs font-bold cursor-pointer disabled:opacity-55"
                  >
                    {applyingRestore ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>পুনরুদ্ধার চলছে...</span>
                      </>
                    ) : (
                      <span>পুনরুদ্ধার প্রয়োগ করুন</span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={applyingRestore}
                    onClick={() => {
                      setRestoreBundle(null);
                      setRestoreFileName(null);
                    }}
                    className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                  >
                    বাতিল
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Owner Security & Operations Shortcut (single-source Launch Checklist lives in Launch Control) */}
        <section className="lg:col-span-5 xona-glass p-6 sm:p-7 space-y-5">
          <div className="flex items-start justify-between gap-2 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                <ShieldCheck className="h-4 w-4" strokeWidth={1.8} />
                <span>ওনার নিরাপত্তা করণীয়</span>
              </p>
              <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                অ্যাকাউন্ট ও অপারেশন সুরক্ষা
              </h2>
            </div>

            <button
              type="button"
              disabled={checkingHealth}
              onClick={() => void runLiveWorkerChecklistProbe()}
              className="xona-btn-secondary px-3 py-1.5 text-[11px] font-bold cursor-pointer"
            >
              {checkingHealth ? 'যাচাই হচ্ছে...' : 'Worker চেক'}
            </button>
          </div>

          {workerHealthOk !== null && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 ${
                workerHealthOk
                  ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
                  : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
              }`}
            >
              {workerHealthOk ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>
                {workerHealthOk
                  ? 'Worker /health সরাসরি সফল হয়েছে'
                  : 'Worker /health সাড়া দেয়নি বা অকার্যকর'}
              </span>
            </div>
          )}

          <div className="space-y-3">
            <div
              className={`rounded-2xl border p-4 ${
                ownerNeeds2fa
                  ? 'border-[#E9A426]/45 bg-[#E9A426]/10'
                  : 'border-[#2FBF71]/35 bg-[#2FBF71]/8'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {ownerNeeds2fa ? (
                  <AlertTriangle className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {ownerNeeds2fa
                      ? 'সুপার অ্যাডমিন ২-ধাপের যাচাই (2FA) এখনো চালু নেই'
                      : 'সুপার অ্যাডমিন 2FA সক্রিয় আছে'}
                  </p>
                  <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    {ownerNeeds2fa
                      ? 'প্রোডাকশন প্ল্যাটফর্ম সুরক্ষায় এই পেজের উপরে 2FA সেটআপ করে ব্যাকআপ কোড সংরক্ষণ করুন।'
                      : 'Google Authenticator / Authy দিয়ে লগইন সুরক্ষিত আছে।'}
                  </p>
                </div>
              </div>
            </div>

            <div
              className={`rounded-2xl border p-4 ${
                ownerNeedsFirstBackup
                  ? 'border-[#E9A426]/45 bg-[#E9A426]/10'
                  : 'border-[#2FBF71]/35 bg-[#2FBF71]/8'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {ownerNeedsFirstBackup ? (
                  <AlertTriangle className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {ownerNeedsFirstBackup
                      ? 'প্রথম প্ল্যাটফর্ম ব্যাকআপ এখনো নেওয়া হয়নি'
                      : 'প্ল্যাটফর্ম ব্যাকআপ নেওয়া আছে'}
                  </p>
                  <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                    {lastBackupAt
                      ? `সর্বশেষ ব্যাকআপ: ${formatBanglaDateTime(lastBackupAt)}${backupAgeDays !== null ? ` (${toBanglaNumber(backupAgeDays)} দিন আগে)` : ''}`
                      : 'বাম পাশের "ব্যাকআপ প্রিভিউ ও ডাউনলোড" বাটনে ক্লিক করে প্রথম স্যানিটাইজড JSON ব্যাকআপ সংরক্ষণ করুন।'}
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-4 space-y-2.5">
              <p className="text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                পূর্ণাঙ্গ লঞ্চ চেকলিস্ট ও সিস্টেম স্ট্যাটাস
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                ডুপ্লিকেট এড়াতে একক লঞ্চ চেকলিস্ট লঞ্চ কন্ট্রোল ট্যাবে এবং লাইভ হেলথ ও ইনসিডেন্ট লগ সিস্টেম হেলথ ট্যাবে রাখা হয়েছে।
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                {onNavigateTab && (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('launch')}
                      className="xona-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                    >
                      <Rocket className="h-3.5 w-3.5" />
                      <span>লঞ্চ কন্ট্রোল</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('health')}
                      className="xona-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                    >
                      <Activity className="h-3.5 w-3.5" />
                      <span>সিস্টেম হেলথ</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Secret-Free Backup Preview Modal */}
      {backupPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="সিক্রেট-মুক্ত ব্যাকআপ প্রিভিউ"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-5"
        >
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-3xl border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#082A24] shadow-2xl overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#177442] dark:text-[#7CE8AB]">
                  <ShieldCheck className="h-4 w-4" />
                  <span>০ সিক্রেট নিশ্চিত — স্যানিটাইজড ব্যাকআপ প্রিভিউ</span>
                </p>
                <h3 className="mt-0.5 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  প্ল্যাটফর্ম ব্যাকআপ যাচাই ও ডাউনলোড
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBackupPreview(null)}
                aria-label="বন্ধ করুন"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#0E6B5C]/20 text-[#355952] dark:text-[#B9CFC9] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="rounded-xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-3">
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">সেটিংস সেকশন</p>
                  <p className="mt-1 text-base font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                    {formatBnNumber(backupPreview.settingsSections.length)}টি
                  </p>
                </div>
                <div className="rounded-xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-3">
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">মিনিট প্যাকেজ</p>
                  <p className="mt-1 text-base font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                    {formatBnNumber(backupPreview.plansCount)}টি
                  </p>
                </div>
                <div className="rounded-xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-3">
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">ব্যবসা / টেন্যান্ট</p>
                  <p className="mt-1 text-base font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                    {formatBnNumber(backupPreview.tenantsCount)}টি
                  </p>
                </div>
                <div className="rounded-xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 p-3">
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">আনুমানিক আকার</p>
                  <p className="mt-1 text-base font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                    {formatBnNumber(backupPreview.approxSizeKb)} KB
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 px-4 py-3 text-xs text-[#177442] dark:text-[#7CE8AB] space-y-1.5">
                <p className="font-bold">
                  গোপন তথ্য সুরক্ষা: কোনো API Key, Webhook Secret, Store Key, পাসওয়ার্ড, টোকেন বা 2FA সিক্রেট এই ফাইলে নেই।
                </p>
                {backupPreview.strippedSecretFields.length > 0 ? (
                  <p className="text-[11px]">
                    স্বয়ংক্রিয়ভাবে বাদ দেওয়া ফিল্ড:{' '}
                    <span className="font-mono font-bold">
                      {backupPreview.strippedSecretFields.join(', ')}
                    </span>
                  </p>
                ) : (
                  <p className="text-[11px]">
                    রপ্তানিযোগ্য ডকুমেন্টগুলোতে কোনো সিক্রেট ফিল্ড পাওয়া যায়নি (০টি সিক্রেট)।
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    স্যানিটাইজড JSON প্রিভিউ
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(backupPreview.previewJson);
                      showToast('ব্যাকআপ JSON প্রিভিউ কপি হয়েছে');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/20 px-2.5 py-1 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer"
                  >
                    <Copy className="h-3 w-3" />
                    <span>JSON কপি করুন</span>
                  </button>
                </div>
                <pre className="max-h-72 overflow-auto rounded-2xl border border-[#0E6B5C]/15 bg-[#06231E] p-3.5 text-[11px] leading-relaxed text-[#E3F1ED] font-mono">
                  {backupPreview.previewJson}
                </pre>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 px-5 py-3.5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12">
              <button
                type="button"
                onClick={() => setBackupPreview(null)}
                className="xona-btn-secondary px-4 py-2 text-xs font-bold cursor-pointer"
              >
                বন্ধ করুন
              </button>
              <button
                type="button"
                disabled={exportingBackup}
                onClick={() => void handleDownloadFromPreview()}
                className="xona-btn-primary px-5 py-2 text-xs font-bold cursor-pointer disabled:opacity-55"
              >
                {exportingBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>এই সিক্রেট-মুক্ত ব্যাকআপ ডাউনলোড করুন</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 flex items-center gap-2.5 rounded-full border border-[#2FBF71]/45 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-2xl"
        >
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2FBF71] text-[#06231E]">
            <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
          </span>
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
