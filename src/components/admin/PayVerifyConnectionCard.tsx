import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Save,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { logAdminAudit, resolvePayVerifyStatusMeta } from '../../lib/adminOpsUtils';
import {
  DEFAULT_PAYVERIFY_BASE_URL,
  DEFAULT_PAYVERIFY_WEB_URL,
  isSafeHttpsUrl,
  migrateLegacyPayVerifySettings,
  testWorkerPayVerifyConnection,
  translateFirestoreBillingError,
  type WorkerPayVerifyTestResult,
} from '../../lib/billingUtils';
import { APP_ENV, IS_TEST, isProductionWorkerUrl } from '../../lib/environment';
import { adminAuth, adminDb as db } from '../../lib/firebase';
import { maskSecretValue } from '../../lib/supportAssistantUtils';
import type { PrivatePayVerifySettings } from '../../types/xona';

export function PayVerifyConnectionCard({ id = 'settings-payment' }: { id?: string }) {
  const { adminUser } = useAuth();
  const { workerUrl } = useSiteSettings();

  const [privateLoaded, setPrivateLoaded] = useState(false);
  const [savedPrivate, setSavedPrivate] = useState<PrivatePayVerifySettings | null>(null);

  const [editing, setEditing] = useState(false);
  const [payVerifyEnabled, setPayVerifyEnabled] = useState(false);
  const [payBaseUrl, setPayBaseUrl] = useState(IS_TEST ? '' : DEFAULT_PAYVERIFY_BASE_URL);
  const [payWebUrl, setPayWebUrl] = useState(IS_TEST ? '' : DEFAULT_PAYVERIFY_WEB_URL);
  const [storeId, setStoreId] = useState('');
  const [storeKey, setStoreKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');

  const [savingPayment, setSavingPayment] = useState(false);
  const [togglingEnabled, setTogglingEnabled] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSavedNotice, setPaymentSavedNotice] = useState<string | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const [testingConnection, setTestingConnection] = useState(false);
  const [testResult, setTestResult] = useState<WorkerPayVerifyTestResult | null>(null);

  const paymentDirtyRef = useRef(false);

  // 1. Automatically migrate any legacy PayVerify settings/secrets from
  //    settings/paymentSecrets, settings/payment, or settings/site into
  //    settings/privatePayverify and scrub legacy secret fields.
  useEffect(() => {
    let active = true;
    void migrateLegacyPayVerifySettings(db, {
      appEnv: APP_ENV,
      defaultBaseUrl: IS_TEST ? '' : DEFAULT_PAYVERIFY_BASE_URL,
      defaultWebUrl: IS_TEST ? '' : DEFAULT_PAYVERIFY_WEB_URL,
    }).catch(() => {
      if (active) {
        // Non-fatal; snapshot listener below handles manual state entry
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // 2. Subscribe ONLY to Super Admin-only settings/privatePayverify (NEVER readable by merchants/public)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'privatePayverify'),
      (snap) => {
        if (!paymentDirtyRef.current) {
          if (snap.exists()) {
            const data = snap.data() as PrivatePayVerifySettings;
            setSavedPrivate(data);
            setPayVerifyEnabled(data.enabled === true);
            setPayBaseUrl(
              typeof data.apiBaseUrl === 'string' && data.apiBaseUrl.trim()
                ? data.apiBaseUrl.trim()
                : IS_TEST
                  ? ''
                  : DEFAULT_PAYVERIFY_BASE_URL,
            );
            setPayWebUrl(
              typeof data.webUrl === 'string' && data.webUrl.trim()
                ? data.webUrl.trim()
                : IS_TEST
                  ? ''
                  : DEFAULT_PAYVERIFY_WEB_URL,
            );
            setStoreId(typeof data.storeId === 'string' ? data.storeId : '');
            setStoreKey(typeof data.storeKey === 'string' ? data.storeKey : '');
            setWebhookSecret(typeof data.webhookSecret === 'string' ? data.webhookSecret : '');
          } else {
            setSavedPrivate(null);
            setPayVerifyEnabled(false);
            setPayBaseUrl(IS_TEST ? '' : DEFAULT_PAYVERIFY_BASE_URL);
            setPayWebUrl(IS_TEST ? '' : DEFAULT_PAYVERIFY_WEB_URL);
            setStoreId('');
            setStoreKey('');
            setWebhookSecret('');
          }
        }
        setPrivateLoaded(true);
      },
      (err) => {
        setPaymentError(translateFirestoreBillingError(err, 'payment'));
        setPrivateLoaded(true);
      },
    );
    return () => unsub();
  }, []);

  const hasSavedConnection = Boolean(
    savedPrivate?.apiBaseUrl ||
      savedPrivate?.webUrl ||
      savedPrivate?.storeId ||
      savedPrivate?.storeKey ||
      savedPrivate?.webhookSecret,
  );
  const isLocked = hasSavedConnection && !editing;
  const isReady = privateLoaded;
  const statusMeta = useMemo(
    () =>
      resolvePayVerifyStatusMeta({
        enabled: payVerifyEnabled,
        apiBaseUrl: payBaseUrl,
        webUrl: payWebUrl,
        storeId,
        storeKey,
        webhookSecret,
      }),
    [payVerifyEnabled, payBaseUrl, payWebUrl, storeId, storeKey, webhookSecret],
  );

  const hasUnsavedChanges = useMemo(() => {
    if (!hasSavedConnection) {
      // Fresh environment with no saved credentials yet
      return true;
    }
    if (editing) return true;
    const savedBase = (savedPrivate?.apiBaseUrl || '').trim();
    const savedWeb = (savedPrivate?.webUrl || '').trim();
    const savedEnabled = savedPrivate?.enabled === true;
    const savedId = (savedPrivate?.storeId || '').trim();
    const savedKey = (savedPrivate?.storeKey || '').trim();
    const savedHook = (savedPrivate?.webhookSecret || '').trim();
    return (
      payVerifyEnabled !== savedEnabled ||
      payBaseUrl.trim() !== savedBase ||
      payWebUrl.trim() !== savedWeb ||
      storeId.trim() !== savedId ||
      storeKey.trim() !== savedKey ||
      webhookSecret.trim() !== savedHook
    );
  }, [
    hasSavedConnection,
    editing,
    savedPrivate,
    payVerifyEnabled,
    payBaseUrl,
    payWebUrl,
    storeId,
    storeKey,
    webhookSecret,
  ]);

  const handleOpenEdit = () => {
    paymentDirtyRef.current = false;
    setPaymentError(null);
    setPaymentSavedNotice(null);
    setTestResult(null);
    setEditing(true);
  };

  const handleCancelEdit = () => {
    paymentDirtyRef.current = false;
    setPaymentError(null);
    if (savedPrivate) {
      setPayVerifyEnabled(savedPrivate.enabled === true);
      setPayBaseUrl(savedPrivate.apiBaseUrl || (IS_TEST ? '' : DEFAULT_PAYVERIFY_BASE_URL));
      setPayWebUrl(savedPrivate.webUrl || (IS_TEST ? '' : DEFAULT_PAYVERIFY_WEB_URL));
      setStoreId(savedPrivate.storeId || '');
      setStoreKey(savedPrivate.storeKey || '');
      setWebhookSecret(savedPrivate.webhookSecret || '');
    }
    setEditing(false);
  };

  const handleTogglePayVerifyEnabled = async (nextEnabled: boolean) => {
    setPaymentError(null);
    setPaymentSavedNotice(null);
    setTestResult(null);

    // Inside edit form or initial un-saved setup: update draft only until user saves
    if (!isLocked) {
      paymentDirtyRef.current = true;
      setPayVerifyEnabled(nextEnabled);
      return;
    }

    // Locked mode: persist toggle immediately to both privatePayverify and merchant-safe settings/payment
    const currentBase = (savedPrivate?.apiBaseUrl || '').trim();
    const currentWeb = (savedPrivate?.webUrl || '').trim();

    if (nextEnabled && (!isSafeHttpsUrl(currentBase) || !isSafeHttpsUrl(currentWeb))) {
      setPaymentError('চালু করার আগে PayVerify API Base URL ও Web URL পূরণ করে সংরক্ষণ করুন।');
      setEditing(true);
      setPayVerifyEnabled(true);
      paymentDirtyRef.current = true;
      return;
    }

    setTogglingEnabled(true);
    setPayVerifyEnabled(nextEnabled);
    try {
      // 1. Canonical Super-Admin + Worker source of truth
      await setDoc(doc(db, 'settings', 'privatePayverify'), {
        enabled: nextEnabled,
        apiBaseUrl: currentBase,
        webUrl: currentWeb,
        storeId: (savedPrivate?.storeId || '').trim().slice(0, 120),
        storeKey: (savedPrivate?.storeKey || '').trim().slice(0, 300),
        webhookSecret: (savedPrivate?.webhookSecret || '').trim().slice(0, 300),
        updatedAt: serverTimestamp(),
      });

      // 2. Sync non-secret merchant status & URLs (ZERO secrets; preserves supportWhatsApp)
      await setDoc(
        doc(db, 'settings', 'payment'),
        {
          payVerifyEnabled: nextEnabled,
          payBaseUrl: currentBase,
          payWebUrl: currentWeb,
          environment: APP_ENV,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      if (adminUser?.email) {
        const prevLabel = savedPrivate?.enabled === true ? 'চালু' : 'বন্ধ';
        const nextLabel = nextEnabled ? 'চালু' : 'বন্ধ';
        void logAdminAudit(db, {
          action: 'toggle_payverify_enabled',
          category: 'settings',
          targetType: 'settings',
          targetId: 'privatePayverify',
          targetLabel: `PayVerify ${IS_TEST ? 'TEST স্টোর' : 'প্রোডাকশন স্টোর'}`,
          details: `পরিবেশ: ${APP_ENV} · অবস্থা: ${prevLabel} → ${nextLabel}`,
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }

      setPaymentSavedNotice(
        nextEnabled ? 'PayVerify পেমেন্ট চালু করা হয়েছে।' : 'PayVerify পেমেন্ট বন্ধ করা হয়েছে।',
      );
      window.setTimeout(() => setPaymentSavedNotice(null), 3500);
    } catch (err) {
      setPayVerifyEnabled(savedPrivate?.enabled === true);
      setPaymentError(translateFirestoreBillingError(err, 'payment'));
    } finally {
      setTogglingEnabled(false);
    }
  };

  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentError(null);
    setPaymentSavedNotice(null);
    setTestResult(null);

    const cleanBase = payBaseUrl.trim().replace(/\/+$/, '').slice(0, 300);
    const cleanWeb = payWebUrl.trim().replace(/\/+$/, '').slice(0, 300);
    const cleanStoreId = storeId.trim().slice(0, 120);
    const cleanStoreKey = storeKey.trim().slice(0, 300);
    const cleanWebhookSecret = webhookSecret.trim().slice(0, 300);

    if (!isSafeHttpsUrl(cleanBase)) {
      setPaymentError('সঠিক https:// PayVerify API Base URL দিন।');
      return;
    }
    if (!isSafeHttpsUrl(cleanWeb)) {
      setPaymentError('সঠিক https:// PayVerify Web URL দিন।');
      return;
    }

    setSavingPayment(true);
    try {
      // 1. Store PayVerify config & secrets ONLY in Super-Admin-only settings/privatePayverify
      await setDoc(doc(db, 'settings', 'privatePayverify'), {
        enabled: payVerifyEnabled,
        apiBaseUrl: cleanBase,
        webUrl: cleanWeb,
        storeId: cleanStoreId,
        storeKey: cleanStoreKey,
        webhookSecret: cleanWebhookSecret,
        updatedAt: serverTimestamp(),
      });

      // 2. Merchant-safe payment status & URLs (ZERO secrets; preserves supportWhatsApp via merge:true)
      await setDoc(
        doc(db, 'settings', 'payment'),
        {
          payVerifyEnabled,
          payBaseUrl: cleanBase,
          payWebUrl: cleanWeb,
          environment: APP_ENV,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      // 3. Ensure any stray legacy secrets on settings/site or settings/paymentSecrets are removed
      void migrateLegacyPayVerifySettings(db, {
        appEnv: APP_ENV,
        defaultBaseUrl: IS_TEST ? '' : DEFAULT_PAYVERIFY_BASE_URL,
        defaultWebUrl: IS_TEST ? '' : DEFAULT_PAYVERIFY_WEB_URL,
      }).catch(() => {
        // Non-fatal background hygiene
      });

      if (adminUser?.email) {
        const prevMeta = resolvePayVerifyStatusMeta({
          enabled: savedPrivate?.enabled === true,
          apiBaseUrl: savedPrivate?.apiBaseUrl,
          webUrl: savedPrivate?.webUrl,
          storeId: savedPrivate?.storeId,
          storeKey: savedPrivate?.storeKey,
          webhookSecret: savedPrivate?.webhookSecret,
        });
        const nextMeta = resolvePayVerifyStatusMeta({
          enabled: payVerifyEnabled,
          apiBaseUrl: cleanBase,
          webUrl: cleanWeb,
          storeId: cleanStoreId,
          storeKey: cleanStoreKey,
          webhookSecret: cleanWebhookSecret,
        });
        void logAdminAudit(db, {
          action: 'update_payverify_connection',
          category: 'settings',
          targetType: 'settings',
          targetId: 'privatePayverify',
          targetLabel: `PayVerify ${IS_TEST ? 'TEST স্টোর' : 'প্রোডাকশন স্টোর'} সংযোগ`,
          details: `পরিবেশ: ${APP_ENV} · অবস্থা: ${prevMeta.labelBn} → ${nextMeta.labelBn} (কী মাস্ক ও লক করা হয়েছে)`,
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }

      paymentDirtyRef.current = false;
      setEditing(false);
      setPaymentSavedNotice('PayVerify সেটিংস নিরাপদে সংরক্ষণ ও লক করা হয়েছে।');
      window.setTimeout(() => setPaymentSavedNotice(null), 4000);
    } catch (err) {
      console.error('Failed to save payment settings');
      setPaymentSavedNotice(null);
      setPaymentError(translateFirestoreBillingError(err, 'payment'));
    } finally {
      setSavingPayment(false);
    }
  };

  const handleTestConnection = async () => {
    if (hasUnsavedChanges || testingConnection) return;

    setTestingConnection(true);
    setTestResult(null);
    setPaymentError(null);

    try {
      const idToken = adminAuth.currentUser ? await adminAuth.currentUser.getIdToken() : '';
      const result = await testWorkerPayVerifyConnection({
        workerUrl,
        environment: APP_ENV,
        payVerifyEnabled: savedPrivate?.enabled === true,
        payBaseUrl: savedPrivate?.apiBaseUrl || '',
        payWebUrl: savedPrivate?.webUrl || '',
        storeId: savedPrivate?.storeId || '',
        storeKeyPresent: Boolean(savedPrivate?.storeKey?.trim()),
        webhookSecretPresent: Boolean(savedPrivate?.webhookSecret?.trim()),
        idToken,
        isTestEnv: IS_TEST,
        isProdWorkerUrl: isProductionWorkerUrl(workerUrl),
      });
      setTestResult(result);
    } catch (err) {
      setTestResult({
        ok: false,
        timeLabel: new Intl.DateTimeFormat('bn-BD', {
          hour: 'numeric',
          minute: '2-digit',
          second: '2-digit',
        }).format(new Date()),
        message:
          err instanceof Error && err.message.trim()
            ? err.message.trim()
            : 'সংযোগ পরীক্ষা সম্পন্ন করা যায়নি।',
      });
    } finally {
      setTestingConnection(false);
    }
  };

  const billingWebhookUrl = workerUrl
    ? `${workerUrl.replace(/\/+$/, '')}/v1/billing/webhook`
    : '{workerUrl}/v1/billing/webhook';

  const handleCopyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(billingWebhookUrl);
      setCopiedWebhook(true);
      window.setTimeout(() => setCopiedWebhook(false), 2500);
    } catch {
      // Clipboard blocked in restricted frame
    }
  };

  return (
    <section id={id} className="scroll-mt-28 xona-glass p-6 sm:p-7 space-y-5">
      {/* Uniform Card Header: Eyebrow + Title + Live Status Badge */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <KeyRound className="h-4 w-4" strokeWidth={1.8} />
            <span>পেমেন্ট</span>
          </p>
          <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            PayVerify সংযোগ
          </h2>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed max-w-2xl">
            Store Key ও Webhook Secret শুধুমাত্র সুপার অ্যাডমিনের জন্য সংরক্ষিত ও লক থাকে এবং সার্ভার-সাইড Worker ভেরিফিকেশনে ব্যবহৃত হয়।
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${
            statusMeta.state === 'active'
              ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
              : statusMeta.state === 'configured'
                ? 'bg-[#E9A426]/16 text-[#8F5F09] dark:text-[#E9A426]'
                : 'bg-[#0E6B5C]/10 text-[#4C7169] dark:bg-[#FAF6F0]/10 dark:text-[#B9CFC9]'
          }`}
        >
          {statusMeta.state === 'active' ? (
            <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2} />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5" strokeWidth={2} />
          )}
          <span>
            {statusMeta.state === 'active'
              ? 'চালু'
              : statusMeta.state === 'configured'
                ? 'বন্ধ'
                : 'সংযোগ হয়নি'}
          </span>
        </span>
      </div>

      {!isReady ? (
        <div className="h-28 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-4">
            {/* Explicit Enable Toggle — Accessible role="switch" directly enables/disables */}
            <div className="flex items-center justify-between gap-4 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/65 px-4 py-3.5">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  PayVerify পেমেন্ট {payVerifyEnabled ? 'চালু' : 'বন্ধ'}
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  চালু থাকলে মার্চেন্ট বিলিংয়ে স্বয়ংক্রিয় মোবাইল ব্যাংকিং পেমেন্ট সচল হয়
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {togglingEnabled && (
                  <Loader2 className="h-4 w-4 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={payVerifyEnabled}
                  aria-label="PayVerify পেমেন্ট চালু বা বন্ধ করুন"
                  disabled={togglingEnabled || savingPayment}
                  onClick={() => void handleTogglePayVerifyEnabled(!payVerifyEnabled)}
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                    payVerifyEnabled
                      ? 'border-[#0E6B5C] bg-[#0E6B5C] dark:border-[#2FBF71] dark:bg-[#2FBF71]'
                      : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/15 dark:border-[#FAF6F0]/20 dark:bg-[#FAF6F0]/12'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      payVerifyEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            {paymentError && (
              <p className="text-xs sm:text-sm font-medium text-[#E4572E]" role="alert">
                {paymentError}
              </p>
            )}
            {paymentSavedNotice && (
              <p className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-[#177442] dark:text-[#7CE8AB]">
                <Check className="h-4 w-4 shrink-0" strokeWidth={2.2} />
                <span>{paymentSavedNotice}</span>
              </p>
            )}

            {isLocked ? (
              /* MASKED & LOCKED VIEW AFTER SAVE */
              <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    <Lock className="h-3.5 w-3.5" />
                    <span>সংরক্ষিত ও লক করা কানেকশন (মাস্ক করা)</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenEdit}
                    className="xona-btn-secondary px-3 py-1.5 text-xs cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>এডিট</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">
                        PayVerify API Base URL
                      </p>
                      {!savedPrivate?.apiBaseUrl && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedPrivate?.apiBaseUrl || 'সেট করা নেই'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">PayVerify Web URL</p>
                      {!savedPrivate?.webUrl && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedPrivate?.webUrl || 'সেট করা নেই'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">Store ID</p>
                      {!savedPrivate?.storeId && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedPrivate?.storeId ? maskSecretValue(savedPrivate.storeId, 4) : 'সেট করা নেই'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">
                        Store Key (সুরক্ষিত)
                      </p>
                      {!savedPrivate?.storeKey && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedPrivate?.storeKey
                        ? maskSecretValue(savedPrivate.storeKey, 4)
                        : 'সেট করা নেই'}
                    </p>
                  </div>
                  <div className="sm:col-span-2 rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">
                        Webhook Secret (সুরক্ষিত)
                      </p>
                      {!savedPrivate?.webhookSecret && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedPrivate?.webhookSecret
                        ? maskSecretValue(savedPrivate.webhookSecret, 4)
                        : 'সেট করা নেই'}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              /* EDITABLE FORM */
              <form onSubmit={handleSavePaymentSettings} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center gap-2 mb-1.5">
                      <label
                        htmlFor="pay-base-url"
                        className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
                      >
                        PayVerify API Base URL
                      </label>
                      {!payBaseUrl.trim() && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <input
                      id="pay-base-url"
                      type="url"
                      maxLength={300}
                      value={payBaseUrl}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setPayBaseUrl(e.target.value);
                      }}
                      placeholder={
                        IS_TEST
                          ? 'যেমন: https://pay-verify-test.workers.dev'
                          : `যেমন: ${DEFAULT_PAYVERIFY_BASE_URL}`
                      }
                      className="xona-input font-mono text-xs placeholder:italic placeholder:opacity-60"
                    />
                  </div>

                  <div>
                    <div className="flex items-center gap-2 mb-1.5">
                      <label
                        htmlFor="pay-web-url"
                        className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
                      >
                        PayVerify Web URL
                      </label>
                      {!payWebUrl.trim() && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <input
                      id="pay-web-url"
                      type="url"
                      maxLength={300}
                      value={payWebUrl}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setPayWebUrl(e.target.value);
                      }}
                      placeholder={
                        IS_TEST
                          ? 'যেমন: https://pay-verify-test.web.app'
                          : `যেমন: ${DEFAULT_PAYVERIFY_WEB_URL}`
                      }
                      className="xona-input font-mono text-xs placeholder:italic placeholder:opacity-60"
                    />
                  </div>

                  <div>
                    <div className="flex items-center gap-2 mb-1.5">
                      <label
                        htmlFor="pay-store-id"
                        className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
                      >
                        PayVerify Store ID
                      </label>
                      {!storeId.trim() && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <input
                      id="pay-store-id"
                      type="text"
                      maxLength={120}
                      value={storeId}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setStoreId(e.target.value);
                      }}
                      placeholder={IS_TEST ? 'যেমন: store_test_...' : 'যেমন: store_live_...'}
                      className="xona-input font-mono text-xs placeholder:italic placeholder:opacity-60"
                    />
                  </div>

                  <div>
                    <div className="flex items-center gap-2 mb-1.5">
                      <label
                        htmlFor="pay-store-key"
                        className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
                      >
                        PayVerify Store Key (সুরক্ষিত)
                      </label>
                      {!storeKey.trim() && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <input
                      id="pay-store-key"
                      type="password"
                      maxLength={300}
                      value={storeKey}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setStoreKey(e.target.value);
                      }}
                      placeholder={IS_TEST ? 'যেমন: pv_test_...' : 'যেমন: pv_live_...'}
                      className="xona-input font-mono text-xs placeholder:italic placeholder:opacity-60"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <div className="flex items-center gap-2 mb-1.5">
                      <label
                        htmlFor="pay-webhook-secret"
                        className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0]"
                      >
                        PayVerify Webhook Secret (সুরক্ষিত)
                      </label>
                      {!webhookSecret.trim() && (
                        <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                          খালি
                        </span>
                      )}
                    </div>
                    <input
                      id="pay-webhook-secret"
                      type="password"
                      maxLength={300}
                      value={webhookSecret}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setWebhookSecret(e.target.value);
                      }}
                      placeholder="যেমন: whsec_..."
                      className="xona-input font-mono text-xs placeholder:italic placeholder:opacity-60"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={savingPayment}
                    className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer disabled:opacity-55"
                  >
                    {savingPayment ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        <span>সংরক্ষণ হচ্ছে...</span>
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4" strokeWidth={2} />
                        <span>সংরক্ষণ ও লক করুন</span>
                      </>
                    )}
                  </button>

                  {hasSavedConnection && (
                    <button
                      type="button"
                      disabled={savingPayment}
                      onClick={handleCancelEdit}
                      className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
                    >
                      বাতিল
                    </button>
                  )}
                </div>
              </form>
            )}

            {/* Honest Server-Side Connection Test Bar */}
            <div className="pt-2 space-y-2.5">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={hasUnsavedChanges || testingConnection}
                  onClick={() => void handleTestConnection()}
                  className="xona-btn-secondary px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {testingConnection ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                      <span>টেস্ট হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Activity className="h-3.5 w-3.5" strokeWidth={2} />
                      <span>সংযোগ টেস্ট করুন</span>
                    </>
                  )}
                </button>

                {hasUnsavedChanges && (
                  <span className="text-xs font-medium text-[#8F5F09] dark:text-[#E9A426]">
                    আগে সংরক্ষণ করুন — তারপর সংযোগ পরীক্ষা করা যাবে
                  </span>
                )}
              </div>

              {testResult && (
                <div
                  role="status"
                  className={`rounded-2xl border px-4 py-3 text-xs space-y-1 ${
                    testResult.ok
                      ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
                      : 'border-[#E4572E]/45 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 font-semibold">
                      {testResult.ok ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                      ) : (
                        <XCircle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={2} />
                      )}
                      <span>{testResult.message}</span>
                    </div>
                    <span className="text-[11px] opacity-85 tabular-nums shrink-0">
                      {testResult.timeLabel}
                    </span>
                  </div>
                  {testResult.detail && (
                    <p className="font-mono text-[11px] pl-6 opacity-85 break-all">
                      {testResult.detail}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Copyable Worker Webhook URL & Secrets Note */}
          <div className="lg:col-span-5 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/65 p-5 space-y-4">
            <div>
              <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                PayVerify Webhook URL
              </p>
              <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                নিচের ঠিকানাটি কপি করে আপনার PayVerify স্টোর ড্যাশবোর্ডে Webhook URL হিসেবে দিন:
              </p>
            </div>

            <div className="rounded-xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-[#FAF6F0]/90 dark:bg-[#0A2E27]/80 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <code className="font-mono text-xs text-[#06231E] dark:text-[#FAF6F0] break-all select-all">
                {billingWebhookUrl}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyWebhook()}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 px-2.5 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/20 cursor-pointer shrink-0"
              >
                {copiedWebhook ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.2} />
                    <span>কপি</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                    <span>কপি</span>
                  </>
                )}
              </button>
            </div>

            <div className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#355952] dark:text-[#B9CFC9] space-y-1.5 leading-relaxed">
              <p className="inline-flex items-center gap-1.5 font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                <Lock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                <span>সুরক্ষিত সংরক্ষণ নীতি</span>
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/85">
                সব কী শুধুমাত্র এই অ্যাডমিন প্যানেল থেকে একবার সংরক্ষণ করা হয় ও লক থাকে। মার্চেন্ট প্যানেল কখনোই PayVerify নাম বা কোনো সিক্রেট কী দেখতে পায় না।
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
