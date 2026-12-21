import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronDown,
  Cpu,
  Headphones,
  KeyRound,
  Loader2,
  Lock,
  MessageCircle,
  MessageSquareText,
  Plug,
  ShieldCheck,
} from 'lucide-react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { logAdminAudit, resolvePayVerifyStatusMeta } from '../../lib/adminOpsUtils';
import { APP_ENV, IS_TEST } from '../../lib/environment';
import { adminDb as db } from '../../lib/firebase';
import { resolveChatbotSource } from '../../lib/supportAssistantUtils';
import type {
  ChatbotSource,
  PrivatePayVerifySettings,
  SupportPublicStatus,
} from '../../types/xona';
import { BrainWorkerCard } from './BrainWorkerCard';
import { PayVerifyConnectionCard } from './PayVerifyConnectionCard';
import { XadikConnectionCard } from './XadikConnectionCard';

type ChipState = 'active' | 'off' | 'unconnected' | 'soon';
type AccordionId = 'payverify' | 'xadik' | 'worker' | 'sms' | 'whatsapp';

function isSafeHttpsUrl(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

function renderChip(state: ChipState) {
  if (state === 'active') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#2FBF71]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#177442] dark:text-[#7CE8AB] whitespace-nowrap shrink-0">
        <span className="h-1.5 w-1.5 rounded-full bg-[#2FBF71]" />
        চালু
      </span>
    );
  }
  if (state === 'off') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E9A426]/16 px-2.5 py-0.5 text-[11px] font-bold text-[#8F5F09] dark:text-[#E9A426] whitespace-nowrap shrink-0">
        <span className="h-1.5 w-1.5 rounded-full bg-[#E9A426]" />
        বন্ধ
      </span>
    );
  }
  if (state === 'soon') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#355952] dark:text-[#B9CFC9] whitespace-nowrap shrink-0">
        শীঘ্রই
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#4C7169] dark:text-[#B9CFC9] whitespace-nowrap shrink-0">
      <span className="h-1.5 w-1.5 rounded-full bg-[#4C7169]/60 dark:bg-[#B9CFC9]/60" />
      সংযোগ হয়নি
    </span>
  );
}

