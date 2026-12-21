import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  FileCheck2,
  Globe,
  Phone,
  PhoneForwarded,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import type { SipSettingsRecord, TenantRecord } from '../../types/xona';

type SetupPathId = 'widget' | 'sip096' | 'sim' | 'forward096';

interface SelfServiceSetupWizardProps {
  tenant: TenantRecord | null;
  sipSettings: SipSettingsRecord | null;
  simPaired: boolean;
  onOpenWidget: () => void;
  onOpenSip096: () => void;
  onOpenSim: () => void;
}

const PATH_OPTIONS: {
  id: SetupPathId;
  title: string;
  subtitle: string;
  icon: typeof Globe;
}[] = [
  {
    id: 'widget',
    title: 'ওয়েবসাইট উইজেট',
    subtitle: 'সবচেয়ে দ্রুত (৫ মিনিট)',
    icon: Globe,
  },
  {
    id: 'sip096',
    title: 'নিজের 096 নাম্বার',
    subtitle: 'AI ভয়েস + সফটফোন',
    icon: Phone,
  },
  {
    id: 'sim',
    title: 'নিজের SIM অ্যাপ',
    subtitle: 'হ্যান্ডসেট অটো-ডায়াল',
    icon: Smartphone,
  },
  {
    id: 'forward096',
    title: 'পুরনো নাম্বার → 096',
    subtitle: 'কল ফরওয়ার্ডিং গাইড',
    icon: PhoneForwarded,
  },
];

const PROVIDER_QUESTIONS_COPY_TEXT = `আসসালামু আলাইকুম, আমাদের ব্যবসার জন্য একটি 096 IPTSP নাম্বার নিতে চাই এবং ওয়েব-ভিত্তিক SIP/WebRTC সফটফোনে ব্যবহার করতে চাই। অনুগ্রহ করে নিচের কারিগরি তথ্যগুলো জানাবেন:

1. 096 নাম্বারটি পেতে আমাদের NID / ট্রেড লাইসেন্স / ফর্ম কীভাবে জমা দেবো এবং কত দিন লাগবে?
2. ব্রাউজার থেকে সংযোগের জন্য Secure WebSocket (WSS URL, যেমন: wss://sip.yourshop.com.bd:8089/ws) সুবিধা কি চালু আছে?
3. SIP Domain / Host, SIP Username, Auth Password এবং Outbound Proxy তথ্য কি দেবেন?
4. একসাথে কয়টি ইনকামিং ও আউটগোয়িং চ্যানেল (Concurrent Calls) চালু থাকবে?`;

const DOC_CHECKLIST_ITEMS = [
  { id: 'nid', label: 'মালিকের জাতীয় পরিচয়পত্র (NID) উভয় পাশের রঙিন কপি' },
  { id: 'trade', label: 'ব্যবসার হালনাগাদ ট্রেড লাইসেন্স কপি' },
  { id: 'form', label: 'IPTSP কোম্পানির আবেদন ফর্ম ও স্বাক্ষরিত লেটারহেড' },
];

