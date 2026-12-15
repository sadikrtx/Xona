import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  MessageCircle,
  Pencil,
  Save,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { logAdminAudit } from '../../lib/adminOpsUtils';
import {
  DEFAULT_PAYVERIFY_BASE_URL,
  DEFAULT_PAYVERIFY_WEB_URL,
  isSafeHttpsUrl,
  translateFirestoreBillingError,
} from '../../lib/billingUtils';
import { ACTIVE_FIREBASE_PROJECT_ID, APP_ENV, IS_TEST } from '../../lib/environment';
import { adminDb as db } from '../../lib/firebase';
import { maskSecretValue } from '../../lib/supportAssistantUtils';
import type { PaymentSettings, PayVerifyConnectionSecrets } from '../../types/xona';

export function PayVerifyConnectionCard() {
  const { adminUser } = useAuth();
  const { workerUrl } = useSiteSettings();

  const [paymentLoaded, setPaymentLoaded] = useState(false);
  const [secretsLoaded, setSecretsLoaded] = useState(false);

  const [savedPayment, setSavedPayment] = useState<PaymentSettings | null>(null);
  const [savedSecrets, setSavedSecrets] = useState<PayVerifyConnectionSecrets | null>(null);

  const [editing, setEditing] = useState(false);
  const [payVerifyEnabled, setPayVerifyEnabled] = useState(false);
  const [payBaseUrl, setPayBaseUrl] = useState(DEFAULT_PAYVERIFY_BASE_URL);
  const [payWebUrl, setPayWebUrl] = useState(DEFAULT_PAYVERIFY_WEB_URL);
  const [supportWhatsApp, setSupportWhatsApp] = useState('');
  const [storeId, setStoreId] = useState('');
  const [storeKey, setStoreKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');

  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSavedNotice, setPaymentSavedNotice] = useState(false);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const paymentDirtyRef = useRef(false);

  // 1. Subscribe to settings/payment (non-secret status & URLs)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'payment'),
      (snap) => {
        if (!paymentDirtyRef.current) {
          if (snap.exists()) {
            const data = snap.data() as PaymentSettings;
            setSavedPayment(data);
            setPayVerifyEnabled(data.payVerifyEnabled === true);
            setPayBaseUrl(
              typeof data.payBaseUrl === 'string' && data.payBaseUrl.trim()
                ? data.payBaseUrl.trim()
                : DEFAULT_PAYVERIFY_BASE_URL,
            );
            setPayWebUrl(
              typeof data.payWebUrl === 'string' && data.payWebUrl.trim()
                ? data.payWebUrl.trim()
                : DEFAULT_PAYVERIFY_WEB_URL,
            );
            setSupportWhatsApp(
              typeof data.supportWhatsApp === 'string' ? data.supportWhatsApp : '',
            );
          } else {
            setSavedPayment(null);
            setPayVerifyEnabled(false);
            setPayBaseUrl(IS_TEST ? '' : DEFAULT_PAYVERIFY_BASE_URL);
            setPayWebUrl(IS_TEST ? '' : DEFAULT_PAYVERIFY_WEB_URL);
            setSupportWhatsApp('');
          }
        }
        setPaymentLoaded(true);
      },
      (err) => {
        setPaymentError(translateFirestoreBillingError(err, 'payment'));
        setPaymentLoaded(true);
      },
    );
    return () => unsub();
  }, []);

  // 2. Subscribe to Super Admin-only settings/paymentSecrets (NEVER readable by merchants)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'settings', 'paymentSecrets'),
      (snap) => {
        if (!paymentDirtyRef.current) {
          if (snap.exists()) {
            const data = snap.data() as PayVerifyConnectionSecrets;
            setSavedSecrets(data);
            setStoreId(typeof data.storeId === 'string' ? data.storeId : '');
            setStoreKey(typeof data.storeKey === 'string' ? data.storeKey : '');
            setWebhookSecret(typeof data.webhookSecret === 'string' ? data.webhookSecret : '');
          } else {
            setSavedSecrets(null);
            setStoreId('');
            setStoreKey('');
            setWebhookSecret('');
          }
        }
        setSecretsLoaded(true);
      },
      () => {
        setSecretsLoaded(true);
      },
    );
    return () => unsub();
  }, []);

  const hasSavedConnection = Boolean(
    savedPayment?.payBaseUrl ||
      savedSecrets?.storeId ||
      savedSecrets?.storeKey ||
      savedSecrets?.webhookSecret,
  );
  const isLocked = hasSavedConnection && !editing;
  const isReady = paymentLoaded && secretsLoaded;

  const handleOpenEdit = () => {
    paymentDirtyRef.current = false;
    setPaymentError(null);
    setPaymentSavedNotice(false);
    setEditing(true);
  };

  const handleCancelEdit = () => {
    paymentDirtyRef.current = false;
    setPaymentError(null);
    if (savedPayment) {
      setPayVerifyEnabled(savedPayment.payVerifyEnabled === true);
      setPayBaseUrl(savedPayment.payBaseUrl || (IS_TEST ? '' : DEFAULT_PAYVERIFY_BASE_URL));
      setPayWebUrl(savedPayment.payWebUrl || (IS_TEST ? '' : DEFAULT_PAYVERIFY_WEB_URL));
      setSupportWhatsApp(savedPayment.supportWhatsApp || '');
    }
    if (savedSecrets) {
      setStoreId(savedSecrets.storeId || '');
      setStoreKey(savedSecrets.storeKey || '');
      setWebhookSecret(savedSecrets.webhookSecret || '');
    }
    setEditing(false);
  };

  const handleSavePaymentSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentError(null);
    setPaymentSavedNotice(false);

    const cleanBase = payBaseUrl.trim().replace(/\/+$/, '');
    const cleanWeb = payWebUrl.trim().replace(/\/+$/, '');
    const cleanSupport = supportWhatsApp.trim().slice(0, 30);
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
      // 1. Merchant-safe payment status & URLs (ZERO keys)
      await setDoc(
        doc(db, 'settings', 'payment'),
        {
          payVerifyEnabled,
          payBaseUrl: cleanBase,
          payWebUrl: cleanWeb,
          supportWhatsApp: cleanSupport || null,
          environment: APP_ENV,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      // 2. Super Admin-only private store credentials (strictly blocked from merchants in firestore.rules)
      await setDoc(
        doc(db, 'settings', 'paymentSecrets'),
        {
          environment: APP_ENV,
          storeId: cleanStoreId,
          storeKey: cleanStoreKey,
          webhookSecret: cleanWebhookSecret,
          updatedByEmail: adminUser?.email || null,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      if (adminUser?.email) {
        void logAdminAudit(db, {
          action: 'update_payverify_connection',
          category: 'settings',
          targetType: 'settings',
          targetId: 'payment',
          targetLabel: `PayVerify ${IS_TEST ? 'TEST স্টোর' : 'প্রোডাকশন স্টোর'} সংযোগ`,
          details: `পরিবেশ: ${APP_ENV} · সক্রিয়: ${payVerifyEnabled ? 'চালু' : 'বন্ধ'} (কী মাস্ক ও লক করা হয়েছে)`,
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }

      paymentDirtyRef.current = false;
      setEditing(false);
      setPaymentSavedNotice(true);
      window.setTimeout(() => setPaymentSavedNotice(false), 4000);
    } catch (err) {
      console.error('Failed to save payment settings:', err);
      setPaymentSavedNotice(false);
      setPaymentError(translateFirestoreBillingError(err, 'payment'));
    } finally {
      setSavingPayment(false);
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
    <section className="xona-glass p-6 sm:p-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-1.5">
            <KeyRound className="h-4 w-4" strokeWidth={1.8} />
            <span className="text-xs font-semibold">
              PayVerify গেটওয়ে সংযোগ · {IS_TEST ? 'TEST স্টোর' : 'প্রোডাকশন স্টোর'} ({ACTIVE_FIREBASE_PROJECT_ID})
            </span>
          </div>
          <h2 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            পেমেন্ট ও ওয়েবহুক সেটিংস
          </h2>
          <p className="mt-1.5 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
            {IS_TEST
              ? 'এখানে শুধুমাত্র TEST পরিবেশের PayVerify টেস্ট স্টোর সংযোগ সংরক্ষিত থাকবে — এটি কখনোই প্রোডাকশন স্টোর বা রিয়েল পেমেন্টের সাথে মিশবে না। সংরক্ষণের পর সব কী মাস্ক ও লক থাকে।'
              : 'PayVerify প্রোডাকশন স্টোরের Store Key ও Webhook Secret শুধুমাত্র সুপার অ্যাডমিনের জন্য সংরক্ষিত ও লক থাকে এবং Worker সিক্রেটে (wrangler secret put) ব্যবহৃত হয় — মার্চেন্টরা কখনোই কী দেখতে পায় না।'}
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs font-semibold shrink-0">
          {payVerifyEnabled ? (
            <span className="inline-flex items-center gap-1.5 text-[#2FBF71]">
              <ShieldCheck className="h-4 w-4" strokeWidth={2} />
              <span>PayVerify চালু আছে</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[#E9A426]">
              <ShieldAlert className="h-4 w-4" strokeWidth={2} />
              <span>PayVerify বন্ধ আছে</span>
            </span>
          )}
        </div>
      </div>

      {!isReady ? (
        <div className="h-28 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 animate-pulse" />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-4">
            {paymentError && (
              <p className="text-sm text-[#E4572E]" role="alert">
                {paymentError}
              </p>
            )}
            {paymentSavedNotice && (
              <p className="inline-flex items-center gap-1.5 text-sm text-[#2FBF71]">
                <Check className="h-4 w-4" strokeWidth={2.2} />
                <span>পেমেন্ট সেটিংস নিরাপদে সংরক্ষণ ও লক করা হয়েছে।</span>
              </p>
            )}

            {isLocked ? (
              /* MASKED & LOCKED VIEW AFTER SAVE */
              <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-4 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    <Lock className="h-3.5 w-3.5" />
                    <span>
                      সংরক্ষিত ও লক করা {IS_TEST ? 'TEST' : 'প্রোডাকশন'} স্টোর কানেকশন (মাস্ক করা)
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenEdit}
                    className="xona-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    <span>এডিট</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">PayVerify API Base URL</p>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedPayment?.payBaseUrl || 'সেট করা নেই'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">PayVerify Web URL</p>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedPayment?.payWebUrl || 'সেট করা নেই'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">
                      Store ID ({IS_TEST ? 'TEST' : 'প্রোডাকশন'})
                    </p>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedSecrets?.storeId ? maskSecretValue(savedSecrets.storeId, 4) : 'সেট করা নেই'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">Store Key (সুরক্ষিত)</p>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedSecrets?.storeKey ? maskSecretValue(savedSecrets.storeKey, 4) : 'Worker সিক্রেটে সেট'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">Webhook Secret (সুরক্ষিত)</p>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedSecrets?.webhookSecret ? maskSecretValue(savedSecrets.webhookSecret, 4) : 'Worker সিক্রেটে সেট'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                    <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">সাপোর্ট WhatsApp</p>
                    <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                      {savedPayment?.supportWhatsApp || 'সেট করা নেই'}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              /* EDITABLE FORM */
              <form onSubmit={handleSavePaymentSettings} className="space-y-4">
                <label className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/65 px-4 py-3.5 cursor-pointer">
                  <div>
                    <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                      PayVerify অনলাইন পেমেন্ট চালু করুন
                    </p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      চালু করলে কাস্টমাররা বিলিং ট্যাব থেকে সরাসরি মোবাইল ব্যাংকিং রিচার্জ করতে পারবেন
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={payVerifyEnabled}
                    onChange={(e) => {
                      paymentDirtyRef.current = true;
                      setPayVerifyEnabled(e.target.checked);
                    }}
                    className="h-5 w-5 accent-[#0E6B5C] dark:accent-[#E9A426] cursor-pointer"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="pay-base-url"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      PayVerify API Base URL
                    </label>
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
                          ? 'https://pay-verify-test.example.workers.dev'
                          : DEFAULT_PAYVERIFY_BASE_URL
                      }
                      className="xona-input font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="pay-web-url"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      PayVerify Web URL
                    </label>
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
                        IS_TEST ? 'https://pay-verify-test.web.app' : DEFAULT_PAYVERIFY_WEB_URL
                      }
                      className="xona-input font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="pay-store-id"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      PayVerify Store ID ({IS_TEST ? 'TEST স্টোর' : 'প্রোডাকশন স্টোর'})
                    </label>
                    <input
                      id="pay-store-id"
                      type="text"
                      maxLength={120}
                      value={storeId}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setStoreId(e.target.value);
                      }}
                      placeholder={IS_TEST ? 'store_test_...' : 'store_live_...'}
                      className="xona-input font-mono text-xs"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="pay-store-key"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      PayVerify Store Key (সুরক্ষিত)
                    </label>
                    <input
                      id="pay-store-key"
                      type="password"
                      maxLength={300}
                      value={storeKey}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setStoreKey(e.target.value);
                      }}
                      placeholder={IS_TEST ? 'pv_test_...' : 'pv_live_...'}
                      className="xona-input font-mono text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="pay-webhook-secret"
                      className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      PayVerify Webhook Secret (সুরক্ষিত)
                    </label>
                    <input
                      id="pay-webhook-secret"
                      type="password"
                      maxLength={300}
                      value={webhookSecret}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setWebhookSecret(e.target.value);
                      }}
                      placeholder="whsec_..."
                      className="xona-input font-mono text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="pay-support-whatsapp"
                    className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    সাপোর্ট WhatsApp নাম্বার (ঐচ্ছিক — সবসময় এডিটযোগ্য)
                  </label>
                  <div className="relative">
                    <MessageCircle
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#4C7169] dark:text-[#B9CFC9]"
                      strokeWidth={1.8}
                    />
                    <input
                      id="pay-support-whatsapp"
                      type="text"
                      maxLength={30}
                      value={supportWhatsApp}
                      onChange={(e) => {
                        paymentDirtyRef.current = true;
                        setSupportWhatsApp(e.target.value);
                      }}
                      placeholder="01XXXXXXXXX"
                      className="xona-input pl-10 font-mono text-sm"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={savingPayment}
                    className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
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
          </div>

          {/* Copyable Worker Webhook URL & Secrets Note */}
          <div className="lg:col-span-5 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/65 p-5 space-y-4">
            <div>
              <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                PayVerify-তে বসানোর Webhook URL ({IS_TEST ? 'TEST' : 'প্রোডাকশন'})
              </p>
              <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                নিচের ঠিকানাটি কপি করে আপনার PayVerify {IS_TEST ? 'টেস্ট স্টোর' : 'মার্চেন্ট'} ড্যাশবোর্ডে Webhook URL হিসেবে দিন:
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
              <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                Worker Secrets চেকলিস্ট ({IS_TEST ? 'TEST Worker' : 'Production Worker'}):
              </p>
              <p className="font-mono">PAYVERIFY_STORE_KEY</p>
              <p className="font-mono">PAYVERIFY_WEBHOOK_SECRET</p>
              <p className="font-mono">PAYVERIFY_BASE_URL · PAYVERIFY_WEB_URL</p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80">
                সব পেমেন্ট স্বয়ংক্রিয়ভাবে কেবল সার্ভার-সাইড webhook ভেরিফিকেশনের পরই মিনিট ক্রেডিট করবে।
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
