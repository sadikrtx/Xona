import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  ClipboardCopy,
  Edit3,
  Eye,
  EyeOff,
  FileCheck2,
  KeyRound,
  Loader2,
  Lock,
  Phone,
  Radio,
  Save,
  Server,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  isValidWssUrl,
  PROVIDER_QUESTIONS_COPY_TEXT,
  testSipWssRegistration,
  type SipRegistrationTestResult,
} from '../../lib/sipUtils';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type SipSettingsRecord,
  type TenantRecord,
} from '../../types/xona';

interface Sip096SetupStudioProps {
  tenant: TenantRecord | null;
  sipSettings: SipSettingsRecord | null;
  loadingSip: boolean;
  onBack: () => void;
}

const SIP_DOC_CHECKLIST = [
  { id: 'nid', label: 'মালিকের জাতীয় পরিচয়পত্র (NID) উভয় পাশের রঙিন কপি' },
  { id: 'trade', label: 'ব্যবসার হালনাগাদ ট্রেড লাইসেন্স কপি' },
  { id: 'form', label: 'IPTSP কোম্পানির আবেদন ফর্ম ও স্বাক্ষরিত লেটারহেড' },
];

export function Sip096SetupStudio({
  tenant,
  sipSettings,
  loadingSip,
  onBack,
}: Sip096SetupStudioProps) {
  const tenantId = tenant?.tenantId ?? '';
  const hasSavedSettings = Boolean(
    sipSettings &&
      sipSettings.sipNumber?.trim() &&
      sipSettings.sipServer?.trim() &&
      sipSettings.sipUsername?.trim(),
  );

  // Saved form starts locked; "পরিবর্তন করুন" opens fresh empty fields to replace saved secrets safely
  const [isEditing, setIsEditing] = useState(false);

  const [sipNumber, setSipNumber] = useState('');
  const [sipServer, setSipServer] = useState('');
  const [wssUrl, setWssUrl] = useState('');
  const [sipUsername, setSipUsername] = useState('');
  const [sipPassword, setSipPassword] = useState('');
  const [showSavedPassword, setShowSavedPassword] = useState(false);
  const [showInputPassword, setShowInputPassword] = useState(false);
  const [channelCount, setChannelCount] = useState('');
  const [callerIdName, setCallerIdName] = useState('');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<SipRegistrationTestResult | null>(null);
  const [copiedQuestions, setCopiedQuestions] = useState(false);
  const [disconnectModalOpen, setDisconnectModalOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [checkedDocs, setCheckedDocs] = useState<Record<string, boolean>>({});
  const [providerContacted, setProviderContacted] = useState(false);

  const docsStorageKey = tenantId ? `xona_096_docs_${tenantId}` : null;
  const providerStorageKey = tenantId ? `xona_096_provider_${tenantId}` : null;

  useEffect(() => {
    if (!docsStorageKey || typeof window === 'undefined') return;
    try {
      const saved = window.localStorage.getItem(docsStorageKey);
      if (saved) setCheckedDocs(JSON.parse(saved) as Record<string, boolean>);
      if (providerStorageKey) {
        setProviderContacted(window.localStorage.getItem(providerStorageKey) === '1');
      }
    } catch {
      // ignore storage errors
    }
  }, [docsStorageKey, providerStorageKey]);

  const toggleDocItem = (docId: string) => {
    setCheckedDocs((prev) => {
      const next = { ...prev, [docId]: !prev[docId] };
      if (docsStorageKey && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(docsStorageKey, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      return next;
    });
  };

  const toggleProviderContacted = () => {
    setProviderContacted((prev) => {
      const next = !prev;
      if (providerStorageKey && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(providerStorageKey, next ? '1' : '0');
        } catch {
          // ignore
        }
      }
      return next;
    });
  };

  const docsCompletedCount = SIP_DOC_CHECKLIST.filter((d) => checkedDocs[d.id]).length;
  const allDocsReady = docsCompletedCount === SIP_DOC_CHECKLIST.length || hasSavedSettings;
  const hasValidWss = Boolean(sipSettings?.wssUrl && isValidWssUrl(sipSettings.wssUrl));

  const timelineSteps = useMemo(() => {
    const step1Done = allDocsReady;
    const step2Done = providerContacted || hasSavedSettings;
    const step3Done = hasSavedSettings && hasValidWss;
    const step4Done = hasSavedSettings && sipSettings?.lastTestOk === true;
    const step4Failed = hasSavedSettings && sipSettings?.lastTestOk === false;

    return [
      {
        num: '১',
        title: 'কাগজপত্র প্রস্তুতি (NID ও ট্রেড লাইসেন্স)',
        status: step1Done ? 'done' : 'pending',
        statusLabel: step1Done
          ? 'প্রস্তুত'
          : `${toBanglaNumber(docsCompletedCount)}/${toBanglaNumber(SIP_DOC_CHECKLIST.length)} সম্পন্ন`,
      },
      {
        num: '২',
        title: 'IPTSP প্রোভাইডার থেকে SIP ও WSS সংগ্রহ',
        status: step2Done ? 'done' : 'pending',
        statusLabel: step2Done ? 'সংগৃহীত' : 'অপেক্ষমাণ',
      },
      {
        num: '৩',
        title: '০৯৬ SIP ও WSS তথ্য সেভ',
        status: step3Done ? 'done' : hasSavedSettings ? 'warning' : 'pending',
        statusLabel: step3Done
          ? 'সেভ সম্পন্ন'
          : hasSavedSettings
            ? 'WSS বাকি'
            : 'সেভ হয়নি',
      },
      {
        num: '৪',
        title: 'লাইভ SIP নিবন্ধন যাচাই',
        status: step4Done ? 'done' : step4Failed ? 'error' : 'pending',
        statusLabel: step4Done
          ? 'নিবন্ধন সফল'
          : step4Failed
            ? 'টেস্ট ব্যর্থ'
            : 'টেস্ট বাকি',
      },
    ];
  }, [allDocsReady, docsCompletedCount, hasSavedSettings, hasValidWss, providerContacted, sipSettings?.lastTestOk]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3400);
  };

  // True when viewing saved locked state
  const lockedMode = hasSavedSettings && !isEditing;

  const displayedNumber = useMemo(() => {
    if (lockedMode && sipSettings?.sipNumber) return sipSettings.sipNumber;
    if (sipNumber.trim()) return sipNumber.trim();
    return '096XXXXXXXX';
  }, [lockedMode, sipNumber, sipSettings?.sipNumber]);

  const displayedChannels = useMemo(() => {
    if (lockedMode && sipSettings?.channelCount) {
      return Math.max(1, Math.min(20, Math.trunc(sipSettings.channelCount)));
    }
    const parsed = Number(channelCount);
    if (Number.isFinite(parsed) && parsed >= 1) {
      return Math.min(20, Math.trunc(parsed));
    }
    return 1;
  }, [channelCount, lockedMode, sipSettings?.channelCount]);

  const displayedCallerId = lockedMode
    ? sipSettings?.callerIdName?.trim() || ''
    : callerIdName.trim();

  const effectiveWssMissing = lockedMode
    ? !sipSettings?.wssUrl?.trim()
    : isEditing && wssUrl.trim().length === 0;

  // Honest status beacon derived from real lastTestOk (never faked)
  const beaconMeta = useMemo(() => {
    if (!hasSavedSettings) {
      return {
        label: 'সংযোগ সেটআপ বাকি',
        dotClass: 'bg-[#7D928C]',
        pillClass: 'border-[#FAF6F0]/15 bg-[#FAF6F0]/8 text-[#B9CFC9]',
        ringGlow: false,
      };
    }
    if (sipSettings?.lastTestOk === true) {
      return {
        label: 'নিবন্ধন সফল',
        dotClass: 'bg-[#2FBF71]',
        pillClass: 'border-[#2FBF71]/45 bg-[#2FBF71]/18 text-[#7CE8AB]',
        ringGlow: true,
      };
    }
    if (sipSettings?.lastTestOk === false) {
      return {
        label: 'সংযোগ ব্যর্থ',
        dotClass: 'bg-[#E4572E]',
        pillClass: 'border-[#E4572E]/45 bg-[#E4572E]/18 text-[#FFB09A]',
        ringGlow: false,
      };
    }
    return {
      label: 'কখনো টেস্ট করা হয়নি',
      dotClass: 'bg-[#7D928C]',
      pillClass: 'border-[#FAF6F0]/18 bg-[#FAF6F0]/10 text-[#B9CFC9]',
      ringGlow: false,
    };
  }, [hasSavedSettings, sipSettings?.lastTestOk]);

  const handleOpenEditFresh = () => {
    setErrorMessage(null);
    setTestResult(null);
    // Open completely fresh fields so old password/credentials are never exposed or prefilled
    setSipNumber('');
    setSipServer('');
    setWssUrl('');
    setSipUsername('');
    setSipPassword('');
    setShowSavedPassword(false);
    setShowInputPassword(false);
    setChannelCount('');
    setCallerIdName('');
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setErrorMessage(null);
    setTestResult(null);
    setSipNumber('');
    setSipServer('');
    setWssUrl('');
    setSipUsername('');
    setSipPassword('');
    setShowSavedPassword(false);
    setShowInputPassword(false);
    setChannelCount('');
    setCallerIdName('');
    setIsEditing(false);
  };

  const handleCopyQuestions = async () => {
    try {
      await navigator.clipboard.writeText(PROVIDER_QUESTIONS_COPY_TEXT);
      setCopiedQuestions(true);
      window.setTimeout(() => setCopiedQuestions(false), 2200);
      showToast('প্রশ্ন তালিকা কপি হয়েছে');
    } catch {
      setErrorMessage('ক্লিপবোর্ডে কপি করা যায়নি। ম্যানুয়ালি কপি করুন।');
    }
  };

  const handleSaveSip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId || saving || lockedMode) return;
    setErrorMessage(null);

    const cleanNumber = sipNumber.trim().replace(/[\s-]/g, '');
    const cleanServer = sipServer.trim();
    const cleanWss = wssUrl.trim();
    const cleanUsername = sipUsername.trim();
    const cleanPassword = sipPassword;
    const cleanCallerId = callerIdName.trim().slice(0, 80);
    const parsedChannels = Math.trunc(Number(channelCount));

    if (cleanNumber.length < 3 || cleanNumber.length > 30) {
      setErrorMessage('সঠিক 096 নাম্বার লিখুন।');
      return;
    }
    if (!cleanServer) {
      setErrorMessage('SIP সার্ভার / ডোমেইন ঠিকানা লিখুন।');
      return;
    }
    if (cleanWss && !isValidWssUrl(cleanWss)) {
      setErrorMessage('WebSocket ঠিকানা অবশ্যই wss:// দিয়ে শুরু হতে হবে (যেমন: wss://sip.yourshop.com.bd:8089/ws)।');
      return;
    }
    if (!cleanUsername) {
      setErrorMessage('SIP ইউজারনেম লিখুন।');
      return;
    }
    if (!cleanPassword.trim()) {
      setErrorMessage('SIP পাসওয়ার্ড লিখুন।');
      return;
    }
    if (!Number.isFinite(parsedChannels) || parsedChannels < 1 || parsedChannels > 100) {
      setErrorMessage('চ্যানেল সংখ্যা ১ থেকে ১০০ এর মধ্যে হতে হবে।');
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        sipNumber: cleanNumber,
        sipServer: cleanServer,
        wssUrl: cleanWss,
        sipUsername: cleanUsername,
        sipPassword: cleanPassword,
        channelCount: parsedChannels,
        lastTestAt: null,
        lastTestOk: null,
        updatedAt: serverTimestamp(),
      };
      if (cleanCallerId) {
        payload.callerIdName = cleanCallerId;
      }

      await setDoc(doc(db, 'tenants', tenantId, 'private', 'sipSettings'), payload);

      const workingReady = isValidWssUrl(cleanWss);
      await updateDoc(doc(db, 'tenants', tenantId), {
        'setup.numberConfigured': workingReady,
      });

      // Immediately lock form and wipe transient password state from memory
      setSipNumber('');
      setSipServer('');
      setWssUrl('');
      setSipUsername('');
      setSipPassword('');
      setChannelCount('');
      setCallerIdName('');
      setIsEditing(false);
      setTestResult(null);

      showToast(
        workingReady
          ? '096 তথ্য সেভ হয়েছে — এখন সংযোগ টেস্ট করুন'
          : 'তথ্য সেভ হয়েছে — ব্রাউজার কলের জন্য WSS ঠিকানা লাগবে',
      );
    } catch (err) {
      try {
        handleFirestoreError(
          err,
          OperationType.WRITE,
          `tenants/${tenantId}/private/sipSettings`,
        );
      } catch {
        setErrorMessage('SIP তথ্য সেভ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (testing || !tenantId) return;
    setErrorMessage(null);
    setTestResult(null);

    const targetWss = lockedMode ? sipSettings?.wssUrl ?? '' : wssUrl;
    const targetServer = lockedMode ? sipSettings?.sipServer ?? '' : sipServer;
    const targetUser = lockedMode ? sipSettings?.sipUsername ?? '' : sipUsername;
    const targetPass = lockedMode ? sipSettings?.sipPassword ?? '' : sipPassword;
    const targetCaller = lockedMode
      ? sipSettings?.callerIdName
      : callerIdName;

    setTesting(true);
    try {
      const result = await testSipWssRegistration({
        wssUrl: targetWss,
        sipServer: targetServer,
        sipUsername: targetUser,
        sipPassword: targetPass,
        callerIdName: targetCaller,
      });

      setTestResult(result);

      if (lockedMode && hasSavedSettings) {
        await updateDoc(doc(db, 'tenants', tenantId, 'private', 'sipSettings'), {
          lastTestAt: serverTimestamp(),
          lastTestOk: result.ok,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      setTestResult({
        ok: false,
        code: 'unreachable',
        message: 'সার্ভারে পৌঁছানো যাচ্ছে না',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!tenantId || disconnecting) return;
    setDisconnecting(true);
    setErrorMessage(null);
    try {
      await deleteDoc(doc(db, 'tenants', tenantId, 'private', 'sipSettings'));
      await updateDoc(doc(db, 'tenants', tenantId), {
        'setup.numberConfigured': false,
      });
      setDisconnectModalOpen(false);
      setIsEditing(false);
      setTestResult(null);
      setSipNumber('');
      setSipServer('');
      setWssUrl('');
      setSipUsername('');
      setSipPassword('');
      setChannelCount('');
      setCallerIdName('');
      showToast('096 নাম্বার সংযোগ বিচ্ছিন্ন করা হয়েছে');
    } catch (err) {
      try {
        handleFirestoreError(
          err,
          OperationType.DELETE,
          `tenants/${tenantId}/private/sipSettings`,
        );
      } catch {
        setErrorMessage('সংযোগ বিচ্ছিন্ন করা যায়নি। আবার চেষ্টা করুন।');
      }
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Studio Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} />
            <span>সব চ্যানেল</span>
          </button>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            096 IPTSP নাম্বার স্টুডিও
          </h1>
          <p className="mt-1 text-sm text-[#355952] dark:text-[#B9CFC9]">
            আপনার নিজের NID বা ট্রেড লাইসেন্সে নেওয়া 096 নাম্বার WebSocket SIP-এ সংযুক্ত করুন।
          </p>
        </div>

        {/* Real Connection Beacon */}
        <div
          className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold ${
            hasSavedSettings && sipSettings?.lastTestOk === true
              ? 'border-[#2FBF71]/40 bg-[#2FBF71]/12 text-[#1D884F] dark:text-[#7CE8AB]'
              : hasSavedSettings && sipSettings?.lastTestOk === false
                ? 'border-[#E4572E]/40 bg-[#E4572E]/12 text-[#B53714] dark:text-[#FFB09A]'
                : 'border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 bg-[#0E6B5C]/[0.06] dark:bg-[#0A2E27] text-[#355952] dark:text-[#B9CFC9]'
          }`}
        >
          <span
            className={`h-2.5 w-2.5 rounded-full ${beaconMeta.dotClass} ${
              beaconMeta.ringGlow ? 'shadow-[0_0_10px_#2FBF71]' : ''
            }`}
          />
          <span>{beaconMeta.label}</span>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] flex items-center justify-between gap-3"
        >
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label="বন্ধ করুন"
            className="shrink-0 cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* Main Number Studio Hero Card */}
      <section className="relative overflow-hidden rounded-[24px] bg-[#06231E] text-[#FAF6F0] border border-[#FAF6F0]/12 p-5 sm:p-8 shadow-[0_24px_64px_-20px_rgba(6,35,30,0.7)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 68% 60% at 88% 12%, rgba(233, 164, 38, 0.16) 0%, rgba(14, 107, 92, 0.25) 42%, rgba(6, 35, 30, 0.96) 80%)',
          }}
        />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E9A426]/40 bg-[#E9A426]/14 px-3 py-1 text-xs font-semibold text-[#E9A426]">
                <Radio className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>BTRC IPTSP 096 লাইন</span>
              </span>

              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${beaconMeta.pillClass}`}
              >
                <span className={`h-2 w-2 rounded-full ${beaconMeta.dotClass}`} />
                <span>{beaconMeta.label}</span>
              </span>
            </div>

            <div>
              <p className="font-wordmark text-3xl sm:text-4xl lg:text-[42px] font-extrabold tracking-tight text-[#FAF6F0] tabular-nums break-all">
                {displayedNumber}
              </p>
              {displayedCallerId && (
                <p className="mt-1 text-xs sm:text-sm text-[#B9CFC9]">
                  Caller ID: <span className="font-semibold text-[#E9A426]">{displayedCallerId}</span>
                </p>
              )}
              {hasSavedSettings && sipSettings?.lastTestAt && (
                <p className="mt-1.5 text-xs text-[#9ABAB2]">
                  সর্বশেষ টেস্ট: {formatBanglaDateTime(sipSettings.lastTestAt)}
                </p>
              )}
            </div>

            {/* Channel Indicator Dots (Studio visualizer, NOT a stat card grid or table) */}
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5" aria-label={`সর্বোচ্চ ${toBanglaNumber(displayedChannels)}টি চ্যানেল`}>
                {Array.from({ length: Math.min(displayedChannels, 10) }).map((_, idx) => (
                  <span
                    key={idx}
                    className={`h-2.5 w-2.5 rounded-full border transition-all ${
                      hasSavedSettings && sipSettings?.wssUrl?.trim()
                        ? 'border-[#E9A426]/70 bg-[#2FBF71] shadow-[0_0_8px_rgba(47,191,113,0.6)]'
                        : 'border-[#FAF6F0]/25 bg-[#FAF6F0]/12'
                    }`}
                  />
                ))}
                {displayedChannels > 10 && (
                  <span className="text-xs font-semibold text-[#E9A426] ml-1">
                    +{toBanglaNumber(displayedChannels - 10)}
                  </span>
                )}
              </div>
              <span className="text-xs font-medium text-[#B9CFC9] tabular-nums">
                {toBanglaNumber(
                  lockedMode ? sipSettings?.channelCount ?? 1 : Number(channelCount) || 1,
                )}
                টি সমসাময়িক কল চ্যানেল
              </span>
            </div>
          </div>

          {/* Right Studio Actions */}
          <div className="flex flex-col sm:flex-row lg:flex-col gap-2.5 shrink-0">
            <button
              type="button"
              disabled={testing || (!hasSavedSettings && !isEditing && !sipServer)}
              onClick={() => void handleTestConnection()}
              className="xona-btn-primary px-5 py-3 text-sm cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed justify-center"
            >
              {testing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  <span>SIP নিবন্ধন পরীক্ষা হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Activity className="h-4 w-4" strokeWidth={2} />
                  <span>সংযোগ টেস্ট করুন</span>
                </>
              )}
            </button>

            {hasSavedSettings && (
              <button
                type="button"
                onClick={() => setDisconnectModalOpen(true)}
                className="inline-flex items-center justify-center gap-2 rounded-full border border-[#E4572E]/45 bg-[#E4572E]/10 px-5 py-2.5 text-xs font-semibold text-[#FFB09A] hover:bg-[#E4572E]/20 transition-colors cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>বিচ্ছিন্ন করুন</span>
              </button>
            )}
          </div>
        </div>

        {/* Honest Real Test Result Strip */}
        <AnimatePresence>
          {testResult && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              role="status"
              className={`relative z-10 mt-6 rounded-2xl border px-4 py-3.5 flex items-start gap-3 text-sm ${
                testResult.ok
                  ? 'border-[#2FBF71]/45 bg-[#2FBF71]/16 text-[#D8FBE6]'
                  : 'border-[#E4572E]/45 bg-[#E4572E]/16 text-[#FFD0C2]'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#5BE096] mt-0.5" strokeWidth={2} />
              ) : (
                <WifiOff className="h-5 w-5 shrink-0 text-[#FF9E82] mt-0.5" strokeWidth={2} />
              )}
              <div className="min-w-0">
                <p className="font-bold">{testResult.message}</p>
                {testResult.detail && (
                  <p className="mt-0.5 text-xs opacity-80 font-mono break-all">
                    {testResult.detail}
                  </p>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Honest WSS Missing Warning */}
        {effectiveWssMissing && (
          <div
            role="status"
            className="relative z-10 mt-5 rounded-2xl border border-[#E9A426]/45 bg-[#E9A426]/14 px-4 py-3.5 flex items-start gap-3 text-xs sm:text-sm text-[#FFE5A8]"
          >
            <AlertTriangle className="h-5 w-5 shrink-0 text-[#E9A426] mt-0.5" strokeWidth={1.9} />
            <p className="leading-relaxed">
              WSS ঠিকানা নেই — ব্রাউজার থেকে সরাসরি কল করার জন্য আপনার IPTSP প্রোভাইডারের কাছ থেকে WebSocket SIP (wss://) ঠিকানা নিতে হবে। WSS ছাড়া শুধু UDP SIP ব্রাউজারে চলে না, তাই ইন-প্যানেল কল বন্ধ থাকবে।
            </p>
          </div>
        )}
      </section>

      {/* Guided 096 Activation Status Timeline */}
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              ধাপে ধাপে সক্রিয়করণ
            </p>
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ০৯৬ সক্রিয়করণ স্ট্যাটাস টাইমলাইন
            </h2>
          </div>
          <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
            {toBanglaNumber(timelineSteps.filter((s) => s.status === 'done').length)}/৪ ধাপ সম্পন্ন
          </span>
        </div>

        <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {timelineSteps.map((step) => {
            const isDone = step.status === 'done';
            const isError = step.status === 'error';
            const isWarning = step.status === 'warning';
            return (
              <li
                key={step.num}
                className={`rounded-2xl border p-3.5 space-y-2 ${
                  isDone
                    ? 'border-[#2FBF71]/40 bg-[#2FBF71]/8'
                    : isError
                      ? 'border-[#E4572E]/40 bg-[#E4572E]/8'
                      : isWarning
                        ? 'border-[#E9A426]/45 bg-[#E9A426]/10'
                        : 'border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/55 dark:bg-[#06231E]/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold xona-digits ${
                      isDone
                        ? 'bg-[#2FBF71] text-[#06231E]'
                        : isError
                          ? 'bg-[#E4572E] text-[#FAF6F0]'
                          : isWarning
                            ? 'bg-[#E9A426] text-[#06231E]'
                            : 'bg-[#0E6B5C]/15 text-[#0E6B5C] dark:bg-[#FAF6F0]/12 dark:text-[#FAF6F0]'
                    }`}
                  >
                    {isDone ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : step.num}
                  </span>
                  <span
                    className={`text-[11px] font-bold xona-digits ${
                      isDone
                        ? 'text-[#187744] dark:text-[#7CE8AB]'
                        : isError
                          ? 'text-[#B53714] dark:text-[#FFB09A]'
                          : isWarning
                            ? 'text-[#8F5F09] dark:text-[#F6CB73]'
                            : 'text-[#4C7169] dark:text-[#B9CFC9]'
                    }`}
                  >
                    {step.statusLabel}
                  </span>
                </div>
                <p className="text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] leading-snug">
                  {step.title}
                </p>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Studio 2-Column Body: Guided Checklist Left (5 cols) + Credentials Studio Right (7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Guided Checklist + Provider Questions */}
        <aside className="lg:col-span-5 xona-glass p-5 sm:p-6 space-y-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#E9A426]/16 text-[#9A650B] dark:text-[#E9A426]">
              <ShieldCheck className="h-5 w-5" strokeWidth={1.8} />
            </div>
            <div>
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                প্রস্তুতি ও কাগজপত্র চেকলিস্ট
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                BTRC অনুমোদিত IPTSP থেকে ০৯৬ নেওয়ার গাইড
              </p>
            </div>
          </div>

          {/* Interactive NID / Trade License Checklist */}
          <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/60 dark:bg-[#06231E]/55 p-4 space-y-2.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              <FileCheck2 className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span>প্রয়োজনীয় কাগজপত্র</span>
            </p>
            <div className="space-y-2">
              {SIP_DOC_CHECKLIST.map((docItem) => {
                const checked = Boolean(checkedDocs[docItem.id]);
                return (
                  <label
                    key={docItem.id}
                    className="flex items-start gap-2.5 text-xs leading-relaxed text-[#274640] dark:text-[#D3E3DE] cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDocItem(docItem.id)}
                      className="mt-0.5 h-4 w-4 accent-[#0E6B5C] shrink-0 cursor-pointer"
                    />
                    <span className={checked ? 'line-through opacity-70' : ''}>
                      {docItem.label}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Copyable Provider Questions */}
          <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 p-4 space-y-3">
            <p className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
              প্রোভাইডারকে জিজ্ঞাসা করার কপি তালিকা
            </p>
            <p className="text-xs leading-relaxed text-[#355952] dark:text-[#B9CFC9] whitespace-pre-line">
              {PROVIDER_QUESTIONS_COPY_TEXT}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyQuestions()}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                {copiedQuestions ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.3} />
                    <span>তালিকা কপি হয়েছে</span>
                  </>
                ) : (
                  <>
                    <ClipboardCopy className="h-3.5 w-3.5" strokeWidth={1.9} />
                    <span>প্রশ্ন তালিকা কপি করুন</span>
                  </>
                )}
              </button>

              {!hasSavedSettings && (
                <button
                  type="button"
                  onClick={toggleProviderContacted}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 px-3 py-1.5 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] cursor-pointer"
                >
                  {providerContacted ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.2} />
                  ) : (
                    <Circle className="h-3.5 w-3.5 opacity-60" strokeWidth={2} />
                  )}
                  <span>{providerContacted ? 'তথ্য পাওয়া গেছে' : 'তথ্য পেয়েছি চিহ্নিত করুন'}</span>
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* Credentials Form (Locked when saved, fresh inputs on edit) */}
        <section className="lg:col-span-7 xona-glass p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                <Server className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div>
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  SIP ও WebSocket তথ্য
                </h2>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  {lockedMode
                    ? 'তথ্য নিরাপদে সংরক্ষিত আছে (লক করা)'
                    : 'আপনার IPTSP প্রোভাইডার প্রদত্ত SIP তথ্য দিন'}
                </p>
              </div>
            </div>

            {lockedMode && (
              <button
                type="button"
                onClick={handleOpenEditFresh}
                className="xona-btn-secondary px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" strokeWidth={2} />
                <span>পরিবর্তন করুন</span>
              </button>
            )}
          </div>

          {loadingSip ? (
            <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-6 text-center text-sm text-[#355952] dark:text-[#B9CFC9]">
              ০৯৬ SIP তথ্য লোড হচ্ছে...
            </div>
          ) : lockedMode && sipSettings ? (
            /* LOCKED SAVED STATE VIEW (password never shown again) */
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] mb-1.5">
                    096 নাম্বার
                  </label>
                  <div className="xona-input bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 font-mono text-sm flex items-center justify-between gap-2 opacity-90">
                    <span className="truncate">{sipSettings.sipNumber}</span>
                    <Lock className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={1.8} />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] mb-1.5">
                    SIP Server / Domain
                  </label>
                  <div className="xona-input bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 font-mono text-sm flex items-center justify-between gap-2 opacity-90">
                    <span className="truncate">{sipSettings.sipServer}</span>
                    <Lock className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={1.8} />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] mb-1.5">
                  WebSocket URL (wss://)
                </label>
                <div className="xona-input bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 font-mono text-sm flex items-center justify-between gap-2 opacity-90">
                  <span className="truncate flex items-center gap-2">
                    <Wifi className="h-3.5 w-3.5 shrink-0 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
                    <span>{sipSettings.wssUrl?.trim() || 'দেওয়া হয়নি'}</span>
                  </span>
                  <Lock className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={1.8} />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] mb-1.5">
                    SIP Username
                  </label>
                  <div className="xona-input bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 font-mono text-sm flex items-center justify-between gap-2 opacity-90">
                    <span className="truncate">{sipSettings.sipUsername}</span>
                    <Lock className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={1.8} />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] mb-1.5">
                    SIP Password
                  </label>
                  <div className="xona-input bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 text-sm flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-mono tracking-wider text-[#06231E] dark:text-[#FAF6F0] min-w-0 truncate">
                      <KeyRound className="h-3.5 w-3.5 text-[#E9A426] shrink-0" strokeWidth={1.9} />
                      <span className="truncate">
                        {showSavedPassword ? sipSettings.sipPassword || '••••••••••••' : '••••••••••••'}
                      </span>
                    </span>
                    <div className="inline-flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowSavedPassword((prev) => !prev)}
                        aria-label={showSavedPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                        className="p-1 text-[#0E6B5C] dark:text-[#E9A426] cursor-pointer"
                      >
                        {showSavedPassword ? (
                          <EyeOff className="h-3.5 w-3.5" strokeWidth={2} />
                        ) : (
                          <Eye className="h-3.5 w-3.5" strokeWidth={2} />
                        )}
                      </button>
                      <span className="rounded-full bg-[#2FBF71]/16 text-[#1A7D48] dark:text-[#6EE7A8] px-2.5 py-0.5 text-[11px] font-bold">
                        সেভ করা আছে
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] mb-1.5">
                    Channel সংখ্যা
                  </label>
                  <div className="xona-input bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 text-sm xona-digits tabular-nums flex items-center justify-between gap-2 opacity-90">
                    <span>{toBanglaNumber(sipSettings.channelCount)}</span>
                    <Lock className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={1.8} />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] mb-1.5">
                    Caller ID নাম (ঐচ্ছিক)
                  </label>
                  <div className="xona-input bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 text-sm flex items-center justify-between gap-2 opacity-90">
                    <span className="truncate">{sipSettings.callerIdName || '—'}</span>
                    <Lock className="h-3.5 w-3.5 shrink-0 opacity-50" strokeWidth={1.8} />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* EDITABLE / FRESH CREDENTIALS FORM */
            <form onSubmit={handleSaveSip} className="space-y-4">
              {isEditing && hasSavedSettings && (
                <div className="rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/10 px-4 py-2.5 text-xs text-[#8F5F09] dark:text-[#F6CB73]">
                  নিরাপত্তার জন্য নতুন করে সব SIP তথ্য লিখুন — সেভ করলে আগের তথ্য প্রতিস্থাপিত হবে।
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="sip-number-input"
                    className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    096 নাম্বার *
                  </label>
                  <input
                    id="sip-number-input"
                    type="text"
                    required
                    value={sipNumber}
                    onChange={(e) => setSipNumber(e.target.value)}
                    placeholder="যেমন: 096XXXXXXXX"
                    className="xona-input font-mono text-sm placeholder:italic"
                  />
                </div>

                <div>
                  <label
                    htmlFor="sip-server-input"
                    className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    SIP Server / Domain *
                  </label>
                  <input
                    id="sip-server-input"
                    type="text"
                    required
                    value={sipServer}
                    onChange={(e) => setSipServer(e.target.value)}
                    placeholder="যেমন: sip.yourshop.com.bd"
                    className="xona-input font-mono text-sm placeholder:italic"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="sip-wss-input"
                  className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  WebSocket URL (wss://...)
                </label>
                <input
                  id="sip-wss-input"
                  type="url"
                  value={wssUrl}
                  onChange={(e) => setWssUrl(e.target.value)}
                  placeholder="যেমন: wss://sip.yourshop.com.bd:8089/ws"
                  className="xona-input font-mono text-sm placeholder:italic"
                />
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                  ব্রাউজার থেকে কল করতে প্রোভাইডারের দেওয়া WebSocket (wss://) ঠিকানা আবশ্যক।
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="sip-username-input"
                    className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    SIP Username *
                  </label>
                  <input
                    id="sip-username-input"
                    type="text"
                    required
                    autoComplete="off"
                    value={sipUsername}
                    onChange={(e) => setSipUsername(e.target.value)}
                    placeholder="যেমন: 096XXXXXXXX"
                    className="xona-input font-mono text-sm placeholder:italic"
                  />
                </div>

                <div>
                  <label
                    htmlFor="sip-password-input"
                    className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    SIP Password *
                  </label>
                  <div className="relative">
                    <input
                      id="sip-password-input"
                      type={showInputPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      value={sipPassword}
                      onChange={(e) => setSipPassword(e.target.value)}
                      placeholder="পাসওয়ার্ড লিখুন"
                      className="xona-input font-mono text-sm pr-10 placeholder:italic"
                    />
                    <button
                      type="button"
                      onClick={() => setShowInputPassword((prev) => !prev)}
                      aria-label={showInputPassword ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখুন'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#4C7169] hover:text-[#0E6B5C] dark:text-[#B9CFC9] dark:hover:text-[#E9A426] cursor-pointer"
                    >
                      {showInputPassword ? (
                        <EyeOff className="h-4 w-4" strokeWidth={2} />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={2} />
                      )}
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    IPTSP প্রোভাইডার থেকে পাবেন
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="sip-channel-input"
                    className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    Channel সংখ্যা *
                  </label>
                  <input
                    id="sip-channel-input"
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={channelCount}
                    onChange={(e) => setChannelCount(e.target.value)}
                    placeholder="যেমন: 2"
                    className="xona-input font-mono text-sm placeholder:italic"
                  />
                </div>

                <div>
                  <label
                    htmlFor="sip-caller-id-input"
                    className="block text-xs font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    Caller ID Display Name (ঐচ্ছিক)
                  </label>
                  <input
                    id="sip-caller-id-input"
                    type="text"
                    maxLength={80}
                    value={callerIdName}
                    onChange={(e) => setCallerIdName(e.target.value)}
                    placeholder={`যেমন: ${tenant?.businessName || 'আপনার ব্যবসা'}`}
                    className="xona-input text-sm placeholder:italic"
                  />
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="xona-btn-primary px-6 py-3 text-sm cursor-pointer disabled:opacity-55"
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>তথ্য সেভ করুন</span>
                    </>
                  )}
                </button>

                {isEditing && hasSavedSettings && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleCancelEdit}
                    className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
                  >
                    বাতিল
                  </button>
                )}
              </div>
            </form>
          )}
        </section>
      </div>

      {/* Disconnect Confirmation Modal */}
      <AnimatePresence>
        {disconnectModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !disconnecting && setDisconnectModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#06231E]/75 backdrop-blur-sm p-4"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-[22px] border border-[#FAF6F0]/15 bg-[#FAF6F0] dark:bg-[#0A2E27] p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E4572E]/14 text-[#E4572E]">
                  <Phone className="h-5 w-5" strokeWidth={2} />
                </div>
                <div>
                  <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    096 নাম্বার সংযোগ বিচ্ছিন্ন করবেন?
                  </h3>
                  <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
                    সংযোগ বিচ্ছিন্ন করলে সেভ করা সব SIP ও WebSocket তথ্য মুছে যাবে এবং ডায়ালার থেকে 096 কল করা বন্ধ হবে। ওয়েবসাইট উইজেট ও কল হিস্ট্রি অপরিবর্তিত থাকবে।
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={disconnecting}
                  onClick={() => setDisconnectModalOpen(false)}
                  className="xona-btn-secondary px-4 py-2 text-sm cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="button"
                  disabled={disconnecting}
                  onClick={() => void handleDisconnect()}
                  className="inline-flex items-center gap-2 rounded-full bg-[#E4572E] text-[#FAF6F0] px-5 py-2 text-sm font-bold hover:brightness-110 transition-all cursor-pointer disabled:opacity-55"
                >
                  {disconnecting && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />}
                  <span>হ্যাঁ, বিচ্ছিন্ন করুন</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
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
