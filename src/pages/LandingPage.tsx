import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Calculator,
  Check,
  ChevronDown,
  FileAudio,
  Globe,
  Headphones,
  Mail,
  MapPin,
  Megaphone,
  Menu,
  MessageCircle,
  Phone,
  PhoneCall,
  PhoneOutgoing,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import { BrandWordmark } from '../components/BrandWordmark';
import { DevelopedByFooter } from '../components/DevelopedByFooter';
import { PlanPricingCard } from '../components/billing/PlanPricingCard';
import { DemoCallModal } from '../components/DemoCallModal';
import { LandingChatWidget } from '../components/landing/LandingChatWidget';
import { ThemeToggle } from '../components/ThemeToggle';
import { VoiceOrb } from '../components/VoiceOrb';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import {
  buildWhatsAppSupportUrl,
  formatBnBdt,
  formatBnNumber,
  formatBnPerMinuteRate,
  isPlanPopular,
  normalizePlanType,
} from '../lib/billingUtils';
import { computeAgentComparison, evaluatePublicDemoAvailability } from '../lib/launchDefaults';
import {
  applyPageSeo,
  buildXonaJsonLdGraph,
  DEFAULT_SEO_DESCRIPTION,
  DEFAULT_SEO_TITLE,
  upsertJsonLdScript,
} from '../lib/seoUtils';
import type { BillingPlanRecord } from '../types/xona';

