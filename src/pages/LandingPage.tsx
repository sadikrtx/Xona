import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ChevronDown,
  FileAudio,
  Globe,
  Headphones,
  Menu,
  MessageSquareText,
  PhoneCall,
  PhoneOutgoing,
  ShoppingBag,
  X,
} from 'lucide-react';
import { BrandWordmark } from '../components/BrandWordmark';
import { DemoCallModal } from '../components/DemoCallModal';
import { ThemeToggle } from '../components/ThemeToggle';
import { VoiceOrb } from '../components/VoiceOrb';
import { useAuth } from '../contexts/AuthContext';
import { useSiteSettings } from '../contexts/SiteSettingsContext';

const FAQ_ITEMS = [
  {
    q: 'কীভাবে জুড়বো?',
    a: 'অ্যাকাউন্ট খোলার পর ড্যাশবোর্ড থেকে এক লাইনের একটি স্ক্রিপ্ট কোড পাবেন। সেটি আপনার ওয়েবসাইটে বসালেই ভিজিটররা সরাসরি কথা বলার বাটন দেখতে পাবেন।',
  },
  {
    q: 'কোন নাম্বার ব্যবহার হবে?',
    a: 'আপনি ওয়েবসাইট কল উইজেট দিয়ে শুরু করতে পারবেন, পাশাপাশি প্রয়োজনে বাংলাদেশের 096 ভার্চুয়াল নাম্বার অথবা আপনার ব্যবসায়িক SIM সংযোগ করার সুবিধাও পাবেন।',
  },
  {
    q: 'AI কি বাংলায় কথা বলে?',
    a: 'হ্যাঁ, স্বাভাবিক বাংলাদেশি বাংলায় স্পষ্ট ও ভদ্রভাবে কথা বলে। আপনার পণ্যের দাম, ডেলিভারি নিয়ম ও তথ্য জানালে সেই অনুযায়ী কাস্টমারের উত্তর দেয়।',
  },
  {
    q: 'স্টাফ কি কল ধরতে পারবে?',
    a: 'অবশ্যই। কোনো কাস্টমার জটিল প্রশ্ন করলে বা সরাসরি মানুষের সাথে কথা বলতে চাইলে AI সাথে সাথে কলটি আপনার নির্ধারিত স্টাফের কাছে ট্রান্সফার করে দেয়।',
  },
  {
    q: 'মিনিট শেষ হলে কী হবে?',
    a: 'মিনিট শেষ হয়ে এলে ড্যাশবোর্ডে সতর্কবার্তা দেখতে পাবেন। কোনো লুকানো চার্জ কাটবে না—আপনি চাইলে মুহূর্তেই নতুন মিনিট প্যাক যোগ করে সেবা চালু রাখতে পারবেন।',
  },
];

function extractPlanPrice(
  direct: string | number | undefined,
  nested: { price?: string | number } | undefined,
): string {
  const raw = direct ?? nested?.price;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return 'শীঘ্রই';
  }
  return String(raw).trim();
}

