import React, { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Headphones,
  KeyRound,
  Loader2,
  Lock,
  MessageSquareOff,
  Pencil,
  Save,
  ShieldCheck,
  Sparkles,
  Store,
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
  resolveChatbotSource,
} from '../../lib/supportAssistantUtils';
import {
  DEFAULT_SUPPORT_CALL_CAP_MINUTES,
  SUPPORT_TENANT_ID,
  SUPPORT_WIDGET_KEY,
} from '../../lib/supportKnowledge';
import type {
  ChatbotSource,
  SupportPublicStatus,
  XadikSupportAdminSettings,
} from '../../types/xona';

const SOURCE_OPTIONS: {
  id: ChatbotSource;
  title: string;
  desc: string;
  icon: typeof Bot;
}[] = [
  {
    id: 'off',
    title: 'বন্ধ',
    desc: 'ল্যান্ডিং ও মার্চেন্ট সাপোর্ট চ্যাটবট বন্ধ থাকবে',
    icon: MessageSquareOff,
  },
  {
    id: 'builtin',
    title: 'Xona নিজস্ব চ্যাটবট',
    desc: 'বিল্ট-ইন বাংলা জ্ঞান ও লাইভ প্যাকেজ দিয়ে চলবে',
    icon: Bot,
  },
  {
    id: 'xadik',
    title: 'XADIK AI চ্যাটবট',
    desc: 'বাহ্যিক XADIK এজেন্ট (সার্ভার-সাইড প্রক্সি ও মাস্কড কী)',
    icon: Sparkles,
  },
];

function sourceLabelBn(source: ChatbotSource): string {
  if (source === 'builtin') return 'Xona নিজস্ব চ্যাটবট';
  if (source === 'xadik') return 'XADIK AI চ্যাটবট';
  return 'বন্ধ';
}

