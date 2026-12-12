import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Check,
  CreditCard,
  Globe,
  Headphones,
  History,
  Layers,
  Loader2,
  Phone,
  Radio,
  Save,
  Settings,
  Smartphone,
  User,
  Users,
  Wallet,
} from 'lucide-react';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import type { TenantRecord } from '../types/xona';
import { getPlanLabel, getStatusLabel, toBanglaNumber } from '../types/xona';
import { BrainWorkerCard } from './admin/BrainWorkerCard';
import { VoiceOrb } from './VoiceOrb';

function ComingSoonNote({ text = 'শীঘ্রই আসছে' }: { text?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-[#0E6B5C] dark:text-[#E9A426]">
      <span>{text}</span>
    </span>
  );
}

/* 1. লাইভ কল — Dark stage with a silent orb and flat waveform */
export function LiveCallsScene() {
  return (
    <section className="relative overflow-hidden rounded-[24px] bg-[#06231E] text-[#FAF6F0] border border-[#FAF6F0]/12 px-5 py-12 sm:px-10 sm:py-16">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 60% 50% at 50% 35%, rgba(14, 107, 92, 0.34) 0%, rgba(6, 35, 30, 0.96) 72%)',
        }}
      />

      <div className="relative z-10 flex flex-col items-center text-center max-w-xl mx-auto">
        <div className="inline-flex items-center gap-2 text-[#E9A426] mb-6">
          <Radio className="h-4 w-4" strokeWidth={1.8} />
          <ComingSoonNote />
        </div>

        <VoiceOrb size="stage" mode="silent" showWaveform={false} />

        {/* Flat quiescent horizon waveform */}
        <div
          aria-hidden="true"
          className="mt-9 w-full max-w-md flex items-center justify-center gap-1"
        >
          <div className="h-[1px] flex-1 bg-gradient-to-r from-transparent via-[#FAF6F0]/25 to-[#FAF6F0]/45" />
          <div className="h-1.5 w-1.5 rounded-full bg-[#FAF6F0]/35" />
          <div className="h-[1px] flex-1 bg-gradient-to-l from-transparent via-[#FAF6F0]/25 to-[#FAF6F0]/45" />
        </div>

        <h2 className="mt-7 font-serif-bn text-2xl sm:text-3xl font-bold text-[#FAF6F0]">
          লাইভ কল স্টেজ প্রস্তুত হচ্ছে
        </h2>
        <p className="mt-3 text-sm sm:text-base text-[#B9CFC9] leading-relaxed">
          আপনার ওয়েবসাইট ও নাম্বারে চলা প্রতিটি চলমান AI কল এখানে রিয়েল-টাইমে শোনা এবং স্টাফের কাছে ট্রান্সফার করা যাবে।
        </p>
      </div>
    </section>
  );
}

/* 2. কল হিস্ট্রি — Stacked recording rows with waveform silhouettes */
export function CallHistoryScene() {
  const silhouettes = [
    { bars: [10, 18, 14, 24, 16, 12, 22, 18, 10, 15, 20, 12, 8], opacity: 'opacity-80' },
    { bars: [8, 14, 20, 12, 18, 24, 14, 10, 16, 12, 18, 10, 14], opacity: 'opacity-55' },
    { bars: [12, 10, 16, 20, 10, 14, 18, 12, 22, 14, 10, 16, 9], opacity: 'opacity-35' },
  ];

  return (
    <section className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
            <History className="h-4 w-4" strokeWidth={1.8} />
            <ComingSoonNote />
          </div>
          <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
            কল হিস্ট্রি ও রেকর্ডিং আর্কাইভ
          </h2>
          <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9] max-w-xl">
            সম্পন্ন হওয়া প্রতিটি কলের অডিও রেকর্ডিং, বাংলা সারাংশ ও সময়কাল এখানে সারিবদ্ধভাবে সংরক্ষিত থাকবে।
          </p>
        </div>
      </div>

      {/* Stacked recording rows with waveform silhouettes */}
      <div className="space-y-3.5">
        {silhouettes.map((row, idx) => (
          <div
            key={idx}
            aria-hidden="true"
            className={`xona-glass p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${row.opacity}`}
          >
            <div className="flex items-center gap-3.5">
              <div className="h-10 w-10 rounded-full border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/15 bg-[#0E6B5C]/10 dark:bg-[#06231E]/70 shrink-0" />
              <div className="space-y-2">
                <div className="h-3 w-36 rounded-full bg-[#0E6B5C]/20 dark:bg-[#FAF6F0]/15" />
                <div className="h-2.5 w-24 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10" />
              </div>
            </div>

            <div className="flex items-center gap-1.5 h-8 px-3">
              {row.bars.map((h, bIdx) => (
                <span
                  key={bIdx}
                  className="w-1 rounded-full bg-[#0E6B5C]/35 dark:bg-[#E9A426]/40"
                  style={{ height: `${h}px` }}
                />
              ))}
            </div>

            <div className="hidden sm:block h-3 w-16 rounded-full bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/12" />
          </div>
        ))}
      </div>
    </section>
  );
}

