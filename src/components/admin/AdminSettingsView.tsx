import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Check,
  Clock,
  Copy,
  DatabaseBackup,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  Globe,
  KeyRound,
  Loader2,
  MessageCircle,
  Plug,
  Plus,
  QrCode,
  RotateCcw,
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
import { LoginSecurityMethodsCard } from '../settings/LoginSecurityMethodsCard';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import {
  buildSecretFreeBackupPreview,
  validateSuperAdminEmailListUpdate,
  type BackupPreviewSummary,
} from '../../lib/adminAuditUtils';
import { logAdminAudit } from '../../lib/adminOpsUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import { adminAuth, adminDb as db } from '../../lib/firebase';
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
  type PaymentSettings,
  type TenantRecord,
} from '../../types/xona';

interface AdminSettingsViewProps {
  tenants: TenantRecord[];
  initialSection?: string | null;
  onSectionHandled?: () => void;
  onNavigateTab?: (tab: AdminTabId, subtab?: string) => void;
}

type SettingsSubTabId = 'identity' | 'limits' | 'security' | 'backup';

const SETTINGS_NAV_SECTIONS: { id: SettingsSubTabId; label: string }[] = [
  { id: 'identity', label: 'পরিচিতি' },
  { id: 'limits', label: 'ট্রায়াল ও সীমা' },
  { id: 'security', label: 'লগইন ও নিরাপত্তা' },
  { id: 'backup', label: 'ব্যাকআপ' },
];

function mapSectionToSettingsSubTab(targetId: string): SettingsSubTabId {
  if (targetId === 'limits' || targetId === 'settings-limits') return 'limits';
  if (targetId === 'security' || targetId === 'settings-security' || targetId === 'settings-2fa') {
    return 'security';
  }
  if (targetId === 'backup' || targetId === 'settings-backup') return 'backup';
  return 'identity';
}

