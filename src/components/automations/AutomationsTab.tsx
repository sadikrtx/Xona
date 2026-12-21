import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Loader2,
  Play,
  Plus,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import {
  formatBanglaDateTime,
  toBanglaNumber,
  type AutomationActionId,
  type AutomationRuleRecord,
  type AutomationTriggerId,
  type TenantRecord,
} from '../../types/xona';

interface AutomationsTabProps {
  tenant: TenantRecord | null;
  onSavedToast: (msg: string) => void;
}

const TRIGGER_LABELS: Record<AutomationTriggerId, string> = {
  call_missed: 'কল মিস হলে',
  order_confirmed: 'অর্ডার কনফার্ম হলে',
  callback_created: 'কলব্যাক টিকেট তৈরি হলে',
  after_hours_call: 'অফিস সময়ের বাইরে কল এলে',
  low_balance: 'মিনিট ব্যালান্স কমে গেলে',
};

const ACTION_LABELS: Record<AutomationActionId, string> = {
  whatsapp_template: 'WhatsApp ফলো-আপ মেসেজ পাঠান',
  sms_template: 'অটো SMS পাঠান',
  create_callback: 'ইনবক্সে কলব্যাক টিকেট তৈরি করুন',
  courier_webhook: 'Pathao / Steadfast ওয়েববুকে পাঠান',
  google_sheet_sync: 'Google Sheet-এ সারি যোগ করুন',
  owner_alert: 'মালিককে জরুরি অ্যালার্ট পাঠান',
};

const STARTER_FLOWS: {
  name: string;
  trigger: AutomationTriggerId;
  action: AutomationActionId;
  delayMinutes: number;
  channelTarget: string;
  templateText: string;
}[] = [
  {
    name: 'মিসড কল → তাৎক্ষণিক WhatsApp ফলো-আপ',
    trigger: 'call_missed',
    action: 'whatsapp_template',
    delayMinutes: 1,
    channelTarget: 'WhatsApp Business',
    templateText:
      'আসসালামু আলাইকুম! আপনার কলটি আমরা মিস করেছি। আমাদের প্রতিনিধি কিছুক্ষণের মধ্যেই আপনাকে কল ব্যাক করবেন অথবা এখানে মেসেজ দিন।',
  },
  {
    name: 'অর্ডার কনফার্ম → কুরিয়ার পার্সেল বুকিং',
    trigger: 'order_confirmed',
    action: 'courier_webhook',
    delayMinutes: 0,
    channelTarget: 'Pathao / Steadfast Webhook',
    templateText:
      'কলে অর্ডার নিশ্চিত হলেই কাস্টমারের নাম, ফোন, ঠিকানা ও COD টাকা স্বয়ংক্রিয়ভাবে কুরিয়ার ওয়েববুকে পাঠানো হবে।',
  },
  {
    name: 'অফিস সময়ের বাইরে → কলব্যাক টিকেট + SMS',
    trigger: 'after_hours_call',
    action: 'sms_template',
    delayMinutes: 0,
    channelTarget: 'বাল্ক SMS গেটওয়ে',
    templateText:
      'ধন্যবাদ কল করার জন্য। আমাদের অফিস এখন বন্ধ আছে — আগামীকাল সকাল ৯টায় আমরা আপনাকে কল ব্যাক করব।',
  },
  {
    name: 'অর্ডার কনফার্ম → Google Sheet লিড লগ',
    trigger: 'order_confirmed',
    action: 'google_sheet_sync',
    delayMinutes: 0,
    channelTarget: 'Google Sheets',
    templateText:
      'প্রতিটি কনফার্ম হওয়া অর্ডারের তারিখ, কাস্টমার নাম, ফোন ও পণ্যের বিবরণ শিটে যোগ হবে।',
  },
];