/* 3. জ্ঞান — Open-book / FAQ card stack */
export function KnowledgeScene() {
  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
      {/* Left 5 cols: Editorial intro */}
      <div className="lg:col-span-5">
        <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-3">
          <BookOpen className="h-4 w-4" strokeWidth={1.8} />
          <ComingSoonNote />
        </div>
        <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] leading-snug">
          ব্যবসার জ্ঞানভাণ্ডার ও প্রশ্নোত্তর
        </h2>
        <p className="mt-3 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
          আপনার পণ্যের তালিকা, ডেলিভারি চার্জ, রিটার্ন নীতি এবং সাধারণ প্রশ্নোত্তর এখানে যোগ করলে AI সেসব জেনে কাস্টমারকে নির্ভুল উত্তর দেবে।
        </p>
      </div>

      {/* Right 7 cols: Layered open-book / angled FAQ stack visual */}
      <div className="lg:col-span-7 relative py-6 sm:py-10 flex items-center justify-center">
        <div className="relative w-full max-w-md">
          {/* Back angled sheet */}
          <div
            aria-hidden="true"
            className="absolute inset-x-4 -top-4 h-full rounded-[20px] border border-[#E9A426]/25 bg-[#E9A426]/[0.06] -rotate-2"
          />
          {/* Middle angled sheet */}
          <div
            aria-hidden="true"
            className="absolute inset-x-2 -top-2 h-full rounded-[20px] border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.08] dark:bg-[#0A2E27]/75 rotate-1"
          />
          {/* Front open-book card */}
          <div className="relative xona-glass p-6 sm:p-7">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 sm:divide-x divide-[#0E6B5C]/12 dark:divide-[#FAF6F0]/10">
              <div className="space-y-3">
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  পণ্য ও মূল্য তালিকা
                </p>
                <div className="space-y-2" aria-hidden="true">
                  <div className="h-2.5 w-full rounded-full bg-[#0E6B5C]/18 dark:bg-[#FAF6F0]/15" />
                  <div className="h-2.5 w-4/5 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10" />
                  <div className="h-2.5 w-3/5 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10" />
                </div>
              </div>
              <div className="sm:pl-5 space-y-3">
                <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  সাধারণ প্রশ্নোত্তর (FAQ)
                </p>
                <div className="space-y-2" aria-hidden="true">
                  <div className="h-2.5 w-11/12 rounded-full bg-[#0E6B5C]/18 dark:bg-[#FAF6F0]/15" />
                  <div className="h-2.5 w-3/4 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10" />
                  <div className="h-2.5 w-5/6 rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* 4. স্টাফ — Presence board with greyed avatar circles */
export function StaffScene() {
  const slots = ['কল রিসিভার ১', 'কল রিসিভার ২', 'অর্ডার কো-অর্ডিনেটর', 'টিম লিড'];

  return (
    <section className="space-y-8">
      <div className="max-w-xl">
        <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
          <Users className="h-4 w-4" strokeWidth={1.8} />
          <ComingSoonNote />
        </div>
        <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          স্টাফ প্রেজেন্স বোর্ড
        </h2>
        <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9]">
          আপনার টিমের সদস্যদের যুক্ত করে শিফট ও কল ট্রান্সফার নিয়ম ঠিক করতে পারবেন—দরকারে AI সরাসরি অনলাইন স্টাফকে কল দেবে।
        </p>
      </div>

      {/* Presence board with greyed avatar circles */}
      <div className="xona-glass p-6 sm:p-8">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6">
          {slots.map((roleLabel, idx) => (
            <div
              key={roleLabel}
              className="flex flex-col items-center text-center py-4 px-3 rounded-2xl border border-dashed border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14"
            >
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/[0.07] text-[#5F8078] dark:text-[#B9CFC9]/45 border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12">
                <User className="h-7 w-7" strokeWidth={1.5} />
              </div>
              <p className="mt-4 text-sm font-semibold text-[#355952] dark:text-[#B9CFC9]">
                {roleLabel}
              </p>
              <p className="mt-1 text-xs text-[#60827A] dark:text-[#B9CFC9]/60">
                স্লট {toBanglaNumber(idx + 1)} · খালি
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* 5. নাম্বার — Three large option cards (096 / SIM / উইজেট) */
export function NumbersScene() {
  const options = [
    {
      key: '096',
      tag: '096',
      title: '096 ভার্চুয়াল নাম্বার',
      desc: 'বাংলাদেশের যেকোনো মোবাইল বা ল্যান্ডলাইন থেকে কাস্টমার কল করলে AI সাথে সাথে উত্তর দেবে।',
      icon: Phone,
      accent: 'border-[#0E6B5C]/30 dark:border-[#0E6B5C]/60',
    },
    {
      key: 'SIM',
      tag: 'SIM',
      title: 'ব্যবসায়িক SIM সংযোগ',
      desc: 'আপনার পরিচিত মোবাইল নাম্বার ব্যবহার করেই ইনকামিং ও আউটগোয়িং অর্ডার কল পরিচালনা করুন।',
      icon: Smartphone,
      accent: 'border-[#E9A426]/40',
    },
    {
      key: 'widget',
      tag: 'উইজেট',
      title: 'ওয়েবসাইট কল উইজেট',
      desc: 'এক লাইনের কোড বসিয়ে আপনার ওয়েবসাইট ভিজিটরদের জন্য বিনামূল্যে ব্রাউজার কল চালু করুন।',
      icon: Globe,
      accent: 'border-[#2FBF71]/35',
    },
  ];

  return (
    <section className="space-y-8">
      <div className="max-w-2xl">
        <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
          <Headphones className="h-4 w-4" strokeWidth={1.8} />
          <ComingSoonNote />
        </div>
        <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          কল চ্যানেল ও নাম্বার সেটআপ
        </h2>
        <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9]">
          কাস্টমাররা কীভাবে আপনার AI-র সাথে কথা বলবেন—নিচের তিনটি চ্যানেল থেকেই সংযোগ যুক্ত করা যাবে।
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {options.map((opt) => {
          const Icon = opt.icon;
          return (
            <div
              key={opt.key}
              className={`xona-glass xona-card-lift p-6 sm:p-7 flex flex-col justify-between min-h-[240px] ${opt.accent}`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                    <Icon className="h-5 w-5" strokeWidth={1.8} />
                  </div>
                  <span className="font-wordmark text-lg font-extrabold tracking-tight text-[#0E6B5C]/70 dark:text-[#E9A426]/85">
                    {opt.tag}
                  </span>
                </div>
                <h3 className="mt-6 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {opt.title}
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-[#355952] dark:text-[#B9CFC9]">
                  {opt.desc}
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                <ComingSoonNote text="কানেকশন শীঘ্রই আসছে" />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* 6. বিলিং — Minute gauge at real value (0) with plan cards */
export function BillingScene({ minutesBalance }: { minutesBalance: number }) {
  const { plans } = useSiteSettings();
  const planList = [
    { name: 'Starter', minutes: '৫০০ মিনিট', price: plans?.starterPrice ?? plans?.starter?.price ?? 'শীঘ্রই' },
    { name: 'Growth', minutes: '১৫০০ মিনিট', price: plans?.growthPrice ?? plans?.growth?.price ?? 'শীঘ্রই', featured: true },
    { name: 'Business', minutes: '৫০০০ মিনিট', price: plans?.businessPrice ?? plans?.business?.price ?? 'শীঘ্রই' },
  ];

  // Gauge arc calculation (0..180 deg)
  const ratio = Math.min(Math.max(minutesBalance / 1500, 0), 1);
  const dashLength = 251.2;
  const dashOffset = dashLength * (1 - ratio);

  return (
    <section className="space-y-8">
      <div>
        <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
          <Wallet className="h-4 w-4" strokeWidth={1.8} />
          <ComingSoonNote />
        </div>
        <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          মিনিট ব্যালান্স ও বিলিং
        </h2>
        <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9] max-w-xl">
          এখান থেকে মিনিট প্যাক ক্রয়, প্ল্যান পরিবর্তন এবং পেমেন্ট রসিদ পরিচালনা করা যাবে।
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Semicircular minute gauge */}
        <div className="lg:col-span-5 xona-glass p-7 flex flex-col items-center justify-center text-center">
          <svg
            viewBox="0 0 200 120"
            className="w-56 h-32 overflow-visible"
            aria-label={`মিনিট ব্যালান্স ${minutesBalance}`}
          >
            <path
              d="M 20 100 A 80 80 0 0 1 180 100"
              fill="none"
              stroke="currentColor"
              strokeWidth="14"
              strokeLinecap="round"
              className="text-[#0E6B5C]/15 dark:text-[#FAF6F0]/12"
            />
            <path
              d="M 20 100 A 80 80 0 0 1 180 100"
              fill="none"
              stroke="#E9A426"
              strokeWidth="14"
              strokeLinecap="round"
              strokeDasharray={dashLength}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <div className="-mt-9 font-serif-bn text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
            {toBanglaNumber(minutesBalance)}
          </div>
          <p className="mt-1 text-sm text-[#42665E] dark:text-[#B9CFC9]">অবশিষ্ট মিনিট</p>
        </div>

        {/* Plan cards stack */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-4">
          {planList.map((plan) => (
            <div
              key={plan.name}
              className={`p-5 flex flex-col justify-between ${
                plan.featured ? 'xona-glass-elevated' : 'xona-glass'
              }`}
            >
              <div>
                <p className="font-wordmark text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  {plan.name}
                </p>
                <p className="mt-1 text-sm font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
                  {plan.minutes}
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
                <p className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                  {String(plan.price)}
                </p>
                <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">শীঘ্রই আসছে</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* 7. রিপোর্ট — Faint architectural chart outlines */
export function ReportsScene() {
  const barHeights = [36, 58, 44, 72, 50, 84, 62];

  return (
    <section className="space-y-8">
      <div className="max-w-xl">
        <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
          <BarChart3 className="h-4 w-4" strokeWidth={1.8} />
          <ComingSoonNote />
        </div>
        <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          কল বিশ্লেষণ ও রিপোর্ট
        </h2>
        <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9]">
          দৈনিক কলের সংখ্যা, অর্ডার কনফার্মেশন হার এবং গড় কথোপকথনের সময় এখানে গ্রাফ আকারে দেখা যাবে।
        </p>
      </div>

      {/* Faint chart outlines */}
      <div className="xona-glass p-6 sm:p-8" aria-hidden="true">
        <div className="relative h-56 flex items-end justify-between gap-3 sm:gap-5 px-2 pt-8 border-b border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14">
          {/* Horizontal faint dashed guide lines */}
          <div className="pointer-events-none absolute inset-x-0 top-6 border-t border-dashed border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10" />
          <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10" />

          {barHeights.map((pct, i) => (
            <div key={i} className="flex-1 flex flex-col items-center justify-end h-full">
              <div
                className="w-full max-w-[48px] rounded-t-xl border border-dashed border-[#0E6B5C]/30 dark:border-[#E9A426]/30 bg-[#0E6B5C]/[0.04] dark:bg-[#E9A426]/[0.04]"
                style={{ height: `${pct}%` }}
              />
            </div>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between text-xs text-[#60827A] dark:text-[#B9CFC9]/60">
          <span>শনি</span>
          <span>রবি</span>
          <span>সোম</span>
          <span>মঙ্গল</span>
          <span>বুধ</span>
          <span>বৃহঃ</span>
          <span>শুক্র</span>
        </div>
      </div>
    </section>
  );
}

/* 8. টেন্যান্ট সেটিংস — Real tenant profile + upcoming controls */
export function TenantSettingsScene({ tenant }: { tenant: TenantRecord | null }) {
  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-6 xona-glass p-6 sm:p-7 space-y-5">
        <div className="flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426]">
          <Settings className="h-4 w-4" strokeWidth={1.8} />
          <span className="text-xs font-semibold">ব্যবসার পরিচিতি</span>
        </div>
        <h2 className="font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          আপনার অ্যাকাউন্ট তথ্য
        </h2>
        <dl className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10 text-sm">
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-[#42665E] dark:text-[#B9CFC9]">ব্যবসার নাম</dt>
            <dd className="font-semibold text-[#06231E] dark:text-[#FAF6F0] text-right">
              {tenant?.businessName ?? '—'}
            </dd>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-[#42665E] dark:text-[#B9CFC9]">মালিকের ইমেইল</dt>
            <dd className="font-medium text-[#06231E] dark:text-[#FAF6F0] text-right break-all">
              {tenant?.ownerEmail ?? '—'}
            </dd>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-[#42665E] dark:text-[#B9CFC9]">বর্তমান প্ল্যান</dt>
            <dd className="font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              {tenant ? getPlanLabel(tenant.plan) : '—'}
            </dd>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <dt className="text-[#42665E] dark:text-[#B9CFC9]">অবস্থা</dt>
            <dd className="font-semibold text-[#2FBF71]">
              {tenant ? getStatusLabel(tenant.status) : '—'}
            </dd>
          </div>
        </dl>
      </div>

      <div className="lg:col-span-6 xona-glass p-6 sm:p-7">
        <ComingSoonNote />
        <h3 className="mt-2 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          ভয়েস ও অফিস সময়সূচি সেটিংস
        </h3>
        <p className="mt-2 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
          AI-র কণ্ঠস্বর, অভ্যর্থনা বার্তা এবং ব্যবসার কর্মঘণ্টা নির্ধারণের সুবিধা পরবর্তী ধাপে যুক্ত হবে।
        </p>
      </div>
    </section>
  );
}

/* Super Admin Empty Scenes */
export function AdminBillingScene() {
  return (
    <section className="space-y-6">
      <div>
        <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
          <CreditCard className="h-4 w-4" strokeWidth={1.8} />
          <ComingSoonNote />
        </div>
        <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          মিনিট ও বিলিং নিয়ন্ত্রণ
        </h2>
        <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9] max-w-xl">
          সকল কাস্টমারের মিনিট টপ-আপ, পেমেন্ট ভেরিফিকেশন এবং ইনভয়েস লগ এখানে পরিচালিত হবে।
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4" aria-hidden="true">
        {['মোট টপ-আপ লেজার', 'অপেক্ষমাণ পেমেন্ট', 'মাসিক মিনিট ব্যবহার'].map((title) => (
          <div key={title} className="xona-glass p-6 space-y-4">
            <p className="text-xs font-medium text-[#42665E] dark:text-[#B9CFC9]">{title}</p>
            <div className="h-7 w-24 rounded-lg bg-[#0E6B5C]/15 dark:bg-[#FAF6F0]/10" />
            <div className="h-2 w-full rounded-full bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8" />
          </div>
        ))}
      </div>
    </section>
  );
}

export function AdminPlansScene() {
  const { plans } = useSiteSettings();
  const tiers = [
    { name: 'Starter', minutes: '৫০০ মিনিট', price: plans?.starterPrice ?? plans?.starter?.price ?? 'শীঘ্রই' },
    { name: 'Growth', minutes: '১৫০০ মিনিট', price: plans?.growthPrice ?? plans?.growth?.price ?? 'শীঘ্রই' },
    { name: 'Business', minutes: '৫০০০ মিনিট', price: plans?.businessPrice ?? plans?.business?.price ?? 'শীঘ্রই' },
  ];

  return (
    <section className="space-y-6">
      <div>
        <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
          <Layers className="h-4 w-4" strokeWidth={1.8} />
          <ComingSoonNote />
        </div>
        <h2 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          প্ল্যান ও মূল্য তালিকা
        </h2>
        <p className="mt-2 text-sm sm:text-base text-[#355952] dark:text-[#B9CFC9] max-w-xl">
          Firestore-এর settings/plans থেকে প্রাপ্ত বর্তমান প্ল্যানের অবস্থা নিচে দেখানো হয়েছে। সরাসরি প্ল্যান এডিটর শীঘ্রই যুক্ত হবে।
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {tiers.map((tier) => (
          <div key={tier.name} className="xona-glass p-6">
            <p className="font-wordmark text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              {tier.name}
            </p>
            <p className="mt-1 text-sm text-[#0E6B5C] dark:text-[#E9A426] font-semibold">
              {tier.minutes}
            </p>
            <p className="mt-5 font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
              {String(tier.price)}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

export function AdminSettingsScene() {
  const { siteName, updateSiteName } = useSiteSettings();
  const [draftName, setDraftName] = useState(siteName);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraftName(siteName);
  }, [siteName]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavedNotice(false);
    if (!draftName.trim()) {
      setErrorMsg('প্ল্যাটফর্মের নাম লিখুন।');
      return;
    }
    setSaving(true);
    try {
      await updateSiteName(draftName);
      setSavedNotice(true);
    } catch {
      setErrorMsg('নাম সংরক্ষণ করা যায়নি।');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-6 xona-glass p-6 sm:p-8">
        <div className="inline-flex items-center gap-2 text-[#0E6B5C] dark:text-[#E9A426] mb-2">
          <Settings className="h-4 w-4" strokeWidth={1.8} />
          <span className="text-xs font-semibold">প্ল্যাটফর্ম ব্র্যান্ডিং</span>
        </div>
        <h2 className="font-serif-bn text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
          সাইটের নাম পরিবর্তন
        </h2>
        <p className="mt-2 text-sm text-[#355952] dark:text-[#B9CFC9] leading-relaxed">
          এখানে নাম পরিবর্তন করলে ল্যান্ডিং পেজ, নেভিগেশন, ফুটার এবং পেজ টাইটেল—সব জায়গায় একসাথে আপডেট হবে।
        </p>

        <form onSubmit={handleSave} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="admin-site-name"
              className="block text-sm font-medium text-[#274640] dark:text-[#FAF6F0] mb-1.5"
            >
              প্ল্যাটফর্মের নাম (siteName)
            </label>
            <input
              id="admin-site-name"
              type="text"
              maxLength={64}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              className="xona-input"
            />
          </div>

          {errorMsg && (
            <p className="text-sm text-[#E4572E]" role="alert">
              {errorMsg}
            </p>
          )}

          {savedNotice && (
            <p className="inline-flex items-center gap-1.5 text-sm text-[#2FBF71]">
              <Check className="h-4 w-4" strokeWidth={2} />
              <span>প্ল্যাটফর্মের নাম সংরক্ষিত হয়েছে।</span>
            </p>
          )}

          <div>
            <button
              type="submit"
              disabled={saving}
              className="xona-btn-primary px-6 py-2.5 text-sm cursor-pointer"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
                  <span>সংরক্ষণ হচ্ছে...</span>
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" strokeWidth={2} />
                  <span>সংরক্ষণ করুন</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      <BrainWorkerCard />
    </section>
  );
}
