import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Globe,
  Loader2,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Radio,
  Users,
  Wallet,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  formatBanglaDateTimeWithSeparator,
  formatSourceLabel,
  getCallDate,
  getSummaryFirstLine,
  mergeCallTimelines,
} from '../lib/callHistoryUtils';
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

interface TenantDashboardBentoProps {
  tenant: TenantRecord | null;
  onNavigateTab: (tab: TenantTabId, subtab?: string) => void;
  isStaff?: boolean;
  onlineStaffCount?: number;
  totalStaffCount?: number;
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
  pendingCallbackCount: number;
}): string {
  const {
    tenant,
    knowledgeDone,
    channelDone,
    firstCallDone,
    onlineStaffCount,
    totalStaffCount,
    pendingCallbackCount,
  } = params;

  let base = 'আপনার AI কল সেন্টার কল নেওয়ার জন্য প্রস্তুত';
  if (!knowledgeDone) base = 'ব্যবসার জ্ঞান এখনো যোগ করা হয়নি';
  else if (!channelDone) base = 'উইজেট বা কল নাম্বার এখনো চালু হয়নি';
  else if ((tenant?.minutesBalance ?? 0) <= 0) {
    base = 'সেটআপ প্রস্তুত — মিনিট যোগ করলেই AI কল চালু হবে';
  } else if (!firstCallDone) {
    base = 'সব প্রস্তুত — প্রথম টেস্ট কল করে যাচাই করুন';
  }

  const extras: string[] = [];
  if (totalStaffCount > 1 || onlineStaffCount > 0) {
    extras.push(`${toBanglaNumber(onlineStaffCount)} জন স্টাফ অনলাইন`);
  }
  if (pendingCallbackCount > 0) {
    extras.push(`${toBanglaNumber(pendingCallbackCount)}টি কলব্যাক বাকি`);
  }

  return extras.length > 0 ? `${base} · ${extras.join(' · ')}` : base;
}

