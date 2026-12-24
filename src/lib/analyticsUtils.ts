import {
  aggregateUnansweredQuestions,
  formatCallTime,
  formatDurationDigits,
  formatSourceLabel,
  getCallDate,
  getCallTimestampMs,
  mergeCallTimelines,
  parseDateValue,
  type UnansweredQuestionGroup,
} from './callHistoryUtils';
import type {
  BillingOrderRecord,
  CallbackTicketRecord,
  IncomingCallRecord,
  StaffMemberRecord,
  TenantCallRecord,
} from '../types/xona';

import { toBanglaNumber } from '../types/xona';

export type ReportDatePreset = 'today' | '7d' | '30d' | '90d' | 'custom';
export type ReportChannelFilter = 'all' | 'widget' | '096' | 'sim' | 'campaign';

export function parseReportDatePreset(raw?: string | null): ReportDatePreset {
  if (raw === 'today' || raw === '7d' || raw === '30d' || raw === '90d' || raw === 'custom') {
    return raw;
  }
  return '7d';
}

export function parseReportChannelFilter(raw?: string | null): ReportChannelFilter {
  if (raw === 'all' || raw === 'widget' || raw === '096' || raw === 'sim' || raw === 'campaign') {
    return raw;
  }
  return 'all';
}

export interface DateRangeWindow {
  startMs: number;
  endMs: number;
  startDateStr: string;
  endDateStr: string;
  daysCount: number;
  label: string;
}

export interface HourlyBucket {
  hour: number;
  label: string;
  count: number;
}

export interface DailyBucket {
  dateKey: string;
  shortLabel: string;
  count: number;
  aiCount: number;
  staffCount: number;
  missedCount: number;
}

export type OutcomeKey =
  | 'confirmed'
  | 'cancelled'
  | 'no-answer'
  | 'callback'
  | 'completed'
  | 'missed';

export interface OutcomeSlice {
  key: OutcomeKey;
  label: string;
  count: number;
  pct: number;
  color: string;
}

export interface StaffPerformanceRow {
  uid: string;
  name: string;
  extension: number;
  answeredCount: number;
  madeCount: number;
  missedWhileAvailableCount: number;
  avgTalkSeconds: number;
  totalTalkSeconds: number;
}

export interface MoneyForecastMetrics {
  minutesBoughtTotal: number;
  minutesBoughtInRange: number;
  minutesUsedInRange: number;
  totalSpendBdt: number;
  spendInRangeBdt: number;
  avgRatePerMinBdt: number | null;
  costPerCallBdt: number | null;
  confirmedOrdersCount: number;
  costPerConfirmedOrderBdt: number | null;
  dailyBurnMinutes: number;
  forecastDaysRemaining: number | null;
  currentBalanceMinutes: number;
}

export interface PeriodMetricDelta {
  current: number;
  previous: number;
  delta: number;
  pctChange: number | null;
  direction: 'up' | 'down' | 'flat';
  labelBn: string;
}

export interface PreviousPeriodComparison {
  startDateStr: string;
  endDateStr: string;
  totalCalls: PeriodMetricDelta;
  answeredByAiCount: PeriodMetricDelta;
  transferredToStaffCount: PeriodMetricDelta;
  missedCount: PeriodMetricDelta;
  minutesUsed: PeriodMetricDelta;
}

