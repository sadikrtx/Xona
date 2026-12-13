import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  FileText,
  Loader2,
  Megaphone,
  PhoneCall,
  Plus,
  Rocket,
  Save,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { formatBnNumber } from '../../lib/billingUtils';
import type {
  AdminTabId,
  LaunchFaqItem,
  LaunchSettings,
  TenantRecord,
} from '../../types/xona';

interface AdminLaunchControlsViewProps {
  tenants: TenantRecord[];
  payVerifyEnabled?: boolean;
  payVerifyLoaded?: boolean;
  totalCallsCount?: number;
  onNavigateTab?: (tab: AdminTabId) => void;
}

export function AdminLaunchControlsView({
  tenants,
  payVerifyEnabled = false,
  payVerifyLoaded = false,
  totalCallsCount = 0,
  onNavigateTab,
}: AdminLaunchControlsViewProps) {
  const {
    workerUrl,
    activePlans,
    plansLoaded,
    launchSettings,
    updateLaunchSettings,
  } = useSiteSettings();
  const [draft, setDraft] = useState<LaunchSettings>(launchSettings);
  const [activePolicyTab, setActivePolicyTab] = useState<'privacy' | 'terms' | 'refund'>('privacy');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [workerProbeState, setWorkerProbeState] = useState<{
    status: 'idle' | 'checking' | 'ok' | 'error';
    message: string;
  }>({ status: 'idle', message: '' });

  useEffect(() => {
    setDraft(launchSettings);
  }, [launchSettings]);

  const demoCapableTenants = tenants.filter((t) => Boolean(t.widgetKey && t.widgetKey.trim()));

  const handleProbeWorkerHealth = async () => {
    const clean = workerUrl.trim().replace(/\/+$/, '');
    if (!clean) {
      setWorkerProbeState({
        status: 'error',
        message: 'Worker URL এখনো সেট করা হয়নি। সেটিংস থেকে URL যুক্ত করুন।',
      });
      return;
    }
    setWorkerProbeState({ status: 'checking', message: 'Worker /health যাচাই হচ্ছে...' });
    try {
      const res = await fetch(`${clean}/health`, { method: 'GET' });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; status?: string } | null;
      if (res.ok && data?.ok === true) {
        setWorkerProbeState({
          status: 'ok',
          message: `HTTP ${formatBnNumber(res.status)} — Worker সচল (ok: true)`,
        });
      } else {
        setWorkerProbeState({
          status: 'error',
          message: `HTTP ${formatBnNumber(res.status)} — Worker অপ্রত্যাশিত উত্তর দিয়েছে`,
        });
      }
    } catch {
      setWorkerProbeState({
        status: 'error',
        message: 'Worker /health এ সংযোগ স্থাপন করা যায়নি (নেটওয়ার্ক বা CORS ত্রুটি)।',
      });
    }
  };

  const hasWorkerUrl = Boolean(workerUrl.trim());
  const hasActivePlans = plansLoaded && activePlans.length > 0;
  const hasPayVerifyOn = payVerifyLoaded && payVerifyEnabled;
  const hasDemoTenant = Boolean(draft.demoTenantId && draft.demoWidgetKey.trim());
  const hasSupportContact = Boolean(
    draft.contact.phone.trim() || draft.contact.whatsapp.trim() || draft.contact.email.trim(),
  );
  const hasRealTestCall = totalCallsCount > 0;

  const launchChecklistItems: Array<{
    id: string;
    label: string;
    ok: boolean;
    detail: string;
    actionLabel?: string;
    targetTab?: AdminTabId;
  }> = [
    {
      id: 'worker',
      label: 'Brain Worker URL সংযুক্ত ও সচল',
      ok: hasWorkerUrl && workerProbeState.status !== 'error',
      detail: hasWorkerUrl
        ? workerProbeState.status === 'ok'
          ? workerProbeState.message
          : workerUrl
        : 'এখনো কোনো Worker URL সেট করা হয়নি',
      actionLabel: hasWorkerUrl ? undefined : 'সেটিংসে যান',
      targetTab: 'settings',
    },
    {
      id: 'plans',
      label: 'সক্রিয় মিনিট প্যাকেজ তৈরি আছে',
      ok: hasActivePlans,
      detail: hasActivePlans
        ? `${formatBnNumber(activePlans.length)}টি সক্রিয় প্যাকেজ ল্যান্ডিং ও বিলিংয়ে দেখাচ্ছে`
        : 'কোনো সক্রিয় প্যাকেজ নেই — কাস্টমার রিচার্জ করতে পারবে না',
      actionLabel: hasActivePlans ? undefined : 'প্ল্যান তৈরি করুন',
      targetTab: 'plans',
    },
    {
      id: 'payverify',
      label: 'PayVerify স্বয়ংক্রিয় পেমেন্ট চালু',
      ok: hasPayVerifyOn,
      detail: !payVerifyLoaded
        ? 'পেমেন্ট সেটিংস লোড হচ্ছে...'
        : hasPayVerifyOn
          ? 'PayVerify চালু আছে — পেমেন্ট ভেরিফিকেশন সক্রিয়'
          : 'PayVerify বন্ধ আছে — চালু করতে প্ল্যান ও পেমেন্ট ট্যাবে যান',
      actionLabel: hasPayVerifyOn ? undefined : 'পেমেন্ট চালু করুন',
      targetTab: 'plans',
    },
    {
      id: 'demo',
      label: 'পাবলিক ডেমো টেন্যান্ট ও উইজেট Key',
      ok: hasDemoTenant,
      detail: hasDemoTenant
        ? `নির্বাচিত ডেমো টেন্যান্ট কনফিগার করা আছে (সীমা ${formatBnNumber(draft.demoCapMinutes)} মিনিট)`
        : 'নিচের ডেমো সেকশন থেকে উইজেটযুক্ত একটি ব্যবসা নির্বাচন করুন',
    },
    {
      id: 'contact',
      label: 'পাবলিক সাপোর্ট যোগাযোগ তথ্য পূর্ণ',
      ok: hasSupportContact,
      detail: hasSupportContact
        ? [draft.contact.phone, draft.contact.whatsapp, draft.contact.email].filter(Boolean).join(' · ')
        : 'সাপোর্ট ফোন, WhatsApp বা ইমেইল নিচে যুক্ত করুন',
    },
    {
      id: 'call',
      label: 'অন্তত একটি বাস্তব টেস্ট কল সম্পন্ন',
      ok: hasRealTestCall,
      detail: hasRealTestCall
        ? `মোট ${formatBnNumber(totalCallsCount)}টি কল রেকর্ড হয়েছে`
        : 'এখনো কোনো কল রেকর্ড হয়নি — কল লগ যাচাই করুন',
      actionLabel: hasRealTestCall ? undefined : 'কল লগ দেখুন',
      targetTab: 'calls',
    },
  ];

  const completedChecklistCount = launchChecklistItems.filter((item) => item.ok).length;
  const checklistPercent = Math.round((completedChecklistCount / launchChecklistItems.length) * 100);

  const handleSelectDemoTenant = (tenantId: string) => {
    if (!tenantId) {
      setDraft((prev) => ({ ...prev, demoTenantId: '', demoWidgetKey: '' }));
      return;
    }
    const found = tenants.find((t) => t.tenantId === tenantId);
    setDraft((prev) => ({
      ...prev,
      demoTenantId: tenantId,
      demoWidgetKey: found?.widgetKey?.trim() || prev.demoWidgetKey,
    }));
  };

  const handleAddFaq = () => {
    const newItem: LaunchFaqItem = {
      id: `faq_${Date.now().toString(36)}`,
      question: '',
      answer: '',
    };
    setDraft((prev) => ({ ...prev, faqs: [...prev.faqs, newItem] }));
  };

  const handleUpdateFaq = (index: number, field: 'question' | 'answer', value: string) => {
    setDraft((prev) => ({
      ...prev,
      faqs: prev.faqs.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)),
    }));
  };

  const handleDeleteFaq = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      faqs: prev.faqs.filter((_, idx) => idx !== index),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      await updateLaunchSettings(draft);
      setFeedback({ type: 'ok', text: 'লঞ্চ সেটিংস সফলভাবে সংরক্ষণ হয়েছে।' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'লঞ্চ সেটিংস সংরক্ষণ করা যায়নি।',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] flex items-center gap-1.5">
            <Rocket className="h-3.5 w-3.5" strokeWidth={2} />
            <span>পাবলিক সেলস পেজ ও ট্রায়াল নিয়ন্ত্রণ</span>
          </p>
          <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            লঞ্চ কন্ট্রোল স্টুডিও
          </h1>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="xona-btn-primary px-6 py-3 text-sm cursor-pointer shrink-0"
        >
          {saving ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              <span>সংরক্ষণ হচ্ছে...</span>
            </>
          ) : (
            <>
              <Save className="h-4 w-4" strokeWidth={2} />
              <span>সব পরিবর্তন সেভ করুন</span>
            </>
          )}
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-2xl border px-4 py-3 text-sm font-medium flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'border-[#2FBF71]/40 bg-[#2FBF71]/12 text-[#177442] dark:text-[#7CE8AB]'
              : 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
          }`}
        >
          {feedback.type === 'ok' && <Check className="h-4 w-4 shrink-0" strokeWidth={2.4} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* 0. REAL-STATE LAUNCH READINESS CHECKLIST */}
      <section className="xona-glass p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <Activity className="h-3.5 w-3.5" strokeWidth={2} />
              <span>বাস্তব স্টেট ভিত্তিক যাচাই</span>
            </p>
            <h2 className="mt-0.5 font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              প্ল্যাটফর্ম লঞ্চ প্রস্তুতি চেকলিস্ট
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-full border border-[#0E6B5C]/25 dark:border-[#E9A426]/30 bg-[#0E6B5C]/8 dark:bg-[#E9A426]/12 px-3 py-1 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits tabular-nums">
              {formatBnNumber(completedChecklistCount)}/{formatBnNumber(launchChecklistItems.length)} প্রস্তুত ({formatBnNumber(checklistPercent)}%)
            </span>
            <button
              type="button"
              disabled={workerProbeState.status === 'checking'}
              onClick={() => void handleProbeWorkerHealth()}
              className="xona-btn-secondary px-3.5 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-55"
            >
              {workerProbeState.status === 'checking' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
              )}
              <span>Worker /health পরীক্ষা করুন</span>
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-2 w-full rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#0E6B5C] to-[#E9A426] transition-all duration-300"
            style={{ width: `${checklistPercent}%` }}
          />
        </div>

        {workerProbeState.status !== 'idle' && (
          <div
            role="status"
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2 ${
              workerProbeState.status === 'ok'
                ? 'border-[#2FBF71]/40 bg-[#2FBF71]/10 text-[#177442] dark:text-[#7CE8AB]'
                : workerProbeState.status === 'error'
                  ? 'border-[#E4572E]/40 bg-[#E4572E]/10 text-[#B53714] dark:text-[#FFB09A]'
                  : 'border-[#0E6B5C]/25 bg-[#0E6B5C]/6 text-[#274640] dark:text-[#B9CFC9]'
            }`}
          >
            {workerProbeState.status === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : workerProbeState.status === 'error' ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            )}
            <span>{workerProbeState.message}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {launchChecklistItems.map((item) => (
            <div
              key={item.id}
              className={`rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5 ${
                item.ok
                  ? 'border-[#2FBF71]/30 bg-[#2FBF71]/[0.06] dark:bg-[#2FBF71]/10'
                  : 'border-[#E9A426]/35 bg-[#E9A426]/[0.06] dark:bg-[#E9A426]/10'
              }`}
            >
              <div className="flex items-start gap-2.5">
                {item.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-[#C68112] dark:text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2.2} />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    {item.label}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#355952] dark:text-[#B9CFC9] break-words">
                    {item.detail}
                  </p>
                </div>
              </div>

              {item.actionLabel && item.targetTab && onNavigateTab && (
                <button
                  type="button"
                  onClick={() => onNavigateTab(item.targetTab!)}
                  className="self-start inline-flex items-center gap-1 rounded-lg border border-[#0E6B5C]/25 dark:border-[#E9A426]/35 px-2.5 py-1 text-[11px] font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer"
                >
                  <span>{item.actionLabel}</span>
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 1. HERO COPY + LIVE DEMO AGENT + SIGNUP TRIAL MINUTES */}
      <section className="xona-glass p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
            <PhoneCall className="h-5 w-5" strokeWidth={1.8} />
          </div>
          <div>
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              হিরো বার্তা, লাইভ ডেমো ও ফ্রি ট্রায়াল
            </h2>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              ল্যান্ডিং পেজের হিরো লেখা, পাবলিক ডেমো এজেন্টের উইজেট Key ও সাইনআপ ট্রায়াল মিনিট নির্ধারণ করুন।
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
              হিরো শিরোনাম
            </label>
            <input
              type="text"
              maxLength={200}
              value={draft.heroTitle}
              onChange={(e) => setDraft((prev) => ({ ...prev, heroTitle: e.target.value }))}
              className="xona-input text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
              প্রধান বাটনের লেখা (CTA)
            </label>
            <input
              type="text"
              maxLength={100}
              value={draft.heroCtaLabel}
              onChange={(e) => setDraft((prev) => ({ ...prev, heroCtaLabel: e.target.value }))}
              className="xona-input text-sm"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
              হিরো সাবটাইটেল
            </label>
            <textarea
              rows={2}
              maxLength={600}
              value={draft.heroSubtitle}
              onChange={(e) => setDraft((prev) => ({ ...prev, heroSubtitle: e.target.value }))}
              className="xona-input text-sm"
            />
          </div>
        </div>

        <div className="pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
              ডেমো টেন্যান্ট নির্বাচন করুন
            </label>
            <select
              value={draft.demoTenantId}
              onChange={(e) => handleSelectDemoTenant(e.target.value)}
              className="xona-input text-sm"
            >
              <option value="">ডেমো এজেন্ট বন্ধ (শীঘ্রই দেখাবে)</option>
              {demoCapableTenants.map((t) => (
                <option key={t.tenantId} value={t.tenantId}>
                  {t.businessName} ({formatBnNumber(t.minutesBalance)} মিনিট)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
              ডেমো উইজেট Key
            </label>
            <input
              type="text"
              value={draft.demoWidgetKey}
              onChange={(e) => setDraft((prev) => ({ ...prev, demoWidgetKey: e.target.value }))}
              placeholder="উইজেট Key"
              className="xona-input font-mono text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
                ডেমো সীমা (মিনিট)
              </label>
              <input
                type="number"
                min={1}
                max={15}
                value={draft.demoCapMinutes}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    demoCapMinutes: Math.max(1, Math.min(15, Number(e.target.value) || 2)),
                  }))
                }
                className="xona-input xona-digits text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] mb-1.5">
                সাইনআপ ট্রায়াল (মিনিট)
              </label>
              <input
                type="number"
                min={0}
                max={60}
                value={draft.trialMinutes}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    trialMinutes: Math.max(0, Math.min(60, Number(e.target.value) || 0)),
                  }))
                }
                className="xona-input xona-digits text-sm"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. ANNOUNCEMENT BANNER & MAINTENANCE MODE WITH LIVE PREVIEW */}
      <section className="xona-glass p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#E9A426]/16 text-[#9B660A] dark:text-[#E9A426]">
            <Megaphone className="h-5 w-5" strokeWidth={1.8} />
          </div>
          <div>
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ঘোষণা ব্যানার ও রক্ষণাবেক্ষণ মোড
            </h2>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              পাবলিক ওয়েবসাইটে প্রদর্শিত ব্যানার ও রক্ষণাবেক্ষণ বিজ্ঞপ্তি লাইভ প্রিভিউ দেখে নিয়ন্ত্রণ করুন।
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                হোমপেজে ঘোষণা ব্যানার দেখান
              </span>
              <input
                type="checkbox"
                checked={draft.announcementActive}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, announcementActive: e.target.checked }))
                }
                className="h-4 w-4 accent-[#0E6B5C] cursor-pointer"
              />
            </label>
            <input
              type="text"
              maxLength={300}
              value={draft.announcementText}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, announcementText: e.target.value }))
              }
              placeholder="যেমন: নতুন ব্যবসার জন্য শুরুতেই ফ্রি টেস্ট কল চালু হয়েছে"
              className="xona-input text-sm"
            />

            <div className="rounded-xl border border-[#0E6B5C]/15 bg-[#06231E] px-3.5 py-2.5 text-xs text-[#FAF6F0]">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#E9A426] mb-1">
                লাইভ প্রিভিউ ({draft.announcementActive ? 'সক্রিয়' : 'বন্ধ'})
              </p>
              <p className={draft.announcementActive ? 'font-medium' : 'opacity-50 italic'}>
                {draft.announcementText.trim() || 'কোনো ঘোষণা লেখা হয়নি'}
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E4572E]/25 p-4 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#06231E] dark:text-[#FAF6F0]">
                <Wrench className="h-4 w-4 text-[#E4572E]" strokeWidth={1.9} />
                <span>মেইনটেন্যান্স মোড চালু করুন</span>
              </span>
              <input
                type="checkbox"
                checked={draft.maintenanceMode}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, maintenanceMode: e.target.checked }))
                }
                className="h-4 w-4 accent-[#E4572E] cursor-pointer"
              />
            </label>
            <input
              type="text"
              maxLength={400}
              value={draft.maintenanceText}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, maintenanceText: e.target.value }))
              }
              placeholder="রক্ষণাবেক্ষণ বার্তা..."
              className="xona-input text-sm"
            />

            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                draft.maintenanceMode
                  ? 'border-[#E4572E]/45 bg-[#E4572E]/12 text-[#B53714] dark:text-[#FFB09A]'
                  : 'border-[#0E6B5C]/15 bg-[#0E6B5C]/5 text-[#4C7169] dark:text-[#B9CFC9]'
              }`}
            >
              <p className="text-[10px] font-bold mb-1">
                রক্ষণাবেক্ষণ বার্তা প্রিভিউ ({draft.maintenanceMode ? 'চালু — পাবলিক সাইটে দেখাবে' : 'নিষ্ক্রিয়'})
              </p>
              <p className={draft.maintenanceMode ? 'font-medium' : 'opacity-65 italic'}>
                {draft.maintenanceText.trim() || 'সিস্টেম রক্ষণাবেক্ষণের কাজ চলছে। অল্প সময়ের মধ্যেই ফিরে আসছি।'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 3. FAQ EDITOR */}
      <section className="xona-glass p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              সাধারণ জিজ্ঞাসা (FAQ)
            </h2>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              ল্যান্ডিং পেজে প্রদর্শিত প্রশ্ন ও উত্তর এখান থেকে সম্পাদনা করুন।
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddFaq}
            className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            <span>নতুন প্রশ্ন যোগ করুন</span>
          </button>
        </div>

        <div className="space-y-3">
          {draft.faqs.map((item, idx) => (
            <div
              key={item.id || idx}
              className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                  প্রশ্ন #{formatBnNumber(idx + 1)}
                </span>
                <button
                  type="button"
                  onClick={() => handleDeleteFaq(idx)}
                  aria-label="প্রশ্ন মুছুন"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#4C7169] hover:text-[#E4572E] cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={1.8} />
                </button>
              </div>
              <input
                type="text"
                maxLength={240}
                value={item.question}
                onChange={(e) => handleUpdateFaq(idx, 'question', e.target.value)}
                placeholder="প্রশ্ন লিখুন..."
                className="xona-input text-sm font-semibold"
              />
              <textarea
                rows={2}
                maxLength={1500}
                value={item.answer}
                onChange={(e) => handleUpdateFaq(idx, 'answer', e.target.value)}
                placeholder="বিস্তারিত উত্তর লিখুন..."
                className="xona-input text-sm"
              />
            </div>
          ))}
        </div>
      </section>

      {/* 4. CONTACT DETAILS */}
      <section className="xona-glass p-6 space-y-4">
        <div>
          <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            পাবলিক সাপোর্ট ও যোগাযোগের তথ্য
          </h2>
          <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            সেলস পেজের যোগাযোগ অংশ ও নীতিমালা পাতায় এই তথ্য দেখাবে।
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">সাপোর্ট ফোন</label>
            <input
              type="text"
              maxLength={40}
              value={draft.contact.phone}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, phone: e.target.value },
                }))
              }
              placeholder="01XXXXXXXXX"
              className="xona-input font-mono text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">WhatsApp নাম্বার</label>
            <input
              type="text"
              maxLength={40}
              value={draft.contact.whatsapp}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, whatsapp: e.target.value },
                }))
              }
              placeholder="01XXXXXXXXX"
              className="xona-input font-mono text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">সাপোর্ট ইমেইল</label>
            <input
              type="email"
              maxLength={150}
              value={draft.contact.email}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, email: e.target.value },
                }))
              }
              placeholder="support@yourdomain.com"
              className="xona-input font-mono text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">অফিস সময়</label>
            <input
              type="text"
              maxLength={120}
              value={draft.contact.hours}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, hours: e.target.value },
                }))
              }
              className="xona-input text-sm"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold mb-1">অফিস ঠিকানা</label>
            <input
              type="text"
              maxLength={250}
              value={draft.contact.address}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  contact: { ...prev.contact, address: e.target.value },
                }))
              }
              placeholder="ঢাকা, বাংলাদেশ"
              className="xona-input text-sm"
            />
          </div>
        </div>
      </section>

      {/* 5. EDITABLE POLICY TEXTS */}
      <section className="xona-glass p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              গোপনীয়তা নীতি, শর্তাবলী ও রিফান্ড নীতি
            </h2>
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              { id: 'privacy' as const, label: 'গোপনীয়তা (/privacy)' },
              { id: 'terms' as const, label: 'শর্তাবলী (/terms)' },
              { id: 'refund' as const, label: 'রিফান্ড (/refund)' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActivePolicyTab(tab.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                  activePolicyTab === tab.id
                    ? 'bg-[#E9A426] text-[#06231E]'
                    : 'border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 text-[#355952] dark:text-[#B9CFC9]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <textarea
          rows={10}
          maxLength={12000}
          value={draft.policies[activePolicyTab]}
          onChange={(e) =>
            setDraft((prev) => ({
              ...prev,
              policies: {
                ...prev.policies,
                [activePolicyTab]: e.target.value,
              },
            }))
          }
          className="xona-input text-sm leading-relaxed"
        />
      </section>
    </form>
  );
}
