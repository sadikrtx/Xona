import React, { useEffect, useState } from 'react';
import {
  Bot,
  Check,
  Loader2,
  Mic,
  Pencil,
  Plus,
  Sparkles,
  Star,
  Trash2,
  UserRound,
  X,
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
import { syncPublicWidgetIfPresent } from '../../lib/publicWidgetSync';
import {
  toBanglaNumber,
  type AiAgentChannelScope,
  type AiAgentProfileRecord,
  type AiAgentTone,
  type AiVoiceOption,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';

interface AiAgentsTabProps {
  tenant: TenantRecord | null;
  onSavedToast: (msg: string) => void;
  onNavigateTab?: (tab: TenantTabId, subtab?: string) => void;
}

const CHANNEL_LABELS: Record<AiAgentChannelScope, string> = {
  all: 'সব চ্যানেল',
  widget: 'ওয়েব উইজেট',
  '096': '০৯৬ ফোন লাইন',
  outbound: 'আউটবাউন্ড ক্যাম্পেইন',
};

const TONE_LABELS: Record<AiAgentTone, string> = {
  friendly: 'আন্তরিক ও সহজ',
  formal: 'পেশাদার ও মার্জিত',
  sales: 'সেলস ও কনভার্টিং',
};

const AGENT_PRESETS: {
  name: string;
  roleTitle: string;
  voice: AiVoiceOption;
  tone: AiAgentTone;
  channelScope: AiAgentChannelScope;
  greeting: string;
  instructions: string;
}[] = [
  {
    name: 'সারা — রিসেপশনিস্ট',
    roleTitle: '২৪/৭ ইনবাউন্ড রিসেপশনিস্ট',
    voice: 'female',
    tone: 'friendly',
    channelScope: 'widget',
    greeting: 'আসসালামু আলাইকুম! আমি সারা, কীভাবে আপনাকে সাহায্য করতে পারি?',
    instructions:
      'কাস্টমারকে আন্তরিকভাবে স্বাগত জানান। প্রোডাক্টের দাম, ডেলিভারি চার্জ ও অফিস সময় সংক্ষেপে উত্তর দিন। জটিল প্রশ্ন হলে স্টাফ ট্রান্সফার বা কলব্যাক নিন।',
  },
  {
    name: 'রাহাত — অর্ডার কনফার্মেশন',
    roleTitle: 'আউটবাউন্ড অর্ডার ভেরিফিকেশন',
    voice: 'male',
    tone: 'sales',
    channelScope: 'outbound',
    greeting: 'আসসালামু আলাইকুম, আপনার অর্ডারটি কনফার্ম করার জন্য কল করেছি।',
    instructions:
      'অর্ডারের পণ্য, মোট টাকা ও ডেলিভারি ঠিকানা পরিষ্কারভাবে যাচাই করুন। কাস্টমার নিশ্চিত করলে অর্ডার কনফার্ম হিসেবে চিহ্নিত করুন।',
  },
  {
    name: 'নাফিসা — কাস্টমার সাপোর্ট',
    roleTitle: 'রিটার্ন ও ডেলিভারি সহায়তা',
    voice: 'female',
    tone: 'formal',
    channelScope: '096',
    greeting: 'স্বাগতম! কাস্টমার সাপোর্ট ডেস্ক থেকে নাফিসা বলছি, আপনার অর্ডার নম্বরটি বলবেন?',
    instructions:
      'ধৈর্য ধরে কাস্টমারের অভিযোগ শুনুন। রিটার্ন ও রিফান্ড নীতিমালা অনুযায়ী পরিষ্কার সমাধান দিন এবং প্রয়োজনে কলব্যাক টিকেট খুলুন।',
  },
];

function makeAgentId(): string {
  return `agt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function AiAgentsTab({ tenant, onSavedToast, onNavigateTab }: AiAgentsTabProps) {
  const tenantId = tenant?.tenantId ?? null;
  const [agents, setAgents] = useState<AiAgentProfileRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAgent, setEditingAgent] = useState<AiAgentProfileRecord | null>(null);
  const [name, setName] = useState('');
  const [roleTitle, setRoleTitle] = useState('');
  const [voice, setVoice] = useState<AiVoiceOption>('female');
  const [tone, setTone] = useState<AiAgentTone>('friendly');
  const [channelScope, setChannelScope] = useState<AiAgentChannelScope>('all');
  const [greeting, setGreeting] = useState('');
  const [instructions, setInstructions] = useState('');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId) {
      setAgents([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = onSnapshot(
      query(
        collection(db, 'tenants', tenantId, 'aiAgents'),
        orderBy('createdAt', 'desc'),
        limit(30),
      ),
      (snap) => {
        setAgents(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<AiAgentProfileRecord, 'id'>),
          })),
        );
        setErrorMsg(null);
        setLoading(false);
      },
      (err) => {
        console.warn('AI agents listener error:', err);
        setErrorMsg('AI এজেন্ট তালিকা লোড করা যায়নি।');
        setLoading(false);
      },
    );
    return () => unsub();
  }, [tenantId]);

  const openModal = (presetOrAgent?: (typeof AGENT_PRESETS)[number] | AiAgentProfileRecord) => {
    if (presetOrAgent && 'id' in presetOrAgent) {
      setEditingAgent(presetOrAgent);
      setName(presetOrAgent.name);
      setRoleTitle(presetOrAgent.roleTitle);
      setVoice(presetOrAgent.voice);
      setTone(presetOrAgent.tone);
      setChannelScope(presetOrAgent.channelScope);
      setGreeting(presetOrAgent.greeting);
      setInstructions(presetOrAgent.instructions);
      setActive(presetOrAgent.active);
    } else if (presetOrAgent) {
      setEditingAgent(null);
      setName(presetOrAgent.name);
      setRoleTitle(presetOrAgent.roleTitle);
      setVoice(presetOrAgent.voice);
      setTone(presetOrAgent.tone);
      setChannelScope(presetOrAgent.channelScope);
      setGreeting(presetOrAgent.greeting);
      setInstructions(presetOrAgent.instructions);
      setActive(true);
    } else {
      setEditingAgent(null);
      setName('');
      setRoleTitle('');
      setVoice('female');
      setTone('friendly');
      setChannelScope('all');
      setGreeting('আসসালামু আলাইকুম! আমি আপনার ব্যবসার AI সহকারী, কীভাবে সাহায্য করতে পারি?');
      setInstructions('');
      setActive(true);
    }
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenantId) return;
    setFormError(null);

    const cleanName = name.trim().slice(0, 80);
    const cleanRole = roleTitle.trim().slice(0, 100);
    if (!cleanName || !cleanRole) {
      setFormError('এজেন্টের নাম ও ভূমিকা লিখুন।');
      return;
    }

    setSaving(true);
    try {
      if (editingAgent) {
        await updateDoc(doc(db, 'tenants', tenantId, 'aiAgents', editingAgent.id), {
          name: cleanName,
          roleTitle: cleanRole,
          voice,
          tone,
          channelScope,
          greeting: greeting.trim().slice(0, 500),
          instructions: instructions.trim().slice(0, 2000),
          active,
          updatedAt: serverTimestamp(),
        });
        onSavedToast(`${cleanName} আপডেট হয়েছে`);
      } else {
        const newId = makeAgentId();
        const isFirst = agents.length === 0;
        await setDoc(doc(db, 'tenants', tenantId, 'aiAgents', newId), {
          tenantId,
          name: cleanName,
          roleTitle: cleanRole,
          voice,
          tone,
          channelScope,
          greeting: greeting.trim().slice(0, 500),
          instructions: instructions.trim().slice(0, 2000),
          active,
          isDefault: isFirst,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        onSavedToast(`নতুন AI এজেন্ট "${cleanName}" তৈরি হয়েছে`);
      }
      setModalOpen(false);
    } catch (err) {
      console.error('Save AI agent failed:', err);
      setFormError('এজেন্ট সেভ করা যায়নি। শুধু ব্যবসার মালিক নতুন এজেন্ট তৈরি করতে পারবেন।');
    } finally {
      setSaving(false);
    }
  };

  const handleSetDefault = async (agent: AiAgentProfileRecord) => {
    if (!tenantId || !tenant) return;
    setBusyId(agent.id);
    try {
      await Promise.all(
        agents.map((a) =>
          updateDoc(doc(db, 'tenants', tenantId, 'aiAgents', a.id), {
            isDefault: a.id === agent.id,
            updatedAt: serverTimestamp(),
          }),
        ),
      );
      await updateDoc(doc(db, 'tenants', tenantId), {
        aiSettings: {
          botName: agent.name.slice(0, 80),
          greeting: agent.greeting.slice(0, 300),
          voice: agent.voice,
        },
        updatedAt: serverTimestamp(),
      });
      void syncPublicWidgetIfPresent(tenant, { botName: agent.name.slice(0, 80) });
      onSavedToast(`"${agent.name}" মূল AI এজেন্ট হিসেবে সক্রিয় হয়েছে`);
    } catch {
      setErrorMsg('মূল এজেন্ট পরিবর্তন করা যায়নি।');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (agent: AiAgentProfileRecord) => {
    if (!tenantId) return;
    setBusyId(agent.id);
    try {
      await updateDoc(doc(db, 'tenants', tenantId, 'aiAgents', agent.id), {
        active: !agent.active,
        updatedAt: serverTimestamp(),
      });
      onSavedToast(!agent.active ? `${agent.name} চালু হয়েছে` : `${agent.name} বিরতিতে রাখা হয়েছে`);
    } catch {
      setErrorMsg('স্ট্যাটাস পরিবর্তন করা যায়নি।');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteAgent = async (agent: AiAgentProfileRecord) => {
    if (!tenantId) return;
    setBusyId(agent.id);
    try {
      await deleteDoc(doc(db, 'tenants', tenantId, 'aiAgents', agent.id));
      setConfirmDeleteId((prev) => (prev === agent.id ? null : prev));
      onSavedToast(`${agent.name} মুছে ফেলা হয়েছে`);
    } catch {
      setErrorMsg('এজেন্ট মুছে ফেলা যায়নি।');
    } finally {
      setBusyId(null);
    }
  };

  const hasBalance = (tenant?.minutesBalance ?? 0) > 0;
  const hasChannel =
    Boolean(tenant?.widgetKey) ||
    tenant?.setup?.websiteConnected === true ||
    tenant?.setup?.numberConfigured === true;
  const hasKnowledge = tenant?.setup?.knowledgeAdded === true;
  const defaultBotReady = hasBalance && hasChannel;

  return (
    <div className="space-y-6 pb-8">
      {/* Studio Banner */}
      <section className="rounded-[26px] border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/12 bg-gradient-to-r from-[#06231E] via-[#0B3B33] to-[#0E6B5C] text-[#FAF6F0] p-5 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E9A426]">
            <Bot className="h-3.5 w-3.5" />
            <span>মাল্টি-এজেন্ট ভয়েস স্টুডিও</span>
          </p>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold">
            AI এজেন্ট ও কণ্ঠস্বর
          </h1>
          <p className="text-xs sm:text-sm text-[#D6EAE5] leading-relaxed">
            ইনবাউন্ড রিসেপশন, অর্ডার কনফার্মেশন বা সাপোর্টের জন্য আলাদা আলাদা কণ্ঠ, অভিবাদন ও চ্যানেল রুট সেট করুন।
          </p>
        </div>

        <button
          type="button"
          onClick={() => openModal()}
          className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" strokeWidth={2.3} />
          <span>নতুন AI এজেন্ট</span>
        </button>
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-xs sm:text-sm text-[#8F2407] dark:text-[#FFB09A]"
        >
          {errorMsg}
        </div>
      )}

      {/* Default AI Identity Summary Strip */}
      <section className="xona-glass px-4 py-3.5 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            ডিফল্ট AI পরিচয় (মূল সেটিংস)
          </p>
          <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
            {tenant?.aiSettings?.botName || 'সহকারী'} ·{' '}
            <span className="font-medium text-[#355952] dark:text-[#B9CFC9]">
              {tenant?.aiSettings?.voice === 'male' ? 'পুরুষ কণ্ঠ' : 'নারী কণ্ঠ'}
            </span>
          </p>
          {tenant?.aiSettings?.greeting && (
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate italic">
              “{tenant.aiSettings.greeting}”
            </p>
          )}
        </div>
        {onNavigateTab && (
          <button
            type="button"
            onClick={() => onNavigateTab('settings', 'ai')}
            className="xona-btn-secondary px-4 py-2 text-xs shrink-0 self-start sm:self-center cursor-pointer"
          >
            <span>ডিফল্ট সেটিংস পরিবর্তন</span>
          </button>
        )}
      </section>

      {/* Active Agent Studio Cards (FIRST) */}
      {loading ? (
        <div className="xona-glass p-10 flex items-center justify-center gap-2 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
          <Loader2 className="h-5 w-5 animate-spin text-[#E9A426]" />
          <span>AI এজেন্ট লোড হচ্ছে...</span>
        </div>
      ) : agents.length === 0 ? (
        <div className="xona-glass p-7 sm:p-8 text-center space-y-3">
          <div className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.06] dark:bg-[#06231E]/60 text-[#06231E] dark:text-[#FAF6F0]">
            <span
              className={`h-2 w-2 rounded-full ${
                defaultBotReady ? 'bg-[#2FBF71]' : 'bg-[#E9A426]'
              }`}
            />
            <span>
              {defaultBotReady
                ? hasKnowledge
                  ? 'চ্যানেল ও মিনিট প্রস্তুত'
                  : 'চ্যানেল ও মিনিট প্রস্তুত (জ্ঞানভাণ্ডার যোগ করলে উত্তর আরও নির্ভুল হবে)'
                : !hasChannel && !hasBalance
                  ? 'প্রস্তুতি অসম্পূর্ণ — চ্যানেল ও মিনিট ব্যালান্স প্রয়োজন'
                  : !hasChannel
                    ? 'প্রস্তুতি অসম্পূর্ণ — এখনো কোনো চ্যানেল বা ওয়েব উইজেট যুক্ত হয়নি'
                    : 'প্রস্তুতি অসম্পূর্ণ — কল গ্রহণের জন্য মিনিট ব্যালান্স প্রয়োজন'}
            </span>
          </div>
          <p className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            ডিফল্ট AI প্রোফাইল: “{tenant?.aiSettings?.botName || 'সহকারী'}”
          </p>
          <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
            নিচের যেকোনো টেমপ্লেটে ক্লিক করে অথবা নতুন এজেন্ট তৈরি করে আলাদা চ্যানেলের জন্য আলাদা কণ্ঠ ও স্ক্রিপ্ট সেট করুন।
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {agents.map((agent) => (
            <article
              key={agent.id}
              className={`xona-glass p-5 flex flex-col justify-between gap-4 ${
                agent.isDefault ? 'ring-1 ring-[#E9A426]/60' : ''
              } ${!agent.active ? 'opacity-65' : ''}`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                        agent.voice === 'female'
                          ? 'bg-[#E9A426]/18 text-[#9A650B] dark:text-[#E9A426]'
                          : 'bg-[#0E6B5C]/18 text-[#0E6B5C] dark:text-[#6EE7C8]'
                      }`}
                    >
                      {agent.voice === 'female' ? (
                        <Mic className="h-5 w-5" />
                      ) : (
                        <UserRound className="h-5 w-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {agent.name}
                        </h2>
                        {agent.isDefault && (
                          <Star className="h-3.5 w-3.5 fill-[#E9A426] text-[#E9A426] shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                        {agent.roleTitle}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={agent.active}
                    disabled={busyId === agent.id}
                    onClick={() => void handleToggleActive(agent)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                      agent.active ? 'bg-[#2FBF71]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                        agent.active ? 'translate-x-4.5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  <span className="rounded-lg bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10 px-2 py-0.5 text-[#06231E] dark:text-[#FAF6F0]">
                    {agent.voice === 'female' ? 'নারী কণ্ঠ' : 'পুরুষ কণ্ঠ'}
                  </span>
                  <span className="rounded-lg bg-[#E9A426]/14 px-2 py-0.5 text-[#8A5906] dark:text-[#F6CB73]">
                    {TONE_LABELS[agent.tone]}
                  </span>
                  <span className="rounded-lg bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10 px-2 py-0.5 text-[#355952] dark:text-[#B9CFC9]">
                    {CHANNEL_LABELS[agent.channelScope]}
                  </span>
                </div>

                {agent.greeting && (
                  <p className="rounded-xl bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/60 px-3 py-2 text-xs italic text-[#274640] dark:text-[#D4E6E1] line-clamp-2">
                    “{agent.greeting}”
                  </p>
                )}

                {agent.instructions && (
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] line-clamp-3 leading-relaxed">
                    {agent.instructions}
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 flex items-center justify-between gap-2">
                {agent.isDefault ? (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1A7D48] dark:text-[#6EE7A8]">
                    <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                    <span>মূল এজেন্ট</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busyId === agent.id}
                    onClick={() => void handleSetDefault(agent)}
                    className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer disabled:opacity-50"
                  >
                    মূল এজেন্ট সেট করুন
                  </button>
                )}

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openModal(agent)}
                    aria-label="এডিট"
                    className="p-1.5 rounded-xl text-[#4C7169] hover:text-[#06231E] dark:text-[#B9CFC9] dark:hover:text-[#FAF6F0] cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  {confirmDeleteId === agent.id ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === agent.id}
                        onClick={() => void handleDeleteAgent(agent)}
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
                      disabled={busyId === agent.id}
                      onClick={() => setConfirmDeleteId(agent.id)}
                      aria-label="মুছে ফেলুন"
                      className="p-1.5 rounded-xl text-[#4C7169] hover:text-[#E4572E] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Agent Count Footer */}
      {agents.length > 0 && (
        <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
          মোট {toBanglaNumber(agents.length)}টি AI এজেন্ট কনফিগার করা আছে।
        </p>
      )}

      {/* Quick Starter Templates Strip (BELOW Active Agents) */}
      <section className="space-y-2.5 pt-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>রেডিমেড বাংলা এজেন্ট টেমপ্লেট — ১ ক্লিকে শুরু করুন</span>
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {AGENT_PRESETS.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() => openModal(preset)}
              className="text-left rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#0A2E27]/70 p-4 hover:border-[#E9A426] transition-all cursor-pointer space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {preset.name}
                </span>
                <span className="text-[11px] font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  + ব্যবহার করুন
                </span>
              </div>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">{preset.roleTitle}</p>
              <p className="text-[11px] text-[#355952] dark:text-[#C5DBD5]">
                {preset.voice === 'female' ? 'নারী কণ্ঠ' : 'পুরুষ কণ্ঠ'} · {TONE_LABELS[preset.tone]} ·{' '}
                {CHANNEL_LABELS[preset.channelScope]}
              </p>
            </button>
          ))}
        </div>
      </section>

      {/* Create / Edit Agent Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="AI এজেন্ট ফর্ম"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5 bg-[#06231E]/70 backdrop-blur-sm"
        >
          <div className="w-full max-w-xl max-h-[92vh] sm:max-h-[90vh] flex flex-col rounded-t-[26px] sm:rounded-[26px] border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/14 bg-[#FAF6F0] dark:bg-[#0A2E27] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {editingAgent ? `এডিট — ${editingAgent.name}` : 'নতুন AI এজেন্ট তৈরি করুন'}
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
              onSubmit={(e) => void handleSaveAgent(e)}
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    এজেন্টের নাম *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="যেমন: সারা — রিসেপশনিস্ট"
                    className="xona-input text-sm placeholder:italic"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    দায়িত্ব / ভূমিকা *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={roleTitle}
                    onChange={(e) => setRoleTitle(e.target.value)}
                    placeholder="যেমন: ইনবাউন্ড অর্ডার ও তথ্য সহকারী"
                    className="xona-input text-sm placeholder:italic"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    কণ্ঠস্বর
                  </label>
                  <select
                    value={voice}
                    onChange={(e) => setVoice(e.target.value as AiVoiceOption)}
                    className="xona-input text-xs"
                  >
                    <option value="female">নারী কণ্ঠ (বাংলা)</option>
                    <option value="male">পুরুষ কণ্ঠ (বাংলা)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    কথাবার্তার ধরন
                  </label>
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value as AiAgentTone)}
                    className="xona-input text-xs"
                  >
                    <option value="friendly">আন্তরিক ও সহজ</option>
                    <option value="formal">পেশাদার ও মার্জিত</option>
                    <option value="sales">সেলস ও কনভার্টিং</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                    চ্যানেল রুট
                  </label>
                  <select
                    value={channelScope}
                    onChange={(e) => setChannelScope(e.target.value as AiAgentChannelScope)}
                    className="xona-input text-xs"
                  >
                    <option value="all">সব চ্যানেল</option>
                    <option value="widget">ওয়েব উইজেট</option>
                    <option value="096">০৯৬ ফোন লাইন</option>
                    <option value="outbound">আউটবাউন্ড ক্যাম্পেইন</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                  প্রথম অভিবাদন বাক্য
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={greeting}
                  onChange={(e) => setGreeting(e.target.value)}
                  placeholder="যেমন: আসসালামু আলাইকুম! আমি আপনার সহকারী..."
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1">
                  বিশেষ নির্দেশনা / স্ক্রিপ্ট গাইড
                </label>
                <textarea
                  rows={4}
                  maxLength={2000}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="যেমন: এজেন্ট কীভাবে কথা বলবে, কখন অর্ডার নেবে এবং কখন স্টাফকে কল দেবে..."
                  className="xona-input text-sm placeholder:italic"
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 px-4 py-3">
                <span className="text-xs sm:text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  এই AI এজেন্ট সক্রিয় রাখুন
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={active}
                  onClick={() => setActive((prev) => !prev)}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    active ? 'bg-[#2FBF71]' : 'bg-[#0E6B5C]/25 dark:bg-[#FAF6F0]/20'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-[#FAF6F0] shadow transition-transform ${
                      active ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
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
                  {saving ? 'সেভ হচ্ছে...' : 'এজেন্ট সেভ করুন'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
