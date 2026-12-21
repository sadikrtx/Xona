import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Bell,
  Bot,
  Building2,
  Check,
  Clock,
  Copy,
  Download,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Pencil,
  Phone,
  QrCode,
  Save,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { resolveAlertSettings } from '../lib/alertsUtils';
import { deleteAccountAndAllCrmData } from '../lib/customerCrmUtils';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { syncPublicWidgetIfPresent } from '../lib/publicWidgetSync';
import {
  buildOtpAuthUri,
  DEFAULT_ABUSE_SETTINGS,
  DEFAULT_SESSION_IDLE_MINUTES,
  generateBackupCodes,
  generateBase32Secret,
  hashSecretCode,
  normalizeAbuseSettings,
  sanitizeForExport,
  triggerJsonDownload,
  validateSessionIdleMinutes,
  verifyTotpCode,
} from '../lib/securityUtils';
import {
  BANGLA_WEEKDAYS,
  getPlanLabel,
  getStatusLabel,
  toBanglaNumber,
  type GeminiVoiceName,
  type TenantRecord,
  type WeekdayKey,
} from '../types/xona';

export type SettingsSectionId =
  | 'business'
  | 'ai'
  | 'hours'
  | 'alerts'
  | 'security'
  | 'abuse'
  | 'privacy';

const VALID_SETTINGS_SECTIONS = new Set<SettingsSectionId>([
  'business',
  'ai',
  'hours',
  'alerts',
  'security',
  'abuse',
  'privacy',
]);

const TIMEZONE_OPTIONS = [
  { value: 'Asia/Dhaka', label: 'বাংলাদেশ (Asia/Dhaka · UTC+6)' },
  { value: 'Asia/Kolkata', label: 'ভারত (Asia/Kolkata · UTC+5:30)' },
  { value: 'Asia/Dubai', label: 'দুবাই (Asia/Dubai · UTC+4)' },
  { value: 'UTC', label: 'আন্তর্জাতিক মান (UTC)' },
];

const DEFAULT_AI_VOICE: GeminiVoiceName = 'Aoede';

interface VoiceCardOption {
  value: GeminiVoiceName;
  labelBn: string;
  gender: 'female' | 'male';
  isDefault?: boolean;
}

const GEMINI_VOICE_OPTIONS: readonly VoiceCardOption[] = [
  { value: 'Aoede', labelBn: 'নরম মিষ্টি নারী', gender: 'female', isDefault: true },
  { value: 'Kore', labelBn: 'স্পষ্ট নারী', gender: 'female' },
  { value: 'Leda', labelBn: 'তরুণ নারী', gender: 'female' },
  { value: 'Zephyr', labelBn: 'উজ্জ্বল নারী', gender: 'female' },
  { value: 'Charon', labelBn: 'গম্ভীর পুরুষ', gender: 'male' },
  { value: 'Puck', labelBn: 'প্রাণবন্ত পুরুষ', gender: 'male' },
  { value: 'Fenrir', labelBn: 'ভারী পুরুষ', gender: 'male' },
  { value: 'Orus', labelBn: 'শান্ত পুরুষ', gender: 'male' },
] as const;

const FEMALE_VOICE_OPTIONS = GEMINI_VOICE_OPTIONS.filter((v) => v.gender === 'female');
const MALE_VOICE_OPTIONS = GEMINI_VOICE_OPTIONS.filter((v) => v.gender === 'male');

function normalizeAiVoice(raw?: string | null): GeminiVoiceName {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (!cleaned) return DEFAULT_AI_VOICE;
  const matched = GEMINI_VOICE_OPTIONS.find(
    (opt) => opt.value.toLowerCase() === cleaned.toLowerCase(),
  );
  if (matched) return matched.value;
  if (cleaned.toLowerCase() === 'male') return 'Charon';
  return DEFAULT_AI_VOICE;
}

interface TenantSettingsViewProps {
  tenant: TenantRecord | null;
  urlSubtab?: string;
  onSelectSubtab?: (section: SettingsSectionId) => void;
}

function translateSettingsError(error: unknown, actionLabel: string): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: string }).code).toLowerCase()
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  const lower = rawMessage.toLowerCase();

  if (
    code === 'permission-denied' ||
    lower.includes('permission-denied') ||
    lower.includes('insufficient permissions')
  ) {
    return `${actionLabel} সংরক্ষণ/লোড করার অনুমতি মেলেনি। অনুগ্রহ করে নিশ্চিত করুন আপনার মালিক অ্যাকাউন্ট সক্রিয় আছে এবং পুনরায় লগইন করে চেষ্টা করুন।`;
  }
  if (code === 'unauthenticated' || lower.includes('unauthenticated')) {
    return `${actionLabel} ব্যর্থ — আপনার লগইন সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।`;
  }
  if (code === 'unavailable' || lower.includes('unavailable') || lower.includes('offline')) {
    return `${actionLabel} ব্যর্থ — ডাটাবেস সার্ভারে সংযোগ পাওয়া যাচ্ছে না। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।`;
  }
  if (code === 'invalid-argument' || lower.includes('invalid-argument')) {
    return `${actionLabel} ব্যর্থ — প্রদত্ত তথ্যের ফরম্যাট সঠিক নয়। প্রতিটি ঘর যাচাই করে আবার চেষ্টা করুন।`;
  }
  if (code === 'not-found' || lower.includes('not-found')) {
    return `${actionLabel} ব্যর্থ — ব্যবসার প্রোফাইল ডকুমেন্ট খুঁজে পাওয়া যায়নি।`;
  }
  return `${actionLabel} সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।`;
}