export function XadikConnectionCard({ id = 'settings-xadik' }: { id?: string }) {
  const { adminUser } = useAuth();
  const { siteName, workerUrl, trialMinutes } = useSiteSettings();

  const [loading, setLoading] = useState(true);
  const [savedConfig, setSavedConfig] = useState<XadikSupportAdminSettings | null>(null);
  const [publicStatus, setPublicStatus] = useState<SupportPublicStatus | null>(null);

  // Active source radio selection
  const [chatbotSource, setChatbotSource] = useState<ChatbotSource>('off');
  const [switchingSource, setSwitchingSource] = useState<ChatbotSource | null>(null);

  // Editable XADIK fields (preserved when switching sources!)
  const [editing, setEditing] = useState(false);
  const [xadikApiUrl, setXadikApiUrl] = useState('');
  const [xadikApiKey, setXadikApiKey] = useState('');
  const [xadikWebhookSecret, setXadikWebhookSecret] = useState('');
  const [xadikAgentId, setXadikAgentId] = useState('');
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
    let loadedSecret = false;
    let latestSecret: XadikSupportAdminSettings | null = null;
    let latestStatus: SupportPublicStatus | null = null;

    const syncEffectiveSource = () => {
      const next = resolveChatbotSource(latestStatus, latestSecret?.enabled);
      setChatbotSource(next);
    };

    const unsubSecret = onSnapshot(
      doc(adminDb, 'settings', 'xadikSupport'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as XadikSupportAdminSettings;
          latestSecret = data;
          setSavedConfig(data);
          setXadikApiUrl(data.xadikApiUrl || '');
          setXadikApiKey(data.xadikApiKey || '');
          setXadikWebhookSecret(data.xadikWebhookSecret || '');
          setXadikAgentId(data.xadikAgentId || '');
          setCallCapMinutes(
            typeof data.supportCallCapMinutes === 'number' && data.supportCallCapMinutes > 0
              ? data.supportCallCapMinutes
              : DEFAULT_SUPPORT_CALL_CAP_MINUTES,
          );
          const hasAnyXadik = Boolean(
            data.xadikApiUrl ||
              data.xadikApiKey ||
              data.xadikWebhookSecret ||
              data.xadikAgentId ||
              data.xadikWidgetKey,
          );
          setEditing(!hasAnyXadik);
        } else {
          latestSecret = null;
          setSavedConfig(null);
          setEditing(true);
        }
        loadedSecret = true;
        syncEffectiveSource();
        setLoading(false);
      },
      () => {
        loadedSecret = true;
        setLoading(false);
      },
    );

    const unsubStatus = onSnapshot(
      doc(adminDb, 'settings', 'supportStatus'),
      (snap) => {
        latestStatus = snap.exists() ? (snap.data() as SupportPublicStatus) : null;
        setPublicStatus(latestStatus);
        if (loadedSecret || latestStatus) {
          syncEffectiveSource();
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
      (savedConfig.xadikApiUrl ||
        savedConfig.xadikApiKey ||
        savedConfig.xadikWebhookSecret ||
        savedConfig.xadikAgentId ||
        savedConfig.xadikWidgetKey),
  );
  const isLocked = hasSavedSecrets && !editing;

  const hasXadikConfigured = Boolean(
    (savedConfig?.xadikApiUrl || xadikApiUrl).trim() &&
      (savedConfig?.xadikApiKey || xadikApiKey).trim(),
  );

  // Instant switch across all 3 radio cards — ALWAYS preserves saved XADIK keys!
  const handleSelectSource = async (nextSource: ChatbotSource) => {
    if (!adminUser?.email || switchingSource) return;
    if (nextSource === chatbotSource) return;

    setSwitchingSource(nextSource);
    setFeedback(null);

    const prevSource = chatbotSource;
    const supportTenantId =
      publicStatus?.supportTenantId || savedConfig?.supportTenantId || SUPPORT_TENANT_ID;
    const supportWidgetKey =
      publicStatus?.supportWidgetKey || savedConfig?.supportWidgetKey || SUPPORT_WIDGET_KEY;
    const safeCap = Math.max(
      1,
      Math.min(15, Math.round(Number(savedConfig?.supportCallCapMinutes ?? callCapMinutes) || 5)),
    );

    setChatbotSource(nextSource);
    try {
      // Preserve every existing saved credential untouched
      await setDoc(
        doc(adminDb, 'settings', 'xadikSupport'),
        {
          enabled: nextSource !== 'off',
          chatbotSource: nextSource,
          xadikApiUrl: savedConfig?.xadikApiUrl || '',
          xadikWidgetKey: savedConfig?.xadikWidgetKey || '',
          xadikApiKey: savedConfig?.xadikApiKey || '',
          xadikWebhookSecret: savedConfig?.xadikWebhookSecret || '',
          xadikAgentId: savedConfig?.xadikAgentId || '',
          supportTenantId,
          supportWidgetKey,
          supportCallCapMinutes: safeCap,
          environment: APP_ENV,
          updatedByEmail: adminUser.email,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await setDoc(
        doc(adminDb, 'settings', 'supportStatus'),
        {
          chatEnabled: nextSource !== 'off',
          chatbotSource: nextSource,
          voiceEnabled: Boolean(publicStatus?.voiceEnabled),
          supportTenantId,
          supportWidgetKey,
          callCapMinutes: safeCap,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      if (nextSource === 'xadik' && !hasXadikConfigured) {
        setEditing(true);
      }

      void logAdminAudit(adminDb, {
        action: 'switch_chatbot_source',
        category: 'settings',
        targetType: 'settings',
        targetId: 'xadikSupport',
        targetLabel: 'চ্যাটবট সোর্স পরিবর্তন',
        details: `${sourceLabelBn(prevSource)} → ${sourceLabelBn(nextSource)} (সংরক্ষিত কী অপরিবর্তিত)`,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });

      setFeedback({
        type: 'ok',
        text:
          nextSource === 'xadik' && !hasXadikConfigured
            ? 'XADIK AI চ্যাটবট নির্বাচন করা হয়েছে। নিচে API Base URL, API Key, Webhook Secret ও Agent ID সংরক্ষণ করুন।'
            : `চ্যাটবট সোর্স তাৎক্ষণিকভাবে “${sourceLabelBn(nextSource)}”-এ পরিবর্তন করা হয়েছে। পূর্বের সংরক্ষিত কী অপরিবর্তিত রয়েছে।`,
      });
    } catch (err) {
      setChatbotSource(prevSource);
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'চ্যাটবট সোর্স পরিবর্তন করা যায়নি।',
      });
    } finally {
      setSwitchingSource(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminUser?.email) return;

    const cleanUrl = xadikApiUrl.trim().replace(/\/+$/, '');
    if (cleanUrl && !isSafeHttpsUrl(cleanUrl)) {
      setFeedback({
        type: 'err',
        text: 'XADIK API Base URL অবশ্যই বৈধ https:// ঠিকানা হতে হবে।',
      });
      return;
    }

    const safeCap = Math.max(1, Math.min(15, Math.round(Number(callCapMinutes) || 5)));
    const supportTenantId =
      publicStatus?.supportTenantId || savedConfig?.supportTenantId || SUPPORT_TENANT_ID;
    const supportWidgetKey =
      publicStatus?.supportWidgetKey || savedConfig?.supportWidgetKey || SUPPORT_WIDGET_KEY;

    setSaving(true);
    setFeedback(null);
    try {
      await setDoc(
        doc(adminDb, 'settings', 'xadikSupport'),
        {
          enabled: chatbotSource !== 'off',
          chatbotSource,
          xadikApiUrl: cleanUrl,
          // Preserve legacy widgetKey field untouched
          xadikWidgetKey: savedConfig?.xadikWidgetKey || '',
          xadikApiKey: xadikApiKey.trim().slice(0, 300),
          xadikWebhookSecret: xadikWebhookSecret.trim().slice(0, 300),
          xadikAgentId: xadikAgentId.trim().slice(0, 160),
          supportTenantId,
          supportWidgetKey,
          supportCallCapMinutes: safeCap,
          environment: APP_ENV,
          updatedByEmail: adminUser.email,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await setDoc(
        doc(adminDb, 'settings', 'supportStatus'),
        {
          chatEnabled: chatbotSource !== 'off',
          chatbotSource,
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
        details: `সোর্স: ${sourceLabelBn(chatbotSource)} · কল সীমা: ${formatBnNumber(safeCap)} মিনিট (কী মাস্ক ও লক করা হয়েছে)`,
        actorUid: adminUser.uid,
        actorEmail: adminUser.email,
      });

      setEditing(false);
      setFeedback({
        type: 'ok',
        text: 'XADIK তথ্য নিরাপদে সংরক্ষণ ও লক করা হয়েছে। মার্চেন্ট প্যানেল কখনোই কী, সিক্রেট বা URL দেখতে পাবে না।',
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
        chatEnabled: chatbotSource !== 'off',
      });
      // Re-assert chatbotSource after provisioning so it never gets overwritten
      await setDoc(
        doc(adminDb, 'settings', 'supportStatus'),
        { chatbotSource, updatedAt: serverTimestamp() },
        { merge: true },
      );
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

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const checks: string[] = [];
      let hasWarn = false;

      // 1. Check Voice Support widget doc in Firestore
      const widgetKey = publicStatus?.supportWidgetKey || SUPPORT_WIDGET_KEY;
      const widgetSnap = await getDoc(doc(adminDb, 'publicWidgets', widgetKey));
      if (widgetSnap.exists() && widgetSnap.data()?.enabled !== false) {
        checks.push('ভয়েস সাপোর্ট প্রস্তুত');
      } else {
        hasWarn = true;
        checks.push('ভয়েস সাপোর্ট বন্ধ');
      }

      // 2. Test XADIK proxy server-side via Brain Worker (NEVER browser->XADIK with secrets!)
      const base = (workerUrl || '').trim().replace(/\/+$/, '');
      if (!isSafeHttpsUrl(base)) {
        hasWarn = true;
        checks.push('Brain Worker URL সেট করা নেই');
      } else {
        const probeRes = await fetch(`${base}/v1/support/connection-test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: 'admin-xadik-test' }),
        }).catch(() => null);

        if (probeRes && probeRes.ok) {
          const body = (await probeRes.json().catch(() => null)) as Record<string, unknown> | null;
          if (body?.ok === false) {
            hasWarn = true;
            checks.push(
              typeof body?.message === 'string' && body.message.trim()
                ? body.message.trim()
                : 'XADIK সার্ভার সংযোগ যাচাই ব্যর্থ',
            );
          } else {
            checks.push(
              typeof body?.message === 'string' && body.message.trim()
                ? body.message.trim()
                : 'XADIK সার্ভার-সাইড সংযোগ সফল (200)',
            );
          }
        } else {
          const healthRes = await fetch(`${base}/v1/support/health`, { method: 'GET' }).catch(
            () => null,
          );
          if (healthRes && healthRes.ok) {
            checks.push('XADIK চ্যাট প্রক্সি সচল (200)');
          } else {
            const fallback = await fetch(`${base}/health`, { method: 'GET' }).catch(() => null);
            if (fallback && fallback.ok) {
              hasWarn = true;
              checks.push('Worker সচল, তবে XADIK /v1/support/chat প্রক্সি এখনো যুক্ত হয়নি');
            } else {
              hasWarn = true;
              checks.push('Worker সংযোগ পাওয়া যায়নি');
            }
          }
        }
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
    <section id={id} className="scroll-mt-28 xona-glass p-5 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <Headphones className="h-4 w-4" strokeWidth={1.8} />
            <span>প্ল্যাটফর্ম সাপোর্ট চ্যাটবট</span>
          </p>
          <h2 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            XADIK AI সাপোর্ট ও চ্যাটবট সোর্স
          </h2>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            ল্যান্ডিং ও মার্চেন্ট সাপোর্ট সবসময় শুধু নির্বাচিত একটি সোর্সই ব্যবহার করবে — তাৎক্ষণিকভাবে পরিবর্তন হয়।
          </p>
        </div>

        <span
          className={`rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap ${
            chatbotSource === 'off'
              ? 'bg-[#E9A426]/16 text-[#8F5F09] dark:text-[#E9A426]'
              : 'bg-[#2FBF71]/15 text-[#177442] dark:text-[#7CE8AB]'
          }`}
        >
          সক্রিয়: {sourceLabelBn(chatbotSource)}
        </span>
      </div>

      {/* 1. SOURCE SELECTOR RADIO CARDS (বন্ধ / Xona নিজস্ব চ্যাটবট / XADIK AI চ্যাটবট) */}
      {!loading && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
              চ্যাটবট সোর্স নির্বাচন করুন (একসাথে একটি সক্রিয়)
            </p>
            {switchingSource && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>পরিবর্তন হচ্ছে…</span>
              </span>
            )}
          </div>

          <div
            role="radiogroup"
            aria-label="চ্যাটবট সোর্স"
            className="grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            {SOURCE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = chatbotSource === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={Boolean(switchingSource)}
                  onClick={() => void handleSelectSource(opt.id)}
                  className={`relative flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition-all cursor-pointer disabled:opacity-60 ${
                    selected
                      ? opt.id === 'off'
                        ? 'border-[#E9A426] bg-[#E9A426]/12 dark:bg-[#E9A426]/14 shadow-sm'
                        : 'border-[#0E6B5C] bg-[#0E6B5C]/10 dark:border-[#E9A426] dark:bg-[#E9A426]/14 shadow-sm'
                      : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-white/60 dark:bg-[#06231E]/45 hover:border-[#0E6B5C]/45'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span
                      className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                        selected
                          ? opt.id === 'off'
                            ? 'bg-[#E9A426] text-[#06231E]'
                            : 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                          : 'bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10 text-[#355952] dark:text-[#B9CFC9]'
                      }`}
                    >
                      <Icon className="h-4 w-4" strokeWidth={2} />
                    </span>

                    <span
                      aria-hidden="true"
                      className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${
                        selected
                          ? opt.id === 'off'
                            ? 'border-[#E9A426]'
                            : 'border-[#0E6B5C] dark:border-[#E9A426]'
                          : 'border-[#0E6B5C]/25 dark:border-[#FAF6F0]/25'
                      }`}
                    >
                      {selected && (
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            opt.id === 'off'
                              ? 'bg-[#E9A426]'
                              : 'bg-[#0E6B5C] dark:bg-[#E9A426]'
                          }`}
                        />
                      )}
                    </span>
                  </div>

                  <div>
                    <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {opt.title}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[#4C7169] dark:text-[#B9CFC9]">
                      {opt.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
            সোর্স বদলালে পূর্বের সংরক্ষিত XADIK API কী, Webhook Secret ও Agent ID মুছে যায় না।
          </p>
        </div>
      )}

      {/* Feedback & Test Results */}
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

      {/* 2. XADIK SERVER-SIDE CREDENTIALS (Always editable/preserved even when switched off or builtin) */}
      {loading ? (
        <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#4C7169]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>কানেকশন তথ্য লোড হচ্ছে…</span>
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/45 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
              <h3 className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                XADIK AI সার্ভার-সাইড সংযোগ তথ্য (মাস্কড ও লকড)
              </h3>
            </div>

            {isLocked && (
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="xona-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>এডিট</span>
              </button>
            )}
          </div>

          {isLocked ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {[
                {
                  label: 'API Base URL',
                  value: savedConfig?.xadikApiUrl || '',
                  tail: 6,
                },
                {
                  label: 'API Key',
                  value: savedConfig?.xadikApiKey || '',
                  tail: 4,
                },
                {
                  label: 'Webhook Secret',
                  value: savedConfig?.xadikWebhookSecret || '',
                  tail: 4,
                },
                {
                  label: 'Agent ID',
                  value: savedConfig?.xadikAgentId || '',
                  tail: 4,
                },
              ].map((field) => (
                <div
                  key={field.label}
                  className="rounded-xl bg-white/80 dark:bg-[#0A2E27]/80 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] text-[#4C7169] dark:text-[#9CB7B0]">
                      {field.label}
                    </p>
                    {!field.value ? (
                      <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                        খালি
                      </span>
                    ) : (
                      <Lock className="h-3 w-3 text-[#0E6B5C]/60 dark:text-[#E9A426]/70" />
                    )}
                  </div>
                  <p className="mt-1 font-mono font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                    {field.value ? maskSecretValue(field.value, field.tail) : 'সেট করা নেই'}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                      API Base URL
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
                    placeholder="যেমন: https://api.xadik.ai"
                    className="xona-input text-xs font-mono placeholder:italic placeholder:opacity-60"
                  />
                </div>

                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                      <span className="inline-flex items-center gap-1">
                        <KeyRound className="h-3.5 w-3.5 text-[#E9A426]" />
                        API Key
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
                      Webhook Secret
                    </label>
                    {!xadikWebhookSecret.trim() && (
                      <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                        খালি
                      </span>
                    )}
                  </div>
                  <input
                    type="password"
                    value={xadikWebhookSecret}
                    onChange={(e) => setXadikWebhookSecret(e.target.value)}
                    placeholder="যেমন: whsec_..."
                    className="xona-input text-xs font-mono placeholder:italic placeholder:opacity-60"
                  />
                </div>

                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <label className="block text-xs font-semibold text-[#355952] dark:text-[#B9CFC9]">
                      Agent ID
                    </label>
                    {!xadikAgentId.trim() && (
                      <span className="rounded-md bg-[#E9A426]/18 px-1.5 py-0.5 text-[10px] font-bold text-[#8F5F09] dark:text-[#E9A426]">
                        খালি
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    value={xadikAgentId}
                    onChange={(e) => setXadikAgentId(e.target.value)}
                    placeholder="যেমন: agt_xona_support_01"
                    className="xona-input text-xs font-mono placeholder:italic placeholder:opacity-60"
                  />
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

          {chatbotSource === 'xadik' && (
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
              XADIK চালু অবস্থায় সংযোগ ব্যর্থ হলে স্পষ্ট ত্রুটি/ফলব্যাক বার্তা দেখাবে — কখনোই নীরবে নিজস্ব চ্যাটবটে চলে যাবে না।
            </p>
          )}
        </div>
      )}

      {/* 3. FREE MERCHANT VOICE SUPPORT TOGGLE + CALL CAP */}
      {!loading && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ফ্রি ভয়েস সাপোর্ট ({publicStatus?.voiceEnabled ? 'চালু' : 'বন্ধ'})
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                {provisioning ? 'আপডেট হচ্ছে...' : 'মার্চেন্ট প্যানেল ফ্রি ভয়েস গাইড'}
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

          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-2.5">
            <div className="min-w-0">
              <label className="block text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ফ্রি ভয়েস কল সীমা (মিনিট/কল)
              </label>
              <p className="text-[10.5px] text-[#4C7169] dark:text-[#B9CFC9]">
                {publicStatus?.voiceEnabled ? '১–১৫ মিনিটের মধ্যে' : 'ভয়েস চালু করলে বদলানো যাবে'}
              </p>
            </div>
            <input
              type="number"
              min={1}
              max={15}
              disabled={!publicStatus?.voiceEnabled}
              value={callCapMinutes}
              onChange={(e) => setCallCapMinutes(Number(e.target.value))}
              placeholder="যেমন: ৫"
              className="xona-input w-20 text-center text-xs xona-digits disabled:opacity-50 disabled:cursor-not-allowed placeholder:italic"
            />
          </div>
        </div>
      )}

      {/* Merchant Store Chatbot Separation Note */}
      <div className="flex items-start gap-2.5 rounded-xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 bg-[#0E6B5C]/[0.02] dark:bg-[#06231E]/35 px-3.5 py-2.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
        <Store className="h-4 w-4 shrink-0 mt-0.5 text-[#0E6B5C] dark:text-[#E9A426]" />
        <p className="leading-relaxed">
          <strong className="text-[#06231E] dark:text-[#FAF6F0]">মার্চেন্ট স্টোর চ্যাটবট আলাদা:</strong>{' '}
          এই সেটিংস শুধুমাত্র অ্যাডমিন সাপোর্ট ও ল্যান্ডিং পেজের জন্য। প্রতিটি মার্চেন্টের নিজস্ব স্টোরের জন্য আলাদা XADIK অ্যাকাউন্ট ভবিষ্যতে পৃথকভাবে যুক্ত হবে।
        </p>
      </div>

      {/* Footer Actions */}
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