export function SelfServiceSetupWizard({
  tenant,
  sipSettings,
  simPaired,
  onOpenWidget,
  onOpenSip096,
  onOpenSim,
}: SelfServiceSetupWizardProps) {
  const [selectedPath, setSelectedPath] = useState<SetupPathId>('widget');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [checkedDocs, setCheckedDocs] = useState<Record<string, boolean>>({});
  const [forwardTarget096, setForwardTarget096] = useState<string>(
    sipSettings?.sipNumber?.trim() || '096XXXXXXXX',
  );

  const storageKey = tenant?.tenantId ? `xona_096_docs_${tenant.tenantId}` : null;

  useEffect(() => {
    if (sipSettings?.sipNumber?.trim()) {
      setForwardTarget096(sipSettings.sipNumber.trim());
    }
  }, [sipSettings?.sipNumber]);

  useEffect(() => {
    if (!storageKey || typeof window === 'undefined') return;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        setCheckedDocs(JSON.parse(saved) as Record<string, boolean>);
      }
    } catch {
      // Ignore storage error
    }
  }, [storageKey]);

  const toggleDoc = (docId: string) => {
    setCheckedDocs((prev) => {
      const next = { ...prev, [docId]: !prev[docId] };
      if (storageKey && typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore storage error
        }
      }
      return next;
    });
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  // Real-state go-live checklist driven strictly by Firestore state
  const widgetLive = Boolean(tenant?.widgetKey && (tenant?.allowedOrigins?.length ?? 0) > 0);
  const sipLive = Boolean(
    sipSettings?.sipNumber?.trim() &&
      sipSettings?.wssUrl?.trim() &&
      sipSettings?.lastTestOk !== false,
  );
  const knowledgeLive = tenant?.setup?.knowledgeAdded === true;
  const minutesLive = (tenant?.minutesBalance ?? 0) > 0;

  const goLiveItems = [
    {
      id: 'knowledge',
      label: 'ব্যবসার তথ্য ও উত্তর (জ্ঞানভাণ্ডার) যোগ করা হয়েছে',
      done: knowledgeLive,
    },
    {
      id: 'channel',
      label: 'অন্তত একটি চ্যানেল (উইজেট / 096 / SIM) সংযুক্ত আছে',
      done: widgetLive || sipLive || simPaired,
    },
    {
      id: 'minutes',
      label: 'কল চালানোর জন্য সক্রিয় মিনিট ব্যালান্স রয়েছে',
      done: minutesLive,
    },
  ];

  const cleanForwardDigits = forwardTarget096.replace(/[^\d]/g, '') || '096XXXXXXXX';
  const forwardingCodes = [
    {
      id: 'unconditional',
      label: 'সব কল 096-এ পাঠাতে',
      code: `*21*${cleanForwardDigits}#`,
    },
    {
      id: 'busy',
      label: 'ফোন ব্যস্ত থাকলে ফরওয়ার্ড',
      code: `*67*${cleanForwardDigits}#`,
    },
    {
      id: 'noanswer',
      label: 'রিসিভ না করলে ফরওয়ার্ড',
      code: `*61*${cleanForwardDigits}#`,
    },
    {
      id: 'unreachable',
      label: 'বন্ধ বা নেটওয়ার্ক না থাকলে',
      code: `*62*${cleanForwardDigits}#`,
    },
    {
      id: 'cancel',
      label: 'সব কল ফরওয়ার্ড বন্ধ করতে',
      code: '##002#',
    },
  ];

  return (
    <section className="xona-glass p-6 sm:p-7 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            স্বনির্ভর সেটআপ গাইড
          </p>
          <h2 className="mt-1 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            কোন মাধ্যমে শুরু করতে চান? ধাপে ধাপে নিজেই চালু করুন
          </h2>
        </div>
      </div>

      {/* 4 Path Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {PATH_OPTIONS.map((item) => {
          const Icon = item.icon;
          const active = selectedPath === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedPath(item.id)}
              aria-pressed={active}
              className={`rounded-2xl border p-4 text-left transition-all cursor-pointer flex items-start gap-3 ${
                active
                  ? 'border-[#E9A426] bg-[#E9A426]/12 shadow-[0_10px_24px_-12px_rgba(233,164,38,0.6)]'
                  : 'border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 hover:border-[#0E6B5C]/40'
              }`}
            >
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  active
                    ? 'bg-[#E9A426] text-[#06231E]'
                    : 'bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]'
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <p className="font-serif-bn text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                  {item.title}
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5 truncate">
                  {item.subtitle}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Selected Path Details + Real-State Go-Live Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/65 dark:bg-[#06231E]/65 p-5 space-y-4">
          {selectedPath === 'widget' && (
            <>
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ওয়েবসাইট কল উইজেট চালুর ৩টি ধাপ
              </h3>
              <ol className="space-y-2.5 text-sm text-[#355952] dark:text-[#B9CFC9] list-decimal list-inside">
                <li>
                  “উইজেট স্টুডিও” খুলে উইজেট Key চালু করুন এবং আপনার ওয়েবসাইটের মূল ঠিকানা (https://...) অনুমোদিত তালিকায় যোগ করুন।
                </li>
                <li>
                  এক লাইনের এম্বেড কোড কপি করে WordPress, Shopify বা Custom HTML পেজের &lt;/body&gt; ট্যাগের আগে বসান (অথবা Facebook/কাউন্টারের জন্য QR কোড নামান)।
                </li>
                <li>
                  স্টুডিওর “ইনস্টল চেকার” দিয়ে আপনার ওয়েবসাইটে উইজেট সঠিকভাবে বসেছে কিনা সাথে সাথে যাচাই করুন।
                </li>
              </ol>
              <button
                type="button"
                onClick={onOpenWidget}
                className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
              >
                <span>উইজেট স্টুডিও ও ইনস্টল চেকার খুলুন</span>
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </>
          )}

          {selectedPath === 'sip096' && (
            <>
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                নিজের 096 IPTSP নাম্বার সংগ্রহ ও সংযোগ গাইড
              </h3>
              <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                বাংলাদেশে যেকোনো BTRC অনুমোদিত IPTSP (যেমন Amber IT, Brilliant, MetroNet, Link3, Triangle ইত্যাদি) থেকে নিজের ব্যবসার নামে 096 নাম্বার নিয়ে এখানে যুক্ত করতে পারবেন।
              </p>

              {/* Document Checklist */}
              <div className="rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-3.5 space-y-2">
                <p className="flex items-center gap-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                  <FileCheck2 className="h-4 w-4" strokeWidth={2} />
                  <span>প্রয়োজনীয় কাগজপত্র চেকলিস্ট</span>
                </p>
                <div className="space-y-2">
                  {DOC_CHECKLIST_ITEMS.map((docItem) => {
                    const checked = Boolean(checkedDocs[docItem.id]);
                    return (
                      <label
                        key={docItem.id}
                        className="flex items-start gap-2.5 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDoc(docItem.id)}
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
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    IPTSP প্রোভাইডারকে জিজ্ঞাসা করার বার্তা (কপি করে পাঠান)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopy('provider-q', PROVIDER_QUESTIONS_COPY_TEXT)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 px-3 py-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:border-[#E9A426] cursor-pointer"
                  >
                    {copiedId === 'provider-q' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.4} />
                        <span>কপি হয়েছে</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.9} />
                        <span>প্রশ্ন কপি করুন</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="rounded-xl border border-[#FAF6F0]/10 bg-[#06231E] text-[#FAF6F0] p-3 text-[11px] sm:text-xs font-sans whitespace-pre-wrap leading-relaxed">
                  {PROVIDER_QUESTIONS_COPY_TEXT}
                </pre>
              </div>

              <button
                type="button"
                onClick={onOpenSip096}
                className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
              >
                <span>096 SIP তথ্য বসান ও রিয়েল WSS টেস্ট করুন</span>
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </>
          )}

          {selectedPath === 'sim' && (
            <>
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                নিজের Android SIM গেটওয়ে অ্যাপ পেয়ারিং
              </h3>
              <ol className="space-y-2 text-sm text-[#355952] dark:text-[#B9CFC9] list-decimal list-inside">
                <li>নিচে বা কার্ড থেকে “SIM গেটওয়ে” খুলে একটি পেয়ারিং কোড ও QR তৈরি করুন।</li>
                <li>ব্যবসার Android ফোনে Xona SIM Gateway অ্যাপ খুলে QR স্ক্যান বা কোড বসান।</li>
                <li>এখন প্যানেলের ডায়ালার থেকেই এক ক্লিকে কাস্টমারের নাম্বারে কল যাবে এবং ফোনের মিসড কল স্বয়ংক্রিয়ভাবে কলব্যাক টিকেটে জমা হবে।</li>
              </ol>

              <div className="rounded-xl border border-[#E9A426]/35 bg-[#E9A426]/10 p-3 text-xs text-[#704A03] dark:text-[#FBE2A8] flex items-start gap-2">
                <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5 text-[#E9A426]" strokeWidth={2} />
                <span>
                  Android সিস্টেমের নিয়ম অনুযায়ী সাধারণ SIM কলে AI কথা বলতে পারে না—হ্যান্ডসেটে মানুষ কথা বলবেন। স্বয়ংক্রিয় AI কলের জন্য 096 বা ওয়েবসাইট উইজেট ব্যবহার করুন।
                </span>
              </div>

              <button
                type="button"
                onClick={onOpenSim}
                className="xona-btn-primary px-5 py-2.5 text-sm cursor-pointer"
              >
                <span>SIM গেটওয়ে পেয়ারিং খুলুন</span>
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </>
          )}

          {selectedPath === 'forward096' && (
            <>
              <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                পুরনো মোবাইল/হটলাইন নাম্বার থেকে 096-এ কল ফরওয়ার্ড
              </h3>
              <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                কাস্টমারদের পরিচিত পুরনো মোবাইল নাম্বার বদলাতে চান না? নিচে আপনার 096 নাম্বারটি বসিয়ে ব্যবসায়িক ফোনের ডায়ালার থেকে কোড ডায়াল করলেই কল 096-এ চলে যাবে।
              </p>

              <div>
                <label
                  htmlFor="wizard-096-number"
                  className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1"
                >
                  আপনার 096 নাম্বার
                </label>
                <input
                  id="wizard-096-number"
                  type="text"
                  value={forwardTarget096}
                  onChange={(e) => setForwardTarget096(e.target.value)}
                  placeholder="যেমন: 096XXXXXXXX"
                  className="xona-input font-mono text-sm max-w-xs placeholder:italic"
                />
              </div>

              <div className="space-y-2">
                {forwardingCodes.map((row) => (
                  <div
                    key={row.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 px-3.5 py-2 text-xs"
                  >
                    <span className="text-[#355952] dark:text-[#B9CFC9]">{row.label}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <code className="font-mono font-bold text-[#06231E] dark:text-[#E9A426]">
                        {row.code}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopy(row.id, row.code)}
                        aria-label={`${row.label} কোড কপি করুন`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 hover:border-[#E9A426] cursor-pointer"
                      >
                        {copiedId === row.id ? (
                          <Check className="h-3.5 w-3.5 text-[#2FBF71]" strokeWidth={2.4} />
                        ) : (
                          <Copy className="h-3.5 w-3.5" strokeWidth={1.8} />
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={onOpenSip096}
                className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
              >
                <span>096 SIP সেটিংস যাচাই করুন</span>
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </button>
            </>
          )}
        </div>

        {/* Right: Real-State Go-Live Checklist */}
        <div className="lg:col-span-5 rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/65 dark:bg-[#06231E]/65 p-5 space-y-4">
          <div>
            <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              বাস্তব অবস্থা (স্বয়ংক্রিয়)
            </p>
            <h3 className="mt-0.5 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              গো-লাইভ চেকলিস্ট
            </h3>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-1">
              আপনার প্রকৃত সেটআপ ও ব্যালান্স অনুযায়ী প্রতিটি ধাপ স্বয়ংক্রিয়ভাবে টিক চিহ্ন পাবে।
            </p>
          </div>

          <ul className="space-y-3">
            {goLiveItems.map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-2.5 rounded-xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 px-3.5 py-2.5 text-xs sm:text-sm"
              >
                {item.done ? (
                  <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                ) : (
                  <Circle className="h-4 w-4 text-[#4C7169]/55 dark:text-[#B9CFC9]/45 shrink-0 mt-0.5" strokeWidth={1.8} />
                )}
                <span
                  className={
                    item.done
                      ? 'font-semibold text-[#177442] dark:text-[#7CE8AB]'
                      : 'text-[#355952] dark:text-[#B9CFC9]'
                  }
                >
                  {item.label}
                </span>
              </li>
            ))}
          </ul>

          <div className="pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            {goLiveItems.every((i) => i.done) ? (
              <span className="font-bold text-[#2FBF71]">
                সব প্রয়োজনীয় ধাপ সম্পন্ন — আপনার কল চ্যানেল লাইভ ব্যবহারের জন্য প্রস্তুত।
              </span>
            ) : (
              <span>বাকি ধাপগুলো সম্পন্ন করলে কল চ্যানেল সম্পূর্ণ লাইভ হবে।</span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