export function LandingPage({ initialSection }: { initialSection?: 'pricing' }) {
  const {
    siteName,
    workerUrl,
    activePlans,
    plansLoaded,
    plansError,
    retryPlans,
    launchSettings,
    launchLoaded,
    settingsLoaded,
    demoUsage,
    demoUsageLoaded,
    trialMinutes: resolvedTrial,
  } = useSiteSettings();
  const { user, authReady } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  useEffect(() => {
    const isPricing = initialSection === 'pricing';
    applyPageSeo({
      title: isPricing
        ? 'প্যাকেজ ও মূল্য – Xona (জোনা) AI Voice Call Bangladesh'
        : DEFAULT_SEO_TITLE,
      description: isPricing
        ? 'Xona (জোনা) AI কলিং প্যাকেজ ও মূল্য দেখুন — স্টার্টার ১০০ মিনিট ৳৩৯৯, গ্রোথ ৫০০ মিনিট ৳১৭৪৯ এবং বিজনেস ২০০০ মিনিট ৳৫৯৯৯। কোনো লুকানো চার্জ নেই।'
        : DEFAULT_SEO_DESCRIPTION,
      canonicalPath: isPricing ? '/pricing' : '/',
    });
    upsertJsonLdScript(
      buildXonaJsonLdGraph({
        siteName,
        plans: activePlans,
        faqs: launchSettings.faqs,
        contact: launchSettings.contact,
      }),
    );
  }, [initialSection, siteName, activePlans, launchSettings.faqs, launchSettings.contact]);

  useEffect(() => {
    if (initialSection === 'pricing') {
      const timer = window.setTimeout(() => {
        document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
      return () => window.clearTimeout(timer);
    }
  }, [initialSection]);

  // Editable comparison calculator assumptions (transparently labelled as estimates)
  const [agentCount, setAgentCount] = useState<number>(2);
  const [monthlySalaryBdt, setMonthlySalaryBdt] = useState<number>(15000);
  const [monthlyMinutes, setMonthlyMinutes] = useState<number>(1500);

  const comparison = useMemo(
    () =>
      computeAgentComparison({
        agentCount,
        monthlySalaryPerAgentBdt: monthlySalaryBdt,
        monthlyMinutes,
        plans: activePlans,
      }),
    [agentCount, monthlySalaryBdt, monthlyMinutes, activePlans],
  );

  const demoConfigLoading = !settingsLoaded || !launchLoaded || !demoUsageLoaded;
  const demoAvailability = useMemo(
    () =>
      evaluatePublicDemoAvailability({
        launchSettings,
        workerUrl,
        demoUsage,
      }),
    [launchSettings, workerUrl, demoUsage],
  );
  const hasLiveDemoConfigured = !demoConfigLoading && demoAvailability.available;
  const trialMinutes = Math.max(0, resolvedTrial || 0);
  const contact = launchSettings.contact;
  const whatsappUrl = buildWhatsAppSupportUrl(contact.whatsapp);
  const hasAnyContact = Boolean(
    contact.phone || whatsappUrl || contact.email || contact.address,
  );

  const mainPackages = useMemo(
    () => activePlans.filter((p) => normalizePlanType(p.type) !== 'topup'),
    [activePlans],
  );
  const topupPacks = useMemo(
    () => activePlans.filter((p) => normalizePlanType(p.type) === 'topup'),
    [activePlans],
  );

  const featuredPlanId = useMemo(() => {
    if (mainPackages.length === 0) return null;
    const popular = mainPackages.find((p) => isPlanPopular(p));
    if (popular) return popular.id;
    return mainPackages.length >= 2 ? mainPackages[1].id : mainPackages[0].id;
  }, [mainPackages]);

  const navLinks = [
    { href: '#features', label: 'চ্যানেল ও ফিচার' },
    { href: '#how-it-works', label: 'যেভাবে কাজ করে' },
    { href: '#comparison', label: 'খরচ তুলনা' },
    { href: '#pricing', label: 'প্ল্যান' },
    { href: '#faq', label: 'জিজ্ঞাসা' },
    ...(hasAnyContact ? [{ href: '#contact', label: 'যোগাযোগ' }] : []),
  ];

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  };

  if (launchSettings.maintenanceMode) {
    return (
      <div className="min-h-screen bg-[#06231E] text-[#FAF6F0] flex flex-col">
        <header className="border-b border-[#FAF6F0]/10 px-4 sm:px-8 h-16 flex items-center justify-between">
          <BrandWordmark className="text-2xl" />
          <div className="flex items-center gap-3">
            <ThemeToggle />
            <Link
              to={user ? '/app' : '/login'}
              className="rounded-full border border-[#FAF6F0]/20 px-4 py-2 text-xs font-semibold text-[#FAF6F0] hover:border-[#E9A426]"
            >
              {user ? 'ড্যাশবোর্ড' : 'লগইন'}
            </Link>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-[28px] border border-[#E9A426]/35 bg-[#0A2E27]/85 backdrop-blur-xl p-8 sm:p-10 text-center space-y-5 shadow-2xl">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[#E9A426]/45 bg-[#E9A426]/14 text-[#E9A426]">
              <Wrench className="h-7 w-7" strokeWidth={1.8} />
            </div>
            <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0]">
              {siteName} রক্ষণাবেক্ষণ চলছে
            </h1>
            <p className="text-sm sm:text-base leading-relaxed text-[#B9CFC9]">
              {launchSettings.maintenanceText}
            </p>
            {hasAnyContact && (
              <div className="pt-4 border-t border-[#FAF6F0]/12 flex flex-wrap items-center justify-center gap-4 text-xs text-[#E9A426]">
                {contact.phone && <span className="font-mono">{contact.phone}</span>}
                {contact.email && <span className="font-mono">{contact.email}</span>}
              </div>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#06231E] dark:bg-[#06231E] dark:text-[#FAF6F0] transition-colors duration-200">
      {/* Subtle architectural ambient glow in dark mode */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 opacity-0 dark:opacity-100 transition-opacity"
        style={{
          background:
            'radial-gradient(ellipse 68% 45% at 74% 12%, rgba(233, 164, 38, 0.12) 0%, rgba(14, 107, 92, 0.24) 42%, rgba(6, 35, 30, 0) 76%)',
        }}
      />

      {/* OPTIONAL SUPER ADMIN ANNOUNCEMENT RIBBON */}
      {launchSettings.announcementActive && launchSettings.announcementText && (
        <div className="bg-[#0E6B5C] text-[#FAF6F0] border-b border-[#E9A426]/35 px-4 py-2 text-center text-xs sm:text-sm font-medium">
          <div className="mx-auto max-w-7xl flex items-center justify-center gap-2">
            <Megaphone className="h-3.5 w-3.5 text-[#E9A426] shrink-0" strokeWidth={2} />
            <span>{launchSettings.announcementText}</span>
          </div>
        </div>
      )}

      {/* TOP BAR */}
      <header className="sticky top-[var(--xona-test-bar-h,0px)] z-40 border-b border-[#0E6B5C]/12 bg-[#FAF6F0]/90 dark:border-[#FAF6F0]/10 dark:bg-[#06231E]/86 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 h-16 sm:h-[72px]">
          <Link
            to="/"
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md shrink-0"
          >
            <BrandWordmark className="text-2xl sm:text-[26px]" />
          </Link>

          <nav
            aria-label="প্রাথমিক নেভিগেশন"
            className="hidden lg:flex items-center gap-6 xl:gap-8 text-[14px] font-medium text-[#2A4B44] dark:text-[#B9CFC9]"
          >
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="whitespace-nowrap shrink-0 transition-colors hover:text-[#0E6B5C] dark:hover:text-[#FAF6F0]"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <ThemeToggle />

            {!authReady ? (
              <div
                aria-hidden="true"
                className="h-9 w-28 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 animate-pulse"
              />
            ) : user ? (
              <Link to="/app" className="xona-btn-primary px-4 sm:px-5 py-2 text-sm whitespace-nowrap shrink-0">
                <span>ড্যাশবোর্ড</span>
                <ArrowRight className="h-4 w-4" strokeWidth={2} />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="hidden sm:inline-flex items-center justify-center rounded-full px-4 py-2 text-sm font-semibold text-[#06231E] transition-colors hover:text-[#0E6B5C] dark:text-[#FAF6F0] dark:hover:text-[#E9A426] whitespace-nowrap shrink-0"
                >
                  লগইন
                </Link>
                <Link
                  to="/signup"
                  className="xona-btn-primary px-4 sm:px-5 py-2 text-sm whitespace-nowrap shrink-0"
                >
                  শুরু করুন
                </Link>
              </>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="মেনু খুলুন"
              aria-expanded={mobileMenuOpen}
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#0E6B5C]/20 text-[#06231E] dark:border-[#FAF6F0]/15 dark:text-[#FAF6F0] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" strokeWidth={1.8} /> : <Menu className="h-5 w-5" strokeWidth={1.8} />}
            </button>
          </div>
        </div>

        {/* Mobile dropdown menu */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0] dark:bg-[#06231E] px-4 py-5 space-y-4">
            <div className="flex flex-col space-y-1.5">
              {navLinks.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-xl px-3 py-2.5 text-base font-medium text-[#06231E] hover:bg-[#0E6B5C]/10 dark:text-[#FAF6F0] dark:hover:bg-[#0A2E27]"
                >
                  {item.label}
                </a>
              ))}
            </div>
            {authReady && (
              user ? (
                <div className="pt-2 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                  <Link
                    to="/app"
                    onClick={() => setMobileMenuOpen(false)}
                    className="xona-btn-primary w-full py-2.5 text-sm"
                  >
                    <span>ড্যাশবোর্ড</span>
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </Link>
                </div>
              ) : (
                <div className="pt-2 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex items-center gap-3">
                  <Link
                    to="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="xona-btn-secondary flex-1 py-2.5 text-sm"
                  >
                    লগইন
                  </Link>
                  <Link
                    to="/signup"
                    onClick={() => setMobileMenuOpen(false)}
                    className="xona-btn-primary flex-1 py-2.5 text-sm"
                  >
                    শুরু করুন
                  </Link>
                </div>
              )
            )}
          </div>
        )}
      </header>

      <main>
        {/* ASYMMETRIC HERO SECTION WITH REAL LIVE DEMO */}
        <section className="relative overflow-hidden pt-10 pb-20 sm:pt-16 sm:pb-28 lg:pt-20 lg:pb-32">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 items-center gap-12 lg:gap-8">
              <div className="lg:col-span-7 order-2 lg:order-1 text-center lg:text-left">
                <p className="text-sm font-semibold tracking-wide text-[#0E6B5C] dark:text-[#E9A426] mb-4">
                  বাংলাদেশি ব্যবসার জন্য আধুনিক বাংলা ভয়েস AI
                </p>

                <h1 className="font-serif-bn text-[2.35rem] sm:text-5xl lg:text-[3.75rem] font-bold leading-[1.18] tracking-tight text-[#06231E] dark:text-[#FAF6F0] text-balance">
                  {launchSettings.heroTitle}
                </h1>

                <p className="mt-6 max-w-xl mx-auto lg:mx-0 text-base sm:text-lg leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                  {launchSettings.heroSubtitle}
                </p>

                <div className="mt-9 flex flex-col sm:flex-row items-stretch sm:items-center justify-center lg:justify-start gap-3.5 sm:gap-4">
                  {demoConfigLoading || !authReady ? (
                    <>
                      <div
                        aria-hidden="true"
                        className="h-[52px] w-full sm:w-52 rounded-full bg-[#0E6B5C]/14 dark:bg-[#FAF6F0]/12 animate-pulse"
                      />
                      <div
                        aria-hidden="true"
                        className="h-[52px] w-full sm:w-56 rounded-full bg-[#0E6B5C]/8 dark:bg-[#FAF6F0]/8 animate-pulse"
                      />
                    </>
                  ) : hasLiveDemoConfigured ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setDemoOpen(true)}
                        className="xona-btn-primary px-7 py-3.5 text-base cursor-pointer"
                      >
                        <PhoneCall className="h-4 w-4" strokeWidth={2} />
                        <span>{launchSettings.heroCtaLabel}</span>
                      </button>

                      {user ? (
                        <Link to="/app" className="xona-btn-secondary px-7 py-3.5 text-base">
                          <span>ড্যাশবোর্ডে যান</span>
                          <ArrowRight className="h-4 w-4" strokeWidth={2} />
                        </Link>
                      ) : (
                        <Link to="/signup" className="xona-btn-secondary px-7 py-3.5 text-base">
                          <span className="xona-digits">
                            {trialMinutes > 0
                              ? `ফ্রি অ্যাকাউন্ট খুলুন (${formatBnNumber(trialMinutes)} মিনিট ফ্রি)`
                              : 'অ্যাকাউন্ট খুলুন'}
                          </span>
                        </Link>
                      )}
                    </>
                  ) : (
                    <>
                      {user ? (
                        <Link to="/app" className="xona-btn-primary px-7 py-3.5 text-base">
                          <span>ড্যাশবোর্ডে যান</span>
                          <ArrowRight className="h-4 w-4" strokeWidth={2} />
                        </Link>
                      ) : (
                        <Link to="/signup" className="xona-btn-primary px-7 py-3.5 text-base">
                          <span className="xona-digits">
                            {trialMinutes > 0
                              ? `ফ্রি অ্যাকাউন্ট খুলুন (${formatBnNumber(trialMinutes)} মিনিট ফ্রি)`
                              : 'অ্যাকাউন্ট খুলুন'}
                          </span>
                          <ArrowRight className="h-4 w-4" strokeWidth={2} />
                        </Link>
                      )}

                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        title={demoAvailability.helperTextBn}
                        className="inline-flex items-center justify-center gap-2 rounded-full border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/18 bg-[#0E6B5C]/6 dark:bg-[#FAF6F0]/6 px-7 py-3.5 text-base font-semibold text-[#4C7169] dark:text-[#9CB7B0] opacity-75 cursor-not-allowed"
                      >
                        <PhoneCall className="h-4 w-4" strokeWidth={2} />
                        <span>শীঘ্রই · লাইভ ডেমো</span>
                      </button>
                    </>
                  )}
                </div>

                {/* Quiet editorial value line — zero pill clutter */}
                <div className="mt-9 flex flex-wrap items-center justify-center lg:justify-start gap-x-4 gap-y-2 text-sm text-[#42665E] dark:text-[#B9CFC9]/90">
                  <span>স্বাভাবিক বাংলা উচ্চারণ</span>
                  <span aria-hidden="true" className="text-[#E9A426]">
                    ·
                  </span>
                  <span>দিনরাত ২৪ ঘণ্টা সক্রিয়</span>
                  <span aria-hidden="true" className="text-[#E9A426]">
                    ·
                  </span>
                  <span>লাইভ স্টাফ হ্যান্ডঅফ</span>
                  <span aria-hidden="true" className="text-[#E9A426]">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => scrollToSection('pricing')}
                    className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                  >
                    প্ল্যান দেখুন
                  </button>
                </div>
              </div>

              {/* Right 5 columns: Interactive Live Demo Orb (skeleton while loading; disabled cleanly when voice server is not ready) */}
              <div className="lg:col-span-5 order-1 lg:order-2 flex justify-center lg:justify-end lg:pr-4">
                {demoConfigLoading ? (
                  <div
                    aria-hidden="true"
                    className="flex flex-col items-center p-4"
                  >
                    <div className="h-56 w-56 sm:h-64 sm:w-64 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 animate-pulse" />
                    <div className="mt-4 h-4 w-48 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 animate-pulse" />
                    <div className="mt-2 h-3 w-40 rounded-full bg-[#0E6B5C]/8 dark:bg-[#FAF6F0]/8 animate-pulse" />
                  </div>
                ) : hasLiveDemoConfigured ? (
                  <button
                    type="button"
                    onClick={() => setDemoOpen(true)}
                    aria-label="লাইভ AI ডেমো কলের সাথে কথা বলুন"
                    className="group relative flex flex-col items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-3xl p-4 cursor-pointer"
                  >
                    <VoiceOrb size="hero" mode="active" showWaveform />
                    <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426] transition-transform group-hover:translate-y-0.5">
                      <Sparkles className="h-4 w-4" strokeWidth={2} />
                      <span className="xona-digits">
                        {`ট্যাপ করে লাইভ ডেমো কল করুন (${formatBnNumber(launchSettings.demoCapMinutes)} মিনিট)`}
                      </span>
                    </span>
                    <span className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      সরাসরি বাংলায় কথা বলে পরীক্ষা করুন · কোনো লগইন লাগবে না
                    </span>
                  </button>
                ) : (
                  <div
                    aria-disabled="true"
                    className="relative flex flex-col items-center rounded-3xl p-4 opacity-80 cursor-not-allowed select-none text-center"
                  >
                    <VoiceOrb size="hero" mode="silent" showWaveform={false} />
                    <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                      <Sparkles className="h-4 w-4 text-[#E9A426]/70" strokeWidth={2} />
                      <span>শীঘ্রই · {demoAvailability.statusLabelBn}</span>
                    </span>
                    <span className="mt-1 text-xs text-[#4C7169] dark:text-[#9CB7B0] max-w-xs">
                      {demoAvailability.helperTextBn}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* CHANNELS & FEATURES — FOUR REAL CHANNELS + RECORDING STRIP */}
        <section
          id="features"
          className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                ৪টি কল চ্যানেল ও সক্ষমতা
              </p>
              <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold leading-tight text-[#06231E] dark:text-[#FAF6F0] text-balance">
                ওয়েবসাইট, 096 হটলাইন, SIM এবং স্টাফ অ্যাপ — সব এক প্ল্যাটফর্মে
              </h2>
            </div>

            <div className="mt-12 grid grid-cols-1 md:grid-cols-6 gap-5 lg:gap-6">
              {/* CHANNEL 1: ওয়েবসাইট কল উইজেট */}
              <article className="md:col-span-3 xona-glass xona-card-lift p-6 sm:p-8 flex flex-col justify-between overflow-hidden relative">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-16 -right-16 h-48 w-48 rounded-full blur-3xl opacity-25 dark:opacity-35"
                  style={{ background: 'radial-gradient(circle, #0E6B5C 0%, transparent 72%)' }}
                />

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/40 dark:text-[#E9A426]">
                      <Globe className="h-5 w-5" strokeWidth={1.8} />
                    </div>
                    <span className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      ব্রাউজার AI কল
                    </span>
                  </div>
                  <h3 className="mt-5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    ওয়েবসাইট কল উইজেট
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                    এক লাইনের স্ক্রিপ্ট বা QR কোড দিয়ে ওয়ার্ডপ্রেস, শপিফাই বা যেকোনো ওয়েবসাইট থেকে ভিজিটররা সরাসরি বাংলায় AI-র সাথে কথা বলবেন।
                  </p>
                </div>

                <div className="mt-7 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#06231E]/85 p-4">
                  <div className="flex items-center justify-between border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 pb-2.5 text-xs">
                    <span className="font-mono text-[#42665E] dark:text-[#B9CFC9]">
                      &lt;script src=&quot;/widget.js&quot; ...&gt;
                    </span>
                    <span className="font-semibold text-[#2FBF71]">WebRTC + AI</span>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3">
                    <p className="text-xs sm:text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                      দরকারে কল সরাসরি আপনার স্টাফের কাছে ট্রান্সফার হয়
                    </p>
                    <div aria-hidden="true" className="hidden sm:flex items-center gap-1 h-6 shrink-0">
                      {[10, 18, 12, 22, 14].map((h, idx) => (
                        <span
                          key={idx}
                          className="w-1 rounded-full bg-[#E9A426] animate-xona-wave"
                          style={{ height: `${h}px`, animationDelay: `${idx * 0.14}s` }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </article>

              {/* CHANNEL 2: 096 IPTSP হটলাইন */}
              <article className="md:col-span-3 xona-glass xona-card-lift p-6 sm:p-8 flex flex-col justify-between overflow-hidden relative">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-16 -right-16 h-48 w-48 rounded-full blur-3xl opacity-25 dark:opacity-35"
                  style={{ background: 'radial-gradient(circle, #E9A426 0%, transparent 72%)' }}
                />

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E9A426]/15 text-[#B87B0E] dark:bg-[#E9A426]/18 dark:text-[#E9A426]">
                      <PhoneOutgoing className="h-5 w-5" strokeWidth={1.8} />
                    </div>
                    <span className="font-wordmark text-sm font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                      096 IPTSP
                    </span>
                  </div>
                  <h3 className="mt-5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    096 বিজনেস হটলাইন
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                    আপনার NID বা ট্রেড লাইসেন্সে নেওয়া 096 IPTSP নাম্বার যুক্ত করে AI-কে দিয়ে অর্ডার কনফার্মেশন কল ও ব্রাউজার সফটফোন থেকে ইনকামিং-আউটগোয়িং কল পরিচালনা করুন।
                  </p>
                </div>

                <div className="mt-7 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#06231E]/85 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#42665E] dark:text-[#B9CFC9]">
                    <span>SIP / WSS সংযোগ যাচাই</span>
                    <span className="font-semibold text-[#2FBF71]">ক্যাম্পেইন ও সফটফোন</span>
                  </div>
                  <p className="text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9]">
                    পুরনো মোবাইল নাম্বার থেকেও কল ফরওয়ার্ডিং (*21* / *61*) করে 096-এ আনা যায়।
                  </p>
                </div>
              </article>

              {/* CHANNEL 3: নিজের SIM গেটওয়ে (HONEST LIMITS STATED) */}
              <article className="md:col-span-3 xona-glass xona-card-lift p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#FAF6F0]">
                      <Smartphone className="h-5 w-5" strokeWidth={1.8} />
                    </div>
                    <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                      Android সঙ্গী অ্যাপ
                    </span>
                  </div>
                  <h3 className="mt-5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    নিজের SIM গেটওয়ে
                  </h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                    প্যানেল থেকেই এক ক্লিকে আপনার নিজের Android SIM দিয়ে কাস্টমারকে কল ডায়াল করুন, মিসড কল স্বয়ংক্রিয়ভাবে কলব্যাক টিকেটে জমা রাখুন এবং ফলাফল লিখুন।
                  </p>
                </div>

                <div className="mt-5 rounded-2xl border border-[#E9A426]/30 bg-[#E9A426]/[0.07] p-3.5 text-xs text-[#355952] dark:text-[#FBE2A8] flex items-start gap-2.5">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-[#D99117] dark:text-[#E9A426] mt-0.5" strokeWidth={2} />
                  <span>
                    স্বচ্ছ তথ্য: Android সিস্টেমের সীমাবদ্ধতায় সাধারণ SIM কলে AI কথা বলে না—মানুষ হ্যান্ডসেটে কথা বলেন। স্বয়ংক্রিয় AI ভয়েস কলের জন্য 096 বা ওয়েবসাইট উইজেট ব্যবহার হয়।
                  </span>
                </div>
              </article>

              {/* CHANNEL 4: স্টাফ মোবাইল অ্যাপ */}
              <article className="md:col-span-3 xona-glass xona-card-lift p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#2FBF71]/15 text-[#1E8A50] dark:text-[#2FBF71]">
                      <Headphones className="h-5 w-5" strokeWidth={1.8} />
                    </div>
                    <span className="text-xs font-semibold text-[#2FBF71]">
                      ওয়েব + Android অ্যাপ
                    </span>
                  </div>
                  <h3 className="mt-5 font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    স্টাফ মোবাইল অ্যাপ ও রিং-গ্রুপ
                  </h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                    AI যখন কল স্টাফের কাছে পাঠায়, তখন ব্রাউজার বন্ধ থাকলেও স্টাফের ফোনে আসল কলের মতো রিং বাজে। রিং হওয়ার আগেই AI-র তৈরি কলের সারাংশ স্ক্রিনে দেখা যায়—আর যে আগে ধরবেন, কেবল তিনিই কথা বলবেন।
                  </p>
                </div>

                <div className="mt-5 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#06231E]/85 p-3.5 text-xs text-[#355952] dark:text-[#B9CFC9] flex items-center justify-between gap-3">
                  <span>একই রিং-গ্রুপ ও ফার্স্ট-অ্যান্সার লক</span>
                  <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">লাইভ সুপারভাইজার নজরদারি</span>
                </div>
              </article>

              {/* WIDE EDITORIAL STRIP: রেকর্ডিং, সারাংশ ও রিপোর্ট */}
              <article className="md:col-span-6 xona-glass xona-card-lift p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                <div className="flex items-start gap-4 max-w-2xl">
                  <div className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                    <FileAudio className="h-5 w-5" strokeWidth={1.8} />
                  </div>
                  <div>
                    <h3 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      অজানা প্রশ্নের সমাধান, রেকর্ডিং ও বিস্তারিত রিপোর্ট
                    </h3>
                    <p className="mt-2 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                      প্রতিটি কলের বাংলা সারাংশ ও ট্রান্সক্রিপ্ট সংরক্ষিত থাকে। যে প্রশ্নের উত্তর AI দিতে পারেনি, তা রিপোর্ট ট্যাব থেকে এক ট্যাপেই AI-কে শিখিয়ে দিতে পারবেন।
                    </p>
                  </div>
                </div>

                <div
                  aria-hidden="true"
                  className="flex items-center gap-1.5 px-4 py-3 rounded-2xl bg-[#0E6B5C]/8 dark:bg-[#06231E]/75 border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 shrink-0 self-start sm:self-center"
                >
                  {[8, 16, 24, 14, 28, 20, 12, 26, 18, 10, 22, 16, 9].map((h, i) => (
                    <span
                      key={i}
                      className="w-1 rounded-full bg-[#0E6B5C]/55 dark:bg-[#E9A426]/70"
                      style={{ height: `${h}px` }}
                    />
                  ))}
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section
          id="how-it-works"
          className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                স্বনির্ভর সেটআপ
              </p>
              <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                যেভাবে নিজেই চালু করবেন
              </h2>
            </div>

            <div className="relative mt-14 sm:mt-16">
              <div
                aria-hidden="true"
                className="hidden md:block absolute top-8 left-[16%] right-[16%] h-[2px] bg-gradient-to-r from-[#0E6B5C]/30 via-[#E9A426]/80 to-[#0E6B5C]/30"
              />
              <div
                aria-hidden="true"
                className="md:hidden absolute top-10 bottom-10 left-7 w-[2px] bg-gradient-to-b from-[#0E6B5C]/30 via-[#E9A426]/70 to-[#0E6B5C]/30"
              />

              <ol className="grid grid-cols-1 md:grid-cols-3 gap-10 md:gap-8">
                {[
                  {
                    num: '১',
                    title: 'ব্যবসার জ্ঞান যোগ করুন',
                    desc: 'আপনার পণ্য, মূল্য, ডেলিভারি চার্জ ও নীতিমালা প্যানেলে লিখুন—AI সাথে সাথে তা শিখে নেয়।',
                  },
                  {
                    num: '২',
                    title: 'উইজেট বা নাম্বার জুড়ুন',
                    desc: 'নাম্বার ট্যাবের ধাপে-ধাপে গাইড দেখে ওয়েবসাইট কোড, 096 SIP বা SIM অ্যাপ নিজেই সংযোগ করুন।',
                  },
                  {
                    num: '৩',
                    title: 'AI + স্টাফ একসাথে সামলান',
                    desc: 'সাধারণ প্রশ্ন ও অর্ডার কনফার্ম করবে AI; বিশেষ আলোচনায় কল সরাসরি আপনার স্টাফের ফোনে যাবে।',
                  },
                ].map((step) => (
                  <li
                    key={step.num}
                    className="relative flex md:flex-col items-start md:items-center md:text-center gap-5 md:gap-0"
                  >
                    <div className="relative z-10 flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-full border-2 border-[#E9A426] bg-[#FAF6F0] dark:bg-[#06231E] font-serif-bn text-2xl sm:text-3xl font-bold text-[#0E6B5C] dark:text-[#E9A426] shadow-[0_0_28px_-6px_rgba(233,164,38,0.55)]">
                      {step.num}
                    </div>
                    <div className="md:mt-6">
                      <h3 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {step.title}
                      </h3>
                      <p className="mt-2.5 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9] max-w-xs">
                        {step.desc}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* HONEST COST COMPARISON VS CALL-CENTRE AGENT (EDITABLE ASSUMPTIONS) */}
        <section
          id="comparison"
          className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                স্বচ্ছ খরচ তুলনা
              </p>
              <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                কল সেন্টার কর্মী বনাম {siteName} — নিজেই হিসাব মিলিয়ে দেখুন
              </h2>
              <p className="mt-3 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9]">
                আপনার নিজের অনুমান (কর্মী সংখ্যা, বেতন ও মাসিক মিনিট) পরিবর্তন করলে সাথে সাথে প্রকৃত প্ল্যান-রেট অনুযায়ী হিসাব আপডেট হবে।
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Editable Assumptions Panel */}
              <div className="lg:col-span-7 xona-glass p-6 sm:p-8 space-y-6">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                    <Calculator className="h-5 w-5" strokeWidth={1.8} />
                  </div>
                  <div>
                    <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      আপনার ব্যবসার অনুমান বসান
                    </h3>
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      যেকোনো মান আপনার প্রয়োজন অনুযায়ী বদলে নিতে পারেন
                    </p>
                  </div>
                </div>

                {/* Agent count */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <label htmlFor="calc-agents" className="font-semibold">
                      কল সেন্টার কর্মী সংখ্যা
                    </label>
                    <span className="font-bold text-[#0E6B5C] dark:text-[#E9A426] tabular-nums">
                      {formatBnNumber(agentCount)} জন
                    </span>
                  </div>
                  <input
                    id="calc-agents"
                    type="range"
                    min={1}
                    max={15}
                    value={agentCount}
                    onChange={(e) => setAgentCount(Number(e.target.value) || 1)}
                    className="w-full accent-[#E9A426] cursor-pointer"
                  />
                </div>

                {/* Monthly salary per agent */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <label htmlFor="calc-salary" className="font-semibold">
                      প্রতি কর্মীর মাসিক বেতন (৳)
                    </label>
                    <input
                      id="calc-salary"
                      type="number"
                      min={3000}
                      max={200000}
                      step={500}
                      value={monthlySalaryBdt}
                      onChange={(e) => setMonthlySalaryBdt(Math.max(1000, Number(e.target.value) || 1000))}
                      className="xona-input w-32 py-1.5 px-3 text-right font-mono text-sm"
                    />
                  </div>
                  <input
                    aria-label="বেতন স্লাইডার"
                    type="range"
                    min={5000}
                    max={40000}
                    step={500}
                    value={Math.min(40000, monthlySalaryBdt)}
                    onChange={(e) => setMonthlySalaryBdt(Number(e.target.value) || 5000)}
                    className="w-full accent-[#E9A426] cursor-pointer"
                  />
                </div>

                {/* Monthly minutes */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <label htmlFor="calc-minutes" className="font-semibold">
                      মাসে মোট কলের সময় (মিনিট)
                    </label>
                    <input
                      id="calc-minutes"
                      type="number"
                      min={100}
                      max={100000}
                      step={100}
                      value={monthlyMinutes}
                      onChange={(e) => setMonthlyMinutes(Math.max(0, Number(e.target.value) || 0))}
                      className="xona-input w-32 py-1.5 px-3 text-right font-mono text-sm"
                    />
                  </div>
                  <input
                    aria-label="মাসিক মিনিট স্লাইডার"
                    type="range"
                    min={200}
                    max={15000}
                    step={100}
                    value={Math.min(15000, monthlyMinutes)}
                    onChange={(e) => setMonthlyMinutes(Number(e.target.value) || 200)}
                    className="w-full accent-[#E9A426] cursor-pointer"
                  />
                </div>

                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] pt-2 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                  নোট: মানুষ কর্মীর হিসাবে শুধু মূল বেতন ধরা হয়েছে (ইন্টারনেট, ডেস্ক, অফিস ভাড়া বা ওভারটাইম যোগ করা হয়নি)। {siteName}-র মিনিট-রেট সুপার অ্যাডমিন প্রকাশিত সক্রিয় প্ল্যান থেকে নেওয়া।
                </p>
              </div>

              {/* Transparent Output Comparison Card */}
              <div className="lg:col-span-5 xona-glass-elevated p-6 sm:p-8 flex flex-col justify-between space-y-6">
                <div className="space-y-5">
                  <div className="rounded-2xl border border-[#0E6B5C]/14 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/75 dark:bg-[#06231E]/70 p-4">
                    <p className="text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9]">
                      কর্মী বেতনের মাসিক খরচ ({formatBnNumber(agentCount)} জন)
                    </p>
                    <p className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                      {formatBnBdt(comparison.humanMonthlyCostBdt)}
                    </p>
                  </div>

                  <div className="rounded-2xl border border-[#E9A426]/40 bg-[#E9A426]/10 p-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                        {siteName} আনুমানিক মাসিক খরচ
                      </span>
                      {comparison.referencePlanName && (
                        <span className="text-[#4C7169] dark:text-[#B9CFC9]">
                          রেট ভিত্তি: {comparison.referencePlanName}
                        </span>
                      )}
                    </div>

                    {comparison.xonaMonthlyCostBdt !== null && comparison.xonaPerMinuteRateBdt !== null ? (
                      <>
                        <p className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                          {formatBnBdt(comparison.xonaMonthlyCostBdt)}
                        </p>
                        <p className="mt-1 text-xs text-[#355952] dark:text-[#B9CFC9] tabular-nums">
                          হিসাব: {formatBnNumber(monthlyMinutes)} মিনিট ×{' '}
                          {formatBnPerMinuteRate(comparison.xonaPerMinuteRateBdt)}
                        </p>
                      </>
                    ) : (
                      <div className="mt-2 space-y-2">
                        <p className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                          {!plansLoaded
                            ? 'প্যাকেজ রেট লোড হচ্ছে...'
                            : plansError
                              ? 'প্যাকেজ রেট লোড করা যায়নি'
                              : 'প্ল্যান প্রকাশিত হলে হিসাব দেখাবে'}
                        </p>
                        <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                          {plansError ||
                            'সক্রিয় মিনিট প্ল্যান চালু হলেই এখানে প্রকৃত রেটে হিসাব দেখাবে।'}
                        </p>
                        {plansLoaded && plansError && (
                          <button
                            type="button"
                            onClick={() => void retryPlans()}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/25 dark:border-[#E9A426]/40 px-3 py-1.5 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:bg-[#0E6B5C]/10 cursor-pointer"
                          >
                            <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                            <span>পুনরায় চেষ্টা করুন</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {comparison.monthlyDifferenceBdt !== null && (
                    <div className="rounded-2xl border border-[#2FBF71]/35 bg-[#2FBF71]/10 px-4 py-3 text-sm">
                      {comparison.monthlyDifferenceBdt >= 0 ? (
                        <p className="font-semibold text-[#177442] dark:text-[#7CE8AB] tabular-nums">
                          অনুমানিত মাসিক সাশ্রয়: {formatBnBdt(comparison.monthlyDifferenceBdt)}
                          {comparison.savingsPercent !== null
                            ? ` (${formatBnNumber(comparison.savingsPercent)}%)`
                            : ''}
                        </p>
                      ) : (
                        <p className="font-semibold text-[#8F5F09] dark:text-[#F6CB73] tabular-nums">
                          বেশি কল ভলিউমে {formatBnBdt(Math.abs(comparison.monthlyDifferenceBdt))} অতিরিক্ত হবে — প্রয়োজনে বড় প্যাক দেখুন
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <Link to={user ? '/app' : '/signup'} className="xona-btn-primary w-full py-3.5 text-sm">
                  <span className="xona-digits">
                    {user
                      ? 'ড্যাশবোর্ডে যান'
                      : trialMinutes > 0
                        ? `${formatBnNumber(trialMinutes)} মিনিট ফ্রি দিয়ে শুরু করুন`
                        : 'নিজের ব্যবসার জন্য শুরু করুন'}
                  </span>
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* REAL PRICING SECTION FROM SUPER ADMIN PLANS */}
        <section
          id="pricing"
          className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                স্বচ্ছ মিনিট প্যাক
              </p>
              <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                আপনার ব্যবসার গতি অনুযায়ী প্ল্যান বেছে নিন
              </h2>
              <p className="mt-3 text-base text-[#355952] dark:text-[#B9CFC9]">
                যত মিনিট কথা হবে, কেবল সেই ব্যালান্স থেকেই খরচ হবে—প্রতি মিনিট রেট সরাসরি প্যাকের সাথেই লেখা আছে।
              </p>
            </div>

            {!plansLoaded ? (
              <div
                aria-busy="true"
                aria-label="প্ল্যান লোড হচ্ছে"
                className="mt-14 grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8"
              >
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="rounded-[24px] border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0]/75 dark:bg-[#0A2E27]/65 p-6 sm:p-7 space-y-5 animate-pulse"
                  >
                    <div className="h-6 w-28 rounded-lg bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/12" />
                    <div className="h-20 rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#06231E]/65" />
                    <div className="h-14 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 pt-4 flex justify-between items-center">
                      <div className="h-7 w-24 rounded-lg bg-[#0E6B5C]/14 dark:bg-[#FAF6F0]/12" />
                      <div className="h-5 w-20 rounded-lg bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10" />
                    </div>
                    <div className="space-y-2.5 pt-2">
                      <div className="h-4 w-44 rounded bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10" />
                      <div className="h-4 w-52 rounded bg-[#0E6B5C]/8 dark:bg-[#FAF6F0]/8" />
                    </div>
                    <div className="h-11 rounded-full bg-[#0E6B5C]/14 dark:bg-[#FAF6F0]/12" />
                  </div>
                ))}
              </div>
            ) : activePlans.length > 0 ? (
              <div className="mt-14 sm:mt-16 space-y-10">
                {mainPackages.length > 0 && (
                  <div
                    className={`grid grid-cols-1 ${
                      mainPackages.length === 1
                        ? 'max-w-md mx-auto'
                        : mainPackages.length === 2
                          ? 'md:grid-cols-2 max-w-4xl mx-auto'
                          : 'md:grid-cols-3'
                    } gap-6 lg:gap-8 items-stretch`}
                  >
                    {mainPackages.map((plan: BillingPlanRecord) => {
                      const isFeatured = plan.id === featuredPlanId;
                      const planDest = `/app/billing?plan=${encodeURIComponent(plan.planId || plan.id)}`;
                      const buyTarget = user
                        ? planDest
                        : `/signup?returnTo=${encodeURIComponent(planDest)}`;
                      return (
                        <div
                          key={plan.id}
                          className={isFeatured ? 'md:-translate-y-2 transition-transform' : ''}
                        >
                          <PlanPricingCard
                            plan={plan}
                            mode="landing"
                            variant="package"
                            elevated={isFeatured}
                            showFeatureBullets
                            ctaTo={buyTarget}
                            ctaLabel={
                              user
                                ? `${plan.name} কিনুন`
                                : `${plan.name} দিয়ে শুরু করুন`
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

                {topupPacks.length > 0 && (
                  <div className="space-y-4">
                    <div className="text-center">
                      <p className="text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                        তাৎক্ষণিক টপ-আপ প্যাক
                      </p>
                      <h3 className="mt-1 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        প্রয়োজনে ছোট টপ-আপ যোগ করুন
                      </h3>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 max-w-5xl mx-auto">
                      {topupPacks.map((pack) => {
                        const packDest = `/app/billing?plan=${encodeURIComponent(pack.planId || pack.id)}`;
                        const packTarget = user
                          ? packDest
                          : `/signup?returnTo=${encodeURIComponent(packDest)}`;
                        return (
                          <PlanPricingCard
                            key={pack.id}
                            plan={pack}
                            mode="landing"
                            variant="topup"
                            ctaTo={packTarget}
                            ctaLabel={user ? 'টপ-আপ কিনুন' : 'টপ-আপ দিয়ে শুরু করুন'}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-12 mx-auto max-w-lg xona-glass p-8 text-center space-y-4">
                <p className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {plansError
                    ? 'মিনিট প্যাকেজ লোড করা যায়নি'
                    : 'কোনো সক্রিয় মিনিট প্যাকেজ পাওয়া যায়নি'}
                </p>
                <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  {plansError ||
                    'সুপার অ্যাডমিন থেকে মিনিট প্যাক সক্রিয় করা হলেই এখানে প্রকৃত মূল্য ও প্রতি মিনিট রেট দেখা যাবে।'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => void retryPlans()}
                    className="xona-btn-secondary px-5 py-3 text-sm inline-flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="h-4 w-4" strokeWidth={2} />
                    <span>পুনরায় চেষ্টা করুন</span>
                  </button>
                  <Link
                    to={user ? '/app/billing' : '/signup'}
                    className="xona-btn-primary px-6 py-3 text-sm inline-flex"
                  >
                    <span className="xona-digits">
                      {user
                        ? 'বিলিং পাতায় যান'
                        : trialMinutes > 0
                          ? `ফ্রি অ্যাকাউন্ট খুলুন (${formatBnNumber(trialMinutes)} মিনিট ফ্রি)`
                          : 'অ্যাকাউন্ট খুলুন'}
                    </span>
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </Link>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* FAQ FROM SUPER ADMIN LAUNCH SETTINGS */}
        <section
          id="faq"
          className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8"
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
              <div className="lg:col-span-4">
                <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  সাধারণ জিজ্ঞাসা
                </p>
                <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold leading-tight text-[#06231E] dark:text-[#FAF6F0]">
                  শুরু করার আগে যা জানতে চান
                </h2>
                <p className="mt-4 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                  {siteName} যুক্ত করা, চ্যানেল নির্বাচন এবং মিনিট বিলিং সম্পর্কে স্পষ্ট উত্তর।
                </p>
              </div>

              <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                {launchSettings.faqs.map((item, idx) => {
                  const isOpen = openFaqIndex === idx;
                  return (
                    <div
                      key={item.id || `${item.question}-${idx}`}
                      className={`xona-glass transition-colors ${
                        isOpen ? 'border-[#E9A426]/45 dark:border-[#E9A426]/45' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                        aria-expanded={isOpen}
                        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left cursor-pointer"
                      >
                        <span className="font-serif-bn text-base sm:text-[17px] font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                          {item.question}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-[#0E6B5C] dark:text-[#E9A426] transition-transform duration-200 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                          strokeWidth={2}
                        />
                      </button>
                      {isOpen && (
                        <div className="px-5 pb-5 pt-0.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                          {item.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* CONTACT SECTION (hidden until Super Admin saves at least one contact detail) */}
        {hasAnyContact && (
          <section
            id="contact"
            className="py-16 sm:py-20 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="xona-glass p-7 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
                <div className="max-w-xl">
                  <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                    সরাসরি যোগাযোগ
                  </p>
                  <h2 className="mt-1.5 font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    কোনো প্রশ্ন বা কাস্টম সেটআপ সাহায্য দরকার?
                  </h2>
                  <p className="mt-2 text-sm text-[#355952] dark:text-[#B9CFC9]">
                    {contact.hours ? `সাপোর্ট সময়: ${contact.hours}` : 'আমাদের সাপোর্ট টিমের সাথে যোগাযোগ করুন।'}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
                  {contact.phone && (
                    <a
                      href={`tel:${contact.phone.replace(/\s+/g, '')}`}
                      className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 px-4 py-3 flex items-center gap-2.5 hover:border-[#E9A426] transition-colors"
                    >
                      <Phone className="h-4 w-4 text-[#E9A426] shrink-0" strokeWidth={1.9} />
                      <span className="font-mono">{contact.phone}</span>
                    </a>
                  )}
                  {whatsappUrl && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-2xl border border-[#2FBF71]/30 bg-[#2FBF71]/8 px-4 py-3 flex items-center gap-2.5 hover:border-[#2FBF71] transition-colors"
                    >
                      <MessageCircle className="h-4 w-4 text-[#2FBF71] shrink-0" strokeWidth={1.9} />
                      <span>WhatsApp সাপোর্ট</span>
                    </a>
                  )}
                  {contact.email && (
                    <a
                      href={`mailto:${contact.email}`}
                      className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 px-4 py-3 flex items-center gap-2.5 hover:border-[#E9A426] transition-colors"
                    >
                      <Mail className="h-4 w-4 text-[#E9A426] shrink-0" strokeWidth={1.9} />
                      <span className="font-mono break-all">{contact.email}</span>
                    </a>
                  )}
                  {contact.address && (
                    <div className="rounded-2xl border border-[#0E6B5C]/16 dark:border-[#FAF6F0]/14 px-4 py-3 flex items-start gap-2.5">
                      <MapPin className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426] shrink-0 mt-0.5" strokeWidth={1.9} />
                      <span className="text-xs sm:text-sm">{contact.address}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* QUIET FOOTER WITH WORKING POLICY PAGES */}
      <footer className="border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 pt-12 pb-24 sm:pb-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-8">
            <div>
              <BrandWordmark className="text-2xl" />
              <p className="mt-2 max-w-sm text-sm text-[#42665E] dark:text-[#B9CFC9]">
                বাংলাদেশি ব্যবসার জন্য নির্ভরযোগ্য বাংলা AI কল সেন্টার প্ল্যাটফর্ম।
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[#355952] dark:text-[#B9CFC9]">
              {navLinks.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors"
                >
                  {item.label}
                </a>
              ))}
              <Link to="/status" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors">
                সিস্টেম স্ট্যাটাস
              </Link>
              <Link to="/privacy" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors">
                গোপনীয়তা নীতি
              </Link>
              <Link to="/terms" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors">
                শর্তাবলী
              </Link>
              <Link to="/refund" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors">
                রিফান্ড নীতি
              </Link>
              {user ? (
                <Link to="/app" className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline">
                  ড্যাশবোর্ড
                </Link>
              ) : (
                <>
                  <Link to="/login" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors">
                    লগইন
                  </Link>
                  <Link to="/signup" className="font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline">
                    শুরু করুন
                  </Link>
                </>
              )}
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
            © ২০২৬ {siteName}। সর্বস্বত্ব সংরক্ষিত।
          </div>
          <DevelopedByFooter className="mt-6 pt-1" />
        </div>
      </footer>

      <DemoCallModal open={demoOpen} onClose={() => setDemoOpen(false)} />
      <LandingChatWidget />
    </div>
  );
}
