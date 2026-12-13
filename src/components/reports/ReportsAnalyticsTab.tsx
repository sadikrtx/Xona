import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  HelpCircle,
  Loader2,
  PhoneCall,
  Printer,
  RefreshCw,
  RotateCcw,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  buildAnalyticsReport,
  downloadAnalyticsReportCsv,
  formatLocalDateInput,
  resolveDateRangeWindow,
  type ReportChannelFilter,
  type ReportDatePreset,
} from '../../lib/analyticsUtils';
import { formatDurationDigits } from '../../lib/callHistoryUtils';
import { db } from '../../lib/firebase';
import { TeachAnswerModal } from '../history/TeachAnswerModal';
import type {
  BillingOrderRecord,
  CallbackTicketRecord,
  IncomingCallRecord,
  StaffMemberRecord,
  TenantCallRecord,
  TenantRecord,
  TenantTabId,
} from '../../types/xona';

interface ReportsAnalyticsTabProps {
  tenant: TenantRecord;
  staffList: StaffMemberRecord[];
  onNavigateTab: (tab: TenantTabId) => void;
}

const DATE_PRESETS: { id: ReportDatePreset; label: string }[] = [
  { id: 'today', label: 'আজ' },
  { id: '7d', label: '৭ দিন' },
  { id: '30d', label: '৩০ দিন' },
  { id: 'custom', label: 'কাস্টম' },
];

const CHANNEL_FILTERS: { id: ReportChannelFilter; label: string }[] = [
  { id: 'all', label: 'সব চ্যানেল' },
  { id: 'widget', label: 'উইজেট' },
  { id: '096', label: '096' },
  { id: 'sim', label: 'SIM' },
  { id: 'campaign', label: 'ক্যাম্পেইন' },
];

