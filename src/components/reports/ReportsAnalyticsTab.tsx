import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowDownRight,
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
  Megaphone,
  Minus,
  PhoneCall,
  PieChart,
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
  parseReportChannelFilter,
  parseReportDatePreset,
  resolveDateRangeWindow,
  type PeriodMetricDelta,
  type ReportChannelFilter,
  type ReportDatePreset,
} from '../../lib/analyticsUtils';
import { formatBnNumber } from '../../lib/billingUtils';
import { formatDurationDigits } from '../../lib/callHistoryUtils';
import { db } from '../../lib/firebase';
import { TeachAnswerModal } from '../history/TeachAnswerModal';
import {
  toBanglaNumber,
  type BillingOrderRecord,
  type CallbackTicketRecord,
  type IncomingCallRecord,
  type StaffMemberRecord,
  type TenantCallRecord,
  type TenantRecord,
  type TenantTabId,
} from '../../types/xona';

interface ReportsAnalyticsTabProps {
  tenant: TenantRecord;
  staffList: StaffMemberRecord[];
  onNavigateTab: (tab: TenantTabId) => void;
  urlRange?: string;
  onSelectRange?: (nextRange: ReportDatePreset) => void;
}

const DATE_PRESETS: { id: ReportDatePreset; label: string }[] = [
  { id: 'today', label: 'আজ' },
  { id: '7d', label: '৭ দিন' },
  { id: '30d', label: '৩০ দিন' },
  { id: '90d', label: '৯০ দিন' },
  { id: 'custom', label: 'কাস্টম' },
];

const CHANNEL_FILTERS: { id: ReportChannelFilter; label: string }[] = [
  { id: 'all', label: 'সব চ্যানেল' },
  { id: 'widget', label: 'উইজেট' },
  { id: '096', label: '০৯৬' },
  { id: 'sim', label: 'SIM' },
  { id: 'campaign', label: 'ক্যাম্পেইন' },
];

function formatBnBdtSmart(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return '—';
  const rounded = Math.round(amount * 100) / 100;
  const digits = rounded % 1 === 0 ? 0 : 2;
  return `৳${formatBnNumber(rounded, digits)}`;
}

