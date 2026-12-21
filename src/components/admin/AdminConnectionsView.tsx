import { useEffect, useState } from 'react';
import {
  Cpu,
  Headphones,
  KeyRound,
  Lock,
  MessageCircle,
  MessageSquareText,
  Plug,
  ShieldCheck,
} from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { useSiteSettings } from '../../contexts/SiteSettingsContext';
import { resolvePayVerifyStatusMeta } from '../../lib/adminOpsUtils';
import { IS_TEST } from '../../lib/environment';
import { adminDb as db } from '../../lib/firebase';
import type { PrivatePayVerifySettings, SupportPublicStatus } from '../../types/xona';
import { BrainWorkerCard } from './BrainWorkerCard';
import { PayVerifyConnectionCard } from './PayVerifyConnectionCard';
import { XadikConnectionCard } from './XadikConnectionCard';

type ChipState = 'active' | 'off' | 'unconnected';

function renderChip(state: ChipState) {
  if (state === 'active') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#2FBF71]/15 px-2.5 py-0.5 text-[11px] font-bold text-[#177442] dark:text-[#7CE8AB] whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-[#2FBF71]" />
        চালু
      </span>
    );
  }
  if (state === 'off') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E9A426]/16 px-2.5 py-0.5 text-[11px] font-bold text-[#8F5F09] dark:text-[#E9A426] whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-[#E9A426]" />
        বন্ধ
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#4C7169] dark:text-[#B9CFC9] whitespace-nowrap">
      <span className="h-1.5 w-1.5 rounded-full bg-[#4C7169]/60 dark:bg-[#B9CFC9]/60" />
      সংযোগ হয়নি
    </span>
  );
}