function makeRuleId(): string {
  return `aut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function AutomationsTab({ tenant, onSavedToast }: AutomationsTabProps) {
  const tenantId = tenant?.tenantId ?? null;
  const [rules, setRules] = useState<AutomationRuleRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Builder Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState<AutomationTriggerId>('call_missed');
  const [action, setAction] = useState<AutomationActionId>('whatsapp_template');
  const [delayMinutes, setDelayMinutes] = useState('');
  const [channelTarget, setChannelTarget] = useState('');
  const [templateText, setTemplateText] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId) {
      setRules([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = onSnapshot(
      query(
        collection(db, 'tenants', tenantId, 'automations'),
        orderBy('createdAt', 'desc'),
        limit(40),
      ),
      (snap) => {
        setRules(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AutomationRuleRecord, 'id'>),
          })),
        );
        setErrorMsg(null);
        setLoading(false);
      },
      (err) => {
        console.warn('Automations listener error:', err);
        setErrorMsg('অটোমেশন তালিকা লোড করা যায়নি।');
        setLoading(false);
      },
    );
    return () => unsub();
  }, [tenantId]);

  const openBuilder = (preset?: (typeof STARTER_FLOWS)[number]) => {
    if (preset) {
      setName(preset.name);
      setTrigger(preset.trigger);
      setAction(preset.action);
      setDelayMinutes(String(preset.delayMinutes));
      setChannelTarget(preset.channelTarget);
      setTemplateText(preset.templateText);
    } else {
      setName('');
      setTrigger('call_missed');
      setAction('whatsapp_template');
      setDelayMinutes('');
      setChannelTarget('');
      setTemplateText('');
    }
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId) return;
    setFormError(null);

    const cleanName = name.trim().slice(0, 120);
    const cleanTpl = templateText.trim().slice(0, 1000);
    if (!cleanName || !cleanTpl) {
      setFormError('অটোমেশনের নাম এবং মেসেজ/অ্যাকশন বিবরণ লিখুন।');
      return;
    }

    setSaving(true);
    try {
      const ruleId = makeRuleId();
      await setDoc(doc(db, 'tenants', tenantId, 'automations', ruleId), {
        tenantId,
        name: cleanName,
        trigger,
        action,
        channelTarget: channelTarget.trim().slice(0, 200) || null,
        templateText: cleanTpl,
        delayMinutes: Math.max(0, Math.min(1440, Math.floor(Number(delayMinutes) || 0))),
        enabled: true,
        runCount: 0,
        lastRunAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setModalOpen(false);
      onSavedToast(`অটোমেশন “${cleanName}” চালু হয়েছে`);
    } catch (err) {
      console.error('Save automation failed:', err);
      setFormError('অটোমেশন সংরক্ষণ করা যায়নি। শুধু ব্যবসার মালিক নতুন নিয়ম তৈরি করতে পারবেন।');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (rule: AutomationRuleRecord) => {
    if (!tenantId) return;
    setBusyId(rule.id);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'automations', rule.id), {
        enabled: !rule.enabled,
        updatedAt: serverTimestamp(),
      });
      onSavedToast(!rule.enabled ? 'অটোমেশন চালু করা হয়েছে' : 'অটোমেশন বিরতিতে রাখা হয়েছে');
    } catch {
      setErrorMsg('অটোমেশন আপডেট করা যায়নি।');
    } finally {
      setBusyId(null);
    }
  };

  const handleSimulateRun = async (rule: AutomationRuleRecord) => {
    if (!tenantId) return;
    setBusyId(rule.id);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'automations', rule.id), {
        runCount: (Number(rule.runCount) || 0) + 1,
        lastRunAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onSavedToast(`টেস্ট সিমুলেশন সম্পন্ন — "${rule.name}"`);
    } catch {
      setErrorMsg('টেস্ট রান সংরক্ষণ করা যায়নি।');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteRule = async (rule: AutomationRuleRecord) => {
    if (!tenantId) return;
    setBusyId(rule.id);
    try {
      await deleteDoc(doc(db, 'tenants', tenantId, 'automations', rule.id));
      setConfirmDeleteId((prev) => (prev === rule.id ? null : prev));
      onSavedToast('অটোমেশন মুছে ফেলা হয়েছে');
    } catch {
      setErrorMsg('অটোমেশন মুছে ফেলা যায়নি।');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <Zap className="h-3.5 w-3.5" />
            <span>নো-কোড ট্রিগার → অ্যাকশন ফ্লো</span>
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            অটোমেশন
          </h1>
          <p className="mt-0.5 text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
            মিসড কল হলে WhatsApp/SMS, অর্ডার কনফার্ম হলে কুরিয়ার বা Google Sheet সিঙ্ক স্বয়ংক্রিয় করুন।
          </p>
        </div>

        <button
          type="button"
          onClick={() => openBuilder()}
          className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" strokeWidth={2.3} />
          <span>নতুন অটোমেশন তৈরি</span>
        </button>
      </header>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FFB09A]"
        >
          {errorMsg}
        </div>
      )}

      {/* Active Rules Visual Flow Cards (FIRST) */}
      {loading ? (
        <div className="xona-glass p-10 flex items-center justify-center gap-2 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
          <Loader2 className="h-5 w-5 animate-spin text-[#E9A426]" />
          <span>অটোমেশন লোড হচ্ছে...</span>
        </div>
      ) : rules.length === 0 ? (
        <div className="xona-glass p-8 text-center space-y-2.5">
          <Zap className="mx-auto h-9 w-9 text-[#E9A426]" strokeWidth={1.8} />
          <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            এখনো কোনো অটোমেশন চালু করা হয়নি
          </h2>
          <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
            নিচের যেকোনো ব্লুপ্রিন্ট বেছে নিন অথবা নিজের মতো ট্রিগার ও অ্যাকশন নিয়ম তৈরি করুন।
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {rules.map((rule) => (
            <article
              key={rule.id}
              className={`xona-glass p-5 space-y-4 ${!rule.enabled ? 'opacity-65' : ''}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-serif-bn text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {rule.name}
                  </h2>
                  <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                    মোট রান: {toBanglaNumber(rule.runCount || 0)} বার
                    {rule.lastRunAt ? ` · সর্বশেষ: ${formatBanglaDateTime(rule.lastRunAt)}` : ''}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={rule.enabled}
                  disabled={busyId === rule.id}
                  onClick={() => void handleToggleEnabled(rule)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    rule.enabled ? 'bg-[#2FBF71]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                      rule.enabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Visual Trigger -> Delay -> Action Flow Strip */}
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-[#0E6B5C]/25 dark:border-[#FAF6F0]/16 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 p-3 text-xs">
                <span className="rounded-lg bg-[#0E6B5C] text-[#FAF6F0] px-2.5 py-1 font-bold">
                  যখন: {TRIGGER_LABELS[rule.trigger]}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[#E9A426]" />
                {rule.delayMinutes > 0 && (
                  <>
                    <span className="inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/15 px-2 py-1 text-[11px] xona-digits">
                      <Clock className="h-3 w-3" />
                      {toBanglaNumber(rule.delayMinutes)} মিনিট পর
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[#E9A426]" />
                  </>
                )}
                <span className="rounded-lg bg-[#E9A426] text-[#06231E] px-2.5 py-1 font-bold">
                  তখন: {ACTION_LABELS[rule.action]}
                </span>
              </div>

              <p className="text-xs text-[#355952] dark:text-[#C5DBD5] leading-relaxed">
                {rule.templateText}
              </p>

              <div className="pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={busyId === rule.id}
                  onClick={() => void handleSimulateRun(rule)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/40 px-3 py-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>টেস্ট সিমুলেশন</span>
                </button>

                {confirmDeleteId === rule.id ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === rule.id}
                      onClick={() => void handleDeleteRule(rule)}
                      className="rounded-lg bg-[#E4572E] px-2.5 py-1 text-[11px] font-bold text-white hover:brightness-110 cursor-pointer disabled:opacity-50"
                    >
                      নিশ্চিত?
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-lg border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 px-2 py-1 text-[11px] font-semibold text-[#355952] dark:text-[#B9CFC9] cursor-pointer"
                    >
                      না
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busyId === rule.id}
                    onClick={() => setConfirmDeleteId(rule.id)}
                    aria-label="মুছে ফেলুন"
                    className="inline-flex items-center gap-1 text-xs text-[#E4572E] hover:underline cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>মুছুন</span>
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Starter Blueprint Strip (BELOW Active Rules) */}
      <section className="space-y-2.5 pt-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>জনপ্রিয় অটোমেশন ব্লুপ্রিন্ট — ট্যাপ করে চালু করুন</span>
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {STARTER_FLOWS.map((flow) => (
            <button
              key={flow.name}
              type="button"
              onClick={() => openBuilder(flow)}
              className="text-left rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#0A2E27]/70 p-4 hover:border-[#E9A426] transition-all cursor-pointer space-y-2"
            >
              <p className="text-xs sm:text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug">
                {flow.name}
              </p>
              <div className="flex items-center gap-1.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                <span className="truncate">{TRIGGER_LABELS[flow.trigger]}</span>
                <ArrowRight className="h-3 w-3 shrink-0 text-[#E9A426]" />
                <span className="truncate font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  {flow.channelTarget}
                </span>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Rule Builder Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="নতুন অটোমেশন ফর্ম"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 bg-[#06231E]/70 backdrop-blur-sm"
        >
          <div className="w-full max-w-xl max-h-[92vh] sm:max-h-[90vh] flex flex-col rounded-t-[26px] sm:rounded-[26px] border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                অটোমেশন নিয়ম তৈরি করুন
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="বন্ধ করুন"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[#4C7169] hover:bg-[#0E6B5C]/10 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveRule(e)}
              className="flex-1 min-h-0 overflow-y-auto xona-scroll-clean p-5 space-y-4"
            >
              {formError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-3.5 py-2.5 text-xs text-[#8F2407] dark:text-[#FFB09A]"
                >
                  {formError}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                  অটোমেশনের নাম *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="যেমন: মিসড কল হলে WhatsApp ফলো-আপ"
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    যখন (ট্রিগার)
                  </label>
                  <select
                    value={trigger}
                    onChange={(e) => setTrigger(e.target.value as AutomationTriggerId)}
                    className="xona-input text-xs"
                  >
                    {(Object.keys(TRIGGER_LABELS) as AutomationTriggerId[]).map((k) => (
                      <option key={k} value={k}>
                        {TRIGGER_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    তখন (অ্যাকশন)
                  </label>
                  <select
                    value={action}
                    onChange={(e) => setAction(e.target.value as AutomationActionId)}
                    className="xona-input text-xs"
                  >
                    {(Object.keys(ACTION_LABELS) as AutomationActionId[]).map((k) => (
                      <option key={k} value={k}>
                        {ACTION_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    অপেক্ষার সময় (মিনিট, ০ = সাথে সাথে)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1440}
                    value={delayMinutes}
                    onChange={(e) => setDelayMinutes(e.target.value)}
                    placeholder="যেমন: ০"
                    className="xona-input text-sm xona-digits tabular-nums placeholder:italic"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    টার্গেট চ্যানেল / কানেক্টর (ঐচ্ছিক)
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={channelTarget}
                    onChange={(e) => setChannelTarget(e.target.value)}
                    placeholder="যেমন: WhatsApp / Pathao / Google Sheets"
                    className="xona-input text-sm placeholder:italic"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                  মেসেজ টেমপ্লেট বা অ্যাকশন নোট *
                </label>
                <textarea
                  rows={3}
                  required
                  maxLength={1000}
                  value={templateText}
                  onChange={(e) => setTemplateText(e.target.value)}
                  placeholder="যেমন: কাস্টমারের কাছে কোন বার্তা যাবে বা কোন তথ্য সিঙ্ক হবে তা লিখুন..."
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div className="pt-3 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="xona-btn-primary px-5 py-2 text-xs sm:text-sm cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'চালু হচ্ছে...' : 'অটোমেশন চালু করুন'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