export function AdminConnectionsView() {
  const { adminUser } = useAuth();
  const { workerUrl, settingsLoaded } = useSiteSettings();
  const [openId, setOpenId] = useState<AccordionId | null>(null);

  const [privatePayVerify, setPrivatePayVerify] = useState<PrivatePayVerifySettings | null>(null);
  const [payVerifyLoaded, setPayVerifyLoaded] = useState(false);
  const [togglingPayVerify, setTogglingPayVerify] = useState(false);

  const [supportStatus, setSupportStatus] = useState<SupportPublicStatus | null>(null);
  const [xadikConfig, setXadikConfig] = useState<Record<string, unknown> | null>(null);
  const [supportLoaded, setSupportLoaded] = useState(false);
  const [togglingXadik, setTogglingXadik] = useState(false);

  const [bannerMsg, setBannerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const unsubPv = onSnapshot(
      doc(db, 'settings', 'privatePayverify'),
      (snap) => {
        setPrivatePayVerify(snap.exists() ? (snap.data() as PrivatePayVerifySettings) : null);
        setPayVerifyLoaded(true);
      },
      () => setPayVerifyLoaded(true),
    );
    const unsubSup = onSnapshot(
      doc(db, 'settings', 'supportStatus'),
      (snap) => {
        setSupportStatus(snap.exists() ? (snap.data() as SupportPublicStatus) : null);
        setSupportLoaded(true);
      },
      () => setSupportLoaded(true),
    );
    const unsubXadik = onSnapshot(
      doc(db, 'settings', 'xadikSupport'),
      (snap) => {
        setXadikConfig(snap.exists() ? (snap.data() as Record<string, unknown>) : null);
      },
      () => setXadikConfig(null),
    );
    return () => {
      unsubPv();
      unsubSup();
      unsubXadik();
    };
  }, []);

  const pvMeta = resolvePayVerifyStatusMeta(privatePayVerify ?? {});
  const pvEnabled = privatePayVerify?.enabled === true;
  const pvChipState: ChipState = !payVerifyLoaded
    ? 'unconnected'
    : pvMeta.state === 'active'
      ? 'active'
      : pvMeta.state === 'configured'
        ? 'off'
        : 'unconnected';

  const chatbotSource: ChatbotSource = resolveChatbotSource(
    supportStatus,
    xadikConfig?.enabled === true,
  );
  const xadikChatOn = chatbotSource !== 'off';
  const xadikAnyOn = Boolean(xadikChatOn || supportStatus?.voiceEnabled);
  const xadikHasConfig = Boolean(
    xadikConfig?.xadikApiUrl ||
      xadikConfig?.xadikWidgetKey ||
      xadikConfig?.xadikApiKey ||
      xadikConfig?.xadikWebhookSecret ||
      xadikConfig?.xadikAgentId,
  );
  const xadikChipState: ChipState =
    !supportLoaded
      ? 'unconnected'
      : xadikAnyOn
        ? 'active'
        : xadikHasConfig || supportStatus
          ? 'off'
          : 'unconnected';
  const xadikSourceLabel =
    chatbotSource === 'builtin'
      ? 'সক্রিয়: Xona নিজস্ব চ্যাটবট'
      : chatbotSource === 'xadik'
        ? 'সক্রিয়: XADIK AI চ্যাটবট'
        : 'চ্যাটবট বন্ধ · মার্চেন্ট ফ্রি ভয়েস গাইড';

  const workerChipState: ChipState = !settingsLoaded
    ? 'unconnected'
    : workerUrl.trim()
      ? 'active'
      : 'unconnected';

  const toggleAccordion = (id: AccordionId) => {
    setBannerMsg(null);
    setOpenId((prev) => (prev === id ? null : id));
  };

  const handleHeaderTogglePayVerify = async () => {
    if (!payVerifyLoaded || togglingPayVerify) return;
    setBannerMsg(null);
    const nextEnabled = !pvEnabled;
    const currentBase = (privatePayVerify?.apiBaseUrl || '').trim();
    const currentWeb = (privatePayVerify?.webUrl || '').trim();

    if (nextEnabled && (!isSafeHttpsUrl(currentBase) || !isSafeHttpsUrl(currentWeb))) {
      setOpenId('payverify');
      setBannerMsg({
        type: 'err',
        text: 'চালু করার আগে PayVerify সেটআপ ফোল্ডার থেকে API ও Web URL সংরক্ষণ করুন।',
      });
      return;
    }

    setTogglingPayVerify(true);
    try {
      await setDoc(doc(db, 'settings', 'privatePayverify'), {
        enabled: nextEnabled,
        apiBaseUrl: currentBase,
        webUrl: currentWeb,
        storeId: (privatePayVerify?.storeId || '').trim().slice(0, 120),
        storeKey: (privatePayVerify?.storeKey || '').trim().slice(0, 300),
        webhookSecret: (privatePayVerify?.webhookSecret || '').trim().slice(0, 300),
        updatedAt: serverTimestamp(),
      });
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
        void logAdminAudit(db, {
          action: 'toggle_payverify_enabled',
          category: 'settings',
          targetType: 'settings',
          targetId: 'privatePayverify',
          targetLabel: `PayVerify ${IS_TEST ? 'TEST স্টোর' : 'প্রোডাকশন স্টোর'}`,
          details: `পরিবেশ: ${APP_ENV} · অবস্থা: ${pvEnabled ? 'চালু' : 'বন্ধ'} → ${nextEnabled ? 'চালু' : 'বন্ধ'}`,
          actorUid: adminUser.uid,
          actorEmail: adminUser.email,
        });
      }
      setBannerMsg({
        type: 'ok',
        text: nextEnabled ? 'PayVerify চালু করা হয়েছে।' : 'PayVerify বন্ধ করা হয়েছে।',
      });
    } catch {
      setBannerMsg({
        type: 'err',
        text: 'PayVerify অবস্থা পরিবর্তন করা যায়নি। পুনরায় চেষ্টা করুন।',
      });
    } finally {
      setTogglingPayVerify(false);
    }
  };

  const handleHeaderToggleXadik = async () => {
    if (!supportLoaded || togglingXadik || !adminUser?.email) return;
    setBannerMsg(null);
    const nextSource: ChatbotSource = xadikChatOn
      ? 'off'
      : xadikHasConfig
        ? 'xadik'
        : 'builtin';

    setTogglingXadik(true);
    try {
      await setDoc(
        doc(db, 'settings', 'xadikSupport'),
        {
          enabled: nextSource !== 'off',
          chatbotSource: nextSource,
          updatedByEmail: adminUser.email,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      await setDoc(
        doc(db, 'settings', 'supportStatus'),
        {
          chatEnabled: nextSource !== 'off',
          chatbotSource: nextSource,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      setBannerMsg({
        type: 'ok',
        text:
          nextSource === 'off'
            ? 'প্ল্যাটফর্ম চ্যাটবট বন্ধ করা হয়েছে (সংরক্ষিত কী অপরিবর্তিত)।'
            : nextSource === 'builtin'
              ? 'Xona নিজস্ব চ্যাটবট চালু করা হয়েছে।'
              : 'XADIK AI চ্যাটবট চালু করা হয়েছে।',
      });
    } catch {
      setBannerMsg({
        type: 'err',
        text: 'চ্যাটবট অবস্থা আপডেট করা যায়নি।',
      });
    } finally {
      setTogglingXadik(false);
    }
  };

  const accordionItems: {
    id: AccordionId;
    title: string;
    subtitle: string;
    icon: typeof KeyRound;
    chip: ChipState;
    isFuture?: boolean;
    toggle?: {
      checked: boolean;
      busy: boolean;
      disabled?: boolean;
      ariaLabel: string;
      onToggle: () => void;
    };
    content: React.ReactNode;
  }[] = [
    {
      id: 'payverify',
      title: 'PayVerify',
      subtitle: 'পেমেন্ট গেটওয়ে ও Webhook যাচাই',
      icon: KeyRound,
      chip: pvChipState,
      toggle: {
        checked: pvEnabled,
        busy: togglingPayVerify,
        disabled: !payVerifyLoaded,
        ariaLabel: 'PayVerify চালু বা বন্ধ করুন',
        onToggle: () => void handleHeaderTogglePayVerify(),
      },
      content: <PayVerifyConnectionCard id="conn-payverify" />,
    },
    {
      id: 'xadik',
      title: 'XADIK AI সাপোর্ট',
      subtitle: xadikSourceLabel,
      icon: Headphones,
      chip: xadikChipState,
      toggle: {
        checked: xadikChatOn,
        busy: togglingXadik,
        disabled: !supportLoaded,
        ariaLabel: 'সাপোর্ট চ্যাটবট চালু বা বন্ধ করুন',
        onToggle: () => void handleHeaderToggleXadik(),
      },
      content: <XadikConnectionCard id="conn-xadik" />,
    },
    {
      id: 'worker',
      title: 'Brain Worker',
      subtitle: 'কোর কল ইঞ্জিন ও পরিবেশ গার্ড',
      icon: Cpu,
      chip: workerChipState,
      content: <BrainWorkerCard id="conn-worker" />,
    },
    {
      id: 'sms',
      title: 'SendX BD (SMS)',
      subtitle: 'অর্ডার কনফার্মেশন, রসিদ ও OTP অ্যালার্ট',
      icon: MessageSquareText,
      chip: 'soon',
      isFuture: true,
      content: (
        <div className="rounded-2xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/45 p-5 flex items-start gap-3 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
          <Lock className="h-4 w-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            বাংলাদেশি SMS গেটওয়ে সংযোগ পরবর্তী আপডেটে যুক্ত হবে। এখনো কোনো কী বা সেটিংস পূরণ করার প্রয়োজন নেই।
          </p>
        </div>
      ),
    },
    {
      id: 'whatsapp',
      title: 'WhatsApp Business',
      subtitle: 'মিসড কল ফলো-আপ ও সরাসরি কাস্টমার মেসেজিং',
      icon: MessageCircle,
      chip: 'soon',
      isFuture: true,
      content: (
        <div className="rounded-2xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/45 p-5 flex items-start gap-3 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
          <Lock className="h-4 w-4 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            অফিসিয়াল WhatsApp Cloud API ইন্টিগ্রেশন শীঘ্রই আসছে।
          </p>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4 pb-8">
      {/* Compact Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <Plug className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            <span>পরিবেশ: {IS_TEST ? 'TEST স্যান্ডবক্স' : 'প্রোডাকশন'}</span>
          </p>
          <p className="mt-0.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            যেকোনো কানেকশন ফোল্ডারে ক্লিক করে সেটআপ খুলুন (একসাথে একটি খোলা থাকবে)।
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#2FBF71]/30 bg-[#2FBF71]/10 px-3 py-1.5 text-[11px] font-bold text-[#177442] dark:text-[#7CE8AB] self-start sm:self-auto whitespace-nowrap shrink-0">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span>কী লকড ও মাস্কড</span>
        </span>
      </div>

      {bannerMsg && (
        <div
          role={bannerMsg.type === 'err' ? 'alert' : 'status'}
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
            bannerMsg.type === 'ok'
              ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
              : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
          }`}
        >
          {bannerMsg.text}
        </div>
      )}

      {/* Folder / Accordion Stack — ALL collapsed by default, one open at a time */}
      <div className="space-y-2.5">
        {accordionItems.map((item) => {
          const Icon = item.icon;
          const isOpen = openId === item.id;
          return (
            <div
              key={item.id}
              className={`rounded-2xl border transition-colors ${
                isOpen
                  ? 'border-[#0E6B5C]/40 dark:border-[#E9A426]/45 bg-[#FAF6F0]/90 dark:bg-[#082B24]/90 shadow-md'
                  : item.isFuture
                    ? 'border-dashed border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.02] dark:bg-[#06231E]/45 opacity-85'
                    : 'border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/75 hover:border-[#0E6B5C]/35 dark:hover:border-[#E9A426]/35'
              }`}
            >
              {/* Accordion Header Row */}
              <div
                role="button"
                tabIndex={0}
                aria-expanded={isOpen}
                onClick={() => toggleAccordion(item.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    toggleAccordion(item.id);
                  }
                }}
                className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5 cursor-pointer select-none"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                      item.isFuture
                        ? 'bg-[#0E6B5C]/8 dark:bg-[#FAF6F0]/8 text-[#4C7169] dark:text-[#B9CFC9]'
                        : isOpen
                          ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                          : 'bg-[#0E6B5C]/10 dark:bg-[#E9A426]/12 text-[#0E6B5C] dark:text-[#E9A426]'
                    }`}
                  >
                    <Icon className="h-4 w-4 sm:h-5 sm:w-5" strokeWidth={1.85} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                        {item.title}
                      </h2>
                      {renderChip(item.chip)}
                    </div>
                    <p className="text-[11.5px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                      {item.subtitle}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {item.toggle && (
                    <div
                      className="flex items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {item.toggle.busy && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
                      )}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.toggle.checked}
                        aria-label={item.toggle.ariaLabel}
                        disabled={item.toggle.disabled || item.toggle.busy}
                        onClick={item.toggle.onToggle}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                          item.toggle.checked
                            ? 'border-[#0E6B5C] bg-[#0E6B5C] dark:border-[#2FBF71] dark:bg-[#2FBF71]'
                            : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/15 dark:border-[#FAF6F0]/20 dark:bg-[#FAF6F0]/12'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                            item.toggle.checked ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>
                  )}

                  <span
                    aria-hidden="true"
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#4C7169] dark:text-[#B9CFC9] transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-[#0E6B5C] dark:text-[#E9A426]' : ''
                    }`}
                  >
                    <ChevronDown className="h-4 w-4" strokeWidth={2} />
                  </span>
                </div>
              </div>

              {/* Expanded Body */}
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2, ease: 'easeOut' }}
                    className="overflow-hidden"
                  >
                    <div className="px-3 pb-3 pt-1 sm:px-4 sm:pb-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                      {item.content}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </div>
  );
}