export function AdminConnectionsView() {
  const { workerUrl, settingsLoaded } = useSiteSettings();
  const [privatePayVerify, setPrivatePayVerify] = useState<PrivatePayVerifySettings | null>(null);
  const [payVerifyLoaded, setPayVerifyLoaded] = useState(false);
  const [supportStatus, setSupportStatus] = useState<SupportPublicStatus | null>(null);
  const [supportLoaded, setSupportLoaded] = useState(false);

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
    return () => {
      unsubPv();
      unsubSup();
    };
  }, []);

  const pvMeta = resolvePayVerifyStatusMeta(privatePayVerify ?? {});
  const pvChipState: ChipState = !payVerifyLoaded
    ? 'unconnected'
    : pvMeta.state === 'active'
      ? 'active'
      : pvMeta.state === 'configured'
        ? 'off'
        : 'unconnected';

  const xadikChipState: ChipState =
    !supportLoaded || !supportStatus
      ? 'unconnected'
      : supportStatus.chatEnabled || supportStatus.voiceEnabled
        ? 'active'
        : 'off';

  const workerChipState: ChipState = !settingsLoaded
    ? 'unconnected'
    : workerUrl.trim()
      ? 'active'
      : 'unconnected';

  const scrollToCard = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Compact Intro */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
            <Plug className="h-3.5 w-3.5" strokeWidth={2} />
            <span>
              একক কানেকশন হাব · পরিবেশ: {IS_TEST ? 'TEST স্যান্ডবক্স' : 'প্রোডাকশন'}
            </span>
          </p>
          <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9]">
            সব গোপন কী কেবল এই সুরক্ষিত প্যানেল থেকে একবার সংরক্ষণ করা হয় এবং মার্চেন্ট প্যানেল কখনোই তা দেখতে পায় না।
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-xl border border-[#2FBF71]/30 bg-[#2FBF71]/10 px-3 py-1.5 text-[11px] font-bold text-[#177442] dark:text-[#7CE8AB] self-start sm:self-auto whitespace-nowrap">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span>কী লকড ও মাস্কড</span>
        </span>
      </div>

      {/* Quick Jump Overview Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => scrollToCard('conn-payverify')}
          className="text-left rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/70 hover:border-[#0E6B5C]/40 px-4 py-3.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C]/10 dark:bg-[#E9A426]/12 text-[#0E6B5C] dark:text-[#E9A426]">
              <KeyRound className="h-4 w-4" strokeWidth={1.9} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                PayVerify
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                পেমেন্ট গেটওয়ে
              </p>
            </div>
          </div>
          {renderChip(pvChipState)}
        </button>

        <button
          type="button"
          onClick={() => scrollToCard('conn-xadik')}
          className="text-left rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/70 hover:border-[#0E6B5C]/40 px-4 py-3.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C]/10 dark:bg-[#E9A426]/12 text-[#0E6B5C] dark:text-[#E9A426]">
              <Headphones className="h-4 w-4" strokeWidth={1.9} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                XADIK AI সাপোর্ট
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                চ্যাট ও ফ্রি ভয়েস
              </p>
            </div>
          </div>
          {renderChip(xadikChipState)}
        </button>

        <button
          type="button"
          onClick={() => scrollToCard('conn-worker')}
          className="text-left rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#FAF6F0]/80 dark:bg-[#0A2E27]/70 hover:border-[#0E6B5C]/40 px-4 py-3.5 flex items-center justify-between gap-3 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0E6B5C]/10 dark:bg-[#E9A426]/12 text-[#0E6B5C] dark:text-[#E9A426]">
              <Cpu className="h-4 w-4" strokeWidth={1.9} />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                Brain Worker
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] truncate">
                কোর কল ইঞ্জিন
              </p>
            </div>
          </div>
          {renderChip(workerChipState)}
        </button>
      </div>

      {/* 1. PayVerify (পেমেন্ট) — Wide 2-column Gateway + Webhook Card */}
      <PayVerifyConnectionCard id="conn-payverify" />

      {/* 2. XADIK AI সাপোর্ট & 3. Brain Worker — Distinct Asymmetric Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-7">
          <XadikConnectionCard id="conn-xadik" />
        </div>
        <div className="xl:col-span-5">
          <BrainWorkerCard id="conn-worker" />
        </div>
      </div>

      {/* 4. Future Connections — Clean Disabled Cards (No fake fields) */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 px-1">
          <Lock className="h-3.5 w-3.5 text-[#4C7169] dark:text-[#B9CFC9]" />
          <h2 className="text-xs font-bold text-[#4C7169] dark:text-[#B9CFC9]">
            ভবিষ্যৎ কানেকশন
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <article
            aria-disabled="true"
            className="rounded-3xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 bg-[#0E6B5C]/[0.02] dark:bg-[#06231E]/40 p-5 flex items-start justify-between gap-4 opacity-75 select-none"
          >
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0E6B5C]/10 dark:bg-[#FAF6F0]/8 text-[#355952] dark:text-[#B9CFC9]">
                <MessageSquareText className="h-5 w-5" strokeWidth={1.7} />
              </div>
              <div className="min-w-0">
                <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  SendX BD (SMS)
                </h3>
                <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                  অর্ডার কনফার্মেশন, পেমেন্ট রসিদ ও OTP অ্যালার্টের জন্য বাংলাদেশি SMS গেটওয়ে সংযোগ।
                </p>
              </div>
            </div>
            <span className="rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 px-3 py-1 text-[11px] font-bold text-[#355952] dark:text-[#B9CFC9] whitespace-nowrap shrink-0">
              শীঘ্রই
            </span>
          </article>

          <article
            aria-disabled="true"
            className="rounded-3xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 bg-[#0E6B5C]/[0.02] dark:bg-[#06231E]/40 p-5 flex items-start justify-between gap-4 opacity-75 select-none"
          >
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#2FBF71]/12 text-[#177442] dark:text-[#7CE8AB]">
                <MessageCircle className="h-5 w-5" strokeWidth={1.7} />
              </div>
              <div className="min-w-0">
                <h3 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  WhatsApp Business
                </h3>
                <p className="mt-1 text-xs text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
                  মিসড কল ফলো-আপ ও সরাসরি কাস্টমার মেসেজিংয়ের জন্য অফিসিয়াল WhatsApp Cloud API সংযোগ।
                </p>
              </div>
            </div>
            <span className="rounded-full bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10 px-3 py-1 text-[11px] font-bold text-[#355952] dark:text-[#B9CFC9] whitespace-nowrap shrink-0">
              শীঘ্রই
            </span>
          </article>
        </div>
      </section>
    </div>
  );
}