function formatBdt(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return '—';
  const rounded = Math.round(amount * 100) / 100;
  return `৳${rounded.toLocaleString('en-US', {
    minimumFractionDigits: rounded % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function ReportsAnalyticsTab({
  tenant,
  staffList,
  onNavigateTab,
}: ReportsAnalyticsTabProps) {
  const [preset, setPreset] = useState<ReportDatePreset>('7d');
  const [customStart, setCustomStart] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return formatLocalDateInput(d);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => formatLocalDateInput(new Date()));
  const [channel, setChannel] = useState<ReportChannelFilter>('all');

  const [callPageLimit, setCallPageLimit] = useState(250);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [workerCalls, setWorkerCalls] = useState<TenantCallRecord[]>([]);
  const [incomingCalls, setIncomingCalls] = useState<IncomingCallRecord[]>([]);
  const [callbacks, setCallbacks] = useState<CallbackTicketRecord[]>([]);
  const [billingOrders, setBillingOrders] = useState<BillingOrderRecord[]>([]);
  const [hasMoreCalls, setHasMoreCalls] = useState(false);

  const [teachQuestion, setTeachQuestion] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const [hoveredDayKey, setHoveredDayKey] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const isInitial = callPageLimit === 250 && workerCalls.length === 0;
    if (isInitial) setLoading(true);
    else setLoadingMore(true);
    setErrorMsg(null);

    const loadAll = async () => {
      try {
        const [callsSnap, incomingSnap, ticketSnap, legacyCbSnap, ordersSnap] =
          await Promise.all([
            getDocs(
              query(
                collection(db, 'tenants', tenant.tenantId, 'calls'),
                orderBy('startedAt', 'desc'),
                limit(callPageLimit),
              ),
            ),
            getDocs(
              query(
                collection(db, 'tenants', tenant.tenantId, 'incomingCalls'),
                orderBy('createdAt', 'desc'),
                limit(200),
              ),
            ),
            getDocs(
              query(
                collection(db, 'tenants', tenant.tenantId, 'callbackTickets'),
                orderBy('createdAt', 'desc'),
                limit(150),
              ),
            ).catch(() => null),
            getDocs(
              query(
                collection(db, 'tenants', tenant.tenantId, 'callbacks'),
                orderBy('createdAt', 'desc'),
                limit(150),
              ),
            ).catch(() => null),
            getDocs(
              query(
                collection(db, 'tenants', tenant.tenantId, 'billingOrders'),
                orderBy('createdAt', 'desc'),
                limit(100),
              ),
            ).catch(() => null),
          ]);

        if (!active) return;

        const nextWorkerCalls: TenantCallRecord[] = callsSnap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            tenantId: (data.tenantId as string) || tenant.tenantId,
            source: (data.source as string) || 'widget',
            direction: (data.direction as string) || 'inbound',
            status: (data.status as string) || 'completed',
            startedAt: (data.startedAt as TenantCallRecord['startedAt']) ?? null,
            endedAt: (data.endedAt as TenantCallRecord['endedAt']) ?? null,
            durationSeconds: Number(data.durationSeconds) || 0,
            minutesUsed: Number(data.minutesUsed) || 0,
            transcript: (data.transcript as string) || '',
            summary: (data.summary as string) || '',
            unanswered: Array.isArray(data.unanswered) ? (data.unanswered as string[]) : [],
            customerName: (data.customerName as string | null) ?? null,
            customerPhone: (data.customerPhone as string | null) ?? null,
            recordingUrl: (data.recordingUrl as string | null) ?? null,
            answeredByName: (data.answeredByName as string | null) ?? null,
            handoffStaffName: (data.handoffStaffName as string | null) ?? null,
            callbackTicketId: (data.callbackTicketId as string | null) ?? null,
            callbackCreated: Boolean(data.callbackCreated),
            staffName: (data.staffName as string | null) ?? null,
            staffExtension: typeof data.staffExtension === 'number' ? data.staffExtension : null,
            staffUid: (data.staffUid as string | null) ?? null,
            callPurpose: (data.callPurpose as string | null) ?? null,
            isTest: Boolean(data.isTest),
            incomingCallId: (data.incomingCallId as string | null) ?? null,
            campaignId: (data.campaignId as string | null) ?? null,
            campaignName: (data.campaignName as string | null) ?? null,
            orderId: (data.orderId as string | null) ?? null,
            outcome: (data.outcome as string | null) ?? null,
          };
        });

        const nextIncomingCalls: IncomingCallRecord[] = incomingSnap.docs.map((d) => {
          const data = d.data() as Omit<IncomingCallRecord, 'id' | 'tenantId'>;
          return {
            id: d.id,
            tenantId: tenant.tenantId,
            ...data,
            declinedBy: Array.isArray(data.declinedBy) ? data.declinedBy : [],
          };
        });

        const mergedCallbacks: CallbackTicketRecord[] = [];
        if (ticketSnap) {
          for (const d of ticketSnap.docs) {
            const data = d.data() as Omit<CallbackTicketRecord, 'id' | 'tenantId'>;
            mergedCallbacks.push({
              id: d.id,
              tenantId: tenant.tenantId,
              ...data,
              sourceCollection: 'callbackTickets',
            });
          }
        }
        if (legacyCbSnap) {
          for (const d of legacyCbSnap.docs) {
            const data = d.data() as Omit<CallbackTicketRecord, 'id' | 'tenantId'>;
            mergedCallbacks.push({
              id: `cb_${d.id}`,
              tenantId: tenant.tenantId,
              ...data,
              sourceCollection: 'callbacks',
            });
          }
        }

        const nextOrders: BillingOrderRecord[] = ordersSnap
          ? ordersSnap.docs.map((d) => {
              const data = d.data() as Omit<BillingOrderRecord, 'id'>;
              return { id: d.id, ...data };
            })
          : [];

        setWorkerCalls(nextWorkerCalls);
        setHasMoreCalls(callsSnap.docs.length >= callPageLimit);
        setIncomingCalls(nextIncomingCalls);
        setCallbacks(mergedCallbacks);
        setBillingOrders(nextOrders);
      } catch {
        if (active) {
          setErrorMsg('রিপোর্টের তথ্য লোড করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।');
        }
      } finally {
        if (active) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    };

    void loadAll();
    return () => {
      active = false;
    };
  }, [tenant.tenantId, callPageLimit, refreshNonce]);

  const dateWindow = useMemo(
    () => resolveDateRangeWindow(preset, customStart, customEnd),
    [preset, customStart, customEnd],
  );

  const report = useMemo(
    () =>
      buildAnalyticsReport({
        workerCalls,
        incomingCalls,
        callbacks,
        billingOrders,
        staffList,
        minutesBalance: tenant.minutesBalance,
        window: dateWindow,
        channel,
      }),
    [workerCalls, incomingCalls, callbacks, billingOrders, staffList, tenant.minutesBalance, dateWindow, channel],
  );

  const maxHourlyCount = useMemo(
    () => Math.max(1, ...report.callsByHour.map((b) => b.count)),
    [report.callsByHour],
  );

  const maxDailyCount = useMemo(
    () => Math.max(1, ...report.callsByDay.map((b) => b.count)),
    [report.callsByDay],
  );

  const isRangeEmpty =
    !loading &&
    report.totalCalls === 0 &&
    report.totalCallbacksInRange === 0 &&
    report.money.minutesBoughtInRange === 0;

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 4000);
  };

  const handlePrint = () => {
    window.print();
  };

  const handleExportCsv = () => {
    downloadAnalyticsReportCsv(report, tenant.businessName || 'Xona');
    showToast('ফিল্টার করা রিপোর্ট CSV ডাউনলোড হয়েছে।');
  };

  const handleResetFilters = () => {
    setPreset('30d');
    setChannel('all');
  };

  const activeHourBucket =
    hoveredHour !== null ? report.callsByHour[hoveredHour] : report.peakHour;
  const activeDayBucket =
    hoveredDayKey !== null
      ? report.callsByDay.find((d) => d.dateKey === hoveredDayKey) ?? null
      : null;

  const boughtVsUsedTotal = Math.max(
    1,
    report.money.minutesBoughtTotal,
    report.money.minutesUsedInRange,
  );
  const usedRatioPct = Math.min(
    100,
    Math.round((report.money.minutesUsedInRange / boughtVsUsedTotal) * 100),
  );

  return (
    <div className="xona-print-report space-y-6 sm:space-y-7">
      {/* Toast Feedback */}
      {toastMsg && (
        <div
          role="status"
          className="no-print rounded-2xl border border-[#2FBF71]/40 bg-[#2FBF71]/12 px-4 py-3 text-xs sm:text-sm font-semibold text-[#157543] dark:text-[#7CEAD0] flex items-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2.2} />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* Editorial Header + Export Bar */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12">
        <div className="space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#0E6B5C] dark:text-[#E9A426]">
            বাস্তব কল ও বিলিং ডেটা বিশ্লেষণ
          </p>
          <h1 className="font-serif-bn text-2xl sm:text-3xl font-bold text-[#06231E] dark:text-[#FAF6F0] tracking-tight">
            {tenant.businessName} — রিপোর্ট
          </h1>
          <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
            সময়কাল: {report.window.startDateStr} থেকে {report.window.endDateStr} · চ্যানেল:{' '}
            {CHANNEL_FILTERS.find((c) => c.id === channel)?.label}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRefreshNonce((n) => n + 1)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 px-3.5 py-2 text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={2} />
            <span>রিফ্রেশ</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 px-3.5 py-2 text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" strokeWidth={2} />
            <span>প্রিন্ট সামারি</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={loading}
            className="xona-btn-primary px-4 py-2 text-xs cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={2.2} />
            <span>CSV ডাউনলোড</span>
          </button>
        </div>
      </header>

      {/* Filter Control Strip */}
      <section className="no-print flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
        {/* Date Range Picker */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.04] dark:bg-[#0A2E27]/80 p-1">
            {DATE_PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPreset(item.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer ${
                    active
                      ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E] shadow-sm'
                      : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-white/70 dark:bg-[#0A2E27] px-2.5 py-1.5 text-xs">
                <Calendar className="h-3.5 w-3.5 text-[#0E6B5C] dark:text-[#E9A426]" />
                <input
                  type="date"
                  value={customStart}
                  max={customEnd}
                  onChange={(e) => setCustomStart(e.target.value)}
                  aria-label="শুরুর তারিখ"
                  className="bg-transparent text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] focus:outline-none tabular-nums"
                />
              </label>
              <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">থেকে</span>
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/20 dark:border-[#FAF6F0]/16 bg-white/70 dark:bg-[#0A2E27] px-2.5 py-1.5 text-xs">
                <input
                  type="date"
                  value={customEnd}
                  min={customStart}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  aria-label="শেষ তারিখ"
                  className="bg-transparent text-xs font-semibold text-[#06231E] dark:text-[#FAF6F0] focus:outline-none tabular-nums"
                />
              </label>
            </div>
          )}
        </div>

        {/* Channel Filter */}
        <div className="flex flex-wrap items-center gap-1.5">
          {CHANNEL_FILTERS.map((ch) => {
            const active = channel === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setChannel(ch.id)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                  active
                    ? 'border-[#E9A426] bg-[#E9A426]/16 text-[#06231E] dark:text-[#FAF6F0]'
                    : 'border-[#0E6B5C]/18 dark:border-[#FAF6F0]/12 text-[#355952] dark:text-[#B9CFC9] hover:border-[#0E6B5C]/45'
                }`}
              >
                {ch.label}
              </button>
            );
          })}
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-2xl border border-[#E4572E]/40 bg-[#E4572E]/10 px-4 py-3 text-sm text-[#B53714] dark:text-[#FF9E82]">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-sm text-[#4C7169] dark:text-[#B9CFC9]">
          <Loader2 className="h-6 w-6 animate-spin text-[#E9A426]" strokeWidth={2} />
          <span>বাস্তব কল ও বিলিং ডেটা হিসাব করা হচ্ছে...</span>
        </div>
      ) : isRangeEmpty ? (
        /* Honest Clean Empty State (zero skeleton ghosts, zero fake charts) */
        <section className="xona-glass px-6 py-12 sm:py-16 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0E6B5C]/12 dark:bg-[#0E6B5C]/35 text-[#0E6B5C] dark:text-[#E9A426]">
            <BarChart3 className="h-6 w-6" strokeWidth={1.8} />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
              এই সময়কালে কোনো কল রেকর্ড নেই
            </h2>
            <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed">
              নির্বাচিত সময়কাল ({report.window.startDateStr} থেকে {report.window.endDateStr}) এবং চ্যানেলে এখনো কোনো কল বা বিলিং ডেটা পাওয়া যায়নি।
            </p>
          </div>
          <div className="no-print flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {(preset !== '30d' || channel !== 'all') && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="xona-btn-secondary px-4 py-2 text-xs cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                <span>গত ৩০ দিন ও সব চ্যানেল দেখুন</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateTab('live-calls')}
              className="xona-btn-primary px-4 py-2 text-xs cursor-pointer"
            >
              <PhoneCall className="h-3.5 w-3.5" strokeWidth={2} />
              <span>লাইভ কল ট্যাবে যান</span>
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* EDITORIAL KPI BAND — Unboxed Hairline-Divided Metric Ribbon */}
          <section className="xona-glass overflow-hidden">
            {/* Primary 4 KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[#0E6B5C]/12 dark:divide-[#FAF6F0]/10">
              <div className="p-4 sm:p-5">
                <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                  মোট কল
                </p>
                <p className="mt-1.5 font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                  {report.totalCalls}
                </p>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  মোট {formatDurationDigits(report.totalDurationSeconds)} মিনিট/সেকেন্ড
                </p>
              </div>

              <div className="p-4 sm:p-5">
                <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                  AI উত্তর দিয়েছে
                </p>
                <p className="mt-1.5 font-serif-bn text-3xl sm:text-4xl font-bold text-[#0E6B5C] dark:text-[#6EE7C8] tabular-nums">
                  {report.answeredByAiPct}%
                </p>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  {report.answeredByAiCount}টি কল AI সম্পন্ন করেছে
                </p>
              </div>

              <div className="p-4 sm:p-5">
                <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                  স্টাফ ট্রান্সফার / হ্যান্ডেল
                </p>
                <p className="mt-1.5 font-serif-bn text-3xl sm:text-4xl font-bold text-[#9A650B] dark:text-[#E9A426] tabular-nums">
                  {report.transferredToStaffPct}%
                </p>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  {report.transferredToStaffCount}টি কল স্টাফ ধরেছেন
                </p>
              </div>

              <div className="p-4 sm:p-5">
                <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                  মিসড কল
                </p>
                <p
                  className={`mt-1.5 font-serif-bn text-3xl sm:text-4xl font-bold tabular-nums ${
                    report.missedCount > 0
                      ? 'text-[#E4572E]'
                      : 'text-[#06231E] dark:text-[#FAF6F0]'
                  }`}
                >
                  {report.missedPct}%
                </p>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  {report.missedCount}টি কল মিসড / উত্তর মেলেনি
                </p>
              </div>
            </div>

            {/* Secondary 5 Efficiency KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/45 divide-y sm:divide-y-0 divide-x divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
              <div className="px-4 py-3.5">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">গড় সময়কাল</p>
                <p className="mt-0.5 text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                  {formatDurationDigits(report.avgDurationSeconds)}
                </p>
              </div>

              <div className="px-4 py-3.5">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">ব্যবহৃত মিনিট</p>
                <p className="mt-0.5 text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                  {report.minutesUsed} min
                </p>
              </div>

              <div className="px-4 py-3.5">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">প্রতি কলের খরচ</p>
                <p className="mt-0.5 text-lg font-bold text-[#9A650B] dark:text-[#E9A426] tabular-nums">
                  {formatBdt(report.money.costPerCallBdt)}
                </p>
              </div>

              <div className="px-4 py-3.5">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                  অর্ডার কনফার্ম হার
                </p>
                <p className="mt-0.5 text-lg font-bold text-[#1A7D48] dark:text-[#6EE7A8] tabular-nums">
                  {report.orderConfirmationRatePct !== null
                    ? `${report.orderConfirmationRatePct}%`
                    : '—'}
                </p>
                <p className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  {report.campaignTotalCalls > 0
                    ? `${report.campaignConfirmedCount}/${report.campaignTotalCalls} ক্যাম্পেইন কল`
                    : 'ক্যাম্পেইন কল নেই'}
                </p>
              </div>

              <div className="px-4 py-3.5 col-span-2 sm:col-span-1">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">কলব্যাক সম্পন্ন</p>
                <p className="mt-0.5 text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                  {report.callbackCompletionPct !== null
                    ? `${report.callbackCompletionPct}%`
                    : '—'}
                </p>
                <p className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  {report.totalCallbacksInRange > 0
                    ? `${report.completedCallbacksInRange}/${report.totalCallbacksInRange}টি সম্পন্ন`
                    : 'কলব্যাক টিকেট নেই'}
                </p>
              </div>
            </div>
          </section>

          {/* CHARTS STUDIO — 2-Column Editorial Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Daily Call Trend */}
            <section className="lg:col-span-7 xona-glass p-5 sm:p-6 flex flex-col justify-between gap-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
                    <TrendingUp className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
                    <span>দৈনিক কল ট্রেন্ড</span>
                  </h2>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5">
                    {activeDayBucket
                      ? `${activeDayBucket.dateKey}: মোট ${activeDayBucket.count} কল (AI ${activeDayBucket.aiCount}, স্টাফ ${activeDayBucket.staffCount}, মিসড ${activeDayBucket.missedCount})`
                      : `নির্বাচিত ${report.window.daysCount} দিনের প্রকৃত কল প্রবাহ`}
                  </p>
                </div>

                <div className="flex items-center gap-3 text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#0E6B5C]" /> AI
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#E9A426]" /> স্টাফ
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#E4572E]" /> মিসড
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto pb-1">
                <div
                  className="flex items-end gap-1.5 sm:gap-2 h-44 min-w-[280px] pt-4"
                  role="img"
                  aria-label="দৈনিক কল ট্রেন্ড চার্ট"
                >
                  {report.callsByDay.slice(-31).map((day) => {
                    const totalH = day.count > 0 ? Math.max(8, Math.round((day.count / maxDailyCount) * 100)) : 2;
                    const aiPct = day.count > 0 ? (day.aiCount / day.count) * 100 : 0;
                    const staffPct = day.count > 0 ? (day.staffCount / day.count) * 100 : 0;
                    const missedPct = day.count > 0 ? (day.missedCount / day.count) * 100 : 0;
                    const isHovered = hoveredDayKey === day.dateKey;

                    return (
                      <div
                        key={day.dateKey}
                        onMouseEnter={() => setHoveredDayKey(day.dateKey)}
                        onMouseLeave={() => setHoveredDayKey(null)}
                        className="flex-1 min-w-[14px] h-full flex flex-col items-center justify-end gap-1.5 group cursor-pointer"
                      >
                        <span className="text-[10px] font-bold tabular-nums text-[#4C7169] dark:text-[#B9CFC9] opacity-80">
                          {day.count > 0 ? day.count : ''}
                        </span>
                        <div
                          style={{ height: `${totalH}%` }}
                          className={`w-full max-w-[26px] rounded-t-md overflow-hidden flex flex-col justify-end transition-all ${
                            day.count === 0
                              ? 'bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10'
                              : isHovered
                                ? 'ring-2 ring-[#E9A426]'
                                : ''
                          }`}
                        >
                          {day.missedCount > 0 && (
                            <div
                              style={{ height: `${missedPct}%` }}
                              className="w-full bg-[#E4572E]"
                            />
                          )}
                          {day.staffCount > 0 && (
                            <div
                              style={{ height: `${staffPct}%` }}
                              className="w-full bg-[#E9A426]"
                            />
                          )}
                          {day.aiCount > 0 && (
                            <div
                              style={{ height: `${aiPct}%` }}
                              className="w-full bg-[#0E6B5C] dark:bg-[#199983]"
                            />
                          )}
                        </div>
                        <span className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums whitespace-nowrap">
                          {report.callsByDay.length <= 10 ||
                          day.dateKey.endsWith('01') ||
                          day.dateKey.endsWith('05') ||
                          day.dateKey.endsWith('10') ||
                          day.dateKey.endsWith('15') ||
                          day.dateKey.endsWith('20') ||
                          day.dateKey.endsWith('25') ||
                          isHovered
                            ? day.shortLabel
                            : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Peak Hours (24h Bar Chart) */}
            <section className="lg:col-span-5 xona-glass p-5 sm:p-6 flex flex-col justify-between gap-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
                    <Flame className="h-4 w-4 text-[#E9A426]" />
                    <span>ঘণ্টা অনুযায়ী কল (Peak Hours)</span>
                  </h2>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5 tabular-nums">
                    {activeHourBucket && activeHourBucket.count > 0
                      ? `${activeHourBucket.label} সময়ে ${activeHourBucket.count}টি কল${
                          report.peakHour && activeHourBucket.hour === report.peakHour.hour
                            ? ' (সর্বোচ্চ)'
                            : ''
                        }`
                      : 'কোনো ঘণ্টার ডেটা নেই'}
                  </p>
                </div>
                {report.peakHour && (
                  <span className="rounded-lg bg-[#E9A426]/16 text-[#9A650B] dark:text-[#E9A426] px-2.5 py-1 text-[11px] font-bold tabular-nums shrink-0">
                    পিক: {report.peakHour.label}
                  </span>
                )}
              </div>

              <div
                className="grid grid-cols-12 sm:grid-cols-[repeat(24,minmax(0,1fr))] items-end gap-1 h-40 pt-3"
                role="img"
                aria-label="২৪ ঘণ্টার কল চার্ট"
              >
                {report.callsByHour.map((bucket) => {
                  const pct =
                    bucket.count > 0
                      ? Math.max(10, Math.round((bucket.count / maxHourlyCount) * 100))
                      : 4;
                  const isPeak = report.peakHour?.hour === bucket.hour && bucket.count > 0;
                  return (
                    <div
                      key={bucket.hour}
                      onMouseEnter={() => setHoveredHour(bucket.hour)}
                      onMouseLeave={() => setHoveredHour(null)}
                      className="h-full flex flex-col items-center justify-end gap-1 cursor-pointer"
                      title={`${bucket.label} — ${bucket.count} কল`}
                    >
                      <div
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t transition-all ${
                          bucket.count === 0
                            ? 'bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10'
                            : isPeak
                              ? 'bg-[#E9A426]'
                              : 'bg-[#0E6B5C]/75 dark:bg-[#199983]/80 hover:bg-[#E9A426]'
                        }`}
                      />
                      <span className="text-[9px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                        {bucket.hour % 4 === 0 ? String(bucket.hour).padStart(2, '0') : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* OUTCOME BREAKDOWN + MONEY & FORECAST VAULT */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Outcome Breakdown */}
            <section className="lg:col-span-6 xona-glass p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
                  <span>কলের ফলাফল বিশ্লেষণ</span>
                </h2>
                <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  মোট {report.totalCalls} কল
                </span>
              </div>

              {/* Stacked Proportional Bar */}
              <div className="h-3.5 w-full rounded-full overflow-hidden bg-[#0E6B5C]/10 dark:bg-[#06231E]/80 flex">
                {report.outcomes
                  .filter((o) => o.count > 0)
                  .map((o) => (
                    <div
                      key={o.key}
                      style={{ width: `${o.pct}%`, backgroundColor: o.color }}
                      title={`${o.label}: ${o.count} (${o.pct}%)`}
                      className="h-full transition-all"
                    />
                  ))}
              </div>

              <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                {report.outcomes.map((o) => (
                  <div
                    key={o.key}
                    className="py-2.5 flex items-center justify-between gap-3 text-sm"
                  >
                    <span className="inline-flex items-center gap-2.5 font-medium text-[#06231E] dark:text-[#FAF6F0]">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: o.color }}
                      />
                      <span>{o.label}</span>
                    </span>
                    <div className="flex items-center gap-3 tabular-nums">
                      <span className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {o.count}
                      </span>
                      <span className="w-12 text-right text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                        {o.pct}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Money & Forecast Vault */}
            <section className="lg:col-span-6 xona-glass-elevated p-5 sm:p-6 flex flex-col justify-between gap-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#9A650B] dark:text-[#E9A426]">
                    খরচ ও ব্যালান্স পূর্বাভাস
                  </p>
                  <h2 className="mt-0.5 font-serif-bn text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                    মিনিট ও টাকার হিসাব
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigateTab('billing')}
                  className="no-print inline-flex items-center gap-1 rounded-xl border border-[#E9A426]/50 bg-[#E9A426]/14 px-3 py-1.5 text-xs font-bold text-[#8A5906] dark:text-[#E9A426] hover:bg-[#E9A426]/25 transition-colors cursor-pointer"
                >
                  <Wallet className="h-3.5 w-3.5" />
                  <span>বিলিং</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Low-balance Runway Headline */}
              <div className="rounded-2xl border border-[#0E6B5C]/18 dark:border-[#FAF6F0]/14 bg-[#0E6B5C]/[0.05] dark:bg-[#06231E]/65 px-4 py-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                      বর্তমান ব্যালান্স: <strong className="text-[#06231E] dark:text-[#FAF6F0] tabular-nums">{report.money.currentBalanceMinutes} মিনিট</strong>
                    </p>
                    <p className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0]">
                      {report.money.forecastDaysRemaining === 0
                        ? 'মিনিট শেষ — এখনই রিচার্জ প্রয়োজন'
                        : report.money.forecastDaysRemaining !== null
                          ? `এই গতিতে ${report.money.forecastDaysRemaining} দিন চলবে`
                          : 'এই সময়কালে মিনিট খরচ হয়নি'}
                    </p>
                  </div>
                  <Clock className="h-7 w-7 text-[#E9A426] shrink-0 opacity-85" strokeWidth={1.7} />
                </div>
                <p className="mt-1.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  দৈনিক গড় ব্যবহার: {report.money.dailyBurnMinutes} মিনিট/দিন (নির্বাচিত {report.window.daysCount} দিনের হিসাবে)
                </p>
              </div>

              {/* Bought vs Used Meter */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-[#355952] dark:text-[#B9CFC9]">
                    মোট কেনা মিনিট বনাম এই রেঞ্জে ব্যবহৃত
                  </span>
                  <span className="tabular-nums text-[#06231E] dark:text-[#FAF6F0]">
                    {report.money.minutesUsedInRange} / {report.money.minutesBoughtTotal} min
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#0E6B5C]/14 dark:bg-[#06231E]/80 overflow-hidden">
                  <div
                    style={{ width: `${usedRatioPct}%` }}
                    className="h-full rounded-full bg-gradient-to-r from-[#0E6B5C] to-[#E9A426]"
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  <span>এই রেঞ্জে রিচার্জ: {report.money.minutesBoughtInRange} min ({formatBdt(report.money.spendInRangeBdt)})</span>
                  <span>গড় রেট: {report.money.avgRatePerMinBdt !== null ? `${formatBdt(report.money.avgRatePerMinBdt)}/min` : 'রিচার্জ নেই'}</span>
                </div>
              </div>

              {/* Cost Per Confirmed Order */}
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                <div>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    প্রতি কনফার্ম অর্ডার খরচ
                  </p>
                  <p className="mt-0.5 text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] tabular-nums">
                    {formatBdt(report.money.costPerConfirmedOrderBdt)}
                  </p>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                    {report.money.confirmedOrdersCount}টি কনফার্ম অর্ডার
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">মোট রিচার্জ ব্যয়</p>
                  <p className="mt-0.5 text-xl font-bold text-[#9A650B] dark:text-[#E9A426] tabular-nums">
                    {formatBdt(report.money.totalSpendBdt)}
                  </p>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                    {report.money.minutesBoughtTotal} মিনিট কেনা হয়েছে
                  </p>
                </div>
              </div>
            </section>
          </div>

          {/* UNANSWERED QUESTIONS TOP LIST + STAFF PERFORMANCE */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Unanswered Questions with One-Tap "উত্তর শেখান" */}
            <section className="lg:col-span-6 xona-glass p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
                  <HelpCircle className="h-4 w-4 text-[#E9A426]" />
                  <span>উত্তর না পাওয়া শীর্ষ প্রশ্ন</span>
                </h2>
                <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  {report.unansweredTop.length}টি প্রশ্ন
                </span>
              </div>

              {report.unansweredTop.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 px-4 py-8 text-center text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  এই সময়কালে AI-এর উত্তর-না-পাওয়া কোনো প্রশ্ন জমা হয়নি।
                </div>
              ) : (
                <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                  {report.unansweredTop.slice(0, 8).map((item) => (
                    <div
                      key={item.question}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#06231E] dark:text-[#FAF6F0] leading-snug">
                          {item.question}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                          {item.count} বার জিজ্ঞেস করা হয়েছে
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTeachQuestion(item.question)}
                        className="no-print inline-flex items-center justify-center gap-1.5 rounded-full bg-[#E9A426] text-[#06231E] px-3.5 py-1.5 text-xs font-bold hover:brightness-105 transition-all cursor-pointer shrink-0 self-start sm:self-auto"
                      >
                        <BookOpen className="h-3.5 w-3.5" strokeWidth={2.1} />
                        <span>উত্তর শেখান</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Staff Performance */}
            <section className="lg:col-span-6 xona-glass p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
                  <Users className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
                  <span>স্টাফ পারফরম্যান্স</span>
                </h2>
                <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                  {report.staffPerformance.length} জন সদস্য
                </span>
              </div>

              {report.staffPerformance.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 px-4 py-8 text-center text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  এখনো কোনো স্টাফ সদস্য যুক্ত নেই।
                </div>
              ) : (
                <div className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/10">
                  {report.staffPerformance.map((member) => (
                    <div
                      key={member.uid}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {member.name}
                          {member.extension > 0 && (
                            <span className="ml-2 text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] tabular-nums">
                              Ext {member.extension}
                            </span>
                          )}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
                        <span className="text-[#1A7D48] dark:text-[#6EE7A8] font-bold">
                          ধরেছেন: {member.answeredCount}
                        </span>
                        <span
                          className={
                            member.missedWhileAvailableCount > 0
                              ? 'text-[#E4572E] font-bold'
                              : 'text-[#4C7169] dark:text-[#B9CFC9]'
                          }
                        >
                          মিসড: {member.missedWhileAvailableCount}
                        </span>
                        <span className="text-[#274640] dark:text-[#FAF6F0] font-semibold">
                          গড়: {formatDurationDigits(member.avgTalkSeconds)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Load More Paged Calls if Needed */}
          {hasMoreCalls && (
            <div className="no-print flex justify-center pt-1">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => setCallPageLimit((prev) => prev + 250)}
                className="xona-btn-secondary px-5 py-2.5 text-xs cursor-pointer"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>আরও কল লোড হচ্ছে...</span>
                  </>
                ) : (
                  <span>আরও পুরনো কল লোড করুন ({callPageLimit}+)</span>
                )}
              </button>
            </div>
          )}
        </>
      )}

      {/* One-tap Teach Answer Modal */}
      <TeachAnswerModal
        open={Boolean(teachQuestion)}
        tenantId={tenant.tenantId}
        initialQuestion={teachQuestion || ''}
        calls={workerCalls}
        onClose={() => setTeachQuestion(null)}
        onSuccessToast={(msg) => {
          showToast(msg);
          setRefreshNonce((n) => n + 1);
        }}
      />
    </div>
  );
}
