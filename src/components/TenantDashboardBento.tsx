import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Circle,
  Clock,
  Globe,
  Loader2,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Sparkles,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  formatBanglaDateTimeWithSeparator,
  formatSourceLabel,
  getCallDate,
  getCallTimestampMs,
  getSummaryFirstLine,
  mergeCallTimelines,
} from '../lib/callHistoryUtils';
import { computeDashboardInsights } from '../lib/callAnalysisUtils';
import { isCallMissed } from '../lib/analyticsUtils';
import { useSiteSettings } from '../contexts/SiteSettingsContext';
import { getLocalDateKey } from '../lib/campaignUtils';
import { db } from '../lib/firebase';
import { isSipSoftphoneReady } from '../lib/sipUtils';
import {
  formatCallDuration,
  formatTodayBanglaWithWeekday,
  getPlanLabel,
  toBanglaNumber,
  type IncomingCallRecord,
  type SimGatewayLinkRecord,
  type SipSettingsRecord,
  type TenantCallRecord,
  type TenantRecord,
  type TenantTabId,
} from '../types/xona';
import { CountUpNumber } from './CountUpNumber';
import { VoiceOrb } from './VoiceOrb';

type DashboardRangeKey = 'today' | '7d' | '30d' | 'custom';

interface TenantDashboardBentoProps {
  tenant: TenantRecord | null;
  onNavigateTab: (tab: TenantTabId, subtab?: string) => void;
  isStaff?: boolean;
  onlineStaffCount?: number;
  totalStaffCount?: number;
  ownerOnline?: boolean;
  pendingCallbackCount?: number;
  sipSettings?: SipSettingsRecord | null;
  simGatewayLink?: SimGatewayLinkRecord | null;
  incomingCalls?: IncomingCallRecord[];
}

function getHonestSetupStatus(params: {
  tenant: TenantRecord | null;
  knowledgeDone: boolean;
  channelDone: boolean;
  firstCallDone: boolean;
  onlineStaffCount: number;
  totalStaffCount: number;
  ownerOnline: boolean;
  pendingCallbackCount: number;
}): string {
  const {
    tenant,
    knowledgeDone,
    channelDone,
    firstCallDone,
    onlineStaffCount,
    totalStaffCount,
    ownerOnline,
    pendingCallbackCount,
  } = params;

  let base = 'আপনার AI কল সেন্টার কল নেওয়ার জন্য প্রস্তুত';
  if (!knowledgeDone) base = 'ব্যবসার জ্ঞান এখনো যোগ করা হয়নি';
  else if (!channelDone) base = 'চ্যানেল বা উইজেট এখনো চালু হয়নি';
  else if ((tenant?.minutesBalance ?? 0) <= 0) {
    base = 'সেটআপ প্রস্তুত — মিনিট যোগ করলেই AI কল চালু হবে';
  } else if (!firstCallDone) {
    base = 'সব প্রস্তুত — প্রথম টেস্ট কল করে যাচাই করুন';
  }

  const extras: string[] = [];
  if (totalStaffCount > 0) {
    extras.push(`${toBanglaNumber(onlineStaffCount)}/${toBanglaNumber(totalStaffCount)} জন স্টাফ উপলব্ধ`);
  } else if (ownerOnline) {
    extras.push('মালিক উপলব্ধ (টিম স্টাফ ০)');
  }
  if (pendingCallbackCount > 0) {
    extras.push(`${toBanglaNumber(pendingCallbackCount)}টি কলব্যাক বাকি`);
  }

  return extras.length > 0 ? `${base} · ${extras.join(' · ')}` : base;
}

function formatBanglaHourSlot(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const next = (h + 1) % 24;
  const label = (val: number) => {
    const period = val < 6 ? 'রাত' : val < 12 ? 'সকাল' : val < 16 ? 'দুপুর' : val < 19 ? 'বিকাল' : 'রাত';
    const h12 = val % 12 === 0 ? 12 : val % 12;
    return `${period} ${toBanglaNumber(h12)}টা`;
  };
  return `${label(h)}–${toBanglaNumber(next % 12 === 0 ? 12 : next % 12)}টা`;
}

function formatShortBanglaDate(date: Date): string {
  try {
    return new Intl.DateTimeFormat('bn-BD', { day: 'numeric', month: 'short' }).format(date);
  } catch {
    return toBanglaNumber(date.getDate());
  }
}

interface PeriodStats {
  total: number;
  answered: number;
  missed: number;
  answerRate: number;
  avgDurationSec: number;
  peakHour: number | null;
  peakHourCount: number;
  hourlyBuckets: number[];
}

function computePeriodStats(list: TenantCallRecord[]): PeriodStats {
  const total = list.length;
  let missed = 0;
  let durationSum = 0;
  let answeredForDur = 0;
  const hourlyBuckets = Array.from({ length: 24 }, () => 0);

  for (const c of list) {
    const isM = isCallMissed(c);
    if (isM) {
      missed += 1;
    } else if ((c.durationSeconds || 0) > 0) {
      durationSum += c.durationSeconds;
      answeredForDur += 1;
    }
    const dt = getCallDate(c);
    if (dt) {
      hourlyBuckets[dt.getHours()] += 1;
    }
  }

  const answered = Math.max(0, total - missed);
  const answerRate = total > 0 ? Math.round((answered / total) * 100) : 0;
  const avgDurationSec = answeredForDur > 0 ? Math.round(durationSum / answeredForDur) : 0;

  let peakHour: number | null = null;
  let peakHourCount = 0;
  for (let h = 0; h < 24; h += 1) {
    if (hourlyBuckets[h] > peakHourCount) {
      peakHourCount = hourlyBuckets[h];
      peakHour = h;
    }
  }

  return {
    total,
    answered,
    missed,
    answerRate,
    avgDurationSec,
    peakHour,
    peakHourCount,
    hourlyBuckets,
  };
}

