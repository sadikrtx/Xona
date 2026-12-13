import React, { useEffect, useState } from 'react';
import {
  Check,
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
import { formatEnNumber } from '../../lib/billingUtils';
import type { LaunchFaqItem, LaunchSettings, TenantRecord } from '../../types/xona';

interface AdminLaunchControlsViewProps {
  tenants: TenantRecord[];
}

export function AdminLaunchControlsView({ tenants }: AdminLaunchControlsViewProps) {
  const { launchSettings, updateLaunchSettings } = useSiteSettings();
  const [draft, setDraft] = useState<LaunchSettings>(launchSettings);
  const [activePolicyTab, setActivePolicyTab] = useState<'privacy' | 'terms' | 'refund'>('privacy');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setDraft(launchSettings);
  }, [launchSettings]);

  const demoCapableTenants = tenants.filter((t) => Boolean(t.widgetKey && t.widgetKey.trim()));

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
                  {t.businessName} ({formatEnNumber(t.minutesBalance)} মিনিট)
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
                className="xona-input font-mono text-sm"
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
                className="xona-input font-mono text-sm"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 2. ANNOUNCEMENT BANNER & MAINTENANCE MODE */}
      <section className="xona-glass p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#E9A426]/16 text-[#9B660A] dark:text-[#E9A426]">
            <Megaphone className="h-5 w-5" strokeWidth={1.8} />
          </div>
          <div>
            <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              ঘোষণা ব্যানার ও রক্ষণাবেক্ষণ মোড
            </h2>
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
                <span className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                  প্রশ্ন #{formatEnNumber(idx + 1)}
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