export function TenantDashboardBento({
  tenant,
  onNavigateTab,
  isStaff = false,
  onlineStaffCount = 0,
  totalStaffCount = 0,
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

  const tenantId = tenant?.tenantId;

  // Read real tenant calls collection (tenants/{tenantId}/calls) — same source as Call History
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
      limit(40),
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

  // Read real knowledge items so checklist tick reflects actual saved knowledge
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

  // Read pending staff invites so inviting staff also ticks accurately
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
  const recentCalls = useMemo(() => mergedCalls.slice(0, 5), [mergedCalls]);

  const { liveTodayCalls, campaignConfirmedToday } = useMemo(() => {
    const todayKey = getLocalDateKey(new Date());
    let todayCount = 0;
    let confirmedCount = 0;
    for (const c of mergedCalls) {
      const dt = getCallDate(c);
      if (dt && getLocalDateKey(dt) === todayKey) {
        todayCount += 1;
        if (c.source === 'campaign' && c.outcome === 'confirmed') {
          confirmedCount += 1;
        }
      }
    }
    return {
      liveTodayCalls: todayCount,
      campaignConfirmedToday: confirmedCount,
    };
  }, [mergedCalls]);

  const businessName = tenant?.businessName || 'আপনার ব্যবসা';
  const minutesBalance = tenant?.minutesBalance ?? 0;
  const todayCalls = Math.max(tenant?.todayCalls ?? 0, liveTodayCalls);
  const totalCalls = Math.max(tenant?.totalCalls ?? 0, mergedCalls.length);

  // Real state derivation for every setup checklist item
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
  const staffDone = totalStaffCount > 1 || pendingInviteCount > 0;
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
      label: 'উইজেট বা নাম্বার চালু করুন',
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
        totalStaffCount > 1
          ? `${toBanglaNumber(totalStaffCount)} জন সদস্য`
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
    pendingCallbackCount,
  });

  // Minute gauge circular ring math (r = 52 -> circumference ≈ 326.73)
  const minuteRadius = 52;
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

  // Setup checklist progress ring math (r = 22 -> circumference ≈ 138.23)
  const checkRadius = 22;
  const checkCircumference = 2 * Math.PI * checkRadius;
  const checkDashOffset = checkCircumference * (1 - completedSteps / checklistRows.length);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* TOP BENTO ROW: Hero Tile (8 cols) + Minute Balance Circular Gauge (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* HERO COMMAND TILE */}
        <section className="lg:col-span-8 relative overflow-hidden xona-glass p-6 sm:p-8 flex flex-col justify-between">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-20 -right-16 h-64 w-64 rounded-full blur-3xl opacity-25 dark:opacity-45"
            style={{
              background:
                'radial-gradient(circle, rgba(233, 164, 38, 0.55) 0%, rgba(14, 107, 92, 0.45) 45%, transparent 72%)',
            }}
          />

          <div className="relative z-10 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-medium text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                {todayFormatted}
              </p>
              <h1 className="mt-2 font-serif-bn text-2xl sm:text-3xl lg:text-[2.15rem] font-bold leading-snug text-[#06231E] dark:text-[#FAF6F0] text-balance">
                আসসালামু আলাইকুম, {businessName}
              </h1>
            </div>

            <div className="shrink-0 hidden sm:block">
              <VoiceOrb size="sm" mode="active" showWaveform={false} />
            </div>
          </div>

          <div className="relative z-10 mt-6 pt-5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="sm:hidden shrink-0 scale-75 origin-left -my-2">
                <VoiceOrb size="sm" mode="active" showWaveform={false} />
              </div>
              <p className="text-sm font-medium text-[#2C4E47] dark:text-[#FAF6F0]/90 xona-digits">
                {statusLine}
              </p>
            </div>
            <span className="text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9] whitespace-nowrap shrink-0 xona-digits">
              প্ল্যান:{' '}
              {!tenant || tenant.plan === 'trial'
                ? `ট্রায়াল (${toBanglaNumber(tenant?.trialMinutesCredited ?? trialMinutes)} মিনিট ফ্রি)`
                : getPlanLabel(tenant.plan)}
            </span>
          </div>
        </section>

        {/* MINUTE BALANCE CIRCULAR GAUGE TILE */}
        <section className="lg:col-span-4 xona-glass xona-card-lift p-6 flex flex-col items-center justify-between text-center">
          <div className="w-full flex items-center justify-between">
            <span className="text-sm font-semibold text-[#2C4E47] dark:text-[#B9CFC9]">
              মিনিট ব্যালান্স
            </span>
            <Wallet className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
          </div>

          <div className="relative my-4 flex items-center justify-center">
            <svg
              viewBox="0 0 128 128"
              className="h-32 w-32 -rotate-90"
              aria-label={`মিনিট বাকি ${toBanglaNumber(minutesBalance)}`}
            >
              <circle
                cx="64"
                cy="64"
                r={minuteRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="10"
                className="text-[#0E6B5C]/14 dark:text-[#FAF6F0]/10"
              />
              {minutesBalance > 0 && (
                <circle
                  cx="64"
                  cy="64"
                  r={minuteRadius}
                  fill="none"
                  stroke="#E9A426"
                  strokeWidth="10"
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
                className="xona-digits text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0]"
              />
              <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                মিনিট বাকি
              </span>
            </div>
          </div>

          {isStaff ? (
            <div className="w-full py-2 px-4 text-xs font-medium text-[#4C7169] dark:text-[#B9CFC9]">
              ব্যবসার অবশিষ্ট মিনিট ব্যালান্স
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onNavigateTab('billing')}
              className="xona-btn-secondary w-full py-2 px-4 text-xs cursor-pointer"
            >
              <span>বিলিং ও প্যাক দেখুন</span>
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          )}
        </section>
      </div>

      {/* MIDDLE BENTO ROW: Today Calls (4 cols) + Setup Checklist (5 cols) + Quick Actions (3 cols) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-5 items-stretch">
        {/* TODAY TILE */}
        <section className="lg:col-span-4 xona-glass p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-[#2C4E47] dark:text-[#B9CFC9]">
              আজকের কল
            </span>
            <Radio className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" strokeWidth={1.8} />
          </div>

          <div className="mt-5 flex items-end justify-between gap-4">
            <div>
              <CountUpNumber
                value={todayCalls}
                className="xona-digits text-5xl font-bold text-[#06231E] dark:text-[#FAF6F0]"
              />
              <p className="mt-1.5 text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                মোট কল: {toBanglaNumber(totalCalls)}
              </p>
            </div>

            {/* Subtle waveform motif */}
            <div aria-hidden="true" className="flex items-end gap-1 h-12 pb-1">
              {[12, 22, 16, 30, 18, 26, 14, 20, 10].map((h, i) => (
                <span
                  key={i}
                  className={`w-1 rounded-full ${
                    todayCalls > 0
                      ? 'bg-gradient-to-t from-[#0E6B5C] to-[#E9A426]'
                      : 'bg-[#0E6B5C]/22 dark:bg-[#FAF6F0]/16'
                  }`}
                  style={{ height: `${todayCalls > 0 ? h : Math.max(6, Math.round(h * 0.45))}px` }}
                />
              ))}
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10 text-xs text-[#4C7169] dark:text-[#B9CFC9] space-y-1">
            <p className="xona-digits">
              {todayCalls === 0
                ? 'আজ এখনো কোনো কল আসেনি'
                : `আজ মোট ${toBanglaNumber(todayCalls)}টি কল সম্পন্ন হয়েছে`}
            </p>
            <p className="text-[#0E6B5C] dark:text-[#E9A426] font-semibold xona-digits">
              আজ অর্ডার কনফার্ম (ক্যাম্পেইন): {toBanglaNumber(campaignConfirmedToday)}টি
            </p>
          </div>
        </section>

        {/* SETUP CHECKLIST TILE WITH REAL STATE TICKS & DEEP LINKS */}
        <section className="lg:col-span-5 xona-glass p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
            <div>
              <p className="text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] xona-digits">
                ৪ ধাপের প্রস্তুতি
              </p>
              <h2 className="mt-0.5 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                সেটআপ চেকলিস্ট
              </h2>
            </div>

            {/* Progress Ring */}
            <div className="relative h-14 w-14 flex items-center justify-center shrink-0">
              <svg viewBox="0 0 56 56" className="h-14 w-14 -rotate-90" aria-hidden="true">
                <circle
                  cx="28"
                  cy="28"
                  r={checkRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="5"
                  className="text-[#0E6B5C]/15 dark:text-[#FAF6F0]/12"
                />
                {completedSteps > 0 && (
                  <circle
                    cx="28"
                    cy="28"
                    r={checkRadius}
                    fill="none"
                    stroke="#2FBF71"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray={checkCircumference}
                    strokeDashoffset={checkDashOffset}
                  />
                )}
              </svg>
              <span className="absolute text-xs font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                {toBanglaNumber(completedSteps)}/{toBanglaNumber(checklistRows.length)}
              </span>
            </div>
          </div>

          <div className="mt-2 divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
            {checklistRows.map((row) => {
              const Icon = row.icon;
              const staffBlocked = isStaff && (row.target === 'knowledge' || row.target === 'numbers');
              if (staffBlocked) {
                return (
                  <div
                    key={row.id}
                    className="w-full py-3 flex items-center justify-between gap-3 text-left -mx-2 px-2 rounded-xl"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {row.done ? (
                        <CheckCircle2
                          className="h-5 w-5 text-[#2FBF71] shrink-0"
                          strokeWidth={2}
                        />
                      ) : (
                        <Circle
                          className="h-5 w-5 text-[#0E6B5C]/40 dark:text-[#B9CFC9]/45 shrink-0"
                          strokeWidth={1.8}
                        />
                      )}
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-semibold truncate ${
                            row.done
                              ? 'text-[#4C7169] dark:text-[#B9CFC9] line-through'
                              : 'text-[#06231E] dark:text-[#FAF6F0]'
                          }`}
                        >
                          {row.label}
                        </p>
                        <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]/80 xona-digits">
                          {row.meta}
                        </p>
                      </div>
                    </div>
                    <Icon className="h-4 w-4 text-[#0E6B5C]/65 dark:text-[#E9A426]/65 shrink-0" strokeWidth={1.8} />
                  </div>
                );
              }
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => onNavigateTab(row.target, row.targetSubtab)}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left group hover:bg-[#0E6B5C]/[0.05] dark:hover:bg-[#FAF6F0]/[0.04] -mx-2 px-2 rounded-xl transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {row.done ? (
                      <CheckCircle2
                        className="h-5 w-5 text-[#2FBF71] shrink-0"
                        strokeWidth={2}
                      />
                    ) : (
                      <Circle
                        className="h-5 w-5 text-[#0E6B5C]/40 dark:text-[#B9CFC9]/45 shrink-0"
                        strokeWidth={1.8}
                      />
                    )}
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-semibold truncate transition-colors ${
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
                  <div className="flex items-center gap-1.5 text-[#0E6B5C] dark:text-[#E9A426] shrink-0">
                    <Icon className="h-4 w-4 opacity-70" strokeWidth={1.8} />
                    <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" strokeWidth={2} />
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

        {/* QUICK ACTIONS TILE — 3 VISUALLY DISTINCT CONTROLS */}
        <section className="md:col-span-2 lg:col-span-3 xona-glass p-6 flex flex-col justify-between gap-3">
          <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
            দ্রুত অ্যাকশন
          </h2>

          <div className="space-y-2.5 flex-1 flex flex-col justify-center">
            <button
              type="button"
              onClick={() => onNavigateTab('live-calls', 'live')}
              className="xona-btn-primary w-full justify-between px-4 py-3 text-sm cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <PhoneCall className="h-4 w-4 shrink-0" strokeWidth={2} />
                <span>টেস্ট কল করুন</span>
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0" strokeWidth={2} />
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab(isStaff ? 'call-history' : 'knowledge')}
              className="w-full flex items-center justify-between gap-2 rounded-2xl bg-[#0E6B5C] text-[#FAF6F0] px-4 py-3 text-sm font-semibold shadow-[0_8px_20px_-8px_rgba(14,107,92,0.75)] transition-transform duration-150 hover:-translate-y-0.5 hover:brightness-110 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <BookOpen className="h-4 w-4 shrink-0 text-[#E9A426]" strokeWidth={1.9} />
                <span>{isStaff ? 'কল হিস্ট্রি দেখুন' : 'জ্ঞান যোগ করুন'}</span>
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0 opacity-80" strokeWidth={2} />
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('staff')}
              className="w-full flex items-center justify-between gap-2 rounded-2xl border border-[#0E6B5C]/25 dark:border-[#FAF6F0]/18 bg-transparent px-4 py-3 text-sm font-semibold text-[#06231E] dark:text-[#FAF6F0] transition-colors hover:border-[#E9A426] hover:text-[#0E6B5C] dark:hover:text-[#E9A426] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <Users className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                <span>{isStaff ? 'স্টাফ বোর্ড দেখুন' : 'স্টাফ যোগ করুন'}</span>
              </span>
              <ArrowUpRight className="h-4 w-4 shrink-0 opacity-70" strokeWidth={2} />
            </button>
          </div>
        </section>
      </div>

      {/* WIDE RECENT CALLS TILE (reads real tenants/{tenantId}/calls + incomingCalls, zero skeleton duplication) */}
      <section className="xona-glass p-6 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-5 border-b border-[#0E6B5C]/10 dark:border-[#FAF6F0]/10">
          <div>
            <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              সাম্প্রতিক কল
            </h2>
            <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] mt-0.5 xona-digits">
              সর্বশেষ {toBanglaNumber(Math.min(recentCalls.length || 5, 5))}টি কলের তালিকা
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
          <div className="mt-5 py-7 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
              <PhoneCall className="h-5 w-5" strokeWidth={1.8} />
            </div>
            <div className="space-y-1">
              <p className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0]">
                এখনো কোনো কল রেকর্ড হয়নি
              </p>
              <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] max-w-md mx-auto">
                লাইভ টেস্ট কল করে আপনার AI রিসেপশনিস্টের উত্তর ও সারাংশ এখনই যাচাই করুন।
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => onNavigateTab('live-calls', 'live')}
                className="xona-btn-primary px-5 py-2.5 text-xs sm:text-sm cursor-pointer"
              >
                <PhoneCall className="h-4 w-4" strokeWidth={2} />
                <span>প্রথম টেস্ট কল করুন</span>
              </button>
              {!isStaff && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('numbers')}
                  className="xona-btn-secondary px-4 py-2.5 text-xs sm:text-sm cursor-pointer"
                >
                  <span>উইজেট ও নাম্বার সেটআপ</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="mt-2 divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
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
                  className="w-full py-3.5 -mx-2 px-2 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-left hover:bg-[#0E6B5C]/[0.05] dark:hover:bg-[#FAF6F0]/[0.04] transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0E6B5C]/12 text-[#0E6B5C] dark:bg-[#0E6B5C]/35 dark:text-[#E9A426]">
                      {isOutbound ? (
                        <PhoneOutgoing className="h-4 w-4" strokeWidth={1.8} />
                      ) : (
                        <PhoneIncoming className="h-4 w-4" strokeWidth={1.8} />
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
                  <div className="flex items-center gap-2.5 text-xs text-[#42665E] dark:text-[#B9CFC9] xona-digits shrink-0 pl-12 sm:pl-0">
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
    </div>
  );
}
