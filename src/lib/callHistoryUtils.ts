import type { Timestamp } from 'firebase/firestore';
import { toBanglaNumber, type IncomingCallRecord, type TenantCallRecord } from '../types/xona';

export interface ParsedTranscriptTurn {
  id: string;
  speaker: 'customer' | 'ai' | 'other';
  text: string;
}

export interface CallDayGroup {
  dayKey: string;
  heading: string;
  isToday: boolean;
  isYesterday: boolean;
  calls: TenantCallRecord[];
}

export interface UnansweredQuestionGroup {
  question: string;
  count: number;
  latestDate: Date | null;
  latestMs: number;
  callIds: string[];
}

const BANGLA_WEEKDAYS_BY_DAY = [
  'রবিবার',
  'সোমবার',
  'মঙ্গলবার',
  'বুধবার',
  'বৃহস্পতিবার',
  'শুক্রবার',
  'শনিবার',
];

const BANGLA_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];

export function parseDateValue(
  value?: string | Date | Timestamp | { seconds?: number } | null,
): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === 'object') {
    if ('toDate' in value && typeof value.toDate === 'function') {
      const d = value.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if ('seconds' in value && typeof value.seconds === 'number') {
      const d = new Date(value.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

export function getCallDate(call: TenantCallRecord): Date | null {
  return parseDateValue(call.startedAt) ?? parseDateValue(call.endedAt);
}

export function getCallTimestampMs(call: TenantCallRecord): number {
  const d = getCallDate(call);
  return d ? d.getTime() : 0;
}

export function formatBanglaWeekdayDate(date: Date | null): string {
  if (!date) return 'তারিখ অজানা';
  const weekday = BANGLA_WEEKDAYS_BY_DAY[date.getDay()] ?? '';
  const day = toBanglaNumber(date.getDate());
  const month = BANGLA_MONTHS[date.getMonth()] ?? '';
  const year = toBanglaNumber(date.getFullYear());
  return `${weekday}, ${day} ${month} ${year}`;
}

export function formatShortBanglaDate(date: Date | null): string {
  if (!date) return '—';
  const day = toBanglaNumber(date.getDate());
  const month = BANGLA_MONTHS[date.getMonth()] ?? '';
  const year = toBanglaNumber(date.getFullYear());
  return `${day} ${month} ${year}`;
}

export function formatCallTime(date: Date | null): string {
  if (!date) return '—';
  const formatted = new Intl.DateTimeFormat('bn-BD', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return toBanglaNumber(formatted);
}

/**
 * Formats date & time with an explicit `·` separator so date and time never run together.
 * Example: ১৩ ডিসেম্বর ২০২৬ · ৫:২৫ PM
 */
export function formatBanglaDateTimeWithSeparator(date: Date | null): string {
  if (!date) return '—';
  return `${formatShortBanglaDate(date)} · ${formatCallTime(date)}`;
}

export type CallOutcomeFilter =
  | 'all'
  | 'confirmed'
  | 'cancelled'
  | 'missed'
  | 'handoff'
  | 'completed';

export type CallOutcomeCategory = Exclude<CallOutcomeFilter, 'all'>;

export function classifyCallOutcome(call: TenantCallRecord): CallOutcomeCategory {
  const outcome = (call.outcome || '').toLowerCase().trim();
  const status = (call.status || '').toLowerCase().trim();

  if (outcome === 'confirmed' || outcome === 'order_confirmed' || outcome === 'booked') {
    return 'confirmed';
  }
  if (outcome === 'cancelled' || outcome === 'canceled' || outcome === 'order_cancelled') {
    return 'cancelled';
  }
  if (
    outcome === 'missed' ||
    outcome === 'no-answer' ||
    outcome === 'no_answer' ||
    outcome === 'busy' ||
    outcome === 'failed' ||
    status === 'missed' ||
    status === 'declined' ||
    status === 'timeout' ||
    status === 'no-answer' ||
    status === 'failed'
  ) {
    return 'missed';
  }
  if (
    Boolean(call.handoffStaffName) ||
    Boolean(call.answeredByName) ||
    outcome === 'handoff' ||
    outcome === 'callback' ||
    call.callbackCreated
  ) {
    return 'handoff';
  }
  return 'completed';
}

export function getCallOutcomeBadgeMeta(call: TenantCallRecord): {
  category: CallOutcomeCategory;
  label: string;
  className: string;
} {
  const category = classifyCallOutcome(call);
  switch (category) {
    case 'confirmed':
      return {
        category,
        label: 'অর্ডার কনফার্ম',
        className:
          'bg-[#2FBF71]/15 text-[#136B3D] dark:text-[#7CE8AD] border border-[#2FBF71]/35',
      };
    case 'cancelled':
      return {
        category,
        label: 'বাতিল',
        className:
          'bg-[#E4572E]/14 text-[#A93111] dark:text-[#FCA58B] border border-[#E4572E]/35',
      };
    case 'missed':
      return {
        category,
        label: 'মিসড / উত্তর নেই',
        className:
          'bg-[#E4572E]/12 text-[#9F2E10] dark:text-[#FCA58B] border border-[#E4572E]/30',
      };
    case 'handoff':
      return {
        category,
        label: 'হ্যান্ডঅফ / কলব্যাক',
        className:
          'bg-[#E9A426]/16 text-[#7E5204] dark:text-[#F6CB73] border border-[#E9A426]/38',
      };
    default:
      return {
        category,
        label: 'সম্পন্ন',
        className:
          'bg-[#0E6B5C]/12 text-[#0E6B5C] dark:text-[#9FD3C7] border border-[#0E6B5C]/24',
      };
  }
}

export interface CallbackAgeMeta {
  level: 'fresh' | 'ageing' | 'overdue';
  statusLabel: string;
  elapsedText: string;
  badgeClass: string;
  dotClass: string;
}

/**
 * Classifies pending callback age into 3 accessible levels (always paired with explicit text):
 * - < 30 min: নবাগত (Deep Teal)
 * - 30 min – 2 hr: অপেক্ষমাণ (Marigold)
 * - > 2 hr: জরুরি বিলম্বিত (Coral)
 */
export function computeCallbackAgeMeta(
  createdAt?: string | Date | Timestamp | { seconds?: number } | null,
  nowMs = Date.now(),
): CallbackAgeMeta {
  const dt = parseDateValue(createdAt);
  if (!dt) {
    return {
      level: 'fresh',
      statusLabel: 'নবাগত',
      elapsedText: 'এইমাত্র',
      badgeClass:
        'bg-[#0E6B5C]/12 text-[#0E6B5C] dark:text-[#9FD3C7] border border-[#0E6B5C]/25',
      dotClass: 'bg-[#0E6B5C] dark:bg-[#2FBF71]',
    };
  }
  const diffMin = Math.max(0, Math.floor((nowMs - dt.getTime()) / 60000));
  let elapsedText = 'এইমাত্র';
  if (diffMin >= 1 && diffMin < 60) {
    elapsedText = `${toBanglaNumber(diffMin)} মিনিট আগে`;
  } else if (diffMin >= 60 && diffMin < 1440) {
    const hrs = Math.floor(diffMin / 60);
    const remMin = diffMin % 60;
    elapsedText =
      remMin > 0
        ? `${toBanglaNumber(hrs)} ঘণ্টা ${toBanglaNumber(remMin)} মি. আগে`
        : `${toBanglaNumber(hrs)} ঘণ্টা আগে`;
  } else if (diffMin >= 1440) {
    const days = Math.floor(diffMin / 1440);
    elapsedText = `${toBanglaNumber(days)} দিন আগে`;
  }

  if (diffMin >= 120) {
    return {
      level: 'overdue',
      statusLabel: 'জরুরি · ২+ ঘণ্টা',
      elapsedText,
      badgeClass:
        'bg-[#E4572E]/14 text-[#A93111] dark:text-[#FCA58B] border border-[#E4572E]/40',
      dotClass: 'bg-[#E4572E]',
    };
  }
  if (diffMin >= 30) {
    return {
      level: 'ageing',
      statusLabel: 'অপেক্ষমাণ',
      elapsedText,
      badgeClass:
        'bg-[#E9A426]/18 text-[#7A5104] dark:text-[#F6CB73] border border-[#E9A426]/42',
      dotClass: 'bg-[#E9A426]',
    };
  }
  return {
    level: 'fresh',
    statusLabel: 'নবাগত',
    elapsedText,
    badgeClass:
      'bg-[#0E6B5C]/12 text-[#0E6B5C] dark:text-[#9FD3C7] border border-[#0E6B5C]/28',
    dotClass: 'bg-[#2FBF71]',
  };
}

export function formatDurationDigits(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${toBanglaNumber(mins)}:${toBanglaNumber(secs.toString().padStart(2, '0'))}`;
}

export function formatSourceLabel(source?: string, isTest?: boolean): string {
  const lower = (source || '').toLowerCase();
  if (isTest || lower === 'test') return 'টেস্ট রিং';
  if (lower === 'sip-outbound') return '০৯৬ আউটবাউন্ড · স্টাফ';
  if (lower === 'sip-ai-outbound') return '০৯৬ AI কল';
  if (lower === 'campaign') return 'ক্যাম্পেইন AI';
  if (lower && ['staff', 'ai-handoff', 'ring', 'handoff'].includes(lower)) {
    return 'স্টাফ কল';
  }
  if (!lower || lower === 'widget') return 'ওয়েবসাইট';
  if (lower === 'phone' || lower === '096') return '096 নাম্বার';
  if (lower === 'sim') return 'SIM';
  return source || 'ওয়েবসাইট';
}

export function mapIncomingCallToTenantCall(
  inc: IncomingCallRecord,
): TenantCallRecord | null {
  if (inc.status === 'ringing') return null;

  return {
    id: `ring_${inc.id}`,
    incomingCallId: inc.id,
    tenantId: inc.tenantId,
    source: inc.isTest ? 'test' : 'staff',
    direction: 'inbound',
    status: inc.status,
    startedAt: inc.createdAt ?? null,
    endedAt: inc.endedAt ?? null,
    durationSeconds: typeof inc.durationSeconds === 'number' ? inc.durationSeconds : 0,
    minutesUsed: 0,
    transcript: '',
    summary: inc.summary || '',
    unanswered: [],
    customerName: inc.customerName || 'কাস্টমার',
    customerPhone: inc.customerPhone ?? null,
    orderId: inc.orderId ?? null,
    recordingUrl: null,
    answeredByName: inc.answeredByName ?? null,
    isTest: Boolean(inc.isTest),
  };
}

export function mergeCallTimelines(
  workerCalls: TenantCallRecord[],
  incomingCalls: IncomingCallRecord[],
): TenantCallRecord[] {
  const mappedRings: TenantCallRecord[] = [];
  for (const inc of incomingCalls) {
    const mapped = mapIncomingCallToTenantCall(inc);
    if (mapped) mappedRings.push(mapped);
  }
  return [...workerCalls, ...mappedRings].sort(
    (a, b) => getCallTimestampMs(b) - getCallTimestampMs(a),
  );
}

function toLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function groupCallsByDay(calls: TenantCallRecord[]): CallDayGroup[] {
  const now = new Date();
  const todayKey = toLocalDayKey(now);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayKey = toLocalDayKey(yesterday);

  const map = new Map<string, CallDayGroup>();

  for (const call of calls) {
    const d = getCallDate(call);
    const key = d ? toLocalDayKey(d) : 'unknown';
    let group = map.get(key);
    if (!group) {
      const isToday = key === todayKey;
      const isYesterday = key === yesterdayKey;
      const fullLabel = formatBanglaWeekdayDate(d);
      const heading = isToday
        ? `আজ · ${fullLabel}`
        : isYesterday
          ? `গতকাল · ${fullLabel}`
          : fullLabel;

      group = {
        dayKey: key,
        heading,
        isToday,
        isYesterday,
        calls: [],
      };
      map.set(key, group);
    }
    group.calls.push(call);
  }

  return Array.from(map.values());
}

export function parseTranscriptLines(raw?: string | null): ParsedTranscriptTurn[] {
  if (!raw || !raw.trim()) return [];

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const turns: ParsedTranscriptTurn[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const customerMatch = line.match(/^(?:কাস্টমার|Customer|User)\s*[:：]\s*(.*)$/i);
    const aiMatch = line.match(/^(?:AI|এআই|Assistant|Bot)\s*[:：]\s*(.*)$/i);

    if (customerMatch) {
      const text = customerMatch[1].trim();
      if (text) {
        turns.push({ id: `t_${i}`, speaker: 'customer', text });
      }
    } else if (aiMatch) {
      const text = aiMatch[1].trim();
      if (text) {
        turns.push({ id: `t_${i}`, speaker: 'ai', text });
      }
    } else if (turns.length > 0) {
      turns[turns.length - 1].text = `${turns[turns.length - 1].text}\n${line}`;
    } else {
      turns.push({ id: `t_${i}`, speaker: 'other', text: line });
    }
  }

  return turns;
}

export function getSummaryFirstLine(summary?: string | null): string {
  if (!summary || !summary.trim()) return '';
  const first = summary
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.length > 0);
  return first || summary.trim();
}

/**
 * Purely decorative waveform silhouette per call ID (never implies playable audio).
 */
export function getDecorativeWaveformBars(seed: string, count = 18): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    hash = Math.imul(hash ^ (i + 17), 2246822519);
    const normalized = ((hash >>> 0) % 100) / 100;
    const envelope = Math.sin(((i + 0.5) / count) * Math.PI);
    const height = Math.round(6 + (normalized * 0.65 + envelope * 0.35) * 18);
    bars.push(height);
  }
  return bars;
}

export function aggregateUnansweredQuestions(
  calls: TenantCallRecord[],
): UnansweredQuestionGroup[] {
  const map = new Map<string, UnansweredQuestionGroup>();

  for (const call of calls) {
    const list = Array.isArray(call.unanswered) ? call.unanswered : [];
    const callDate = getCallDate(call);
    const callMs = callDate ? callDate.getTime() : 0;

    // Deduplicate within the same call first
    const seenInCall = new Set<string>();
    for (const rawQ of list) {
      if (typeof rawQ !== 'string') continue;
      const q = rawQ.trim();
      if (!q || seenInCall.has(q)) continue;
      seenInCall.add(q);

      const existing = map.get(q);
      if (existing) {
        existing.count += 1;
        existing.callIds.push(call.id);
        if (callMs > existing.latestMs) {
          existing.latestMs = callMs;
          existing.latestDate = callDate;
        }
      } else {
        map.set(q, {
          question: q,
          count: 1,
          latestDate: callDate,
          latestMs: callMs,
          callIds: [call.id],
        });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return b.latestMs - a.latestMs;
  });
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  let value = raw === null || raw === undefined ? '' : String(raw);
  // Neutralize spreadsheet formula injection
  if (/^[=+\-@\t\r]/.test(value)) {
    value = `'${value}`;
  }
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function exportCallsToCsv(calls: TenantCallRecord[], businessName?: string) {
  if (calls.length === 0) return;

  const headers = [
    'তারিখ',
    'সময়',
    'উৎস',
    'সময়কাল',
    'ব্যবহৃত মিনিট',
    'কাস্টমারের নাম',
    'ফোন নাম্বার',
    'সারাংশ',
    'উত্তর-না-পাওয়া প্রশ্ন',
  ];

  const rows = calls.map((call) => {
    const date = getCallDate(call);
    const unansweredCount = Array.isArray(call.unanswered)
      ? call.unanswered.filter((q) => typeof q === 'string' && q.trim().length > 0).length
      : 0;

    return [
      escapeCsvCell(formatBanglaWeekdayDate(date)),
      escapeCsvCell(formatCallTime(date)),
      escapeCsvCell(formatSourceLabel(call.source)),
      escapeCsvCell(formatDurationDigits(call.durationSeconds)),
      escapeCsvCell(typeof call.minutesUsed === 'number' ? call.minutesUsed : 0),
      escapeCsvCell(call.customerName?.trim() || 'নাম জানা নেই'),
      escapeCsvCell(call.customerPhone?.trim() || ''),
      escapeCsvCell(call.summary?.trim() || ''),
      escapeCsvCell(unansweredCount),
    ].join(',');
  });

  // UTF-8 BOM ensures Excel opens Bangla characters properly
  const csvContent = `\uFEFF${headers.map(escapeCsvCell).join(',')}\r\n${rows.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const safeSlug = (businessName || 'xona')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'xona';
  const todayStr = new Date().toISOString().slice(0, 10);

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${safeSlug}-call-history-${todayStr}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function sanitizeTelHref(phone?: string | null): string | null {
  if (!phone) return null;
  const cleaned = phone.trim().replace(/[^+\d]/g, '');
  if (cleaned.length < 4) return null;
  return `tel:${cleaned}`;
}

export function isSafeRecordingUrl(
  url?: string | null,
  tenantId?: string | null,
): url is string {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    // Enforce tenant path scoping for Firebase/GCS storage URLs when tenantId is provided
    if (
      tenantId &&
      (host === 'firebasestorage.googleapis.com' ||
        host === 'storage.googleapis.com' ||
        host.endsWith('.firebasestorage.app'))
    ) {
      const safeTid = tenantId.trim();
      if (!safeTid) return false;
      const decodedPath = decodeURIComponent(parsed.pathname);
      const hasTenantPrefix =
        decodedPath.includes(`/tenants/${safeTid}/`) ||
        decodedPath.includes(`/o/tenants/${safeTid}/`);
      if (!hasTenantPrefix) return false;
    }
    return true;
  } catch {
    return false;
  }
}
