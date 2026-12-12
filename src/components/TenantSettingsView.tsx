import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bot,
  Building2,
  Check,
  Clock,
  Globe,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Pencil,
  Phone,
  Save,
  UserRound,
  X,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { syncPublicWidgetIfPresent } from '../lib/publicWidgetSync';
import {
  BANGLA_WEEKDAYS,
  getPlanLabel,
  getStatusLabel,
  type AiVoiceOption,
  type TenantRecord,
  type WeekdayKey,
} from '../types/xona';

interface TenantSettingsViewProps {
  tenant: TenantRecord | null;
}

type SettingsSectionId = 'business' | 'ai' | 'hours';

export function TenantSettingsView({ tenant }: TenantSettingsViewProps) {
  const { siteName } = useSiteSettings();
  const defaultBotName = `${siteName} সহকারী`;

  const [activeSection, setActiveSection] = useState<SettingsSectionId>('business');

  // Section 1: ব্যবসার তথ্য (locked by default with "এডিট" button)
  const [editingBusiness, setEditingBusiness] = useState(false);
  const [businessName, setBusinessName] = useState(tenant?.businessName ?? '');
  const [phone, setPhone] = useState(tenant?.phone ?? '');
  const [address, setAddress] = useState(tenant?.address ?? '');
  const [websiteUrl, setWebsiteUrl] = useState(tenant?.websiteUrl ?? '');
  const [savingBusiness, setSavingBusiness] = useState(false);

  // Section 2: AI পরিচিতি
  const [botName, setBotName] = useState(tenant?.aiSettings?.botName || defaultBotName);
  const [greeting, setGreeting] = useState(
    tenant?.aiSettings?.greeting ??
      'আসসালামু আলাইকুম! আমি আপনার ব্যবসার AI সহকারী, কীভাবে সাহায্য করতে পারি?',
  );
  const [voice, setVoice] = useState<AiVoiceOption>(tenant?.aiSettings?.voice ?? 'female');
  const [savingAi, setSavingAi] = useState(false);

  // Section 3: অফিস সময়
  const [openTime, setOpenTime] = useState(tenant?.officeHours?.openTime ?? '09:00');
  const [closeTime, setCloseTime] = useState(tenant?.officeHours?.closeTime ?? '21:00');
  const [holidays, setHolidays] = useState<WeekdayKey[]>(
    tenant?.officeHours?.holidays ?? ['fri'],
  );
  const [savingHours, setSavingHours] = useState(false);

  // Toast & error feedback
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Hydrate local form fields from real saved Firestore tenant document (never blanking saved values)
  useEffect(() => {
    if (!tenant) return;
    if (!editingBusiness) {
      setBusinessName(tenant.businessName ?? '');
      setPhone(tenant.phone ?? '');
      setAddress(tenant.address ?? '');
      setWebsiteUrl(tenant.websiteUrl ?? '');
    }
  }, [tenant, editingBusiness]);

  const savedBotName = tenant?.aiSettings?.botName;
  const savedGreeting = tenant?.aiSettings?.greeting;
  const savedVoice = tenant?.aiSettings?.voice;
  const savedOpenTime = tenant?.officeHours?.openTime;
  const savedCloseTime = tenant?.officeHours?.closeTime;
  const savedHolidaysKey = JSON.stringify(tenant?.officeHours?.holidays ?? null);

  useEffect(() => {
    if (savedBotName) {
      setBotName(savedBotName);
    } else {
      setBotName(defaultBotName);
    }
    if (typeof savedGreeting === 'string') {
      setGreeting(savedGreeting);
    }
    if (savedVoice === 'female' || savedVoice === 'male') {
      setVoice(savedVoice);
    }
  }, [savedBotName, savedGreeting, savedVoice, defaultBotName]);

  useEffect(() => {
    if (savedOpenTime) setOpenTime(savedOpenTime);
    if (savedCloseTime) setCloseTime(savedCloseTime);
    if (savedHolidaysKey !== 'null') {
      try {
        const parsed = JSON.parse(savedHolidaysKey);
        if (Array.isArray(parsed)) setHolidays(parsed as WeekdayKey[]);
      } catch {
        // Ignore parse failures
      }
    }
  }, [savedOpenTime, savedCloseTime, savedHolidaysKey]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const scrollToSection = (id: SettingsSectionId) => {
    setActiveSection(id);
    const el = document.getElementById(`settings-section-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSaveBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);

    if (!tenant?.tenantId) {
      setErrorBanner('অ্যাকাউন্টের তথ্য পাওয়া যায়নি। অনুগ্রহ করে আবার লগইন করুন।');
      return;
    }

    const cleanName = businessName.trim().slice(0, 120);
    const cleanPhone = phone.trim().slice(0, 30);
    const cleanAddress = address.trim().slice(0, 250);
    const cleanWebsite = websiteUrl.trim().slice(0, 200);

    if (cleanName.length < 2) {
      setErrorBanner('ব্যবসার নাম কমপক্ষে ২ অক্ষরের হতে হবে।');
      return;
    }

    if (cleanWebsite && !/^https?:\/\/.+/i.test(cleanWebsite) && !/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(cleanWebsite)) {
      setErrorBanner('সঠিক ওয়েবসাইট ঠিকানা লিখুন (যেমন: https://yourshop.com.bd)।');
      return;
    }

    setSavingBusiness(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        businessName: cleanName,
        phone: cleanPhone,
        address: cleanAddress,
        websiteUrl: cleanWebsite,
      });
      void syncPublicWidgetIfPresent(tenant, { businessName: cleanName });
      setEditingBusiness(false);
      showToast('সেভ হয়েছে');
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorBanner('ব্যবসার তথ্য সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setSavingBusiness(false);
    }
  };

  const handleCancelBusinessEdit = () => {
    setBusinessName(tenant?.businessName ?? '');
    setPhone(tenant?.phone ?? '');
    setAddress(tenant?.address ?? '');
    setWebsiteUrl(tenant?.websiteUrl ?? '');
    setErrorBanner(null);
    setEditingBusiness(false);
  };

  const handleSaveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);

    if (!tenant?.tenantId) {
      setErrorBanner('অ্যাকাউন্টের তথ্য পাওয়া যায়নি।');
      return;
    }

    const cleanBotName = botName.trim().slice(0, 80);
    const cleanGreeting = greeting.trim().slice(0, 300);

    if (!cleanBotName) {
      setErrorBanner('AI সহকারীর একটি নাম দিন।');
      return;
    }

    setSavingAi(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        aiSettings: {
          botName: cleanBotName,
          greeting: cleanGreeting,
          voice,
        },
      });
      void syncPublicWidgetIfPresent(tenant, { botName: cleanBotName });
      showToast('সেভ হয়েছে');
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorBanner('AI পরিচিতি সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setSavingAi(false);
    }
  };

  const toggleHoliday = (day: WeekdayKey) => {
    setHolidays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day],
    );
  };

  const handleSaveHours = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);

    if (!tenant?.tenantId) {
      setErrorBanner('অ্যাকাউন্টের তথ্য পাওয়া যায়নি।');
      return;
    }

    if (!openTime || !closeTime) {
      setErrorBanner('অফিস খোলা ও বন্ধের সময় নির্বাচন করুন।');
      return;
    }

    setSavingHours(true);
    try {
      await updateDoc(doc(db, 'tenants', tenant.tenantId), {
        officeHours: {
          openTime: openTime.slice(0, 10),
          closeTime: closeTime.slice(0, 10),
          holidays: holidays.slice(0, 7),
        },
      });
      showToast('সেভ হয়েছে');
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.UPDATE, `tenants/${tenant.tenantId}`);
      } catch {
        setErrorBanner('অফিস সময় সংরক্ষণ করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } finally {
      setSavingHours(false);
    }
  };

  const sections: {
    id: SettingsSectionId;
    title: string;
    subtitle: string;
    icon: typeof Building2;
  }[] = [
    {
      id: 'business',
      title: 'ব্যবসার তথ্য',
      subtitle: 'নাম, ফোন, ঠিকানা ও ওয়েবসাইট',
      icon: Building2,
    },
    {
      id: 'ai',
      title: 'AI পরিচিতি',
      subtitle: 'বটের নাম, অভিবাদন ও কণ্ঠ',
      icon: Bot,
    },
    {
      id: 'hours',
      title: 'অফিস সময়',
      subtitle: 'কর্মঘণ্টা ও সাপ্তাহিক ছুটি',
      icon: Clock,
    },
  ];

  return (
    <div className="relative">
      {/* Page Header */}
      <div className="mb-7">
        <p className="text-xs sm:text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
          ওয়ার্কস্পেস কনফিগারেশন
        </p>
        <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          সেটিংস
        </h1>
      </div>

      {/* Mobile horizontal section anchor strip */}
      <div className="lg:hidden mb-6 flex items-center gap-2 overflow-x-auto pb-1">
        {sections.map((sec) => {
          const Icon = sec.icon;
          const isCurrent = activeSection === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => scrollToSection(sec.id)}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors cursor-pointer ${
                isCurrent
                  ? 'border-[#E9A426] bg-[#E9A426]/15 text-[#06231E] dark:text-[#FAF6F0]'
                  : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
              <span>{sec.title}</span>
            </button>
          );
        })}
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="mb-6 rounded-2xl border border-[#E4572E]/45 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FFB09A] flex items-center justify-between gap-3"
        >
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            aria-label="বার্তা বন্ধ করুন"
            className="shrink-0 cursor-pointer"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* Editorial 2-Column Layout: Sticky Section Index Left (4 cols) + Stacked Settings Right (8 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        {/* Desktop Sticky Left Editorial Section List */}
        <aside className="hidden lg:block lg:col-span-4 sticky top-24 space-y-5">
          <nav className="space-y-1.5" aria-label="সেটিংস বিভাগ">
            {sections.map((sec) => {
              const Icon = sec.icon;
              const isCurrent = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => scrollToSection(sec.id)}
                  className={`w-full flex items-start gap-3.5 rounded-2xl px-4 py-3.5 text-left transition-all cursor-pointer border ${
                    isCurrent
                      ? 'border-[#E9A426]/55 bg-[#E9A426]/10 dark:bg-[#0A2E27]/90 text-[#06231E] dark:text-[#FAF6F0]'
                      : 'border-transparent hover:bg-[#0E6B5C]/[0.06] dark:hover:bg-[#FAF6F0]/[0.04] text-[#355952] dark:text-[#B9CFC9]'
                  }`}
                >
                  <Icon
                    className={`h-5 w-5 shrink-0 mt-0.5 ${
                      isCurrent ? 'text-[#0E6B5C] dark:text-[#E9A426]' : 'opacity-70'
                    }`}
                    strokeWidth={1.8}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{sec.title}</p>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]/80 mt-0.5">
                      {sec.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Quiet Account Summary Metadata */}
          <div className="pt-5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 px-2 space-y-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            <p className="font-semibold text-[#06231E] dark:text-[#FAF6F0]">অ্যাকাউন্ট সারসংক্ষেপ</p>
            <div className="flex items-center justify-between gap-2">
              <span>ইমেইল</span>
              <span className="truncate max-w-[170px] text-[#06231E] dark:text-[#FAF6F0]">
                {tenant?.ownerEmail ?? '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>প্ল্যান</span>
              <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                {tenant ? getPlanLabel(tenant.plan) : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>অবস্থা</span>
              <span className="font-semibold text-[#2FBF71]">
                {tenant ? getStatusLabel(tenant.status) : '—'}
              </span>
            </div>
          </div>
        </aside>

        {/* Right Column: Three Real Saved Sections */}
        <div className="lg:col-span-8 space-y-7">
          {/* SECTION 1: ব্যবসার তথ্য (Locked view with "এডিট" button) */}
          <section
            id="settings-section-business"
            onMouseEnter={() => setActiveSection('business')}
            className="xona-glass p-6 sm:p-8 scroll-mt-24"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <div>
                <div className="flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] text-xs font-semibold">
                  <Building2 className="h-4 w-4" strokeWidth={1.8} />
                  <span>০১ · ব্যবসার পরিচিতি</span>
                </div>
                <h2 className="mt-1.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  ব্যবসার তথ্য
                </h2>
              </div>

              {!editingBusiness ? (
                <button
                  type="button"
                  onClick={() => setEditingBusiness(true)}
                  className="xona-btn-secondary px-4 py-2 text-xs sm:text-sm cursor-pointer"
                >
                  <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
                  <span>এডিট</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  এডিট মোড চালু
                </span>
              )}
            </div>

            {!editingBusiness ? (
              /* Locked Read-Only View showing real saved values */
              <div className="mt-5 space-y-1">
                <dl className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8 text-sm">
                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <Building2 className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ব্যবসার নাম</span>
                    </dt>
                    <dd className="font-semibold text-[#06231E] dark:text-[#FAF6F0] sm:text-right">
                      {tenant?.businessName || 'দেওয়া হয়নি'}
                    </dd>
                  </div>

                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <Phone className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ফোন নাম্বার</span>
                    </dt>
                    <dd className="font-medium text-[#06231E] dark:text-[#FAF6F0] sm:text-right tabular-nums">
                      {tenant?.phone ? tenant.phone : <span className="text-[#4C7169]/70 dark:text-[#B9CFC9]/55">যোগ করা হয়নি</span>}
                    </dd>
                  </div>

                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <MapPin className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ঠিকানা</span>
                    </dt>
                    <dd className="font-medium text-[#06231E] dark:text-[#FAF6F0] sm:text-right max-w-md">
                      {tenant?.address ? tenant.address : <span className="text-[#4C7169]/70 dark:text-[#B9CFC9]/55">যোগ করা হয়নি</span>}
                    </dd>
                  </div>

                  <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <dt className="flex items-center gap-2 text-[#4C7169] dark:text-[#B9CFC9]">
                      <Globe className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                      <span>ওয়েবসাইট URL</span>
                    </dt>
                    <dd className="font-medium text-[#0E6B5C] dark:text-[#E9A426] sm:text-right break-all">
                      {tenant?.websiteUrl ? tenant.websiteUrl : <span className="text-[#4C7169]/70 dark:text-[#B9CFC9]/55">যোগ করা হয়নি</span>}
                    </dd>
                  </div>
                </dl>

                <p className="pt-3 flex items-center gap-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
                  <span>তথ্য সুরক্ষিত অবস্থায় আছে — পরিবর্তন করতে উপরের “এডিট” বাটনে চাপুন।</span>
                </p>
              </div>
            ) : (
              /* Unlocked Edit Form */
              <form onSubmit={handleSaveBusiness} className="mt-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="settings-business-name"
                      className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      ব্যবসার নাম
                    </label>
                    <input
                      id="settings-business-name"
                      type="text"
                      required
                      maxLength={120}
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      className="xona-input"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="settings-business-phone"
                      className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                    >
                      ফোন নাম্বার
                    </label>
                    <input
                      id="settings-business-phone"
                      type="tel"
                      maxLength={30}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="01XXXXXXXXX"
                      className="xona-input"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="settings-business-address"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    ঠিকানা
                  </label>
                  <input
                    id="settings-business-address"
                    type="text"
                    maxLength={250}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="যেমন: বাড়ি ১২, রোড ৫, বনানী, ঢাকা"
                    className="xona-input"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-business-website"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    ওয়েবসাইট URL
                  </label>
                  <input
                    id="settings-business-website"
                    type="text"
                    maxLength={200}
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    placeholder="https://yourbusiness.com.bd"
                    className="xona-input"
                  />
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={savingBusiness}
                    className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                  >
                    {savingBusiness ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                        <span>সেভ হচ্ছে...</span>
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4" strokeWidth={2} />
                        <span>সেভ করুন</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={savingBusiness}
                    onClick={handleCancelBusinessEdit}
                    className="xona-btn-secondary px-5 py-2.5 text-sm cursor-pointer"
                  >
                    বাতিল
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* SECTION 2: AI পরিচিতি */}
          <section
            id="settings-section-ai"
            onMouseEnter={() => setActiveSection('ai')}
            className="xona-glass p-6 sm:p-8 scroll-mt-24"
          >
            <div className="pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <div className="flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] text-xs font-semibold">
                <Bot className="h-4 w-4" strokeWidth={1.8} />
                <span>০২ · ভয়েস ও ব্যক্তিত্ব</span>
              </div>
              <h2 className="mt-1.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                AI পরিচিতি
              </h2>
              <p className="mt-1 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                কাস্টমার কল ধরার পর AI কীভাবে নিজেকে পরিচয় দেবে এবং কোন কণ্ঠে কথা বলবে তা ঠিক করুন।
              </p>
            </div>

            <form onSubmit={handleSaveAi} className="mt-6 space-y-5">
              <div>
                <label
                  htmlFor="settings-bot-name"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  বটের নাম
                </label>
                <input
                  id="settings-bot-name"
                  type="text"
                  required
                  maxLength={80}
                  value={botName}
                  onChange={(e) => setBotName(e.target.value)}
                  placeholder={defaultBotName}
                  className="xona-input"
                />
              </div>

              <div>
                <label
                  htmlFor="settings-greeting"
                  className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                >
                  প্রথম অভ্যর্থনা বার্তা
                </label>
                <textarea
                  id="settings-greeting"
                  rows={3}
                  maxLength={300}
                  value={greeting}
                  onChange={(e) => setGreeting(e.target.value)}
                  placeholder="আসসালামু আলাইকুম! আমি আপনার ব্যবসার AI সহকারী..."
                  className="xona-input resize-none"
                />
                <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
                  কল রিসিভ করার সাথে সাথে AI প্রথমেই এই বাক্যটি বলবে।
                </p>
              </div>

              {/* Voice Choice: Two Selectable Cards */}
              <div>
                <span className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2.5">
                  কণ্ঠ নির্বাচন
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {(
                    [
                      {
                        value: 'female' as AiVoiceOption,
                        title: 'নারী কণ্ঠ',
                        desc: 'সৌজন্যমূলক, কোমল ও স্পষ্ট বাংলা উচ্চারণ',
                        icon: Mic,
                      },
                      {
                        value: 'male' as AiVoiceOption,
                        title: 'পুরুষ কণ্ঠ',
                        desc: 'আত্মবিশ্বাসী, গম্ভীর ও পেশাদার বাংলা কণ্ঠ',
                        icon: UserRound,
                      },
                    ] as const
                  ).map((option) => {
                    const Icon = option.icon;
                    const selected = voice === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setVoice(option.value)}
                        aria-pressed={selected}
                        className={`relative rounded-2xl p-4 text-left border transition-all cursor-pointer ${
                          selected
                            ? 'border-[#E9A426] bg-[#E9A426]/12 dark:bg-[#E9A426]/14 shadow-[0_12px_30px_-14px_rgba(233,164,38,0.45)]'
                            : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 hover:border-[#0E6B5C]/45 dark:hover:border-[#FAF6F0]/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div
                            className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                              selected
                                ? 'bg-[#E9A426] text-[#06231E]'
                                : 'bg-[#0E6B5C]/10 text-[#0E6B5C] dark:bg-[#FAF6F0]/10 dark:text-[#FAF6F0]'
                            }`}
                          >
                            <Icon className="h-4 w-4" strokeWidth={1.9} />
                          </div>
                          {selected && (
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#E9A426] text-[#06231E]">
                              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                            </span>
                          )}
                        </div>
                        <p className="mt-3.5 text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          {option.title}
                        </p>
                        <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                          {option.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingAi}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                >
                  {savingAi ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>AI পরিচিতি সেভ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>

          {/* SECTION 3: অফিস সময় */}
          <section
            id="settings-section-hours"
            onMouseEnter={() => setActiveSection('hours')}
            className="xona-glass p-6 sm:p-8 scroll-mt-24"
          >
            <div className="pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <div className="flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] text-xs font-semibold">
                <Clock className="h-4 w-4" strokeWidth={1.8} />
                <span>০৩ · কর্মঘণ্টা ও ছুটি</span>
              </div>
              <h2 className="mt-1.5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                অফিস সময়
              </h2>
              <p className="mt-1 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                অফিস সময়ের বাইরে এবং সাপ্তাহিক ছুটির দিনে স্বয়ংক্রিয়ভাবে শুধু AI কল সামলাবে।
              </p>
            </div>

            <form onSubmit={handleSaveHours} className="mt-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="settings-open-time"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    খোলার সময়
                  </label>
                  <input
                    id="settings-open-time"
                    type="time"
                    required
                    value={openTime}
                    onChange={(e) => setOpenTime(e.target.value)}
                    className="xona-input tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="settings-close-time"
                    className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
                  >
                    বন্ধের সময়
                  </label>
                  <input
                    id="settings-close-time"
                    type="time"
                    required
                    value={closeTime}
                    onChange={(e) => setCloseTime(e.target.value)}
                    className="xona-input tabular-nums"
                  />
                </div>
              </div>

              <div>
                <span className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-2.5">
                  সাপ্তাহিক ছুটি
                </span>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                  {BANGLA_WEEKDAYS.map((day) => {
                    const isHoliday = holidays.includes(day.key);
                    return (
                      <button
                        key={day.key}
                        type="button"
                        onClick={() => toggleHoliday(day.key)}
                        aria-pressed={isHoliday}
                        className={`rounded-xl py-2.5 px-2 text-xs sm:text-sm font-semibold border transition-all cursor-pointer ${
                          isHoliday
                            ? 'border-[#E9A426] bg-[#E9A426] text-[#06231E] shadow-[0_6px_16px_-6px_rgba(233,164,38,0.65)]'
                            : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/45 dark:hover:border-[#FAF6F0]/35'
                        }`}
                      >
                        {day.short}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
                  নির্বাচিত ছুটির দিনগুলো: {holidays.length === 0
                    ? 'কোনো ছুটি নেই (সপ্তাহে ৭ দিন খোলা)'
                    : BANGLA_WEEKDAYS.filter((d) => holidays.includes(d.key))
                        .map((d) => d.full)
                        .join(', ')}
                </p>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingHours}
                  className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
                >
                  {savingHours ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                      <span>সেভ হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" strokeWidth={2} />
                      <span>অফিস সময় সেভ করুন</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>

      {/* Floating Bangla Save Success Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.2 }}
            role="status"
            aria-live="polite"
            className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 flex items-center gap-2.5 rounded-full border border-[#2FBF71]/45 bg-[#06231E] text-[#FAF6F0] px-5 py-3 text-sm font-semibold shadow-[0_18px_40px_-10px_rgba(6,35,30,0.75)]"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#2FBF71] text-[#06231E]">
              <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
            </span>
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