export function TenantSettingsView({
  tenant,
  urlSubtab,
  onSelectSubtab,
}: TenantSettingsViewProps) {
  const { user, userLink, totpEnabled, markTotpVerifiedForSession } = useAuth();
  const { siteName, siteSettingsDoc } = useSiteSettings();
  const defaultBotName = `${siteName} সহকারী`;

  const resolvedUrlSection: SettingsSectionId =
    urlSubtab && VALID_SETTINGS_SECTIONS.has(urlSubtab as SettingsSectionId)
      ? (urlSubtab as SettingsSectionId)
      : 'business';

  const [activeSection, setActiveSection] = useState<SettingsSectionId>(resolvedUrlSection);

  useEffect(() => {
    setActiveSection(resolvedUrlSection);
  }, [resolvedUrlSection]);

  // Section 1: ব্যবসার তথ্য (locked by default with "এডিট" button) + ভাষা ও টাইমজোন
  const [editingBusiness, setEditingBusiness] = useState(false);
  const [businessName, setBusinessName] = useState(tenant?.businessName ?? '');
  const [phone, setPhone] = useState(tenant?.phone ?? '');
  const [address, setAddress] = useState(tenant?.address ?? '');
  const [websiteUrl, setWebsiteUrl] = useState(tenant?.websiteUrl ?? '');
  const [language, setLanguage] = useState<'bn' | 'bn-en'>(tenant?.language ?? 'bn');
  const [timezone, setTimezone] = useState(tenant?.timezone ?? 'Asia/Dhaka');
  const [savingBusiness, setSavingBusiness] = useState(false);

  // Section 2: AI পরিচিতি
  const [botName, setBotName] = useState(tenant?.aiSettings?.botName || defaultBotName);
  const [greeting, setGreeting] = useState(
    tenant?.aiSettings?.greeting ??
      'আসসালামু আলাইকুম! আমি আপনার ব্যবসার AI সহকারী, কীভাবে সাহায্য করতে পারি?',
  );
  const [voice, setVoice] = useState<GeminiVoiceName>(() =>
    normalizeAiVoice(tenant?.aiSettings?.voice),
  );
  const [savingAi, setSavingAi] = useState(false);

  // Section 3: অফিস সময়
  const [openTime, setOpenTime] = useState(tenant?.officeHours?.openTime ?? '09:00');
  const [closeTime, setCloseTime] = useState(tenant?.officeHours?.closeTime ?? '21:00');
  const [holidays, setHolidays] = useState<WeekdayKey[]>(
    tenant?.officeHours?.holidays ?? ['fri'],
  );
  const [savingHours, setSavingHours] = useState(false);

  // Section 4: অ্যালার্ট ও সুপারভাইজার নীতি
  const initialAlerts = resolveAlertSettings(tenant?.alertSettings);
  const [alertsEnabled, setAlertsEnabled] = useState(initialAlerts.enabled);
  const [missedSpikeEnabled, setMissedSpikeEnabled] = useState(initialAlerts.missedCallSpikeEnabled);
  const [missedThreshold, setMissedThreshold] = useState(initialAlerts.missedCallThreshold);
  const [lowBalanceAlertEnabled, setLowBalanceAlertEnabled] = useState(initialAlerts.lowBalanceEnabled);
  const [lowBalanceThreshold, setLowBalanceThreshold] = useState(initialAlerts.lowBalanceThreshold);
  const [allStaffOfflineEnabled, setAllStaffOfflineEnabled] = useState(initialAlerts.allStaffOfflineEnabled);
  const [campaignFinishedEnabled, setCampaignFinishedEnabled] = useState(initialAlerts.campaignFinishedEnabled);
  const [cooldownMinutes, setCooldownMinutes] = useState(initialAlerts.cooldownMinutes);
  const [alertWhatsapp, setAlertWhatsapp] = useState(initialAlerts.whatsappNumber ?? '');
  const [alertEmail, setAlertEmail] = useState(initialAlerts.notifyEmail ?? '');
  const [recordingConsentEnabled, setRecordingConsentEnabled] = useState(
    Boolean(tenant?.recordingConsentEnabled),
  );
  const [savingAlerts, setSavingAlerts] = useState(false);

  // Section 5: কাস্টমার CRM ও প্রাইভেসি
  const [useCallerNameInAiGreeting, setUseCallerNameInAiGreeting] = useState(
    Boolean(tenant?.crmSettings?.useCallerNameInAiGreeting),
  );
  const [anonymiseCallsOnCustomerDelete, setAnonymiseCallsOnCustomerDelete] = useState(
    tenant?.crmSettings?.anonymiseCallsOnCustomerDelete !== false,
  );
  const [savingPrivacy, setSavingPrivacy] = useState(false);

  // Section 6: অ্যাকাউন্ট নিরাপত্তা (TOTP 2FA & Session Idle Timeout)
  const [sessionIdleMinutes, setSessionIdleMinutes] = useState<number>(
    tenant?.securitySettings?.sessionIdleMinutes ??
      siteSettingsDoc?.defaultSessionIdleMinutes ??
      DEFAULT_SESSION_IDLE_MINUTES,
  );
  const [savingSecurity, setSavingSecurity] = useState(false);
  const [totpSetupActive, setTotpSetupActive] = useState(false);
  const [totpDraftSecret, setTotpDraftSecret] = useState('');
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [totpVerifyInput, setTotpVerifyInput] = useState('');
  const [totpSetupBusy, setTotpSetupBusy] = useState(false);
  const [totpSetupError, setTotpSetupError] = useState<string | null>(null);
  const [revealedBackupCodes, setRevealedBackupCodes] = useState<string[] | null>(null);

  // Password Change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Section 7: অপব্যবহার ও খরচ সুরক্ষা (Abuse & Cost Protection)
  const initialAbuse = normalizeAbuseSettings(tenant?.abuseSettings, {
    widgetRateLimitPerMinute:
      siteSettingsDoc?.defaultWidgetRateLimitPerMinute ??
      DEFAULT_ABUSE_SETTINGS.widgetRateLimitPerMinute,
    maxCallDurationMinutes:
      siteSettingsDoc?.defaultMaxCallDurationMinutes ??
      DEFAULT_ABUSE_SETTINGS.maxCallDurationMinutes,
    dailyMinuteCap:
      siteSettingsDoc?.defaultDailyMinuteCap ?? DEFAULT_ABUSE_SETTINGS.dailyMinuteCap,
  });
  const [widgetRateLimitPerMinute, setWidgetRateLimitPerMinute] = useState(
    initialAbuse.widgetRateLimitPerMinute,
  );
  const [maxCallDurationMinutes, setMaxCallDurationMinutes] = useState(
    initialAbuse.maxCallDurationMinutes,
  );
  const [dailyMinuteCap, setDailyMinuteCap] = useState(initialAbuse.dailyMinuteCap);
  const [blockedPhonesText, setBlockedPhonesText] = useState(
    initialAbuse.blockedPhones.join('\n'),
  );
  const [blockedOriginsText, setBlockedOriginsText] = useState(
    initialAbuse.blockedOrigins.join('\n'),
  );
  const [savingAbuse, setSavingAbuse] = useState(false);

  // JSON export state
  const [exportingJson, setExportingJson] = useState(false);

  // Delete account modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Toast & error feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Hydrate local form fields from real saved Firestore tenant document (never blanking saved values)
  useEffect(() => {
    if (!tenant) return;
    if (!editingBusiness) {
      setBusinessName(tenant.businessName ?? '');
      setPhone(tenant.phone ?? '');
      setAddress(tenant.address ?? '');
      setWebsiteUrl(tenant.websiteUrl ?? '');
      setLanguage(tenant.language === 'bn-en' ? 'bn-en' : 'bn');
      setTimezone(tenant.timezone || 'Asia/Dhaka');
    }
  }, [tenant, editingBusiness]);

  const savedBotName = tenant?.aiSettings?.botName;
  const savedGreeting = tenant?.aiSettings?.greeting;
  const savedVoice = tenant?.aiSettings?.voice;
  const savedOpenTime = tenant?.officeHours?.openTime;
  const savedCloseTime = tenant?.officeHours?.closeTime;
  const savedHolidaysKey = JSON.stringify(tenant?.officeHours?.holidays ?? null);

  useEffect(() => {
    if (savedBotName) {
      setBotName(savedBotName);
    } else {
      setBotName(defaultBotName);
    }
    if (typeof savedGreeting === 'string') {
      setGreeting(savedGreeting);
    }
    if (typeof savedVoice === 'string' && savedVoice.trim()) {
      setVoice(normalizeAiVoice(savedVoice));
    }
  }, [savedBotName, savedGreeting, savedVoice, defaultBotName]);

  useEffect(() => {
    if (savedOpenTime) setOpenTime(savedOpenTime);
    if (savedCloseTime) setCloseTime(savedCloseTime);
    if (savedHolidaysKey !== 'null') {
      try {
        const parsed = JSON.parse(savedHolidaysKey);
        if (Array.isArray(parsed)) setHolidays(parsed as WeekdayKey[]);
      } catch {
        // Ignore parse failures
      }
    }
  }, [savedOpenTime, savedCloseTime, savedHolidaysKey]);

  const savedAlertsKey = JSON.stringify(tenant?.alertSettings ?? null);
  const savedRecordingConsent = Boolean(tenant?.recordingConsentEnabled);

  useEffect(() => {
    const resolved = resolveAlertSettings(tenant?.alertSettings);
    setAlertsEnabled(resolved.enabled);
    setMissedSpikeEnabled(resolved.missedCallSpikeEnabled);
    setMissedThreshold(resolved.missedCallThreshold);
    setLowBalanceAlertEnabled(resolved.lowBalanceEnabled);
    setLowBalanceThreshold(resolved.lowBalanceThreshold);
    setAllStaffOfflineEnabled(resolved.allStaffOfflineEnabled);
    setCampaignFinishedEnabled(resolved.campaignFinishedEnabled);
    setCooldownMinutes(resolved.cooldownMinutes);
    setAlertWhatsapp(resolved.whatsappNumber ?? '');
    setAlertEmail(resolved.notifyEmail ?? '');
    setRecordingConsentEnabled(savedRecordingConsent);
  }, [savedAlertsKey, savedRecordingConsent, tenant?.alertSettings]);

  const savedCrmSettingsKey = JSON.stringify(tenant?.crmSettings ?? null);
  useEffect(() => {
    setUseCallerNameInAiGreeting(Boolean(tenant?.crmSettings?.useCallerNameInAiGreeting));
    setAnonymiseCallsOnCustomerDelete(
      tenant?.crmSettings?.anonymiseCallsOnCustomerDelete !== false,
    );
  }, [savedCrmSettingsKey, tenant?.crmSettings]);

  const savedIdleMins = tenant?.securitySettings?.sessionIdleMinutes;
  useEffect(() => {
    if (typeof savedIdleMins === 'number') {
      setSessionIdleMinutes(validateSessionIdleMinutes(savedIdleMins));
    } else if (typeof siteSettingsDoc?.defaultSessionIdleMinutes === 'number') {
      setSessionIdleMinutes(validateSessionIdleMinutes(siteSettingsDoc.defaultSessionIdleMinutes));
    }
  }, [savedIdleMins, siteSettingsDoc?.defaultSessionIdleMinutes]);

  const savedAbuseKey = JSON.stringify(tenant?.abuseSettings ?? null);
  useEffect(() => {
    const resolved = normalizeAbuseSettings(tenant?.abuseSettings, {
      widgetRateLimitPerMinute:
        siteSettingsDoc?.defaultWidgetRateLimitPerMinute ??
        DEFAULT_ABUSE_SETTINGS.widgetRateLimitPerMinute,
      maxCallDurationMinutes:
        siteSettingsDoc?.defaultMaxCallDurationMinutes ??
        DEFAULT_ABUSE_SETTINGS.maxCallDurationMinutes,
      dailyMinuteCap:
        siteSettingsDoc?.defaultDailyMinuteCap ?? DEFAULT_ABUSE_SETTINGS.dailyMinuteCap,
    });
    setWidgetRateLimitPerMinute(resolved.widgetRateLimitPerMinute);
    setMaxCallDurationMinutes(resolved.maxCallDurationMinutes);
    setDailyMinuteCap(resolved.dailyMinuteCap);
    setBlockedPhonesText(resolved.blockedPhones.join('\n'));
    setBlockedOriginsText(resolved.blockedOrigins.join('\n'));
  }, [
    savedAbuseKey,
    tenant?.abuseSettings,
    siteSettingsDoc?.defaultWidgetRateLimitPerMinute,
    siteSettingsDoc?.defaultMaxCallDurationMinutes,
    siteSettingsDoc?.defaultDailyMinuteCap,
  ]);

  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, 3200);
  };

  const selectSection = (id: SettingsSectionId) => {
    setActiveSection(id);
    setErrorBanner(null);
    if (onSelectSubtab) {
      onSelectSubtab(id);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const isOwnerAccount =
    userLink?.role === 'owner' || (Boolean(tenant?.ownerUid) && tenant?.ownerUid === user?.uid);

  const handleSaveBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);

    if (!tenant?.tenantId) {
      setErrorBanner('অ্যাকাউন্টের তথ্য পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন করুন।');
      return;
    }
    if (!isOwnerAccount) {
      setErrorBanner('শুধু ব্যবসার মালিক ব্যবসার তথ্য পরিবর্তন করতে পারবেন।');
      return;
    }

    const cleanName = businessName.trim().slice(0, 120);
    const cleanPhone = phone.trim().slice(0, 30);
    const cleanAddress = address.trim().slice(0, 250);
    const cleanWebsite = websiteUrl.trim().slice(0, 200);

    if (cleanName.length < 2) {
      setErrorBanner('ব্যবসার নাম কমপক্ষে ২ অক্ষরের হতে হবে।');
      return;
    }

    if (cleanWebsite && !/^https?:\/\/.+/i.test(cleanWebsite) && !/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(cleanWebsite)) {
      setErrorBanner('সঠিক ওয়েবসাইট ঠিকানা লিখুন (যেমন: https://yourshop.com.bd)।');
      return;
    }

    setSavingBusiness(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        businessName: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        websiteUrl: cleanWebsite,
        language: language === 'bn-en' ? 'bn-en' : 'bn',
        timezone: (timezone || 'Asia/Dhaka').trim().slice(0, 60),
        updatedAt: serverTimestamp(),
      });
      void syncPublicWidgetIfPresent(tenant, { businessName: cleanName });
      setEditingBusiness(false);
      showToast('ব্যবসার তথ্য ও অঞ্চল সেভ হয়েছে');
    } catch (error) {
      console.error('Business info save failed:', error);
      setErrorBanner(translateSettingsError(error, 'ব্যবসার তথ্য'));
    } finally {
      setSavingBusiness(false);
    }
  };

  const handleCancelBusinessEdit = () => {
    setBusinessName(tenant?.businessName ?? '');
    setPhone(tenant?.phone ?? '');
    setAddress(tenant?.address ?? '');
    setWebsiteUrl(tenant?.websiteUrl ?? '');
    setLanguage(tenant?.language === 'bn-en' ? 'bn-en' : 'bn');
    setTimezone(tenant?.timezone || 'Asia/Dhaka');
    setErrorBanner(null);
    setEditingBusiness(false);
  };

  const handleSaveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);

    if (!tenant?.tenantId) {
      setErrorBanner('অ্যাকাউন্টের তথ্য পাওয়া যায়নি।');
      return;
    }
    if (!isOwnerAccount) {
      setErrorBanner('শুধু ব্যবসার মালিক AI পরিচিতি পরিবর্তন করতে পারবেন।');
      return;
    }

    const cleanBotName = botName.trim().slice(0, 80);
    const cleanGreeting = greeting.trim().slice(0, 300);

    if (!cleanBotName) {
      setErrorBanner('AI সহকারীর একটি নাম দিন।');
      return;
    }

    setSavingAi(true);
    try {
      const cleanVoice: GeminiVoiceName = normalizeAiVoice(voice);
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        aiSettings: {
          botName: cleanBotName,
          greeting: cleanGreeting,
          voice: cleanVoice,
        },
        updatedAt: serverTimestamp(),
      });
      void syncPublicWidgetIfPresent(tenant, { botName: cleanBotName });
      showToast('AI পরিচিতি সেভ হয়েছে');
    } catch (error) {
      console.error('AI identity save failed:', error);
      setErrorBanner(translateSettingsError(error, 'AI পরিচিতি'));
    } finally {
      setSavingAi(false);
    }
  };

  const toggleHoliday = (day: WeekdayKey) => {
    setHolidays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day],
    );
  };

  const handleSaveHours = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);

    if (!tenant?.tenantId) {
      setErrorBanner('অ্যাকাউন্টের তথ্য পাওয়া যায়নি।');
      return;
    }
    if (!isOwnerAccount) {
      setErrorBanner('শুধু ব্যবসার মালিক অফিস সময় পরিবর্তন করতে পারবেন।');
      return;
    }

    if (!openTime || !closeTime) {
      setErrorBanner('অফিস খোলা ও বন্ধের সময় নির্বাচন করুন।');
      return;
    }

    setSavingHours(true);
    try {
      const validWeekdaySet = new Set<WeekdayKey>(BANGLA_WEEKDAYS.map((d) => d.key));
      const cleanHolidays = Array.from(
        new Set(holidays.filter((day): day is WeekdayKey => validWeekdaySet.has(day))),
      ).slice(0, 7);
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        officeHours: {
          openTime: openTime.trim().slice(0, 10),
          closeTime: closeTime.trim().slice(0, 10),
          holidays: cleanHolidays,
        },
        updatedAt: serverTimestamp(),
      });
      showToast('অফিস সময় সেভ হয়েছে');
    } catch (error) {
      console.error('Office hours save failed:', error);
      setErrorBanner(translateSettingsError(error, 'অফিস সময়'));
    } finally {
      setSavingHours(false);
    }
  };

  const handleSaveAlerts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant) return;
    if (!isOwnerAccount) {
      setErrorBanner('শুধু ব্যবসার মালিক অ্যালার্ট সেটিংস পরিবর্তন করতে পারবেন।');
      return;
    }
    setErrorBanner(null);
    setSavingAlerts(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        alertSettings: {
          enabled: alertsEnabled,
          missedCallSpikeEnabled: missedSpikeEnabled,
          missedCallThreshold: Math.max(1, Math.min(100, Number(missedThreshold) || 3)),
          lowBalanceEnabled: lowBalanceAlertEnabled,
          lowBalanceThreshold: Math.max(1, Math.min(10000, Number(lowBalanceThreshold) || 15)),
          allStaffOfflineEnabled,
          campaignFinishedEnabled,
          cooldownMinutes: Math.max(5, Math.min(1440, Number(cooldownMinutes) || 60)),
          whatsappNumber: alertWhatsapp.trim().slice(0, 30),
          notifyEmail: alertEmail.trim().slice(0, 254),
        },
        recordingConsentEnabled,
        updatedAt: serverTimestamp(),
      });
      showToast('অ্যালার্ট ও সুপারভাইজার নীতি সেভ হয়েছে');
    } catch (error) {
      console.error('Alert settings save failed:', error);
      setErrorBanner(translateSettingsError(error, 'অ্যালার্ট সেটিংস'));
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleSavePrivacy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant?.tenantId) return;
    if (!isOwnerAccount) {
      setErrorBanner('শুধু ব্যবসার মালিক কাস্টমার বই প্রাইভেসি সেটিংস পরিবর্তন করতে পারবেন।');
      return;
    }
    setErrorBanner(null);
    setSavingPrivacy(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        crmSettings: {
          useCallerNameInAiGreeting,
          anonymiseCallsOnCustomerDelete,
        },
        updatedAt: serverTimestamp(),
      });
      showToast('কাস্টমার বই ও প্রাইভেসি সেটিংস সেভ হয়েছে');
    } catch (error) {
      console.error('CRM privacy settings save failed:', error);
      setErrorBanner(translateSettingsError(error, 'কাস্টমার বই প্রাইভেসি সেটিংস'));
    } finally {
      setSavingPrivacy(false);
    }
  };

  const hasPasswordProvider = Boolean(
    user?.providerData?.some((p) => p.providerId === 'password'),
  );
  const deletePhraseValid =
    deleteConfirmInput.trim() === 'মুছে ফেলুন' ||
    deleteConfirmInput.trim().toUpperCase() === 'DELETE';

  const handleStartTotpSetup = async () => {
    if (!user) return;
    setTotpSetupError(null);
    setRevealedBackupCodes(null);
    const nextSecret = generateBase32Secret(20);
    setTotpDraftSecret(nextSecret);
    setTotpVerifyInput('');
    setTotpSetupActive(true);
    try {
      const otpUri = buildOtpAuthUri({
        issuer: siteName || 'Xona',
        accountEmail: user.email || tenant?.ownerEmail || 'user',
        secretBase32: nextSecret,
      });
      const dataUrl = await QRCode.toDataURL(otpUri, { width: 220, margin: 1 });
      setTotpQrDataUrl(dataUrl);
    } catch {
      setTotpQrDataUrl(null);
    }
  };

  const handleConfirmTotpSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !totpDraftSecret) return;
    setTotpSetupError(null);
    const ok = await verifyTotpCode(totpDraftSecret, totpVerifyInput, Date.now(), 1);
    if (!ok) {
      setTotpSetupError('Authenticator অ্যাপের ৬ সংখ্যার কোড মিলছে না — সময়ের সিঙ্ক দেখে আবার দিন।');
      return;
    }

    setTotpSetupBusy(true);
    try {
      const backupCodes = generateBackupCodes(6);
      const hashedBackupCodes = await Promise.all(backupCodes.map((c) => hashSecretCode(c)));

      await setDoc(doc(db, 'users', user.uid, 'private', 'totp'), {
        enabled: true,
        secret: totpDraftSecret,
        hashedBackupCodes,
        updatedAt: serverTimestamp(),
      });

      if (isOwnerAccount && tenant?.tenantId) {
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          securitySettings: {
            totpEnabled: true,
            sessionIdleMinutes: validateSessionIdleMinutes(sessionIdleMinutes),
          },
        }).catch(() => {});
      }

      markTotpVerifiedForSession(user.uid);
      setTotpSetupActive(false);
      setTotpDraftSecret('');
      setTotpQrDataUrl(null);
      setTotpVerifyInput('');
      setRevealedBackupCodes(backupCodes);
      showToast('২-ধাপের যাচাই (2FA) চালু হয়েছে');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/private/totp`);
      } catch {
        setTotpSetupError('2FA সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setTotpSetupBusy(false);
    }
  };

  const handleDisableTotp = async () => {
    if (!user) return;
    setTotpSetupBusy(true);
    setTotpSetupError(null);
    try {
      await setDoc(doc(db, 'users', user.uid, 'private', 'totp'), {
        enabled: false,
        secret: '',
        hashedBackupCodes: [],
        updatedAt: serverTimestamp(),
      });
      if (isOwnerAccount && tenant?.tenantId) {
        await updateDoc(doc(db, 'tenants', tenant.tenantId), {
          securitySettings: {
            totpEnabled: false,
            sessionIdleMinutes: validateSessionIdleMinutes(sessionIdleMinutes),
          },
        }).catch(() => {});
      }
      setRevealedBackupCodes(null);
      showToast('২-ধাপের যাচাই (2FA) বন্ধ করা হয়েছে');
    } catch {
      setErrorBanner('2FA বন্ধ করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setTotpSetupBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !user.email) return;
    setPasswordError(null);

    if (!currentPassword.trim()) {
      setPasswordError('আপনার বর্তমান পাসওয়ার্ড লিখুন।');
      return;
    }
    if (newPassword.length < 6) {
      setPasswordError('নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('নতুন পাসওয়ার্ড ও নিশ্চিতকরণ পাসওয়ার্ড মেলেনি।');
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError('নতুন পাসওয়ার্ড বর্তমান পাসওয়ার্ড থেকে ভিন্ন হতে হবে।');
      return;
    }

    setChangingPassword(true);
    try {
      const cred = EmailAuthProvider.credential(user.email, currentPassword);
      await reauthenticateWithCredential(user, cred);
      await updatePassword(user, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      showToast('পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে');
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setPasswordError('বর্তমান পাসওয়ার্ড সঠিক নয়।');
      } else if (code === 'auth/weak-password') {
        setPasswordError('আরও শক্তিশালী পাসওয়ার্ড ব্যবহার করুন (কমপক্ষে ৬ অক্ষর)।');
      } else if (code === 'auth/requires-recent-login') {
        setPasswordError('নিরাপত্তার জন্য একবার লগআউট করে পুনরায় লগইন করার পর চেষ্টা করুন।');
      } else if (code === 'auth/too-many-requests') {
        setPasswordError('অনেকবার ভুল চেষ্টা হয়েছে — কিছুক্ষণ পর আবার চেষ্টা করুন।');
      } else {
        setPasswordError('পাসওয়ার্ড পরিবর্তন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSaveSessionSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant?.tenantId || !isOwnerAccount) return;
    setErrorBanner(null);
    setSavingSecurity(true);
    const cleanMins = validateSessionIdleMinutes(sessionIdleMinutes);
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        securitySettings: {
          totpEnabled,
          sessionIdleMinutes: cleanMins,
        },
        updatedAt: serverTimestamp(),
      });
      setSessionIdleMinutes(cleanMins);
      showToast('সেশন ও নিরাপত্তা সেটিংস সেভ হয়েছে');
    } catch (error) {
      console.error('Session security save failed:', error);
      setErrorBanner(translateSettingsError(error, 'সেশন নিরাপত্তা'));
    } finally {
      setSavingSecurity(false);
    }
  };

  const handleSaveAbuseSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant?.tenantId || !isOwnerAccount) return;
    setErrorBanner(null);
    setSavingAbuse(true);

    const parsedPhones = blockedPhonesText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedOrigins = blockedOriginsText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const normalized = normalizeAbuseSettings({
      widgetRateLimitPerMinute,
      maxCallDurationMinutes,
      dailyMinuteCap,
      blockedPhones: parsedPhones,
      blockedOrigins: parsedOrigins,
    });

    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        abuseSettings: normalized,
        updatedAt: serverTimestamp(),
      });
      await syncPublicWidgetIfPresent({
        ...tenant,
        abuseSettings: normalized,
      });
      setWidgetRateLimitPerMinute(normalized.widgetRateLimitPerMinute);
      setMaxCallDurationMinutes(normalized.maxCallDurationMinutes);
      setDailyMinuteCap(normalized.dailyMinuteCap);
      setBlockedPhonesText(normalized.blockedPhones.join('\n'));
      setBlockedOriginsText(normalized.blockedOrigins.join('\n'));
      showToast('অপব্যবহার ও খরচ সুরক্ষা সেটিংস সেভ হয়েছে');
    } catch (error) {
      console.error('Abuse protection save failed:', error);
      setErrorBanner(translateSettingsError(error, 'খরচ সুরক্ষা সেটিংস'));
    } finally {
      setSavingAbuse(false);
    }
  };

  const handleExportSanitizedJson = async () => {
    if (!tenant?.tenantId || !isOwnerAccount || exportingJson) return;
    setErrorBanner(null);
    setExportingJson(true);
    try {
      const [knowledgeRes, callsRes, customersRes] = await Promise.allSettled([
        getDocs(
          query(
            collection(db, 'tenants', tenant.tenantId, 'knowledgeItems'),
            where('tenantId', '==', tenant.tenantId),
            limit(500),
          ),
        ),
        getDocs(query(collection(db, 'tenants', tenant.tenantId, 'calls'), limit(500))),
        getDocs(query(collection(db, 'tenants', tenant.tenantId, 'customers'), limit(500))),
      ]);

      const failedSections: { label: string; reason: unknown }[] = [];
      if (knowledgeRes.status === 'rejected') {
        failedSections.push({ label: 'জ্ঞানভাণ্ডার', reason: knowledgeRes.reason });
      }
      if (callsRes.status === 'rejected') {
        failedSections.push({ label: 'কল হিস্ট্রি', reason: callsRes.reason });
      }
      if (customersRes.status === 'rejected') {
        failedSections.push({ label: 'কাস্টমার বই', reason: customersRes.reason });
      }

      if (failedSections.length === 3) {
        throw failedSections[0].reason;
      }

      const exportBundle = sanitizeForExport({
        exportedAt: new Date().toISOString(),
        tenantId: tenant.tenantId,
        businessProfile: {
          ...tenant,
        },
        knowledge:
          knowledgeRes.status === 'fulfilled'
            ? knowledgeRes.value.docs.map((d) => ({ id: d.id, ...d.data() }))
            : [],
        recentCalls:
          callsRes.status === 'fulfilled'
            ? callsRes.value.docs.map((d) => ({ id: d.id, ...d.data() }))
            : [],
        customers:
          customersRes.status === 'fulfilled'
            ? customersRes.value.docs.map((d) => ({ id: d.id, ...d.data() }))
            : [],
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      triggerJsonDownload(`xona-backup-${tenant.tenantId}-${dateTag}.json`, exportBundle);
      if (failedSections.length > 0) {
        setErrorBanner(
          `আংশিক ব্যাকআপ ডাউনলোড হয়েছে — ${failedSections.map((f) => f.label).join(', ')} পড়া যায়নি (${translateSettingsError(failedSections[0].reason, failedSections[0].label)})`,
        );
      } else {
        showToast('নিরাপদ JSON ব্যাকআপ ডাউনলোড শুরু হয়েছে');
      }
    } catch (error) {
      console.error('JSON backup export failed:', error);
      setErrorBanner(translateSettingsError(error, 'JSON ব্যাকআপ এক্সপোর্ট'));
    } finally {
      setExportingJson(false);
    }
  };

  const handleConfirmDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !tenant?.tenantId || !isOwnerAccount || deletingAccount) return;
    setDeleteError(null);

    if (!deletePhraseValid) {
      setDeleteError('নিশ্চিত করতে "মুছে ফেলুন" বা "DELETE" লিখুন');
      return;
    }
    if (hasPasswordProvider && !deletePassword.trim()) {
      setDeleteError('নিরাপত্তার জন্য আপনার বর্তমান পাসওয়ার্ড দিন');
      return;
    }

    setDeletingAccount(true);
    try {
      await deleteAccountAndAllCrmData(
        db,
        user,
        tenant.tenantId,
        hasPasswordProvider ? deletePassword : undefined,
      );
      setDeleteModalOpen(false);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setDeleteError('পাসওয়ার্ড সঠিক নয় — আবার চেষ্টা করুন');
      } else if (code === 'auth/requires-recent-login') {
        setDeleteError(
          'নিরাপত্তার জন্য অনুগ্রহ করে একবার লগআউট করে পুনরায় লগইন করার পর অ্যাকাউন্ট মুছুন',
        );
      } else {
        setDeleteError('অ্যাকাউন্ট মুছতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
      }
    } finally {
      setDeletingAccount(false);
    }
  };

  const sections: {
    id: SettingsSectionId;
    title: string;
    subtitle: string;
    icon: typeof Building2;
  }[] = [
    {
      id: 'business',
      title: 'ব্যবসার তথ্য',
      subtitle: 'নাম, ফোন, ঠিকানা ও ওয়েবসাইট',
      icon: Building2,
    },
    {
      id: 'ai',
      title: 'AI পরিচিতি',
      subtitle: 'বটের নাম, অভিবাদন ও কণ্ঠ',
      icon: Bot,
    },
    {
      id: 'hours',
      title: 'অফিস সময়',
      subtitle: 'কর্মঘণ্টা ও সাপ্তাহিক ছুটি',
      icon: Clock,
    },
    {
      id: 'alerts',
      title: 'অ্যালার্ট ও মনিটর',
      subtitle: 'নোটিফিকেশন, কুলডাউন ও সম্মতি নীতি',
      icon: Bell,
    },
    {
      id: 'security',
      title: 'অ্যাকাউন্ট নিরাপত্তা',
      subtitle: '2FA যাচাই ও সেশন টাইমআউট',
      icon: KeyRound,
    },
    {
      id: 'abuse',
      title: 'অপব্যবহার ও খরচ সুরক্ষা',
      subtitle: 'দৈনিক সীমা, কল দৈর্ঘ্য ও ব্লকলিস্ট',
      icon: ShieldAlert,
    },
    {
      id: 'privacy',
      title: 'কাস্টমার বই, ব্যাকআপ ও প্রাইভেসি',
      subtitle: 'AI নামে ডাকা, JSON এক্সপোর্ট ও অ্যাকাউন্ট',
      icon: ShieldCheck,
    },
  ];

  return (
    <div className="relative">
      {/* Page Header */}
      <div className="mb-7">
        <p className="text-xs sm:text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
          ওয়ার্কস্পেস কনফিগারেশন
        </p>
        <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          সেটিংস
        </h1>
      </div>

      {/* Mobile horizontal URL-synced section tabs */}
      <div className="lg:hidden mb-6 flex items-center gap-2 overflow-x-auto pb-1.5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
        {sections.map((sec) => {
          const Icon = sec.icon;
          const isCurrent = activeSection === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => selectSection(sec.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                isCurrent
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] text-[#FAF6F0] dark:border-[#E9A426] dark:bg-[#E9A426] dark:text-[#06231E]'
                  : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>{sec.title}</span>
            </button>
          );
        })}
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="mb-6 rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] flex items-center justify-between gap-3"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="বার্তা বন্ধ করুন"
            className="shrink-0 cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* Editorial 2-Column Layout: Sticky Section Index Left (4 cols) + Stacked Settings Right (8 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        {/* Desktop Sticky Left Editorial Section List */}
        <aside className="hidden lg:block lg:col-span-4 xl:col-span-3 sticky top-24 space-y-5">
          <nav className="space-y-1.5" aria-label="সেটিংস বিভাগ">
            {sections.map((sec) => {
              const Icon = sec.icon;
              const isCurrent = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => selectSection(sec.id)}
                  className={`w-full flex items-start gap-3.5 rounded-2xl px-4 py-3.5 text-left transition-all cursor-pointer border ${
                    isCurrent
                      ? 'border-[#E9A426]/55 bg-[#E9A426]/10 dark:bg-[#0A2E27]/90 text-[#06231E] dark:text-[#FAF6F0]'
                      : 'border-transparent hover:bg-[#0E6B5C]/[0.06] dark:hover:bg-[#FAF6F0]/[0.04] text-[#355952] dark:text-[#B9CFC9]'
                  }`}
                >
                  <Icon
                    className={`h-5 w-5 shrink-0 mt-0.5 ${
                      isCurrent ? 'text-[#0E6B5C] dark:text-[#E9A426]' : 'opacity-70'
                    }`}
                    strokeWidth={1.8}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{sec.title}</p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]/80 mt-0.5">
                      {sec.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Quiet Account Summary Metadata */}
          <div className="pt-5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 px-2 space-y-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">অ্যাকাউন্ট সারসংক্ষেপ</p>
            <div className="flex items-center justify-between gap-2">
              <span>ইমেইল</span>
              <span className="truncate max-w-[170px] text-[#06231E] dark:text-[#FAF6F0]">
                {tenant?.ownerEmail ?? '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>প্ল্যান</span>
              <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                {tenant ? getPlanLabel(tenant.plan) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>অবস্থা</span>
              <span className="font-semibold text-[#2FBF71]">
                {tenant ? getStatusLabel(tenant.status) : '—'}
              </span>
            </div>
          </div>
        </aside>

        {/* Right Column: Active Settings Sub-Tab Panel (no giant vertical scroll wall) */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-7">
          {/* SECTION 1: ব্যবসার তথ্য (Locked view with "এডিট" button) */}
          {activeSection === 'business' && (
          <section
            id="settings-section-business"
            className="xona-glass p-6 sm:p-8 scroll-mt-24"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <div>
                <div className="flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] text-xs font-semibold">
                  <Building2 className="h-4 w-4" strokeWidth={1.8} />
                  <span>০১ · ব্যবসার পরিচিতি</span>
                </div>
                <h2 className="mt-1.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ব্যবসার তথ্য
                </h2>
              </div>

              {!editingBusiness ? (
                <button
                  type="button"
                  onClick={() => setEditingBusiness(true)}
                  className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>এডিট</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  এডিট মোড চালু
                </span>
              )}
            </div>

            {!editingBusiness ? (
              /* Locked Read-Only View showing real saved values */
              <div className="mt-5 space-y-1">
                <dl className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8 text-sm">
                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <Building2 className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ব্যবসার নাম</span>
                    </dt>
                    <dd className="font-semibold text-[#06231E] dark:text-[#FAF6F0] sm:text-right">
                      {tenant?.businessName || 'দেওয়া হয়নি'}
                    </dd>
                  </div>

                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <Phone className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ফোন নাম্বার</span>
                    </dt>
                    <dd className="font-medium text-[#06231E] dark:text-[#FAF6F0] sm:text-right tabular-nums">
                      {tenant?.phone ? tenant.phone : <span className="text-[#4C7169]/70 dark:text-[#B9CFC9]/55">যোগ করা হয়নি</span>}
                    </dd>
                  </div>

                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <MapPin className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ঠিকানা</span>
                    </dt>
                    <dd className="font-medium text-[#06231E] dark:text-[#FAF6F0] sm:text-right max-w-md">
                      {tenant?.address ? tenant.address : <span className="text-[#4C7169]/70 dark:text-[#B9CFC9]/55">যোগ করা হয়নি</span>}
                    </dd>
                  </div>

                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <Globe className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ওয়েবসাইট URL</span>
                    </dt>
                    <dd className="font-medium text-[#0E6B5C] dark:text-[#E9A426] sm:text-right break-all">
                      {tenant?.websiteUrl ? tenant.websiteUrl : <span className="text-[#4C7169]/70 dark:text-[#B9CFC9]/55">যোগ করা হয়নি</span>}
                    </dd>
                  </div>

                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <Globe className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ভাষা ও টাইমজোন</span>
                    </dt>
                    <dd className="font-medium text-[#06231E] dark:text-[#FAF6F0] sm:text-right">
                      {tenant?.language === 'bn-en' ? 'বাংলা + ইংরেজি' : 'সম্পূর্ণ বাংলা'} ·{' '}
                      <span className="font-mono text-xs">{tenant?.timezone || 'Asia/Dhaka'}</span>
                    </dd>
                  </div>
                </dl>

                <p className="pt-3 flex items-center gap-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
                  <span>তথ্য সুরক্ষিত অবস্থায় আছে — পরিবর্তন করতে উপরের “এডিট” বাটনে চাপুন।</span>
                </p>
              </div>
            ) : (
              /* Unlocked Edit Form */
              <form onSubmit={handleSaveBusiness} className="mt-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="settings-business-name"
                      className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      ব্যবসার নাম
                    </label>
                    <input
                      id="settings-business-name"
                      type="text"
                      required
                      maxLength={120}
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      className="xona-input"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-business-phone"
                      className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      ফোন নম্বর
                    </label>
                    <input
                      id="settings-business-phone"
                      type="tel"
                      maxLength={30}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="যেমন: 017XXXXXXXX"
                      className="xona-input xona-digits placeholder:italic"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="settings-business-address"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    ঠিকানা
                  </label>
                  <input
                    id="settings-business-address"
                    type="text"
                    maxLength={250}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="যেমন: বাড়ি ১২, রোড ৫, বনানী, ঢাকা"
                    className="xona-input placeholder:italic"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-business-website"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    ওয়েবসাইট URL
                  </label>
                  <input
                    id="settings-business-website"
                    type="text"
                    maxLength={200}
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    placeholder="যেমন: https://yourshop.com.bd"
                    className="xona-input placeholder:italic"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="settings-language"
                      className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      প্যানেল ও কল রিপোর্ট ভাষা
                    </label>
                    <select
                      id="settings-language"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value === 'bn-en' ? 'bn-en' : 'bn')}
                      className="xona-input text-sm"
                    >
                      <option value="bn">সম্পূর্ণ বাংলা</option>
                      <option value="bn-en">বাংলা + ইংরেজি (মিশ্র)</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="settings-timezone"
                      className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      টাইমজোন (অফিস সময় ও শিডিউলের জন্য)
                    </label>
                    <select
                      id="settings-timezone"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="xona-input text-sm"
                    >
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <option key={tz.value} value={tz.value}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={savingBusiness}
                    className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                  >
                    {savingBusiness ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        <span>সেভ হচ্ছে...</span>
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4" strokeWidth={2} />
                        <span>সেভ করুন</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={savingBusiness}
                    onClick={handleCancelBusinessEdit}
                    className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
                  >
                    বাতিল
                  </button>
                </div>
              </form>
            )}
          </section>
          )}

          {/* SECTION 2: AI পরিচিতি */}
          {activeSection === 'ai' && (
          <section
            id="settings-section-ai"
            className="xona-glass p-6 sm:p-8 scroll-mt-24"
          >
            <div className="pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <div className="flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] text-xs font-semibold">
                <Bot className="h-4 w-4" strokeWidth={1.8} />
                <span>০২ · ভয়েস ও ব্যক্তিত্ব</span>
              </div>
              <h2 className="mt-1.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                AI পরিচিতি
              </h2>
              <p className="mt-1 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                কাস্টমার কল ধরার পর AI কীভাবে নিজেকে পরিচয় দেবে এবং কোন কণ্ঠে কথা বলবে তা ঠিক করুন।
              </p>
            </div>

            <form onSubmit={handleSaveAi} className="mt-6 space-y-5">
              <div>
                <label
                  htmlFor="settings-bot-name"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  বটের নাম
                </label>
                <input
                  id="settings-bot-name"
                  type="text"
                  required
                  maxLength={80}
                  value={botName}
                  onChange={(e) => setBotName(e.target.value)}
                  placeholder={defaultBotName}
                  className="xona-input placeholder:italic"
                />
              </div>

              <div>
                <label
                  htmlFor="settings-greeting"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  প্রথম অভ্যর্থনা বার্তা
                </label>
                <textarea
                  id="settings-greeting"
                  rows={3}
                  maxLength={300}
                  value={greeting}
                  onChange={(e) => setGreeting(e.target.value)}
                  placeholder="যেমন: আসসালামু আলাইকুম! আমি আপনার ব্যবসার AI সহকারী..."
                  className="xona-input resize-none placeholder:italic"
                />
                <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
                  কল রিসিভ করার সাথে সাথে AI প্রথমেই এই বাক্যটি বলবে।
                </p>
              </div>

              {/* Voice Choice: 8 Selectable Cards (4 Female + 4 Male) */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-[#274640] dark:text-[#FAF6F0]">
                    কণ্ঠ নির্বাচন
                  </span>
                  {(() => {
                    const activeOpt =
                      GEMINI_VOICE_OPTIONS.find((opt) => opt.value === voice) ??
                      GEMINI_VOICE_OPTIONS[0];
                    return (
                      <span className="text-xs font-medium text-[#0E6B5C] dark:text-[#E9A426]">
                        নির্বাচিত: {activeOpt.labelBn}{' '}
                        <span className="font-mono text-[11px] opacity-80">
                          ({activeOpt.value})
                        </span>
                      </span>
                    );
                  })()}
                </div>

                {/* Female Voices (4 cards) */}
                <div>
                  <p className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] mb-2">
                    নারী কণ্ঠ
                  </p>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {FEMALE_VOICE_OPTIONS.map((option) => {
                      const selected = voice === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setVoice(option.value)}
                          aria-pressed={selected}
                          className={`relative rounded-2xl p-3.5 text-left border transition-all cursor-pointer ${
                            selected
                              ? 'border-[#E9A426] ring-1 ring-[#E9A426]/45 bg-[#E9A426]/12 dark:bg-[#E9A426]/15 shadow-[0_10px_26px_-14px_rgba(233,164,38,0.55)]'
                              : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 hover:border-[#0E6B5C]/45 dark:hover:border-[#FAF6F0]/30 bg-white/50 dark:bg-[#06231E]/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div
                              className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
                                selected
                                  ? 'bg-[#E9A426] text-[#06231E]'
                                  : 'bg-[#0E6B5C]/10 text-[#0E6B5C] dark:bg-[#FAF6F0]/10 dark:text-[#FAF6F0]'
                              }`}
                            >
                              <Mic className="h-3.5 w-3.5" strokeWidth={2} />
                            </div>
                            {selected ? (
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#E9A426] text-[#06231E]">
                                <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
                              </span>
                            ) : option.isDefault ? (
                              <span className="text-[10px] font-semibold text-[#0E6B5C] dark:text-[#7CE8AB]">
                                ডিফল্ট
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-3 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug">
                            {option.labelBn}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80">
                            {option.value}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Male Voices (4 cards) */}
                <div>
                  <p className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] mb-2">
                    পুরুষ কণ্ঠ
                  </p>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {MALE_VOICE_OPTIONS.map((option) => {
                      const selected = voice === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setVoice(option.value)}
                          aria-pressed={selected}
                          className={`relative rounded-2xl p-3.5 text-left border transition-all cursor-pointer ${
                            selected
                              ? 'border-[#E9A426] ring-1 ring-[#E9A426]/45 bg-[#E9A426]/12 dark:bg-[#E9A426]/15 shadow-[0_10px_26px_-14px_rgba(233,164,38,0.55)]'
                              : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 hover:border-[#0E6B5C]/45 dark:hover:border-[#FAF6F0]/30 bg-white/50 dark:bg-[#06231E]/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div
                              className={`flex h-8 w-8 items-center justify-center rounded-xl transition-colors ${
                                selected
                                  ? 'bg-[#E9A426] text-[#06231E]'
                                  : 'bg-[#0E6B5C]/10 text-[#0E6B5C] dark:bg-[#FAF6F0]/10 dark:text-[#FAF6F0]'
                              }`}
                            >
                              <UserRound className="h-3.5 w-3.5" strokeWidth={2} />
                            </div>
                            {selected && (
                              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#E9A426] text-[#06231E]">
                                <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
                              </span>
                            )}
                          </div>
                          <p className="mt-3 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug">
                            {option.labelBn}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80">
                            {option.value}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
                  কণ্ঠ সেভ করার পর লাইভ কল ট্যাবে টেস্ট কল করে নতুন কণ্ঠ সরাসরি শুনতে পারবেন।
                </p>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingAi}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                >
                  {savingAi ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>AI পরিচিতি সেভ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>
          )}

          {/* SECTION 3: অফিস সময় */}
          {activeSection === 'hours' && (
          <section
            id="settings-section-hours"
            className="xona-glass p-6 sm:p-8 scroll-mt-24"
          >
            <div className="pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <div className="flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] text-xs font-semibold">
                <Clock className="h-4 w-4" strokeWidth={1.8} />
                <span>০৩ · কর্মঘণ্টা ও ছুটি</span>
              </div>
              <h2 className="mt-1.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                অফিস সময়
              </h2>
              <p className="mt-1 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                অফিস সময়ের বাইরে এবং সাপ্তাহিক ছুটির দিনে স্বয়ংক্রিয়ভাবে শুধু AI কল সামলাবে।
              </p>
            </div>

            <form onSubmit={handleSaveHours} className="mt-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="settings-open-time"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    খোলার সময়
                  </label>
                  <input
                    id="settings-open-time"
                    type="time"
                    required
                    value={openTime}
                    onChange={(e) => setOpenTime(e.target.value)}
                    className="xona-input tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-close-time"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    বন্ধের সময়
                  </label>
                  <input
                    id="settings-close-time"
                    type="time"
                    required
                    value={closeTime}
                    onChange={(e) => setCloseTime(e.target.value)}
                    className="xona-input tabular-nums"
                  />
                </div>
              </div>

              <div>
                <span className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2.5">
                  সাপ্তাহিক ছুটি
                </span>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                  {BANGLA_WEEKDAYS.map((day) => {
                    const isHoliday = holidays.includes(day.key);
                    return (
                      <button
                        key={day.key}
                        type="button"
                        onClick={() => toggleHoliday(day.key)}
                        aria-pressed={isHoliday}
                        className={`rounded-xl py-2.5 px-2 text-xs sm:text-sm font-semibold border transition-all cursor-pointer ${
                          isHoliday
                            ? 'border-[#E9A426] bg-[#E9A426] text-[#06231E] shadow-[0_6px_16px_-6px_rgba(233,164,38,0.65)]'
                            : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/45 dark:hover:border-[#FAF6F0]/35'
                        }`}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
                  নির্বাচিত ছুটির দিনগুলো: {holidays.length === 0
                    ? 'কোনো ছুটি নেই (সপ্তাহে ৭ দিন খোলা)'
                    : BANGLA_WEEKDAYS.filter((d) => holidays.includes(d.key))
                        .map((d) => d.full)
                        .join(', ')}
                </p>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingHours}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                >
                  {savingHours ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>অফিস সময় সেভ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>
          )}

          {/* SECTION 4: অ্যালার্ট ও সুপারভাইজার নীতি */}
          {activeSection === 'alerts' && (
          <section
            id="settings-section-alerts"
            className="xona-glass p-5 sm:p-7 space-y-6 scroll-mt-24"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 pb-5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  ০৪ · অ্যালার্ট ও সুপারভাইজার নীতি
                </p>
                <h2 className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  মালিকের অ্যালার্ট ও শ্রবণ সম্মতি
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  জরুরি ঘটনায় প্যানেল নোটিফিকেশন চালু রাখুন — কুলডাউন থাকায় কখনোই স্প্যাম হবে না।
                </p>
              </div>
              <div className="inline-flex items-center gap-2.5">
                <span className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  অ্যালার্ট চালু
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={alertsEnabled}
                  aria-label="অ্যালার্ট চালু"
                  onClick={() => setAlertsEnabled((prev) => !prev)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    alertsEnabled
                      ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                      : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      alertsEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveAlerts} className="space-y-5">
              {/* Alert Rules */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    <span>মিসড-কল স্পাইক অ্যালার্ট</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={missedSpikeEnabled}
                      aria-label="মিসড-কল স্পাইক অ্যালার্ট"
                      onClick={() => setMissedSpikeEnabled((prev) => !prev)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        missedSpikeEnabled
                          ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                          : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                          missedSpikeEnabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    <span>১ ঘণ্টায় কমপক্ষে</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={missedThreshold}
                      onChange={(e) => setMissedThreshold(Number(e.target.value))}
                      className="xona-input py-1.5 px-2.5 w-20 text-xs tabular-nums xona-digits"
                    />
                    <span>টি মিসড কল</span>
                  </div>
                </div>

                <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                    <span>লো ব্যালান্স অ্যালার্ট</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={lowBalanceAlertEnabled}
                      aria-label="লো ব্যালান্স অ্যালার্ট"
                      onClick={() => setLowBalanceAlertEnabled((prev) => !prev)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                        lowBalanceAlertEnabled
                          ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                          : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                          lowBalanceAlertEnabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                    <span>ব্যালান্স</span>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={lowBalanceThreshold}
                      onChange={(e) => setLowBalanceThreshold(Number(e.target.value))}
                      className="xona-input py-1.5 px-2.5 w-20 text-xs tabular-nums xona-digits"
                    />
                    <span>মিনিট বা কম হলে</span>
                  </div>
                </div>

                <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 flex items-center justify-between gap-2 text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  <span>অফিস সময়ে কোনো স্টাফ উপলব্ধ নেই</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={allStaffOfflineEnabled}
                    aria-label="অফিস সময়ে কোনো স্টাফ উপলব্ধ নেই"
                    onClick={() => setAllStaffOfflineEnabled((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      allStaffOfflineEnabled
                        ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                        : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        allStaffOfflineEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 flex items-center justify-between gap-2 text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  <span>ক্যাম্পেইন শেষ হলে অ্যালার্ট</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={campaignFinishedEnabled}
                    aria-label="ক্যাম্পেইন শেষ হলে অ্যালার্ট"
                    onClick={() => setCampaignFinishedEnabled((prev) => !prev)}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      campaignFinishedEnabled
                        ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                        : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        campaignFinishedEnabled ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Cooldown + Optional WhatsApp & Email */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="settings-alert-cooldown"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    নো-স্প্যাম কুলডাউন (মিনিট)
                  </label>
                  <input
                    id="settings-alert-cooldown"
                    type="number"
                    min={5}
                    max={1440}
                    value={cooldownMinutes}
                    onChange={(e) => setCooldownMinutes(Number(e.target.value))}
                    className="xona-input tabular-nums xona-digits"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-alert-wa"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    WhatsApp নম্বর (ঐচ্ছিক)
                  </label>
                  <input
                    id="settings-alert-wa"
                    type="tel"
                    maxLength={30}
                    value={alertWhatsapp}
                    onChange={(e) => setAlertWhatsapp(e.target.value)}
                    placeholder="যেমন: 017XXXXXXXX"
                    className="xona-input tabular-nums xona-digits placeholder:italic"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-alert-email"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    ইমেইল (ঐচ্ছিক)
                  </label>
                  <input
                    id="settings-alert-email"
                    type="email"
                    maxLength={254}
                    value={alertEmail}
                    onChange={(e) => setAlertEmail(e.target.value)}
                    placeholder="যেমন: owner@yourshop.com.bd"
                    className="xona-input placeholder:italic"
                  />
                </div>
              </div>

              {/* Supervisor Recording/Monitoring Consent Gate */}
              <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 p-4 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      সুপারভাইজার নীরব শ্রবণ ও কল রেকর্ডিং সম্মতি নীতি
                    </p>
                    <p className="mt-0.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                      কাস্টমারদের কল মনিটরিং সম্পর্কে অবহিত করা থাকলে এটি চালু করুন। চালু থাকলে সুপারভাইজার লাইভ কল ট্যাব থেকে নীরবে মনিটর করতে পারবেন এবং প্রতিটি অ্যাকশন কল হিস্ট্রিতে লগ থাকবে।
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={recordingConsentEnabled}
                  aria-label="সুপারভাইজার নীরব শ্রবণ সম্মতি নীতি"
                  onClick={() => setRecordingConsentEnabled((prev) => !prev)}
                  className={`relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    recordingConsentEnabled
                      ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                      : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      recordingConsentEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingAlerts}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                >
                  {savingAlerts ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>অ্যালার্ট ও নীতি সেভ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>
          )}

          {/* SECTION 5: অ্যাকাউন্ট নিরাপত্তা (TOTP 2FA, Password Change & Session Timeout) */}
          {activeSection === 'security' && (
          <section
            id="settings-section-security"
            className="xona-glass p-5 sm:p-7 space-y-6 scroll-mt-24"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 pb-5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div>
                <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  <KeyRound className="h-4 w-4" strokeWidth={1.8} />
                  <span>০৫ · অ্যাকাউন্ট নিরাপত্তা</span>
                </p>
                <h2 className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  দুই-ধাপের যাচাই (2FA) ও সেশন সীমা
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  Authenticator অ্যাপ (Google Authenticator / Authy) দিয়ে আপনার অ্যাকাউন্ট সুরক্ষিত করুন।
                </p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  totpEnabled
                    ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                    : 'bg-[#0E6B5C]/10 text-[#355952] dark:bg-[#FAF6F0]/10 dark:text-[#B9CFC9]'
                }`}
              >
                {totpEnabled ? '2FA চালু আছে' : '2FA বন্ধ আছে'}
              </span>
            </div>

            <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <QrCode className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      Authenticator অ্যাপ যাচাই (TOTP)
                    </p>
                    <p className="mt-0.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      চালু করলে প্রতিবার নতুন ব্রাউজার সেশনে লগইনের পর ৬ সংখ্যার কোড অথবা ব্যাকআপ কোড লাগবে।
                    </p>
                  </div>
                </div>

                {!totpEnabled && !totpSetupActive && (
                  <button
                    type="button"
                    onClick={() => void handleStartTotpSetup()}
                    className="xona-btn-primary px-4 py-2 text-xs font-bold cursor-pointer"
                  >
                    <KeyRound className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>2FA চালু করুন</span>
                  </button>
                )}

                {totpEnabled && (
                  <button
                    type="button"
                    disabled={totpSetupBusy}
                    onClick={() => void handleDisableTotp()}
                    className="rounded-full border border-[#E4572E]/45 px-4 py-2 text-xs font-bold text-[#B53714] dark:text-[#FFB09A] hover:bg-[#E4572E]/10 disabled:opacity-50 cursor-pointer"
                  >
                    2FA বন্ধ করুন
                  </button>
                )}
              </div>

              {totpSetupActive && (
                <form
                  onSubmit={(e) => void handleConfirmTotpSetup(e)}
                  className="pt-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/12 grid grid-cols-1 sm:grid-cols-12 gap-5 items-center"
                >
                  <div className="sm:col-span-5 flex flex-col items-center gap-2 rounded-2xl bg-white p-4 border border-[#0E6B5C]/15">
                    {totpQrDataUrl ? (
                      <img
                        src={totpQrDataUrl}
                        alt="2FA QR Code"
                        className="h-44 w-44 object-contain"
                      />
                    ) : (
                      <div className="h-44 w-44 flex items-center justify-center text-xs text-[#355952]">
                        QR তৈরি হচ্ছে...
                      </div>
                    )}
                    <p className="text-[11px] font-mono text-[#06231E] break-all text-center select-all">
                      {totpDraftSecret}
                    </p>
                  </div>

                  <div className="sm:col-span-7 space-y-3">
                    <p className="text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                      ১. Authenticator অ্যাপ দিয়ে QR কোড স্ক্যান করুন অথবা নিচের কীটি ম্যানুয়ালি যোগ করুন।
                      <br />
                      ২. অ্যাপে দেখানো ৬ সংখ্যার কোড নিচে লিখে যাচাই করুন।
                    </p>
                    <div>
                      <label
                        htmlFor="tenant-totp-verify-code"
                        className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
                      >
                        ৬ সংখ্যার যাচাই কোড
                      </label>
                      <input
                        id="tenant-totp-verify-code"
                        type="text"
                        inputMode="numeric"
                        maxLength={8}
                        required
                        value={totpVerifyInput}
                        onChange={(e) => setTotpVerifyInput(e.target.value)}
                        placeholder="যেমন: 123456"
                        className="xona-input font-mono text-base tracking-widest xona-digits placeholder:italic"
                      />
                    </div>

                    {totpSetupError && (
                      <p role="alert" className="text-xs font-semibold text-[#E4572E]">
                        {totpSetupError}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="submit"
                        disabled={totpSetupBusy}
                        className="xona-btn-primary px-5 py-2 text-xs font-bold cursor-pointer"
                      >
                        {totpSetupBusy ? 'সংরক্ষণ হচ্ছে...' : 'কোড যাচাই ও চালু করুন'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTotpSetupActive(false);
                          setTotpDraftSecret('');
                          setTotpQrDataUrl(null);
                        }}
                        className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                      >
                        বাতিল
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {revealedBackupCodes && revealedBackupCodes.length > 0 && (
                <div className="rounded-2xl border border-[#E9A426]/50 bg-[#E9A426]/10 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      জরুরি ব্যাকআপ কোড (একবারই দেখানো হচ্ছে — নিরাপদ স্থানে লিখে রাখুন)
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(revealedBackupCodes.join('\n'));
                        showToast('ব্যাকআপ কোড কপি হয়েছে');
                      }}
                      className="inline-flex items-center gap-1 rounded-full border border-[#0E6B5C]/25 px-3 py-1 text-[11px] font-semibold cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      <span>সব কপি করুন</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {revealedBackupCodes.map((bCode) => (
                      <code
                        key={bCode}
                        className="rounded-lg bg-white/80 dark:bg-[#06231E] px-2.5 py-1.5 text-center font-mono text-xs font-bold text-[#06231E] dark:text-[#E9A426]"
                      >
                        {bCode}
                      </code>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {isOwnerAccount && (
              <form onSubmit={(e) => void handleSaveSessionSecurity(e)} className="space-y-4">
                <div>
                  <label
                    htmlFor="settings-session-idle-minutes"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    নিষ্ক্রিয় থাকলে স্বয়ংক্রিয় লগআউট সময় (মিনিট)
                  </label>
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      id="settings-session-idle-minutes"
                      type="number"
                      min={5}
                      max={1440}
                      value={sessionIdleMinutes}
                      onChange={(e) => setSessionIdleMinutes(Number(e.target.value))}
                      className="xona-input w-36 tabular-nums xona-digits"
                    />
                    <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      সর্বনিম্ন {toBanglaNumber(5)} থেকে সর্বোচ্চ {toBanglaNumber(1440)} মিনিট (২৪ ঘণ্টা)
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingSecurity}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer disabled:opacity-55"
                >
                  {savingSecurity ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>সেশন সীমা সেভ করুন</span>
                    </>
                  )}
                </button>
              </form>
            )}
            {hasPasswordProvider && (
              <form
                onSubmit={(e) => void handleChangePassword(e)}
                className="pt-5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 space-y-4"
              >
                <div>
                  <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    পাসওয়ার্ড পরিবর্তন
                  </h3>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                    বর্তমান পাসওয়ার্ড যাচাই করে নতুন পাসওয়ার্ড সেট করুন।
                  </p>
                </div>

                {passwordError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs font-semibold text-[#B53714] dark:text-[#FFB09A]"
                  >
                    {passwordError}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div>
                    <label
                      htmlFor="settings-cur-password"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
                    >
                      বর্তমান পাসওয়ার্ড
                    </label>
                    <input
                      id="settings-cur-password"
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="বর্তমান পাসওয়ার্ড লিখুন"
                      className="xona-input text-sm placeholder:italic"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="settings-new-password"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
                    >
                      নতুন পাসওয়ার্ড
                    </label>
                    <input
                      id="settings-new-password"
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="কমপক্ষে ৬ অক্ষর"
                      className="xona-input text-sm placeholder:italic"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="settings-confirm-password"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
                    >
                      নতুন পাসওয়ার্ড নিশ্চিত করুন
                    </label>
                    <input
                      id="settings-confirm-password"
                      type="password"
                      autoComplete="new-password"
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      placeholder="পুনরায় লিখুন"
                      className="xona-input text-sm placeholder:italic"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={changingPassword}
                  className="xona-btn-secondary px-5 py-2 text-xs sm:text-sm cursor-pointer disabled:opacity-55"
                >
                  {changingPassword ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>আপডেট হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-4 w-4" strokeWidth={2} />
                      <span>পাসওয়ার্ড পরিবর্তন করুন</span>
                    </>
                  )}
                </button>
              </form>
            )}
          </section>
          )}

          {/* SECTION 6: অপব্যবহার ও খরচ সুরক্ষা (Abuse & Cost Protection) */}
          {activeSection === 'abuse' && (
          <section
            id="settings-section-abuse"
            className="xona-glass p-5 sm:p-7 space-y-6 scroll-mt-24"
          >
            <div className="pb-5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                <ShieldAlert className="h-4 w-4" strokeWidth={1.8} />
                <span>০৬ · অপব্যবহার ও খরচ সুরক্ষা</span>
              </p>
              <h2 className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                দৈনিক সীমা, কল দৈর্ঘ্য ও ব্লকলিস্ট
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                অনাকাঙ্ক্ষিত কল বা অতিরিক্ত মিনিট খরচ ঠেকাতে উইজেট রেট লিমিট, সর্বোচ্চ কল সময় ও দৈনিক ক্যাপ নির্ধারণ করুন।
              </p>
            </div>

            <div className="rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/10 px-4 py-3 text-xs text-[#6E4906] dark:text-[#F6CB73] leading-relaxed">
              এই সীমা ও ব্লকলিস্ট ব্রাউজার উইজেট, ক্যাম্পেইন ও প্যানেল ডায়ালারে সঙ্গে সঙ্গে কার্যকর হয়। পূর্ণ নেটওয়ার্ক-লেভেল সুরক্ষার জন্য সার্ভার-পর্যায়েও অনুরূপ যাচাই সক্রিয় থাকে।
            </div>

            <form onSubmit={(e) => void handleSaveAbuseSettings(e)} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label
                    htmlFor="abuse-widget-rate"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    উইজেট কল লিমিট (প্রতি মিনিটে)
                  </label>
                  <input
                    id="abuse-widget-rate"
                    type="number"
                    min={1}
                    max={60}
                    disabled={!isOwnerAccount}
                    value={widgetRateLimitPerMinute}
                    onChange={(e) => setWidgetRateLimitPerMinute(Number(e.target.value))}
                    className="xona-input tabular-nums xona-digits disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="abuse-max-duration"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    প্রতি কলের সর্বোচ্চ সময় (মিনিট)
                  </label>
                  <input
                    id="abuse-max-duration"
                    type="number"
                    min={1}
                    max={60}
                    disabled={!isOwnerAccount}
                    value={maxCallDurationMinutes}
                    onChange={(e) => setMaxCallDurationMinutes(Number(e.target.value))}
                    className="xona-input tabular-nums xona-digits disabled:opacity-60"
                  />
                </div>

                <div>
                  <label
                    htmlFor="abuse-daily-cap"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    দৈনিক মিনিট সীমা (০ = সীমাহীন)
                  </label>
                  <input
                    id="abuse-daily-cap"
                    type="number"
                    min={0}
                    max={100000}
                    disabled={!isOwnerAccount}
                    value={dailyMinuteCap}
                    onChange={(e) => setDailyMinuteCap(Number(e.target.value))}
                    className="xona-input tabular-nums xona-digits disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="abuse-blocked-phones"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    ব্লকড ফোন নম্বর (প্রতি লাইনে একটি)
                  </label>
                  <textarea
                    id="abuse-blocked-phones"
                    rows={3}
                    disabled={!isOwnerAccount}
                    value={blockedPhonesText}
                    onChange={(e) => setBlockedPhonesText(e.target.value)}
                    placeholder={'যেমন:\n01700000000\n01800000000'}
                    className="xona-input font-mono text-xs resize-none disabled:opacity-60 xona-digits placeholder:italic"
                  />
                </div>

                <div>
                  <label
                    htmlFor="abuse-blocked-origins"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    ব্লকড ওয়েবসাইট ডোমেইন / অরিজিন
                  </label>
                  <textarea
                    id="abuse-blocked-origins"
                    rows={3}
                    disabled={!isOwnerAccount}
                    value={blockedOriginsText}
                    onChange={(e) => setBlockedOriginsText(e.target.value)}
                    placeholder={'যেমন:\nspam-site.com.bd\nhttps://bad-origin.com.bd'}
                    className="xona-input font-mono text-xs resize-none disabled:opacity-60 placeholder:italic"
                  />
                </div>
              </div>

              {isOwnerAccount ? (
                <button
                  type="submit"
                  disabled={savingAbuse}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer disabled:opacity-55"
                >
                  {savingAbuse ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>খরচ সুরক্ষা সেভ করুন</span>
                    </>
                  )}
                </button>
              ) : (
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  শুধুমাত্র ব্যবসার মালিক এই সীমা পরিবর্তন করতে পারবেন।
                </p>
              )}
            </form>
          </section>
          )}

          {/* SECTION 7: কাস্টমার CRM ও প্রাইভেসি */}
          {activeSection === 'privacy' && (
          <section
            id="settings-section-privacy"
            className="xona-glass p-5 sm:p-7 space-y-6 scroll-mt-24"
          >
            <div className="pb-5 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <div className="flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] text-xs font-semibold">
                <ShieldCheck className="h-4 w-4" strokeWidth={1.8} />
                <span>০৭ · কাস্টমার বই, ব্যাকআপ ও প্রাইভেসি</span>
              </div>
              <h2 className="mt-1.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                পরিচিত কলার ও তথ্য সুরক্ষা
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                পুরোনো কাস্টমার কল করলে AI তাদের নাম বলবে কিনা, নিরাপদ ব্যাকআপ ডাউনলোড এবং কাস্টমার কার্ড মুছলে কল হিস্ট্রি কীভাবে থাকবে তা নিয়ন্ত্রণ করুন।
              </p>
            </div>

            <form onSubmit={handleSavePrivacy} className="space-y-4">
              <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 p-4 flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    AI অভিবাদনে পরিচিত কাস্টমারের নাম ব্যবহার করুন
                  </p>
                  <p className="mt-0.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                    চালু থাকলে কাস্টমার বইয়ে সংরক্ষিত নাম অনুযায়ী কল ধরার সাথে সাথে AI কাস্টমারকে নাম ধরে সম্বোধন করবে।
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={useCallerNameInAiGreeting}
                  aria-label="AI অভিবাদনে পরিচিত কাস্টমারের নাম ব্যবহার করুন"
                  onClick={() => setUseCallerNameInAiGreeting((prev) => !prev)}
                  className={`relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    useCallerNameInAiGreeting
                      ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                      : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      useCallerNameInAiGreeting ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 p-4 flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    কাস্টমার মুছলে কল হিস্ট্রির নাম গোপন করুন
                  </p>
                  <p className="mt-0.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                    চালু থাকলে কোনো কাস্টমার কার্ড মুছলে বিলিং ও অডিট কল হিস্ট্রি থেকে যায়, তবে কাস্টমারের নাম “অজ্ঞাত কাস্টমার” হয়ে যায়।
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={anonymiseCallsOnCustomerDelete}
                  aria-label="কাস্টমার মুছলে কল হিস্ট্রির নাম গোপন করুন"
                  onClick={() => setAnonymiseCallsOnCustomerDelete((prev) => !prev)}
                  className={`relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    anonymiseCallsOnCustomerDelete
                      ? 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                      : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/18'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      anonymiseCallsOnCustomerDelete ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingPrivacy}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer disabled:opacity-55"
                >
                  {savingPrivacy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>প্রাইভেসি সেভ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {isOwnerAccount && (
              <div className="pt-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                <div className="rounded-2xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/55 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      ব্যবসার নিরাপদ ডেটা এক্সপোর্ট (JSON)
                    </p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                      নলেজ, কল হিস্ট্রি ও কাস্টমার তথ্য ডাউনলোড করুন। পাসওয়ার্ড, API কী বা গোপন টোকেন এক্সপোর্ট থেকে স্বয়ংক্রিয়ভাবে বাদ থাকে।
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={exportingJson}
                    onClick={() => void handleExportSanitizedJson()}
                    className="xona-btn-secondary px-4 py-2.5 text-xs font-bold shrink-0 cursor-pointer disabled:opacity-55"
                  >
                    {exportingJson ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                    ) : (
                      <Download className="h-3.5 w-3.5" strokeWidth={2} />
                    )}
                    <span>{exportingJson ? 'তৈরি হচ্ছে...' : 'JSON ব্যাকআপ ডাউনলোড'}</span>
                  </button>
                </div>
              </div>
            )}

            {isOwnerAccount && (
              <div className="pt-4 border-t border-[#E4572E]/25">
                <div className="rounded-2xl border border-[#E4572E]/35 bg-[#E4572E]/[0.07] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#B53714] dark:text-[#FF9E82]">
                      <AlertTriangle className="h-4 w-4" strokeWidth={2} />
                      <span>অ্যাকাউন্ট ও ডেটা মুছে ফেলা</span>
                    </p>
                    <p className="text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                      অ্যাকাউন্ট মুছলে আপনার সব কাস্টমার কার্ড, নোট, এক্সপোর্ট লগ এবং প্রোফাইল স্থায়ীভাবে মুছে যাবে। এই কাজটি আর ফেরানো যাবে না।
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteConfirmInput('');
                      setDeletePassword('');
                      setDeleteError(null);
                      setDeleteModalOpen(true);
                    }}
                    className="inline-flex items-center justify-center gap-2 rounded-full border border-[#E4572E]/50 bg-[#E4572E] text-[#FAF6F0] px-4 py-2.5 text-xs font-bold shrink-0 hover:brightness-110 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                    <span>অ্যাকাউন্ট মুছুন</span>
                  </button>
                </div>
              </div>
            )}
          </section>
          )}
        </div>
      </div>

      {/* Delete Account Confirmation Modal */}
      <AnimatePresence>
        {deleteModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !deletingAccount && setDeleteModalOpen(false)}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#06231E]/80 backdrop-blur-sm sm:p-4"
          >
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] border border-[#E4572E]/35 bg-[#FAF6F0] dark:bg-[#0A2E27] p-5 sm:p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#E4572E]">
                    <AlertTriangle className="h-4 w-4" strokeWidth={2} />
                    <span>স্থায়ী পদক্ষেপ</span>
                  </p>
                  <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    অ্যাকাউন্ট ও সব ডেটা মুছবেন?
                  </h3>
                </div>
                <button
                  type="button"
                  disabled={deletingAccount}
                  onClick={() => setDeleteModalOpen(false)}
                  aria-label="বন্ধ করুন"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 text-[#06231E] dark:text-[#FAF6F0] cursor-pointer"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>

              <p className="text-xs text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                <strong>{tenant?.businessName}</strong>-এর সব কাস্টমার কার্ড, স্টাফ নোট, এক্সপোর্ট লগ এবং আপনার লগইন অ্যাকাউন্ট স্থায়ীভাবে মুছে যাবে।
              </p>

              <form onSubmit={(e) => void handleConfirmDeleteAccount(e)} className="space-y-3.5">
                <div>
                  <label
                    htmlFor="delete-confirm-phrase"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
                  >
                    নিশ্চিত করতে লিখুন: <span className="font-mono text-[#E4572E]">DELETE</span> অথবা{' '}
                    <span className="text-[#E4572E]">মুছে ফেলুন</span>
                  </label>
                  <input
                    id="delete-confirm-phrase"
                    type="text"
                    value={deleteConfirmInput}
                    onChange={(e) => {
                      setDeleteConfirmInput(e.target.value);
                      if (deleteError) setDeleteError(null);
                    }}
                    placeholder="DELETE"
                    className="xona-input text-sm placeholder:italic"
                  />
                </div>

                {hasPasswordProvider && (
                  <div>
                    <label
                      htmlFor="delete-confirm-password"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
                    >
                      বর্তমান পাসওয়ার্ড *
                    </label>
                    <input
                      id="delete-confirm-password"
                      type="password"
                      value={deletePassword}
                      onChange={(e) => {
                        setDeletePassword(e.target.value);
                        if (deleteError) setDeleteError(null);
                      }}
                      placeholder="বর্তমান পাসওয়ার্ড লিখুন"
                      className="xona-input text-sm placeholder:italic"
                    />
                  </div>
                )}

                {deleteError && (
                  <p role="alert" className="text-xs font-semibold text-[#E4572E]">
                    {deleteError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={deletingAccount}
                    onClick={() => setDeleteModalOpen(false)}
                    className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer"
                  >
                    বাতিল
                  </button>
                  <button
                    type="submit"
                    disabled={deletingAccount || !deletePhraseValid}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-2 text-xs sm:text-sm font-bold hover:brightness-110 disabled:opacity-45 cursor-pointer"
                  >
                    {deletingAccount ? (
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                    ) : (
                      <Trash2 className="h-4 w-4" strokeWidth={2} />
                    )}
                    <span>{deletingAccount ? 'মুছে ফেলা হচ্ছে...' : 'স্থায়ীভাবে মুছুন'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Bangla Save Success Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 flex items-center gap-2.5 rounded-full border border-[#2FBF71]/45 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-[0_18px_40px_-10px_rgba(6,35,30,0.75)]"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2FBF71] text-[#06231E]">
              <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
            </span>
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