function DeltaBadge({
  current,
  previous,
  invertGood = false,
  suffix = '',
}: {
  current: number;
  previous: number;
  invertGood?: boolean;
  suffix?: string;
}) {
  if (current === 0 && previous === 0) {
    return (
      <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/75 xona-digits">
        আগের সময়: ০{suffix}
      </span>
    );
  }
  const diff = current - previous;
  if (diff === 0) {
    return (
      <span className="text-[11px] font-medium text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
        অপরিবর্তিত
      </span>
    );
  }
  const isPositive = diff > 0;
  const isGood = invertGood ? !isPositive : isPositive;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-bold xona-digits ${
        isGood ? 'text-[#1D884F] dark:text-[#5BE096]' : 'text-[#C2411D] dark:text-[#FCA58B]'
      }`}
    >
      {isPositive ? (
        <ArrowUpRight className="h-3 w-3 shrink-0" />
      ) : (
        <ArrowDownRight className="h-3 w-3 shrink-0" />
      )}
      <span>
        {isPositive ? '+' : ''}
        {toBanglaNumber(diff)}
        {suffix}
      </span>
    </span>
  );
}

export function TenantDashboardBento({
  tenant,
  onNavigateTab,
  isStaff = false,
  onlineStaffCount = 0,
  totalStaffCount = 0,
  ownerOnline = false,
  pendingCallbackCount = 0,
  sipSettings = null,
  simGatewayLink = null,
  incomingCalls = [],
}: TenantDashboardBentoProps) {
  const { trialMinutes } = useSiteSettings();
  const [tenantCalls, setTenantCalls] = useState<TenantCallRecord[]>([]);
  const [callsLoading, setCallsLoading] = useState(true);
  const [activeKnowledgeCount, setActiveKnowledgeCount] = useState<number | null>(null);
  const [pendingInviteCount, setPendingInviteCount] = useState(0);
  const [range, setRange] = useState<DashboardRangeKey>('7d');
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return getLocalDateKey(d);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => getLocalDateKey(new Date()));
  const [selectedBarIdx, setSelectedBarIdx] = useState<number | null>(null);
  const [selectedHour, setSelectedHour] = useState<number | null>(null);

  const tenantId = tenant?.tenantId;

  // Read real tenant calls collection (up to 200 recent calls for 30-day analytics & comparison)
  useEffect(() => {
    if (!tenantId) {
      setTenantCalls([]);
      setCallsLoading(false);
      return;
    }

    setCallsLoading(true);
    const callsQuery = query(
      collection(db, 'tenants', tenantId, 'calls'),
      orderBy('startedAt', 'desc'),
      limit(200),
    );

    const unsubscribe = onSnapshot(
      callsQuery,
      (snapshot) => {
        const docs = snapshot.docs.map((d) => {
          const data = d.data() as Omit<TenantCallRecord, 'id' | 'tenantId'>;
          return {
            id: d.id,
            tenantId,
            ...data,
            durationSeconds: Number(data.durationSeconds) || 0,
          };
        });
        setTenantCalls(docs);
        setCallsLoading(false);
      },
      () => {
        setTenantCalls([]);
        setCallsLoading(false);
      },
    );

    return () => unsubscribe();
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId) {
      setActiveKnowledgeCount(0);
      return;
    }

    const knowledgeQuery = query(
      collection(db, 'tenants', tenantId, 'knowledgeItems'),
      limit(12),
    );
    const unsub = onSnapshot(
      knowledgeQuery,
      (snap) => {
        const active = snap.docs.filter((d) => {
          const data = d.data() as { active?: boolean };
          return data.active !== false;
        }).length;
        setActiveKnowledgeCount(active);
      },
      () => {
        setActiveKnowledgeCount(0);
      },
    );
    return () => unsub();
  }, [tenantId]);

  useEffect(() => {
    if (!tenantId || isStaff) {
      setPendingInviteCount(0);
      return;
    }
    const invitesQuery = query(
      collection(db, 'tenants', tenantId, 'staffInvites'),
      limit(5),
    );
    const unsub = onSnapshot(
      invitesQuery,
      (snap) => {
        setPendingInviteCount(snap.size);
      },
      () => {
        setPendingInviteCount(0);
      },
    );
    return () => unsub();
  }, [tenantId, isStaff]);

  const mergedCalls = useMemo(
    () => mergeCallTimelines(tenantCalls, incomingCalls),
    [tenantCalls, incomingCalls],
  );
  const recentCalls = useMemo(() => mergedCalls.slice(0, 6), [mergedCalls]);
  const dashboardInsights = useMemo(
    () => computeDashboardInsights(mergedCalls),
    [mergedCalls],
  );

  // Date-range filtered calls + previous period comparison + chart series
  const analytics = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const DAY_MS = 24 * 60 * 60 * 1000;

    let currentStartMs: number;
    let currentEndMs: number = startOfToday + DAY_MS;
    let prevStartMs: number;
    let prevEndMs: number;
    let comparisonLabel: string;
    let customDaysCount = 7;

    if (range === 'today') {
      currentStartMs = startOfToday;
      prevStartMs = startOfToday - DAY_MS;
      prevEndMs = startOfToday;
      comparisonLabel = 'গতকালের তুলনায়';
    } else if (range === '7d') {
      currentStartMs = startOfToday - 6 * DAY_MS;
      prevStartMs = currentStartMs - 7 * DAY_MS;
      prevEndMs = currentStartMs;
      comparisonLabel = 'আগের ৭ দিনের তুলনায়';
    } else if (range === '30d') {
      currentStartMs = startOfToday - 29 * DAY_MS;
      prevStartMs = currentStartMs - 30 * DAY_MS;
      prevEndMs = currentStartMs;
      comparisonLabel = 'আগের ৩০ দিনের তুলনায়';
    } else {
      const parsedStart = new Date(`${customStart}T00:00:00`).getTime();
      const parsedEnd = new Date(`${customEnd}T00:00:00`).getTime();
      const safeStart = Number.isFinite(parsedStart) ? parsedStart : startOfToday - 6 * DAY_MS;
      const safeEnd = Number.isFinite(parsedEnd) && parsedEnd >= safeStart ? parsedEnd : startOfToday;
      currentStartMs = safeStart;
      currentEndMs = safeEnd + DAY_MS;
      customDaysCount = Math.max(1, Math.min(90, Math.round((currentEndMs - currentStartMs) / DAY_MS)));
      prevStartMs = currentStartMs - customDaysCount * DAY_MS;
      prevEndMs = currentStartMs;
      comparisonLabel = `আগের ${toBanglaNumber(customDaysCount)} দিনের তুলনায়`;
    }

    const currentCalls: TenantCallRecord[] = [];
    const previousCalls: TenantCallRecord[] = [];

    for (const c of mergedCalls) {
      const ts = getCallTimestampMs(c);
      if (ts >= currentStartMs && ts < currentEndMs) {
        currentCalls.push(c);
      } else if (ts >= prevStartMs && ts < prevEndMs) {
        previousCalls.push(c);
      }
    }

    const currentStats = computePeriodStats(currentCalls);
    const previousStats = computePeriodStats(previousCalls);

    // Chart buckets
    interface ChartBar {
      key: string;
      label: string;
      fullLabel: string;
      answered: number;
      missed: number;
      total: number;
    }

    const bars: ChartBar[] = [];
    if (range === 'today' || (range === 'custom' && customDaysCount === 1)) {
      // 8 three-hour blocks for single day
      for (let b = 0; b < 8; b += 1) {
        const startH = b * 3;
        const endH = startH + 3;
        let ans = 0;
        let mis = 0;
        for (const c of currentCalls) {
          const dt = getCallDate(c);
          if (!dt) continue;
          const h = dt.getHours();
          if (h >= startH && h < endH) {
            if (isCallMissed(c)) mis += 1;
            else ans += 1;
          }
        }
        bars.push({
          key: `h-${startH}`,
          label: `${toBanglaNumber(startH)}–${toBanglaNumber(endH)}`,
          fullLabel: `${toBanglaNumber(startH)}:০০ – ${toBanglaNumber(endH)}:০০`,
          answered: ans,
          missed: mis,
          total: ans + mis,
        });
      }
    } else {
      const totalDays = range === '7d' ? 7 : range === '30d' ? 30 : customDaysCount;
      const bucketSpanDays = totalDays <= 14 ? 1 : Math.ceil(totalDays / 15);
      const bucketCount = Math.ceil(totalDays / bucketSpanDays);
      const baseStart = currentStartMs;

      const byDateKey = new Map<string, { answered: number; missed: number }>();
      for (const c of currentCalls) {
        const dt = getCallDate(c);
        if (!dt) continue;
        const dk = getLocalDateKey(dt);
        const cur = byDateKey.get(dk) ?? { answered: 0, missed: 0 };
        if (isCallMissed(c)) cur.missed += 1;
        else cur.answered += 1;
        byDateKey.set(dk, cur);
      }

      for (let i = 0; i < bucketCount; i += 1) {
        const dStart = new Date(baseStart + i * bucketSpanDays * DAY_MS);
        let ans = 0;
        let mis = 0;
        for (let step = 0; step < bucketSpanDays; step += 1) {
          const dCur = new Date(dStart.getTime() + step * DAY_MS);
          if (dCur.getTime() >= currentEndMs) break;
          const dk = getLocalDateKey(dCur);
          const slot = byDateKey.get(dk);
          if (slot) {
            ans += slot.answered;
            mis += slot.missed;
          }
        }
        const short = formatShortBanglaDate(dStart);
        bars.push({
          key: `d-${i}`,
          label: bucketCount <= 8 ? short : i % 2 === 0 ? short : '',
          fullLabel:
            bucketSpanDays === 1
              ? short
              : `${short} – ${formatShortBanglaDate(new Date(Math.min(currentEndMs - DAY_MS, dStart.getTime() + (bucketSpanDays - 1) * DAY_MS)))}`,
          answered: ans,
          missed: mis,
          total: ans + mis,
        });
      }
    }

    const maxBarTotal = Math.max(1, ...bars.map((b) => b.total));
    const maxHourly = Math.max(1, ...currentStats.hourlyBuckets);

    const todayKey = getLocalDateKey(now);
    let campaignConfirmedToday = 0;
    for (const c of mergedCalls) {
      const dt = getCallDate(c);
      if (dt && getLocalDateKey(dt) === todayKey && c.source === 'campaign' && c.outcome === 'confirmed') {
        campaignConfirmedToday += 1;
      }
    }

    return {
      currentStats,
      previousStats,
      comparisonLabel,
      bars,
      maxBarTotal,
      maxHourly,
      campaignConfirmedToday,
    };
  }, [mergedCalls, range, customStart, customEnd]);

  const businessName = tenant?.businessName || 'আপনার ব্যবসা';
  const minutesBalance = tenant?.minutesBalance ?? 0;
  const totalCalls = Math.max(tenant?.totalCalls ?? 0, mergedCalls.length);

  const knowledgeDone =
    (activeKnowledgeCount !== null && activeKnowledgeCount > 0) ||
    tenant?.setup?.knowledgeAdded === true;
  const widgetEnabled =
    Boolean(tenant?.widgetKey) ||
    tenant?.setup?.websiteConnected === true;
  const numberActive =
    isSipSoftphoneReady(sipSettings).ready ||
    simGatewayLink?.status === 'active' ||
    tenant?.setup?.numberConfigured === true;
  const channelLiveDone = widgetEnabled || numberActive;
  const staffDone = totalStaffCount > 0 || pendingInviteCount > 0;
  const firstCallDone = totalCalls > 0;

  const checklistRows = [
    {
      id: 'knowledge',
      label: 'ব্যবসার জ্ঞান যোগ করুন',
      meta:
        activeKnowledgeCount && activeKnowledgeCount > 0
          ? `${toBanglaNumber(activeKnowledgeCount)}টি তথ্য সক্রিয়`
          : knowledgeDone
            ? 'যুক্ত আছে'
            : 'এখনো বাকি',
      done: knowledgeDone,
      target: 'knowledge' as TenantTabId,
      icon: BookOpen,
    },
    {
      id: 'channel',
      label: 'চ্যানেল বা উইজেট চালু করুন',
      meta: widgetEnabled
        ? 'ওয়েব উইজেট চালু'
        : numberActive
          ? 'কল লাইন সক্রিয়'
          : 'সেটআপ বাকি',
      done: channelLiveDone,
      target: 'numbers' as TenantTabId,
      icon: Globe,
    },
    {
      id: 'staff',
      label: 'স্টাফ যুক্ত করুন',
      meta:
        totalStaffCount > 0
          ? `${toBanglaNumber(totalStaffCount)} জন স্টাফ`
          : pendingInviteCount > 0
            ? `${toBanglaNumber(pendingInviteCount)}টি আমন্ত্রণ পাঠানো`
            : 'টিম যোগ করুন',
      done: staffDone,
      target: 'staff' as TenantTabId,
      icon: Users,
    },
    {
      id: 'first-call',
      label: 'প্রথম কল সম্পন্ন করুন',
      meta: firstCallDone ? `${toBanglaNumber(totalCalls)}টি কল সম্পন্ন` : 'টেস্ট কল করুন',
      done: firstCallDone,
      target: 'live-calls' as TenantTabId,
      targetSubtab: 'live',
      icon: Phone,
    },
  ];

  const completedSteps = checklistRows.filter((item) => item.done).length;
  const nextIncompleteStep = checklistRows.find((item) => !item.done) ?? null;

  const todayFormatted = formatTodayBanglaWithWeekday();
  const statusLine = getHonestSetupStatus({
    tenant,
    knowledgeDone,
    channelDone: channelLiveDone,
    firstCallDone,
    onlineStaffCount,
    totalStaffCount,
    ownerOnline,
    pendingCallbackCount,
  });

  // Compact minute ring
  const minuteRadius = 42;
  const minuteCircumference = 2 * Math.PI * minuteRadius;
  const effectiveTrialMins = Math.max(
    1,
    tenant?.trialMinutesCredited ?? trialMinutes ?? 5,
  );
  const minuteCapacity =
    tenant?.plan === 'business'
      ? Math.max(2000, minutesBalance)
      : tenant?.plan === 'growth'
        ? Math.max(500, minutesBalance)
        : tenant?.plan === 'starter'
          ? Math.max(100, minutesBalance)
          : Math.max(effectiveTrialMins, minutesBalance, 5);
  const minuteRatio = Math.min(Math.max(minutesBalance / minuteCapacity, 0), 1);
  const minuteDashOffset = minuteCircumference * (1 - minuteRatio);

  const activeBar =
    selectedBarIdx !== null && analytics.bars[selectedBarIdx]
      ? analytics.bars[selectedBarIdx]
      : null;

  return (
    <div className="space-y-5">
      {/* COMPACT HERO COMMAND STRIP + WALLET RING */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <section className="lg:col-span-8 relative overflow-hidden xona-glass p-5 sm:p-6 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                {todayFormatted}
              </p>
              <h1 className="mt-1 font-serif-bn text-2xl sm:text-3xl font-bold leading-snug text-[#06231E] dark:text-[#FAF6F0]">
                আসসালামু আলাইকুম, {businessName}
              </h1>
              <p className="mt-2 text-xs sm:text-sm text-[#355952] dark:text-[#B9CFC9] xona-digits">
                {statusLine}
              </p>
            </div>
            <div className="shrink-0 hidden sm:block">
              <VoiceOrb size="sm" mode="active" showWaveform={false} />
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigateTab('live-calls', 'live')}
                className="xona-btn-primary px-4 py-2 text-xs cursor-pointer"
              >
                <PhoneCall className="h-3.5 w-3.5" strokeWidth={2.2} />
                <span>টেস্ট কল করুন</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab(isStaff ? 'inbox' : 'orders')}
                className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
              >
                <span>{isStaff ? 'ফলো-আপ ইনবক্স' : 'অর্ডার বোর্ড'}</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
              {!isStaff && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('knowledge')}
                  className="xona-btn-secondary px-3.5 py-2 text-xs cursor-pointer"
                >
                  <span>জ্ঞানভাণ্ডার</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <span className="text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
              প্ল্যান:{' '}
              {!tenant || tenant.plan === 'trial'
                ? `ট্রায়াল (${toBanglaNumber(tenant?.trialMinutesCredited ?? trialMinutes)} মিনিট)`
                : getPlanLabel(tenant.plan)}
            </span>
          </div>
        </section>

        {/* COMPACT MINUTE WALLET CARD */}
        <section className="lg:col-span-4 xona-glass p-5 flex items-center justify-between gap-4">
          <div className="relative h-24 w-24 shrink-0 flex items-center justify-center">
            <svg viewBox="0 0 100 100" className="h-24 w-24 -rotate-90" aria-hidden="true">
              <circle
                cx="50"
                cy="50"
                r={minuteRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="8"
                className="text-[#0E6B5C]/14 dark:text-[#FAF6F0]/10"
              />
              {minutesBalance > 0 && (
                <circle
                  cx="50"
                  cy="50"
                  r={minuteRadius}
                  fill="none"
                  stroke={minutesBalance <= 0 ? '#E4572E' : '#E9A426'}
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={minuteCircumference}
                  strokeDashoffset={minuteDashOffset}
                  className="transition-all duration-700"
                />
              )}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <CountUpNumber
                value={minutesBalance}
                className="xona-digits text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0]"
              />
              <span className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9]">মিনিট</span>
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426]">
              <Wallet className="h-3.5 w-3.5 shrink-0" />
              <span>মিনিট ব্যালান্স</span>
            </div>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
              মোট কল সম্পন্ন: <strong className="text-[#06231E] dark:text-[#FAF6F0]">{toBanglaNumber(totalCalls)}</strong>
            </p>
            <p className="text-[11px] text-[#0E6B5C] dark:text-[#7CEAD0] font-medium xona-digits">
              আজ ক্যাম্পেইন কনফার্ম: {toBanglaNumber(analytics.campaignConfirmedToday)}টি
            </p>
            {!isStaff && (
              <button
                type="button"
                onClick={() => onNavigateTab('billing')}
                className="inline-flex items-center gap-1 text-xs font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
              >
                <span>প্যাকেজ ও রিচার্জ</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </section>
      </div>

      {/* DATE RANGE + PERIOD COMPARISON HEADER */}
      <section className="xona-glass p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              কল পারফরম্যান্স বিশ্লেষণ
            </h2>
            <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
              {analytics.comparisonLabel} বাস্তব কল ডেটা তুলনা
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <div
              role="group"
              aria-label="সময়ের পরিসীমা"
              className="inline-flex items-center rounded-xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/70 p-1"
            >
              {(
                [
                  { id: 'today', label: 'আজ' },
                  { id: '7d', label: '৭ দিন' },
                  { id: '30d', label: '৩০ দিন' },
                  { id: 'custom', label: 'কাস্টম' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setRange(opt.id);
                    setSelectedBarIdx(null);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    range === opt.id
                      ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                      : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {range === 'custom' && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <input
                  type="date"
                  aria-label="শুরুর তারিখ"
                  value={customStart}
                  max={customEnd}
                  onChange={(e) => {
                    setCustomStart(e.target.value);
                    setSelectedBarIdx(null);
                  }}
                  className="xona-input py-1.5 px-2.5 text-xs w-auto tabular-nums"
                />
                <span className="text-[#4C7169] dark:text-[#B9CFC9]">থেকে</span>
                <input
                  type="date"
                  aria-label="শেষ তারিখ"
                  value={customEnd}
                  min={customStart}
                  onChange={(e) => {
                    setCustomEnd(e.target.value);
                    setSelectedBarIdx(null);
                  }}
                  className="xona-input py-1.5 px-2.5 text-xs w-auto tabular-nums"
                />
              </div>
            )}
          </div>
        </div>

        {/* When zero total calls exist, show ONE clean guided analytics state instead of 5 zeroed KPIs + empty charts */}
        {!callsLoading && totalCalls === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/45 px-5 py-8 text-center space-y-2.5">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
              <BarChart3 className="h-5 w-5" strokeWidth={1.9} />
            </div>
            <p className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
              প্রথম কলের পর এখানে বিশ্লেষণ দেখা যাবে
            </p>
            <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
              মোট কল, উত্তর হার, মিসড কল, ট্রেন্ড চার্ট ও ২৪ ঘণ্টার ব্যস্ততা — প্রতিটি হিসাব আপনার আসল কল থেকে স্বয়ংক্রিয়ভাবে তৈরি হবে।
            </p>
          </div>
        ) : (
        <>

        {/* 5 COMPACT ANALYTICS METRICS */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
              <span>মোট কল</span>
              <BarChart3 className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
            </div>
            <p className="text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
              {toBanglaNumber(analytics.currentStats.total)}
            </p>
            <DeltaBadge
              current={analytics.currentStats.total}
              previous={analytics.previousStats.total}
            />
          </div>

          <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
              <span>উত্তর হার</span>
              <TrendingUp className="h-3.5 w-3.5 text-[#2FBF71]" />
            </div>
            <p className="text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
              {analytics.currentStats.total > 0
                ? `${toBanglaNumber(analytics.currentStats.answerRate)}%`
                : '—'}
            </p>
            <DeltaBadge
              current={analytics.currentStats.answerRate}
              previous={analytics.previousStats.answerRate}
              suffix="%"
            />
          </div>

          <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
              <span>মিসড কল</span>
              <PhoneMissed className="h-3.5 w-3.5 text-[#E4572E]" />
            </div>
            <p className="text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
              {toBanglaNumber(analytics.currentStats.missed)}
            </p>
            <DeltaBadge
              current={analytics.currentStats.missed}
              previous={analytics.previousStats.missed}
              invertGood
            />
          </div>

          <div className="rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
              <span>গড় সময়কাল</span>
              <Clock className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#7CEAD0]" />
            </div>
            <p className="text-2xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
              {analytics.currentStats.avgDurationSec > 0
                ? formatCallDuration(analytics.currentStats.avgDurationSec)
                : '০:০০'}
            </p>
            <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/75 xona-digits">
              আগে: {formatCallDuration(analytics.previousStats.avgDurationSec)}
            </span>
          </div>

          <div className="col-span-2 sm:col-span-1 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/55 p-3.5 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
              <span>পিক আওয়ার</span>
              <Sparkles className="h-3.5 w-3.5 text-[#E9A426]" />
            </div>
            <p className="text-base sm:text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits leading-tight pt-1">
              {analytics.currentStats.peakHour !== null
                ? formatBanglaHourSlot(analytics.currentStats.peakHour)
                : 'তথ্য নেই'}
            </p>
            <span className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/75 xona-digits">
              {analytics.currentStats.peakHourCount > 0
                ? `সর্বোচ্চ ${toBanglaNumber(analytics.currentStats.peakHourCount)}টি কল`
                : 'কল এলে পিক আওয়ার দেখাবে'}
            </span>
          </div>
        </div>

        {/* INTERACTIVE CALL TREND CHART + PEAK HOUR STRIP */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-1">
          <div className="lg:col-span-8 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.025] dark:bg-[#06231E]/50 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  কল ট্রেন্ড ও ফলাফল
                </p>
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                  {activeBar
                    ? `${activeBar.fullLabel}: মোট ${toBanglaNumber(activeBar.total)}টি (উত্তর ${toBanglaNumber(activeBar.answered)}, মিসড ${toBanglaNumber(activeBar.missed)})`
                    : 'যেকোনো বারে হোভার বা ট্যাপ করে বিস্তারিত দেখুন'}
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#0E6B5C] dark:bg-[#2FBF71]" />
                  <span>উত্তরপ্রাপ্ত</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-[#E4572E]" />
                  <span>মিসড</span>
                </span>
              </div>
            </div>

            {analytics.currentStats.total === 0 ? (
              <div className="h-44 flex flex-col items-center justify-center text-center gap-2 border border-dashed border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 rounded-xl px-4">
                <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0]">
                  এই সময়ে এখনো কোনো কল রেকর্ড নেই
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                  প্রথম কল সম্পন্ন হলে এখানে দৈনিক/ঘণ্টাভিত্তিক চার্ট স্বয়ংক্রিয়ভাবে তৈরি হবে।
                </p>
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox={`0 0 ${Math.max(420, analytics.bars.length * 46)} 180`}
                  className="w-full h-44 min-w-[320px]"
                  role="img"
                  aria-label="কল ট্রেন্ড চার্ট"
                >
                  {[0.25, 0.5, 0.75, 1].map((line) => {
                    const y = 144 - line * 116;
                    return (
                      <line
                        key={line}
                        x1="8"
                        y1={y}
                        x2={Math.max(420, analytics.bars.length * 46) - 8}
                        y2={y}
                        stroke="currentColor"
                        strokeDasharray="3 4"
                        className="text-[#0E6B5C]/14 dark:text-[#FAF6F0]/10"
                      />
                    );
                  })}

                  {analytics.bars.map((bar, idx) => {
                    const slotWidth = Math.max(420, analytics.bars.length * 46) / analytics.bars.length;
                    const barW = Math.min(26, Math.max(12, slotWidth * 0.52));
                    const x = idx * slotWidth + (slotWidth - barW) / 2;
                    const totalH = (bar.total / analytics.maxBarTotal) * 116;
                    const answeredH = (bar.answered / analytics.maxBarTotal) * 116;
                    const missedH = Math.max(0, totalH - answeredH);
                    const yAnswered = 144 - answeredH;
                    const yMissed = yAnswered - missedH;
                    const isActive = selectedBarIdx === idx;

                    return (
                      <g
                        key={bar.key}
                        className="cursor-pointer"
                        onMouseEnter={() => setSelectedBarIdx(idx)}
                        onClick={() => setSelectedBarIdx(idx)}
                      >
                        <rect
                          x={idx * slotWidth + 2}
                          y={16}
                          width={slotWidth - 4}
                          height={132}
                          rx="8"
                          className={
                            isActive
                              ? 'fill-[#E9A426]/12 dark:fill-[#E9A426]/14'
                              : 'fill-transparent hover:fill-[#0E6B5C]/6 dark:hover:fill-[#FAF6F0]/5'
                          }
                        />
                        {bar.total === 0 ? (
                          <rect
                            x={x}
                            y={141}
                            width={barW}
                            height={3}
                            rx="1.5"
                            className="fill-[#0E6B5C]/20 dark:fill-[#FAF6F0]/15"
                          />
                        ) : (
                          <>
                            {answeredH > 0 && (
                              <rect
                                x={x}
                                y={yAnswered}
                                width={barW}
                                height={answeredH}
                                rx={missedH > 0 ? 0 : 4}
                                className="fill-[#0E6B5C] dark:fill-[#2FBF71]"
                              />
                            )}
                            {missedH > 0 && (
                              <rect
                                x={x}
                                y={yMissed}
                                width={barW}
                                height={missedH}
                                rx="4"
                                className="fill-[#E4572E]"
                              />
                            )}
                            <text
                              x={x + barW / 2}
                              y={Math.max(14, yMissed - 5)}
                              textAnchor="middle"
                              className="fill-[#355952] dark:fill-[#B9CFC9] text-[10px] font-bold"
                            >
                              {toBanglaNumber(bar.total)}
                            </text>
                          </>
                        )}
                        {bar.label && (
                          <text
                            x={x + barW / 2}
                            y={166}
                            textAnchor="middle"
                            className="fill-[#4C7169] dark:fill-[#B9CFC9] text-[10px]"
                          >
                            {bar.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>

          {/* 24-HOUR PEAK DENSITY STRIP */}
          <div className="lg:col-span-4 rounded-2xl border border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.025] dark:bg-[#06231E]/50 p-4 sm:p-5 flex flex-col justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-[#06231E] dark:text-[#FAF6F0]">
                ২৪ ঘণ্টার কল ব্যস্ততা
              </p>
              <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] mt-0.5 xona-digits">
                {selectedHour !== null
                  ? `${formatBanglaHourSlot(selectedHour)}: ${toBanglaNumber(analytics.currentStats.hourlyBuckets[selectedHour] || 0)}টি কল`
                  : 'কোন সময়ে ক্রেতারা বেশি কল করেন তা দেখতে ট্যাপ করুন।'}
              </p>
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {analytics.currentStats.hourlyBuckets.map((cnt, hr) => {
                const intensity = cnt === 0 ? 0 : Math.max(0.25, cnt / analytics.maxHourly);
                const isSelected = selectedHour === hr;
                return (
                  <button
                    key={hr}
                    type="button"
                    onClick={() => setSelectedHour((prev) => (prev === hr ? null : hr))}
                    title={`${formatBanglaHourSlot(hr)}: ${toBanglaNumber(cnt)}টি কল`}
                    aria-pressed={isSelected}
                    className={`rounded-lg border p-1.5 text-center transition-all cursor-pointer ${
                      isSelected
                        ? 'border-[#E9A426] ring-1 ring-[#E9A426]'
                        : 'border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 hover:border-[#E9A426]/60'
                    }`}
                    style={{
                      backgroundColor:
                        cnt > 0
                          ? `rgba(233, 164, 38, ${Math.min(0.65, intensity * 0.55)})`
                          : undefined,
                    }}
                  >
                    <p className="text-[10px] font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                      {toBanglaNumber(hr.toString().padStart(2, '0'))}
                    </p>
                    <p className="text-[9px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                      {toBanglaNumber(cnt)}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] text-[#4C7169] dark:text-[#B9CFC9] pt-1 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <span className="xona-digits">
                মোট উত্তরপ্রাপ্ত: {toBanglaNumber(analytics.currentStats.answered)}
              </span>
              <button
                type="button"
                onClick={() => onNavigateTab('reports')}
                className="font-bold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
              >
                পূর্ণ রিপোর্ট
              </button>
            </div>
          </div>
        </div>
        </>
        )}
      </section>

      {/* AI CALL INSIGHTS (real data only — hidden when zero calls exist) */}
      {!callsLoading && dashboardInsights && (
        <section className="xona-glass p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#E9A426]" strokeWidth={2} />
              <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                AI কল ইনসাইট
              </h2>
              <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                ({toBanglaNumber(dashboardInsights.analyzedCount)} কল বিশ্লেষিত)
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('call-history', 'history')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
            >
              <span>কল বিশ্লেষণ দেখুন</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs xona-digits tabular-nums">
            <div className="rounded-2xl border border-[#2FBF71]/30 bg-[#2FBF71]/[0.08] p-3.5 space-y-0.5">
              <p className="text-[11px] font-semibold text-[#187A45] dark:text-[#7CE8AB]">ইতিবাচক কল</p>
              <p className="text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {toBanglaNumber(dashboardInsights.positiveCount)}
              </p>
            </div>
            <div className="rounded-2xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/55 p-3.5 space-y-0.5">
              <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">সাধারণ কল</p>
              <p className="text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {toBanglaNumber(dashboardInsights.neutralCount)}
              </p>
            </div>
            <div className="rounded-2xl border border-[#E4572E]/30 bg-[#E4572E]/[0.08] p-3.5 space-y-0.5">
              <p className="text-[11px] font-semibold text-[#B53714] dark:text-[#FF9E82]">সতর্কতা / অসন্তুষ্ট</p>
              <p className="text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {toBanglaNumber(dashboardInsights.negativeCount)}
              </p>
            </div>
            <div className="rounded-2xl border border-[#E9A426]/35 bg-[#E9A426]/[0.09] p-3.5 space-y-0.5">
              <p className="text-[11px] font-semibold text-[#8F5F09] dark:text-[#FFE5A8]">ফলো-আপ বাকি</p>
              <p className="text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                {toBanglaNumber(dashboardInsights.followUpCount)}
              </p>
            </div>
          </div>

          {dashboardInsights.topWants.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                ক্রেতারা বেশি যা চেয়েছেন:
              </span>
              {dashboardInsights.topWants.map((w) => (
                <span
                  key={w.label}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/60 px-3 py-1 text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] xona-digits"
                >
                  <span>{w.label}</span>
                  <span className="text-[#0E6B5C] dark:text-[#E9A426] font-bold">
                    {toBanglaNumber(w.count)}
                  </span>
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {/* BOTTOM SPLIT: RECENT CALLS + SETUP CHECKLIST (Setup Checklist leads when zero calls exist) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <section className={`lg:col-span-7 xona-glass p-5 sm:p-6 ${!callsLoading && totalCalls === 0 ? 'order-2 lg:order-2' : ''}`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div>
              <h2 className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                সাম্প্রতিক কল
              </h2>
              <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5 xona-digits">
                সর্বশেষ {toBanglaNumber(Math.min(recentCalls.length || 6, 6))}টি কলের তালিকা
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('call-history', 'history')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline self-start sm:self-auto cursor-pointer"
            >
              <span>সব কল দেখুন</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>

          {callsLoading ? (
            <div className="py-10 flex items-center justify-center gap-2.5 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
              <Loader2 className="h-4 w-4 animate-spin text-[#0E6B5C] dark:text-[#E9A426]" />
              <span>সাম্প্রতিক কল লোড হচ্ছে...</span>
            </div>
          ) : recentCalls.length === 0 ? (
            <div className="mt-4 py-6 text-center space-y-3">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
                <PhoneCall className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div className="space-y-1">
                <p className="font-serif-bn text-base font-bold text-[#06231E] dark:text-[#FAF6F0]">
                  এখনো কোনো কল রেকর্ড হয়নি
                </p>
                <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] max-w-sm mx-auto">
                  কাস্টমার বা টেস্ট কল সম্পন্ন হলে এখানে সর্বশেষ কলের সারাংশ ও সময় দেখা যাবে।
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-1 divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
              {recentCalls.map((call) => {
                const isOutbound =
                  call.direction === 'outbound' ||
                  call.source === 'campaign' ||
                  call.source === 'sip-outbound' ||
                  call.source === 'sip-ai-outbound';
                const callDate = getCallDate(call);
                const firstLine = getSummaryFirstLine(call.summary);

                return (
                  <button
                    key={call.id}
                    type="button"
                    onClick={() => onNavigateTab('call-history', 'history')}
                    className="w-full py-3 -mx-2 px-2 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left hover:bg-[#0E6B5C]/[0.05] dark:hover:bg-[#FAF6F0]/[0.04] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                        {isOutbound ? (
                          <PhoneOutgoing className="h-3.5 w-3.5" strokeWidth={1.8} />
                        ) : (
                          <PhoneIncoming className="h-3.5 w-3.5" strokeWidth={1.8} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {call.customerName?.trim() ||
                            call.customerPhone?.trim() ||
                            'অজানা কলার'}
                        </p>
                        <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] truncate">
                          {firstLine || formatSourceLabel(call.source, call.isTest)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-[#42665E] dark:text-[#B9CFC9] xona-digits shrink-0 pl-11 sm:pl-0">
                      <span>{formatCallDuration(call.durationSeconds)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBanglaDateTimeWithSeparator(callDate)}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 opacity-65 shrink-0" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* COMPACT SETUP CHECKLIST */}
        <section className={`lg:col-span-5 xona-glass p-5 sm:p-6 flex flex-col justify-between ${!callsLoading && totalCalls === 0 ? 'order-1 lg:order-1' : ''}`}>
          <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div>
              <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                ৪ ধাপের প্রস্তুতি ({toBanglaNumber(completedSteps)}/{toBanglaNumber(checklistRows.length)})
              </p>
              <h2 className="mt-0.5 font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                সেটআপ চেকলিস্ট
              </h2>
            </div>
            <span className="text-xs font-bold text-[#2FBF71] xona-digits">
              {toBanglaNumber(Math.round((completedSteps / checklistRows.length) * 100))}%
            </span>
          </div>

          <div className="mt-2 divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
            {checklistRows.map((row) => {
              const Icon = row.icon;
              const staffBlocked = isStaff && (row.target === 'knowledge' || row.target === 'numbers');
              return (
                <button
                  key={row.id}
                  type="button"
                  disabled={staffBlocked}
                  onClick={() => !staffBlocked && onNavigateTab(row.target, row.targetSubtab)}
                  className={`w-full py-2.5 flex items-center justify-between gap-3 text-left -mx-2 px-2 rounded-xl transition-colors ${
                    staffBlocked
                      ? 'opacity-75 cursor-default'
                      : 'group hover:bg-[#0E6B5C]/[0.05] dark:hover:bg-[#FAF6F0]/[0.04] cursor-pointer'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {row.done ? (
                      <CheckCircle2 className="h-4 w-4 text-[#2FBF71] shrink-0" strokeWidth={2.1} />
                    ) : (
                      <Circle className="h-4 w-4 text-[#0E6B5C]/40 dark:text-[#B9CFC9]/45 shrink-0" strokeWidth={1.8} />
                    )}
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-semibold truncate ${
                          row.done
                            ? 'text-[#4C7169] dark:text-[#B9CFC9] line-through'
                            : 'text-[#06231E] dark:text-[#FAF6F0] group-hover:text-[#0E6B5C] dark:group-hover:text-[#E9A426]'
                        }`}
                      >
                        {row.label}
                      </p>
                      <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80 xona-digits">
                        {row.meta}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-[#0E6B5C] dark:text-[#E9A426] shrink-0">
                    <Icon className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                    {!staffBlocked && <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />}
                  </div>
                </button>
              );
            })}
          </div>

          {!isStaff && nextIncompleteStep && (
            <div className="mt-4 pt-3 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
              <button
                type="button"
                onClick={() => onNavigateTab(nextIncompleteStep.target, nextIncompleteStep.targetSubtab)}
                className="xona-btn-primary w-full justify-between px-4 py-2.5 text-xs sm:text-sm cursor-pointer"
              >
                <span>পরবর্তী কাজ: {nextIncompleteStep.label}</span>
                <ArrowUpRight className="h-4 w-4 shrink-0" strokeWidth={2} />
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
