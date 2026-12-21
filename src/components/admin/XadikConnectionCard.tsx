import React, { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Headphones,
  KeyRound,
  Loader2,
  Lock,
  Pencil,
  Save,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { doc, getDoc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { logAdminAudit } from '../../lib/adminOpsUtils';
import { formatBnNumber, isSafeHttpsUrl } from '../../lib/billingUtils';
import { APP_ENV } from '../../lib/environment';
import { adminDb } from '../../lib/firebase';
import {
  maskSecretValue,
  provisionSupportAssistantTenant,
} from '../../lib/supportAssistantUtils';
import {
  DEFAULT_SUPPORT_CALL_CAP_MINUTES,
  SUPPORT_TENANT_ID,
  SUPPORT_WIDGET_KEY,
} from '../../lib/supportKnowledge';
import type { SupportPublicStatus, XadikSupportAdminSettings } from '../../types/xona';

export function XadikConnectionCard({ id = 'settings-xadik' }: { id?: string }) {
  const { adminUser } = useAuth();
  const { siteName, workerUrl, trialMinutes } = useSiteSettings();

  const [loading, setLoading] = useState(true);
  const [savedConfig, setSavedConfig] = useState<XadikSupportAdminSettings | null>(null);
  const [publicStatus, setPublicStatus] = useState<SupportPublicStatus | null>(null);

  // Editable form state
  const [editing, setEditing] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [xadikApiUrl, setXadikApiUrl] = useState('');
  const [xadikWidgetKey, setXadikWidgetKey] = useState('');
  const [xadikApiKey, setXadikApiKey] = useState('');
  const [callCapMinutes, setCallCapMinutes] = useState(DEFAULT_SUPPORT_CALL_CAP_MINUTES);

  const [saving, setSaving] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [testResult, setTestResult] = useState<{
    type: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    const unsubSecret = onSnapshot(
      doc(adminDb, 'settings', 'xadikSupport'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as XadikSupportAdminSettings;
          setSavedConfig(data);
          setEnabled(Boolean(data.enabled));
          setXadikApiUrl(data.xadikApiUrl || '');
          setXadikWidgetKey(data.xadikWidgetKey || '');
          setXadikApiKey(data.xadikApiKey || '');
          setCallCapMinutes(
            typeof data.supportCallCapMinutes === 'number' && data.supportCallCapMinutes > 0
              ? data.supportCallCapMinutes
              : DEFAULT_SUPPORT_CALL_CAP_MINUTES,
          );
          setEditing(false);
        } else {
          setSavedConfig(null);
          setEditing(true);
        }
        setLoading(false);
      },
      () => {
        setLoading(false);
      },
    );

    const unsubStatus = onSnapshot(
      doc(adminDb, 'settings', 'supportStatus'),
      (snap) => {
        if (snap.exists()) {
          setPublicStatus(snap.data() as SupportPublicStatus);
        } else {
          setPublicStatus(null);
        }
      },
      () => undefined,
    );

    return () => {
      unsubSecret();
      unsubStatus();
    };
  }, []);

  const hasSavedSecrets = Boolean(
    savedConfig &&
      (savedConfig.xadikApiUrl || savedConfig.xadikWidgetKey || savedConfig.xadikApiKey),
  );
  const isLocked = hasSavedSecrets && !editing;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminUser?.email) return;

    const cleanUrl = xadikApiUrl.trim().replace(/\/+$/, '');
    if (cleanUrl && !isSafeHttpsUrl(cleanUrl)) {
      setFeedback({
        type: 'err',
        text: 'XADIK API / Worker URL অবশ্যই বৈধ https:// ঠিকানা হতে হবে।',
      });
      return;
    }

    const safeCap = Math.max(1, Math.min(15, Math.round(Number(callCapMinutes) || 5)));
    const supportTenantId =
      publicStatus?.supportTenantId || savedConfig?.supportTenantId || SUPPORT_TENANT_ID;
    const supportWidgetKey =
      publicStatus?.supportWidgetKey || savedConfig?.supportWidgetKey || SUPPORT_WIDGET_KEY;
    const chatReady = Boolean(enabled && (cleanUrl || xadikWidgetKey.trim() || xadikApiKey.trim()));

    setSaving(true);
    setFeedback(null);
    try {
      // 1. Private Super Admin-only connection doc (strictly blocked from merchants in firestore.rules)
      await setDoc(
        doc(adminDb, 'settings', 'xadikSupport'),
        {
          enabled,
          xadikApiUrl: cleanUrl,
          xadikWidgetKey: xadikWidgetKey.trim().slice(0, 200),
          xadikApiKey: xadikApiKey.trim().slice(0, 300),
          supportTenantId,
          supportWidgetKey,
          supportCallCapMinutes: safeCap,
          environment: APP_ENV,
          updatedByEmail: adminUser.email,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      // 2. Merchant-safe public status doc (ZERO keys, ZERO XADIK URL)
      await setDoc(
        doc(adminDb, 'settings', 'supportStatus'),
        {
          chatEnabled: chatReady,
          voiceEnabled: Boolean(publicStatus?.voiceEnabled),
          supportTenantId,
          supportWidgetKey,
          callCapMinutes: safeCap,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      void logAdminAudit(adminDb, {
        action: 'update_xadik_support_connection',
        category: 'settings',
        targetType: 'settings',
        targetId: 'xadikSupport',
        targetLabel: 'XADIK AI সাপোর্ট কানেকশন',
        details: `চ্যাট: ${chatReady ? 'চালু' : 'বন্ধ'} · কল সীমা: ${formatBnNumber(safeCap)} মিনিট (কী মাস্ক ও লক করা হয়েছে)`,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });

      setEditing(false);
      setFeedback({
        type: 'ok',
        text: 'XADIK AI কানেকশন নিরাপদে সংরক্ষণ ও লক করা হয়েছে। মার্চেন্ট প্যানেল কখনোই কী বা URL দেখতে পাবে না।',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'সংরক্ষণ করা যায়নি।',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleProvisionVoiceSupport = async () => {
    if (!adminUser?.email || provisioning) return;
    setProvisioning(true);
    setFeedback(null);
    try {
      const res = await provisionSupportAssistantTenant(adminDb, {
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
        siteName,
        trialMinutes,
        callCapMinutes,
        chatEnabled: Boolean(publicStatus?.chatEnabled),
      });
      setFeedback({
        type: 'ok',
        text: `ফ্রি মার্চেন্ট ভয়েস সাপোর্ট চালু হয়েছে (${res.supportWidgetKey} · ${formatBnNumber(res.knowledgeCount)}টি বাংলা গাইড সিড সম্পন্ন)।`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'ভয়েস সাপোর্ট চালু করা যায়নি।',
      });
    } finally {
      setProvisioning(false);
    }
  };

  const handleToggleVoiceEnabled = async (nextVoice: boolean) => {
    if (!adminUser?.email || provisioning) return;
    if (nextVoice) {
      await handleProvisionVoiceSupport();
      return;
    }
    setProvisioning(true);
    setFeedback(null);
    try {
      await setDoc(
        doc(adminDb, 'settings', 'supportStatus'),
        {
          voiceEnabled: false,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      void logAdminAudit(adminDb, {
        action: 'disable_xadik_voice_support',
        category: 'settings',
        targetType: 'settings',
        targetId: 'supportStatus',
        targetLabel: 'XADIK AI ফ্রি ভয়েস সাপোর্ট',
        details: 'চালু → বন্ধ করা হয়েছে',
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });
      setFeedback({
        type: 'ok',
        text: 'ফ্রি মার্চেন্ট ভয়েস সাপোর্ট বন্ধ করা হয়েছে।',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'ভয়েস সাপোর্ট বন্ধ করা যায়নি।',
      });
    } finally {
      setProvisioning(false);
    }
  };

  const handleToggleChatEnabled = async (nextChat: boolean) => {
    setEnabled(nextChat);
    if (!hasSavedSecrets || editing || !adminUser?.email) return;
    try {
      await setDoc(
        doc(adminDb, 'settings', 'xadikSupport'),
        { enabled: nextChat, updatedByEmail: adminUser.email, updatedAt: serverTimestamp() },
        { merge: true },
      );
      const ready = Boolean(
        nextChat &&
          (savedConfig?.xadikApiUrl || savedConfig?.xadikWidgetKey || savedConfig?.xadikApiKey),
      );
      await setDoc(
        doc(adminDb, 'settings', 'supportStatus'),
        { chatEnabled: ready, updatedAt: serverTimestamp() },
        { merge: true },
      );
      setFeedback({
        type: 'ok',
        text: nextChat ? 'চ্যাট সাপোর্ট চালু করা হয়েছে।' : 'চ্যাট সাপোর্ট বন্ধ করা হয়েছে।',
      });
    } catch (err) {
      setEnabled(!nextChat);
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'চ্যাট টগল আপডেট করা যায়নি।',
      });
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const checks: string[] = [];
      let hasWarn = false;

      // 1. Verify Voice Support public widget doc in Firestore
      const widgetKey = publicStatus?.supportWidgetKey || SUPPORT_WIDGET_KEY;
      const widgetSnap = await getDoc(doc(adminDb, 'publicWidgets', widgetKey));
      if (widgetSnap.exists() && widgetSnap.data()?.enabled !== false) {
        checks.push('ভয়েস সাপোর্ট উইজেট প্রস্তুত');
      } else {
        hasWarn = true;
        checks.push('ভয়েস সাপোর্ট এখনো চালু করা হয়নি');
      }

      // 2. Ping Xona Brain Worker support chat proxy health (or base /health)
      const base = (workerUrl || '').trim().replace(/\/+$/, '');
      if (isSafeHttpsUrl(base)) {
        const res = await fetch(`${base}/v1/support/health`, { method: 'GET' }).catch(() => null);
        if (res && res.ok) {
          checks.push('XADIK চ্যাট প্রক্সি সচল (200)');
        } else {
          const fallback = await fetch(`${base}/health`, { method: 'GET' }).catch(() => null);
          if (fallback && fallback.ok) {
            hasWarn = true;
            checks.push('Worker সচল, তবে /v1/support/chat রুট এখনো যুক্ত হয়নি');
          } else {
            hasWarn = true;
            checks.push('Worker সংযোগ পাওয়া যায়নি');
          }
        }
      } else {
        hasWarn = true;
        checks.push('Worker URL সেট করা নেই');
      }

      setTestResult({
        type: hasWarn ? 'warn' : 'ok',
        text: checks.join(' · '),
      });
    } catch {
      setTestResult({
        type: 'err',
        text: 'সংযোগ টেস্ট সম্পন্ন করা যায়নি।',
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section id={id} className="scroll-mt-28 xona-glass p-6 sm:p-7 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <Headphones className="h-4 w-4" strokeWidth={1.8} />
            <span>কানেকশন</span>
          </p>
          <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            XADIK AI সাপোর্ট সংযোগ
          </h2>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            সংরক্ষণের পর API কী ও URL মাস্ক ও লক থাকে — মার্চেন্ট প্যানেল কখনোই কী দেখতে পায় না।
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span
            className={`rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap ${
              !hasSavedSecrets && !publicStatus?.voiceEnabled
                ? 'bg-[#0E6B5C]/10 text-[#4C7169] dark:bg-[#FAF6F0]/10 dark:text-[#B9CFC9]'
                : publicStatus?.chatEnabled || publicStatus?.voiceEnabled
                  ? 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
                  : 'bg-[#E9A426]/16 text-[#8F5F09] dark:text-[#E9A426]'
            }`}
          >
            {!hasSavedSecrets && !publicStatus?.voiceEnabled
              ? 'সংযোগ হয়নি'
              : publicStatus?.chatEnabled || publicStatus?.voiceEnabled
                ? 'চালু'
                : 'বন্ধ'}
          </span>
        </div>
      </div>

      {/* Unified Direct Toggles Row: চ্যাট ও ভয়েস (no duplicate 1-click button) */}
      {!loading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                চ্যাট সাপোর্ট ({enabled ? 'চালু' : 'বন্ধ'})
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                মার্চেন্ট প্যানেল AI চ্যাট
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="XADIK AI চ্যাট চালু বা বন্ধ করুন"
              onClick={() => void handleToggleChatEnabled(!enabled)}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                enabled
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] dark:border-[#2FBF71] dark:bg-[#2FBF71]'
                  : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/15 dark:border-[#FAF6F0]/20 dark:bg-[#FAF6F0]/12'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ফ্রি ভয়েস সাপোর্ট ({publicStatus?.voiceEnabled ? 'চালু' : 'বন্ধ'})
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {provisioning ? 'আপডেট হচ্ছে...' : 'মার্চেন্ট ভয়েস গাইড'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              disabled={provisioning}
              aria-checked={Boolean(publicStatus?.voiceEnabled)}
              aria-label="ফ্রি ভয়েস সাপোর্ট চালু বা বন্ধ করুন"
              onClick={() => void handleToggleVoiceEnabled(!publicStatus?.voiceEnabled)}
              className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                publicStatus?.voiceEnabled
                  ? 'border-[#0E6B5C] bg-[#0E6B5C] dark:border-[#2FBF71] dark:bg-[#2FBF71]'
                  : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/15 dark:border-[#FAF6F0]/20 dark:bg-[#FAF6F0]/12'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  publicStatus?.voiceEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
              : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B43415] dark:text-[#FF9D82]'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {testResult && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-semibold flex items-center gap-2 ${
            testResult.type === 'ok'
              ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
              : testResult.type === 'warn'
                ? 'border-[#E9A426]/45 bg-[#E9A426]/12 text-[#8F5F09] dark:text-[#FFE094]'
                : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B43415] dark:text-[#FF9D82]'
          }`}
        >
          <Activity className="h-4 w-4 shrink-0" />
          <span>{testResult.text}</span>
        </div>
      )}

      {loading ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#4C7169]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>কানেকশন তথ্য লোড হচ্ছে…</span>
        </div>
      ) : isLocked ? (
        /* MASKED & LOCKED VIEW AFTER SAVE */
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                <Lock className="h-3.5 w-3.5" />
                <span>সংরক্ষিত ও লক করা কানেকশন (মাস্ক করা)</span>
              </span>
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="xona-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>এডিট</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">XADIK API URL</p>
                  {!savedConfig?.xadikApiUrl && (
                    <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                      খালি
                    </span>
                  )}
                </div>
                <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {savedConfig?.xadikApiUrl
                    ? maskSecretValue(savedConfig.xadikApiUrl, 6)
                    : 'সেট করা নেই'}
                </p>
              </div>
              <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">XADIK Widget Key</p>
                  {!savedConfig?.xadikWidgetKey && (
                    <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                      খালি
                    </span>
                  )}
                </div>
                <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {savedConfig?.xadikWidgetKey
                    ? maskSecretValue(savedConfig.xadikWidgetKey, 4)
                    : 'সেট করা নেই'}
                </p>
              </div>
              <div className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">XADIK API Key</p>
                  {!savedConfig?.xadikApiKey && (
                    <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                      খালি
                    </span>
                  )}
                </div>
                <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {savedConfig?.xadikApiKey
                    ? maskSecretValue(savedConfig.xadikApiKey, 4)
                    : 'সেট করা নেই'}
                </p>
              </div>
            </div>

            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
              ভয়েস সাপোর্ট কল সীমা: সর্বোচ্চ {formatBnNumber(callCapMinutes)} মিনিট/কল · ডেডিকেটেড ব্যবসা আইডি:{' '}
              <span className="font-mono">{publicStatus?.supportTenantId || SUPPORT_TENANT_ID}</span>
            </p>
          </div>
        </div>
      ) : (
        /* EDITABLE FORM */
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  XADIK AI Worker / API URL
                </label>
                {!xadikApiUrl.trim() && (
                  <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                    খালি
                  </span>
                )}
              </div>
              <input
                type="url"
                value={xadikApiUrl}
                onChange={(e) => setXadikApiUrl(e.target.value)}
                placeholder="যেমন: https://xadik-support.workers.dev"
                className="xona-input text-xs font-mono placeholder:italic placeholder:opacity-60"
              />
            </div>

            <div>
              <div className="flex items-center gap-2 mb-1">
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  XADIK Widget / Bot Key
                </label>
                {!xadikWidgetKey.trim() && (
                  <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                    খালি
                  </span>
                )}
              </div>
              <input
                type="password"
                value={xadikWidgetKey}
                onChange={(e) => setXadikWidgetKey(e.target.value)}
                placeholder="যেমন: xdk_widget_..."
                className="xona-input text-xs font-mono placeholder:italic placeholder:opacity-60"
              />
            </div>

            <div>
              <div className="flex items-center gap-2 mb-1">
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  <span className="inline-flex items-center gap-1">
                    <KeyRound className="h-3.5 w-3.5 text-[#E9A426]" />
                    XADIK API Key (সুরক্ষিত)
                  </span>
                </label>
                {!xadikApiKey.trim() && (
                  <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                    খালি
                  </span>
                )}
              </div>
              <input
                type="password"
                value={xadikApiKey}
                onChange={(e) => setXadikApiKey(e.target.value)}
                placeholder="যেমন: xdk_live_..."
                className="xona-input text-xs font-mono placeholder:italic placeholder:opacity-60"
              />
            </div>

            <div>
              <div className="flex items-center gap-2 mb-1">
                <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                  ফ্রি ভয়েস সাপোর্ট কল সীমা (মিনিট/কল)
                </label>
                {!publicStatus?.voiceEnabled && (
                  <span className="rounded-md bg-[#0E6B5C]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                    ভয়েস বন্ধ
                  </span>
                )}
              </div>
              <input
                type="number"
                min={1}
                max={15}
                disabled={!publicStatus?.voiceEnabled}
                value={callCapMinutes}
                onChange={(e) => setCallCapMinutes(Number(e.target.value))}
                placeholder="যেমন: ৫"
                className="xona-input text-xs xona-digits disabled:opacity-50 disabled:cursor-not-allowed placeholder:italic"
              />
              {!publicStatus?.voiceEnabled && (
                <p className="mt-1 text-[10px] text-[#4C7169] dark:text-[#B9CFC9]">
                  নিচ থেকে ভয়েস সাপোর্ট চালু করলে সীমা বদলানো যাবে।
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={saving}
              className="xona-btn-primary px-5 py-2.5 text-xs cursor-pointer disabled:opacity-55"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>সংরক্ষণ ও লক করুন</span>
            </button>

            {hasSavedSecrets && (
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="xona-btn-secondary px-4 py-2.5 text-xs cursor-pointer"
              >
                বাতিল
              </button>
            )}
          </div>
        </form>
      )}

      {/* ACTION FOOTER: TEST CONNECTION (single toggle controls enable/disable) */}
      <div className="pt-3 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          disabled={testing}
          onClick={() => void handleTestConnection()}
          className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer disabled:opacity-55"
        >
          {testing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Activity className="h-3.5 w-3.5" />
          )}
          <span>সংযোগ টেস্ট করুন</span>
        </button>

        {publicStatus?.voiceEnabled && (
          <button
            type="button"
            disabled={provisioning}
            onClick={() => void handleProvisionVoiceSupport()}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer disabled:opacity-55"
          >
            {provisioning ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span>জ্ঞানভাণ্ডার রি-সিঙ্ক</span>
          </button>
        )}
      </div>
    </section>
  );
}