function DeltaBadge({
  delta,
  invertGood = false,
}: {
  delta: PeriodMetricDelta;
  invertGood?: boolean;
}) {
  const isFlat = delta.direction === 'flat';
  const isGood = invertGood ? delta.direction === 'down' : delta.direction === 'up';
  const colorClass = isFlat
    ? 'text-[#4C7169] dark:text-[#B9CFC9]'
    : isGood
      ? 'text-[#1A7D48] dark:text-[#6EE7A8]'
      : 'text-[#C84B28] dark:text-[#FF9B7D]';

  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-bold xona-digits tabular-nums ${colorClass}`}
      title={`পূর্ববর্তী সময়: ${formatBnNumber(delta.previous)}`}
    >
      {delta.direction === 'up' ? (
        <ArrowUpRight className="h-3 w-3 shrink-0" strokeWidth={2.4} />
      ) : delta.direction === 'down' ? (
        <ArrowDownRight className="h-3 w-3 shrink-0" strokeWidth={2.4} />
      ) : (
        <Minus className="h-3 w-3 shrink-0" strokeWidth={2.2} />
      )}
      <span>{delta.labelBn}</span>
    </span>
  );
}

export function ReportsAnalyticsTab({
  tenant,
  staffList,
  onNavigateTab,
  urlRange,
  onSelectRange,
}: ReportsAnalyticsTabProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRange = parseReportDatePreset(urlRange || searchParams.get('range'));
  const [preset, setPresetState] = useState<ReportDatePreset>(initialRange);
  const [customStart, setCustomStart] = useState<string>(() => {
    const qFrom = searchParams.get('from');
    if (qFrom && /^\d{4}-\d{2}-\d{2}$/.test(qFrom)) return qFrom;
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return formatLocalDateInput(d);
  });
  const [customEnd, setCustomEnd] = useState<string>(() => {
    const qTo = searchParams.get('to');
    if (qTo && /^\d{4}-\d{2}-\d{2}$/.test(qTo)) return qTo;
    return formatLocalDateInput(new Date());
  });
  const [channel, setChannelState] = useState<ReportChannelFilter>(() =>
    parseReportChannelFilter(searchParams.get('ch')),
  );

  // Sync preset whenever URL sub-segment changes (e.g. browser back/forward or shared link)
  useEffect(() => {
    if (urlRange) {
      const parsed = parseReportDatePreset(urlRange);
      setPresetState(parsed);
    }
  }, [urlRange]);

  const setPreset = (next: ReportDatePreset) => {
    setPresetState(next);
    if (onSelectRange) {
      onSelectRange(next);
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('range', next);
    if (next === 'custom') {
      nextParams.set('from', customStart);
      nextParams.set('to', customEnd);
    } else {
      nextParams.delete('from');
      nextParams.delete('to');
    }
    setSearchParams(nextParams, { replace: true });
  };

  const setChannel = (next: ReportChannelFilter) => {
    setChannelState(next);
    const nextParams = new URLSearchParams(searchParams);
    if (next === 'all') nextParams.delete('ch');
    else nextParams.set('ch', next);
    setSearchParams(nextParams, { replace: true });
  };

  const handleCustomStartChange = (val: string) => {
    setCustomStart(val);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('range', 'custom');
    nextParams.set('from', val);
    nextParams.set('to', customEnd);
    setSearchParams(nextParams, { replace: true });
  };

  const handleCustomEndChange = (val: string) => {
    setCustomEnd(val);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('range', 'custom');
    nextParams.set('from', customStart);
    nextParams.set('to', val);
    setSearchParams(nextParams, { replace: true });
  };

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

  // Channel distribution & campaign breakdown for in-range worker calls
  const { channelBreakdown, campaignBreakdown } = useMemo(() => {
    const startMs = dateWindow.startMs;
    const endMs = dateWindow.endMs;

    const chCounts: Record<'widget' | '096' | 'sim' | 'campaign', number> = {
      widget: 0,
      '096': 0,
      sim: 0,
      campaign: 0,
    };
    const campMap = new Map<
      string,
      {
        id: string;
        name: string;
        calls: number;
        confirmed: number;
        missed: number;
        totalSeconds: number;
        minutesUsed: number;
      }
    >();

    for (const c of workerCalls) {
      const ts =
        typeof c.startedAt === 'string'
          ? Date.parse(c.startedAt) || 0
          : c.startedAt && typeof c.startedAt.toMillis === 'function'
            ? c.startedAt.toMillis()
            : 0;
      if (ts < startMs || ts > endMs) continue;

      const src = (c.source || 'widget').toLowerCase();
      if (c.campaignId || src.includes('campaign')) chCounts.campaign += 1;
      else if (src.includes('sim')) chCounts.sim += 1;
      else if (src.includes('096') || src.includes('telco') || src.includes('sip')) chCounts['096'] += 1;
      else chCounts.widget += 1;

      if (c.campaignId || c.campaignName) {
        const key = c.campaignId || c.campaignName || 'unknown';
        const cur = campMap.get(key) ?? {
          id: key,
          name: c.campaignName || `ক্যাম্পেইন (${key.slice(0, 8)})`,
          calls: 0,
          confirmed: 0,
          missed: 0,
          totalSeconds: 0,
          minutesUsed: 0,
        };
        cur.calls += 1;
        cur.totalSeconds += c.durationSeconds || 0;
        cur.minutesUsed += c.minutesUsed || 0;
        if (c.outcome === 'confirmed' || c.outcome === 'order_confirmed') cur.confirmed += 1;
        if (c.status === 'missed' || c.status === 'no_answer' || c.status === 'failed') cur.missed += 1;
        campMap.set(key, cur);
      }
    }

    const totalCh = Math.max(
      1,
      chCounts.widget + chCounts['096'] + chCounts.sim + chCounts.campaign,
    );
    const chRows = [
      { key: 'widget', label: 'ওয়েব উইজেট', count: chCounts.widget, color: '#0E6B5C' },
      { key: '096', label: '০৯৬ ফোন লাইন', count: chCounts['096'], color: '#E9A426' },
      { key: 'sim', label: 'SIM গেটওয়ে', count: chCounts.sim, color: '#2FBF71' },
      { key: 'campaign', label: 'ক্যাম্পেইন কল', count: chCounts.campaign, color: '#38BDF8' },
    ].map((row) => ({
      ...row,
      pct: Math.round((row.count / totalCh) * 100),
    }));

    return {
      channelBreakdown: chRows,
      campaignBreakdown: Array.from(campMap.values()).sort((a, b) => b.calls - a.calls),
    };
  }, [workerCalls, dateWindow]);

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

  const canExport = !loading && report.totalCalls > 0;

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
          <p className="text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
            সময়কাল: {toBanglaNumber(report.window.startDateStr)} থেকে{' '}
            {toBanglaNumber(report.window.endDateStr)} · তুলনা:{' '}
            {toBanglaNumber(report.previousPeriod.startDateStr)}–
            {toBanglaNumber(report.previousPeriod.endDateStr)} · চ্যানেল:{' '}
            {CHANNEL_FILTERS.find((c) => c.id === channel)?.label}
          </p>
        </div>

        <div className="no-print flex flex-col items-start lg:items-end gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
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
              disabled={!canExport}
              aria-disabled={!canExport}
              title={
                !canExport
                  ? 'এই সময়কালে কোনো কল না থাকায় প্রিন্ট বন্ধ আছে'
                  : 'রিপোর্ট প্রিন্ট বা PDF করুন'
              }
              className={
                !canExport
                  ? 'inline-flex items-center gap-1.5 rounded-xl border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 bg-[#0E6B5C]/[0.05] dark:bg-[#FAF6F0]/[0.04] px-3.5 py-2 text-xs font-semibold text-[#6B857F] dark:text-[#7E9B94] opacity-65 cursor-not-allowed select-none'
                  : 'inline-flex items-center gap-1.5 rounded-xl border border-[#0E6B5C]/22 dark:border-[#FAF6F0]/16 px-3.5 py-2 text-xs font-semibold text-[#274640] dark:text-[#FAF6F0] hover:border-[#E9A426] transition-colors cursor-pointer'
              }
            >
              <Printer className="h-3.5 w-3.5" strokeWidth={2} />
              <span>প্রিন্ট সামারি</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!canExport}
              aria-disabled={!canExport}
              title={
                !canExport
                  ? 'এই সময়কালে কোনো কল না থাকায় CSV এক্সপোর্ট বন্ধ আছে'
                  : 'ফিল্টার করা রিপোর্ট CSV ডাউনলোড করুন'
              }
              className={
                !canExport
                  ? 'inline-flex items-center justify-center gap-1.5 rounded-full border border-dashed border-[#0E6B5C]/22 dark:border-[#FAF6F0]/18 bg-[#0E6B5C]/[0.06] dark:bg-[#FAF6F0]/[0.05] px-4 py-2 text-xs font-semibold text-[#6B857F] dark:text-[#7E9B94] opacity-65 cursor-not-allowed select-none shadow-none'
                  : 'xona-btn-primary px-4 py-2 text-xs cursor-pointer'
              }
            >
              <Download className="h-3.5 w-3.5" strokeWidth={2.2} />
              <span>CSV ডাউনলোড</span>
            </button>
          </div>
          {!loading && !canExport && (
            <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
              এই সময়কালে কোনো কল না থাকায় CSV ও প্রিন্ট বন্ধ আছে।
            </p>
          )}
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
                  onChange={(e) => handleCustomStartChange(e.target.value)}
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
                  onChange={(e) => handleCustomEndChange(e.target.value)}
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
            <p className="text-sm text-[#4C7169] dark:text-[#B9CFC9] leading-relaxed xona-digits">
              নির্বাচিত সময়কাল ({toBanglaNumber(report.window.startDateStr)} থেকে{' '}
              {toBanglaNumber(report.window.endDateStr)}) এবং চ্যানেলে এখনো কোনো কল বা বিলিং ডেটা পাওয়া যায়নি।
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
          {/* EDITORIAL KPI BAND — Unboxed Hairline-Divided Metric Ribbon with Previous-Period Deltas */}
          <section className="xona-glass overflow-hidden">
            {/* Primary 4 KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[#0E6B5C]/12 dark:divide-[#FAF6F0]/10">
              <div className="p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                    মোট কল
                  </p>
                  <DeltaBadge delta={report.previousPeriod.totalCalls} />
                </div>
                <p className="mt-1.5 font-serif-bn text-3xl sm:text-4xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                  {formatBnNumber(report.totalCalls)}
                </p>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  মোট {toBanglaNumber(formatDurationDigits(report.totalDurationSeconds))} (আগের সময়:{' '}
                  {formatBnNumber(report.previousPeriod.totalCalls.previous)})
                </p>
              </div>

              <div className="p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                    AI উত্তর দিয়েছে
                  </p>
                  <DeltaBadge delta={report.previousPeriod.answeredByAiCount} />
                </div>
                <p className="mt-1.5 font-serif-bn text-3xl sm:text-4xl font-bold text-[#0E6B5C] dark:text-[#6EE7C8] xona-digits tabular-nums">
                  {formatBnNumber(
                    report.answeredByAiPct,
                    report.answeredByAiPct % 1 === 0 ? 0 : 1,
                  )}
                  %
                </p>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  {formatBnNumber(report.answeredByAiCount)}টি কল AI সম্পন্ন করেছে
                </p>
              </div>

              <div className="p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                    স্টাফ ট্রান্সফার / হ্যান্ডেল
                  </p>
                  <DeltaBadge delta={report.previousPeriod.transferredToStaffCount} />
                </div>
                <p className="mt-1.5 font-serif-bn text-3xl sm:text-4xl font-bold text-[#9A650B] dark:text-[#E9A426] xona-digits tabular-nums">
                  {formatBnNumber(
                    report.transferredToStaffPct,
                    report.transferredToStaffPct % 1 === 0 ? 0 : 1,
                  )}
                  %
                </p>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  {formatBnNumber(report.transferredToStaffCount)}টি কল স্টাফ ধরেছেন
                </p>
              </div>

              <div className="p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9]">
                    মিসড কল
                  </p>
                  <DeltaBadge delta={report.previousPeriod.missedCount} invertGood />
                </div>
                <p
                  className={`mt-1.5 font-serif-bn text-3xl sm:text-4xl font-bold xona-digits tabular-nums ${
                    report.missedCount > 0
                      ? 'text-[#E4572E]'
                      : 'text-[#06231E] dark:text-[#FAF6F0]'
                  }`}
                >
                  {formatBnNumber(report.missedPct, report.missedPct % 1 === 0 ? 0 : 1)}%
                </p>
                <p className="mt-1 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  {formatBnNumber(report.missedCount)}টি কল মিসড / উত্তর মেলেনি
                </p>
              </div>
            </div>

            {/* Secondary 5 Efficiency KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 bg-[#0E6B5C]/[0.03] dark:bg-[#06231E]/45 divide-y sm:divide-y-0 divide-x divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8">
              <div className="px-4 py-3.5">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">গড় সময়কাল</p>
                <p className="mt-0.5 text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                  {toBanglaNumber(formatDurationDigits(report.avgDurationSeconds))}
                </p>
              </div>

              <div className="px-4 py-3.5">
                <div className="flex items-center justify-between gap-1.5">
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">ব্যবহৃত মিনিট</p>
                  <DeltaBadge delta={report.previousPeriod.minutesUsed} />
                </div>
                <p className="mt-0.5 text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                  {formatBnNumber(report.minutesUsed, report.minutesUsed % 1 === 0 ? 0 : 1)} মিনিট
                </p>
              </div>

              <div className="px-4 py-3.5">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">প্রতি কলের খরচ</p>
                <p className="mt-0.5 text-lg font-bold text-[#9A650B] dark:text-[#E9A426] xona-digits tabular-nums">
                  {formatBnBdtSmart(report.money.costPerCallBdt)}
                </p>
              </div>

              <div className="px-4 py-3.5">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                  অর্ডার কনফার্ম হার
                </p>
                <p className="mt-0.5 text-lg font-bold text-[#1A7D48] dark:text-[#6EE7A8] xona-digits tabular-nums">
                  {report.orderConfirmationRatePct !== null
                    ? `${formatBnNumber(
                        report.orderConfirmationRatePct,
                        report.orderConfirmationRatePct % 1 === 0 ? 0 : 1,
                      )}%`
                    : '—'}
                </p>
                <p className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  {report.campaignTotalCalls > 0
                    ? `${formatBnNumber(report.campaignConfirmedCount)}/${formatBnNumber(report.campaignTotalCalls)} ক্যাম্পেইন কল`
                    : 'ক্যাম্পেইন কল নেই'}
                </p>
              </div>

              <div className="px-4 py-3.5 col-span-2 sm:col-span-1">
                <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">কলব্যাক সম্পন্ন</p>
                <p className="mt-0.5 text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                  {report.callbackCompletionPct !== null
                    ? `${formatBnNumber(
                        report.callbackCompletionPct,
                        report.callbackCompletionPct % 1 === 0 ? 0 : 1,
                      )}%`
                    : '—'}
                </p>
                <p className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  {report.totalCallbacksInRange > 0
                    ? `${formatBnNumber(report.completedCallbacksInRange)}/${formatBnNumber(report.totalCallbacksInRange)}টি সম্পন্ন`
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
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5 xona-digits">
                    {activeDayBucket
                      ? `${toBanglaNumber(activeDayBucket.dateKey)}: মোট ${formatBnNumber(activeDayBucket.count)} কল (AI ${formatBnNumber(activeDayBucket.aiCount)}, স্টাফ ${formatBnNumber(activeDayBucket.staffCount)}, মিসড ${formatBnNumber(activeDayBucket.missedCount)})`
                      : `নির্বাচিত ${formatBnNumber(report.window.daysCount)} দিনের প্রকৃত কল প্রবাহ`}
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
                        onClick={() =>
                          setHoveredDayKey((prev) => (prev === day.dateKey ? null : day.dateKey))
                        }
                        className="flex-1 min-w-[14px] h-full flex flex-col items-center justify-end gap-1.5 group cursor-pointer"
                      >
                        <span className="text-[10px] font-bold xona-digits tabular-nums text-[#4C7169] dark:text-[#B9CFC9] opacity-80">
                          {day.count > 0 ? formatBnNumber(day.count) : ''}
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
                        <span className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums whitespace-nowrap">
                          {report.callsByDay.length <= 10 ||
                          day.dateKey.endsWith('01') ||
                          day.dateKey.endsWith('05') ||
                          day.dateKey.endsWith('10') ||
                          day.dateKey.endsWith('15') ||
                          day.dateKey.endsWith('20') ||
                          day.dateKey.endsWith('25') ||
                          isHovered
                            ? toBanglaNumber(day.shortLabel)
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
                    <span>ঘণ্টা অনুযায়ী কল (ব্যস্ত সময়)</span>
                  </h2>
                  <p className="text-xs text-[#4C7169] dark:text-[#B9CFC9] mt-0.5 xona-digits tabular-nums">
                    {activeHourBucket && activeHourBucket.count > 0
                      ? `${toBanglaNumber(activeHourBucket.label)} সময়ে ${formatBnNumber(activeHourBucket.count)}টি কল${
                          report.peakHour && activeHourBucket.hour === report.peakHour.hour
                            ? ' (সর্বোচ্চ)'
                            : ''
                        }`
                      : 'কোনো ঘণ্টার ডেটা নেই'}
                  </p>
                </div>
                {report.peakHour && (
                  <span className="rounded-lg bg-[#E9A426]/16 text-[#9A650B] dark:text-[#E9A426] px-2.5 py-1 text-[11px] font-bold xona-digits tabular-nums shrink-0">
                    পিক: {toBanglaNumber(report.peakHour.label)}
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
                      onClick={() =>
                        setHoveredHour((prev) => (prev === bucket.hour ? null : bucket.hour))
                      }
                      className="h-full flex flex-col items-center justify-end gap-1 cursor-pointer"
                      title={`${toBanglaNumber(bucket.label)} — ${formatBnNumber(bucket.count)} কল`}
                    >
                      <div
                        style={{ height: `${pct}%` }}
                        className={`w-full rounded-t transition-all ${
                          bucket.count === 0
                            ? 'bg-[#0E6B5C]/12 dark:bg-[#FAF6F0]/10'
                            : isPeak
                              ? 'bg-[#E9A426]'
                              : 'bg-[#0E6B5C]/75 dark:bg-[#199983]/80 hover:bg-[#E9A426]'
                        } ${hoveredHour === bucket.hour ? 'ring-1 ring-[#E9A426]' : ''}`}
                      />
                      <span className="text-[9px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                        {bucket.hour % 4 === 0
                          ? toBanglaNumber(String(bucket.hour).padStart(2, '0'))
                          : ''}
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
                <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  মোট {formatBnNumber(report.totalCalls)} কল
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
                      title={`${o.label}: ${formatBnNumber(o.count)} (${formatBnNumber(o.pct, o.pct % 1 === 0 ? 0 : 1)}%)`}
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
                    <div className="flex items-center gap-3 xona-digits tabular-nums">
                      <span className="font-bold text-[#06231E] dark:text-[#FAF6F0]">
                        {formatBnNumber(o.count)}
                      </span>
                      <span className="w-12 text-right text-xs text-[#4C7169] dark:text-[#B9CFC9]">
                        {formatBnNumber(o.pct, o.pct % 1 === 0 ? 0 : 1)}%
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
                      বর্তমান ব্যালান্স:{' '}
                      <strong className="text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                        {formatBnNumber(report.money.currentBalanceMinutes)} মিনিট
                      </strong>
                    </p>
                    <p className="font-serif-bn text-lg sm:text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                      {report.money.forecastDaysRemaining === 0
                        ? 'মিনিট শেষ — এখনই রিচার্জ প্রয়োজন'
                        : report.money.forecastDaysRemaining !== null
                          ? `এই গতিতে ${formatBnNumber(report.money.forecastDaysRemaining)} দিন চলবে`
                          : 'এই সময়কালে মিনিট খরচ হয়নি'}
                    </p>
                  </div>
                  <Clock className="h-7 w-7 text-[#E9A426] shrink-0 opacity-85" strokeWidth={1.7} />
                </div>
                <p className="mt-1.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  দৈনিক গড় ব্যবহার:{' '}
                  {formatBnNumber(
                    report.money.dailyBurnMinutes,
                    report.money.dailyBurnMinutes % 1 === 0 ? 0 : 1,
                  )}{' '}
                  মিনিট/দিন (নির্বাচিত {formatBnNumber(report.window.daysCount)} দিনের হিসাবে)
                </p>
              </div>

              {/* Bought vs Used Meter */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-[#355952] dark:text-[#B9CFC9]">
                    মোট কেনা মিনিট বনাম এই রেঞ্জে ব্যবহৃত
                  </span>
                  <span className="xona-digits tabular-nums text-[#06231E] dark:text-[#FAF6F0]">
                    {formatBnNumber(
                      report.money.minutesUsedInRange,
                      report.money.minutesUsedInRange % 1 === 0 ? 0 : 1,
                    )}{' '}
                    / {formatBnNumber(report.money.minutesBoughtTotal)} মিনিট
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-[#0E6B5C]/14 dark:bg-[#06231E]/80 overflow-hidden">
                  <div
                    style={{ width: `${usedRatioPct}%` }}
                    className="h-full rounded-full bg-gradient-to-r from-[#0E6B5C] to-[#E9A426]"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  <span>
                    এই রেঞ্জে রিচার্জ: {formatBnNumber(report.money.minutesBoughtInRange)} মিনিট (
                    {formatBnBdtSmart(report.money.spendInRangeBdt)})
                  </span>
                  <span>
                    গড় রেট:{' '}
                    {report.money.avgRatePerMinBdt !== null
                      ? `${formatBnBdtSmart(report.money.avgRatePerMinBdt)}/মিনিট`
                      : 'রিচার্জ নেই'}
                  </span>
                </div>
              </div>

              {/* Cost Per Confirmed Order */}
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10">
                <div>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                    প্রতি কনফার্ম অর্ডার খরচ
                  </p>
                  <p className="mt-0.5 text-xl font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                    {formatBnBdtSmart(report.money.costPerConfirmedOrderBdt)}
                  </p>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                    {formatBnNumber(report.money.confirmedOrdersCount)}টি কনফার্ম অর্ডার
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">মোট রিচার্জ ব্যয়</p>
                  <p className="mt-0.5 text-xl font-bold text-[#9A650B] dark:text-[#E9A426] xona-digits tabular-nums">
                    {formatBnBdtSmart(report.money.totalSpendBdt)}
                  </p>
                  <p className="text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                    {formatBnNumber(report.money.minutesBoughtTotal)} মিনিট কেনা হয়েছে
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
                <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                  {formatBnNumber(report.unansweredTop.length)}টি প্রশ্ন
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
                        <p className="mt-0.5 text-[11px] text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                          {formatBnNumber(item.count)} বার জিজ্ঞেস করা হয়েছে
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

            {/* Team Call Report (Staff Performance) */}
            <section className="lg:col-span-6 xona-glass p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
                    <span>টিম কল রিপোর্ট</span>
                  </h2>
                  <span className="text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                    ({formatBnNumber(report.staffPerformance.length)})
                  </span>
                </div>
                <div className="inline-flex items-center gap-1 rounded-xl border border-[#0E6B5C]/15 dark:border-[#FAF6F0]/12 bg-[#0E6B5C]/[0.04] dark:bg-[#06231E]/50 p-0.5">
                  {(
                    [
                      { id: 'today', label: 'আজ' },
                      { id: '7d', label: 'সপ্তাহ' },
                      { id: '30d', label: 'মাস' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPreset(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                        preset === opt.id
                          ? 'bg-[#0E6B5C] text-[#FAF6F0] dark:bg-[#E9A426] dark:text-[#06231E]'
                          : 'text-[#355952] dark:text-[#B9CFC9] hover:text-[#06231E] dark:hover:text-[#FAF6F0]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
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
                      className="py-3 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <p className="text-sm font-bold text-[#06231E] dark:text-[#FAF6F0] truncate">
                          {member.name}
                          {member.extension > 0 && (
                            <span className="ml-2 text-xs font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums">
                              Ext {toBanglaNumber(String(member.extension))}
                            </span>
                          )}
                        </p>
                        <span className="text-[11px] font-semibold text-[#4C7169] dark:text-[#B9CFC9] xona-digits tabular-nums shrink-0">
                          মোট: {toBanglaNumber(formatDurationDigits(member.totalTalkSeconds))}
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-2 text-[11px] xona-digits tabular-nums">
                        <div className="rounded-lg bg-[#2FBF71]/10 px-2 py-1">
                          <span className="block text-[10px] text-[#355952] dark:text-[#B9CFC9]">ধরেছেন</span>
                          <span className="font-bold text-[#1A7D48] dark:text-[#6EE7A8]">
                            {formatBnNumber(member.answeredCount)}
                          </span>
                        </div>
                        <div className="rounded-lg bg-[#0E6B5C]/10 dark:bg-[#0E6B5C]/30 px-2 py-1">
                          <span className="block text-[10px] text-[#355952] dark:text-[#B9CFC9]">করেছেন</span>
                          <span className="font-bold text-[#0E6B5C] dark:text-[#7CEAD0]">
                            {formatBnNumber(member.madeCount)}
                          </span>
                        </div>
                        <div className="rounded-lg bg-[#E9A426]/10 px-2 py-1">
                          <span className="block text-[10px] text-[#355952] dark:text-[#B9CFC9]">গড়</span>
                          <span className="font-bold text-[#8F5F09] dark:text-[#FFE5A8]">
                            {toBanglaNumber(formatDurationDigits(member.avgTalkSeconds))}
                          </span>
                        </div>
                        <div
                          className={`rounded-lg px-2 py-1 ${
                            member.missedWhileAvailableCount > 0
                              ? 'bg-[#E4572E]/12'
                              : 'bg-[#0E6B5C]/[0.05] dark:bg-[#FAF6F0]/[0.05]'
                          }`}
                        >
                          <span className="block text-[10px] text-[#355952] dark:text-[#B9CFC9]">মিসড</span>
                          <span
                            className={`font-bold ${
                              member.missedWhileAvailableCount > 0
                                ? 'text-[#E4572E]'
                                : 'text-[#4C7169] dark:text-[#B9CFC9]'
                            }`}
                          >
                            {formatBnNumber(member.missedWhileAvailableCount)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* CHANNEL DISTRIBUTION DONUT + CAMPAIGN PERFORMANCE BREAKDOWN */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* SVG Channel Distribution Donut */}
            <section className="lg:col-span-5 xona-glass p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
                  <PieChart className="h-4 w-4 text-[#0E6B5C] dark:text-[#E9A426]" />
                  <span>চ্যানেল বিভাজন</span>
                </h2>
                <span className="text-xs text-[#4C7169] dark:text-[#B9CFC9] xona-digits">
                  {formatBnNumber(report.totalCalls)} কল
                </span>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-5">
                {(() => {
                  const r = 40;
                  const circ = 2 * Math.PI * r;
                  const total = channelBreakdown.reduce((s, x) => s + x.count, 0);
                  let acc = 0;
                  return (
                    <div className="relative h-32 w-32 shrink-0 flex items-center justify-center">
                      <svg viewBox="0 0 100 100" className="h-32 w-32 -rotate-90" aria-label="চ্যানেল বিভাজন চার্ট">
                        <circle
                          cx="50"
                          cy="50"
                          r={r}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="12"
                          className="text-[#0E6B5C]/12 dark:text-[#FAF6F0]/10"
                        />
                        {total > 0 &&
                          channelBreakdown
                            .filter((seg) => seg.count > 0)
                            .map((seg) => {
                              const frac = seg.count / total;
                              const dash = frac * circ;
                              const offset = -acc * circ;
                              acc += frac;
                              return (
                                <circle
                                  key={seg.key}
                                  cx="50"
                                  cy="50"
                                  r={r}
                                  fill="none"
                                  stroke={seg.color}
                                  strokeWidth="12"
                                  strokeDasharray={`${dash} ${circ - dash}`}
                                  strokeDashoffset={offset}
                                />
                              );
                            })}
                      </svg>
                      <div className="absolute text-center">
                        <p className="text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits">
                          {formatBnNumber(total)}
                        </p>
                        <p className="text-[10px] text-[#4C7169] dark:text-[#B9CFC9]">মোট কল</p>
                      </div>
                    </div>
                  );
                })()}

                <div className="flex-1 w-full space-y-2.5">
                  {channelBreakdown.map((ch) => (
                    <div key={ch.key} className="flex items-center justify-between gap-2 text-xs sm:text-sm">
                      <span className="inline-flex items-center gap-2 text-[#06231E] dark:text-[#FAF6F0] font-medium">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: ch.color }}
                        />
                        <span>{ch.label}</span>
                      </span>
                      <span className="font-bold text-[#06231E] dark:text-[#FAF6F0] xona-digits tabular-nums">
                        {formatBnNumber(ch.count)}{' '}
                        <span className="text-[11px] font-normal text-[#4C7169] dark:text-[#B9CFC9]">
                          ({formatBnNumber(ch.pct)}%)
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Campaign Breakdown */}
            <section className="lg:col-span-7 xona-glass p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-serif-bn text-lg font-bold text-[#06231E] dark:text-[#FAF6F0] flex items-center gap-2">
                  <Megaphone className="h-4 w-4 text-[#E9A426]" />
                  <span>ক্যাম্পেইন পারফরম্যান্স ব্রেকডাউন</span>
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigateTab('campaigns')}
                  className="no-print text-xs font-semibold text-[#0E6B5C] dark:text-[#E9A426] hover:underline cursor-pointer"
                >
                  ক্যাম্পেইনে যান →
                </button>
              </div>

              {campaignBreakdown.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#0E6B5C]/20 dark:border-[#FAF6F0]/14 px-4 py-8 text-center text-xs sm:text-sm text-[#4C7169] dark:text-[#B9CFC9]">
                  এই সময়কালে কোনো আউটবাউন্ড ক্যাম্পেইন কল চালানো হয়নি।
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[#0E6B5C]/12 dark:border-[#FAF6F0]/10 text-[11px] text-[#4C7169] dark:text-[#B9CFC9]">
                        <th className="py-2 pr-3 font-semibold">ক্যাম্পেইন</th>
                        <th className="py-2 px-2 font-semibold text-right">কল</th>
                        <th className="py-2 px-2 font-semibold text-right">কনফার্ম</th>
                        <th className="py-2 px-2 font-semibold text-right">মিসড</th>
                        <th className="py-2 pl-2 font-semibold text-right">মিনিট</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#0E6B5C]/10 dark:divide-[#FAF6F0]/8 xona-digits tabular-nums">
                      {campaignBreakdown.map((camp) => {
                        const convRate =
                          camp.calls > 0 ? Math.round((camp.confirmed / camp.calls) * 100) : 0;
                        return (
                          <tr key={camp.id}>
                            <td className="py-2.5 pr-3 font-semibold text-[#06231E] dark:text-[#FAF6F0] max-w-[200px] truncate">
                              {camp.name}
                            </td>
                            <td className="py-2.5 px-2 text-right font-bold">
                              {formatBnNumber(camp.calls)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-[#1A7D48] dark:text-[#6EE7A8] font-bold">
                              {formatBnNumber(camp.confirmed)} ({formatBnNumber(convRate)}%)
                            </td>
                            <td className="py-2.5 px-2 text-right text-[#E4572E]">
                              {formatBnNumber(camp.missed)}
                            </td>
                            <td className="py-2.5 pl-2 text-right text-[#4C7169] dark:text-[#B9CFC9]">
                              {formatBnNumber(camp.minutesUsed, camp.minutesUsed % 1 === 0 ? 0 : 1)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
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
                  <span className="xona-digits">
                    আরও পুরনো কল লোড করুন ({formatBnNumber(callPageLimit)}+)
                  </span>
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