export interface AnalyticsReportSummary {
  window: DateRangeWindow;
  channel: ReportChannelFilter;
  filteredCalls: TenantCallRecord[];
  totalCalls: number;
  answeredByAiCount: number;
  answeredByAiPct: number;
  transferredToStaffCount: number;
  transferredToStaffPct: number;
  missedCount: number;
  missedPct: number;
  avgDurationSeconds: number;
  totalDurationSeconds: number;
  minutesUsed: number;
  campaignTotalCalls: number;
  campaignConfirmedCount: number;
  orderConfirmationRatePct: number | null;
  totalCallbacksInRange: number;
  completedCallbacksInRange: number;
  callbackCompletionPct: number | null;
  callsByHour: HourlyBucket[];
  peakHour: HourlyBucket | null;
  callsByDay: DailyBucket[];
  outcomes: OutcomeSlice[];
  unansweredTop: UnansweredQuestionGroup[];
  staffPerformance: StaffPerformanceRow[];
  money: MoneyForecastMetrics;
  previousPeriod: PreviousPeriodComparison;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatLocalDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseLocalDateInput(str: string, endOfDay: boolean): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const d = endOfDay
    ? new Date(year, month, day, 23, 59, 59, 999)
    : new Date(year, month, day, 0, 0, 0, 0);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function resolveDateRangeWindow(
  preset: ReportDatePreset,
  customStartStr?: string,
  customEndStr?: string,
  now: Date = new Date(),
): DateRangeWindow {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

  if (preset === 'today') {
    const str = formatLocalDateInput(todayStart);
    return {
      startMs: todayStart.getTime(),
      endMs: todayEnd.getTime(),
      startDateStr: str,
      endDateStr: str,
      daysCount: 1,
      label: 'আজ',
    };
  }

  if (preset === '7d') {
    const start = new Date(todayStart);
    start.setDate(start.getDate() - 6);
    return {
      startMs: start.getTime(),
      endMs: todayEnd.getTime(),
      startDateStr: formatLocalDateInput(start),
      endDateStr: formatLocalDateInput(todayEnd),
      daysCount: 7,
      label: 'গত ৭ দিন',
    };
  }

  if (preset === '30d') {
    const start = new Date(todayStart);
    start.setDate(start.getDate() - 29);
    return {
      startMs: start.getTime(),
      endMs: todayEnd.getTime(),
      startDateStr: formatLocalDateInput(start),
      endDateStr: formatLocalDateInput(todayEnd),
      daysCount: 30,
      label: 'গত ৩০ দিন',
    };
  }

  if (preset === '90d') {
    const start = new Date(todayStart);
    start.setDate(start.getDate() - 89);
    return {
      startMs: start.getTime(),
      endMs: todayEnd.getTime(),
      startDateStr: formatLocalDateInput(start),
      endDateStr: formatLocalDateInput(todayEnd),
      daysCount: 90,
      label: 'গত ৯০ দিন',
    };
  }

  const parsedStart = parseLocalDateInput(customStartStr || '', false) ?? todayStart;
  const parsedEnd = parseLocalDateInput(customEndStr || '', true) ?? todayEnd;
  const start = parsedStart.getTime() <= parsedEnd.getTime() ? parsedStart : parsedEnd;
  const end =
    parsedStart.getTime() <= parsedEnd.getTime()
      ? parsedEnd
      : new Date(
          parsedStart.getFullYear(),
          parsedStart.getMonth(),
          parsedStart.getDate(),
          23,
          59,
          59,
          999,
        );

  const daySpan = Math.max(
    1,
    Math.min(366, Math.round((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1),
  );

  return {
    startMs: start.getTime(),
    endMs: end.getTime(),
    startDateStr: formatLocalDateInput(start),
    endDateStr: formatLocalDateInput(end),
    daysCount: daySpan,
    label: `${formatLocalDateInput(start)} → ${formatLocalDateInput(end)}`,
  };
}

export function classifyCallChannel(
  call: Pick<TenantCallRecord, 'source' | 'campaignId' | 'campaignName'>,
): Exclude<ReportChannelFilter, 'all'> {
  const src = (call.source || '').trim().toLowerCase();
  if (src === 'campaign' || Boolean(call.campaignId) || Boolean(call.campaignName)) {
    return 'campaign';
  }
  if (src === 'sim') {
    return 'sim';
  }
  if (src === '096' || src === 'phone' || src === 'sip-outbound' || src === 'sip-ai-outbound') {
    return '096';
  }
  return 'widget';
}

export function isCallMissed(call: TenantCallRecord): boolean {
  const st = (call.status || '').toLowerCase();
  const out = (call.outcome || '').toLowerCase();
  return (
    st === 'missed' ||
    st === 'no-answer' ||
    st === 'busy' ||
    st === 'failed' ||
    out === 'no-answer' ||
    out === 'missed'
  );
}

export function isCallTransferredToStaff(call: TenantCallRecord): boolean {
  const src = (call.source || '').toLowerCase();
  return (
    Boolean(call.answeredByName) ||
    Boolean(call.handoffStaffName) ||
    Boolean(call.incomingCallId) ||
    src === 'staff' ||
    src === 'ai-handoff' ||
    src === 'handoff' ||
    src === 'ai-takeover' ||
    src === 'sip-outbound' ||
    src === 'sim'
  );
}

export function isCallAnsweredByAi(call: TenantCallRecord): boolean {
  if (isCallMissed(call)) return false;
  if (isCallTransferredToStaff(call)) return false;
  return true;
}

export function classifyCallOutcome(call: TenantCallRecord): OutcomeKey {
  const out = (call.outcome || '').trim().toLowerCase();
  const st = (call.status || '').trim().toLowerCase();

  if (out === 'confirmed' || st === 'confirmed') return 'confirmed';
  if (out === 'cancelled' || out === 'canceled' || st === 'cancelled') return 'cancelled';
  if (out === 'callback' || call.callbackCreated || Boolean(call.callbackTicketId)) {
    return 'callback';
  }
  if (st === 'no-answer' || out === 'no-answer' || st === 'busy') return 'no-answer';
  if (st === 'missed' || st === 'failed' || out === 'missed') return 'missed';
  return 'completed';
}

function safePct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function getRecordTimestampMs(value: unknown): number {
  const d = parseDateValue(value as string | undefined);
  return d ? d.getTime() : 0;
}

export function computeMetricDelta(current: number, previous: number): PeriodMetricDelta {
  const cur = Number.isFinite(current) ? Math.round(current * 100) / 100 : 0;
  const prev = Number.isFinite(previous) ? Math.round(previous * 100) / 100 : 0;
  const delta = Math.round((cur - prev) * 100) / 100;

  if (prev <= 0 && cur <= 0) {
    return {
      current: cur,
      previous: prev,
      delta: 0,
      pctChange: 0,
      direction: 'flat',
      labelBn: 'অপরিবর্তিত',
    };
  }

  if (prev <= 0 && cur > 0) {
    return {
      current: cur,
      previous: prev,
      delta,
      pctChange: null,
      direction: 'up',
      labelBn: 'আগের সময়ে ডেটা ছিল না',
    };
  }

  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) {
    return {
      current: cur,
      previous: prev,
      delta,
      pctChange: 0,
      direction: 'flat',
      labelBn: 'অপরিবর্তিত (০%)',
    };
  }

  const sign = pct > 0 ? '+' : '';
  return {
    current: cur,
    previous: prev,
    delta,
    pctChange: pct,
    direction: pct > 0 ? 'up' : 'down',
    labelBn: `${sign}${toBanglaNumber(String(pct))}%`,
  };
}

export interface BuildAnalyticsInput {
  workerCalls: TenantCallRecord[];
  incomingCalls: IncomingCallRecord[];
  callbacks: CallbackTicketRecord[];
  billingOrders: BillingOrderRecord[];
  staffList: StaffMemberRecord[];
  minutesBalance: number;
  window: DateRangeWindow;
  channel: ReportChannelFilter;
}

export function buildAnalyticsReport(input: BuildAnalyticsInput): AnalyticsReportSummary {
  const {
    workerCalls,
    incomingCalls,
    callbacks,
    billingOrders,
    staffList,
    minutesBalance,
    window,
    channel,
  } = input;

  // Use the exact same merged timeline as Call History for 100% number parity
  const merged = mergeCallTimelines(workerCalls, incomingCalls);

  // Filter strictly by date window and channel
  const filteredCalls = merged.filter((call) => {
    const ts = getCallTimestampMs(call);
    if (ts < window.startMs || ts > window.endMs) return false;
    if (channel !== 'all' && classifyCallChannel(call) !== channel) return false;
    return true;
  });

  const totalCalls = filteredCalls.length;
  let answeredByAiCount = 0;
  let transferredToStaffCount = 0;
  let missedCount = 0;
  let totalDurationSeconds = 0;
  let minutesUsed = 0;
  let campaignTotalCalls = 0;
  let campaignConfirmedCount = 0;
  let confirmedOrdersCount = 0;

  // Hourly buckets 0..23
  const hourlyCounts = new Array<number>(24).fill(0);

  // Outcome counts
  const outcomeCounts: Record<OutcomeKey, number> = {
    confirmed: 0,
    cancelled: 0,
    'no-answer': 0,
    callback: 0,
    completed: 0,
    missed: 0,
  };

  // Daily map across every day in window (max 62 days for smooth chart)
  const dayMap = new Map<string, DailyBucket>();
  const dayStartCursor = new Date(window.startMs);
  dayStartCursor.setHours(0, 0, 0, 0);
  const endCursorMs = window.endMs;
  let guard = 0;
  while (dayStartCursor.getTime() <= endCursorMs && guard < 366) {
    const key = formatLocalDateInput(dayStartCursor);
    const shortLabel = `${pad2(dayStartCursor.getDate())}/${pad2(dayStartCursor.getMonth() + 1)}`;
    dayMap.set(key, {
      dateKey: key,
      shortLabel,
      count: 0,
      aiCount: 0,
      staffCount: 0,
      missedCount: 0,
    });
    dayStartCursor.setDate(dayStartCursor.getDate() + 1);
    guard += 1;
  }

  for (const call of filteredCalls) {
    const missed = isCallMissed(call);
    const transferred = !missed && isCallTransferredToStaff(call);
    const ai = !missed && !transferred;

    if (missed) missedCount += 1;
    else if (transferred) transferredToStaffCount += 1;
    else answeredByAiCount += 1;

    const dur = Math.max(0, Math.floor(Number(call.durationSeconds) || 0));
    totalDurationSeconds += dur;
    minutesUsed += Math.max(0, Number(call.minutesUsed) || 0);

    const outcome = classifyCallOutcome(call);
    outcomeCounts[outcome] += 1;

    if (outcome === 'confirmed') {
      confirmedOrdersCount += 1;
    }

    if (classifyCallChannel(call) === 'campaign') {
      campaignTotalCalls += 1;
      if (outcome === 'confirmed') {
        campaignConfirmedCount += 1;
      }
    }

    const d = getCallDate(call);
    if (d) {
      const hr = d.getHours();
      if (hr >= 0 && hr < 24) hourlyCounts[hr] += 1;

      const dKey = formatLocalDateInput(d);
      const bucket = dayMap.get(dKey);
      if (bucket) {
        bucket.count += 1;
        if (ai) bucket.aiCount += 1;
        else if (transferred) bucket.staffCount += 1;
        else bucket.missedCount += 1;
      }
    }
  }

  const callsByHour: HourlyBucket[] = hourlyCounts.map((count, hour) => ({
    hour,
    label: `${pad2(hour)}:00`,
    count,
  }));

  const peakHour =
    callsByHour.reduce<HourlyBucket | null>(
      (best, curr) => (curr.count > (best?.count ?? 0) ? curr : best),
      null,
    ) || null;

  const callsByDay = Array.from(dayMap.values());

  const OUTCOME_META: { key: OutcomeKey; label: string; color: string }[] = [
    { key: 'confirmed', label: 'অর্ডার কনফার্ম', color: '#2FBF71' },
    { key: 'completed', label: 'সফল কল', color: '#0E6B5C' },
    { key: 'callback', label: 'কলব্যাক', color: '#E9A426' },
    { key: 'no-answer', label: 'উত্তর নেই', color: '#F59E0B' },
    { key: 'cancelled', label: 'বাতিল', color: '#E4572E' },
    { key: 'missed', label: 'মিসড কল', color: '#C84B28' },
  ];

  const outcomes: OutcomeSlice[] = OUTCOME_META.map((meta) => ({
    key: meta.key,
    label: meta.label,
    count: outcomeCounts[meta.key],
    pct: safePct(outcomeCounts[meta.key], totalCalls),
    color: meta.color,
  }));

  // Callback completion in date range
  const callbacksInRange = callbacks.filter((cb) => {
    const ts = getRecordTimestampMs(cb.createdAt);
    return ts >= window.startMs && ts <= window.endMs;
  });
  const totalCallbacksInRange = callbacksInRange.length;
  const completedCallbacksInRange = callbacksInRange.filter(
    (cb) => cb.status === 'done' || cb.status === 'completed' || cb.status === 'called',
  ).length;

  // Unanswered top list from filtered worker calls
  const unansweredTop = aggregateUnansweredQuestions(filteredCalls);

  // Staff performance from real incomingCalls + outbound staff calls in range
  const staffPerfMap = new Map<string, StaffPerformanceRow>();
  for (const s of staffList) {
    staffPerfMap.set(s.uid, {
      uid: s.uid,
      name: s.name,
      extension: s.extension,
      answeredCount: 0,
      madeCount: 0,
      missedWhileAvailableCount: 0,
      avgTalkSeconds: 0,
      totalTalkSeconds: 0,
    });
  }

  const incomingInRange = incomingCalls.filter((inc) => {
    const ts = getRecordTimestampMs(inc.createdAt);
    if (ts < window.startMs || ts > window.endMs) return false;
    if (channel !== 'all') {
      const ch = classifyCallChannel({ source: inc.source });
      if (ch !== channel) return false;
    }
    return true;
  });

  const countedIncomingIds = new Set<string>();
  for (const inc of incomingInRange) {
    countedIncomingIds.add(inc.id);
    if (inc.answeredBy) {
      const existing = staffPerfMap.get(inc.answeredBy) ?? {
        uid: inc.answeredBy,
        name: inc.answeredByName || 'স্টাফ',
        extension: 0,
        answeredCount: 0,
        madeCount: 0,
        missedWhileAvailableCount: 0,
        avgTalkSeconds: 0,
        totalTalkSeconds: 0,
      };
      existing.answeredCount += 1;
      existing.totalTalkSeconds += Math.max(0, Math.floor(Number(inc.durationSeconds) || 0));
      staffPerfMap.set(inc.answeredBy, existing);
    } else if (inc.status === 'missed') {
      // Attribute missed-while-available to declined staff or active ring-group members
      const declined = Array.isArray(inc.declinedBy) ? inc.declinedBy : [];
      if (declined.length > 0) {
        for (const uid of declined) {
          const row = staffPerfMap.get(uid);
          if (row) row.missedWhileAvailableCount += 1;
        }
      } else {
        for (const s of staffList) {
          if (s.active && s.ringGroup) {
            const row = staffPerfMap.get(s.uid);
            if (row) row.missedWhileAvailableCount += 1;
          }
        }
      }
    }
  }

  // Also include outbound staff-handled calls from workerCalls (096 / SIM)
  for (const call of filteredCalls) {
    if (call.incomingCallId && countedIncomingIds.has(call.incomingCallId)) continue;
    if (!call.staffUid) continue;
    const lowerSource = (call.source || '').toLowerCase();
    const isOutboundHuman =
      call.direction === 'outbound' &&
      lowerSource !== 'sip-ai-outbound' &&
      lowerSource !== 'campaign';
    let row = staffPerfMap.get(call.staffUid);
    if (!row) {
      row = {
        uid: call.staffUid,
        name: call.staffName || 'স্টাফ',
        extension: Number(call.staffExtension) || 0,
        answeredCount: 0,
        madeCount: 0,
        missedWhileAvailableCount: 0,
        avgTalkSeconds: 0,
        totalTalkSeconds: 0,
      };
      staffPerfMap.set(call.staffUid, row);
    }
    if (isOutboundHuman) {
      row.madeCount += 1;
      if (!isCallMissed(call)) {
        row.totalTalkSeconds += Math.max(0, Math.floor(Number(call.durationSeconds) || 0));
      }
      continue;
    }
    if (isCallMissed(call)) continue;
    row.answeredCount += 1;
    row.totalTalkSeconds += Math.max(0, Math.floor(Number(call.durationSeconds) || 0));
  }

  const staffPerformance = Array.from(staffPerfMap.values())
    .map((row) => {
      const handled = row.answeredCount + row.madeCount;
      return {
        ...row,
        avgTalkSeconds: handled > 0 ? Math.round(row.totalTalkSeconds / handled) : 0,
      };
    })
    .sort(
      (a, b) =>
        b.answeredCount + b.madeCount - (a.answeredCount + a.madeCount) ||
        b.totalTalkSeconds - a.totalTalkSeconds,
    );

  // Money & Low-balance forecast strictly from real paid/approved billingOrders + real minutesUsed
  const paidOrders = billingOrders.filter(
    (o) => o.status === 'paid' || o.status === 'manual-approved',
  );
  let minutesBoughtTotal = 0;
  let totalSpendBdt = 0;
  let minutesBoughtInRange = 0;
  let spendInRangeBdt = 0;

  for (const ord of paidOrders) {
    const mins = Math.max(0, Number(ord.creditedMinutes) || 0);
    const amt = Math.max(0, Number(ord.amountBdt) || 0);
    minutesBoughtTotal += mins;
    totalSpendBdt += amt;

    const ts = getRecordTimestampMs(ord.paidAt ?? ord.createdAt);
    if (ts >= window.startMs && ts <= window.endMs) {
      minutesBoughtInRange += mins;
      spendInRangeBdt += amt;
    }
  }

  const avgRatePerMinBdt =
    minutesBoughtTotal > 0 ? Math.round((totalSpendBdt / minutesBoughtTotal) * 100) / 100 : null;
  const estimatedCostInRangeBdt =
    avgRatePerMinBdt !== null ? minutesUsed * avgRatePerMinBdt : null;
  const costPerCallBdt =
    estimatedCostInRangeBdt !== null && totalCalls > 0
      ? Math.round((estimatedCostInRangeBdt / totalCalls) * 100) / 100
      : null;
  const costPerConfirmedOrderBdt =
    estimatedCostInRangeBdt !== null && confirmedOrdersCount > 0
      ? Math.round((estimatedCostInRangeBdt / confirmedOrdersCount) * 100) / 100
      : null;

  const dailyBurnMinutes = window.daysCount > 0 ? minutesUsed / window.daysCount : 0;
  const forecastDaysRemaining =
    dailyBurnMinutes > 0 && minutesBalance > 0
      ? Math.max(1, Math.floor(minutesBalance / dailyBurnMinutes))
      : dailyBurnMinutes > 0 && minutesBalance <= 0
        ? 0
        : null;

  // Previous Period Comparison (exact equal-length preceding window)
  const spanMs = Math.max(86_400_000, window.endMs - window.startMs + 1);
  const prevEndMs = window.startMs - 1;
  const prevStartMs = prevEndMs - spanMs + 1;

  const prevCalls = merged.filter((call) => {
    const ts = getCallTimestampMs(call);
    if (ts < prevStartMs || ts > prevEndMs) return false;
    if (channel !== 'all' && classifyCallChannel(call) !== channel) return false;
    return true;
  });

  let prevAiCount = 0;
  let prevStaffCount = 0;
  let prevMissedCount = 0;
  let prevMinutesUsed = 0;
  for (const call of prevCalls) {
    const missed = isCallMissed(call);
    const transferred = !missed && isCallTransferredToStaff(call);
    if (missed) prevMissedCount += 1;
    else if (transferred) prevStaffCount += 1;
    else prevAiCount += 1;
    prevMinutesUsed += Math.max(0, Number(call.minutesUsed) || 0);
  }

  const roundedMinutesUsed = Math.round(minutesUsed * 100) / 100;
  const previousPeriod: PreviousPeriodComparison = {
    startDateStr: formatLocalDateInput(new Date(prevStartMs)),
    endDateStr: formatLocalDateInput(new Date(prevEndMs)),
    totalCalls: computeMetricDelta(totalCalls, prevCalls.length),
    answeredByAiCount: computeMetricDelta(answeredByAiCount, prevAiCount),
    transferredToStaffCount: computeMetricDelta(transferredToStaffCount, prevStaffCount),
    missedCount: computeMetricDelta(missedCount, prevMissedCount),
    minutesUsed: computeMetricDelta(roundedMinutesUsed, Math.round(prevMinutesUsed * 100) / 100),
  };

  return {
    window,
    channel,
    filteredCalls,
    totalCalls,
    answeredByAiCount,
    answeredByAiPct: safePct(answeredByAiCount, totalCalls),
    transferredToStaffCount,
    transferredToStaffPct: safePct(transferredToStaffCount, totalCalls),
    missedCount,
    missedPct: safePct(missedCount, totalCalls),
    avgDurationSeconds: totalCalls > 0 ? Math.round(totalDurationSeconds / totalCalls) : 0,
    totalDurationSeconds,
    minutesUsed: roundedMinutesUsed,
    campaignTotalCalls,
    campaignConfirmedCount,
    orderConfirmationRatePct:
      campaignTotalCalls > 0 ? safePct(campaignConfirmedCount, campaignTotalCalls) : null,
    totalCallbacksInRange,
    completedCallbacksInRange,
    callbackCompletionPct:
      totalCallbacksInRange > 0 ? safePct(completedCallbacksInRange, totalCallbacksInRange) : null,
    callsByHour,
    peakHour: peakHour && peakHour.count > 0 ? peakHour : null,
    callsByDay,
    outcomes,
    unansweredTop,
    staffPerformance,
    money: {
      minutesBoughtTotal,
      minutesBoughtInRange,
      minutesUsedInRange: roundedMinutesUsed,
      totalSpendBdt,
      spendInRangeBdt,
      avgRatePerMinBdt,
      costPerCallBdt,
      confirmedOrdersCount,
      costPerConfirmedOrderBdt,
      dailyBurnMinutes: Math.round(dailyBurnMinutes * 100) / 100,
      forecastDaysRemaining,
      currentBalanceMinutes: Math.max(0, Number(minutesBalance) || 0),
    },
    previousPeriod,
  };
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildAnalyticsCsvContent(
  report: AnalyticsReportSummary,
  businessName: string,
): string {
  const summaryLines = [
    ['প্রতিষ্ঠান', businessName],
    ['রিপোর্ট সময়কাল', `${report.window.startDateStr} থেকে ${report.window.endDateStr}`],
    ['চ্যানেল ফিল্টার', report.channel],
    ['মোট কল', report.totalCalls],
    ['AI উত্তর (%)', `${report.answeredByAiPct}%`],
    ['স্টাফ ট্রান্সফার (%)', `${report.transferredToStaffPct}%`],
    ['মিসড কল (%)', `${report.missedPct}%`],
    ['গড় সময়কাল', formatDurationDigits(report.avgDurationSeconds)],
    ['ব্যবহৃত মিনিট', report.minutesUsed],
    [
      'প্রতি কলের খরচ (৳)',
      report.money.costPerCallBdt !== null ? `৳${report.money.costPerCallBdt}` : 'ডেটা নেই',
    ],
    [
      'অর্ডার কনফার্ম হার (%)',
      report.orderConfirmationRatePct !== null ? `${report.orderConfirmationRatePct}%` : 'ডেটা নেই',
    ],
    [
      'কলব্যাক সম্পন্ন (%)',
      report.callbackCompletionPct !== null ? `${report.callbackCompletionPct}%` : 'ডেটা নেই',
    ],
  ].map((row) => row.map(escapeCsvCell).join(','));

  const headers = [
    'তারিখ',
    'সময়',
    'চ্যানেল',
    'উৎস',
    'কাস্টমারের নাম',
    'ফোন নাম্বার',
    'অবস্থা/ফলাফল',
    'স্টাফ',
    'সময়কাল',
    'ব্যবহৃত মিনিট',
    'অর্ডার আইডি',
    'সারাংশ',
  ];

  const callRows = report.filteredCalls.map((call) => {
    const d = getCallDate(call);
    const dateStr = d ? formatLocalDateInput(d) : '';
    const timeStr = d ? formatCallTime(d) : '';
    return [
      dateStr,
      timeStr,
      classifyCallChannel(call),
      formatSourceLabel(call.source, call.isTest),
      call.customerName || 'নাম জানা নেই',
      call.customerPhone || '',
      classifyCallOutcome(call),
      call.answeredByName || call.handoffStaffName || call.staffName || 'AI',
      formatDurationDigits(call.durationSeconds),
      call.minutesUsed ?? 0,
      call.orderId || '',
      call.summary || '',
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return `\uFEFF${[...summaryLines, '', headers.map(escapeCsvCell).join(','), ...callRows].join('\n')}`;
}

export function downloadAnalyticsReportCsv(
  report: AnalyticsReportSummary,
  businessName: string,
): void {
  const csv = buildAnalyticsCsvContent(report, businessName);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `xona-report-${report.window.startDateStr}-to-${report.window.endDateStr}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