export function AdminSettingsView({
  tenants,
  initialSection,
  onSectionHandled,
  onNavigateTab,
}: AdminSettingsViewProps) {
  const {
    adminUser: user,
    adminTotpEnabled: totpEnabled,
    markAdminTotpVerifiedForSession: markTotpVerifiedForSession,
    adminAuthVersion,
    refreshAdminAuthUser,
  } = useAuth();
  const {
    siteName,
    workerUrl,
    trialMinutes,
    launchSettings,
    launchLoaded,
    siteSettingsDoc,
    platformSecurity,
    lastBackupAt,
    activePlans,
    updateSiteName,
    updateTrialMinutes,
    updateDefaultAbuseAndIdle,
    updatePlatformSecuritySettings,
    updateLaunchSection,
    markBackupCompleted,
  } = useSiteSettings();

  const [activeNavId, setActiveNavId] = useState<SettingsSubTabId>('identity');

  // Card A: Branding
  const [draftSiteName, setDraftSiteName] = useState(siteName);
  const [savingBrand, setSavingBrand] = useState(false);

  // Card B: Legacy Support WhatsApp fallback (canonical source is launch.contact.whatsapp)
  const [legacySupportWhatsApp, setLegacySupportWhatsApp] = useState('');
  const [supportLoaded, setSupportLoaded] = useState(false);
  const [syncingSupport, setSyncingSupport] = useState(false);

  // Card F & G: Trial & Platform Default Limits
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

  // Card H & I: Admin 2FA & Admin Session Idle Timeout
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

  // Card J: Super Admin Email Allow-list (settings/superAdmins)
  const [superAdminEmails, setSuperAdminEmails] = useState<string[]>([]);
  const [superAdminsLoading, setSuperAdminsLoading] = useState(true);
  const [newSuperAdminEmail, setNewSuperAdminEmail] = useState('');
  const [superAdminBusy, setSuperAdminBusy] = useState(false);
  const [superAdminErr, setSuperAdminErr] = useState<string | null>(null);

  // Card K & L: Backup & Restore state
  const [exportingBackup, setExportingBackup] = useState(false);
  const [loadingBackupPreview, setLoadingBackupPreview] = useState(false);
  const [backupPreview, setBackupPreview] = useState<BackupPreviewSummary | null>(null);
  const [restoreFileName, setRestoreFileName] = useState<string | null>(null);
  const [restoreBundle, setRestoreBundle] = useState<PlatformBackupBundle | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [existingPlanIds, setExistingPlanIds] = useState<string[]>([]);
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [applyingRestore, setApplyingRestore] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);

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
    const unsub = onSnapshot(
      doc(db, 'settings', 'payment'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as PaymentSettings;
          setLegacySupportWhatsApp(
            typeof data.supportWhatsApp === 'string' ? data.supportWhatsApp : '',
          );
        } else {
          setLegacySupportWhatsApp('');
        }
        setSupportLoaded(true);
      },
      () => {
        setSupportLoaded(true);
      },
    );
    return () => unsub();
  }, []);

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

  const scrollToSection = (targetId: string) => {
    setActiveNavId(mapSectionToSettingsSubTab(targetId));
    window.requestAnimationFrame(() => {
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  };

  // Scroll to targeted section when navigated from Plans tab or Dashboard alert
  useEffect(() => {
    if (!initialSection) return;
    const timer = window.setTimeout(() => {
      scrollToSection(initialSection);
      onSectionHandled?.();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [initialSection, onSectionHandled]);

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
    const prevName = siteName;
    try {
      await updateSiteName(draftSiteName);
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'update_site_name',
          category: 'settings',
          targetType: 'settings',
          targetId: 'site',
          targetLabel: 'সাইটের নাম (siteName)',
          details: `${prevName} → ${draftSiteName.trim()}`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      showToast('সাইটের নাম সংরক্ষিত হয়েছে');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'নাম সংরক্ষণ করা যায়নি');
    } finally {
      setSavingBrand(false);
    }
  };

  const launchWhatsapp = (launchSettings.contact?.whatsapp || '').trim();
  const legacyWhatsapp = legacySupportWhatsApp.trim();
  const displaySupportWhatsapp = launchWhatsapp || legacyWhatsapp;
  const needsWhatsappSync = Boolean(!launchWhatsapp && legacyWhatsapp);

  const handleSyncLegacyWhatsAppToLaunch = async () => {
    if (!needsWhatsappSync || syncingSupport) return;
    setErrorMsg(null);
    setSyncingSupport(true);
    try {
      await updateLaunchSection(
        'contact',
        {
          contact: {
            ...launchSettings.contact,
            whatsapp: legacyWhatsapp,
          },
        },
        `সাপোর্ট WhatsApp লঞ্চ কন্ট্রোলের যোগাযোগ সেকশনে সিঙ্ক (${legacyWhatsapp})`,
        user?.uid,
        user?.email,
      );
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'sync_support_whatsapp_to_launch',
          category: 'settings',
          targetType: 'settings',
          targetId: 'launch',
          targetLabel: 'সাপোর্ট WhatsApp সিঙ্ক',
          details: `লিগ্যাসি মান লঞ্চ কন্ট্রোল → যোগাযোগে সিঙ্ক করা হয়েছে: ${legacyWhatsapp}`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      showToast('সাপোর্ট WhatsApp লঞ্চ কন্ট্রোলে সিঙ্ক হয়েছে');
    } catch {
      setErrorMsg('সাপোর্ট WhatsApp সিঙ্ক করা যায়নি। পুনরায় চেষ্টা করুন।');
    } finally {
      setSyncingSupport(false);
    }
  };

  const handleSaveTrial = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavingTrial(true);
    const prevTrial = trialMinutes;
    try {
      await updateTrialMinutes(draftTrialMinutes);
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'update_trial_minutes',
          category: 'settings',
          targetType: 'settings',
          targetId: 'site',
          targetLabel: 'ফ্রি ট্রায়াল মিনিট',
          details: `${formatBnNumber(prevTrial)} মিনিট → ${formatBnNumber(draftTrialMinutes)} মিনিট`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      showToast('ফ্রি ট্রায়াল মিনিট সংরক্ষিত হয়েছে');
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
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'update_default_limits',
          category: 'settings',
          targetType: 'settings',
          targetId: 'site',
          targetLabel: 'ডিফল্ট কল ও ব্যবহার সীমা',
          details: `সর্বোচ্চ কল: ${formatBnNumber(defaultMaxDuration)} মিনিট · দৈনিক ক্যাপ: ${formatBnNumber(defaultDailyCap)} মিনিট · রেট: ${formatBnNumber(defaultWidgetRate)}/মিনিট · সেশন: ${formatBnNumber(defaultIdleMins)} মিনিট`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      showToast('ডিফল্ট কল ও ব্যবহার সীমা সংরক্ষিত হয়েছে');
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
      void logAdminAudit(db, {
        action: 'enable_admin_totp',
        category: 'security',
        targetType: 'settings',
        targetId: 'security',
        targetLabel: 'সুপার অ্যাডমিন 2FA (TOTP)',
        details: 'বন্ধ → চালু (২-ধাপের যাচাই সক্রিয় করা হয়েছে)',
        actorUid: user.uid,
        actorEmail: user.email,
      });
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
      void logAdminAudit(db, {
        action: 'disable_admin_totp',
        category: 'security',
        targetType: 'settings',
        targetId: 'security',
        targetLabel: 'সুপার অ্যাডমিন 2FA (TOTP)',
        details: 'চালু → বন্ধ করা হয়েছে',
        actorUid: user.uid,
        actorEmail: user.email,
      });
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
    const prevIdle = platformSecurity.adminSessionIdleMinutes ?? DEFAULT_SESSION_IDLE_MINUTES;
    const clean = validateSessionIdleMinutes(adminIdleMinutes);
    try {
      await updatePlatformSecuritySettings({
        adminSessionIdleMinutes: clean,
      });
      setAdminIdleMinutes(clean);
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'update_admin_idle_timeout',
          category: 'security',
          targetType: 'settings',
          targetId: 'security',
          targetLabel: 'অ্যাডমিন সেশন টাইমআউট',
          details: `${formatBnNumber(prevIdle)} মিনিট → ${formatBnNumber(clean)} মিনিট`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      showToast('সুপার অ্যাডমিন সেশন টাইমআউট সংরক্ষিত হয়েছে');
    } catch {
      setErrorMsg('অ্যাডমিন সেশন টাইমআউট সেভ করা যায়নি।');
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
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'add_super_admin_email',
          category: 'security',
          targetType: 'settings',
          targetId: 'superAdmins',
          targetLabel: newSuperAdminEmail.trim().toLowerCase(),
          details: `সুপার অ্যাডমিন তালিকায় যুক্ত (${formatBnNumber(superAdminEmails.length)} → ${formatBnNumber(validation.nextEmails.length)} জন)`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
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
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'remove_super_admin_email',
          category: 'security',
          targetType: 'settings',
          targetId: 'superAdmins',
          targetLabel: targetEmail,
          details: `সুপার অ্যাডমিন তালিকা থেকে অপসারণ (${formatBnNumber(superAdminEmails.length)} → ${formatBnNumber(validation.nextEmails.length)} জন)`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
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
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'export_platform_backup',
          category: 'settings',
          targetType: 'settings',
          targetId: 'site',
          targetLabel: 'প্ল্যাটফর্ম ব্যাকআপ (JSON)',
          details: `সিক্রেট-মুক্ত প্ল্যাটফর্ম ব্যাকআপ ডাউনলোড করা হয়েছে (xona-platform-backup-${dateTag}.json)`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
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
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'export_platform_backup',
          category: 'settings',
          targetType: 'settings',
          targetId: 'site',
          targetLabel: 'প্ল্যাটফর্ম ব্যাকআপ (JSON)',
          details: `সিক্রেট-মুক্ত প্ল্যাটফর্ম ব্যাকআপ ডাউনলোড করা হয়েছে (xona-platform-backup-${dateTag}.json)`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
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
    setConfirmRestoreOpen(false);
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
            delete cleanData.storeId;
            delete cleanData.payBaseUrl;
            delete cleanData.payWebUrl;
            delete cleanData.apiBaseUrl;
            delete cleanData.webUrl;
            delete cleanData.payVerifyEnabled;
            delete cleanData.enabled;
            delete cleanData.payVerifyStoreId;
            delete cleanData.payVerifyStoreKey;
            delete cleanData.payVerifyWebhookSecret;
          }
          if (sKey === 'payment') {
            delete cleanData.storeId;
            delete cleanData.updatedByEmail;
            delete cleanData.apiBaseUrl;
            delete cleanData.webUrl;
            delete cleanData.enabled;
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

      if (user?.email) {
        void logAdminAudit(db, {
          action: 'restore_platform_backup',
          category: 'settings',
          targetType: 'settings',
          targetId: 'site',
          targetLabel: restoreFileName || 'ব্যাকআপ পুনরুদ্ধার',
          details: `মোড: ${restoreMode === 'replace' ? 'সম্পূর্ণ প্রতিস্থাপন' : 'মার্জ'} · অপারেশন: ${formatBnNumber(ops.length)}টি`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      setConfirmRestoreOpen(false);
      setRestoreBundle(null);
      setRestoreFileName(null);
      showToast('ব্যাকআপ থেকে প্ল্যাটফর্ম পুনরুদ্ধার সম্পন্ন হয়েছে');
    } catch {
      setConfirmRestoreOpen(false);
      setRestoreError('পুনরুদ্ধার সম্পন্ন করা যায়নি। আপনার অ্যাডমিন অনুমতি ও ডেটা ফরম্যাট যাচাই করুন।');
    } finally {
      setApplyingRestore(false);
    }
  };

  const savingAnyLimits = savingTrial || savingDefaults;

  const handleSaveAllLimits = async () => {
    if (savingAnyLimits) return;
    setErrorMsg(null);
    const prevTrial = trialMinutes;

    setSavingTrial(true);
    setSavingDefaults(true);
    try {
      await updateTrialMinutes(draftTrialMinutes);
      await updateDefaultAbuseAndIdle({
        defaultSessionIdleMinutes: defaultIdleMins,
        defaultWidgetRateLimitPerMinute: defaultWidgetRate,
        defaultMaxCallDurationMinutes: defaultMaxDuration,
        defaultDailyMinuteCap: defaultDailyCap,
      });
      if (user?.email) {
        void logAdminAudit(db, {
          action: 'update_trial_and_limits',
          category: 'settings',
          targetType: 'settings',
          targetId: 'site',
          targetLabel: 'ট্রায়াল ও ডিফল্ট সীমা',
          details: `ট্রায়াল: ${formatBnNumber(prevTrial)} → ${formatBnNumber(draftTrialMinutes)} মিনিট · সর্বোচ্চ কল: ${formatBnNumber(defaultMaxDuration)} মিনিট · দৈনিক ক্যাপ: ${formatBnNumber(defaultDailyCap)} মিনিট · রেট: ${formatBnNumber(defaultWidgetRate)}/মিনিট · সেশন: ${formatBnNumber(defaultIdleMins)} মিনিট`,
          actorUid: user.uid,
          actorEmail: user.email,
        });
      }
      showToast('ট্রায়াল ও সীমা সফলভাবে সেভ হয়েছে');
    } catch {
      setErrorMsg('ট্রায়াল ও সীমা সংরক্ষণ করা যায়নি।');
    } finally {
      setSavingTrial(false);
      setSavingDefaults(false);
    }
  };

  const has2fa = Boolean(totpEnabled || platformSecurity.adminTotpEnabled);

  return (
    <div className="space-y-5 pb-10">
      {/* Compact Header Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
          পরিচিতি, ট্রায়াল ও সীমা, নিরাপত্তা ও ব্যাকআপ প্রতিটি ট্যাব আলাদাভাবে সাজানো।
        </p>

        <Link
          to="/status"
          target="_blank"
          rel="noopener noreferrer"
          className="xona-btn-secondary px-3.5 py-2 text-xs font-semibold whitespace-nowrap"
        >
          <Activity className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2} />
          <span>পাবলিক স্ট্যাটাস (/status)</span>
          <ExternalLink className="h-3 w-3 opacity-70" />
        </Link>
      </div>

      {/* Compact Top Status Strip */}
      <div
        aria-label="দ্রুত অবস্থা সংক্ষেপ"
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/70 px-3.5 py-2.5 text-xs"
      >
        <button
          type="button"
          onClick={() => scrollToSection('settings-2fa')}
          className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-semibold hover:bg-[#0E6B5C]/10 dark:hover:bg-[#FAF6F0]/10 transition-colors cursor-pointer"
        >
          <ShieldCheck
            className={`h-3.5 w-3.5 shrink-0 ${has2fa ? 'text-[#2FBF71]' : 'text-[#E9A426]'}`}
          />
          <span className="text-[#4C7169] dark:text-[#B9CFC9]">2FA:</span>
          <span className={has2fa ? 'text-[#177442] dark:text-[#7CE8AB]' : 'text-[#8F5F09] dark:text-[#E9A426]'}>
            {has2fa ? 'চালু' : 'বন্ধ'}
          </span>
        </button>

        <span aria-hidden="true" className="text-[#0E6B5C]/25 dark:text-[#FAF6F0]/20">
          ·
        </span>

        <button
          type="button"
          onClick={() => scrollToSection('settings-backup')}
          className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-semibold hover:bg-[#0E6B5C]/10 dark:hover:bg-[#FAF6F0]/10 transition-colors cursor-pointer"
        >
          <DatabaseBackup
            className={`h-3.5 w-3.5 shrink-0 ${lastBackupAt ? 'text-[#2FBF71]' : 'text-[#E9A426]'}`}
          />
          <span className="text-[#4C7169] dark:text-[#B9CFC9]">ব্যাকআপ:</span>
          <span className="text-[#06231E] dark:text-[#FAF6F0] xona-digits">
            {lastBackupAt ? formatBanglaDateTime(lastBackupAt) : 'নেওয়া হয়নি'}
          </span>
        </button>

        <span aria-hidden="true" className="text-[#0E6B5C]/25 dark:text-[#FAF6F0]/20">
          ·
        </span>

        <button
          type="button"
          onClick={() => onNavigateTab?.('connections')}
          className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 font-semibold hover:bg-[#0E6B5C]/10 dark:hover:bg-[#FAF6F0]/10 transition-colors cursor-pointer"
        >
          <Plug
            className={`h-3.5 w-3.5 shrink-0 ${workerUrl ? 'text-[#2FBF71]' : 'text-[#E9A426]'}`}
          />
          <span className="text-[#4C7169] dark:text-[#B9CFC9]">কানেকশন:</span>
          <span className={workerUrl ? 'text-[#177442] dark:text-[#7CE8AB]' : 'text-[#8F5F09] dark:text-[#E9A426]'}>
            {workerUrl ? 'কানেকশন ট্যাব দেখুন' : 'সেটআপ বাকি'}
          </span>
        </button>
      </div>

      {/* 4 Sub-Tabs: পরিচিতি / ট্রায়াল ও সীমা / নিরাপত্তা / ব্যাকআপ */}
      <nav
        aria-label="সেটিংস সাব-ট্যাব"
        className="flex flex-wrap items-center gap-2 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pb-3"
      >
        {SETTINGS_NAV_SECTIONS.map((sec) => {
          const isActive = activeNavId === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => setActiveNavId(sec.id)}
              className={`rounded-xl px-4 py-2 text-xs font-bold border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                  : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/45'
              }`}
            >
              {sec.label}
            </button>
          );
        })}
      </nav>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] flex items-center justify-between gap-3"
        >
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer shrink-0">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ==================== TAB 1: পরিচিতি ==================== */}
      {activeNavId === 'identity' && (
      <div className="space-y-5">
      <section id="settings-identity" className="scroll-mt-24 space-y-4">

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Card A: সাইটের নাম ও ব্র্যান্ডিং */}
          <section className="lg:col-span-6 xona-glass p-6 sm:p-7 flex flex-col justify-between space-y-5">
            <div>
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                <div>
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                    <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                    <span>পরিচিতি</span>
                  </p>
                  <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    সাইটের নাম ও ব্র্যান্ডিং
                  </h3>
                </div>
                <span className="rounded-full bg-[#2FBF71]/15 px-3 py-1 text-xs font-bold text-[#177442] dark:text-[#7CE8AB] whitespace-nowrap shrink-0">
                  সক্রিয়
                </span>
              </div>

              <p className="mt-3 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                সাইনআপ, লগইন, ড্যাশবোর্ড, TOTP 2FA এবং স্ট্যাটাস পেজে প্রদর্শিত প্ল্যাটফর্মের নাম নির্ধারণ করুন।
              </p>
            </div>

            <form onSubmit={(e) => void handleSaveBrand(e)} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-site-name"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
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
                  className="xona-input text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={savingBrand}
                className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
              >
                {savingBrand ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" strokeWidth={2} />
                    <span>সংরক্ষণ করুন</span>
                  </>
                )}
              </button>
            </form>
          </section>

          {/* Card B: সাপোর্ট WhatsApp (Read-only sync from লঞ্চ কন্ট্রোল → যোগাযোগ) */}
          <section className="lg:col-span-6 xona-glass p-6 sm:p-7 flex flex-col justify-between space-y-5">
            <div>
              <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                <div>
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                    <MessageCircle className="h-4 w-4" strokeWidth={1.8} />
                    <span>পরিচিতি · সিঙ্কড</span>
                  </p>
                  <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    সাপোর্ট WhatsApp
                  </h3>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
                    launchWhatsapp
                      ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                      : needsWhatsappSync
                        ? 'bg-[#E9A426]/15 text-[#8F5F09] dark:text-[#E9A426]'
                        : 'bg-[#0E6B5C]/10 text-[#4C7169] dark:bg-[#FAF6F0]/10 dark:text-[#B9CFC9]'
                  }`}
                >
                  {launchWhatsapp ? 'সিঙ্কড' : needsWhatsappSync ? 'সিঙ্ক বাকি' : 'খালি'}
                </span>
              </div>

              <p className="mt-3 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                সাপোর্ট ও পাবলিক যোগাযোগের একমাত্র উৎস হলো <strong>লঞ্চ কন্ট্রোল → যোগাযোগ</strong>। এখান থেকে আলাদা ইনপুট সরিয়ে নেওয়া হয়েছে।
              </p>
            </div>

            {!supportLoaded || !launchLoaded ? (
              <div className="h-24 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
            ) : (
              <div className="space-y-4">
                <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3.5 space-y-1">
                  <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                    বর্তমান সাপোর্ট WhatsApp নম্বর
                  </p>
                  {displaySupportWhatsapp ? (
                    <p className="font-mono text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {displaySupportWhatsapp}
                    </p>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                        খালি
                      </span>
                      <span className="text-xs italic text-[#4C7169]/75 dark:text-[#B9CFC9]/75">
                        যেমন: ০১৭১২-৩৪৫৬৭৮ (যোগাযোগ ট্যাব থেকে যোগ করুন)
                      </span>
                    </div>
                  )}
                  {needsWhatsappSync && (
                    <p className="text-[11px] text-[#8F5F09] dark:text-[#E9A426] pt-1">
                      পুরোনো পেমেন্ট সেটিংস থেকে এই নম্বরটি পাওয়া গেছে — এক ক্লিকে লঞ্চ কন্ট্রোল → যোগাযোগে সিঙ্ক করুন।
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {needsWhatsappSync && (
                    <button
                      type="button"
                      disabled={syncingSupport}
                      onClick={() => void handleSyncLegacyWhatsAppToLaunch()}
                      className="xona-btn-primary px-4 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-55"
                    >
                      {syncingSupport ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      <span>{syncingSupport ? 'সিঙ্ক হচ্ছে...' : 'লঞ্চ কন্ট্রোলে সিঙ্ক করুন'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onNavigateTab?.('launch', 'contact')}
                    className="xona-btn-secondary px-4 py-2.5 text-xs font-bold cursor-pointer"
                  >
                    <span>লঞ্চ কন্ট্রোল → যোগাযোগ</span>
                    <ExternalLink className="h-3.5 w-3.5 opacity-75" />
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </section>

      <div className="sticky bottom-3 z-20 rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-[#FAF6F0]/95 dark:bg-[#082A24]/95 backdrop-blur-md px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
          শুধুমাত্র এই ট্যাবের পরিচিতি (সাইটের নাম) সেভ হবে।
        </p>
        <button
          type="button"
          disabled={savingBrand}
          onClick={(e) => void handleSaveBrand(e)}
          className="xona-btn-primary px-5 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-55 shrink-0"
        >
          {savingBrand ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          <span>{savingBrand ? 'সেভ হচ্ছে...' : 'পরিচিতি সেভ করুন'}</span>
        </button>
      </div>
      </div>
      )}

      {/* ==================== TAB 2: ট্রায়াল ও সীমা ==================== */}
      {activeNavId === 'limits' && (
      <div className="space-y-5">
      <section id="settings-limits" className="scroll-mt-24 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Card F: ফ্রি ট্রায়াল */}
          <section className="lg:col-span-5 xona-glass p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <Sparkles className="h-4 w-4" strokeWidth={1.8} />
                  <span>ট্রায়াল ও সীমা</span>
                </p>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ফ্রি ট্রায়াল
                </h3>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap tabular-nums shrink-0 ${
                  draftTrialMinutes > 0
                    ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                    : 'bg-[#E9A426]/15 text-[#8F5F09] dark:text-[#E9A426]'
                }`}
              >
                {draftTrialMinutes > 0 ? `${formatBnNumber(draftTrialMinutes)} মিনিট` : 'বন্ধ'}
              </span>
            </div>

            <form onSubmit={(e) => void handleSaveTrial(e)} className="space-y-4">
              <div>
                <label
                  htmlFor="admin-trial-minutes"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  নতুন সাইনআপে ফ্রি ট্রায়াল মিনিট (০–৬০)
                </label>
                <input
                  id="admin-trial-minutes"
                  type="number"
                  min={0}
                  max={60}
                  value={draftTrialMinutes}
                  onChange={(e) => setDraftTrialMinutes(Number(e.target.value))}
                  className="xona-input w-full sm:w-44 tabular-nums"
                />
              </div>

              <button
                type="submit"
                disabled={savingTrial}
                className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
              >
                {savingTrial ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" strokeWidth={2} />
                    <span>সংরক্ষণ করুন</span>
                  </>
                )}
              </button>
            </form>
          </section>

          {/* Card G: ডিফল্ট কল ও ব্যবহার সীমা */}
          <section className="lg:col-span-7 xona-glass p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <Globe className="h-4 w-4" strokeWidth={1.8} />
                  <span>ট্রায়াল ও সীমা</span>
                </p>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ডিফল্ট কল ও ব্যবহার সীমা
                </h3>
              </div>
              <span className="rounded-full bg-[#0E6B5C]/12 px-3 py-1 text-xs font-bold text-[#0E6B5C] dark:bg-[#2FBF71]/15 dark:text-[#7CE8AB] whitespace-nowrap shrink-0">
                সক্রিয় নীতি
              </span>
            </div>

            <form onSubmit={(e) => void handleSaveDefaults(e)} className="space-y-4">
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                নতুন ও ডিফল্ট ব্যবসায় ব্যবহৃত কল ও অপব্যবহার সীমার প্রাথমিক মান:
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="default-max-duration"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    সর্বোচ্চ কল সময় (মিনিট)
                  </label>
                  <input
                    id="default-max-duration"
                    type="number"
                    min={1}
                    max={60}
                    value={defaultMaxDuration}
                    onChange={(e) => setDefaultMaxDuration(Number(e.target.value))}
                    className="xona-input text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="default-daily-cap"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    দৈনিক মিনিট ক্যাপ (০=সীমাহীন)
                  </label>
                  <input
                    id="default-daily-cap"
                    type="number"
                    min={0}
                    max={100000}
                    value={defaultDailyCap}
                    onChange={(e) => setDefaultDailyCap(Number(e.target.value))}
                    className="xona-input text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="default-widget-rate"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    উইজেট রেট (/মিনিট)
                  </label>
                  <input
                    id="default-widget-rate"
                    type="number"
                    min={1}
                    max={60}
                    value={defaultWidgetRate}
                    onChange={(e) => setDefaultWidgetRate(Number(e.target.value))}
                    className="xona-input text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label
                    htmlFor="default-merchant-idle"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    মার্চেন্ট ডিফল্ট সেশন টাইমআউট (মিনিট)
                  </label>
                  <input
                    id="default-merchant-idle"
                    type="number"
                    min={5}
                    max={1440}
                    value={defaultIdleMins}
                    onChange={(e) => setDefaultIdleMins(Number(e.target.value))}
                    className="xona-input text-sm tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingDefaults}
                className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
              >
                {savingDefaults ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" strokeWidth={2} />
                    <span>সংরক্ষণ করুন</span>
                  </>
                )}
              </button>
            </form>
          </section>
        </div>
      </section>
      <div className="sticky bottom-3 z-20 rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-[#FAF6F0]/95 dark:bg-[#082A24]/95 backdrop-blur-md px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
          ফ্রি ট্রায়াল ও ডিফল্ট কল সীমা একসাথে সেভ হবে।
        </p>
        <button
          type="button"
          disabled={savingAnyLimits}
          onClick={() => void handleSaveAllLimits()}
          className="xona-btn-primary px-5 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-55 shrink-0"
        >
          {savingAnyLimits ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Save className="h-3.5 w-3.5" />
          )}
          <span>{savingAnyLimits ? 'সেভ হচ্ছে...' : 'ট্রায়াল ও সীমা সেভ করুন'}</span>
        </button>
      </div>
      </div>
      )}

      {/* ==================== TAB 4: লগইন ও নিরাপত্তা ==================== */}
      {activeNavId === 'security' && (
      <section id="settings-security" className="scroll-mt-24 space-y-5">
        <LoginSecurityMethodsCard
          user={user}
          authInstance={adminAuth}
          authVersion={adminAuthVersion}
          onRefreshUser={refreshAdminAuthUser}
          onSuccess={(msg) => showToast(msg)}
          scope="admin"
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Card H: সুপার অ্যাডমিন 2FA */}
          <section id="settings-2fa" className="scroll-mt-28 lg:col-span-7 xona-glass p-6 sm:p-7 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <ShieldCheck className="h-4 w-4" strokeWidth={1.8} />
                  <span>নিরাপত্তা</span>
                </p>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  সুপার অ্যাডমিন 2FA
                </h3>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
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
          </section>

          {/* Card I: অ্যাডমিন সেশন টাইমআউট */}
          <section className="lg:col-span-5 xona-glass p-6 sm:p-7 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <Clock className="h-4 w-4" strokeWidth={1.8} />
                  <span>নিরাপত্তা</span>
                </p>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  অ্যাডমিন সেশন টাইমআউট
                </h3>
              </div>
              <span className="rounded-full bg-[#0E6B5C]/12 px-3 py-1 text-xs font-bold text-[#0E6B5C] dark:bg-[#2FBF71]/15 dark:text-[#7CE8AB] tabular-nums whitespace-nowrap shrink-0">
                {formatBnNumber(adminIdleMinutes)} মিনিট
              </span>
            </div>

            <form onSubmit={(e) => void handleSaveAdminIdle(e)} className="space-y-4">
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                শুধু সুপার অ্যাডমিনের জন্য প্রযোজ্য (মার্চেন্ট সেশন সীমা উপরের “ট্রায়াল ও সীমা” সেকশন থেকে নিয়ন্ত্রিত হয়)।
              </p>

              <div>
                <label
                  htmlFor="admin-idle-minutes"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  শুধু সুপার অ্যাডমিনের জন্য · নিষ্ক্রিয়তা টাইমআউট (৫–১৪৪০ মিনিট)
                </label>
                <input
                  id="admin-idle-minutes"
                  type="number"
                  min={5}
                  max={1440}
                  value={adminIdleMinutes}
                  onChange={(e) => setAdminIdleMinutes(Number(e.target.value))}
                  className="xona-input w-full sm:w-44 tabular-nums"
                />
              </div>

              <button
                type="submit"
                disabled={savingAdminSecurity}
                className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
              >
                {savingAdminSecurity ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    <span>সংরক্ষণ হচ্ছে...</span>
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" strokeWidth={2} />
                    <span>সংরক্ষণ করুন</span>
                  </>
                )}
              </button>
            </form>
          </section>
        </div>

        {/* Card J: সুপার অ্যাডমিন ইমেইল তালিকা */}
        <section className="xona-glass p-6 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                <Users className="h-4 w-4" strokeWidth={1.8} />
                <span>নিরাপত্তা</span>
              </p>
              <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                সুপার অ্যাডমিন ইমেইল তালিকা
              </h3>
              <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                শুধুমাত্র এই তালিকার ইমেইলগুলো সুপার অ্যাডমিন প্যানেলে প্রবেশ ও পরিবর্তন করতে পারবে। লকআউট রোধে নিজের সক্রিয় ইমেইল বা শেষ ইমেইলটি সরানো যাবে না।
              </p>
            </div>
            <span className="rounded-full bg-[#0E6B5C]/10 dark:bg-[#E9A426]/12 px-3 py-1 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums whitespace-nowrap shrink-0">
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
              placeholder="যেমন: admin@company.com"
              className="xona-input text-sm flex-1 placeholder:italic placeholder:opacity-60"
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
      </section>
      )}

      {/* ==================== TAB 5: ব্যাকআপ ==================== */}
      {activeNavId === 'backup' && (
      <section id="settings-backup" className="scroll-mt-24 space-y-4">

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Card K: ব্যাকআপ ডাউনলোড */}
          <section className="lg:col-span-6 xona-glass p-6 sm:p-7 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <DatabaseBackup className="h-4 w-4" strokeWidth={1.8} />
                  <span>ব্যাকআপ</span>
                </p>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ব্যাকআপ ডাউনলোড
                </h3>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
                  lastBackupAt
                    ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                    : 'bg-[#E9A426]/15 text-[#8F5F09] dark:text-[#E9A426]'
                }`}
              >
                {lastBackupAt ? 'নেওয়া আছে' : 'বাকি আছে'}
              </span>
            </div>

            <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3 text-xs text-[#355952] dark:text-[#B9CFC9] flex flex-wrap items-center justify-between gap-2">
              <span>
                সর্বশেষ ব্যাকআপ:{' '}
                <strong className="text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                  {lastBackupAt ? formatBanglaDateTime(lastBackupAt) : 'এখনো নেওয়া হয়নি'}
                </strong>
              </span>
              {siteSettingsDoc?.lastBackupByEmail && (
                <span className="font-mono text-[11px]">{siteSettingsDoc.lastBackupByEmail}</span>
              )}
            </div>

            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
              রপ্তানি করা JSON ব্যাকআপে সেটিংস, প্যাকেজ ও ব্যবসা রেকর্ড থাকে — এবং সব গোপন কী, পাসওয়ার্ড ও Webhook সিক্রেট স্বয়ংক্রিয়ভাবে বাদ দেওয়া হয়।
            </p>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={exportingBackup}
                onClick={() => void handleExportPlatformBackup()}
                className="xona-btn-primary px-4 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-55"
              >
                {exportingBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>{exportingBackup ? 'তৈরি হচ্ছে...' : 'সম্পূর্ণ ব্যাকআপ ডাউনলোড'}</span>
              </button>

              <button
                type="button"
                disabled={loadingBackupPreview || exportingBackup}
                onClick={() => void handlePreviewPlatformBackup()}
                className="xona-btn-secondary px-4 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-55"
              >
                {loadingBackupPreview ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                <span>{loadingBackupPreview ? 'প্রিভিউ হচ্ছে...' : 'প্রিভিউ দেখুন (০ সিক্রেট)'}</span>
              </button>
            </div>
          </section>

          {/* Card L: ব্যাকআপ থেকে পুনরুদ্ধার (Separate card with danger styling & confirmation dialog) */}
          <section className="lg:col-span-6 rounded-3xl border border-[#E4572E]/35 bg-[#E4572E]/[0.04] dark:bg-[#1B120F]/70 p-6 sm:p-7 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E4572E]/20">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B53714] dark:text-[#FFB09A]">
                  <RotateCcw className="h-4 w-4" strokeWidth={1.8} />
                  <span>ব্যাকআপ</span>
                </p>
                <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ব্যাকআপ থেকে পুনরুদ্ধার
                </h3>
              </div>
              <span className="rounded-full bg-[#E4572E]/15 px-3 py-1 text-xs font-bold text-[#B53714] dark:text-[#FFB09A] whitespace-nowrap shrink-0">
                ঝুঁকিপূর্ণ কাজ
              </span>
            </div>

            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
              আগে ডাউনলোড করা সিক্রেট-মুক্ত JSON ব্যাকআপ আপলোড করে ডেটা পুনরুদ্ধার করুন। প্রয়োগের আগে Merge বা Replace পার্থক্য যাচাই ও নিশ্চিতকরণ চাওয়া হবে।
            </p>

            <div className="rounded-2xl border border-dashed border-[#E4572E]/35 bg-white/60 dark:bg-[#06231E]/55 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileJson className="h-5 w-5 text-[#E4572E] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {restoreFileName || 'JSON ব্যাকআপ ফাইল নির্বাচন করুন'}
                    </p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      শুধুমাত্র বৈধ Xona ব্যাকআপ JSON ফাইল
                    </p>
                  </div>
                </div>

                <label className="xona-btn-secondary px-4 py-2 text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 shrink-0">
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
                <div className="space-y-4 pt-3 border-t border-[#E4572E]/20">
                  <div className="flex flex-wrap items-center gap-2">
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
                      Merge (যোগ ও আপডেট)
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
                      Replace (অতিরিক্ত মুছবে)
                    </button>
                  </div>

                  {/* Live Diff Summary */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-3">
                      <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">সেটিংস ডকুমেন্ট</p>
                      <p className="mt-1 text-[#0E6B5C] dark:text-[#E9A426] font-semibold tabular-nums">
                        {toBanglaNumber(restoreDiff.settingsKeysCount)}টি সেকশন
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-3">
                      <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">প্যাকেজ</p>
                      <p className="mt-1 text-[#355952] dark:text-[#B9CFC9] tabular-nums">
                        যোগ {toBanglaNumber(restoreDiff.plans.add)} · আপডেট{' '}
                        {toBanglaNumber(restoreDiff.plans.update)} · মুছবে{' '}
                        <span className={restoreDiff.plans.remove > 0 ? 'text-[#E4572E] font-bold' : ''}>
                          {toBanglaNumber(restoreDiff.plans.remove)}
                        </span>
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-3">
                      <p className="font-bold text-[#06231E] dark:text-[#FAF6F0]">ব্যবসা</p>
                      <p className="mt-1 text-[#355952] dark:text-[#B9CFC9] tabular-nums">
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
                          সতর্কতা: Replace মোডে ফাইলের বাইরের রেকর্ড স্থায়ীভাবে মুছে যাবে।
                        </span>
                      </div>
                    )}

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={applyingRestore}
                      onClick={() => setConfirmRestoreOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#E4572E] px-5 py-2 text-xs font-bold text-white hover:brightness-110 cursor-pointer disabled:opacity-55"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>পুনরুদ্ধার প্রয়োগ করুন</span>
                    </button>
                    <button
                      type="button"
                      disabled={applyingRestore}
                      onClick={() => {
                        setRestoreBundle(null);
                        setRestoreFileName(null);
                        setConfirmRestoreOpen(false);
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
        </div>
      </section>
      )}

      {/* Restore Confirmation Dialog */}
      {confirmRestoreOpen && restoreBundle && restoreDiff && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ব্যাকআপ পুনরুদ্ধার নিশ্চিতকরণ"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => !applyingRestore && setConfirmRestoreOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl border border-[#E4572E]/45 bg-[#FAF6F0] dark:bg-[#082A24] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#E4572E]/15 text-[#E4572E]">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  প্ল্যাটফর্ম ডেটা পুনরুদ্ধার নিশ্চিত করবেন?
                </h3>
                <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                  ফাইল: <span className="font-mono font-semibold">{restoreFileName}</span> · মোড:{' '}
                  <strong>{restoreMode === 'replace' ? 'Replace (মুছে নতুন বসানো)' : 'Merge'}</strong>
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-[#E4572E]/25 bg-[#E4572E]/8 p-3.5 text-xs text-[#355952] dark:text-[#B9CFC9] space-y-1 tabular-nums">
              <p>• সেটিংস সেকশন: {toBanglaNumber(restoreDiff.settingsKeysCount)}টি</p>
              <p>
                • প্যাকেজ: যোগ {toBanglaNumber(restoreDiff.plans.add)}, আপডেট{' '}
                {toBanglaNumber(restoreDiff.plans.update)}, মুছবে{' '}
                {toBanglaNumber(restoreDiff.plans.remove)}
              </p>
              <p>
                • ব্যবসা: যোগ {toBanglaNumber(restoreDiff.tenants.add)}, আপডেট{' '}
                {toBanglaNumber(restoreDiff.tenants.update)}, মুছবে{' '}
                {toBanglaNumber(restoreDiff.tenants.remove)}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={applyingRestore}
                onClick={() => setConfirmRestoreOpen(false)}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                disabled={applyingRestore}
                onClick={() => void handleApplyRestore()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E4572E] px-5 py-2 text-xs font-bold text-white hover:brightness-110 cursor-pointer disabled:opacity-60"
              >
                {applyingRestore ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>পুনরুদ্ধার চলছে...</span>
                  </>
                ) : (
                  <span>হ্যাঁ, পুনরুদ্ধার প্রয়োগ করুন</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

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
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">ব্যবসা</p>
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