export function LandingPage() {
  const { siteName, plans } = useSiteSettings();
  const { user, isSuperAdmin } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  const starterPrice = extractPlanPrice(plans?.starterPrice, plans?.starter);
  const growthPrice = extractPlanPrice(plans?.growthPrice, plans?.growth);
  const businessPrice = extractPlanPrice(plans?.businessPrice, plans?.business);

  const dashboardRoute = isSuperAdmin ? '/admin' : '/app';

  const navLinks = [
    { href: '#features', label: 'ফিচার' },
    { href: '#how-it-works', label: 'যেভাবে কাজ করে' },
    { href: '#pricing', label: 'প্ল্যান' },
    { href: '#faq', label: 'জিজ্ঞাসা' },
  ];

  const scrollToPricing = () => {
    const el = document.getElementById('pricing');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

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

      {/* TOP BAR */}
      <header className="sticky top-0 z-40 border-b border-[#0E6B5C]/12 bg-[#FAF6F0]/88 dark:border-[#FAF6F0]/10 dark:bg-[#06231E]/84 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 h-16 sm:h-[72px]">
          <Link to="/" className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-md">
            <BrandWordmark className="text-2xl sm:text-[26px]" />
          </Link>

          <nav className="hidden md:flex items-center gap-7 lg:gap-9 text-[15px] font-medium text-[#2A4B44] dark:text-[#B9CFC9]">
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

            {user ? (
              <Link
                to={dashboardRoute}
                className="xona-btn-primary px-4 sm:px-5 py-2 text-sm"
              >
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
                  className="xona-btn-primary px-4 sm:px-5 py-2 text-sm"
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
              className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#0E6B5C]/20 text-[#06231E] dark:border-[#FAF6F0]/15 dark:text-[#FAF6F0] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" strokeWidth={1.8} /> : <Menu className="h-5 w-5" strokeWidth={1.8} />}
            </button>
          </div>
        </div>

        {/* Mobile dropdown menu */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#FAF6F0] dark:bg-[#06231E] px-4 py-5 space-y-4">
            <div className="flex flex-col space-y-2">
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
            {!user && (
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
            )}
          </div>
        )}
      </header>

      <main>
        {/* ASYMMETRIC HERO SECTION */}
        <section className="relative overflow-hidden pt-10 pb-20 sm:pt-16 sm:pb-28 lg:pt-20 lg:pb-32">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 items-center gap-12 lg:gap-8">
              {/* Left 7 columns: Oversized editorial Bangla typography */}
              <div className="lg:col-span-7 order-2 lg:order-1 text-center lg:text-left">
                <p className="text-sm font-semibold tracking-wide text-[#0E6B5C] dark:text-[#E9A426] mb-4">
                  বাংলাদেশি ব্যবসার জন্য আধুনিক ভয়েস AI
                </p>

                <h1 className="font-serif-bn text-[2.45rem] sm:text-5xl lg:text-[3.85rem] font-bold leading-[1.18] tracking-tight text-[#06231E] dark:text-[#FAF6F0] text-balance">
                  আপনার ব্যবসার AI কল সেন্টার
                </h1>

                <p className="mt-6 max-w-xl mx-auto lg:mx-0 text-base sm:text-lg leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                  {siteName} আপনার ওয়েবসাইটে আসা কাস্টমারদের কল বাংলায় ধরে, অর্ডার কনফার্ম করতে নিজেই কল দেয় এবং জটিল আলোচনায় কল সরাসরি আপনার স্টাফের কাছে পৌঁছে দেয়।
                </p>

                <div className="mt-9 flex flex-col sm:flex-row items-stretch sm:items-center justify-center lg:justify-start gap-3.5 sm:gap-4">
                  <button
                    type="button"
                    onClick={() => setDemoOpen(true)}
                    className="xona-btn-primary px-7 py-3.5 text-base cursor-pointer"
                  >
                    <PhoneCall className="h-4 w-4" strokeWidth={2} />
                    <span>এখনই AI-র সাথে কথা বলুন</span>
                  </button>

                  <button
                    type="button"
                    onClick={scrollToPricing}
                    className="xona-btn-secondary px-7 py-3.5 text-base cursor-pointer"
                  >
                    <span>প্ল্যান দেখুন</span>
                  </button>
                </div>

                {/* Quiet editorial value line — zero pill clutter */}
                <div className="mt-10 flex flex-wrap items-center justify-center lg:justify-start gap-x-5 gap-y-2 text-sm text-[#42665E] dark:text-[#B9CFC9]/85">
                  <span>স্বাভাবিক বাংলা উচ্চারণ</span>
                  <span aria-hidden="true" className="text-[#E9A426]">·</span>
                  <span>দিনরাত ২৪ ঘণ্টা সক্রিয়</span>
                  <span aria-hidden="true" className="text-[#E9A426]">·</span>
                  <span>দ্রুত স্টাফ ট্রান্সফার</span>
                </div>
              </div>

              {/* Right 5 columns: Off-centre dramatic glowing AI Voice Orb */}
              <div className="lg:col-span-5 order-1 lg:order-2 flex justify-center lg:justify-end lg:pr-4">
                <button
                  type="button"
                  onClick={() => setDemoOpen(true)}
                  aria-label="এখনই AI-র সাথে কথা বলুন — ডেমো প্রিভিউ"
                  className="group relative flex flex-col items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E9A426] rounded-full p-2 cursor-pointer"
                >
                  <VoiceOrb size="hero" mode="active" showWaveform />
                  <span className="mt-3 text-xs font-medium text-[#355952] dark:text-[#B9CFC9] transition-colors group-hover:text-[#0E6B5C] dark:group-hover:text-[#E9A426]">
                    ট্যাপ করে ভয়েস প্রিভিউ দেখুন
                  </span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* FEATURE SECTION — ASYMMETRIC BENTO MOSAIC */}
        <section id="features" className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                সক্ষমতা
              </p>
              <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold leading-tight text-[#06231E] dark:text-[#FAF6F0] text-balance">
                কল রিসিভ থেকে অর্ডার কনফার্ম — সব এক ছাদের নিচে
              </h2>
            </div>

            {/* Asymmetric 6-feature bento grid */}
            <div className="mt-12 grid grid-cols-1 md:grid-cols-6 gap-5 lg:gap-6">
              {/* HERO FEATURE 1: ওয়েবসাইট থেকে কল (spans 3 cols on desktop) */}
              <article className="md:col-span-3 xona-glass xona-card-lift p-6 sm:p-8 flex flex-col justify-between overflow-hidden relative">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-16 -right-16 h-48 w-48 rounded-full blur-3xl opacity-25 dark:opacity-35"
                  style={{ background: 'radial-gradient(circle, #0E6B5C 0%, transparent 72%)' }}
                />

                <div>
                  <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/40 dark:text-[#E9A426]">
                    <Globe className="h-5 w-5" strokeWidth={1.8} />
                  </div>
                  <h3 className="mt-5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    ওয়েবসাইট থেকে কল
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                    নাম্বার ডায়াল করার ঝামেলা নেই। আপনার ওয়েবসাইটের যেকোনো পেজ থেকে এক ক্লিকেই কাস্টমার সরাসরি AI-র সাথে কথা বলবে।
                  </p>
                </div>

                {/* Bespoke mini visual scene: website call widget mock */}
                <div className="mt-7 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#06231E]/85 p-4">
                  <div className="flex items-center justify-between border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 pb-3">
                    <span className="text-xs font-medium text-[#42665E] dark:text-[#B9CFC9]">
                      yourshop.com.bd
                    </span>
                    <span className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      ভয়েস উইজেট
                    </span>
                  </div>
                  <div className="mt-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#E9A426] to-[#0E6B5C] text-[#FAF6F0] shadow-md">
                        <PhoneCall className="h-4 w-4" strokeWidth={2} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {siteName} সহায়ক যুক্ত হয়েছে
                        </p>
                        <p className="text-xs text-[#42665E] dark:text-[#B9CFC9] truncate">
                          “আসসালামু আলাইকুম, কীভাবে সাহায্য করতে পারি?”
                        </p>
                      </div>
                    </div>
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

              {/* HERO FEATURE 2: AI নিজে কল দেয় (spans 3 cols on desktop) */}
              <article className="md:col-span-3 xona-glass xona-card-lift p-6 sm:p-8 flex flex-col justify-between overflow-hidden relative">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-16 -right-16 h-48 w-48 rounded-full blur-3xl opacity-25 dark:opacity-35"
                  style={{ background: 'radial-gradient(circle, #E9A426 0%, transparent 72%)' }}
                />

                <div>
                  <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#E9A426]/15 text-[#B87B0E] dark:bg-[#E9A426]/18 dark:text-[#E9A426]">
                    <PhoneOutgoing className="h-5 w-5" strokeWidth={1.8} />
                  </div>
                  <h3 className="mt-5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    AI নিজে কল দেয়
                  </h3>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                    নতুন অর্ডার আসা মাত্রই AI নিজে কাস্টমারকে কল দিয়ে ঠিকানা ও পণ্য যাচাই করে—ভুয়া অর্ডার কমে, ডেলিভারি সফল হয়।
                  </p>
                </div>

                {/* Bespoke mini visual scene: outgoing-call wave flow */}
                <div className="mt-7 rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#06231E]/85 p-4">
                  <div className="flex items-center justify-between gap-2 text-xs text-[#42665E] dark:text-[#B9CFC9]">
                    <span>আউটগোয়িং কল</span>
                    <span className="font-semibold text-[#2FBF71]">কনফার্ম হয়েছে</span>
                  </div>
                  <div className="mt-4 flex items-center gap-2">
                    <div className="flex-1 h-10 rounded-xl bg-[#0E6B5C]/10 dark:bg-[#0A2E27] px-3 flex items-center justify-between gap-1.5">
                      {[12, 22, 16, 26, 20, 14, 28, 18, 24, 15, 22, 12].map((h, i) => (
                        <span
                          key={i}
                          className="w-1 rounded-full bg-gradient-to-t from-[#0E6B5C] to-[#E9A426] animate-xona-wave"
                          style={{ height: `${h}px`, animationDelay: `${i * 0.09}s` }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center justify-between text-xs text-[#355952] dark:text-[#B9CFC9]">
                    <span>ঠিকানা যাচাই</span>
                    <span aria-hidden="true">·</span>
                    <span>ক্যাশ অন ডেলিভারি</span>
                    <span aria-hidden="true">·</span>
                    <span>স্বয়ংক্রিয় আপডেট</span>
                  </div>
                </div>
              </article>

              {/* SMALLER ACCENT TILE 3: বাংলায় কথা বলে (2 cols) */}
              <article className="md:col-span-2 xona-glass xona-card-lift p-6 relative overflow-hidden">
                <div className="flex items-center justify-between">
                  <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#FAF6F0]">
                    <MessageSquareText className="h-5 w-5" strokeWidth={1.8} />
                  </div>
                  <span className="font-serif-bn text-xl font-bold text-[#0E6B5C]/30 dark:text-[#E9A426]/35 select-none">
                    অ
                  </span>
                </div>
                <h3 className="mt-5 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  বাংলায় কথা বলে
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                  যান্ত্রিক অনুবাদ নয়—বাংলাদেশের মানুষের দৈনন্দিন কথা বলার ভঙ্গিতেই সাবলীল উত্তর দেয়।
                </p>
              </article>

              {/* SMALLER ACCENT TILE 4: অর্ডার কনফার্ম করে (2 cols) */}
              <article className="md:col-span-2 rounded-[20px] border border-[#E9A426]/30 bg-[#E9A426]/[0.07] dark:bg-[#E9A426]/[0.06] backdrop-blur-lg xona-card-lift p-6">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#E9A426]/20 text-[#9B660A] dark:text-[#E9A426]">
                  <ShoppingBag className="h-5 w-5" strokeWidth={1.8} />
                </div>
                <h3 className="mt-5 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  অর্ডার কনফার্ম করে
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                  পণ্যের সাইজ, রঙ ও ডেলিভারি ঠিকানা নিশ্চিত করে আপনার অপারেশন টিমের সময় বাঁচায়।
                </p>
              </article>

              {/* SMALLER ACCENT TILE 5: স্টাফের কাছে পাঠায় (2 cols) */}
              <article className="md:col-span-2 xona-glass xona-card-lift p-6">
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#2FBF71]/15 text-[#1E8A50] dark:text-[#2FBF71]">
                  <Headphones className="h-5 w-5" strokeWidth={1.8} />
                </div>
                <h3 className="mt-5 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  স্টাফের কাছে পাঠায়
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                  সংবেদনশীল বা বিশেষ কোনো প্রশ্ন এলে কলটি না কেটেই সাথে সাথে আপনার মানব স্টাফের হাতে তুলে দেয়।
                </p>
              </article>

              {/* WIDE EDITORIAL STRIP TILE 6: রেকর্ডিং ও সারাংশ (spans full 6 cols — deliberate rhythm break!) */}
              <article className="md:col-span-6 xona-glass xona-card-lift p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                <div className="flex items-start gap-4 max-w-2xl">
                  <div className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                    <FileAudio className="h-5 w-5" strokeWidth={1.8} />
                  </div>
                  <div>
                    <h3 className="font-serif-bn text-xl sm:text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      রেকর্ডিং ও সারাংশ
                    </h3>
                    <p className="mt-2 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                      প্রতিটি কলের পূর্ণ অডিও রেকর্ডিং ও বাংলায় তৈরি সংক্ষিপ্ত সারাংশ আপনার প্যানেলে সংরক্ষিত থাকে—পুরো কল না শুনেই মূল কথা জেনে নিতে পারবেন।
                    </p>
                  </div>
                </div>

                {/* Decorative audio timeline silhouette */}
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

        {/* HOW IT WORKS — 3 NUMBERED STEPS WITH CONNECTING LINE */}
        <section id="how-it-works" className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                সহজ প্রক্রিয়া
              </p>
              <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                যেভাবে কাজ করে
              </h2>
            </div>

            <div className="relative mt-14 sm:mt-16">
              {/* Desktop horizontal connecting line */}
              <div
                aria-hidden="true"
                className="hidden md:block absolute top-8 left-[16%] right-[16%] h-[2px] bg-gradient-to-r from-[#0E6B5C]/30 via-[#E9A426]/80 to-[#0E6B5C]/30"
              />

              {/* Mobile vertical connecting line */}
              <div
                aria-hidden="true"
                className="md:hidden absolute top-10 bottom-10 left-7 w-[2px] bg-gradient-to-b from-[#0E6B5C]/30 via-[#E9A426]/70 to-[#0E6B5C]/30"
              />

              <ol className="grid grid-cols-1 md:grid-cols-3 gap-10 md:gap-8">
                {[
                  {
                    num: '১',
                    title: 'ওয়েবসাইটে জুড়ুন',
                    desc: 'আপনার ব্যবসার তথ্য ও পণ্যের বিবরণ যোগ করে এক লাইনের কোড ওয়েবসাইটে বসান।',
                  },
                  {
                    num: '২',
                    title: 'AI কল ধরে ও দেয়',
                    desc: 'কাস্টমারের ইনকামিং কল রিসিভ করা থেকে শুরু করে অর্ডার কনফার্মেশন কল—সব AI সামলায়।',
                  },
                  {
                    num: '৩',
                    title: 'দরকারে স্টাফ কথা বলে',
                    desc: 'বিশেষ অনুরোধ বা জটিল বিষয়ে কলটি নির্বিঘ্নে আপনার স্টাফের কাছে ট্রান্সফার হয়।',
                  },
                ].map((step) => (
                  <li key={step.num} className="relative flex md:flex-col items-start md:items-center md:text-center gap-5 md:gap-0">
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

        {/* PRICING — 3 MINUTE-BASED PLANS WITH MIDDLE PLAN PHYSICALLY ELEVATED */}
        <section id="pricing" className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-2xl mx-auto">
              <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                মিনিট-ভিত্তিক প্ল্যান
              </p>
              <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                আপনার ব্যবসার গতি অনুযায়ী প্ল্যান বেছে নিন
              </h2>
              <p className="mt-3 text-base text-[#355952] dark:text-[#B9CFC9]">
                যত মিনিট কথা হবে, ঠিক ততটুকুই ব্যবহার—কোনো লুকানো খরচ নেই।
              </p>
            </div>

            <div className="mt-14 sm:mt-16 grid grid-cols-1 md:grid-cols-3 gap-6 lg:gap-8 items-stretch md:items-center">
              {/* Starter */}
              <div className="xona-glass xona-card-lift p-7 sm:p-8 flex flex-col justify-between h-full">
                <div>
                  <h3 className="font-wordmark text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    Starter
                  </h3>
                  <p className="mt-1 text-sm text-[#42665E] dark:text-[#B9CFC9]">
                    ছোট ও নতুন অনলাইন শপের জন্য
                  </p>

                  <div className="mt-6 pt-6 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                    <div className="font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                      {starterPrice}
                    </div>
                    <p className="mt-2 text-base font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      ৫০০ মিনিট
                    </p>
                  </div>

                  <ul className="mt-6 space-y-3 text-sm text-[#355952] dark:text-[#B9CFC9]">
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                      <span>ওয়েবসাইট কল উইজেট</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                      <span>বাংলায় AI কাস্টমার সহায়তা</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                      <span>কল হিস্ট্রি ও সারাংশ</span>
                    </li>
                  </ul>
                </div>

                <Link
                  to="/signup"
                  className="xona-btn-secondary mt-8 w-full py-3 text-sm"
                >
                  শুরু করুন
                </Link>
              </div>

              {/* Growth — PHYSICALLY ELEVATED MIDDLE PLAN */}
              <div className="xona-glass-elevated xona-card-lift p-8 sm:p-9 flex flex-col justify-between md:-translate-y-5 relative">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-wordmark text-2xl font-extrabold text-[#06231E] dark:text-[#FAF6F0]">
                    Growth
                  </h3>
                  <span className="inline-flex items-center rounded-full bg-[#E9A426] px-3 py-1 text-xs font-bold text-[#06231E] whitespace-nowrap shrink-0">
                    জনপ্রিয়
                  </span>
                </div>
                <p className="mt-1 text-sm text-[#355952] dark:text-[#B9CFC9]">
                  ক্রমবর্ধমান ই-কমার্স ও সার্ভিস ব্যবসার জন্য
                </p>

                <div className="mt-6 pt-6 border-t border-[#E9A426]/25">
                  <div className="font-serif-bn text-4xl sm:text-[2.65rem] font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                    {growthPrice}
                  </div>
                  <p className="mt-2 text-lg font-bold text-[#0E6B5C] dark:text-[#E9A426]">
                    ১৫০০ মিনিট
                  </p>
                </div>

                <ul className="mt-6 space-y-3.5 text-sm text-[#274640] dark:text-[#FAF6F0]/90">
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2.4} />
                    <span>ইনকামিং ও আউটগোয়িং অর্ডার কল</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2.4} />
                    <span>স্টাফের কাছে সরাসরি কল ট্রান্সফার</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2.4} />
                    <span>096 নাম্বার ও ওয়েবসাইট উইজেট সাপোর্ট</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="h-4 w-4 text-[#E9A426] shrink-0 mt-0.5" strokeWidth={2.4} />
                    <span>বিস্তারিত কল রেকর্ডিং ও রিপোর্ট</span>
                  </li>
                </ul>

                <Link
                  to="/signup"
                  className="xona-btn-primary mt-8 w-full py-3.5 text-sm"
                >
                  <span>Growth দিয়ে শুরু করুন</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={2} />
                </Link>
              </div>

              {/* Business */}
              <div className="xona-glass xona-card-lift p-7 sm:p-8 flex flex-col justify-between h-full">
                <div>
                  <h3 className="font-wordmark text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    Business
                  </h3>
                  <p className="mt-1 text-sm text-[#42665E] dark:text-[#B9CFC9]">
                    বেশি কল ও বড় টিমের এন্টারপ্রাইজ ব্যবহারের জন্য
                  </p>

                  <div className="mt-6 pt-6 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                    <div className="font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                      {businessPrice}
                    </div>
                    <p className="mt-2 text-base font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                      ৫০০০ মিনিট
                    </p>
                  </div>

                  <ul className="mt-6 space-y-3 text-sm text-[#355952] dark:text-[#B9CFC9]">
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                      <span>একাধিক নাম্বার ও SIM সংযোগ</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                      <span>অসীম জ্ঞান ও পণ্যের তথ্যভাণ্ডার</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="h-4 w-4 text-[#2FBF71] shrink-0 mt-0.5" strokeWidth={2.2} />
                      <span>অগ্রাধিকারমূলক সাপোর্ট ও সেটআপ</span>
                    </li>
                  </ul>
                </div>

                <Link
                  to="/signup"
                  className="xona-btn-secondary mt-8 w-full py-3 text-sm"
                >
                  শুরু করুন
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* FAQ — TWO-COLUMN EDITORIAL LIST ON DESKTOP */}
        <section id="faq" className="py-20 sm:py-28 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
              {/* Editorial left column */}
              <div className="lg:col-span-4">
                <p className="text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  সাধারণ জিজ্ঞাসা
                </p>
                <h2 className="mt-2 font-serif-bn text-3xl sm:text-4xl font-bold leading-tight text-[#06231E] dark:text-[#FAF6F0]">
                  শুরু করার আগে যা জানতে চান
                </h2>
                <p className="mt-4 text-[15px] leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                  {siteName} যুক্ত করা, নাম্বার নির্বাচন এবং মিনিট ব্যবহার সম্পর্কে স্পষ্ট ও সরাসরি উত্তর।
                </p>
              </div>

              {/* Right 8 cols: Two-column editorial accordion grid on desktop */}
              <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                {FAQ_ITEMS.map((item, idx) => {
                  const isOpen = openFaqIndex === idx;
                  return (
                    <div
                      key={item.q}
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
                          {item.q}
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
                          {item.a}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* QUIET FOOTER */}
      <footer className="border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-8">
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
              <Link to="/login" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors">
                লগইন
              </Link>
              <Link to="/signup" className="hover:text-[#0E6B5C] dark:hover:text-[#E9A426] transition-colors">
                শুরু করুন
              </Link>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/8 text-xs text-[#4C7169] dark:text-[#B9CFC9]/75">
            © ২০২৬ {siteName}। সর্বস্বত্ব সংরক্ষিত।
          </div>
        </div>
      </footer>

      <DemoCallModal open={demoOpen} onClose={() => setDemoOpen(false)} />
    </div>
  );
}
